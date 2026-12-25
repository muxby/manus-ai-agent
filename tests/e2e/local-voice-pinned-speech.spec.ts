// Separate opt-in live acceptance. Real public-domain nonmusical clip,
// fake-device Chromium, owned verification listener and one real local
// pinned Whisper subprocess. No synthetic response or private trace.
import { test, expect, type Page } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ENABLED, APP_ORIGIN, WHISPER_ORIGIN, WHISPER_BACKEND_ORIGIN, WHISPER_BACKEND_PORT, DRAFT_PREFIX, loadPinnedInputs,
  exactFakeMicFlags, requireVoice, checkedRecognition, exactDraft, voiceRequest, sha256,
  whisperServerArgs, validatePinnedSample, type PinnedInputs } from '../fixtures/pinnedVoiceAcceptance';
import { markVoiceStage,markRecognitionDiagnostic } from '../fixtures/pinnedVoiceDiagnostics';
import { recognitionFacts } from '../fixtures/pinnedVoiceRecognitionDiagnostic';
import { originalSampleBaseline } from '../fixtures/pinnedVoiceRecognitionBaseline';
import { startWireReceiver, type WireReceiver } from '../fixtures/pinnedVoiceWire';
import { fixedMicAlert,micStateTimeout,type WorkletObservation } from '../fixtures/pinnedVoiceMicState';
import { directMicDiagnostic,directMicNeeded } from '../fixtures/pinnedVoiceDirectMic';

test.skip(process.env[ENABLED]!=='1','Explicit pinned public-domain local Whisper acceptance only.');
test.beforeAll(()=>markVoiceStage('browser-fixture-launch'));
const delay=(ms:number)=>new Promise<void>(done=>setTimeout(done,ms));

async function requirePortFree(port:number):Promise<void>{
  requireVoice(port===8178||port===WHISPER_BACKEND_PORT,'exact owned ports');
  const probe=createServer();
  await new Promise<void>((done,reject)=>{
    probe.once('error',()=>reject(Error('Pinned speech port is not available.')));
    probe.listen({host:'127.0.0.1',port,exclusive:true},()=>probe.close(error=>error?reject(Error('Could not release local port preflight.')):done()));
  });
}
function executableMatches(pid:number|undefined,exe:string):boolean {
  try{return !!pid&&readlinkSync('/proc/'+pid+'/exe')===exe;}catch{return false;}
}
function ownedLoopbackListener(pid:number|undefined,exe:string,listenPort:number):boolean{
  try{
    if(!pid||!executableMatches(pid,exe))return false;
    const sockets=new Set(readdirSync('/proc/'+pid+'/fd').flatMap(fd=>{
      try{return [readlinkSync('/proc/'+pid+'/fd/'+fd)]}catch{return []}
    }));
    const port=listenPort.toString(16).toUpperCase().padStart(4,'0');
    const listeners=(['tcp','tcp6'] as const).flatMap(file=>readFileSync('/proc/self/net/'+file,'utf8').trim().split('\n').slice(1)
      .map(row=>row.trim().split(/\s+/)).filter(fields=>fields[1]?.endsWith(':'+port)&&fields[3]==='0A'));
    return listeners.length===1&&listeners[0][1]==='0100007F:'+port&&sockets.has('socket:['+listeners[0][9]+']');
  }catch{return false}
}
function ownedBackend(server:ChildProcess,inputs:PinnedInputs):boolean{
  return server.exitCode===null&&server.signalCode===null&&ownedLoopbackListener(server.pid,inputs.server,WHISPER_BACKEND_PORT);
}
async function startServer(inputs:PinnedInputs,work:string):Promise<ChildProcess>{
  requireVoice(process.getuid!==undefined&&process.getuid()!==0,'unprivileged server process');
  markVoiceStage('whisper-port-preflight');
  await requirePortFree(WHISPER_BACKEND_PORT);await requirePortFree(8178);
  const publicDir=join(work,'empty-public');
  mkdirSync(publicDir,{mode:0o700});
  markVoiceStage('whisper-spawn');
  const server=spawn(inputs.server,whisperServerArgs(inputs,publicDir),{cwd:work,stdio:'ignore',shell:false,
    env:{PATH:'/usr/local/bin:/usr/bin:/bin',HOME:work,TMPDIR:work,LANG:'C.UTF-8',LC_ALL:'C.UTF-8'}});
  let failed=false;server.on('error',()=>{failed=true});
  try{
    const deadline=Date.now()+30_000;
    markVoiceStage('whisper-executable-identity');
    let exeSeen=false,listenerSeen=false;
    while(Date.now()<deadline){
      requireVoice(!failed&&server.exitCode===null&&server.signalCode===null,'owned server still running');
      if(!exeSeen&&executableMatches(server.pid,inputs.server)){exeSeen=true;markVoiceStage('whisper-listener-identity');}
      if(ownedBackend(server,inputs)){
        if(!listenerSeen){listenerSeen=true;markVoiceStage('whisper-health-response');}
        try{
          const response=await fetch(WHISPER_BACKEND_ORIGIN+'/health',{redirect:'error',credentials:'omit',signal:AbortSignal.timeout(1000)});
          if(response.ok&&response.headers.get('content-type')?.startsWith('application/json')){
            const body=await response.text();
            if(body.length<=1024&&JSON.parse(body).status==='ok'&&ownedBackend(server,inputs))return server;
          }
        }catch{/* bounded lookup while exact model loads */}
      }
      await delay(250);
    }
    throw Error('Pinned local voice acceptance refused: real model health did not become ready.');
  }catch(error){await stopServer(server);throw error}
}
async function stopServer(server:ChildProcess){
  if(!server.pid||server.exitCode!==null||server.signalCode!==null)return;
  const exited=new Promise<void>(done=>server.once('exit',()=>done()));
  server.kill('SIGTERM');await Promise.race([exited,delay(2000)]);
  if(server.exitCode===null&&server.signalCode===null){server.kill('SIGKILL');await Promise.race([exited,delay(2000)]);}
  requireVoice(server.exitCode!==null||server.signalCode!==null,'owned server cleanup');
}
async function routePolicy(page:Page,backend:()=>boolean,receiver:()=>boolean){
  const calls:string[]=[];let unexpected=0;
  await page.route('**/*',async route=>{
    const request=route.request(),kind=voiceRequest(request.method(),request.url());
    if(kind==='app')return route.continue();
    if((kind==='health'||kind==='inference')&&backend()&&receiver()){
      // CDP request.postDataBuffer can omit multipart Blob bytes. Route
      // only enforces network policy; actual receiver verifies the real wire.
      calls.push(kind==='health'?'GET /health':'POST /inference');return route.continue();
    }
    unexpected++;markVoiceStage('browser-route-policy',true);return route.abort();
  });
  return {calls,unexpected:()=>unexpected};
}

