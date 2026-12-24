// Manual browser references are local, user-selected raster files. This module
// has no browser navigation, arbitrary paths, network requests, IPC, or model.
export const MAX_REFERENCE_FILES = 4;
export const MAX_REFERENCE_FILE_BYTES = 4 * 1024 * 1024;
export const MAX_REFERENCE_TOTAL_BYTES = 12 * 1024 * 1024;
export const MAX_REFERENCE_DIMENSION = 4096;
export const MAX_REFERENCE_PIXELS = 8_500_000;
export const MAX_REFERENCE_TOTAL_PIXELS = 16_777_216;
export const REFERENCE_LABEL_LIMIT = 120;

type RasterMime = 'image/png' | 'image/jpeg';
type Dimensions = { width:number; height:number };
export type ReferenceHeader = Dimensions & { mime:RasterMime };
export type PreparedReference = ReferenceHeader & { previewUrl:string; bytes:number; fileName:string };
export type ReferenceBudget = { bytes:number; pixels:number };

class ReferenceImageError extends Error {}
const invalid = () => new ReferenceImageError('Choose a valid PNG or JPEG raster image.');
const overDimensions = () => new ReferenceImageError('Image dimensions exceed the reference limit (4096 pixels per side or 8.5 million pixels).');
const overBudget = () => new ReferenceImageError('The review memory limit is reached. Remove a reference before adding another.');
const ambiguousLabel = /[\p{Cc}\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069\uD800-\uDFFF]/gu;

function dimensionsAllowed({width,height}:Dimensions): boolean {
  return Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0
    && width <= MAX_REFERENCE_DIMENSION && height <= MAX_REFERENCE_DIMENSION && width*height <= MAX_REFERENCE_PIXELS;
}
function verifyDimensions(dimensions:Dimensions, budget:number): void {
  if (!dimensionsAllowed(dimensions)) throw overDimensions();
  if (dimensions.width * dimensions.height > budget) throw overBudget();
}

function pngHeader(bytes:Uint8Array): Dimensions | undefined {
  const signature=[0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a];
  if (!signature.every((n,i)=>bytes[i]===n)) return;
  if (bytes.length < 33) throw invalid();
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  if (view.getUint32(8)!==13 || bytes[12]!==0x49 || bytes[13]!==0x48 || bytes[14]!==0x44 || bytes[15]!==0x52) throw invalid();
  const dimensions={width:view.getUint32(16),height:view.getUint32(20)};
  // Static screenshot references must not sustain animated PNG playback.
  // Validate chunk extents and exact end before invoking an image decoder.
  let offset=8,idat=false,chunks=0;
  while(offset+12<=bytes.length){
    if(++chunks>4096)throw invalid();
    const length=view.getUint32(offset);
    const type=String.fromCharCode(...bytes.subarray(offset+4,offset+8));
    if(length>bytes.length-offset-12)throw invalid();
    if(type==='acTL'||type==='fcTL'||type==='fdAT')throw new ReferenceImageError('Animated PNG is not supported. Select a static screenshot.');
    if(type==='IDAT')idat=true;
    offset+=length+12;
    if(type==='IEND'){
      if(length!==0||offset!==bytes.length||!idat)throw invalid();
      return dimensions;
    }
  }
  throw invalid();
}

function jpegHeader(bytes:Uint8Array): Dimensions | undefined {
  if (bytes[0]!==0xff || bytes[1]!==0xd8) return;
  // Parse bounded segments to the first supported SOF, not arbitrary payload
  // byte patterns. The browser decoder must still accept the complete image.
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  let offset=2;
  while (offset<bytes.length) {
    if (bytes[offset++]!==0xff) throw invalid();
    while (offset<bytes.length && bytes[offset]===0xff) ++offset;
    const marker=bytes[offset++];
    if (marker===undefined || marker===0xd9 || marker===0xda || marker===0 || marker===0xd8) throw invalid();
    if (marker===0x01 || (marker>=0xd0 && marker<=0xd7)) throw invalid();
    if (offset+2>bytes.length) throw invalid();
    const segmentBytes=view.getUint16(offset);
    if (segmentBytes<2 || offset+segmentBytes>bytes.length) throw invalid();
    if (marker===0xc0 || marker===0xc1 || marker===0xc2) {
      if (segmentBytes<8 || bytes[offset+2]!==8) throw invalid();
      const components=bytes[offset+7];
      if (![1,3,4].includes(components) || segmentBytes!==8+3*components) throw invalid();
      return {width:view.getUint16(offset+5),height:view.getUint16(offset+3)};
    }
    offset+=segmentBytes;
  }
  throw invalid();
}

