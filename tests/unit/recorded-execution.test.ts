import { describe, expect, it } from 'vitest';
import {
  MAX_EXECUTION_ROWS, currentExecutionOwner, executionRecordsFor, recordedExecution,
} from '../../src/components/ExecutionGraph/recordedExecution';

const owner = 'execution-session-a';
const other = 'execution-session-b';
const runA = '8af41636-fd64-4d86-bf56-ef241b71db96';
const runB = '7d404b2c-f78d-4759-a0a4-a65cc9c71c0a';
const acceptedId = (ordinal: number, runId = runA) => 'run_event:' + JSON.stringify([runId, ordinal]);
const record = (ordinal: number, changes: Record<string, unknown> = {}) => ({
  id: acceptedId(ordinal), sessionId: owner, type: 'tool_result', label: 'Result: Utility.slugify',
  detail: 'SYNTHETIC_PRIVATE_DETAIL', timestamp: 2, success: true, ...changes,
});
const workspace = (id: string | null = owner) => ({ view: 'workspace', currentSessionId: id, sessions: [{id:owner},{id:other}] });

describe('recorded execution presentation', () => {
  it('reads only one unique current workspace owner and its own retained session list', () => {
    expect(currentExecutionOwner(workspace())).toBe(owner);
    expect(currentExecutionOwner(workspace(other))).toBe(other);
    expect(currentExecutionOwner(workspace(null))).toBeNull();
    expect(currentExecutionOwner({...workspace(),view:'settings'})).toBeNull();
    expect(currentExecutionOwner({...workspace(),sessions:[{id:owner},{id:owner}]})).toBeNull();
    expect(currentExecutionOwner({...workspace(),sessions:[{id:other}]})).toBeNull();
    let accessed = 0;
    const bad = { get id() { accessed++; return owner; } };
    expect(currentExecutionOwner({...workspace(),sessions:[{id:owner},bad]})).toBeNull();
    const mine = [record(0)], theirs = [record(0,{sessionId:other})];
    const store = { eventsBySession: {[owner]:mine,[other]:theirs} };
    expect(executionRecordsFor(store,owner)).toBe(mine);
    expect(executionRecordsFor(store,other)).toBe(theirs);
    expect(executionRecordsFor(store,null)).toEqual([]);
    expect(executionRecordsFor({eventsBySession:{}},owner)).toEqual([]);
    const inherited = Object.create({[owner]:theirs});
    expect(executionRecordsFor({eventsBySession:inherited},owner)).toEqual([]);
    const accessor = { get [owner]() { accessed++; return theirs; } };
    expect(recordedExecution(owner,executionRecordsFor({eventsBySession:accessor},owner)).available).toBe(false);
    expect(recordedExecution(owner,executionRecordsFor({eventsBySession:{[owner]:null}},owner)).available).toBe(false);
    expect(accessed).toBe(0);
  });

  it('leaves empty histories empty instead of fabricating nodes or success', () => {
    expect(recordedExecution(owner,[])).toEqual({available:true,rows:[],omitted:0});
    expect(recordedExecution(null,[record(0)]).available).toBe(false);
    expect(recordedExecution(owner,{length:1,0:record(0)}).available).toBe(false);
    expect(recordedExecution(owner,[record(0,{id:'event_2_tool_result_Utility.slugify'})])).toEqual({
      available:true, rows:[], omitted:1,
    });
  });

  it('uses the explicit result boolean, not the contents of an observation or a final answer', () => {
    const p = recordedExecution(owner,[
      record(0,{detail:'error',success:true}),record(1,{detail:'Everything completed',success:false}),
      record(2,{success:undefined}),record(3,{success:'true'}),record(4,{type:'final_answer',success:true}),
      record(5,{type:'error',success:true}),record(6,{type:'tool_call',label:'Tool: Utility.slugify',success:true}),
      record(7,{type:'breakpoint_hit',success:true}),
    ]);
    expect(p.rows.map(row=>[row.title,row.status,row.tone])).toEqual([
      ['Result: Utility.slugify','Succeeded','success'],
      ['Result: Utility.slugify','Did not succeed','failure'],
      ['Result: Utility.slugify','Outcome not recorded','neutral'],
      ['Result: Utility.slugify','Outcome not recorded','neutral'],
      ['Final answer event','Answer recorded','neutral'],
      ['Error event','Error recorded','failure'],
      ['Tool: Utility.slugify','Request recorded','neutral'],
      ['Approval event','Approval requested','neutral'],
    ]);
    expect(JSON.stringify(p)).not.toContain('SYNTHETIC_PRIVATE_DETAIL');
    expect(JSON.stringify(p)).not.toContain('Everything completed');
  });

  it('displays only fixed metadata and never reads retained detail or unsupported accessors', () => {
    let read = 0;
    const getter = () => { read++; throw Error('Never read the private value.'); };
    const malicious = record(0,{privateFileTask:true,label:'Result: Workspace.readText'});
    Object.defineProperty(malicious,'detail',{get:getter,enumerable:true});
    const untrusted = record(1,{label:'Result: unknown-PRIVATE-LABEL',privateNoteTask:true});
    Object.defineProperty(untrusted,'success',{get:getter,enumerable:true});
    const accessorId = record(2);Object.defineProperty(accessorId,'id',{get:getter,enumerable:true});
    const plan = record(3,{type:'task_decomposed',detail:'<svg><image href="https://fixture.invalid/secret"/></svg>'});
    const status = record(4,{type:'status_change',status:'SYNTHETIC_PRIVATE_STATUS'});
    const known = record(5,{type:'status_change',status:'waiting'});
    const thought = record(6,{type:'thought',detail:'Why not invent a decision?'});
    const p = recordedExecution(owner,[malicious,untrusted,accessorId,plan,status,known,thought]);
    expect(read).toBe(0);
    expect(p.omitted).toBe(1);
    expect(p.rows.map(row=>[row.title,row.status])).toEqual([
      ['Result: Workspace.readText','Succeeded'],['Tool result','Outcome not recorded'],
      ['Plan event','Recorded; diagram not rendered'],['Status','State not recorded'],['Status','Recorded state: waiting'],
      ['Thought event','Recorded'],
    ]);
    expect(JSON.stringify(p)).not.toMatch(/PRIVATE|fixture\.invalid|invent a decision/);
  });

  it('omits foreign, duplicate, malformed, legacy and non-execution records without inventing order', () => {
    const duplicate = record(1);
    const badId = 'run_event:' + ' ' + JSON.stringify([runA,3]);
    const p = recordedExecution(owner,[
      record(0), duplicate, {...duplicate,sessionId:other}, record(2,{sessionId:other}),
      record(3,{id:badId}),record(4,{type:'stream_text'}),record(5,{type:'token_usage'}),
      record(7,{type:'unknown_type'}),record(8),record(6),record(0,{id:acceptedId(0,runB)}),record(1,{id:acceptedId(1,runB)}),
    ]);
    expect(p.omitted).toBe(7);
    expect(p.rows.map(row=>[row.runId,row.ordinal,row.startsSegment])).toEqual([
      [runA,0,true],[runA,8,false],[runA,6,true],[runB,0,true],[runB,1,false],
    ]);
  });

  it('keeps exactly the latest bounded eligible rows in existing saved order and refuses oversized collections', () => {
    const raw = Array.from({length:300}, (_,index)=>record(index,{timestamp:300-index}));
    const p = recordedExecution(owner,raw);
    expect(p.available).toBe(true);
    expect(p.rows).toHaveLength(MAX_EXECUTION_ROWS);
    expect(p.omitted).toBe(300-MAX_EXECUTION_ROWS);
    expect(p.rows.map(row=>row.ordinal)).toEqual(Array.from({length:MAX_EXECUTION_ROWS},(_,index)=>300-MAX_EXECUTION_ROWS+index));
    expect(p.rows[0].startsSegment).toBe(true);
    expect(p.rows.slice(1).every(row=>!row.startsSegment)).toBe(true);
    expect(recordedExecution(owner,[...raw,record(300)]).available).toBe(false);
    expect(raw[0].detail).toBe('SYNTHETIC_PRIVATE_DETAIL'); // no mutation
  });
});
