import { test, expect, type Page, type Request } from '@playwright/test';
import { mkdir as selectedWavMkdir, writeFile as selectedWavWriteFile, readFile as selectedWavReadFile, rm as selectedWavRemove } from 'node:fs/promises';
import { dirname as selectedWavDirname, isAbsolute as selectedWavIsAbsolute } from 'node:path';

const app = process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';
const service = 'http://127.0.0.1:8178';
const cors = { 'Access-Control-Allow-Origin': new URL(app).origin };
async function open(page: Page) {
  await page.goto(app); await page.getByRole('button', { name: /skip setup/i }).click();
  await page.getByPlaceholder('Describe your next objective...').fill('Typed first.');
  await page.getByRole('button', { name: 'Voice dictation' }).click();
}

// This stream is generated in the browser. It does not request or open a physical input device.
async function syntheticMic(page: Page, denied = false) {
  // Later, exact service fixture routes override this default denial. No
  // actual network or inference is allowed in synthetic tests.
  await page.route('**/*',route=>new URL(route.request().url()).origin===new URL(app).origin?route.continue():route.abort());
  await page.addInitScript(deny => {
    (window as any).__micCalls = 0;
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async () => {
      (window as any).__micCalls++;
      if (deny) throw new DOMException('Denied', 'NotAllowedError');
      const ctx = new AudioContext(); const dst = ctx.createMediaStreamDestination();
      const osc = ctx.createOscillator(); osc.connect(dst); osc.start(); await ctx.resume();
      (window as any).__testTrack = dst.stream.getTracks()[0];
      return dst.stream;
    }});
  }, denied);
}

test('opening dictation and checking a missing model do not touch the mic, send audio, or alter the draft', async ({ page }) => {
  await syntheticMic(page);
  const calls: string[] = [];
  await page.route(service + '/**', route => {calls.push(route.request().method() + ' ' + new URL(route.request().url()).pathname); return route.abort();});
  await open(page); expect(calls).toEqual([]);
  await page.getByRole('button', {name:'Check local model'}).click();
  await expect(page.getByRole('alert')).toContainText('Local Whisper unavailable');
  expect(await page.evaluate(()=>(window as any).__micCalls)).toBe(0);
  await page.keyboard.press('Escape');
  await expect(page.getByPlaceholder('Describe your next objective...')).toHaveValue('Typed first.');
  expect(calls).toEqual(['GET /health']);
});

test('manual no-key speech setup remains passive, in bounds and keyboard-dismissable in a short workspace',async({page})=>{
  await page.setViewportSize({width:1280,height:640});
  await syntheticMic(page);
  const requests:string[]=[],outside:string[]=[];
  await page.route('**/*',route=>{
    const target=new URL(route.request().url());
    if(target.origin===new URL(app).origin)return route.continue();
    outside.push(target.origin);return route.abort();
  });
  let releaseHealth!:()=>void;
  const holdHealth=new Promise<void>(resolve=>{releaseHealth=resolve;});
  try {
    await page.route(service+'/**',async route=>{
      const request=route.request();requests.push(request.method()+' '+new URL(request.url()).pathname);
      await holdHealth;return route.fulfill({status:503,headers:cors,json:{status:'loading'}});
    });
    await open(page);
    const panel=page.getByRole('region',{name:'Local voice dictation'});
    const trigger=page.getByRole('button',{name:'Voice dictation',exact:true});
    const close=panel.getByRole('button',{name:'Close and discard recording'});
    const check=panel.getByRole('button',{name:'Check local model',exact:true});
    const body=panel.getByRole('group',{name:'Voice instructions and status'});
    await expect(panel).toBeFocused();
    await expect(panel).toContainText('not your Ollama/Qwen chat model');
    await expect(panel).toContainText('No API key is needed');
    await expect(panel).toContainText('Manus does not install or download it');
    const hitTargets=async()=>{
      await expect.poll(()=>panel.evaluate(el=>{
        const r=el.getBoundingClientRect();
        return r.left>=0&&r.top>=0&&r.right<=window.innerWidth&&r.bottom<=window.innerHeight;
      })).toBe(true);
      // Verify real clickable hit targets before Playwright can auto-scroll.
      for(const control of [close,check])await expect.poll(()=>control.evaluate(el=>{
        const r=el.getBoundingClientRect(),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
        return r.width>0&&r.height>0&&r.top>=0&&r.bottom<=window.innerHeight&&!!hit&&el.contains(hit);
      })).toBe(true);
    };
    await hitTargets();
    await panel.getByText('How to start Local Whisper',{exact:true}).click();
    await expect(panel.getByText('Windows PowerShell',{exact:true})).toBeVisible();
    await expect(panel.getByText('Linux / macOS',{exact:true})).toBeVisible();
    await expect(panel.getByText(String.raw`.\whisper-server.exe -m "ggml-tiny.en-q5_1.bin" --host 127.0.0.1 --port 8178`,{exact:true})).toBeVisible();
    await expect(panel.getByText('./whisper-server -m "ggml-tiny.en-q5_1.bin" --host 127.0.0.1 --port 8178',{exact:true})).toBeVisible();
    await expect(panel.locator('a')).toHaveCount(0); // text guidance cannot initiate an external navigation
    expect(requests).toEqual([]);expect(outside).toEqual([]);
    expect(await page.evaluate(()=>(window as any).__micCalls)).toBe(0);
    await page.setViewportSize({width:1280,height:460});
    await hitTargets();
    await expect.poll(()=>body.evaluate(el=>el.scrollHeight>el.clientHeight)).toBe(true);
    const exactBody=await body.elementHandle(),exactCheck=await check.elementHandle();
    if(!exactBody||!exactCheck)throw Error('Expected the current local speech controls.');
    await exactBody.focus();await page.keyboard.press('End');
    await expect.poll(()=>exactBody.evaluate(el=>el.scrollTop)).toBeGreaterThan(1);
    await hitTargets();
    // A real End can begin animated reader movement before its first
    // positive offset is observed. Establish that the original body has
    // actually reached its end and settled before the separate Check gesture.
    // Never set a scroll offset or send another navigation input here.
    const endSample=()=>exactBody.evaluate((el,button)=>{
      const stages=document.querySelectorAll('.workspace-stage');
      const panels=document.querySelectorAll('section[aria-label="Local voice dictation"]');
      const host=panels.length===1?panels[0]:null;
      const triggers=stages.length===1?stages[0].querySelectorAll('button[aria-label="Voice dictation"]'):[];
      const groups=host?.querySelectorAll(':scope > [role="group"][aria-label="Voice instructions and status"]');
      const checks=host?Array.from(host.querySelectorAll('button')).filter(control=>control.textContent==='Check local model'):[];
      const r=el.getBoundingClientRect(),p=host?.getBoundingClientRect(),c=button.getBoundingClientRect();
      const bounded=(value:number)=>Number.isFinite(value)&&Math.abs(value)<=100000;
      const top=el.scrollTop,max=el.scrollHeight-el.clientHeight;
      const owned=!!host&&host.isConnected&&el.isConnected&&el.parentElement===host&&groups?.length===1&&groups[0]===el&&
        button instanceof HTMLButtonElement&&button.isConnected&&host.contains(button)&&button.type==='button'&&!button.disabled&&
        button.textContent==='Check local model'&&checks.length===1&&checks[0]===button&&
        el.querySelectorAll(':scope > details[open]').length===1&&triggers.length===1&&triggers[0].isConnected&&
        !!host.id&&triggers[0].getAttribute('aria-controls')===host.id&&triggers[0].getAttribute('aria-expanded')==='true';
      const focus=document.activeElement===el&&!document.hidden&&document.visibilityState==='visible'&&document.hasFocus();
      if(!p||![top,max,el.clientHeight,el.clientWidth,r.left,r.top,r.right,r.bottom,
        p.left,p.top,p.right,p.bottom,c.left,c.top,c.right,c.bottom,innerWidth,innerHeight].every(bounded))
        throw Error('Exact local speech geometry is unavailable.');
      const hit=document.elementFromPoint(c.left+c.width/2,c.top+c.height/2);
      const exposed=!!hit&&button.contains(hit)&&r.width>0&&r.height>0&&c.width>0&&c.height>0&&
        p.left>=0&&p.top>=0&&p.right<=innerWidth&&p.bottom<=innerHeight&&
        r.left>=p.left&&r.top>=p.top&&r.right<=p.right&&r.bottom<=p.bottom&&
        c.left>=p.left&&c.top>=p.top&&c.right<=p.right&&c.bottom<=p.bottom;
      return {owned,focus,exposed,top,max,clientHeight:el.clientHeight,clientWidth:el.clientWidth,
        bodyLeft:r.left,bodyTop:r.top,bodyRight:r.right,bodyBottom:r.bottom,
        panelLeft:p.left,panelTop:p.top,panelRight:p.right,panelBottom:p.bottom,
        checkLeft:c.left,checkTop:c.top,checkRight:c.right,checkBottom:c.bottom,viewportWidth:innerWidth,viewportHeight:innerHeight,
        scrollBehavior:['auto','smooth','instant'].includes(getComputedStyle(el).scrollBehavior)?getComputedStyle(el).scrollBehavior:'other'};
    },exactCheck);
    const nextFrame=()=>page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>resolve())));
    type EndSample=Awaited<ReturnType<typeof endSample>>;
    let lastEnd:EndSample|undefined;
    const atEnd=(sample:EndSample)=>sample.owned&&sample.focus&&sample.exposed&&sample.top>1&&sample.max>1&&
      Math.abs(sample.max-sample.top)<=1;
    try {
      await expect.poll(async()=>{
        await nextFrame();const first=await endSample();
        await nextFrame();const middle=await endSample();
        await nextFrame();const last=await endSample();lastEnd=last;
        return atEnd(first)&&atEnd(middle)&&atEnd(last)&&JSON.stringify(first)===JSON.stringify(middle)&&
          JSON.stringify(middle)===JSON.stringify(last);
      }).toBe(true);
    } catch(error) {
      console.info('VOICE_SHORT_WORKSPACE_END_GEOMETRY '+JSON.stringify(lastEnd??{sample:false}));
      throw error;
    }
    await exactCheck.click();
    await expect(panel.getByRole('status')).toContainText('Checking the fixed local speech service');
    // The layout effect resets the internal scroll to zero. Chromium has
    // reported a one-CSS-pixel remainder after relayout at this compact size.
    // Allow only that measurement tolerance and still test real visibility.
    // On failure retain only bounded geometry from this same reset poll.
    let lastReset:Record<string,number|boolean|string|null>|undefined;
    try {
      await expect.poll(async()=>{
        const sample=await exactBody.evaluate(el=>{
          const panels=document.querySelectorAll('section[aria-label="Local voice dictation"]');
          const host=panels.length===1?panels[0]:null,groups=host?.querySelectorAll(':scope > [role="group"][aria-label="Voice instructions and status"]');
          if(!el.isConnected||!host?.isConnected||el.parentElement!==host||groups?.length!==1||groups[0]!==el)
            throw Error('Exact local speech reset body changed.');
          const b=el.getBoundingClientRect(),status=el.querySelector(':scope > [role="status"]'),s=status?.getBoundingClientRect();
          const measure=(value:number|undefined)=>value===undefined||!Number.isFinite(value)?null:
            Math.max(-100000,Math.min(100000,Math.round(value*100)/100));
          const style=getComputedStyle(el),anchor=style.getPropertyValue('overflow-anchor');
          return {rawTop:el.scrollTop,geometry:{connected:el.isConnected,hasStatus:!!status,
            bodyTop:measure(b.top),bodyBottom:measure(b.bottom),statusTop:measure(s?.top),statusBottom:measure(s?.bottom),
            scrollTop:measure(el.scrollTop),scrollHeight:measure(el.scrollHeight),clientHeight:measure(el.clientHeight),
            viewportHeight:measure(innerHeight),bodyHasFocus:document.activeElement===el,
            overflowY:['auto','scroll','hidden','clip','visible'].includes(style.overflowY)?style.overflowY:'other',
            overflowAnchor:anchor==='auto'||anchor==='none'?anchor:'other',
            scrollBehavior:['auto','smooth','instant'].includes(style.scrollBehavior)?style.scrollBehavior:'other'}};
        });
        lastReset=sample.geometry;
        return Math.abs(sample.rawTop);
      }).toBeLessThanOrEqual(1);
    } catch(error) {
      console.info('VOICE_SHORT_WORKSPACE_RESET_GEOMETRY '+JSON.stringify({before:lastEnd??{sample:false},after:lastReset??{sample:false}}));
      throw error;
    }
    await expect(panel.getByRole('status')).toBeInViewport();
    // Keep the exact visibility predicate and poll timing. On failure expose
    // only bounded layout metadata from that same sample, never DOM contents.
    let lastGeometry:Record<string,number|boolean|string|null>|undefined;
    try {
      await expect.poll(async()=>{
        const sample=await body.evaluate(el=>{
          const status=el.querySelector('[role="status"]');
          const s=status?.getBoundingClientRect(), b=el.getBoundingClientRect();
          const measure=(value:number|undefined)=>value===undefined||!Number.isFinite(value)?null:
            Math.max(-100000,Math.min(100000,Math.round(value*100)/100));
          const style=getComputedStyle(el);
          const overflow=['auto','scroll','hidden','clip','visible'].includes(style.overflowY)?style.overflowY:'other';
          const anchor=style.getPropertyValue('overflow-anchor');
          return {
            visible:!!s&&s.top>=b.top-1&&s.top<b.bottom&&s.bottom>b.top,
            hasStatus:!!s,bodyTop:measure(b.top),bodyBottom:measure(b.bottom),
            statusTop:measure(s?.top),statusBottom:measure(s?.bottom),
            scrollTop:measure(el.scrollTop),scrollHeight:measure(el.scrollHeight),clientHeight:measure(el.clientHeight),
            viewportHeight:measure(window.innerHeight),bodyHasFocus:document.activeElement===el,
            overflowY:overflow,overflowAnchor:anchor==='auto'||anchor==='none'?anchor:'other',
          };
        });
        lastGeometry=sample;
        return sample.visible;
      }).toBe(true);
    } catch(error) {
      console.info('VOICE_SHORT_WORKSPACE_STATUS_GEOMETRY '+JSON.stringify(lastGeometry??{sample:false}));
      throw error;
    }
    // During the held real UI check the reader can continue scrolling
    // expanded setup help. The short checking status must stay fully hit at
    // the top of that same body; it cannot cover the visible end of the help.
    // No evaluator scroll, product reset, or extra health call.
    const heldCheckGeometry=(before:number|null=null)=>body.evaluate((el,before)=>{
      const statuses=el.querySelectorAll(':scope > [role="status"]');
      const help=el.querySelectorAll(':scope > details[open] > p:last-child');
      if(statuses.length!==1||help.length!==1||!el.isConnected||document.hidden)return {statusHit:false,helpHit:false,moved:false};
      const b=el.getBoundingClientRect(),s=statuses[0].getBoundingClientRect(),h=help[0].getBoundingClientRect();
      const full=(target:Element,r:DOMRect,top:number)=>{
        if(![r.left,r.top,r.right,r.bottom].every(Number.isFinite)||r.width<=0||r.height<=0||
          r.left<Math.max(0,b.left+el.clientLeft)||r.right>Math.min(innerWidth,b.left+el.clientLeft+el.clientWidth)||
          r.top<Math.max(0,b.top+el.clientTop,top)||r.bottom>Math.min(innerHeight,b.top+el.clientTop+el.clientHeight))return false;
        const dx=Math.min(6,r.width/4),dy=Math.min(6,r.height/4);
        return [[r.left+dx,r.top+dy],[r.right-dx,r.top+dy],[r.left+dx,r.bottom-dy],[r.right-dx,r.bottom-dy],
          [(r.left+r.right)/2,(r.top+r.bottom)/2]].every(([x,y])=>{
            const hit=document.elementFromPoint(x,y);return !!hit&&target.contains(hit);
          });
      };
      return {statusHit:full(statuses[0],s,b.top),helpHit:full(help[0],h,s.bottom),moved:before!==null&&el.scrollTop>before};
    },before);
    const beforeReaderWheel=await body.evaluate(el=>el.scrollTop);
    const wheelPoint=await body.evaluate(el=>{
      const r=el.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height*0.75,hit=document.elementFromPoint(x,y);
      return hit&&el.contains(hit)&&!hit.closest('[role="status"]')?{x,y}:null;
    });
    if(!wheelPoint)throw Error('Expected visible instruction body below status');
    await page.mouse.move(wheelPoint.x,wheelPoint.y);
    await page.mouse.wheel(0,180);
    await expect.poll(()=>heldCheckGeometry(beforeReaderWheel),{timeout:1800}).toMatchObject({statusHit:true,moved:true});
    await body.focus();await page.keyboard.press('End');
    await expect.poll(()=>heldCheckGeometry(),{timeout:1800}).toMatchObject({statusHit:true,helpHit:true});
    await expect.poll(()=>requests).toEqual(['GET /health']);
    expect(await page.evaluate(()=>(window as any).__micCalls)).toBe(0);
    releaseHealth();
    await expect(panel.getByRole('alert')).toContainText('speech model is still loading');
    await expect(panel.getByRole('alert')).toBeInViewport();
    await expect(panel.getByRole('button',{name:'Record microphone'})).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);await expect(trigger).toBeFocused();
    const draft=page.getByPlaceholder('Describe your next objective...');
    await expect(draft).toHaveValue('Typed first.');
    await trigger.click();await expect(panel).toBeVisible();
    await draft.click();await expect(panel).toHaveCount(0);await expect(draft).toBeFocused();
    expect(requests).toEqual(['GET /health']);expect(outside).toEqual([]);
    expect(await page.evaluate(()=>(window as any).__micCalls)).toBe(0);
  } finally {releaseHealth();}
});

