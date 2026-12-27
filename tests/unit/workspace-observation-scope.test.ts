import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { Agent } from '../../src/agent-core/agent';
import { OllamaProvider, type ModelProvider } from '../../src/agent-core/os';
import { createRunProvider } from '../../src/agent-core/os/runProvider';
import type { AgentEvent, Message, ToolContext, WorkspaceDestination } from '../../src/agent-core/types';
import { globalRegistry } from '../../src/tools/registry';
import { permissionManager } from '../../src/agent-core/security/permissions';
import { selectWorkspace, revokeWorkspace, workspaceObservationUnavailable } from '../../src/tools/workspace';

const sessionId='workspace-observation-session', runId='workspace-observation-run';
const endpoint='http://127.0.0.1:11434', marker='SYNTHETIC_WORKSPACE_SCOPE_5613';
const recipient:WorkspaceDestination={provider:'ollama',model:'fixture',endpoint};
function picked(text=marker) {
  const file=new File([text],'note.txt',{type:'text/plain'});
  Object.defineProperty(file,'webkitRelativePath',{value:'fixture/note.txt'});
  return file;
}
const reply=(text:string)=>new Response(
  JSON.stringify({done:false,message:{content:text}})+'\n'+JSON.stringify({done:true})+'\n',
  {status:200,headers:{'content-type':'application/x-ndjson'}},
);
const final='Final Answer: '+marker;
const request=(name:string,input:unknown)=>'Action: '+name+'\nAction Input: '+JSON.stringify(input);

function setup(name:string,input:unknown, hooks:{
  afterEvent?:(event:AgentEvent)=>void;
  beforeDispatch?:(call:number)=>void|Promise<void>;
  afterPost?:(call:number)=>void;
}={}) {
  let live:WorkspaceDestination|undefined=recipient;
  const abort=new AbortController(),events:AgentEvent[]=[],posted:Message[][]=[],attempts:number[]=[];
  const transport=vi.fn(async(url:string,init:RequestInit)=>{
    expect(url).toBe(endpoint+'/api/chat');
    expect(init.method).toBe('POST');
    const body=JSON.parse(init.body as string);
    posted.push(body.messages);
    hooks.afterPost?.(posted.length);
    return reply(posted.length===1 ? request(name,input) : final);
  });
  vi.stubGlobal('fetch',transport);
  const fallback=vi.fn(async function*(){yield {type:'text' as const,text:'unapproved fallback'};});
  let agent:Agent;
  const gateway=createRunProvider([
    {label:'approved fixture',create:()=>new OllamaProvider({provider:'ollama',model:recipient.model,baseUrl:endpoint})},
    {label:'unapproved fallback',create:()=>({chat:fallback})},
  ],abort.signal,async i=>{attempts.push(i);},async()=>{},()=>agent.assertWorkspaceObservationCurrent());
  let calls=0;
  const provider:ModelProvider={
    async *chat(messages,options) {
      // Simulate one task-local scheduling gap between Agent's own scope
      // check and the actual run-provider/HTTP transport. No real network.
      const call = ++calls;
      await hooks.beforeDispatch?.(call);
      yield* gateway.chat(messages,options);
    }
  };
  agent=new Agent(provider,globalRegistry,null,event=>{events.push(event);hooks.afterEvent?.(event);});
  permissionManager.on('request',(_request,respond)=>respond({granted:true,scope:'once'}));
  const context:ToolContext={sessionId,runId,workingDirectory:'',onProgress(){},signal:abort.signal,
    workspaceDestination:()=>live};
  return {agent,context,events,posted,attempts,transport,fallback,setRecipient:(value:WorkspaceDestination|undefined)=>{live=value;}};
}
afterEach(()=>{
  permissionManager.removeAllListeners('request');
  revokeWorkspace(sessionId);
  vi.restoreAllMocks();
});
afterAll(()=>vi.unstubAllGlobals());

