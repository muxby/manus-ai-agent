// Isolated coordinator kernel; not a composer entry point or a transport.
// The trusted caller must bind the exact selected owner, recipient, queue and
// settings. Its subscription must synchronously retire ANY observed transition,
// including ABA, rather than compare only the final values.
// Held worker-boundary projection, not an app adapter. The existing isolated
// renderer inference slot does not establish native/store/provider completion;
// do not connect these callbacks to the composer or a real POST before the
// app-wide durable native broker replaces the isolated slot at that boundary.
import {createHeldPhaseLane} from './genuineTeamPhaseLane';
import {WordCountTool,SlugifyTool} from '../tools/utilities';
import {prepareUtilityInput} from '../tools/utilityInput';
import {checkAnswer,checkProposal,readModelOnly,readPlan} from './genuineTeamContracts';
import type {Assignment,Plan} from './genuineTeamContracts';
import {projectWorkerMessages,assignedWorkerReplySchema,type WorkerMessage} from './genuineTeamWorkerMessages';
import {canonicalTeamEndpoint,localInferenceAvailable,reserveLocalInference,acknowledgeInferenceTermination,quarantineLocalInference} from './genuineTeamInferenceGate';
import type {LocalInferenceTicket} from './genuineTeamInferenceGate';
// The object is an opaque *candidate* receipt until the real registry's private
// one-use verifier authenticates it. A copied object or a scalar is never proof.
type AssignedUtilityRegistryObservation=object;
import type {ToolResult} from './types';

type Phase='planned'|'model-queued'|'review-queued'|'asking'|'approval'|'executing'|'observed'|'complete'|'denied'|'stopped'|'failed';
type Output=string|number;
type Source='model-only'|'tool-observed';
type Report=Readonly<{id:string;title:string;phase:Phase;output?:Output;source?:Source}>;
declare const memberBrand:unique symbol;
export type TeamMember=Readonly<{[memberBrand]:true}>;
declare const rootBrand:unique symbol;
// Process-local identity of one exact kernel, never a model-visible ID,
// native OwnerToken or permission. Two kernels never share this identity.
export type TeamKernelRoot=Readonly<{[rootBrand]:true}>;
declare const receiptBrand:unique symbol;
export type TeamPhaseReceipt=Readonly<{[receiptBrand]:true}>;
declare const joinBrand:unique symbol;
export type TeamJoinReceipt=Readonly<{[joinBrand]:true}>;
declare const parentJoinBrand:unique symbol;
export type TeamParentJoin=Readonly<{[parentJoinBrand]:true}>;
type View=Report&Readonly<{member:TeamMember}>;
export type TeamWorkerRequest=Readonly<{phase:'propose'|'answer';id:string;assignment:Assignment;observation?:Output}>;
type Request=TeamWorkerRequest;
type Kind='plan'|'propose'|'approval'|'answer'|'join';
type Effect='review'|'decision'|'catalog'|'generation'|'execute';
export type TeamOwnerPins=Readonly<{owner:object;recipient:object;queue:object;storage:object}>;
export type TeamWorkerLease=Readonly<{receipt:TeamPhaseReceipt;sessionId:string;runId:string;endpoint:string;member:TeamMember|null;kind:Kind;signal:AbortSignal}>;
type Lease=TeamWorkerLease;
// "ended" is an explicit terminal acknowledgement, not just AbortSignal or
// fetch rejection. If the adapter cannot establish termination, return unknown.
// Do not return "ok" or "ended" for a still-running local generation.
export type PhaseDone<T>=Readonly<{receipt:TeamPhaseReceipt;kind:'ok';value:T}>|
  Readonly<{receipt:TeamPhaseReceipt;kind:'ended'|'unknown'}>;
// Combined actual registry phase. Approval, exact dispatch and known result
// must settle on this same live lease; no prior boolean can fund execution.
export type TeamUtilityOutcome=Readonly<{kind:'not-granted'}>|
  Readonly<{kind:'observed';receipt:AssignedUtilityRegistryObservation}>;