test('mic denial leaves the draft unchanged and never sends audio', async ({ page }) => {
  await syntheticMic(page, true);
  let posts = 0;
  await page.route(service + '/**', route => { if(route.request().method()==='POST') posts++;
    return route.fulfill({headers:cors,json:{status:'ok'}}); });
  await open(page); await page.getByRole('button', {name:'Check local model'}).click();
  await page.getByRole('button',{name:'Record microphone'}).click();
  await expect(page.getByRole('alert')).toContainText('permission was denied');
  await expect(page.getByPlaceholder('Describe your next objective...')).toHaveValue('Typed first.'); expect(posts).toBe(0);
});

test('record/discard never sends; failed local transcription never inserts or submits a task', async ({ page }) => {
  await syntheticMic(page); const requests: string[]=[];
  await page.route(service + '/**', route => { const r=route.request(); requests.push(r.method()+' '+new URL(r.url()).pathname);
    return r.method()==='POST' ? route.fulfill({headers:cors,json:{text:''}}) : route.fulfill({headers:cors,json:{status:'ok'}}); });
  await open(page);
  for(const i of [0,1]) {
    if (i) await page.getByRole('button', {name:'Voice dictation'}).click();
    await page.getByRole('button', {name:'Check local model'}).click(); await page.getByRole('button',{name:'Record microphone'}).click();
    await expect(page.getByRole('button',{name:'Stop recording'})).toBeVisible(); await page.waitForTimeout(850);
    await page.getByRole('button',{name:'Stop recording'}).click(); await expect(page.getByText(/Mic off. Transcribe sends/)).toBeVisible();
    expect(await page.evaluate(()=>(window as any).__testTrack.readyState)).toBe('ended');
    expect(requests.filter(r=>r.startsWith('POST'))).toHaveLength(0);
    if (!i) await page.keyboard.press('Escape');
  }
  await page.getByRole('button',{name:'Transcribe to draft'}).click(); await expect(page.getByRole('alert')).toContainText('No usable speech');
  expect(requests).toEqual(['GET /health','GET /health','POST /inference']);
  await expect(page.getByPlaceholder('Describe your next objective...')).toHaveValue('Typed first.');
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('manus-task-queue-store')||'{}').state?.tasks?.length || 0)).toBe(0);
});

// Probe actual browser audio playback, not a mocked play result. Retain only
// synthetic fixture element references/boolean counters and no real speech.
async function observeLocalPlayback(page:Page) {
  await page.addInitScript(()=>{
    const probe={created:0,revoked:0,plays:0,latest:null as HTMLMediaElement|null};
    const urls=new Set<string>();
    const create=URL.createObjectURL, revoke=URL.revokeObjectURL, play=HTMLMediaElement.prototype.play;
    URL.createObjectURL=function(blob){const url=create.call(URL,blob);if(blob instanceof Blob&&blob.type==='audio/wav'){urls.add(url);probe.created++;}return url;};
    URL.revokeObjectURL=function(url){if(urls.delete(url))probe.revoked++;return revoke.call(URL,url);};
    HTMLMediaElement.prototype.play=function(){
      if(urls.has(this.src)){probe.latest=this;probe.plays++;}
      return play.call(this);
    };
    (window as any).__voicePlaybackProbe=probe;
  });
}
async function playbackStatus(page:Page) {
  return page.evaluate(()=>{
    const p=(window as any).__voicePlaybackProbe, player=p.latest as HTMLMediaElement|null;
    return {created:p.created,revoked:p.revoked,plays:p.plays,
      playing:!!player&&!player.paused&&player.currentTime>0,
      detached:!player||player.paused&&!player.hasAttribute('src'),
      micCalls:(window as any).__micCalls};
  });
}

