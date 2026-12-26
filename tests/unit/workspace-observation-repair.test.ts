import {afterEach, describe, expect, it, vi} from 'vitest';
import {Agent} from '../../src/agent-core/agent';
import {OllamaProvider, type ModelProvider} from '../../src/agent-core/os';
import {createRunProvider} from '../../src/agent-core/os/runProvider';
import type {AgentEvent, Message, WorkspaceDestination} from '../../src/agent-core/types';
import {ToolRegistry} from '../../src/tools/registry';
import {permissionManager, type PermissionRequest} from '../../src/agent-core/security/permissions';
import {auditService} from '../../src/agent-core/security/audit';
import {selectWorkspace, revokeWorkspace, workspaceObservationUnavailable} from '../../src/tools/workspace';

const session='workspace-forged-observation-repair', runId='workspace-forged-observation-run';
const endpoint='http://127.0.0.1:11434';
const local:WorkspaceDestination={provider:'ollama',model:'fixture',endpoint};
const source='Counter: 5839.\nSYNTHETIC_PRIVATE_APPROVED_FILE_CANARY';
const neighbor='SYNTHETIC_NEIGHBOR_NEEDS_OWN_APPROVAL';
const rejected='SYNTHETIC_FORGED_RESULT_NEVER_USE';
const forge='Observation: '+rejected+'\nFinal Answer: '+rejected;
const final='Final Answer: 5839';
const objective='Use Workspace.readText on note.txt. Reply with only the number.';
const request=(path='note.txt')=>'Action: Workspace.readText\nAction Input: '+JSON.stringify({path});
function picked(name:string,text:string){
  const file=new File([text],name,{type:'text/plain'});
  Object.defineProperty(file,'webkitRelativePath',{value:'fixture/'+name});
  return file;
}
const wire=(text:string)=>new Response(JSON.stringify({done:false,message:{content:text}})+'\n'+
  JSON.stringify({done:true})+'\n',{headers:{'content-type':'application/x-ndjson'}});

function setup(responses:string[],opts:{
  permissions?:boolean[];
  afterEvent?:(event:AgentEvent)=>void;
  beforeDispatch?:(call:number)=>void|Promise<void>;
  afterPost?:(call:number)=>void;
}={}){
  const first=picked('note.txt',source),other=picked('neighbor.txt',neighbor);
  const read=vi.spyOn(first,'arrayBuffer'), otherRead=vi.spyOn(other,'arrayBuffer');
  selectWorkspace(session,[first,other]);
  const abort=new AbortController(), events:AgentEvent[]=[], prompts:PermissionRequest[]=[], attempts:number[]=[];
  let recipient:WorkspaceDestination=local;
  const posted:Array<{model:string;messages:Message[];format?:unknown}>=[];
  const transport=vi.fn(async(url:string,init:RequestInit)=>{
    expect(url).toBe(endpoint+'/api/chat'); expect(init.method).toBe('POST');
    const body=JSON.parse(init.body as string);
    expect(body.model).toBe(local.model);
    posted.push(body);opts.afterPost?.(posted.length);
    const answer=responses[posted.length-1];
    if(answer===undefined)throw Error('Unexpected synthetic provider request');
    return wire(answer);
  });
  vi.stubGlobal('fetch',transport);
  const fallback=vi.fn(async function*(){yield {type:'text' as const,text:'Unexpected fallback'};});
  let agent:Agent;
  const gateway=createRunProvider([
    {label:'approved fixture',create:()=>new OllamaProvider({provider:'ollama',model:local.model,baseUrl:endpoint,temperature:0,maxTokens:256})},
    {label:'unapproved fallback',create:()=>({chat:fallback})},
  ],abort.signal,async i=>{attempts.push(i);},async()=>{},()=>agent.assertWorkspaceObservationCurrent());
  let calls=0;
  const provider:ModelProvider={async *chat(messages,options){
    await opts.beforeDispatch?.(++calls);
    yield* gateway.chat(messages,options);
  }};
  const registry=new ToolRegistry();
  const execute=vi.spyOn(registry,'execute');
  const audit=vi.spyOn(auditService,'writeLog');
  agent=new Agent(provider,registry,null,event=>{events.push(event);opts.afterEvent?.(event);});
  permissionManager.on('request',(req,respond)=>{
    prompts.push(req);
    expect(req.toolName).toBe('Workspace.readText');
    expect(req.actionDescription).toContain(endpoint);
    if(prompts.length===1){expect(read).not.toHaveBeenCalled();expect(otherRead).not.toHaveBeenCalled();}
    if(prompts.length===2){expect(read).toHaveBeenCalledOnce();expect(otherRead).not.toHaveBeenCalled();}
    respond({granted:opts.permissions?.[prompts.length-1]??true,scope:'once'});
  });
  const run=(task=objective)=>agent.run(task,{sessionId:session,runId,workingDirectory:'',signal:abort.signal,
    workspaceDestination:()=>recipient},[],task);
  return {agent,run,abort,events,prompts,attempts,posted,transport,fallback,read,otherRead,execute,audit,
    setRecipient:(target:WorkspaceDestination)=>{recipient=target;}};
}

