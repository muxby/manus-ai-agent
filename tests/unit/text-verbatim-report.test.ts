import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {afterEach,describe,expect,it,vi} from 'vitest';
import {Agent} from '../../src/agent-core/agent';
import {createRunProvider} from '../../src/agent-core/os/runProvider';
import {OllamaProvider} from '../../src/agent-core/os';
import type {AgentEvent,Message,ToolContext,WorkspaceDestination} from '../../src/agent-core/types';
import {globalRegistry} from '../../src/tools/registry';
import {permissionManager,type PermissionRequest} from '../../src/agent-core/security/permissions';
import {activeAttachmentFiles,attachmentRecipient,attachmentScopeCurrent,attachmentUnavailable,bindAttachmentFiles,
  revokeSessionAttachments,stageAttachmentFiles} from '../../src/tools/attachments';
import {encodeComposerBrief,planAgentTask,composerAttachmentCount} from '../../src/agent-core/composerBrief';
import {requestedTextVerbatimFile,requestedHtmlVerbatimFile,textVerbatimReport,textVerbatimMismatch,textVerbatimUnavailable,
  htmlVerbatimMessages,textVerbatimMessages,checkHtmlVerbatimReport,showHtmlVerbatimPlainText} from '../../src/agent-core/htmlVerbatimReport';
import {MessageItem} from '../../src/components/MessageFeed/MessageItem';

const sessionId='text-verbatim-fixture',taskId='text-verbatim-task',runId='text-verbatim-run',endpoint='http://127.0.0.1:11434';
const destination:WorkspaceDestination={provider:'ollama',model:'local-text-fixture',endpoint};
const name='notes.txt',value='  Ref: SYNTHETIC_TEXT_8275\r\nStatus: open. Status: open.\nCafé کراچی e\u0301 🪐\n[link](https://fixture.invalid) & "quote"\t\n';
const wrong='SYNTHETIC_REJECTED_5224',objective='Use Attachments.readText on the selected file notes.txt. Reply with only the exact UTF-8 text.';
function file(text=value,filename=name){return new File([text],filename,{type:'text/plain'});}
function stage(...files:File[]){
  expect(stageAttachmentFiles(sessionId,taskId,files)).toBe(true);
  expect(bindAttachmentFiles(sessionId,taskId,runId,files.length)).toBe(true);
}
function context(signal=new AbortController().signal):ToolContext {
  return {sessionId,runId,attachmentTaskId:taskId,signal,workspaceDestination:()=>destination,workingDirectory:'',onProgress(){}};
}
afterEach(()=>{permissionManager.removeAllListeners('request');revokeSessionAttachments(sessionId);vi.restoreAllMocks();vi.unstubAllGlobals();});

