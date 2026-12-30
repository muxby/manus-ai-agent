// Held exact adapter for the real PermissionManager/PermissionPromptOverlay
// approval lane. No default runner calls prepareAssignedUtilityPermission.
// Renderer root/phase ownership and one trusted Allow event are NOT native
// RunGate proof or ED4 generation termination. Only the actual existing
// registry may consume the same combined lease; no default caller yet.
import type {Tool} from './types';
import type {RunScope} from './runScope';
import {ownedRunLifetimeCurrent,ownedRunnerControllerCurrent,subscribeOwnedRunRetirement} from './ownedRunStop';
import type {OwnedRunLifetime,OwnedRunnerController} from './ownedRunStop';
import {inspectHeldIndependentWorker} from './genuineTeamDefaultRoute';
import type {HeldIndependentUtilityCandidate} from './genuineTeamDefaultRoute';
import {claimTeamPhaseEffect} from './genuineTeamRuntime';
import type {TeamMember,TeamOwnerPins,TeamWorkerLease,TeamWorkerRequest} from './genuineTeamRuntime';
import type {TeamTool} from './genuineTeamContracts';
import {fileControlExposed} from '../lib/permissionControlExposure';

declare const reviewBrand:unique symbol;
export type AssignedUtilityReview=Readonly<{[reviewBrand]:true}>;
declare const captureBrand:unique symbol;
export type AssignedUtilityAllowCapture=Readonly<{[captureBrand]:true}>;
export type AssignedUtilityPreview=Readonly<{kind:'team-utility';review:AssignedUtilityReview;
  owner:string;ownerIdentity:object;childId:string;workerTitle:string;recipient:string;content:string}>;
export type AssignedUtilityPermissionRequest=Readonly<{toolName:TeamTool;category:'team:utility-once';
  actionDescription:string;signal:AbortSignal;onceOnly:true;preview:AssignedUtilityPreview}>;
export type AssignedUtilityBindingSource=Readonly<{candidate:HeldIndependentUtilityCandidate;request:TeamWorkerRequest;lease:TeamWorkerLease;
  root:Readonly<RunScope>;rootSignal:AbortSignal;lifetime:OwnedRunLifetime;runner:OwnedRunnerController;member:TeamMember;
  pins:TeamOwnerPins;endpoint:string;offered:()=>readonly Tool[];lookup:(name:string)=>Tool|undefined}>;
type BoundSource=AssignedUtilityBindingSource;
type Binding={readonly source:BoundSource;readonly request:AssignedUtilityPermissionRequest;readonly childId:string;
  state:'prepared'|'requested'|'allowed'|'permission-settled'|'dispatching'|'retired';checking:boolean;observing:boolean;remove:()=>void;retirement:Set<()=>void>;capture?:AssignedUtilityAllowCapture;accepted?:Capture};
export type AssignedUtilityControls=Readonly<{modal:HTMLDialogElement;button:HTMLButtonElement;field:HTMLTextAreaElement;
  worker:HTMLElement;recipient:HTMLElement;action:HTMLElement;tool:HTMLElement;title:HTMLElement}>;
type Capture=Readonly<{binding:Binding;event:Event;nativeCurrentTarget:Node;controls:AssignedUtilityControls;exposed:()=>boolean}>;
type ActivationPhase='capture'|'bubble';
const reviewBindings=new WeakMap<object,Binding>(),requests=new WeakMap<object,Binding>();
const signals=new WeakMap<object,Binding>(),usedLeases=new WeakSet<object>(),preparing=new WeakSet<object>();
const usedEvents=new WeakSet<object>(),captures=new WeakMap<object,Capture>();