describe('approved workspace observation dispatch scope',()=>{
  it.each([
    ['Workspace.readText',{path:'note.txt'},1],
    ['Workspace.readLines',{path:'note.txt',startLine:1,endLine:1},1],
    ['Workspace.listFiles',{},0],
  ] as const)('does not dispatch %s observation after disconnect at actual tool result',async(name,input,count)=>{
    const file=picked(),bytes=vi.spyOn(file,'arrayBuffer');
    selectWorkspace(sessionId,[file]);
    const x=setup(name,input,{afterEvent:event=>{
      if(event.type==='tool_result'&&event.success)revokeWorkspace(sessionId);
    }});
    await expect(x.agent.run('Use '+name+' on the selected workspace.',x.context)).rejects.toThrow(workspaceObservationUnavailable);
    expect(x.events.some(e=>e.type==='tool_result'&&e.success)).toBe(true);
    expect(bytes).toHaveBeenCalledTimes(count);
    expect(x.posted).toHaveLength(1);
    expect(JSON.stringify(x.posted)).not.toContain(marker);
    expect(x.attempts).toEqual([0]);expect(x.fallback).not.toHaveBeenCalled();
    expect(x.events.some(e=>e.type==='final_answer')).toBe(false);
    expect(x.agent.getMemory().length).toBe(0);
  });

  it('blocks the actual second POST if the same-named selection is replaced after Agent check',async()=>{
    const old=picked(),replacement=picked('REPLACEMENT_NOT_APPROVED');
    const oldBytes=vi.spyOn(old,'arrayBuffer'),replacementBytes=vi.spyOn(replacement,'arrayBuffer');
    selectWorkspace(sessionId,[old]);
    const x=setup('Workspace.readText',{path:'note.txt'},{beforeDispatch:async call=>{
      if(call===2){await Promise.resolve();selectWorkspace(sessionId,[replacement]);}
    }});
    await expect(x.agent.run('Use Workspace.readText on the selected workspace.',x.context)).rejects.toThrow(workspaceObservationUnavailable);
    expect(x.events.some(e=>e.type==='tool_result'&&e.success)).toBe(true);
    expect(oldBytes).toHaveBeenCalledTimes(1);expect(replacementBytes).not.toHaveBeenCalled();
    expect(x.posted).toHaveLength(1);
    expect(JSON.stringify(x.posted)).not.toContain(marker);
    expect(x.attempts).toEqual([0]);expect(x.fallback).not.toHaveBeenCalled();
    expect(x.events.some(e=>e.type==='final_answer')).toBe(false);
  });

  it.each([
    {...recipient,endpoint:'http://127.0.0.1:11435'},
    {...recipient,model:'other'},
    {provider:'openai',model:'other',endpoint:'https://uncontacted.invalid'},
    undefined,
  ])('blocks recipient changes before actual approved observation POST',async(replacement)=>{
    selectWorkspace(sessionId,[picked()]);
    const x=setup('Workspace.readText',{path:'note.txt'},{beforeDispatch:async call=>{
      if(call===2){await Promise.resolve();x.setRecipient(replacement);}
    }});
    await expect(x.agent.run('Use Workspace.readText on the selected workspace.',x.context)).rejects.toThrow(workspaceObservationUnavailable);
    expect(x.posted).toHaveLength(1);expect(JSON.stringify(x.posted)).not.toContain(marker);
    expect(x.attempts).toEqual([0]);expect(x.fallback).not.toHaveBeenCalled();
    expect(x.events.some(e=>e.type==='final_answer')).toBe(false);
  });

  it('does not publish a late model answer if bytes were already sent before revocation',async()=>{
    selectWorkspace(sessionId,[picked()]);
    const x=setup('Workspace.readText',{path:'note.txt'},{afterPost:call=>{
      if(call===2)revokeWorkspace(sessionId);
    }});
    await expect(x.agent.run('Use Workspace.readText on the selected workspace.',x.context)).rejects.toThrow(workspaceObservationUnavailable);
    // This case intentionally proves that prior transfer is not recalled.
    expect(x.posted).toHaveLength(2);expect(JSON.stringify(x.posted[1])).toContain(marker);
    expect(x.attempts).toEqual([0]);expect(x.fallback).not.toHaveBeenCalled();
    expect(x.events.some(e=>e.type==='final_answer')).toBe(false);
  });

  it('keeps a live approved observation usable and retains its check for deferred final delivery',async()=>{
    selectWorkspace(sessionId,[picked()]);
    const x=setup('Workspace.readText',{path:'note.txt'});
    await expect(x.agent.run('Use Workspace.readText on the selected workspace.',x.context)).resolves.toBe(marker);
    expect(x.posted).toHaveLength(2);expect(JSON.stringify(x.posted[1])).toContain(marker);
    expect(x.events.find(e=>e.type==='final_answer')).toMatchObject({content:marker,privateFileTask:true});
    expect(()=>x.agent.assertWorkspaceObservationCurrent()).not.toThrow();
    revokeWorkspace(sessionId);
    expect(()=>x.agent.assertWorkspaceObservationCurrent()).toThrow(workspaceObservationUnavailable);
  });
});

