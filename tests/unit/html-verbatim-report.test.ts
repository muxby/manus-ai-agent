import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {afterEach,describe,expect,it,vi} from 'vitest';
import {Agent} from '../../src/agent-core/agent';
import {createRunProvider} from '../../src/agent-core/os/runProvider';
import {OllamaProvider,type ModelProvider} from '../../src/agent-core/os';
import type {AgentEvent,Message,ToolContext,WorkspaceDestination} from '../../src/agent-core/types';
import {globalRegistry} from '../../src/tools/registry';
import {permissionManager,type PermissionRequest} from '../../src/agent-core/security/permissions';
import {auditService} from '../../src/agent-core/security/audit';
import {activeAttachmentFiles,attachmentRecipient,attachmentScopeCurrent,attachmentUnavailable,bindAttachmentFiles,
  revokeSessionAttachments,stageAttachmentFiles} from '../../src/tools/attachments';
import {requestedHtmlVerbatimFile,htmlVerbatimSchema,htmlVerbatimReport,htmlVerbatimMessages,checkHtmlVerbatimReport,
  htmlVerbatimMismatch,htmlVerbatimUnavailable,showHtmlVerbatimPlainText,MAX_HTML_VERBATIM_WIRE_BYTES} from '../../src/agent-core/htmlVerbatimReport';
import {MessageItem} from '../../src/components/MessageFeed/MessageItem';

const sessionId='html-verbatim-fixture',taskId='html-verbatim-task',runId='html-verbatim-run';
const endpoint='http://127.0.0.1:11434',destination:WorkspaceDestination={provider:'ollama',model:'verbatim-fixture',endpoint};
const name='fragment.html',link='https://fixture.invalid/LITERAL_LINK',fence='\x60\x60\x60fence\x60\x60\x60',raw='RAW_HTML_SOURCE_49617',wrong='WRONG_REPORT_93510';
const expected='*literal* [link]('+link+') '+fence+' & "quote" e\u0301 🪐 <angle>';
const html='<main><p>*literal* [link]('+link+') '+fence+' &amp; "quote" e\u0301 🪐 &lt;angle&gt;</p>'+
  '<img src="https://fixture.invalid/'+raw+'"><script>'+raw+'</script></main>';
const objective='Use Attachments.readText on the selected file '+name+'. Reply with only the exact extracted plain text.';
const file=(source=html,filename=name,type='text/html')=>new File([source],filename,{type});
const context=(more:Partial<ToolContext>={}):ToolContext=>({sessionId,runId,attachmentTaskId:taskId,signal:new AbortController().signal,
  workspaceDestination:()=>destination,workingDirectory:'',onProgress(){},...more});
function stage(...files:File[]){
  expect(stageAttachmentFiles(sessionId,taskId,files)).toBe(true);
  expect(bindAttachmentFiles(sessionId,taskId,runId,files.length)).toBe(true);
}
afterEach(()=>{permissionManager.removeAllListeners('request');revokeSessionAttachments(sessionId);vi.restoreAllMocks();vi.unstubAllGlobals();});

