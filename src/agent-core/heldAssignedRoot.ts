// Actual selected-run ownership preflight, still HELD. This module does
// not create a worker, open a dialog, send a model request, admit ED4
// inference or select a default route.
import {useAgentStore,outputSessionOwner} from '../store/useAgentStore';
import {useTaskQueueStore,taskRequiresAttachmentSelection} from '../store/useTaskQueueStore';
import type {TaskQueueItem} from '../store/useTaskQueueStore';
import {useSettingsStore} from '../store/useSettingsStore';
import {BUILT_IN_AGENT_PROFILES,useAgentProfileStore} from '../store/useAgentProfileStore';
import {composerBriefHasCanonicalAssignedContext} from './composerBrief';
import {composerDrafts,uniqueDraftOwner} from '../lib/composerDrafts';
import {getWorkspace,subscribeWorkspace} from '../tools/workspace';
import {getOutputFolder,subscribeOutputFolder} from '../tools/workspace/output';
import * as attachmentGrants from '../tools/attachments';
import * as noteGrants from '../tools/memoryNotes';
import {globalRegistry} from '../tools/registry';
import {providerRegistry} from '../providers/ProviderRegistry';
import {DEFAULT_OLLAMA_ENDPOINT,localOllamaEndpoint,resolveOllamaEndpointChoice,selectedOllamaTag} from '../providers/localOllama';
import {matchingRunningTask} from './queueDispatch';
import {prepareHeldIndependentUtility,prepareHeldCountPairSourceData,inspectHeldNativeProposalCorrelation} from './genuineTeamDefaultRoute';
import type {HeldIndependentUtilityCandidate,HeldCountPairSourceData,HeldNativeProposalCorrelation} from './genuineTeamDefaultRoute';
import {ownedRunnerControllerCurrent,subscribeOwnedRunRetirement} from './ownedRunStop';
import type {OwnedRunLifetime,OwnedRunnerController} from './ownedRunStop';
import type {RunScope} from './runScope';
import type {ModelConfig} from './types';
import type {TeamOwnerPins,TeamKernelRoot,TeamWorkerRequest,TeamWorkerLease} from './genuineTeamRuntime';

type SelectedRootInput=Readonly<{root:Readonly<RunScope>;rootSignal:AbortSignal;lifetime:OwnedRunLifetime;runner:OwnedRunnerController;
  queueItem:TaskQueueItem;checkedLocal:ModelConfig;candidateConfigs:readonly ModelConfig[];stillCurrent:()=>boolean}>;
declare const heldRootBrand:unique symbol;
export type HeldAssignedRoot=Readonly<{[heldRootBrand]:true;candidate:HeldIndependentUtilityCandidate;pins:TeamOwnerPins;
  current:(pins:TeamOwnerPins)=>boolean;subscribeRetire:(pins:TeamOwnerPins,retire:()=>void)=>()=>void;dispose:()=>void}>;
declare const heldPairSourceBrand:unique symbol;
export type HeldCountPairSource=Readonly<{[heldPairSourceBrand]:true;data:HeldCountPairSourceData;pins:TeamOwnerPins;
  current:(pins:TeamOwnerPins)=>boolean;subscribeRetire:(pins:TeamOwnerPins,retire:()=>void)=>()=>void;dispose:()=>void}>;
