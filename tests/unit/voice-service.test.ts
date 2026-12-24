import { afterEach, expect, it, vi } from 'vitest';
import { checkSpeechService, transcribeLocally, voiceCaptureAvailability, VOICE_ORIGIN } from '../../src/agent-core/voice/stt';

afterEach(()=>vi.unstubAllGlobals());
const signal=()=>new AbortController().signal;
const audio=()=>new Blob([new Uint8Array([0,1,2,3])],{type:'audio/wav'}); // synthetic bytes, no physical input or upload
function mockResponse(value:Response) {
  const fetch=vi.fn().mockResolvedValue(value);vi.stubGlobal('fetch',fetch);return fetch;
}
it('passively detects host support without touching media devices or creating an audio context',()=>{
  const getUserMedia=vi.fn(), enumerateDevices=vi.fn(), AudioContext=vi.fn(), AudioWorkletNode=vi.fn(),fetch=vi.fn();
  vi.stubGlobal('fetch',fetch);vi.stubGlobal('navigator',{mediaDevices:{getUserMedia,enumerateDevices}});
  vi.stubGlobal('window',{isSecureContext:false,AudioContext,AudioWorkletNode});
  expect(voiceCaptureAvailability()).toMatchObject({available:false,reason:expect.stringContaining('secure')});
  vi.stubGlobal('window',{isSecureContext:true,AudioContext,AudioWorkletNode:undefined});
  expect(voiceCaptureAvailability()).toMatchObject({available:false,reason:expect.stringContaining('APIs')});
  vi.stubGlobal('window',{isSecureContext:true,AudioContext,AudioWorkletNode});
  expect(voiceCaptureAvailability()).toEqual({available:true});
  for(const f of [fetch,getUserMedia,enumerateDevices,AudioContext,AudioWorkletNode])expect(f).not.toHaveBeenCalled();
});
it('GET health means the service reports ready; it never invokes speech inference or sends credentials',async()=>{
  const fetch=mockResponse(Response.json({status:'ok'}));
  await checkSpeechService(signal());
  expect(fetch).toHaveBeenCalledExactlyOnceWith(VOICE_ORIGIN+'/health',expect.objectContaining({
    method:'GET',credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer',
  }));
  expect(fetch.mock.calls[0][1]).not.toHaveProperty('body');
});
it.each([
 [503,'loading'],[401,'denied'],[403,'denied'],[500,'invalid'],
] as const)('distinguishes HTTP status %s without revealing service text',async(status,code)=>{
  const fetch=mockResponse(new Response('synthetic sensitive text',{status,headers:{'Content-Type':'application/json'}}));
  await expect(checkSpeechService(signal())).rejects.toMatchObject({code});
  expect(fetch).toHaveBeenCalledOnce();
});
it('rejects malformed UTF-8, JSON, invalid content-type and oversized results without raw response fragments',async()=>{
  for(const [response,code] of [
    [new Response(new Uint8Array([0xff]),{headers:{'Content-Type':'application/json'}}),'invalid'],
    [new Response('raw-secret-fixture-not-json',{headers:{'Content-Type':'application/json'}}),'invalid'],
    [new Response('{}',{headers:{'Content-Type':'text/plain; suffix=application/json'}}),'invalid'],
    [new Response('x'.repeat(1025),{headers:{'Content-Type':'application/json'}}),'too-large'],
    [new Response('{"status":"ok"}',{headers:{'Content-Type':'application/json','Content-Length':'5000'}}),'too-large'],
    [Response.json([]),'invalid'],
    [Response.json({status:'starting'}),'not-ready'],
  ] as const) {
    mockResponse(response);
    const error=await checkSpeechService(signal()).catch(e=>e);
    expect(error).toMatchObject({code});expect(error.message).not.toContain('raw-secret-fixture');
  }
});
it('posts only explicit synthetic audio to fixed inference endpoint and rejects unusable text',async()=>{
  const fetch=mockResponse(Response.json({text:'  local transcript 🪐  '}));
  expect(await transcribeLocally(audio(),signal())).toBe('local transcript 🪐');
  expect(fetch).toHaveBeenCalledExactlyOnceWith(VOICE_ORIGIN+'/inference',expect.objectContaining({
    method:'POST',body:expect.any(FormData),redirect:'error',credentials:'omit'
  }));
  for(const text of ['', 'x'.repeat(8193), 'spoof\u202e result','bad\ud800']) {
    mockResponse(Response.json({text}));
    await expect(transcribeLocally(audio(),signal())).rejects.toMatchObject({code:'no-text'});
  }
});
it('cancels before fetching and never follows a failed connection',async()=>{
  const fetch=vi.fn().mockRejectedValue(new TypeError('synthetic error contains path'));vi.stubGlobal('fetch',fetch);
  const controller=new AbortController();controller.abort();
  await expect(checkSpeechService(controller.signal)).rejects.toMatchObject({name:'AbortError'});
  expect(fetch).not.toHaveBeenCalled();
  await expect(checkSpeechService(signal())).rejects.toMatchObject({code:'unreachable'});
  expect(fetch).toHaveBeenCalledOnce();
});
