import { expect, test, type Page, type Request } from '@playwright/test';

const PREVIEW_A = 'fixture-preview-owner-a', PREVIEW_B = 'fixture-preview-owner-b';
const PREVIEW_DIALOG = 'dialog[aria-labelledby="window-preview-heading"]';
type CaptureFault = 'replace-after-copy' | 'mute-after-copy' | 'end-after-copy' | 'dimension-after-copy' | 'draw-failure'
  | 'replace-during-stop' | 'stop-unverified' | 'ended-but-active' | 'stop-active-unavailable' | 'late-track-after-listener-removal';
type Fixture = { surface: string | null; reject?: boolean; delay?: boolean; unavailable?: boolean; audio?: boolean; ocrText?: string;
  frameSizes?: { width: number; height: number }[]; captureFault?: CaptureFault; observeCopy?: boolean };
// The picker itself is substituted, never the app. Only a locally drawn test
// card enters Chromium's real media-stream -> video -> canvas pipeline.
async function open(page: Page, fixture: Fixture, seedOwners = false, beforeOpen?: (page: Page) => Promise<void>,
  beforeNavigate?: (page: Page, origin: string) => Promise<void>) {
  await page.addInitScript((fixture: Fixture) => {
    const state = { calls: 0, stopped: 0, resolve: () => {}, args: {} as DisplayMediaStreamOptions,
      copiedCanvas: null as HTMLCanvasElement | null, copyCalls: 0, ownedTracks: [] as MediaStreamTrack[],
      afterSyntheticCopy: null as (() => void) | null };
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
      state.ownedTracks.push(track);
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
      let replacementMade = false;
      function replaceReturnedTrack() {
        if (replacementMade) return;
        replacementMade = true;
        // Another genuine *local synthetic card* track, same dimensions and
        // reported window surface. Not an OS window or desktop test.
        const replacement = card.captureStream(20).getVideoTracks()[0];
        const replacementSettings = replacement.getSettings.bind(replacement);
        replacement.getSettings = () => ({ ...replacementSettings(), displaySurface: 'window' });
        const stopReplacement = replacement.stop.bind(replacement);
        replacement.stop = () => { state.stopped++; stopReplacement(); };
        state.ownedTracks.push(replacement);
        stream.removeTrack(track);
        stream.addTrack(replacement);
      }
      track.stop = () => {
        clearInterval(interval); state.stopped++;
        if (fixture.captureFault === 'replace-during-stop') replaceReturnedTrack();
        stop(); // always stop the actual synthetic track even on refusal
        if (fixture.captureFault === 'stop-unverified') throw new Error('Synthetic stop reporting failure.');
        if (fixture.captureFault === 'ended-but-active')
          Object.defineProperty(stream, 'active', { configurable: true, get: () => true });
        if (fixture.captureFault === 'stop-active-unavailable')
          Object.defineProperty(stream, 'active', { configurable: true, get: () => { throw new Error('Synthetic stream inactivity unavailable.'); } });
      };
      if (fixture.captureFault === 'late-track-after-listener-removal') {
        const removeListener = stream.removeEventListener.bind(stream);
        stream.removeEventListener = ((...args: Parameters<EventTarget['removeEventListener']>) => {
          removeListener(...args);
          // At this point the intended two listeners have been removed.
          // The returned stream changes even though no mutation event
          // remains observable by the app's retired listeners.
          if (args[0] === 'removetrack') replaceReturnedTrack();
        }) as typeof stream.removeEventListener;
      }
      if (fixture.captureFault || fixture.observeCopy) {
        const draw = CanvasRenderingContext2D.prototype.drawImage;
        CanvasRenderingContext2D.prototype.drawImage = function (this: CanvasRenderingContext2D, ...args: any[]) {
          Reflect.apply(draw, this, args);
          const source = args[0];
          if (!(source instanceof HTMLVideoElement) || source.srcObject !== stream) return;
          state.copiedCanvas = this.canvas; state.copyCalls++;
          // Apply a deterministic synthetic host change after genuine
          // video->canvas drawing but before the product can publish.
          switch (fixture.captureFault) {
            case 'replace-after-copy': replaceReturnedTrack(); break;
            case 'mute-after-copy': Object.defineProperty(track, 'muted', { configurable: true, get: () => true }); break;
            case 'end-after-copy': stop(); break; // underlying real track ends, app still owns cleanup
            case 'dimension-after-copy': Object.defineProperty(source, 'videoWidth', { configurable: true, get: () => size.width + 1 }); break;
            case 'draw-failure': throw new Error('Synthetic drawing failure after local copy.');
          }
          const after = state.afterSyntheticCopy; state.afterSyntheticCopy = null; after?.();
        } as typeof draw;
      }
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
  await beforeNavigate?.(page, origin); // opt-in strict external-vision fixtures only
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
for (const fault of ['replace-after-copy', 'mute-after-copy', 'end-after-copy', 'dimension-after-copy', 'draw-failure', 'replace-during-stop'] as const) {
  test('refuses stale local still on ' + fault + ' and stops every observed owned track', async ({ page }) => {
    const preview = await open(page, { surface: 'window', captureFault: fault });
    await preview.getByRole('button', { name: 'Choose a window' }).click();
    const status = preview.getByRole('status');
    await expect(status).toHaveText(fault === 'draw-failure'
      ? 'No preview: the host could not share a single window.'
      : 'The selected window stream changed or is no longer available.');
    await expect(preview.getByRole('img')).toHaveCount(0);
    await expect(preview.getByRole('button', { name: 'Read English text locally' })).toHaveCount(0);
    const report = await page.evaluate(() => {
      const s = (window as any).__windowTest;
      return { calls: s.calls, copies: s.copyCalls, stops: s.stopped,
        owned: s.ownedTracks.map((t: MediaStreamTrack) => t.readyState),
        discarded: s.copiedCanvas && [s.copiedCanvas.width, s.copiedCanvas.height] };
    });
    const two = fault === 'replace-after-copy' || fault === 'replace-during-stop';
    expect(report).toEqual({ calls: 1, copies: 1, stops: two ? 2 : 1,
      owned: two ? ['ended', 'ended'] : ['ended'], discarded: [0, 0] });
  });
}
for (const fault of ['stop-unverified', 'ended-but-active', 'stop-active-unavailable', 'late-track-after-listener-removal'] as const) {
  test('unconfirmed browser stop on ' + fault + ' discards local still and refuses another picker for this document', async ({ page }) => {
    const preview = await open(page, { surface: 'window', captureFault: fault });
    const choose = preview.getByRole('button', { name: 'Choose a window' });
    await choose.click();
    const status = preview.getByRole('status');
    const refused = 'Window sharing did not confirm it stopped. Close the sharing indicator and reopen Manus before trying again.';
    await expect(status).toHaveText(refused);
    await expect(preview.getByRole('img')).toHaveCount(0);
    await expect(preview.getByRole('button', { name: 'Read English text locally' })).toHaveCount(0);
    const report = await page.evaluate(() => {
      const s = (window as any).__windowTest;
      return { calls: s.calls, copies: s.copyCalls, stops: s.stopped,
        owned: s.ownedTracks.map((t: MediaStreamTrack) => t.readyState),
        discarded: s.copiedCanvas && [s.copiedCanvas.width, s.copiedCanvas.height] };
    });
    const late = fault === 'late-track-after-listener-removal';
    // Each real synthetic track ended; deliberately contradictory or late
    // host observations prevent any claim of a confirmed stop.
    expect(report).toEqual({ calls: 1, copies: 1, stops: late ? 2 : 1,
      owned: late ? ['ended', 'ended'] : ['ended'], discarded: [0, 0] });
    await choose.click();
    await expect(status).toHaveText(refused);
    await expect(preview.getByRole('img')).toHaveCount(0);
    expect(await page.evaluate(() => (window as any).__windowTest.calls)).toBe(1);
  });
}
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
  await expect(preview.getByRole('checkbox',{name:'Highlight recognized lines during the next local read'})).not.toBeChecked();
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
    await expect(preview.getByTestId('window-ocr-line-regions')).toHaveCount(0);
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

// Diagnostic only: observe the already requested three exact local assets,
// the selected fixture canvas and the existing actual Worker subclass. No
// fetch, cache, asset mock, retry, OCR reply, product action or timeout change.
// Each report is a closed bounded projection, never pixels/text/URL/error bytes.
type OcrStartupTrace='__ocrTest'|'__ownerOcrTest';
type OcrAssetLane='worker'|'core'|'english';
type OcrRequestReceipt={ordinal:number;read:number;lane:OcrAssetLane;method:'get'|'other';
  startedMs:number;status:number|null;responseMs:number|null;finishedMs:number|null;failedMs:number|null};
// Never print an arbitrary object returned by the page-global fixture
// marker. Reconstruct only the known diagnostic shape and bounded values in
// the test process. A malformed/unavailable observation is not evidence.
function projectOcrStartupObservation(input:unknown):Record<string,unknown>{
  const shapeUnavailable={observation:'shape-unavailable'};
  const fail=():never=>{throw Error('Invalid OCR startup diagnostic shape');};
  const record=(value:unknown,keys:readonly string[]):Record<string,unknown>=>{
    if(!value||typeof value!=='object'||Object.getPrototypeOf(value)!==Object.prototype)return fail();
    const actual=Reflect.ownKeys(value);
    if(actual.length!==keys.length||!keys.every(key=>actual.includes(key)))return fail();
    const out:Record<string,unknown>={};
    for(const key of keys){
      const descriptor=Object.getOwnPropertyDescriptor(value,key);
      if(!descriptor?.enumerable||!Object.hasOwn(descriptor,'value'))return fail();
      out[key]=descriptor.value;
    }
    return out;
  };
  const enumeration=(value:unknown,values:readonly string[]):string=>{
    const match=values.find(item=>item===value);
    if(match===undefined)return fail();return match;
  };
  const bool=(value:unknown):boolean=>typeof value==='boolean'?value:fail();
  const nullableBool=(value:unknown):boolean|null=>value===null?null:bool(value);
  const integer=(value:unknown,max:number):number=>
    typeof value==='number'&&Number.isInteger(value)&&value>=0&&value<=max?value:fail();
  const nullableInt=(value:unknown,max:number):number|null=>value===null?null:integer(value,max);
  const list=(value:unknown,max:number):unknown[]=>{
    if(!Array.isArray(value)||Object.getPrototypeOf(value)!==Array.prototype||value.length>max||
      Reflect.ownKeys(value).length!==value.length+1)return fail();
    const out:unknown[]=[];
    for(let i=0;i<value.length;i++){
      const descriptor=Object.getOwnPropertyDescriptor(value,String(i));
      if(!descriptor?.enumerable||!Object.hasOwn(descriptor,'value'))return fail();
      out.push(descriptor.value);
    }
    return out;
  };
  try{
    const name=input!==null&&typeof input==='object'?Object.getOwnPropertyDescriptor(input,'observation'):undefined;
    if(!name||!Object.hasOwn(name,'value')||name.value!=='current-document'){
      const value=record(input,['observation']);
      return {observation:enumeration(value.observation,['document-marker-absent','document-context-unavailable','report-observation-deadline'])};
    }
    const value=record(input,['observation','ownerEvidence','originalOwner','currentOwner','samePersistedOwner',
      'dialogCurrent','modal','frameCurrent','dimensions','expected320x180','visibleDocument','status','statusPresent',
      'cancelCount','cancelPresent','readDisabled','recognizedCount','toBlob','worker']);
    const owners=['storage-absent','no-session','unique-session','unverified'];
    const originalOwner=enumeration(value.originalOwner,owners),currentOwner=enumeration(value.currentOwner,owners);
    const samePersistedOwner=nullableBool(value.samePersistedOwner);
    const known=(owner:string)=>owner==='no-session'||owner==='unique-session';
    if((known(originalOwner)&&known(currentOwner))!==(samePersistedOwner!==null)||
       (samePersistedOwner===true&&originalOwner!==currentOwner))return fail();
    const dimensions=list(value.dimensions,2);if(dimensions.length!==2)return fail();
    const width=nullableInt(dimensions[0],960),height=nullableInt(dimensions[1],640);
    const expected320x180=bool(value.expected320x180);
    if(expected320x180!==(width===320&&height===180))return fail();
    const toBlob=record(value.toBlob,['wrapped','overflow','rows']);
    const rows=list(toBlob.rows,4).map((source,index)=>{
      const row=record(source,['ordinal','enteredMs','returned','threw','callbackCount','callbackMs','blob']);
      const ordinal=integer(row.ordinal,4),enteredMs=integer(row.enteredMs,120_000),returned=bool(row.returned),threw=bool(row.threw);
      const callbackCount=integer(row.callbackCount,4),callbackMs=nullableInt(row.callbackMs,120_000);
      const blob=enumeration(row.blob,['not-called','null','bounded','other']);
      if(ordinal!==index+1||(returned&&threw)||
         (callbackCount===0)!==(callbackMs===null)||(callbackCount===0)!==(blob==='not-called'))return fail();
      return {ordinal,enteredMs,returned,threw,callbackCount,callbackMs,blob};
    });
    const worker=value.worker===null?null:record(value.worker,['attempts','returned','terminated','submissionReady','urlsCreated','urlsRevoked','allRevoked']);
    return {observation:'current-document',ownerEvidence:enumeration(value.ownerEvidence,['persisted-owner-only']),
      originalOwner,currentOwner,samePersistedOwner,dialogCurrent:bool(value.dialogCurrent),modal:bool(value.modal),
      frameCurrent:bool(value.frameCurrent),dimensions:[width,height],expected320x180,visibleDocument:bool(value.visibleDocument),
      status:enumeration(value.status,['reading','success','empty','snapshot-unavailable','asset-unverified','worker-start-refused',
        'engine-init-refused','recognition-refused','extraction-refused','submission-refused','product-deadline','cancelling','cancelled','other','absent']),
      statusPresent:bool(value.statusPresent),cancelCount:nullableInt(value.cancelCount,24),cancelPresent:bool(value.cancelPresent),
      readDisabled:nullableBool(value.readDisabled),recognizedCount:nullableInt(value.recognizedCount,24),
      toBlob:{wrapped:bool(toBlob.wrapped),overflow:bool(toBlob.overflow),rows},
      worker:worker?{attempts:nullableInt(worker.attempts,24),returned:nullableInt(worker.returned,24),
        terminated:nullableInt(worker.terminated,24),submissionReady:bool(worker.submissionReady),
        urlsCreated:nullableInt(worker.urlsCreated,24),urlsRevoked:nullableInt(worker.urlsRevoked,24),allRevoked:nullableBool(worker.allRevoked)}:null};
  }catch{return shapeUnavailable;}
}

async function observeOcrStartup(page:Page,fixture:'discard'|'natural',traceName:OcrStartupTrace){
  const origin=new URL(page.url()).origin,epoch=performance.now();
  const tick=()=>Math.min(120_000,Math.max(0,Math.floor(performance.now()-epoch)));
  const paths=new Map<string,OcrAssetLane>([
    ['/__manus-local-ocr/worker.min.js','worker'],
    ['/__manus-local-ocr/tesseract-core-lstm.wasm.js','core'],
    ['/__manus-local-ocr/eng.traineddata.gz','english'],
  ]);
  const rows:OcrRequestReceipt[]=[],byRequest=new Map<Request,OcrRequestReceipt>();
  let read=0,overflow=false,navigations=0;
  page.on('framenavigated',frame=>{if(frame===page.mainFrame())navigations=Math.min(16,navigations+1);});
  page.on('request',request=>{
    try{
      const url=new URL(request.url()),lane=paths.get(url.pathname);
      if(url.origin!==origin||url.search||url.hash||!lane)return;
      if(rows.length>=12){overflow=true;return;}
      const row:OcrRequestReceipt={ordinal:rows.length+1,read,lane,method:request.method()==='GET'?'get':'other',
        startedMs:tick(),status:null,responseMs:null,finishedMs:null,failedMs:null};
      rows.push(row);byRequest.set(request,row);
    }catch{/* unsupported observation does not change the fixture */}
  });
  page.on('response',response=>{
    const row=byRequest.get(response.request());if(!row)return;
    const status=response.status();row.status=Number.isInteger(status)&&status>=100&&status<=599?status:null;row.responseMs=tick();
  });
  page.on('requestfinished',request=>{const row=byRequest.get(request);if(row)row.finishedMs=tick();});
  page.on('requestfailed',request=>{const row=byRequest.get(request);if(row)row.failedMs=tick();});

  // The only method instrumentation is on the exact already captured
  // synthetic canvas. Forward the genuine native call and callback; no
  // inspection, change, copy or logging of the Blob contents.
  let bound=false;
  try{
    bound=await page.evaluate(()=>{
      const roots=document.querySelectorAll<HTMLDialogElement>('dialog[aria-labelledby="window-preview-heading"]');
      if(roots.length!==1)return false;
      const root=roots[0],frames=root.querySelectorAll<HTMLCanvasElement>('canvas[aria-label="Local snapshot of the chosen window"]');
      if(!root.open||frames.length!==1||!frames[0].isConnected)return false;
      const canvas=frames[0],epoch=performance.now();
      const tick=()=>Math.min(120_000,Math.max(0,Math.floor(performance.now()-epoch)));
      const toBlobRows:Array<{ordinal:number;enteredMs:number;returned:boolean;threw:boolean;
        callbackCount:number;callbackMs:number|null;blob:'not-called'|'null'|'bounded'|'other'}>=[];
      const persistedOwner=()=>{
        try{
          const raw=localStorage.getItem('manus-agent-store');
          if(raw===null)return {kind:'storage-absent',id:null};
          const state=JSON.parse(raw)?.state,id=state?.currentSessionId;
          if(id===null)return {kind:'no-session',id:null};
          if(typeof id==='string'&&id&&Array.isArray(state.sessions)&&
            state.sessions.filter((session:{id?:unknown})=>session?.id===id).length===1)return {kind:'unique-session',id};
        }catch{/* unavailable storage is not live-owner evidence */}
        return {kind:'unverified',id:null};
      };
      const originalOwner=persistedOwner();
      const statusNames=new Map<string,string>([
        ['Reading visible English text locally…','reading'],
        ['Text read locally. Nothing was sent to your chat or model.','success'],
        ['No readable English text was found in this snapshot.','empty'],
        ['No snapshot is available to read.','snapshot-unavailable'],
        ['Local OCR could not verify its bundled assets.','asset-unverified'],
        ['Local OCR isolated worker could not start.','worker-start-refused'],
        ['Local OCR could not initialize its packaged engine.','engine-init-refused'],
        ['Local OCR could not recognize text in this host.','recognition-refused'],
        ['Local text extraction could not run in this host.','extraction-refused'],
        ['The current snapshot could not be read locally.','submission-refused'],
        ['Local text extraction took too long. Try a clearly readable window.','product-deadline'],
        ['Cancelling local text reading…','cancelling'],
        ['Text reading cancelled. Snapshot kept. No new window was requested.','cancelled'],
      ]);
      const present=(el:Element|null)=>!!el&&el.isConnected&&el.getClientRects().length>0&&getComputedStyle(el).visibility==='visible';
      const count=(n:unknown)=>typeof n==='number'&&Number.isInteger(n)&&n>=0&&n<=24?n:null;
      let wrapped=false,overflow=false;
      const native=canvas.toBlob;
      if(typeof native==='function'&&!Object.hasOwn(canvas,'toBlob')){
        try{
          Object.defineProperty(canvas,'toBlob',{configurable:true,writable:true,value:function(this:HTMLCanvasElement,...args:Parameters<HTMLCanvasElement['toBlob']>){
            if(this!==canvas||typeof args[0]!=='function')return Reflect.apply(native,this,args);
            if(toBlobRows.length>=4){overflow=true;return Reflect.apply(native,this,args);}
            const row:typeof toBlobRows[number]={ordinal:toBlobRows.length+1,enteredMs:tick(),returned:false,threw:false,
              callbackCount:0,callbackMs:null,blob:'not-called'};
            toBlobRows.push(row);
            const callback=args[0];
            const relay=function(this:unknown,blob:Blob|null){
              try{
                row.callbackCount=Math.min(4,row.callbackCount+1);row.callbackMs=tick();
                row.blob=blob===null?'null':blob instanceof Blob&&blob.size>0&&blob.size<=3_000_000?'bounded':'other';
              }catch{/* an unavailable observation cannot suppress the genuine callback */}
              return Reflect.apply(callback,this,[blob]);
            };
            try{const result=Reflect.apply(native,this,[relay,...args.slice(1)]);row.returned=true;return result;}
            catch(error){row.threw=true;throw error;}
          }});
          wrapped=true;
        }catch{/* retain baseline native behavior if instrumentation unavailable */}
      }
      const snapshot=(traceName:OcrStartupTrace)=>{
        const currentOwner=persistedOwner(),known=(kind:string)=>kind==='no-session'||kind==='unique-session';
        const status=root.querySelector('#window-preview-status');
        const controls=[...root.querySelectorAll('button')];
        const cancel=controls.filter(el=>['Cancel reading (keep snapshot)','Cancelling reading…'].includes(el.textContent?.trim()??''));
        const readControls=controls.filter(el=>['Read English text locally','Reading text…'].includes(el.textContent?.trim()??''));
        const trace=(window as any)[traceName],created=trace?.created,revoked=trace?.revoked;
        const exactRoot=document.querySelectorAll('dialog[aria-labelledby="window-preview-heading"]');
        const exactFrames=root.querySelectorAll('canvas[aria-label="Local snapshot of the chosen window"]');
        let modal=false;try{modal=root.matches(':modal');}catch{/* unavailable */}
        return {observation:'current-document',ownerEvidence:'persisted-owner-only',
          originalOwner:originalOwner.kind,currentOwner:currentOwner.kind,
          samePersistedOwner:known(originalOwner.kind)&&known(currentOwner.kind)?originalOwner.kind===currentOwner.kind&&originalOwner.id===currentOwner.id:null,
          dialogCurrent:exactRoot.length===1&&exactRoot[0]===root&&root.isConnected,modal:root.open&&modal,
          frameCurrent:exactFrames.length===1&&exactFrames[0]===canvas&&canvas.isConnected,
          dimensions:[Number.isInteger(canvas.width)&&canvas.width>=0&&canvas.width<=960?canvas.width:null,
            Number.isInteger(canvas.height)&&canvas.height>=0&&canvas.height<=640?canvas.height:null],
          // These are fixed synthetic dimensions, not image bytes.
          expected320x180:canvas.width===320&&canvas.height===180,visibleDocument:!document.hidden&&document.visibilityState==='visible',
          status:status?statusNames.get(status.textContent??'')??'other':'absent',statusPresent:present(status),
          cancelCount:count(cancel.length),cancelPresent:cancel.some(present),readDisabled:readControls.length===1?readControls[0].disabled:null,
          recognizedCount:count(root.querySelectorAll('textarea[aria-label="Recognized window text"]').length),
          toBlob:{wrapped,overflow,rows:toBlobRows.map(row=>({...row}))},
          worker:trace?{attempts:count(trace.constructorAttempts),returned:count(trace.started),terminated:count(trace.terminated),
            submissionReady:typeof(traceName==='__ocrTest'?trace.deliverLate:trace.deliver)==='function',
            urlsCreated:Array.isArray(created)?count(created.length):null,urlsRevoked:Array.isArray(revoked)?count(revoked.length):null,
            allRevoked:Array.isArray(created)&&Array.isArray(revoked)?created.every(url=>revoked.includes(url)):null}:null};
      };
      // Disposable test page only; no app state/persistence or subsequent use.
      (window as any).__ocrStartupDiagnostic={snapshot};return true;
    });
  }catch{/* diagnostic installation failure cannot replace an original assertion */}

  return {
    begin(index:number){read=index;},
    async report(){
      // Freeze the test-process evidence immediately at the original failed
      // assertion. A subsequent page snapshot is a separate post-cutoff
      // observation, not proof of page state at this earlier instant.
      const cutoff=Object.freeze({failedRead:read,elapsedMs:tick(),bound,overflow,navigations,
        requests:Object.freeze(rows.map(row=>Object.freeze({...row})))});
      try{
        let timer:ReturnType<typeof setTimeout>|undefined;
        let raw:unknown;
        try{
          const pending=page.evaluate(name=>{
            const state=(window as any).__ocrStartupDiagnostic;
            return state?.snapshot?state.snapshot(name):{observation:'document-marker-absent'};
          },traceName).catch(()=>({observation:'document-context-unavailable'}));
          const deadline=new Promise<unknown>(resolve=>{
            timer=setTimeout(()=>resolve({observation:'report-observation-deadline'}),500);
          });
          raw=await Promise.race([pending,deadline]);
        }finally{if(timer!==undefined)clearTimeout(timer);}
        const receiptReceivedMs=tick(),observation=projectOcrStartupObservation(raw);
        const published=JSON.stringify({schema:'ocr-preworker-failure-v2',fixture,cutoff,
          postCutoffPageReceipt:{receiptReceivedMs,observation}});
        if(published.length>8192)throw Error('OCR startup diagnostic bound');
        console.log('OCR_PREWORKER_DIAGNOSTIC '+published);
      }catch{
        // Neither raw exception nor synthetic text leaves this report.
        console.log('OCR_PREWORKER_DIAGNOSTIC '+JSON.stringify({schema:'ocr-preworker-failure-v2',fixture,cutoff,
          postCutoffPageReceipt:{receiptReceivedMs:tick(),observation:{observation:'report-unavailable'}}}));
      }
    },
  };
}

for (const clearMode of ['close','discard'] as const) test(`${clearMode} during OCR terminates the worker and clears the snapshot`, async ({ page }) => {
  await page.addInitScript(diagnostic => {
    const NativeWorker = window.Worker;
    const trace = { constructorAttempts: 0, started: 0, terminated: 0, created: [] as string[], revoked: [] as string[], deliverLate: undefined as (() => void) | undefined };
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
        if(diagnostic&&String(url).includes('windowOcrWorker'))trace.constructorAttempts++;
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
  },clearMode==='discard');
  const preview = await open(page, { surface: 'window', ocrText: 'CANCEL TEST' });
  await preview.getByRole('button', { name: 'Choose a window' }).click();
  await expect(preview.getByRole('img')).toBeVisible();
  const diagnostic=clearMode==='discard'?await observeOcrStartup(page,'discard','__ocrTest'):undefined;
  diagnostic?.begin(1);
  await preview.getByRole('button', { name: 'Read English text locally' }).click();
  try{
    await expect.poll(() => page.evaluate(() => (window as any).__ocrTest.started)).toBe(1);
  }catch(error){try{if(diagnostic)await diagnostic.report();}finally{throw error;}}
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
async function holdPreviewOcr(page: Page,diagnostic=false) {
  await page.addInitScript(diagnostic => {
    const NativeWorker = window.Worker;
    const trace = { constructorAttempts: 0, started: 0, terminated: 0, created: [] as string[], revoked: [] as string[],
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
        if(diagnostic&&String(url).includes('windowOcrWorker'))trace.constructorAttempts++;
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
  },diagnostic);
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
  await holdPreviewOcr(page,true);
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
  const diagnostic=await observeOcrStartup(page,'natural','__ownerOcrTest');
  const startRead = async (index: number) => {
    diagnostic.begin(index);
    await read.press('Enter');
    await expect(cancel).toBeVisible();
    await expect(recognized).toHaveCount(0);
    try{
      await expect.poll(() => ownerOcrCounts(page)).toEqual([index, index - 1, true, index * 3, (index - 1) * 3, false]);
    }catch(error){try{await diagnostic.report();}finally{throw error;}}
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

// Both newly integrated local-only geometry fixtures reuse the strict
// pre-navigation synthetic route. Neither grants a FreeAPI POST allowance;
// all non-static or external attempts are blocked and counted in both owners.
// Real bundled OCR, not a synthetic worker reply: a user opts into geometry
// on the same locally drawn fixture. Only approximate line position is tested.
test('opted-in real local OCR highlights actual recognized line regions without changing the still', async ({ page }) => {
  const text = 'MANUS TEST 4271';
  const {preview,network} = await openVision(page, { surface: 'window', ocrText: text });
  const vendor: Array<{path: string; type: string}> = [];
  page.context().on('request', request => {
    const url = new URL(request.url());
    if (/worker\.min|traineddata|tesseract-core/.test(url.pathname)) vendor.push({ path: url.pathname, type: request.resourceType() });
  });
  await preview.getByRole('button', { name: 'Choose a window' }).click();
  const frame = preview.getByRole('img', { name: 'Local snapshot of the chosen window' });
  const option = preview.getByRole('checkbox', { name: 'Highlight recognized lines during the next local read' });
  const overlay = preview.getByTestId('window-ocr-line-regions');
  const recognized = preview.getByLabel('Recognized window text');
  await expect(frame).toBeVisible();
  await expect(option).not.toBeChecked();
  await expect(overlay).toHaveCount(0);
  expect(vendor).toEqual([]);
  const pixels = () => frame.evaluate(async element => {
    const canvas = element as HTMLCanvasElement;
    const data = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
    return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(data))));
  });
  const before = await pixels();
  await option.check();
  expect(vendor).toEqual([]); // opting in does not run OCR
  expect(await pickerCounts(page)).toEqual([1, 1]);
  await preview.getByRole('button', { name: 'Read English text locally' }).click();
  await expect(recognized).toHaveValue(text, { timeout: 20_000 });
  await expect(overlay).toBeVisible();
  await expect(overlay).toHaveAttribute('viewBox', '0 0 320 180');
  await expect(overlay).toHaveAttribute('aria-hidden', 'true');
  const boxes = await overlay.locator('rect').evaluateAll(nodes => nodes.map(node =>
    ['x','y','width','height'].map(key => Number(node.getAttribute(key)))));
  expect(boxes.length).toBeGreaterThan(0);
  expect(boxes.length).toBeLessThanOrEqual(128);
  expect(boxes.every(([x,y,w,h]) => [x,y,w,h].every(Number.isSafeInteger)
    && x >= 0 && y >= 0 && w > 0 && h > 0 && x+w <= 320 && y+h <= 180)).toBe(true);
  // The known drawn line begins at x24, baseline y102; test actual approximate
  // local position, not an exact engine-specific rectangle or desktop target.
  expect(boxes.some(([x,y,w,h]) => x >= 12 && x <= 60 && y >= 55 && y <= 102
    && x+w >= 120 && y+h >= 90 && y+h <= 130)).toBe(true);
  expect(await pixels()).toEqual(before);

  const verifyGeometry = async () => {
    await frame.evaluate(el => el.scrollIntoView({ block: 'center', inline: 'nearest' }));
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await expect.poll(() => preview.evaluate(dialog => {
      const canvas = dialog.querySelector('canvas')!;
      const svg = dialog.querySelector<SVGSVGElement>('[data-testid="window-ocr-line-regions"]');
      if (!svg) return { aligned: false, pointer: '', hitCanvas: false };
      const c = canvas.getBoundingClientRect(), s = svg.getBoundingClientRect();
      return { aligned: [c.left-s.left,c.top-s.top,c.width-s.width,c.height-s.height].every(delta => Math.abs(delta) <= 1),
        pointer: getComputedStyle(svg).pointerEvents,
        hitCanvas: document.elementFromPoint(c.left+c.width/2,c.top+c.height/2) === canvas };
    })).toEqual({ aligned:true,pointer:'none',hitCanvas:true });
  };
  await verifyGeometry();
  await page.setViewportSize({ width: 360, height: 420 });
  await verifyGeometry();
  expect(await pixels()).toEqual(before);
  for (const marker of ['worker.min','tesseract-core','traineddata']) {
    expect(vendor.filter(request => request.path.includes(marker)).map(request => request.type)).toEqual(['fetch']);
  }
  expect(await pickerCounts(page)).toEqual([1, 1]);
  expect(network.attempted).toEqual([]);
  expect(network.posts).toEqual([]);
  expect(network.unexpected).toEqual([]);
  await option.uncheck();
  await expect(overlay).toHaveCount(0);
  await expect(recognized).toHaveValue(text);
  expect(await pixels()).toEqual(before);
  await preview.getByRole('button', { name: 'Discard snapshot' }).click();
  await expect(frame).toHaveCount(0);
  await expect(overlay).toHaveCount(0);
  await expect(option).toHaveCount(0);
  await expect(recognized).toHaveCount(0);
  expect(await pickerCounts(page)).toEqual([1, 1]);
  expect(network.attempted).toEqual([]);
  expect(network.posts).toEqual([]);
  expect(network.unexpected).toEqual([]);
});

test('opted-in local region replies retain text when unavailable and retire with exact snapshot ownership', async ({ page }) => {
  // Substitute ONLY OCR worker replies; do not model a native picker or any
  // actual capture of a user's screen. Track the same local worker/Blob lifetime.
  await page.addInitScript(() => {
    const NativeWorker = window.Worker;
    const trace = { started: 0, terminated: 0, created: [] as string[], revoked: [] as string[],
      requests: [] as unknown[], deliver: [] as ((result: unknown) => void)[] };
    (window as any).__regionOcrTest = trace;
    const create = URL.createObjectURL.bind(URL), revoke = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = (object: Blob | MediaSource) => {
      const url = create(object);
      if (object instanceof Blob && ['text/javascript','application/octet-stream'].includes(object.type)) trace.created.push(url);
      return url;
    };
    URL.revokeObjectURL = (url: string) => {
      if (trace.created.includes(url)) trace.revoked.push(url);
      revoke(url);
    };
    window.Worker = class extends NativeWorker {
      private isOcr = false;
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options); this.isOcr = String(url).includes('windowOcrWorker');
        if (this.isOcr) trace.started++;
      }
      postMessage(data: unknown, options?: StructuredSerializeOptions | Transferable[]) {
        if (this.isOcr) {
          trace.requests.push((data as { regionDimensions?: unknown }).regionDimensions);
          trace.deliver.push(result => this.dispatchEvent(new MessageEvent('message', { data: result })));
          return;
        }
        if (Array.isArray(options)) super.postMessage(data, options);
        else super.postMessage(data, options);
      }
      terminate() { if (this.isOcr) trace.terminated++; super.terminate(); }
    };
  });
  const {preview,network} = await openVision(page, { surface: 'window', frameSizes: [{ width:1440,height:900 }] }, true);
  const choose = preview.getByRole('button', { name: 'Choose a window' });
  await choose.click();
  const frame = preview.getByRole('img', { name: 'Local snapshot of the chosen window' });
  const option = preview.getByRole('checkbox', { name: 'Highlight recognized lines during the next local read' });
  const read = preview.getByRole('button', { name: 'Read English text locally' });
  const cancel = preview.getByRole('button', { name: 'Cancel reading (keep snapshot)' });
  const overlay = preview.getByTestId('window-ocr-line-regions');
  const recognized = preview.getByLabel('Recognized window text');
  const dimensions = { width: 960, height: 600 }; // reduced local PNG, not 1440 x 900 captured frame
  const validRegion = (text: string) => ({ text, truncated: false,
    regions: { ...dimensions, status: 'available', rectangles: [{ x0:24,y0:76,x1:295,y1:104 }] } });
  const counts = () => page.evaluate(() => {
    const t = (window as any).__regionOcrTest;
    return [t.started,t.terminated,t.deliver.length,t.created.length,t.revoked.length,
      t.created.every((url: string) => t.revoked.includes(url)),t.requests];
  });
  const deliver = (index: number, result: unknown) => page.evaluate(({ index, result }) =>
    (window as any).__regionOcrTest.deliver[index](result), { index, result });
  await expect(frame).toBeVisible();
  const original = (await frame.elementHandle())!;
  await option.check();
  await read.click();
  await expect.poll(counts).toEqual([1,0,1,3,0,false,[dimensions]]);
  await cancel.click();
  await expect(preview.getByRole('status')).toHaveText('Text reading cancelled. Snapshot kept. No new window was requested.');
  await expect.poll(counts).toEqual([1,1,1,3,3,true,[dimensions]]);
  await expect(option).toBeChecked();
  await expect(overlay).toHaveCount(0);
  await expect(recognized).toHaveCount(0);
  expect(await original.evaluate(el => [(el as HTMLCanvasElement).width, (el as HTMLCanvasElement).height])).toEqual([960,600]);

  await read.click();
  await expect.poll(counts).toEqual([2,1,2,6,3,false,[dimensions,dimensions]]);
  await deliver(0, validRegion('OLD CANCELLED BOX'));
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  await expect(overlay).toHaveCount(0);
  await expect(recognized).toHaveCount(0);
  await deliver(1, { text: 'CURRENT TEXT WITHOUT POSITIONS', truncated: false,
    regions: { ...dimensions, status: 'unavailable', rectangles: [] } });
  await expect(recognized).toHaveValue('CURRENT TEXT WITHOUT POSITIONS');
  await expect(preview.getByRole('note')).toHaveText('Text read locally; recognized line positions are unavailable for this snapshot.');
  await expect(overlay).toHaveCount(0);
  await expect.poll(counts).toEqual([2,2,2,6,6,true,[dimensions,dimensions]]);

  await read.click();
  await expect.poll(counts).toEqual([3,2,3,9,6,false,[dimensions,dimensions,dimensions]]);
  await expect(recognized).toHaveCount(0);
  await expect(overlay).toHaveCount(0);
  await deliver(2, validRegion('CURRENT LOCAL BOX'));
  await expect(recognized).toHaveValue('CURRENT LOCAL BOX');
  await expect(overlay.locator('rect')).toHaveCount(1);
  await expect(preview.getByRole('note')).toContainText('Showing 1 approximate recognized line region');
  await expect.poll(counts).toEqual([3,3,3,9,9,true,[dimensions,dimensions,dimensions]]);
  expect(await pickerCounts(page)).toEqual([1, 1]);
  expect(await transitionPreviewOwner(page,'session')).toEqual({
    before:{ open:true,size:[960,600] },retired:{ open:false,size:[0,0] },
    after:{ open:false,size:[0,0] },current:PREVIEW_A,
  });
  const fresh = await reopenEmptyPreview(page);
  await deliver(2, validRegion('RETIRED OWNER BOX'));
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  await expect(fresh.getByTestId('window-ocr-line-regions')).toHaveCount(0);
  await expect(fresh.getByLabel('Recognized window text')).toHaveCount(0);
  await expect(fresh.getByRole('checkbox',{name:'Highlight recognized lines during the next local read'})).toHaveCount(0);
  expect(await pickerCounts(page)).toEqual([1,1]);
  expect(network.attempted).toEqual([]);
  expect(network.posts).toEqual([]);
  expect(network.unexpected).toEqual([]);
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

test('a same-task owner transition retires a genuinely activated opening dialog without resurrection', async ({ page }) => {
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
      (window as any).__openingGesture = null;
      // React's delegated handler on the app root receives the actual
      // trusted activation first. A window bubble listener then performs
      // the ABA in the same click task; a synthetic first click would
      // never open the new consent-gated component and be vacuous.
      const route = (event: MouseEvent) => {
        if (!event.isTrusted || !(event.target instanceof Node) || !trigger.contains(event.target)) return;
        window.removeEventListener('click', route);
        const current = () => { const state = useAgentStore.getState();return [state.view, state.currentSessionId]; };
        const before = current();
        if (mode === 'view') store.setView('settings'); else store.setCurrentSession(b);
        const away = current();
        // A stale untrusted activation while away cannot open either.
        trigger.click();
        if (mode === 'view') store.setView('workspace'); else store.setCurrentSession(a);
        (window as any).__openingGesture = { trusted: event.isTrusted, before, away, after: current() };
      };
      window.addEventListener('click', route);
    }, { mode, a: PREVIEW_A, b: PREVIEW_B });
    await page.getByRole('button', { name: 'Window preview', exact: true }).click();
    await expect.poll(() => page.evaluate(() => (window as any).__openingGesture)).toEqual({
      trusted: true, before: ['workspace', PREVIEW_A],
      away: mode === 'view' ? ['settings', PREVIEW_A] : ['workspace', PREVIEW_B],
      after: ['workspace', PREVIEW_A],
    });
    // Check after the React commit opportunity, not only while the dialog
    // is still absent before the opening update can render.
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await expect(page.locator(PREVIEW_DIALOG)).toHaveCount(0);
  }
  await reopenEmptyPreview(page);
  expect(await pickerCounts(page)).toEqual([0, 0]);
  expect(attempted).toEqual([]);
});

test('only trusted launcher and picker gestures open a local preview; untrusted reselection preserves an existing still', async ({ page }) => {
  const preview = await open(page, { surface: 'window', observeCopy: true }, true);
  const attempted = await previewNetworkProbe(page);
  await preview.getByRole('button', { name: 'Close preview' }).click();
  const launch = page.getByRole('button', { name: 'Window preview', exact: true });
  await launch.evaluate(button => (button as HTMLButtonElement).click());
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  await expect(page.locator(PREVIEW_DIALOG)).toHaveCount(0);
  expect(await pickerCounts(page)).toEqual([0, 0]);
  await launch.press('Enter');
  await expect(preview).toBeVisible();
  const choose = preview.getByRole('button', { name: 'Choose a window' });
  await choose.evaluate(button => {
    (button as HTMLButtonElement).click();
    button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  expect(await pickerCounts(page)).toEqual([0, 0]);
  await expect(preview.getByRole('img')).toHaveCount(0);
  await expect(preview.getByRole('button', { name: 'Read English text locally' })).toHaveCount(0);
  await expect(preview.getByRole('button', { name: 'Open Freefall guide' })).toHaveCount(0);
  await choose.press('Enter');
  const image = preview.getByRole('img', { name: 'Local snapshot of the chosen window' });
  await expect(image).toBeVisible();
  const exact = (await image.elementHandle())!;
  await image.click({ position: { x: 20, y: 25 } });
  await expect(preview.getByText(/Frame position: 20, 25/)).toBeVisible();
  await preview.getByRole('button', { name: 'Open Freefall guide' }).click();
  const steps = preview.getByRole('textbox', { name: 'Guide steps' });
  await preview.getByRole('button', { name: 'Add click here' }).click();
  await expect(steps).toHaveValue('click 20 25');
  await choose.evaluate(button => (button as HTMLButtonElement).click());
  await expect(image).toBeVisible();
  await expect(steps).toHaveValue('click 20 25');
  await expect(preview.getByText(/Frame position: 20, 25/)).toBeVisible();
  expect(await exact.evaluate(el => {
    const canvas = el as HTMLCanvasElement, receipt = (window as any).__windowTest;
    return [canvas.isConnected, canvas === receipt.copiedCanvas, canvas.width, canvas.height, receipt.copyCalls];
  })).toEqual([true, true, 320, 180, 1]);
  expect(await pickerCounts(page)).toEqual([1, 1]);
  expect(attempted).toEqual([]);
});

test('same-ID ambiguous session retires a pending window picker even after exact owner restoration', async ({ page }) => {
  const preview = await open(page, { surface: 'window', delay: true }, true);
  const attempted = await previewNetworkProbe(page);
  await preview.getByRole('button', { name: 'Choose a window' }).click();
  expect(await pickerCounts(page)).toEqual([1, 0]);
  const retired = await page.evaluate(async ({ a, selector }) => {
    const path = '/src/store/useAgentStore.ts';
    const { useAgentStore } = await import(path);
    const sessions = useAgentStore.getState().sessions, owner = sessions.find((session: {id:string}) => session.id === a)!;
    const root = document.querySelector<HTMLDialogElement>(selector)!;
    const before = root.open;
    useAgentStore.setState({ sessions: [...sessions, { ...owner }] });
    const duplicate = useAgentStore.getState();
    const during = [root.open, duplicate.currentSessionId, duplicate.sessions.filter((session: {id:string}) => session.id === a).length];
    useAgentStore.setState({ sessions });
    const after = useAgentStore.getState();
    return { before, during, after: [root.open, after.currentSessionId, after.sessions.filter((session: {id:string}) => session.id === a).length] };
  }, { a: PREVIEW_A, selector: PREVIEW_DIALOG });
  expect(retired).toEqual({ before: true, during: [false, PREVIEW_A, 2], after: [false, PREVIEW_A, 1] });
  const fresh = await reopenEmptyPreview(page);
  await page.evaluate(() => (window as any).__windowTest.resolve());
  await expect.poll(() => pickerCounts(page)).toEqual([1, 1]);
  await expect(fresh.getByRole('img')).toHaveCount(0);
  await expect(fresh.getByRole('button', { name: 'Read English text locally' })).toHaveCount(0);
  await expect(fresh.getByRole('button', { name: 'Open Freefall guide' })).toHaveCount(0);
  expect(attempted).toEqual([]);
});

for (const mode of ['frame-host', 'picker-control', 'nonmodal', 'browser-offer'] as const) {
  test('a retired ' + mode + ' cannot publish the returned still of an old trusted picker', async ({ page }) => {
    const preview = await open(page, { surface: 'window', delay: true, observeCopy: true }, true);
    const attempted = await previewNetworkProbe(page);
    await preview.getByRole('button', { name: 'Choose a window' }).click();
    expect(await pickerCounts(page)).toEqual([1, 0]);
    expect(await preview.evaluate((element, mode) => {
      const root = element as HTMLDialogElement;
      if (!root.open || !root.matches(':modal')) throw Error('Expected current actual synthetic modal');
      if (mode === 'nonmodal') {
        root.close(); root.show();
        return [root.open, root.matches(':modal'), root.isConnected];
      }
      if (mode === 'browser-offer') {
        const devices = navigator.mediaDevices, old = Object.getOwnPropertyDescriptor(devices, 'getDisplayMedia');
        if (!old || typeof old.value !== 'function') throw Error('Expected exact synthetic picker offer');
        // Retire the offered browser capability only after the accepted
        // picker is pending. Its already returned synthetic stream stays
        // owned and must still be stopped; no different host is introduced.
        Object.defineProperty(devices, 'getDisplayMedia', { configurable: true, value: undefined });
        (window as any).__windowTest.restoreOffer = () => Object.defineProperty(devices, 'getDisplayMedia', old);
        return [root.open, root.matches(':modal'), typeof devices.getDisplayMedia === 'undefined'];
      }
      const nodes = mode === 'frame-host'
        ? Array.from(root.querySelectorAll('div.relative.w-fit > div.w-fit.max-w-full'))
        : Array.from(root.querySelectorAll('button')).filter(button => button.textContent?.trim() === 'Choose a window');
      if (nodes.length !== 1 || !nodes[0].isConnected ||
          (mode === 'frame-host' && nodes[0].childNodes.length)) throw Error('Expected exact pending local control');
      const old = nodes[0], newer = old.cloneNode(mode === 'picker-control');
      old.replaceWith(newer);
      return [old.isConnected, newer.isConnected, root.contains(newer)];
    }, mode)).toEqual(mode === 'nonmodal' ? [true, false, true] : mode === 'browser-offer' ? [true, true, true] : [false, true, true]);
    await page.evaluate(() => (window as any).__windowTest.resolve());
    await expect.poll(() => pickerCounts(page)).toEqual([1, 1]);
    await expect(page.locator(PREVIEW_DIALOG)).toHaveCount(0);
    expect(await page.evaluate(() => {
      const receipt = (window as any).__windowTest, canvas = receipt.copiedCanvas;
      return [receipt.copyCalls, canvas?.isConnected, canvas?.width, canvas?.height, receipt.ownedTracks[0].readyState];
    })).toEqual([1, false, 0, 0, 'ended']);
    if (mode === 'browser-offer') await page.evaluate(() => (window as any).__windowTest.restoreOffer());
    const fresh = await reopenEmptyPreview(page);
    await expect(fresh.getByRole('img')).toHaveCount(0);
    expect(attempted).toEqual([]);
  });
}

for (const fault of ['owner-aba', 'owner-read-failure'] as const) {
  test('a reentrant current owner ' + fault + ' after the local copy retires the exact unpublished result', async ({ page }) => {
    const preview = await open(page, { surface: 'window', delay: true, observeCopy: true }, true);
    const attempted = await previewNetworkProbe(page);
    await preview.getByRole('button', { name: 'Choose a window' }).click();
    expect(await pickerCounts(page)).toEqual([1, 0]);
    await page.evaluate(async ({ a, fault }) => {
      const path = '/src/store/useAgentStore.ts';
      const { useAgentStore } = await import(path);
      const receipt = (window as any).__windowTest;
      receipt.ownerCheck = null;
      receipt.afterSyntheticCopy = () => {
        const sessions = useAgentStore.getState().sessions;
        const own = Object.getOwnPropertyDescriptor(sessions, 'filter');
        const filter = sessions.filter;
        // Arm only after the actual synthetic video->canvas draw. The
        // current-owner validation's own array read returns the old result
        // or throws, after any real synchronous view ABA is complete.
        Object.defineProperty(sessions, 'filter', { configurable: true, value: function (this: typeof sessions, ...args: any[]) {
          if (own) Object.defineProperty(sessions, 'filter', own); else Reflect.deleteProperty(sessions, 'filter');
          const before = useAgentStore.getState();
          if (fault === 'owner-read-failure') {
            receipt.ownerCheck = { before: [before.view, before.currentSessionId], unavailable: true };
            throw Error('Synthetic current owner read failed');
          }
          const filtered = Reflect.apply(filter, this, args);
          if (!Array.isArray(filtered) || !Array.from(filtered).every((session: unknown) =>
            session !== null && typeof session === 'object' && 'id' in session && typeof session.id === 'string'))
            throw Error('Synthetic original owner filter result is unavailable.');
          useAgentStore.getState().setView('settings');
          const away = useAgentStore.getState();
          useAgentStore.getState().setView('workspace');
          const after = useAgentStore.getState();
          receipt.ownerCheck = { before: [before.view, before.currentSessionId], away: [away.view, away.currentSessionId],
            after: [after.view, after.currentSessionId], oldUnique: filtered.filter((session: { id: string }) => session.id === a).length };
          return filtered;
        } });
      };
      receipt.resolve();
    }, { a: PREVIEW_A, fault });
    await expect.poll(() => pickerCounts(page)).toEqual([1, 1]);
    await expect(page.locator(PREVIEW_DIALOG)).toHaveCount(0);
    const old = await page.evaluate(() => {
      const receipt = (window as any).__windowTest, canvas = receipt.copiedCanvas;
      return { copy: [receipt.copyCalls, canvas?.isConnected, canvas?.width, canvas?.height, receipt.ownedTracks[0].readyState],
        observed: receipt.ownerCheck };
    });
    expect(old.copy).toEqual([1, false, 0, 0, 'ended']);
    expect(old.observed).toEqual(fault === 'owner-read-failure'
      ? { before: ['workspace', PREVIEW_A], unavailable: true }
      : { before: ['workspace', PREVIEW_A], away: ['settings', PREVIEW_A], after: ['workspace', PREVIEW_A], oldUnique: 1 });
    const fresh = await reopenEmptyPreview(page);
    await expect(fresh.getByRole('img')).toHaveCount(0);
    expect(attempted).toEqual([]);
  });
}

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

// The held status reply substitutes the existing read-only native IPC.
// One explicitly opted-in fixture also permits an empty cancelled reply
// from the existing picker command. No real native picker, capture, OCR
// or provider is invoked.
async function installHeldNativeStatus(page: Page, allowCancelledPicker = false) {
  await page.evaluate(allowCancelledPicker => {
    Object.defineProperty(navigator, 'userAgent', { configurable: true, value: 'Windows synthetic status fixture' });
    const calls: string[] = [], unexpected: string[] = [], pending: ((value: unknown) => void)[] = [];
    Object.assign(window, {
      __TAURI_INTERNALS__: {
        invoke: (command: string, args: Record<string, unknown> = {}) => {
          if (allowCancelledPicker && command === 'capture_native_window_preview' && Object.keys(args).length === 0) {
            calls.push(command);
            return Promise.resolve(new ArrayBuffer(0));
          }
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
  }, allowCancelledPicker);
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
  await checkStatus(preview).evaluate(button => (button as HTMLButtonElement).click());
  await expectOnlyStatusCalls(page, 1); // no synthetic status retry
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

test('untrusted native-shaped picker controls cannot reach either existing adapter after synthetic ready status', async ({ page }) => {
  const preview = await open(page, { surface: 'window' }, true, installHeldNativeStatus);
  const attempted = await previewNetworkProbe(page);
  await expectOnlyStatusCalls(page, 1);
  await settleNativeStatus(page, 1, 'ready');
  await expect(nativeChoose(preview)).toBeEnabled();
  await expect(webviewChoose(preview)).toBeEnabled();
  await nativeChoose(preview).evaluate(button => (button as HTMLButtonElement).click());
  await webviewChoose(preview).evaluate(button => button.dispatchEvent(new MouseEvent('click', { bubbles: true })));
  await expectOnlyStatusCalls(page, 1);
  await expect(preview.getByRole('img')).toHaveCount(0);
  // Real user activation chooses the independent WebView branch with a
  // synthetic local card. The mock permits only the read-only native status
  // call; no simulated native capture or actual Windows OS consent is used.
  await webviewChoose(preview).press('Enter');
  await expect(preview.getByRole('img', { name: 'Local snapshot of the chosen window' })).toBeVisible();
  expect(await pickerCounts(page)).toEqual([1, 1]);
  expect(await statusProbe(page)).toEqual({ calls: ['native_window_preview_state'], unexpected: [] });
  expect(attempted).toEqual([]);
});

test('trusted native chooser activation preserves its existing separate cancellation path without a WebView capture', async ({ page }) => {
  const preview = await open(page, { surface: 'window' }, true, p => installHeldNativeStatus(p, true));
  const attempted = await previewNetworkProbe(page);
  await expectOnlyStatusCalls(page, 1);
  await settleNativeStatus(page, 1, 'ready');
  await expect(nativeChoose(preview)).toBeEnabled();
  await nativeChoose(preview).evaluate(button => (button as HTMLButtonElement).click());
  await expectOnlyStatusCalls(page, 1);
  await nativeChoose(preview).press('Enter');
  await expect(preview.getByRole('status')).toHaveText('Window selection cancelled. Nothing was captured.');
  await expect(preview.getByRole('img')).toHaveCount(0);
  expect(await statusProbe(page)).toEqual({
    calls: ['native_window_preview_state', 'capture_native_window_preview'], unexpected: [],
  });
  expect(await pickerCounts(page)).toEqual([0, 0]);
  expect(attempted).toEqual([]);
  // This is only an exact existing argumentless command + synthetic cancel
  // receipt, not Windows consent, native window selection or actual capture.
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

// The only new external path is intercepted here. Never fall through to a
// real provider, even on unexpected methods, initial review, denial or stale
// callbacks. Existing local preview fixtures above remain unchanged.
const VISION_ENDPOINT = 'https://freeapi.pro/api/imgchat';
const VISION_ANSWER = '<img src="https://invalid.example/not-a-load"> SYNTHETIC INERT RESULT';
async function syntheticVisionNetwork(page: Page, origin: string) {
  const attempted: string[] = [], unexpected: string[] = [];
  const posts: {body:unknown; headers:Record<string,string>}[] = [];
  let permitted = false;
  const isLocalStatic = (url: string, method: string) => {
    const parsed = new URL(url);
    let path: string;
    try { path = decodeURIComponent(parsed.pathname).toLowerCase(); } catch { return false; }
    return parsed.origin === origin && ['GET','HEAD'].includes(method) &&
      path !== '/api' && !path.startsWith('/api/');
  };
  page.context().on('request', request => {
    const uri = new URL(request.url());
    if (['http:', 'https:'].includes(uri.protocol) && !isLocalStatic(uri.href,request.method()))
      attempted.push(uri.href === VISION_ENDPOINT ? 'vision:' + request.method() : 'unexpected');
  });
  // Context route is also fail-closed for requests not attributed to this page.
  await page.context().route('**/*', route => {
    if (isLocalStatic(route.request().url(),route.request().method())) return route.continue();
    unexpected.push('blocked context route outside fixture page');
    return route.abort();
  });
  await page.route('**/*', async route => {
    const request = route.request();
    const url = request.url(), method = request.method();
    if (isLocalStatic(url,method)) { await route.continue(); return; }
    if (url !== VISION_ENDPOINT || !permitted || !['OPTIONS','POST'].includes(method)) {
      unexpected.push('blocked outside exact confirmed fixture'); await route.abort(); return;
    }
    const cors = {'access-control-allow-origin':origin,'access-control-allow-methods':'POST, OPTIONS',
      'access-control-allow-headers':'content-type, accept','cache-control':'no-store'};
    if (method === 'OPTIONS') { await route.fulfill({status:204,headers:cors}); return; }
    // No actual outbound connection is opened. Each POST allowance is consumed
    // once and supplied only after the test observes the explicit review.
    permitted = false;
    posts.push({body:request.postDataJSON(),headers:await request.allHeaders()});
    await route.fulfill({status:200,contentType:'application/json',headers:cors,
      body:JSON.stringify({success:true,response:VISION_ANSWER})});
  });
  return {attempted,unexpected,posts,permit:()=>{permitted=true;}};
}
type PreviewDialog = ReturnType<Page['getByRole']>;
async function openVision(page: Page, fixture: Fixture, seedOwners = false) {
  let network!: Awaited<ReturnType<typeof syntheticVisionNetwork>>;
  const preview = await open(page,fixture,seedOwners,undefined, async (p,origin) => {
    network = await syntheticVisionNetwork(p,origin);
  });
  return {preview,network};
}
async function reviewVision(preview: PreviewDialog, text = '  Read only this synthetic image.  ') {
  const panel = preview.getByRole('region',{name:'Optional external image analysis'});
  await panel.getByRole('button',{name:'Analyze via FreeAPI (optional external service)'}).click();
  const question = panel.getByLabel('Question for FreeAPI');
  await question.fill(text);
  await panel.getByRole('button',{name:'Review still and question (no upload)'}).click();
  const image = panel.getByRole('img',{name:'Exact still proposed for FreeAPI'});
  await expect(image).toBeVisible();
  const send = panel.getByRole('button',{name:'Send this still and question to FreeAPI'});
  await expect(send).toBeEnabled();
  await expect(panel.getByLabel('Exact question to send')).toHaveText(text.trim());
  return {panel,image,send};
}

test('FreeAPI sends one exact reviewed synthetic still after separate trusted confirmation; result stays inert and local to preview', async ({page}) => {
  const {preview,network} = await openVision(page,{surface:'window',ocrText:'VISION FIXTURE 123'});
  await preview.getByRole('button',{name:'Choose a window'}).click();
  const frame = preview.getByRole('img',{name:'Local snapshot of the chosen window'});
  await expect(frame).toBeVisible();
  const {panel,image,send} = await reviewVision(preview);
  const reviewedDataUrl = await image.evaluate(async el => {
    // This reads only the fixture-owned Blob, not a URL from the response.
    const blob = await (await fetch((el as HTMLImageElement).src)).blob();
    return new Promise<string>((resolve,reject)=>{
      const reader=new FileReader(); reader.onload=()=>resolve(String(reader.result));reader.onerror=reject;reader.readAsDataURL(blob);
    });
  });
  expect(network.attempted).toEqual([]);
  await send.evaluate(button=>(button as HTMLButtonElement).click());
  expect(network.attempted).toEqual([]); // untrusted DOM activation is not confirmation
  network.permit();
  await send.click();
  const result = panel.getByLabel('FreeAPI image analysis result');
  await expect(result).toHaveValue(VISION_ANSWER);
  await expect(result).toHaveJSProperty('readOnly',true);
  expect(network.posts).toHaveLength(1);
  expect(network.posts[0].body).toEqual({userPrompt:'Read only this synthetic image.',image:reviewedDataUrl});
  expect(network.posts[0].headers.authorization).toBeUndefined();
  expect(network.posts[0].headers.cookie).toBeUndefined();
  expect(network.posts[0].headers.referer).toBeUndefined();
  expect(network.attempted.filter(x=>x==='vision:POST')).toHaveLength(1);
  expect(network.attempted.every(x=>x==='vision:POST'||x==='vision:OPTIONS')).toBe(true);
  expect(network.unexpected).toEqual([]);
  await expect(image).toHaveCount(0); // disposed after completion
  await expect(frame).toBeVisible();
  const retained = await page.evaluate(value=>Object.values(localStorage).some(s=>s.includes(value)),VISION_ANSWER);
  expect(retained).toBe(false);
  await preview.getByRole('button',{name:'Discard snapshot'}).click();
  await expect(result).toHaveCount(0);
  await expect(frame).toHaveCount(0);
  expect(await pickerCounts(page)).toEqual([1,1]);
});

test('declining reviewed external analysis stays offline and genuine local OCR remains the default', async ({page}) => {
  const {preview,network} = await openVision(page,{surface:'window',ocrText:'MANUS TEST 4271'});
  await preview.getByRole('button',{name:'Choose a window'}).click();
  const {panel,image} = await reviewVision(preview);
  await panel.getByRole('button',{name:'Cancel external review (keep snapshot)'}).click();
  await expect(image).toHaveCount(0);
  await expect(panel.getByText('Review cancelled. Nothing was sent by this review.')).toBeVisible();
  await expect(preview.getByRole('img',{name:'Local snapshot of the chosen window'})).toBeVisible();
  await preview.getByRole('button',{name:'Read English text locally'}).click();
  await expect(preview.getByLabel('Recognized window text')).toHaveValue('MANUS TEST 4271',{timeout:18_000});
  expect(network.attempted).toEqual([]);
  expect(network.posts).toEqual([]);
  expect(network.unexpected).toEqual([]);
});

async function heldVisionReply(page: Page) {
  await page.addInitScript(endpoint=>{
    const nativeFetch=window.fetch.bind(window);
    const state={pending:false,delivered:false,aborted:false,release:()=>{}};
    (window as any).__heldVisionReply=state;
    window.fetch=async(input,init)=>{
      const response=await nativeFetch(input,init);
      if(String(input)!==endpoint) return response;
      state.pending=true;
      init?.signal?.addEventListener('abort',()=>{state.aborted=true;},{once:true});
      if(init?.signal?.aborted) state.aborted=true;
      await new Promise<void>(resolve=>{state.release=resolve;});
      state.delivered=true;
      return response; // intentionally late even if the old caller aborted
    };
  },VISION_ENDPOINT);
}
for (const mode of ['cancel','discard','replace','close','session','view','hidden','pagehide'] as const) test('held FreeAPI reply cannot reappear after '+mode,async({page})=>{
  await heldVisionReply(page);
  const {preview,network}=await openVision(page,{surface:'window'},true);
  const choose=preview.getByRole('button',{name:'Choose a window'});
  await choose.click();
  const {panel,send}=await reviewVision(preview);
  network.permit(); await send.click();
  await expect.poll(()=>page.evaluate(()=>(window as any).__heldVisionReply.pending)).toBe(true);
  const result=preview.getByLabel('FreeAPI image analysis result');
  if(mode==='cancel') await panel.getByRole('button',{name:'Cancel external analysis (keep snapshot)'}).click();
  else if(mode==='discard') await preview.getByRole('button',{name:'Discard snapshot'}).click();
  else if(mode==='replace') await choose.click();
  else if(mode==='close') await preview.getByRole('button',{name:'Close preview'}).click();
  else if(mode==='session'||mode==='view') {
    await transitionPreviewOwner(page,mode);
  } else if(mode==='hidden') {
    await page.evaluate(()=>{
      Object.defineProperty(document,'hidden',{configurable:true,value:true});
      document.dispatchEvent(new Event('visibilitychange'));
      delete (document as any).hidden;
    });
  } else await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pagehide')));
  await expect.poll(()=>page.evaluate(()=>(window as any).__heldVisionReply.aborted)).toBe(true);
  if(['close','session','view','hidden','pagehide'].includes(mode)) await reopenEmptyPreview(page);
  if(mode==='replace') await expect(preview.getByRole('img',{name:'Local snapshot of the chosen window'})).toBeVisible();
  if(mode==='cancel') await expect(preview.getByRole('img',{name:'Local snapshot of the chosen window'})).toBeVisible();
  await page.evaluate(()=>(window as any).__heldVisionReply.release());
  await expect.poll(()=>page.evaluate(()=>(window as any).__heldVisionReply.delivered)).toBe(true);
  await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
  await expect(result).toHaveCount(0);
  await expect(preview.getByRole('img',{name:'Exact still proposed for FreeAPI'})).toHaveCount(0);
  expect(network.posts).toHaveLength(1);
  expect(network.attempted.filter(x=>x==='vision:POST')).toHaveLength(1);
  expect(network.attempted.every(x=>x==='vision:POST'||x==='vision:OPTIONS')).toBe(true);
  expect(network.unexpected).toEqual([]);
});

test('discard during held local PNG encoding suppresses stale consent without any external request', async({page})=>{
  await page.addInitScript(()=>{
    const original=HTMLCanvasElement.prototype.toBlob;
    const state={pending:false,release:()=>{},delivered:false};
    (window as any).__heldVisionEncode=state;
    HTMLCanvasElement.prototype.toBlob=function(callback,...args){
      return original.call(this,blob=>{
        state.pending=true;
        state.release=()=>{state.delivered=true;callback(blob);};
      },...args);
    };
  });
  const {preview,network}=await openVision(page,{surface:'window'});
  await preview.getByRole('button',{name:'Choose a window'}).click();
  const panel=preview.getByRole('region',{name:'Optional external image analysis'});
  await panel.getByRole('button',{name:'Analyze via FreeAPI (optional external service)'}).click();
  await panel.getByRole('button',{name:'Review still and question (no upload)'}).click();
  await expect.poll(()=>page.evaluate(()=>(window as any).__heldVisionEncode.pending)).toBe(true);
  await preview.getByRole('button',{name:'Discard snapshot'}).click();
  await expect(panel).toHaveCount(0);
  await preview.getByRole('button',{name:'Choose a window'}).click();
  await page.evaluate(()=>(window as any).__heldVisionEncode.release());
  await expect.poll(()=>page.evaluate(()=>(window as any).__heldVisionEncode.delivered)).toBe(true);
  await expect(preview.getByRole('img',{name:'Local snapshot of the chosen window'})).toBeVisible();
  await expect(panel.getByRole('button',{name:'Analyze via FreeAPI (optional external service)'})).toBeVisible();
  await expect(panel.getByRole('button',{name:'Send this still and question to FreeAPI'})).toHaveCount(0);
  await expect(panel.getByRole('img',{name:'Exact still proposed for FreeAPI'})).toHaveCount(0);
  expect(network.attempted).toEqual([]);
  expect(network.posts).toEqual([]);
  expect(network.unexpected).toEqual([]);
});


// A generated still is shown at actual fractional CSS positions, without
// border/padding or a transform. Exercise native Chromium click delivery,
// not an injected coordinate or a mocked MouseEvent. External traffic stays
// blocked by the existing strict synthetic fixture and is never permitted.
test('canvas-local coordinates survive fractional viewport origin and CSS resizing', async ({page})=>{
  const {preview,network}=await openVision(page,{surface:'window'});
  await preview.getByRole('button',{name:'Choose a window'}).click();
  const frame=preview.getByRole('img',{name:'Local snapshot of the chosen window'});
  await expect(frame).toBeVisible();
  async function fractionalLayout(width:number,height:number){
    const facts=await frame.evaluate((element,{width,height})=>{
      const canvas=element as HTMLCanvasElement;
      Object.assign(canvas.style,{width:width+'px',height:height+'px',position:'relative',left:'0px',top:'0px'});
      const base=canvas.getBoundingClientRect();
      canvas.style.left=(0.375-(base.left-Math.floor(base.left)))+'px';
      canvas.style.top=(0.375-(base.top-Math.floor(base.top)))+'px';
      const rect=canvas.getBoundingClientRect(), style=getComputedStyle(canvas);
      const noEdge=['borderTopWidth','borderRightWidth','borderBottomWidth','borderLeftWidth',
        'paddingTop','paddingRight','paddingBottom','paddingLeft'].every(key=>Number.parseFloat((style as any)[key])===0);
      return {width:rect.width,height:rect.height,fractional:[rect.left,rect.top].every(value=>
        Math.abs(value-Math.round(value))>0.1),noEdge,transform:style.transform};
    },{width,height});
    expect(facts).toEqual({width,height,fractional:true,noEdge:true,transform:'none'});
  }
  await fractionalLayout(320,180);
  await frame.click({position:{x:40,y:45}});
  await expect(preview.getByText('Frame position: 40, 45 · not a desktop click')).toBeVisible();
  await fractionalLayout(160,90);
  await frame.click({position:{x:20,y:22}});
  await expect(preview.getByText('Frame position: 40, 44 · not a desktop click')).toBeVisible();
  expect(await pickerCounts(page)).toEqual([1,1]);
  expect(network.attempted).toEqual([]);
  expect(network.posts).toEqual([]);
  expect(network.unexpected).toEqual([]);
});


// Cross-feature fixture: the actual bundled local OCR produces line boxes,
// but the separate external preview freezes only the original canvas. The
// synthetic endpoint is fulfilled by the strict existing route; no real
// screenshot, provider call, file or agent context is transmitted.
test('local line outlines never become pixels or extra fields in the separately confirmed FreeAPI still', async({page})=>{
  test.setTimeout(45_000); // only this new combined case; existing OCR deadlines/assertions remain unchanged
  const text='MANUS TEST 4271';
  const question='Describe the synthetic card.';
  const {preview,network}=await openVision(page,{surface:'window',ocrText:text});
  await preview.getByRole('button',{name:'Choose a window'}).click();
  const frame=preview.getByRole('img',{name:'Local snapshot of the chosen window'});
  const option=preview.getByRole('checkbox',{name:'Highlight recognized lines during the next local read'});
  const overlay=preview.getByTestId('window-ocr-line-regions');
  const recognized=preview.getByLabel('Recognized window text');
  await expect(frame).toBeVisible();
  await expect(option).not.toBeChecked();
  const canvasHash=()=>frame.evaluate(async element=>{
    const canvas=element as HTMLCanvasElement;
    const rgba=canvas.getContext('2d')!.getImageData(0,0,canvas.width,canvas.height).data;
    return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new Uint8Array(rgba))));
  });
  const original=await canvasHash();
  await option.check();
  await preview.getByRole('button',{name:'Read English text locally'}).click();
  await expect(recognized).toHaveValue(text,{timeout:20_000});
  await expect(overlay).toBeVisible();
  expect(await canvasHash()).toEqual(original);
  expect(network.attempted).toEqual([]);
  const {panel,image,send}=await reviewVision(preview,'  '+question+'  ');
  const reviewed=await image.evaluate(async element=>{
    const img=element as HTMLImageElement;
    // Re-decode the exact reviewed PNG to a separate fixture-owned canvas.
    // Never use the rendered dialog, the passive SVG, or any DOM screenshot.
    const canvas=document.createElement('canvas');
    canvas.width=img.naturalWidth; canvas.height=img.naturalHeight;
    const context=canvas.getContext('2d',{alpha:false})!;
    context.drawImage(img,0,0);
    const rgba=context.getImageData(0,0,canvas.width,canvas.height).data;
    const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new Uint8Array(rgba))));
    const blob=await (await fetch(img.src)).blob();
    const dataUrl=await new Promise<string>((resolve,reject)=>{
      const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=reject;reader.readAsDataURL(blob);
    });
    canvas.width=0;canvas.height=0;
    return {hash,dataUrl};
  });
  expect(reviewed.hash).toEqual(original);
  expect(await canvasHash()).toEqual(original);
  await expect(overlay).toBeVisible();
  await expect(recognized).toHaveValue(text);
  expect(network.attempted).toEqual([]);
  expect(network.posts).toEqual([]);
  // This is the same existing explicit trusted button and synthetic route.
  // A local OCR checkbox/read, reviewed still, or inspected region never sends.
  await send.evaluate(button=>(button as HTMLButtonElement).click());
  expect(network.attempted).toEqual([]);
  network.permit();
  await send.click();
  const result=panel.getByLabel('FreeAPI image analysis result');
  await expect(result).toHaveValue(VISION_ANSWER);
  expect(network.posts).toHaveLength(1);
  expect(network.posts[0].body).toEqual({userPrompt:question,image:reviewed.dataUrl});
  expect(network.attempted.filter(x=>x==='vision:POST')).toHaveLength(1);
  expect(network.attempted.every(x=>x==='vision:POST'||x==='vision:OPTIONS')).toBe(true);
  expect(network.unexpected).toEqual([]);
  await expect(overlay).toBeVisible();
  await expect(recognized).toHaveValue(text);
  expect(await canvasHash()).toEqual(original);
  await preview.getByRole('button',{name:'Discard snapshot'}).click();
  await expect(frame).toHaveCount(0);
  await expect(overlay).toHaveCount(0);
  await expect(recognized).toHaveCount(0);
  await expect(result).toHaveCount(0);
  expect(await pickerCounts(page)).toEqual([1,1]);
});

test('a session ABA retires simultaneous local geometry and separately confirmed held FreeAPI requests',async({page})=>{
  // Substitute only the local isolated OCR worker reply, holding a valid
  // opt-in region reply until after owner retirement. Both the real local
  // capture and the actual renderer's asset and object URL paths remain.
  await page.addInitScript(()=>{
    const NativeWorker=window.Worker;
    const trace={started:0,terminated:0,requestDimensions:null as unknown,
      deliver:undefined as ((result:unknown)=>void)|undefined,
      tracking:false,createdLocal:[] as string[],createdExternal:[] as string[],revoked:[] as string[]};
    (window as any).__crossVisionRegion=trace;
    const create=URL.createObjectURL.bind(URL),revoke=URL.revokeObjectURL.bind(URL);
    URL.createObjectURL=(object:Blob|MediaSource)=>{
      const url=create(object);
      if(trace.tracking&&object instanceof Blob){
        if(['text/javascript','application/octet-stream'].includes(object.type)) trace.createdLocal.push(url);
        if(object.type==='image/png') trace.createdExternal.push(url);
      }
      return url;
    };
    URL.revokeObjectURL=(url:string)=>{
      if(trace.createdLocal.includes(url)||trace.createdExternal.includes(url)) trace.revoked.push(url);
      revoke(url);
    };
    window.Worker=class extends NativeWorker{
      private isOcr=false;
      constructor(url:string|URL,options?:WorkerOptions){
        super(url,options);this.isOcr=String(url).includes('windowOcrWorker');
        if(this.isOcr) trace.started++;
      }
      postMessage(data:unknown,options?:StructuredSerializeOptions|Transferable[]){
        if(this.isOcr){
          trace.requestDimensions=(data as {regionDimensions?:unknown}).regionDimensions;
          trace.deliver=result=>this.dispatchEvent(new MessageEvent('message',{data:result}));
          return;
        }
        if(Array.isArray(options)) super.postMessage(data,options);else super.postMessage(data,options);
      }
      terminate(){if(this.isOcr) trace.terminated++;super.terminate();}
    };
  });
  await heldVisionReply(page);
  const {preview,network}=await openVision(page,{surface:'window'},true);
  await preview.getByRole('button',{name:'Choose a window'}).click();
  const frame=preview.getByRole('img',{name:'Local snapshot of the chosen window'});
  await expect(frame).toBeVisible();
  await page.evaluate(()=>(window as any).__crossVisionRegion.tracking=true);
  const counts=()=>page.evaluate(()=>{
    const t=(window as any).__crossVisionRegion;
    return {started:t.started,terminated:t.terminated,dimensions:t.requestDimensions,
      local:t.createdLocal.length,external:t.createdExternal.length,
      revoked:t.revoked.length,allRevoked:[...t.createdLocal,...t.createdExternal].every((url:string)=>t.revoked.includes(url)),
      deliver:typeof t.deliver==='function'};
  });
  const dimensions={width:320,height:180};
  await preview.getByRole('checkbox',{name:'Highlight recognized lines during the next local read'}).check();
  await preview.getByRole('button',{name:'Read English text locally'}).click();
  await expect.poll(counts).toEqual({started:1,terminated:0,dimensions,local:3,external:0,revoked:0,allRevoked:false,deliver:true});
  const {panel,send}=await reviewVision(preview,'Read this fixture.');
  await expect.poll(counts).toEqual({started:1,terminated:0,dimensions,local:3,external:1,revoked:0,allRevoked:false,deliver:true});
  expect(network.attempted).toEqual([]);
  network.permit();await send.click();
  await expect.poll(()=>page.evaluate(()=>(window as any).__heldVisionReply.pending)).toBe(true);
  await expect(preview.getByRole('button',{name:'Cancel reading (keep snapshot)'})).toBeVisible();
  await expect(panel.getByRole('button',{name:'Cancel external analysis (keep snapshot)'})).toBeVisible();
  expect(await transitionPreviewOwner(page,'session')).toEqual({
    before:{open:true,size:[320,180]},retired:{open:false,size:[0,0]},
    after:{open:false,size:[0,0]},current:PREVIEW_A,
  });
  await expect.poll(()=>page.evaluate(()=>(window as any).__heldVisionReply.aborted)).toBe(true);
  await expect.poll(counts).toEqual({started:1,terminated:1,dimensions,local:3,external:1,revoked:4,allRevoked:true,deliver:true});
  const fresh=await reopenEmptyPreview(page);
  await page.evaluate(dimensions=>{
    (window as any).__crossVisionRegion.deliver({text:'STALE LOCAL BOX',truncated:false,
      regions:{...dimensions,status:'available',rectangles:[{x0:24,y0:76,x1:295,y1:104}]}});
    (window as any).__heldVisionReply.release();
  },dimensions);
  await expect.poll(()=>page.evaluate(()=>(window as any).__heldVisionReply.delivered)).toBe(true);
  await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
  await expect(fresh.getByLabel('Recognized window text')).toHaveCount(0);
  await expect(fresh.getByTestId('window-ocr-line-regions')).toHaveCount(0);
  await expect(fresh.getByRole('checkbox',{name:'Highlight recognized lines during the next local read'})).toHaveCount(0);
  await expect(fresh.getByLabel('FreeAPI image analysis result')).toHaveCount(0);
  await expect(fresh.getByRole('region',{name:'Optional external image analysis'})).toHaveCount(0);
  expect(await pickerCounts(page)).toEqual([1,1]);
  expect(network.posts).toHaveLength(1);
  expect(network.attempted.filter(x=>x==='vision:POST')).toHaveLength(1);
  expect(network.attempted.every(x=>x==='vision:POST'||x==='vision:OPTIONS')).toBe(true);
  expect(network.unexpected).toEqual([]);
});


// Fixture sessions and drafts only. Reuse the current strict pre-navigation
// network fixture, which never permits a provider call in the local OCR tests.
// Existing tests and actual bundled OCR source stay unchanged.
async function ocrDraftNetwork(page:Page,origin:string){
  const network=await syntheticVisionNetwork(page,origin);
  let observedStatic=0;
  const unsafeLocal=(url:URL)=>{
    if(url.origin!==origin)return false;
    let decoded:string;
    try{decoded=decodeURIComponent(url.pathname);}catch{return true;}
    return /^\/+api(?:\/|$)/i.test(decoded)||/[%\\\x00-\x1f\x7f]/.test(decoded);
  };
  // Only the newly appended OCR draft fixtures use this extra catch. Both
  // the context and the page intercept unsafe same-origin paths. The existing
  // exact syntheticVisionNetwork handles all remaining requests and never
  // permits real external connections.
  page.context().on('request',request=>{
    const uri=new URL(request.url());
    if(['http:','https:'].includes(uri.protocol)&&uri.origin===origin&&!unsafeLocal(uri)&&['GET','HEAD'].includes(request.method()))observedStatic++;
  });
  await page.context().route(unsafeLocal,route=>{network.unexpected.push('blocked unsafe context path');return route.abort();});
  await page.route(unsafeLocal,route=>{network.unexpected.push('blocked unsafe page path');return route.abort();});
  return {...network,staticCount:()=>observedStatic};
}
async function openOcrDraftFixture(page:Page, fixture:Fixture){
  let network!:Awaited<ReturnType<typeof ocrDraftNetwork>>;
  const editor=page.getByPlaceholder('Describe your next objective...');
  const preview=await open(page,fixture,true,async p=>{
    await editor.fill('A existing  \n');
    await p.evaluate(b=>localStorage.setItem('manus-composer-draft-v2:session:'+encodeURIComponent(b),'B unchanged'),PREVIEW_B);
  },async(p,origin)=>{network=await ocrDraftNetwork(p,origin);});
  return {preview,network,editor};
}
const readFixtureDrafts=(page:Page)=>page.evaluate(({a,b})=>[
  localStorage.getItem('manus-composer-draft-v2:session:'+encodeURIComponent(a)),
  localStorage.getItem('manus-composer-draft-v2:session:'+encodeURIComponent(b)),
],{a:PREVIEW_A,b:PREVIEW_B});
const fixtureTaskAndHistory=(page:Page)=>page.evaluate(async()=>{
  const queuePath='/src/store/useTaskQueueStore.ts',transcriptPath='/src/store/useTranscriptStore.ts';
  const {useTaskQueueStore}=await import(queuePath);
  const {useTranscriptStore}=await import(transcriptPath);
  const history=useTranscriptStore.getState();
  return JSON.stringify({tasks:useTaskQueueStore.getState().tasks,
    messages:history.messagesBySession,events:history.eventsBySession,summaries:history.summariesBySession});
});
async function selectVisibleOcrPrefix(page:Page, recognized:ReturnType<Page['getByLabel']>,length:number){
  // Exercise actual pointer selection of the first line of the exact synthetic
  // readonly textarea, rather than the host-dependent caret-navigation keys.
  // The measurement never writes a selection, value, focus or product state.
  await recognized.scrollIntoViewIfNeeded();
  const field=await recognized.elementHandle();
  if(!field)throw Error('Expected current recognized-text field');
  const measure=()=>field.evaluate(async(el,length)=>{
    const input=el as HTMLTextAreaElement;
    await document.fonts.ready;
    const style=getComputedStyle(input),box=input.getBoundingClientRect();
    const px=(value:string)=>Number.parseFloat(value);
    const paddingLeft=px(style.paddingLeft),paddingRight=px(style.paddingRight),paddingTop=px(style.paddingTop);
    const borderLeft=px(style.borderLeftWidth),borderTop=px(style.borderTopWidth),lineHeight=px(style.lineHeight);
    const spacing=style.letterSpacing==='normal'?0:px(style.letterSpacing);
    if(!(input instanceof HTMLTextAreaElement)||!input.isConnected||!input.readOnly||
        !/^[A-Z0-9 ]+$/.test(input.value)||!Number.isSafeInteger(length)||length<1||length>=input.value.length||
        input.scrollLeft!==0||input.scrollTop!==0||style.userSelect!=='text'||style.direction!=='ltr'||
        style.writingMode!=='horizontal-tb'||!['start','left'].includes(style.textAlign)||
        ![paddingLeft,paddingRight,paddingTop,borderLeft,borderTop,lineHeight,spacing].every(Number.isFinite)||lineHeight<=0)
      throw Error('Expected bounded, visible single-line ASCII fixture text');
    const context=document.createElement('canvas').getContext('2d');
    if(!context)throw Error('Expected browser text measurement');
    context.font=[style.fontStyle,style.fontWeight,style.fontSize,style.fontFamily].join(' ');
    const width=(text:string)=>context.measureText(text).width+spacing*text.length;
    const first=width(input.value[0]),prefix=width(input.value.slice(0,length)),full=width(input.value);
    const remaining=input.clientWidth-paddingLeft-paddingRight-full;
    if(![first,prefix,full,remaining].every(Number.isFinite)||first<4||prefix<first||remaining<4)
      throw Error('Expected first-line text to fit the fixture field');
    const left=box.left+borderLeft+paddingLeft,y=box.top+borderTop+paddingTop+lineHeight/2;
    // A click inside the left quarter of the first glyph chooses caret zero;
    // the destination is the measured caret boundary after the exact prefix.
    const startX=left+Math.min(1,first/4),endX=left+prefix;
    const collapseX=left+full+Math.min(8,remaining/2);
    if(![startX,endX,collapseX].every(x=>document.elementFromPoint(x,y)===input))
      throw Error('Expected pointer endpoints to hit the recognized-text field');
    return {startX,endX,collapseX,y,end:input.value.length};
  },length);
  // Repeated reviews can leave an existing selection. A real click beyond the
  // last glyph collapses it first, so the next mouse down cannot drag selected
  // text. The actual changed selection may also retire a review and recenter
  // the dialog; wait for paint, then measure the same live field again.
  const first=await measure();
  await page.mouse.click(first.collapseX,first.y);
  const collapsed=await field.evaluate(el=>{
    const input=el as HTMLTextAreaElement;
    return {focused:input.isConnected&&document.activeElement===input,selected:[input.selectionStart,input.selectionEnd]};
  });
  expect(collapsed).toEqual({focused:true,selected:[first.end,first.end]});
  await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
  await recognized.scrollIntoViewIfNeeded();
  const points=await measure();
  expect(points.end).toBe(first.end);
  await page.mouse.move(points.startX,points.y);
  await page.mouse.down();
  try{await page.mouse.move(points.endX,points.y,{steps:12});}
  finally{await page.mouse.up();}
  const observed=await field.evaluate(el=>{
    const input=el as HTMLTextAreaElement;
    return {focused:input.isConnected&&document.activeElement===input,selected:[input.selectionStart,input.selectionEnd]};
  });
  expect(observed.focused).toBe(true);
  const selected=observed.selected;
  expect(selected).toEqual([0,length]);
}

test.describe('Explicit local OCR text draft bridge',()=>{
  test.use({serviceWorkers:'block'});
test('real selected local OCR text becomes one reviewed editable session draft without submission or external request',async({page})=>{
  test.setTimeout(45_000); // new combined local-worker/persistence fixture only
  const {preview,network,editor}=await openOcrDraftFixture(page,{surface:'window',ocrText:'MANUS TEST 4271'});
  const before=await fixtureTaskAndHistory(page);
  await preview.getByRole('button',{name:'Choose a window'}).click();
  await preview.getByRole('button',{name:'Read English text locally'}).click();
  const recognized=preview.getByLabel('Recognized window text');
  await expect(recognized).toHaveValue('MANUS TEST 4271',{timeout:20_000});
  const bridge=preview.getByRole('region',{name:'Local OCR text for draft'});
  const prepare=bridge.getByRole('button',{name:'Review selected OCR text for draft'});
  const add=bridge.getByRole('button',{name:'Add reviewed OCR text to current draft'});
  await expect(prepare).toBeVisible();
  await expect(add).toHaveCount(0);
  expect(await readFixtureDrafts(page)).toEqual(['A existing  \n','B unchanged']);
  await selectVisibleOcrPrefix(page,recognized,5);
  await prepare.click();
  await expect(bridge.getByLabel('Exact selected OCR text for draft')).toHaveText('MANUS');
  await expect(bridge.getByText(/locally saved editable draft/)).toBeVisible();
  expect(await readFixtureDrafts(page)).toEqual(['A existing  \n','B unchanged']);
  expect(await fixtureTaskAndHistory(page)).toBe(before);
  expect(network.attempted).toEqual([]);
  // Untrusted programmatic DOM click is not the user's confirmation.
  await add.evaluate(button=>(button as HTMLButtonElement).click());
  expect(await readFixtureDrafts(page)).toEqual(['A existing  \n','B unchanged']);
  await add.click();
  const expected='A existing  \n\n\nMANUS';
  await expect(bridge.getByRole('status')).toHaveText('Selected text added to your locally saved draft. Nothing was sent. Close the preview to edit your draft.');
  await expect(add).toHaveCount(0);
  expect(await readFixtureDrafts(page)).toEqual([expected,'B unchanged']);
  expect(await fixtureTaskAndHistory(page)).toBe(before);
  await expect(recognized).toHaveValue('MANUS TEST 4271');
  await preview.getByRole('button',{name:'Close preview'}).click();
  await expect(editor).toHaveValue(expected);
  // The explicit reviewed append is ordinary owner-scoped local draft data,
  // not capture retention. Reopening the app restores only this draft.
  await page.reload();
  await expect(editor).toHaveValue(expected);
  expect(await readFixtureDrafts(page)).toEqual([expected,'B unchanged']);
  expect(network.attempted).toEqual([]);
  expect(network.posts).toEqual([]);
  expect(network.unexpected).toEqual([]);
  expect(network.staticCount()).toBeGreaterThan(0);
});

test('selected local OCR draft review cancels, refuses newer saved draft, and retires on session ABA',async({page})=>{
  await holdPreviewOcr(page);
  const {preview,network}=await openOcrDraftFixture(page,{surface:'window'});
  const before=await fixtureTaskAndHistory(page);
  const choose=preview.getByRole('button',{name:'Choose a window'});
  const read=preview.getByRole('button',{name:'Read English text locally'});
  const recognized=preview.getByLabel('Recognized window text');
  const bridge=preview.getByRole('region',{name:'Local OCR text for draft'});
  const prepare=bridge.getByRole('button',{name:'Review selected OCR text for draft'});
  const add=bridge.getByRole('button',{name:'Add reviewed OCR text to current draft'});
  const excerpt=bridge.getByLabel('Exact selected OCR text for draft');
  await choose.click();await read.click();
  await expect.poll(()=>ownerOcrCounts(page)).toEqual([1,0,true,3,0,false]);
  await page.evaluate(()=>(window as any).__ownerOcrTest.deliver('VISIBLE LOCAL OCR'));
  await expect(recognized).toHaveValue('VISIBLE LOCAL OCR');

  await selectVisibleOcrPrefix(page,recognized,7);await prepare.click();
  await expect(excerpt).toHaveText('VISIBLE');
  await bridge.getByRole('button',{name:'Cancel OCR draft review'}).click();
  await expect(excerpt).toHaveCount(0);
  expect(await readFixtureDrafts(page)).toEqual(['A existing  \n','B unchanged']);

  await selectVisibleOcrPrefix(page,recognized,7);await prepare.click();
  await expect(excerpt).toHaveText('VISIBLE');
  // A new actual selection invalidates the frozen confirmation.
  await selectVisibleOcrPrefix(page,recognized,3);
  await expect(add).toHaveCount(0);
  expect(await readFixtureDrafts(page)).toEqual(['A existing  \n','B unchanged']);

  await selectVisibleOcrPrefix(page,recognized,7);await prepare.click();
  await expect(excerpt).toHaveText('VISIBLE');
  // Simulate another window changing only the fixture-owned saved draft.
  await page.evaluate(a=>localStorage.setItem('manus-composer-draft-v2:session:'+encodeURIComponent(a),'A newer saved draft'),PREVIEW_A);
  await add.click();
  await expect(bridge.getByRole('status')).toContainText('saved composer draft changed');
  await expect(excerpt).toHaveCount(0);
  expect(await readFixtureDrafts(page)).toEqual(['A newer saved draft','B unchanged']);

  // Reopening the owner after an ABA loads the newer saved draft. Create a
  // fresh exact review, then retire it while still pending.
  await transitionPreviewOwner(page,'session');
  await reopenEmptyPreview(page);
  await choose.click();await read.click();
  await expect.poll(()=>ownerOcrCounts(page)).toEqual([2,1,true,6,3,false]);
  await page.evaluate(()=>(window as any).__ownerOcrTest.deliver('SECOND LOCAL OCR'));
  await expect(recognized).toHaveValue('SECOND LOCAL OCR');
  await selectVisibleOcrPrefix(page,recognized,6);await prepare.click();
  await expect(excerpt).toHaveText('SECOND');
  const oldConfirm=(await add.elementHandle())!;
  await transitionPreviewOwner(page,'session');
  // The detached old button has no authority, even if invoked directly.
  await oldConfirm.evaluate(button=>(button as HTMLButtonElement).click());
  await reopenEmptyPreview(page);
  await expect(bridge).toHaveCount(0);
  expect(await readFixtureDrafts(page)).toEqual(['A newer saved draft','B unchanged']);
  expect(await fixtureTaskAndHistory(page)).toBe(before);
  expect(network.attempted).toEqual([]);
  expect(network.posts).toEqual([]);
  expect(network.unexpected).toEqual([]);
  expect(network.staticCount()).toBeGreaterThan(0);
});

test('a separately reviewed synthetic FreeAPI response is not a local OCR draft source',async({page})=>{
  const {preview,network}=await openOcrDraftFixture(page,{surface:'window'});
  const before=await fixtureTaskAndHistory(page);
  await preview.getByRole('button',{name:'Choose a window'}).click();
  const {panel,send}=await reviewVision(preview,'Read this synthetic card.');
  network.permit();await send.click(); // only the strict fixture route fulfills this single synthetic response
  await expect(panel.getByLabel('FreeAPI image analysis result')).toHaveValue(VISION_ANSWER);
  await expect(preview.getByRole('region',{name:'Local OCR text for draft'})).toHaveCount(0);
  await expect(preview.getByLabel('Recognized window text')).toHaveCount(0);
  expect(await readFixtureDrafts(page)).toEqual(['A existing  \n','B unchanged']);
  expect(await fixtureTaskAndHistory(page)).toBe(before);
  expect(network.posts).toHaveLength(1);
  expect(network.attempted.filter(x=>x==='vision:POST')).toHaveLength(1);
  expect(network.attempted.every(x=>x==='vision:POST'||x==='vision:OPTIONS')).toBe(true);
  expect(network.unexpected).toEqual([]);
  expect(network.staticCount()).toBeGreaterThan(0);
});


test('reviewed OCR draft aborts on same-session view ABA during storage read',async({page})=>{
  await holdPreviewOcr(page);
  const {preview,network}=await openOcrDraftFixture(page,{surface:'window'});
  const before=await fixtureTaskAndHistory(page);
  await preview.getByRole('button',{name:'Choose a window'}).click();
  await preview.getByRole('button',{name:'Read English text locally'}).click();
  await expect.poll(()=>ownerOcrCounts(page)).toEqual([1,0,true,3,0,false]);
  await page.evaluate(()=>(window as any).__ownerOcrTest.deliver('VISIBLE LOCAL OCR'));
  const recognized=preview.getByLabel('Recognized window text');
  await expect(recognized).toHaveValue('VISIBLE LOCAL OCR');
  await selectVisibleOcrPrefix(page,recognized,7);
  const bridge=preview.getByRole('region',{name:'Local OCR text for draft'});
  await bridge.getByRole('button',{name:'Review selected OCR text for draft'}).click();
  await expect(bridge.getByLabel('Exact selected OCR text for draft')).toHaveText('VISIBLE');
  // Trigger a same-owner view transition during the actual reviewed storage
  // read. The shared composer scope has not changed, so only synchronous
  // retirement of the in-progress local review's abort signal prevents save.
  await page.evaluate(async a=>{
    const storePath='/src/store/useAgentStore.ts',draftPath='/src/lib/composerDrafts.ts';
    const {useAgentStore}=await import(storePath),{composerDrafts}=await import(draftPath);
    const original=Storage.prototype.getItem,key='manus-composer-draft-v2:session:'+encodeURIComponent(a);
    const probe={triggered:false,sameScope:false};
    (window as any).__ocrDraftViewReadProbe=probe;
    Storage.prototype.getItem=function(selectedKey:string){
      const value=original.call(this,selectedKey);
      if(selectedKey===key){
        Storage.prototype.getItem=original;probe.triggered=true;
        const scope=composerDrafts.getScope(),state=useAgentStore.getState();
        state.setView('settings');state.setView('workspace');
        probe.sameScope=composerDrafts.getScope()===scope;
      }
      return value;
    };
  },PREVIEW_A);
  await bridge.getByRole('button',{name:'Add reviewed OCR text to current draft'}).click();
  expect(await page.evaluate(()=>(window as any).__ocrDraftViewReadProbe)).toEqual({triggered:true,sameScope:true});
  await reopenEmptyPreview(page);
  await expect(bridge).toHaveCount(0);
  expect(await readFixtureDrafts(page)).toEqual(['A existing  \n','B unchanged']);
  expect(await fixtureTaskAndHistory(page)).toBe(before);
  expect(network.attempted).toEqual([]);
  expect(network.posts).toEqual([]);
  expect(network.unexpected).toEqual([]);
  expect(network.staticCount()).toBeGreaterThan(0);
});
});

// Scoped selected-file fixtures run under the existing Chromium test allowlist.
import { deflateSync as selectedPngFixtureDeflate } from 'node:zlib';
import { mkdir as selectedPngMkdir, writeFile as selectedPngWriteFile, readFile as selectedPngReadFile } from 'node:fs/promises';
import { dirname as selectedPngDirname, isAbsolute as selectedPngIsAbsolute } from 'node:path';
test.describe('Explicit selected PNG review',()=>{
// Only synthetic selected-file payloads. No actual local/user files, display
// capture, real external network, provider account or desktop recipients.
test.use({serviceWorkers:'block'});
const A='png-review-fixture-a',B='png-review-fixture-b';
const endpoint='https://freeapi.pro/api/imgchat',answer='LOCAL_PNG_SYNTHETIC_EXTERNAL_REPLY';
const marker='PRIVATE_PNG_METADATA_FIXTURE',fileName='PRIVATE_PNG_FILENAME_FIXTURE.png';
const signature=Buffer.from([137,80,78,71,13,10,26,10]);
function chunk(kind:string,data:Uint8Array){
  const body=Buffer.concat([Buffer.from(kind,'ascii'),data]);let crc=0xffffffff;
  for(const byte of body){crc^=byte;for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}
  const length=Buffer.alloc(4),check=Buffer.alloc(4);length.writeUInt32BE(data.length);check.writeUInt32BE((crc^0xffffffff)>>>0);
  return Buffer.concat([length,body,check]);
}
function syntheticPng(width:number,height:number,raw:Uint8Array){
  const header=Buffer.alloc(13);header.writeUInt32BE(width);header.writeUInt32BE(height,4);header[8]=8;header[9]=6;
  return Buffer.concat([signature,chunk('IHDR',header),chunk('tEXt',Buffer.from('Note\0'+marker)),chunk('IDAT',selectedPngFixtureDeflate(raw)),chunk('IEND',new Uint8Array())]);
}
// The first pixel includes invisible red source RGB with alpha zero; the
// second is visible opaque green. The reviewed canvas must flatten to white.
const tiny=()=>syntheticPng(2,1,Uint8Array.from([0,255,0,0,0,0,128,0,255]));
const expectedPixels=[255,255,255,255,0,128,0,255];
async function textPng(page:Page){
  const base64=await page.evaluate(()=>{
    const c=document.createElement('canvas');c.width=320;c.height=180;
    const ctx=c.getContext('2d')!;ctx.fillStyle='#fff';ctx.fillRect(0,0,320,180);
    ctx.fillStyle='#000';ctx.font='bold 31px Arial';ctx.fillText('MANUS TEST 4271',24,102);
    return c.toDataURL('image/png').split(',')[1];
  });
  const bytes=Buffer.from(base64,'base64');
  expect(bytes.subarray(0,8)).toEqual(signature);expect(bytes.subarray(12,16).toString()).toBe('IHDR');
  return Buffer.concat([bytes.subarray(0,33),chunk('tEXt',Buffer.from('Note\0'+marker)),bytes.subarray(33)]);
}
async function networkFixture(page:Page,origin:string){
  const attempted:string[]=[],unexpected:string[]=[],posts:{body:unknown;headers:Record<string,string>}[]=[];let permit=false,staticCount=0;
  const local=(address:string,method:string)=>{
    const u=new URL(address);let path:string;
    try{path=decodeURIComponent(u.pathname);}catch{return false;}
    return u.origin===origin&&['GET','HEAD'].includes(method)&&!/^\/+api(?:\/|$)/i.test(path)&&
      !path.split('/').some(part=>part==='.'||part==='..')&&!/[ %\\\x00-\x1f\x7f]/.test(path);
  };
  page.context().on('request',req=>{
    const url=new URL(req.url());if(!['http:','https:'].includes(url.protocol))return;
    if(local(url.href,req.method()))staticCount++;
    else attempted.push(url.href===endpoint?'vision:'+req.method():'unexpected');
  });
  // Fail closed before navigation on both context and page. The context has
  // no provider allow at all. Page allow is one exact synthetic route reply.
  await page.context().route('**/*',route=>{
    if(local(route.request().url(),route.request().method()))return route.continue();
    unexpected.push('blocked context request');return route.abort();
  });
  await page.route('**/*',async route=>{
    const req=route.request(),url=req.url(),method=req.method();
    if(local(url,method)){await route.continue();return;}
    if(url!==endpoint||!permit||!['OPTIONS','POST'].includes(method)){
      unexpected.push('blocked page request');await route.abort();return;
    }
    const cors={'access-control-allow-origin':origin,'access-control-allow-methods':'POST, OPTIONS',
      'access-control-allow-headers':'content-type, accept','cache-control':'no-store'};
    if(method==='OPTIONS'){await route.fulfill({status:204,headers:cors});return;}
    permit=false;posts.push({body:req.postDataJSON(),headers:await req.allHeaders()});
    await route.fulfill({status:200,headers:cors,contentType:'application/json',body:JSON.stringify({success:true,response:answer})});
  });
  return {attempted,unexpected,posts,permit:()=>{permit=true;},staticCount:()=>staticCount};
}
async function open(page:Page,setup?:()=>Promise<void>){
  const base=process.env.MANUS_TEST_BASE_URL||'http://localhost:3000';
  const network=await networkFixture(page,new URL(base).origin);
  await page.goto(base);await page.getByRole('button',{name:/skip setup/i}).click();
  await page.evaluate(async({A,B})=>{
    const path='/src/store/useAgentStore.ts';const {useAgentStore}=await import(path);const state=useAgentStore.getState();
    state.addSession({id:A,title:'Synthetic PNG A',status:'idle',timestamp:1});state.addSession({id:B,title:'Synthetic PNG B',status:'idle',timestamp:2});state.setCurrentSession(A);
  },{A,B});
  await paint(page);if(setup)await setup();await page.getByRole('button',{name:'PNG review',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Selected PNG review'});await expect(dialog).toBeVisible();
  return {dialog,network};
}
const paint=(page:Page)=>page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
type Dialog=ReturnType<Page['getByRole']>;
const frame=(dialog:Dialog)=>dialog.getByRole('img',{name:'Local selected PNG image'});
const status=(dialog:Dialog)=>dialog.getByRole('status',{name:'PNG review status'});
let selectedPngFixtureOrdinal=0;
// Playwright 1.59.1 setFiles({buffer}) constructs a DataTransfer and dispatches
// untrusted input/change events in the injected script. Keep production's
// trusted-change gate intact: the co-located hosted browser receives a real
// synthetic file path via its native chooser/CDP DOM.setFileInputFiles path.
async function syntheticFilePath(bytes:Buffer){
  expect(bytes.byteLength).toBeGreaterThan(0);expect(bytes.byteLength).toBeLessThanOrEqual(3_000_000);
  const path=test.info().outputPath('selected-png-input',String(++selectedPngFixtureOrdinal),fileName);
  expect(selectedPngIsAbsolute(path)).toBe(true);
  await selectedPngMkdir(selectedPngDirname(path),{recursive:true});await selectedPngWriteFile(path,bytes);
  expect(await selectedPngReadFile(path)).toEqual(bytes);return path;
}
type ChooserEvent=Readonly<{type:string;trusted:boolean;target:boolean;currentTarget:boolean;connected:boolean}>;
async function chooser(page:Page,dialog:Dialog){
  const event=page.waitForEvent('filechooser');await dialog.getByRole('button',{name:'Choose one PNG file'}).click();
  const picked=await event,root=await dialog.elementHandle();
  if(!root)throw Error('Expected exact current PNG review dialog');
  expect(picked.isMultiple()).toBe(false);
  await picked.element().evaluate((el,review)=>{
    const input=el as HTMLInputElement&{__pngFixtureEvents?:ChooserEvent[]};
    if(!(input instanceof HTMLInputElement)||input.type!=='file'||input.multiple||!input.isConnected||
        !(review instanceof HTMLDialogElement)||!review.open||!review.contains(input))throw Error('Expected live owned PNG chooser input');
    const events:ChooserEvent[]=[];Object.defineProperty(input,'__pngFixtureEvents',{value:events});
    // Passive capture listeners inspect only event identity before production's
    // bubble listener consumes/removes the selected input. No file metadata,
    // selection mutation or synthetic change is involved.
    for(const type of ['input','change'])input.addEventListener(type,e=>events.push({type:e.type,trusted:e.isTrusted,
      target:e.target===input,currentTarget:e.currentTarget===input,connected:input.isConnected}),{capture:true,once:true});
  },root);
  return picked;
}
async function chooserEvents(picked:Awaited<ReturnType<typeof chooser>>){
  return picked.element().evaluate(el=>(el as HTMLInputElement&{__pngFixtureEvents:ChooserEvent[]}).__pngFixtureEvents);
}
async function selectOwnedFile(picked:Awaited<ReturnType<typeof chooser>>,bytes:Buffer){
  await picked.setFiles(await syntheticFilePath(bytes));
  expect(await chooserEvents(picked)).toEqual([
    {type:'input',trusted:true,target:true,currentTarget:true,connected:true},
    {type:'change',trusted:true,target:true,currentTarget:true,connected:true},
  ]);
}
async function select(page:Page,dialog:Dialog,bytes:Buffer){
  const picked=await chooser(page,dialog);await selectOwnedFile(picked,bytes);
}
const history=(page:Page)=>page.evaluate(async()=>{
  const t='/src/store/useTranscriptStore.ts',q='/src/store/useTaskQueueStore.ts';
  const {useTranscriptStore}=await import(t),{useTaskQueueStore}=await import(q);const h=useTranscriptStore.getState();
  return JSON.stringify({messages:h.messagesBySession,events:h.eventsBySession,summaries:h.summariesBySession,tasks:useTaskQueueStore.getState().tasks,
    drafts:Object.keys(localStorage).filter(k=>k.startsWith('manus-composer-draft-v2:')).sort().map(k=>[k,localStorage.getItem(k)])});
});
async function transition(page:Page,mode:'view'|'session'){
  await page.evaluate(async({mode,A,B})=>{
    const path='/src/store/useAgentStore.ts';const {useAgentStore}=await import(path);const state=useAgentStore.getState();
    if(mode==='view'){state.setView('settings');state.setView('workspace');}else{state.setCurrentSession(B);state.setCurrentSession(A);}
  },{mode,A,B});await paint(page);
}
function offline(network:Awaited<ReturnType<typeof networkFixture>>){
  expect(network.attempted).toEqual([]);expect(network.posts).toEqual([]);expect(network.unexpected).toEqual([]);expect(network.staticCount()).toBeGreaterThan(0);
}

test('real selected PNG and actual bundled local OCR remain local, read-only, and clear on discard',async({page})=>{
  test.setTimeout(45_000);
  const {dialog,network}=await open(page);const before=await history(page);
  await select(page,dialog,await textPng(page));
  await expect(frame(dialog)).toBeVisible();await expect(dialog).toContainText('Selected PNG · original 320 × 180 px');
  await expect(dialog.getByLabel('Recognized selected PNG text')).toHaveCount(0);
  await expect(dialog.getByText(fileName,{exact:true})).toHaveCount(0);
  const old=(await frame(dialog).elementHandle())!;
  await dialog.getByRole('button',{name:'Read English text locally'}).click();
  await expect(dialog.getByLabel('Recognized selected PNG text')).toHaveValue('MANUS TEST 4271',{timeout:20_000});
  await expect(dialog.getByLabel('Recognized selected PNG text')).toHaveJSProperty('readOnly',true);
  // The explicit selected-text review is available only after a local
  // selection; the previous no-automatic-handoff guarantee is unchanged.
  await expect(dialog.getByRole('button',{name:/review selected OCR text for draft/i})).toBeDisabled();
  await expect(dialog.getByRole('button',{name:'Add reviewed OCR text to current draft'})).toHaveCount(0);
  expect(await history(page)).toBe(before);offline(network);
  await dialog.getByRole('button',{name:'Discard selected PNG review'}).click();
  await expect(frame(dialog)).toHaveCount(0);await expect(dialog.getByLabel('Recognized selected PNG text')).toHaveCount(0);
  expect(await old.evaluate(el=>[(el as HTMLCanvasElement).width,(el as HTMLCanvasElement).height])).toEqual([0,0]);
  expect(await history(page)).toBe(before);offline(network);
});

test('invalid PNG dimensions and actual excessive inflate never enter the browser image decoder; fresh valid file still works',async({page})=>{
  await page.addInitScript(()=>{
    const original=window.createImageBitmap.bind(window);const trace={calls:0};(window as any).__pngDecode=trace;
    window.createImageBitmap=((blob:ImageBitmapSource)=>{trace.calls++;return original(blob);}) as typeof createImageBitmap;
  });
  const {dialog,network}=await open(page);
  for(const bad of [syntheticPng(2049,1,new Uint8Array(5)),syntheticPng(1,1,new Uint8Array(500_000)),syntheticPng(1,1,Uint8Array.from([9,1,2,3,4]))]){
    await select(page,dialog,bad);await expect(status(dialog)).toContainText('Choose a static, non-interlaced RGB or RGBA PNG');
    await expect(frame(dialog)).toHaveCount(0);expect(await page.evaluate(()=>(window as any).__pngDecode.calls)).toBe(0);
  }
  await select(page,dialog,tiny());await expect(frame(dialog)).toBeVisible();expect(await page.evaluate(()=>(window as any).__pngDecode.calls)).toBe(1);
  offline(network);
});

test('fresh picker identity is retired across session ABA; late detached chooser cannot grant a file',async({page})=>{
  const {dialog,network}=await open(page);const oldChooser=await chooser(page,dialog);const oldInput=oldChooser.element();
  expect(await oldInput.evaluate(el=>el.isConnected)).toBe(true);
  await transition(page,'session');await expect(dialog).toHaveCount(0);
  expect(await oldInput.evaluate(el=>el.isConnected)).toBe(false);
  // Chromium may refuse a detached chooser before dispatching its change;
  // either way the old exact input no longer owns an active review.
  try{await oldChooser.setFiles(await syntheticFilePath(tiny()),{timeout:2000});}
  catch(error){expect(String(error)).toMatch(/detached|not attached|not connected|timeout/i);}
  expect((await chooserEvents(oldChooser)).every(event=>!event.connected&&event.target&&event.currentTarget)).toBe(true);
  await page.getByRole('button',{name:'PNG review',exact:true}).click();await expect(dialog).toBeVisible();await expect(frame(dialog)).toHaveCount(0);
  const next=await chooser(page,dialog);expect(await next.element().evaluate((el,old)=>el!==old,oldInput)).toBe(true);
  await selectOwnedFile(next,tiny());await expect(frame(dialog)).toBeVisible();offline(network);
});

test('view ABA retires a held real image decoder; late bitmap closes, never republishes, and a fresh review works',async({page})=>{
  await page.addInitScript(()=>{
    const original=window.createImageBitmap.bind(window);
    const trace={calls:0,bitmap:null as ImageBitmap|null,release:null as (()=>Promise<void>)|null};(window as any).__heldPngDecode=trace;
    window.createImageBitmap=((blob:ImageBitmapSource)=>{
      trace.calls++;if(trace.calls!==1)return original(blob);
      return new Promise<ImageBitmap>((resolve,reject)=>{trace.release=async()=>{try{trace.bitmap=await original(blob);resolve(trace.bitmap);}catch(error){reject(error);}};});
    }) as typeof createImageBitmap;
  });
  const {dialog,network}=await open(page);await select(page,dialog,tiny());
  await expect.poll(()=>page.evaluate(()=>(window as any).__heldPngDecode.calls)).toBe(1);
  await transition(page,'view');await expect(dialog).toHaveCount(0);
  await page.getByRole('button',{name:'PNG review',exact:true}).click();await expect(dialog).toBeVisible();await expect(frame(dialog)).toHaveCount(0);
  await select(page,dialog,tiny());await expect(status(dialog)).toContainText('previous local file preparation is still finishing');
  await page.evaluate(async()=>await (window as any).__heldPngDecode.release());
  await expect.poll(()=>page.evaluate(()=>{const b=(window as any).__heldPngDecode.bitmap;return [b?.width,b?.height];})).toEqual([0,0]);
  await expect(frame(dialog)).toHaveCount(0);
  await select(page,dialog,tiny());await expect(frame(dialog)).toBeVisible();expect(await page.evaluate(()=>(window as any).__heldPngDecode.calls)).toBe(2);
  offline(network);
});

test('native dialog close retires the selected image, held OCR and exact external consent; old text cannot return',async({page})=>{
  await page.addInitScript(()=>{
    const Original=window.Worker,trace={started:0,terminated:0,deliver:null as (()=>void)|null};(window as any).__pngOcr=trace;
    window.Worker=class extends Original{
      private isOcr=false;
      constructor(url:string|URL,options?:WorkerOptions){super(url,options);this.isOcr=String(url).includes('windowOcrWorker');if(this.isOcr)trace.started++;}
      postMessage(data:unknown,options?:StructuredSerializeOptions|Transferable[]){
        if(this.isOcr){const cb=this.onmessage;trace.deliver=()=>cb?.call(this,new MessageEvent('message',{data:{text:'RETIRED SYNTHETIC OCR',truncated:false}}));return;}
        if(Array.isArray(options))super.postMessage(data,options);else super.postMessage(data,options);
      }
      terminate(){if(this.isOcr)trace.terminated++;super.terminate();}
    };
  });
  const {dialog,network}=await open(page);await select(page,dialog,tiny());await expect(frame(dialog)).toBeVisible();
  const oldCanvas=(await frame(dialog).elementHandle())!;
  await dialog.getByRole('button',{name:'Read English text locally'}).click();
  await expect.poll(()=>page.evaluate(()=>(window as any).__pngOcr.started)).toBe(1);
  const panel=dialog.getByRole('region',{name:'Optional external image analysis'});
  await panel.getByRole('button',{name:'Analyze via FreeAPI (optional external service)'}).click();
  await panel.getByRole('button',{name:'Review still and question (no upload)'}).click();
  const send=panel.getByRole('button',{name:'Send this still and question to FreeAPI'});await expect(send).toBeEnabled();
  const oldSend=(await send.elementHandle())!;
  // Programmatic native close is not approval. It exercises the real dialog
  // close event, which must retire all exact local work and consent.
  await dialog.evaluate(el=>(el as HTMLDialogElement).close());
  await expect(dialog).toHaveCount(0);await expect.poll(()=>page.evaluate(()=>(window as any).__pngOcr.terminated)).toBe(1);
  expect(await oldCanvas.evaluate(el=>[(el as HTMLCanvasElement).width,(el as HTMLCanvasElement).height])).toEqual([0,0]);
  await oldSend.evaluate(el=>(el as HTMLButtonElement).click());await page.evaluate(()=>(window as any).__pngOcr.deliver?.());
  await page.getByRole('button',{name:'PNG review',exact:true}).click();await expect(dialog).toBeVisible();
  await expect(frame(dialog)).toHaveCount(0);await expect(dialog.getByLabel('Recognized selected PNG text')).toHaveCount(0);
  offline(network);
});

test('external analysis sends only the exact separately confirmed reencoded image, not original PNG or hidden alpha',async({page})=>{
  const {dialog,network}=await open(page);const before=await history(page);const original=tiny();
  await select(page,dialog,original);await expect(frame(dialog)).toBeVisible();
  const shown=await frame(dialog).evaluate(el=>Array.from((el as HTMLCanvasElement).getContext('2d')!.getImageData(0,0,2,1).data));
  expect(shown).toEqual(expectedPixels);offline(network);
  const panel=dialog.getByRole('region',{name:'Optional external image analysis'});
  await panel.getByRole('button',{name:'Analyze via FreeAPI (optional external service)'}).click();
  await panel.getByLabel('Question for FreeAPI').fill('Read this synthetic selected PNG only.');
  await panel.getByRole('button',{name:'Review still and question (no upload)'}).click();
  const image=panel.getByRole('img',{name:'Exact still proposed for FreeAPI'}),send=panel.getByRole('button',{name:'Send this still and question to FreeAPI'});
  await expect(send).toBeEnabled();
  const exact=await image.evaluate(async el=>{
    const local=el as HTMLImageElement;const c=document.createElement('canvas');c.width=local.naturalWidth;c.height=local.naturalHeight;
    const ctx=c.getContext('2d')!;ctx.drawImage(local,0,0);
    const blob=await(await fetch(local.src)).blob();
    const dataUrl=await new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>reject(reader.error);reader.readAsDataURL(blob);});
    return {pixels:Array.from(ctx.getImageData(0,0,c.width,c.height).data),dataUrl};
  });
  expect(exact.pixels).toEqual(expectedPixels);const encoded=Buffer.from(exact.dataUrl.split(',')[1],'base64');
  expect(encoded).not.toEqual(original);expect(encoded.includes(Buffer.from(marker))).toBe(false);
  const kinds:string[]=[];for(let offset=8;offset<encoded.length;){const length=encoded.readUInt32BE(offset);kinds.push(encoded.subarray(offset+4,offset+8).toString());offset+=length+12;}
  expect(kinds.every(kind=>['IHDR','IDAT','IEND'].includes(kind))).toBe(true);
  offline(network);await send.evaluate(el=>(el as HTMLButtonElement).click());offline(network);
  network.permit();await send.click();await expect(panel.getByLabel('FreeAPI image analysis result')).toHaveValue(answer);
  expect(network.posts).toHaveLength(1);expect(network.posts[0].body).toEqual({userPrompt:'Read this synthetic selected PNG only.',image:exact.dataUrl});
  for(const header of ['authorization','cookie','referer'])expect(network.posts[0].headers[header]).toBeUndefined();
  expect(network.attempted.filter(name=>name==='vision:POST')).toHaveLength(1);expect(network.attempted.every(name=>name==='vision:POST'||name==='vision:OPTIONS')).toBe(true);
  expect(network.unexpected).toEqual([]);expect(network.staticCount()).toBeGreaterThan(0);expect(await history(page)).toBe(before);
});

test('host without bounded deflate support offers no file chooser or fallback',async({page})=>{
  await page.addInitScript(()=>Object.defineProperty(window,'DecompressionStream',{configurable:true,value:undefined}));
  const {dialog,network}=await open(page);await expect(dialog.getByRole('note')).toContainText('unavailable');
  await expect(dialog.getByRole('button',{name:'Choose one PNG file'})).toBeDisabled();
  await expect(frame(dialog)).toHaveCount(0);await expect(dialog.getByRole('region',{name:'Optional external image analysis'})).toHaveCount(0);offline(network);
});



const pngDraftKey=(owner:string)=>'manus-composer-draft-v2:session:'+encodeURIComponent(owner);
const readPngDrafts=(page:Page)=>page.evaluate(({a,b})=>[localStorage.getItem(a),localStorage.getItem(b)],
  {a:pngDraftKey(A),b:pngDraftKey(B)});
async function openPngDraft(page:Page){
  const editor=page.getByPlaceholder('Describe your next objective...');
  const fixture=await open(page,async()=>{
    await editor.fill('A existing  \n');
    await page.evaluate(key=>localStorage.setItem(key,'B unchanged'),pngDraftKey(B));
  });
  return {...fixture,editor};
}
const pngDraftBridge=(dialog:Dialog)=>dialog.getByRole('region',{name:'Local selected PNG text for draft'});
const pngDraftPrepare=(dialog:Dialog)=>pngDraftBridge(dialog).getByRole('button',{name:'Review selected OCR text for draft'});
const pngDraftConfirm=(dialog:Dialog)=>pngDraftBridge(dialog).getByRole('button',{name:'Add reviewed OCR text to current draft'});
const pngDraftExcerpt=(dialog:Dialog)=>pngDraftBridge(dialog).getByLabel('Exact selected PNG OCR text for draft');
async function realPngText(page:Page,dialog:Dialog){
  await select(page,dialog,await textPng(page));
  await expect(frame(dialog)).toBeVisible();
  await dialog.getByRole('button',{name:'Read English text locally'}).click();
  const recognized=dialog.getByLabel('Recognized selected PNG text');
  await expect(recognized).toHaveValue('MANUS TEST 4271',{timeout:20_000});
  return recognized;
}
async function reviewPngPrefix(page:Page,dialog:Dialog,recognized:ReturnType<Page['getByLabel']>,length:number,expected:string){
  await selectVisibleOcrPrefix(page,recognized,length);
  await expect(pngDraftPrepare(dialog)).toBeEnabled();
  await pngDraftPrepare(dialog).click();
  await expect(pngDraftExcerpt(dialog)).toHaveText(expected);
}

test('actual local selected PNG OCR excerpt becomes only one manually reviewed editable session draft',async({page})=>{
  test.setTimeout(45_000);
  const {dialog,network,editor}=await openPngDraft(page);
  const before=JSON.parse(await history(page)),recognized=await realPngText(page,dialog);
  await expect(pngDraftPrepare(dialog)).toBeDisabled();await expect(pngDraftConfirm(dialog)).toHaveCount(0);
  expect(await readPngDrafts(page)).toEqual(['A existing  \n','B unchanged']);offline(network);
  await selectVisibleOcrPrefix(page,recognized,5);
  await expect(pngDraftPrepare(dialog)).toBeEnabled();
  // Even an enabled button cannot prepare a review from a script-only click.
  await pngDraftPrepare(dialog).evaluate(el=>(el as HTMLButtonElement).click());
  await expect(pngDraftConfirm(dialog)).toHaveCount(0);
  await pngDraftPrepare(dialog).click();
  await expect(pngDraftExcerpt(dialog)).toHaveText('MANUS');
  await expect(pngDraftBridge(dialog).getByText(/locally saved editable draft/)).toBeVisible();
  expect(JSON.parse(await history(page))).toEqual(before);offline(network);
  const old=(await pngDraftConfirm(dialog).elementHandle())!;
  await pngDraftConfirm(dialog).evaluate(el=>(el as HTMLButtonElement).click());
  expect(JSON.parse(await history(page))).toEqual(before);
  await pngDraftConfirm(dialog).click();
  const expected='A existing  \n\n\nMANUS';
  await expect(pngDraftBridge(dialog).getByRole('status')).toContainText('Selected PNG text added to your locally saved draft');
  await expect(pngDraftConfirm(dialog)).toHaveCount(0);
  expect(await readPngDrafts(page)).toEqual([expected,'B unchanged']);
  const after=JSON.parse(await history(page));
  expect(after).toEqual({...before,drafts:before.drafts.map((item:[string,string|null])=>item[0]===pngDraftKey(A)?[item[0],expected]:item)});
  await old.evaluate(el=>(el as HTMLButtonElement).click());expect(JSON.parse(await history(page))).toEqual(after);
  await dialog.getByRole('button',{name:'Close PNG review'}).click();
  await expect(editor).toHaveValue(expected);await page.reload();await expect(editor).toHaveValue(expected);
  expect(await readPngDrafts(page)).toEqual([expected,'B unchanged']);offline(network);
});

test('selected PNG draft review cancels, retires on changed range and reread, and refuses a newer raw saved draft',async({page})=>{
  test.setTimeout(45_000);
  const {dialog,network}=await openPngDraft(page),before=JSON.parse(await history(page));
  const recognized=await realPngText(page,dialog);
  await reviewPngPrefix(page,dialog,recognized,5,'MANUS');
  await pngDraftBridge(dialog).getByRole('button',{name:'Cancel OCR draft review'}).click();
  await expect(pngDraftConfirm(dialog)).toHaveCount(0);expect(JSON.parse(await history(page))).toEqual(before);
  await reviewPngPrefix(page,dialog,recognized,5,'MANUS');
  await selectVisibleOcrPrefix(page,recognized,3);
  await expect(pngDraftConfirm(dialog)).toHaveCount(0);expect(JSON.parse(await history(page))).toEqual(before);
  await reviewPngPrefix(page,dialog,recognized,5,'MANUS');
  const old=(await pngDraftConfirm(dialog).elementHandle())!;
  await dialog.getByRole('button',{name:'Read English text locally'}).click();
  await expect(recognized).toHaveValue('MANUS TEST 4271',{timeout:20_000});
  await expect(pngDraftPrepare(dialog)).toBeDisabled();await expect(pngDraftConfirm(dialog)).toHaveCount(0);
  await old.evaluate(el=>(el as HTMLButtonElement).click());
  expect(JSON.parse(await history(page))).toEqual(before);
  await reviewPngPrefix(page,dialog,recognized,5,'MANUS');
  // Synthetic tampering of only the shown frozen excerpt must not save.
  await pngDraftExcerpt(dialog).evaluate(el=>{el.textContent='ALTERED';});
  await pngDraftConfirm(dialog).click();
  await expect(pngDraftBridge(dialog).getByRole('status')).toContainText('selected or reviewed text changed');
  expect(JSON.parse(await history(page))).toEqual(before);
  await reviewPngPrefix(page,dialog,recognized,5,'MANUS');
  await page.evaluate(key=>localStorage.setItem(key,'A newer saved draft'),pngDraftKey(A));
  await pngDraftConfirm(dialog).click();
  await expect(pngDraftBridge(dialog).getByRole('status')).toContainText('saved composer draft changed');
  expect(await readPngDrafts(page)).toEqual(['A newer saved draft','B unchanged']);
  expect(JSON.parse(await history(page))).toEqual({...before,drafts:before.drafts.map((item:[string,string|null])=>
    item[0]===pngDraftKey(A)?[item[0],'A newer saved draft']:item)});
  offline(network);
});

for(const stage of ['getItem','setItem getter'] as const) test('selected PNG confirmation retires during same-session '+stage+' view ABA before writing',async({page})=>{
  test.setTimeout(45_000);
  const {dialog,network}=await openPngDraft(page),before=await history(page);
  const recognized=await realPngText(page,dialog);await reviewPngPrefix(page,dialog,recognized,5,'MANUS');
  await pngDraftConfirm(dialog).evaluate(async(button,{key,stage})=>{
    const storePath='/src/store/useAgentStore.ts',draftPath='/src/lib/composerDrafts.ts';
    const {useAgentStore}=await import(storePath),{composerDrafts}=await import(draftPath);
    const checkpoint={triggered:false,sameScope:false};(window as any).__pngDraftSetterProbe=checkpoint;
    let armed=false;
    // Only the exact live synthetic fixture's real confirm click arms the
    // injected storage accessor; unrelated app reads/writes beforehand do not.
    button.addEventListener('click',event=>{armed=event.isTrusted&&event.target===button&&button.isConnected;},{capture:true,once:true});
    const change=()=>{
      checkpoint.triggered=true;const scope=composerDrafts.getScope(),state=useAgentStore.getState();
      state.setView('settings');state.setView('workspace');checkpoint.sameScope=composerDrafts.getScope()===scope;
    };
    if(stage==='getItem'){
      const original=Storage.prototype.getItem;
      Storage.prototype.getItem=function(selectedKey:string){
        const value=original.call(this,selectedKey);
        if(armed&&selectedKey===key){Storage.prototype.getItem=original;change();}
        return value;
      };
    }else{
      const descriptor=Object.getOwnPropertyDescriptor(Storage.prototype,'setItem');
      if(!descriptor?.configurable||typeof descriptor.value!=='function')throw Error('Missing fixture setter');
      Object.defineProperty(Storage.prototype,'setItem',{configurable:true,get(){
        if(armed){Object.defineProperty(Storage.prototype,'setItem',descriptor);change();}
        return descriptor.value;
      }});
    }
  },{key:pngDraftKey(A),stage});
  await pngDraftConfirm(dialog).click();
  expect(await page.evaluate(()=>(window as any).__pngDraftSetterProbe)).toEqual({triggered:true,sameScope:true});
  await expect(dialog).toHaveCount(0);
  await page.getByRole('button',{name:'PNG review',exact:true}).click();
  await expect(dialog).toBeVisible();await expect(pngDraftBridge(dialog)).toHaveCount(0);
  expect(await history(page)).toBe(before);offline(network);
});

test('a same-owner raw saved draft read that mutates the visible selected range cannot append the former excerpt',async({page})=>{
  test.setTimeout(45_000);
  const {dialog,network}=await openPngDraft(page),before=await history(page);
  const recognized=await realPngText(page,dialog);await reviewPngPrefix(page,dialog,recognized,5,'MANUS');
  const input=(await recognized.elementHandle())!;
  await pngDraftConfirm(dialog).evaluate((button,{key,input})=>{
    if(!(input instanceof HTMLTextAreaElement)||!input.isConnected||input.closest('dialog')!==button.closest('dialog'))
      throw Error('Expected exact synthetic selected PNG text field');
    const original=Storage.prototype.getItem;let armed=false;
    const checkpoint={changed:false,range:null as [number,number]|null};(window as any).__pngDraftRangeProbe=checkpoint;
    button.addEventListener('click',event=>{armed=event.isTrusted&&event.target===button&&button.isConnected;},{capture:true,once:true});
    Storage.prototype.getItem=function(selectedKey:string){
      const value=original.call(this,selectedKey);
      if(armed&&selectedKey===key){
        Storage.prototype.getItem=original;
        // Adverse fixture only: this is NOT a user action or a review.
        // No synthetic select/review event is dispatched to authorize a write.
        input.setSelectionRange(0,3);
        // Record the actual range while the raw storage accessor is still
        // running. The host may restore the prior selection after the click.
        checkpoint.range=[input.selectionStart,input.selectionEnd];checkpoint.changed=true;
      }
      return value;
    };
  },{key:pngDraftKey(A),input});
  await pngDraftConfirm(dialog).click();
  expect(await page.evaluate(()=>(window as any).__pngDraftRangeProbe)).toEqual({changed:true,range:[0,3]});
  await expect(pngDraftConfirm(dialog)).toHaveCount(0);expect(await history(page)).toBe(before);
  await reviewPngPrefix(page,dialog,recognized,3,'MAN');await pngDraftConfirm(dialog).click();
  await expect(pngDraftBridge(dialog).getByRole('status')).toContainText('Selected PNG text added to your locally saved draft');
  expect(await readPngDrafts(page)).toEqual(['A existing  \n\n\nMAN','B unchanged']);offline(network);
});

test('selected PNG excerpt review retires on composer scope ABA and subsequent session ABA',async({page})=>{
  test.setTimeout(45_000);
  const {dialog,network}=await openPngDraft(page),before=await history(page);
  const recognized=await realPngText(page,dialog);await reviewPngPrefix(page,dialog,recognized,5,'MANUS');
  const old=(await pngDraftConfirm(dialog).elementHandle())!;
  await page.evaluate(async a=>{
    const path='/src/lib/composerDrafts.ts';const {composerDrafts}=await import(path);
    const scope=composerDrafts.getScope();composerDrafts.selectOwner(undefined);composerDrafts.selectOwner(a);
    if(composerDrafts.getScope()===scope)throw Error('Expected different same-owner draft scope');
  },A);
  await expect(recognized).toHaveValue('MANUS TEST 4271');await expect(pngDraftBridge(dialog)).toHaveCount(0);
  await old.evaluate(el=>(el as HTMLButtonElement).click());expect(await history(page)).toBe(before);
  await dialog.getByRole('button',{name:'Read English text locally'}).click();
  await expect(recognized).toHaveValue('MANUS TEST 4271',{timeout:20_000});
  await reviewPngPrefix(page,dialog,recognized,5,'MANUS');
  const fresh=(await pngDraftConfirm(dialog).elementHandle())!;
  await transition(page,'session');await expect(dialog).toHaveCount(0);
  await fresh.evaluate(el=>(el as HTMLButtonElement).click());
  await page.getByRole('button',{name:'PNG review',exact:true}).click();
  await expect(dialog).toBeVisible();await expect(pngDraftBridge(dialog)).toHaveCount(0);
  expect(await history(page)).toBe(before);offline(network);
});

test('a separately confirmed synthetic FreeAPI result never becomes selected local PNG OCR draft text',async({page})=>{
  const {dialog,network}=await openPngDraft(page),before=await history(page);
  await select(page,dialog,tiny());await expect(frame(dialog)).toBeVisible();
  const panel=dialog.getByRole('region',{name:'Optional external image analysis'});
  await panel.getByRole('button',{name:'Analyze via FreeAPI (optional external service)'}).click();
  await panel.getByRole('button',{name:'Review still and question (no upload)'}).click();
  const send=panel.getByRole('button',{name:'Send this still and question to FreeAPI'});await expect(send).toBeEnabled();
  network.permit();await send.click();await expect(panel.getByLabel('FreeAPI image analysis result')).toHaveValue(answer);
  await expect(pngDraftBridge(dialog)).toHaveCount(0);await expect(dialog.getByLabel('Recognized selected PNG text')).toHaveCount(0);
  expect(await history(page)).toBe(before);expect(network.posts).toHaveLength(1);
  expect(network.attempted.filter(name=>name==='vision:POST')).toHaveLength(1);
  expect(network.attempted.every(name=>name==='vision:POST'||name==='vision:OPTIONS')).toBe(true);
  expect(network.unexpected).toEqual([]);expect(network.staticCount()).toBeGreaterThan(0);
});

test('selected image guide uses reviewed raster pixels, never paints the PNG, and retires on same-file replacement',async({page})=>{
  const {dialog,network}=await open(page),before=await history(page);
  // Large, synthetic valid image; browser PNG encoder creates compressed
  // raster bytes, then the existing trusted selected-file path reviews them.
  const bytes=Buffer.from(await page.evaluate(()=>{
    const c=document.createElement('canvas');c.width=1280;c.height=720;
    const ctx=c.getContext('2d')!;ctx.fillStyle='#fff';ctx.fillRect(0,0,1280,720);
    ctx.fillStyle='#168a57';ctx.fillRect(600,300,680,420);
    return c.toDataURL('image/png').split(',')[1];
  }),'base64');
  await select(page,dialog,bytes);
  const image=frame(dialog);
  await expect(image).toBeVisible();
  expect(await image.evaluate(el=>[(el as HTMLCanvasElement).width,(el as HTMLCanvasElement).height])).toEqual([960,540]);
  const original=await image.evaluate(el=>(el as HTMLCanvasElement).toDataURL());
  const launch=dialog.getByRole('button',{name:'Open selected image guide'});
  await launch.click();
  const guide=dialog.getByRole('region',{name:'Selected image guide'});
  await expect(guide).toContainText('No live window or screen is captured');
  const add=guide.getByRole('button',{name:'Add click here'});
  await image.evaluate(el=>el.dispatchEvent(new MouseEvent('click',{bubbles:true,clientX:20,clientY:25})));
  await expect(add).toBeDisabled();
  // Independently witness the actual native offset and layout used by the
  // browser; avoid guessing its rounded CSS position on fractional scaling.
  const rect=await image.boundingBox();expect(rect).not.toBeNull();
  await image.evaluate(el=>{
    el.addEventListener('click',event=>{
      const e=event as MouseEvent,c=el as HTMLCanvasElement,r=c.getBoundingClientRect();
      (window as any).__pngGuidePoint={trusted:e.isTrusted,x:Math.floor(e.offsetX/r.width*c.width),
        y:Math.floor(e.offsetY/r.height*c.height)};
    },{once:true});
  });
  await image.click({position:{x:Math.floor(rect!.width)-8,y:Math.floor(rect!.height)-8}});
  const p=await page.evaluate(()=>(window as any).__pngGuidePoint as {trusted:boolean;x:number;y:number});
  expect(p.trusted).toBe(true);expect(p.x).toBeGreaterThan(900);expect(p.x).toBeLessThan(960);
  expect(p.y).toBeGreaterThan(480);expect(p.y).toBeLessThan(540);
  await expect(dialog.getByText('Selected image point: '+p.x+', '+p.y+' · local image pixels only',{exact:true})).toBeVisible();
  const draft=guide.getByRole('textbox',{name:'Guide steps'});
  await draft.fill('click 1279 719');await guide.getByRole('button',{name:'Preview guide'}).click();
  const overlay=dialog.getByTestId('freefall-guide-overlay');await expect(overlay).toHaveCount(0);
  await guide.getByRole('button',{name:'Clear guide'}).click();await add.click();
  await expect(draft).toHaveValue('click '+p.x+' '+p.y);
  await guide.getByRole('button',{name:'Preview guide'}).click();
  await expect(overlay).toHaveAttribute('viewBox','0 0 960 540');
  await expect(overlay.locator('circle').first()).toHaveAttribute('cx',String(p.x+.5));
  await expect(overlay.locator('circle').first()).toHaveAttribute('cy',String(p.y+.5));
  expect(await overlay.evaluate(el=>getComputedStyle(el).pointerEvents)).toBe('none');
  expect(await image.evaluate(el=>(el as HTMLCanvasElement).toDataURL())).toBe(original);
  const stale=(await image.elementHandle())!;
  await select(page,dialog,bytes);
  await expect(launch).toBeVisible();await expect(overlay).toHaveCount(0);
  expect(await stale.evaluate(el=>[(el as HTMLCanvasElement).width,(el as HTMLCanvasElement).height])).toEqual([0,0]);
  await launch.click();await expect(draft).toHaveValue('');await expect(add).toBeDisabled();
  await expect(dialog.getByText(/^Selected image point:/)).toHaveCount(0);
  await dialog.getByRole('button',{name:'Discard selected PNG review'}).click();
  await expect(launch).toHaveCount(0);
  expect(await history(page)).toBe(before);offline(network);
});

test('selected image guide revokes a pending-picker generation and an existing guide on same-ID scope ABA',async({page})=>{
  const {dialog,network}=await open(page),before=await history(page);
  const resetScope=()=>page.evaluate(async owner=>{
    const path='/src/lib/composerDrafts.ts';const {composerDrafts}=await import(path);
    composerDrafts.selectOwner(undefined);composerDrafts.selectOwner(owner);
  },A);
  const pending=await chooser(page,dialog);
  await resetScope();await selectOwnedFile(pending,tiny());
  await expect(frame(dialog)).toBeVisible();
  const launch=dialog.getByRole('button',{name:'Open selected image guide'});
  await expect(launch).toHaveCount(0);
  await select(page,dialog,tiny());await expect(launch).toBeVisible();await launch.click();
  const guide=dialog.getByRole('region',{name:'Selected image guide'});
  await guide.getByRole('textbox',{name:'Guide steps'}).fill('click 1 0');
  await guide.getByRole('button',{name:'Preview guide'}).click();
  const overlay=dialog.getByTestId('freefall-guide-overlay');await expect(overlay).toHaveCount(1);
  await resetScope();
  await expect(guide).toHaveCount(0);await expect(overlay).toHaveCount(0);await expect(frame(dialog)).toBeVisible();
  await select(page,dialog,tiny());await expect(launch).toBeVisible();
  await transition(page,'session');await expect(dialog).toHaveCount(0);
  expect(await history(page)).toBe(before);offline(network);
});

test('selected PNG named guide point can be entered using the keyboard and retires with the exact image owner',async({page})=>{
  const {dialog,network}=await open(page),before=await history(page);
  await select(page,dialog,tiny());
  const image=frame(dialog);
  await expect(image).toBeVisible();
  expect(await image.evaluate(el=>[(el as HTMLCanvasElement).width,(el as HTMLCanvasElement).height])).toEqual([2,1]);
  const launch=dialog.getByRole('button',{name:'Open selected image guide'});
  const guide=dialog.getByRole('region',{name:'Selected image guide'});
  const assist=guide.getByRole('group',{name:'Local AI guide suggestion'});
  const mode=assist.getByRole('checkbox',{name:'Enter local pixels instead of picking'});
  const point=assist.getByRole('textbox',{name:/Local image point/}),label=assist.getByRole('textbox',{name:'Guide target label'});
  const save=assist.getByRole('button',{name:'Save named point'});
  async function openTyped(){
    await launch.press('Enter');
    await guide.getByRole('button',{name:'Open local AI guide suggestion'}).press('Enter');
    await mode.focus();await page.keyboard.press('Space');
    await expect(mode).toBeChecked();await expect(point).toBeVisible();
  }
  await openTyped();
  await point.fill('1 0');await label.fill('Visible pixel');
  await expect(save).toBeEnabled();
  await save.press('Enter');
  await expect(assist.getByText('#1 Visible pixel at 1, 0',{exact:true})).toBeVisible();
  await expect(dialog.getByText(/^Selected image point:/)).toHaveCount(0); // no pointer selection minted
  await expect(assist.getByLabel('Exact AI guide request')).toHaveCount(0);
  await point.fill('0 0');await label.fill('Retired point');
  const oldSave=(await save.elementHandle())!;
  await select(page,dialog,tiny()); // equal size, different selected-image receipt
  await openTyped();
  await expect(point).toHaveValue('');await expect(label).toHaveValue('');
  await expect(assist.getByText(/^#1 /)).toHaveCount(0);
  await oldSave.evaluate(el=>(el as HTMLButtonElement).click());
  await expect(assist.getByText(/^#1 /)).toHaveCount(0);
  await point.fill('0 0');await label.fill('New local pixel');
  const retired=(await save.elementHandle())!;
  await page.evaluate(async a=>{
    const path='/src/lib/composerDrafts.ts';const {composerDrafts}=await import(path);
    composerDrafts.selectOwner(undefined);composerDrafts.selectOwner(a);
  },A);
  await expect(guide).toHaveCount(0);await expect(image).toBeVisible();
  await retired.evaluate(el=>(el as HTMLButtonElement).click());
  await expect(guide).toHaveCount(0);
  expect(await history(page)).toBe(before);offline(network);
});

test('selected image guide sends only separately approved manual labels and ignores a late proposal after replacement',async({page})=>{
  const origin='http://127.0.0.1:11984',model='qwen2.5:1.5b';
  const calls:{method:string;body:string|null}[]=[],unexpected:string[]=[];
  let budget=0,hold=false;
  let release:()=>void=()=>{};
  const {dialog,network}=await open(page,async()=>{
    await page.evaluate(async({origin,model})=>{
      const path='/src/store/useSettingsStore.ts';const {useSettingsStore}=await import(path);
      const s=useSettingsStore.getState();s.setModelConfig({provider:'ollama',model,maxTokens:2048,baseUrl:origin});
      s.setProviderAccessPoint('ollama',origin);
    },{origin,model});
    await page.route(origin+'/**',async route=>{
      const req=route.request(),method=req.method();
      const tags=req.url()===origin+'/api/tags',chat=req.url()===origin+'/api/chat';
      if((!tags&&!chat)||budget<=0){unexpected.push(method+' '+req.url());return route.abort();}
      const headers={'access-control-allow-origin':new URL(page.url()).origin,
        'access-control-allow-methods':'GET,POST,OPTIONS','access-control-allow-headers':'content-type,accept'};
      if(method==='OPTIONS')return route.fulfill({status:204,headers});
      if(tags&&method==='GET'){calls.push({method,body:req.postData()});return route.fulfill({headers,json:{models:[{name:model,model}]}});}
      if(chat&&method==='POST'){
        budget--;calls.push({method,body:req.postData()});
        if(hold)await new Promise<void>(r=>{release=r;});
        try{return await route.fulfill({headers,json:{model,done:true,done_reason:'stop',message:{role:'assistant',content:'{"guide":"focus #1\\nclick #2"}'}}});}
        catch(error){if(!hold)throw error;return;}
      }
      unexpected.push(method+' '+req.url());return route.abort();
    });
  });
  const before=await history(page),bytes=await textPng(page);
  await select(page,dialog,bytes);
  const image=frame(dialog),launch=dialog.getByRole('button',{name:'Open selected image guide'});
  const guide=dialog.getByRole('region',{name:'Selected image guide'});
  async function prepare(){
    await launch.click();await guide.getByRole('button',{name:'Open local AI guide suggestion'}).click();
    for(const point of [{x:40,y:45,label:'First'},{x:70,y:85,label:'Second'}]){
      await image.click({position:{x:point.x,y:point.y}});
      await guide.getByRole('textbox',{name:'Guide target label'}).fill(point.label);
      await guide.getByRole('button',{name:'Save named point'}).click();
    }
    await guide.getByRole('textbox',{name:'Guide objective'}).fill('Mark First then click Second');
    await guide.getByRole('button',{name:'Review AI guide request'}).click();
    return await guide.getByLabel('Exact AI guide request').textContent();
  }
  const review=await prepare();expect(review).toBeTruthy();expect(calls).toEqual([]);
  const send=guide.getByRole('button',{name:'Send reviewed guide once'});
  await send.evaluate(el=>(el as HTMLButtonElement).click());expect(calls).toEqual([]);expect(unexpected).toEqual([]);
  budget=1;await send.click();
  const proposal=guide.getByLabel('Reviewed AI guide proposal');
  await expect(proposal).toHaveText('focus #1\nclick #2');
  expect(calls.map(c=>c.method)).toEqual(['GET','POST']);
  expect(calls[1].body).toBe(review);
  expect(JSON.parse(JSON.parse(review!).messages[1].content)).toEqual({objective:'Mark First then click Second',
    targets:[{id:'#1',label:'First'},{id:'#2',label:'Second'}]});
  expect(review).not.toMatch(/MANUS TEST 4271|PRIVATE_PNG_|data:image|base64/);
  const overlay=dialog.getByTestId('freefall-guide-overlay');
  await expect(overlay).toHaveCount(0);
  await guide.getByRole('button',{name:'Use reviewed steps in draft'}).click();
  await expect(guide.getByRole('textbox',{name:'Guide steps'})).toHaveValue('move 40 45\nclick 70 85');
  await expect(overlay).toHaveCount(0);
  await guide.getByRole('button',{name:'Preview guide'}).click();
  await expect(overlay).toHaveCount(1);
  await guide.getByRole('button',{name:'Clear guide'}).click();
  await guide.getByRole('button',{name:'Close selected image guide'}).click();
  await prepare();
  hold=true;budget=1;
  try{
    await send.click();
    await expect.poll(()=>calls.filter(c=>c.method==='POST').length).toBe(2);
    await select(page,dialog,bytes);
  }finally{release();}
  await expect(launch).toBeVisible();await expect(proposal).toHaveCount(0);await expect(overlay).toHaveCount(0);
  expect(calls.map(c=>c.method)).toEqual(['GET','POST','GET','POST']);
  expect(await history(page)).toBe(before);
  expect(network.posts).toEqual([]);expect(network.unexpected).toEqual([]);expect(unexpected).toEqual([]);
  expect(network.staticCount()).toBeGreaterThan(0);
});

});

test('Freefall dry-run accepts a manual plan on a chosen still, shows pixel centers and never sends input', async ({page}) => {
  const d=await open(page,{surface:'window'},true);
  const posts:string[]=[];
  page.on('request', r => { if (!['GET','HEAD'].includes(r.method())) posts.push(r.url()); });
  const choose=d.getByRole('button',{name:'Choose a window'});
  await choose.click();
  const frame=d.getByRole('img',{name:'Local snapshot of the chosen window'});
  await frame.click({position:{x:40,y:45}});
  await d.getByRole('button',{name:'Open Freefall guide'}).click();
  await d.getByRole('button',{name:'Add move here'}).click();
  await frame.click({position:{x:70,y:85}});
  await d.getByRole('button',{name:'Add click here'}).click();
  const input=d.getByRole('textbox',{name:'Guide steps'});
  await expect(input).toHaveValue('move 40 45\nclick 70 85');
  const overlay=d.getByTestId('freefall-guide-overlay');
  await expect(overlay).toHaveCount(0);
  await d.getByRole('button',{name:'Preview guide'}).click();
  await expect(d.getByText('Step 1 of 2: move at 40, 45 (preview only).')).toBeVisible();
  await expect(overlay.locator('circle').first()).toHaveAttribute('cx','40.5');
  await d.getByRole('button',{name:'Next guide step'}).click();
  await expect(overlay.locator('circle').first()).toHaveAttribute('cy','85.5');
  await expect(overlay.locator('path')).toHaveCount(2);
  expect(await overlay.evaluate(el => getComputedStyle(el).pointerEvents)).toBe('none');
  await input.fill('move 999 40');
  await expect(overlay).toHaveCount(0);
  await d.getByRole('button',{name:'Preview guide'}).click();
  await expect(d.getByText('Use 1–6 lines', {exact:false})).toBeVisible();
  await input.fill('click 2 2');
  // A script-generated "approval" of the local guide is not a user gesture.
  await d.getByRole('button',{name:'Preview guide'}).evaluate(el => (el as HTMLButtonElement).click());
  await expect(overlay).toHaveCount(0);
  await d.getByRole('button',{name:'Preview guide'}).click();
  await expect(overlay).toHaveCount(1);
  await choose.click(); // same size, newly selected image must not inherit any plan.
  await expect(d.getByRole('button',{name:'Open Freefall guide'})).toBeVisible();
  await expect(overlay).toHaveCount(0);
  await d.getByRole('button',{name:'Open Freefall guide'}).click();
  await expect(input).toHaveValue('');
  expect(await page.evaluate(()=>[(window as any).__windowTest.calls,(window as any).__windowTest.stopped])).toEqual([2,2]);
  expect(posts).toEqual([]);
});

test('Freefall guide rejects stale same-session ownership and never reuses a plan after ABA',async({page})=>{
  const d=await open(page,{surface:'window'},true);
  await d.getByRole('button',{name:'Choose a window'}).click();
  await d.getByRole('button',{name:'Open Freefall guide'}).click();
  await d.getByRole('textbox',{name:'Guide steps'}).fill('click 4 3');
  await d.getByRole('button',{name:'Preview guide'}).click();
  await expect(d.getByTestId('freefall-guide-overlay')).toHaveCount(1);
  await page.evaluate(async a=>{
    const path='/src/lib/composerDrafts.ts';
    const {composerDrafts}=await import(path);
    composerDrafts.selectOwner(undefined); composerDrafts.selectOwner(a);
  },PREVIEW_A);
  await expect(d.getByTestId('freefall-guide-overlay')).toHaveCount(0);
  await expect(d.getByRole('button',{name:/Freefall guide/i})).toHaveCount(0);
  await expect(d.getByRole('img',{name:'Local snapshot of the chosen window'})).toBeVisible();
});

test('Freefall guide uses the reduced local image and stays aligned to its rendered pixels',async({page})=>{
  const d=await open(page,{surface:'window',frameSizes:[{width:1920,height:1080}]},true);
  await d.getByRole('button',{name:'Choose a window'}).click();
  const image=d.getByRole('img',{name:'Local snapshot of the chosen window'});
  await d.getByRole('button',{name:'Open Freefall guide'}).click();
  await image.evaluate(el=>el.dispatchEvent(new MouseEvent('click',{bubbles:true,clientX:12,clientY:15})));
  await expect(d.getByRole('button',{name:'Add click here'})).toBeDisabled();
  // Browser layout may scale the 960 x 540 backing pixels again.
  await image.click({position:{x:24,y:20}});
  await d.getByRole('button',{name:'Add click here'}).click();
  const draft=await d.getByRole('textbox',{name:'Guide steps'}).inputValue();
  const local=await image.evaluate(el=>{
    const c=el as HTMLCanvasElement,r=c.getBoundingClientRect();
    return {x:Math.floor(24/r.width*c.width),y:Math.floor(20/r.height*c.height),width:c.width,height:c.height};
  });
  expect([local.width,local.height]).toEqual([960,540]);
  expect(draft).toBe('click '+local.x+' '+local.y);
  await d.getByRole('button',{name:'Preview guide'}).click();
  const overlay=d.getByTestId('freefall-guide-overlay');
  await expect(overlay).toHaveAttribute('viewBox','0 0 960 540');
  await expect(overlay.locator('circle').first()).toHaveAttribute('cx',String(local.x+.5));
  const rects=await d.evaluate(el=>{
    const c=el.querySelector('canvas')!.getBoundingClientRect(),
      s=el.querySelector('[data-testid="freefall-guide-overlay"]')!.getBoundingClientRect();
    return [Math.abs(c.left-s.left),Math.abs(c.top-s.top),Math.abs(c.width-s.width),Math.abs(c.height-s.height)];
  });
  expect(rects.every(n=>n<=1)).toBe(true);
  await d.getByRole('button',{name:'Clear guide'}).click();
  await expect(overlay).toHaveCount(0);
  await expect(d.getByRole('textbox',{name:'Guide steps'})).toHaveValue('');
  await d.getByRole('button',{name:'Close Freefall guide'}).click();
  await expect(d.getByRole('textbox',{name:'Guide steps'})).toHaveCount(0);
});

test('an owner change while the picker is pending cannot grant a guide on the late still',async({page})=>{
  const d=await open(page,{surface:'window',delay:true},true);
  await d.getByRole('button',{name:'Choose a window'}).click();
  await expect.poll(()=>page.evaluate(()=>(window as any).__windowTest.calls)).toBe(1);
  await page.evaluate(async a=>{
    const path='/src/lib/composerDrafts.ts';
    const {composerDrafts}=await import(path);
    composerDrafts.selectOwner(undefined); composerDrafts.selectOwner(a);
    (window as any).__windowTest.resolve();
  },PREVIEW_A);
  await expect(d.getByRole('img',{name:'Local snapshot of the chosen window'})).toBeVisible();
  await expect(d.getByRole('button',{name:'Open Freefall guide'})).toHaveCount(0);
});

test('typed Freefall named window points are keyboard-accessible, local, exact and retired on a new still',async({page})=>{
  const d=await open(page,{surface:'window'},true);
  const attempted=await previewNetworkProbe(page);
  const historyNow=()=>page.evaluate(async()=>{
    const t='/src/store/useTranscriptStore.ts',q='/src/store/useTaskQueueStore.ts';
    const {useTranscriptStore}=await import(t),{useTaskQueueStore}=await import(q);const h=useTranscriptStore.getState();
    return JSON.stringify({messages:h.messagesBySession,events:h.eventsBySession,summaries:h.summariesBySession,
      tasks:useTaskQueueStore.getState().tasks,drafts:Object.keys(localStorage).filter(k=>k.startsWith('manus-composer-draft-v2:'))
        .sort().map(k=>[k,localStorage.getItem(k)])});
  });
  const before=await historyNow();
  const choose=d.getByRole('button',{name:'Choose a window'}),image=d.getByRole('img',{name:'Local snapshot of the chosen window'});
  const guide=d.getByRole('region',{name:'Freefall window guide'}),assist=guide.getByRole('group',{name:'Local AI guide suggestion'});
  const mode=assist.getByRole('checkbox',{name:'Enter local pixels instead of picking'});
  const point=assist.getByRole('textbox',{name:/Local image point/}),label=assist.getByRole('textbox',{name:'Guide target label'});
  const save=assist.getByRole('button',{name:'Save named point'});
  async function openTyped(){
    await d.getByRole('button',{name:'Open Freefall guide'}).press('Enter');
    await guide.getByRole('button',{name:'Open local AI guide suggestion'}).press('Enter');
    await mode.focus();await page.keyboard.press('Space');
    await expect(mode).toBeChecked();await expect(point).toBeVisible();
  }
  await choose.press('Enter');await expect(image).toBeVisible();
  // An ordinary pointer pick must not be used as fallback by invalid typed input.
  await image.click({position:{x:40,y:45}});
  await openTyped();await label.fill('Keyboard corner');
  await expect(save).toBeDisabled();
  for(const value of ['320 0','00 0','1.0 0','0 180','1e2 0']){
    await point.fill(value);await expect(save).toBeDisabled();
  }
  await point.fill('319 179');await expect(save).toBeEnabled();
  await save.evaluate(el=>(el as HTMLButtonElement).click());
  await expect(assist.getByText(/^#1 /)).toHaveCount(0);
  const field=(await point.elementHandle())!;
  for(const fault of ['clipped-input','covered-save','aria-hidden-ancestor','inert-ancestor','transparent-ancestor','unsupported-modal'] as const){
    await save.focus();
    const evidence=await save.evaluate((button,{input,fault})=>{
      if(!(button instanceof HTMLButtonElement)||!(input instanceof HTMLInputElement)||
          button.closest('dialog')!==input.closest('dialog')||document.activeElement!==button||
          input.getClientRects().length!==1)throw Error('Expected exact focused synthetic save and typed field');
      const root=button.closest('dialog'),parent=input.closest('label');
      if(!(root instanceof HTMLDialogElement)||!root.matches(':modal')||!parent||!root.contains(parent))
        throw Error('Expected actual current local guide modal');
      const originalStyle=parent.getAttribute('style'),originalAria=parent.getAttribute('aria-hidden'),
        originalInert=parent.getAttribute('inert');
      let cover:HTMLDivElement|undefined,supportsDescriptor:PropertyDescriptor|undefined,observed=false;
      if(fault==='clipped-input'){
        parent.style.overflow='hidden';parent.style.height='1px';
        const r=input.getBoundingClientRect(),clip=parent.getBoundingClientRect();
        observed=r.width>0&&r.height>0&&r.bottom>clip.top+parent.clientTop+parent.clientHeight&&
          document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)!==input;
      }else if(fault==='covered-save'){
        const r=button.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;
        if(!button.contains(document.elementFromPoint(x,y)))throw Error('Expected exposed Save before covering');
        cover=document.createElement('div');
        Object.assign(cover.style,{position:'fixed',left:r.left+'px',top:r.top+'px',width:r.width+'px',height:r.height+'px',
          zIndex:'2147483647',background:'#313131',pointerEvents:'auto'});
        root.append(cover);observed=document.elementFromPoint(x,y)===cover;
      }else if(fault==='aria-hidden-ancestor'){
        parent.setAttribute('aria-hidden','true');
        observed=parent.getAttribute('aria-hidden')==='true'&&input.isConnected&&input.getClientRects().length===1&&
          getComputedStyle(parent).visibility==='visible';
      }else if(fault==='inert-ancestor'){
        parent.inert=true;
        observed=parent.inert===true&&input.isConnected&&input.getClientRects().length===1;
      }else if(fault==='transparent-ancestor'){
        parent.style.opacity='0';
        observed=getComputedStyle(parent).opacity==='0'&&getComputedStyle(input).opacity==='1'&&
          input.isConnected&&input.getClientRects().length===1;
      }else{
        // Keep the actual current dialog, but make this host unable to
        // certify the top-layer selector. No system selection or capture.
        supportsDescriptor=Object.getOwnPropertyDescriptor(CSS,'supports');
        if(!supportsDescriptor?.configurable||!('value' in supportsDescriptor)||
            typeof supportsDescriptor.value!=='function'||!CSS.supports('selector(:modal)'))
          throw Error('Expected original supported modal-selector observation');
        const original=supportsDescriptor.value;
        Object.defineProperty(CSS,'supports',{...supportsDescriptor,value:function(...args:string[]){
          return args.length===1&&args[0]==='selector(:modal)'?false:original.apply(CSS,args);
        }});
        observed=root.matches(':modal')&&CSS.supports('selector(:modal)')===false;
      }
      if(!observed||document.activeElement!==button)throw Error('Expected actual hidden/covered control while Save retains keyboard focus');
      Object.defineProperty(window,'__typedGuideFaultRestore',{configurable:true,value:()=>{
        if(originalStyle===null)parent.removeAttribute('style');else parent.setAttribute('style',originalStyle);
        if(originalAria===null)parent.removeAttribute('aria-hidden');else parent.setAttribute('aria-hidden',originalAria);
        if(originalInert===null)parent.removeAttribute('inert');else parent.setAttribute('inert',originalInert);
        if(supportsDescriptor)Object.defineProperty(CSS,'supports',supportsDescriptor);
        cover?.remove();
      }});
      button.addEventListener('click',event=>Object.defineProperty(window,'__typedGuideFault',{configurable:true,
        value:Object.freeze({fault,trusted:event.isTrusted===true&&event.currentTarget===button})}),{capture:true,once:true});
      return {observed,focused:document.activeElement===button};
    },{input:field,fault});
    expect(evidence).toEqual({observed:true,focused:true});
    // Genuine keyboard activation despite pointer coverage or a clipped
    // field. The product, not Playwright click actionability, must refuse.
    await page.keyboard.press('Enter');
    expect(await page.evaluate(()=>{
      const descriptor=Object.getOwnPropertyDescriptor(window,'__typedGuideFault');
      const value:unknown=descriptor&&'value' in descriptor?descriptor.value:undefined;
      if(!value||typeof value!=='object'||!('fault' in value)||!('trusted' in value)||
          typeof value.fault!=='string'||typeof value.trusted!=='boolean')throw Error('Missing exact typed point refusal receipt');
      return {fault:value.fault,trusted:value.trusted};
    })).toEqual({fault,trusted:true});
    await expect(assist.getByText(/^#1 /)).toHaveCount(0);
    if(fault==='unsupported-modal')
      await expect(assist.getByRole('note')).toHaveText('Typed named points require a host that can confirm its active modal. No typed point was saved.');
    await page.evaluate(()=>{
      const descriptor=Object.getOwnPropertyDescriptor(window,'__typedGuideFaultRestore');
      const restore:unknown=descriptor&&'value' in descriptor?descriptor.value:undefined;
      if(typeof restore!=='function')throw Error('Missing exact local fixture cleanup');
      restore();Reflect.deleteProperty(window,'__typedGuideFaultRestore');Reflect.deleteProperty(window,'__typedGuideFault');
    });
  }
  await save.evaluate((button,input)=>{
    if(!(input instanceof HTMLInputElement)||button.closest('dialog')!==input.closest('dialog'))throw Error('Expected exact typed local field');
    button.addEventListener('click',event=>{
      if(event.isTrusted&&input.isConnected){
        input.value='1 1';
        Object.defineProperty(window,'__typedGuideMutation',{configurable:true,value:Object.freeze({trusted:event.isTrusted,changed:input.value})});
      }
    },{capture:true,once:true});
  },field);
  await save.press('Enter');
  expect(await page.evaluate(()=>{
    const descriptor=Object.getOwnPropertyDescriptor(window,'__typedGuideMutation');
    const value:unknown=descriptor&&'value' in descriptor?descriptor.value:undefined;
    if(!value||typeof value!=='object'||!('trusted' in value)||!('changed' in value)||
        typeof value.trusted!=='boolean'||typeof value.changed!=='string')throw Error('Missing exact typed field mutation receipt');
    return {trusted:value.trusted,changed:value.changed};
  })).toEqual({trusted:true,changed:'1 1'});
  await expect(assist.getByText(/^#1 /)).toHaveCount(0);
  await point.fill('0 0');await point.fill('319 179');await label.fill('Keyboard corner');
  await save.press('Enter');
  await expect(assist.getByText('#1 Keyboard corner at 319, 179',{exact:true})).toBeVisible();
  await expect(point).toHaveValue('');await expect(label).toHaveValue('');
  await expect(d.getByText(/Frame position: 40, 45/)).toBeVisible(); // unchanged ordinary picture pick
  await expect(assist.getByRole('button',{name:'Review picked OCR line for named point'})).toHaveCount(0);
  await expect(assist.getByLabel('Exact AI guide request')).toHaveCount(0);
  // The old unconfirmed typed text and label cannot survive a same-size still.
  await point.fill('0 0');await label.fill('Old local point');
  const retired=(await save.elementHandle())!;
  await choose.click();await expect(image).toBeVisible();await openTyped();
  await expect(point).toHaveValue('');await expect(label).toHaveValue('');
  await expect(save).toBeDisabled();await expect(assist.getByText(/^#1 /)).toHaveCount(0);
  await retired.evaluate(el=>(el as HTMLButtonElement).click());
  await expect(assist.getByText(/^#1 /)).toHaveCount(0);
  await point.fill('0 0');await label.fill('Retired owner point');
  const stale=(await save.elementHandle())!;
  await transitionPreviewOwner(page,'view');
  await expect(d).toHaveCount(0);
  await stale.evaluate(el=>(el as HTMLButtonElement).click());
  await reopenEmptyPreview(page);
  await expect(d.getByRole('region',{name:'Freefall window guide'})).toHaveCount(0);
  expect(await historyNow()).toBe(before);
  expect(await pickerCounts(page)).toEqual([2,2]);expect(attempted).toEqual([]);
});

test('local Freefall model proposal sends only confirmed labels, then requires a distinct draft and preview decision',async({page})=>{
  const calls:{method:string;body:string|null}[]=[];
  const origin='http://127.0.0.1:11984',model='qwen2.5:1.5b';
  let allowed=false;
  const unexpected:string[]=[];
  const d=await open(page,{surface:'window'},true,async p=>{
    await p.evaluate(async ({origin,model})=>{
      const path='/src/store/useSettingsStore.ts';
      const {useSettingsStore}=await import(path);
      const s=useSettingsStore.getState();s.setModelConfig({provider:'ollama',model,maxTokens:2048,baseUrl:origin});
      s.setProviderAccessPoint('ollama',origin);
    },{origin,model});
    await p.route(origin+'/**',async r=>{
      const q=r.request(),method=q.method();
      if(!allowed||![origin+'/api/tags',origin+'/api/chat'].includes(q.url())){unexpected.push(method);return r.abort();}
      const headers={'access-control-allow-origin':new URL(p.url()).origin,'access-control-allow-methods':'GET,POST,OPTIONS','access-control-allow-headers':'content-type, accept'};
      if(method==='OPTIONS')return r.fulfill({status:204,headers});
      calls.push({method,body:q.postData()});
      if(method==='GET'&&q.url()===origin+'/api/tags')return r.fulfill({status:200,headers,json:{models:[{name:model,model}]}});
      if(method==='POST'&&q.url()===origin+'/api/chat')return r.fulfill({status:200,headers,json:{model,done:true,done_reason:'stop',message:{role:'assistant',content:'{"guide":"focus #1\\nclick #2"}'}}});
      return r.abort();
    });
  });
  await d.getByRole('button',{name:'Choose a window'}).click();
  const image=d.getByRole('img',{name:'Local snapshot of the chosen window'});
  await d.getByRole('button',{name:'Open Freefall guide'}).click();
  await d.getByRole('button',{name:'Open local AI guide suggestion'}).click();
  await image.click({position:{x:40,y:45}});
  await d.getByRole('textbox',{name:'Guide target label'}).fill('First');
  await d.getByRole('button',{name:'Save named point'}).click();
  await image.click({position:{x:70,y:85}});
  await d.getByRole('textbox',{name:'Guide target label'}).fill('Second');
  await d.getByRole('button',{name:'Save named point'}).click();
  await d.getByRole('textbox',{name:'Guide objective'}).fill('Mark First then click Second');
  await d.getByRole('button',{name:'Review AI guide request'}).click();
  const review=await d.getByLabel('Exact AI guide request').textContent();
  expect(review).toBeTruthy();
  expect(calls).toEqual([]);
  const send=d.getByRole('button',{name:'Send reviewed guide once'});
  await send.evaluate(el=>(el as HTMLButtonElement).click());
  expect(calls).toEqual([]);
  expect(unexpected).toEqual([]);
  allowed=true;
  await send.click();
  await expect(d.getByLabel('Reviewed AI guide proposal')).toHaveText('focus #1\nclick #2');
  expect(calls.map(c=>c.method)).toEqual(['GET','POST']);
  expect(calls[1].body).toBe(review);
  expect(JSON.parse(JSON.parse(review!).messages[1].content)).toEqual({objective:'Mark First then click Second',
    targets:[{id:'#1',label:'First'},{id:'#2',label:'Second'}]});
  const overlay=d.getByTestId('freefall-guide-overlay');
  await expect(overlay).toHaveCount(0);
  await d.getByRole('button',{name:'Use reviewed steps in draft'}).click();
  await expect(d.getByRole('textbox',{name:'Guide steps'})).toHaveValue('move 40 45\nclick 70 85');
  await expect(overlay).toHaveCount(0);
  await d.getByRole('button',{name:'Preview guide'}).click();
  await expect(overlay).toHaveCount(1);
  expect(calls).toHaveLength(2);
  // Changing the selected model away and back retires a reviewed request
  // before React renders the transient selection or any request is sent.
  await d.getByRole('button',{name:'Clear guide'}).click();
  await d.getByRole('button',{name:'Open local AI guide suggestion'}).click();
  await image.click({position:{x:35,y:30}});
  await d.getByRole('textbox',{name:'Guide target label'}).fill('New');
  await d.getByRole('button',{name:'Save named point'}).click();
  await d.getByRole('textbox',{name:'Guide objective'}).fill('Mark New');
  await d.getByRole('button',{name:'Review AI guide request'}).click();
  await expect(send).toBeVisible();
  await page.evaluate(async origin=>{
    const path='/src/store/useSettingsStore.ts';
    const {useSettingsStore}=await import(path);
    const s=useSettingsStore.getState();
    s.setProviderAccessPoint('ollama','http://127.0.0.1:11983');
    s.setProviderAccessPoint('ollama',origin);
  },origin);
  await expect(send).toHaveCount(0);
  expect(calls).toHaveLength(2);
  await expect(overlay).toHaveCount(0);
  expect(unexpected).toEqual([]);
});

// This case uses the actual bundled Tesseract worker on a locally drawn card.
// Only a synthetic local Ollama response is intercepted after separate user
// confirmation, to prove the existing guide renderer receives the reviewed
// point. No actual screen, OS input, remote vision or model is contacted.
test('Freefall uses one explicitly reviewed current OCR line as a manually named local guide point',async({page})=>{
  test.setTimeout(80_000);
  const endpoint='http://127.0.0.1:11982',model='qwen2.5:1.5b',text='MANUS TEST 4271';
  const calls:{method:string;body:string|null}[]=[],unexpected:string[]=[];
  let permitted=false;
  const d=await open(page,{surface:'window',ocrText:text},true,async p=>{
    await p.evaluate(async({endpoint,model})=>{
      const path='/src/store/useSettingsStore.ts';
      const {useSettingsStore}=await import(path);
      const store=useSettingsStore.getState();
      store.setModelConfig({provider:'ollama',model,maxTokens:2048,baseUrl:endpoint});
      store.setProviderAccessPoint('ollama',endpoint);
    },{endpoint,model});
  },async(p,origin)=>{
    const staticRequest=(url:string,method:string)=>{
      const u=new URL(url);
      return u.origin===origin&&['GET','HEAD'].includes(method)&&u.pathname!=='/api'&&!u.pathname.startsWith('/api/');
    };
    // Fail closed for context/worker traffic and all unsolicited page requests.
    await p.context().route('**/*',r=>{
      if(staticRequest(r.request().url(),r.request().method()))return r.continue();
      unexpected.push('unexpected context request');return r.abort();
    });
    await p.route('**/*',async r=>{
      const req=r.request(),method=req.method(),url=req.url();
      if(staticRequest(url,method))return r.continue();
      if(!permitted||![endpoint+'/api/tags',endpoint+'/api/chat'].includes(url)){
        unexpected.push('unexpected page request');return r.abort();
      }
      const headers={'access-control-allow-origin':origin,'access-control-allow-methods':'GET,POST,OPTIONS','access-control-allow-headers':'content-type, accept'};
      if(method==='OPTIONS')return r.fulfill({status:204,headers});
      calls.push({method,body:req.postData()});
      if(method==='GET'&&url===endpoint+'/api/tags')return r.fulfill({status:200,headers,json:{models:[{name:model,model}]}});
      if(method==='POST'&&url===endpoint+'/api/chat'){
        permitted=false;
        return r.fulfill({status:200,headers,json:{model,done:true,done_reason:'stop',message:{role:'assistant',content:'{"guide":"click #1"}'}}});
      }
      unexpected.push('unexpected fixture method');return r.abort();
    });
  });
  const choose=d.getByRole('button',{name:'Choose a window'}),frame=d.getByRole('img',{name:'Local snapshot of the chosen window'});
  const option=d.getByRole('checkbox',{name:'Highlight recognized lines during the next local read'});
  const read=d.getByRole('button',{name:'Read English text locally'}),recognized=d.getByLabel('Recognized window text');
  const boxes=d.getByTestId('window-ocr-line-regions'),overlay=d.getByTestId('freefall-guide-overlay');
  const review=d.getByRole('button',{name:'Review picked OCR line for named point'});
  const region=d.getByRole('group',{name:'Approximate OCR line review'});
  const add=region.getByRole('button',{name:'Add reviewed OCR line point'});
  const label=d.getByRole('textbox',{name:'Guide target label'});
  const named='Reviewed local line';
  const startGuide=async()=>{
    await d.getByRole('button',{name:'Open Freefall guide'}).click();
    await d.getByRole('button',{name:'Open local AI guide suggestion'}).click();
    await label.fill(named);
  };
  await choose.click();
  await expect(frame).toBeVisible();
  await frame.click({position:{x:40,y:85}}); // ordinary pick before ANY OCR
  await startGuide();
  await option.check();await read.click();
  await expect(recognized).toHaveValue(text,{timeout:20_000});
  await expect(boxes).toBeVisible();
  await expect(review).toHaveCount(0); // cannot retroactively bind a pre-read pick
  const rects=await boxes.locator('rect').evaluateAll(nodes=>nodes.map(n=>
    ['x','y','width','height'].map(k=>Number(n.getAttribute(k)))));
  const target=rects.find(([x,y,w,h],i)=>w>4&&h>4&&!rects.some(([a,b,c,e],j)=>
    i!==j&&x<a+c&&a<x+w&&y<b+e&&b<y+h));
  expect(target).toBeTruthy();
  const [x,y,w,h]=target!;
  const center={x:Math.floor((2*x+w-1)/2),y:Math.floor((2*y+h-1)/2)};
  const position=await frame.evaluate((el,p)=>{
    const c=el as HTMLCanvasElement,r=c.getBoundingClientRect();
    return {x:(p.x+.5)*r.width/c.width,y:(p.y+.5)*r.height/c.height};
  },center);
  await frame.evaluate(el=>el.dispatchEvent(new MouseEvent('click',{bubbles:true,clientX:40,clientY:85})));
  await expect(review).toHaveCount(0);
  await frame.click({position:{x:1,y:1}});
  await expect(review).toHaveCount(0);
  await frame.click({position});
  await expect(review).toBeEnabled();
  await review.evaluate(el=>(el as HTMLButtonElement).click());
  await expect(region).toHaveCount(0);
  await review.click();
  await expect(region).toContainText('local center '+center.x+', '+center.y);
  await expect(region).toContainText('Manual label: '+named);
  const typedMode=d.getByRole('checkbox',{name:'Enter local pixels instead of picking'});
  await typedMode.check();await expect(region).toHaveCount(0);await expect(review).toHaveCount(0);
  await d.getByRole('textbox',{name:/Local image point/}).fill(center.x+' '+center.y);
  await expect(d.getByRole('button',{name:'Save named point'})).toBeEnabled();
  // Even the exact central typed pixel has no OCR-derived review authority.
  await expect(review).toHaveCount(0);await expect(region).toHaveCount(0);
  await typedMode.uncheck();await expect(review).toBeEnabled();await review.click();
  await region.getByRole('button',{name:'Cancel OCR line review'}).click();
  await expect(region).toHaveCount(0);
  await review.click();
  await frame.click({position}); // even an equal pixel is a fresh selection
  await expect(region).toHaveCount(0);
  await review.click();
  await region.getByText(/^Manual label:/).evaluate(el=>{el.textContent='Substituted visible label';});
  await add.click();
  await expect(region).toHaveCount(0);
  await expect(d.getByText('#1 '+named+' at '+center.x+', '+center.y,{exact:true})).toHaveCount(0);
  await review.click();
  await add.evaluate(el=>(el as HTMLButtonElement).click());
  await expect(region).toBeVisible();
  await expect(d.getByText('#1 '+named+' at '+center.x+', '+center.y,{exact:true})).toHaveCount(0);
  await add.click();
  await expect(d.getByText('#1 '+named+' at '+center.x+', '+center.y,{exact:true})).toBeVisible();
  await expect(overlay).toHaveCount(0);
  expect(calls).toEqual([]);expect(unexpected).toEqual([]);
  // An independent manual model review and an intercepted result may use
  // ONLY the manually entered nonprivate label, never OCR text or geometry.
  await d.getByRole('textbox',{name:'Guide objective'}).fill('Mark the reviewed line');
  await d.getByRole('button',{name:'Review AI guide request'}).click();
  const body=await d.getByLabel('Exact AI guide request').textContent();
  expect(JSON.parse(JSON.parse(body!).messages[1].content)).toEqual({
    objective:'Mark the reviewed line',targets:[{id:'#1',label:named}],
  });
  expect(body).not.toContain(text);expect(calls).toEqual([]);
  permitted=true;
  await d.getByRole('button',{name:'Send reviewed guide once'}).click();
  await expect(d.getByLabel('Reviewed AI guide proposal')).toHaveText('click #1');
  await d.getByRole('button',{name:'Use reviewed steps in draft'}).click();
  await expect(d.getByRole('textbox',{name:'Guide steps'})).toHaveValue('click '+center.x+' '+center.y);
  await expect(overlay).toHaveCount(0);
  await d.getByRole('button',{name:'Preview guide'}).click();
  await expect(overlay.locator('circle').first()).toHaveAttribute('cx',String(center.x+.5));
  await expect(overlay.locator('circle').first()).toHaveAttribute('cy',String(center.y+.5));
  expect(calls.map(c=>c.method)).toEqual(['GET','POST']);
  // OCR-dependent guides retire on a new recognition even with equal
  // dimensions/pixels. No auto-pick or reuse of the old named point.
  await read.click();
  await expect(overlay).toHaveCount(0);
  await expect(d.getByRole('button',{name:'Open Freefall guide'})).toBeVisible();
  await expect(recognized).toHaveValue(text,{timeout:20_000});
  await expect(boxes).toBeVisible();
  await startGuide();
  await expect(review).toHaveCount(0);
  await frame.click({position});await review.click();
  await expect(region).toBeVisible();
  await option.uncheck();
  await expect(region).toHaveCount(0);await expect(review).toHaveCount(0);
  await choose.click(); // equal-sized new capture, no local OCR or guide state
  await expect(d.getByRole('button',{name:'Open Freefall guide'})).toBeVisible();
  await expect(boxes).toHaveCount(0);await expect(region).toHaveCount(0);
  await startGuide();await expect(review).toHaveCount(0);
  await transitionPreviewOwner(page,'session');
  await reopenEmptyPreview(page);
  expect(await pickerCounts(page)).toEqual([2,2]);
  expect(calls.map(c=>c.method)).toEqual(['GET','POST']);expect(unexpected).toEqual([]);
});

test.describe('Keyboard local OCR guide choice',()=>{
  test.use({serviceWorkers:'block'});
test('keyboard selects a current local OCR line for the same reviewed named-point flow, never a picture click or model call',async({page})=>{
  test.setTimeout(80_000);
  const text='MANUS TEST 4271',unexpected:string[]=[];
  const d=await open(page,{surface:'window',ocrText:text},true,undefined,async(p,origin)=>{
    const allowed=(url:string,method:string)=>{
      const u=new URL(url);
      return u.origin===origin&&['GET','HEAD'].includes(method)&&u.pathname!=='/api'&&!u.pathname.startsWith('/api/');
    };
    await p.context().route('**/*',r=>{
      if(allowed(r.request().url(),r.request().method()))return r.continue();
      unexpected.push('unexpected context request');return r.abort();
    });
    await p.route('**/*',r=>{
      if(allowed(r.request().url(),r.request().method()))return r.continue();
      unexpected.push('unexpected page request');return r.abort();
    });
  });
  const history=()=>page.evaluate(async()=>{
    const t='/src/store/useTranscriptStore.ts',q='/src/store/useTaskQueueStore.ts';
    const {useTranscriptStore}=await import(t),{useTaskQueueStore}=await import(q),h=useTranscriptStore.getState();
    return JSON.stringify({messages:h.messagesBySession,events:h.eventsBySession,summaries:h.summariesBySession,
      tasks:useTaskQueueStore.getState().tasks,drafts:Object.keys(localStorage).filter(k=>k.startsWith('manus-composer-draft-v2:'))
        .sort().map(k=>[k,localStorage.getItem(k)])});
  });
  const before=await history();
  const choose=d.getByRole('button',{name:'Choose a window'}),frame=d.getByRole('img',{name:'Local snapshot of the chosen window'});
  const option=d.getByRole('checkbox',{name:'Highlight recognized lines during the next local read'});
  const read=d.getByRole('button',{name:'Read English text locally'}),recognized=d.getByLabel('Recognized window text');
  const boxes=d.getByTestId('window-ocr-line-regions'),overlay=d.getByTestId('freefall-guide-overlay');
  const guide=d.getByRole('region',{name:'Freefall window guide'}),assist=guide.getByRole('group',{name:'Local AI guide suggestion'});
  const line=assist.getByRole('combobox',{name:/Choose approximate OCR line from this local read/});
  const review=assist.getByRole('button',{name:'Review selected OCR line for named point'});
  const region=assist.getByRole('group',{name:'Approximate OCR line review'}),add=region.getByRole('button',{name:'Add reviewed OCR line point'});
  const mode=assist.getByRole('checkbox',{name:'Enter local pixels instead of picking'});
  const label=assist.getByRole('textbox',{name:'Guide target label'}),ordinary=assist.getByRole('button',{name:'Save named point'});
  const named='Keyboard local line';
  const startGuide=async()=>{
    await d.getByRole('button',{name:'Open Freefall guide'}).click();
    await guide.getByRole('button',{name:'Open local AI guide suggestion'}).click();
  };
  await choose.click();await expect(frame).toBeVisible();
  // An independent picture point exists before the read. Selecting a line
  // from the keyboard must not change this point or confer picture authority.
  await frame.click({position:{x:40,y:45}});
  const ordinaryPosition=d.getByText(/^Frame position:/);
  const positionText=await ordinaryPosition.textContent();
  if(positionText===null)throw Error('Expected original independent picture point');
  expect(positionText).toContain('40, 45');
  await startGuide();await expect(line).toHaveCount(0);
  await option.check();await read.click();
  await expect(recognized).toHaveValue(text,{timeout:20_000});await expect(boxes).toBeVisible();
  await expect(line).toBeVisible();await expect(line).toHaveValue('');
  await expect(assist.getByRole('button',{name:'Review picked OCR line for named point'})).toHaveCount(0);
  const rects=await boxes.locator('rect').evaluateAll(nodes=>nodes.map(n=>
    ['x','y','width','height'].map(k=>Number(n.getAttribute(k)))));
  const expected=rects.flatMap(([x,y,w,h],i)=>w>0&&h>0&&!rects.some(([a,b,c,e],j)=>
    i!==j&&x<a+c&&a<x+w&&y<b+e&&b<y+h)?[{id:String(i+1),x:Math.floor((2*x+w-1)/2),y:Math.floor((2*y+h-1)/2)}]:[]);
  expect(expected.length).toBeGreaterThan(0);
  const first=expected[0];
  expect(await line.locator('option').evaluateAll(nodes=>nodes.map(n=>{
    if(!(n instanceof HTMLOptionElement))throw Error('Expected local line option');
    return {value:n.value,label:n.textContent};
  }))).toEqual([{value:'',label:'Pick from the picture'},...expected.map(e=>({value:e.id,label:'Line '+e.id+' · local center '+e.x+', '+e.y}))]);
  await label.fill(named);
  // A synthetic change must not create a choice receipt. Restore the blank
  // DOM value before the ordinary keyboard selection; this is not success.
  await line.evaluate((el,id)=>{
    if(!(el instanceof HTMLSelectElement))throw Error('Expected exact local line select');
    el.value=id;el.dispatchEvent(new Event('change',{bubbles:true}));el.value='';
  },first.id);
  await expect(review).toHaveCount(0);await expect(region).toHaveCount(0);
  const selectFirst=async()=>{
    await line.scrollIntoViewIfNeeded();await line.focus();
    await line.evaluate(el=>{
      if(!(el instanceof HTMLSelectElement)||document.activeElement!==el||el.value!=='')throw Error('Expected blank focused local line choice');
      Reflect.deleteProperty(window,'__ocrKeyboardSelection');
      el.addEventListener('change',event=>Object.defineProperty(window,'__ocrKeyboardSelection',{configurable:true,
        value:Object.freeze({trusted:event.isTrusted&&event.currentTarget===el,value:el.value})}),{capture:true,once:true});
    });
    // Chromium's actual collapsed select keyboard navigation, never selectOption
    // or a fabricated event as a positive selection.
    await page.keyboard.press('ArrowDown');
    expect(await page.evaluate(()=>{
      const descriptor=Object.getOwnPropertyDescriptor(window,'__ocrKeyboardSelection');
      const value:unknown=descriptor&&'value' in descriptor?descriptor.value:undefined;
      if(!value||typeof value!=='object'||!('trusted' in value)||!('value' in value)||
          typeof value.trusted!=='boolean'||typeof value.value!=='string')throw Error('Expected actual keyboard choice receipt');
      Reflect.deleteProperty(window,'__ocrKeyboardSelection');
      return {trusted:value.trusted,value:value.value};
    })).toEqual({trusted:true,value:first.id});
    await expect(line).toHaveValue(first.id);await expect(review).toBeEnabled();await expect(ordinary).toBeDisabled();
  };
  const openReview=async()=>{
    await mode.scrollIntoViewIfNeeded();await review.scrollIntoViewIfNeeded();await review.press('Enter');
    await expect(region).toContainText('Approximate line '+first.id+', local center '+first.x+', '+first.y+'.');
    await expect(region).toContainText('Manual label: '+named);
  };
  await selectFirst();
  await review.evaluate(el=>{if(el instanceof HTMLButtonElement)el.click();});
  await expect(region).toHaveCount(0);
  await openReview();
  await add.evaluate(el=>{if(el instanceof HTMLButtonElement)el.click();});
  await expect(region).toBeVisible();await expect(assist.getByText(/^#1 /)).toHaveCount(0);
  // A real keyboard confirmation while the exact source select is covered
  // must refuse; the fixture proves cover and genuine focused activation.
  await mode.scrollIntoViewIfNeeded();await add.scrollIntoViewIfNeeded();await add.focus();
  const control=await line.elementHandle();if(!control)throw Error('Expected current line select');
  const evidence=await add.evaluate((button,select)=>{
    if(!(button instanceof HTMLButtonElement)||!(select instanceof HTMLSelectElement)||
        button.closest('dialog')!==select.closest('dialog')||document.activeElement!==button)
      throw Error('Expected exact focused confirmation and local select');
    const root=button.closest('dialog'),r=select.getBoundingClientRect();
    if(!(root instanceof HTMLDialogElement)||!root.matches(':modal')||r.width<=0||r.height<=0||
        !select.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)))
      throw Error('Expected exposed select before covering');
    const cover=document.createElement('div');
    Object.assign(cover.style,{position:'fixed',left:r.left+'px',top:r.top+'px',width:r.width+'px',height:r.height+'px',
      zIndex:'2147483647',background:'#313131',pointerEvents:'auto'});
    root.append(cover);
    const covered=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)===cover;
    if(!covered||document.activeElement!==button)throw Error('Expected covered select and focused confirmation');
    Object.defineProperty(window,'__ocrKeyboardCoverRestore',{configurable:true,value:()=>cover.remove()});
    button.addEventListener('click',event=>Object.defineProperty(window,'__ocrKeyboardConfirm',{configurable:true,
      value:event.isTrusted&&event.currentTarget===button}),{capture:true,once:true});
    return covered;
  },control);
  expect(evidence).toBe(true);
  await page.keyboard.press('Enter');
  expect(await page.evaluate(()=>{
    const d=Object.getOwnPropertyDescriptor(window,'__ocrKeyboardConfirm'),restore=Object.getOwnPropertyDescriptor(window,'__ocrKeyboardCoverRestore');
    const value:unknown=d&&'value' in d?d.value:undefined,cleanup:unknown=restore&&'value' in restore?restore.value:undefined;
    if(typeof value!=='boolean'||typeof cleanup!=='function')throw Error('Expected exact covered keyboard receipt');
    cleanup();Reflect.deleteProperty(window,'__ocrKeyboardConfirm');Reflect.deleteProperty(window,'__ocrKeyboardCoverRestore');return value;
  })).toBe(true);
  await expect(region).toHaveCount(0);await expect(assist.getByText(/^#1 /)).toHaveCount(0);
  await openReview();
  // Mutate the exact selected option only during a genuine confirmation,
  // while leaving its value and the reviewed displayed center unchanged.
  await add.evaluate((button,select)=>{
    if(!(button instanceof HTMLButtonElement)||!(select instanceof HTMLSelectElement)||
        button.closest('dialog')!==select.closest('dialog')||select.selectedOptions.length!==1)
      throw Error('Expected exact reviewed line selection');
    const selected=select.selectedOptions[0],original=selected.textContent,value=selected.value;
    button.addEventListener('click',event=>{
      if(!event.isTrusted||select.selectedOptions[0]!==selected||selected.parentElement!==select)return;
      selected.textContent='Substituted local line label';
      Object.defineProperty(window,'__ocrKeyboardOptionMutation',{configurable:true,
        value:Object.freeze({trusted:event.isTrusted,changed:selected.textContent,value:select.value===value})});
      Object.defineProperty(window,'__ocrKeyboardOptionRestore',{configurable:true,value:()=>{selected.textContent=original;}});
    },{capture:true,once:true});
  },control);
  await add.press('Enter');
  expect(await page.evaluate(()=>{
    const d=Object.getOwnPropertyDescriptor(window,'__ocrKeyboardOptionMutation'),r=Object.getOwnPropertyDescriptor(window,'__ocrKeyboardOptionRestore');
    const v:unknown=d&&'value' in d?d.value:undefined,restore:unknown=r&&'value' in r?r.value:undefined;
    if(!v||typeof v!=='object'||!('trusted' in v)||!('changed' in v)||!('value' in v)||
        typeof restore!=='function')throw Error('Expected actual option-substitution refusal receipt');
    restore();Reflect.deleteProperty(window,'__ocrKeyboardOptionMutation');Reflect.deleteProperty(window,'__ocrKeyboardOptionRestore');
    return {trusted:v.trusted,changed:v.changed,value:v.value};
  })).toEqual({trusted:true,changed:'Substituted local line label',value:true});
  await expect(region).toHaveCount(0);await expect(assist.getByText(/^#1 /)).toHaveCount(0);
  await openReview();
  // A later, real owner observation can change a raw option without changing
  // the same owner/receipt. Arm only on the genuine Confirm click. Four
  // exposed Confirm style passes and two subsequent raw selected-option
  // reads place this mutation inside a late current-owner check (not the
  // capture event itself). Preserve and return the original unique result.
  await add.evaluate(async(button,select)=>{
    if(!(button instanceof HTMLButtonElement)||!(select instanceof HTMLSelectElement)||
        button.closest('dialog')!==select.closest('dialog')||select.selectedOptions.length!==1)
      throw Error('Expected exact late-current local line selection');
    const path='/src/store/useAgentStore.ts';
    const {useAgentStore}=await import(path);
    const before=useAgentStore.getState(),sessions=before.sessions,owner=before.currentSessionId;
    if(before.view!=='workspace'||typeof owner!=='string'||sessions.filter((s:{id:string})=>s.id===owner).length!==1)
      throw Error('Expected one current synthetic owner');
    const selected=select.selectedOptions[0],originalText=selected.textContent,originalValue=selected.value;
    const filter=sessions.filter,filterDescriptor=Object.getOwnPropertyDescriptor(sessions,'filter');
    const style=window.getComputedStyle,styleDescriptor=Object.getOwnPropertyDescriptor(window,'getComputedStyle');
    if(filterDescriptor&&!filterDescriptor.configurable||styleDescriptor&&!styleDescriptor.configurable)
      throw Error('Expected restorable local fixture observations');
    let armed=false,mutated=false,passes=0,optionReads=0;
    Object.defineProperty(window,'getComputedStyle',{configurable:true,writable:true,value:function(element:Element,pseudo?:string|null){
      const result=style.call(window,element,pseudo);
      if(armed&&!mutated){
        if(element===button)passes++;
        if(passes===4&&element===selected)optionReads++;
      }
      return result;
    }});
    Object.defineProperty(sessions,'filter',{configurable:true,value:function(this:typeof sessions,...args:Parameters<typeof filter>){
      const result=Reflect.apply(filter,this,args);
      if(armed&&!mutated&&passes===4&&optionReads===2&&this===sessions){
        const state=useAgentStore.getState(),unique:unknown=Array.isArray(result)&&result.length===1?result[0]:undefined;
        if(state.sessions!==sessions||state.currentSessionId!==owner||state.view!=='workspace'||
            !unique||typeof unique!=='object'||!('id' in unique)||unique.id!==owner||
            select.selectedOptions[0]!==selected||selected.parentElement!==select||selected.textContent!==originalText)
          throw Error('Expected exact same-owner late local selection observation');
        mutated=true;selected.textContent='Late substituted local line label';
        Object.defineProperty(window,'__ocrKeyboardLateMutation',{configurable:true,value:Object.freeze({
          trusted:armed,passes,optionReads,ownerUnchanged:state.currentSessionId===owner&&state.sessions===sessions,
          valueUnchanged:select.value===originalValue,changed:selected.textContent
        })});
      }
      return result;
    }});
    Object.defineProperty(window,'__ocrKeyboardLateRestore',{configurable:true,value:()=>{
      selected.textContent=originalText;
      if(filterDescriptor)Object.defineProperty(sessions,'filter',filterDescriptor);else Reflect.deleteProperty(sessions,'filter');
      if(styleDescriptor)Object.defineProperty(window,'getComputedStyle',styleDescriptor);else Reflect.deleteProperty(window,'getComputedStyle');
    }});
    button.addEventListener('click',event=>{armed=event.isTrusted&&event.currentTarget===button;},{capture:true,once:true});
  },control);
  await mode.scrollIntoViewIfNeeded();await add.scrollIntoViewIfNeeded();await add.press('Enter');
  expect(await page.evaluate(()=>{
    const d=Object.getOwnPropertyDescriptor(window,'__ocrKeyboardLateMutation'),r=Object.getOwnPropertyDescriptor(window,'__ocrKeyboardLateRestore');
    const value:unknown=d&&'value' in d?d.value:undefined,restore:unknown=r&&'value' in r?r.value:undefined;
    if(typeof restore!=='function')throw Error('Expected exact late-current cleanup');
    restore();Reflect.deleteProperty(window,'__ocrKeyboardLateMutation');Reflect.deleteProperty(window,'__ocrKeyboardLateRestore');
    if(!value||typeof value!=='object'||!('trusted' in value)||!('passes' in value)||!('optionReads' in value)||
        !('ownerUnchanged' in value)||!('valueUnchanged' in value)||!('changed' in value))throw Error('Expected genuine late-current mutation receipt');
    return {trusted:value.trusted,passes:value.passes,optionReads:value.optionReads,ownerUnchanged:value.ownerUnchanged,
      valueUnchanged:value.valueUnchanged,changed:value.changed};
  })).toEqual({trusted:true,passes:4,optionReads:2,ownerUnchanged:true,valueUnchanged:true,changed:'Late substituted local line label'});
  await expect(region).toHaveCount(0);await expect(assist.getByText(/^#1 /)).toHaveCount(0);
  await openReview();
  // A trusted selection change retires the review (including a later
  // equal-looking re-selection from the blank option).
  await line.scrollIntoViewIfNeeded();await line.focus();await page.keyboard.press('Home');
  await expect(line).toHaveValue('');await expect(region).toHaveCount(0);
  await selectFirst();await openReview();
  await mode.check();await expect(region).toHaveCount(0);await expect(line).toHaveCount(0);
  await mode.uncheck();await expect(line).toHaveValue('');await expect(review).toHaveCount(0);
  await selectFirst();await openReview();
  await mode.scrollIntoViewIfNeeded();await add.scrollIntoViewIfNeeded();await add.press('Enter');
  await expect(assist.getByText('#1 '+named+' at '+first.x+', '+first.y,{exact:true})).toBeVisible();
  await expect(line).toHaveValue('');await expect(ordinaryPosition).toHaveText(positionText);
  await expect(overlay).toHaveCount(0);await expect(assist.getByLabel('Exact AI guide request')).toHaveCount(0);
  expect(await history()).toBe(before);expect(unexpected).toEqual([]);
  // A confirmed line still belongs to the exact read, not merely its dimensions.
  await read.click();await expect(d.getByRole('button',{name:'Open Freefall guide'})).toBeVisible();
  await expect(recognized).toHaveValue(text,{timeout:20_000});await expect(boxes).toBeVisible();
  await startGuide();await expect(line).toHaveValue('');await expect(assist.getByText(/^#1 /)).toHaveCount(0);
  await label.fill(named);await selectFirst();await openReview();
  await option.uncheck();await expect(line).toHaveCount(0);await expect(region).toHaveCount(0);
  await choose.click();await expect(d.getByRole('button',{name:'Open Freefall guide'})).toBeVisible();
  await startGuide();await expect(line).toHaveCount(0);await expect(review).toHaveCount(0);
  expect(await pickerCounts(page)).toEqual([2,2]);expect(await history()).toBe(before);expect(unexpected).toEqual([]);
});
});
