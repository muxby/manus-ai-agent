import {afterEach,beforeAll,describe,it,expect,vi} from 'vitest';
import {testObservation} from './fixtures/team-observation';
import * as testRegistry from '../../src/tools/registry';
vi.mock('../../src/tools/registry',async()=>{
  const {verifyTestObservation}=await import('./fixtures/team-observation');
  return {verifyAssignedUtilityRegistryObservation:verifyTestObservation};
});
// Load the fixture module before virtual-time tests begin; the runtime's
// bounded dynamic import resolves to this TEST-ONLY verifier in this suite.
beforeAll(()=>expect('verifyAssignedUtilityRegistryObservation' in testRegistry && typeof testRegistry.verifyAssignedUtilityRegistryObservation).toBe('function'));
import {readPlan,checkProposal,checkAnswer} from '../../src/agent-core/genuineTeamContracts';
import {createTeamRun,isTeamPhaseCurrent,claimTeamPhaseEffect,inspectTeamWorkerRequest,identifyTeamWorkerRequest,inspectTeamParentJoin,claimTeamParentJoin,inspectClaimedTeamParentJoin} from '../../src/agent-core/genuineTeamRuntime';
import {canonicalTeamEndpoint,localInferenceAvailable,reserveLocalInference,acknowledgeInferenceTermination,quarantineLocalInference} from '../../src/agent-core/genuineTeamInferenceGate';
import {WordCountTool,SlugifyTool} from '../../src/tools/utilities';
import type {PhaseDone,TeamOwnerPins,TeamUtilityOutcome} from '../../src/agent-core/genuineTeamRuntime';
import type {ToolResult} from '../../src/agent-core/types';
type Scope=Parameters<typeof createTeamRun>[0];
type Run=ReturnType<typeof createTeamRun>;
type Outcome=Awaited<ReturnType<Run['run']>>;
function reviewed(run:Run,r:Outcome,pins:TeamOwnerPins){
  expect(r.status).toBe('reviewed');if(r.status!=='reviewed')throw new Error('Missing reviewed receipt');
  const rows=run.takeReviewed(r.receipt,pins);if(!rows)throw new Error('Missing exact current rows');return rows;
}
type Lease=Parameters<Scope['ask']>[1];
type Request=Parameters<Scope['ask']>[0];
type Plan=Parameters<Scope['reviewPlan']>[0];
type Rows=Parameters<Scope['reviewJoin']>[0];
const first={title:'Count',task:'Count these words',tools:['Utility.wordCount'],literalText:'red fox'};
const second={title:'Slug',task:'Make a slug',tools:['Utility.slugify'],literalText:'Sun & Sea'};
const json=(assignments:unknown[]=[first,second],mode='team')=>JSON.stringify({mode,assignments});
const ok=<T>(l:Lease,value:T):PhaseDone<T>=>({receipt:l.receipt,kind:'ok',value});
const end=(l:Lease,kind:'ended'|'unknown'='ended'):PhaseDone<never>=>({receipt:l.receipt,kind});
let port=18000;
function base(){
  let visible=true;const listeners=new Set<()=>void>();
  const pins={owner:{},recipient:{},queue:{},storage:{}};let livePins:TeamOwnerPins=pins;
  return {
    sessionId:'session-a',runId:'run-a',endpoint:'http://127.0.0.1:'+ ++port,signal:new AbortController().signal,pins,current:(p:TeamOwnerPins)=>visible&&p.owner===livePins.owner&&p.recipient===livePins.recipient&&p.queue===livePins.queue&&p.storage===livePins.storage,
    setPins:(value:TeamOwnerPins)=>{livePins=value;},
    subscribeRetire:(_p:TeamOwnerPins,cb:()=>void)=>{listeners.add(cb);return ()=>{listeners.delete(cb);};},
    setCurrent:(value:boolean)=>{visible=value;},
    invalidate:()=>{for(const l of [...listeners])l();},
    reviewPlan:vi.fn(async (_p:Plan,l:Lease):Promise<PhaseDone<boolean>>=>ok(l,true)),
    reviewJoin:vi.fn(async (_r:Rows,l:Lease):Promise<PhaseDone<boolean>>=>ok(l,true)),
    approve:vi.fn(async (_r:Request,l:Lease):Promise<PhaseDone<boolean>>=>ok(l,true)),
    ask:vi.fn(async (r:Request,l:Lease):Promise<PhaseDone<string>>=>
      ok(l,JSON.stringify(r.phase==='answer'?{answer:r.observation}:{kind:'use',tool:r.assignment.tool,text:r.assignment.literal})))
  };
}
// Synthetic test adapter only. The mock approval represents a trusted review
// and decision; mock generation represents a validated catalogue then one POST.
// No network or native/DOM proof. A production adapter must claim at each real
// dispatch/consent boundary and return terminal evidence from the actual result.
function wrapped(s:ReturnType<typeof base>,bypass?:Lease['kind']):Scope{
  const {sessionId,runId,endpoint,pins,ask,reviewPlan,approve,reviewJoin}=s;
  // Test-only wrapper execution: the product coordinator has NO direct
  // wrapper path; its combined callback must use the actual registry lane.
  const executors={'Utility.wordCount':WordCountTool.execute.bind(WordCountTool),'Utility.slugify':SlugifyTool.execute.bind(SlugifyTool)};
  function claims(l:Lease,effects:Parameters<typeof claimTeamPhaseEffect>[7][],r?:Request){
    return effects.every(effect=>claimTeamPhaseEffect(l,sessionId,runId,l.kind,l.member,pins,endpoint,effect,r));
  }
  return {...s,
    reviewPlan:async(p,l)=>bypass==='plan'||claims(l,['review','decision'])?reviewPlan(p,l):end(l),
    ask:async(r,l)=>bypass===l.kind||claims(l,['catalog','generation'],r)?ask(r,l):end(l),
    executeUtility:async(r,l):Promise<PhaseDone<TeamUtilityOutcome>>=>{
      if(bypass!=='approval'&&!claims(l,['review','decision'],r))return end(l);
      const approved=await approve(r,l);
      if(approved.kind!=='ok')return approved;
      if(approved.value===false)return ok(l,Object.freeze({kind:'not-granted'}));
      const execute=r.assignment.tool&&executors[r.assignment.tool];
      if(approved.value!==true||!execute||!claims(l,['execute'],r))return end(l);
      try{
        const result=await execute({text:r.assignment.literal},{sessionId,runId:r.id,workingDirectory:'',signal:l.signal,onProgress:()=>{}});
        return ok(l,Object.freeze({kind:'observed',receipt:testObservation(l,r,pins,result)}));
      }catch{return end(l);}
    },
    reviewJoin:async(r,l)=>bypass==='join'||claims(l,['review','decision'])?reviewJoin(r,l):end(l),
  };
}
function runFor(s:ReturnType<typeof base>,raw:string,bypass?:Lease['kind']){return createTeamRun(wrapped(s,bypass),raw);}
afterEach(()=>{vi.restoreAllMocks();vi.useRealTimers();});
describe('bounded team planner and independent worker turns',()=>{
  it('only the exact current single-child plan or immutable rows from this kernel can be displayed for review',async()=>{
    const s=base(),run=runFor(s,json([first])),foreign=runFor(s,json([first]));
    let prior:Readonly<{payload:Plan;lease:Lease}>|undefined;
    let childId:string|undefined,member:object|undefined,root:object|undefined;
    s.reviewPlan.mockImplementationOnce(async(plan,lease)=>{
      const id=run.reviewIdentity('plan',plan,lease);if(!id)throw Error('Missing exact plan identity');
      childId=id.childId;member=id.member;root=id.root;
      expect(foreign.reviewIdentity('plan',plan,lease)).toBeNull();
      expect(run.reviewIdentity('plan',{...plan},lease)).toBeNull();
      expect(run.reviewIdentity('plan',plan,{...lease})).toBeNull();
      expect(run.reviewIdentity('join',plan,lease)).toBeNull();prior={payload:plan,lease};
      return ok(lease,true);
    });
    s.reviewJoin.mockImplementationOnce(async(rows,lease)=>{
      if(!prior)throw Error('Plan missing');
      expect(run.reviewIdentity('plan',prior.payload,prior.lease)).toBeNull();
      expect(run.reviewIdentity('join',rows,lease)).toEqual({root,member,childId});
      expect(rows).toHaveLength(1);expect(rows[0].id).toBe(childId);
      expect(run.reviewIdentity('join',[...rows],lease)).toBeNull();
      expect(foreign.reviewIdentity('join',rows,lease)).toBeNull();return ok(lease,true);
    });
    expect((await run.run()).status).toBe('reviewed');expect(s.reviewJoin).toHaveBeenCalledTimes(1);
    expect(prior&&run.reviewIdentity('plan',prior.payload,prior.lease)).toBeNull();
    run.dispose();foreign.dispose();
  });
  it('reads zero helper solo and one or two helper team plans',()=>{
    expect(readPlan(json([{...first,tools:[],literalText:null}],'solo')).mode).toBe('solo');
    expect(readPlan(json([first])).assignments).toHaveLength(1);
    expect(readPlan(json()).assignments).toHaveLength(2);
  });
  it.each([
    json([]),json([first,second],'solo'),json([first,first]),json([{...first,tools:['FileSystem.read']}]),
    json([{...first,path:'private'}]),json([{...first,title:'bad\u202e'}]),
    json([{...first,literalText:'界'.repeat(345)}]),json([{...first,tools:[],literalText:null}]),
    json().replace('"mode":"team"','"mode":"solo","mode":"team"')
  ])('rejects invalid or ambiguous plans',raw=>{expect(()=>readPlan(raw)).toThrow();});
  it('requires exact worker proposal and exact typed observed final',()=>{
    const a=readPlan(json()).assignments[0];
    expect(()=>checkProposal(JSON.stringify({kind:'use',tool:a.tool,text:'a different text'}),a)).toThrow();
    expect(()=>checkProposal(JSON.stringify({kind:'use',tool:second.tools[0],text:a.literal}),a)).toThrow();
    expect(()=>checkAnswer('{"answer":"2"}',2)).toThrow();
    expect(()=>checkAnswer('{"answer":2,"debug":true}',2)).toThrow();
  });
  it('test adapter executes each existing tool once within one combined approval/dispatch phase',async()=>{
    const count=vi.spyOn(WordCountTool,'execute'),slug=vi.spyOn(SlugifyTool,'execute');
    const s=base(),run=runFor(s,json());expect(run.views()).toEqual([]);
    const r=await run.run(),rows=reviewed(run,r,s.pins);
    expect(rows.map(x=>[x.phase,x.output,x.source])).toEqual([
      ['complete',2,'tool-observed'],['complete','sun-sea','tool-observed']
    ]);
    expect(rows[0].id).not.toBe(rows[1].id);
    expect(count).toHaveBeenCalledTimes(1);expect(slug).toHaveBeenCalledTimes(1);
    expect(count.mock.calls[0][0]).toEqual({text:'red fox'});
    expect(slug.mock.calls[0][0]).toEqual({text:'Sun & Sea'});
    expect(s.reviewPlan).toHaveBeenCalledTimes(1);expect(s.approve).toHaveBeenCalledTimes(2);
    expect(s.reviewJoin).toHaveBeenCalledTimes(1);
    expect(s.ask.mock.calls.map(([q])=>[q.phase,q.assignment.literal,q.observation])).toEqual([
      ['propose','red fox',undefined],['answer','red fox',2],['propose','Sun & Sea',undefined],['answer','Sun & Sea','sun-sea']
    ]);expect((await run.run()).status).toBe('failed');run.dispose();
  });
  it('denied member never executes and no observation/final request occurs; sibling runs',async()=>{
    const count=vi.spyOn(WordCountTool,'execute'),slug=vi.spyOn(SlugifyTool,'execute');
    const s=base();s.approve.mockImplementationOnce(async (_r,l)=>ok(l,false));
    const run=runFor(s,json()),r=await run.run();
    expect(reviewed(run,r,s.pins).map(x=>x.phase)).toEqual(['denied','complete']);
    expect(count).not.toHaveBeenCalled();expect(slug).toHaveBeenCalledTimes(1);
    expect(s.ask).toHaveBeenCalledTimes(3);run.dispose();
  });
  it('a reviewed legacy approval Boolean cannot settle the combined registry lease or start any sibling',async()=>{
    const s=base(),wc=vi.spyOn(WordCountTool,'execute'),observations:boolean[]=[];
    const scope:Scope={...wrapped(s),executeUtility:async(r,l)=>{
      const claim=(effect:Parameters<typeof claimTeamPhaseEffect>[7])=>claimTeamPhaseEffect(l,s.sessionId,s.runId,l.kind,l.member,s.pins,s.endpoint,effect,r);
      observations.push(claim('review'),claim('decision'));
      return ok(l,true as unknown as TeamUtilityOutcome);
    }};
    const run=createTeamRun(scope,json());
    expect((await run.run()).status).toBe('uncertain');expect(observations).toEqual([true,true]);
    expect(wc).not.toHaveBeenCalled();expect(s.ask).toHaveBeenCalledTimes(1);expect(s.reviewJoin).not.toHaveBeenCalled();run.dispose();
  });
  it('a no-grant result after a possible same-lease execute claim is unknown, not permission denial',async()=>{
    const s=base(),wc=vi.spyOn(WordCountTool,'execute'),observations:boolean[]=[];
    const scope:Scope={...wrapped(s),executeUtility:async(r,l)=>{
      const claim=(effect:Parameters<typeof claimTeamPhaseEffect>[7])=>claimTeamPhaseEffect(l,s.sessionId,s.runId,l.kind,l.member,s.pins,s.endpoint,effect,r);
      observations.push(claim('review'),claim('decision'),claim('execute'));
      return ok(l,Object.freeze({kind:'not-granted'}));
    }};
    const run=createTeamRun(scope,json());
    expect((await run.run()).status).toBe('uncertain');expect(observations).toEqual([true,true,true]);
    expect(wc).not.toHaveBeenCalled();expect(s.ask).toHaveBeenCalledTimes(1);expect(s.reviewJoin).not.toHaveBeenCalled();run.dispose();
  });
  it('zero-helper model-only solo is explicitly unverified and has no tool call',async()=>{
    const count=vi.spyOn(WordCountTool,'execute'),slug=vi.spyOn(SlugifyTool,'execute');
    const s=base();s.ask.mockImplementationOnce(async (_r,l)=>ok(l,'{"kind":"answer","answer":"Hello"}'));
    const run=runFor(s,json([{...first,tools:[],literalText:null}],'solo')),r=await run.run();
    expect(reviewed(run,r,s.pins)[0]).toMatchObject({phase:'complete',source:'model-only',output:'Hello'});
    expect(s.ask).toHaveBeenCalledTimes(1);expect(s.approve).not.toHaveBeenCalled();
    expect(count).not.toHaveBeenCalled();expect(slug).not.toHaveBeenCalled();run.dispose();
  });
  it('wrong final claim fails instead of silently replacing it with the observed value',async()=>{
    const s=base();s.ask.mockImplementationOnce(async (_r,l)=>ok(l,JSON.stringify({kind:'use',tool:first.tools[0],text:first.literalText})))
      .mockImplementationOnce(async (_r,l)=>ok(l,'{"answer":999}'));
    const run=runFor(s,json([first])),r=await run.run();
    const rows=reviewed(run,r,s.pins);expect(rows[0].phase).toBe('failed');expect(rows[0].output).toBeUndefined();run.dispose();
  });
  it.each([
    {success:1,output:2,duration_ms:0},{success:true,output:2,duration_ms:-1},
    {success:true,output:2,duration_ms:1.25},{success:true,output:2,duration_ms:0,error:''},
    {success:true,output:2,duration_ms:0,artifacts:[]},{success:true,output:2,duration_ms:0,errorCode:'permission_denied'},
    {success:true,output:'2',duration_ms:0},{success:true,output:99,duration_ms:0}
  ])('rejects non-exact tool result %j before observation',async bad=>{
    vi.spyOn(WordCountTool,'execute').mockResolvedValueOnce(bad as ToolResult);
    const s=base(),run=runFor(s,json([first])),r=await run.run();
    expect(reviewed(run,r,s.pins)[0].phase).toBe('failed');
    expect(s.ask).toHaveBeenCalledTimes(1);run.dispose();
  });
  it('accessor tool result cannot become an observation',async()=>{
    const getter=vi.fn(()=>2);const result={success:true,duration_ms:0} as ToolResult;
    Object.defineProperty(result,'output',{get:getter,enumerable:true});
    vi.spyOn(WordCountTool,'execute').mockResolvedValueOnce(result);
    const s=base(),run=runFor(s,json([first])),r=await run.run();
    expect(reviewed(run,r,s.pins)[0].phase).toBe('failed');expect(getter).not.toHaveBeenCalled();run.dispose();
  });
  it('foreign or copied member token cannot stop a child',async()=>{
    const s=base(),run=runFor(s,json([first]));
    s.approve.mockImplementationOnce(async (_r,l)=>{
      const member=run.views()[0].member;run.stopChild({...member});expect(l.signal.aborted).toBe(false);return ok(l,true);
    });
    const r=await run.run();expect(reviewed(run,r,s.pins)[0].phase).toBe('complete');run.dispose();
  });
  it('worker Stop discards late Allow after explicit terminal acknowledgement and sibling remains independent',async()=>{
    const count=vi.spyOn(WordCountTool,'execute'),slug=vi.spyOn(SlugifyTool,'execute');
    const s=base(),run=runFor(s,json());
    s.approve.mockImplementationOnce(async (_r,l)=>{run.stopChild(run.views()[0].member);expect(l.signal.aborted).toBe(true);return ok(l,true);});
    const r=await run.run();expect(reviewed(run,r,s.pins).map(x=>x.phase)).toEqual(['stopped','complete']);
    expect(count).not.toHaveBeenCalled();expect(slug).toHaveBeenCalledTimes(1);
    expect(s.ask).toHaveBeenCalledTimes(3);run.dispose();
  });
  it('unknown child settlement prevents every sibling and join',async()=>{
    const s=base(),run=runFor(s,json());
    s.approve.mockImplementationOnce(async (_r,l)=>{run.stopChild(run.views()[0].member);return end(l,'unknown');});
    expect((await run.run()).status).toBe('uncertain');expect(s.ask).toHaveBeenCalledTimes(1);
    expect(s.reviewJoin).not.toHaveBeenCalled();expect(run.views()).toEqual([]);run.dispose();
  });
  it('root Stop aborts all members after known settlement, no join',async()=>{
    const s=base(),run=runFor(s,json());
    s.approve.mockImplementationOnce(async (_r,l)=>{run.stop();return end(l);});
    expect((await run.run()).status).toBe('stopped');expect(s.ask).toHaveBeenCalledTimes(1);
    expect(s.reviewJoin).not.toHaveBeenCalled();expect(run.views()).toEqual([]);run.dispose();
  });
  it('timing out an unacknowledged model prevents later sibling or join',async()=>{
    vi.useFakeTimers();const s=base(),run=runFor(s,json());let lease:Lease|undefined;
    s.ask.mockImplementationOnce((_r,l)=>{lease=l;return new Promise(()=>{});});
    const result=run.run();await vi.advanceTimersByTimeAsync(60_100);
    expect((await result).status).toBe('uncertain');
    expect(lease?.signal.aborted).toBe(true);expect(s.ask).toHaveBeenCalledTimes(1);
    expect(s.reviewJoin).not.toHaveBeenCalled();run.dispose();
  });
  it('root total budget is not renewed for subsequent phases',async()=>{
    vi.useFakeTimers({toFake:['setTimeout','clearTimeout','performance']});
    const s=base(),run=runFor(s,json());
    const wait=()=>new Promise<void>(resolve=>setTimeout(resolve,59_000));
    s.reviewPlan.mockImplementationOnce(async (_r,l)=>{await wait();return ok(l,true);});
    s.ask.mockImplementationOnce(async (r,l)=>{await wait();return ok(l,JSON.stringify({kind:'use',tool:r.assignment.tool,text:r.assignment.literal}));});
    s.approve.mockImplementationOnce(async (_r,l)=>{await wait();return ok(l,true);});
    s.ask.mockImplementationOnce(async (_r,l)=>{await wait();return ok(l,'{"answer":2}');});
    s.ask.mockImplementationOnce(async (r,l)=>{await wait();return ok(l,JSON.stringify({kind:'use',tool:r.assignment.tool,text:r.assignment.literal}));});
    const result=run.run();await vi.advanceTimersByTimeAsync(240_000);
    expect((await result).status).toBe('uncertain');expect(s.approve).toHaveBeenCalledTimes(1);
    expect(s.reviewJoin).not.toHaveBeenCalled();run.dispose();
    await vi.advanceTimersByTimeAsync(60_000);expect(s.approve).toHaveBeenCalledTimes(1);
  });
  it('absolute per-phase deadline refuses a delayed dispatch before a timer task runs',async()=>{
    let now=0;vi.spyOn(performance,'now').mockImplementation(()=>now);
    const s=base(),run=runFor(s,json([first]));const result=run.run();
    now=60_000;expect((await result).status).toBe('stopped');
    expect(s.reviewPlan).not.toHaveBeenCalled();expect(s.ask).not.toHaveBeenCalled();run.dispose();
  });
  it('known generation response at the absolute deadline cannot authorize a tool even if timer did not run',async()=>{
    let now=0;vi.spyOn(performance,'now').mockImplementation(()=>now);
    const s=base(),count=vi.spyOn(WordCountTool,'execute');
    s.ask.mockImplementationOnce(async(r,l)=>{now=60_000;return ok(l,JSON.stringify({kind:'use',tool:r.assignment.tool,text:r.assignment.literal}));});
    const run=runFor(s,json([first]));expect((await run.run()).status).toBe('stopped');
    expect(count).not.toHaveBeenCalled();expect(s.approve).not.toHaveBeenCalled();
    expect(localInferenceAvailable(s.endpoint)).toBe(true);run.dispose();
  });
  it('a final current predicate crossing the absolute root deadline cannot mint a join receipt',async()=>{
    let now=0;vi.spyOn(performance,'now').mockImplementation(()=>now);
    const s=base(),original=s.current;let join:Lease|undefined;
    s.reviewJoin.mockImplementationOnce(async(_r,l)=>{join=l;return ok(l,true);});
    s.current=pins=>{
      const good=original(pins);
      // The phase's own final check already passed. Its lease has retired;
      // cross the deadline inside the subsequent final root current callback.
      if(join?.signal.aborted)now=240_000;
      return good;
    };
    const run=runFor(s,json([first])),r=await run.run();
    expect(s.reviewJoin).toHaveBeenCalledTimes(1);expect(join?.signal.aborted).toBe(true);
    expect(r.status).toBe('stopped');expect(run.views()).toEqual([]);run.dispose();
  });
  it('stale delayed actual effect claim refuses before generation and no tool runs',async()=>{
    let now=0;vi.spyOn(performance,'now').mockImplementation(()=>now);
    const s=base();s.ask.mockImplementationOnce(async(r,l)=>{
      now=60_001;
      expect(claimTeamPhaseEffect(l,s.sessionId,s.runId,l.kind,l.member,s.pins,s.endpoint,'catalog',r)).toBe(false);
      expect(claimTeamPhaseEffect(l,s.sessionId,s.runId,l.kind,l.member,s.pins,s.endpoint,'generation',r)).toBe(false);
      return end(l);
    });
    const run=runFor(s,json([first]),'propose');expect((await run.run()).status).toBe('stopped');
    expect(localInferenceAvailable(s.endpoint)).toBe(true);expect(s.approve).not.toHaveBeenCalled();run.dispose();
  });
  it('ok response without exact one-shot phase claims is not accepted',async()=>{
    const s=base(),run=runFor(s,json([first]),'plan');expect((await run.run()).status).toBe('uncertain');
    expect(s.ask).not.toHaveBeenCalled();run.dispose();
  });
  it('generation claim cannot skip validated catalogue step or repeat',async()=>{
    const s=base();s.ask.mockImplementationOnce(async(r,l)=>{
      const claim=(effect:Parameters<typeof claimTeamPhaseEffect>[7])=>claimTeamPhaseEffect(l,s.sessionId,s.runId,l.kind,l.member,s.pins,s.endpoint,effect,r);
      expect(claim('generation')).toBe(false);expect(claim('catalog')).toBe(true);
      expect(claim('catalog')).toBe(false);expect(claim('generation')).toBe(true);expect(claim('generation')).toBe(false);
      return ok(l,JSON.stringify({kind:'use',tool:r.assignment.tool,text:r.assignment.literal}));
    });
    const run=runFor(s,json([first]),'propose');expect((await run.run()).status).toBe('reviewed');run.dispose();
  });
  it('copied, wrong-kind and retired receipts never authorize an effect',async()=>{
    const s=base();let old:Lease|undefined;
    s.ask.mockImplementationOnce(async (r,l)=>{
      old=l;expect(isTeamPhaseCurrent(l,'session-a','run-a','propose',l.member,s.pins,s.endpoint)).toBe(true);
      expect(isTeamPhaseCurrent({...l},'session-a','run-a','propose',l.member,s.pins,s.endpoint)).toBe(false);
      expect(isTeamPhaseCurrent(l,'session-a','run-a','answer',l.member,s.pins,s.endpoint)).toBe(false);
      expect(isTeamPhaseCurrent(l,'session-a','other','propose',l.member,s.pins,s.endpoint)).toBe(false);
      expect(isTeamPhaseCurrent(l,'session-a','run-a','propose',l.member,{...s.pins,recipient:{}},s.endpoint)).toBe(false);
      expect(isTeamPhaseCurrent(l,'session-a','run-a','propose',l.member,s.pins,'http://localhost:1')).toBe(false);
      expect(claimTeamPhaseEffect(l,'session-a','run-a','propose',l.member,s.pins,s.endpoint,'generation',r)).toBe(false);
      expect(claimTeamPhaseEffect(l,'session-a','run-a','propose',l.member,s.pins,s.endpoint,'catalog',r)).toBe(false);
      return ok(l,JSON.stringify({kind:'use',tool:r.assignment.tool,text:r.assignment.literal}));
    });
    const run=runFor(s,json([first]));expect((await run.run()).status).toBe('reviewed');
    expect(isTeamPhaseCurrent(old!,'session-a','run-a','propose',old!.member,s.pins,s.endpoint)).toBe(false);run.dispose();
  });
  it('adapter returning unrelated receipt has unknown settlement; denies any tool and sibling',async()=>{
    const s=base(),count=vi.spyOn(WordCountTool,'execute');let planReceipt:Lease['receipt'];
    s.reviewPlan.mockImplementationOnce(async (_p,l)=>{planReceipt=l.receipt;return ok(l,true);});
    s.ask.mockImplementationOnce(async()=>({receipt:planReceipt,kind:'ok',value:'{}'}));
    const run=runFor(s,json());expect((await run.run()).status).toBe('uncertain');
    expect(count).not.toHaveBeenCalled();expect(s.ask).toHaveBeenCalledTimes(1);run.dispose();
  });
  it('source adapters and IDs replaced on original object cannot affect an active run',async()=>{
    const s=base(),count=vi.spyOn(WordCountTool,'execute'),run=runFor(s,json([first]));
    const fake=vi.fn(async (_r:Request,l:Lease)=>ok(l,'{"answer":999}'));
    const original=s.ask;s.ask=fake;s.sessionId='other';s.runId='other';
    expect((await run.run()).status).toBe('reviewed');expect(original).toHaveBeenCalledTimes(2);
    expect(fake).not.toHaveBeenCalled();expect(count.mock.calls[0][1].sessionId).toBe('session-a');
    // The trusted lease remains on the original root; registry execution is
    // deliberately scoped to its private child ID, never to the parent or replacement.
    const childId=run.views()[0].id;
    expect(childId).not.toBe('run-a');expect(childId).not.toBe('other');
    expect(original.mock.calls.map(([r,l])=>[r.id,l.runId,l.sessionId])).toEqual([
      [childId,'run-a','session-a'],[childId,'run-a','session-a'],
    ]);
    expect(count.mock.calls[0][1].runId).toBe(childId);run.dispose();
  });
  it('late revoked join cannot commit even when the owner is restored (observed ABA)',async()=>{
    const s=base(),run=runFor(s,json([first]));
    s.reviewJoin.mockImplementationOnce(async (_r,l)=>{s.invalidate();return ok(l,true);});
    expect((await run.run()).status).toBe('retired');expect(run.views()).toEqual([]);run.dispose();
  });
  it('a stale owner observed by views permanently retires, even before start',async()=>{
    const s=base(),run=runFor(s,json([first]));s.setCurrent(false);
    expect(run.views()).toEqual([]);s.setCurrent(true);
    expect((await run.run()).status).toBe('retired');expect(s.reviewPlan).not.toHaveBeenCalled();run.dispose();
  });
  it.each(['owner','recipient','queue','storage'] as const)('a stale exact %s pin permanently retires',async key=>{
    const s=base(),run=runFor(s,json([first]));s.setPins({...s.pins,[key]:{}});
    expect(run.views()).toEqual([]);s.setPins(s.pins);
    expect((await run.run()).status).toBe('retired');expect(s.reviewPlan).not.toHaveBeenCalled();run.dispose();
  });
  it('recipient ABA notification while waiting for worker approval prevents execution',async()=>{
    const s=base(),count=vi.spyOn(WordCountTool,'execute'),run=runFor(s,json([first]));
    s.approve.mockImplementationOnce(async (_r,l)=>{s.setPins({...s.pins,recipient:{}});s.invalidate();s.setPins(s.pins);return ok(l,true);});
    expect((await run.run()).status).toBe('retired');expect(count).not.toHaveBeenCalled();
    expect(s.reviewJoin).not.toHaveBeenCalled();run.dispose();
  });
  it('reentrant current predicate cannot revive or publish from a nested views read',async()=>{
    const s=base();let run:Run|undefined;s.current=()=>{run?.views();return true;};
    run=runFor(s,json([first]));expect(run.views()).toEqual([]);
    expect((await run.run()).status).toBe('retired');expect(s.reviewPlan).not.toHaveBeenCalled();run.dispose();
  });
  it('completed ephemeral rows cannot reappear after stale owner observed or subscription invalidation',async()=>{
    const s=base(),run=runFor(s,json([first]));expect((await run.run()).status).toBe('reviewed');
    expect(run.views()).toHaveLength(1);s.setCurrent(false);expect(run.views()).toEqual([]);
    s.setCurrent(true);expect(run.views()).toEqual([]);run.dispose();
  });
  it('reviewed join receipt is opaque, one-shot and exact current at late handoff',async()=>{
    const s=base(),run=runFor(s,json([first])),r=await run.run();
    expect(r.status).toBe('reviewed');if(r.status!=='reviewed')throw new Error('Missing join');
    expect(run.takeReviewed({...r.receipt},s.pins)).toBeNull();
    expect(run.takeReviewed(r.receipt,{...s.pins,queue:{}})).toBeNull();
    expect(run.takeReviewed(r.receipt,s.pins)).toHaveLength(1);
    expect(run.takeReviewed(r.receipt,s.pins)).toBeNull();run.dispose();
  });
  it('reviewed join retires during post-final source ABA, no late publication receipt',async()=>{
    const s=base(),run=runFor(s,json([first])),r=await run.run();
    expect(r.status).toBe('reviewed');if(r.status!=='reviewed')throw new Error('Missing join');
    s.invalidate();expect(run.takeReviewed(r.receipt,s.pins)).toBeNull();run.dispose();
  });
  it('same recipient across a different root/loopback alias is blocked while generation is held',async()=>{
    const s=base(),run=runFor(s,json([first]));let release=()=>{};let entered=()=>{};
    const dispatched=new Promise<void>(resolve=>{entered=resolve;});
    s.ask.mockImplementationOnce((r,l)=>new Promise(resolve=>{
      release=()=>resolve(ok(l,JSON.stringify({kind:'use',tool:r.assignment.tool,text:r.assignment.literal})));entered();
    }));
    const active=run.run();await dispatched;
    const t=base();t.endpoint=s.endpoint.replace('127.0.0.1','localhost');
    const other=runFor(t,json([first]));expect((await other.run()).status).toBe('recipient-blocked');
    expect(t.ask).not.toHaveBeenCalled();expect(t.reviewPlan).not.toHaveBeenCalled();other.dispose();
    release();expect((await active).status).toBe('reviewed');run.dispose();
    const resumed=runFor(t,json([first]));expect((await resumed.run()).status).toBe('reviewed');resumed.dispose();
  });
  it('unknown generation permanently quarantines exact recipient despite changed root, model pin or host alias',async()=>{
    const s=base();s.ask.mockImplementationOnce(async(_r,l)=>end(l,'unknown'));
    const run=runFor(s,json([first]));expect((await run.run()).status).toBe('uncertain');run.dispose();
    const t=base();t.endpoint=s.endpoint.replace('127.0.0.1','[::1]');
    const other=runFor(t,json([first]));expect((await other.run()).status).toBe('recipient-blocked');
    expect(t.ask).not.toHaveBeenCalled();expect(t.reviewPlan).not.toHaveBeenCalled();other.dispose();
    const distinct=base(),safe=runFor(distinct,json([first]));
    expect((await safe.run()).status).toBe('reviewed');safe.dispose();
  });
  it('late timeout response cannot clear quarantine for a fresh root',async()=>{
    vi.useFakeTimers();const s=base(),run=runFor(s,json([first]));let release=()=>{};
    s.ask.mockImplementationOnce((r,l)=>new Promise(resolve=>{release=()=>resolve(ok(l,JSON.stringify({kind:'use',tool:r.assignment.tool,text:r.assignment.literal})));}));
    const result=run.run();await vi.advanceTimersByTimeAsync(60_100);
    expect((await result).status).toBe('uncertain');release();await Promise.resolve();await Promise.resolve();run.dispose();
    const t=base();t.endpoint=s.endpoint;const fresh=runFor(t,json([first]));
    expect((await fresh.run()).status).toBe('recipient-blocked');expect(t.ask).not.toHaveBeenCalled();fresh.dispose();
  });
  it('refused plan never creates member conversations or tool calls',async()=>{
    const s=base();s.reviewPlan.mockImplementationOnce(async (_p,l)=>ok(l,false));
    const run=runFor(s,json());expect((await run.run()).status).toBe('denied');
    expect(s.ask).not.toHaveBeenCalled();expect(s.approve).not.toHaveBeenCalled();expect(s.reviewJoin).not.toHaveBeenCalled();run.dispose();
  });
  it('refused join cannot publish typed outputs',async()=>{
    const s=base();s.reviewJoin.mockImplementationOnce(async (_r,l)=>ok(l,false));
    const run=runFor(s,json());expect((await run.run()).status).toBe('withheld');run.dispose();
  });
});
describe('isolated recipient inference broker',()=>{
  it('rejects noncanonical or nonloopback endpoints',()=>{
    for(const endpoint of ['', 'https://example.org','http://localhost:9900/','http://a@localhost:9900',
      'http://localhost:9900/api/chat',' http://localhost:9900'])expect(()=>canonicalTeamEndpoint(endpoint)).toThrow();
  });
  it('exact ticket permits one acknowledged release, never copied or stale holder',()=>{
    const endpoint='http://127.0.0.1:'+ ++port,alias=endpoint.replace('127.0.0.1','localhost');
    const a=reserveLocalInference(endpoint)!;expect(a).not.toBeNull();expect(reserveLocalInference(alias)).toBeNull();
    expect(acknowledgeInferenceTermination({...a})).toBe(false);expect(localInferenceAvailable(alias)).toBe(false);
    expect(acknowledgeInferenceTermination(a)).toBe(true);const b=reserveLocalInference(alias)!;
    expect(acknowledgeInferenceTermination(a)).toBe(false);expect(quarantineLocalInference(a)).toBe(false);
    expect(acknowledgeInferenceTermination(b)).toBe(true);
  });
  it('quarantined recipient cannot be released by late callback or alternate loopback alias',()=>{
    const endpoint='http://localhost:'+ ++port,t=reserveLocalInference(endpoint)!;
    expect(quarantineLocalInference(t)).toBe(true);expect(acknowledgeInferenceTermination(t)).toBe(false);
    expect(reserveLocalInference(endpoint.replace('localhost','[::1]'))).toBeNull();
    expect(localInferenceAvailable(endpoint.replace('localhost','127.0.0.1'))).toBe(false);
  });
});
describe('assigned worker adapter request boundaries (synthetic transport only)',()=>{
  function inspect(s:ReturnType<typeof base>,r:Request,l:Lease,member=l.member,pins=s.pins){
    return inspectTeamWorkerRequest(r,l,s.sessionId,s.runId,member,pins,s.endpoint);
  }
  function claim(s:ReturnType<typeof base>,r:Request|undefined,l:Lease,effect:Parameters<typeof claimTeamPhaseEffect>[7]){
    return claimTeamPhaseEffect(l,s.sessionId,s.runId,l.kind,l.member,s.pins,s.endpoint,effect,r);
  }
  it('builds private child-only model messages and uses distinct actual tool contexts',async()=>{
    const s=base(),count=vi.spyOn(WordCountTool,'execute'),slug=vi.spyOn(SlugifyTool,'execute');
    const seen:{id:string;phase:string;data:unknown;serialized:string}[]=[];
    s.ask.mockImplementation(async(r,l)=>{
      const preview=inspect(s,r,l);
      if(preview?.kind!=='model')throw new Error('Missing exact worker message preview.');
      expect(preview.childId).toBe(r.id);expect(preview.phase).toBe(r.phase);
      expect(Object.isFrozen(preview)).toBe(true);expect(Object.isFrozen(preview.messages)).toBe(true);
      expect(preview.messages.every(Object.isFrozen)).toBe(true);
      expect(preview.messages.map(m=>m.role)).toEqual(['system','user']);
      const serialized=JSON.stringify(preview.messages);
      expect(serialized).not.toContain(s.sessionId);expect(serialized).not.toContain(s.runId);
      expect(serialized).not.toContain(s.endpoint);expect(serialized).not.toContain(r.id);
      const expectedSibling=r.assignment.tool===first.tools[0]?second.literalText:first.literalText;
      expect(serialized).not.toContain(expectedSibling);
      seen.push({id:r.id,phase:r.phase,data:JSON.parse(preview.messages[1].content),serialized});
      return ok(l,JSON.stringify(r.phase==='answer'?{answer:r.observation}:{kind:'use',tool:r.assignment.tool,text:r.assignment.literal}));
    });
    const run=runFor(s,json()),rows=reviewed(run,await run.run(),s.pins);
    expect(seen.map(q=>[q.id,q.phase,q.data])).toEqual([
      [rows[0].id,'propose',{title:first.title,task:first.task,tool:first.tools[0],literalText:first.literalText}],
      [rows[0].id,'answer',{title:first.title,task:first.task,tool:first.tools[0],literalText:first.literalText,observation:2}],
      [rows[1].id,'propose',{title:second.title,task:second.task,tool:second.tools[0],literalText:second.literalText}],
      [rows[1].id,'answer',{title:second.title,task:second.task,tool:second.tools[0],literalText:second.literalText,observation:'sun-sea'}],
    ]);
    expect(rows[0].id).not.toBe(rows[1].id);
    expect(count).toHaveBeenCalledTimes(1);expect(slug).toHaveBeenCalledTimes(1);
    for(const [call,row] of [[count.mock.calls[0],rows[0]],[slug.mock.calls[0],rows[1]]] as const){
      const context=call[1];
      expect(context.sessionId).toBe(s.sessionId);expect(context.runId).toBe(row.id);
      expect(context.runId).not.toBe(s.runId);expect(context.workingDirectory).toBe('');
      expect(context.attachmentTaskId).toBeUndefined();expect(context.memoryNoteTaskId).toBeUndefined();
      expect(context.workspaceDestination).toBeUndefined();expect(context.attachmentDestination).toBeUndefined();
      expect(context.blackboard).toBeUndefined();
    }
    run.dispose();
  });
  it('cannot replace the exact assigned request with copied, mutated or omitted generation data',async()=>{
    const s=base();
    s.ask.mockImplementationOnce(async(r,l)=>{
      expect(inspect(s,{...r},l)).toBeNull();
      expect(inspect(s,{...r,assignment:{...r.assignment,literal:'different'}},l)).toBeNull();
      expect(inspect(s,r,{...l})).toBeNull();expect(inspect(s,r,l,{} as NonNullable<Lease['member']>)).toBeNull();
      expect(inspect(s,r,l,l.member,{...s.pins,queue:{}})).toBeNull();
      expect(claim(s,undefined,l,'catalog')).toBe(false);
      expect(claim(s,{...r},l,'catalog')).toBe(false);
      const preview=inspect(s,r,l);expect(preview?.kind).toBe('model');
      // Reading the preview alone consumed neither effect.
      expect(claim(s,r,l,'generation')).toBe(false);
      expect(claim(s,r,l,'catalog')).toBe(true);
      expect(claim(s,{...r},l,'generation')).toBe(false);
      expect(claim(s,r,l,'generation')).toBe(true);
      expect(claim(s,r,l,'generation')).toBe(false);
      return ok(l,JSON.stringify({kind:'use',tool:r.assignment.tool,text:r.assignment.literal}));
    });
    const run=runFor(s,json([first]),'propose');
    expect(reviewed(run,await run.run(),s.pins)[0].output).toBe(2);run.dispose();
  });
  it('approval view is the precomputed immutable utility input and a separate phase from the proposal',async()=>{
    const s=base(),count=vi.spyOn(WordCountTool,'execute'),slug=vi.spyOn(SlugifyTool,'execute');
    let firstProposal:Request|undefined;
    s.ask.mockImplementation(async(r,l)=>{
      if(r.assignment.tool===first.tools[0]&&r.phase==='propose')firstProposal=r;
      return ok(l,JSON.stringify(r.phase==='answer'?{answer:r.observation}:{kind:'use',tool:r.assignment.tool,text:r.assignment.literal}));
    });
    s.approve.mockImplementation(async(r,l)=>{
      expect(inspect(s,r,l)).toEqual({kind:'approval',childId:r.id,title:r.assignment.title,
        tool:r.assignment.tool,inputJson:JSON.stringify({text:r.assignment.literal},null,2)});
      expect(count).not.toHaveBeenCalled();expect(slug).not.toHaveBeenCalled();
      expect(r).not.toBe(firstProposal);
      expect(inspect(s,firstProposal!,l)).toBeNull();expect(claim(s,firstProposal,l,'review')).toBe(false);
      expect(claim(s,{...r},l,'review')).toBe(false);
      expect(claim(s,r,l,'decision')).toBe(false);
      expect(claim(s,r,l,'review')).toBe(true);
      expect(claim(s,{...r},l,'decision')).toBe(false);
      expect(claim(s,r,l,'decision')).toBe(true);
      return ok(l,r.assignment.tool===second.tools[0]);
    });
    const run=runFor(s,json(),'approval'),rows=reviewed(run,await run.run(),s.pins);
    expect(rows.map(row=>row.phase)).toEqual(['denied','complete']);
    expect(count).not.toHaveBeenCalled();expect(slug).toHaveBeenCalledTimes(1);
    expect(slug.mock.calls[0][0]).toEqual({text:second.literalText});run.dispose();
  });
  it('a prior proposal cannot authorize a same-child answer or be inspected after phase retirement',async()=>{
    const s=base();let previous:Readonly<{r:Request;l:Lease}>|undefined;
    s.ask.mockImplementation(async(r,l)=>{
      if(r.phase==='propose'){
        previous={r,l};expect(inspect(s,r,l)?.kind).toBe('model');
      }else{
        expect(inspect(s,previous!.r,previous!.l)).toBeNull();expect(inspect(s,previous!.r,l)).toBeNull();
        expect(claim(s,previous!.r,l,'catalog')).toBe(false);
        expect(claim(s,previous!.r,l,'generation')).toBe(false);
        expect(inspect(s,r,l)?.kind).toBe('model');
        expect(claim(s,r,l,'catalog')).toBe(true);expect(claim(s,r,l,'generation')).toBe(true);
      }
      return ok(l,JSON.stringify(r.phase==='answer'?{answer:r.observation}:{kind:'use',tool:r.assignment.tool,text:r.assignment.literal}));
    });
    const run=runFor(s,json([first]),'answer');
    expect(reviewed(run,await run.run(),s.pins)[0].output).toBe(2);run.dispose();
  });
  it('a revoked current owner during final preview check emits no worker payload or late permission',async()=>{
    const s=base(),count=vi.spyOn(WordCountTool,'execute'),original=s.current;
    let checking=0;
    s.current=p=>{
      const good=original(p);
      if(checking&&++checking===4)s.invalidate();
      return good;
    };
    s.ask.mockImplementationOnce(async(r,l)=>{
      checking=1;
      // isTeamPhaseCurrent checks owner twice on both sides of projection.
      // Retire during the third callback (first final-side check). The
      // initial two checks have already allowed the pure projection.
      expect(inspect(s,r,l)).toBeNull();
      expect(claim(s,r,l,'catalog')).toBe(false);return end(l);
    });
    const run=runFor(s,json(),'propose');
    expect((await run.run()).status).toBe('retired');expect(count).not.toHaveBeenCalled();
    expect(s.approve).not.toHaveBeenCalled();expect(s.ask).toHaveBeenCalledTimes(1);
    expect(s.reviewJoin).not.toHaveBeenCalled();run.dispose();
  });
  it('model-only child preview advertises no tool or prior observation',async()=>{
    const s=base();
    s.ask.mockImplementationOnce(async(r,l)=>{
      const preview=inspect(s,r,l);if(preview?.kind!=='model')throw new Error('Missing model-only preview.');
      expect(preview.messages[0].content).toContain('No tools are available');
      expect(JSON.parse(preview.messages[1].content)).toEqual({title:first.title,task:first.task,tool:null,literalText:null});
      return ok(l,'{"kind":"answer","answer":"Hello"}');
    });
    const run=runFor(s,json([{...first,tools:[],literalText:null}],'solo'));
    expect(reviewed(run,await run.run(),s.pins)[0].source).toBe('model-only');
    expect(s.approve).not.toHaveBeenCalled();run.dispose();
  });
});

