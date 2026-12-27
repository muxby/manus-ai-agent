import {afterAll,beforeEach,describe,expect,it,vi} from 'vitest';
const storage=vi.hoisted(()=>{
  const data=new Map<string,string>();
  vi.stubGlobal('localStorage',{getItem:(key:string)=>data.get(key)??null,
    setItem:(key:string,value:string)=>data.set(key,value),removeItem:(key:string)=>data.delete(key)});
  return data;
});
import {normalizeAcceptedAgentEvent,normalizeAgentEvent,useTranscriptStore} from '../../src/store/useTranscriptStore';
import type {ScopedAgentEvent} from '../../src/agent-core/runScope';
import type {AgentEvent} from '../../src/agent-core/types';
import {redactPrivateFileTaskEvent} from '../../src/agent-core/privateFileActivity';
import {redactNoteTaskEvent} from '../../src/tools/memoryNotes';

const timestamp=1700000000000;
const scope={sessionId:'owner-a',runId:'run-a'};
const wrap=(event:AgentEvent,run=scope):ScopedAgentEvent=>({...event,timestamp,...run});
const result=(output:string,run=scope):ScopedAgentEvent=>wrap({
  type:'tool_result',toolName:'Utility.wordCount',output,success:true,durationMs:0,
},run);
const key='manus-transcript-store';
const rows=(owner=scope.sessionId)=>useTranscriptStore.getState().eventsBySession[owner]||[];
beforeEach(()=>{
  storage.clear();
  useTranscriptStore.setState({messagesBySession:{},eventsBySession:{},summariesBySession:{}});
});
afterAll(()=>vi.unstubAllGlobals());

describe('accepted transcript event identity',()=>{
  it('keeps exact legacy rows and all distinct same-millisecond events, including another run and owner',async()=>{
    const legacy=normalizeAgentEvent(result('41'),scope.sessionId);
    const first=result('2'),second=result('3');
    // This was the real collision: the preserved legacy normalizer derives
    // the same ID for distinct results of one tool in one millisecond.
    expect(legacy.id).toBe('event_'+timestamp+'_tool_result_Utility.wordCount');
    expect(normalizeAgentEvent(first,scope.sessionId).id).toBe(legacy.id);
    expect(normalizeAgentEvent(second,scope.sessionId).id).toBe(legacy.id);
    const accepted=[
      wrap({type:'tool_call',toolName:'Utility.wordCount',input:{text:'alpha beta'}}),
      first,
      wrap({type:'tool_call',toolName:'Utility.wordCount',input:{text:'red green blue'}}),
      second,
      wrap({type:'orchestrator_event',eventType:'sub_agent_completed',task:'First reviewer'}),
      wrap({type:'orchestrator_event',eventType:'sub_agent_completed',task:'Second reviewer'}),
    ].map(normalizeAcceptedAgentEvent);
    const nextRun=normalizeAcceptedAgentEvent(result('4',{sessionId:scope.sessionId,runId:'run-b'}),1);
    const other=normalizeAcceptedAgentEvent(result('97',{sessionId:'owner-b',runId:'run-c'}),1);
    const expected=[legacy,...accepted,nextRun];
    const store=useTranscriptStore.getState();
    for(const record of expected)store.addEvent(scope.sessionId,record);
    store.addEvent(other.sessionId,other);
    // Reprocessing the exact same accepted identity still deduplicates;
    // a different ordinal or run is never treated as a repeated record.
    const repeated=normalizeAcceptedAgentEvent(first,1);
    expect(repeated).toEqual(accepted[1]);
    store.addEvent(scope.sessionId,repeated);
    store.addEvent(scope.sessionId,legacy);
    expect(new Set(expected.map(record=>record.id)).size).toBe(expected.length);
    expect(rows()).toEqual(expected);
    expect(rows('owner-b')).toEqual([other]);
    expect(rows().filter(record=>record.type==='tool_result').map(record=>record.detail)).toEqual(['41','2','3','4']);
    expect(rows().filter(record=>record.type==='orchestrator_event').map(record=>record.detail)).toEqual(['First reviewer','Second reviewer']);
    expect(rows().every(record=>record.timestamp===timestamp)).toBe(true);
    const saved=storage.get(key)!;
    useTranscriptStore.setState({eventsBySession:{}});
    storage.set(key,saved);
    await useTranscriptStore.persist.rehydrate();
    expect(rows()).toEqual(expected);
    expect(rows('owner-b')).toEqual([other]);
  });

  it('keeps the existing 300-event retention limit and order on tied timestamps',()=>{
    const store=useTranscriptStore.getState();
    const other=normalizeAcceptedAgentEvent(result('97',{sessionId:'owner-b',runId:'run-c'}),0);
    store.addEvent(other.sessionId,other);
    const events=Array.from({length:305},(_,ordinal)=>normalizeAcceptedAgentEvent(wrap({
      type:'status_change',status:'thinking',message:'Synthetic distinct event '+ordinal,
    }),ordinal));
    for(const event of events)store.addEvent(scope.sessionId,event);
    expect(rows()).toEqual(events.slice(-300));
    expect(rows('owner-b')).toEqual([other]);
    expect(JSON.parse(storage.get(key)!).state.eventsBySession[scope.sessionId]).toEqual(events.slice(-300));
  });

  it('changes only the identity of previously redacted data; no private content is restored',()=>{
    const secret='PRIVATE SYNTHETIC VALUE';
    const raw:AgentEvent[]=[
      {type:'tool_result',toolName:'Utility.wordCount',output:secret,success:true,durationMs:0},
      {type:'tool_call',toolName:'Utility.wordCount',input:{text:secret}},
      {type:'final_answer',content:secret},
    ];
    for(const redact of [redactPrivateFileTaskEvent,redactNoteTaskEvent]){
      const events=raw.map(event=>wrap(redact(event)));
      events.forEach((event,ordinal)=>{
        const legacy=normalizeAgentEvent(event,scope.sessionId);
        const accepted=normalizeAcceptedAgentEvent(event,ordinal);
        const {id:_,...oldData}=legacy;
        const {id:__,...newData}=accepted;
        expect(newData).toEqual(oldData);
        expect(JSON.stringify(accepted)).not.toContain(secret);
        expect(accepted.sessionId).toBe(scope.sessionId);
      });
    }
  });

  it.each([-1,0.1,Infinity,NaN,Number.MAX_SAFE_INTEGER+1])('does not assign an invalid accepted ordinal %s',invalid=>{
    expect(()=>normalizeAcceptedAgentEvent(result('2'),invalid)).toThrow(RangeError);
  });
});