const WORKLET_PATH='/src/agent-core/voice/pcm-capture.js';
function observeWorklet(page:Page) {
  let active=false, seen:WorkletObservation={requested:false,served:false,httpRefused:false};
  const matches=(url:string)=>{
    try{const u=new URL(url);return u.origin===APP_ORIGIN&&u.pathname===WORKLET_PATH;}catch{return false}
  };
  page.on('request',r=>{
    if(!active||r.method()!=='GET'||!matches(r.url()))return;
    seen.requested=true;
    markVoiceStage('mic-worklet-request');
  });
  page.on('response',r=>{
    if(!active||!matches(r.url()))return;
    const mime=r.headers()['content-type']?.split(';',1)[0].trim();
    if(r.ok()&&(mime==='text/javascript'||mime==='application/javascript')){
      seen.served=true;markVoiceStage('mic-worklet-response');
    }else{seen.httpRefused=true;}
  });
  return {begin(){seen={requested:false,served:false,httpRefused:false};active=true;},finish(){active=false;},snapshot:()=>({...seen})};
}
class MicStageError extends Error {
  constructor(readonly stage:Parameters<typeof markVoiceStage>[0]){super('Pinned real microphone capture state refused.');}
}
function micRefused(stage:Parameters<typeof markVoiceStage>[0]):never {
  markVoiceStage(stage,true);
  throw new MicStageError(stage);
}
async function passiveMicPreflight(page:Page) {
  markVoiceStage('mic-api-preflight');
  const observed=await page.evaluate(async()=>{
    let permission:'granted'|'denied'|'prompt'|'unknown'='unknown';
    try{
      permission=await Promise.race([
        navigator.permissions.query({name:'microphone' as PermissionName}).then(p=>p.state),
        new Promise<'unknown'>(resolve=>setTimeout(()=>resolve('unknown'),1000))
      ]);
    }catch{/* Query unsupported. Never enumerate devices or access a mic here. */}
    return {hidden:document.hidden,permission,supported:window.isSecureContext&&
      typeof navigator.mediaDevices?.getUserMedia==='function'&&typeof AudioContext==='function'&&typeof AudioWorkletNode==='function'};
  });
  if(observed.hidden)micRefused('mic-document-hidden');
  if(!observed.supported)micRefused('mic-api-unavailable');
  if(observed.permission==='denied')micRefused('mic-permission-denied');
}
async function waitForRealRecording(page:Page,worklet:ReturnType<typeof observeWorklet>) {
  // Product startup races against its own 15-second deadline. Playwright's
  // ordinary 5-second expect would abandon a still-valid capture request.
  // This bounded wait observes actual state/error, never relaxes success.
  const panel=page.getByRole('region',{name:'Local voice dictation'});
  const stop=panel.getByRole('button',{name:'Stop recording',exact:true});
  const discard=panel.getByRole('button',{name:'Discard recording',exact:true});
  let waited=false;const deadline=Date.now()+18000;
  while(Date.now()<deadline){
    if(!await panel.isVisible()){
      if(await page.evaluate(()=>document.hidden))micRefused('mic-document-hidden');
      micRefused('mic-panel-closed');
    }
    const alerts=await panel.getByRole('alert').allTextContents();
    if(alerts.length){
      const mapped=fixedMicAlert(alerts[0].trim(),worklet.snapshot());
      micRefused(mapped); // only fixed classification, never actual alert text
    }
    if(await stop.isVisible()&&await discard.isVisible())return;
    const waiting=await panel.getByRole('status').allTextContents();
    if(!waited&&waiting.some(text=>text.trim()==='Waiting for microphone access…')){
      waited=true;
      if(!worklet.snapshot().requested)markVoiceStage('mic-waiting-state');
    }
    await delay(150);
  }
  micRefused(micStateTimeout(waited,worklet.snapshot()));
}

