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
