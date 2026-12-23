import { afterEach, expect, it, vi } from 'vitest';
import { GoogleProvider } from '../../src/agent-core/os';
import { streamGemini } from '../../src/agent-core/os/geminiStream';
const fixture = 'not-a-real-key.test-only', base = 'https://generativelanguage.googleapis.com';
const messages = [{role:'system' as const,content:'Fixture system'}, {role:'user' as const,content:'Fixture task'}];
function run(signal?:AbortSignal) { return new GoogleProvider({ provider:'google',model:'models/gemini-2.5-flash',apiKey:fixture }).chat(messages,{signal,stop:['END']}); }
async function collect(stream: ReturnType<typeof run>) { const out=[]; for await(const c of stream) out.push(c.text); return out; }
const encoder=new TextEncoder();
function sseFrom(parts:Uint8Array[]) {
  return new Response(new ReadableStream({start(c){for(const p of parts)c.enqueue(p);c.close();}}),{headers:{'content-type':'text/event-stream; charset=UTF-8'}});
}
const body=(parts:unknown[],finish?:string)=>JSON.stringify({candidates:[{content:{parts},finishReason:finish}]});
const record=(parts:unknown[],finish?:string)=>'data: '+body(parts,finish)+'\n\n';
afterEach(()=>{vi.unstubAllGlobals();vi.restoreAllMocks();});
it.each(['\n','\r\n','\r'])('sends credentials only to canonical no-redirect transport and parses fragmented %j SSE',async(nl)=>{
  const data=': keepalive'+nl+nl+'data: '+body([{text:'private thought',thought:true},{text:'hé'}])+nl+nl+'data: '+body([{text:'llo'}],'STOP')+nl+nl;
  const chunks=Array.from(encoder.encode(data),b=>new Uint8Array([b]));
  const transport=vi.fn().mockResolvedValue(sseFrom(chunks)); vi.stubGlobal('fetch',transport);
  expect(await collect(run())).toEqual(['hé','llo']); expect(transport).toHaveBeenCalledTimes(1);
  const [url,init]=transport.mock.calls[0];
  expect(url).toBe(base+'/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse');
  expect(init).toMatchObject({method:'POST',redirect:'error',credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer'});
  expect(new Headers(init.headers).get('x-goog-api-key')).toBe(fixture);
  expect(url+init.body).not.toContain(fixture);
  expect(JSON.parse(init.body)).toEqual({contents:[{role:'user',parts:[{text:'user: Fixture task'}]}],systemInstruction:{parts:[{text:'Fixture system'}]},generationConfig:{stopSequences:['END']}});
});
it('rejects nonofficial base, invalid model paths and empty credentials before invoking any transport',async()=>{
 const transport=vi.fn();vi.stubGlobal('fetch',transport);
 for(const [key,host,model] of [[fixture,'https://example.invalid','local'],[fixture,base,'bad/segment'],[fixture,base,'bad?x=1'],[fixture,base,'name%2Fpart'],[fixture,base,'https://other.invalid/'],['',base,'model']]) {
   await expect(collect(streamGemini(key,host,model,messages))).rejects.toThrow();
 }
 expect(transport).not.toHaveBeenCalled();
});
it('does not retry or disclose upstream details on network/HTTP failures',async()=>{
 const transport=vi.fn().mockRejectedValueOnce(Error(fixture)).mockResolvedValueOnce(new Response(fixture,{status:403}));vi.stubGlobal('fetch',transport);
 await expect(collect(run())).rejects.toThrow('Could not reach the official Gemini endpoint without redirects.');
 await expect(collect(run())).rejects.toThrow('Gemini returned HTTP 403.');
 expect(transport).toHaveBeenCalledTimes(2);
});
it.each([
 ['malformed frame', 'data: '+fixture+'\n\n','Invalid Gemini streaming response.'],
 ['in-stream error', 'data: '+JSON.stringify({error:{message:fixture}})+'\n\n','Gemini did not complete the generation.'],
 ['truncated result',record([{text:'unfinished'}]),'Gemini stream ended without a completed text response.'],
 ['no answer',record([{thought:true,text:'not shown'}],'STOP'),'Gemini stream ended without a completed text response.'],
 ['oversized frame','data: '+'A'.repeat(1_048_577),'Gemini event exceeded the size limit.'],
 ['safety finish',record([],'SAFETY'),'Gemini did not complete the generation.'],
])('rejects %s without printing response contents',async(_label,raw,error)=>{
 vi.stubGlobal('fetch',vi.fn().mockResolvedValue(sseFrom([encoder.encode(raw)])));
 await expect(collect(run())).rejects.toThrow(error);
});
it('rejects oversized total body and a bad byte sequence',async()=>{
 const text=encoder.encode(': comment\n\n'.repeat(90_000));
 const transport=vi.fn().mockResolvedValueOnce(sseFrom(Array(9).fill(text))).mockResolvedValueOnce(sseFrom([Uint8Array.of(0xff)]));vi.stubGlobal('fetch',transport);
 await expect(collect(run())).rejects.toThrow('Gemini response exceeded the size limit.');
 await expect(collect(run())).rejects.toThrow('Invalid Gemini streaming response.');
});
it('cancels and unlocks an active reader, and does not start a request after pre-abort',async()=>{
 const controller=new AbortController();const cancelled=vi.fn();
 const bodyStream=new ReadableStream({start(c){c.enqueue(encoder.encode(record([{text:'first'}])));},cancel:cancelled});
 const transport=vi.fn().mockResolvedValue(new Response(bodyStream,{headers:{'content-type':'text/event-stream'}}));vi.stubGlobal('fetch',transport);
 const work=run(controller.signal);expect((await work.next()).value).toEqual({type:'text',text:'first'});
 const read=work.next();controller.abort();await expect(read).rejects.toMatchObject({name:'AbortError'});
 expect(cancelled).toHaveBeenCalledOnce();expect(bodyStream.locked).toBe(false);
 await expect(collect(run(controller.signal))).rejects.toMatchObject({name:'AbortError'});
 expect(transport).toHaveBeenCalledOnce();
});

it('uses a 120-second deadline and interrupts an idle response when it expires',async()=>{
 const timer=new AbortController();const deadline=vi.spyOn(AbortSignal,'timeout').mockReturnValue(timer.signal);
 const cancel=vi.fn();const bodyStream=new ReadableStream({start(c){c.enqueue(encoder.encode(record([{text:'hello'}])));},cancel});
 vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response(bodyStream,{headers:{'content-type':'text/event-stream'}})));
 const task=run();await task.next();const pending=task.next();expect(deadline).toHaveBeenCalledWith(120000);
 timer.abort();await expect(pending).rejects.toMatchObject({name:'AbortError'});expect(cancel).toHaveBeenCalledOnce();
});
it('rejects a transport response already marked redirected and discards its body',async()=>{
 const cancel=vi.fn();const r=new Response(new ReadableStream({cancel}),{headers:{'content-type':'text/event-stream'}});
 Object.defineProperty(r,'redirected',{value:true});const fetch=vi.fn().mockResolvedValue(r);vi.stubGlobal('fetch',fetch);
 await expect(collect(run())).rejects.toThrow('Invalid Gemini streaming response.');expect(cancel).toHaveBeenCalledOnce();
 expect(fetch).toHaveBeenCalledOnce();
});
