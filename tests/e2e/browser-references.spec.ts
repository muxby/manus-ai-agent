import { expect,test,type Page } from '@playwright/test';
import { deflateSync } from 'node:zlib';

test.setTimeout(60_000);

// Small synthetic valid static PNGs; no user files, screenshots, or sites.
function crc32(bytes:Buffer):number{
  let crc=0xffffffff;
  for(const byte of bytes){
    crc^=byte;
    for(let bit=0;bit<8;bit++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);
  }
  return (crc^0xffffffff)>>>0;
}
function png(width:number,height:number,color:[number,number,number]):Buffer{
  const signature=Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]);
  const chunk=(type:string,data:Buffer)=>{
    const body=Buffer.concat([Buffer.from(type,'ascii'),data]);
    const length=Buffer.alloc(4),checksum=Buffer.alloc(4);
    length.writeUInt32BE(data.length);checksum.writeUInt32BE(crc32(body));
    return Buffer.concat([length,body,checksum]);
  };
  const header=Buffer.alloc(13);header.writeUInt32BE(width,0);header.writeUInt32BE(height,4);header[8]=8;header[9]=2;
  const row=Buffer.concat([Buffer.from([0]),...Array.from({length:width},()=>Buffer.from(color))]);
  return Buffer.concat([signature,chunk('IHDR',header),chunk('IDAT',deflateSync(Buffer.concat(Array.from({length:height},()=>row)))),chunk('IEND',Buffer.alloc(0))]);
}

async function setup(page:Page){
  const app=process.env.MANUS_TEST_BASE_URL||'http://localhost:3000';
  const outside:string[]=[];
  await page.route('**/*',route=>{
    if(new URL(route.request().url()).origin===new URL(app).origin)return route.continue();
    outside.push(route.request().url());return route.abort();
  });
  await page.addInitScript(()=>{
    localStorage.setItem('ai-agent-settings',JSON.stringify({version:0,state:{onboarding_complete:true,shownTips:[]}}));
    localStorage.setItem('manus-agent-store',JSON.stringify({version:0,state:{currentSessionId:'one',sessions:[
      {id:'one',title:'Reference session',timestamp:Date.now(),status:'idle'},
      {id:'two',title:'Other fixture session',timestamp:Date.now(),status:'idle'}
    ]}}));
    const made:string[]=[],revoked:string[]=[];
    const create=URL.createObjectURL.bind(URL),revoke=URL.revokeObjectURL.bind(URL);
    URL.createObjectURL=(object)=>{
      const url=create(object);
      if(object instanceof Blob && ['image/png','image/jpeg'].includes(object.type))made.push(url);
      return url;
    };
    URL.revokeObjectURL=(url)=>{if(made.includes(url))revoked.push(url);revoke(url);};
    Object.defineProperty(window,'referenceFixtureUrls',{value:{made,revoked}});
  });
  await page.goto(app);
  await page.getByRole('button',{name:'Browser',exact:true}).click();
  const panel=page.getByRole('region',{name:'Browser references'});
  await expect(panel.getByRole('heading',{name:'Browser references',exact:true})).toBeVisible();
  return {panel,outside, urls:()=>page.evaluate(()=> (window as unknown as {referenceFixtureUrls:{made:string[];revoked:string[]}}).referenceFixtureUrls)};
}

test('manual address is unavailable in browser preview and does not open or load a page',async({page})=>{
  const {panel,outside}=await setup(page);
  await expect(panel.getByText(/Live in-app browsing and agent browser control are unavailable/)).toBeVisible();
  await expect(panel.getByText('System browser opening is unavailable in this preview.',{exact:true})).toBeVisible();
  await expect(panel.locator('iframe')).toHaveCount(0);
  const address=panel.getByLabel('Web address (system browser)',{exact:true});
  const opener=panel.getByRole('button',{name:'Open system browser'});
  await address.fill('https://outside.invalid/reference');await expect(opener).toBeDisabled();await address.press('Enter');
  await address.fill('file:///private/test');await expect(opener).toBeDisabled();
  await expect(panel.getByRole('alert')).toContainText('complete HTTP(S) address');
  await expect(panel.getByText('No image selected.',{exact:true})).toBeVisible();
  expect(outside).toEqual([]);
  expect(page.context().pages()).toHaveLength(1);
});