test('voice review plays the actual synthetic recording locally and revokes playback before separate transcription',async({page})=>{
  await syntheticMic(page);await observeLocalPlayback(page);
  const calls:string[]=[];let release!:()=>void;
  const gate=new Promise<void>(resolve=>{release=resolve;});
  await page.route(service+'/**',async route=>{
    const method=route.request().method();calls.push(method+' '+new URL(route.request().url()).pathname);
    if(method==='POST'){await gate;try{await route.fulfill({headers:cors,json:{text:'fixture speech words'}});}catch{/* test closed */}}
    else await route.fulfill({headers:cors,json:{status:'ok'}});
  });
  try{
    await open(page);await page.getByRole('button',{name:'Check local model'}).click();
    await page.getByRole('button',{name:'Record microphone'}).click();
    await expect(page.getByRole('button',{name:'Stop recording'})).toBeVisible();
    await page.waitForTimeout(1800);
    await page.getByRole('button',{name:'Stop recording'}).click();
    expect(await page.evaluate(()=>(window as any).__testTrack.readyState)).toBe('ended');
    expect(await playbackStatus(page)).toEqual({created:0,revoked:0,plays:0,playing:false,detached:true,micCalls:1});
    const play=page.getByRole('button',{name:'Play recording'}),stop=page.getByRole('button',{name:'Stop playback'});
    await play.click();
    await expect.poll(async()=> (await playbackStatus(page)).playing).toBe(true);
    await expect(stop).toBeVisible();
    expect(calls).toEqual(['GET /health']);await draftAndQueueUnchanged(page);
    await stop.click();
    await expect.poll(()=>playbackStatus(page)).toMatchObject({created:1,revoked:1,plays:1,playing:false,detached:true,micCalls:1});
    await expect(play).toBeVisible();expect(calls).toEqual(['GET /health']);
    await play.click();await expect.poll(async()=> (await playbackStatus(page)).playing).toBe(true);
    // Transcription is still the separately requested, normal speech transfer.
    await page.getByRole('button',{name:'Transcribe to draft'}).click();
    await expect.poll(()=>calls).toEqual(['GET /health','POST /inference']);
    await expect.poll(()=>playbackStatus(page)).toMatchObject({created:2,revoked:2,plays:2,playing:false,detached:true,micCalls:1});
    await draftAndQueueUnchanged(page);release();
    await expect(page.getByPlaceholder('Describe your next objective...')).toHaveValue('Typed first. fixture speech words');
    expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('manus-task-queue-store')||'{}').state?.tasks?.length||0)).toBe(0);
  }finally{release();}
});

test('leaving the session stops and revokes actual local recording playback without uploading',async({page})=>{
  await syntheticMic(page);await observeLocalPlayback(page);const calls:string[]=[];
  await page.route(service+'/**',route=>{
    calls.push(route.request().method()+' '+new URL(route.request().url()).pathname);
    return route.fulfill({headers:cors,json:{status:'ok'}});
  });
  await open(page);await page.getByRole('button',{name:'Check local model'}).click();
  await page.getByRole('button',{name:'Record microphone'}).click();
  await expect(page.getByRole('button',{name:'Stop recording'})).toBeVisible();await page.waitForTimeout(1800);
  await page.getByRole('button',{name:'Stop recording'}).click();
  await page.getByRole('button',{name:'Play recording'}).click();
  await expect.poll(async()=> (await playbackStatus(page)).playing).toBe(true);
  const session=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('manus-agent-store')||'{}').state?.currentSessionId??null);
  const previous=await session();
  await page.keyboard.press('Control+n');
  await expect.poll(session).not.toBe(previous);
  await expect(page.getByRole('region',{name:'Local voice dictation'})).toHaveCount(0);
  await expect.poll(()=>playbackStatus(page)).toMatchObject({created:1,revoked:1,plays:1,playing:false,detached:true,micCalls:1});
  await page.getByRole('button',{name:'Voice dictation'}).click();
  await expect(page.getByRole('button',{name:'Play recording'})).toHaveCount(0);
  expect(calls).toEqual(['GET /health']);
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('manus-task-queue-store')||'{}').state?.tasks?.length||0)).toBe(0);
});

// Direct playback lifetime controls. Real Chromium media element and generated
// oscillator input only; the speech server is a health-only fixture. A paused
// queue ensures an explicit keyboard Send never reaches a model.
async function setupPlaybackLifecycle(page:Page){
  await syntheticMic(page);await observeLocalPlayback(page);
  const calls:string[]=[],outside:string[]=[];
  const appOrigin=new URL(app).origin;
  await page.route('**/*',route=>{
    const request=route.request(), target=new URL(request.url());
    if(target.origin===appOrigin&&(request.method()==='GET'||request.method()==='HEAD'))return route.continue();
    if(target.protocol==='http:'||target.protocol==='https:')outside.push(request.method()+' '+target.origin);
    return route.abort();
  });
  await page.route(service+'/**',route=>{
    const request=route.request(), target=new URL(request.url());
    calls.push(request.method()+' '+target.pathname);
    if(request.method()==='GET'&&target.pathname==='/health'&&!target.search)
      return route.fulfill({headers:cors,json:{status:'ok'}});
    return route.abort();
  });
  const id='voice_playback_lifecycle';
  await page.addInitScript(sessionId=>{
    localStorage.setItem('ai-agent-settings',JSON.stringify({version:0,state:{
      onboarding_complete:true,shownTips:['tip1','tip2','tip3'],fallbackProviderIds:[],
      modelConfig:{provider:'ollama',model:'local-playback-fixture',baseUrl:'http://127.0.0.1:11988',maxTokens:128,temperature:0},
      providerAccessPoints:{ollama:'http://127.0.0.1:11988'},
    }}));
    localStorage.setItem('manus-agent-store',JSON.stringify({version:0,state:{currentSessionId:sessionId,
      sessions:[{id:sessionId,title:'Synthetic playback fixture',status:'idle',timestamp:1}]}}));
    localStorage.setItem('manus-task-queue-store',JSON.stringify({version:0,state:{runnerEnabled:false,tasks:[]}}));
  },id);
  await page.goto(app);
  const editor=page.getByPlaceholder('Describe your next objective...');
  await expect(editor).toBeVisible();await editor.fill('Typed first.');
  const panel=page.getByRole('region',{name:'Local voice dictation'}),
    trigger=page.getByRole('button',{name:'Voice dictation',exact:true});
  const readQueue=()=>page.evaluate(()=>{
    const q=JSON.parse(localStorage.getItem('manus-task-queue-store')||'{}').state;
    const a=JSON.parse(localStorage.getItem('manus-agent-store')||'{}').state;
    const t=JSON.parse(localStorage.getItem('manus-transcript-store')||'{}').state;
    const prefix='Manus composer payload: agent-brief/v1\n';
    return {id:a?.currentSessionId,runnerEnabled:q?.runnerEnabled,
      tasks:(q?.tasks??[]).map((item:{status:string;sessionId:string;payload:string})=>({
        status:item.status,id:item.sessionId,
        objective:item.payload.startsWith(prefix)?JSON.parse(item.payload.slice(prefix.length)).objective:null,
      })),
      userMessages:(t?.messagesBySession?.[a?.currentSessionId]??[])
        .filter((m:{role:string})=>m.role==='user').map((m:{content:string})=>m.content)};
  });
  const recordAndPlay=async(expected:number)=>{
    if(!await panel.isVisible()){
      await trigger.click();
      await panel.getByRole('button',{name:'Check local model',exact:true}).click();
    }
    await panel.getByRole('button',{name:'Record microphone',exact:true}).click();
    await expect(panel.getByRole('button',{name:'Stop recording',exact:true})).toBeVisible();
    await page.waitForTimeout(1800);
    await panel.getByRole('button',{name:'Stop recording',exact:true}).click();
    await expect(panel.getByRole('button',{name:'Play recording',exact:true})).toBeVisible();
    expect(await playbackStatus(page)).toMatchObject({created:expected-1,revoked:expected-1,plays:expected-1,micCalls:expected});
    expect(await page.evaluate(()=>(window as any).__testTrack.readyState)).toBe('ended');
    await panel.getByRole('button',{name:'Play recording',exact:true}).click();
    await expect.poll(()=>playbackStatus(page)).toMatchObject({created:expected,revoked:expected-1,plays:expected,playing:true,micCalls:expected});
    await expect(panel.getByRole('button',{name:'Stop playback',exact:true})).toBeVisible();
  };
  const released=async(expected:number)=>await expect.poll(()=>playbackStatus(page)).toMatchObject({
    created:expected,revoked:expected,plays:expected,playing:false,detached:true,micCalls:expected,
  });
  expect(await readQueue()).toEqual({id,runnerEnabled:false,tasks:[],userMessages:[]});
  return {id,editor,panel,trigger,readQueue,recordAndPlay,released,calls,outside};
}
test.describe('direct local voice playback retirement',()=>{
  test.use({serviceWorkers:'block'});
  test('discard and Escape retire playing recordings without uploading or changing the draft',async({page})=>{
    const f=await setupPlaybackLifecycle(page);
    await f.recordAndPlay(1);
    await f.panel.getByRole('button',{name:'Discard recording',exact:true}).click();
    await f.released(1);
    await expect(f.panel.getByRole('button',{name:'Record microphone',exact:true})).toBeVisible();
    await expect(f.panel.getByRole('button',{name:'Play recording',exact:true})).toHaveCount(0);
    expect(f.calls).toEqual(['GET /health']);
    await f.recordAndPlay(2);
    await page.keyboard.press('Escape');
    await expect(f.panel).toHaveCount(0);await expect(f.trigger).toBeFocused();
    await f.released(2);
    await f.trigger.click();
    await expect(f.panel.getByRole('button',{name:'Check local model',exact:true})).toBeVisible();
    await expect(f.panel.getByRole('button',{name:'Play recording',exact:true})).toHaveCount(0);
    await expect(f.editor).toHaveValue('Typed first.');
    expect(await f.readQueue()).toEqual({id:f.id,runnerEnabled:false,tasks:[],userMessages:[]});
    expect(f.calls).toEqual(['GET /health']);expect(f.outside).toEqual([]);
  });

  test('keyboard Send and Clear retire local playback without incidental outside dismissal or inference',async({page})=>{
    const f=await setupPlaybackLifecycle(page);
    const options=page.getByRole('button',{name:'Options',exact:true});
    if(await options.getAttribute('aria-expanded')!=='true')await options.click();
    await f.recordAndPlay(1);
    // Keyboard submit in the same live session. The explicit Send hook, not
    // a pointer event outside the dialog, must retire the active recording.
    await f.editor.focus();
    await expect(f.editor).toBeFocused();await expect(f.panel).toBeVisible();
    // A focus-triggered dismissal must not make this direct Send test pass.
    expect(await playbackStatus(page)).toMatchObject({created:1,revoked:0,plays:1,playing:true,detached:false});
    await f.editor.press('Enter');
    await expect(f.editor).toHaveValue('');await expect(f.panel).toHaveCount(0);
    await f.released(1);
    const queued={id:f.id,runnerEnabled:false,tasks:[{status:'queued',id:f.id,objective:'Typed first.'}],userMessages:['Typed first.']};
    expect(await f.readQueue()).toEqual(queued);
    await f.editor.fill('Fresh after send.');
    if(await options.getAttribute('aria-expanded')!=='true')await options.click();
    const clear=page.getByRole('button',{name:'Clear',exact:true});await expect(clear).toBeEnabled();
    await f.recordAndPlay(2);
    await clear.focus();
    await expect(clear).toBeFocused();await expect(f.panel).toBeVisible();
    expect(await playbackStatus(page)).toMatchObject({created:2,revoked:1,plays:2,playing:true,detached:false});
    await clear.press('Enter'); // no outside pointer click
    await expect(f.editor).toHaveValue('');await expect(f.panel).toHaveCount(0);
    await f.released(2);
    expect(await f.readQueue()).toEqual(queued);
    await f.trigger.click();await expect(f.panel.getByRole('button',{name:'Check local model',exact:true})).toBeVisible();
    await expect(f.panel.getByRole('button',{name:'Play recording',exact:true})).toHaveCount(0);
    expect(f.calls).toEqual(['GET /health','GET /health']);expect(f.outside).toEqual([]);
  });

  test('synthetic hidden event releases current local playback and cannot restore the clip',async({page})=>{
    const f=await setupPlaybackLifecycle(page);await f.recordAndPlay(1);
    // Exercise the app's visibility listener explicitly in this disposable
    // fixture, without claiming a real OS window hide/minimize operation.
    await page.evaluate(()=>{
      const own=Object.getOwnPropertyDescriptor(document,'hidden');
      Object.defineProperty(document,'hidden',{configurable:true,get:()=>true});
      try{document.dispatchEvent(new Event('visibilitychange'));}
      finally{if(own)Object.defineProperty(document,'hidden',own);else Reflect.deleteProperty(document,'hidden');}
    });
    await expect(f.panel).toHaveCount(0);await f.released(1);
    await f.trigger.click();
    await expect(f.panel.getByRole('button',{name:'Check local model',exact:true})).toBeVisible();
    await expect(f.panel.getByRole('button',{name:'Play recording',exact:true})).toHaveCount(0);
    await expect(f.editor).toHaveValue('Typed first.');
    expect(await f.readQueue()).toEqual({id:f.id,runnerEnabled:false,tasks:[],userMessages:[]});
    expect(f.calls).toEqual(['GET /health']);expect(f.outside).toEqual([]);
  });
});

