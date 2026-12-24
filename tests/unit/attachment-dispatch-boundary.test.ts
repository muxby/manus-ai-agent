import { afterEach, describe, expect, it, vi } from 'vitest';
import { OllamaProvider } from '../../src/agent-core/os';
import { createRunProvider } from '../../src/agent-core/os/runProvider';
import type { ModelProvider } from '../../src/agent-core/os';
import type { Message } from '../../src/agent-core/types';
import { attachmentRecipient, attachmentScopeCurrent, attachmentUnavailable, bindAttachmentFiles,
  revokeSessionAttachments, revokeAttachmentFiles, stageAttachmentFiles } from '../../src/tools/attachments';

const sessionId='dispatch-fixture', taskId='dispatch-task', runId='dispatch-run';
const endpoint='http://127.0.0.1:11434', model='fixture';
function latch() {
  let open!:()=>void;
  const promise=new Promise<void>(r=>{open=r;});
  return {open,promise};
}
function bound() {
  const owner=new AbortController();
  expect(stageAttachmentFiles(sessionId,taskId,[new File(['synthetic-canary'],'note.txt')])).toBe(true);
  expect(bindAttachmentFiles(sessionId,taskId,runId,1)).toBe(true);
  let dest={provider:'ollama',model,endpoint};
  const scope={sessionId,attachmentTaskId:taskId,runId,signal:owner.signal,workspaceDestination:()=>dest};
  const recipient=attachmentRecipient(scope);
  expect(recipient).toBe('ollama/fixture (http://127.0.0.1:11434)');
  const guard=()=>{
    if(!attachmentScopeCurrent(scope)||attachmentRecipient(scope)!==recipient)throw Error(attachmentUnavailable);
  };
  return {owner,guard,changeRecipient:()=>{dest={...dest,endpoint:'http://127.0.0.1:11435'};}};
}
const ollama=()=>new OllamaProvider({provider:'ollama',model,baseUrl:endpoint,maxTokens:256,temperature:0});
const first:Message[]=[{role:'user',content:'Inspect note.txt only after approval'}];
const report:Message[]=[{role:'user',content:'Observation: synthetic approved canary'}];
async function consume(provider:ModelProvider,messages:Message[]) {
  let result='';
  for await(const chunk of provider.chat(messages))if(chunk.type==='text')result+=chunk.text;
  return result;
}
function postFixture(){
  const post=vi.fn(async (url:string,options?:RequestInit)=>{
    expect(url).toBe(endpoint+'/api/chat');
    expect(options?.method).toBe('POST');
    return new Response(JSON.stringify({message:{content:'Final Answer: fixture'},done:true})+'\n');
  });
  vi.stubGlobal('fetch',post);
  return post;
}
afterEach(()=>{revokeSessionAttachments(sessionId);vi.unstubAllGlobals();});
describe('exact attachment grant at real Ollama provider dispatch',()=>{
  it.each(['onAttempt','prepare'] as const)('blocks revocation during awaited %s before the POST',async stage=>{
    const {owner,guard}=bound(), parked=latch(), resume=latch();
    const post=postFixture(), fallback=vi.fn(ollama), failure=vi.fn(async()=>{});
    const wait=async()=>{parked.open();await resume.promise;};
    const provider=createRunProvider([{label:'local',create:ollama,prepare:stage==='prepare'?wait:undefined},
      {label:'forbidden-fallback',create:fallback}],owner.signal,stage==='onAttempt'?wait:async()=>{},failure,guard);
    const settled=expect(consume(provider,first)).rejects.toThrow(attachmentUnavailable);
    await parked.promise;
    revokeAttachmentFiles(sessionId,taskId,'note.txt');
    resume.open();await settled;
    expect(post).not.toHaveBeenCalled();
    expect(fallback).not.toHaveBeenCalled();
    expect(failure).not.toHaveBeenCalled();
  });
  it.each(['revoked','changed-recipient'] as const)('checks a pinned follow-up report again when %s',async change=>{
    const {owner,guard,changeRecipient}=bound(),post=postFixture(),fallback=vi.fn(ollama),failure=vi.fn(async()=>{});
    const provider=createRunProvider([{label:'local',create:ollama},{label:'forbidden-fallback',create:fallback}],
      owner.signal,async()=>{},failure,guard);
    await expect(consume(provider,first)).resolves.toBe('Final Answer: fixture');
    if(change==='revoked')revokeAttachmentFiles(sessionId,taskId);else changeRecipient();
    await expect(consume(provider,report)).rejects.toThrow(attachmentUnavailable);
    expect(post).toHaveBeenCalledOnce();
    expect(JSON.stringify(post.mock.calls)).not.toContain('approved canary');
    expect(fallback).not.toHaveBeenCalled();
    expect(failure).not.toHaveBeenCalled();
  });
  it('stops a returned chunk after the request was already sent and selection revoked, without claiming to recall the request',async()=>{
    const {owner,guard}=bound(), parked=latch(),resume=latch(),failure=vi.fn(async()=>{});
    const post=vi.fn(async()=>{parked.open();await resume.promise;return new Response(
      JSON.stringify({message:{content:'Final Answer: synthetic-canary'},done:true})+'\n');});
    vi.stubGlobal('fetch',post);
    const provider=createRunProvider([{label:'local',create:ollama}],owner.signal,async()=>{},failure,guard);
    const pending=expect(consume(provider,first)).rejects.toThrow(attachmentUnavailable);
    await parked.promise;
    revokeAttachmentFiles(sessionId,taskId);
    resume.open();await pending;
    expect(post).toHaveBeenCalledOnce();
    expect(failure).not.toHaveBeenCalled();
  });
});