const pairSources=new WeakMap<object,Readonly<{scope:RunScope;rootSignal:AbortSignal;lifetime:OwnedRunLifetime;runner:OwnedRunnerController;source:HeldCountPairSource}>>();
const roots=new WeakMap<object,Readonly<{scope:RunScope;rootSignal:AbortSignal;lifetime:OwnedRunLifetime;runner:OwnedRunnerController;route:HeldAssignedRoot}>>();
// One exact runner receipt can be bound only once per OwnedStop entry
// (ownedRunStop binds at most one controller receipt to that entry). The
// reservation is never cleared on refusal, retirement, disposal or ABA.
// Weak identity avoids visible IDs and does not retain dead root records.
const reservedRunnerRoots=new WeakSet<OwnedRunnerController>();
type Selected=Readonly<{model:string;endpoint:string;maxTokens:number;temperature:number}>;
function samePins(a:TeamOwnerPins,b:TeamOwnerPins){
  try{return a.owner===b.owner&&a.recipient===b.recipient&&a.queue===b.queue&&a.storage===b.storage;}catch{return false;}
}
function normalizedSelection(model:unknown,access:unknown,defaultEndpoint:string,selected:Selected):boolean{
  try{
    if(!model||typeof model!=='object'||!['provider','model','baseUrl','maxTokens','temperature'].every(key=>
      key==='baseUrl'||Object.hasOwn(model,key)))return false;
    const config=model as ModelConfig;
    if(access!==undefined&&access!==null&&(typeof access!=='object'||Array.isArray(access)))return false;
    const point=access&&typeof access==='object'?(access as Record<string,unknown>).ollama:undefined;
    const endpoint=resolveOllamaEndpointChoice(point,config.baseUrl,defaultEndpoint);
    return config.provider==='ollama'&&selectedOllamaTag(config.model)===selected.model&&endpoint.ok&&endpoint.endpoint===selected.endpoint&&
      config.maxTokens===selected.maxTokens&&config.temperature===selected.temperature;
  }catch{return false;}
}
// Read exactly public selected preference fields from the same storage
// used by useAgentRunner. Do not retain, compare or transfer raw bytes or
// unrelated/obsolete credential-bearing fields. Legacy-only setup is
// conservatively outside this first narrow route.
function persistedSelection(defaultEndpoint:string,selected:Selected):boolean{
  try{
    const raw=localStorage.getItem('ai-agent-settings');if(raw===null)return false;
    const value=JSON.parse(raw);
    return !!value?.state&&normalizedSelection(value.state.modelConfig,value.state.providerAccessPoints,defaultEndpoint,selected);
  }catch{return false;}
}
const auto=BUILT_IN_AGENT_PROFILES.find(profile=>profile.id==='auto');
const autoSnapshot=auto?Object.freeze({id:auto.id,name:auto.name,description:auto.description,instructions:auto.instructions,
  mode:auto.defaultMode,context:Object.freeze([...auto.defaultContext]),builtIn:auto.isBuiltIn}):undefined;