test('a redirect cannot forward recorded audio to a different service', async ({ page }) => {
  await syntheticMic(page); let redirected = 0;
  await page.route('http://127.0.0.1:8179/**', route => { redirected++; return route.abort(); });
  await page.route(service + '/**', route => route.request().method() === 'POST'
    ? route.fulfill({status:307,headers:{...cors,location:'http://127.0.0.1:8179/other'}})
    : route.fulfill({headers:cors,json:{status:'ok'}}));
  await open(page); await page.getByRole('button',{name:'Check local model'}).click();
  await page.getByRole('button',{name:'Record microphone'}).click();
  await expect(page.getByRole('button',{name:'Stop recording'})).toBeVisible(); await page.waitForTimeout(850);
  await page.getByRole('button',{name:'Stop recording'}).click(); await page.getByRole('button',{name:'Transcribe to draft'}).click();
  await expect(page.getByRole('alert')).toContainText('Your draft is unchanged');
  expect(redirected).toBe(0); await expect(page.getByPlaceholder('Describe your next objective...')).toHaveValue('Typed first.');
});

test('live local Whisper recognizes generated microphone speech into the draft only', async ({ page, browser }) => {
  test.skip(process.env.MANUS_WHISPER_LIVE !== '1', 'Opt in with a synthetic Chromium audio device and the real local model server.');
  // Fail closed before any microphone call, even if someone sets the env flag on a personal desktop.
  const cdp = await browser.newBrowserCDPSession();
  const flags = (await cdp.send('Browser.getBrowserCommandLine')).arguments; await cdp.detach();
  expect(flags).toContain('--use-fake-device-for-media-stream');
  expect(flags.some(flag => flag.startsWith('--use-file-for-fake-audio-capture=') && flag.length > 34)).toBe(true);
  const unexpected: string[] = [], voice: string[] = [];
  await page.route('**/*', route => {const r=route.request(), url=new URL(r.url());
    if(url.origin===service && ((url.pathname==='/inference' && r.method()==='POST')||(url.pathname==='/health' && r.method()==='GET'))) {
      voice.push(r.method()+' '+url.pathname); return route.continue();
    }
    if(!/^https?:$/.test(url.protocol)||url.origin===new URL(app).origin) return route.continue();
    unexpected.push(url.origin); return route.abort();
  });
  await open(page); await page.getByRole('button', {name:'Check local model'}).click();
  await page.getByRole('button', {name:'Record microphone'}).click();
  await expect(page.getByRole('button', {name:'Stop recording'})).toBeVisible(); await page.waitForTimeout(4700);
  await page.getByRole('button', {name:'Stop recording'}).click(); expect(voice).toEqual(['GET /health']);
  await page.getByRole('button', {name:'Transcribe to draft'}).click();
  const editor=page.getByPlaceholder('Describe your next objective...');
  await expect(editor).toHaveValue(/^Typed first\. .*blue train.*station/i,{timeout:60_000});
  console.log('Synthetic voice result:', await editor.inputValue());
  expect(voice).toEqual(['GET /health','POST /inference']); expect(unexpected).toEqual([]);
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('manus-task-queue-store')||'{}').state?.tasks?.length||0)).toBe(0);
});

test('unavailable microphone APIs and loading local service never claim working dictation',async({page,browser})=>{
  // Use only a synthetic microphone spy: the missing API should disable both
  // checking and recording before any request. No physical microphone.
  await syntheticMic(page);
  await page.addInitScript(()=>Object.defineProperty(window,'AudioWorkletNode',{value:undefined,configurable:true}));
  const requests:string[]=[];
  await page.route(service+'/**',route=>{requests.push(route.request().method());return route.abort();});
  await open(page);
  await expect(page.getByRole('alert')).toContainText('Microphone recording APIs are not available');
  await expect(page.getByRole('button',{name:'Check local model'})).toBeDisabled();
  await expect(page.getByRole('button',{name:'Record microphone'})).toHaveCount(0);
  expect(requests).toEqual([]);
  expect(await page.evaluate(()=>(window as any).__micCalls)).toBe(0);
  // In a separate ordinary synthetic host, distinguish a reachable loading
  // server from a fully recognized dictation (no audio requested on health).
  const other=await browser.newPage();
  try {
    await syntheticMic(other);
    await other.route(service+'/**',route=>route.fulfill({status:503,headers:cors,json:{status:'loading',private:'not displayed'}}));
    await open(other);await other.getByRole('button',{name:'Check local model'}).click();
    await expect(other.getByRole('alert')).toContainText('speech model is still loading');
    await expect(other.getByRole('alert')).not.toContainText('private');
    await expect(other.getByRole('button',{name:'Record microphone'})).toHaveCount(0);
    expect(await other.evaluate(()=>(window as any).__micCalls)).toBe(0);
  } finally {await other.close();}
});

test('keyboard session switch stops an active recording before any audio is sent',async({page})=>{
  await syntheticMic(page);
  const posts:string[]=[];
  await page.route(service+'/**',route=>{
    if(route.request().method()==='POST')posts.push(route.request().url());
    return route.fulfill({headers:cors,json:{status:'ok'}});
  });
  await open(page);
  await page.getByRole('button',{name:'Check local model'}).click();
  await expect(page.getByText(/No transcription has been tested/)).toBeVisible();
  await page.getByRole('button',{name:'Record microphone'}).click();
  await expect(page.getByRole('button',{name:'Stop recording'})).toBeVisible();
  const session=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('manus-agent-store')||'{}').state?.currentSessionId??null);
  const old=await session();
  // No outside pointer click: this is the actual keyboard command changing sessions.
  await page.keyboard.press('Control+n');
  await expect.poll(session).not.toBe(old);
  await expect(page.getByRole('region',{name:'Local voice dictation'})).toHaveCount(0);
  expect(await page.evaluate(()=>(window as any).__testTrack.readyState)).toBe('ended');
  expect(posts).toEqual([]);
});

test('a late local speech response cannot append to a different keyboard-selected session',async({page})=>{
  await syntheticMic(page);
  let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;});
  let posted=0;
  await page.route(service+'/**',async route=>{
    if(route.request().method()==='POST'){
      posted++;
      await gate;
      try{await route.fulfill({headers:cors,json:{text:'LATE_DISCARDED_TRANSCRIPT'}});}catch{/* client cancelled on session change */}
      return;
    }
    return route.fulfill({headers:cors,json:{status:'ok'}});
  });
  await open(page);
  await page.getByRole('button',{name:'Check local model'}).click();
  await page.getByRole('button',{name:'Record microphone'}).click();
  await expect(page.getByRole('button',{name:'Stop recording'})).toBeVisible();
  await page.waitForTimeout(700);
  await page.getByRole('button',{name:'Stop recording'}).click();
  await page.getByRole('button',{name:'Transcribe to draft'}).click();
  await expect.poll(()=>posted).toBe(1);
  const session=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('manus-agent-store')||'{}').state?.currentSessionId??null);
  const old=await session();
  try {
    await page.keyboard.press('Control+n');
    await expect.poll(session).not.toBe(old);
    await expect(page.getByRole('region',{name:'Local voice dictation'})).toHaveCount(0);
    const composer=page.getByPlaceholder('Describe your next objective...');
    await composer.fill('New session typed draft.');
    release();
    await page.waitForTimeout(250);
    await expect(composer).toHaveValue('New session typed draft.');
    expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('manus-task-queue-store')||'{}').state?.tasks?.length||0)).toBe(0);
  } finally {release();}
});

test('same-session local transcript is appended only after explicit transcription, never submitted',async({page})=>{
  await syntheticMic(page);const trace:string[]=[];
  await page.route(service+'/**',route=>{
    const method=route.request().method();trace.push(method+' '+new URL(route.request().url()).pathname);
    return route.fulfill({headers:cors,json:method==='POST'?{text:'synthetic same-session words'}:{status:'ok'}});
  });
  await open(page);
  await page.getByRole('button',{name:'Check local model'}).click();
  await page.getByRole('button',{name:'Record microphone'}).click();
  await expect(page.getByRole('button',{name:'Stop recording'})).toBeVisible();
  await page.waitForTimeout(750);
  await page.getByRole('button',{name:'Stop recording'}).click();
  expect(trace).toEqual(['GET /health']);
  await page.getByRole('button',{name:'Transcribe to draft'}).click();
  await expect(page.getByPlaceholder('Describe your next objective...')).toHaveValue('Typed first. synthetic same-session words');
  expect(trace).toEqual(['GET /health','POST /inference']);
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('manus-task-queue-store')||'{}').state?.tasks?.length||0)).toBe(0);
});

