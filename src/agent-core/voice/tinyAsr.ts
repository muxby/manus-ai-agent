// Telegram TinyASR, separate from legacy loopback Whisper. Only the model GET
// leaves the app. No filenames, audio, transcripts or chat enter a request.
export const TINY_REV='c2e03f26442ab2e4b9e14c3919a85eede2f86d84';
const PACKS={
  en:{file:'en-ru-uk',bytes:33400935,hash:'5215d4e6c90b9c119f1267862d83833ba5b6ea9c28c5df4ebefe4265e26f2f53'},
  ur:{file:'hi-mr-ur',bytes:31845599,hash:'5f537351717b1770462a9d5b5c073e02a8f861b7610afcf517f7b7127cff3840'}
} as const;
export type TinyLanguage=keyof typeof PACKS;
async function verified(response:Response,size:number,sha:string,signal:AbortSignal){
  if(!response.ok||!response.body)throw Error('Asset unavailable.');
  const output=new Uint8Array(size),reader=response.body.getReader();let pos=0;
  try{for(;;){signal.throwIfAborted();const {done,value}=await reader.read();if(done)break;
    if(pos+value.length>size)throw Error('Unexpected asset size.');output.set(value,pos);pos+=value.length;}
  }finally{void reader.cancel().catch(()=>{});reader.releaseLock();}
  if(pos!==size||Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',output)),b=>b.toString(16).padStart(2,'0')).join('')!==sha)throw Error('Asset verification failed.');
  signal.throwIfAborted();return output.buffer;
}
function rpc(w:Worker,message:object,signal:AbortSignal,transfer:Transferable[]=[]):Promise<string>{
  return new Promise((resolve,reject)=>{
    const off=()=>{signal.removeEventListener('abort',abort);w.onmessage=w.onerror=w.onmessageerror=null;};
    const abort=()=>{off();reject(new Error('Cancelled'));};
    const fail=()=>{off();reject(new Error('Local speech engine could not finish.'));};
    w.onmessage=({data})=>{off();if(data?.ok===true&&typeof data.text==='string')resolve(data.text);else fail();};
    w.onerror=w.onmessageerror=fail;signal.addEventListener('abort',abort,{once:true});
    if(signal.aborted){abort();return;}try{w.postMessage(message,transfer);}catch{fail();}
  });
}
export async function loadTiny(lang:TinyLanguage,signal:AbortSignal):Promise<Worker>{
  const pack=PACKS[lang], url='https://raw.githubusercontent.com/dkaraush/tinyasr/'+TINY_REV+'/models/'+pack.file+'.tzf.gz';
  const opts:RequestInit={method:'GET',redirect:'error',credentials:'omit',referrerPolicy:'no-referrer',cache:'no-store',signal};
  let cache:Cache|undefined;try{cache=await caches.open('manus-tinyasr-v1');}catch{/* ephemeral session */}
  let packed:ArrayBuffer|undefined;
  const previous=await cache?.match(url);
  if(previous){try{packed=await verified(previous,pack.bytes,pack.hash,signal);}catch{signal.throwIfAborted();await cache?.delete(url);}}
  if(!packed){
    packed=await verified(await fetch(url,opts),pack.bytes,pack.hash,signal);
    try{await cache?.put(url,new Response(packed));}catch{/* storage limit; usable in memory */}
  }
  const local=(name:string,size:number,hash:string)=>fetch('/tinyasr/'+name,opts).then(r=>verified(r,size,hash,signal));
  const [wasm,vad]=await Promise.all([local('engine.wasm',885977,'feaf674f85b66ff80243397f3c10f103d5eef92ffae277490601ea45af2eb0e7'),local('vad.onnx',2204103,'f6f4407b41e05e277e7f5cfd9b9ae957b1dfe763c6076a934734c0b448e09b31')]);
  signal.throwIfAborted();const worker=new Worker(new URL('./tinyAsr.worker.js',import.meta.url),{type:'module'});
  try{await rpc(worker,{cmd:'load',lang,packed,vad,wasm},signal,[packed,vad,wasm]);signal.throwIfAborted();return worker;}catch(e){worker.terminate();throw e;}
}
export async function recognizeTiny(worker:Worker,clip:Blob,signal:AbortSignal){
  const audio=await clip.arrayBuffer();signal.throwIfAborted();
  const text=(await rpc(worker,{cmd:'recognize',audio},signal,[audio])).trim();
  if(!text||text.length>8192||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069\ud800-\udfff]/u.test(text))throw Error('No usable speech.');
  return text;
}
