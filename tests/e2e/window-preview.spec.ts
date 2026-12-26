import { expect, test, type Page } from '@playwright/test';

const PREVIEW_A = 'fixture-preview-owner-a', PREVIEW_B = 'fixture-preview-owner-b';
const PREVIEW_DIALOG = 'dialog[aria-labelledby="window-preview-heading"]';
type Fixture = { surface: string | null; reject?: boolean; delay?: boolean; unavailable?: boolean; audio?: boolean; ocrText?: string;
  frameSizes?: { width: number; height: number }[] };
// The picker itself is substituted, never the app. Only a locally drawn test
// card enters Chromium's real media-stream -> video -> canvas pipeline.
async function open(page: Page, fixture: Fixture, seedOwners = false, beforeOpen?: (page: Page) => Promise<void>) {
  await page.addInitScript((fixture: Fixture) => {
    const state = { calls: 0, stopped: 0, resolve: () => {}, args: {} as DisplayMediaStreamOptions };
    (window as any).__windowTest = state;
    const picker = async (options: DisplayMediaStreamOptions) => {
      state.calls++; state.args = options;
      if (fixture.reject) throw new DOMException('ignored', 'NotAllowedError');
      const card = document.createElement('canvas');
      const size = fixture.frameSizes?.[state.calls - 1] ?? { width: 320, height: 180 };
      card.width = size.width; card.height = size.height;
      const ctx = card.getContext('2d')!;
      const stream = card.captureStream(20);
      const track = stream.getVideoTracks()[0], settings = track.getSettings.bind(track);
      track.getSettings = () => ({ ...settings(), displaySurface: fixture.surface ?? undefined });
      let tick = 0;
      const interval = setInterval(() => {
        ctx.fillStyle = '#18c254'; ctx.fillRect(0, 0, card.width, card.height);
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
  if (seedOwners) {
    await page.evaluate(async ({ a, b }) => {
      const path = '/src/store/useAgentStore.ts';
      const { useAgentStore } = await import(path);
      const store = useAgentStore.getState();
      store.addSession({ id: a, title: 'Preview owner A', status: 'idle', timestamp: 1 });
      store.addSession({ id: b, title: 'Preview owner B', status: 'idle', timestamp: 2 });
      store.setCurrentSession(a);
    }, { a: PREVIEW_A, b: PREVIEW_B });
    // Wait for the keyed owner to be rendered before the explicit open.
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  }
  await beforeOpen?.(page);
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
  await expect(d.getByText(/^Browser\/WebView still ·/)).toHaveCount(0);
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
  const details = preview.getByText(/^Browser\/WebView still ·/);
  await expect(details).toHaveText('Browser/WebView still · captured frame and local text-reading image: 320 × 180 px. Frame coordinates use the captured frame.');
  const oldCanvas = await frame.elementHandle();
  await preview.getByRole('button', {name: 'Discard snapshot'}).click();
  await expect(preview).toBeVisible();
  await expect(preview.getByRole('button', {name: 'Close preview'})).toBeFocused();
  await expect(preview.getByRole('status')).toHaveText(/Snapshot and recognized text discarded/);
  await expect(frame).toHaveCount(0);
  await expect(details).toHaveCount(0);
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
  const details = preview.getByText(/^Browser\/WebView still ·/);
  const detailsText = 'Browser/WebView still · captured frame and local text-reading image: 320 × 180 px. Frame coordinates use the captured frame.';
  await expect(details).toHaveText(detailsText);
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
  await expect(details).toHaveText(detailsText);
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
  await expect(details).toHaveText(detailsText);
  await expect(preview.getByText(/Frame position: 40, 45/)).toBeVisible();
  expect(await captureCounts()).toEqual([1, 1]);
  await preview.getByRole('button', { name: 'Discard snapshot' }).click();
  await expect(recognized).toHaveCount(0);
  await expect(frame).toHaveCount(0);
  await expect(details).toHaveCount(0);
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

// Scope fixtures only simulate app-store transitions and local OCR replies;
// the existing synthetic stream still goes through the real still pipeline.
async function holdPreviewOcr(page: Page) {
  await page.addInitScript(() => {
    const NativeWorker = window.Worker;
    const trace = { started: 0, terminated: 0, created: [] as string[], revoked: [] as string[],
      deliver: undefined as ((text: string) => void) | undefined };
    (window as any).__ownerOcrTest = trace;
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
          trace.deliver = text => this.dispatchEvent(new MessageEvent('message', { data: { text, truncated: false } }));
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
}
const ownerOcrCounts = (page: Page) => page.evaluate(() => {
  const t = (window as any).__ownerOcrTest;
  return [t.started, t.terminated, typeof t.deliver === 'function', t.created.length, t.revoked.length,
    t.created.every((url: string) => t.revoked.includes(url))];
});
const pickerCounts = (page: Page) => page.evaluate(() => {
  const t = (window as any).__windowTest;
  return [t.calls, t.stopped];
});
async function previewNetworkProbe(page: Page) {
  const origin = new URL(page.url()).origin;
  const attempted: string[] = [];
  // Count attempts, not successes, and block any nonlocal HTTP or upload.
  page.context().on('request', request => {
    const url = new URL(request.url());
    if (!['GET', 'HEAD'].includes(request.method()) || (url.protocol.startsWith('http') && url.origin !== origin)) {
      attempted.push(request.method());
    }
  });
  await page.route('**/*', route => {
    const request = route.request();
    return new URL(request.url()).origin === origin && ['GET', 'HEAD'].includes(request.method())
      ? route.continue() : route.abort();
  });
  return attempted;
}

test('natural OCR settlement restores only focus owned by the disappearing Cancel reading control', async ({ page }) => {
  await holdPreviewOcr(page);
  const preview = await open(page, { surface: 'window' });
  const attempted = await previewNetworkProbe(page);
  await preview.getByRole('button', { name: 'Choose a window' }).click();
  const frame = preview.getByRole('img', { name: 'Local snapshot of the chosen window' });
  await expect(frame).toBeVisible();
  const original = (await frame.elementHandle())!;
  await frame.click({ position: { x: 40, y: 45 } });
  const point = preview.getByText(/Frame position: 40, 45/);
  await expect(point).toBeVisible();
  const read = preview.getByRole('button', { name: 'Read English text locally' });
  const cancel = preview.getByRole('button', { name: 'Cancel reading (keep snapshot)' });
  const discard = preview.getByRole('button', { name: 'Discard snapshot' });
  const recognized = preview.getByLabel('Recognized window text');
  const deliver = (text: string) => page.evaluate(value => (window as any).__ownerOcrTest.deliver(value), text);
  const startRead = async (index: number) => {
    await read.press('Enter');
    await expect(cancel).toBeVisible();
    await expect(recognized).toHaveCount(0);
    await expect.poll(() => ownerOcrCounts(page)).toEqual([index, index - 1, true, index * 3, (index - 1) * 3, false]);
  };
  const focusCancelByKeyboard = async () => {
    await discard.focus();
    await page.keyboard.press('Shift+Tab');
    await expect(cancel).toBeFocused();
  };
  const verifyStill = async (index: number) => {
    await expect(cancel).toHaveCount(0);
    await expect(read).toBeEnabled();
    await expect(point).toBeVisible();
    await expect(frame).toBeVisible();
    expect(await original.evaluate(el => {
      const canvas = el as HTMLCanvasElement;
      return [canvas.isConnected, canvas.width, canvas.height];
    })).toEqual([true, 320, 180]);
    await expect.poll(() => ownerOcrCounts(page)).toEqual([index, index, true, index * 3, index * 3, true]);
    expect(await pickerCounts(page)).toEqual([1, 1]);
  };

  // Merely focus the transient control; never activate it. The genuine
  // renderer completion removes that control without cancelling the worker.
  await startRead(1);
  await focusCancelByKeyboard();
  await deliver('NATURAL LOCAL OCR RESULT');
  await expect(recognized).toHaveValue('NATURAL LOCAL OCR RESULT');
  await expect(preview.getByRole('status')).toHaveText('Text read locally. Nothing was sent to your chat or model.');
  await verifyStill(1);
  await expect(read).toBeFocused();

  // Another deliberate read of the same still, with a different focus choice.
  // Completion must not steal focus from the stable Discard control.
  await startRead(2);
  await focusCancelByKeyboard();
  await page.keyboard.press('Tab');
  await expect(discard).toBeFocused();
  await deliver('SECOND LOCAL OCR RESULT');
  await expect(recognized).toHaveValue('SECOND LOCAL OCR RESULT');
  await verifyStill(2);
  await expect(discard).toBeFocused();

  // An empty recognition result also removes the transient control, while
  // leaving the exact still available for another explicit read.
  await startRead(3);
  await focusCancelByKeyboard();
  await deliver('');
  await expect(preview.getByRole('status')).toHaveText('No readable English text was found in this snapshot.');
  await expect(recognized).toHaveCount(0);
  await verifyStill(3);
  await expect(read).toBeFocused();
  expect(attempted).toEqual([]);
});

async function transitionPreviewOwner(page: Page, mode: 'view' | 'session') {
  return page.evaluate(async ({ mode, a, b, selector }) => {
    const path = '/src/store/useAgentStore.ts';
    const { useAgentStore } = await import(path);
    const store = useAgentStore.getState();
    const dialog = document.querySelector<HTMLDialogElement>(selector)!;
    const canvas = dialog.querySelector('canvas');
    const trigger = Array.from(document.querySelectorAll('button')).find(button => button.textContent?.trim() === 'Window preview')!;
    const choose = Array.from(dialog.querySelectorAll('button')).find(button => button.textContent?.trim() === 'Choose a window')!;
    const snapshot = () => ({ open: dialog.open, size: canvas ? [canvas.width, canvas.height] : null });
    const before = snapshot();
    if (mode === 'view') store.setView('settings');
    else store.setCurrentSession(b);
    const retired = snapshot();
    // These already-rendered controls belong to the retired workspace/owner.
    // Neither may reopen its old dialog or invoke another picker.
    trigger.click();
    choose.click();
    if (mode === 'view') store.setView('workspace');
    else store.setCurrentSession(a);
    return { before, retired, after: snapshot(), current: useAgentStore.getState().currentSessionId };
  }, { mode, a: PREVIEW_A, b: PREVIEW_B, selector: PREVIEW_DIALOG });
}
async function reopenEmptyPreview(page: Page) {
  await expect(page.locator(PREVIEW_DIALOG)).toHaveCount(0);
  await page.getByRole('button', { name: 'Window preview' }).click();
  const preview = page.getByRole('dialog', { name: 'Window preview' });
  await expect(preview).toBeVisible();
  await expect(preview.getByRole('img')).toHaveCount(0);
  await expect(preview.getByLabel('Recognized window text')).toHaveCount(0);
  await expect(preview.getByRole('note')).toHaveCount(0);
  await expect(preview.getByText(/Frame position:/)).toHaveCount(0);
  await expect(preview.getByRole('button', { name: 'Read English text locally' })).toHaveCount(0);
  return preview;
}

test('snapshot details distinguish reduced and replacement local images and retire with the owner', async ({ page }) => {
  const preview = await open(page, { surface: 'window', frameSizes: [
    { width: 1440, height: 900 }, { width: 640, height: 360 },
  ] }, true);
  const attempted = await previewNetworkProbe(page);
  const choose = preview.getByRole('button', { name: 'Choose a window' });
  const frame = preview.getByRole('img', { name: 'Local snapshot of the chosen window' });
  const details = preview.getByText(/^Browser\/WebView still ·/);
  await expect(details).toHaveCount(0);
  expect(await pickerCounts(page)).toEqual([0, 0]);

  await choose.click();
  await expect(frame).toBeVisible();
  await expect(details).toHaveText('Browser/WebView still · captured frame: 1440 × 900 px · local text-reading image: 960 × 600 px (reduced). Frame coordinates use the captured frame.');
  const original = (await frame.elementHandle())!;
  expect(await original.evaluate(el => [(el as HTMLCanvasElement).width, (el as HTMLCanvasElement).height])).toEqual([960, 600]);
  expect(await pickerCounts(page)).toEqual([1, 1]);
  await expect(preview.getByLabel('Recognized window text')).toHaveCount(0);

  await choose.click();
  await expect(frame).toBeVisible();
  await expect(details).toHaveText('Browser/WebView still · captured frame and local text-reading image: 640 × 360 px. Frame coordinates use the captured frame.');
  expect(await frame.evaluate(el => [(el as HTMLCanvasElement).width, (el as HTMLCanvasElement).height])).toEqual([640, 360]);
  expect(await original.evaluate(el => [(el as HTMLCanvasElement).width, (el as HTMLCanvasElement).height])).toEqual([0, 0]);
  expect(await pickerCounts(page)).toEqual([2, 2]);

  expect(await transitionPreviewOwner(page, 'session')).toEqual({
    before: { open: true, size: [640, 360] },
    retired: { open: false, size: [0, 0] },
    after: { open: false, size: [0, 0] },
    current: PREVIEW_A,
  });
  const fresh = await reopenEmptyPreview(page);
  await expect(fresh.getByText(/^Browser\/WebView still ·/)).toHaveCount(0);
  expect(await pickerCounts(page)).toEqual([2, 2]);
  expect(attempted).toEqual([]);
});

for (const mode of ['view', 'session'] as const) test(`${mode} ABA synchronously retires the local still and OCR but benign updates keep the review`, async ({ page }) => {
  await holdPreviewOcr(page);
  const preview = await open(page, { surface: 'window' }, true);
  const attempted = await previewNetworkProbe(page);
  await preview.getByRole('button', { name: 'Choose a window' }).click();
  const frame = preview.getByRole('img', { name: 'Local snapshot of the chosen window' });
  await expect(frame).toBeVisible();
  const oldCanvas = (await frame.elementHandle())!;
  await frame.click({ position: { x: 40, y: 45 } });
  await expect(preview.getByText(/Frame position: 40, 45/)).toBeVisible();
  await preview.getByRole('button', { name: 'Read English text locally' }).click();
  await expect.poll(() => ownerOcrCounts(page)).toEqual([1, 0, true, 3, 0, false]);
  await page.evaluate(() => (window as any).__ownerOcrTest.deliver('OWNER A LOCAL OCR'));
  const recognized = preview.getByLabel('Recognized window text');
  await expect(recognized).toHaveValue('OWNER A LOCAL OCR');
  await expect.poll(() => ownerOcrCounts(page)).toEqual([1, 1, true, 3, 3, true]);

  // Same owner/view store notifications and a title update are not a change
  // of review owner: the exact image and text must remain available.
  await page.evaluate(async a => {
    const path = '/src/store/useAgentStore.ts';
    const { useAgentStore } = await import(path);
    const store = useAgentStore.getState();
    store.updateSession(a, { title: 'Updated preview owner A' });
    store.setCurrentSession(a);
    store.setView('workspace');
  }, PREVIEW_A);
  await expect(preview).toBeVisible();
  await expect(recognized).toHaveValue('OWNER A LOCAL OCR');
  expect(await oldCanvas.evaluate(el => {
    const canvas = el as HTMLCanvasElement;
    return [canvas.isConnected, canvas.width, canvas.height];
  })).toEqual([true, 320, 180]);

  expect(await transitionPreviewOwner(page, mode)).toEqual({
    before: { open: true, size: [320, 180] },
    retired: { open: false, size: [0, 0] },
    after: { open: false, size: [0, 0] },
    current: PREVIEW_A,
  });
  await reopenEmptyPreview(page);
  expect(await oldCanvas.evaluate(el => [(el as HTMLCanvasElement).width, (el as HTMLCanvasElement).height])).toEqual([0, 0]);
  expect(await pickerCounts(page)).toEqual([1, 1]);
  expect(await ownerOcrCounts(page)).toEqual([1, 1, true, 3, 3, true]);
  expect(attempted).toEqual([]);
});

test('a same-task owner transition retires an explicitly opening dialog before it can appear', async ({ page }) => {
  const preview = await open(page, { surface: 'window' }, true);
  const attempted = await previewNetworkProbe(page);
  await preview.getByRole('button', { name: 'Close preview' }).click();
  await expect(page.locator(PREVIEW_DIALOG)).toHaveCount(0);
  for (const mode of ['view', 'session'] as const) {
    await page.evaluate(async ({ mode, a, b }) => {
      const path = '/src/store/useAgentStore.ts';
      const { useAgentStore } = await import(path);
      const store = useAgentStore.getState();
      const trigger = Array.from(document.querySelectorAll('button')).find(button => button.textContent?.trim() === 'Window preview')!;
      trigger.click();
      if (mode === 'view') {
        store.setView('settings'); trigger.click(); store.setView('workspace');
      } else {
        store.setCurrentSession(b); trigger.click(); store.setCurrentSession(a);
      }
    }, { mode, a: PREVIEW_A, b: PREVIEW_B });
    // Check after the React commit opportunity, not only while the dialog
    // is still absent before the opening update can render.
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await expect(page.locator(PREVIEW_DIALOG)).toHaveCount(0);
  }
  await reopenEmptyPreview(page);
  expect(await pickerCounts(page)).toEqual([0, 0]);
  expect(attempted).toEqual([]);
});

test('late picker resolution after a same-task view ABA stops the old stream without restoring a preview', async ({ page }) => {
  const preview = await open(page, { surface: 'window', delay: true }, true);
  const attempted = await previewNetworkProbe(page);
  await preview.getByRole('button', { name: 'Choose a window' }).click();
  expect(await pickerCounts(page)).toEqual([1, 0]);
  expect(await transitionPreviewOwner(page, 'view')).toEqual({
    before: { open: true, size: null }, retired: { open: false, size: null },
    after: { open: false, size: null }, current: PREVIEW_A,
  });
  await reopenEmptyPreview(page);
  expect(await pickerCounts(page)).toEqual([1, 0]);
  await page.evaluate(() => (window as any).__windowTest.resolve());
  await expect.poll(() => pickerCounts(page)).toEqual([1, 1]);
  await expect(preview.getByRole('img')).toHaveCount(0);
  await expect(preview.getByLabel('Recognized window text')).toHaveCount(0);
  await expect(preview.getByText(/Frame position:/)).toHaveCount(0);
  expect(attempted).toEqual([]);
});

test('pending OCR retires on session ABA and its terminated worker cannot publish into a fresh explicit review', async ({ page }) => {
  await holdPreviewOcr(page);
  const preview = await open(page, { surface: 'window' }, true);
  const attempted = await previewNetworkProbe(page);
  await preview.getByRole('button', { name: 'Choose a window' }).click();
  await expect(preview.getByRole('img')).toBeVisible();
  await preview.getByRole('button', { name: 'Read English text locally' }).click();
  await expect.poll(() => ownerOcrCounts(page)).toEqual([1, 0, true, 3, 0, false]);
  expect(await transitionPreviewOwner(page, 'session')).toEqual({
    before: { open: true, size: [320, 180] },
    retired: { open: false, size: [0, 0] },
    after: { open: false, size: [0, 0] },
    current: PREVIEW_A,
  });
  await expect.poll(() => ownerOcrCounts(page)).toEqual([1, 1, true, 3, 3, true]);
  await reopenEmptyPreview(page);
  await page.evaluate(() => (window as any).__ownerOcrTest.deliver('STALE SESSION A OCR'));
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  await expect(preview.getByLabel('Recognized window text')).toHaveCount(0);
  await expect(preview.getByRole('img')).toHaveCount(0);
  await expect(preview.getByText(/Frame position:/)).toHaveCount(0);
  expect(await pickerCounts(page)).toEqual([1, 1]);
  expect(await ownerOcrCounts(page)).toEqual([1, 1, true, 3, 3, true]);
  expect(attempted).toEqual([]);
});

// The held status reply substitutes only the existing read-only native IPC.
// No real native picker, screen capture, OCR or provider is invoked.
async function installHeldNativeStatus(page: Page) {
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'userAgent', { configurable: true, value: 'Windows synthetic status fixture' });
    const calls: string[] = [], unexpected: string[] = [], pending: ((value: unknown) => void)[] = [];
    Object.assign(window, {
      __TAURI_INTERNALS__: {
        invoke: (command: string, args: Record<string, unknown> = {}) => {
          if (command !== 'native_window_preview_state' || Object.keys(args).length !== 0) {
            unexpected.push(command); return Promise.reject(new Error('Unexpected status fixture IPC'));
          }
          calls.push(command);
          return new Promise(resolve => { pending.push(resolve); });
        },
      },
      manusPreviewStatusProbe: {
        snapshot: () => ({ calls: [...calls], unexpected: [...unexpected] }),
        settle: (ordinal: number, value: unknown) => pending[ordinal - 1](value),
      },
    });
  });
}
const statusProbe = (page: Page) => page.evaluate(() => (window as any).manusPreviewStatusProbe.snapshot() as { calls: string[]; unexpected: string[] });
async function settleNativeStatus(page: Page, ordinal: number, value: unknown) {
  await page.evaluate(async ({ ordinal, value }) => {
    (window as any).manusPreviewStatusProbe.settle(ordinal, value);
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  }, { ordinal, value });
}
async function expectOnlyStatusCalls(page: Page, count: number) {
  await expect.poll(() => statusProbe(page)).toEqual({ calls: Array(count).fill('native_window_preview_state'), unexpected: [] });
  expect(await pickerCounts(page)).toEqual([0, 0]);
}
const nativeChoose = (preview: ReturnType<Page['getByRole']>) => preview.getByRole('button', { name: 'Choose a Windows window (11 24H2+)' });
const webviewChoose = (preview: ReturnType<Page['getByRole']>) => preview.getByRole('button', { name: 'Choose via WebView picker' });
const checkStatus = (preview: ReturnType<Page['getByRole']>) => preview.getByRole('button', { name: 'Check capture status again' });

test('an explicit active native status recheck waits without any capture, never polls, and restores local focus', async ({ page }) => {
  const preview = await open(page, { surface: 'window' }, true, installHeldNativeStatus);
  const attempted = await previewNetworkProbe(page);
  const status = preview.getByRole('status');
  await expectOnlyStatusCalls(page, 1);
  await expect(status).toHaveText('Checking the native capture state…');
  await expect(nativeChoose(preview)).toBeDisabled();
  await expect(webviewChoose(preview)).toBeDisabled();
  await expect(checkStatus(preview)).toHaveCount(0);
  await settleNativeStatus(page, 1, 'active');
  await expect(status).toContainText('still active');
  await expect(checkStatus(preview)).toBeEnabled();
  await expectOnlyStatusCalls(page, 1);
  await checkStatus(preview).focus();
  await page.keyboard.press('Enter');
  await expectOnlyStatusCalls(page, 2);
  const pending = preview.getByRole('button', { name: 'Checking capture status…' });
  await expect(pending).toHaveAttribute('aria-disabled', 'true');
  await expect(pending).toBeFocused();
  await expect(status).toHaveText('Checking the native capture state…');
  await expect(nativeChoose(preview)).toBeDisabled();
  await expect(webviewChoose(preview)).toBeDisabled();
  // Even a direct second DOM click on the same control cannot duplicate the lease.
  await pending.evaluate(button => (button as HTMLButtonElement).click());
  await expectOnlyStatusCalls(page, 2);
  await settleNativeStatus(page, 2, 'active');
  await expect(checkStatus(preview)).toBeFocused();
  await expect(nativeChoose(preview)).toBeDisabled();
  await expect(webviewChoose(preview)).toBeDisabled();
  await expectOnlyStatusCalls(page, 2);
  await page.keyboard.press('Enter');
  await expectOnlyStatusCalls(page, 3);
  await settleNativeStatus(page, 3, 'ready');
  await expect(nativeChoose(preview)).toBeEnabled();
  await expect(webviewChoose(preview)).toBeEnabled();
  await expect(checkStatus(preview)).toHaveCount(0);
  await expect(preview.getByRole('button', { name: 'Close preview' })).toBeFocused();
  await expect(preview.getByRole('img')).toHaveCount(0);
  await expect(preview.getByLabel('Recognized window text')).toHaveCount(0);
  await expectOnlyStatusCalls(page, 3);
  expect(attempted).toEqual([]);
});

for (const mode of ['view', 'session'] as const) test(`native status retry ignores late reply after ${mode} ABA and keeps terminal native state blocked`, async ({ page }) => {
  const preview = await open(page, { surface: 'window' }, true, installHeldNativeStatus);
  const attempted = await previewNetworkProbe(page);
  await expectOnlyStatusCalls(page, 1);
  await settleNativeStatus(page, 1, 'active');
  await checkStatus(preview).click();
  await expectOnlyStatusCalls(page, 2);
  const retired = await page.evaluate(async ({ mode, a, b, selector }) => {
    const path = '/src/store/useAgentStore.ts';
    const { useAgentStore } = await import(path);
    const store = useAgentStore.getState();
    const dialog = document.querySelector<HTMLDialogElement>(selector)!;
    const retry = Array.from(dialog.querySelectorAll('button')).find(button => button.textContent?.trim() === 'Checking capture status…')!;
    const before = dialog.open;
    if (mode === 'view') { store.setView('settings'); retry.click(); store.setView('workspace'); }
    else { store.setCurrentSession(b); retry.click(); store.setCurrentSession(a); }
    return { before, retired: !dialog.open, current: useAgentStore.getState().currentSessionId };
  }, { mode, a: PREVIEW_A, b: PREVIEW_B, selector: PREVIEW_DIALOG });
  expect(retired).toEqual({ before: true, retired: true, current: PREVIEW_A });
  await expectOnlyStatusCalls(page, 2);
  const fresh = await reopenEmptyPreview(page);
  await expectOnlyStatusCalls(page, 3);
  await settleNativeStatus(page, 2, 'ready'); // late retired request must not unlock the new review
  await expect(fresh.getByRole('status')).toHaveText('Checking the native capture state…');
  await expect(nativeChoose(fresh)).toBeDisabled();
  await expect(webviewChoose(fresh)).toBeDisabled();
  await expectOnlyStatusCalls(page, 3);
  await settleNativeStatus(page, 3, 'active');
  await checkStatus(fresh).click();
  await expectOnlyStatusCalls(page, 4);
  await settleNativeStatus(page, 4, mode === 'view' ? 'restart-required' : 'not-a-known-native-state');
  await expect(fresh.getByRole('status')).toContainText(mode === 'view' ? 'Windows did not confirm capture stopped' : 'Manus could not verify that native capture stopped');
  await expect(nativeChoose(fresh)).toBeDisabled();
  await expect(webviewChoose(fresh)).toBeDisabled();
  await expect(checkStatus(fresh)).toHaveCount(0);
  await expect(fresh.getByRole('button', { name: 'Close preview' })).toBeFocused();
  await expect(fresh.getByRole('img')).toHaveCount(0);
  await expect(fresh.getByLabel('Recognized window text')).toHaveCount(0);
  await expectOnlyStatusCalls(page, 4);
  expect(attempted).toEqual([]);
});
