import {describe,it,expect,vi} from 'vitest';
import {checkedVoiceWav,prepareSelectedVoiceWav,selectedVoiceWavMetadata,MIN_VOICE_WAV_BYTES,MAX_VOICE_WAV_BYTES} from '../../src/agent-core/voice/canonicalVoiceWav';
function fixture(frames=4000){
  const bytes=new Uint8Array(44+frames*2),v=new DataView(bytes.buffer);
  const word=(at:number,s:string)=>bytes.set(new TextEncoder().encode(s),at);
  word(0,'RIFF');v.setUint32(4,bytes.length-8,true);word(8,'WAVE');word(12,'fmt ');v.setUint32(16,16,true);
  v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,16000,true);v.setUint32(28,32000,true);
  v.setUint16(32,2,true);v.setUint16(34,16,true);word(36,'data');v.setUint32(40,frames*2,true);
  return bytes;
}
describe('explicit canonical local WAV selection',()=>{
  it('preserves exactly bounded standard PCM audio in a name-free immutable clip',async()=>{
    for(const frames of [4000,480000]){
      const bytes=fixture(frames);bytes[44]=41;bytes[45]=2;
      const file=new File([bytes.buffer],'private-filename.WAV',{type:'audio/x-wav'});
      expect(selectedVoiceWavMetadata(file)).toBe(true);expect(checkedVoiceWav(bytes)).toBe(true);
      const clip=await prepareSelectedVoiceWav(file,new AbortController().signal,()=>true);
      expect(clip instanceof File).toBe(false);expect(clip.type).toBe('audio/wav');
      expect(new Uint8Array(await clip.arrayBuffer())).toEqual(bytes);
    }
  });
  it('rejects arbitrary names, MIME, bounds, metadata, non-PCM, stereo and invalid declared lengths',async()=>{
    const valid=fixture();
    for(const bad of [
      new File([valid.buffer],'other.mp3',{type:'audio/wav'}),
      new File([valid.buffer],'bad.wav',{type:'image/png'}),
      new File([new ArrayBuffer(MIN_VOICE_WAV_BYTES-2)],'short.wav'),
      new File([new ArrayBuffer(MAX_VOICE_WAV_BYTES+2)],'long.wav'),
    ])expect(selectedVoiceWavMetadata(bad)).toBe(false);
    const mutated=[0,4,8,12,16,20,22,24,28,32,34,36,40];
    for(const offset of mutated){
      const bad=fixture();bad[offset]^=0x40;
      expect(checkedVoiceWav(bad)).toBe(false);
      await expect(prepareSelectedVoiceWav(new File([bad.buffer],'bad.wav'),new AbortController().signal,()=>true)).rejects.toThrow(/canonical mono/);
    }
  });
  it('uses intrinsic bounds/name/type, never an own-property spoof to start a native read',async()=>{
    // Re-import only this narrow module with a spy at intrinsic capture to
    // prove the invalid real File never enters even the native read path.
    const spy=vi.spyOn(Blob.prototype,'arrayBuffer');
    try{
      vi.resetModules();
      const strict=await import('../../src/agent-core/voice/canonicalVoiceWav');
      const oversized=new File([new ArrayBuffer(MAX_VOICE_WAV_BYTES+2)],'actual.wav',{type:'audio/wav'});
      Object.defineProperty(oversized,'size',{value:MIN_VOICE_WAV_BYTES});
      const wrongName=new File([fixture().buffer],'actual.mp3',{type:'audio/wav'});
      Object.defineProperty(wrongName,'name',{value:'spoofed.wav'});
      const wrongType=new File([fixture().buffer],'actual.wav',{type:'image/png'});
      Object.defineProperty(wrongType,'type',{value:'audio/wav'});
      for(const file of [oversized,wrongName,wrongType,Object.create(File.prototype)]){
        expect(strict.selectedVoiceWavMetadata(file)).toBe(false);
        await expect(strict.prepareSelectedVoiceWav(file,new AbortController().signal,()=>true)).rejects.toThrow(/canonical mono/);
      }
      expect(spy).not.toHaveBeenCalled();
    }finally{spy.mockRestore();vi.resetModules();}
  });
  it('retires before or after the local read and does not publish a late audio clip',async()=>{
    const file=new File([fixture().buffer],'sample.wav',{type:'audio/wav'}),controller=new AbortController();
    controller.abort();await expect(prepareSelectedVoiceWav(file,controller.signal,()=>true)).rejects.toThrow();
    let live=true;const pending=prepareSelectedVoiceWav(file,new AbortController().signal,()=>live);
    live=false;await expect(pending).rejects.toThrow(/review ended/);
  });
});
