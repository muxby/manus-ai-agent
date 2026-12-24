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
