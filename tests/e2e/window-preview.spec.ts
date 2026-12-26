import { expect, test } from '@playwright/test';

type Fixture = { surface: string | null; reject?: boolean; delay?: boolean; unavailable?: boolean; audio?: boolean; ocrText?: string };
// The picker itself is substituted, never the app. Only a locally drawn test
// card enters Chromium's real media-stream -> video -> canvas pipeline.
async function open(page: import('@playwright/test').Page, fixture: Fixture) {
  await page.addInitScript((fixture: Fixture) => {
    const state = { calls: 0, stopped: 0, resolve: () => {}, args: {} as DisplayMediaStreamOptions };
    (window as any).__windowTest = state;
    const picker = async (options: DisplayMediaStreamOptions) => {
      state.calls++; state.args = options;
      if (fixture.reject) throw new DOMException('ignored', 'NotAllowedError');
      const card = document.createElement('canvas'); card.width = 320; card.height = 180;
      const ctx = card.getContext('2d')!;
      const stream = card.captureStream(20);
      const track = stream.getVideoTracks()[0], settings = track.getSettings.bind(track);
      track.getSettings = () => ({ ...settings(), displaySurface: fixture.surface ?? undefined });
      let tick = 0;
      const interval = setInterval(() => {
        ctx.fillStyle = '#18c254'; ctx.fillRect(0, 0, 320, 180);
        ctx.fillStyle = '#161820'; ctx.fillRect(tick++ % 10, 0, 2, 2);
        if (fixture.ocrText) {
          ctx.fillStyle = '#fff'; ctx.fillRect(12, 24, 296, 130);
          ctx.fillStyle = '#000'; ctx.font = 'bold 31px Arial';
          ctx.fillText(fixture.ocrText, 24, 102);
        }
      }, 30);
      const stop = track.stop.bind(track);
      track.stop = () => { clearInterval(interval); state.stopped++; stop(); };
      if (fixture.audio) {
        const ctx = new AudioContext(); const a = ctx.createMediaStreamDestination().stream.getAudioTracks()[0];
        const stopAudio = a.stop.bind(a); a.stop = () => { stopAudio(); state.stopped++; void ctx.close(); }; stream.addTrack(a);
      }
      if (fixture.delay) await new Promise<void>(r => { state.resolve = r; });
      return stream;
    };
    Object.defineProperty(navigator.mediaDevices, 'getDisplayMedia', { configurable: true, value: fixture.unavailable ? undefined : picker });
  }, fixture);
  const base = process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';
  const origin = new URL(base).origin;
  await page.route('**/*', r => new URL(r.request().url()).origin === origin ? r.continue() : r.abort());
  await page.goto(base);
  await page.getByRole('button', { name: /skip setup/i }).click();
  await page.getByRole('button', { name: 'Window preview' }).click();
  expect(await page.evaluate(() => (window as any).__windowTest.calls)).toBe(0);
  return page.getByRole('dialog', { name: 'Window preview' });
}
test('opt-in local frame has actual pixels; sharing ends, coordinate stays local and close clears', async ({ page }) => {
  const d = await open(page, { surface: 'window' });
  const posts: string[] = [];
  page.on('request', r => { if (r.method() !== 'GET' && r.method() !== 'HEAD') posts.push(new URL(r.url()).pathname); });
  await d.getByRole('button', { name: 'Choose a window' }).click();
  const frame = d.getByRole('img', { name: 'Local snapshot of the chosen window' });
  await expect(frame).toBeVisible();
  const pixel = await frame.evaluate(el => Array.from((el as HTMLCanvasElement).getContext('2d')!.getImageData(100, 90, 1, 1).data));
  expect(pixel[1]).toBeGreaterThan(150); expect(pixel[0]).toBeLessThan(60); expect(pixel[3]).toBe(255);
  expect(await page.evaluate(() => { const x = (window as any).__windowTest; return [x.calls, x.stopped, x.args.audio]; })).toEqual([1, 1, false]);
  await frame.click({ position: { x: 40, y: 45 } });
  await expect(d.getByText(/Frame position: 40, 45 · not a desktop click/)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(d).toHaveCount(0);
  await page.getByRole('button', { name: 'Window preview' }).click();
  await expect(d.getByRole('img')).toHaveCount(0);
  await expect(d.getByText(/Frame position:/)).toHaveCount(0);
  expect(posts).toEqual([]);
});
for (const [name, fixture] of Object.entries({
  monitor: { surface: 'monitor' }, tab: { surface: 'browser' }, unknown: { surface: null }, audio: { surface: 'window', audio: true },
})) test('rejects and stops ' + name + ' without showing pixels', async ({ page }) => {
  const d = await open(page, fixture);
  await d.getByRole('button', { name: 'Choose a window' }).click();
  await expect(d.getByText(/^No preview:/)).toBeVisible();
  await expect(d.getByRole('img')).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__windowTest.stopped)).toBe(name === 'audio' ? 2 : 1);
});
test('discard clears a still and coordinate, keeps focus and panel, and only explicit reselection captures again', async ({ page }) => {
  const preview = await open(page, {surface: 'window'});
  const choose = preview.getByRole('button', {name: 'Choose a window'});
  await choose.click();
  const frame = preview.getByRole('img', {name: 'Local snapshot of the chosen window'});
  await expect(frame).toBeVisible();
  await frame.click({position:{x:40,y:45}});
  await expect(preview.getByText(/Frame position: 40, 45/)).toBeVisible();
  const oldCanvas = await frame.elementHandle();
  await preview.getByRole('button', {name: 'Discard snapshot'}).click();
  await expect(preview).toBeVisible();
  await expect(preview.getByRole('button', {name: 'Close preview'})).toBeFocused();
  await expect(preview.getByRole('status')).toHaveText(/Snapshot and recognized text discarded/);
  await expect(frame).toHaveCount(0);
  await expect(preview.getByText(/Frame position:/)).toHaveCount(0);
  await expect(preview.getByRole('button', {name: 'Read English text locally'})).toHaveCount(0);
  expect(await oldCanvas!.evaluate(el => [(el as HTMLCanvasElement).width, (el as HTMLCanvasElement).height])).toEqual([0, 0]);
  expect(await page.evaluate(() => [(window as any).__windowTest.calls,(window as any).__windowTest.stopped])).toEqual([1,1]);
  await choose.click();
  await expect(frame).toBeVisible();
  expect(await page.evaluate(() => [(window as any).__windowTest.calls,(window as any).__windowTest.stopped])).toEqual([2,2]);
});
test('late picker resolution after close is stopped and cannot resurrect preview', async ({ page }) => {
  const d = await open(page, { surface: 'window', delay: true });
  await d.getByRole('button', { name: 'Choose a window' }).click();
  await d.getByRole('button', { name: 'Close preview' }).click();
  await page.evaluate(() => (window as any).__windowTest.resolve());
  await expect.poll(() => page.evaluate(() => (window as any).__windowTest.stopped)).toBe(1);
  await expect(d).toHaveCount(0);
});
test('denied and unsupported pickers never yield an image', async ({ page }) => {
  const d = await open(page, { surface: 'window', reject: true });
  await d.getByRole('button', { name: 'Choose a window' }).click();
  await expect(d.getByText(/cancelled or denied/)).toBeVisible();
  await expect(d.getByRole('img')).toHaveCount(0);
});
test('unavailable WebView offers no capture action', async ({ page }) => {
  const d = await open(page, { surface: 'window', unavailable: true });
  await expect(d.getByText(/unavailable in this host/)).toBeVisible();
  await expect(d.getByRole('button', { name: 'Choose a window' })).toHaveCount(0);
});
test('hiding the document clears a captured frame without another request', async ({ page }) => {
  const d = await open(page, { surface: 'window' });
  await d.getByRole('button', { name: 'Choose a window' }).click();
  await expect(d.getByRole('img')).toBeVisible();
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
    delete (document as any).hidden;
  });
  await expect(d).toHaveCount(0);
  await page.getByRole('button', { name: 'Window preview' }).click();
  await expect(d.getByRole('img')).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__windowTest.calls)).toBe(1);
});

