import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  canonicalManualBrowserAddress, packagedBrowserOpenerAvailable,
  requestSystemBrowserOpen, systemBrowserAvailable, INVALID_MANUAL_ADDRESS
} from '../../src/lib/manualBrowser';
import {
  referenceHeader,referenceFileName,referenceSourceLabel,prepareLocalReference,
  MAX_REFERENCE_FILE_BYTES,MAX_REFERENCE_TOTAL_PIXELS
} from '../../src/components/Browser/localReferenceImage';

const invoke=vi.hoisted(()=>vi.fn(async()=>undefined));
vi.mock('@tauri-apps/api/core',()=>({invoke}));

describe('manual external browser address (no network or real OS open)',()=>{
  afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();invoke.mockClear();});
  it.each(['https://example.test/','http://localhost:8080/a?q=1#top','https://example.test/a%20b','https://[::1]:8443/'])('accepts explicit credential-free HTTP(S): %s',address=>{
    expect(canonicalManualBrowserAddress(address)).toBe(address);
  });
  it.each([
    '', 'example.test','/tmp/demo','C:\\Users\\file.txt','file:///etc/passwd',
    'javascript:alert(1)','data:text/html,x','ftp://example.test','mailto:a@example.test',
    'https:example.test','https:///example.test','https://','https://@example.test','https://u:p@example.test',
    ' https://example.test','https://example.test/a b','https://example.test/\n','https://example.test/\u202efoo',
    'https://example.test\\other.test','https://example.test:99999','https://example.test/'+'x'.repeat(2048),
  ])('blocks malformed, nonweb or credential-bearing value: %s',address=>{
    expect(()=>canonicalManualBrowserAddress(address)).toThrow(INVALID_MANUAL_ADDRESS);
  });
  it('only packaged internal origins with native invoke are eligible for the UI button',()=>{
    expect(packagedBrowserOpenerAvailable('tauri://localhost/',true)).toBe(true);
    expect(packagedBrowserOpenerAvailable('https://tauri.localhost/',true)).toBe(true);
    for(const href of ['http://127.0.0.1:1420/','http://localhost:3000','https://example.test/','https://u@tauri.localhost','https://tauri.localhost:8443'])
      expect(packagedBrowserOpenerAvailable(href,true)).toBe(false);
    expect(packagedBrowserOpenerAvailable('tauri://localhost/',false)).toBe(false);
  });
  it('browser preview refuses without calling an adapter, window.open or the native command',async()=>{
    const open=vi.fn();
    vi.stubGlobal('window',{location:{href:'http://localhost:3000'},open});
    expect(systemBrowserAvailable()).toBe(false);
    await expect(requestSystemBrowserOpen('https://example.test/')).rejects.toThrow('packaged Manus');
    expect(open).not.toHaveBeenCalled();expect(invoke).not.toHaveBeenCalled();
  });
  it('explicit local-app request invokes only the canonical fixed command, with a synthetic bridge',async()=>{
    vi.stubGlobal('window',{location:{href:'tauri://localhost/'},__TAURI_INTERNALS__:{invoke:()=>{}}});
    expect(systemBrowserAvailable()).toBe(true);expect(invoke).not.toHaveBeenCalled();
    await requestSystemBrowserOpen('HTTPS://example.test');
    expect(invoke).toHaveBeenCalledExactlyOnceWith('open_external_url',{url:'https://example.test/'});
    invoke.mockClear();
    await expect(requestSystemBrowserOpen('file:///etc/passwd')).rejects.toThrow(INVALID_MANUAL_ADDRESS);
    const stop=new AbortController();stop.abort();
    await expect(requestSystemBrowserOpen('https://example.test/',stop.signal)).rejects.toMatchObject({name:'AbortError'});
    expect(invoke).not.toHaveBeenCalled();
  });
  it('does not report raw native error details or a false successful request',async()=>{
    vi.stubGlobal('window',{location:{href:'tauri://localhost/'},__TAURI_INTERNALS__:{invoke:()=>{}}});
    invoke.mockRejectedValueOnce(Error('PRIVATE_PATH_OR_TOKEN'));
    await expect(requestSystemBrowserOpen('https://example.test/')).rejects.toThrow('The system browser request could not be completed.');
  });
});