// Inert capability/ownership fixture: no real MediaStream, AudioContext,
// playback, speech generation or real inference. Explicit new test cases
// may inject a fixed in-memory PCM fixture into the inert worklet port;
// no sound is played or captured and no fixture file is saved.
async function inertVoiceCapture(page:Page, pendingPermission=false) {
  await page.route('**/*',route=>new URL(route.request().url()).origin===new URL(app).origin?route.continue():route.abort());
  await page.addInitScript(pending=>{
    const state={micCalls:0,stops:0,contextsClosed:0,modulesLoaded:0,worklets:0,release:()=>{},end:()=>{},pushFixture:()=>{}};
    class InertTrack extends EventTarget {
      readyState='live';
      stop(){this.readyState='ended';state.stops++;}
      end(){this.readyState='ended';this.dispatchEvent(new Event('ended'));}
    }
    const track=new InertTrack(),stream={getTracks:()=>[track],getAudioTracks:()=>[track]};
    state.end=()=>track.end();
    Object.defineProperty(navigator.mediaDevices,'getUserMedia',{configurable:true,value:()=>{
      state.micCalls++;
      return pending?new Promise(resolve=>{state.release=()=>resolve(stream);}):Promise.resolve(stream);
    }});
    class InertContext {
      state='running';sampleRate=16000;
      destination={};
      audioWorklet={addModule:async()=>{state.modulesLoaded++;}};
      async resume(){}
      async close(){this.state='closed';state.contextsClosed++;}
      createMediaStreamSource(){return {connect:()=>{}};}
    }
    class InertWorklet {
      port={onmessage:null,close:()=>{}};
      constructor(){
        state.worklets++;
        state.pushFixture=()=>{
          const frames=new Float32Array(4096);frames[0]=0.5;
          (this.port.onmessage as null|((event:{data:Float32Array})=>void))?.({data:frames});
        };
      }
      connect(){}
      disconnect(){}
    }
    Object.defineProperty(window,'AudioContext',{configurable:true,value:InertContext});
    Object.defineProperty(window,'AudioWorkletNode',{configurable:true,value:InertWorklet});
    (window as any).__inertVoice=state;
  },pendingPermission);
}

async function draftAndQueueUnchanged(page:Page) {
  await expect(page.getByPlaceholder('Describe your next objective...')).toHaveValue('Typed first.');
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('manus-task-queue-store')||'{}').state?.tasks?.length||0)).toBe(0);
}