test('real local WASM recognizes visible English only when requested; output is local and discarded', async ({ page }) => {
  const text = 'MANUS TEST 4271';
  const preview = await open(page, { surface: 'window', ocrText: text });
  const external: string[] = [], uploads: string[] = [], ocrAssets: string[] = [];
  const vendorRequests: Array<{ path: string; type: string }> = [];
  const origin = new URL(page.url()).origin;
  page.context().on('request', request => {
    const url = new URL(request.url());
    if (url.protocol.startsWith('http') && url.origin !== origin) external.push(url.hostname);
    if (!['GET', 'HEAD'].includes(request.method())) uploads.push(request.method());
    if (/worker\.min|windowOcrWorker|traineddata|tesseract-core/.test(url.pathname)) ocrAssets.push(url.pathname);
    if (/worker\.min|traineddata|tesseract-core/.test(url.pathname)) {
      vendorRequests.push({ path: url.pathname, type: request.resourceType() });
    }
  });
  await preview.getByRole('button', { name: 'Choose a window' }).click();
  await expect(preview.getByRole('img')).toBeVisible();
  const recognized = preview.getByLabel('Recognized window text');
  await expect(recognized).toHaveCount(0);
  expect(ocrAssets).toEqual([]);
  let navigations = 0;
  page.on('framenavigated', frame => { if (frame === page.mainFrame()) navigations++; });
  await preview.getByRole('button', { name: 'Read English text locally' }).click();
  try {
    await expect(recognized).toHaveValue(text, { timeout: 18_000 });
    await expect(recognized).toHaveJSProperty('readOnly', true);
    await expect(recognized).not.toBeEditable();
  } catch (error) {
    const status = await preview.getByRole('status').allTextContents();
    throw new Error(`Local OCR fixture failed: ${JSON.stringify({navigations, status, ocrAssets})}`, {cause:error});
  }
  expect(navigations, 'first OCR use must not reload the workspace').toBe(0);
  expect(ocrAssets.some(asset => asset.includes('traineddata'))).toBe(true);
  // All pinned resources load once as document fetches on demand. The
  // Tesseract nested worker uses verified local object URLs, not vendor
  // script requests or app-protocol fetches.
  for (const marker of ['worker.min', 'tesseract-core', 'traineddata']) {
    expect(vendorRequests.filter(request => request.path.includes(marker)).map(request => request.type)).toEqual(['fetch']);
  }
  expect(external).toEqual([]);
  expect(uploads).toEqual([]);
  await preview.getByRole('button', { name: 'Discard snapshot' }).click();
  await expect(preview).toBeVisible();
  await expect(recognized).toHaveCount(0);
  await expect(preview.getByRole('img')).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__windowTest.calls)).toBe(1);
  await preview.getByRole('button', { name: 'Close preview' }).click();
  await page.getByRole('button', { name: 'Window preview' }).click();
  await expect(recognized).toHaveCount(0);
  await expect(preview.getByRole('img')).toHaveCount(0);
});
test('a bounded synthetic OCR reply discloses truncation without changing the untruncated success status or requesting another window', async ({page}) => {
  await page.addInitScript(()=>{
    const NativeWorker=window.Worker;
    window.Worker=class extends NativeWorker {
      private isOcr=false;
      constructor(url:string|URL,options?:WorkerOptions){super(url,options);this.isOcr=String(url).includes('windowOcrWorker');}
      postMessage(data:unknown,options?:StructuredSerializeOptions|Transferable[]) {
        if(this.isOcr){queueMicrotask(()=>this.dispatchEvent(new MessageEvent('message',{data:{text:'x'.repeat(6000),truncated:true}})));return;}
        if(Array.isArray(options))super.postMessage(data,options);else super.postMessage(data,options);
      }
    };
  });
  const preview=await open(page,{surface:'window'});
  const uploads:string[]=[];page.on('request',r=>{if(!['GET','HEAD'].includes(r.method()))uploads.push(r.method())});
  await preview.getByRole('button',{name:'Choose a window'}).click();
  await expect(preview.getByRole('img')).toBeVisible();
  await preview.getByRole('button',{name:'Read English text locally'}).click();
  await expect(preview.getByLabel('Recognized window text')).toHaveValue('x'.repeat(6000));
  await expect(preview.getByRole('status')).toHaveText('Text read locally. Nothing was sent to your chat or model.');
  await expect(preview.getByRole('note')).toHaveText('Only the beginning is shown because the local OCR output limit was reached.');
  await expect(preview.getByLabel('Recognized window text')).toHaveAttribute('aria-describedby','window-ocr-truncation-notice');
  await preview.getByRole('button',{name:'Discard snapshot'}).click();
  await expect(preview.getByRole('note')).toHaveCount(0);
  await expect(preview.getByLabel('Recognized window text')).toHaveCount(0);
  expect(await page.evaluate(()=>(window as any).__windowTest.calls)).toBe(1);
  expect(uploads).toEqual([]);
});
for (const clearMode of ['close','discard'] as const) test(`${clearMode} during OCR terminates the worker and clears the snapshot`, async ({ page }) => {
  await page.addInitScript(() => {
    const NativeWorker = window.Worker;
    const trace = { started: 0, terminated: 0, created: [] as string[], revoked: [] as string[], deliverLate: undefined as (() => void) | undefined };
    (window as any).__ocrTest = trace;
    const create = URL.createObjectURL.bind(URL), revoke = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = (object: Blob | MediaSource) => {
      const url = create(object);
      if (object instanceof Blob && ['text/javascript', 'application/octet-stream'].includes(object.type)) {
        trace.created.push(url);
      }
      return url;
    };
    URL.revokeObjectURL = (url: string) => {
      if (trace.created.includes(url)) trace.revoked.push(url);
      revoke(url);
    };
    window.Worker = class extends NativeWorker {
      private isOcr = false;
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        this.isOcr = String(url).includes('windowOcrWorker');
        if (this.isOcr) trace.started++;
      }
      postMessage(data: unknown, options?: StructuredSerializeOptions | Transferable[]) {
        // Hold the synthetic image submission until the dialog closes.
        if (this.isOcr) { trace.deliverLate = () => this.dispatchEvent(new MessageEvent('message', {data:{text:'x'.repeat(6000),truncated:true}})); return; }
        if (Array.isArray(options)) super.postMessage(data, options);
        else super.postMessage(data, options);
      }
      terminate() {
        if (this.isOcr) trace.terminated++;
        super.terminate();
      }
    };
  });
  const preview = await open(page, { surface: 'window', ocrText: 'CANCEL TEST' });
  await preview.getByRole('button', { name: 'Choose a window' }).click();
  await expect(preview.getByRole('img')).toBeVisible();
  await preview.getByRole('button', { name: 'Read English text locally' }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__ocrTest.started)).toBe(1);
  const oldCanvas = await preview.getByRole('img').elementHandle();
  await preview.getByRole('button', { name: clearMode === 'close' ? 'Close preview' : 'Discard snapshot' }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__ocrTest.terminated)).toBe(1);
  expect(await oldCanvas!.evaluate(el => [(el as HTMLCanvasElement).width, (el as HTMLCanvasElement).height])).toEqual([0, 0]);
  await expect.poll(() => page.evaluate(() => {
    const trace = (window as any).__ocrTest;
    return { created: trace.created.length,
      allRevoked: trace.revoked.length === trace.created.length && trace.created.every((url: string) => trace.revoked.includes(url)) };
  })).toEqual({ created: 3, allRevoked: true });
  if (clearMode === 'close') {
    await page.getByRole('button', { name: 'Window preview' }).click();
  } else {
    await expect(preview).toBeVisible();
    await expect(preview.getByRole('button', {name: 'Close preview'})).toBeFocused();
    await expect(preview.getByRole('status')).toHaveText(/Snapshot and recognized text discarded/);
  }
  await page.evaluate(() => { (window as any).__ocrTest.deliverLate?.(); });
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  await expect(preview.getByRole('img')).toHaveCount(0);
  await expect(preview.getByLabel('Recognized window text')).toHaveCount(0);
  await expect(preview.getByRole('note')).toHaveCount(0);
  await expect(preview.getByText(/Frame position:/)).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__windowTest.calls)).toBe(1);
});
test('cancel reading retains the exact still, releases OCR resources, and cannot publish an old result into a deliberate retry', async ({ page }) => {
  await page.addInitScript(() => {
    const NativeWorker = window.Worker;
    const trace = { started: 0, terminated: 0, created: [] as string[], revoked: [] as string[],
      deliver: [] as ((text: string) => void)[] };
    (window as any).__cancelReadTest = trace;
    const create = URL.createObjectURL.bind(URL), revoke = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = (object: Blob | MediaSource) => {
      const url = create(object);
      if (object instanceof Blob && ['text/javascript', 'application/octet-stream'].includes(object.type)) trace.created.push(url);
      return url;
    };
    URL.revokeObjectURL = (url: string) => {
      if (trace.created.includes(url)) trace.revoked.push(url);
      revoke(url);
    };
    window.Worker = class extends NativeWorker {
      private isOcr = false;
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        this.isOcr = String(url).includes('windowOcrWorker');
        if (this.isOcr) trace.started++;
      }
      postMessage(data: unknown, options?: StructuredSerializeOptions | Transferable[]) {
        if (this.isOcr) {
          trace.deliver.push(text => this.dispatchEvent(new MessageEvent('message', { data: { text, truncated: false } })));
          return;
        }
        if (Array.isArray(options)) super.postMessage(data, options);
        else super.postMessage(data, options);
      }
      terminate() {
        if (this.isOcr) trace.terminated++;
        super.terminate();
      }
    };
  });
  const preview = await open(page, { surface: 'window' });
  const nonLocal: string[] = [], uploads: string[] = [];
  const origin = new URL(page.url()).origin;
  page.on('request', r => {
    const url = new URL(r.url());
    if (url.protocol.startsWith('http') && url.origin !== origin) nonLocal.push(url.hostname);
    if (!['GET', 'HEAD'].includes(r.method())) uploads.push(r.method());
  });
  await preview.getByRole('button', { name: 'Choose a window' }).click();
  const frame = preview.getByRole('img', { name: 'Local snapshot of the chosen window' });
  await expect(frame).toBeVisible();
  const original = (await frame.elementHandle())!;
  await frame.click({ position: { x: 40, y: 45 } });
  await expect(preview.getByText(/Frame position: 40, 45/)).toBeVisible();
  const read = preview.getByRole('button', { name: 'Read English text locally' });
  const cancel = preview.getByRole('button', { name: 'Cancel reading (keep snapshot)' });
  const recognized = preview.getByLabel('Recognized window text');
  const workerCounts = () => page.evaluate(() => {
    const t = (window as any).__cancelReadTest;
    return [t.started, t.terminated, t.deliver.length, t.created.length, t.revoked.length,
      t.created.every((url: string) => t.revoked.includes(url))];
  });
  const captureCounts = () => page.evaluate(() => [(window as any).__windowTest.calls, (window as any).__windowTest.stopped]);
  await read.click();
  await expect.poll(workerCounts).toEqual([1, 0, 1, 3, 0, false]);
  await cancel.click();
  await expect(preview.getByRole('status')).toHaveText('Text reading cancelled. Snapshot kept. No new window was requested.');
  await expect(read).toBeEnabled();
  await expect(read).toBeFocused();
  await expect(cancel).toHaveCount(0);
  await expect(recognized).toHaveCount(0);
  await expect.poll(workerCounts).toEqual([1, 1, 1, 3, 3, true]);
  await expect(frame).toBeVisible();
  await expect(preview.getByText(/Frame position: 40, 45/)).toBeVisible();
  expect(await original.evaluate(el => {
    const canvas = el as HTMLCanvasElement;
    return [canvas.isConnected, canvas.width, canvas.height];
  })).toEqual([true, 320, 180]);
  expect(await captureCounts()).toEqual([1, 1]);

  // The retry is a separate explicit local read of the same still, not a
  // new picker, and a late response from the old worker remains invalid.
  await read.click();
  await expect.poll(workerCounts).toEqual([2, 1, 2, 6, 3, false]);
  await page.evaluate(() => (window as any).__cancelReadTest.deliver[0]('OLD CANCELLED SYNTHETIC OCR'));
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  await expect(recognized).toHaveCount(0);
  await page.evaluate(() => (window as any).__cancelReadTest.deliver[1]('NEW LOCAL SYNTHETIC OCR'));
  await expect(recognized).toHaveValue('NEW LOCAL SYNTHETIC OCR');
  await expect.poll(workerCounts).toEqual([2, 2, 2, 6, 6, true]);
  await expect(preview.getByRole('status')).toHaveText('Text read locally. Nothing was sent to your chat or model.');
  await expect(preview.getByText(/Frame position: 40, 45/)).toBeVisible();
  expect(await captureCounts()).toEqual([1, 1]);
  await preview.getByRole('button', { name: 'Discard snapshot' }).click();
  await expect(recognized).toHaveCount(0);
  await expect(frame).toHaveCount(0);
  await expect(preview.getByText(/Frame position:/)).toHaveCount(0);
  expect(await original.evaluate(el => [(el as HTMLCanvasElement).width, (el as HTMLCanvasElement).height])).toEqual([0, 0]);
  expect(await captureCounts()).toEqual([1, 1]);
  expect(nonLocal).toEqual([]);
  expect(uploads).toEqual([]);
});

test('closing and reopening the panel does not open a second pending system picker', async ({ page }) => {
  const preview = await open(page, { surface: 'window', delay: true });
  const choose = preview.getByRole('button', { name: 'Choose a window' });
  await choose.click();
  await preview.getByRole('button', { name: 'Close preview' }).click();
  await page.getByRole('button', { name: 'Window preview' }).click();

  await choose.click();
  const beforeDismissal = await page.evaluate(() => {
    const fixture = (window as any).__windowTest;
    fixture.resolve();
    return fixture.calls;
  });
  expect(beforeDismissal).toBe(1);
  await expect(preview.getByText(/Dismiss the previous system picker/)).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as any).__windowTest.stopped)).toBe(1);
  await expect(preview.getByRole('img')).toHaveCount(0);

  await choose.click();
  await page.evaluate(() => (window as any).__windowTest.resolve());
  await expect(preview.getByRole('img')).toBeVisible();
  expect(await page.evaluate(() => {
    const fixture = (window as any).__windowTest;
    return { calls: fixture.calls, stopped: fixture.stopped };
  })).toEqual({ calls: 2, stopped: 2 });
});
