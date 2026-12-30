import {afterEach,describe,it,expect,vi} from 'vitest';
import {prepareHeldIndependentUtility,inspectHeldIndependentWorker} from '../../src/agent-core/genuineTeamDefaultRoute';
import {createTeamRun,claimTeamPhaseEffect} from '../../src/agent-core/genuineTeamRuntime';
import type {PhaseDone,TeamOwnerPins,TeamUtilityOutcome} from '../../src/agent-core/genuineTeamRuntime';
import {beginOwnedRunStop,captureOwnedRunLifetime,ownedRunLifetimeCurrent,subscribeOwnedRunRetirement,
  requestOwnedRunStop,finishOwnedRunStop,bindOwnedRunnerController} from '../../src/agent-core/ownedRunStop';
import {prepareAssignedUtilityPermission,assignedUtilityRequestCurrent,captureAssignedUtilityAllow,
  beginAssignedUtilityRequest,consumeAssignedUtilityAllow,subscribeAssignedUtilityRetirement,ownsAssignedUtilityStopSignal} from '../../src/agent-core/assignedUtilityApproval';
import type {AssignedUtilityPermissionRequest,AssignedUtilityControls,AssignedUtilityAllowCapture} from '../../src/agent-core/assignedUtilityApproval';
import {WordCountTool,SlugifyTool} from '../../src/tools/utilities';
import type {Tool} from '../../src/agent-core/types';

type Scope=Parameters<typeof createTeamRun>[0];
type Lease=Parameters<Scope['ask']>[1];
type Request=Parameters<Scope['ask']>[0];
type Source=Parameters<typeof prepareAssignedUtilityPermission>[0];
const offered:readonly Tool[]=[WordCountTool,SlugifyTool];
const lookup=(name:string)=>offered.find(t=>t.name===name);
const ok=<T>(l:Lease,value:T):PhaseDone<T>=>({receipt:l.receipt,kind:'ok',value});
const end=(l:Lease):PhaseDone<never>=>({receipt:l.receipt,kind:'ended'});
let port=28000;
function fixture(approval:(source:Source)=>Promise<PhaseDone<TeamUtilityOutcome>>){
  // This is the actual existing renderer owner record, but NOT an actual
  // native RunGate, ED4 transport, installed provider or UI event.
  const root={sessionId:'session-held-root',runId:'run-held-root-'+port};
  beginOwnedRunStop(root);const lifetime=captureOwnedRunLifetime(root)!;
  const controller=new AbortController(),runner=bindOwnedRunnerController(lifetime,root,controller)!;
  if(!runner)throw Error('Missing exact test renderer controller');
  const result=prepareHeldIndependentUtility({payload:'/review Use Utility.wordCount with arguments: {"text":"red fox"}',
    source:'direct',historyIsolated:false,attachmentBound:false,noteBound:false,privateFileBound:false,
    readWorkspaceSelected:false,outputFolderSelected:false,
    local:{provider:'ollama',model:'qwen2.5:1.5b',endpoint:'http://127.0.0.1:'+ ++port},candidateCount:1},offered,lookup);
  if(result.kind!=='held-candidate')throw new Error('Missing held source candidate.');
  const candidate=result.candidate,endpoint=candidate.recipient.endpoint,pins:TeamOwnerPins={owner:{},recipient:candidate.recipient,queue:{},storage:{}};
  const claim=(l:Lease,kind:Parameters<typeof claimTeamPhaseEffect>[7],r?:Request)=>
    claimTeamPhaseEffect(l,root.sessionId,root.runId,l.kind,l.member,pins,endpoint,kind,r);
  const reviewPlan=vi.fn(async(_p:Parameters<Scope['reviewPlan']>[0],l:Lease)=>{
    if(!claim(l,'review')||!claim(l,'decision'))throw new Error('Synthetic plan boundary.');
    return ok(l,true);
  });
  const reviewJoin=vi.fn(async(_r:Parameters<Scope['reviewJoin']>[0],l:Lease)=>{
    if(!claim(l,'review')||!claim(l,'decision'))throw new Error('Synthetic join boundary.');
    return ok(l,true);
  });
  const ask=vi.fn(async(r:Request,l:Lease)=>{
    const p=inspectHeldIndependentWorker(candidate,r,l,root.sessionId,root.runId,l.member,pins,endpoint,offered,lookup);
    if(p?.kind!=='model-preview'||!claim(l,'catalog',r)||!claim(l,'generation',r))throw new Error('Synthetic proposal boundary.');
    return ok(l,JSON.stringify({kind:'use',tool:r.assignment.tool,text:r.assignment.literal}));
  });
  const approve=vi.fn(async(r:Request,l:Lease)=>{
    if(!l.member)throw new Error('Missing exact child member.');
    return approval({candidate,request:r,lease:l,root,rootSignal:controller.signal,lifetime,runner,member:l.member,pins,endpoint,
      offered:()=>offered,lookup});
  });
  const scope:Scope={...root,endpoint,pins,signal:controller.signal,
    current:p=>ownedRunLifetimeCurrent(lifetime,root)&&p.owner===pins.owner&&p.recipient===pins.recipient&&p.queue===pins.queue&&p.storage===pins.storage,
    subscribeRetire:(_p,cb)=>subscribeOwnedRunRetirement(lifetime,cb),
    reviewPlan,ask,executeUtility:approve,reviewJoin};
  const run=createTeamRun(scope,candidate.rawPlan);
  return {run,scope,root,controller,lifetime,ask,approve,reviewJoin,dispose(){run.dispose();finishOwnedRunStop(root);}};
}

