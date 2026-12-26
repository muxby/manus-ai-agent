import {afterEach,describe,expect,it,vi} from 'vitest';
import {Agent} from '../../src/agent-core/agent';
import {OllamaProvider,type ModelProvider} from '../../src/agent-core/os';
import {createRunProvider} from '../../src/agent-core/os/runProvider';
import type {AgentEvent,Message,WorkspaceDestination} from '../../src/agent-core/types';
import {ToolRegistry} from '../../src/tools/registry';
import {permissionManager,type PermissionRequest} from '../../src/agent-core/security/permissions';
import {auditService} from '../../src/agent-core/security/audit';
import {attachmentUnavailable} from '../../src/tools/attachments';
import {memoryNoteUnavailable} from '../../src/tools/memoryNotes';
import {selectWorkspace,revokeWorkspace,workspaceObservationUnavailable} from '../../src/tools/workspace';
import {requestedWorkspaceIntegerPath,matchesWorkspaceIntegerInput,workspaceIntegerReport,workspaceIntegerMessages,checkWorkspaceIntegerResponse,
  workspaceIntegerUnavailable,workspaceIntegerRecipientRequired,workspaceIntegerLiteralRequired,workspaceIntegerMismatch,workspaceIntegerAbstained} from '../../src/agent-core/workspaceIntegerReport';

const session='workspace-integer-fixture';
const endpoint='http://127.0.0.1:11434';
const path='notes/daily.txt';
const marker='SYNTHETIC_WORKSPACE_SELECTED_TEXT';
const source=marker+' number: -7349.';
const objective='Use Workspace.readText on '+path+'. Wait for the actual tool observation, then report only the integer in the file.';
const local:WorkspaceDestination={provider:'ollama',model:'fixture',endpoint};
const proposal=(input:unknown={path})=>'Action: Workspace.readText\nAction Input: '+JSON.stringify(input);
const wire=(text:string)=>new Response(JSON.stringify({done:false,message:{content:text}})+'\n'+JSON.stringify({done:true})+'\n');
function fixtureFile(name=path,text=source){
  const b=new Blob([text]) as unknown as File;
  Object.defineProperties(b,{name:{value:name.split('/').pop()},webkitRelativePath:{value:'fixture/'+name}});
  return b;
}
afterEach(()=>{
  permissionManager.removeAllListeners('request');revokeWorkspace(session);
  for(const p of permissionManager.getPermissions())if(p.tool_category.startsWith('workspace:'))permissionManager.revokePermission(p.id);
  vi.restoreAllMocks();vi.unstubAllGlobals();
});