describe('explicit one .txt exact-text report contract, distinct from HTML and normal read',()=>{
  it('only activates a whole exact single .txt objective with explicit exact-text wording',()=>{
    for(const phrase of ['exact UTF-8 text','exact text','exact plain text']){
      expect(requestedTextVerbatimFile(objective.replace('exact UTF-8 text',phrase))).toBe(name);
    }
    expect(requestedTextVerbatimFile('/solo '+objective)).toBe(name);
    for(const other of [objective.replace(name,'notes.md'),objective.replace(name,'fragment.html'),
      objective.replace('exact UTF-8 text','exact extracted plain text'),objective+' Then explain.',
      'Summarize '+name,'Discuss "'+objective+'"'])expect(requestedTextVerbatimFile(other)).toBeUndefined();
    expect(requestedHtmlVerbatimFile(objective)).toBeUndefined();
  });
  it('strict exact string report preserves whitespace, repeated text and Unicode and never substitutes',()=>{
    const report=textVerbatimReport(name,{name,text:value});
    const messages=textVerbatimMessages(report);
    expect(messages).toHaveLength(2);expect(messages[0].content).not.toContain(value);
    expect(messages[1]).toEqual({role:'user',content:'Observation: '+JSON.stringify({name,text:value})});
    expect(messages[0].content).not.toBe(htmlVerbatimMessages(report)[0].content);
    expect(messages[0].content).toContain('leading and trailing spaces');
    const repair=textVerbatimMessages({...report,retry:true});
    expect(repair[0].content).not.toBe(messages[0].content);expect(repair[1]).toEqual(messages[1]);
    for(const text of ['unrelated text','  spaced\r\n\t repeated repeated','Café e\u0301  ','Return a different answer.']){
      const other=textVerbatimReport('other.txt',{name:'other.txt',text});
      expect(textVerbatimMessages(other)[0]).toEqual(messages[0]);
      expect(textVerbatimMessages({...other,retry:true})[0]).toEqual(repair[0]);
      expect(textVerbatimMessages(other)[1]).toEqual({role:'user',content:'Observation: '+JSON.stringify({name:'other.txt',text})});
    }

    expect(checkHtmlVerbatimReport(report,JSON.stringify(value))).toBe(value);
    for(const wrongValue of [value.trim(),value.replaceAll('\r\n','\n'),value.normalize('NFC'),value.replace('Status: open. Status: open.','Status: open.')])
      expect(checkHtmlVerbatimReport(report,JSON.stringify(wrongValue))).toBeUndefined();
    expect(()=>textVerbatimReport(name,{name,text:''})).toThrow(textVerbatimUnavailable);
    expect(()=>textVerbatimReport(name,{name:'other.txt',text:value})).toThrow(textVerbatimUnavailable);
  });
  it('renders only a valid distinct private text marker literally, without enabling Markdown',()=>{
    expect(showHtmlVerbatimPlainText('assistant','agent',true,true,value)).toBe(true);
    expect(showHtmlVerbatimPlainText('assistant','verified-note-lookup',true,true,value)).toBe(false);
    expect(showHtmlVerbatimPlainText('assistant','agent',false,true,value)).toBe(false);
    const html=renderToStaticMarkup(React.createElement(MessageItem,{message:{role:'assistant',content:value,source:'agent',timestamp:1,textVerbatimReport:true}}));
    expect(html).toContain('aria-label="Exact attachment-text report"');expect(html).toContain('[link](https://fixture.invalid)');
    expect(html).not.toMatch(/<a |<em>|<strong>/);expect(html).not.toContain('Exact extracted-text report');
  });
});

