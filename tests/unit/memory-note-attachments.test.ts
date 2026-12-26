import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { Agent } from '../../src/agent-core/agent';
import { checkNoteDigitsReport, noteDigitsMessages, noteDigitsMismatch, noteDigitsReport, noteDigitsSchema,
  noteDigitsUnavailable, requestedNoteDigitsField, requestedLocalNoteDigitsField, verifiedLocalNoteDigits, hasVerifiedLocalNoteLookupSource } from '../../src/agent-core/noteDigitsReport';
import { snapshotTranscript, transcriptText } from '../../src/lib/sessionTranscriptExport';
import type { ChatOptions } from '../../src/agent-core/os';
import { collectSessionHistory, conversationScope } from '../../src/agent-core/sessionHistory';
import { buildSessionIndexContent, normalizeAgentEvent, summarizeTranscript, type TranscriptMessage } from '../../src/store/useTranscriptStore';
import { useWorkspaceIndexStore } from '../../src/store/useWorkspaceIndexStore';
import { useTaskQueueStore } from '../../src/store/useTaskQueueStore';
import { activeMemoryNote, bindMemoryNote, eligibleMemoryNote, findMemoryNote, memoryNoteRecipient,
  memoryNoteDraftMatchesSelection, memoryNoteSelectionRequired, requestsMemoryNote,
  ReadMemoryNoteTool, redactNoteTaskEvent, revokeTaskMemoryNote, stageMemoryNote, taskMemoryNote } from '../../src/tools/memoryNotes';
import { globalRegistry } from '../../src/tools/registry';
import { permissionManager, type PermissionRequest, type PermissionResponse } from '../../src/agent-core/security/permissions';
import { auditService } from '../../src/agent-core/security/audit';
import type { AgentEvent, Message, ToolContext, WorkspaceDestination } from '../../src/agent-core/types';

