// A read-only worker roster and separate one-use assignment/report reviews
// for a genuinely bound composer root. No workers are inferred from chat.
// This factory is not chosen by default chat while native admission and
// exact provider termination are unavailable.
import type {HeldAssignedRoot,HeldCountPairSource} from './heldAssignedRoot';
import type {createTeamRun,TeamMember,TeamKernelRoot,TeamWorkerRequest,TeamWorkerLease,PhaseDone,HeldPairReviewData} from './genuineTeamRuntime';
import type {Plan} from './genuineTeamContracts';
import type {HeldNativeProposalCorrelation} from './genuineTeamDefaultRoute';
import {reviewClickExposed,sameReviewControls,type ReviewControls,type ReviewView} from './genuineTeamReviewControls';
import type {RunScope} from './runScope';
import type {OwnedRunLifetime,OwnedRunnerController} from './ownedRunStop';

type Adapters=Pick<Parameters<typeof createTeamRun>[0],'ask'|'executeUtility'|'reviewPlan'|'reviewJoin'>;
type Run=ReturnType<typeof createTeamRun>;
export type ReviewedHeldRun=Run&Readonly<{inspectNativeProposalCorrelation:(request:TeamWorkerRequest,lease:TeamWorkerLease)=>HeldNativeProposalCorrelation|null}>;
type Phase=ReturnType<Run['views']>[number]['phase'];
export type AssignedPanelRow=Readonly<{id:string;label:string;status:string;mayRequestStop:boolean}>;
export type AssignedPanelSnapshot=Readonly<{rows:readonly AssignedPanelRow[]}>;
export const emptyAssignedPanel:AssignedPanelSnapshot=Object.freeze({rows:Object.freeze([])});
type Entry={snapshot:AssignedPanelSnapshot;pending?:ReviewView};
type Pending={current:()=>boolean;decide:(permit:boolean,stillExposed?:()=>boolean)=>boolean;
  ended:()=>void;dialog?:HTMLDialogElement;captured?:Readonly<{event:Event;listener:Node;controls:ReviewControls}>};
const pending=new WeakMap<ReviewView,Pending>(),spentEvents=new WeakSet<Event>();
export function assignedReviewSnapshot(sessionId:string|null):ReviewView|null{
  return (sessionId&&entries.get(sessionId)?.pending)||null;
}
export function declineAssignedReview(view:ReviewView):void{pending.get(view)?.decide(false);}
// Pin the real mounted modal once per review; moving or replacing it is a refusal.
export function bindAssignedReviewDialog(view:ReviewView,dialog:HTMLDialogElement):boolean{
  const item=pending.get(view);if(!item)return false;
  if(!(dialog instanceof HTMLDialogElement)||!dialog.isConnected||dialog.ownerDocument!==document||!dialog.open||
    !dialog.matches(':modal')||item.dialog&&item.dialog!==dialog||!item.current()){item.ended();return false;}
  item.dialog=dialog;return true;
}
export function captureAssignedReview(view:ReviewView,c:ReviewControls,event:Event):void{
  const item=pending.get(view);if(!item||item.dialog!==c.dialog)return;
  const listener=event.currentTarget;
  // Browsers may run microtasks between native capture and bubble. Keep
  // this exact witness through dispatch; only a later event can discard an
  // abandoned, no-longer-propagating capture. Its event remains spent.
  if(item.captured&&item.captured.event!==event&&item.captured.event.eventPhase===Event.NONE)delete item.captured;
  if(item.captured||spentEvents.has(event)||!(listener instanceof Node)||!item.current()||
    !reviewClickExposed(view,c,event,listener,'capture'))return;
  spentEvents.add(event);item.captured=Object.freeze({event,listener,controls:Object.freeze({...c})});
}
export function confirmAssignedReview(view:ReviewView,c:ReviewControls,event:Event):boolean{
  const item=pending.get(view),capture=item?.captured;
  if(!item||item.dialog!==c.dialog||!capture||capture.event!==event||!sameReviewControls(capture.controls,c))return false;
  delete item.captured;
  const seen=()=>reviewClickExposed(view,c,event,capture.listener,'bubble');
  return seen()&&item.decide(true,seen);
}
const entries=new Map<string,Entry>();
const listeners=new Set<()=>void>();
const used=new WeakSet<HeldAssignedRoot>();
const stopRequests=new WeakMap<AssignedPanelRow,()=>boolean>();
function publish(){for(const fn of [...listeners])try{fn();}catch{/* view failures do not control work */}}
export function subscribeAssignedPanel(listener:()=>void):()=>void{
  listeners.add(listener);return ()=>{listeners.delete(listener);};
}
export function assignedPanelSnapshot(sessionId:string|null):AssignedPanelSnapshot{
  return (sessionId&&entries.get(sessionId)?.snapshot)||emptyAssignedPanel;
}
// No child ID/string selector, privileges, workspace contents or execution
// commands are accepted. A stale render cannot stop a replacement worker.
export function requestAssignedPanelStop(row:AssignedPanelRow):boolean{
  return stopRequests.get(row)?.()===true;
}
const labels:Readonly<Record<Phase,string>>=Object.freeze({
  planned:'Queued','model-queued':'Waiting for model','review-queued':'Waiting for review slot',asking:'Preparing proposal',approval:'Waiting for approval',executing:'Running approved utility',
  observed:'Checking result',complete:'Result received',denied:'Permission denied',stopped:'Stop requested',failed:'Failed',
});
const terminal=(phase:Phase)=>phase==='complete'||phase==='denied'||phase==='stopped'||phase==='failed';