test('inert voice: a revoked or disconnected microphone immediately discards capture; explicit model recheck can report loading',async({page})=>{
  await inertVoiceCapture(page);
  const calls:string[]=[];
  await page.route(service+'/**',route=>{
    const method=route.request().method(), pathname=new URL(route.request().url()).pathname;
    calls.push(method+' '+pathname);
    if(method!=='GET'||pathname!=='/health')return route.abort();
    return calls.length===1?route.fulfill({headers:cors,json:{status:'ok'}})
      :route.fulfill({status:503,headers:cors,json:{status:'loading'}});
  });
  await open(page);
  expect(calls).toEqual([]);
  await page.getByRole('button',{name:'Check local model',exact:true}).click();
  await page.getByRole('button',{name:'Record microphone',exact:true}).click();
  await expect(page.getByRole('button',{name:'Stop recording',exact:true})).toBeVisible();
  await page.evaluate(()=>(window as any).__inertVoice.end());
  await expect(page.getByRole('alert')).toContainText('Microphone disconnected or access ended. Recording discarded');
  await expect(page.getByRole('button',{name:'Stop recording',exact:true})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Transcribe to draft',exact:true})).toHaveCount(0);
  const lifecycle=await page.evaluate(()=>{const {micCalls,stops,contextsClosed,worklets}=(window as any).__inertVoice;return {micCalls,stops,contextsClosed,worklets};});
  expect(lifecycle).toEqual({micCalls:1,stops:1,contextsClosed:1,worklets:1});
  await page.getByRole('button',{name:'Check local model again',exact:true}).click();
  await expect(page.getByRole('alert')).toContainText('speech model is still loading');
  await expect(page.getByRole('button',{name:'Record microphone',exact:true})).toHaveCount(0);
  expect(calls).toEqual(['GET /health','GET /health']);
  await draftAndQueueUnchanged(page);
});

test('inert voice: cancel pending microphone request stops a late granted track before any worklet or upload',async({page})=>{
  await inertVoiceCapture(page,true);
  const calls:string[]=[];
  await page.route(service+'/**',route=>{
    calls.push(route.request().method()+' '+new URL(route.request().url()).pathname);
    return route.request().method()==='GET'?route.fulfill({headers:cors,json:{status:'ok'}}):route.abort();
  });
  await open(page);
  await page.getByRole('button',{name:'Check local model',exact:true}).click();
  await page.getByRole('button',{name:'Record microphone',exact:true}).click();
  await expect(page.getByText('Waiting for microphone access…', {exact:true})).toBeVisible();
  await expect.poll(()=>page.evaluate(()=>(window as any).__inertVoice.micCalls)).toBe(1);
  await page.getByRole('button',{name:'Cancel microphone request',exact:true}).click();
  await expect(page.getByRole('alert')).toContainText('Microphone request cancelled');
  await page.evaluate(()=>(window as any).__inertVoice.release());
  await expect.poll(()=>page.evaluate(()=>(window as any).__inertVoice.stops)).toBe(1);
  const lifecycle=await page.evaluate(()=>{const {micCalls,stops,contextsClosed,modulesLoaded,worklets}=(window as any).__inertVoice;return {micCalls,stops,contextsClosed,modulesLoaded,worklets};});
  expect(lifecycle).toEqual({micCalls:1,stops:1,contextsClosed:1,modulesLoaded:0,worklets:0});
  await expect(page.getByRole('button',{name:'Record microphone',exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Transcribe to draft',exact:true})).toHaveCount(0);
  expect(calls).toEqual(['GET /health']);
  await draftAndQueueUnchanged(page);
});

test('inert voice: cancel pending model check and its late ready reply cannot override a fresh loading check',async({page})=>{
  await inertVoiceCapture(page);
  let release!:()=>void,finished!:()=>void;
  const held=new Promise<void>(resolve=>{release=resolve;});
  const oldFinished=new Promise<void>(resolve=>{finished=resolve;});
  const calls:string[]=[];
  await page.route(service+'/**',async route=>{
    const method=route.request().method();
    calls.push(method+' '+new URL(route.request().url()).pathname);
    if(method!=='GET')return route.abort();
    if(calls.length===1){
      await held;
      try{await route.fulfill({headers:cors,json:{status:'ok'}});}catch{/* cancelled */}
      finally{finished();}
      return;
    }
    return route.fulfill({status:503,headers:cors,json:{status:'loading'}});
  });
  try{
    await open(page);
    const check=page.getByRole('button',{name:'Check local model',exact:true});
    await check.click();
    await expect.poll(()=>calls.length).toBe(1);
    await page.getByRole('button',{name:'Cancel model check',exact:true}).click();
    await expect(page.getByRole('alert')).toContainText('Model check cancelled. No microphone was accessed.');
    await check.click();
    await expect(page.getByRole('alert')).toContainText('speech model is still loading');
    release();await oldFinished;
    await expect(page.getByRole('alert')).toContainText('speech model is still loading');
    await expect(page.getByRole('button',{name:'Record microphone',exact:true})).toHaveCount(0);
    expect(await page.evaluate(()=>(window as any).__inertVoice.micCalls)).toBe(0);
    expect(calls).toEqual(['GET /health','GET /health']);
    await draftAndQueueUnchanged(page);
  }finally{release();}
});

// Exact same-session consumption fixtures. Use only inert frame injection
// and a deferred synthetic loopback response, never a real device/model.
const voiceConsumptionSession='voice_consumption';
async function setupDeferredDictation(page:Page){
  await inertVoiceCapture(page);
  const outside:string[]=[];
  await page.route('**/*',route=>{
    const origin=new URL(route.request().url()).origin;
    if(origin===new URL(app).origin)return route.continue();
    outside.push(origin);return route.abort();
  });
  await page.addInitScript(id=>{
    localStorage.setItem('ai-agent-settings',JSON.stringify({version:0,state:{
      onboarding_complete:true,shownTips:['tip1','tip2','tip3'],fallbackProviderIds:[],
      modelConfig:{provider:'ollama',model:'voice-consumption-fixture',baseUrl:'http://127.0.0.1:11988',maxTokens:128,temperature:0},
      providerAccessPoints:{ollama:'http://127.0.0.1:11988'},
    }}));
    localStorage.setItem('manus-agent-store',JSON.stringify({version:0,state:{currentSessionId:id,
      sessions:[{id,title:'Synthetic voice ownership fixture',status:'idle',timestamp:1}]}}));
    localStorage.setItem('manus-task-queue-store',JSON.stringify({version:0,state:{runnerEnabled:false,tasks:[]}}));
    const fake={health:0,posts:0,aborted:false,released:false,release:()=>{}};
    (window as any).__voiceConsumption=fake;
    const original=window.fetch.bind(window);
    window.fetch=(input,init)=>{
      const url=new URL(input instanceof Request?input.url:String(input),location.href);
      if(url.origin!=='http://127.0.0.1:8178')return original(input,init);
      if(url.pathname==='/health'&&init?.method==='GET'){
        fake.health++;return Promise.resolve(Response.json({status:'ok'}));
      }
      const file=init?.body instanceof FormData?init.body.get('file'):null;
      if(url.pathname!=='/inference'||init?.method!=='POST'||fake.posts!==0||
        !(file instanceof File)||file.name!=='dictation.wav'||file.type!=='audio/wav'||file.size!==44+4096*2||
        !(init.body instanceof FormData)||init.body.get('response_format')!=='json'||
        init.redirect!=='error'||init.credentials!=='omit'||!init.signal)
        throw Error('Unexpected synthetic speech fixture request');
      fake.posts++;
      init.signal.addEventListener('abort',()=>{fake.aborted=true;},{once:true});
      // Ignore abort deliberately; a reply delivered after explicit draft
      // consumption must still be unable to update the next draft.
      return new Promise<Response>(resolve=>{
        fake.release=()=>{fake.released=true;resolve(Response.json({text:'OLD_TRANSCRIPT'}));};
      });
    };
  },voiceConsumptionSession);
  await page.goto(app);
  const editor=page.getByPlaceholder('Describe your next objective...');
  await expect(editor).toBeVisible();await editor.fill('Typed first.');
  const panel=page.getByRole('region',{name:'Local voice dictation'});
  const read=()=>page.evaluate(()=>{
    const q=JSON.parse(localStorage.getItem('manus-task-queue-store')||'{}').state;
    const a=JSON.parse(localStorage.getItem('manus-agent-store')||'{}').state;
    const t=JSON.parse(localStorage.getItem('manus-transcript-store')||'{}').state;
    const {health,posts,aborted,released}=(window as any).__voiceConsumption;
    return {health,posts,aborted,released,id:a?.currentSessionId,runnerEnabled:q?.runnerEnabled,
      tasks:(q?.tasks??[]).map((item:{status:string;sessionId:string;attachmentCount?:number;error?:string;payload:string})=>
        ({status:item.status,sessionId:item.sessionId,attachmentCount:item.attachmentCount,error:item.error,
          original:item.payload.includes('Typed first.'),oldTranscript:item.payload.includes('OLD_TRANSCRIPT')})),
      userMessages:(t?.messagesBySession?.[a?.currentSessionId]??[]).filter((m:{role:string})=>m.role==='user').length,
    };
  });
  const release=()=>page.evaluate(async()=>{
    (window as any).__voiceConsumption.release();
    await new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())));
  });
  const start=async()=>{
    await page.getByRole('button',{name:'Voice dictation',exact:true}).click();
    await expect(panel).toBeVisible();
    expect(await read()).toMatchObject({health:0,posts:0,aborted:false,runnerEnabled:false,id:voiceConsumptionSession,tasks:[],userMessages:0});
    await panel.getByRole('button',{name:'Check local model',exact:true}).click();
    await panel.getByRole('button',{name:'Record microphone',exact:true}).click();
    await expect(panel.getByRole('button',{name:'Stop recording',exact:true})).toBeVisible();
    await page.evaluate(()=>(window as any).__inertVoice.pushFixture());
    await panel.getByRole('button',{name:'Stop recording',exact:true}).click();
    expect(await read()).toMatchObject({health:1,posts:0,aborted:false,tasks:[]});
    await panel.getByRole('button',{name:'Transcribe to draft',exact:true}).click();
    await expect.poll(async()=>(await read()).posts).toBe(1);
    await expect(panel.getByRole('status')).toContainText('Waiting for the local speech service');
    expect(await read()).toMatchObject({health:1,posts:1,aborted:false,released:false,tasks:[],userMessages:0});
  };
  return {editor,panel,read,release,start,outside};
}
test.describe('same-session explicit draft consumption and deferred dictation',()=>{
  test.use({serviceWorkers:'block'});
  test('successful keyboard Send discards the pending reply before a fresh draft can receive it',async({page})=>{
    const fixture=await setupDeferredDictation(page);
    const {editor,panel,read,release,start,outside}=fixture;
    try{
      await start();
      // No pointer click or session change: outside dismissal cannot make
      // this regression pass instead of the explicit successful Send hook.
      await editor.focus();await editor.press('Enter');
      await expect(editor).toHaveValue('');
      await expect(panel).toHaveCount(0);
      expect(await read()).toMatchObject({health:1,posts:1,aborted:true,released:false,id:voiceConsumptionSession,
        tasks:[{status:'queued',sessionId:voiceConsumptionSession,original:true,oldTranscript:false}],userMessages:1});
      await editor.fill('Fresh draft.');
      await release();
      await expect(editor).toHaveValue('Fresh draft.');
      expect(await read()).toMatchObject({health:1,posts:1,aborted:true,released:true,id:voiceConsumptionSession,
        tasks:[{status:'queued',sessionId:voiceConsumptionSession,original:true,oldTranscript:false}],userMessages:1});
      expect(outside).toEqual([]);
    }finally{if(!page.isClosed())await release();}
  });

  test('keyboard Clear discards the pending reply without submitting or restoring the cleared draft',async({page})=>{
    const {editor,panel,read,release,start,outside}=await setupDeferredDictation(page);
    // Open the ordinary composer options before opening the voice panel.
    const options=page.getByRole('button',{name:'Options',exact:true});
    if(await options.getAttribute('aria-expanded')!=='true')await options.click();
    const clear=page.getByRole('button',{name:'Clear',exact:true});
    await expect(clear).toBeEnabled();
    try{
      await start();
      await clear.focus();await clear.press('Enter');
      await expect(editor).toHaveValue('');
      await expect(panel).toHaveCount(0);
      expect(await read()).toMatchObject({posts:1,aborted:true,released:false,id:voiceConsumptionSession,tasks:[],userMessages:0});
      await editor.fill('Fresh after clear.');
      await release();
      await expect(editor).toHaveValue('Fresh after clear.');
      expect(await read()).toMatchObject({health:1,posts:1,aborted:true,released:true,id:voiceConsumptionSession,tasks:[],userMessages:0});
      expect(outside).toEqual([]);
    }finally{if(!page.isClosed())await release();}
  });

  test('actual attachment staging failure and ordinary typing do not discard the still-owned pending dictation',async({page})=>{
    const {editor,panel,read,release,start,outside}=await setupDeferredDictation(page);
    const capacityOwner='voice_fixture_capacity';
    try{
      // Fill the real bounded in-memory attachment grant capacity, in a
      // disposable synthetic owner and only with one-byte File objects.
      // This makes actual stageAttachmentFiles refuse, not UI preflight.
      await page.evaluate(async owner=>{
        const moduleUrl='/src/tools/attachments/index.ts';
        const {stageAttachmentFiles}=await import(moduleUrl);
        for(let i=0;i<100;i++){
          if(!stageAttachmentFiles(owner,'voice-cap-'+i,[new File(['x'],'capacity-test.txt',{type:'text/plain'})]))
            throw Error('Could not create exact synthetic capacity fixture');
        }
      },capacityOwner);
      await page.getByLabel('Attach text files',{exact:true}).setInputFiles({
        name:'voice-stage.txt',mimeType:'text/plain',buffer:Buffer.from('synthetic stage fixture'),
      });
      await expect(page.getByRole('button',{name:'voice-stage.txt',exact:true})).toBeVisible();
      await expect(page.getByRole('button',{name:'Send objective',exact:true})).toBeEnabled();
      await start();
      await editor.focus();await editor.press('Enter');
      await expect.poll(async()=>(await read()).tasks[0]?.status).toBe('failed');
      await expect(editor).toHaveValue('Typed first.');
      await expect(panel).toBeVisible();
      expect(await read()).toMatchObject({health:1,posts:1,aborted:false,released:false,id:voiceConsumptionSession,
        tasks:[{status:'failed',sessionId:voiceConsumptionSession,attachmentCount:1,
          error:'The original attachment selection is no longer available for this task. Select the files again and submit a new task.',
          original:true,oldTranscript:false}],userMessages:0});
      // Ordinary editing within the same still-owned draft remains allowed;
      // it must not revoke a separately approved pending transcription.
      await editor.focus();await editor.fill('Edited original draft.');
      await expect(panel).toBeVisible();
      expect(await read()).toMatchObject({posts:1,aborted:false,released:false});
      await release();
      await expect(editor).toHaveValue('Edited original draft. OLD_TRANSCRIPT');
      await expect(panel).toHaveCount(0);
      expect(await read()).toMatchObject({health:1,posts:1,released:true,id:voiceConsumptionSession,
        tasks:[{status:'failed',sessionId:voiceConsumptionSession,attachmentCount:1,original:true,oldTranscript:false}],userMessages:0});
      expect(outside).toEqual([]);
    }finally{
      if(!page.isClosed()){
        await release();
        await page.evaluate(async owner=>{
          const moduleUrl='/src/tools/attachments/index.ts';const {revokeSessionAttachments}=await import(moduleUrl);revokeSessionAttachments(owner);
        },capacityOwner);
      }
    }
  });
});

// FreeAPI tests never send a physical recording or make a live network call.
// Exact known fixture routes override a restrictive same-origin-static-only
// route. Record all prohibited requests without logging an audio body.
const freeApiFixtureUrl='https://freeapi.pro/api/transcribe';
type FreeApiFixturePost={keys:string[];format:boolean;credentials:boolean;metadata:boolean};
async function freeApiFixture(page:Page,reply:(index:number)=>Promise<{text:string}>,localReady=false){
  await syntheticMic(page);
  const posts:FreeApiFixturePost[]=[],local:string[]=[],settled:number[]=[];
  const attempted:string[]=[],observed:string[]=[],unexpected:string[]=[];let permitted=0;
  const origin=new URL(app).origin;
  const staticAsset=(request:Request)=>{
    const url=new URL(request.url());
    return url.origin===origin&&['GET','HEAD'].includes(request.method())&&!/^\/api(?:\/|$)/i.test(url.pathname);
  };
  const isLocalFixture=(r:Request)=>(r.url()===service+'/health'&&r.method()==='GET')||
    (localReady&&r.url()===service+'/inference'&&r.method()==='POST');
  page.context().on('request',request=>{
    if(request.url()===freeApiFixtureUrl){
      observed.push(request.method());
      if(!['POST','OPTIONS'].includes(request.method()))unexpected.push('observed unexpected FreeAPI method');
      return;
    }
    if(!staticAsset(request)&&!isLocalFixture(request)&&/^https?:/.test(request.url()))
      unexpected.push('observed unauthorized HTTP request');
  });
  await page.context().route('**/*',route=>{
    if(staticAsset(route.request()))return route.continue();
    unexpected.push('blocked unauthorized context route');return route.abort();
  });
  await page.route('**/*',route=>{
    if(staticAsset(route.request()))return route.continue();
    unexpected.push('blocked unauthorized page route');return route.abort();
  });
  const fixtureCors={...cors,'Access-Control-Allow-Methods':'POST','Access-Control-Allow-Headers':'content-type'};
  await page.route(service+'/health',route=>{
    if(!isLocalFixture(route.request())){unexpected.push('invalid health fixture');return route.abort();}
    local.push('GET /health');
    return localReady?route.fulfill({headers:cors,json:{status:'ok'}}):route.abort();
  });
  if(localReady)await page.route(service+'/inference',route=>{
    if(!isLocalFixture(route.request())){unexpected.push('invalid inference fixture');return route.abort();}
    local.push('POST /inference');
    return route.fulfill({status:500,headers:cors,json:{error:'synthetic local failure'}});
  });
  await page.route(freeApiFixtureUrl,async route=>{
    const request=route.request();attempted.push(request.method());
    if(permitted!==1){unexpected.push('FreeAPI attempt without a fresh fixture permit');return route.abort();}
    if(request.method()==='OPTIONS')return route.fulfill({status:204,headers:fixtureCors});
    if(request.method()!=='POST'){unexpected.push('invalid FreeAPI fixture');return route.abort();}
    permitted=0;
    const body=request.postDataJSON();
    const headers=await request.allHeaders();
    const canonical=typeof body.audio==='string'&&body.audio.startsWith('data:audio/wav;base64,');
    const audio=canonical?Buffer.from(body.audio.slice('data:audio/wav;base64,'.length),'base64'):Buffer.alloc(0);
    posts.push({keys:Object.keys(body).sort(),
      format:audio.length>=8044&&audio.length<=960044&&audio.toString('ascii',0,4)==='RIFF'&&
        audio.toString('ascii',8,16)==='WAVEfmt '&&audio.readUInt16LE(22)===1&&
        audio.readUInt32LE(24)===16000&&audio.readUInt16LE(34)===16&&audio.readUInt32LE(40)===audio.length-44,
      credentials:!!(headers.authorization||headers.cookie||headers.referer),
      metadata:body.filename==='dictation.wav'&&body.mime==='audio/wav'&&body.language==='auto'&&body.model==='turbo',
    });
    const index=posts.length,answer=await reply(index);
    try { await route.fulfill({headers:fixtureCors,json:answer}); } catch {/* cancelled/closed fixture */}
    finally {settled.push(index);}
  });
  const permit=()=>{expect(permitted).toBe(0);permitted=1;};
  const checkTraffic=(postCount:number)=>{
    expect(permitted).toBe(0);expect(unexpected).toEqual([]);
    expect(posts).toHaveLength(postCount);
    expect(attempted.filter(method=>method==='POST')).toHaveLength(postCount);
    expect(observed.filter(method=>method==='POST')).toHaveLength(postCount);
    if(postCount===0){expect(attempted).toEqual([]);expect(observed).toEqual([]);}
  };
  return {posts,local,settled,checkTraffic,permit};
}
async function recordFreeApiReview(page:Page){
  await page.getByRole('button',{name:'Record for FreeAPI review',exact:true}).click();
  await expect(page.getByRole('button',{name:'Stop recording',exact:true})).toBeVisible();
  await page.waitForTimeout(850);
  await page.getByRole('button',{name:'Stop recording',exact:true}).click();
  await expect(page.getByRole('button',{name:'Review FreeAPI cloud transfer',exact:true})).toBeVisible();
  expect(await page.evaluate(()=>(window as any).__testTrack.readyState)).toBe('ended');
}
async function showFreeApiConsent(page:Page){
  await page.getByRole('button',{name:'Review FreeAPI cloud transfer',exact:true}).click();
  const panel=page.getByRole('region',{name:'FreeAPI cloud voice dictation'});
  await expect(panel).toContainText(freeApiFixtureUrl);
  await expect(panel).toContainText('your recording will leave this device');
  await expect(panel).toContainText('cannot independently verify retention');
  await expect(panel).toContainText('never submitted automatically');
  return panel;
}

test('FreeAPI is an optional second-gesture transfer: inactive local service, capture, decline and synthetic click do not POST',async({page})=>{
  const f=await freeApiFixture(page,async()=>({text:'fixture cloud words'}));
  await open(page);
  f.checkTraffic(0);expect(f.local).toEqual([]);
  await page.getByRole('button',{name:'Check local model',exact:true}).click();
  await expect(page.getByRole('alert')).toContainText('Local Whisper unavailable');
  expect(f.local).toEqual(['GET /health']);f.checkTraffic(0);
  expect(await page.evaluate(()=>(window as any).__micCalls)).toBe(0);
  await recordFreeApiReview(page);
  f.checkTraffic(0);expect(f.local).toEqual(['GET /health']);
  let panel=await showFreeApiConsent(page);
  f.checkTraffic(0);await draftAndQueueUnchanged(page);
  await panel.getByRole('button',{name:"Don't send",exact:true}).click();
  await expect(page.getByRole('alert')).toContainText('No new FreeAPI request was made');
  f.checkTraffic(0);
  panel=await showFreeApiConsent(page);
  const send=panel.getByRole('button',{name:'Send this recording to FreeAPI',exact:true});
  // Untrusted script clicks cannot satisfy the final affirmative gesture.
  await send.evaluate(el=>{(el as HTMLButtonElement).click();(el as HTMLButtonElement).click();});
  await expect(send).toBeVisible();f.checkTraffic(0);
  f.permit();await send.click();
  await expect(page.getByPlaceholder('Describe your next objective...')).toHaveValue('Typed first. fixture cloud words');
  f.checkTraffic(1);
  expect(f.posts).toEqual([{keys:['audio','filename','language','mime','model'],format:true,credentials:false,metadata:true}]);
  expect(f.local).toEqual(['GET /health']);
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('manus-task-queue-store')||'{}').state?.tasks?.length||0)).toBe(0);
});