// Internal only, produced after the actual private registry verifier.
type CheckedUtilityOutcome=Readonly<{kind:'not-granted'}>|Readonly<{kind:'observed';result:ToolResult}>;
type Scope=Readonly<{
  sessionId:string;runId:string;endpoint:string;signal:AbortSignal;pins:TeamOwnerPins;current:(pins:TeamOwnerPins)=>boolean;
  subscribeRetire:(pins:TeamOwnerPins,retire:()=>void)=>()=>void;
  reviewPlan:(p:Plan,l:Lease)=>Promise<PhaseDone<boolean>>;
  ask:(r:Request,l:Lease)=>Promise<PhaseDone<string>>;
  executeUtility:(r:Request,l:Lease)=>Promise<PhaseDone<TeamUtilityOutcome>>;
  reviewJoin:(rows:readonly Report[],l:Lease)=>Promise<PhaseDone<boolean>>;
}>;
type Child={readonly id:string;readonly member:TeamMember;readonly a:Assignment;readonly c:AbortController;phase:Phase;output?:Output;source?:Source};
type WorkerBinding=Readonly<{request:Request;approvalJson?:string}>;
type Binding={root:TeamKernelRoot;lease:Lease;pins:TeamOwnerPins;check:()=>boolean;effectsOpen:boolean;step:number;reviewedInput?:Plan|readonly Report[];worker?:WorkerBinding;generation?:LocalInferenceTicket;startExecution?:()=>void;onReview?:()=>void};
function effects(kind:Kind):readonly Effect[]{
  return kind==='propose'||kind==='answer'?['catalog','generation']:kind==='approval'?['review','decision','execute']:['review','decision'];
}
const bindings=new WeakMap<object,Binding>();
// Adapters check this against their own expected source/root/member and kind
// immediately before outbound effects. A lookalike receipt or copied lease
// cannot authorize an effect. No callback here creates a durable grant.
export function isTeamPhaseCurrent(candidate:Lease,sessionId:string,runId:string,kind:Kind,member:TeamMember|null,currentPins:TeamOwnerPins,endpoint:string):boolean{
  if(!candidate||typeof candidate!=='object')return false;
  const b=bindings.get(candidate);
  return !!b&&candidate===b.lease&&b.check()&&b.lease.sessionId===sessionId&&b.lease.runId===runId&&
    b.lease.kind===kind&&b.lease.member===member&&b.lease.endpoint===endpoint&&samePins(b.pins,currentPins)&&b.check();
}
// A current receipt is not permission by itself. Each exact phase has one
// allowed effect sequence, consumed synchronously before its actual action.
// Future adapters must enforce this at the real network/DOM/event boundary,
// not merely call it after doing the effect. Catalogue -> generation requires
// actual catalogue validation in the transport before the second claim.
export function claimTeamPhaseEffect(candidate:Lease,sessionId:string,runId:string,kind:Kind,member:TeamMember|null,currentPins:TeamOwnerPins,endpoint:string,effect:Effect,request?:TeamWorkerRequest):boolean{
  // A real phase receipt must never authorize a different child request or
  // altered argument preview. Even the same member's proposal object from a
  // previous phase cannot substitute for the current exact request.
  const b=bindings.get(candidate);
  if(!b||!b.effectsOpen||b.worker?.request!==request||
    !isTeamPhaseCurrent(candidate,sessionId,runId,kind,member,currentPins,endpoint))return false;
  if(!b.effectsOpen||!b.check()||!b.effectsOpen||effects(kind)[b.step]!==effect)return false;
  if(effect==='generation'){
    const ticket=reserveLocalInference(endpoint);
    if(!ticket)return false;
    // No effect has been issued by the kernel. If a final ownership check
    // refuses here, it can establish this reserved generation did not launch.
    let attached=false;
    try{if(!b.effectsOpen||!b.check()||!b.effectsOpen)return false;b.generation=ticket;attached=true;}
    finally{if(!attached)acknowledgeInferenceTermination(ticket);}
  }
  b.step++;
  if(kind==='approval'&&effect==='review')b.onReview?.();
  if(kind==='approval'&&effect==='execute')b.startExecution?.();
  return true;
}
// A fixed, private worker message projection. No root transcript/history,
// sibling output, workspace, model credentials, IDs, or capability tokens
// are included in model messages. The root/child IDs stay local metadata.
// Inspection is not a grant, native dispatch permit or settlement proof.
export type TeamWorkerPreview=Readonly<{kind:'model';childId:string;phase:'propose'|'answer';messages:readonly WorkerMessage[];responseFormat:ReturnType<typeof assignedWorkerReplySchema>}>|
  Readonly<{kind:'approval';childId:string;title:string;tool:NonNullable<Assignment['tool']>;inputJson:string}>;
export function inspectTeamWorkerRequest(request:TeamWorkerRequest,candidate:TeamWorkerLease,sessionId:string,runId:string,member:TeamMember|null,currentPins:TeamOwnerPins,endpoint:string):TeamWorkerPreview|null{
  const b=bindings.get(candidate),worker=b?.worker;
  if(!b||!worker||!member||worker.request!==request||
    !isTeamPhaseCurrent(candidate,sessionId,runId,b.lease.kind,member,currentPins,endpoint))return null;
  // Reads below are from the immutable exact request and prepared args
  // constructed by the kernel, not a renderer/model-supplied lookalike.
  const a=request.assignment;
  let result:TeamWorkerPreview;
  if(b.lease.kind==='approval'){
    const inputJson=worker.approvalJson;
    if(!a.tool||typeof inputJson!=='string')return null;
    result=Object.freeze({kind:'approval',childId:request.id,title:a.title,tool:a.tool,inputJson});
  }else if(b.lease.kind==='propose'||b.lease.kind==='answer'){
    const final=request.phase==='answer';
    if(final!== (b.lease.kind==='answer') || (final&&(!a.tool||request.observation===undefined)))return null;
    const messages=projectWorkerMessages(a,request.phase,request.observation);
    const responseFormat=assignedWorkerReplySchema(a,request.phase,request.observation);
    result=Object.freeze({kind:'model',childId:request.id,phase:request.phase,messages,responseFormat});
  }else return null;
  // A trusted current predicate can retire the owner or cross its deadline.
  // Do not emit any preview after that transition.
  return worker.request===request&&isTeamPhaseCurrent(candidate,sessionId,runId,b.lease.kind,member,currentPins,endpoint)?result:null;
}
// Trusted local assignment-ledger metadata only. This does not serialize
// into a worker prompt, confer membership outside this exact kernel, or
// establish native provenance. Every use still requires the live request.
export type TeamWorkerIdentity=Readonly<{root:TeamKernelRoot;member:TeamMember;childId:string;assignment:Assignment;
  sessionId:string;runId:string;endpoint:string;kind:'propose'|'approval'|'answer';pins:TeamOwnerPins}>;