const autoLine=autoSnapshot?'Agent profile: '+autoSnapshot.name+' - '+autoSnapshot.instructions:'';
function exactAutoProfile(state:ReturnType<typeof useAgentProfileStore.getState>):boolean{
  const matches=state.profiles.filter(profile=>profile.id==='auto'),profile=matches[0],expected=autoSnapshot;
  return !!expected&&expected.builtIn===true&&state.activeProfileId==='auto'&&matches.length===1&&profile.isBuiltIn===true&&
    profile.name===expected.name&&profile.description===expected.description&&profile.instructions===expected.instructions&&
    profile.defaultMode===expected.mode&&Array.isArray(profile.defaultContext)&&profile.defaultContext.length===expected.context.length&&
    profile.defaultContext.every((value,index)=>value===expected.context[index]);
}
const retiredNoop=()=>{};
export function bindHeldSelectedAssignedRoot(input:SelectedRootInput):HeldAssignedRoot|null{
  // Refused/malformed adapters and shutdown stores cannot throw through the
  // normal composer runner. Reservation still occurs before consulting them.
  try{return bindSelectedRoot(input,'single');}catch{return null;}
}
// Caller must first choose the matching intent WITHOUT effects. A failed
// single or pair binding burns the same actual renderer attempt: do not try
// a second mode after refusal. This source is inert and mints no child.
export function bindHeldSelectedCountPairSource(input:SelectedRootInput):HeldCountPairSource|null{
  try{return bindSelectedRoot(input,'pair');}catch{return null;}
}
function bindSelectedRoot(input:SelectedRootInput,mode:'single'):HeldAssignedRoot|null;
function bindSelectedRoot(input:SelectedRootInput,mode:'pair'):HeldCountPairSource|null;
function bindSelectedRoot(input:SelectedRootInput,mode:'single'|'pair'):HeldAssignedRoot|HeldCountPairSource|null{
  // Trusted root callback from the actual runner after its EXISTING local
  // availability check. Selected config is not native/ED4 admission proof.
  // The actual runner supplies a plain own-data adapter record. Reserve its
  // snapshotted receipt before reading scope/lifetime or invoking ANY of
  // the external preflight predicates/lookups. Incorrect or stale input
  // burns its attempted receipt too; never retry a refused exact root.
  let runner:OwnedRunnerController;
  try{
    const field=Object.getOwnPropertyDescriptor(input,'runner');
    if(!field||!Object.hasOwn(field,'value')||!field.value||typeof field.value!=='object'||reservedRunnerRoots.has(field.value))return null;
    runner=field.value;reservedRunnerRoots.add(runner);
  }catch{return null;}
  const {root:raw,rootSignal,lifetime,queueItem,checkedLocal,candidateConfigs,stillCurrent}=input;
  let root:RunScope;
  try{root=Object.freeze({sessionId:raw.sessionId,runId:raw.runId});}catch{return null;}
  let rootLive=false;
  try{rootLive=ownedRunnerControllerCurrent(runner,lifetime,root,rootSignal)&&stillCurrent();}catch{return null;}
  if(typeof window==='undefined'||typeof document==='undefined'||!root.sessionId||!root.runId||!rootLive||
    !queueItem||queueItem.sessionId!==root.sessionId||queueItem.historyIsolated!==true||queueItem.profileId!=='auto'||!autoLine||!composerBriefHasCanonicalAssignedContext(queueItem.payload,autoLine)||
    queueItem.requiresLocalNote!==undefined||taskRequiresAttachmentSelection(queueItem)||
    !Number.isSafeInteger(queueItem.attempts)||queueItem.attempts<1||
    candidateConfigs.length!==1||candidateConfigs[0]!==checkedLocal||checkedLocal.provider!=='ollama'||checkedLocal.apiKey!==''||
    typeof checkedLocal.baseUrl!=='string'||typeof checkedLocal.maxTokens!=='number'||!Number.isSafeInteger(checkedLocal.maxTokens)||checkedLocal.maxTokens<1||checkedLocal.maxTokens>0xffffffff||
    typeof checkedLocal.temperature!=='number'||!Number.isFinite(checkedLocal.temperature)||checkedLocal.temperature<0||checkedLocal.temperature>2)return null;
  let selected:Selected;
  try{
    const endpoint=localOllamaEndpoint(checkedLocal.baseUrl);
    if(endpoint!==checkedLocal.baseUrl||selectedOllamaTag(checkedLocal.model)!==checkedLocal.model)return null;
    selected=Object.freeze({model:checkedLocal.model,endpoint,maxTokens:checkedLocal.maxTokens,temperature:checkedLocal.temperature});
  }catch{return null;}
  const {sessionId}=root,identity=Object.freeze({id:queueItem.id,sessionId,payload:queueItem.payload,historyIsolated:true as const}),attempt=queueItem.attempts;
  // These feature-owned grant/registry observers may not be installed in
  // a partial build. Absence is not evidence of no current private grant.
  // Refuse this exact root permanently rather than falling back or polling.
  if(!('hasTaskAttachmentGrant' in attachmentGrants)||typeof attachmentGrants.hasTaskAttachmentGrant!=='function'||
    !('subscribeAttachmentGrantStage' in attachmentGrants)||typeof attachmentGrants.subscribeAttachmentGrantStage!=='function'||
    !('hasTaskMemoryNoteGrant' in noteGrants)||typeof noteGrants.hasTaskMemoryNoteGrant!=='function'||
    !('subscribeMemoryNoteGrantStage' in noteGrants)||typeof noteGrants.subscribeMemoryNoteGrantStage!=='function'||
    !('captureAssignedRegistryRevision' in globalRegistry)||typeof globalRegistry.captureAssignedRegistryRevision!=='function')return null;
  const {hasTaskAttachmentGrant,subscribeAttachmentGrantStage}=attachmentGrants;
  const {hasTaskMemoryNoteGrant,subscribeMemoryNoteGrantStage}=noteGrants;
  const defaultEndpoint=providerRegistry.getProvider('ollama')?.baseUrl??DEFAULT_OLLAMA_ENDPOINT;
  const registry=globalRegistry.captureAssignedRegistryRevision() as Readonly<{
    current:()=>boolean;subscribeRetire:(retire:()=>void)=>()=>void;
  }>;
  if(!registry||!Object.isFrozen(registry)||typeof registry.current!=='function'||typeof registry.subscribeRetire!=='function')return null;
  const agent=useAgentStore.getState(),owner=outputSessionOwner(agent.sessions,sessionId),draft=composerDrafts.getScope();
  const queue=useTaskQueueStore.getState(),settings=useSettingsStore.getState(),profiles=useAgentProfileStore.getState();
  if(!owner)return null;
  const sameOwner=(state:ReturnType<typeof useAgentStore.getState>)=>state.view==='workspace'&&state.currentSessionId===sessionId&&
    uniqueDraftOwner(state.currentSessionId,state.sessions)===sessionId&&outputSessionOwner(state.sessions,sessionId)===owner;
  const sameQueue=(state:ReturnType<typeof useTaskQueueStore.getState>)=>state.runnerEnabled&&matchingRunningTask(state.tasks,identity)===queueItem&&
    queueItem.attempts===attempt&&queueItem.profileId==='auto'&&queueItem.requiresLocalNote===undefined&&!taskRequiresAttachmentSelection(queueItem);
  const sameSettings=(state:ReturnType<typeof useSettingsStore.getState>)=>state.modelConfig===settings.modelConfig&&
    state.providerAccessPoints===settings.providerAccessPoints&&state.fallbackProviderIds===settings.fallbackProviderIds;
  const sameProfile=(state:ReturnType<typeof useAgentProfileStore.getState>)=>state.profiles===profiles.profiles&&
    state.activeProfileId===profiles.activeProfileId&&exactAutoProfile(state);
  const noPrivateSelection=()=>!getWorkspace(sessionId)&&!getOutputFolder(sessionId)&&
    hasTaskAttachmentGrant(identity.id)===false&&hasTaskMemoryNoteGrant(identity.id)===false;
  let pins:TeamOwnerPins|undefined;
  let retired=false,checking=false;const listeners=new Set<()=>void>(),removers:(()=>void)[]=[];
  function retire(){
    if(retired)return;retired=true;
    for(const remove of removers.splice(0))try{remove();}catch{}
    const callbacks=[...listeners];listeners.clear();
    for(const cb of callbacks)try{cb();}catch{}
  }
  function install(remove:()=>void){if(retired){try{remove();}catch{}}else removers.push(remove);}
  function current(received:TeamOwnerPins):boolean{
    if(retired||!pins||!samePins(pins,received))return false;
    if(checking){retire();return false;}
    checking=true;let okay=false;
    try{
      const a=useAgentStore.getState(),q=useTaskQueueStore.getState(),m=useSettingsStore.getState(),p=useAgentProfileStore.getState();
      okay=!document.hidden&&document.visibilityState==='visible'&&sameOwner(a)&&sameQueue(q)&&sameSettings(m)&&sameProfile(p)&&
        composerDrafts.getScope()===draft&&composerDrafts.isCurrent(draft)&&registry.current()&&noPrivateSelection()&&
        (providerRegistry.getProvider('ollama')?.baseUrl??DEFAULT_OLLAMA_ENDPOINT)===defaultEndpoint&&
        normalizedSelection(m.modelConfig,m.providerAccessPoints,defaultEndpoint,selected)&&stillCurrent()&&
        persistedSelection(defaultEndpoint,selected)&&ownedRunnerControllerCurrent(runner,lifetime,root,rootSignal)&&
        useAgentStore.getState()===a&&useTaskQueueStore.getState()===q&&useSettingsStore.getState()===m&&useAgentProfileStore.getState()===p&&
        composerDrafts.getScope()===draft&&registry.current()&&!rootSignal.aborted;
    }catch{}finally{checking=false;}
    if(!okay)retire();return okay&&!retired;
  }
  function subscribeRetire(received:TeamOwnerPins,callback:()=>void){
    if(!pins||!samePins(pins,received)||!current(received)){try{callback();}catch{}return retiredNoop;}
    listeners.add(callback);return ()=>{listeners.delete(callback);};
  }
  // Install transition observers BEFORE any candidate parser/lookup/raw
  // storage/selection callbacks. A candidate is never rebound after an
  // observed A -> B -> A during preflight, including synchronous events.
  const observed=()=>{if(pins)current(pins);};
  try{
    install(useAgentStore.subscribe((next,previous)=>{
      try{if(!sameOwner(next)||!sameOwner(previous))retire();else observed();}catch{retire();}
    }));
    install(useTaskQueueStore.subscribe((next,previous)=>{
      try{if(!sameQueue(next)||!sameQueue(previous))retire();else observed();}catch{retire();}
    }));
    install(useSettingsStore.subscribe((next,previous)=>{
      try{if(!sameSettings(next)||!sameSettings(previous))retire();else observed();}catch{retire();}
    }));
    install(useAgentProfileStore.subscribe((next,previous)=>{
      try{if(!sameProfile(next)||!sameProfile(previous))retire();else observed();}catch{retire();}
    }));
    install(composerDrafts.subscribe(()=>{if(composerDrafts.getScope()!==draft)retire();else observed();}));
    install(subscribeWorkspace(retire));install(subscribeOutputFolder(retire));
    install(subscribeAttachmentGrantStage(taskId=>{if(taskId===identity.id)retire();}));
    install(subscribeMemoryNoteGrantStage(taskId=>{if(taskId===identity.id)retire();}));
    install(registry.subscribeRetire(retire));install(subscribeOwnedRunRetirement(lifetime,retire));
    rootSignal.addEventListener('abort',retire,{once:true});install(()=>rootSignal.removeEventListener('abort',retire));
    const storage=(event:StorageEvent)=>{if(event.key===null||['ai-agent-settings','manus-model-config','manus-task-queue-store','manus-agent-store','manus-agent-profiles'].includes(event.key))retire();};
    const visibility=()=>{if(document.hidden||document.visibilityState!=='visible')retire();else observed();};
    window.addEventListener('storage',storage);install(()=>window.removeEventListener('storage',storage));
    document.addEventListener('visibilitychange',visibility);install(()=>document.removeEventListener('visibilitychange',visibility));
    window.addEventListener('pagehide',retire);install(()=>window.removeEventListener('pagehide',retire));
    if(retired||!sameOwner(agent)||!sameQueue(queue)||!sameProfile(profiles)||draft.owner!==sessionId||!composerDrafts.isCurrent(draft)||
      !registry.current()||!normalizedSelection(settings.modelConfig,settings.providerAccessPoints,defaultEndpoint,selected)||
      !persistedSelection(defaultEndpoint,selected)||!noPrivateSelection()){retire();return null;}
    if(mode==='pair'){
      // Same selected document, one checked provider, scopes and observers
      // as the existing single route; both counts share one recipient object.
      const data=prepareHeldCountPairSourceData(identity.payload,Object.freeze({provider:'ollama',model:selected.model,endpoint:selected.endpoint}),
        globalRegistry.getAll(),name=>!retired&&registry.current()?globalRegistry.getByName(name):undefined);
      if(!data||retired){retire();return null;}
      pins=Object.freeze({owner,recipient:data.recipient,queue:queueItem,storage:Object.freeze({})});
      if(!current(pins))return null;
      const source=Object.freeze({data,pins,current,subscribeRetire,dispose:retire}) as HeldCountPairSource;
      pairSources.set(source,Object.freeze({scope:root,rootSignal,lifetime,runner,source}));return source;
    }
    const made=prepareHeldIndependentUtility(Object.freeze({payload:identity.payload,source:'verified-composer-queue' as const,
      historyIsolated:true,attachmentBound:false,noteBound:false,privateFileBound:false,readWorkspaceSelected:false,outputFolderSelected:false,
      local:Object.freeze({provider:'ollama',model:selected.model,endpoint:selected.endpoint}),candidateCount:1}),
      globalRegistry.getAll(),name=>!retired&&registry.current()?globalRegistry.getByName(name):undefined);
    if(retired||made.kind!=='held-candidate'){retire();return null;}
    const candidate=made.candidate;
    pins=Object.freeze({owner,recipient:candidate.recipient,queue:queueItem,storage:Object.freeze({})});
    if(!current(pins))return null;
    const route=Object.freeze({candidate,pins,current,subscribeRetire,dispose:retire}) as HeldAssignedRoot;
    roots.set(route,Object.freeze({scope:root,rootSignal,lifetime,runner,route}));return route;
  }catch{retire();return null;}
}
// Only the actual root callback may use its exact assembled route. Copying
// a shape, reusing a visible run ID or substituting candidate/pins cannot
// reach the production assigned registry through that callback.
export function heldAssignedRootCurrent(route:HeldAssignedRoot,scope:RunScope,signal:AbortSignal,lifetime:OwnedRunLifetime,runner:OwnedRunnerController):boolean{
  const record=roots.get(route);
  return !!record&&record.route===route&&record.scope.sessionId===scope.sessionId&&record.scope.runId===scope.runId&&
    record.rootSignal===signal&&record.lifetime===lifetime&&record.runner===runner&&route.current(route.pins);
}