test('FreeAPI cancellation retires the old response and a retry requires a fresh one-shot confirmation',async({page})=>{
  let release!:()=>void;
  const held=new Promise<void>(resolve=>{release=resolve;});
  const f=await freeApiFixture(page,async index=>{
    if(index===1){await held;return {text:'OLD_CLOUD_TRANSCRIPT'};}
    return {text:'fresh cloud words'};
  });
  try{
    await open(page);await recordFreeApiReview(page);
    let panel=await showFreeApiConsent(page);
    f.permit();await panel.getByRole('button',{name:'Send this recording to FreeAPI',exact:true}).click();
    await expect.poll(()=>f.posts.length).toBe(1);
    await panel.getByRole('button',{name:'Cancel FreeAPI transcription',exact:true}).click();
    await expect(page.getByRole('alert')).toContainText('may finish a request it already received');
    await expect(page.getByRole('alert')).toContainText('retry requires new consent');
    await draftAndQueueUnchanged(page);f.checkTraffic(1);
    panel=await showFreeApiConsent(page);f.checkTraffic(1);
    f.permit();await panel.getByRole('button',{name:'Send this recording to FreeAPI',exact:true}).click();
    await expect(page.getByPlaceholder('Describe your next objective...')).toHaveValue('Typed first. fresh cloud words');
    release();await expect.poll(()=>f.settled).toContain(1);
    await expect(page.getByPlaceholder('Describe your next objective...')).toHaveValue('Typed first. fresh cloud words');
    f.checkTraffic(2);expect(f.local).toEqual([]);
    expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('manus-task-queue-store')||'{}').state?.tasks?.length||0)).toBe(0);
  }finally{release();}
});

test('switching sessions while FreeAPI consent is displayed revokes the old clip without sending it',async({page})=>{
  const f=await freeApiFixture(page,async()=>({text:'never'}));
  await open(page);await recordFreeApiReview(page);await showFreeApiConsent(page);
  const session=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('manus-agent-store')||'{}').state?.currentSessionId??null);
  const old=await session();
  await page.keyboard.press('Control+n');await expect.poll(session).not.toBe(old);
  await expect(page.getByRole('region',{name:'FreeAPI cloud voice dictation'})).toHaveCount(0);
  await page.getByRole('button',{name:'Voice dictation',exact:true}).click();
  await expect(page.getByRole('button',{name:'Send this recording to FreeAPI'})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Play recording'})).toHaveCount(0);
  f.checkTraffic(0);expect(f.local).toEqual([]);
});

test('a held FreeAPI response cannot enter a newly selected session',async({page})=>{
  let release!:()=>void;
  const held=new Promise<void>(resolve=>{release=resolve;});
  const f=await freeApiFixture(page,async()=>{await held;return {text:'OLD_CLOUD_TRANSCRIPT'};});
  try{
    await open(page);await recordFreeApiReview(page);
    const panel=await showFreeApiConsent(page);
    f.permit();await panel.getByRole('button',{name:'Send this recording to FreeAPI',exact:true}).click();
    await expect.poll(()=>f.posts.length).toBe(1);
    const session=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('manus-agent-store')||'{}').state?.currentSessionId??null);
    const old=await session();
    await page.keyboard.press('Control+n');await expect.poll(session).not.toBe(old);
    await expect(panel).toHaveCount(0);
    const draft=page.getByPlaceholder('Describe your next objective...');
    const newDraft=await draft.inputValue();
    release();await expect.poll(()=>f.settled).toContain(1);
    await expect(draft).toHaveValue(newDraft);
    expect(newDraft).not.toContain('OLD_CLOUD_TRANSCRIPT');
    await page.getByRole('button',{name:'Voice dictation',exact:true}).click();
    await expect(page.getByRole('button',{name:'Send this recording to FreeAPI'})).toHaveCount(0);
    f.checkTraffic(1);expect(f.local).toEqual([]);
  }finally{release();}
});

test('a failed local transcription does not probe or fall back to the optional FreeAPI provider',async({page})=>{
  const f=await freeApiFixture(page,async()=>({text:'never'}),true);
  await open(page);
  await page.getByRole('button',{name:'Check local model',exact:true}).click();
  await page.getByRole('button',{name:'Record microphone',exact:true}).click();
  await expect(page.getByRole('button',{name:'Stop recording',exact:true})).toBeVisible();
  await page.waitForTimeout(850);
  await page.getByRole('button',{name:'Stop recording',exact:true}).click();
  f.checkTraffic(0);
  await page.getByRole('button',{name:'Transcribe to draft',exact:true}).click();
  await expect(page.getByRole('alert')).toContainText('Your draft is unchanged');
  await expect(page.getByRole('button',{name:'Review FreeAPI cloud transfer'})).toBeVisible();
  f.checkTraffic(0);expect(f.local).toEqual(['GET /health','POST /inference']);
  await draftAndQueueUnchanged(page);
});

