import {expect,it,vi} from 'vitest';
import {createTeamRun,createHeldTwoWordCountRun,claimTeamPhaseEffect,isTeamPhaseCurrent,
  type TeamWorkerLease as Lease,type TeamWorkerRequest as Request,type PhaseDone,type TeamUtilityOutcome} from '../../src/agent-core/genuineTeamRuntime';
import {localInferenceAvailable} from '../../src/agent-core/genuineTeamInferenceGate';

// Adversarial settlement data only. These callbacks are synthetic local
// fixtures, not native/user consent, provider/terminal or registry receipts.
// The observable trap runs during the kernel's data inspection AFTER the
// adapter promise resolves. It never executes a tool or sends a request.
function afterReturn<T>(l:Lease,value:T,trap:()=>void):PhaseDone<T>{
  let inspected=false;
  const result:PhaseDone<T>={receipt:l.receipt,kind:'ok',value};
  return new Proxy(result,{getPrototypeOf(target){
    if(!inspected){inspected=true;trap();}
    return Reflect.getPrototypeOf(target);
  }});
}
function ok<T>(l:Lease,value:T):PhaseDone<T>{return {receipt:l.receipt,kind:'ok',value};}
function ended(l:Lease):PhaseDone<never>{return {receipt:l.receipt,kind:'ended'};}
const raw=JSON.stringify({mode:'team',assignments:[{title:'Exact count',task:'Count these words',tools:['Utility.wordCount'],literalText:'red fox'}]});
type Scope=Parameters<typeof createTeamRun>[0];
type Effect=Parameters<typeof claimTeamPhaseEffect>[7];
let sequence=29130;
function harness(){
  const sessionId='settlement-refusal',runId='attempt-'+ ++sequence,endpoint='http://127.0.0.1:'+sequence;
  const pins={owner:{},recipient:{},queue:{},storage:{}};
  const current=(l:Lease)=>isTeamPhaseCurrent(l,sessionId,runId,l.kind,l.member,pins,endpoint);
  const claim=(l:Lease,e:Effect,r?:Request)=>claimTeamPhaseEffect(l,sessionId,runId,l.kind,l.member,pins,endpoint,e,r);
  const late:Array<{readCurrent:boolean;effects:boolean[]}>=[],join=vi.fn();
  const record=(lease:Lease,effects:readonly Effect[],request?:Request)=>late.push({readCurrent:current(lease),effects:effects.map(e=>claim(lease,e,request))});
  const scope:Scope={sessionId,runId,endpoint,pins,current:()=>true,signal:new AbortController().signal,subscribeRetire:()=>()=>{},
    reviewPlan:async(_p,l)=>{
      expect(claim(l,'review')&&claim(l,'decision')).toBe(true);return ok(l,true);
    },
    ask:async(r,l)=>{
      expect(claim(l,'catalog',r)&&claim(l,'generation',r)).toBe(true);
      if(r.phase!=='propose')throw Error('No answer permitted in these refusal fixtures');
      return ok(l,JSON.stringify({kind:'use',tool:r.assignment.tool,text:r.assignment.literal}));
    },
    executeUtility:async(_r,l)=>ok<TeamUtilityOutcome>(l,{kind:'not-granted'}),
    reviewJoin:async(rows,l)=>{
      join(rows);expect(claim(l,'review')&&claim(l,'decision')).toBe(true);return ok(l,false);
    }
  };
  return {scope,claim,record,late,join,endpoint};
}

it('a returned plan cannot add missing review/decision claims while its receipt is parsed',async()=>{
  const f=harness(),ask=vi.fn(async(_r:Request,l:Lease)=>ended(l));
  const run=createTeamRun({...f.scope,ask,reviewPlan:async(_p,l)=>afterReturn(l,true,()=>f.record(l,['review','decision']))},raw);
  try{
    expect(await run.run()).toEqual({status:'uncertain'});
    expect(f.late).toEqual([{readCurrent:true,effects:[false,false]}]);
    expect(ask).not.toHaveBeenCalled();expect(f.join).not.toHaveBeenCalled();
  }finally{run.dispose();}
});

it('a returned proposal cannot add a late catalog or generation claim or reach tool approval',async()=>{
  const f=harness(),execute=vi.fn(async(_r:Request,l:Lease)=>ok<TeamUtilityOutcome>(l,{kind:'not-granted'}));
  const run=createTeamRun({...f.scope,executeUtility:execute,ask:async(r,l)=>
    afterReturn(l,JSON.stringify({kind:'use',tool:r.assignment.tool,text:r.assignment.literal}),()=>f.record(l,['catalog','generation'],r))},raw);
  try{
    expect(await run.run()).toEqual({status:'uncertain'});
    expect(f.late).toEqual([{readCurrent:true,effects:[false,false]}]);
    expect(execute).not.toHaveBeenCalled();expect(f.join).not.toHaveBeenCalled();expect(localInferenceAvailable(f.endpoint)).toBe(true);
  }finally{run.dispose();}
});

it('read-only current verification survives settlement, but a no-grant cannot be turned into a late execute effect',async()=>{
  const f=harness();
  const run=createTeamRun({...f.scope,executeUtility:async(r,l)=>{
    expect(f.claim(l,'review',r)&&f.claim(l,'decision',r)).toBe(true);
    return afterReturn<TeamUtilityOutcome>(l,{kind:'not-granted'},()=>f.record(l,['execute'],r));
  }},raw);
  try{
    expect(await run.run()).toEqual({status:'withheld'});
    expect(f.late).toEqual([{readCurrent:true,effects:[false]}]);
    expect(f.join).toHaveBeenCalledTimes(1);
    expect(f.join.mock.calls[0][0]).toEqual([expect.objectContaining({phase:'denied'})]);
    expect(f.join.mock.calls[0][0][0]).not.toHaveProperty('output');
  }finally{run.dispose();}
});

it('a settled first member cannot reopen review to fund an overlapping sibling; known denial settles first',async()=>{
  const f=harness(),secondSaw:string[]=[];
  const [a,b]=['red fox','blue heron takes flight'];
  const run=createHeldTwoWordCountRun({...f.scope,ask:async(r,l)=>{
    if(r.assignment.literal===b)secondSaw.push(run.views()[0]?.phase??'missing');
    return f.scope.ask(r,l);
  },executeUtility:async(r,l)=>{
    if(r.assignment.literal===a)return afterReturn<TeamUtilityOutcome>(l,{kind:'not-granted'},()=>f.record(l,['review'],r));
    return ok<TeamUtilityOutcome>(l,{kind:'not-granted'});
  }},a,b);
  try{
    expect(await run.run()).toEqual({status:'withheld'});
    expect(f.late).toEqual([{readCurrent:true,effects:[false]}]);
    expect(secondSaw).toEqual(['denied']);expect(f.join).toHaveBeenCalledTimes(1);
    expect(f.join.mock.calls[0][0].map((row:{phase:string})=>row.phase)).toEqual(['denied','denied']);
  }finally{run.dispose();}
});