// A shaped or single-mode object cannot stand in for the exact pair source.
// This read never issues a pair plan, native member, phase permit or grant.
export function heldCountPairSourceCurrent(source:HeldCountPairSource,scope:RunScope,signal:AbortSignal,lifetime:OwnedRunLifetime,runner:OwnedRunnerController):boolean{
  const record=pairSources.get(source);
  return !!record&&record.source===source&&record.scope.sessionId===scope.sessionId&&record.scope.runId===scope.runId&&
    record.rootSignal===signal&&record.lifetime===lifetime&&record.runner===runner&&source.current(source.pins);
}

// Source-only, untrusted correlation projection for a future native broker.
// Native must resolve its own actual accepted root/member/selection. No
// endpoint, model, renderer prompt/result or permission is transferred.
// There is deliberately no corresponding pair/approval/answer/IPC path.
export function inspectHeldSelectedNativeProposalCorrelation(route:HeldAssignedRoot,scope:RunScope,signal:AbortSignal,
  lifetime:OwnedRunLifetime,runner:OwnedRunnerController,kernel:TeamKernelRoot,request:TeamWorkerRequest,lease:TeamWorkerLease):HeldNativeProposalCorrelation|null{
  try{
    const record=roots.get(route);
    const live=()=>heldAssignedRootCurrent(route,scope,signal,lifetime,runner);
    if(!record||!live())return null;
    const member=Object.getOwnPropertyDescriptor(lease,'member');
    if(!member||!Object.hasOwn(member,'value')||!member.value)return null;
    const {candidate,pins}=route;
    return inspectHeldNativeProposalCorrelation(candidate,request,lease,record.scope.sessionId,record.scope.runId,
      member.value,pins,candidate.recipient.endpoint,globalRegistry.getAll(),name=>live()?globalRegistry.getByName(name):undefined,
      kernel,live);
  }catch{return null;}
}