function retire(b:Binding){
  if(b.state==='retired')return;
  b.state='retired';delete b.capture;delete b.accepted;
  if(signals.get(b.request.signal)===b)signals.delete(b.request.signal);
  try{b.remove();}catch{}
  const listeners=[...b.retirement];b.retirement.clear();
  for(const listener of listeners)try{listener();}catch{}
}
function unsettled(b:Binding){return b.state!=='retired';}
function exactRunner(s:BoundSource){return ownedRunLifetimeCurrent(s.lifetime,s.root)&&ownedRunnerControllerCurrent(s.runner,s.lifetime,s.root,s.rootSignal);}
function current(b:Binding){
  if(!unsettled(b))return false;
  if(b.checking){retire(b);return false;}
  b.checking=true;
  let okay=false;
  try{
    const s=b.source;
    if(s.rootSignal.aborted||s.lease.signal.aborted||!exactRunner(s))return false;
    const data=inspectHeldIndependentWorker(s.candidate,s.request,s.lease,s.root.sessionId,s.root.runId,s.member,
      s.pins,s.endpoint,s.offered(),s.lookup);
    const p=b.request.preview;
    okay=data?.kind==='approval-preview'&&data.childId===b.childId&&data.sessionId===s.root.sessionId&&
      data.runId===s.root.runId&&data.recipient===s.candidate.recipient&&data.title===p.workerTitle&&
      data.legacyPermissionData.toolName===b.request.toolName&&data.legacyPermissionData.signal===b.request.signal&&
      data.legacyPermissionData.preview.content===p.content&&
      !s.rootSignal.aborted&&!s.lease.signal.aborted&&exactRunner(s);
  }catch{}finally{b.checking=false;if(!okay)retire(b);}
  return okay&&unsettled(b);
}
// Exact renderer-root and actual held child approval phase only. Called
// by a future trusted runner/registry adapter, not queue data or model IDs.
export function prepareAssignedUtilityPermission(source:BoundSource):AssignedUtilityPermissionRequest|null{
  // Snapshot caller-provided references once. Root/child/current identity
  // is verified again at every boundary, not obtained from a callback string.
  let s:BoundSource;
  try{
    const {candidate,request,lease,root,rootSignal,lifetime,runner,member,pins,endpoint,offered,lookup}=source;
    const sid=Object.getOwnPropertyDescriptor(root,'sessionId'),rid=Object.getOwnPropertyDescriptor(root,'runId');
    if(!sid?.enumerable||!rid?.enumerable||!Object.hasOwn(sid,'value')||!Object.hasOwn(rid,'value')||
      typeof sid.value!=='string'||typeof rid.value!=='string')return null;
    s=Object.freeze({candidate,request,lease,root:Object.freeze({sessionId:sid.value,runId:rid.value}),
      rootSignal,lifetime,runner,member,pins,endpoint,offered,lookup});
  }catch{return null;}
  const {lease}=s;
  if(!lease||typeof lease!=='object'||usedLeases.has(lease))return null;
  if(preparing.has(lease)){usedLeases.add(lease);return null;}
  preparing.add(lease);
  let installed:Binding|undefined;
  try{
    if(lease.kind!=='approval'||lease.member!==s.member||!(lease.signal instanceof AbortSignal)||
      !(s.rootSignal instanceof AbortSignal)||lease.signal.aborted||s.rootSignal.aborted||
      !exactRunner(s))return null;
    const data=inspectHeldIndependentWorker(s.candidate,s.request,lease,s.root.sessionId,s.root.runId,s.member,
      s.pins,s.endpoint,s.offered(),s.lookup);
    if(data?.kind!=='approval-preview'||data.recipient!==s.candidate.recipient||usedLeases.has(lease)||
      !exactRunner(s)||lease.signal.aborted||s.rootSignal.aborted)return null;
    const review=Object.freeze({}) as AssignedUtilityReview;
    const recipient=`${data.recipient.provider}/${data.recipient.model} (${data.recipient.endpoint})`;
    const preview:AssignedUtilityPreview=Object.freeze({kind:'team-utility',review,owner:s.root.sessionId,ownerIdentity:s.pins.owner,childId:data.childId,
      workerTitle:data.title,recipient,content:data.legacyPermissionData.preview.content});
    const exact:AssignedUtilityPermissionRequest=Object.freeze({toolName:data.legacyPermissionData.toolName,category:'team:utility-once',
      actionDescription:'execute the exact local utility for the assigned helper',signal:lease.signal,onceOnly:true,preview});
    let offRoot:()=>void=()=>{};
    const halt=()=>retire(binding);
    const binding:Binding={source:s,request:exact,childId:data.childId,state:'prepared',checking:false,observing:false,retirement:new Set(),remove:()=>{
      lease.signal.removeEventListener('abort',halt);s.rootSignal.removeEventListener('abort',halt);
      const remove=offRoot;offRoot=()=>{};remove();
    }};
    installed=binding;usedLeases.add(lease);reviewBindings.set(review,binding);requests.set(exact,binding);
    lease.signal.addEventListener('abort',halt,{once:true});s.rootSignal.addEventListener('abort',halt,{once:true});
    offRoot=subscribeOwnedRunRetirement(s.lifetime,halt);
    if(!current(binding)){binding.remove();return null;}
    return exact;
  }catch{if(installed)retire(installed);return null;}finally{preparing.delete(lease);}
}
// PermissionManager calls this only in its specialized, one-use lane. No
// caller-created lookalike request, remembered grant or legacy preview wins.
export function beginAssignedUtilityRequest(toolName:string,category:string,actionDescription:string,
  signal:AbortSignal|undefined,onceOnly:boolean,preview:unknown):AssignedUtilityPermissionRequest|null{
  let b:Binding|undefined;
  try{
    if(!preview||typeof preview!=='object')return null;
    const d=Object.getOwnPropertyDescriptor(preview,'review');
    if(!d?.enumerable||!Object.hasOwn(d,'value'))return null;
    b=reviewBindings.get(d.value);
    if(!b||b.state!=='prepared'||preview!==b.request.preview||toolName!==b.request.toolName||
      category!==b.request.category||actionDescription!==b.request.actionDescription||signal!==b.request.signal||onceOnly!==true||
      !current(b)||b.state!=='prepared')return null;
    // Only one exact pending approval per phase signal, no replacement.
    if(signals.has(b.request.signal)){retire(b);return null;}
    b.state='requested';signals.set(b.request.signal,b);return b.request;
  }catch{if(b)retire(b);return null;}
}
export function assignedUtilityRequestCurrent(request:unknown):boolean{
  if(!request||typeof request!=='object')return false;
  const b=requests.get(request);
  return !!b&&(b.state==='requested'||b.state==='allowed')&&current(b);
}
function rootAndSignalsCurrent(b:Binding){
  const s=b.source;
  return unsettled(b)&&!s.rootSignal.aborted&&!s.lease.signal.aborted&&exactRunner(s);
}
function exactControls(a:AssignedUtilityControls,b:AssignedUtilityControls){
  return a.modal===b.modal&&a.button===b.button&&a.field===b.field&&a.worker===b.worker&&a.recipient===b.recipient&&
    a.action===b.action&&a.tool===b.tool&&a.title===b.title;
}
// The browser's isTrusted bit survives dispatch. Bind the exact native
// listener root and require that SAME event still be actively propagating
// in the expected phase. React's delegated currentTarget is the listener
// root here; the overlay independently binds its currentTarget button.
function activeEvent(c:Capture,phase:ActivationPhase){
  const {event,nativeCurrentTarget,controls}=c;
  return event instanceof Event&&event.type==='click'&&event.isTrusted===true&&
    (phase==='capture'?(event.eventPhase===Event.CAPTURING_PHASE||event.eventPhase===Event.AT_TARGET):
      (event.eventPhase===Event.BUBBLING_PHASE||event.eventPhase===Event.AT_TARGET))&&
    nativeCurrentTarget instanceof Node&&event.currentTarget===nativeCurrentTarget&&nativeCurrentTarget.isConnected&&
    nativeCurrentTarget.contains(controls.button)&&event.target instanceof Node&&controls.button.contains(event.target);
}
function displayed(b:Binding,event:Event,c:AssignedUtilityControls){
  try{
    const {modal,button,field,worker,recipient,action,tool,title}=c,p=b.request.preview;
    if(typeof document==='undefined'||document.hidden||document.visibilityState!=='visible'||!document.hasFocus()||
      !(modal instanceof HTMLDialogElement)||!(button instanceof HTMLButtonElement)||!(field instanceof HTMLTextAreaElement)||
      !modal.isConnected||!modal.open||!modal.matches(':modal')||button.disabled||!field.readOnly||field.disabled||
      !(event.target instanceof Node)||!button.contains(event.target)||button.children.length!==2||button.children[0]!==title||
      button.children[1].tagName!=='SPAN'||button.children[1].childElementCount!==0||
      button.children[1].textContent!=='Ask again next time'||
      ![button,field,worker,recipient,action,tool,title].every(node=>node.isConnected&&node.ownerDocument===document&&modal.contains(node))||
      [field,worker,recipient,action,tool,title].some(node=>node.childElementCount!==0))return false;
    return field.value===p.content&&worker.textContent===p.workerTitle+' ('+p.childId+')'&&recipient.textContent===p.recipient&&
      action.textContent===b.request.actionDescription&&tool.textContent===b.request.toolName&&title.textContent==='Allow once';
  }catch{return false;}
}
function finalNativeEvidence(c:Capture,phase:ActivationPhase){
  const {modal,button,field,worker,recipient,action,tool,title}=c.controls;
  // The shared existing geometry helper performs actual DOM observation,
  // not another caller-provided exposure or registry/owner callback.
  return activeEvent(c,phase)&&displayed(c.binding,c.event,c.controls)&&
    [worker,recipient,field,button,action,tool,title].every(node=>fileControlExposed(node,modal))&&
    displayed(c.binding,c.event,c.controls)&&rootAndSignalsCurrent(c.binding)&&activeEvent(c,phase);
}
function evidence(c:Capture,phase:ActivationPhase){
  // Caller-supplied exposure can synchronously mutate the static registry,
  // child lease or DOM. Complete full current projection AFTER it, then
  // recheck actual native DOM/geometry/event/root only. No further external
  // registry or exposure callback is allowed to grant this boundary.
  const b=c.binding;
  if(b.observing){retire(b);return false;}
  if(!unsettled(b))return false;
  b.observing=true;
  try{return activeEvent(c,phase)&&displayed(b,c.event,c.controls)&&c.exposed()===true&&
    current(b)&&finalNativeEvidence(c,phase);}
  catch{return false;}
  finally{b.observing=false;}
}
// Actual overlay additionally verifies exact current pending/modal refs.
// This opaque capture is usable only during the SAME active native click,
// not from retained genuine event objects after dispatch has ended.
export function captureAssignedUtilityAllow(request:unknown,event:Event,controls:AssignedUtilityControls,exposed:()=>boolean):AssignedUtilityAllowCapture|null{
  try{
    if(!request||typeof request!=='object'||typeof exposed!=='function'||!(event instanceof Event)||event.type!=='click'||event.isTrusted!==true||usedEvents.has(event))return null;
    const b=requests.get(request),nativeCurrentTarget=event.currentTarget;
    if(!b||b.state!=='requested'||b.capture||!(nativeCurrentTarget instanceof Node))return null;
    const exact=Object.freeze({...controls});
    const proof:Capture=Object.freeze({binding:b,event,nativeCurrentTarget,controls:exact,exposed});
    if(!activeEvent(proof,'capture')||usedEvents.has(event)||b.state!=='requested'||b.capture)return null;
    // Reserve the actual event before invoking arbitrary host callbacks;
    // reentrant capture may not mint or replace another event receipt.
    usedEvents.add(event);
    if(!evidence(proof,'capture')||b.state!=='requested'||b.capture)return null;
    const receipt=Object.freeze({}) as AssignedUtilityAllowCapture;
    b.capture=receipt;captures.set(receipt,proof);return receipt;
  }catch{return null;}
}
export function acceptAssignedUtilityTrustedAllow(request:unknown,event:Event,receipt:AssignedUtilityAllowCapture,
  controls:AssignedUtilityControls):boolean{
  if(!request||typeof request!=='object')return false;
  const b=requests.get(request),captured=captures.get(receipt);
  if(!b||!captured||b.capture!==receipt||captured.binding!==b)return false;
  delete b.capture;captures.delete(receipt);
  if(captured.event!==event||!exactControls(captured.controls,controls)||b.state!=='requested'||
    !evidence(captured,'bubble')||b.state!=='requested')return false;
  const s=b.source;
  // Exact one-use review and decision at the real validated event boundary,
  // not at queue insertion or from an arbitrary PermissionManager response.
  if(!claimTeamPhaseEffect(s.lease,s.root.sessionId,s.root.runId,'approval',s.member,s.pins,s.endpoint,'review',s.request)||
    !current(b)||!claimTeamPhaseEffect(s.lease,s.root.sessionId,s.root.runId,'approval',s.member,s.pins,s.endpoint,'decision',s.request)||
    !evidence(captured,'bubble')||b.state!=='requested'){retire(b);return false;}
  // Retain exact actual event/controls until PermissionManager consumes
  // the same synchronous native listener callback; Event.NONE is refused.
  b.accepted=captured;b.state='allowed';return true;
}
// PermissionManager must confirm this exact event receipt in addition to
// its own once-only response. Consuming only acknowledges approval-phase
// settlement, not by itself a dispatch or actual provider completion.
export function consumeAssignedUtilityAllow(request:unknown):boolean{
  if(!request||typeof request!=='object')return false;
  const b=requests.get(request);
  if(!b||b.state!=='allowed'||!b.accepted||!evidence(b.accepted,'bubble')||b.state!=='allowed')return false;
  // The exact permission and subsequent actual registry dispatch remain
  // on this SAME live combined lease. Keep its root/phase retirement
  // listeners until the registry settles or the lease ends.
  b.state='permission-settled';delete b.capture;delete b.accepted;
  if(signals.get(b.request.signal)===b)signals.delete(b.request.signal);
  b.retirement.clear();return true;
}
export function subscribeAssignedUtilityRetirement(request:unknown,listener:()=>void):()=>void{
  const b=request&&typeof request==='object'?requests.get(request):undefined;
  if(!b||(b.state!=='requested'&&b.state!=='allowed')||!current(b)){
    try{listener();}catch{}return ()=>{};
  }
  b.retirement.add(listener);return ()=>{b.retirement.delete(listener);};
}
export function retireAssignedUtilityRequest(request:unknown):void{
  if(!request||typeof request!=='object')return;
  const b=requests.get(request);if(b)retire(b);
}
// Exact pending child signal for the EXISTING root Stop task control. This
// is neither a child terminal receipt nor a second native abort command.
export function ownsAssignedUtilityStopSignal(signal:AbortSignal|undefined,scope:RunScope,rootSignal:AbortSignal):boolean{
  if(!signal||signal.aborted||rootSignal.aborted)return false;
  const b=signals.get(signal);
  if(!b||(b.state!=='requested'&&b.state!=='allowed')||b.source.rootSignal!==rootSignal||
    b.source.root.sessionId!==scope.sessionId||b.source.root.runId!==scope.runId)return false;
  // Presentation queries may run during React render. This read-only Stop
  // ownership check does not prompt, project a model phase or retire state.
  return exactRunner(b.source)&&signals.get(signal)===b&&
    !signal.aborted&&!rootSignal.aborted;
}

// Exact permission-state operations for the actual private ToolRegistry
// closure. These do not mint registry origins, callable wrappers, terminal
// receipts or an observation proof. A renderer caller could discard this
// genuine one-shot consent; it cannot fabricate a registry result with it.
export function assignedUtilityCombinedCurrent(request:unknown,state:'prepared'|'permission-settled'|'dispatching'):boolean{
  const b=request&&typeof request==='object'?requests.get(request):undefined;
  return !!b&&b.state===state&&current(b)&&b.state===state;
}
export function consumeAssignedUtilityPermissionSettlement(request:unknown):boolean{
  const b=request&&typeof request==='object'?requests.get(request):undefined;
  if(!b||b.state!=='permission-settled'||!current(b)||b.state!=='permission-settled')return false;
  b.state='dispatching';return true;
}