// Headers for parser unit fixtures only; CRC and full decoding belong to the
// actual browser. Never use these synthetic truncated payloads as real images.
function png(width:number,height:number,additional:string[]=[]):Uint8Array{
  const segments:Uint8Array[]=[];
  const chunk=(type:string,body:Uint8Array)=>{
    const result=new Uint8Array(body.length+12),view=new DataView(result.buffer);
    view.setUint32(0,body.length);result.set([...type].map(c=>c.charCodeAt(0)),4);result.set(body,8);
    return result;
  };
  const header=new Uint8Array(13),view=new DataView(header.buffer);
  view.setUint32(0,width);view.setUint32(4,height);header[8]=8;header[9]=2;
  segments.push(new Uint8Array([0x89,0x50,0x4e,0x47,0xd,0xa,0x1a,0xa]),chunk('IHDR',header));
  for(const type of additional)segments.push(chunk(type,new Uint8Array([0])));
  segments.push(chunk('IDAT',new Uint8Array([0])),chunk('IEND',new Uint8Array()));
  return new Uint8Array(segments.flatMap(s=>[...s]));
}
function jpeg(width:number,height:number,marker=0xc0):Uint8Array{
  const bytes=new Uint8Array([0xff,0xd8,0xff,marker,0x00,0x0b,0x08,0,0,0,0,1,1,0x11,0,0xff,0xd9]);
  const view=new DataView(bytes.buffer);
  view.setUint16(7,height);view.setUint16(9,width);
  return bytes;
}