export function referenceHeader(bytes:Uint8Array, declaredType='', pixelBudget=MAX_REFERENCE_TOTAL_PIXELS):ReferenceHeader {
  if (!bytes.length || bytes.length>MAX_REFERENCE_FILE_BYTES) throw new ReferenceImageError('Choose an image up to 4 MiB.');
  const png=pngHeader(bytes);
  const dimensions=png??jpegHeader(bytes);
  if (!dimensions) throw invalid();
  const mime:RasterMime=png?'image/png':'image/jpeg';
  // A platform may supply no MIME type or the generic binary type. Never
  // accept a claimed active/document format or a conflicting image format.
  if (declaredType && declaredType!=='application/octet-stream' && declaredType!==mime) throw invalid();
  verifyDimensions(dimensions,pixelBudget);
  return {...dimensions,mime};
}

export function referenceFileName(name:string):string {
  return Array.from(name.replace(ambiguousLabel,' ').trim()).slice(0,REFERENCE_LABEL_LIMIT).join('') || 'Selected image';
}
export function referenceSourceLabel(value:string):string {
  const cleaned=value.trim();
  if (!cleaned || Array.from(cleaned).length>REFERENCE_LABEL_LIMIT || cleaned.replace(ambiguousLabel,'')!==cleaned) {
    throw new ReferenceImageError('Enter a visible source label (up to 120 characters). It will not be opened as an address.');
  }
  return cleaned;
}

function decodeLocalImage(url:string,signal:AbortSignal):Promise<Dimensions> {
  if (!url.startsWith('blob:')) return Promise.reject(invalid());
  return new Promise((resolve,reject)=>{
    const image=new Image();
    let done=false;
    let timer:ReturnType<typeof setTimeout>;
    const finish=(error?:unknown,dimensions?:Dimensions)=>{
      if(done)return;
      done=true;clearTimeout(timer);
      signal.removeEventListener('abort',abort);
      image.onload=null;image.onerror=null;
      image.removeAttribute('src');
      if(error)reject(error);else resolve(dimensions!);
    };
    const abort=()=>finish(new DOMException('Reference preparation cancelled.','AbortError'));
    image.onload=()=>finish(undefined,{width:image.naturalWidth,height:image.naturalHeight});
    image.onerror=()=>finish(invalid());
    timer=setTimeout(()=>finish(new ReferenceImageError('The image did not decode in time. Select another raster image.')),8000);
    signal.addEventListener('abort',abort,{once:true});
    if(signal.aborted){abort();return;}
    image.src=url;
  });
}

export async function prepareLocalReference(file:File,budget:ReferenceBudget,signal:AbortSignal):Promise<PreparedReference> {
  signal.throwIfAborted();
  if(typeof File==='undefined'||!(file instanceof File)||file.webkitRelativePath||!file.size||file.size>MAX_REFERENCE_FILE_BYTES)
    throw new ReferenceImageError('Select one PNG or JPEG file up to 4 MiB.');
  if(file.size>budget.bytes)throw overBudget();
  const bytes=new Uint8Array(await file.arrayBuffer());
  signal.throwIfAborted();
  if(bytes.length!==file.size || bytes.length>budget.bytes)throw overBudget();
  const header=referenceHeader(bytes,file.type,budget.pixels);
  const previewUrl=URL.createObjectURL(new Blob([bytes],{type:header.mime}));
  try{
    const actual=await decodeLocalImage(previewUrl,signal);
    signal.throwIfAborted();
    verifyDimensions(actual,budget.pixels);
    // JPEG EXIF orientation may legitimately rotate width/height. Any
    // other mismatch is not a verified sized reference.
    if(!((actual.width===header.width&&actual.height===header.height)
       ||(actual.width===header.height&&actual.height===header.width)))throw invalid();
    return {...header,...actual,previewUrl,bytes:bytes.length,fileName:referenceFileName(file.name)};
  }catch(error){
    URL.revokeObjectURL(previewUrl);
    throw error;
  }
}

export const referenceError=(error:unknown):string =>
  error instanceof ReferenceImageError ? error.message : 'Could not open the selected local image. No reference was added.';
