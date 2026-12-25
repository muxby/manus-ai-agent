// Separate opt-in live acceptance, never part of regular mocked/synthetic
// browser smoke. Uses only the historical public-domain nonmusical clip,
// fake-device Chromium and one owned verified Whisper process on loopback.
import { test, expect, type Page } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, readlinkSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ENABLED, APP_ORIGIN, WHISPER_ORIGIN, DRAFT_PREFIX, loadPinnedInputs,
  exactFakeMicFlags, requireVoice, pcmFrames, checkedRecognition, exactDraft, voiceRequest,
  whisperServerArgs, type PinnedInputs } from '../fixtures/pinnedVoiceAcceptance';

test.skip(process.env[ENABLED]!=='1','Explicit pinned public-domain local Whisper acceptance only.');
const delay=(ms:number)=>new Promise<void>(done=>setTimeout(done,ms));

async function requirePortFree():Promise<void>{
  const probe=createServer();
  await new Promise<void>((done,reject)=>{
    probe.once('error',()=>reject(Error('Pinned Whisper port is not available.')));
    probe.listen({host:'127.0.0.1',port:8178,exclusive:true},()=>probe.close(error=>error?reject(Error('Could not release local port preflight.')):done()));
  });
}
function ownedListener(child:ChildProcess,inputs:PinnedInputs):boolean{
  try{
    if (!child.pid||child.exitCode!==null||readlinkSync('/proc/'+child.pid+'/exe')!==inputs.server)return false;
    const sockets=new Set(readdirSync('/proc/'+child.pid+'/fd').flatMap(fd=>{
      try{return [readlinkSync('/proc/'+child.pid+'/fd/'+fd)]}catch{return []}
    }));
    const port=(8178).toString(16).toUpperCase().padStart(4,'0');
    const listeners=(['tcp','tcp6'] as const).flatMap(file=>readFileSync('/proc/self/net/'+file,'utf8').trim().split('\n').slice(1)
      .map(row=>row.trim().split(/\s+/)).filter(fields=>fields[1]?.endsWith(':'+port)&&fields[3]==='0A'));
    return listeners.length===1&&listeners[0][1]==='0100007F:'+port&&sockets.has('socket:['+listeners[0][9]+']');
  }catch{return false}
}
async function startServer(inputs:PinnedInputs,work:string):Promise<ChildProcess>{
  requireVoice(process.getuid!==undefined&&process.getuid()!==0,'unprivileged server process');
  await requirePortFree();
  const publicDir=join(work,'empty-public');
  mkdirSync(publicDir,{mode:0o700});
  const server=spawn(inputs.server,whisperServerArgs(inputs,publicDir),{cwd:work,stdio:'ignore',shell:false,
    env:{PATH:'/usr/local/bin:/usr/bin:/bin',HOME:work,TMPDIR:work,LANG:'C.UTF-8',LC_ALL:'C.UTF-8'}});
  let failed=false;server.on('error',()=>{failed=true});
  try{
    const deadline=Date.now()+30_000;
    while(Date.now()<deadline){
      requireVoice(!failed&&server.exitCode===null&&server.signalCode===null,'owned server still running');
      if(ownedListener(server,inputs)){
        try{
          const response=await fetch(WHISPER_ORIGIN+'/health',{redirect:'error',credentials:'omit',signal:AbortSignal.timeout(1000)});
          if(response.ok&&response.headers.get('content-type')?.startsWith('application/json')){
            const body=await response.text();
            if(body.length<=1024&&JSON.parse(body).status==='ok'&&ownedListener(server,inputs))return server;
          }
        }catch{/* bounded lookup while model loads */}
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
async function captureTrace(page:Page,server:ChildProcess,inputs:PinnedInputs){
  const calls:string[]=[];let unexpected=0,verifiedFrames=0;
  await page.route('**/*',async route=>{
    const request=route.request(),kind=voiceRequest(request.method(),request.url());
    if(kind==='app')return route.continue();
    if(kind==='health'&&ownedListener(server,inputs)){calls.push('GET /health');return route.continue();}
    if(kind==='inference'&&ownedListener(server,inputs)){
      try{
        const body=request.postDataBuffer(),contentType=request.headers()['content-type'];
        requireVoice(body&&body.length<=1024000&&contentType?.startsWith('multipart/form-data;'),'bounded real multipart');
        const form=await new Response(Uint8Array.from(body),{headers:{'content-type':contentType}}).formData();
        const file=form.get('file');
        requireVoice([...form.keys()].sort().join(',')==='file,response_format'&&form.get('response_format')==='json'
          &&file&&typeof file!=='string'&&file.name==='dictation.wav'&&file.type==='audio/wav','exact approved WAV multipart');
        verifiedFrames=pcmFrames(new Uint8Array(await file.arrayBuffer()));
        requireVoice(verifiedFrames>=160000&&verifiedFrames<=224000,'full one-pass recording duration');
        calls.push('POST /inference');return route.continue();
      }catch{unexpected++;return route.abort();}
    }
    unexpected++;return route.abort();
  });
  return {calls,unexpected:()=>unexpected,frames:()=>verifiedFrames};
}
async function openDraft(page:Page){
  await page.goto(APP_ORIGIN);
  await page.getByRole('button',{name:/skip setup/i}).click();
  const draft=page.getByPlaceholder('Describe your next objective...');
  await draft.fill(DRAFT_PREFIX);
  await page.getByRole('button',{name:'Voice dictation',exact:true}).click();
  return draft;
}
async function queuedCount(page:Page):Promise<number>{
  return page.evaluate(()=>JSON.parse(localStorage.getItem('manus-task-queue-store')||'{}').state?.tasks?.length||0);
}

test('pinned public-domain speech uses real local Whisper and inserts only the recognized draft',async({page,browser})=>{
  // Config validates fixture identities before browser startup; repeat here
  // and verify the actual Chromium launch flags before any capture gesture.
  const inputs=loadPinnedInputs();
  const cdp=await browser.newBrowserCDPSession();
  try{exactFakeMicFlags((await cdp.send('Browser.getBrowserCommandLine')).arguments,inputs.sample);}
  finally{await cdp.detach();}
  const work=mkdtempSync(join(tmpdir(),'manus-pinned-voice-'));
  let server:ChildProcess|undefined;
  try{
    server=await startServer(inputs,work);
    const trace=await captureTrace(page,server,inputs);
    const draft=await openDraft(page);
    expect(trace.calls).toEqual([]);
    expect(await queuedCount(page)).toBe(0);
    await page.getByRole('button',{name:'Check local model',exact:true}).click();
    await expect(page.getByRole('button',{name:'Record microphone',exact:true})).toBeVisible();
    expect(trace.calls).toEqual(['GET /health']);
    await page.getByRole('button',{name:'Record microphone',exact:true}).click();
    await expect(page.getByRole('button',{name:'Stop recording',exact:true})).toBeVisible();
    await page.waitForTimeout(11800); // 11s immutable clip; no loop
    await page.getByRole('button',{name:'Stop recording',exact:true}).click();
    await expect(page.getByRole('region',{name:'Local voice dictation'}).getByRole('status')).toContainText('Mic off.');
    expect(trace.calls).toEqual(['GET /health']);
    expect(await draft.inputValue()===DRAFT_PREFIX).toBe(true);
    // Observe the real provider response; no substitution or normalization of
    // product output. Assertion failures contain only bounded metadata/booleans.
    const pending=page.waitForResponse(r=>r.url()===WHISPER_ORIGIN+'/inference'&&r.request().method()==='POST',{timeout:95_000});
    await page.getByRole('button',{name:'Transcribe to draft',exact:true}).click();
    const response=await pending;
    expect(response.ok()).toBe(true);
    const wire=await response.body();
    requireVoice(wire.length>0&&wire.length<=32768&&response.headers()['content-type']?.startsWith('application/json'),'bounded real Whisper response');
    let recognized:string;
    try{recognized=checkedRecognition(JSON.parse(wire.toString('utf8')));}
    catch{throw Error('Real public-domain speech recognition did not pass the fixed oracle.');}
    await expect.poll(async()=>exactDraft(await draft.inputValue(),recognized),{timeout:5000,message:'actual response exactly inserted into the existing draft'}).toBe(true);
    expect(trace.calls).toEqual(['GET /health','POST /inference']);
    expect(trace.frames()>=160000&&trace.frames()<=224000).toBe(true);
    expect(trace.unexpected()).toBe(0);expect(await queuedCount(page)).toBe(0);
    expect(ownedListener(server,inputs)).toBe(true);
    // A separate explicit recording that is discarded must not transcribe or
    // submit a task. It does not depend on fake-file playback after EOF.
    await page.getByRole('button',{name:'Voice dictation',exact:true}).click();
    await page.getByRole('button',{name:'Check local model',exact:true}).click();
    await page.getByRole('button',{name:'Record microphone',exact:true}).click();
    await expect(page.getByRole('button',{name:'Discard recording',exact:true})).toBeVisible();
    await page.getByRole('button',{name:'Discard recording',exact:true}).click();
    expect(await draft.inputValue()===DRAFT_PREFIX+' '+recognized).toBe(true);
    expect(trace.calls).toEqual(['GET /health','POST /inference','GET /health']);
    expect(trace.unexpected()).toBe(0);expect(await queuedCount(page)).toBe(0);
    // Reconfirm immutable fixture identities after the run.
    loadPinnedInputs();
  }finally{
    await page.close().catch(()=>{});
    if(server)await stopServer(server);
    rmSync(work,{recursive:true,force:true});
  }
});