const sessionId='memory-test-session', taskId='memory-test-task', runId='memory-test-run';
const body='SYNTHETIC-NOTE-723 · اردو';
const title='Selected note';
const local: WorkspaceDestination={provider:'ollama',model:'fixture',endpoint:'http://127.0.0.1:11434'};
const context=(changes:Partial<ToolContext>={}):ToolContext=>({
  sessionId, runId, memoryNoteTaskId:taskId, signal:new AbortController().signal, workingDirectory:'',
  onProgress(){}, workspaceDestination:()=>local, ...changes,
});
function stage(content=body, noteTitle=title) {
  const store=useWorkspaceIndexStore.getState();
  const noteId=store.saveMemoryNote(noteTitle,content);
  const note=useWorkspaceIndexStore.getState().documents.find(item=>item.id===noteId)!;
  expect(stageMemoryNote(sessionId,taskId,note)).toBe(true);
  const id=bindMemoryNote(sessionId,taskId,runId)!;
  expect(id).not.toBe(noteId);
  return {note,id};
}
const request=(id:string, ctx=context())=>globalRegistry.execute('Memory.readNote',{id},ctx);
beforeEach(()=>{
  useWorkspaceIndexStore.setState({documents:[]});
  useTaskQueueStore.setState({tasks:[]});
});
afterEach(()=>{
  revokeTaskMemoryNote(sessionId,taskId);
  permissionManager.removeAllListeners('request');vi.restoreAllMocks();
});
describe('explicit memory-note capability',()=>{
  it('keeps the composer count as a null-tolerant difference from the unchanged eligible selection',()=>{
    // The new local notice must not turn a malformed persisted array slot
    // that the existing predicate ignores into a counted note or a crash.
    const documents=[
      null, undefined,
      {id:'memory:eligible',source:'memory',title:'Fixture',content:'Plain text',updatedAt:1},
      {id:'memory:ineligible',source:'memory',title:'Fixture 2',content:'Fixture\u202e',updatedAt:1},
      {id:'file:unrelated',source:'file',title:'File fixture',content:'Other',updatedAt:1},
    ] as unknown as Array<Parameters<typeof eligibleMemoryNote>[0]>;
    const availableNotes=documents.filter(eligibleMemoryNote);
    expect(availableNotes.map(note=>note.id)).toEqual(['memory:eligible']);
    expect(documents.filter(note=>note?.source==='memory').length-availableNotes.length).toBe(1);
    const canvas=readFileSync(new URL('../../src/components/layout/WorkspaceCanvas.tsx',import.meta.url),'utf8');
    expect(canvas).toContain('const availableNotes = noteDocuments.filter(eligibleMemoryNote);');
    expect(canvas).toContain("const unavailableNoteCount = noteDocuments.filter(note => note?.source === 'memory').length - availableNotes.length;");
  });

  it('will not submit a stale native picker value or another session draft',()=>{
    const {note}=stage();
    const draft={owner:sessionId,note};
    expect(memoryNoteDraftMatchesSelection(sessionId,sessionId,draft,note,note.id)).toBe(true);
    expect(memoryNoteDraftMatchesSelection(sessionId,sessionId,undefined,undefined,'')).toBe(true);
    expect(memoryNoteDraftMatchesSelection(sessionId,sessionId,undefined,undefined,note.id)).toBe(false);
    expect(memoryNoteDraftMatchesSelection(sessionId,sessionId,draft,undefined,note.id)).toBe(false);
    expect(memoryNoteDraftMatchesSelection(sessionId,sessionId,draft,note,'')).toBe(false);
    expect(memoryNoteDraftMatchesSelection('another',sessionId,draft,note,note.id)).toBe(false);
    expect(memoryNoteDraftMatchesSelection(sessionId,sessionId,{owner:'another',note},note,note.id)).toBe(false);
    useWorkspaceIndexStore.getState().saveMemoryNote(title,body,note.id);
    expect(memoryNoteDraftMatchesSelection(sessionId,sessionId,draft,note,note.id)).toBe(false);
  });

  it('does not run an unrelated tool or model for an explicitly requested but unbound note',async()=>{
    const chat=vi.fn(async function*(){yield {type:'text' as const,text:'Action: Utility.wordCount\\nAction Input: {"text":"wrong task"}'};});
    const events:AgentEvent[]=[];
    const agent=new Agent({chat},globalRegistry,null,event=>events.push(event));
    for(const objective of ['Use Memory.readNote on the selected note.', 'Please call Memory.readNote', 'Use Memory.readNote.', 'Run memory.readnote to read it.', 'Look up the exact ticket number locally without model reporting. Reply with only the digits.']){
      expect(requestsMemoryNote(objective)).toBe(true);
      await expect(agent.run(objective,context({memoryNoteTaskId:undefined}))).rejects.toThrow(memoryNoteSelectionRequired);
    }
    expect(requestsMemoryNote('Explain how Memory.readNote works.')).toBe(false);
    expect(chat).not.toHaveBeenCalled();
    expect(events).toHaveLength(0);
  });

  it('binds only the exact task, run and revision; stored ID is never a capability',async()=>{
    const {note,id}=stage();
    expect(taskMemoryNote(sessionId,taskId)).toEqual({reference:id,title});
    expect(findMemoryNote({id:note.id},context())).toBeUndefined();
    for(const overrides of [{sessionId:'other'},{runId:'other'},{memoryNoteTaskId:'other'},{memoryNoteTaskId:undefined}]){
      expect(findMemoryNote({id},context(overrides))).toBeUndefined();
    }
    expect(bindMemoryNote(sessionId,taskId,'new-run')).toBeUndefined();
    expect(findMemoryNote({id,extra:'unexpected'},context())).toBeUndefined();
    expect((await ReadMemoryNoteTool.execute({id},context())).success).toBe(false);
    expect(eligibleMemoryNote({...note,title:'ambiguous\u202e'})).toBe(false);
    expect(eligibleMemoryNote({...note,content:'🌿'.repeat(1025)})).toBe(false);
    expect(eligibleMemoryNote({...note,source:'file'})).toBe(false);
    useWorkspaceIndexStore.getState().saveMemoryNote(title,body,note.id); // even identical edit makes a new revision
    expect(activeMemoryNote(context())).toBeUndefined();
  });

  it('approves exact note preview and pinned recipient once without logging its private payload',async()=>{
    const {id}=stage();
    const seen:PermissionRequest[]=[];
    permissionManager.on('request',(r,respond)=>{
      seen.push(r);
      respond({scope:'once',granted:seen.length===2});
    });
    await expect(request(id)).resolves.toMatchObject({success:false,output:null,errorCode:'permission_denied'});
    await expect(request(id)).resolves.toMatchObject({success:true,output:{title,text:body}});
    expect(seen).toHaveLength(2);
    expect(seen[1]).toMatchObject({onceOnly:true,preview:{kind:'note',content:body},category:'memory-note:read'});
    expect(seen[1].actionDescription).toContain(title);
    expect(seen[1].actionDescription).toContain('ollama/fixture (http://127.0.0.1:11434)');
    expect(seen[1].actionDescription).toContain('The loopback Ollama service may forward requests.');
    expect(seen[1].actionDescription).toContain('Manus does not independently verify where inference runs.');
    expect(seen[1].actionDescription).not.toContain(body);
    expect(JSON.stringify(await auditService.getLogs())).not.toContain(body);
    expect(redactNoteTaskEvent({type:'tool_result',toolName:'Memory.readNote',success:true,output:body,durationMs:1})).not.toHaveProperty('output',body);
    expect(JSON.stringify(redactNoteTaskEvent({type:'tool_call',toolName:'Memory.readNote',input:{id}}))).not.toContain(id);
    expect(JSON.stringify(redactNoteTaskEvent({type:'thought',content:body}))).not.toContain(body);
  });

  it.each(['edit','delete','revoke','endpoint','provider','model'] as const)(
    'discards the read if %s changes during consent',async(change)=>{
      const {note,id}=stage();
      let recipient=local;
      const ctx=context({workspaceDestination:()=>recipient});
      permissionManager.on('request',(_r,respond)=>{
        if(change==='edit')useWorkspaceIndexStore.getState().saveMemoryNote(title,'edited',note.id);
        if(change==='delete')useWorkspaceIndexStore.getState().removeMemoryNote(note.id);
        if(change==='revoke')revokeTaskMemoryNote(sessionId,taskId,id);
        if(change==='endpoint')recipient={...local,endpoint:'http://127.0.0.1:11435'};
        if(change==='provider')recipient={...local,provider:'openai',endpoint:'https://remote.invalid'};
        if(change==='model')recipient={...local,model:'other'};
        respond({scope:'once',granted:true});
      });
      await expect(request(id,ctx)).resolves.toMatchObject({success:false,output:null});
      expect(JSON.stringify(await auditService.getLogs())).not.toContain(body);
  });

  it('blocks a remote endpoint, wrong reference and stale recipient before showing consent',async()=>{
    const {id}=stage();
    const prompt=vi.fn();permissionManager.on('request',prompt);
    for(const destination of [
      {...local,endpoint:'https://remote.invalid'},
      {...local,provider:'openai'},
      {...local,endpoint:'http://127.0.0.1:11434/api/chat'},
    ]){
      const ctx=context({workspaceDestination:()=>destination});
      expect(memoryNoteRecipient(ctx)).toBeUndefined();
      await expect(request(id,ctx)).resolves.toMatchObject({success:false,output:null});
    }
    await expect(request('unknown')).resolves.toMatchObject({success:false,output:null});
    expect(prompt).not.toHaveBeenCalled();
  });

  it('rechecks selection after the final asynchronous audit and before exposing note data',async()=>{
    const {id}=stage();
    permissionManager.on('request',(_r:PermissionRequest,respond:(r:PermissionResponse)=>void)=>respond({granted:true,scope:'once'}));
    const writer=auditService.writeLog.bind(auditService);
    vi.spyOn(auditService,'writeLog').mockImplementation(async entry=>{
      if(entry.event_type==='tool_execution_end')revokeTaskMemoryNote(sessionId,taskId,id);
      return writer(entry);
    });
    await expect(request(id)).resolves.toMatchObject({success:false,output:null});
  });

  it('recognizes narrow exact labeled digit lookups, not every numeric question',()=>{
    const objective='Use Memory.readNote on the selected memory note. What is the exact invoice reference? Reply with only the digits.';
    expect(requestedNoteDigitsField(objective)).toBe('invoice reference');
    const approved={title:'Invoice',text:'Date: 2027.\nInvoice reference: 001234.'};
    const report=noteDigitsReport(objective,approved)!;
    expect(report.expected).toBe('001234');
    expect(noteDigitsSchema()).toEqual({type:'string',pattern:'^[0-9]{1,32}$'});
    expect(JSON.stringify(noteDigitsSchema())).not.toContain(report.expected);
    const messages=noteDigitsMessages(report);
    expect(messages[0].content).not.toContain('001234');
    expect(messages[1].content).toBe('Observation: '+JSON.stringify(approved));
    for(const correct of ['"001234"',' 001234\n'])expect(checkNoteDigitsReport(report,correct)).toBe('001234');
    for(const wrong of ['1234','"1234"','"999999"','null','Answer: 001234','"Code: 001234"','"001234 and 42"']) {
      expect(checkNoteDigitsReport(report,wrong)).toBeUndefined();
    }
    expect(noteDigitsReport('What is the exact locker code? Reply with only the digits.',
      {title:'Local note',text:'The private locker code is 00123456.'})?.expected).toBe('00123456');
    expect(noteDigitsReport('Provide the exact ticket number. Answer only with digits.',
      {title:'Ticket',text:'Ticket number = 007.'})?.expected).toBe('007');
    for (const ambiguous of [
      'Old invoice reference: 001234.', 'Invoice reference: 123.45.', 'Invoice reference: 1,234.',
      'Invoice reference: -1234.', 'Invoice reference: 12 34.', 'Invoice reference: 123. Invoice reference: 456.',
      'Note: 1234.', 'Previous invoice reference: 1234. Invoice reference: 4567.',
      'Invoice reference: '+'9'.repeat(33)+'.',
    ]) expect(()=>noteDigitsReport(objective,{title:'Invoice',text:ambiguous})).toThrow(noteDigitsUnavailable);
    for(const ordinary of [
      'Review the selected memory note.', 'What is the exact invoice reference? Explain.',
      'What is the exact invoice reference? Also calculate the tax. Reply with only the digits.',
      'What is the exact invoice reference and total? Reply with only the digits.',
      'Explain the phrase "What is the exact invoice reference? Reply with only the digits."',
    ])expect(noteDigitsReport(ordinary,approved)).toBeUndefined();
  });

  it('reports exact approved note digits from real model text, with at most one correction and no additional consent',async()=>{
    const objective='Use Memory.readNote on the selected memory note. What is the exact invoice reference? Reply with only the digits.';
    const text='Invoice reference: 001234.';
    const {id}=stage(text,'Invoice');
    const messages:Message[][]=[], options:(ChatOptions|undefined)[]=[], events:AgentEvent[]=[];
    const replies=['Action: Memory.readNote\nAction Input: '+JSON.stringify({id}),'"987654"','"001234"'];
    const chat=vi.fn(async function*(m:Message[],o?:ChatOptions){
      messages.push(m);options.push(o);yield {type:'text' as const,text:replies.shift()!};
    });
    let prompts=0;
    permissionManager.on('request',(request,respond)=>{
      prompts++;expect(request.onceOnly).toBe(true);
      expect(request.preview).toMatchObject({kind:'note',content:text});
      respond({granted:true,scope:'once'});
    });
    const agent=new Agent({chat},globalRegistry,null,event=>events.push(event));
    await expect(agent.run(objective,context())).resolves.toBe('001234');
    expect(chat).toHaveBeenCalledTimes(3);
    expect(prompts).toBe(1);
    expect(options[0]?.noteDigits).toBeUndefined();
    expect(options[1]?.noteDigits).toBe(true);
    expect(options[2]?.noteDigits).toBe(true);
    expect(JSON.stringify(messages[0])).not.toContain('001234');
    for(const m of messages.slice(1)) {
      expect(m).toHaveLength(2);
      expect(m[0].content).not.toContain('001234');
      expect(m[1].content).toBe('Observation: '+JSON.stringify({title:'Invoice',text}));
      expect(JSON.stringify(m)).not.toContain(id);
      expect(JSON.stringify(m)).not.toContain('987654');
    }
    expect(events.filter(event=>event.type==='tool_call')).toHaveLength(1);
    expect(events.filter(event=>event.type==='tool_result')).toHaveLength(1);
    expect(events.filter(event=>event.type==='final_answer')).toEqual([expect.objectContaining({content:'001234',privateNoteTask:true})]);
    expect(JSON.stringify(events.filter(event=>event.type!=='final_answer'))).not.toContain('001234');
    expect(JSON.stringify(events)).not.toContain('987654');
    expect(agent.getMemory().length).toBe(0);
  });

  it.each(['mismatch','revoked','recipient changed','ambiguous','denied'] as const)(
    'never substitutes the expected note digits after %s',async(scenario)=>{
      const objective='What is the exact invoice reference? Reply with only the digits.';
      const text=scenario==='ambiguous'?'Invoice reference: 001234. Invoice reference: 5678.':'Invoice reference: 001234.';
      const {id}=stage(text,'Invoice');
      let recipient=local, attempts=0, prompts=0;
      const events:AgentEvent[]=[];
      const chat=vi.fn(async function*(){
        attempts++;
        if(attempts===1) yield {type:'text' as const,text:'Action: Memory.readNote\nAction Input: '+JSON.stringify({id})};
        else {
          if(scenario==='revoked')revokeTaskMemoryNote(sessionId,taskId,id);
          if(scenario==='recipient changed')recipient={...local,endpoint:'http://127.0.0.1:11435'};
          yield {type:'text' as const,text:'"999999"'};
        }
      });
      permissionManager.on('request',(_r,respond)=>{prompts++;respond({granted:scenario!=='denied',scope:'once'});});
      const agent=new Agent({chat},globalRegistry,null,event=>events.push(event));
      const pending=agent.run(objective,context({workspaceDestination:()=>recipient}));
      if(scenario==='denied') await expect(pending).resolves.toContain('Permission not granted');
      else await expect(pending).rejects.toThrow(scenario==='mismatch'?noteDigitsMismatch:scenario==='ambiguous'?noteDigitsUnavailable:/no longer available/);
      expect(attempts).toBe(scenario==='mismatch'?3:scenario==='ambiguous'||scenario==='denied'?1:2);
      expect(prompts).toBe(1);
      expect(events.some(event=>event.type==='final_answer')).toBe(false);
      expect(agent.getMemory().length).toBe(0);
    });

  const exactLocalObjective='Look up the exact invoice reference locally without model reporting. Reply with only the digits.';

  it('opts into exact local reporting only from a standalone explicit objective and a unique literal line',()=>{
    const note={title:'Invoice',text:'Date: 2027.\nInvoice reference: 001234.'};
    expect(requestedLocalNoteDigitsField(exactLocalObjective)).toBe('invoice reference');
    expect(verifiedLocalNoteDigits(exactLocalObjective,note)).toBe('001234');
    expect(verifiedLocalNoteDigits(exactLocalObjective,{title:'Invoice',text:'The private invoice reference is 00012.'})).toBe('00012');
    expect(noteDigitsReport(exactLocalObjective,note)).toBeUndefined();
    for(const objective of [
      'What is the exact invoice reference? Reply with only the digits.',
      '"'+exactLocalObjective+'"',
      'Explain '+exactLocalObjective,
      exactLocalObjective+' Also calculate tax.',
      'Look up the exact invoice reference and total locally without model reporting. Reply with only the digits.',
    ]) expect(verifiedLocalNoteDigits(objective,note)).toBeUndefined();
    for(const text of [
      'Invoice reference: 123.foo',
      'Invoice reference: 123; invalid.',
      'Invoice reference: 123 blah',
      'Invoice reference: 123. Invoice reference: 234.',
      'Invoice reference: 123.45',
      'Invoice reference: 1,234',
      'Invoice reference: -123',
      'Old invoice reference: 123',
      'Invoice reference: 123\nPrevious invoice reference: 234',
      'Invoice reference: '+'9'.repeat(33),
      'Another number: 123',
    ]) expect(()=>verifiedLocalNoteDigits(exactLocalObjective,{title:'Invoice',text})).toThrow(noteDigitsUnavailable);
  });

  it('uses a genuine tool-proposal path but app-verifies the explicitly requested local literal, without a second provider request',async()=>{
    const text='Invoice reference: 001234.\nOther sensitive note text.';
    const {id,note}=stage(text,'Synthetic invoice');
    const events:AgentEvent[]=[];
    const messages:Message[][]=[];
    const chat=vi.fn(async function*(incoming:Message[]){
      messages.push(incoming);
      yield {type:'text' as const,text:messages.length===1
        ? 'Action: Memory.readNote\nAction Input: '+JSON.stringify({id})
        : 'Final Answer: Ordinary follow-up.'};
    });
    let prompts=0;
    permissionManager.on('request',(request,respond)=>{
      prompts++;
      expect(request.onceOnly).toBe(true);
      expect(request.preview).toMatchObject({kind:'note',content:text});
      expect(request.actionDescription).toContain('Synthetic invoice');
      expect(request.actionDescription).toContain('ollama/fixture (http://127.0.0.1:11434)');
      expect(request.actionDescription).toContain('note text will not be sent back to the model');
      expect(request.actionDescription).not.toContain('Approve only if you trust that service with the text.');
      respond({granted:true,scope:'once'});
    });
    const agent=new Agent({chat},globalRegistry,null,event=>events.push(event));
    await expect(agent.run(exactLocalObjective,context())).resolves.toBe('001234');
    expect(chat).toHaveBeenCalledTimes(1);
    expect(prompts).toBe(1);
    expect(messages[0]).not.toContain(text);
    for(const hidden of ['001234',text,note.title,note.id]) expect(JSON.stringify(messages[0])).not.toContain(hidden);
    expect(events.filter(e=>e.type==='tool_call')).toHaveLength(1);
    expect(events.filter(e=>e.type==='tool_result')).toEqual([expect.objectContaining({success:true,output:'Private note-task result withheld from activity log.'})]);
    expect(events.filter(e=>e.type==='final_answer')).toEqual([expect.objectContaining({
      content:'001234',privateNoteTask:true,conversationScope:undefined,answerSource:'verified-note-lookup',
    })]);
    expect(JSON.stringify(events.filter(e=>e.type!=='final_answer'))).not.toContain('001234');
    expect(JSON.stringify(await auditService.getLogs())).not.toContain('001234');
    expect(agent.getMemory().length).toBe(0);
    await agent.run('Ordinary follow-up.',context({memoryNoteTaskId:undefined,runId:'ordinary'}));
    for(const hidden of ['001234',text,note.title,note.id,id,'Memory.readNote']) {
      // A global registry may still describe the unavailable tool elsewhere,
      // but the offered schema for this unrelated run must not include it.
      expect(JSON.stringify(messages[1])).not.toContain(hidden);
    }
  });

  it.each(['denied','ambiguous','revoked','edited','deleted','recipient changed','stopped'] as const)(
    'does not publish a verified local result after %s',async(scenario)=>{
      const {id,note}=stage(scenario==='ambiguous'?'Invoice reference: 12\nInvoice reference: 34':'Invoice reference: 001234.');
      const aborter=new AbortController();
      let recipient=local;
      let prompts=0;
      const events:AgentEvent[]=[];
      const chat=vi.fn(async function*(){yield {type:'text' as const,text:'Action: Memory.readNote\nAction Input: '+JSON.stringify({id})};});
      permissionManager.on('request',(_r,respond)=>{
        prompts++;respond({granted:scenario!=='denied',scope:'once'});
      });
      const agent=new Agent({chat},globalRegistry,null,event=>{
        events.push(event);
        if(event.type!=='tool_result'||!event.success)return;
        if(scenario==='revoked')revokeTaskMemoryNote(sessionId,taskId,id);
        if(scenario==='edited')useWorkspaceIndexStore.getState().saveMemoryNote(title,'Invoice reference: 9876.',note.id);
        if(scenario==='deleted')useWorkspaceIndexStore.getState().removeMemoryNote(note.id);
        if(scenario==='recipient changed')recipient={...local,endpoint:'http://127.0.0.1:11435'};
        if(scenario==='stopped')aborter.abort();
      });
      const promise=agent.run(exactLocalObjective,context({signal:aborter.signal,workspaceDestination:()=>recipient}));
      if(scenario==='denied')await expect(promise).resolves.toContain('Permission not granted');
      else await expect(promise).rejects.toThrow();
      expect(chat).toHaveBeenCalledTimes(1);
      expect(prompts).toBe(1);
      expect(events.some(e=>e.type==='final_answer')).toBe(false);
      expect(agent.getMemory().length).toBe(0);
  });

  it('requires the exact assistant/private/source and literal digit shape before using local provenance',()=>{
    const source='verified-note-lookup';
    for(const digits of ['0','001234','9'.repeat(32)])
      expect(hasVerifiedLocalNoteLookupSource('assistant',source,true,digits)).toBe(true);
    for(const role of ['user','system','tool',undefined])
      expect(hasVerifiedLocalNoteLookupSource(role,source,true,'001234')).toBe(false);
    for(const marker of ['agent','diagnostic','local result',undefined])
      expect(hasVerifiedLocalNoteLookupSource('assistant',marker,true,'001234')).toBe(false);
    for(const priv of [false,undefined,1,'true'])
      expect(hasVerifiedLocalNoteLookupSource('assistant',source,priv,'001234')).toBe(false);
    for(const invalid of ['', '001234\n',' 001234','001234 ', '1.2','١٢٣','１２３','9'.repeat(33),1234,null])
      expect(hasVerifiedLocalNoteLookupSource('assistant',source,true,invalid)).toBe(false);
    for(const invalid of ['001234\n','Verified local note lookup · not model-generated','9'.repeat(33)]) {
      const event=normalizeAgentEvent({type:'final_answer',content:invalid,privateNoteTask:true,answerSource:source},sessionId);
      expect(event.label).toBe('Final Answer');
      expect(event.detail).toBe('Private note-task answer kept in the conversation.');
    }
    expect(normalizeAgentEvent({type:'final_answer',content:'001234',answerSource:source},sessionId).label).toBe('Final Answer');
  });

  it('keeps local verification provenance in explicit exports while excluding the digits from background context',()=>{
    const event=normalizeAgentEvent({type:'final_answer',content:'001234',privateNoteTask:true,answerSource:'verified-note-lookup'},sessionId);
    expect(event.label).toBe('Verified local note lookup');
    const user:TranscriptMessage={id:'private-user',role:'user',source:'composer',content:exactLocalObjective,timestamp:1,taskId,privateNoteTask:true};
    const assistant:TranscriptMessage={id:'private-result',role:'assistant',source:'verified-note-lookup',content:'001234',timestamp:2,taskId,privateNoteTask:true};
    const session={id:sessionId,title:'Selected note',status:'completed' as const,timestamp:3,tags:[]};
    const snap=snapshotTranscript(session,[user,assistant]);
    expect(snap.messages[1]).toMatchObject({content:'001234',source:'verified-note-lookup'});
    expect(transcriptText(snap,'json')).toContain('"source": "verified-note-lookup"');
    for(const format of ['markdown','csv','html','pdf'] as const) {
      const output=transcriptText(snap,format);
      expect(output).toContain('Verified local note lookup (not model-generated)');
      expect(output).toContain('001234');
    }
    expect(event.detail).not.toContain('001234');
    expect(buildSessionIndexContent('001234',[user,assistant],[event])).not.toContain('001234');
    expect(collectSessionHistory({[sessionId]:[user,assistant]},sessionId,'next',conversationScope([{provider:'ollama',model:'fixture',baseUrl:local.endpoint}]))).toEqual([]);
  });

  it('cannot finish a selected-note task without a verified approved read',async()=>{
    stage();
    const events:AgentEvent[]=[];
    const chat=vi.fn(async function*(){yield {type:'text' as const,text:'Final Answer: I read the selected note.'};});
    const agent=new Agent({chat},globalRegistry,null,event=>events.push(event));
    await expect(agent.run('Review my selected note.',context())).rejects.toThrow(/not read with approval/);
    expect(chat).toHaveBeenCalledOnce();
    expect(events.some(event=>event.type==='final_answer')).toBe(false);
    expect(agent.getMemory().length).toBe(0);
  });

  it('shows only the authorized final answer and cannot reuse its working memory in another run',async()=>{
    const {id}=stage();
    const events:AgentEvent[]=[];
    const messages:Message[][]=[];
    const replies=['Action: Memory.readNote\nAction Input: '+JSON.stringify({id}),
      'Final Answer: Verified '+body,'Final Answer: Ordinary follow-up.'];
    const chat=vi.fn(async function*(incoming:Message[]){
      messages.push(incoming);
      yield {type:'text' as const,text:replies.shift()!};
    });
    permissionManager.on('request',(_r,respond)=>respond({scope:'once',granted:true}));
    const agent=new Agent({chat},globalRegistry,null,event=>events.push(event));
    expect(await agent.run('Review my selected note.',context(),[{role:'user',content:'UNRELATED-PRIOR-HISTORY'}])).toBe('Verified '+body);
    expect(JSON.stringify(messages[0])).not.toContain('UNRELATED-PRIOR-HISTORY');
    expect(messages[1].at(-1)?.content).toContain(body);
    expect(events.filter(e=>e.type==='tool_result')[0]).toMatchObject({output:'Private note-task result withheld from activity log.'});
    const final=events.find(e=>e.type==='final_answer');
    expect(final).toMatchObject({content:'Verified '+body,privateNoteTask:true,conversationScope:undefined});
    expect(agent.getMemory().length).toBe(0);
    await agent.run('Ordinary follow-up.',context({memoryNoteTaskId:undefined,runId:'ordinary'}));
    expect(JSON.stringify(messages[2])).not.toContain(body);
    expect(JSON.stringify(messages[2])).not.toContain(id);
  });

  it('stops before replaying the approved observation if its recipient changes',async()=>{
    const {id}=stage();
    let recipient=local;
    const events:AgentEvent[]=[];
    const chat=vi.fn(async function*(){
      yield {type:'text' as const,text:'Action: Memory.readNote\nAction Input: '+JSON.stringify({id})};
    });
    permissionManager.on('request',(_r,respond)=>respond({scope:'once',granted:true}));
    const agent=new Agent({chat},globalRegistry,null,event=>{
      events.push(event);
      if(event.type==='tool_result' && event.success)recipient={...local,endpoint:'http://127.0.0.1:11435'};
    });
    await expect(agent.run('Review my selected note.',context({workspaceDestination:()=>recipient}))).rejects.toThrow(/no longer available/);
    expect(chat).toHaveBeenCalledOnce();
    expect(events.some(e=>e.type==='final_answer')).toBe(false);
    expect(agent.getMemory().length).toBe(0);
  });

  it('keeps private note chat visible but out of summary, session index and future history',()=>{
    const scope=conversationScope([{provider:'ollama',model:'fixture',baseUrl:local.endpoint}])!;
    const message=(role:'user'|'assistant',content:string,taskId:string,priv?:true):TranscriptMessage=>({
      id:role+taskId,role,content,taskId,source:role==='user'?'composer':'agent',timestamp:1,
      conversationScope:scope,privateNoteTask:priv,
    });
    const chat=[message('user','Normal task','ordinary'),message('assistant','Normal answer','ordinary'),
      message('user','Private selected-note objective','note',true),message('assistant',body,'note',true),
      message('user','Follow up','next')];
    const event=normalizeAgentEvent({type:'final_answer',content:body,privateNoteTask:true},sessionId);
    const summary=summarizeTranscript([event]);
    expect(chat[3].content).toBe(body); // explicit user-visible answer is preserved
    expect(event.detail).not.toContain(body);
    expect(summary).not.toContain(body);
    const index=buildSessionIndexContent(body,chat,[event]);
    expect(index).toContain('Normal answer');
    expect(index).not.toContain(body);
    expect(index).not.toContain('Private selected-note objective');
    const history=collectSessionHistory({[sessionId]:chat},sessionId,'next',scope);
    expect(history).toEqual([{role:'user',content:'Normal task'},{role:'assistant',content:'Normal answer'}]);
    expect(collectSessionHistory({[sessionId]:chat},sessionId,'note',scope)).toEqual([]);
  });

  it('persists no note body or reference in the queue and invalidates pause/retry',()=>{
    useTaskQueueStore.getState().enqueueTask({id:taskId,sessionId,title:'Generic objective',payload:'Read selected note',requiresLocalNote:true});
    const {id,note}=stage();
    const stored=JSON.stringify(useTaskQueueStore.getState().tasks);
    for(const hidden of [id,note.id,note.title,note.content])expect(stored).not.toContain(hidden);
    useTaskQueueStore.getState().startTask(taskId);
    useTaskQueueStore.getState().pauseTask(taskId);
    useTaskQueueStore.getState().resumeTask(taskId);
    expect(useTaskQueueStore.getState().tasks.find(t=>t.id===taskId)?.status).toBe('failed');
    expect(taskMemoryNote(sessionId,taskId)).toBeUndefined();
    expect(bindMemoryNote(sessionId,taskId,'next-run')).toBeUndefined();
  });
});

describe('independent private scope isolation after attachment lifecycle rebase',()=>{
  it('rejects combined selected note and attachment access before any model or tool proposal',async()=>{
    const {id}=stage();
    const events:AgentEvent[]=[];
    const chat=vi.fn(async function*(){yield {type:'text' as const,text:'Action: Memory.readNote\nAction Input: '+JSON.stringify({id})};});
    const registry=globalRegistry;
    const agent=new Agent({chat},registry,null,event=>events.push(event));
    await expect(agent.run('Review selected inputs.',context({attachmentTaskId:'other-selected-file'}))).rejects.toThrow('not both');
    expect(chat).not.toHaveBeenCalled();
    expect(events.some(e=>e.type==='tool_call'||e.type==='final_answer')).toBe(false);
  });
});
