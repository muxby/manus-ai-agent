// On-device only. The WASM module has no I/O imports except a clock. Use
// the upstream full-context file API on one checked recording at a time.
import {checkedVoiceWav} from './canonicalVoiceWav';
let x,model,language;
const bytes=()=>new Uint8Array(x.memory.buffer);
function alloc(n){const p=x.tinyasr_alloc(n);if(!p)throw Error('Allocation failed');return p;}
function put(buf){const p=alloc(buf.length);bytes().set(buf,p);return p;}
function readString(p){const m=bytes();if(p<=0||p>=m.length)throw Error();
  let end=p;while(end<m.length&&end-p<65536&&m[end]!==0)end++;if(end===m.length||m[end]!==0)throw Error();
  return new TextDecoder('utf-8',{fatal:true}).decode(m.subarray(p,end));}
async function load({wasm,vad,packed,lang}){
  if(x||!(lang==='en'||lang==='ur'))throw Error();language=lang;
  x=(await WebAssembly.instantiate(wasm,{env:{now:()=>performance.now()/1000}})).instance.exports;
  const raw=new Uint8Array(await new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
  const a=put(raw),v=put(new Uint8Array(vad)),err=alloc(256);
  try{model=x.tinyasr_load(a,raw.length,v,vad.byteLength,err,256);if(!model)throw Error();}
  finally{x.tinyasr_dealloc(a,raw.length);x.tinyasr_dealloc(v,vad.byteLength);x.tinyasr_dealloc(err,256);}
}
function recognize(audio){
  if(!model||!checkedVoiceWav(new Uint8Array(audio)))throw Error();
  const samples=new Int16Array(audio,44),p=alloc(samples.length*4),l=put(new TextEncoder().encode(language+'\0')),err=alloc(512);
  let f=0,text='';
  try{
    f=x.tinyasr_file_new(model,l,4,err,512);if(!f)throw Error();
    const floats=new Float32Array(x.memory.buffer,p,samples.length);
    for(let i=0;i<samples.length;i++)floats[i]=samples[i]/32768;
    const drain=()=>{let out;while((out=x.tinyasr_file_next(f))){
      for(const w of JSON.parse(readString(out))){if(typeof w.text!=='string')throw Error();
        text+=(text&&!w.join?' ':'')+w.text;if(text.length>8192)throw Error();}}};
    for(let i=0;i<samples.length;i+=80000){x.tinyasr_file_push(f,p+i*4,Math.min(80000,samples.length-i));drain();}
    x.tinyasr_file_finish(f);drain();return text.trim();
  }finally{if(f)x.tinyasr_file_free(f);x.tinyasr_dealloc(p,samples.length*4);x.tinyasr_dealloc(l,3);x.tinyasr_dealloc(err,512);}
}
self.onmessage=async({data})=>{try{if(data.cmd==='load'){await load(data);self.postMessage({ok:true,text:''});}
  else if(data.cmd==='recognize')self.postMessage({ok:true,text:recognize(data.audio)});else throw Error();
}catch{self.postMessage({ok:false});}};