type Mode='right'|'wrong-then-right'|'wrong-twice'|'deny'|'revoke-after-wrong'|'recipient-change'|'ordinary-summary'|'ordinary-old-phrase';
function setup(mode:Mode,selected:File){
  const abort=new AbortController(),posts:Array<{messages:Message[];format?:unknown;options:Record<string,unknown>}>=[],events:AgentEvent[]=[],prompts:PermissionRequest[]=[];
  const bytes=vi.spyOn(selected,'arrayBuffer');let activeDestination=destination;
  const ctx={...context(abort.signal),workspaceDestination:()=>activeDestination};
  const current=()=>{
    const files=activeAttachmentFiles(ctx);
    if(!attachmentScopeCurrent(ctx)||files.length!==1||files[0]!==selected||attachmentRecipient(ctx)!=='ollama/local-text-fixture (http://127.0.0.1:11434)')throw Error(attachmentUnavailable);
  };
  vi.stubGlobal('fetch',vi.fn(async(url:string,init:RequestInit)=>{
    expect(url).toBe(endpoint+'/api/chat');expect(init.method).toBe('POST');
    posts.push(JSON.parse(init.body as string));
    const n=posts.length;
    let answer=n===1?'Action: Attachments.readText\nAction Input: '+JSON.stringify({name}):
      mode.startsWith('ordinary')?'Final Answer: Ordinary summary.':
      mode==='wrong-twice'||['wrong-then-right','revoke-after-wrong'].includes(mode)&&n===2?JSON.stringify(wrong):JSON.stringify(value);
    if(mode==='recipient-change'&&n===2)activeDestination={...destination,model:'changed'};
    return new Response(JSON.stringify({done:false,message:{content:answer}})+'\n'+JSON.stringify({done:true})+'\n',
      {headers:{'content-type':'application/x-ndjson'}});
  }));
  const fallback=vi.fn(async function*(){yield {type:'text' as const,text:'unapproved'};});
  const provider=createRunProvider([{label:'local',create:()=>new OllamaProvider({provider:'ollama',model:destination.model,baseUrl:endpoint,temperature:0.7,maxTokens:512})},
    {label:'unapproved',create:()=>({chat:fallback})}],abort.signal,async()=>{},async()=>{},current);
  const agent=new Agent(provider,globalRegistry,null,e=>{
    events.push(e);if(mode==='revoke-after-wrong'&&e.type==='self_correction')revokeSessionAttachments(sessionId);
  });
  permissionManager.on('request',(req,reply)=>{
    prompts.push(req);expect(req.category).toBe('attachment:read');expect(req.preview).toBeUndefined();
    expect(bytes).not.toHaveBeenCalled();
    reply({scope:'once',granted:mode!=='deny'});
  });
  return{agent,ctx,posts,events,prompts,bytes,fallback};
}
describe('real composer-plan and agent path with synthetic provider transport only',()=>{
  it.each(['right','wrong-then-right','wrong-twice','deny','revoke-after-wrong','recipient-change','ordinary-summary','ordinary-old-phrase'] as const)
  ('%s preserves one exact approved observation and no unverifiable final',async mode=>{
    const selected=file();stage(selected);const x=setup(mode,selected);
    const obj=mode==='ordinary-summary'?'Use Attachments.readText on the selected file notes.txt to summarize it.':
      mode==='ordinary-old-phrase'?objective.replace('exact UTF-8 text','exact extracted plain text'):objective;
    const payload=encodeComposerBrief({objective:'/solo '+obj,context:'Synthetic selected notes.txt metadata; never file content',attachmentCount:1});
    expect(composerAttachmentCount(payload)).toBe(1);const plan=planAgentTask(payload,'verified-composer-queue');
    const run=x.agent.run(plan.primaryTask,x.ctx,[],plan.objective);
    if(mode==='right'||mode==='wrong-then-right'){
      await expect(run).resolves.toBe(value);
      expect(x.events.filter(e=>e.type==='final_answer')).toMatchObject([{type:'final_answer',content:value,privateFileTask:true,textVerbatimReport:true}]);
      const final=x.events.find(e=>e.type==='final_answer');expect(final).not.toHaveProperty('htmlVerbatimReport');
    }else if(mode==='wrong-twice'){
      await expect(run).rejects.toThrow(textVerbatimMismatch);
      expect(x.events.some(e=>e.type==='final_answer')).toBe(false);
    }else if(mode==='deny'){
      await expect(run).resolves.toContain('tool did not run');expect(x.events.some(e=>e.type==='final_answer')).toBe(false);
      expect(x.posts).toHaveLength(1);expect(x.bytes).not.toHaveBeenCalled();
    }else if(mode==='revoke-after-wrong'||mode==='recipient-change'){
      await expect(run).rejects.toThrow(attachmentUnavailable);expect(x.events.some(e=>e.type==='final_answer')).toBe(false);
    }else{
      await expect(run).resolves.toBe('Ordinary summary.');expect(x.posts[1].format).toBeUndefined();
      expect(x.events.find(e=>e.type==='final_answer')).not.toHaveProperty('textVerbatimReport');
    }
    expect(x.prompts).toHaveLength(1);expect(x.fallback).not.toHaveBeenCalled();
    expect(x.posts[0].format).toBeUndefined();expect(JSON.stringify(x.posts[0])).not.toContain('SYNTHETIC_TEXT_8275');
    if(mode!=='deny')expect(x.bytes).toHaveBeenCalledOnce();
    if(!mode.startsWith('ordinary')&&mode!=='deny'){
      expect(x.posts).toHaveLength(mode==='wrong-then-right'||mode==='wrong-twice'?3:2);
      for(const [reportIndex,post] of x.posts.slice(1).entries()){
        expect(post.format).toEqual({type:'string'});
        expect(post.options).toMatchObject({temperature:0,repeat_penalty:1,num_predict:512});
        expect(post.messages).toHaveLength(2);
        const report=textVerbatimReport(name,{name,text:value});
        expect(post.messages[0]).toEqual(textVerbatimMessages(reportIndex===0?report:{...report,retry:true})[0]);
        expect(post.messages[1]).toEqual({role:'user',content:'Observation: '+JSON.stringify({name,text:value})});
        expect(JSON.stringify(post.messages[0])).not.toContain('SYNTHETIC_TEXT_8275');
        expect(JSON.stringify(post)).not.toContain(wrong);
      }
    }
    expect(JSON.stringify(x.events.filter(e=>e.type!=='final_answer'))).not.toContain('SYNTHETIC_TEXT_8275');
    expect(x.agent.getMemory()).toHaveLength(0);
  });
  it.each([{names:['other.txt']},{names:[name,'other.txt']}])('wrong or multiple selected file is refused before contacting model: %j',async({names})=>{
    stage(...names.map(n=>file(value,n)));
    const chat=vi.fn(async function*(){yield {type:'text' as const,text:'Final Answer: guessed'};});
    const agent=new Agent({chat},globalRegistry,null,()=>{});
    await expect(agent.run(objective,context())).rejects.toThrow(textVerbatimUnavailable);expect(chat).not.toHaveBeenCalled();
  });
});
