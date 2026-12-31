import {beforeEach,afterEach,describe,it,expect,vi} from 'vitest';
import {ReviewedHistoryCoordinator,REVIEW_TTL_MS,type ReviewedDraftState,type ReviewedTaskIdentity,type ReviewedRunState} from '../../src/agent-core/memory/reviewedHistory';
import {olderReviewSnapshot,savedReviewedRecipient,reviewedExclusions} from '../../src/agent-core/memory/reviewedHistorySources';
import {conversationScope} from '../../src/agent-core/sessionHistory';
import {composerTextOnly,decodeTextOnly,answerTextOnly} from '../../src/agent-core/textOnly';
import {createRunProvider} from '../../src/agent-core/os/runProvider';
import {suppressTurn} from '../../src/agent-core/memory/digestSuppressions';
import {pref,data} from '../../src/agent-core/memory/digestEnrollment';
import type {TranscriptMessage} from '../../src/store/useTranscriptStore';
import type {Message} from '../../src/agent-core/types';
const now=1700000000000,session='session_review',model='synthetic:1b',endpoint='http://127.0.0.1:11434',scope=conversationScope([{provider:'ollama',model,baseUrl:endpoint}])!;
const raw='/text Where are the northern telescope and southern telescope stored?',objective=raw.slice(6),payload=composerTextOnly(raw,'Auto Pilot',false)!;
const generation='a1111111-1111-4111-8111-111111111111';
function pair(task:string,q:string,a:string,i:number,mark=true,recipient=scope,extra:Partial<TranscriptMessage>={}):TranscriptMessage[]{return [
  {id:'q_'+task,taskId:task,role:'user',source:'composer',content:q,timestamp:now-1000+i*3,...extra},
  {id:'a_'+task,taskId:task,role:'assistant',source:'agent',content:a,timestamp:now-999+i*3,conversationScope:recipient,...(mark?{digestSource:'ordinary-chat/v1' as const}:{}),...extra}];}
const north=()=>pair('north','Where is the northern telescope stored?','The northern telescope code is SYNTH-NORTH. Exact original suffix.',0);
const south=()=>pair('south','Where is the southern telescope stored?','The southern telescope code is SYNTH-SOUTH.',1);
const recents=()=>Array.from({length:4},(_,i)=>pair('recent_'+i,'Routine question '+i,'RECENT-'+i,i+5)).flat();
let disk:Map<string,string>,storage:Storage,draft:ReviewedDraftState,coordinator:ReviewedHistoryCoordinator,writes:number;
const seed=(key:string,value:unknown)=>disk.set(key,JSON.stringify({state:value,version:0}));
function config(tag=model,base=endpoint){seed('ai-agent-settings',{modelConfig:{provider:'ollama',model:tag,baseUrl:base},providerAccessPoints:{ollama:base}});}
function rows(value:TranscriptMessage[],persist=true){draft={...draft,rows:value};if(persist)seed('manus-transcript-store',{messagesBySession:{[session]:value,other:pair('other','Northern telescope other session','EXCLUDED-OTHER',0)}});}
function open(){const view=coordinator.open({read:()=>draft,storage});expect(view).toBeTruthy();return view!;}
function select(view:ReturnType<typeof open>){const n=view.rows.findIndex(r=>r.answer.includes('SYNTH-NORTH'));expect(n).toBeGreaterThanOrEqual(0);expect(coordinator.confirm(view,[n])).toBe(true);return n;}
function task():ReviewedTaskIdentity{return {sessionId:session,taskId:'review_task',objective:raw,payload,historyIsolated:true,reviewedHistoryRequired:true};}
function composer(t=task()):TranscriptMessage{return {id:'reviewed_record',taskId:t.taskId,role:'user',source:'composer',content:t.objective,timestamp:now};}
function run(t=task()):ReviewedRunState{return {...t,runId:'review_run',attempt:1,recipient:scope,rows:draft.rows,eligible:true};}
function stage(){const v=open();select(v);const t=task(),m=composer(t);draft={...draft,ready:false};expect(coordinator.stage(v,t,m)).toBe(true);
  rows([...draft.rows,m],false);coordinator.observeTranscript(session,draft.rows);rows([...draft.rows]);expect(coordinator.preflight(run(t))).toBe(true);return t;}