export function identifyTeamWorkerRequest(request:TeamWorkerRequest,candidate:TeamWorkerLease,sessionId:string,runId:string,member:TeamMember|null,currentPins:TeamOwnerPins,endpoint:string):TeamWorkerIdentity|null{
  const b=bindings.get(candidate),worker=b?.worker;
  if(!b||!worker||!member||worker.request!==request||
    (b.lease.kind!=='propose'&&b.lease.kind!=='approval'&&b.lease.kind!=='answer')||
    !isTeamPhaseCurrent(candidate,sessionId,runId,b.lease.kind,member,currentPins,endpoint))return null;
  const identity:TeamWorkerIdentity=Object.freeze({root:b.root,member,childId:request.id,assignment:request.assignment,
    sessionId:b.lease.sessionId,runId:b.lease.runId,endpoint:b.lease.endpoint,kind:b.lease.kind,pins:b.pins});
  return isTeamPhaseCurrent(candidate,sessionId,runId,b.lease.kind,member,currentPins,endpoint)?identity:null;
}
// Read-only data correlation for the *unstarted* local proposal only.
// A late adapter return keeps the consume-only current lease for registry
// verification, but can no longer project a native-facing intent. Nor may
// a locally claimed catalogue/send be followed by another transport.
// This is not native admission or proof a provider was never started.
export function identifyOpenTeamProposalIntent(request:TeamWorkerRequest,lease:TeamWorkerLease,sessionId:string,runId:string,
  member:TeamMember|null,pins:TeamOwnerPins,endpoint:string):TeamWorkerIdentity|null{
  const b=bindings.get(lease);
  const open=()=>!!b&&bindings.get(lease)===b&&b.effectsOpen&&b.step===0&&b.generation===undefined&&b.lease.kind==='propose';
  if(!open())return null;
  const id=identifyTeamWorkerRequest(request,lease,sessionId,runId,member,pins,endpoint);
  return id?.kind==='propose'&&open()?id:null;
}
// A consumed, separately reviewed root join can be inspected by the held
// parent-output adapter. This is a local one-shot handoff identity, not
// permission to write, a native OwnerToken or an inference/store receipt.
export type TeamParentJoinIdentity=Readonly<{root:TeamKernelRoot;sessionId:string;runId:string;endpoint:string;
  pins:TeamOwnerPins;signal:AbortSignal;rows:readonly Report[]}>;
type ParentJoinBinding={identity:TeamParentJoinIdentity;check:()=>boolean;claimedBy?:object};
const parentJoins=new WeakMap<object,ParentJoinBinding>();
export function inspectTeamParentJoin(candidate:TeamParentJoin,sessionId:string,runId:string,endpoint:string,pins:TeamOwnerPins):TeamParentJoinIdentity|null{
  const binding=parentJoins.get(candidate);
  if(!binding||!binding.check())return null;
  const identity=binding.identity;
  if(identity.sessionId!==sessionId||identity.runId!==runId||identity.endpoint!==endpoint||!samePins(identity.pins,pins)||
    !(identity.signal instanceof AbortSignal)||identity.signal.aborted||!binding.check())return null;
  return identity;
}
// One exact consumed join may fund at most one local parent handoff across
// even accidentally duplicated adapter instances. A claim is not file consent.
export function claimTeamParentJoin(candidate:TeamParentJoin,claimant:object,sessionId:string,runId:string,endpoint:string,pins:TeamOwnerPins):TeamParentJoinIdentity|null{
  const b=parentJoins.get(candidate);
  if(!b||b.claimedBy||!claimant||typeof claimant!=='object')return null;
  const identity=inspectTeamParentJoin(candidate,sessionId,runId,endpoint,pins);
  if(!identity||b.claimedBy)return null;
  b.claimedBy=claimant;return identity;
}
export function inspectClaimedTeamParentJoin(candidate:TeamParentJoin,claimant:object,sessionId:string,runId:string,endpoint:string,pins:TeamOwnerPins):TeamParentJoinIdentity|null{
  const b=parentJoins.get(candidate);
  if(!b||!b.claimedBy||!claimant||typeof claimant!=='object'||b.claimedBy!==claimant)return null;
  const identity=inspectTeamParentJoin(candidate,sessionId,runId,endpoint,pins);
  return b.claimedBy===claimant?identity:null;
}
type Outcome=Readonly<{status:'reviewed';receipt:TeamJoinReceipt}>|
  Readonly<{status:'denied'|'withheld'|'retired'|'stopped'|'failed'|'uncertain'|'recipient-blocked'}>;