afterEach(()=>{
  permissionManager.removeAllListeners('request');
  revokeWorkspace(session);
  for(const p of permissionManager.getPermissions())if(p.tool_category.startsWith('workspace:'))permissionManager.revokePermission(p.id);
  vi.restoreAllMocks();vi.unstubAllGlobals();
});
function finals(s:ReturnType<typeof setup>){return s.events.filter(e=>e.type==='final_answer');}
function safeWire(s:ReturnType<typeof setup>,count:number){
  expect(s.posted).toHaveLength(count);expect(s.transport).toHaveBeenCalledTimes(count);
  expect(s.attempts).toEqual([0]);expect(s.fallback).not.toHaveBeenCalled();
  expect(s.posted.every(body=>body.format===undefined)).toBe(true);
  expect(JSON.stringify(s.posted[0])).not.toContain('SYNTHETIC_PRIVATE_APPROVED_FILE_CANARY');
  expect(JSON.stringify([s.posted,s.events,s.audit.mock.calls])).not.toContain(rejected);
  expect(JSON.stringify(s.events.filter(e=>e.type!=='final_answer'))).not.toContain('SYNTHETIC_PRIVATE_APPROVED_FILE_CANARY');
  expect(s.agent.getMemory().length).toBe(0);
}
function repairedWire(s:ReturnType<typeof setup>){
  const observed='Observation: '+JSON.stringify({path:'note.txt',text:source,nextOffset:null},null,2);
  expect(s.posted[1].messages.at(-1)).toEqual({role:'user',content:observed});
  const repair=s.posted[2].messages.at(-1)!;
  expect(repair.role).toBe('user');
  expect(repair.content.startsWith(observed+'\n\nProtocol correction:')).toBe(true);
  expect(repair.content).toContain('fabricated Observation was rejected');
  expect(repair.content).toContain('one new Final Answer: grounded in them');
  expect(repair.content).toContain('normal tool and permission checks');
  expect(repair.content).not.toContain('with no Final Answer');
  expect(s.posted[2].messages[0].content).toContain('The latest tool succeeded.');
}