describe('literal workspace search exact pre-event and observation lifetime',()=>{
  const tool='Workspace.findLiteralLines', input={path:'note.txt',literal:'needle'};
  const raw='unmatched RAW_LITERAL_SOURCE_1\nneedle RAW_LITERAL_SOURCE_2\nneedle RAW_LITERAL_SOURCE_3';
  it('does not prepare a replacement after a redacted tool observer retires the exact original selection',async()=>{
    const old=picked(raw),replacement=picked('needle REPLACEMENT_LITERAL_PRIVATE');
    const oldBytes=vi.spyOn(old,'arrayBuffer'),newBytes=vi.spyOn(replacement,'arrayBuffer');
    selectWorkspace(sessionId,[old]);
    const x=setup(tool,input,{afterEvent:event=>{
      if(event.type==='tool_call'&&event.toolName===tool)selectWorkspace(sessionId,[replacement]);
    }});
    await expect(x.agent.run('Use '+tool+' on note.txt with literal needle.',x.context)).rejects.toThrow(/literal search did not complete/);
    expect(oldBytes).not.toHaveBeenCalled();expect(newBytes).not.toHaveBeenCalled();
    expect(x.posted).toHaveLength(1);expect(x.fallback).not.toHaveBeenCalled();
    expect(x.events.some(e=>e.type==='final_answer')).toBe(false);
    expect(x.events.find(e=>e.type==='tool_call')).toMatchObject({input:{withheld:true}});
  });
  it('does not dispatch positions after same-grant exact File loss between tool result and model request',async()=>{
    const old=picked(raw),replacement=picked('needle REPLACEMENT_LITERAL_PRIVATE');
    const oldBytes=vi.spyOn(old,'arrayBuffer'),newBytes=vi.spyOn(replacement,'arrayBuffer');
    const grant=selectWorkspace(sessionId,[old]);
    const x=setup(tool,input,{afterEvent:event=>{
      if(event.type==='tool_result'&&event.success)(grant.files as Map<string,File>).set(input.path,replacement);
    }});
    await expect(x.agent.run('Use '+tool+' on note.txt with literal needle.',x.context)).rejects.toThrow(workspaceObservationUnavailable);
    expect(oldBytes).toHaveBeenCalledOnce();expect(newBytes).not.toHaveBeenCalled();
    expect(x.posted).toHaveLength(1);expect(x.fallback).not.toHaveBeenCalled();
    expect(x.events.some(e=>e.type==='tool_result'&&e.success)).toBe(true);
    expect(x.events.some(e=>e.type==='final_answer')).toBe(false);
  });
  it('sends only actual line numbers, not raw file text, to the pinned ordinary provider and retains private lifetime',async()=>{
    const file=picked(raw),bytes=vi.spyOn(file,'arrayBuffer');selectWorkspace(sessionId,[file]);
    const x=setup(tool,input);
    await expect(x.agent.run('Use '+tool+' on note.txt with literal needle.',x.context)).resolves.toBe(marker);
    expect(bytes).toHaveBeenCalledOnce();expect(x.posted).toHaveLength(2);
    const observation=x.posted[1].at(-1)!.content;
    expect(observation.startsWith('Observation: ')).toBe(true);
    expect(JSON.parse(observation.slice('Observation: '.length))).toEqual({path:'note.txt',matchingLines:[2,3],count:2});
    expect(JSON.stringify(x.posted)).not.toContain('RAW_LITERAL_SOURCE_');
    expect(JSON.stringify(x.events)).not.toMatch(/RAW_LITERAL_SOURCE_|matchingLines/);
    expect(x.events.find(e=>e.type==='final_answer')).toMatchObject({content:marker,privateFileTask:true,conversationScope:undefined});
    expect(x.fallback).not.toHaveBeenCalled();expect(()=>x.agent.assertWorkspaceObservationCurrent()).not.toThrow();
    revokeWorkspace(sessionId);expect(()=>x.agent.assertWorkspaceObservationCurrent()).toThrow(workspaceObservationUnavailable);
  });
});