describe('bounded static user-selected image references',()=>{
  afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();});
  it('checks valid header geometry and MIME before decode',()=>{
    expect(referenceHeader(png(1920,1080),'image/png')).toEqual({width:1920,height:1080,mime:'image/png'});
    expect(referenceHeader(jpeg(800,600),'image/jpeg')).toEqual({width:800,height:600,mime:'image/jpeg'});
    expect(referenceHeader(jpeg(1280,720,0xc2),'')).toEqual({width:1280,height:720,mime:'image/jpeg'});
    expect(referenceHeader(png(3840,2160),'application/octet-stream')).toMatchObject({width:3840,height:2160});
  });
  it.each([
    ()=>png(0,100),()=>png(4097,100),()=>png(4096,4096),()=>jpeg(65535,1),
    ()=>png(100,100).slice(0,20),()=>jpeg(100,100).slice(0,8),
    ()=>new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>'),
    ()=>new Uint8Array([...png(10,10),1,2,3]),()=>new Uint8Array(MAX_REFERENCE_FILE_BYTES+1),
  ])('rejects malformed, excessive or nonraster reference before allocation to display',make=>{
    expect(()=>referenceHeader(make())).toThrow();
  });
  it('rejects animation, conflicting MIME and remaining budget exhaustion',()=>{
    expect(()=>referenceHeader(png(10,10,['acTL']))).toThrow('Animated PNG');
    expect(()=>referenceHeader(png(1,1,Array.from({length:4100},()=>'tEXt')))).toThrow('valid PNG or JPEG');
    expect(()=>referenceHeader(png(10,10),'image/svg+xml')).toThrow('valid PNG or JPEG');
    expect(()=>referenceHeader(jpeg(100,100),'image/png')).toThrow('valid PNG or JPEG');
    expect(()=>referenceHeader(png(100,100),'image/png',9999)).toThrow('memory limit');
  });
  it('treats address-like source labels as literal text and excludes ambiguous controls',()=>{
    expect(referenceSourceLabel('https://example.test/')).toBe('https://example.test/');
    expect(referenceSourceLabel('Local browser screenshot')).toBe('Local browser screenshot');
    expect(()=>referenceSourceLabel('bad\u202elabel')).toThrow('source label');
    expect(()=>referenceSourceLabel('')).toThrow('source label');
    expect(referenceFileName('a\u202eb.png')).toBe('a b.png');
  });
  it('refuses oversized, invalid and aborted selected files before creating any object URL',async()=>{
    const create=vi.spyOn(URL,'createObjectURL');
    const budget={bytes:MAX_REFERENCE_FILE_BYTES,pixels:MAX_REFERENCE_TOTAL_PIXELS};
    const signal=new AbortController().signal;
    await expect(prepareLocalReference(new File(['<svg/>'],'fake.png',{type:'image/png'}),budget,signal)).rejects.toThrow('valid PNG or JPEG');
    await expect(prepareLocalReference(new File([new Uint8Array(MAX_REFERENCE_FILE_BYTES+1)],'large.png',{type:'image/png'}),budget,signal)).rejects.toThrow('4 MiB');
    const stop=new AbortController();stop.abort();
    await expect(prepareLocalReference(new File([png(1,1)],'fixture.png',{type:'image/png'}),budget,stop.signal)).rejects.toMatchObject({name:'AbortError'});
    expect(create).not.toHaveBeenCalled();
  });
  it('creates only a bounded local image blob, then hands verified decoded geometry to the panel',async()=>{
    const create=vi.spyOn(URL,'createObjectURL').mockReturnValue('blob:synthetic-reference');
    const revoke=vi.spyOn(URL,'revokeObjectURL').mockImplementation(()=>{});
    class ImageFixture {
      naturalWidth=2;naturalHeight=3;
      onload:(()=>void)|null=null;onerror:(()=>void)|null=null;
      set src(value:string){expect(value).toBe('blob:synthetic-reference');queueMicrotask(()=>this.onload?.());}
      removeAttribute(){}
    }
    vi.stubGlobal('Image',ImageFixture);
    const bytes=png(2,3);
    const reference=await prepareLocalReference(new File([bytes],'fixture.png',{type:'image/png'}),
      {bytes:MAX_REFERENCE_FILE_BYTES,pixels:MAX_REFERENCE_TOTAL_PIXELS},new AbortController().signal);
    expect(reference).toEqual({fileName:'fixture.png',width:2,height:3,mime:'image/png',bytes:bytes.length,previewUrl:'blob:synthetic-reference'});
    expect(create).toHaveBeenCalledOnce();
    const blob=create.mock.calls[0][0] as Blob;
    expect(blob.type).toBe('image/png');expect(blob.size).toBe(bytes.length);
    // Ownership is handed to the panel only on success, not revoked early.
    expect(revoke).not.toHaveBeenCalled();
  });
  it.each(['decoder-error','dimension-mismatch','cancel'] as const)('releases the exact temporary blob on %s',async(mode)=>{
    const create=vi.spyOn(URL,'createObjectURL').mockReturnValue('blob:synthetic-failure');
    const revoke=vi.spyOn(URL,'revokeObjectURL').mockImplementation(()=>{});
    const controller=new AbortController();
    class ImageFixture {
      naturalWidth=99;naturalHeight=99;
      onload:(()=>void)|null=null;onerror:(()=>void)|null=null;
      set src(value:string){
        expect(value).toBe('blob:synthetic-failure');
        queueMicrotask(()=>mode==='cancel'?controller.abort():mode==='decoder-error'?this.onerror?.():this.onload?.());
      }
      removeAttribute(){}
    }
    vi.stubGlobal('Image',ImageFixture);
    await expect(prepareLocalReference(new File([png(2,3)],'fixture.png',{type:'image/png'}),
      {bytes:MAX_REFERENCE_FILE_BYTES,pixels:MAX_REFERENCE_TOTAL_PIXELS},controller.signal)).rejects.toThrow();
    expect(create).toHaveBeenCalledOnce();expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:synthetic-failure');
  });
});