const ended=(phase:Phase)=>['complete','denied','failed','stopped'].includes(phase);
function dataRecord(value:unknown,keys:readonly string[]):Record<string,unknown>|null{
  if(!value||typeof value!=='object'||![Object.prototype,null].includes(Object.getPrototypeOf(value)))return null;
  if(Reflect.ownKeys(value).length!==keys.length)return null;
  const out:Record<string,unknown>=Object.create(null);
  for(const k of keys){
    const d=Object.getOwnPropertyDescriptor(value,k);
    if(!d||!d.enumerable||!Object.hasOwn(d,'value'))return null;
    out[k]=d.value;
  }
  return out;
}
const pinKeys=['owner','recipient','queue','storage'] as const;
function pinSnapshot(value:unknown):TeamOwnerPins{
  const p=dataRecord(value,pinKeys);
  if(!p||pinKeys.some(k=>!p[k]||typeof p[k]!=='object'))throw refused();
  return Object.freeze({owner:p.owner,recipient:p.recipient,queue:p.queue,storage:p.storage}) as TeamOwnerPins;
}
function samePins(a:TeamOwnerPins,b:unknown){
  try{const snap=pinSnapshot(b);return pinKeys.every(k=>a[k]===snap[k]);}catch{return false;}
}
// Private pairing table for read-only presentation of this exact two-count
// kernel. An object with a run's methods or matching visible IDs is not it.
// This does not attest native origin, current composer selection or consent.
type PairMember=Readonly<{id:string;member:TeamMember;assignment:Assignment}>;
type PairPrivate=Readonly<{root:TeamKernelRoot;members:readonly PairMember[];
  review:(kind:'plan'|'join',payload:unknown,lease:Lease)=>boolean}>;
const pairKernels=new WeakMap<object,PairPrivate>();
export type HeldPairReviewData=Readonly<{kind:'plan';children:readonly Readonly<{slot:'A'|'B';childId:string;title:string;tool:'Utility.wordCount';text:string}>[]}>|
  Readonly<{kind:'join';children:readonly Readonly<{slot:'A'|'B';childId:string;title:string;phase:Phase;source?:'tool-observed';result?:number}>[]}>;