test('actual selected raster history steps backward/forward, labels are inert, and local blobs are released',async({page})=>{
  const {panel,outside,urls}=await setup(page);
  const file=panel.getByLabel('Select browser reference image',{exact:true});
  const preview=panel.getByRole('img',{name:'Selected local browser reference',exact:true});
  const prev=panel.getByRole('button',{name:'Previous reference'});
  const next=panel.getByRole('button',{name:'Next reference'});
  const label=panel.getByLabel('Image source label (not opened)',{exact:true});
  await expect(prev).toBeDisabled();await expect(next).toBeDisabled();
  await file.setInputFiles({name:'first.png',mimeType:'image/png',buffer:png(2,3,[250,60,80])});
  await expect(preview).toBeVisible();
  await expect.poll(()=>preview.evaluate((el:HTMLImageElement)=>[el.naturalWidth,el.naturalHeight])).toEqual([2,3]);
  await expect(label).toHaveValue('first.png');
  await label.fill('https://reference.invalid/source');await panel.getByRole('button',{name:'Set label',exact:true}).click();
  await expect(panel.getByRole('button',{name:'View reference https://reference.invalid/source',exact:true})).toHaveAttribute('aria-pressed','true');
  await file.setInputFiles({name:'second.png',mimeType:'image/png',buffer:png(4,5,[40,130,210])});
  await expect.poll(()=>preview.evaluate((el:HTMLImageElement)=>[el.naturalWidth,el.naturalHeight])).toEqual([4,5]);
  await expect(prev).toBeEnabled();await expect(next).toBeDisabled();
  await prev.click();await expect(label).toHaveValue('https://reference.invalid/source');
  await expect.poll(()=>preview.evaluate((el:HTMLImageElement)=>el.naturalWidth)).toBe(2);
  await expect(prev).toBeDisabled();await expect(next).toBeEnabled();
  await next.click();await expect(label).toHaveValue('second.png');
  await panel.getByRole('button',{name:'View reference https://reference.invalid/source',exact:true}).click();
  await panel.getByRole('button',{name:'Remove selected',exact:true}).click();
  await expect(panel.getByText('1 / 4 local references',{exact:true})).toBeVisible();
  await expect(label).toHaveValue('second.png');
  await panel.getByRole('button',{name:'Clear review',exact:true}).click();
  await expect(panel.getByText('No image selected.',{exact:true})).toBeVisible();
  await expect.poll(async()=>{const events=await urls();return [...events.revoked].sort();}).toEqual((await urls()).made.sort());
  const events=await urls();
  expect(events.made).toHaveLength(2);
  const stored=await page.evaluate(()=>Object.values(localStorage).join('\n'));
  expect(stored).not.toContain('reference.invalid/source');
  for(const blob of events.made)expect(stored).not.toContain(blob);
  expect(outside).toEqual([]);
});