describe('explicit extracted-text contract and literal model-authored display',()=>{
  it('recognizes only the exact single-file HTML verbatim objective and no generic summary',()=>{
    expect(requestedHtmlVerbatimFile(objective)).toBe(name);
    expect(requestedHtmlVerbatimFile('/solo '+objective)).toBe(name);
    expect(requestedHtmlVerbatimFile(objective.replace(name,'A file (2).HTM'))).toBe('A file (2).HTM');
    for(const other of [objective+' Then summarize.',objective.replace(name,'notes.txt'),'Summarize the attached HTML.',
      'Use Attachments.readText on the selected file fragment.html. Reply with only the exact digits.',
      'Discuss the request "'+objective+'"'])expect(requestedHtmlVerbatimFile(other)).toBeUndefined();
  });
  it('uses a generic JSON string grammar, only actual approved observation, strict decoded full equality and bounded wire',()=>{
    const report=htmlVerbatimReport(name,{name,text:expected});
    expect(htmlVerbatimSchema()).toEqual({type:'string'});
    const messages=htmlVerbatimMessages(report);
    expect(messages).toHaveLength(2);
    expect(messages[1]).toEqual({role:'user',content:'Observation: '+JSON.stringify({name,text:expected})});
    expect(messages[0].content).not.toContain(expected);
    expect(checkHtmlVerbatimReport(report,' \n'+JSON.stringify(expected)+' \r')).toBe(expected);
    for(const invalid of [expected,'Final Answer: '+expected,JSON.stringify(expected+' '),JSON.stringify(expected.replace('e\u0301','é')),
      JSON.stringify({text:expected}),'null',JSON.stringify(expected)+JSON.stringify(expected),' '.repeat(MAX_HTML_VERBATIM_WIRE_BYTES+1)])
      expect(checkHtmlVerbatimReport(report,invalid)).toBeUndefined();
    const repair=htmlVerbatimMessages({...report,retry:true});
    expect(repair[0].content).not.toBe(messages[0].content);
    expect(repair[0].content).not.toContain(expected);
    expect(repair[1]).toEqual(messages[1]);
    for(const text of ['tea, then tea','the ignored filename','a forced repair',"  同じ 同じ"]){
      const other=htmlVerbatimReport('different.htm',{name:'different.htm',text});
      expect(htmlVerbatimMessages(other)[0]).toEqual(messages[0]);
      expect(htmlVerbatimMessages({...other,retry:true})[0]).toEqual(repair[0]);
    }
    const lines='  a\r\nb\tc\n';
    const exactLines=htmlVerbatimReport(name,{name,text:lines});
    expect(checkHtmlVerbatimReport(exactLines,JSON.stringify(lines))).toBe(lines);
    expect(checkHtmlVerbatimReport(exactLines,JSON.stringify(lines.replace('\r\n','\n')))).toBeUndefined();
    expect(checkHtmlVerbatimReport(exactLines,JSON.stringify(lines.trim()))).toBeUndefined();
    expect(()=>htmlVerbatimReport(name,{name:'other.html',text:expected})).toThrow(htmlVerbatimUnavailable);
    expect(()=>htmlVerbatimReport(name,{name,text:expected,hidden:'other'})).toThrow(htmlVerbatimUnavailable);
  });
  it('only the valid private agent presentation flag renders literal markdown/link/fence text inertly',()=>{
    expect(showHtmlVerbatimPlainText('assistant','agent',true,true,expected)).toBe(true);
    for(const args of [['user','agent',true,true,expected],['assistant','verified-note-lookup',true,true,expected],
      ['assistant','agent',false,true,expected],['assistant','agent',true,undefined,expected],['assistant','agent',true,true,'é'.repeat(2049)],
      ['assistant','agent',true,true,'\uD800']] as const)
      expect(showHtmlVerbatimPlainText(args[0],args[1],args[2],args[3],args[4])).toBe(false);
    const rendered=renderToStaticMarkup(React.createElement(MessageItem,{message:{
      role:'assistant',source:'agent',content:expected,timestamp:1,htmlVerbatimReport:true}}));
    expect(rendered).toContain('aria-label="Exact extracted-text report"');
    expect(rendered).toContain('*literal* [link]('+link+')');
    expect(rendered).toContain(fence+' &amp; &quot;quote&quot;');
    expect(rendered).toContain('&lt;angle&gt;');
    expect(rendered).not.toMatch(/<a |<em>|<strong>/);
  });
});

