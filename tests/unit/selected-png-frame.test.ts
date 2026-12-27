import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { deflateSync } from 'node:zlib';
import { MAX_SELECTED_PNG_BYTES,parseSelectedPng,prepareSelectedPng,selectedPngReviewAvailable,validateSelectedPngDeflate } from '../../src/components/screen/selectedPngFrame';

const signature=Buffer.from([137,80,78,71,13,10,26,10]);
function chunk(kind:string,data:Uint8Array){
  const body=Buffer.concat([Buffer.from(kind,'ascii'),data]);let crc=0xffffffff;
  for(const byte of body){crc^=byte;for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}
  const length=Buffer.alloc(4),checksum=Buffer.alloc(4);length.writeUInt32BE(data.length);checksum.writeUInt32BE((crc^0xffffffff)>>>0);
  return Buffer.concat([length,body,checksum]);
}
function header(width=1,height=1,color=6,depth=8,interlace=0){
  const h=Buffer.alloc(13);h.writeUInt32BE(width);h.writeUInt32BE(height,4);h[8]=depth;h[9]=color;h[12]=interlace;return h;
}
const pixels=Uint8Array.from([0,14,110,28,255]);
const compressed=deflateSync(pixels);
const png=(h=header(),idat=compressed,before:Buffer[]=[],after:Buffer[]=[])=>Buffer.concat([
  signature,chunk('IHDR',h),...before,chunk('IDAT',idat),...after,chunk('IEND',new Uint8Array()),
]);
const buffer=(bytes:Uint8Array)=>Uint8Array.from(bytes).buffer;
const parse=(bytes:Uint8Array)=>parseSelectedPng(buffer(bytes));
const stop=()=>new AbortController().signal;
const file=(bytes:Uint8Array,type='image/png')=>new File([buffer(bytes)],'PRIVATE_FILENAME_FIXTURE.png',{type});
function held<T>(){let resolve!:(value:T)=>void;const promise=new Promise<T>(done=>{resolve=done;});return {promise,resolve};}
const allZero=(bytes:ArrayBuffer)=>new Uint8Array(bytes).every(b=>b===0);

let decode:ReturnType<typeof vi.fn>,draw:ReturnType<typeof vi.fn>,fill:ReturnType<typeof vi.fn>,close:ReturnType<typeof vi.fn>;
let context:{fillStyle:string;fillRect:ReturnType<typeof vi.fn>;drawImage:ReturnType<typeof vi.fn>};
let create:ReturnType<typeof vi.fn>,canvas:{width:number;height:number;getContext:ReturnType<typeof vi.fn>};
beforeEach(()=>{
  close=vi.fn();draw=vi.fn();fill=vi.fn();context={fillStyle:'',fillRect:fill,drawImage:draw};
  canvas={width:0,height:0,getContext:vi.fn(()=>context)};create=vi.fn(()=>canvas);
  decode=vi.fn(async()=>({width:1,height:1,close}));
  vi.stubGlobal('document',{createElement:create});vi.stubGlobal('createImageBitmap',decode);
});
afterEach(()=>{vi.unstubAllGlobals();vi.restoreAllMocks();});