describe('narrow explicit single-file integer report contract',()=>{
  it('opts in only a literal single named workspace read and standalone integer directive',()=>{
    expect(requestedWorkspaceIntegerPath(objective)).toBe(path);
    expect(requestedWorkspaceIntegerPath('Use Workspace.readText on note.txt. Reply with only the integer.')).toBe('note.txt');
    expect(requestedWorkspaceIntegerPath('Please call Workspace.readText on one-two.md. Answer only with one integer from that file.')).toBe('one-two.md');
    for(const value of [
      'Use Workspace.readText on note.txt. Reply with only the number.',
      'Use Workspace.readText on note.txt. Summarize it.',
      'Use Workspace.readText on note.txt. Reply with only the integer, then explain it.',
      'Use Workspace.readText on note.txt and other.txt. Reply with only the integer.',
      'Use Workspace.readText on note.txt. Use Utility.wordCount. Reply with only the integer.',
      'Use Workspace.readLines on note.txt. Reply with only the integer.',
      'Use Workspace.readText on ../note.txt. Reply with only the integer.',
      'Use Workspace.readText on folder/../note.txt. Reply with only the integer.',
      'Use Workspace.readText on folder//note.txt. Reply with only the integer.',
      'Use Workspace.readText on folder/.hidden.txt. Reply with only the integer.',
      'Use Workspace.readText on /note.txt. Reply with only the integer.',
      'Use Workspace.readText on "note.txt". Reply with only the integer.',
      'Use Workspace.readtext on note.txt. Reply with only the integer.',
      'Example: Use Workspace.readText on note.txt. Reply with only the integer.',
    ])expect(requestedWorkspaceIntegerPath(value)).toBeUndefined();
  });
  it('binds exactly the named complete file; rejects extra/partial/accessor arguments',()=>{
    expect(matchesWorkspaceIntegerInput(path,{path})).toBe(true);
    expect(matchesWorkspaceIntegerInput(path,{path,offset:0})).toBe(true);
    const getter=vi.fn(()=>path);
    for(const value of [{path:'other.txt'},{path,offset:1},{path,offset:null},{path,extra:'ignored'},
      Object.assign(Object.create({path}),{}),Object.defineProperty({},'path',{get:getter,enumerable:true})])
      expect(matchesWorkspaceIntegerInput(path,value)).toBe(false);
    expect(getter).not.toHaveBeenCalled();
  });
  it('validates only one complete whole-line safe integer or a simple labeled literal, including both safe boundaries',()=>{
    const fixtures=[
      ['0','0'],['-0','-0'],['-7349','-7349'],[' 7349\t\n','7349'],
      ['9007199254740991','9007199254740991'],['-9007199254740991','-9007199254740991'],
      ['Daily synthetic fixture number: 4267.','4267'],['item-count = -5932\r\n','-5932'],
      ['SYNTHETIC_WORKSPACE_SELECTED_TEXT number: -7349.','-7349'],['Count : 0\r','0'],
    ];
    for(const [text,expected] of fixtures){
      const report=workspaceIntegerReport(path,{path,text,nextOffset:null});
      expect(report.expectedLiteral).toBe(expected);
      expect(checkWorkspaceIntegerResponse(report,' \t'+expected+'\r\n')).toEqual({kind:'finish',answer:expected});
      expect(checkWorkspaceIntegerResponse(report,'null')).toEqual({kind:'abstain'});
    }
  });
  it('rejects unsupported literal syntax, ambiguity, multiline source, Unicode controls, and unsafe ranges rather than scanning prose',()=>{
    for(const text of [
      'No integer is present.','Values: 4927 and -1836.','Count: 7 8','Count: 4; Other: 5',
      'Count: 7\nOther: 8','7\n\n','\n7','7\r\n8',
      'The count is 7.','42.','Count: +42','Count: 042','Count: -01','Count: 1.0',
      'Count: 1e3','Count: 1,000','Count: 1_000','Count: 3/4','Count: (42)',
      'Count2: 42','Version 2: 42','42: 42','Count: 42 extra','Count: 42..',
      'Count: 9007199254740992','-9007199254740992','9'.repeat(100),
      'Count: −42','Count: ٤٢','Count: 42\u200f','42\u2028','COUNT\u00a0: 42',
      'A'.repeat(121)+': 42','A'+ ' '.repeat(158)+': 42','Count: 42\u0000',
    ]){
      expect(()=>workspaceIntegerReport(path,{path,text,nextOffset:null}),JSON.stringify(text)).toThrow(workspaceIntegerLiteralRequired);
    }
  });
  it('requires the exact validated model-authored integer, not only a safe format, and treats null as terminal abstention',()=>{
    const report=workspaceIntegerReport(path,{path,text:source,nextOffset:null});
    expect(checkWorkspaceIntegerResponse(report,'-7349')).toEqual({kind:'finish',answer:'-7349'});
    expect(checkWorkspaceIntegerResponse(report,'null')).toEqual({kind:'abstain'});
    for(const value of ['7349','-7348','0','"-7349"','Final Answer: -7349','-7349 words','-7.349e3','-7349.0','+4','01','-01',
      '9007199254740992','-9007199254740992','{}','[1]','NaN','', '\u00a0-7349','-7349\u2028','1 '.repeat(300)])
      expect(checkWorkspaceIntegerResponse(report,value)).toEqual({kind:'invalid'});
  });
  it('uses only the already approved bounded complete observation; the local comparison value never enters a separate prompt field',()=>{
    const report=workspaceIntegerReport(path,{path,text:source,nextOffset:null});
    const messages=workspaceIntegerMessages(report);
    expect(messages).toHaveLength(2);
    expect(messages[0].content).not.toContain(marker);
    expect(messages[0].content).not.toContain('-7349');
    expect(messages[1].content).toEqual('Approved workspace observation: '+JSON.stringify({path,text:source}));
    expect(JSON.stringify(messages)).not.toContain('expectedLiteral');
    expect(messages[0].content).not.toContain(report.expectedLiteral);
    for(const result of [{path,text:source,nextOffset:1},{path:'other.txt',text:source,nextOffset:null},{path,text:'',nextOffset:null},
      {path,text:'é'.repeat(2049),nextOffset:null},{path,text:source,nextOffset:null,extra:true}])
      expect(()=>workspaceIntegerReport(path,result)).toThrow(workspaceIntegerUnavailable);
  });
});

