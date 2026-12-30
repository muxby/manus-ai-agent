import {describe, expect, it, vi} from 'vitest';
import {createTeamRun,createHeldTwoWordCountRun,claimTeamPhaseEffect} from '../../src/agent-core/genuineTeamRuntime';
import type {TeamWorkerLease,TeamWorkerRequest} from '../../src/agent-core/genuineTeamRuntime';
import {globalRegistry} from '../../src/tools/registry';

// This is a synthetic model/decision boundary test against the unmocked app
// registry. No provider, native broker, permission or tool execution is claimed.
describe('actual registry boundary rejects fabricated observations',()=>{
  it('cannot turn a known expected scalar into an actual approved result',async()=>{
    expect(typeof globalRegistry.getByName).toBe('function');
    const sessionId='session-t',runId='root-t',endpoint='http://127.0.0.1:29961';
    const pins={owner:{},recipient:{},queue:{},storage:{}};
    const claim=(lease:TeamWorkerLease,effect:Parameters<typeof claimTeamPhaseEffect>[7],req?:TeamWorkerRequest)=>
      expect(claimTeamPhaseEffect(lease,sessionId,runId,lease.kind,lease.member,pins,endpoint,effect,req)).toBe(true);
    const join=vi.fn(),calls:string[]=[];
    const runner=createTeamRun({sessionId,runId,endpoint,pins,current:()=>true,signal:new AbortController().signal,
      subscribeRetire:()=>()=>{},
      reviewPlan:async(_plan,l)=>{claim(l,'review');claim(l,'decision');return {receipt:l.receipt,kind:'ok',value:true};},
      ask:async(r,l)=>{
        calls.push(r.phase);claim(l,'catalog',r);claim(l,'generation',r);
        return {receipt:l.receipt,kind:'ok',value:JSON.stringify({kind:'use',tool:'Utility.wordCount',text:'red fox'})};
      },
      executeUtility:async(r,l)=>{
        claim(l,'review',r);claim(l,'decision',r);claim(l,'execute',r);
        return {receipt:l.receipt,kind:'ok',value:{kind:'observed',receipt:Object.freeze({success:true,output:2,duration_ms:0})}};
      },
      reviewJoin:async()=>{join();throw new Error('unverified observations cannot be joined');},
    },JSON.stringify({mode:'team',assignments:[{title:'Count',task:'Count words',tools:['Utility.wordCount'],literalText:'red fox'}]}));
    try{
      expect(await runner.run()).toEqual({status:'uncertain'});expect(calls).toEqual(['propose']);
      expect(join).not.toHaveBeenCalled();expect(runner.views()).toEqual([]);
    }finally{runner.dispose();}
  });
});

// Even with two live in-memory scheduling lanes, no native-backed result
// capability exists merely because an adapter can state the right number.
it('the real registry cannot verify a raw claimed scalar in either held count lane',async()=>{
  const sessionId='pair-unverified',runId='run-pair-unverified',endpoint='http://127.0.0.1:29962';
  const pins={owner:{},recipient:{},queue:{},storage:{}},calls:string[]=[],join=vi.fn();
  const claim=(l:TeamWorkerLease,e:Parameters<typeof claimTeamPhaseEffect>[7],r?:TeamWorkerRequest)=>
    claimTeamPhaseEffect(l,sessionId,runId,l.kind,l.member,pins,endpoint,e,r);
  const run=createHeldTwoWordCountRun({sessionId,runId,endpoint,signal:new AbortController().signal,pins,current:()=>true,
    subscribeRetire:()=>()=>{},reviewPlan:async(_p,l)=>{claim(l,'review');claim(l,'decision');return {receipt:l.receipt,kind:'ok',value:true};},
    ask:async(r,l)=>{calls.push(r.phase);claim(l,'catalog',r);claim(l,'generation',r);
      return {receipt:l.receipt,kind:'ok',value:JSON.stringify({kind:'use',tool:'Utility.wordCount',text:r.assignment.literal})};},
    executeUtility:async(r,l)=>{claim(l,'review',r);claim(l,'decision',r);claim(l,'execute',r);
      return {receipt:l.receipt,kind:'ok',value:{kind:'observed',receipt:Object.freeze({success:true,output:2,duration_ms:0})}};},
    reviewJoin:async()=>{join();throw Error('Unverified result cannot be reviewed');},
  },'red fox','blue heron takes flight');
  try{expect((await run.run()).status).toBe('uncertain');expect(calls).not.toContain('answer');expect(join).not.toHaveBeenCalled();}
  finally{run.dispose();}
});

// Synthetic decisions/model proposal only: even exact current renderer IDs,
// lease/request shapes and correct observed number are data, not an actual
// verifier-issued registry receipt or a native completion receipt. A and B
// deliberately have the SAME expected count and distinctive literal text.
it.each(['native-shaped','registry-copy','receipt-copy','log-copy','same-count-other-member'] as const)(
  'does not convert %s into a paired actual observation',async variant=>{
  const sessionId='native-authority-refusal-'+variant,runId='r',endpoint='http://127.0.0.1:29963';
  const pins={owner:{},recipient:{},queue:{},storage:{}},calls:string[]=[],join=vi.fn();let entered=0;
  const claim=(l:TeamWorkerLease,e:Parameters<typeof claimTeamPhaseEffect>[7],r?:TeamWorkerRequest)=>
    claimTeamPhaseEffect(l,sessionId,runId,l.kind,l.member,pins,endpoint,e,r);
  const run=createHeldTwoWordCountRun({sessionId,runId,endpoint,signal:new AbortController().signal,pins,current:()=>true,
    subscribeRetire:()=>()=>{},async reviewPlan(_p,l){
      expect(claim(l,'review')&&claim(l,'decision')).toBe(true);return {receipt:l.receipt,kind:'ok',value:true};
    },async ask(r,l){
      calls.push(r.phase);expect(claim(l,'catalog',r)&&claim(l,'generation',r)).toBe(true);
      return {receipt:l.receipt,kind:'ok',value:JSON.stringify({kind:'use',tool:'Utility.wordCount',text:r.assignment.literal})};
    },async executeUtility(r,l){
      expect(claim(l,'review',r)&&claim(l,'decision',r)&&claim(l,'execute',r)).toBe(true);
      entered++;const exact={sessionId,runId,childId:r.id,tool:'Utility.wordCount',text:r.assignment.literal,result:2};
      const data=variant==='native-shaped'?{...exact,kind:'native-count-receipt',approval:true,terminal:true,auditId:'audit-data-only'}:
        variant==='registry-copy'?{source:{...exact},result:{success:true,output:2,duration_ms:0}}:
          variant==='receipt-copy'?{...l.receipt}:variant==='log-copy'?{...exact,event:'tool_result',status:'success'}:
            {...exact,text:r.assignment.literal==='red fox'?'blue heron':'red fox'};
      return {receipt:l.receipt,kind:'ok',value:{kind:'observed',receipt:Object.freeze(data)}};
    },async reviewJoin(){join();throw Error('Claimed data cannot be reviewed as observed');}
  },'red fox','blue heron');
  try{
    expect(await run.run()).toEqual({status:'uncertain'});expect(entered).toBeGreaterThan(0);expect(calls).not.toContain('answer');expect(join).not.toHaveBeenCalled();
    expect(run.views()).toEqual([]);
  }finally{run.dispose();}
});