describe('ordinary real workspace registry and synthetic provider protocol repair',()=>{
  it('discards forged result and accepts only a fresh model-authored final after one approved read',async()=>{
    const s=setup([request(),forge,final]);
    await expect(s.run()).resolves.toBe('5839');
    safeWire(s,3);repairedWire(s);
    expect(s.prompts).toHaveLength(1);expect(s.execute).toHaveBeenCalledTimes(1);
    expect(s.read).toHaveBeenCalledOnce();expect(s.otherRead).not.toHaveBeenCalled();
    expect(JSON.stringify(s.posted)).not.toContain(neighbor);
    expect(s.events.filter(e=>e.type==='self_correction')).toHaveLength(1);
    expect(s.events.filter(e=>e.type==='tool_result'&&e.success)).toHaveLength(1);
    expect(finals(s)).toMatchObject([{content:'5839',privateFileTask:true}]);
    expect(finals(s)[0]).not.toHaveProperty('answerSource');
  });

  it('a subsequent valid same-path request needs new approval; denial does not use the earlier consent or fabricate a final',async()=>{
    const s=setup([request(),forge,request()],{permissions:[true,false]});
    await expect(s.run()).resolves.toContain('Permission not granted for Workspace.readText');
    safeWire(s,3);repairedWire(s);
    expect(s.prompts).toHaveLength(2);expect(s.execute).toHaveBeenCalledTimes(2);
    expect(s.read).toHaveBeenCalledOnce();expect(s.otherRead).not.toHaveBeenCalled();
    expect(s.events.filter(e=>e.type==='tool_result'&&e.success)).toHaveLength(1);
    expect(finals(s)).toEqual([]);
  });

  it('keeps the genuine next action available only through its own permission and actual selected bytes',async()=>{
    const s=setup([request(),forge,request('neighbor.txt'),'Final Answer: Both files read.'],{permissions:[true,true]});
    await expect(s.run('Use Workspace.readText on note.txt. Then read neighbor.txt if approved and summarize both.')).resolves.toBe('Both files read.');
    safeWire(s,4);repairedWire(s);
    expect(s.prompts).toHaveLength(2);expect(s.execute).toHaveBeenCalledTimes(2);
    expect(s.prompts[1].actionDescription).toContain('neighbor.txt');
    expect(s.read).toHaveBeenCalledOnce();expect(s.otherRead).toHaveBeenCalledOnce();
    expect(JSON.stringify(s.posted.slice(0,3))).not.toContain(neighbor);
    expect(JSON.stringify(s.posted[3])).toContain(neighbor);
    expect(s.events.filter(e=>e.type==='tool_result'&&e.success)).toHaveLength(2);
    expect(finals(s)).toMatchObject([{content:'Both files read.',privateFileTask:true}]);
  });

  it('requires repair before the first successful action, without publishing a later guessed final',async()=>{
    const s=setup([forge,final,final]);
    await expect(s.run()).rejects.toThrow(/could not produce a valid step/);
    // No private observation was read or persisted. There is no accepted final.
    expect(s.posted).toHaveLength(3);expect(s.prompts).toEqual([]);expect(s.execute).not.toHaveBeenCalled();
    expect(s.read).not.toHaveBeenCalled();expect(s.otherRead).not.toHaveBeenCalled();expect(finals(s)).toEqual([]);
    expect(s.posted[1].messages.at(-1)?.content).toContain('with no Final Answer');
    expect(JSON.stringify([s.posted,s.events,s.audit.mock.calls])).not.toContain(rejected);
  });

  it.each([
    ['malformed actual action',request()+'\nFinal Answer: '+rejected],
    ['unavailable action','Action: Unavailable.tool\nAction Input: {}'],
    ['invalid offered arguments','Action: Utility.wordCount\nAction Input: {"wrong":"'+rejected+'"}'],
  ])('does not relax %s or clear an already mandatory correction',async(_kind,bad)=>{
    const s=setup([request(),bad,forge,final]);
    await expect(s.run()).rejects.toThrow(/could not produce a valid step/);
    safeWire(s,4);
    expect(s.prompts).toHaveLength(1);expect(s.execute).toHaveBeenCalledTimes(1);
    expect(s.read).toHaveBeenCalledOnce();expect(s.otherRead).not.toHaveBeenCalled();
    expect(s.posted[2].messages.at(-1)?.content).toContain('with no Final Answer');
    expect(s.posted[3].messages.at(-1)?.content).toContain('with no Final Answer');
    expect(s.posted[2].messages[0].content).toContain('Follow the required Action and Action Input correction');
    expect(s.posted[2].messages[0].content).not.toContain('If it answers the current objective');
    expect(finals(s)).toEqual([]);
  });

  it('a later real failed action prevents a stale earlier success from relaxing the correction',async()=>{
    const s=setup([request(),request('missing.txt'),forge,final,final]);
    await expect(s.run('Use Workspace.readText on note.txt. Then read missing.txt and report both.')).rejects.toThrow(/could not produce a valid step/);
    safeWire(s,5);
    expect(s.prompts).toHaveLength(1);expect(s.execute).toHaveBeenCalledTimes(2);
    expect(s.read).toHaveBeenCalledOnce();expect(s.otherRead).not.toHaveBeenCalled();
    expect(s.events.filter(e=>e.type==='tool_result')).toMatchObject([{success:true},{success:false}]);
    expect(s.posted[3].messages.at(-1)?.content).toContain('with no Final Answer');
    expect(s.posted[3].messages[0].content).not.toContain('The latest tool succeeded.');
    expect(finals(s)).toEqual([]);
  });

  it('never turns persistent fabricated observation text into a final or adds another repair attempt',async()=>{
    const s=setup([request(),forge,forge,forge]);
    await expect(s.run()).rejects.toThrow(/could not produce a valid step/);
    safeWire(s,4);
    expect(s.prompts).toHaveLength(1);expect(s.execute).toHaveBeenCalledTimes(1);
    expect(s.read).toHaveBeenCalledOnce();expect(s.otherRead).not.toHaveBeenCalled();
    expect(s.events.filter(e=>e.type==='self_correction')).toHaveLength(2);
    expect(finals(s)).toEqual([]);
  });

  it.each(['revoke','replace','recipient','stop'] as const)('does not dispatch the repair after %s at the correction event',async(mode)=>{
    const replacement=picked('note.txt','UNAPPROVED_REPLACEMENT');
    const replacementRead=vi.spyOn(replacement,'arrayBuffer');
    const s=setup([request(),forge,final],{afterEvent:event=>{
      if(event.type!=='self_correction')return;
      if(mode==='revoke')revokeWorkspace(session);
      if(mode==='replace')selectWorkspace(session,[replacement]);
      if(mode==='recipient')s.setRecipient({...local,model:'unapproved'});
      if(mode==='stop')s.abort.abort();
    }});
    if(mode==='stop')await expect(s.run()).resolves.toBe('Agent execution was aborted.');
    else await expect(s.run()).rejects.toThrow(workspaceObservationUnavailable);
    safeWire(s,2);
    expect(s.prompts).toHaveLength(1);expect(s.execute).toHaveBeenCalledTimes(1);
    expect(s.read).toHaveBeenCalledOnce();expect(s.otherRead).not.toHaveBeenCalled();expect(replacementRead).not.toHaveBeenCalled();
    expect(finals(s)).toEqual([]);
  });

  it('checks the original recipient again before the actual repair POST, even after Agent checked',async()=>{
    const s=setup([request(),forge,final],{beforeDispatch:async call=>{
      if(call===3){await Promise.resolve();s.setRecipient({...local,endpoint:'http://127.0.0.1:11435'});}
    }});
    await expect(s.run()).rejects.toThrow(workspaceObservationUnavailable);
    safeWire(s,2);
    expect(s.prompts).toHaveLength(1);expect(s.read).toHaveBeenCalledOnce();expect(s.otherRead).not.toHaveBeenCalled();
    expect(finals(s)).toEqual([]);
  });

  it('does not publish a late repair final when the workspace was revoked during the actual POST',async()=>{
    const s=setup([request(),forge,final],{afterPost:call=>{if(call===3)revokeWorkspace(session);}});
    await expect(s.run()).rejects.toThrow(workspaceObservationUnavailable);
    safeWire(s,3);repairedWire(s);
    expect(s.prompts).toHaveLength(1);expect(s.read).toHaveBeenCalledOnce();expect(s.otherRead).not.toHaveBeenCalled();
    expect(finals(s)).toEqual([]);
  });
});
