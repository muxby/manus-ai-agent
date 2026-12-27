import { afterEach, expect, it, vi } from 'vitest';
import { FreeApiReviewConsent, FREEAPI_TRANSCRIPTION_URL, transcribeWithFreeApi } from '../../src/agent-core/voice/freeApiTranscription';

afterEach(()=>vi.unstubAllGlobals());
const active=()=>true;
const signal=()=>new AbortController().signal;

// Synthetic PCM only: deterministic zero bytes plus the real recorder's
// canonical 16 kHz mono, 16-bit, quarter-second WAV header.
function wavBytes():Uint8Array {
  const bytes=new Uint8Array(8044),view=new DataView(bytes.buffer);
  const word=(at:number,s:string)=>Array.from(s).forEach((ch,i)=>view.setUint8(at+i,ch.charCodeAt(0)));
  word(0,'RIFF');view.setUint32(4,bytes.length-8,true);word(8,'WAVE');word(12,'fmt ');
  view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,1,true);
  view.setUint32(24,16000,true);view.setUint32(28,32000,true);
  view.setUint16(32,2,true);view.setUint16(34,16,true);word(36,'data');view.setUint32(40,8000,true);
  return bytes;
}
const clip=()=>new Blob([wavBytes().buffer as ArrayBuffer],{type:'audio/wav'});
function mockFetch(response:Response) {
  if(!Object.hasOwn(response,'url'))Object.defineProperty(response,'url',{value:FREEAPI_TRANSCRIPTION_URL});
  const fetch=vi.fn().mockResolvedValue(response);vi.stubGlobal('fetch',fetch);return fetch;
}
it('offers no transfer by itself, and consumes exactly one confirmation for the selected Blob and owner generation',()=>{
  const consent=new FreeApiReviewConsent(), first=clip(),second=clip();
  expect(consent.take(null,first,1)).toBe(false);
  const wrongClip=consent.offer(first,1);expect(consent.take(wrongClip,second,1)).toBe(false);
  expect(consent.take(wrongClip,first,1)).toBe(false);
  const wrongOwner=consent.offer(first,1);expect(consent.take(wrongOwner,first,2)).toBe(false);
  expect(consent.take(wrongOwner,first,1)).toBe(false);
  const cleared=consent.offer(first,2);consent.clear();expect(consent.take(cleared,first,2)).toBe(false);
  const stale=consent.offer(first,3),latest=consent.offer(first,3);
  expect(stale).not.toBe(latest);
  expect(consent.take(stale,first,3)).toBe(false);
  expect(consent.take(latest,first,3)).toBe(true);
  expect(consent.take(latest,first,3)).toBe(false);
});
it('sends one fixed credentialless HTTPS POST with only the documented canonical WAV envelope',async()=>{
  const fetch=mockFetch(Response.json({text:'  fixture words 🪐  ',ignored:'ignored metadata'}));
  const requestSignal=signal();
  expect(await transcribeWithFreeApi(clip(),requestSignal,active)).toBe('fixture words 🪐');
  expect(fetch).toHaveBeenCalledExactlyOnceWith('https://freeapi.pro/api/transcribe',{
    method:'POST',mode:'cors',headers:{'Content-Type':'application/json'},
    body:expect.any(String),signal:requestSignal,credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer',
  });
  expect(FREEAPI_TRANSCRIPTION_URL).toBe('https://freeapi.pro/api/transcribe');
  const body=JSON.parse(fetch.mock.calls[0][1].body);
  expect(body).toEqual({audio:expect.stringMatching(/^data:audio\/wav;base64,/),
    filename:'dictation.wav',mime:'audio/wav',language:'auto',model:'turbo'});
  const encoded=body.audio.slice('data:audio/wav;base64,'.length);
  expect(Uint8Array.from(atob(encoded),char=>char.charCodeAt(0))).toEqual(wavBytes());
});
it('rejects wrong size, MIME and noncanonical WAV headers before any transfer',async()=>{
  const fetch=mockFetch(Response.json({text:'unused'}));
  const bad=wavBytes();bad[22]=2;
  const cases=[
    new Blob([new Uint8Array(8044)],{type:'audio/wav'}),
    new Blob([new Uint8Array(960046)],{type:'audio/wav'}),
    new Blob([new Uint8Array(8045)],{type:'audio/wav'}),
    new Blob([new Uint8Array(8042)],{type:'audio/wav'}),
    new Blob([bad.buffer as ArrayBuffer],{type:'audio/wav'}),
    new Blob([wavBytes().buffer as ArrayBuffer],{type:'audio/webm'}),
  ];
  for(const c of cases)await expect(transcribeWithFreeApi(c,signal(),active)).rejects.toMatchObject({code:'recording'});
  expect(fetch).not.toHaveBeenCalled();
});
it('rejects encoding failures, retired owners and aborted requests without a POST',async()=>{
  const fetch=mockFetch(Response.json({text:'unused'}));
  const invalid=clip();Object.defineProperty(invalid,'arrayBuffer',{value:()=>Promise.reject(new Error('fixture private'))});
  await expect(transcribeWithFreeApi(invalid,signal(),active)).rejects.toMatchObject({code:'recording'});
  await expect(transcribeWithFreeApi(clip(),signal(),()=>false)).rejects.toMatchObject({name:'AbortError'});
  const abort=new AbortController();abort.abort();
  await expect(transcribeWithFreeApi(clip(),abort.signal,active)).rejects.toMatchObject({name:'AbortError'});
  const held=clip();let release!:(bytes:ArrayBuffer)=>void;let owner=true;
  Object.defineProperty(held,'arrayBuffer',{value:()=>new Promise<ArrayBuffer>(resolve=>{release=resolve;})});
  const result=transcribeWithFreeApi(held,signal(),()=>owner);
  const check=expect(result).rejects.toMatchObject({name:'AbortError'});
  owner=false;release(wavBytes().buffer as ArrayBuffer);
  await check;expect(fetch).not.toHaveBeenCalled();
});
it('does not echo arbitrary service errors or follow rejected network requests',async()=>{
  const fetch=vi.fn().mockRejectedValue(new Error('private service error fixture'));vi.stubGlobal('fetch',fetch);
  const error=await transcribeWithFreeApi(clip(),signal(),active).catch(e=>e);
  expect(error).toMatchObject({code:'unreachable'});
  expect(error.message).not.toContain('private service error fixture');expect(fetch).toHaveBeenCalledOnce();
});
it('rejects redirects, HTTP errors, malformed/oversized/unsafe responses and non-text JSON',async()=>{
  const redirected=Response.json({text:'never'});Object.defineProperty(redirected,'redirected',{value:true});
  const wrongUrl=Response.json({text:'never'});Object.defineProperty(wrongUrl,'url',{value:'https://example.invalid/'});
  const noUrl=Response.json({text:'never'});Object.defineProperty(noUrl,'url',{value:''});
  for(const [response,code] of [
    [redirected,'invalid'],[wrongUrl,'invalid'],[noUrl,'invalid'],
    [new Response('private fixture',{status:429}),'rejected'],
    [Response.json([]),'invalid'],[Response.json({text:12}),'invalid'],
    [Response.json({other:'text'}),'invalid'],[new Response('raw private',{headers:{'Content-Type':'application/json'}}),'invalid'],
    [new Response(new Uint8Array([0xff]),{headers:{'Content-Type':'application/json'}}),'invalid'],
    [new Response('{}',{headers:{'Content-Type':'text/plain'}}),'invalid'],
    [new Response('{}',{headers:{'Content-Type':'application/json','Content-Length':'32769'}}),'too-large'],
    [new Response('x'.repeat(32769),{headers:{'Content-Type':'application/json'}}),'too-large'],
    [Response.json({text:''}),'no-text'],[Response.json({text:'x'.repeat(8193)}),'no-text'],
    [Response.json({text:'spoof\u202e'}),'no-text'],[Response.json({text:'bad\ud800'}),'no-text'],
    [Response.json({text:'\x0bfake'}),'no-text'],[Response.json({text:'hidden\u061c'}),'no-text'],
    [Response.json({text:'hidden\u200e'}),'no-text'],[Response.json({text:'hidden\u200f'}),'no-text'],
    [Response.json({text:'\ufeffhidden'}),'no-text'],
  ] as const){
    const fetch=mockFetch(response);
    const error=await transcribeWithFreeApi(clip(),signal(),active).catch(e=>e);
    expect(error).toMatchObject({code});expect(error.message).not.toMatch(/private fixture|raw private/);
    expect(fetch).toHaveBeenCalledOnce();
  }
});
it('retires a held POST immediately on cancellation and cannot publish a late reply',async()=>{
  let release!:(response:Response)=>void;
  const fetch=vi.fn(()=>new Promise<Response>(resolve=>{release=resolve;}));vi.stubGlobal('fetch',fetch);
  const controller=new AbortController(), appends:string[]=[];
  const request=transcribeWithFreeApi(clip(),controller.signal,active).then(text=>appends.push(text));
  const check=expect(request).rejects.toMatchObject({name:'AbortError'});
  await vi.waitFor(()=>expect(fetch).toHaveBeenCalledOnce());
  controller.abort();await check;
  release(Response.json({text:'OLD_TRANSCRIPT'}));
  await Promise.resolve();await Promise.resolve();
  expect(appends).toEqual([]);expect(fetch).toHaveBeenCalledOnce();
});
it('cancels a held response stream without waiting for its provider to complete',async()=>{
  const cancelled=vi.fn();
  const response=new Response(new ReadableStream<Uint8Array>({
    start(controller){controller.enqueue(new TextEncoder().encode('{"text":'));},cancel:cancelled,
  }),{headers:{'Content-Type':'application/json'}});
  mockFetch(response);
  const controller=new AbortController();
  const pending=transcribeWithFreeApi(clip(),controller.signal,active);
  const check=expect(pending).rejects.toMatchObject({name:'AbortError'});
  await vi.waitFor(()=>expect(response.body?.locked).toBe(true));
  controller.abort();await check;
  await vi.waitFor(()=>expect(cancelled).toHaveBeenCalledOnce());
});
