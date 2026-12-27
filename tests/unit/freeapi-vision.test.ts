import { afterEach, describe, expect, it, vi } from 'vitest';
import { deflateSync } from 'node:zlib';
import {
  FREEAPI_VISION_ENDPOINT, freeApiQuestion, prepareFreeApiStill, forgetFreeApiStill, requestFreeApiVision,
} from '../../src/components/screen/freeApiVision';

function chunk(kind: string, data: Uint8Array) {
  const body = Buffer.concat([Buffer.from(kind, 'ascii'), data]);
  let crc = 0xffffffff;
  for (const byte of body) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  const length = Buffer.alloc(4), checksum = Buffer.alloc(4);
  length.writeUInt32BE(data.length); checksum.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
  return Buffer.concat([length, body, checksum]);
}
function png(extra: Buffer[] = [], width = 1) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width); header.writeUInt32BE(1, 4); header[8] = 8; header[9] = 6;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), chunk('IHDR', header), ...extra,
    chunk('IDAT', deflateSync(Uint8Array.from([0, 14, 110, 28, 255]))), chunk('IEND', new Uint8Array())]);
}
function canvas(bytes: Uint8Array = png(), width = 1, height = 1) {
  return { width, height, toBlob: (callback: BlobCallback) => callback(new Blob([Uint8Array.from(bytes).buffer], {type:'image/png'})) } as HTMLCanvasElement;
}
const prepare = (bytes?: Uint8Array) => prepareFreeApiStill(canvas(bytes), new AbortController().signal);
function reply(value: unknown, options?: ResponseInit, url = FREEAPI_VISION_ENDPOINT) {
  const result = new Response(JSON.stringify(value), {headers:{'content-type':'application/json'}, ...options});
  Object.defineProperty(result, 'url', {value:url});
  return result;
}
const exactReply = {success:true,response:'<img src="https://invalid.example/should-not-load"> literal text'};
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('one-shot voluntary FreeAPI vision request', () => {
  it('normalizes only the reviewed question and rejects invisible control characters, ill-formed Unicode and oversize', () => {
    expect(freeApiQuestion('  Read visible text.\n')).toBe('Read visible text.');
    expect(freeApiQuestion('👋 اردو')).toBe('👋 اردو');
    for (const value of ['', '  ', 'a\u202eb', 'a\u0000b', '\ud800', 'x'.repeat(1025)]) expect(freeApiQuestion(value)).toBeNull();
  });
  it('strips ancillary metadata and sends exactly the single reviewed PNG and question with fixed no-credential options', async () => {
    const fetched = vi.fn(async () => reply(exactReply));
    vi.stubGlobal('fetch',fetched);
    const still = await prepare(png([chunk('tEXt',Buffer.from('Title\0PRIVATE FIXTURE METADATA'))]));
    const exactBytes = Buffer.from(await still.blob.arrayBuffer());
    expect(exactBytes.equals(png())).toBe(true);
    expect(fetched).not.toHaveBeenCalled();
    const controller = new AbortController();
    expect(await requestFreeApiVision(still,'Describe visible text.',controller.signal,() => true)).toBe(exactReply.response);
    expect(fetched).toHaveBeenCalledOnce();
    const [[url, init]] = fetched.mock.calls as unknown as [[string,RequestInit]];
    expect(url).toBe(FREEAPI_VISION_ENDPOINT);
    expect(init).toMatchObject({method:'POST',mode:'cors',credentials:'omit',redirect:'error',cache:'no-store',
      referrerPolicy:'no-referrer',keepalive:false,headers:{'Content-Type':'application/json',Accept:'application/json'}});
    expect(JSON.parse(String(init.body))).toEqual({userPrompt:'Describe visible text.',image:'data:image/png;base64,'+exactBytes.toString('base64')});
    await expect(requestFreeApiVision(still,'Describe visible text.',controller.signal,() => true)).rejects.toThrow('cancelled');
    expect(fetched).toHaveBeenCalledOnce();
  });
  it('refuses forged, retired, stale and invalid-sized stills before any request', async () => {
    const fetched = vi.fn(); vi.stubGlobal('fetch',fetched);
    const still = await prepare(), signal = new AbortController().signal;
    await expect(requestFreeApiVision({...still},'Read',signal,()=>true)).rejects.toThrow();
    await expect(requestFreeApiVision(still,'Read',signal,()=>false)).rejects.toThrow();
    await expect(requestFreeApiVision(still,' Read ',signal,()=>true)).rejects.toThrow();
    forgetFreeApiStill(still);
    await expect(requestFreeApiVision(still,'Read',signal,()=>true)).rejects.toThrow();
    await expect(prepareFreeApiStill(canvas(png(),961,1),signal)).rejects.toThrow();
    await expect(prepareFreeApiStill(canvas(png([],2)),signal)).rejects.toThrow();
    await expect(prepare(png([chunk('acTL',Buffer.alloc(8))]))).rejects.toThrow();
    const badCrc = png(); badCrc[badCrc.length-1] ^= 1;
    await expect(prepare(badCrc)).rejects.toThrow();
    expect(fetched).not.toHaveBeenCalled();
  });
  it('does not send after an exact review retires during asynchronous body preparation', async () => {
    const fetched = vi.fn(); vi.stubGlobal('fetch',fetched);
    const still = await prepare(), controller = new AbortController();
    let active = true;
    const pending = requestFreeApiVision(still,'Read',controller.signal,()=>active);
    active = false;
    await expect(pending).rejects.toThrow();
    expect(fetched).not.toHaveBeenCalled();
  });
  for (const [name, response] of [
    ['failure', () => reply({success:false,response:'do not display'})],
    ['extra schema', () => reply({...exactReply,extra:'ignored'})],
    ['wrong URL', () => reply(exactReply,undefined,'https://invalid.example/')],
    ['wrong status', () => reply(exactReply,{status:503,headers:{'content-type':'application/json'}})],
    ['wrong MIME', () => reply(exactReply,{headers:{'content-type':'text/html'}})],
    ['oversize declared', () => reply(exactReply,{headers:{'content-type':'application/json','content-length':'65537'}})],
    ['oversize actual', () => reply({success:true,response:'x'.repeat(65536)})],
    ['oversize answer', () => reply({success:true,response:'x'.repeat(8193)})],
    ['hidden formatting', () => reply({success:true,response:'x\u202e'})],
    ['lone surrogate', () => reply({success:true,response:'\ud800'})],
    ['opaque redirected', () => { const r=reply(exactReply); Object.defineProperty(r,'redirected',{value:true});return r; }],
  ] as const) it('refuses ' + name + ' without retry', async () => {
    const fetch = vi.fn(async () => response());
    vi.stubGlobal('fetch',fetch);
    await expect(requestFreeApiVision(await prepare(),'Read',new AbortController().signal,()=>true)).rejects.toThrow('bounded text response');
    expect(fetch).toHaveBeenCalledOnce();
  });
  it('rejects transport/CORS failures without exposing raw errors or following a fallback', async () => {
    const fetch = vi.fn(async () => { throw new Error('PRIVATE RAW ERROR'); });
    vi.stubGlobal('fetch',fetch);
    await expect(requestFreeApiVision(await prepare(),'Read',new AbortController().signal,()=>true)).rejects.toThrow('unavailable in this host');
    expect(fetch).toHaveBeenCalledOnce();
  });
  it('cancel returns immediately, keeps the old network lease until settlement, and never surfaces its late answer', async () => {
    let deliver!: (value: Response)=>void;
    const fetched = vi.fn(() => new Promise<Response>(resolve => {deliver=resolve;}));
    vi.stubGlobal('fetch',fetched);
    const still = await prepare(), controller = new AbortController();
    let live = true;
    const operation = requestFreeApiVision(still,'Read',controller.signal,()=>live);
    const outcome = expect(operation).rejects.toThrow('cancelled');
    await vi.waitFor(()=>expect(fetched).toHaveBeenCalledOnce());
    live=false; controller.abort();
    await outcome;
    await expect(requestFreeApiVision(await prepare(),'Read',new AbortController().signal,()=>true)).rejects.toThrow('still finishing');
    expect(fetched).toHaveBeenCalledOnce();
    deliver(reply(exactReply));
    // The old guarded worker has no accepted reply and releases only its own lease.
    await new Promise(resolve=>setTimeout(resolve,0));
    fetched.mockImplementationOnce(async()=>reply({success:true,response:'fresh result'}));
    expect(await requestFreeApiVision(await prepare(),'Read',new AbortController().signal,()=>true)).toBe('fresh result');
    expect(fetched).toHaveBeenCalledTimes(2);
  });
  it('timeout aborts a held stream, not just fetch; late response cannot be delivered', async () => {
    const still = await prepare();
    const cancel = vi.fn();
    const stream = new ReadableStream<Uint8Array>({cancel});
    const response = new Response(stream,{headers:{'content-type':'application/json'}});
    Object.defineProperty(response,'url',{value:FREEAPI_VISION_ENDPOINT});
    const fetch = vi.fn(async()=>response);
    vi.stubGlobal('fetch',fetch); vi.useFakeTimers();
    const result = requestFreeApiVision(still,'Read',new AbortController().signal,()=>true);
    const expected = expect(result).rejects.toThrow('timed out');
    // ArrayBuffer can finish on a normal platform; advance the fake deadline
    // only after the synthetic request is in flight.
    await vi.waitFor(()=>expect(fetch).toHaveBeenCalledOnce());
    await vi.advanceTimersByTimeAsync(60_000);
    await expected;
    expect(cancel).toHaveBeenCalledOnce();
  });
});
