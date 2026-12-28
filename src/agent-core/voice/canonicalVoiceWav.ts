// The fixed format produced by the local microphone recorder. Never decode
// arbitrary RIFF chunks, resample, inspect metadata or use a media service.
export const MIN_VOICE_WAV_BYTES=44+16_000/4*2;
export const MAX_VOICE_WAV_BYTES=44+16_000*30*2;

export function checkedVoiceWav(bytes:Uint8Array):boolean{
  if(bytes.length<MIN_VOICE_WAV_BYTES||bytes.length>MAX_VOICE_WAV_BYTES||(bytes.length-44)%2!==0)return false;
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const word=(at:number,value:string)=>Array.from(value).every((ch,i)=>view.getUint8(at+i)===ch.charCodeAt(0));
  return word(0,'RIFF')&&view.getUint32(4,true)===bytes.length-8&&
    word(8,'WAVE')&&word(12,'fmt ')&&view.getUint32(16,true)===16&&
    view.getUint16(20,true)===1&&view.getUint16(22,true)===1&&
    view.getUint32(24,true)===16_000&&view.getUint32(28,true)===32_000&&
    view.getUint16(32,true)===2&&view.getUint16(34,true)===16&&
    word(36,'data')&&view.getUint32(40,true)===bytes.length-44;
}

export const selectedVoiceWavProblem='Choose a canonical mono 16 kHz, 16-bit PCM WAV (0.25–30 seconds), with only the standard 44-byte header and audio samples. No file was added.';
const allowedTypes=new Set(['','audio/wav','audio/wave','audio/x-wav','audio/vnd.wave']);
// Capture the native getters/read. Instance properties on a File can
// shadow size/type/name (even on a real Blob with a larger internal size).
// Native brand checks must establish the actual bound before a byte read.
const NativeFile=typeof File==='function'?File:undefined;
const NativeBlob=typeof Blob==='function'?Blob:undefined;
const nameGetter=NativeFile&&Object.getOwnPropertyDescriptor(NativeFile.prototype,'name')?.get;
const sizeGetter=NativeBlob&&Object.getOwnPropertyDescriptor(NativeBlob.prototype,'size')?.get;
const typeGetter=NativeBlob&&Object.getOwnPropertyDescriptor(NativeBlob.prototype,'type')?.get;
const nativeRead=NativeBlob?.prototype.arrayBuffer;
function actualWavSize(file:unknown):number|null{
  try{
    if(!NativeFile||!(file instanceof NativeFile)||!nameGetter||!sizeGetter||!typeGetter)return null;
    const name:unknown=Reflect.apply(nameGetter,file,[]),type:unknown=Reflect.apply(typeGetter,file,[]),
      size:unknown=Reflect.apply(sizeGetter,file,[]);
    return typeof name==='string'&&name.length<=256&&/\.wav$/i.test(name)&&
      typeof type==='string'&&allowedTypes.has(type)&&typeof size==='number'&&Number.isSafeInteger(size)&&
      size>=MIN_VOICE_WAV_BYTES&&size<=MAX_VOICE_WAV_BYTES&&(size-44)%2===0?size:null;
  }catch{return null;}
}
export function selectedVoiceWavMetadata(file:unknown):file is File{return actualWavSize(file)!==null;}
const retired=()=>new DOMException('Selected local WAV review ended.','AbortError');
export async function prepareSelectedVoiceWav(file:File,signal:AbortSignal,owns:()=>boolean):Promise<Blob>{
  const check=()=>{signal.throwIfAborted();if(!owns())throw retired();signal.throwIfAborted();};
  check();
  const size=actualWavSize(file);
  if(size===null||!NativeBlob||typeof nativeRead!=='function')throw Error(selectedVoiceWavProblem);
  check();
  // Call the captured native Blob method on the exact selected File; its
  // name and path never reach playback, transcription, provider or composer.
  let raw:ArrayBuffer;
  try{raw=await Reflect.apply(nativeRead,file,[]);}
  catch{check();throw Error(selectedVoiceWavProblem);}
  check();
  if(!(raw instanceof ArrayBuffer)||raw.byteLength!==size||!checkedVoiceWav(new Uint8Array(raw)))
    throw Error(selectedVoiceWavProblem);
  const clip=new NativeBlob([raw],{type:'audio/wav'});
  check();
  if(!sizeGetter||Reflect.apply(sizeGetter,clip,[])!==size)throw Error(selectedVoiceWavProblem);
  return clip;
}