const slotOf=(i:number):'A'|'B'=>i===0?'A':'B';
export function inspectHeldPairReview(run:object,kind:'plan'|'join',payload:unknown,lease:Lease,sessionId:string,runId:string,
  pins:TeamOwnerPins,endpoint:string):HeldPairReviewData|null{
  const pair=pairKernels.get(run);
  const exact=()=>pair?.review(kind,payload,lease)===true&&isTeamPhaseCurrent(lease,sessionId,runId,kind,null,pins,endpoint);
  if(!pair||!exact())return null;
  let data:HeldPairReviewData;
  if(kind==='plan'){
    // These trusted objects are only read after the exact kernel check.
    const plan=payload as Plan;
    if(plan.mode!=='team'||plan.assignments.length!==2||pair.members.length!==2||
      pair.members.some((m,i)=>m.assignment!==plan.assignments[i]||m.assignment.tool!=='Utility.wordCount'||typeof m.assignment.literal!=='string'))return null;
    const children=pair.members.map((m,i)=>Object.freeze({slot:slotOf(i),childId:m.id,title:m.assignment.title,
      tool:'Utility.wordCount' as const,text:m.assignment.literal!}));
    data=Object.freeze({kind,children:Object.freeze(children)});
  }else{
    const rows=payload as readonly Report[];
    if(rows.length!==2||pair.members.length!==2||rows.some((r,i)=>r.id!==pair.members[i].id||r.title!==pair.members[i].assignment.title||
      (r.phase==='complete'?r.source!=='tool-observed'||typeof r.output!=='number'||!Number.isSafeInteger(r.output)||r.output<0:
        !['denied','failed','stopped'].includes(r.phase)||r.source!==undefined||r.output!==undefined)))return null;
    const children=rows.map((r,i)=>Object.freeze({slot:slotOf(i),childId:r.id,title:r.title,phase:r.phase,
      ...(r.phase==='complete'?{source:'tool-observed' as const,result:r.output as number}:{})}));
    data=Object.freeze({kind,children:Object.freeze(children)});
  }
  return exact()?data:null;
}
// Current member input only. No sibling literal/result, native grant, raw
// renderer approval or transferable capability is included in this view.
export function inspectHeldPairWorker(run:object,request:Request,lease:Lease,sessionId:string,runId:string,
  member:TeamMember|null,pins:TeamOwnerPins,endpoint:string):Readonly<{slot:'A'|'B';preview:TeamWorkerPreview}>|null{
  const pair=pairKernels.get(run);if(!pair)return null;
  const id=identifyTeamWorkerRequest(request,lease,sessionId,runId,member,pins,endpoint);
  if(!id||id.root!==pair.root)return null;
  const i=pair.members.findIndex(m=>m.member===id.member&&m.id===id.childId&&m.assignment===id.assignment);
  if(i<0)return null;
  const preview=inspectTeamWorkerRequest(request,lease,sessionId,runId,member,pins,endpoint);
  return preview&&preview.childId===id.childId?Object.freeze({slot:slotOf(i),preview}):null;
}
function readUtilityOutcome(value:unknown):TeamUtilityOutcome|null{
  try{
    const no=dataRecord(value,['kind']);
    if(no?.kind==='not-granted')return Object.freeze({kind:'not-granted'});
    const observed=dataRecord(value,['kind','receipt']);
    if(observed?.kind==='observed'&&observed.receipt&&typeof observed.receipt==='object')
      return Object.freeze({kind:'observed',receipt:observed.receipt as AssignedUtilityRegistryObservation});
  }catch{}
  return null;
}
function readCheckedUtilityOutcome(value:unknown):CheckedUtilityOutcome|null{
  const no=dataRecord(value,['kind']);
  if(no?.kind==='not-granted')return Object.freeze({kind:'not-granted'});
  const observed=dataRecord(value,['kind','result']);
  return observed?.kind==='observed'&&observed.result?Object.freeze({kind:'observed',result:observed.result as ToolResult}):null;
}
function readSettlement(raw:unknown,lease:Lease):{kind:'ok';value:unknown}|{kind:'ended'|'unknown'}{
  const ok=dataRecord(raw,['receipt','kind','value']);
  if(ok&&ok.receipt===lease.receipt&&ok.kind==='ok')return {kind:'ok',value:ok.value};
  const terminal=dataRecord(raw,['receipt','kind']);
  if(terminal&&terminal.receipt===lease.receipt&&terminal.kind==='ended')return {kind:'ended'};
  return {kind:'unknown'};
}
const unknown=()=>new Error('Team phase could not be confirmed terminated.');
const refused=()=>new Error('Team phase retired or failed.');
export function createTeamRun(s:Scope,rawPlan:string){return makeTeamRun(s,rawPlan,false);}
// Separate held scheduling kernel, NOT selected by the composer or by the
// one-child real presenter. It never accepts a caller-supplied multi-tool
// plan: two distinct bounded word-count literals, no files or delegation.
export function createHeldTwoWordCountRun(s:Scope,firstLiteral:string,secondLiteral:string){
  if(typeof firstLiteral!=='string'||typeof secondLiteral!=='string'||firstLiteral===secondLiteral||
    firstLiteral.length>1024||secondLiteral.length>1024)throw refused();
  const assignments=[firstLiteral,secondLiteral].map((literalText,i)=>({
    title:'Independent word-count helper '+(i===0?'A':'B'),task:'Use the assigned utility on the exact submitted literal and report the observed scalar.',
    tools:['Utility.wordCount'],literalText
  }));
  return makeTeamRun(s,JSON.stringify({mode:'team',assignments}),true);
}
function makeTeamRun(s:Scope,rawPlan:string,paired:boolean){
  // Snapshot trusted adapters/IDs exactly once. Never read a replaceable
  // caller property after an await or when approving/executing a member.
  const {sessionId,runId,signal,current,subscribeRetire,reviewPlan,ask,executeUtility,reviewJoin}=s;
  if(typeof executeUtility!=='function')throw refused();
  const endpoint=canonicalTeamEndpoint(s.endpoint);
  const pins=pinSnapshot(s.pins);
  const plan=readPlan(rawPlan);
  // Only static identity/input preparation, NEVER a callable wrapper or
  // a separate direct execution path in the production coordinator.
  const utilityTools=Object.freeze({'Utility.wordCount':WordCountTool,'Utility.slugify':SlugifyTool});
  const kernelRoot=Object.freeze({}) as TeamKernelRoot;
  const root=new AbortController(),kids:Child[]=plan.assignments.map(a=>({
    id:crypto.randomUUID(),member:Object.freeze({}) as TeamMember,a,c:new AbortController(),phase:'planned'
  }));
  let started=false,finished=false,reviewedPlan=false,checking=false,disposed=false,uncertain=false;
  let retired:'retired'|'stopped'|null=null;
  let deadline=0;
  let unsubscribe:(()=>void)|undefined;
  const active=new Map<TeamMember|null,Binding>();
  const modelLane=paired?createHeldPhaseLane():null,reviewLane=paired?createHeldPhaseLane():null;
  let firstReviewEntered=()=>{};
  let heldJoin:Readonly<{receipt:TeamJoinReceipt;rows:readonly Report[]}>|null=null;
  // Views are read-only. Coalesce synchronous transitions so a React
  // subscription cannot re-enter ownership checks or delay a worker phase.
  const listeners=new Set<()=>void>();
  let notificationPending=false;
  function changed(){
    if(notificationPending||!listeners.size)return;
    notificationPending=true;
    queueMicrotask(()=>{notificationPending=false;for(const fn of [...listeners])try{fn();}catch{/* presentation cannot own a run */}});
  }
  function setPhase(k:Child,phase:Phase){if(k.phase!==phase){k.phase=phase;changed();}}
  function stopChild(k:Child){
    if(!ended(k.phase)){setPhase(k,'stopped');delete k.output;delete k.source;k.c.abort();}
  }
  function retire(why:'retired'|'stopped'){
    if(retired)return;
    retired=why;changed();heldJoin=null; // invalidate receipts BEFORE dispatching abort listeners
    root.abort();for(const k of kids)stopChild(k);
  }
  const externalRetire=()=>retire('retired');
  function ownerCurrent(){
    if(retired||disposed)return false;
    if(started&&!finished&&performance.now()>=deadline){retire('stopped');return false;}
    if(checking){externalRetire();return false;}
    checking=true;let okay=false;
    try{okay=!signal.aborted&&current(pins)===true;}catch{}finally{checking=false;}
    if(!okay||signal.aborted)externalRetire();
    // The trusted current predicate may itself cross the root deadline. A
    // successful callback does not extend the original monotonic budget.
    if(started&&!finished&&performance.now()>=deadline)retire('stopped');
    return !retired&&!disposed;
  }
  function live(k?:Child){
    return ownerCurrent()&&!finished&&!root.signal.aborted&&(!k||(!k.c.signal.aborted&&!ended(k.phase)));
  }
  function ensure(k?:Child){if(!live(k))throw refused();}
  function views():readonly View[]{
    // Observing a stale owner irrevocably retires the kernel even after the
    // active run finishes. No A -> B -> A resurrection from a later read.
    if(!ownerCurrent()||!reviewedPlan)return Object.freeze([]);
    return Object.freeze(kids.map(k=>Object.freeze({...report(k),member:k.member})));
  }
  function report(k:Child):Report{
    return Object.freeze({id:k.id,title:k.a.title,phase:k.phase,
      ...(k.phase==='complete'?{output:k.output,source:k.source}:{})});
  }
  function req(k:Child,phase:Request['phase'],observation?:Output):Request{
    return Object.freeze({id:k.id,phase,assignment:k.a,...(observation===undefined?{}:{observation})});
  }
  function dispose(){
    if(disposed)return;
    retire('retired');disposed=true;
    signal.removeEventListener('abort',externalRetire);
    const remove=unsubscribe;unsubscribe=undefined;try{remove?.();}catch{}
  }
  signal.addEventListener('abort',externalRetire,{once:true});
  try{if(typeof subscribeRetire!=='function')throw refused();
    const remove=subscribeRetire(pins,externalRetire);
    if(typeof remove!=='function')throw refused();
    unsubscribe=remove;ownerCurrent();
  }catch{dispose();}
  async function phase<T>(kind:Kind,k:Child|null,call:(l:Lease)=>Promise<PhaseDone<T>>,worker?:WorkerBinding,reviewedInput?:Plan|readonly Report[]):Promise<T>{
    ensure(k??undefined);
    const until=Math.min(deadline,performance.now()+60_000);
    const lane=k&&(kind==='approval'?reviewLane:kind==='propose'||kind==='answer'?modelLane:null);
    if(!lane||!k)return conduct(kind,k,call,until,worker,reviewedInput);
    // Queue only a revocable intent. The original deadline includes waiting.
    // No lease or catalog/generation/approval effect exists before admission.
    if(lane.occupied())setPhase(k,kind==='approval'?'review-queued':'model-queued');
    const release=await lane.enter(root.signal,k.c.signal,until,()=>live(k),()=>retire('stopped'));
    if(!release)throw refused();
    try{
      ensure(k);setPhase(k,kind==='approval'?'approval':kind==='answer'?'observed':'asking');
      return await conduct(kind,k,call,until,worker,reviewedInput);
    }finally{release();}
  }
  async function conduct<T>(kind:Kind,k:Child|null,call:(l:Lease)=>Promise<PhaseDone<T>>,phaseDeadline:number,
    worker?:WorkerBinding,reviewedInput?:Plan|readonly Report[]):Promise<T>{
    ensure(k??undefined);
    const key=k?.member??null;
    if(k?active.has(null)||active.has(key):active.size>0)throw refused();
    if(performance.now()>=phaseDeadline){retire('stopped');throw refused();}
    const c=new AbortController();
    const receipt=Object.freeze({}) as TeamPhaseReceipt;
    const lease:Lease=Object.freeze({receipt,sessionId,runId,endpoint,member:k?.member??null,kind,signal:c.signal});
    function timely(){
      if(performance.now()<phaseDeadline)return true;
      retire('stopped');return false;
    }
    const binding:Binding={root:kernelRoot,lease,pins,effectsOpen:true,step:0,worker,reviewedInput,check:()=>active.get(key)===binding&&!c.signal.aborted&&
      timely()&&live(k??undefined)&&active.get(key)===binding&&!c.signal.aborted&&timely(),
      ...(kind==='approval'&&k?{startExecution:()=>{setPhase(k,'executing');},
        ...(paired&&k===kids[0]?{onReview:()=>firstReviewEntered()}:{})}:{})};
    // Root/member retirement closes effect admission synchronously. The
    // read-only current lease is a separate predicate for exact registry
    // verification and never establishes native physical termination.
    const halt=()=>{binding.effectsOpen=false;c.abort();};
    root.signal.addEventListener('abort',halt,{once:true});
    k?.c.signal.addEventListener('abort',halt,{once:true});
    if(root.signal.aborted||k?.c.signal.aborted)halt();
    active.set(key,binding);bindings.set(lease,binding);
    let timer:ReturnType<typeof setTimeout>|undefined;
    let invoked=false,generationSettled=false;
    try{
      const expiry=Symbol('expiry');
      const wait=new Promise<typeof expiry>(resolve=>{timer=setTimeout(()=>{binding.effectsOpen=false;resolve(expiry);},Math.max(0,phaseDeadline-performance.now()));});
      const task=Promise.resolve().then(async()=>{
        if(!binding.effectsOpen||!binding.check()){binding.effectsOpen=false;return {kind:'ended'} as const;}
        invoked=true;
        let result:PhaseDone<T>;
        try{result=await call(lease);}catch{return {kind:'unknown'} as const;}
        finally{
          // At the first OBSERVED adapter settlement, burn the effect lane
          // before reading its returned object, invoking its traps, awaiting
          // the verifier or checking the completed sequence. A deliberate
          // late callback cannot retroactively create a click/send/execute
          // claim. Exact read-only current lease remains usable by the
          // existing private registry's consume-only observation verifier.
          binding.effectsOpen=false;
        }
        try{
          const settled=readSettlement(result,lease);
          if(kind!=='approval'||settled.kind!=='ok')return settled;
          const utility=readUtilityOutcome(settled.value);
          if(!utility)return {kind:'unknown'} as const;
          if(utility.kind==='not-granted')return {kind:'ok',value:utility} as const;
          // A claim sequence and arbitrary scalar are not actual registry
          // proof. Await the read/consume-only verifier INSIDE the original
          // bounded task, so module resolution cannot extend this phase.
          if(!worker||!k||binding.step!==effects(kind).length||!binding.check())return {kind:'unknown'} as const;
          const registry=await import('../tools/registry');
          // This lane may be installed independently of the registry adapter.
          // Missing real verifier is a closed route, not an implicit observation.
          if(!Object.hasOwn(registry,'verifyAssignedUtilityRegistryObservation')||
            !('verifyAssignedUtilityRegistryObservation' in registry)||typeof registry.verifyAssignedUtilityRegistryObservation!=='function'||
            !binding.check())return {kind:'unknown'} as const;
          const observed=registry.verifyAssignedUtilityRegistryObservation(utility.receipt,lease,worker.request,sessionId,runId,k.member,pins,endpoint);
          if(!observed)return {kind:'unknown'} as const;
          return {kind:'ok',value:Object.freeze({kind:'observed',result:observed})} as const;
        }catch{return {kind:'unknown'} as const;}
      });
      const settled=await Promise.race([task,wait]);
      binding.effectsOpen=false; // includes expiry while adapter is still pending
      // A known no-grant can settle without an execute claim (including
      // an absent/stale presenter). An observed result requires all three
      // exact effects on this same combined lease, not a Boolean transfer.
      const utility=settled!==expiry&&settled.kind==='ok'&&kind==='approval'?readCheckedUtilityOutcome(settled.value):null;
      const exactEffects=settled!==expiry&&settled.kind==='ok'&&(kind==='approval'
        ?!!utility&&(utility.kind==='not-granted'?binding.step<3:binding.step===effects(kind).length)
        :binding.step===effects(kind).length);
      if(settled===expiry||settled.kind==='unknown'||(settled.kind==='ok'&&!exactEffects)){
        // A timed-out/rejected/unacknowledged member is NOT evidence the
        // underlying request ended. Prevent any sibling or join from starting.
        if(invoked)uncertain=true;
        if(binding.generation)quarantineLocalInference(binding.generation);
        retire('stopped');throw unknown();
      }
      // Exact adapter terminal acknowledgement is the contract, not proof
      // synthesized by this kernel. Actual transport must establish the request
      // ended before returning it. A late, known completion can release the
      // recipient slot, but cannot revive an expired/revoked phase.
      if(binding.generation){
        generationSettled=acknowledgeInferenceTermination(binding.generation);
        if(!generationSettled){uncertain=true;retire('stopped');throw unknown();}
      }
      // Explicit acknowledgement proves this phase settled. A stopped member
      // may now be retired and its sibling considered; its value is discarded.
      if(!timely()||!binding.check()||settled.kind!=='ok')throw refused();
      return (kind==='approval'?utility:settled.value) as T;
    }finally{
      binding.effectsOpen=false;
      if(binding.generation&&!generationSettled){
        quarantineLocalInference(binding.generation);uncertain=true;retire('stopped');
      }
      if(active.get(key)===binding)active.delete(key);bindings.delete(lease);clearTimeout(timer);
      root.signal.removeEventListener('abort',halt);
      k?.c.signal.removeEventListener('abort',halt);c.abort();
    }
  }
  async function work(k:Child){
    try{
      ensure(k);setPhase(k,'asking');const proposal=req(k,'propose');
      const reply=await phase('propose',k,l=>ask(proposal,l),Object.freeze({request:proposal}));ensure(k);
      if(!k.a.tool){k.output=readModelOnly(reply);k.source='model-only';setPhase(k,'complete');return;}
      checkProposal(reply,k.a);
      const tool=utilityTools[k.a.tool];
      const args=prepareUtilityInput(tool,{text:k.a.literal});
      if(!args||'error' in args)throw refused();
      setPhase(k,'approval');
      const approvalRequest=req(k,'propose');
      const utility=await phase('approval',k,l=>executeUtility(approvalRequest,l),Object.freeze({request:approvalRequest,approvalJson:args.json})) as unknown as CheckedUtilityOutcome;ensure(k);
      if(utility.kind==='not-granted'){setPhase(k,'denied');return;}
      const got=utility.result,text=k.a.literal!;
      const expected=k.a.tool==='Utility.wordCount'?text.trim().split(/\s+/u).length:
        text.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
      const result=dataRecord(got,['success','output','duration_ms']);
      if(!result||result.success!==true||typeof result.duration_ms!=='number'||!Number.isSafeInteger(result.duration_ms)||
        result.duration_ms<0||!Object.is(result.output,expected))throw refused();
      const observed=result.output as Output;
      setPhase(k,'observed');
      const answer=req(k,'answer',observed);
      const final=await phase('answer',k,l=>ask(answer,l),Object.freeze({request:answer}));ensure(k);
      checkAnswer(final,observed);k.output=observed;k.source='tool-observed';setPhase(k,'complete');
    }catch{if(live(k))setPhase(k,'failed');else stopChild(k);}
  }
  const outcome=(status:Exclude<Outcome['status'],'reviewed'>):Outcome=>Object.freeze({status});
  function consumeJoin(receipt:TeamJoinReceipt,currentPins:TeamOwnerPins):readonly Report[]|null{
    if(!finished||!ownerCurrent()||!samePins(pins,currentPins)||!heldJoin||heldJoin.receipt!==receipt||!ownerCurrent()||!heldJoin||heldJoin.receipt!==receipt)return null;
    const row=heldJoin;heldJoin=null;return row.rows;
  }
  const run=Object.freeze({views,dispose,
    // Read-only identity for this exact one-child plan or immutable report
    // object. A current lease belonging to another kernel or a copied
    // payload is not reviewable here. This never approves a phase.
    reviewIdentity(kind:'plan'|'join',payload:unknown,lease:TeamWorkerLease){
      const b=active.get(null);
      if(kids.length!==1||!b||b.lease!==lease||b.root!==kernelRoot||b.lease.kind!==kind||
        b.lease.member!==null||b.reviewedInput!==payload||!b.reviewedInput||!b.check()||active.get(null)!==b)return null;
      return Object.freeze({root:kernelRoot,member:kids[0].member,childId:kids[0].id});
    },
    subscribe(listener:()=>void):()=>void{
      if(disposed||typeof listener!=='function')return ()=>{};
      listeners.add(listener);return ()=>{listeners.delete(listener);};
    },
    // This is a one-shot local handoff to the trusted actual parent emitter,
    // NOT persistence. The caller must recheck its own exact beforePublish
    // receipt at the synchronous store boundary, never after an intervening await.
    takeReviewed(receipt:TeamJoinReceipt,currentPins:TeamOwnerPins):readonly Report[]|null{
      return consumeJoin(receipt,currentPins);
    },
    // Alternative one-time consumption of the SAME actual reviewed join.
    // The held adapter receives exact local parent provenance, not a second
    // publication receipt. Main must not publish or write from this alone.
    takeReviewedForWorkspace(receipt:TeamJoinReceipt,currentPins:TeamOwnerPins):TeamParentJoin|null{
      const rows=consumeJoin(receipt,currentPins);if(!rows)return null;
      const proof=Object.freeze({}) as TeamParentJoin;
      const identity:TeamParentJoinIdentity=Object.freeze({root:kernelRoot,sessionId,runId,endpoint,pins,signal,rows});
      parentJoins.set(proof,{identity,check:()=>finished&&ownerCurrent()&&!root.signal.aborted&&!signal.aborted});
      return proof;
    },
    stop(){retire('stopped');},
    stopChild(member:TeamMember){
      const k=kids.find(v=>v.member===member);if(reviewedPlan&&live()&&k)stopChild(k);
    },
    async run():Promise<Outcome>{
      if(started||finished)return outcome('failed');started=true;deadline=performance.now()+240_000;
      try{
        ensure();if(!localInferenceAvailable(endpoint))return outcome('recipient-blocked');
        const permitted=await phase('plan',null,l=>reviewPlan(plan,l),undefined,plan);ensure();
        if(permitted!==true){if(permitted!==false)throw refused();for(const k of kids)setPhase(k,'denied');return outcome('denied');}
        reviewedPlan=true;changed();
        // One actual local request at a time. Each member has private state
        // and an exact independent conversation; no sibling transcript copy.
        if(!paired){for(const k of kids){ensure();if(!k.c.signal.aborted)await work(k);}}
        else{
          // A must settle its proposal before B can start. Once A actually
          // claims its exact review effect, B may use the now-idle generation
          // lane while A awaits consent. An early A failure/denial also ends
          // the wait; genuine unknown retires the root and prevents B.
          const reviewEntered=new Promise<void>(resolve=>{firstReviewEntered=resolve;});
          const first=work(kids[0]);await Promise.race([first,reviewEntered]);
          firstReviewEntered=()=>{};
          const second=live()&&!kids[1].c.signal.aborted?work(kids[1]):Promise.resolve();
          // Never join or report root completion with a child phase unsettled.
          await Promise.all([first,second]);
        }
        ensure();const rows=Object.freeze(kids.map(report));
        const publish=await phase('join',null,l=>reviewJoin(rows,l),undefined,rows);ensure();
        if(publish!==true){if(publish!==false)throw refused();return outcome('withheld');}
        const receipt=Object.freeze({}) as TeamJoinReceipt;
        heldJoin=Object.freeze({receipt,rows});return Object.freeze({status:'reviewed',receipt});
      }catch{return outcome(uncertain?'uncertain':retired??'failed');}
      finally{finished=true;for(const k of kids)stopChild(k);}
    }
  });
  if(paired){
    const members=Object.freeze(kids.map(k=>Object.freeze({id:k.id,member:k.member,assignment:k.a})));
    pairKernels.set(run,Object.freeze({root:kernelRoot,members,review(kind,payload,lease){
      const b=active.get(null);
      return !!b&&b.root===kernelRoot&&b.lease===lease&&b.lease.kind===kind&&b.reviewedInput!==undefined&&b.reviewedInput===payload&&
        b.check()&&active.get(null)===b;
    }}));
  }
  return run;
}