function provider(){const wires:Message[][]=[];const chat=vi.fn(async function*(m:Message[]){wires.push(m);yield {type:'text' as const,text:'Synthetic answer.'};});return{chat,wires};}
beforeEach(()=>{vi.spyOn(Date,'now').mockReturnValue(now);disk=new Map();writes=0;storage={get length(){return disk.size;},key:i=>[...disk.keys()][i]??null,getItem:k=>disk.get(k)??null,
  setItem:(k,v)=>{writes++;disk.set(k,v);},removeItem:k=>{writes++;disk.delete(k);},clear:()=>{writes++;disk.clear();}};config();seed('manus-agent-store',{sessions:[{id:session},{id:'other'}],currentSessionId:session});
  draft={sessionId:session,owner:{},epoch:1,rawDraft:raw,objective:raw,payload,recipient:scope,eligible:true,ready:true,rows:[]};rows([...north(),...south(),...recents()]);coordinator=new ReviewedHistoryCoordinator();});
afterEach(()=>{coordinator.revokeAll();vi.restoreAllMocks();});
describe('scoped one-use reviewed local older history',()=>{
  it('previews exact positive older pairs only, no recent/private/unmarked/other scope, no writes',()=>{
    rows([...north(),...south(),...pair('private','Telescope private note','EXCLUDED-PRIVATE',2,true,scope,{privateNoteTask:true}),
      ...pair('unmarked','Telescope old workflow','EXCLUDED-UNMARKED',3,false),...pair('other-model','Telescope other model','EXCLUDED-RECIPIENT',4,true,conversationScope([{provider:'ollama',model:'other',baseUrl:endpoint}])!),...recents()]);
    const v=open();expect(v.rows).toHaveLength(2);expect(v.recipient).toEqual({model,endpoint});expect(JSON.stringify(v)).not.toMatch(/EXCLUDED|RECENT|q_north|Exact original suffix/);expect(coordinator.selectedCount(v)).toBe(0);
    select(v);expect(writes).toBe(0);expect(coordinator.selectedCount(v)).toBe(1);
  });
  it('duplicate hidden row ID refuses entire review, persisted snapshot mismatch and invalid array fail closed',()=>{
    rows([...draft.rows,{...draft.rows[0],privateNoteTask:true}]);expect(coordinator.open({read:()=>draft,storage})).toBeUndefined();
    rows([...north(),...south(),...recents()]);rows([...draft.rows.slice(0,-1)],false);expect(coordinator.open({read:()=>draft,storage})).toBeUndefined();
    expect(olderReviewSnapshot([north()] as unknown as TranscriptMessage[],scope,now)).toBeUndefined();expect(writes).toBe(0);
  });
  it('pins full source bytes outside the visible excerpt, exact recipient, lifecycle and expiration',()=>{
    let v=open();select(v);const changed=draft.rows.map(r=>r.id==='a_north'?{...r,content:r.content+' changed beyond excerpt'}:r);rows(changed);
    expect(coordinator.isReviewCurrent(v)).toBe(false);rows([...north(),...south(),...recents()]);v=open();select(v);config('other');expect(coordinator.isReviewCurrent(v)).toBe(false);
    config();v=open();vi.mocked(Date.now).mockReturnValue(now+REVIEW_TTL_MS);expect(coordinator.isReviewCurrent(v)).toBe(false);
  });
  it('does not mutate enrollment or expired suppression leaves on preview, respects live suppressions',()=>{
    disk.set(pref(session),generation);const marker='manus-session-digest/v1/suppressed/'+session+'/'+generation+'/expired/qx/ax/'+(now-1);disk.set(marker,'1');
    const source=olderReviewSnapshot(draft.rows,scope,now)!.older.find(r=>r.task==='north')!;expect(suppressTurn(storage,session,generation,source,now)).toBe(true);
    disk.set(marker,'1');writes=0;const v=open();expect(v.rows.map(r=>r.answer)).toEqual(['The southern telescope code is SYNTH-SOUTH.']);expect(writes).toBe(0);expect(disk.get(marker)).toBe('1');
    expect(reviewedExclusions(storage,session,now)).toBeTruthy();expect(data(session)).toContain('cache/');
  });
  it('observed transcript ABA retires confirmed receipt including stage and never restores it',()=>{
    const v=open();select(v);coordinator.observeTranscript(session,[...draft.rows,{...draft.rows[0],id:'changed'}]);coordinator.observeTranscript(session,draft.rows);
    expect(coordinator.getView()).toBeUndefined();expect(coordinator.stage(v,task(),composer())).toBe(false);
    const t=stage(),before=draft.rows;rows([...before,{...before[0],id:'changed'}],false);coordinator.observeTranscript(session,draft.rows);rows([...before]);coordinator.observeTranscript(session,draft.rows);expect(coordinator.preflight(run(t))).toBe(false);
  });
  it('requires one exact accepted composer record, no reload/retry or mismatched task',()=>{
    const t=stage();expect(new ReviewedHistoryCoordinator().preflight(run(t))).toBe(false);expect(coordinator.preflight({...run(t),attempt:2})).toBe(false);
    expect(coordinator.preflight(run(t))).toBe(false);
  });
  it('sends exact chosen pair through actual direct text-only wrapper and refuses a second call',async()=>{
    const t=stage(),ac=new AbortController(),lease=coordinator.bind(run(t),ac.signal)!;expect(lease).toBeTruthy();const p=provider(),fallback=provider(),failure=vi.fn(async()=>{});
    const wrapped=createRunProvider([{label:'local',create:()=>p},{label:'unused',create:()=>fallback}],ac.signal,async()=>{},failure,()=>lease.assertCurrent(run(t)),undefined,(_i,wire)=>lease.authorizeDispatch(run(t),wire));
    await expect(answerTextOnly(decodeTextOnly(payload)!,objective,wrapped,ac.signal,lease.messages)).resolves.toBe('Synthetic answer.');
    expect(p.wires[0].slice(1)).toEqual([{role:'user',content:'[Earlier question, excerpt] Where is the northern telescope stored?'},{role:'assistant',content:'[Earlier answer, excerpt] The northern telescope code is SYNTH-NORTH.'},{role:'user',content:objective}]);
    await expect(answerTextOnly(decodeTextOnly(payload)!,objective,wrapped,ac.signal,lease.messages)).rejects.toThrow();expect(p.chat).toHaveBeenCalledTimes(1);expect(fallback.chat).not.toHaveBeenCalled();expect(failure).not.toHaveBeenCalled();
  });
  it('pre-send durable revocation and exact wire mismatch cannot communicate or fallback',async()=>{
    const t=stage(),ac=new AbortController(),lease=coordinator.bind(run(t),ac.signal)!,p=provider(),fallback=provider(),failure=vi.fn(async()=>{});
    const wrapped=createRunProvider([{label:'local',create:()=>p,prepare:async()=>{config('changed');}},{label:'unused',create:()=>fallback}],ac.signal,async()=>{},failure,()=>{},undefined,(_i,m)=>lease.authorizeDispatch(run(t),m));
    await expect(answerTextOnly(decodeTextOnly(payload)!,objective,wrapped,ac.signal,lease.messages)).rejects.toThrow();expect(p.chat).not.toHaveBeenCalled();expect(fallback.chat).not.toHaveBeenCalled();expect(failure).not.toHaveBeenCalled();
  });
  it('wire guard rejects extra or changed content, exact recipient and cancellation',()=>{
    const t=stage(),ac=new AbortController(),lease=coordinator.bind(run(t),ac.signal)!;expect(()=>lease.authorizeDispatch(run(t),[{role:'system',content:'extra'}])).toThrow();expect(coordinator.bind(run(t),ac.signal)).toBeUndefined();
    expect(savedReviewedRecipient(storage)?.scope).toBe(scope);
  });
});