// Only exact local assembly closures call this helper. No unbound UI setter,
// data-to-permission constructor or externally supplied decision is exposed.
function requestReviewView(entry:Entry,view:ReviewView,lease:TeamWorkerLease,signal:AbortSignal,actual:()=>boolean,
  claim:(effect:'review'|'decision')=>boolean):Promise<PhaseDone<boolean>>{
  return new Promise(resolve=>{
    let finished=false;
    const current=()=>!finished&&entry.pending===view&&actual()&&!finished&&entry.pending===view;
    const finish=(outcome:PhaseDone<boolean>)=>{
      if(finished)return;finished=true;pending.delete(view);if(entry.pending===view)delete entry.pending;
      lease.signal.removeEventListener('abort',cancel);signal.removeEventListener('abort',cancel);resolve(outcome);publish();
    };
    const cancel=()=>finish(Object.freeze({receipt:lease.receipt,kind:'ended'}));
    const item:Pending={current,ended:cancel,decide(allow,exposed){
      if(!current()||allow&&!exposed?.()){cancel();return false;}
      if(!claim('decision')||!current()||allow&&!exposed?.()){cancel();return false;}
      finish(Object.freeze({receipt:lease.receipt,kind:'ok',value:allow}));return true;
    }};
    entry.pending=view;pending.set(view,item);lease.signal.addEventListener('abort',cancel,{once:true});signal.addEventListener('abort',cancel,{once:true});
    if(!current()){cancel();return;}publish();
  });
}
// Held app-facing assembly: renderer plan/join decisions are made by the
// actual modal, not a model or injected approval callback. The remaining
// two adapters REQUIRE real native admission and the genuine registry.
export async function createReviewedVisibleHeldTeamRun(route:HeldAssignedRoot,scope:RunScope,signal:AbortSignal,
  lifetime:OwnedRunLifetime,runner:OwnedRunnerController,adapters:Pick<Adapters,'ask'|'executeUtility'>):Promise<ReviewedHeldRun|null>{
  // Reading an empty dashboard must not initialize the permission registry,
  // load a model, or import the actual runner at app startup.
  const [{heldAssignedRootCurrent,inspectHeldSelectedNativeProposalCorrelation},{createTeamRun,claimTeamPhaseEffect}]=await Promise.all([import('./heldAssignedRoot'),import('./genuineTeamRuntime')]);
  // Production composition must supply these callbacks only after its native
  // child/model gate is ready. A visible title, ID or row is not that proof.
  if(!heldAssignedRootCurrent(route,scope,signal,lifetime,runner)||used.has(route)||entries.has(scope.sessionId))return null;
  used.add(route);
  const owner=Object.freeze({...scope});
  const live=()=>heldAssignedRootCurrent(route,owner,signal,lifetime,runner);
  const {ask,executeUtility}=adapters;
  const reviewPlan=(p:Plan,l:TeamWorkerLease)=>present('plan',p,l);
  const reviewJoin=(r:Parameters<Adapters['reviewJoin']>[0],l:TeamWorkerLease)=>present('join',r,l);
  let run:Run;
  try{
    run=createTeamRun({sessionId:owner.sessionId,runId:owner.runId,endpoint:route.candidate.recipient.endpoint,
      signal,pins:route.pins,current:p=>p.owner===route.pins.owner&&p.recipient===route.pins.recipient&&
        p.queue===route.pins.queue&&p.storage===route.pins.storage&&live(),
      subscribeRetire:route.subscribeRetire,ask,executeUtility,reviewPlan,reviewJoin},route.candidate.rawPlan);
  }catch{return null;}
  if(!live()){run.dispose();return null;}
  const entry:Entry={snapshot:emptyAssignedPanel};entries.set(owner.sessionId,entry);
  let closed=false,offRoot=()=>{},offRun=()=>{};
  // Exact locally reviewed kernel identity only; never a native root.
  let reviewedLocalKernel:TeamKernelRoot|null=null;
  function close(){
    if(closed)return;closed=true;reviewedLocalKernel=null;if(entry.pending)pending.get(entry.pending)?.ended();offRoot();offRun();
    if(entries.get(owner.sessionId)===entry){entries.delete(owner.sessionId);publish();}
  }
  function present(kind:'plan'|'join',data:Plan|Parameters<Adapters['reviewJoin']>[0],lease:TeamWorkerLease):Promise<PhaseDone<boolean>>{
    const ended=():PhaseDone<boolean>=>Object.freeze({receipt:lease.receipt,kind:'ended'});
    const id=run.reviewIdentity(kind,data,lease);
    const actual=()=>{
      if(closed||lease.signal.aborted||signal.aborted||entries.get(owner.sessionId)!==entry||!live())return false;
      const now=run.reviewIdentity(kind,data,lease);
      return !!id&&now?.root===id.root&&now.member===id.member&&now.childId===id.childId;
    };
    const claim=(effect:'review'|'decision')=>claimTeamPhaseEffect(lease,owner.sessionId,owner.runId,kind,null,
      route.pins,route.candidate.recipient.endpoint,effect);
    if(!id||entry.pending||!actual()||!claim('review')||!actual())return Promise.resolve(ended());
    const c=route.candidate,recipient=c.recipient.provider+'/'+c.recipient.model+' ('+c.recipient.endpoint+')';
    let details:string;
    if(kind==='plan'){
      const plan=data as Plan,a=plan.assignments[0],b=c.assignment;
      if(plan.mode!=='team'||plan.assignments.length!==1||a.title!==b.title||a.task!==b.task||a.tool!==b.tool||a.literal!==b.literal)return Promise.resolve(ended());
      details=JSON.stringify({workerId:id.childId,assignment:a.title,task:a.task,tool:a.tool,text:a.literal},null,2);
    }else{
      const rows=data as Parameters<Adapters['reviewJoin']>[0],r=rows[0];
      if(rows.length!==1||r.id!==id.childId||r.title!==c.assignment.title||
        (r.phase==='complete'?r.source!=='tool-observed'||(c.toolName==='Utility.wordCount'?
          typeof r.output!=='number'||!Number.isSafeInteger(r.output)||r.output<0:typeof r.output!=='string'):
          !['denied','failed','stopped'].includes(r.phase)||r.source!==undefined||r.output!==undefined))return Promise.resolve(ended());
      details=JSON.stringify({workerId:id.childId,assignment:r.title,status:r.phase,...(r.phase==='complete'?{source:r.source,result:r.output}:{})},null,2);
    }
    const view:ReviewView=Object.freeze({title:kind==='plan'?'Review worker assignment':'Review worker report',recipient,details,
      action:kind==='plan'?'Send this assignment to the selected local model. Running its tool requires separate approval.':
        'Return only this report to the current chat. No file or workspace write is approved.',
      allow:kind==='plan'?'Allow assignment once':'Return report once'});
    const decision=requestReviewView(entry,view,lease,signal,actual,claim);
    if(kind!=='plan')return decision;
    return decision.then(result=>{
      if(result.kind==='ok'&&result.value===true){
        if(!actual()||reviewedLocalKernel!==null)return ended();
        reviewedLocalKernel=id.root;
      }
      return result;
    });
  }
  function refresh(){
    if(closed)return;
    if(entries.get(owner.sessionId)!==entry||!live()){close();return;}
    const views=run.views();
    if(!live()||closed){close();return;}
    const rows=views.map(v=>{
      // The first real route has one fixed local utility. Do not display
      // task/literal/observed value, model-supplied title, or previous chat.
      const row:AssignedPanelRow=Object.freeze({id:v.id,label:route.candidate.toolName==='Utility.wordCount'?'Word count':'Slug helper',
        status:labels[v.phase],mayRequestStop:!terminal(v.phase)});
      if(row.mayRequestStop){
        const member:TeamMember=v.member;
        stopRequests.set(row,()=>{
          if(closed||entries.get(owner.sessionId)!==entry||!entry.snapshot.rows.includes(row)||!live())return false;
          const actual=run.views().find(x=>x.member===member);
          if(!actual||terminal(actual.phase)||!live())return false;
          run.stopChild(member);refresh();
          // Report application request only; the native broker alone can
          // confirm that an owned provider job has actually terminated.
          return run.views().some(x=>x.member===member&&x.phase==='stopped');
        });
      }
      return row;
    });
    const before=entry.snapshot.rows;
    if(rows.length===before.length&&rows.every((r,i)=>r.id===before[i].id&&r.status===before[i].status))return;
    entry.snapshot=rows.length?Object.freeze({rows:Object.freeze(rows)}):emptyAssignedPanel;publish();
  }
  offRun=run.subscribe(refresh);
  offRoot=route.subscribeRetire(route.pins,close);
  if(closed){offRoot();run.dispose();return null;}
  refresh();
  if(closed){run.dispose();return null;}
  return Object.freeze({...run,
    // This is an inert data projection only, not a dispatched native
    // request. No caller can attach a new kernel or claim result authority.
    inspectNativeProposalCorrelation(request:TeamWorkerRequest,lease:TeamWorkerLease){
      const kernel=reviewedLocalKernel;
      if(!kernel||closed||entries.get(owner.sessionId)!==entry||!live()||reviewedLocalKernel!==kernel)return null;
      return inspectHeldSelectedNativeProposalCorrelation(route,owner,signal,lifetime,runner,kernel,request,lease);
    },dispose(){close();run.dispose();}});

}

