import { test, expect, type Page } from '@playwright/test';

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
    await body.focus();await page.keyboard.press('End');
    await expect.poll(()=>body.evaluate(el=>el.scrollTop)).toBeGreaterThan(0);
    await hitTargets();
    await check.click();
    await expect(panel.getByRole('status')).toContainText('Checking the fixed local speech service');
    await expect.poll(()=>body.evaluate(el=>el.scrollTop)).toBe(0);
    await expect(panel.getByRole('status')).toBeInViewport();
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
// audio frames, playback, speech generation or inference request. It only
// exposes the track lifecycle and the setup methods the recorder calls.
async function inertVoiceCapture(page:Page, pendingPermission=false) {
  await page.route('**/*',route=>new URL(route.request().url()).origin===new URL(app).origin?route.continue():route.abort());
  await page.addInitScript(pending=>{
    const state={micCalls:0,stops:0,contextsClosed:0,modulesLoaded:0,worklets:0,release:()=>{},end:()=>{}};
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
      constructor(){state.worklets++;}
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
