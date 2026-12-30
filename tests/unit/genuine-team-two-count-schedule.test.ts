import {describe,it,expect,vi} from 'vitest';
import {testObservation} from './fixtures/team-observation';
import {createHeldTwoWordCountRun,claimTeamPhaseEffect,inspectTeamWorkerRequest,inspectHeldPairReview,inspectHeldPairWorker,isTeamPhaseCurrent,
  type TeamWorkerLease as Lease,type TeamWorkerRequest as Request,type PhaseDone} from '../../src/agent-core/genuineTeamRuntime';
import {localInferenceAvailable} from '../../src/agent-core/genuineTeamInferenceGate';
import {WordCountTool} from '../../src/tools/utilities';
vi.mock('../../src/tools/registry',async()=>({verifyAssignedUtilityRegistryObservation:(await import('./fixtures/team-observation')).verifyTestObservation}));
// Synthetic kernel only: model settlements, review actions and receipt issuer
// are test substitutes. The fixed JS word-count wrapper itself is real.
// There are no network calls, native grants, desktop clicks or review UI here.
function gate<T=void>(){let resolve!:(value:T)=>void;const promise=new Promise<T>(r=>{resolve=r;});return {promise,resolve};}
function until<T>(p:Promise<T>,signal:AbortSignal):Promise<T|'aborted'>{
  if(signal.aborted)return Promise.resolve('aborted');
  return new Promise(resolve=>{const stop=()=>finish('aborted');const finish=(x:T|'aborted')=>{signal.removeEventListener('abort',stop);resolve(x);};
    signal.addEventListener('abort',stop,{once:true});void p.then(finish);});
}
const A='red fox',B='blue heron takes flight';
const done=<T>(l:Lease,value:T):PhaseDone<T>=>({receipt:l.receipt,kind:'ok',value});
const end=(l:Lease):PhaseDone<never>=>({receipt:l.receipt,kind:'ended'});
type Scope=Parameters<typeof createHeldTwoWordCountRun>[0];let port=24000;
function fixture(options:{badProposal?:boolean;swapReceipt?:boolean;unconfirmedA?:boolean;externalTerminalB?:boolean;checkPairViews?:boolean}={}){
  const root=new AbortController(),pins={owner:{},recipient:{},storage:{},queue:{}};
  const id='two-counts',rid='local-test',endpoint='http://127.0.0.1:'+ ++port;
  const aApproval=gate<Lease>(),bProposal=gate<Lease>(),bApproval=gate<Lease>();
  const aDecision=gate<boolean>(),bDecision=gate<boolean>(),bReply=gate<'known'|'unknown'>();
  const calls:string[]=[],tools:string[]=[],prompts:string[]=[];
  let slots=0,peak=0,reviews=0,reviewPeak=0,joins=0,firstReceipt:object|undefined;
  const claim=(l:Lease,e:Parameters<typeof claimTeamPhaseEffect>[7],r?:Request)=>claimTeamPhaseEffect(l,id,rid,l.kind,l.member,pins,endpoint,e,r);
  let planPhase:{p:unknown;l:Lease}|undefined,joinView:ReturnType<typeof inspectHeldPairReview>|undefined;
  const scope:Scope={sessionId:id,runId:rid,endpoint,signal:root.signal,pins,current:()=>!root.signal.aborted,
    subscribeRetire:(_p,cb)=>{root.signal.addEventListener('abort',cb);return ()=>root.signal.removeEventListener('abort',cb);},
    reviewPlan:async(p,l)=>{
      if(options.checkPairViews){
        const data=inspectHeldPairReview(run,'plan',p,l,id,rid,pins,endpoint);
        expect(data?.kind==='plan'&&data.children.map(c=>[c.slot,c.text])).toEqual([['A',A],['B',B]]);
        expect(Object.isFrozen(data?.children[0])).toBe(true);
        expect(inspectHeldPairReview({...run},'plan',p,l,id,rid,pins,endpoint)).toBeNull();
        expect(inspectHeldPairReview(run,'plan',{...p},l,id,rid,pins,endpoint)).toBeNull();
        expect(inspectHeldPairReview(run,'plan',p,{...l},id,rid,pins,endpoint)).toBeNull();
        expect(inspectHeldPairReview(run,'plan',p,l,id,rid,{...pins,owner:{}},endpoint)).toBeNull();
        const other=createHeldTwoWordCountRun(scope,A,B);expect(inspectHeldPairReview(other,'plan',p,l,id,rid,pins,endpoint)).toBeNull();other.dispose();
        planPhase={p,l};
      }
      expect(p.assignments.map(a=>a.literal)).toEqual([A,B]);expect(claim(l,'review')&&claim(l,'decision')).toBe(true);return done(l,true);},
    reviewJoin:async(rows,l)=>{joins++;
      if(options.checkPairViews){
        joinView=inspectHeldPairReview(run,'join',rows,l,id,rid,pins,endpoint);
        expect(inspectHeldPairReview(run,'join',[...rows],l,id,rid,pins,endpoint)).toBeNull();
        expect(JSON.stringify(joinView)).not.toContain(A);expect(JSON.stringify(joinView)).not.toContain(B);
      }
      expect(claim(l,'review')&&claim(l,'decision')).toBe(true);return done(l,true);},
    ask:async(r,l)=>{
      const first=r.assignment.literal===A,name=first?'A':'B';
      const preview=inspectTeamWorkerRequest(r,l,id,rid,l.member,pins,endpoint);
      if(preview?.kind!=='model'||!claim(l,'catalog',r)||!claim(l,'generation',r))throw Error('Missing synthetic exact phase.');
      // No sibling literal or observation is copied into another model's request.
      if(options.checkPairViews){
        const v=inspectHeldPairWorker(run,r,l,id,rid,l.member,pins,endpoint);
        expect(v?.slot).toBe(name);expect(v?.preview).toEqual(preview);
        expect(inspectHeldPairWorker(run,{...r},l,id,rid,l.member,pins,endpoint)).toBeNull();
        expect(inspectHeldPairWorker({...run},r,l,id,rid,l.member,pins,endpoint)).toBeNull();
        expect(inspectHeldPairWorker(run,r,l,id,rid,{} as NonNullable<Lease['member']>,pins,endpoint)).toBeNull();
        expect(planPhase&&inspectHeldPairReview(run,'plan',planPhase.p,planPhase.l,id,rid,pins,endpoint)).toBeNull();
      }
      const content=JSON.stringify(preview.messages);expect(content).not.toContain(first?B:A);prompts.push(content);
      if(r.phase==='answer')expect(preview.responseFormat.properties).toEqual({answer:{type:'number'}});
      calls.push(name+':'+r.phase);slots++;peak=Math.max(peak,slots);
      try{
        if(!first&&r.phase==='propose'){
          bProposal.resolve(l);const rep=await (options.externalTerminalB?bReply.promise:until(bReply.promise,l.signal));
          if(rep==='aborted')return end(l);if(rep==='unknown')return {receipt:l.receipt,kind:'unknown'};
        }
        if(l.signal.aborted)return end(l);
        return done(l,JSON.stringify(r.phase==='answer'?{answer:r.observation}:
          {kind:'use',tool:'Utility.wordCount',text:!first&&options.badProposal?A:r.assignment.literal}));
      }finally{slots--;}
    },
    executeUtility:async(r,l)=>{
      const first=r.assignment.literal===A,name=first?'A':'B';
      if(!claim(l,'review',r))throw Error('Missing synthetic exact review.');
      reviews++;reviewPeak=Math.max(reviewPeak,reviews);(first?aApproval:bApproval).resolve(l);
      try{
        const yes=await until((first?aDecision:bDecision).promise,l.signal);
        if(yes==='aborted')return end(l);
        if(first&&options.unconfirmedA)return {receipt:l.receipt,kind:'unknown'};
        if(!claim(l,'decision',r))throw Error('Missing exact decision.');
        if(!yes)return done(l,{kind:'not-granted'});
        if(!claim(l,'execute',r))throw Error('Missing exact execute scope.');
        tools.push(name);
        const result=await WordCountTool.execute({text:r.assignment.literal},{sessionId:id,runId:r.id,workingDirectory:'',signal:l.signal,onProgress:()=>{}});
        const receipt=testObservation(l,r,pins,result);
        if(first)firstReceipt=receipt;
        return done(l,{kind:'observed',receipt:!first&&options.swapReceipt?firstReceipt!:receipt});
      }finally{reviews--;}
    },
  };
  const run=createHeldTwoWordCountRun(scope,A,B);
  const waitForView=(name:string,phase:string)=>new Promise<void>(resolve=>{
    const ready=()=>run.views().some(v=>v.title.endsWith(' '+name)&&v.phase===phase);
    if(ready())return resolve();
    const off=run.subscribe(()=>{if(ready()){off();resolve();}});
  });
  return {run,scope,id,rid,root,endpoint,pins,tools,calls,prompts,aApproval,bProposal,bApproval,aDecision,bDecision,bReply,waitForView,
    joinView:()=>joinView,metrics:()=>({peak,reviewPeak,joins}),consume:(out:Awaited<ReturnType<typeof run.run>>)=>out.status==='reviewed'?run.takeReviewed(out.receipt,pins):null};
}
describe('held two-count independent phases (test adapters, not desktop/native proof)',()=>{
  it('B proposes while A still waits, B review stays queued, each distinct actual wrapper result funds only its own final',async()=>{
    const f=fixture(),finished=f.run.run();const a=await f.aApproval.promise,b=await f.bProposal.promise;
    expect(a.member).not.toBe(b.member);expect(f.tools).toEqual([]);
    expect(isTeamPhaseCurrent(a,f.id,f.rid,'approval',a.member,f.pins,f.endpoint)).toBe(true);
    expect(isTeamPhaseCurrent(a,f.id,f.rid,'approval',b.member,f.pins,f.endpoint)).toBe(false);
    expect(isTeamPhaseCurrent(b,f.id,f.rid,'propose',b.member,f.pins,f.endpoint)).toBe(true);
    f.bReply.resolve('known');await f.waitForView('B','review-queued');
    expect(f.calls).toEqual(['A:propose','B:propose']);expect(f.tools).toEqual([]);
    f.aDecision.resolve(true);const bReview=await f.bApproval.promise;expect(bReview.member).toBe(b.member);
    expect(isTeamPhaseCurrent(a,f.id,f.rid,'approval',a.member,f.pins,f.endpoint)).toBe(false);
    f.bDecision.resolve(true);const out=await finished;
    expect(f.consume(out)?.map(r=>[r.phase,r.source,r.output])).toEqual([['complete','tool-observed',2],['complete','tool-observed',4]]);
    expect(f.calls.sort()).toEqual(['A:answer','A:propose','B:answer','B:propose']);expect(f.tools).toEqual(['A','B']);
    expect(f.metrics()).toEqual({peak:1,reviewPeak:1,joins:1});f.run.dispose();
  });
  it('projects only the exact paired kernel/plan/current member or exact result rows; no copied lease, stale plan or sibling input',async()=>{
    const f=fixture({checkPairViews:true}),finished=f.run.run();await f.aApproval.promise;await f.bProposal.promise;
    f.bReply.resolve('known');f.aDecision.resolve(true);await f.bApproval.promise;f.bDecision.resolve(true);
    expect((await finished).status).toBe('reviewed');const view=f.joinView();
    expect(view?.kind==='join'&&view.children.map(c=>[c.slot,c.result,c.source])).toEqual([['A',2,'tool-observed'],['B',4,'tool-observed']]);
    f.run.dispose();
  });
  it('A can wait for its answer slot without interrupting B or using a second model; Stop removes only that queued A answer',async()=>{
    const f=fixture(),finished=f.run.run(),a=await f.aApproval.promise,b=await f.bProposal.promise;
    f.aDecision.resolve(true);await f.waitForView('A','model-queued');expect(f.tools).toEqual(['A']);
    f.run.stopChild(a.member!);expect(b.signal.aborted).toBe(false);expect(localInferenceAvailable(f.endpoint)).toBe(false);
    f.bReply.resolve('known');await f.bApproval.promise;f.bDecision.resolve(true);
    const rows=f.consume(await finished);expect(rows?.map(r=>[r.phase,r.output])).toEqual([['stopped',undefined],['complete',4]]);
    expect(f.calls).not.toContain('A:answer');expect(f.metrics().peak).toBe(1);f.run.dispose();
  });
  it('stopping B before it reaches the foreground review opens no B approval and runs no B tool',async()=>{
    const f=fixture(),finished=f.run.run();await f.aApproval.promise;const b=await f.bProposal.promise;
    f.bReply.resolve('known');await f.waitForView('B','review-queued');f.run.stopChild(b.member!);f.aDecision.resolve(true);
    const rows=f.consume(await finished);expect(rows?.map(r=>[r.phase,r.output])).toEqual([['complete',2],['stopped',undefined]]);
    expect(f.tools).toEqual(['A']);expect(f.calls).not.toContain('B:answer');f.run.dispose();
  });
  it('known denial is scoped to A, with no A tool, no A answer and no borrowed count',async()=>{
    const f=fixture(),finished=f.run.run();await f.aApproval.promise;await f.bProposal.promise;
    f.aDecision.resolve(false);f.bReply.resolve('known');await f.bApproval.promise;f.bDecision.resolve(true);
    expect(f.consume(await finished)?.map(r=>[r.phase,r.output])).toEqual([['denied',undefined],['complete',4]]);
    expect(f.tools).toEqual(['B']);expect(f.calls).not.toContain('A:answer');f.run.dispose();
  });
  it('an unknown B model settlement retires both, quarantines that recipient and cannot fund A tool or join',async()=>{
    const f=fixture(),finished=f.run.run();const a=await f.aApproval.promise;await f.bProposal.promise;
    f.bReply.resolve('unknown');expect((await finished).status).toBe('uncertain');expect(a.signal.aborted).toBe(true);
    f.aDecision.resolve(true);
    expect(localInferenceAvailable(f.endpoint)).toBe(false);expect(f.tools).toEqual([]);expect(f.metrics().joins).toBe(0);f.run.dispose();
  });
  it('unknown A approval retires B immediately but does not release B, the root, or the occupied recipient before actual adapter settlement',async()=>{
    const f=fixture({unconfirmedA:true,externalTerminalB:true}),finished=f.run.run();let rootDone=false;void finished.then(()=>{rootDone=true;});
    await f.aApproval.promise;const b=await f.bProposal.promise;
    const aborted=new Promise<void>(resolve=>b.signal.addEventListener('abort',()=>resolve(),{once:true}));
    f.aDecision.resolve(true);await aborted;expect(rootDone).toBe(false);expect(localInferenceAvailable(f.endpoint)).toBe(false);
    const second=createHeldTwoWordCountRun(f.scope,'two separate','different inputs');
    expect((await second.run()).status).toBe('recipient-blocked');second.dispose();
    expect(f.tools).toEqual([]);expect(f.metrics().joins).toBe(0);
    f.bReply.resolve('known');expect((await finished).status).toBe('uncertain');expect(localInferenceAvailable(f.endpoint)).toBe(true);f.run.dispose();
  });
  it('rejects a sibling proposal literal and exposes no B approval, answer or fabricated completion',async()=>{
    const f=fixture({badProposal:true}),finished=f.run.run();await f.aApproval.promise;await f.bProposal.promise;
    f.bReply.resolve('known');f.aDecision.resolve(true);const rows=f.consume(await finished);
    expect(rows?.map(r=>[r.phase,r.output])).toEqual([['complete',2],['failed',undefined]]);expect(f.tools).toEqual(['A']);f.run.dispose();
  });
  it('cannot use A’s spent immutable observation in B’s phase, even with both synthetic clicks',async()=>{
    const f=fixture({swapReceipt:true}),finished=f.run.run();await f.aApproval.promise;await f.bProposal.promise;
    f.bReply.resolve('known');f.aDecision.resolve(true);await f.bApproval.promise;f.bDecision.resolve(true);
    expect((await finished).status).toBe('uncertain');expect(f.calls).not.toContain('B:answer');expect(f.metrics().joins).toBe(0);f.run.dispose();
  });
  it('root retirement while both waits are live cancels both; no tool or late visible join',async()=>{
    const f=fixture(),finished=f.run.run();const a=await f.aApproval.promise,b=await f.bProposal.promise;
    f.root.abort();expect(a.signal.aborted&&b.signal.aborted).toBe(true);expect((await finished).status).toBe('retired');
    expect(f.tools).toEqual([]);expect(f.metrics().joins).toBe(0);f.run.dispose();
  });
  // Exhaust the independent foreground decisions against both causal
  // orderings of the first A decision vs the second B model result. These
  // deterministic barriers exercise the real scheduling code, not timeouts,
  // randomized delays or two simultaneous local model processes.
  for(const order of ['a-first','b-first'] as const)for(const a of ['allow','deny','stop'] as const)for(const b of ['allow','deny','stop'] as const){
    it('keeps canonical independent outcomes: '+[order,a,b].join('/'),async()=>{
      const f=fixture(),finished=f.run.run();const al=await f.aApproval.promise;await f.bProposal.promise;
      if(order==='b-first'){f.bReply.resolve('known');await f.waitForView('B','review-queued');}
      if(a==='stop')f.run.stopChild(al.member!);else f.aDecision.resolve(a==='allow');
      if(order==='a-first'){
        await f.waitForView('A',a==='allow'?'model-queued':a==='stop'?'stopped':'denied');
        f.bReply.resolve('known');
      }
      const bl=await f.bApproval.promise;
      if(b==='stop')f.run.stopChild(bl.member!);else f.bDecision.resolve(b==='allow');
      const result=await finished,rows=f.consume(result);const phase=(d:typeof a)=>d==='allow'?'complete':d==='stop'?'stopped':'denied';
      expect(rows?.map(r=>[r.phase,r.output])).toEqual([[phase(a),a==='allow'?2:undefined],[phase(b),b==='allow'?4:undefined]]);
      expect(f.tools).toEqual([...(a==='allow'?['A']:[]),...(b==='allow'?['B']:[])]);
      expect(f.calls.filter(c=>c.endsWith(':answer')).sort()).toEqual([...(a==='allow'?['A:answer']:[]),...(b==='allow'?['B:answer']:[])]);
      expect(f.metrics()).toEqual({peak:1,reviewPeak:1,joins:1});expect(f.consume(result)).toBeNull();f.run.dispose();
    });
  }
  it('only two distinct valid literal counts can be prepared; no custom tools, raw plans, empty text or controls',()=>{
    const f=fixture();for(const [a,b] of [[A,A],['',B],[A,'x\ny'],['x'.repeat(1025),B],[{} as string,B]])
      expect(()=>createHeldTwoWordCountRun(f.scope,a,b)).toThrow();f.run.dispose();
  });
});