async function openDraft(page:Page){
  markVoiceStage('app-navigation');await page.goto(APP_ORIGIN);
  markVoiceStage('onboarding-skip');await page.getByRole('button',{name:/skip setup/i}).click();
  markVoiceStage('composer-draft');const draft=page.getByPlaceholder('Describe your next objective...');
  await draft.fill(DRAFT_PREFIX);
  markVoiceStage('dictation-panel');await page.getByRole('button',{name:'Voice dictation',exact:true}).click();
  return draft;
}
async function queuedCount(page:Page):Promise<number>{
  return page.evaluate(()=>JSON.parse(localStorage.getItem('manus-task-queue-store')||'{}').state?.tasks?.length||0);
}

test('pinned public-domain speech uses real local Whisper and inserts only the recognized draft',async({page,browser})=>{
  markVoiceStage('fixture-identity-recheck');
  const inputs=loadPinnedInputs();
  const reference=readFileSync(inputs.sample);validatePinnedSample(reference);
  markVoiceStage('cdp-fake-media');
  const cdp=await browser.newBrowserCDPSession();
  try{exactFakeMicFlags((await cdp.send('Browser.getBrowserCommandLine')).arguments,inputs.sample);}
  finally{await cdp.detach();}
  const work=mkdtempSync(join(tmpdir(),'manus-pinned-voice-'));
  let server:ChildProcess|undefined,wire:WireReceiver|undefined,accepted=false;
  try{
    server=await startServer(inputs,work);
    const backend=()=>!!server&&ownedBackend(server,inputs);
    const workerExe=realpathSync(process.execPath);
    const receiver=()=>ownedLoopbackListener(process.pid,workerExe,8178);
    markVoiceStage('wire-receiver-listener');
    wire=await startWireReceiver(backend,receiver,reference);
    const trace=await routePolicy(page,backend,receiver);
    const worklet=observeWorklet(page);
    const draft=await openDraft(page);
    expect(trace.calls).toEqual([]);expect(wire.calls()).toEqual([]);
    expect(await queuedCount(page)).toBe(0);
    markVoiceStage('first-explicit-health');
    expect(trace.unexpected()).toBe(0);wire.arm('health');
    await page.getByRole('button',{name:'Check local model',exact:true}).click();
    await expect(page.getByRole('button',{name:'Record microphone',exact:true})).toBeVisible();
    expect(trace.calls).toEqual(['GET /health']);expect(wire.calls()).toEqual(['GET /health']);
    await passiveMicPreflight(page);
    markVoiceStage('first-record-start');worklet.begin();
    await page.getByRole('button',{name:'Record microphone',exact:true}).click();
    markVoiceStage('first-record-await-state');
    try{await waitForRealRecording(page,worklet);}
    catch(error){
      worklet.finish();
      // Diagnose only a failed primary first input in a separate disposable
      // browser. Regardless of the diagnostic result, the original test fails.
      if(error instanceof MicStageError&&directMicNeeded(error.stage))await directMicDiagnostic(inputs);
      throw error;
    }
    worklet.finish();
    markVoiceStage('first-record-duration');
    await page.waitForTimeout(11800); // exact 11s immutable clip, no loop
    markVoiceStage('first-stop-review');
    await page.getByRole('button',{name:'Stop recording',exact:true}).click();
    await expect(page.getByRole('region',{name:'Local voice dictation'}).getByRole('status')).toContainText('Mic off.');
    expect(trace.calls).toEqual(['GET /health']);expect(wire.calls()).toEqual(['GET /health']);
    expect(await draft.inputValue()===DRAFT_PREFIX).toBe(true);
    markVoiceStage('explicit-transcribe');
    const pending=page.waitForResponse(r=>r.url()===WHISPER_ORIGIN+'/inference'&&r.request().method()==='POST',{timeout:95_000});
    expect(trace.unexpected()).toBe(0);wire.arm('inference');
    await page.getByRole('button',{name:'Transcribe to draft',exact:true}).click();
    const response=await pending;
    markVoiceStage('browser-response');
    expect(response.ok()).toBe(true);
    const body=await response.body();
    requireVoice(body.length>0&&body.length<=32768&&response.headers()['content-type']?.startsWith('application/json'),'bounded real Whisper response');
    requireVoice(wire.responseHash()!==undefined&&sha256(body)===wire.responseHash(),'browser received exact real Whisper response bytes');
    markVoiceStage('recognition-anchors');
    let recognized:string;
    try{recognized=checkedRecognition(JSON.parse(body.toString('utf8')));}
    catch{
      // The original strict app oracle has failed. Only fixed metadata can
      // leave this failure path; the independent exact-WAV baseline cannot
      // alter the primary response, draft, real browser POST count or result.
      const facts=recognitionFacts(body),signal=wire.signalFacts();
      markRecognitionDiagnostic(facts,signal,{state:'not-run',recognition:null});
      const baseline=await originalSampleBaseline(reference,backend);
      markRecognitionDiagnostic(facts,signal,baseline);
      throw Error('Real public-domain speech recognition did not pass the fixed oracle.');
    }
    markVoiceStage('exact-draft');
    await expect.poll(async()=>exactDraft(await draft.inputValue(),recognized),{timeout:5000,message:'actual response exactly inserted into the existing draft'}).toBe(true);
    expect(trace.calls).toEqual(['GET /health','POST /inference']);
    expect(wire.calls()).toEqual(['GET /health','POST /inference']);
    expect(wire.frames()>=160000&&wire.frames()<=224000).toBe(true);
    expect(trace.unexpected()).toBe(0);expect(wire.unexpected()).toBe(0);expect(await queuedCount(page)).toBe(0);
    expect(backend()&&receiver()).toBe(true);
    // Separate explicit discard: no POST arm, even if the fake file ends.
    markVoiceStage('discard-panel');await page.getByRole('button',{name:'Voice dictation',exact:true}).click();
    markVoiceStage('discard-health');expect(trace.unexpected()).toBe(0);wire.arm('health');
    await page.getByRole('button',{name:'Check local model',exact:true}).click();
    await passiveMicPreflight(page);
    markVoiceStage('discard-record-start');worklet.begin();
    await page.getByRole('button',{name:'Record microphone',exact:true}).click();
    markVoiceStage('discard-record-await-state');
    await waitForRealRecording(page,worklet);worklet.finish();
    markVoiceStage('discard-action');await page.getByRole('button',{name:'Discard recording',exact:true}).click();
    expect(await draft.inputValue()===DRAFT_PREFIX+' '+recognized).toBe(true);
    expect(trace.calls).toEqual(['GET /health','POST /inference','GET /health']);
    expect(wire.calls()).toEqual(['GET /health','POST /inference','GET /health']);
    expect(trace.unexpected()).toBe(0);expect(wire.unexpected()).toBe(0);expect(await queuedCount(page)).toBe(0);
    markVoiceStage('final-fixture-identity');loadPinnedInputs();
    expect(backend()&&receiver()).toBe(true);
    accepted=true;
  }finally{
    if(accepted)markVoiceStage('cleanup');
    let failed=false;
    await page.close().catch(()=>{failed=true;});
    if(wire)await wire.close().catch(()=>{failed=true;});
    if(server)await stopServer(server).catch(()=>{failed=true;});
    try{rmSync(work,{recursive:true,force:true});}catch{failed=true;}
    requireVoice(!failed,'owned fixture cleanup');
    if(accepted)markVoiceStage('test-complete');
  }
});