afterEach(()=>vi.restoreAllMocks());

describe('held one-use approval identity (synthetic model, no permission dialog)',()=>{
  it('only one request from the real child lease enters the exact category and signal',async()=>{
    const cases:unknown[]=[];
    const f=fixture(async s=>{
      cases.push(prepareAssignedUtilityPermission({...s,lease:{...s.lease}}));
      cases.push(prepareAssignedUtilityPermission({...s,member:{...s.member}}));
      cases.push(prepareAssignedUtilityPermission({...s,rootSignal:new AbortController().signal}));
      const p=prepareAssignedUtilityPermission(s);
      if(!p)throw new Error('expected actual held child');
      cases.push(prepareAssignedUtilityPermission(s),Object.isFrozen(p),Object.isFrozen(p.preview));
      const begin=(category:string,signal:AbortSignal,preview:unknown)=>beginAssignedUtilityRequest(p.toolName,category,p.actionDescription,signal,true,preview);
      cases.push(begin('system:access',p.signal,p.preview),begin(p.category,s.rootSignal,p.preview),begin(p.category,p.signal,{...p.preview}));
      cases.push(begin(p.category,p.signal,p.preview)===p,begin(p.category,p.signal,p.preview));
      cases.push(assignedUtilityRequestCurrent(p),ownsAssignedUtilityStopSignal(p.signal,s.root,s.rootSignal));
      cases.push(consumeAssignedUtilityAllow(p),captureAssignedUtilityAllow(p,new Event('click'),{} as AssignedUtilityControls,()=>true));
      return end(s.lease);
    });
    try{
      const result=await f.run.run();expect(result.status).toBe('reviewed');
      expect(cases).toEqual([null,null,null,null,true,true,null,null,null,true,null,true,true,false,null]);
      expect(f.ask).toHaveBeenCalledTimes(1);
    }finally{f.dispose();}
  });
  it('renderer stop retires a pending child once without asserting native termination or running a second model call',async()=>{
    const cases:unknown[]=[],callback=vi.fn();let submitted:AssignedUtilityPermissionRequest|undefined;
    const f=fixture(async s=>{
      const p=prepareAssignedUtilityPermission(s);if(!p)throw new Error('expected actual held child');submitted=p;
      cases.push(beginAssignedUtilityRequest(p.toolName,p.category,p.actionDescription,p.signal,true,p.preview)===p);
      const stopListening=subscribeAssignedUtilityRetirement(p,callback);
      requestOwnedRunStop(s.root);
      cases.push(assignedUtilityRequestCurrent(p),ownsAssignedUtilityStopSignal(p.signal,s.root,s.rootSignal),consumeAssignedUtilityAllow(p));
      stopListening();return end(s.lease);
    });
    try{
      const result=await f.run.run();expect(result.status).toBe('retired');
      expect(submitted).toBeDefined();expect(cases).toEqual([true,false,false,false]);expect(callback).toHaveBeenCalledTimes(1);
      expect(f.ask).toHaveBeenCalledTimes(1);expect(f.reviewJoin).not.toHaveBeenCalled();
    }finally{f.dispose();}
  });
});