test('invalid files fail before a blob is made and changing session or tab clears reference scope',async({page})=>{
  const {panel,outside,urls}=await setup(page);
  const file=panel.getByLabel('Select browser reference image',{exact:true});
  await file.setInputFiles({name:'disguised.png',mimeType:'image/png',buffer:Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')});
  await expect(panel.getByRole('alert')).toContainText('valid PNG or JPEG');
  expect((await urls()).made).toEqual([]);
  await file.setInputFiles({name:'before-session.png',mimeType:'image/png',buffer:png(3,2,[15,45,70])});
  await expect(panel.getByRole('img',{name:'Selected local browser reference',exact:true})).toBeVisible();
  const other=page.getByTitle('Session options',{exact:true}).locator('..').filter({has:page.getByText('Other fixture session',{exact:true})});
  await other.getByText('Other fixture session',{exact:true}).click();
  await expect(panel.getByText('No image selected.',{exact:true})).toBeVisible();
  await expect.poll(async()=> (await urls()).revoked.length).toBe(1);
  await panel.getByLabel('Select browser reference image',{exact:true}).setInputFiles({name:'before-tab.png',mimeType:'image/png',buffer:png(2,2,[10,20,30])});
  await expect(panel.getByRole('img',{name:'Selected local browser reference',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Logs',exact:true}).click();
  await expect(panel).toHaveCount(0);
  await expect.poll(async()=> (await urls()).revoked.length).toBe(2);
  await page.getByRole('button',{name:'Browser',exact:true}).click();
  await expect(panel.getByText('No image selected.',{exact:true})).toBeVisible();
  expect(outside).toEqual([]);
});

test('leaving the workspace for Settings releases references and rejects a late preparation after return',async({page})=>{
  const {panel,outside,urls}=await setup(page);
  const preview=panel.getByRole('img',{name:'Selected local browser reference',exact:true});
  const file=panel.getByLabel('Select browser reference image',{exact:true});
  const address=panel.getByLabel('Web address (system browser)',{exact:true});
  const label=panel.getByLabel('Image source label (not opened)',{exact:true});
  await file.setInputFiles({name:'before-settings.png',mimeType:'image/png',buffer:png(2,3,[6,14,22])});
  await expect(preview).toBeVisible();await expect.poll(async()=> (await urls()).made.length).toBe(1);
  await address.fill('https://not-opened.invalid/draft');
  await label.fill('Synthetic retained reference label');await panel.getByRole('button',{name:'Set label',exact:true}).click();
  await expect(panel.getByRole('button',{name:'View reference Synthetic retained reference label',exact:true})).toBeVisible();
  // Defer ONLY this disposable synthetic file read. No actual user file,
  // screenshot, native picker, remote site or system browser is involved.
  await page.evaluate(()=>{
    const original=File.prototype.arrayBuffer;
    const fixture:{started:boolean;released:boolean;release?:()=>Promise<void>}={started:false,released:false};
    Object.defineProperty(window,'lateReferenceFixture',{value:fixture});
    Object.defineProperty(File.prototype,'arrayBuffer',{configurable:true,value:function(this:File){
      if(this.name!=='late-reference.png')return original.call(this);
      fixture.started=true;
      return new Promise<ArrayBuffer>((resolve,reject)=>{fixture.release=async()=>{
        try {resolve(await original.call(this));}catch(e){reject(e);}finally{fixture.released=true;}
      };});
    }});
  });
  try{
    await file.setInputFiles({name:'late-reference.png',mimeType:'image/png',buffer:png(3,4,[33,44,55])});
    await expect(panel.getByRole('button',{name:'Preparing…',exact:true})).toBeDisabled();
    await expect.poll(()=>page.evaluate(()=>Boolean((window as any).lateReferenceFixture.started))).toBe(true);
    const initial=(await urls()).made[0];
    await page.getByRole('button',{name:'Application settings',exact:true}).click();
    await expect(page.getByRole('heading',{name:'Settings',exact:true})).toBeVisible();
    await expect.poll(async()=> (await urls()).revoked).toEqual([initial]);
    await page.getByRole('button',{name:'Back to workspace',exact:true}).click();
    await expect(panel.getByText('No image selected.',{exact:true})).toBeVisible();
    await expect(panel.getByText('0 / 4 local references',{exact:true})).toBeVisible();
    await expect(address).toHaveValue('');await expect(label).toHaveValue('');
    await expect(panel.getByText('Synthetic retained reference label',{exact:false})).toHaveCount(0);
    await page.evaluate(async()=>{
      await (window as any).lateReferenceFixture.release();
      // Yield rendering turns after the deferred completion so the stale
      // continuation has had a chance to run before the no-resurrection checks.
      await new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())));
    });
    await expect(panel.getByText('No image selected.',{exact:true})).toBeVisible();
    await expect(panel.getByRole('button',{name:'View reference late-reference.png',exact:true})).toHaveCount(0);
    expect((await urls()).made).toEqual([initial]);expect((await urls()).revoked).toEqual([initial]);
    await panel.getByLabel('Select browser reference image',{exact:true}).setInputFiles({name:'new-review.png',mimeType:'image/png',buffer:png(4,2,[90,20,10])});
    await expect(panel.getByRole('button',{name:'View reference new-review.png',exact:true})).toBeVisible();
    await expect(panel.getByText('1 / 4 local references',{exact:true})).toBeVisible();
    expect((await urls()).made).toHaveLength(2);expect(outside).toEqual([]);
  }finally{
    await page.evaluate(async()=>{const fixture=(window as any).lateReferenceFixture;if(fixture?.release&&!fixture.released)await fixture.release();});
  }
});

const draftKey=(id:string)=>'manus-composer-draft-v2:session:'+encodeURIComponent(id);
async function referenceTextPng(page:Page){
  const encoded=await page.evaluate(()=>{
    const canvas=document.createElement('canvas');canvas.width=320;canvas.height=180;
    const ctx=canvas.getContext('2d')!;ctx.fillStyle='#fff';ctx.fillRect(0,0,320,180);
    ctx.fillStyle='#000';ctx.font='bold 31px Arial';ctx.fillText('MANUS TEST 4271',24,102);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  return Buffer.from(encoded,'base64');
}
async function referenceSelectPrefix(page:Page,field:ReturnType<Page['getByLabel']>,length=5){
  // Read-only controls use a real pointer drag, not a scripted value/selection.
  await field.scrollIntoViewIfNeeded();
  const points=async()=>field.evaluate((el,length)=>{
    const input=el as HTMLTextAreaElement,r=input.getBoundingClientRect(),style=getComputedStyle(input);
    const n=(v:string)=>parseFloat(v)||0;
    const ctx=document.createElement('canvas').getContext('2d')!;
    ctx.font=[style.fontStyle,style.fontWeight,style.fontSize,style.fontFamily].join(' ');
    const space=n(style.letterSpacing),width=(v:string)=>ctx.measureText(v).width+space*v.length;
    const left=r.left+n(style.borderLeftWidth)+n(style.paddingLeft),
      y=r.top+n(style.borderTopWidth)+n(style.paddingTop)+n(style.lineHeight)/2;
    const x0=left+1,x1=left+width(input.value.slice(0,length)),end=left+width(input.value)+5;
    if(![x0,x1,end].every(x=>document.elementFromPoint(x,y)===input)||!input.readOnly)throw Error('Fixture OCR selection is not visible');
    return {x0,x1,end,y};
  },length);
  const p=await points();await page.mouse.click(p.end,p.y);
  const q=await points();await page.mouse.move(q.x0,q.y);await page.mouse.down();
  await page.mouse.move(q.x1,q.y,{steps:10});await page.mouse.up();
  await expect.poll(()=>field.evaluate(el=>[(el as HTMLTextAreaElement).selectionStart,(el as HTMLTextAreaElement).selectionEnd])).toEqual([0,length]);
}
async function readDrafts(page:Page){return page.evaluate(keys=>keys.map(k=>localStorage.getItem(k)),[draftKey('one'),draftKey('two')]);}
async function recordedStores(page:Page){return page.evaluate(()=>Object.fromEntries(Object.keys(localStorage)
  .filter(k=>/transcript-store|task-queue-store/.test(k)).map(k=>[k,localStorage.getItem(k)])));}
function referenceNetwork(page:Page){
  const bad:string[]=[],assets:string[]=[];
  const origin=new URL(process.env.MANUS_TEST_BASE_URL||'http://localhost:3000').origin;
  page.context().on('request',request=>{
    const url=new URL(request.url());
    if(url.protocol.startsWith('http')&&(url.origin!==origin||!['GET','HEAD'].includes(request.method())||/^\/api(?:\/|$)/.test(url.pathname)))
      bad.push(request.method()+' '+url.origin+url.pathname);
    if(/windowOcrWorker|traineddata|tesseract-core|worker\.min/.test(url.pathname))assets.push(url.pathname);
  });
  return {bad,assets};
}
test('selected local browser reference uses real local OCR and only the explicitly reviewed excerpt enters the current draft',async({page})=>{
  await page.setViewportSize({width:1600,height:1000});
  await page.addInitScript(keys=>{localStorage.setItem(keys[0],'A existing  \n');localStorage.setItem(keys[1],'B untouched');},[draftKey('one'),draftKey('two')]);
  const {panel,outside}=await setup(page),network=referenceNetwork(page);
  const before=await recordedStores(page);
  await panel.getByLabel('Select browser reference image').setInputFiles({
    name:'REFERENCE-NAME-CANARY.png',mimeType:'image/png',buffer:await referenceTextPng(page),
  });
  const img=panel.getByRole('img',{name:'Selected local browser reference',exact:true});
  await expect.poll(()=>img.evaluate((el:HTMLImageElement)=>el.complete&&el.naturalWidth===320)).toBe(true);
  const start=panel.getByRole('button',{name:'Read reference text locally'});
  const region=panel.getByRole('region',{name:'Selected browser reference text'});
  const recognized=region.getByLabel('Recognized browser reference text');
  const prepare=region.getByRole('button',{name:'Review selected reference text for draft'});
  const confirm=region.getByRole('button',{name:'Add reviewed reference text to current draft'});
  await start.evaluate(el=>(el as HTMLButtonElement).click());expect(network.assets).toEqual([]);
  await start.click();await expect(recognized).toHaveValue('MANUS TEST 4271',{timeout:22_000});
  expect(network.assets.some(path=>path.includes('traineddata'))).toBe(true);
  await expect(recognized).not.toBeEditable();await expect(prepare).toBeDisabled();
  await expect(confirm).toHaveCount(0);expect(await readDrafts(page)).toEqual(['A existing  \n','B untouched']);
  await referenceSelectPrefix(page,recognized);
  await expect(prepare).toBeEnabled();await prepare.evaluate(el=>(el as HTMLButtonElement).click());await expect(confirm).toHaveCount(0);
  await prepare.click();await expect(region.getByLabel('Exact reference text for draft')).toHaveText('MANUS');
  await confirm.evaluate(el=>(el as HTMLButtonElement).click());expect(await readDrafts(page)).toEqual(['A existing  \n','B untouched']);
  await confirm.click();await expect(region.getByRole('status')).toContainText('Reviewed reference text added');
  await expect(confirm).toHaveCount(0);expect(await readDrafts(page)).toEqual(['A existing  \n\n\nMANUS','B untouched']);
  await expect(page.getByPlaceholder('Describe your next objective...')).toHaveValue('A existing  \n\n\nMANUS');
  expect(await recordedStores(page)).toEqual(before);
  expect(outside).toEqual([]);expect(network.bad).toEqual([]);
});

test('reference OCR cancellation and selected-item ABA retire worker and stale results; newer draft is not overwritten',async({page})=>{
  test.setTimeout(90_000);
  await page.setViewportSize({width:1600,height:1000});
  await page.addInitScript(keys=>{
    localStorage.setItem(keys[0],'original');localStorage.setItem(keys[1],'other');
    const Native=window.Worker;
    type Trace={started:number;terminated:number;deliver:Array<(text:string)=>void>;dimensions:Array<[number,number,number]>};
    const trace:Trace={started:0,terminated:0,deliver:[],dimensions:[]};
    Object.defineProperty(window,'referenceOcrFixture',{value:trace});
    window.Worker=class extends Native{
      private ocr=false;
      constructor(url:string|URL,options?:WorkerOptions){super(url,options);this.ocr=String(url).includes('windowOcrWorker');}
      override postMessage(data:any,transfer?:any){
        if(!this.ocr){super.postMessage(data,transfer);return;}
        trace.started++;trace.deliver.push(text=>this.dispatchEvent(new MessageEvent('message',{data:{text,truncated:false}})));
        void createImageBitmap(data.image).then(bitmap=>{
          const c=document.createElement('canvas');c.width=bitmap.width;c.height=bitmap.height;
          const ctx=c.getContext('2d')!;ctx.drawImage(bitmap,0,0);trace.dimensions.push([c.width,c.height,ctx.getImageData(0,0,1,1).data[3]]);bitmap.close();
        });
      }
      override terminate(){if(this.ocr)trace.terminated++;super.terminate();}
    };
  },[draftKey('one'),draftKey('two')]);
  const {panel,outside}=await setup(page),network=referenceNetwork(page),before=await recordedStores(page);
  const file=panel.getByLabel('Select browser reference image');
  await file.setInputFiles({name:'first.png',mimeType:'image/png',buffer:png(1200,800,[45,61,90])});
  await expect(panel.getByRole('button',{name:'View reference first.png',exact:true})).toBeVisible();
  await file.setInputFiles({name:'second.png',mimeType:'image/png',buffer:png(4,2,[15,51,80])});
  await panel.getByRole('button',{name:'View reference first.png',exact:true}).click();
  // Wait for the actual currently selected image, not just its history row.
  const img=panel.getByRole('img',{name:'Selected local browser reference',exact:true});
  const ready=async(width:number)=>expect.poll(()=>img.evaluate((el:HTMLImageElement,expectedWidth:number)=>el.complete&&el.naturalWidth===expectedWidth,width)).toBe(true);
  await ready(1200);
  const region=panel.getByRole('region',{name:'Selected browser reference text'});
  const read=region.getByRole('button',{name:'Read reference text locally'});
  const recognized=region.getByLabel('Recognized browser reference text');
  const counts=()=>page.evaluate(()=>{const t=(window as any).referenceOcrFixture;return [t.started,t.terminated];});
  await read.click();await expect.poll(counts).toEqual([1,0]);
  await expect.poll(()=>page.evaluate(()=>(window as any).referenceOcrFixture.dimensions)).toEqual([[960,640,255]]);
  await region.getByRole('button',{name:'Cancel reference reading'}).click();await expect.poll(counts).toEqual([1,1]);
  await read.click();await expect.poll(counts).toEqual([2,1]);
  await panel.getByRole('button',{name:'View reference second.png',exact:true}).click();await ready(4);
  await panel.getByRole('button',{name:'View reference first.png',exact:true}).click();await ready(1200);
  await expect.poll(counts).toEqual([2,2]);
  await page.evaluate(()=>{const trace=(window as any).referenceOcrFixture;trace.deliver[0]('UNOWNED ONE');trace.deliver[1]('UNOWNED TWO');});
  await expect(recognized).toHaveCount(0);
  await read.click();await expect.poll(counts).toEqual([3,2]);
  await page.evaluate(()=>(window as any).referenceOcrFixture.deliver[2]('MANUS TEST 4271'));
  await expect(recognized).toHaveValue('MANUS TEST 4271');
  await referenceSelectPrefix(page,recognized);
  const prepare=region.getByRole('button',{name:'Review selected reference text for draft'});
  const confirm=region.getByRole('button',{name:'Add reviewed reference text to current draft'});
  const excerpt=region.getByLabel('Exact reference text for draft');
  await prepare.click();await expect(excerpt).toHaveText('MANUS');
  await excerpt.evaluate(el=>{el.textContent='ALTERED PREVIEW';});
  await confirm.click();await expect(region.getByRole('status')).toContainText('selected or reviewed text changed');
  expect(await readDrafts(page)).toEqual(['original','other']);
  await referenceSelectPrefix(page,recognized);await prepare.click();await expect(excerpt).toHaveText('MANUS');
  // A reentrant raw saved-draft read changes the actual range after the
  // user clicked Confirm. The CAS must refuse that now-stale former excerpt.
  await confirm.evaluate((button,key)=>{
    const input=button.closest('section')?.querySelector('textarea');
    if(!(input instanceof HTMLTextAreaElement))throw Error('Missing exact test input');
    const original=Storage.prototype.getItem;
    let armed=false;
    Object.defineProperty(window,'referenceRangeProbe',{value:{retired:false}});
    button.addEventListener('click',event=>{armed=event.isTrusted&&event.target===button&&button.isConnected;},{capture:true,once:true});
    Storage.prototype.getItem=function(k:string){
      const value=original.call(this,k);
      if(armed&&k===key){
        Storage.prototype.getItem=original;input.setSelectionRange(0,3);
        (window as any).referenceRangeProbe.retired=input.selectionEnd===3;
      }
      return value;
    };
  },draftKey('one'));
  await confirm.click();await expect(confirm).toHaveCount(0);
  expect(await page.evaluate(()=>(window as any).referenceRangeProbe.retired)).toBe(true);
  expect(await readDrafts(page)).toEqual(['original','other']);
  await referenceSelectPrefix(page,recognized);
  await prepare.click();await expect(excerpt).toHaveText('MANUS');
  await page.evaluate(key=>localStorage.setItem(key,'newer saved draft'),draftKey('one'));
  await region.getByRole('button',{name:'Add reviewed reference text to current draft'}).click();
  await expect(region.getByRole('status')).toContainText('saved composer draft changed');
  expect(await readDrafts(page)).toEqual(['newer saved draft','other']);
  // Saved source-label replacement, a hidden document and page exit are
  // separate retirement events. No late OCR can repopulate an old receipt.
  await read.click();await expect.poll(counts).toEqual([4,3]);
  await panel.getByLabel('Image source label (not opened)').fill('New synthetic label');
  await panel.getByRole('button',{name:'Set label',exact:true}).click();
  await expect.poll(counts).toEqual([4,4]);await expect(recognized).toHaveCount(0);
  await read.click();await expect.poll(counts).toEqual([5,4]);
  await page.evaluate(()=>{
    Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'));
    Reflect.deleteProperty(document,'hidden');document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect.poll(counts).toEqual([5,5]);await expect(recognized).toHaveCount(0);
  await read.click();await expect.poll(counts).toEqual([6,5]);
  await page.evaluate(()=>window.dispatchEvent(new Event('pagehide')));
  await expect.poll(counts).toEqual([6,6]);await expect(recognized).toHaveCount(0);
  await page.evaluate(()=>{const t=(window as any).referenceOcrFixture;for(let i=3;i<6;i++)t.deliver[i]('RETIRED REFERENCE');});
  await expect(recognized).toHaveCount(0);
  // A tab exit invalidates the current selection even during the exit animation.
  await read.click();await expect.poll(counts).toEqual([7,6]);
  await page.getByRole('button',{name:'Logs',exact:true}).click();await expect(panel).toHaveCount(0);
  await expect.poll(counts).toEqual([7,7]);
  await page.getByRole('button',{name:'Browser',exact:true}).click();
  await expect(panel.getByText('No image selected.',{exact:true})).toBeVisible();
  // Same-session Settings → workspace cannot restore a retired OCR job.
  await file.setInputFiles({name:'settings.png',mimeType:'image/png',buffer:png(4,2,[10,20,30])});await ready(4);
  await read.click();await expect.poll(counts).toEqual([8,7]);
  await page.getByRole('button',{name:'Application settings',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Settings',exact:true})).toBeVisible();
  await expect.poll(counts).toEqual([8,8]);
  await page.getByRole('button',{name:'Back to workspace',exact:true}).click();
  await expect(panel.getByText('No image selected.',{exact:true})).toBeVisible();
  await page.evaluate(()=>{const trace=(window as any).referenceOcrFixture;trace.deliver[7]('RETIRED SETTINGS');});
  await expect(recognized).toHaveCount(0);
  expect(await readDrafts(page)).toEqual(['newer saved draft','other']);
  expect(await recordedStores(page)).toEqual(before);expect(outside).toEqual([]);expect(network.bad).toEqual([]);
});

test('reference PNG encoding remains pixel-exact, responsive and cancellable without a main-thread idle callback', async ({page}) => {
  await page.setViewportSize({width:1600,height:1000});
  await page.addInitScript(() => {
    const stats={sent:0,retired:0,ocr:0,idle:0,pixel:[] as number[]};
    Object.defineProperty(window,'referenceEncodeCheck',{value:stats});
    HTMLCanvasElement.prototype.toBlob=function(){stats.idle++;}; // simulate a document with no idle encoding time
    const Native=window.Worker;
    window.Worker=class extends Native {
      private kind:string;
      constructor(url:string|URL,opts?:WorkerOptions){super(url,opts);this.kind=String(url);}
      override postMessage(data:any,transfer?:any){
        if(this.kind.includes('referencePngEncoder')){
          stats.sent++;
          if(stats.sent===1)return; // leave the first PNG encode outstanding for Cancel
        }
        if(!this.kind.includes('windowOcrWorker')){super.postMessage(data,transfer);return;}
        stats.ocr++;
        void createImageBitmap(data.image).then(bitmap=>{
          const c=document.createElement('canvas');c.width=bitmap.width;c.height=bitmap.height;
          const ctx=c.getContext('2d')!;ctx.drawImage(bitmap,0,0);
          stats.pixel=[bitmap.width,bitmap.height,...ctx.getImageData(1,1,1,1).data];bitmap.close();
          this.dispatchEvent(new MessageEvent('message',{data:{text:'CHECKED',truncated:false}}));
        });
      }
      override terminate(){if(this.kind.includes('referencePngEncoder'))stats.retired++;super.terminate();}
    };
  });
  const {panel,outside}=await setup(page);
  const progress=()=>page.evaluate(()=>(window as any).referenceEncodeCheck);
  await panel.getByLabel('Select browser reference image').setInputFiles({
    name:'encode.png',mimeType:'image/png',buffer:png(4,2,[9,83,192])
  });
  const img=panel.getByRole('img',{name:'Selected local browser reference',exact:true});
  await expect.poll(()=>img.evaluate((el:HTMLImageElement)=>el.complete&&el.naturalWidth===4)).toBe(true);
  const section=panel.getByRole('region',{name:'Selected browser reference text'});
  const read=section.getByRole('button',{name:'Read reference text locally'});
  await read.click();await expect.poll(progress).toMatchObject({sent:1,ocr:0});
  await section.getByRole('button',{name:'Cancel reference reading'}).click();
  await expect.poll(progress).toMatchObject({sent:1,retired:1,ocr:0,idle:0});
  await read.click();
  await expect(section.getByLabel('Recognized browser reference text')).toHaveValue('CHECKED');
  expect(await progress()).toEqual({sent:2,retired:2,ocr:1,idle:0,pixel:[4,2,9,83,192,255]});
  expect(outside).toEqual([]);
});