type Mode='valid'|'repair'|'invalid-twice'|'wrong-safe-once'|'wrong-safe-twice'|'wrong-safe-then-null'|'abstain'|'deny'|'stop'|'recipient-before-approval'|'recipient-at-report'|'revoke-after-read'|
  'replace-after-read'|'revoke-during-report'|'revoke-before-repair'|'truncated'|'wrong-path'|'wrong-offset'|'generic'|'missing'|'unoffered'|'nonlocal'|
  'recipient-in-tool-event'|'recipient-in-status-event'|'replace-in-tool-event'|'replace-before-proposal'|'recipient-in-audit'|'replace-in-audit';

function setup(mode:Mode,selectedText=source,modelAnswer='-7349'){
  const abort=new AbortController();
  let target:WorkspaceDestination=mode==='nonlocal'?{provider:'openai',model:'fixture',endpoint:'https://example.invalid'}:local;
  const file=fixtureFile(path,mode==='truncated'?'x'.repeat(4097):selectedText);
  const other=fixtureFile('other.txt','UNAPPROVED_NEIGHBOR');
  const read=vi.spyOn(file,'arrayBuffer'),otherRead=vi.spyOn(other,'arrayBuffer');
  if(mode!=='missing')selectWorkspace(session,[file,other]);
  const posted:Array<{messages:Message[];format?:unknown}>=[];
  const events:AgentEvent[]=[],prompts:PermissionRequest[]=[],attempts:number[]=[];
  let agent!:Agent;
  const transport=vi.fn(async(url:string,init:RequestInit)=>{
    expect(url).toBe(endpoint+'/api/chat');expect(init.method).toBe('POST');
    posted.push(JSON.parse(init.body as string));
    const call=posted.length;
    if(mode==='wrong-path')return wire(proposal({path:'other.txt'}));
    if(mode==='wrong-offset')return wire(proposal({path,offset:1}));
    if(call===1){
      if(mode==='replace-before-proposal')selectWorkspace(session,[fixtureFile(path,'UNAPPROVED_REPLACEMENT')]);
      return wire(proposal());
    }
    if(mode==='recipient-at-report')target={...local,model:'new-recipient'};
    if(mode==='revoke-during-report')revokeWorkspace(session);
    if(mode==='generic')return wire('Final Answer: Ordinary model summary.');
    if(mode==='abstain')return wire('null');
    if(mode==='invalid-twice')return wire(call===2?'Action: Utility.wordCount\nAction Input: {"text":"unapproved"}':'9007199254740992');
    if((mode==='repair'||mode==='revoke-before-repair')&&call===2)return wire('UNVERIFIED_REJECTED_TEXT');
    if((mode==='wrong-safe-once'||mode==='wrong-safe-twice'||mode==='wrong-safe-then-null')&&call===2)return wire('-7348');
    if(mode==='wrong-safe-twice')return wire('42');
    if(mode==='wrong-safe-then-null')return wire('null');
    return wire(modelAnswer);
  });
  vi.stubGlobal('fetch',transport);
  const fallback=vi.fn(()=>({chat:async function*(){yield {type:'text' as const,text:'Unexpected fallback'};}} satisfies ModelProvider));
  const provider=createRunProvider([
    {label:'ollama/fixture',create:()=>new OllamaProvider({provider:'ollama',model:'fixture',baseUrl:endpoint,temperature:0,maxTokens:256})},
    {label:'fallback',create:fallback},
  ],abort.signal,async i=>{attempts.push(i);},async()=>{},()=>agent?.assertWorkspaceObservationCurrent());
  const registry=new ToolRegistry();
  if(mode==='unoffered')vi.spyOn(registry,'getAll').mockReturnValue([]);
  // Change only synthetic capability state at the actual async start-audit
  // or synchronous published event; all provider traffic stays on the stub.
  const otherDestination:WorkspaceDestination={provider:'openai',model:'fixture-unapproved',endpoint:'https://example.invalid'};
  if(mode==='recipient-in-audit'||mode==='replace-in-audit'){
    const writer=auditService.writeLog.bind(auditService);
    vi.spyOn(auditService,'writeLog').mockImplementation(async entry=>{
      const written=await writer(entry);
      if(entry.event_type==='tool_execution_start'){
        if(mode==='recipient-in-audit')target=otherDestination;
        else selectWorkspace(session,[fixtureFile(path,'UNAPPROVED_REPLACEMENT')]);
      }
      return written;
    });
  }
  agent=new Agent(provider,registry,null,event=>{
    events.push(event);
    if(event.type==='tool_call'){
      if(mode==='recipient-in-tool-event')target=otherDestination;
      if(mode==='replace-in-tool-event')selectWorkspace(session,[fixtureFile(path,'UNAPPROVED_REPLACEMENT')]);
    }
    if(event.type==='status_change'&&event.status==='acting'&&mode==='recipient-in-status-event')
      target={...local,model:'new-unapproved-model'};
    if(mode==='revoke-before-repair'&&event.type==='self_correction')revokeWorkspace(session);
    if(event.type==='tool_result'&&event.success){
      if(mode==='revoke-after-read')revokeWorkspace(session);
      if(mode==='replace-after-read')selectWorkspace(session,[fixtureFile(path,'UNAPPROVED_REPLACEMENT')]);
    }
  });
  permissionManager.on('request',(req,reply)=>{
    prompts.push(req);
    expect(req.toolName).toBe('Workspace.readText');
    expect(req.actionDescription).toContain(path);
    expect(req.actionDescription).toContain(endpoint);
    expect(read).not.toHaveBeenCalled();expect(otherRead).not.toHaveBeenCalled();
    if(mode==='recipient-before-approval')target={...local,model:'new-recipient'};
    if(mode==='stop')abort.abort();
    reply({granted:mode!=='deny',scope:'once'});
  });
  const task=mode==='generic'?'Use Workspace.readText on '+path+'. Summarize the file.':objective;
  const run=()=>agent.run(task,{sessionId:session,runId:'workspace-integer-run',signal:abort.signal,
    workspaceDestination:()=>target,workingDirectory:''},[],task);
  return {run,posted,events,prompts,read,otherRead,attempts,fallback,abort,agent,selectedText};
}
function finals(s:ReturnType<typeof setup>){return s.events.filter(e=>e.type==='final_answer');}
function reportWire(s:ReturnType<typeof setup>,expected:number){
  expect(s.posted).toHaveLength(expected);
  expect(s.posted[0].format).toBeUndefined();
  expect(JSON.stringify(s.posted[0])).not.toContain(marker);
  for(const p of s.posted.slice(1)){
    expect(p.format).toEqual({anyOf:[{type:'integer'},{type:'null'}]});
    expect(p.messages).toHaveLength(2);expect(p.messages[0].content).not.toContain(marker);
    expect(p.messages[1].content).toEqual('Approved workspace observation: '+JSON.stringify({path,text:s.selectedText}));
    expect(JSON.stringify(p)).not.toContain('UNVERIFIED_REJECTED_TEXT');
    expect(JSON.stringify(p)).not.toContain('expectedLiteral');
  }
  expect(s.read).toHaveBeenCalledOnce();expect(s.otherRead).not.toHaveBeenCalled();
  expect(s.prompts).toHaveLength(1);expect(s.attempts).toEqual([0]);expect(s.fallback).not.toHaveBeenCalled();
  expect(JSON.stringify(s.events.filter(e=>e.type!=='final_answer'))).not.toContain(marker);
  expect(JSON.stringify(s.agent.getMemory().getMessages())).not.toContain(marker);
}

