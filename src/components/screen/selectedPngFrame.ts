// Local, explicitly selected static PNG only. Never a filesystem path, a URL,
// a captured window, an agent attachment or an executable desktop target.
import { previewSize } from './captureWindowFrame';

export const MAX_SELECTED_PNG_BYTES = 3_000_000;
export const MAX_SELECTED_PNG_SIDE = 2048;
export const MAX_SELECTED_PNG_PIXELS = 2_500_000;
const MAX_CHUNKS = 4096, COMPRESSED_WRITE = 4096, MAX_OUTPUT_READS = 8192;
const PREPARE_TIMEOUT_MS = 12_000;
const signature = [137,80,78,71,13,10,26,10];
const crcTable = Uint32Array.from({length:256}, (_, n) => {
  let crc=n;
  for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);
  return crc>>>0;
});

export class SelectedPngError extends Error {}
const unsupported = () => new SelectedPngError('Choose a static, non-interlaced RGB or RGBA PNG (8 bits per channel), up to 3 MB, 2,048 pixels per side and 2.5 million pixels.');
const unavailable = () => new SelectedPngError('Bounded local PNG review is unavailable in this browser or desktop WebView. No alternative decoder was requested.');
const cancelled = () => new DOMException('PNG review cancelled.','AbortError');

type ParsedSelectedPng = Readonly<{
  width:number; height:number; channels:3|4;
  compressed:Uint8Array<ArrayBuffer>; minimal:Blob;
}>;
export type SelectedPngFrame = Readonly<{
  source:'selected-png'; canvas:HTMLCanvasElement;
  originalWidth:number; originalHeight:number; width:number; height:number;
}>;

function safeSize(width:number,height:number){
  return Number.isSafeInteger(width)&&Number.isSafeInteger(height)&&width>0&&height>0&&
    width<=MAX_SELECTED_PNG_SIDE&&height<=MAX_SELECTED_PNG_SIDE&&width*height<=MAX_SELECTED_PNG_PIXELS;
}

// A narrow, deliberately incomplete raster subset. Do not pass any unchecked
// or ancillary chunk (including compressed metadata) to an image decoder.
// Color/profile/orientation metadata is omitted; the actual resulting pixels
// will be shown for explicit review. Refuse transparency semantics other than
// RGBA itself, palettes, animation, trailing bytes and unknown critical data.
export function parseSelectedPng(buffer:ArrayBuffer):ParsedSelectedPng {
  if(!(buffer instanceof ArrayBuffer)||buffer.byteLength<58||buffer.byteLength>MAX_SELECTED_PNG_BYTES)throw unsupported();
  const bytes=new Uint8Array(buffer),view=new DataView(buffer);
  if(!signature.every((value,index)=>bytes[index]===value))throw unsupported();
  const pieces:Uint8Array<ArrayBuffer>[]=[bytes.subarray(0,8)];
  const idat:Uint8Array<ArrayBuffer>[]=[];
  let offset=8,width=0,height=0,channels:3|4=3,dataBytes=0,endedData=false;
  for(let count=0;count<MAX_CHUNKS&&bytes.length-offset>=12;count++){
    const length=view.getUint32(offset),kind=view.getUint32(offset+4),data=offset+8;
    if(length>bytes.length-offset-12)throw unsupported();
    const end=data+length,next=end+4;
    const name=bytes.subarray(offset+4,offset+8);
    if(!name.every(n=>(n>=65&&n<=90)||(n>=97&&n<=122))||(name[2]&0x20))throw unsupported();
    let crc=0xffffffff;
    for(let i=offset+4;i<end;i++)crc=(crc>>>8)^crcTable[(crc^bytes[i])&255];
    if(((crc^0xffffffff)>>>0)!==view.getUint32(end))throw unsupported();
    if(count===0){
      if(kind!==0x49484452||length!==13)throw unsupported();
      width=view.getUint32(data);height=view.getUint32(data+4);
      const color=bytes[data+9];
      if(!safeSize(width,height)||bytes[data+8]!==8||!(color===2||color===6)||
        bytes[data+10]!==0||bytes[data+11]!==0||bytes[data+12]!==0)throw unsupported();
      channels=color===2?3:4;pieces.push(bytes.subarray(offset,next));
    }else if(kind===0x49444154){
      if(endedData||length===0)throw unsupported();
      idat.push(bytes.subarray(data,end));dataBytes+=length;
      pieces.push(bytes.subarray(offset,next));
    }else if(kind===0x49454e44){
      if(length!==0||dataBytes===0||next!==bytes.length)throw unsupported();
      pieces.push(bytes.subarray(offset,next));
      const compressed=new Uint8Array(dataBytes);let pos=0;
      for(const piece of idat){compressed.set(piece,pos);pos+=piece.length;}
      // Blob construction copies only the validated minimal structure. No
      // selected File URL, filename, metadata, or raw file is retained here.
      try{return Object.freeze({width,height,channels,compressed,minimal:new Blob(pieces,{type:'image/png'})});}
      catch(error){compressed.fill(0);throw error;}
    }else{
      if(!(name[0]&0x20)||[0x6163544c,0x6663544c,0x66644154,0x74524e53].includes(kind))throw unsupported();
      if(dataBytes)endedData=true;
    }
    offset=next;
  }
  throw unsupported();
}