describe('genuine model-authored exact HTML reporting with synthetic local transport',()=>{
  type Mode='right'|'wrong-then-right'|'bare-then-right'|'wrong-twice'|'deny-first'|'deny-second'|'revoke-second'|
    'revoke-after-wrong'|'same-task-replace'|'recipient-change'|'post-revoke'|'summary'|'plain';
  function setup(mode:Mode,selectedName=name){
    const abort=new AbortController(),posted:Array<{messages:Message[];format?:unknown;options:{temperature:number;num_predict:number;repeat_penalty?:number}}>=[],events:AgentEvent[]=[];
    const prompts:PermissionRequest[]=[],attempts:number[]=[];
    let target=destination,calls=0;
    const ctx=context({signal:abort.signal,workspaceDestination:()=>target}),original=activeAttachmentFiles(ctx);
    const assertCurrent=()=>{
      const live=activeAttachmentFiles(ctx);
      if(!attachmentScopeCurrent(ctx)||attachmentRecipient(ctx)!=='ollama/verbatim-fixture (http://127.0.0.1:11434)'||
        live.length!==original.length||live.some((f,i)=>f!==original[i]))throw Error(attachmentUnavailable);
    };
    vi.stubGlobal('fetch',vi.fn(async(url:string,init:RequestInit)=>{
      expect(url).toBe(endpoint+'/api/chat');expect(init.method).toBe('POST');posted.push(JSON.parse(init.body as string));
      let text=posted.length===1?'Action: Attachments.readText\nAction Input: '+JSON.stringify({name:selectedName}):
        mode==='summary'||mode==='plain'?'Final Answer: Ordinary summary.':
        mode==='wrong-twice'||mode==='wrong-then-right'&&posted.length===2?JSON.stringify(wrong):
        mode==='bare-then-right'&&posted.length===2?'Final Answer: '+expected:JSON.stringify(expected);
      if(mode==='revoke-after-wrong'&&posted.length===2)text=JSON.stringify(wrong);
      if(mode==='post-revoke'&&posted.length===2)revokeSessionAttachments(sessionId);
      return new Response(JSON.stringify({done:false,message:{content:text}})+'\n'+JSON.stringify({done:true})+'\n',
        {headers:{'content-type':'application/x-ndjson'}});
    }));
    const fallback=vi.fn(async function*(){yield{type:'text' as const,text:'not approved'};});
    const gateway=createRunProvider([{label:'approved',create:()=>new OllamaProvider({provider:'ollama',model:destination.model,baseUrl:endpoint})},
      {label:'not approved',create:()=>({chat:fallback})}],abort.signal,async i=>{attempts.push(i);},async()=>{},assertCurrent);
    const provider:ModelProvider={async *chat(messages,options){
      calls++;
      if(calls===2&&mode==='same-task-replace'){await Promise.resolve();revokeSessionAttachments(sessionId);stage(file('<p>Unapproved replacement</p>'));}
      if(calls===2&&mode==='recipient-change'){await Promise.resolve();target={...destination,model:'other'};}
      yield* gateway.chat(messages,options);
    }};
    const agent=new Agent(provider,globalRegistry,null,event=>{
      events.push(event);if(mode==='revoke-after-wrong'&&event.type==='self_correction')revokeSessionAttachments(sessionId);
    });
    permissionManager.on('request',(req,reply)=>{
      prompts.push(req);
      if(req.category==='attachment:html-transfer'){
        expect(req.preview?.content).toBe(expected);
        if(mode==='revoke-second')revokeSessionAttachments(sessionId);
      }
      reply({granted:!(mode==='deny-first'&&req.category==='attachment:html-extract'||mode==='deny-second'&&req.category==='attachment:html-transfer'),scope:'once'});
    });
    return{agent,ctx,posted,events,prompts,attempts,fallback};
  }
  it.each(['right','wrong-then-right','bare-then-right','wrong-twice','deny-first','deny-second','revoke-second','revoke-after-wrong',
    'same-task-replace','recipient-change','post-revoke','summary','plain'] as const)('%s keeps exact approved observation and genuine output boundaries',async(mode)=>{
    const selected=mode==='plain'?file('synthetic plain text','notes.txt','text/plain'):file();
    stage(selected);const bytes=vi.spyOn(selected,'arrayBuffer'),x=setup(mode,selected.name);
    const task=mode==='summary'?'Use Attachments.readText on the selected file fragment.html to summarize it.':mode==='plain'?objective.replace(name,'notes.txt'):objective;
    const run=x.agent.run(task,x.ctx);
    if(['right','wrong-then-right','bare-then-right','summary','plain'].includes(mode)){
      await expect(run).resolves.toBe(['summary','plain'].includes(mode)?'Ordinary summary.':expected);
      const final=x.events.find(e=>e.type==='final_answer');
      expect(final).toMatchObject({privateFileTask:true});
      expect(final?.type==='final_answer'&&final.htmlVerbatimReport===true).toBe(!['summary','plain'].includes(mode));
      expect(x.posted).toHaveLength(['wrong-then-right','bare-then-right'].includes(mode)?3:2);
    }else if(mode==='wrong-twice'){
      await expect(run).rejects.toThrow(htmlVerbatimMismatch);expect(x.posted).toHaveLength(3);
      expect(x.events.some(e=>e.type==='final_answer')).toBe(false);
    }else if(mode==='deny-first'||mode==='deny-second'){
      await expect(run).resolves.toContain(mode==='deny-first'?'tool did not run':'Local extraction completed');
      expect(x.posted).toHaveLength(1);expect(x.events.some(e=>e.type==='final_answer')).toBe(false);
    }else{
      await expect(run).rejects.toThrow(attachmentUnavailable);
      expect(x.posted).toHaveLength(mode==='revoke-after-wrong'||mode==='post-revoke'?2:1);
      expect(x.events.some(e=>e.type==='final_answer')).toBe(false);
    }
    expect(x.posted[0].options).toMatchObject({temperature:0.7,num_predict:4096});
    expect(x.posted[0].options).not.toHaveProperty('repeat_penalty');
    expect(x.attempts).toEqual([0]);expect(x.fallback).not.toHaveBeenCalled();
    expect(x.events.filter(e=>e.type==='tool_call')).toHaveLength(1);
    if(['right','wrong-then-right','bare-then-right','wrong-twice','revoke-after-wrong','post-revoke'].includes(mode)){
      expect(x.prompts.map(r=>r.category)).toEqual(['attachment:html-extract','attachment:html-transfer']);
      expect(bytes).toHaveBeenCalledOnce();
      for(const post of x.posted.slice(1)){
        expect(post.format).toEqual({type:'string'});
        expect(post.options).toEqual({temperature:0,repeat_penalty:1,num_predict:4096});
        expect(post.messages).toHaveLength(2);expect(post.messages[0].role).toBe('system');
        expect(post.messages[1]).toEqual({role:'user',content:'Observation: '+JSON.stringify({name,text:expected})});
        expect(post.messages[0].content).not.toContain(expected);expect(JSON.stringify(post)).not.toContain(wrong);
      }
    }
    if(mode==='summary'||mode==='plain'){
      expect(x.posted[1].format).toBeUndefined();
      expect(x.posted[1].options).toEqual(x.posted[0].options);
    }
    expect(JSON.stringify(x.posted[0])).not.toContain(expected);
    expect(JSON.stringify(x.posted)).not.toContain(raw);
    const activity=JSON.stringify(x.events.filter(e=>e.type!=='final_answer'));
    expect(activity).not.toContain(raw);expect(activity).not.toContain(wrong);expect(activity).not.toContain(expected);
    expect(JSON.stringify(await auditService.getLogs())).not.toContain(raw);
    expect(x.agent.getMemory()).toHaveLength(0);
  });
  it.each([{names:['other.html']},{names:[name,'other.html']}])('requires the single exact task-bound HTML file before any model call: %j',async({names})=>{
    stage(...names.map(n=>file(html,n)));
    const chat=vi.fn(async function*(){yield{type:'text',text:'Final Answer: guessed'};});
    const agent=new Agent({chat},globalRegistry,null,()=>{});
    await expect(agent.run(objective,context())).rejects.toThrow(htmlVerbatimUnavailable);
    expect(chat).not.toHaveBeenCalled();
  });
});