describe('actual current Agent and registry with synthetic local provider transport',()=>{
  it('uses the app-owned integer schema only after a named complete approved read; actual model response is not a factual badge',async()=>{
    const s=setup('valid');
    await expect(s.run()).resolves.toBe('-7349');reportWire(s,2);
    expect(finals(s)).toMatchObject([{type:'final_answer',content:'-7349',privateFileTask:true}]);
    expect(finals(s)[0]).not.toHaveProperty('answerSource');
    expect(finals(s)[0]).not.toHaveProperty('htmlVerbatimReport');
    expect(finals(s)[0]).not.toHaveProperty('textVerbatimReport');
  });
  it('permits one same-observation repair only, never a new action, read, or rejected-output echo',async()=>{
    const s=setup('repair');
    await expect(s.run()).resolves.toBe('-7349');reportWire(s,3);
    expect(s.posted[2].messages[0].content).toContain('previous output did not match');
    expect(finals(s)).toHaveLength(1);
    expect(JSON.stringify(s.events)).not.toContain('UNVERIFIED_REJECTED_TEXT');
  });
  it('rejects two invalid report attempts including a tool directive and unsafe precision, without another tool or final',async()=>{
    const s=setup('invalid-twice');
    await expect(s.run()).rejects.toThrow(workspaceIntegerMismatch);reportWire(s,3);
    expect(finals(s)).toEqual([]);
  });
  it('repairs a wrong but safe authored integer once with the identical observation, not a substituted local answer',async()=>{
    const s=setup('wrong-safe-once');
    await expect(s.run()).resolves.toBe('-7349');reportWire(s,3);
    expect(finals(s)).toMatchObject([{content:'-7349',privateFileTask:true}]);
    expect(s.posted[2].messages[0].content).not.toContain('-7349');
    expect(JSON.stringify(s.posted[2])).not.toContain('-7348');
    expect(JSON.stringify(s.events)).not.toContain('-7348');
  });
  it('does not publish either wrong safe output or the locally validated value after the bounded repair fails',async()=>{
    const s=setup('wrong-safe-twice');
    await expect(s.run()).rejects.toThrow(workspaceIntegerMismatch);reportWire(s,3);
    expect(finals(s)).toEqual([]);
    expect(JSON.stringify(s.posted[2])).not.toContain('-7348');
    expect(JSON.stringify(s.events)).not.toContain('-7348');
  });
  it('honors abstention on the one repair without retrying null or using the validated token as a result',async()=>{
    const s=setup('wrong-safe-then-null');
    await expect(s.run()).rejects.toThrow(workspaceIntegerAbstained);reportWire(s,3);
    expect(finals(s)).toEqual([]);
  });
  it.each([
    'Values: 4927 and -1836.','No number is present.','Count: 7\nOther: 8','Count: 9007199254740992',
    '-9007199254740992','Count: 1.0','Count: 001','Count: 1e3','Count: 1,000','The number is 42.',
    'Count: +42','Count: 42\u200f',
  ])('refuses unsupported complete-file syntax after the actual approved read but before its text is sent to the model: %s',async text=>{
    const s=setup('valid',text);
    await expect(s.run()).rejects.toThrow(workspaceIntegerLiteralRequired);
    expect(s.prompts).toHaveLength(1);expect(s.read).toHaveBeenCalledOnce();expect(s.otherRead).not.toHaveBeenCalled();
    expect(s.posted).toHaveLength(1);expect(s.posted[0].format).toBeUndefined();
    expect(JSON.stringify(s.posted[0])).not.toContain(text);expect(finals(s)).toEqual([]);
    expect(JSON.stringify(s.events)).not.toContain(text);expect(JSON.stringify(s.agent.getMemory().getMessages())).not.toContain(text);
    expect(s.attempts).toEqual([0]);expect(s.fallback).not.toHaveBeenCalled();
  });
  it.each([
    [' 9007199254740991\r\n','9007199254740991'],['count = -9007199254740991','-9007199254740991'],
    ['Count: 42.','42'],['-0','-0'],
  ])('reports an exact supported whole/labeled literal only when the actual author matches the value: %s',async (text,value)=>{
    const s=setup('valid',text,value);
    await expect(s.run()).resolves.toBe(value);reportWire(s,2);
    expect(finals(s)).toMatchObject([{content:value,privateFileTask:true}]);
    expect(finals(s)[0]).not.toHaveProperty('answerSource');
  });
  it('honors null as abstention rather than coercing content or prompting for a guess',async()=>{
    const s=setup('abstain');
    await expect(s.run()).rejects.toThrow(workspaceIntegerAbstained);reportWire(s,2);
    expect(finals(s)).toEqual([]);
  });
  it('a denied named read never touches bytes, reports nothing, or requests another provider',async()=>{
    const s=setup('deny');
    await expect(s.run()).resolves.toContain('Permission not granted for Workspace.readText');
    expect(s.prompts).toHaveLength(1);expect(s.read).not.toHaveBeenCalled();expect(s.otherRead).not.toHaveBeenCalled();
    expect(s.posted).toHaveLength(1);expect(finals(s)).toEqual([]);expect(s.fallback).not.toHaveBeenCalled();
  });
  it('Stop during the pending actual read approval refuses its late grant',async()=>{
    const s=setup('stop');
    await expect(s.run()).rejects.toThrow();
    expect(s.abort.signal.aborted).toBe(true);expect(s.prompts).toHaveLength(1);
    expect(s.read).not.toHaveBeenCalled();expect(s.posted).toHaveLength(1);expect(finals(s)).toEqual([]);expect(s.fallback).not.toHaveBeenCalled();
  });
  it.each(['recipient-before-approval','revoke-after-read','replace-after-read','recipient-at-report','revoke-during-report','revoke-before-repair'] as const)(
    'fails closed on stale named selection/recipient: %s',async mode=>{
      const s=setup(mode);
      await expect(s.run()).rejects.toThrow(mode==='recipient-before-approval'?workspaceIntegerUnavailable:workspaceObservationUnavailable);
      expect(s.prompts).toHaveLength(1);expect(s.otherRead).not.toHaveBeenCalled();expect(s.fallback).not.toHaveBeenCalled();
      expect(s.read).toHaveBeenCalledTimes(mode==='recipient-before-approval'?0:1);
      expect(s.posted).toHaveLength(mode==='recipient-at-report'||mode==='revoke-during-report'||mode==='revoke-before-repair'?2:1);
      expect(finals(s)).toEqual([]);expect(JSON.stringify(s.events)).not.toMatch(/SYNTHETIC_WORKSPACE_SELECTED_TEXT|UNAPPROVED_REPLACEMENT/);
    });
  it('refuses truncated or partial complete-file observations without another model report',async()=>{
    const s=setup('truncated');
    await expect(s.run()).rejects.toThrow(workspaceIntegerUnavailable);
    expect(s.read).toHaveBeenCalledOnce();expect(s.posted).toHaveLength(1);expect(finals(s)).toEqual([]);expect(s.fallback).not.toHaveBeenCalled();
  });
  it.each(['wrong-path','wrong-offset'] as const)('never asks for consent or reads the different model-proposed file/range: %s',async mode=>{
    const s=setup(mode);
    await expect(s.run()).rejects.toThrow('The model could not produce a valid step.');
    expect(s.posted).toHaveLength(3);expect(s.prompts).toEqual([]);expect(s.read).not.toHaveBeenCalled();expect(s.otherRead).not.toHaveBeenCalled();expect(finals(s)).toEqual([]);
  });
  it.each(['missing','unoffered'] as const)('requires selection and an offered exact workspace tool before contacting the model: %s',async mode=>{
    const s=setup(mode);
    await expect(s.run()).rejects.toThrow(workspaceIntegerUnavailable);
    expect(s.posted).toEqual([]);expect(s.prompts).toEqual([]);expect(s.read).not.toHaveBeenCalled();expect(finals(s)).toEqual([]);
  });
  it('releases only the settled unoffered-read controller so the same Agent reaches later private-selection guards',async()=>{
    const s=setup('unoffered');
    await expect(s.run()).rejects.toThrow(workspaceIntegerUnavailable);
    await expect(s.agent.run('Synthetic attachment follow-up',{sessionId:session,runId:'separate-attachment-run',
      attachmentTaskId:'absent-fixture-attachment',workspaceDestination:()=>local})).rejects.toThrow(attachmentUnavailable);
    await expect(s.agent.run('Synthetic note follow-up',{sessionId:session,runId:'separate-note-run',
      memoryNoteTaskId:'absent-fixture-note',workspaceDestination:()=>local})).rejects.toThrow(memoryNoteUnavailable);
    expect(s.posted).toEqual([]);expect(s.prompts).toEqual([]);expect(s.read).not.toHaveBeenCalled();
    expect(s.otherRead).not.toHaveBeenCalled();expect(finals(s)).toEqual([]);expect(s.fallback).not.toHaveBeenCalled();
    expect(JSON.stringify(s.agent.getMemory().getMessages())).not.toContain(marker);
  });
  it.each(['recipient-in-tool-event','recipient-in-status-event','replace-in-tool-event','replace-before-proposal','recipient-in-audit','replace-in-audit'] as const)(
    'never prompts for or reads a rebound scope before consent: %s',async mode=>{
      const s=setup(mode);
      await expect(s.run()).rejects.toThrow(mode.endsWith('-in-audit')?workspaceIntegerUnavailable:workspaceObservationUnavailable);
      expect(s.posted).toHaveLength(1);expect(s.posted[0].format).toBeUndefined();expect(s.prompts).toEqual([]);
      expect(s.read).not.toHaveBeenCalled();expect(s.otherRead).not.toHaveBeenCalled();expect(finals(s)).toEqual([]);
      expect(s.attempts).toEqual([0]);expect(s.fallback).not.toHaveBeenCalled();
      expect(JSON.stringify(s.posted)).not.toMatch(/SYNTHETIC_WORKSPACE_SELECTED_TEXT|UNAPPROVED_REPLACEMENT/);
    });
  it('requires the actual local recipient before any read, never automatically reroutes',async()=>{
    const s=setup('nonlocal');
    await expect(s.run()).rejects.toThrow(workspaceIntegerRecipientRequired);
    expect(s.posted).toHaveLength(1);expect(s.prompts).toEqual([]);expect(s.read).not.toHaveBeenCalled();expect(s.attempts).toEqual([0]);expect(s.fallback).not.toHaveBeenCalled();
  });
  it('leaves generic workspace requests on their ordinary agent path even when the text is ambiguous for the closed report',async()=>{
    const s=setup('generic','Values: 4927 and -1836.');
    await expect(s.run()).resolves.toBe('Ordinary model summary.');
    expect(s.posted).toHaveLength(2);expect(s.posted[1].format).toBeUndefined();expect(s.read).toHaveBeenCalledOnce();
    expect(finals(s)).toMatchObject([{content:'Ordinary model summary.',privateFileTask:true}]);
  });
});