function selectedWavFixture(){
  // Synthetic five-second canonical PCM tone. Never a microphone or user file.
  const frames=80_000,buffer=Buffer.alloc(44+frames*2);
  buffer.write('RIFF',0);buffer.writeUInt32LE(buffer.length-8,4);buffer.write('WAVE',8);
  buffer.write('fmt ',12);buffer.writeUInt32LE(16,16);buffer.writeUInt16LE(1,20);buffer.writeUInt16LE(1,22);
  buffer.writeUInt32LE(16000,24);buffer.writeUInt32LE(32000,28);buffer.writeUInt16LE(2,32);buffer.writeUInt16LE(16,34);
  buffer.write('data',36);buffer.writeUInt32LE(frames*2,40);
  for(let i=0;i<frames;i++)buffer.writeInt16LE(Math.round(1800*Math.sin(2*Math.PI*330*i/16000)),44+i*2);
  return buffer;
}
let selectedWavFixtureOrdinal=0;
// Keep the production trusted-change gate: Playwright 1.59.1 buffered files
// dispatch untrusted input/change events. As in the selected PNG suite, use
// a real synthetic file via the co-located Chromium native chooser path.
async function syntheticWavFilePath(bytes:Buffer,name:'private-selected-fixture.wav'|'retired.wav'='private-selected-fixture.wav'){
  expect(bytes.byteLength).toBeGreaterThan(0);expect(bytes.byteLength).toBeLessThanOrEqual(960044);
  const path=test.info().outputPath('selected-wav-input',String(++selectedWavFixtureOrdinal),name);
  expect(selectedWavIsAbsolute(path)).toBe(true);
  await selectedWavMkdir(selectedWavDirname(path),{recursive:true});await selectedWavWriteFile(path,bytes);
  expect(await selectedWavReadFile(path)).toEqual(bytes);return path;
}
// Retain files until the asynchronous browser File read has settled or the
// test has ended. Remove only this test's synthetic WAV fixture directory.
test.afterEach(async({},testInfo)=>{
  await selectedWavRemove(testInfo.outputPath('selected-wav-input'),{recursive:true,force:true});
});
type WavChooserEvent=Readonly<{type:string;trusted:boolean;target:boolean;currentTarget:boolean;connected:boolean}>;
async function ownedWavChooser(page:Page){
  const chooserEvent=page.waitForEvent('filechooser');
  await page.getByRole('button',{name:'Choose local PCM WAV',exact:true}).click();
  const chooser=await chooserEvent,host=await page.getByRole('region',{name:'Local voice dictation'}).elementHandle();
  if(!host)throw Error('Expected the exact current WAV review region');
  expect(chooser.isMultiple()).toBe(false);
  expect(await chooser.element().getAttribute('aria-label')).toBe('Select one canonical local WAV');
  await chooser.element().evaluate((el,review)=>{
    const input=el as HTMLInputElement&{__wavFixtureEvents?:WavChooserEvent[]};
    if(!(input instanceof HTMLInputElement)||input.type!=='file'||input.multiple||!input.isConnected||
        !(review instanceof HTMLElement)||!review.isConnected||!review.contains(input))throw Error('Expected live owned WAV chooser input');
    const events:WavChooserEvent[]=[];Object.defineProperty(input,'__wavFixtureEvents',{value:events});
    // Observe real browser events only; do not dispatch or modify a selection.
    for(const type of ['input','change'])input.addEventListener(type,e=>events.push({type:e.type,trusted:e.isTrusted,
      target:e.target===input,currentTarget:e.currentTarget===input,connected:input.isConnected}),{capture:true,once:true});
  },host);
  return chooser;
}
async function wavChooserEvents(chooser:Awaited<ReturnType<typeof ownedWavChooser>>){
  return chooser.element().evaluate(el=>(el as HTMLInputElement&{__wavFixtureEvents:WavChooserEvent[]}).__wavFixtureEvents);
}
async function chooseCanonicalWav(page:Page,buffer:Buffer){
  const chooser=await ownedWavChooser(page);
  await chooser.setFiles(await syntheticWavFilePath(buffer));
  expect(await wavChooserEvents(chooser)).toEqual([
    {type:'input',trusted:true,target:true,currentTarget:true,connected:true},
    {type:'change',trusted:true,target:true,currentTarget:true,connected:true},
  ]);
  return chooser;
}

test('a selected canonical WAV needs no microphone, then exact explicit local health and transcription',async({page})=>{
  await syntheticMic(page,true);await observeLocalPlayback(page);
  await page.addInitScript(()=>{Object.defineProperty(window,'AudioWorkletNode',{value:undefined,configurable:true});});
  const wav=selectedWavFixture(),requests:string[]=[],unexpected:string[]=[];
  let exactPost=false;
  await page.route('**/*',route=>{
    const request=route.request(),target=new URL(request.url());
    if(target.origin===new URL(app).origin&&['GET','HEAD'].includes(request.method())&&!/^\/api(?:\/|$)/.test(target.pathname))return route.continue();
    if(request.url()===service+'/health'&&request.method()==='GET'){
      requests.push('GET /health');return route.fulfill({headers:cors,json:{status:'ok'}});
    }
    if(request.url()===service+'/inference'&&request.method()==='POST'){
      requests.push('POST /inference');
      const body=request.postDataBuffer(),headers=request.headers();
      exactPost=!!body&&body.indexOf(wav)>=0&&body.includes(Buffer.from('filename="dictation.wav"'))&&
        !body.includes(Buffer.from('private-selected-fixture.wav'))&&!headers.authorization&&!headers.cookie;
      return route.fulfill({headers:cors,json:{text:'selected local words'}});
    }
    unexpected.push(request.method()+' '+target.origin+target.pathname);return route.abort();
  });
  await open(page);
  const panel=page.getByRole('region',{name:'Local voice dictation'});
  const choose=panel.getByRole('button',{name:'Choose local PCM WAV',exact:true});
  await expect(panel.getByRole('button',{name:'Check local model',exact:true})).toBeDisabled();
  await expect(choose).toBeEnabled();expect(requests).toEqual([]);
  await choose.evaluate(el=>(el as HTMLButtonElement).click());
  await expect(choose).toBeEnabled();await draftAndQueueUnchanged(page);
  const wrong=Buffer.from(wav);wrong[36]=99;
  await chooseCanonicalWav(page,wrong);
  await expect(panel.getByText(/Choose a canonical mono 16 kHz/)).toBeVisible();
  await expect(choose).toBeEnabled();expect(requests).toEqual([]);
  await chooseCanonicalWav(page,wav);
  await expect(panel.getByText(/Selected local WAV · exact PCM/)).toBeVisible();
  expect(requests).toEqual([]);await draftAndQueueUnchanged(page);
  expect(await page.evaluate(()=>(window as any).__micCalls)).toBe(0);
  await panel.getByRole('button',{name:'Play recording',exact:true}).click();
  await expect.poll(async()=>(await playbackStatus(page)).plays).toBe(1);
  await expect(panel.getByRole('button',{name:'Stop playback',exact:true})).toBeVisible();
  await panel.getByRole('button',{name:'Stop playback',exact:true}).click();
  await expect.poll(async()=>(await playbackStatus(page)).revoked).toBe(1);
  expect(requests).toEqual([]);
  const check=panel.getByRole('button',{name:'Check local speech model for this WAV',exact:true});
  await check.evaluate(el=>(el as HTMLButtonElement).click());await expect(check).toBeVisible();
  expect(requests).toEqual([]);
  await check.click();
  const transcribe=panel.getByRole('button',{name:'Transcribe to draft',exact:true});
  await expect(transcribe).toBeEnabled();expect(requests).toEqual(['GET /health']);
  await transcribe.evaluate(el=>(el as HTMLButtonElement).click());await expect(transcribe).toBeVisible();
  expect(requests).toEqual(['GET /health']);await draftAndQueueUnchanged(page);
  await transcribe.click();
  await expect(page.getByPlaceholder('Describe your next objective...')).toHaveValue('Typed first. selected local words');
  expect(requests).toEqual(['GET /health','POST /inference']);expect(exactPost).toBe(true);
  expect(await page.evaluate(()=>(window as any).__micCalls)).toBe(0);
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('manus-task-queue-store')||'{}').state?.tasks?.length||0)).toBe(0);
  expect(unexpected).toEqual([]);
});

test('selected WAV retires an old chooser and needs fresh exact FreeAPI consent without local or microphone traffic',async({page})=>{
  await syntheticMic(page,true);
  const wav=selectedWavFixture(),posts:string[]=[],unexpected:string[]=[];let exact=false;
  await page.addInitScript(()=>{
    localStorage.setItem('manus-agent-store',JSON.stringify({version:0,state:{
      sessions:[{id:'wav-a',title:'WAV A',status:'idle',timestamp:1},{id:'wav-b',title:'WAV B',status:'idle',timestamp:2}],
      currentSessionId:'wav-a',
    }}));
  });
  await page.route('**/*',route=>{
    const request=route.request(),target=new URL(request.url());
    if(target.origin===new URL(app).origin&&['GET','HEAD'].includes(request.method())&&!/^\/api(?:\/|$)/.test(target.pathname))return route.continue();
    if(request.url()===freeApiFixtureUrl&&request.method()==='OPTIONS')
      return route.fulfill({status:204,headers:{...cors,'Access-Control-Allow-Methods':'POST','Access-Control-Allow-Headers':'content-type'}});
    if(request.url()===freeApiFixtureUrl&&request.method()==='POST'){
      const body=request.postDataJSON();posts.push('POST');
      exact=body?.audio==='data:audio/wav;base64,'+wav.toString('base64')&&body.filename==='dictation.wav'&&
        body.mime==='audio/wav'&&body.language==='auto'&&body.model==='turbo'&&
        Object.keys(body).sort().join(',')==='audio,filename,language,mime,model'&&!request.headers().authorization&&!request.headers().cookie;
      return route.fulfill({headers:cors,json:{text:'selected cloud words'}});
    }
    unexpected.push(request.method()+' '+target.origin+target.pathname);return route.abort();
  });
  await open(page);
  const retired=await ownedWavChooser(page),oldInput=retired.element();
  expect(await oldInput.evaluate(input=>input.isConnected)).toBe(true);
  await page.evaluate(async()=>{
    const modulePath='/src/store/useAgentStore.ts';const {useAgentStore}=await import(modulePath);
    if(useAgentStore.getState().currentSessionId!=='wav-a')throw Error('Wrong synthetic owner');
    useAgentStore.getState().setCurrentSession('wav-b');useAgentStore.getState().setCurrentSession('wav-a');
  });
  await expect(page.getByRole('region',{name:'Local voice dictation'})).toHaveCount(0);
  expect(await oldInput.evaluate(input=>input.isConnected)).toBe(false);
  // The retired input may be refused by Chromium. Even if events arrive,
  // they cannot identify a connected owned input or revive its permission.
  const retiredPath=await syntheticWavFilePath(wav,'retired.wav');
  try{await retired.setFiles(retiredPath,{timeout:2000});}
  catch(error){expect(String(error)).toMatch(/detached|not attached|not connected|timeout/i);}
  expect((await wavChooserEvents(retired)).every(event=>!event.connected&&event.target&&event.currentTarget)).toBe(true);
  await expect(page.getByRole('region',{name:'Local voice dictation'})).toHaveCount(0);
  await expect(page.getByText(/Selected local WAV · exact PCM/)).toHaveCount(0);
  expect(posts).toEqual([]);expect(unexpected).toEqual([]);
  expect(await page.evaluate(()=>(window as any).__micCalls)).toBe(0);
  await page.getByRole('button',{name:'Voice dictation',exact:true}).click();
  const fresh=await chooseCanonicalWav(page,wav);
  expect(await fresh.element().evaluate((input,old)=>input!==old,oldInput)).toBe(true);
  await expect(page.getByText(/Selected local WAV · exact PCM/)).toBeVisible();expect(posts).toEqual([]);
  let panel=await showFreeApiConsent(page);
  await panel.getByRole('button',{name:"Don't send",exact:true}).click();
  await expect(page.getByText(/No new FreeAPI request was made/)).toBeVisible();expect(posts).toEqual([]);
  panel=await showFreeApiConsent(page);
  const send=panel.getByRole('button',{name:'Send this recording to FreeAPI',exact:true});
  await send.evaluate(el=>(el as HTMLButtonElement).click());
  await expect(send).toBeVisible();expect(posts).toEqual([]);
  await send.click();
  await expect(page.getByPlaceholder('Describe your next objective...')).toHaveValue('Typed first. selected cloud words');
  expect(posts).toEqual(['POST']);expect(exact).toBe(true);expect(unexpected).toEqual([]);
  expect(await page.evaluate(()=>(window as any).__micCalls)).toBe(0);
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('manus-task-queue-store')||'{}').state?.tasks?.length||0)).toBe(0);
});