describe('live task status subscription (renderer kernel, synthetic model)',()=>{
  it('observes the actual worker phase and child-only stop request without inventing provider termination',async()=>{
    const s=base(),started=Promise.withResolvers<void>(),done=Promise.withResolvers<PhaseDone<string>>();
    let job:Lease|undefined;const seen:string[]=[];
    s.ask.mockImplementationOnce(async(_r,l)=>{job=l;started.resolve();return done.promise;});
    const run=runFor(s,json([first]));const cancel=run.subscribe(()=>{seen.push(...run.views().map(v=>v.phase));});
    try{
      const pending=run.run();await started.promise;await Promise.resolve();
      const row=run.views()[0];expect(row.phase).toBe('asking');expect(seen).toContain('asking');
      run.stopChild(row.member);await Promise.resolve();
      expect(run.views()[0].phase).toBe('stopped');expect(seen).toContain('stopped');expect(job!.signal.aborted).toBe(true);
      // Actual transport has still not acknowledged termination; do not let
      // the view or Stop signal stand in for that missing observation.
      expect(s.reviewJoin).not.toHaveBeenCalled();
      done.resolve(end(job!));const result=await pending;expect(result.status).toBe('reviewed');
      expect(s.approve).not.toHaveBeenCalled();expect(s.ask).toHaveBeenCalledTimes(1);
    }finally{cancel();run.dispose();}
  });
});