type PreviewResult='plan-reviewed-only'|'declined'|'report-reviewed-locally'|'report-withheld'|'ended'|'already-used';
const usedPairSources=new WeakSet<HeldCountPairSource>();
// No caller-provided kernel/adapters or observed rows. The source is verified
// by private identity; the exact local two-slot review ledger is created here.
// The real ledger STOPS on affirmative plan review. Its model/tool path is
// unavailable. No roster rows, native permissions or chat output are emitted.
export async function prepareSelectedPairReview(source:HeldCountPairSource,scope:RunScope,signal:AbortSignal,
  lifetime:OwnedRunLifetime,runner:OwnedRunnerController){
  const [{heldCountPairSourceCurrent},{claimTeamPhaseEffect,inspectHeldPairReview},{createHeldPairReviewLedger}]=await Promise.all([
    import('./heldAssignedRoot'),import('./genuineTeamRuntime'),import('./genuineTeamPairReviewLedger')]);
  if(!heldCountPairSourceCurrent(source,scope,signal,lifetime,runner)||usedPairSources.has(source)||entries.has(scope.sessionId))return null;
  usedPairSources.add(source);
  const owner=Object.freeze({...scope}),{pins,data}=source,{recipient,literals}=data,endpoint=recipient.endpoint;
  const live=()=>heldCountPairSourceCurrent(source,owner,signal,lifetime,runner);
  let ledger:ReturnType<typeof createHeldPairReviewLedger>,closed=false,started=false,off=()=>{};
  let accepted:Extract<HeldPairReviewData,{kind:'plan'}>|null=null;
  const entry:Entry={snapshot:emptyAssignedPanel};
  async function present(kind:'plan'|'join',payload:unknown,lease:TeamWorkerLease):Promise<PhaseDone<boolean>>{
    const end=():PhaseDone<boolean>=>Object.freeze({kind:'ended',receipt:lease.receipt});
    const inspect=()=>!closed&&!signal.aborted&&!lease.signal.aborted&&entries.get(owner.sessionId)===entry&&live()?
      inspectHeldPairReview(ledger.run,kind,payload,lease,owner.sessionId,owner.runId,pins,endpoint):null;
    const projection=inspect();
    if(!projection||entry.pending||projection.kind!==kind)return end();
    if(projection.kind==='plan'){
      if(accepted||projection.children.length!==2||projection.children.some((c,i)=>c.text!==literals[i]))return end();
    }else{
      const plan=accepted;
      if(!plan||projection.children.length!==2||projection.children.some((c,i)=>{
        const p=plan.children[i];return c.slot!==p.slot||c.childId!==p.childId||c.title!==p.title;
      }))return end();
    }
    const actual=()=>!!inspect();
    const claim=(effect:'review'|'decision')=>claimTeamPhaseEffect(lease,owner.sessionId,owner.runId,kind,null,pins,endpoint,effect);
    if(!actual()||!claim('review')||!actual())return end();
    const children=projection.kind==='plan'?projection.children:projection.children.map((c,i)=>({...c,text:literals[i]}));
    const view:ReviewView=Object.freeze({title:kind==='plan'?'Review proposed worker pair':'Review paired worker report',
      action:kind==='plan'?'Preview only. These are local plan IDs. No worker starts and neither tool is approved.':
        'Review these two terminal statuses in plan order. This review does not send a chat message or write a file.',
      recipient:recipient.provider+'/'+recipient.model+' ('+endpoint+')',layout:'pair',details:'[\n'+children.map(c=>'  '+JSON.stringify(c)).join(',\n')+'\n]',
      allow:kind==='plan'?'Acknowledge plan once':'Acknowledge report once'});
    const answer=await requestReviewView(entry,view,lease,signal,actual,claim);
    if(answer.kind==='ok'&&answer.value===true&&projection.kind==='plan'&&actual())accepted=projection;
    return answer;
  }
  function close(){
    if(closed)return;closed=true;if(entry.pending)pending.get(entry.pending)?.ended();off();
    accepted=null;if(entries.get(owner.sessionId)===entry){entries.delete(owner.sessionId);publish();}
  }
  try{
    ledger=createHeldPairReviewLedger({sessionId:owner.sessionId,runId:owner.runId,endpoint,pins,signal,
      current:p=>p.owner===pins.owner&&p.recipient===pins.recipient&&p.queue===pins.queue&&p.storage===pins.storage&&live(),
      subscribeRetire:source.subscribeRetire,reviewPlan:(p,l)=>present('plan',p,l),reviewJoin:(r,l)=>present('join',r,l)},literals);
    if(!live()){ledger.run.dispose();return null;}
    entries.set(owner.sessionId,entry);off=source.subscribeRetire(pins,close);
    if(closed||!live()){off();close();ledger.run.dispose();return null;}
  }catch{close();return null;}
  return Object.freeze({async review():Promise<PreviewResult>{
    if(started)return 'already-used';started=true;
    try{
      if(closed||!live())return 'ended';
      const result=await ledger.run.run();
      if(closed||!live())return 'ended';
      if(ledger.previewAccepted()&&accepted)return 'plan-reviewed-only';
      if(result.status==='denied')return 'declined';
      if(result.status==='withheld')return 'report-withheld';
      if(result.status==='reviewed'&&accepted&&ledger.run.takeReviewed(result.receipt,pins)&&live())return 'report-reviewed-locally';
      return 'ended';
    }finally{close();ledger.run.dispose();}
  },cancel(){close();ledger.run.dispose();}});
}