// Before invoking the raster decoder, require a single complete bounded zlib
// stream of precisely the declared scanlines, with valid PNG filter bytes.
// Each actual compressed write is limited and awaits backpressure/settlement;
// never concatenate or keep inflated pixels. The caller holds a preparation
// lease until both sides of the stream actually settle, even after timeout.
export async function validateSelectedPngDeflate(png:ParsedSelectedPng,signal:AbortSignal):Promise<void>{
  signal.throwIfAborted();
  if(typeof DecompressionStream!=='function')throw unavailable();
  if(!safeSize(png.width,png.height)||!(png.channels===3||png.channels===4)||
      !png.compressed.byteLength||png.compressed.byteLength>MAX_SELECTED_PNG_BYTES)throw unsupported();
  const rowBytes=1+png.width*png.channels,expected=rowBytes*png.height;
  const stream=new DecompressionStream('deflate');
  const writer=stream.writable.getWriter(),reader=stream.readable.getReader();
  let stopping=false,cleanup:Promise<unknown>[]=[];
  function stop(){
    if(stopping)return;stopping=true;
    try{cleanup.push(writer.abort().catch(()=>{}));}catch{/* still stop reader */}
    try{cleanup.push(reader.cancel().catch(()=>{}));}catch{/* still stop writer */}
  }
  signal.addEventListener('abort',stop,{once:true});
  if(signal.aborted)stop();
  const pump=async()=>{
    for(let cursor=0;cursor<png.compressed.byteLength;cursor+=COMPRESSED_WRITE){
      signal.throwIfAborted();if(stopping)throw unsupported();
      await writer.ready;
      signal.throwIfAborted();if(stopping)throw unsupported();
      await writer.write(png.compressed.subarray(cursor,Math.min(cursor+COMPRESSED_WRITE,png.compressed.length)));
    }
    signal.throwIfAborted();if(stopping)throw unsupported();
    await writer.close();
  };
  const inspect=async()=>{
    let total=0,nextFilter=0;
    for(let count=0;count<MAX_OUTPUT_READS;count++){
      signal.throwIfAborted();if(stopping)throw unsupported();
      const {value,done}=await reader.read();
      signal.throwIfAborted();if(stopping)throw unsupported();
      if(done){if(total===expected&&nextFilter===expected)return;throw unsupported();}
      if(!(value instanceof Uint8Array)||!value.byteLength||value.byteLength>expected-total)throw unsupported();
      const next=total+value.byteLength;
      while(nextFilter<next){if(value[nextFilter-total]>4)throw unsupported();nextFilter+=rowBytes;}
      // We inspected only row filters and lengths. Drop the decompressed data
      // immediately; never create an inflated image buffer in JS here.
      total=next;
    }
    throw unsupported();
  };
  const writing=pump().catch(error=>{stop();throw error;});
  const reading=inspect().catch(error=>{stop();throw error;});
  try{await Promise.all([writing,reading]);signal.throwIfAborted();}
  catch{
    stop();await Promise.allSettled([writing,reading,...cleanup]);
    signal.throwIfAborted();throw unsupported();
  }finally{
    signal.removeEventListener('abort',stop);
    // These promises have actually settled; release only their own locks.
    writer.releaseLock();reader.releaseLock();
  }
}

export function selectedPngReviewAvailable(){
  return typeof File==='function'&&typeof DecompressionStream==='function'&&
    typeof createImageBitmap==='function'&&typeof document==='object'&&typeof document.createElement==='function';
}

