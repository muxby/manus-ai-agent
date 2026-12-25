// Pure multipart protocol fixtures: inert zero PCM structure only. No model,
// browser, microphone, network request, or fake recognition acceptance.
import { expect,it } from 'vitest';
import { validateWireMultipart } from '../fixtures/pinnedVoiceWire';
import { WHISPER_ORIGIN } from '../fixtures/pinnedVoiceAcceptance';

function pcmHeader(frames:number):Buffer {
  const b=Buffer.alloc(44+frames*2);
  b.write('RIFF',0);b.writeUInt32LE(b.length-8,4);b.write('WAVE',8);b.write('fmt ',12);b.writeUInt32LE(16,16);
  b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(16000,24);b.writeUInt32LE(32000,28);
  b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(frames*2,40);
  return b;
}
async function bodyFixture({frames=176000,name='dictation.wav',mime='audio/wav',extra=false,format='json'}={}){
  const form=new FormData();
  form.append('file',new Blob([Uint8Array.from(pcmHeader(frames))],{type:mime}),name);
  form.append('response_format',format);
  if(extra)form.append('unexpected','fixture');
  // Local Request constructor serializes actual multipart bytes; no fetch.
  const request=new Request(WHISPER_ORIGIN+'/inference',{method:'POST',body:form});
  return {body:Buffer.from(await request.arrayBuffer()),type:request.headers.get('content-type')!};
}
it('validates complete serialized multipart PCM and does not alter original on-wire bytes',async()=>{
  const {body,type}=await bodyFixture(),before=Buffer.from(body);
  expect(await validateWireMultipart(body,type)).toBe(176000);
  expect(body.equals(before)).toBe(true);
});
it('rejects missing CDP-like file payload, truncation, wrong size, file and fields',async()=>{
  const {body,type}=await bodyFixture();
  for(const result of [await bodyFixture({frames:159999}),await bodyFixture({frames:224001}),await bodyFixture({name:'other.wav'}),await bodyFixture({mime:'text/plain'}),await bodyFixture({extra:true}),await bodyFixture({format:'text'}),{body:Buffer.alloc(0),type},{body:body.subarray(0,100),type},{body,type:'text/plain'}]){
    await expect(validateWireMultipart(result.body,result.type)).rejects.toThrow();
  }
});
