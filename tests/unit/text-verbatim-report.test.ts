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
import {requestedTextVerbatimFile,requestedHtmlVerbatimFile,textVerbatimReport,textVerbatimMismatch,textVerbatimUnavailable,requestsUnavailableJsonVerbatim,jsonVerbatimUnavailable,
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

describe('explicit one ordinary text attachment exact-report contract, distinct from HTML and normal read',()=>{
  it('only activates a whole exact single supported objective with explicit exact-text wording',()=>{
    for(const phrase of ['exact UTF-8 text','exact text','exact plain text']){
      expect(requestedTextVerbatimFile(objective.replace('exact UTF-8 text',phrase))).toBe(name);
    }
    expect(requestedTextVerbatimFile('/solo '+objective)).toBe(name);
    for(const selectedName of ['notes.md','Résumé.MARKDOWN','values.CSV']){
      expect(requestedTextVerbatimFile(objective.replace(name,selectedName))).toBe(selectedName);
      expect(requestedTextVerbatimFile(objective.replace(name,selectedName).replace('exact UTF-8 text','exact extracted plain text'))).toBeUndefined();
    }
    const exactJson=objective.replace(name,'data.JSON');
    expect(requestsUnavailableJsonVerbatim(exactJson)).toBe(true);
    expect(requestsUnavailableJsonVerbatim('/solo '+exactJson)).toBe(true);
    expect(requestedTextVerbatimFile(exactJson)).toBeUndefined();
    expect(requestsUnavailableJsonVerbatim(exactJson+' Then explain.')).toBe(false);
    expect(requestsUnavailableJsonVerbatim(exactJson.replace('exact UTF-8 text','exact extracted plain text'))).toBe(false);
    expect(requestsUnavailableJsonVerbatim('Use Attachments.readText on the selected file data.JSON to summarize it.')).toBe(false);
    for(const other of [exactJson,objective.replace(name,'notes.yaml'),objective.replace(name,'notes.py'),
      objective.replace(name,'not-supported.pdf'),objective.replace(name,'not-supported.xlsx'),objective.replace(name,'fragment.html'),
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
function setup(mode:Mode,selected:File,expectedText=value){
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
    let answer=n===1?'Action: Attachments.readText\nAction Input: '+JSON.stringify({name:selected.name}):
      mode.startsWith('ordinary')?'Final Answer: Ordinary summary.':
      mode==='wrong-twice'||['wrong-then-right','revoke-after-wrong'].includes(mode)&&n===2?JSON.stringify(wrong):JSON.stringify(expectedText);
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


// Formats newly admitted to the same explicit report grammar; the files are
// synthetic and the transport is mocked, not a new model-quality claim.
const formatFixtures=[
  {filename:'Résumé.MD',mime:'text/markdown',text:'  # SYNTHETIC_EXACT_FORMAT\r\n**Bold** [link](https://fixture.invalid) Café e\u0301 🪐\n'},
  {filename:'notes.markdown',mime:'text/markdown',text:'SYNTHETIC_EXACT_FORMAT\n<em>literal Markdown</em> اردو\t\n'},
  {filename:'table.CSV',mime:'text/csv',text:'SYNTHETIC_EXACT_FORMAT,city\r\n"a,b","Café"\r\n'},
 ] as const;
const jsonFixture={filename:'data.json',mime:'application/json',text:JSON.stringify({marker:'SYNTHETIC_ORDINARY_JSON',label:'Café کراچی',escaped:'line\n"quoted"\t\\path'},null,2).replaceAll('\n','\r\n')+'\r\n'};
describe('explicit exact Markdown and CSV use the unchanged private report/permission boundary',()=>{
  it.each(formatFixtures.flatMap(format=>(['right','wrong-then-right','wrong-twice','deny','revoke-after-wrong','recipient-change','ordinary-summary','ordinary-old-phrase'] as const)
    .map(mode=>({...format,mode}))))('$filename · $mode',async({filename,mime,text,mode})=>{
    const selected=new File([text],filename,{type:mime});
    stage(selected);const x=setup(mode,selected,text);
    const exact='Use Attachments.readText on the selected file '+filename+'. Reply with only the exact UTF-8 text.';
    const obj=mode==='ordinary-summary'?'Use Attachments.readText on the selected file '+filename+' to summarize it.':
      mode==='ordinary-old-phrase'?exact.replace('exact UTF-8 text','exact extracted plain text'):exact;
    const payload=encodeComposerBrief({objective:'/solo '+obj,context:'Synthetic selected filename metadata only',attachmentCount:1});
    expect(composerAttachmentCount(payload)).toBe(1);
    const plan=planAgentTask(payload,'verified-composer-queue');
    const run=x.agent.run(plan.primaryTask,x.ctx,[],plan.objective);
    if(mode==='right'||mode==='wrong-then-right'){
      await expect(run).resolves.toBe(text);
      const finals=x.events.filter(e=>e.type==='final_answer');
      expect(finals).toMatchObject([{type:'final_answer',content:text,privateFileTask:true,textVerbatimReport:true}]);
      expect(finals[0]).not.toHaveProperty('htmlVerbatimReport');
      const literal=renderToStaticMarkup(React.createElement(MessageItem,{message:{role:'assistant',content:text,source:'agent',timestamp:1,textVerbatimReport:true}}));
      expect(literal).toContain('aria-label="Exact attachment-text report"');
      expect(literal).not.toMatch(/<a |<em>|<strong>|<code>|<pre>/);
    }else if(mode==='wrong-twice'){
      await expect(run).rejects.toThrow(textVerbatimMismatch);
      expect(x.events.some(e=>e.type==='final_answer')).toBe(false);
    }else if(mode==='deny'){
      await expect(run).resolves.toContain('tool did not run');expect(x.events.some(e=>e.type==='final_answer')).toBe(false);
      expect(x.posts).toHaveLength(1);expect(x.bytes).not.toHaveBeenCalled();
    }else if(mode==='revoke-after-wrong'||mode==='recipient-change'){
      await expect(run).rejects.toThrow(attachmentUnavailable);
      expect(x.events.some(e=>e.type==='final_answer')).toBe(false);
    }else{
      await expect(run).resolves.toBe('Ordinary summary.');
      expect(x.posts[1].format).toBeUndefined();
      expect(x.events.find(e=>e.type==='final_answer')).not.toHaveProperty('textVerbatimReport');
    }
    expect(x.prompts).toHaveLength(1);expect(x.fallback).not.toHaveBeenCalled();
    expect(x.posts[0].format).toBeUndefined();
    expect(JSON.stringify(x.posts[0])).not.toContain('SYNTHETIC_EXACT_FORMAT');
    if(mode!=='deny')expect(x.bytes).toHaveBeenCalledOnce();
    if(!mode.startsWith('ordinary')&&mode!=='deny'){
      expect(x.posts).toHaveLength(mode==='wrong-then-right'||mode==='wrong-twice'?3:2);
      for(const [reportIndex,post] of x.posts.slice(1).entries()){
        expect(post.format).toEqual({type:'string'});
        expect(post.options).toMatchObject({temperature:0,repeat_penalty:1,num_predict:512});
        expect(post.messages).toHaveLength(2);
        const report=textVerbatimReport(filename,{name:filename,text});
        expect(post.messages[0]).toEqual(textVerbatimMessages(reportIndex===0?report:{...report,retry:true})[0]);
        expect(post.messages[1]).toEqual({role:'user',content:'Observation: '+JSON.stringify({name:filename,text})});
        expect(JSON.stringify(post.messages[0])).not.toContain('SYNTHETIC_EXACT_FORMAT');
        expect(JSON.stringify(post)).not.toContain(wrong);
      }
    }
    expect(JSON.stringify(x.events.filter(e=>e.type!=='final_answer'))).not.toContain('SYNTHETIC_EXACT_FORMAT');
    expect(x.agent.getMemory()).toHaveLength(0);
  });
  it.each([{filename:name,mime:'text/plain',text:value},...formatFixtures])(
    '$filename corrects a wrong exact filename proposal before any tool call, permission or file read',async({filename,mime,text})=>{
      const selected=new File([text],filename,{type:mime});
      stage(selected);
      const ctx=context(),bytes=vi.spyOn(selected,'arrayBuffer'),execution=vi.spyOn(globalRegistry,'execute');
      const posts:Array<{messages:Message[];format?:unknown;options?:Record<string,unknown>}>=[],prompts:PermissionRequest[]=[],events:AgentEvent[]=[];
      const wrongName='SYNTHETIC_UNSELECTED_NAME.txt';
      const privateMarker=filename===name?'SYNTHETIC_TEXT_8275':'SYNTHETIC_EXACT_FORMAT';
      vi.stubGlobal('fetch',vi.fn(async(url:string,init:RequestInit)=>{
        expect(url).toBe(endpoint+'/api/chat');expect(init.method).toBe('POST');
        const post=JSON.parse(init.body as string);posts.push(post);
        let answer:string;
        if(posts.length===1){
          expect(execution).not.toHaveBeenCalled();expect(prompts).toHaveLength(0);expect(bytes).not.toHaveBeenCalled();
          expect(JSON.stringify(post.messages)).not.toContain(privateMarker);
          answer='Action: Attachments.readText\nAction Input: '+JSON.stringify({name:wrongName});
        }else if(posts.length===2){
          expect(execution).not.toHaveBeenCalled();expect(prompts).toHaveLength(0);expect(bytes).not.toHaveBeenCalled();
          expect(events.some(e=>e.type==='tool_call'||e.type==='tool_result')).toBe(false);
          expect(events.some(e=>e.type==='self_correction')).toBe(true);
          expect(JSON.stringify(post.messages)).toContain('Use the exact filename of the single selected text attachment supplied by the user. No file was read.');
          expect(JSON.stringify(post.messages)).not.toContain(wrongName);
          expect(JSON.stringify(post.messages)).not.toContain(privateMarker);
          answer='Action: Attachments.readText\nAction Input: '+JSON.stringify({name:filename});
        }else{
          expect(posts).toHaveLength(3);expect(execution).toHaveBeenCalledTimes(1);expect(prompts).toHaveLength(1);expect(bytes).toHaveBeenCalledOnce();
          expect(execution.mock.calls[0][0]).toBe('Attachments.readText');
          expect(execution.mock.calls[0][1]).toEqual({name:filename});
          expect(post.format).toEqual({type:'string'});
          expect(post.messages).toEqual(textVerbatimMessages(textVerbatimReport(filename,{name:filename,text})));
          answer=JSON.stringify(text);
        }
        return new Response(JSON.stringify({done:false,message:{content:answer}})+'\n'+JSON.stringify({done:true})+'\n',
          {headers:{'content-type':'application/x-ndjson'}});
      }));
      permissionManager.on('request',(req,reply)=>{
        expect(posts).toHaveLength(2);expect(bytes).not.toHaveBeenCalled();
        prompts.push(req);expect(req.category).toBe('attachment:read');expect(req.onceOnly).toBe(true);expect(req.preview).toBeUndefined();
        expect(req.actionDescription).toContain('read “'+filename+'” and send the text to '+attachmentRecipient(ctx));
        expect(req.actionDescription).not.toContain(wrongName);
        reply({scope:'once',granted:true});
      });
      const fallback=vi.fn(async function*(){yield {type:'text' as const,text:'unapproved'};});
      const provider=createRunProvider([
        {label:'local',create:()=>new OllamaProvider({provider:'ollama',model:destination.model,baseUrl:endpoint,temperature:0.7,maxTokens:512})},
        {label:'unapproved',create:()=>({chat:fallback})},
      ],ctx.signal,async()=>{},async()=>{},()=>{
        if(!attachmentScopeCurrent(ctx)||activeAttachmentFiles(ctx)[0]!==selected||
          attachmentRecipient(ctx)!=='ollama/local-text-fixture (http://127.0.0.1:11434)')throw Error(attachmentUnavailable);
      });
      const agent=new Agent(provider,globalRegistry,null,event=>events.push(event));
      const objective='Use Attachments.readText on the selected file '+filename+'. Reply with only the exact UTF-8 text.';
      await expect(agent.run(objective,ctx)).resolves.toBe(text);
      expect(posts).toHaveLength(3);expect(execution).toHaveBeenCalledTimes(1);expect(prompts).toHaveLength(1);expect(bytes).toHaveBeenCalledOnce();
      expect(fallback).not.toHaveBeenCalled();
      expect(events.filter(e=>e.type==='final_answer')).toMatchObject([{type:'final_answer',content:text,privateFileTask:true,textVerbatimReport:true}]);
      const nonfinal=JSON.stringify(events.filter(e=>e.type!=='final_answer'));
      expect(nonfinal).not.toContain(wrongName);expect(nonfinal).not.toContain(privateMarker);
      expect(agent.getMemory()).toHaveLength(0);
    }
  );
  it.each([
    {filename:'invalid.md',mime:'text/markdown',bytes:new Uint8Array([0xff,0xfe,0xff])},
    {filename:'invalid.csv',mime:'text/csv',bytes:new Uint8Array([0x41,0x00,0x42])},
  ])('invalid UTF-8 or control bytes in $filename fail closed after the single approval',async({filename,mime,bytes})=>{
    const selected=new File([bytes],filename,{type:mime});
    stage(selected);const x=setup('right',selected);
    const objective='Use Attachments.readText on the selected file '+filename+'. Reply with only the exact UTF-8 text.';
    await expect(x.agent.run(objective,x.ctx)).rejects.toThrow(textVerbatimUnavailable);
    expect(x.posts).toHaveLength(1);expect(x.prompts).toHaveLength(1);expect(x.bytes).toHaveBeenCalledOnce();
    expect(x.events.some(e=>e.type==='final_answer')).toBe(false);
    expect(x.fallback).not.toHaveBeenCalled();
  });
  it.each(formatFixtures)('wrong or multiple selections for $filename refuse before provider contact',async({filename,mime,text})=>{
    const objective='Use Attachments.readText on the selected file '+filename+'. Reply with only the exact UTF-8 text.';
    for(const selected of [
      [new File([text],'other.txt',{type:'text/plain'})],
      [new File([text],filename,{type:mime}),new File([text],'other.txt',{type:'text/plain'})],
    ]){
      stage(...selected);
      const chat=vi.fn(async function*(){yield {type:'text' as const,text:'Final Answer: guessed'};});
      const agent=new Agent({chat},globalRegistry,null,()=>{});
      await expect(agent.run(objective,context())).rejects.toThrow(textVerbatimUnavailable);
      expect(chat).not.toHaveBeenCalled();
      revokeSessionAttachments(sessionId);
    }
  });
});


describe('JSON stays in ordinary reads; the closed exact JSON request is explicitly refused',()=>{
  it('refuses an explicit exact JSON request before a provider, tool, permission, or File read even when selected',async()=>{
    const {filename,mime,text}=jsonFixture;
    const selected=new File([text],filename,{type:mime});
    stage(selected);
    const bytes=vi.spyOn(selected,'arrayBuffer'),execution=vi.spyOn(globalRegistry,'execute');
    const chat=vi.fn(async function*(){yield {type:'text' as const,text:'Final Answer: guessed'};});
    const prompts:PermissionRequest[]=[],events:AgentEvent[]=[];
    permissionManager.on('request',(req,reply)=>{prompts.push(req);reply({scope:'once',granted:false});});
    const agent=new Agent({chat},globalRegistry,null,event=>events.push(event));
    const objective='Use Attachments.readText on the selected file '+filename+'. Reply with only the exact UTF-8 text.';
    const brief=encodeComposerBrief({objective:'/solo '+objective,context:'Synthetic selected JSON filename metadata only',attachmentCount:1});
    const plan=planAgentTask(brief,'verified-composer-queue');
    await expect(agent.run(plan.primaryTask,context(),[],plan.objective)).rejects.toThrow(jsonVerbatimUnavailable);
    expect(requestedTextVerbatimFile(plan.objective)).toBeUndefined();
    expect(requestsUnavailableJsonVerbatim(plan.objective)).toBe(true);
    expect(chat).not.toHaveBeenCalled();expect(execution).not.toHaveBeenCalled();expect(bytes).not.toHaveBeenCalled();expect(prompts).toEqual([]);
    expect(events).toEqual([]);expect(agent.getMemory()).toHaveLength(0);
    await expect(agent.run(objective,{...context(),attachmentTaskId:undefined})).rejects.toThrow(jsonVerbatimUnavailable);
    expect(chat).not.toHaveBeenCalled();expect(execution).not.toHaveBeenCalled();
  });
  it.each(['ordinary-summary','ordinary-old-phrase'] as const)('ordinary JSON remains available with one approved literal text read: %s',async mode=>{
    const {filename,mime,text}=jsonFixture;
    const selected=new File([text],filename,{type:mime});stage(selected);
    const x=setup(mode,selected,text);
    const objective=mode==='ordinary-summary'?'Use Attachments.readText on the selected file '+filename+' to summarize it.':
      'Use Attachments.readText on the selected file '+filename+'. Reply with only the exact extracted plain text.';
    expect(requestsUnavailableJsonVerbatim(objective)).toBe(false);
    const brief=encodeComposerBrief({objective:'/solo '+objective,context:'Synthetic selected JSON metadata only',attachmentCount:1});
    const plan=planAgentTask(brief,'verified-composer-queue');
    await expect(x.agent.run(plan.primaryTask,x.ctx,[],plan.objective)).resolves.toBe('Ordinary summary.');
    expect(x.prompts).toHaveLength(1);expect(x.bytes).toHaveBeenCalledOnce();expect(x.fallback).not.toHaveBeenCalled();
    expect(x.posts).toHaveLength(2);expect(x.posts[0].format).toBeUndefined();expect(x.posts[1].format).toBeUndefined();
    expect(JSON.stringify(x.posts[0])).not.toContain('SYNTHETIC_ORDINARY_JSON');
    const observations=x.posts[1].messages.filter(m=>m.role==='user'&&m.content.startsWith('Observation: '));
    expect(observations).toHaveLength(1);
    expect(JSON.parse(observations[0].content.slice('Observation: '.length))).toEqual({name:filename,text});
    const finals=x.events.filter(e=>e.type==='final_answer');
    expect(finals).toMatchObject([{content:'Ordinary summary.',privateFileTask:true}]);
    expect(finals[0]).not.toHaveProperty('textVerbatimReport');expect(finals[0]).not.toHaveProperty('htmlVerbatimReport');
    expect(JSON.stringify(x.events.filter(e=>e.type!=='final_answer'))).not.toContain('SYNTHETIC_ORDINARY_JSON');
    expect(x.agent.getMemory()).toHaveLength(0);
  });
});