describe('explicit static selected PNG predecoder',()=>{
  it('accepts only narrow RGB/RGBA and strips all ancillary metadata before the decoder',async()=>{
    const hidden=Buffer.from('PRIVATE_PNG_METADATA_FIXTURE\0do not display or send');
    const source=png(header(),compressed,[chunk('tEXt',hidden),chunk('eXIf',hidden),chunk('iCCP',hidden)]);
    const parsed=parse(source);
    expect(parsed).toMatchObject({width:1,height:1,channels:4});
    expect(Buffer.from(await parsed.minimal.arrayBuffer())).toEqual(png());
    expect(Buffer.from(parsed.compressed)).toEqual(compressed);
    const rgb=parse(png(header(1,1,2),deflateSync(Uint8Array.from([0,10,20,30]))));
    expect(rgb.channels).toBe(3);
    await validateSelectedPngDeflate(parsed,stop());await validateSelectedPngDeflate(rgb,stop());
    expect(decode).not.toHaveBeenCalled();
  });
  it.each([
    ['zero width',()=>png(header(0))],['dimension overflow',()=>png(header(2049))],
    ['pixel overflow',()=>png(header(2048,2048))],['indexed color',()=>png(header(1,1,3))],
    ['16-bit color',()=>png(header(1,1,6,16))],['interlaced',()=>png(header(1,1,6,8,1))],
    ['wrong signature',()=>Buffer.concat([Buffer.from('<svg width="1"/>'),png()])],
    ['bad CRC',()=>{const bytes=png();bytes[bytes.length-1]^=1;return bytes;}],
    ['short chunk',()=>png().subarray(0,-3)],['trailing bytes',()=>Buffer.concat([png(),Buffer.from([1,2,3])])],
    ['duplicate header',()=>png(header(),compressed,[chunk('IHDR',header())])],
    ['APNG',()=>png(header(),compressed,[chunk('acTL',Buffer.alloc(8))])],
    ['transparent color key',()=>png(header(),compressed,[chunk('tRNS',Buffer.alloc(6))])],
    ['unknown critical',()=>png(header(),compressed,[chunk('ABCD',Buffer.from([1]))])],
    ['invalid chunk reserved bit',()=>png(header(),compressed,[chunk('texT',Buffer.from([1]))])],
    ['noncontiguous IDAT',()=>png(header(),compressed,[],[chunk('tEXt',Buffer.from([1])),chunk('IDAT',compressed)])],
    ['empty IDAT',()=>png(header(),Buffer.alloc(0))],
    ['too many chunks',()=>png(header(),compressed,Array.from({length:4096},()=>chunk('tEXt',Buffer.alloc(0))))],
  ] as const)('rejects %s without a decoder',async(_label,createPng)=>{
    const bad=createPng();expect(()=>parse(bad)).toThrow();
    await expect(prepareSelectedPng(file(bad),stop())).rejects.toThrow();
    expect(decode).not.toHaveBeenCalled();expect(create).not.toHaveBeenCalled();
  });
  it.each([
    ['short inflated stream',()=>deflateSync(Uint8Array.from([0,1,2,3]))],
    ['overlong inflated stream',()=>deflateSync(new Uint8Array(500_000))],
    ['invalid scanline filter',()=>deflateSync(Uint8Array.from([5,1,2,3,4]))],
    ['invalid zlib',()=>Buffer.from([1,2,3,4,5,6])],
    ['bad checksum',()=>{const data=Buffer.from(compressed);data[data.length-1]^=1;return data;}],
    ['extra zlib data',()=>Buffer.concat([compressed,Buffer.from([0,1,2])])],
    ['concatenated zlib',()=>Buffer.concat([compressed,compressed])],
  ] as const)('preflights real zlib and rejects %s before decoder',async(_label,createCompressed)=>{
    const bytes=png(header(),createCompressed());const parsed=parse(bytes);
    await expect(validateSelectedPngDeflate(parsed,stop())).rejects.toThrow();
    await expect(prepareSelectedPng(file(bytes),stop())).rejects.toThrow();
    expect(decode).not.toHaveBeenCalled();expect(create).not.toHaveBeenCalled();
  });
  it('uses bounded 4KiB, sequential backpressured writes to real deflate stream',async()=>{
    const native=DecompressionStream, writes:number[]=[];let inflight=0,maxInflight=0;
    vi.stubGlobal('DecompressionStream',class {
      readonly readable:ReadableStream<Uint8Array>; readonly writable:{getWriter:()=>unknown};
      constructor(format:CompressionFormat){
        const stream=new native(format),writer=stream.writable.getWriter();this.readable=stream.readable;
        this.writable={getWriter:()=>({get ready(){return writer.ready;},
          async write(bytes:Uint8Array<ArrayBuffer>){writes.push(bytes.byteLength);maxInflight=Math.max(maxInflight,++inflight);try{await writer.write(bytes);}finally{inflight--;}},
          close:()=>writer.close(),abort:()=>writer.abort(),releaseLock:()=>writer.releaseLock()})};
      }
    });
    const row=1+128*4,raw=new Uint8Array(row*64);for(let y=0;y<64;y++)raw[y*row]=y%5;
    const input=parse(png(header(128,64),deflateSync(raw,{level:0})));
    await validateSelectedPngDeflate(input,stop());
    expect(writes.length).toBeGreaterThan(4);expect(writes.every(n=>n>0&&n<=4096)).toBe(true);
    expect(writes.reduce((a,b)=>a+b,0)).toBe(input.compressed.length);expect(maxInflight).toBe(1);
  });
  it('refuses conflicting MIME, oversized file, unsupported host and aborted selection before decode',async()=>{
    const tooLarge=file(new Uint8Array(MAX_SELECTED_PNG_BYTES+1)),wrong=file(png(),'image/svg+xml');
    const read=vi.spyOn(tooLarge,'arrayBuffer');
    await expect(prepareSelectedPng(tooLarge,stop())).rejects.toThrow();expect(read).not.toHaveBeenCalled();
    await expect(prepareSelectedPng(wrong,stop())).rejects.toThrow();
    const aborted=new AbortController();aborted.abort();await expect(prepareSelectedPng(file(png()),aborted.signal)).rejects.toMatchObject({name:'AbortError'});
    vi.stubGlobal('DecompressionStream',undefined);expect(selectedPngReviewAvailable()).toBe(false);
    await expect(prepareSelectedPng(file(png()),stop())).rejects.toThrow('unavailable');expect(decode).not.toHaveBeenCalled();
  });
  it('decodes only the sanitized immutable PNG and clears raw bytes, then draws an opaque white local frame',async()=>{
    const source=png(header(),compressed,[chunk('tEXt',Buffer.from('PRIVATE_PNG_METADATA_FIXTURE'))]);
    const raw=buffer(source),chosen=file(source);
    Object.defineProperty(chosen,'name',{get(){throw Error('Filename must not be read');}});
    vi.spyOn(chosen,'arrayBuffer').mockResolvedValue(raw);
    decode.mockImplementation(async (minimal:Blob)=>{expect(allZero(raw)).toBe(true);expect(Buffer.from(await minimal.arrayBuffer())).toEqual(png());return {width:1,height:1,close};});
    const result=await prepareSelectedPng(chosen,stop());
    expect(result).toEqual({source:'selected-png',originalWidth:1,originalHeight:1,width:1,height:1,canvas});
    expect(canvas.getContext).toHaveBeenCalledWith('2d',{alpha:false});expect(context.fillStyle).toBe('#fff');
    expect(fill).toHaveBeenCalledWith(0,0,1,1);expect(draw).toHaveBeenCalledOnce();expect(close).toHaveBeenCalledOnce();
    expect(allZero(raw)).toBe(true);expect(decode).toHaveBeenCalledOnce();
  });
  it('retains the cancelled prepare lease until a late real file-read result is cleared',async()=>{
    const chosen=file(png()),raw=buffer(png()),deferred=held<ArrayBuffer>(),controller=new AbortController();
    const read=vi.spyOn(chosen,'arrayBuffer').mockReturnValue(deferred.promise);
    const preparing=prepareSelectedPng(chosen,controller.signal);await vi.waitFor(()=>expect(read).toHaveBeenCalledOnce());
    controller.abort();await expect(preparing).rejects.toMatchObject({name:'AbortError'});
    await expect(prepareSelectedPng(file(png()),stop())).rejects.toThrow('previous local file preparation');
    deferred.resolve(raw);await vi.waitFor(()=>expect(allZero(raw)).toBe(true));
    expect(decode).not.toHaveBeenCalled();await expect(prepareSelectedPng(file(png()),stop())).resolves.toMatchObject({source:'selected-png'});
  });
  it('rechecks global lease after observed metadata getters and refuses reentrant second preparation',async()=>{
    const first=file(png()),second=file(png()),deferred=held<ArrayBuffer>();
    vi.spyOn(second,'arrayBuffer').mockReturnValue(deferred.promise);
    let inner:ReturnType<typeof prepareSelectedPng>|undefined;
    Object.defineProperty(first,'type',{get(){inner=prepareSelectedPng(second,stop());return 'image/png';}});
    const firstRead=vi.spyOn(first,'arrayBuffer');
    await expect(prepareSelectedPng(first,stop())).rejects.toThrow('previous local file preparation');expect(firstRead).not.toHaveBeenCalled();
    deferred.resolve(buffer(png()));await expect(inner).resolves.toMatchObject({source:'selected-png'});expect(decode).toHaveBeenCalledOnce();
  });
  it('closes a late bitmap after abort and never publishes mismatched or stale pixels',async()=>{
    const deferred=held<{width:number;height:number;close:typeof close}>(),controller=new AbortController();
    decode.mockReturnValueOnce(deferred.promise);
    const preparing=prepareSelectedPng(file(png()),controller.signal);await vi.waitFor(()=>expect(decode).toHaveBeenCalledOnce());
    controller.abort();await expect(preparing).rejects.toMatchObject({name:'AbortError'});
    await expect(prepareSelectedPng(file(png()),stop())).rejects.toThrow('previous local file preparation');
    deferred.resolve({width:1,height:1,close});await vi.waitFor(()=>expect(close).toHaveBeenCalledOnce());expect(create).not.toHaveBeenCalled();
    decode.mockResolvedValueOnce({width:2,height:1,close});
    await expect(prepareSelectedPng(file(png()),stop())).rejects.toThrow();expect(close).toHaveBeenCalledTimes(2);expect(create).not.toHaveBeenCalled();
  });
  it('retires an image even if cancellation occurs during bitmap cleanup before handoff',async()=>{
    const controller=new AbortController();close.mockImplementationOnce(()=>controller.abort());
    await expect(prepareSelectedPng(file(png()),controller.signal)).rejects.toMatchObject({name:'AbortError'});
    await vi.waitFor(()=>expect([canvas.width,canvas.height]).toEqual([0,0]));expect(close).toHaveBeenCalledOnce();
    await expect(prepareSelectedPng(file(png()),stop())).resolves.toMatchObject({source:'selected-png'});
  });
});