// File reads and createImageBitmap are not reliably abortable in all hosts.
// Return from a cancelled/expired UI attempt promptly, but retain one global
// lease until the actual underlying prepare operation settles and cleans up.
let pendingPreparation:symbol|null=null;
export async function prepareSelectedPng(file:File,signal:AbortSignal):Promise<SelectedPngFrame>{
  signal.throwIfAborted();
  if(!selectedPngReviewAvailable())throw unavailable();
  if(pendingPreparation)throw new SelectedPngError('A previous local file preparation is still finishing. Wait or reopen Manus before trying another image.');
  if(!(file instanceof File))throw unsupported();
  const relative=file.webkitRelativePath;signal.throwIfAborted();
  const expectedBytes=file.size;signal.throwIfAborted();
  const type=file.type;signal.throwIfAborted();
  if(relative||!Number.isSafeInteger(expectedBytes)||expectedBytes<58||expectedBytes>MAX_SELECTED_PNG_BYTES||
      !['','application/octet-stream','image/png'].includes(type))throw unsupported();
  signal.throwIfAborted();
  if(pendingPreparation)throw new SelectedPngError('A previous local file preparation is still finishing. Wait or reopen Manus before trying another image.');
  const owner=Symbol();pendingPreparation=owner;
  const controller=new AbortController(),local=controller.signal;
  const relay=()=>controller.abort(cancelled());
  const timer=setTimeout(()=>controller.abort(new SelectedPngError('Local PNG preparation took too long. No image was added.')),PREPARE_TIMEOUT_MS);
  signal.addEventListener('abort',relay,{once:true});
  if(signal.aborted)relay();
  let rejectAbort!:(reason:unknown)=>void;
  const aborted=new Promise<never>((_,reject)=>{rejectAbort=reject;});
  const onAbort=()=>rejectAbort(local.reason??cancelled());
  local.addEventListener('abort',onAbort,{once:true});if(local.aborted)onAbort();
  const work=(async()=>{
    let raw:ArrayBuffer|undefined,png:ParsedSelectedPng|undefined,image:ImageBitmap|undefined,canvas:HTMLCanvasElement|undefined;
    let keep=false;
    try{
      local.throwIfAborted();
      raw=await file.arrayBuffer();local.throwIfAborted();
      if(!(raw instanceof ArrayBuffer)||raw.byteLength!==expectedBytes)throw unsupported();png=parseSelectedPng(raw);
      new Uint8Array(raw).fill(0);raw=undefined;
      await validateSelectedPngDeflate(png,local);local.throwIfAborted();
      png.compressed.fill(0);
      image=await createImageBitmap(png.minimal);local.throwIfAborted();
      if(image.width!==png.width||image.height!==png.height)throw unsupported();local.throwIfAborted();
      const size=previewSize(png.width,png.height);if(!size)throw unsupported();
      canvas=document.createElement('canvas');canvas.width=size.width;canvas.height=size.height;
      const context=canvas.getContext('2d',{alpha:false});if(!context)throw unavailable();
      // The exact displayed image has an opaque white background, so fully
      // transparent source RGB cannot be retained as hidden output pixels.
      context.fillStyle='#fff';context.fillRect(0,0,canvas.width,canvas.height);
      context.drawImage(image,0,0,canvas.width,canvas.height);local.throwIfAborted();
      if(canvas.width!==size.width||canvas.height!==size.height)throw unsupported();
      image.close();image=undefined;local.throwIfAborted();
      const result=Object.freeze({source:'selected-png' as const,canvas,originalWidth:png.width,
        originalHeight:png.height,width:canvas.width,height:canvas.height});
      keep=true;return result;
    }catch(error){local.throwIfAborted();throw error instanceof SelectedPngError?error:unsupported();}
    finally{
      // Best effort cleanup of mutable buffers and renderer resources, not a
      // claim to erase copies held by the browser/OS. A late bitmap is closed
      // even when the UI already stopped waiting.
      try{if(raw instanceof ArrayBuffer)new Uint8Array(raw).fill(0);}catch{/* detached */}
      try{png?.compressed.fill(0);}catch{/* detached */}
      try{image?.close();}catch{/* no bitmap published */}
      try{if(canvas&&!keep){canvas.width=0;canvas.height=0;}}
      finally{if(pendingPreparation===owner)pendingPreparation=null;}
    }
  })();
  let accepted=false;
  try{
    const result=await Promise.race([work,aborted]);
    local.throwIfAborted();signal.throwIfAborted();accepted=true;return result;
  }finally{
    clearTimeout(timer);signal.removeEventListener('abort',relay);local.removeEventListener('abort',onAbort);
    // If cancellation won even between native cleanup and promise handoff,
    // no completed-but-unaccepted local image may remain retained by us.
    if(!accepted)void work.then(frame=>{frame.canvas.width=0;frame.canvas.height=0;},()=>{});
  }
}
