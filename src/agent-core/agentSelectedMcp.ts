import {parseSelectedActionProposal,selectedActionProposalMessages} from './selectedActionProposal';
import {prepareSelectedMcpResultReview,discardSelectedMcpResultReview,executeSelectedMcpResultReview} from './mcp/selectedResultInterpretation';
import {createSelectedResultLedger} from './agentSelectedMcpReceipt';
import {isTransferredPluginInput,useTransferredPluginInput,type TransferredPluginInput} from './plugins/LocalTextPlugin';
import {isInstalledTransfer,installedTransferCurrent,watchInstalledTransfer,executeInstalledTransfer,installationDisclosure,type TransferredInstalledRecipe} from './plugins/installedTextRecipes';
import {selectedPluginName,selectedPluginStopped,selectedPluginDenied} from './agentSelectedMcpTool';
import {selectedDocument,SelectedDocumentReader,type DocumentChoice,type ReadReview} from '../tools/browser/SelectedDocumentReader';
import {prepareDocumentTransfer,discardDocumentTransfer,executeDocumentTransfer} from '../tools/browser/DocumentInterpretation';
import {selectedDocumentName,selectedDocumentDenied,selectedDocumentStopped,selectedDocumentTransferDenied} from './agentSelectedMcpTool';
import {validMcpResultSummaryQuestion} from './mcp/selectedSummaryQuestion';
import type {ToolContext,ToolResult,WorkspaceDestination} from './types';
import {outputSessionOwner,useAgentStore} from '../store/useAgentStore';
import {useSettingsStore} from '../store/useSettingsStore';
import {useTaskQueueStore,type TaskQueueItem} from '../store/useTaskQueueStore';
import {acceptPresetQueueRecord,type PresetQueueLease} from './agentPresetQueueLease';
import {composerDrafts,composerDraftKey,type ComposerDraftScope,type ComposerDraftSnapshot} from '../lib/composerDrafts';
import {loadLocalMcpInventory,LOCAL_MCP_STORAGE_KEY} from '../lib/localMcpInventory';
import {prepareManualProposal,type ManualProposal} from './mcp/ManualToolContract';
import {executeSelectedLocalMCP,hasSelectedLocalMcpManifest,readEligibleManualMcpText} from './mcp/MCPClient';
import {mcpSuggestionPrimary,sameMcpSuggestionPrimary,type McpSuggestionPrimary} from './mcp/manualMcpModelSuggestion';
import {permissionManager} from './security/permissions';
import {auditService} from './security/audit';
import {parseReactStepWithProtocol} from './reactStep';
import {selectedMcpName,selectedMcpUnavailable,selectedMcpStopped,selectedMcpDenied,selectedMcpTransferDenied} from './agentSelectedMcpTool';
export {selectedMcpName,selectedMcpUnavailable,selectedMcpStopped,selectedMcpDenied,selectedMcpTransferDenied} from './agentSelectedMcpTool';

const settingsKey='ai-agent-settings';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const lead=/^\s*(?:(?:\/solo|\/review|\/panel)\s+)?(?:please[ \t]+)?(?:use|run|call)[ \t]+(?:MCP\.callSelectedLocal|Browser\.readSelectedDocument|Plugin\.runSelectedRecipe)(?=\s|$|[.!?])/i;
const full=/^\s*(?:(?:\/solo|\/review|\/panel)\s+)?(?:please[ \t]+)?(?:use|run|call)[ \t]+(MCP\.callSelectedLocal|Browser\.readSelectedDocument|Plugin\.runSelectedRecipe)[ \t]+with[ \t]+reference[ \t]*:[ \t]*([0-9a-f-]+)$/i;
const unsafe=/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\p{Cf}\u2028\u2029\uD800-\uDFFF]/u;
const bytes=(s:string)=>new TextEncoder().encode(s).length;
const visible=()=>!document.hidden&&document.visibilityState==='visible';
export function requestsSelectedMcp(objective:string){return lead.test(objective);}
export function parseSelectedMcp(objective:string):string|undefined{
  if(!requestsSelectedMcp(objective))return;
  const value=full.exec(objective);
  if(!value||![selectedMcpName,selectedDocumentName,selectedPluginName].includes(value[1])||!uuid.test(value[2]))throw Error(selectedMcpUnavailable);
  return value[2];
}
export function selectedMcpObjective(id:string,tool:SelectionTool=selectedMcpName){
  if(!uuid.test(id))throw Error(selectedMcpUnavailable);
  return 'Use '+tool+' with reference: '+id;
}
export function selectedMcpQuestion(question:string){
  return validMcpResultSummaryQuestion(question);
}
function display(value:unknown){const json=JSON.stringify(value,null,2);if(typeof json!=='string')throw Error(selectedMcpStopped);return json.replace(/[\x7f-\x9f\p{Cf}\u2028\u2029]/gu,c=>c.split('').map(unit=>'\\u'+unit.charCodeAt(0).toString(16).padStart(4,'0')).join(''));}
type Prefs=Readonly<{primary:McpSuggestionPrimary;model:ReturnType<typeof useSettingsStore.getState>['modelConfig'];points:ReturnType<typeof useSettingsStore.getState>['providerAccessPoints']}>;
function prefs():Prefs{
  const state=useSettingsStore.getState(),raw=localStorage.getItem(settingsKey);
  if(!raw||bytes(raw)>65536)throw Error(selectedMcpUnavailable);
  const saved=JSON.parse(raw)?.state,primary=mcpSuggestionPrimary(state.modelConfig,state.providerAccessPoints);
  if(!sameMcpSuggestionPrimary(primary,mcpSuggestionPrimary(saved?.modelConfig,saved?.providerAccessPoints))||state!==useSettingsStore.getState())throw Error(selectedMcpUnavailable);
  return Object.freeze({primary,model:state.modelConfig,points:state.providerAccessPoints});
}
export function selectedMcpPrimary(){return prefs().primary;}
function prefsCurrent(pin:Prefs){
  try{const now=prefs();return now.model===pin.model&&now.points===pin.points&&sameMcpSuggestionPrimary(now.primary,pin.primary);}catch{return false;}
}
function destinationCurrent(dest:WorkspaceDestination|undefined,primary:McpSuggestionPrimary){
  return dest?.provider==='ollama'&&dest.model===primary.model&&dest.endpoint===primary.endpoint;
}
type PluginInput=TransferredPluginInput|TransferredInstalledRecipe;
const pluginCurrent=(invocation:PluginInput)=>isInstalledTransfer(invocation)?installedTransferCurrent(invocation):isTransferredPluginInput(invocation);
type Selection=Readonly<{kind:'mcp';proposal:ManualProposal;inventoryRaw:string;question:string;prefs:Prefs}>|
  Readonly<{kind:'document';choice:DocumentChoice;target:ReadReview;question:string;prefs:Prefs}>|Readonly<{kind:'plugin';invocation:PluginInput;prefs:Prefs}>;
type SelectionTool=typeof selectedMcpName|typeof selectedDocumentName|typeof selectedPluginName;
const toolFor=(s:Selection):SelectionTool=>s.kind==='plugin'?selectedPluginName:s.kind==='document'?selectedDocumentName:selectedMcpName;
function currentSource(selection:Selection){
  try{
    if(selection.kind==='plugin')return pluginCurrent(selection.invocation)&&prefsCurrent(selection.prefs);
    if(selection.kind==='document')return selectedDocument(selection.choice,window.location.href).url===selection.target.url&&prefsCurrent(selection.prefs);
    return hasSelectedLocalMcpManifest(selection.proposal.manifest)&&localStorage.getItem(LOCAL_MCP_STORAGE_KEY)===selection.inventoryRaw&&prefsCurrent(selection.prefs)&&
    localStorage.getItem(LOCAL_MCP_STORAGE_KEY)===selection.inventoryRaw;}catch{return false;}
}
export type SelectedMcpDraft=Readonly<{id:string;command:string;scope:ComposerDraftScope;toolName:string;selectedTool:SelectionTool;recipient:string}>;
type DraftLease={draft:SelectedMcpDraft;source:Selection;snapshot:ComposerDraftSnapshot;key:string;current:()=>boolean;retire:()=>void};
let activeDraft:DraftLease|undefined;
const listeners=new Set<()=>void>();
export const subscribeSelectedMcpDraft=(fn:()=>void)=>{listeners.add(fn);return ()=>{listeners.delete(fn);};};
const notify=()=>listeners.forEach(fn=>fn());
export const getSelectedMcpDraft=()=>activeDraft?.draft;
export function discardSelectedMcpDraft(draft:SelectedMcpDraft){if(activeDraft?.draft===draft)activeDraft.retire();}

// Explicit UI transfer only. No network or model call; store only the opaque
// command in the composer. The original manual selection is retired on view
// transition; the task draft gets an independent exact source snapshot.
export function handoffSelectedMcp(original:ManualProposal,question:string,signal:AbortSignal,sourceCurrent:()=>boolean){
  // Exactly the same policy as the post-call summary parser. Reject before
  // reading a source, creating a task or allowing any server side effect.
  if(!selectedMcpQuestion(question))throw Error('Enter a supported plain question of at most 1 KiB before preparing a selected MCP task.');
  if(activeDraft||useAgentStore.getState().view!=='settings'||!visible()||signal.aborted||!sourceCurrent())throw Error(selectedMcpUnavailable);
  if(!hasSelectedLocalMcpManifest(original.manifest))throw Error('Discover an unambiguous local MCP contract before selecting this task.');
  const inventory=loadLocalMcpInventory(localStorage),choice=prefs(),proposal=prepareManualProposal(original.manifest,original.params.arguments);
  if(proposal.jsonPreview!==original.jsonPreview||inventory.raw===null||!inventory.entries.some(row=>row.endpoint===proposal.manifest.endpoint))throw Error(selectedMcpUnavailable);
  const source:Selection=Object.freeze({kind:'mcp',proposal,question,inventoryRaw:inventory.raw,prefs:choice});
  return handoffSelection(source,proposal.manifest.toolName,'settings',signal,sourceCurrent);
}
export function handoffSelectedDocument(choice:DocumentChoice,target:ReadReview,question:string,signal:AbortSignal,sourceCurrent:()=>boolean){
  if(!selectedMcpQuestion(question))throw Error('Enter a plain document question of at most 1 KiB.');
  const exact=selectedDocument(choice,window.location.href);
  if(exact.url!==target.url||exact.label!==target.label)throw Error(selectedDocumentStopped);
  const source:Selection=Object.freeze({kind:'document',choice:Object.freeze({...choice}),target:exact,question,prefs:prefs()});
  return handoffSelection(source,exact.label,'workspace',signal,sourceCurrent);
}
export function handoffSelectedPlugin(invocation:PluginInput,signal:AbortSignal,sourceCurrent:()=>boolean){
  if(!pluginCurrent(invocation)||!sourceCurrent()||signal.aborted)throw Error(selectedPluginStopped);
  return handoffSelection(Object.freeze({kind:'plugin',invocation,prefs:prefs()}),invocation.plugin.name,'plugins',signal,sourceCurrent);
}
function handoffSelection(source:Selection,label:string,from:'settings'|'workspace'|'plugins',signal:AbortSignal,sourceCurrent:()=>boolean){
  const state=useAgentStore.getState(),scope=composerDrafts.getScope(),owner=state.currentSessionId,
    epoch=owner?outputSessionOwner(state.sessions,owner):undefined;
  if(activeDraft||state.view!==from||scope.owner!==owner||owner&&!epoch)throw Error(selectedMcpUnavailable);
  const expected=composerDrafts.snapshot(scope),choice=source.prefs;
  if(expected.text||expected.issue)throw Error(selectedMcpUnavailable);
  const ownerCurrent=()=>composerDrafts.isCurrent(scope)&&useAgentStore.getState().currentSessionId===owner&&
    (!owner||outputSessionOwner(useAgentStore.getState().sessions,owner)===epoch)&&visible();
  const before=()=>!activeDraft&&!signal.aborted&&ownerCurrent()&&useAgentStore.getState().view===from&&sourceCurrent()&&
    currentSource(source)&&!activeDraft&&!signal.aborted&&ownerCurrent()&&useAgentStore.getState().view===from;
  if(!before())throw Error(selectedMcpUnavailable);
  const selectedTool=toolFor(source),id=crypto.randomUUID(),command=selectedMcpObjective(id,selectedTool);
  const draft=Object.freeze({id,command,scope,toolName:label,selectedTool,recipient:choice.primary.model+' ('+choice.primary.endpoint+')'});
  const key=composerDraftKey(scope.owner)!;
  // appendReviewed publishes its new snapshot synchronously. Observe exactly
  // one legitimate append notification, even if an earlier subscriber nests
  // an edit/restore or ownership/model ABA inside that notification.
  let invalid=false,changes=0;
  const appendState:{snapshot?:ComposerDraftSnapshot}={};
  const invalidate=()=>{invalid=true;};
  const appendOff:Array<()=>void>=[];
  const initialOwnerAt=(s:ReturnType<typeof useAgentStore.getState>)=>s.view===from&&s.currentSessionId===owner&&
    (!owner||outputSessionOwner(s.sessions,owner)===epoch);
  appendOff.push(composerDrafts.subscribe(()=>{
    const observed=composerDrafts.snapshot(scope);
    if(++changes!==1||!composerDrafts.isCurrent(scope)||observed.text!==command||observed.issue)invalidate();
    else appendState.snapshot=observed;
  }));
  appendOff.push(useAgentStore.subscribe((next,prev)=>{if(!initialOwnerAt(prev)||!initialOwnerAt(next))invalidate();}));
  appendOff.push(useSettingsStore.subscribe((next,prev)=>{if(next.modelConfig!==prev.modelConfig||next.providerAccessPoints!==prev.providerAccessPoints)invalidate();}));
  if(source.kind==='plugin'&&isInstalledTransfer(source.invocation))appendOff.push(watchInstalledTransfer(source.invocation,invalidate));
  const appendStorage=(event:StorageEvent)=>{if(event.key===null||event.key===key||event.key===settingsKey||event.key===LOCAL_MCP_STORAGE_KEY)invalidate();};
  const appendHidden=()=>{if(!visible())invalidate();};
  window.addEventListener('storage',appendStorage);window.addEventListener('pagehide',invalidate);document.addEventListener('visibilitychange',appendHidden);
  appendOff.push(()=>{window.removeEventListener('storage',appendStorage);window.removeEventListener('pagehide',invalidate);document.removeEventListener('visibilitychange',appendHidden);});
  const appendedCurrent=()=>{const appended=appendState.snapshot;return !invalid&&changes===1&&!!appended&&composerDrafts.isCurrent(scope)&&
    composerDrafts.snapshot(scope)===appended&&appended.text===command&&!appended.issue;};
  try{
    if(composerDrafts.appendReviewed(scope,expected,command,signal,()=>!invalid&&changes===0&&before()&&!invalid&&changes===0)!=='applied'||
      !appendedCurrent()||localStorage.getItem(key)!==command||!appendedCurrent()||!before()||!appendedCurrent()||
      localStorage.getItem(key)!==command||!appendedCurrent())throw Error(selectedMcpUnavailable);
  }finally{for(const fn of appendOff.splice(0))fn();}
  const snapshot=appendState.snapshot;
  if(!snapshot)throw Error(selectedMcpUnavailable);
  let moved=from==='workspace',retired=false;
  const stillDraft=()=>composerDrafts.isCurrent(scope)&&composerDrafts.snapshot(scope)===snapshot&&snapshot.text===command&&
    !snapshot.issue&&localStorage.getItem(key)===command&&composerDrafts.isCurrent(scope)&&composerDrafts.snapshot(scope)===snapshot;
  const current=()=>{
    try{return !retired&&activeDraft===lease&&ownerCurrent()&&currentSource(source)&&stillDraft()&&
      useAgentStore.getState().view===(moved?'workspace':from)&&ownerCurrent()&&!retired;}catch{return false;}
  };
  const off:Array<()=>void>=[];
  const retire=()=>{if(retired)return;retired=true;if(activeDraft===lease)activeDraft=undefined;for(const fn of off.splice(0))fn();notify();};
  const lease:DraftLease={draft,source,snapshot,key,current,retire};activeDraft=lease;
  off.push(useAgentStore.subscribe((next,prev)=>{
    if(!moved&&prev.view===from&&next.view==='workspace'&&prev.currentSessionId===owner&&next.currentSessionId===owner)moved=true;
    else if(next.view!==prev.view||next.currentSessionId!==prev.currentSessionId){retire();return;}
    if(!current())retire();
  }));
  off.push(composerDrafts.subscribe(()=>{if(!current())retire();}));
  off.push(useSettingsStore.subscribe((next,prev)=>{if(next.modelConfig!==prev.modelConfig||next.providerAccessPoints!==prev.providerAccessPoints||!current())retire();}));
  if(source.kind==='plugin'&&isInstalledTransfer(source.invocation))off.push(watchInstalledTransfer(source.invocation,retire));
  const storage=(event:StorageEvent)=>{if(event.key===null||event.key===LOCAL_MCP_STORAGE_KEY||event.key===settingsKey||event.key===key)retire();};
  const hide=()=>{if(!visible())retire();};
  window.addEventListener('storage',storage);window.addEventListener('pagehide',retire);document.addEventListener('visibilitychange',hide);
  off.push(()=>{window.removeEventListener('storage',storage);window.removeEventListener('pagehide',retire);document.removeEventListener('visibilitychange',hide);});
  if(!current()){retire();throw Error(selectedMcpUnavailable);}
  if(!moved)useAgentStore.getState().setView('workspace');
  if(!moved||!current()){retire();throw Error(selectedMcpUnavailable);}
  notify();if(!current()){retire();throw Error(selectedMcpUnavailable);}return draft;
}
export function currentSelectedMcpDraft(id:string,scope:ComposerDraftScope){
  const lease=activeDraft;if(!lease||lease.draft.id!==id||lease.draft.scope!==scope)return;
  if(!lease.current()){lease.retire();return;}return lease.draft;
}
type Grant={selection:Selection;id:string;sessionId:string;taskId:string;controller:AbortController;queue:PresetQueueLease;
  current:()=>boolean;retire:()=>void;run?:SelectedMcpRun;unlink?:()=>void;used:boolean};
const grants=new Map<string,Grant>();
export type SelectedMcpRun=Readonly<{id:string;sessionId:string;taskId:string;runId:string;signal:AbortSignal;selectedTool:SelectionTool}>;
type Binding={grant:Grant;run:SelectedMcpRun;outer:AbortSignal;recipient:()=>WorkspaceDestination|undefined;execution?:AbortSignal};
const bindings=new WeakMap<SelectedMcpRun,Binding>();
export function stageSelectedMcp(draft:SelectedMcpDraft,sessionId:string,taskId:string,initialOwner:string|null){
  let cleanup:(()=>void)|undefined;
  const handoffOff:Array<()=>void>=[];
  try{
    const lease=activeDraft;
    if(!lease||lease.draft!==draft||grants.has(taskId)||grants.size>=64)return false;
    if(!lease.current()){lease.retire();return false;}
    const source=lease.source,scope=draft.scope,snapshot=lease.snapshot,key=lease.key;
    const epoch=outputSessionOwner(useAgentStore.getState().sessions,sessionId);
    const rows=useTaskQueueStore.getState().tasks.filter(task=>task.id===taskId),initial=rows.length===1?rows[0]:undefined;
    const queue=initial&&initial.sessionId===sessionId?acceptPresetQueueRecord(initial):undefined;
    if(!epoch||!queue){lease.retire();return false;}
    // Keep an independently observed, sticky transition barrier from the
    // exact accepted composer snapshot across draft retirement and its
    // synchronous notifications, until the run-owned grant is established.
    // No actual queue start or composer edit is allowed in this boundary.
    let invalid=false;
    const invalidate=()=>{invalid=true;};
    const ownerAtStage=(s:ReturnType<typeof useAgentStore.getState>)=>s.view==='workspace'&&s.currentSessionId===initialOwner&&
      outputSessionOwner(s.sessions,sessionId)===epoch;
    const stageShell=()=>!invalid&&visible()&&ownerAtStage(useAgentStore.getState())&&composerDrafts.isCurrent(scope)&&
      composerDrafts.snapshot(scope)===snapshot&&snapshot.text===draft.command&&!snapshot.issue&&
      queue.current(useTaskQueueStore.getState().tasks)&&!queue.runningRecord();
    const exactStage=()=>{
      try{return stageShell()&&localStorage.getItem(key)===draft.command&&stageShell()&&currentSource(source)&&stageShell()&&
        localStorage.getItem(key)===draft.command&&stageShell();}catch{return false;}
    };
    handoffOff.push(composerDrafts.subscribe(invalidate));
    handoffOff.push(useAgentStore.subscribe((next,prev)=>{if(!ownerAtStage(prev)||!ownerAtStage(next))invalidate();}));
    handoffOff.push(useSettingsStore.subscribe((next,prev)=>{if(next.modelConfig!==prev.modelConfig||next.providerAccessPoints!==prev.providerAccessPoints)invalidate();}));
    handoffOff.push(useTaskQueueStore.subscribe((next,prev)=>{if(!queue.current(prev.tasks)||!queue.current(next.tasks))invalidate();}));
    if(source.kind==='plugin'&&isInstalledTransfer(source.invocation))handoffOff.push(watchInstalledTransfer(source.invocation,invalidate));
    const stageStorage=(event:StorageEvent)=>{if(event.key===null||event.key===key||event.key===settingsKey||event.key===LOCAL_MCP_STORAGE_KEY)invalidate();};
    const stageHidden=()=>{if(!visible())invalidate();};
    window.addEventListener('storage',stageStorage);window.addEventListener('pagehide',invalidate);document.addEventListener('visibilitychange',stageHidden);
    handoffOff.push(()=>{window.removeEventListener('storage',stageStorage);window.removeEventListener('pagehide',invalidate);document.removeEventListener('visibilitychange',stageHidden);});
    if(!exactStage()||activeDraft!==lease||!lease.current()||!exactStage()){lease.retire();return false;}
    // Consume the selection even on a refusal. No write to the composer.
    // Subscribers may attempt edit/restore, session/profile/model ABA or
    // queue replacement while retirement notifies. The independent barrier
    // remains subscribed and compares the exact persisted opaque command.
    lease.retire();
    if(!exactStage())return false;
    let adopted=initialOwner===sessionId,grant:Grant;
    const ctrl=new AbortController(),off:Array<()=>void>=[];
    const ownerAt=(state:ReturnType<typeof useAgentStore.getState>)=>state.view==='workspace'&&
      outputSessionOwner(state.sessions,sessionId)===epoch&&(state.currentSessionId===sessionId||
        (!adopted&&initialOwner===null&&state.currentSessionId===null));
    const shell=()=>!ctrl.signal.aborted&&grants.get(taskId)===grant&&visible()&&ownerAt(useAgentStore.getState())&&
      queue.current(useTaskQueueStore.getState().tasks)&&(!grant.run||!!queue.runningRecord());
    const current=()=>shell()&&currentSource(source)&&shell();
    const retire=()=>{ctrl.abort();if(grants.get(taskId)===grant)grants.delete(taskId);grant?.unlink?.();for(const fn of off.splice(0))fn();};
    cleanup=retire;
    if(!exactStage())return false;
    grant={selection:source,id:draft.id,sessionId,taskId,controller:ctrl,queue,current,retire,used:false};grants.set(taskId,grant);
    off.push(useAgentStore.subscribe((next,prev)=>{
      if(!ownerAt(prev)||!ownerAt(next)){retire();return;}
      if(next.currentSessionId===sessionId)adopted=true;
      if(!current())retire();
    }));
    off.push(useSettingsStore.subscribe((next,prev)=>{if(next.modelConfig!==prev.modelConfig||next.providerAccessPoints!==prev.providerAccessPoints||!current())retire();}));
    off.push(useTaskQueueStore.subscribe((next,prev)=>{if(!queue.observe(next.tasks,prev.tasks)||!current())retire();}));
    if(source.kind==='plugin'&&isInstalledTransfer(source.invocation))off.push(watchInstalledTransfer(source.invocation,retire));
    const storage=(event:StorageEvent)=>{if(event.key===null||event.key===LOCAL_MCP_STORAGE_KEY||event.key===settingsKey)retire();};
    const hide=()=>{if(!visible())retire();};
    window.addEventListener('storage',storage);window.addEventListener('pagehide',retire);document.addEventListener('visibilitychange',hide);
    off.push(()=>{window.removeEventListener('storage',storage);window.removeEventListener('pagehide',retire);document.removeEventListener('visibilitychange',hide);});
    if(!exactStage()||!current()||!exactStage()){retire();return false;}return true;
  }catch{cleanup?.();return false;}
  finally{for(const fn of handoffOff.splice(0))fn();}
}
export function revokeSelectedMcp(taskId:string){grants.get(taskId)?.retire();}
export function hasStagedSelectedMcp(sessionId:string,taskId:string,id:string){
  const g=grants.get(taskId);
  if(!g||g.sessionId!==sessionId||g.id!==id||g.run)return false;
  if(!g.current()||useAgentStore.getState().currentSessionId!==sessionId){g.retire();return false;}return true;
}
export function bindSelectedMcp(sessionId:string,taskId:string,runId:string,id:string,outer:AbortSignal,
  recipient:()=>WorkspaceDestination|undefined,running:TaskQueueItem){
  if(!hasStagedSelectedMcp(sessionId,taskId,id)||outer.aborted||!runId)return;
  const g=grants.get(taskId)!;
  if(!destinationCurrent(recipient(),g.selection.prefs.primary)||!g.current()||g.queue.runningRecord()!==running)return;
  const selectedTool=toolFor(g.selection);
  const run=Object.freeze({id,sessionId,taskId,runId,selectedTool,signal:AbortSignal.any([outer,g.controller.signal])});
  g.run=run;bindings.set(run,{grant:g,run,outer,recipient});
  outer.addEventListener('abort',g.retire,{once:true});g.unlink=()=>outer.removeEventListener('abort',g.retire);
  return selectedMcpCurrent(run)?run:undefined;
}
export function selectedMcpCurrent(run:SelectedMcpRun|undefined){
  if(!run)return false;const b=bindings.get(run);
  try{
    const owns=()=>!!b&&b.grant.run===run&&!run.signal.aborted&&b.grant.current()&&useAgentStore.getState().currentSessionId===run.sessionId;
    if(owns()&&destinationCurrent(b!.recipient(),b!.grant.selection.prefs.primary)&&owns())return true;
  }catch{/* retire */}
  b?.grant.retire();return false;
}
export function attachSelectedMcpExecution(run:SelectedMcpRun,outer:AbortSignal,signal:AbortSignal,objective:string){
  const b=bindings.get(run);
  if(!b||b.outer!==outer||b.execution||signal.aborted||parseSelectedMcp(objective)!==run.id||full.exec(objective)?.[1]!==run.selectedTool||!selectedMcpCurrent(run))return false;
  b.execution=signal;return true;
}
export function selectedMcpContextCurrent(run:SelectedMcpRun,context:ToolContext){
  return context.selectedMcpRun===run&&context.sessionId===run.sessionId&&context.runId===run.runId&&
    bindings.get(run)?.execution===context.signal&&!context.signal.aborted&&selectedMcpCurrent(run);
}
function exactId(value:unknown){
  if(!value||typeof value!=='object'||![Object.prototype,null].includes(Object.getPrototypeOf(value))||Reflect.ownKeys(value).length!==1)return;
  const d=Object.getOwnPropertyDescriptor(value,'id');return d?.enumerable&&Object.hasOwn(d,'value')&&typeof d.value==='string'&&uuid.test(d.value)?d.value:undefined;
}
export function parseSelectedMcpAction(raw:string,id:string,tool:SelectionTool=selectedMcpName){
  const parsed=parseReactStepWithProtocol(raw,true);
  if(parsed.step.kind!=='action'||parsed.step.action!==tool||!parsed.acceptedActionInputJson)throw Error(selectedMcpStopped);
  const json=parsed.acceptedActionInputJson;
  // No duplicate keys, alternate escaped spellings or extra fields accepted.
  if(!/^\{\s*"id"\s*:\s*"[0-9a-f-]+"\s*\}$/u.test(json)||exactId(JSON.parse(json))!==id)throw Error(selectedMcpStopped);
  return Object.freeze({id});
}
export async function proposeSelectedMcp(provider:{chat:(...args:any[])=>any},run:SelectedMcpRun,signal:AbortSignal){
  const current=()=>!signal.aborted&&selectedMcpCurrent(run);
  if(!current())throw Error(selectedMcpUnavailable);
  let reply='';
  for await(const chunk of provider.chat(selectedActionProposalMessages(run.selectedTool,run.id),{signal,selectedActionProposal:true})){
    if(!current())throw Error(selectedMcpUnavailable);
    if(chunk.type==='error')throw Error(selectedMcpStopped);
    if(chunk.type==='text'&&chunk.text){reply+=chunk.text;if(reply.length>4096)throw Error(selectedMcpStopped);}
  }
  if(!current())throw Error(selectedMcpUnavailable);
  // Only the actual typed returned reference can enter the exact registry
  // validation. A valid refusal is not a tool call, nor a fallback trigger.
  let proposed:ReturnType<typeof parseSelectedActionProposal>;
  try{proposed=parseSelectedActionProposal(reply,run.selectedTool,run.id);}
  catch{throw Error(run.selectedTool===selectedDocumentName?selectedDocumentStopped:run.selectedTool===selectedPluginName?selectedPluginStopped:selectedMcpStopped);}
  if(proposed.kind==='refuse')throw Error('The local model declined to propose the selected action. No tool permission or call was started.');
  return Object.freeze({id:proposed.reference});
}
const results=createSelectedResultLedger<SelectedMcpRun>();
export async function executeSelectedMcp(input:unknown,context:ToolContext,tool:SelectionTool=selectedMcpName):Promise<ToolResult>{
  const fail=(error=selectedMcpUnavailable):ToolResult=>({success:false,output:null,error,duration_ms:0});
  const run=context.selectedMcpRun,b=run&&bindings.get(run);
  if(!run||run.selectedTool!==tool||!b||exactId(input)!==run.id||b.grant.used||!selectedMcpContextCurrent(run,context))return fail();
  b.grant.used=true;
  const current=()=>selectedMcpContextCurrent(run,context),signal=context.signal,selection=b.grant.selection;
  let result:ToolResult=fail(selectedMcpStopped);
  try{
    await auditService.writeLog({session_id:run.sessionId,event_type:'tool_execution_start',actor:'agent',tool_name:tool});
    if(!current())return fail();
    if(selection.kind==='plugin'){
      const invocation=selection.invocation;
      const exact=display({name:invocation.plugin.name,version:invocation.plugin.version,format:'local-text/v1',steps:invocation.plugin.steps,
        installation:isInstalledTransfer(invocation)?installationDisclosure(invocation.installation):undefined,input:invocation.input,
        access:'Local text only. No files, network or code execution. Result is displayed to you, not sent to a model.'});
      if(bytes(exact)>12288)return fail(selectedPluginStopped);
      const allow=await permissionManager.checkPermission(tool,'agent-plugin:run','Run this exact local text recipe once on the reviewed input. No network, files, code loading, or transfer of input or output to a model.',
        signal,true,Object.freeze({kind:'agent-plugin',owner:run.sessionId,content:exact}));
      if(!current())return fail(selectedPluginStopped);if(!allow)return fail(selectedPluginDenied);
      const answer=isInstalledTransfer(invocation)?await executeInstalledTransfer(invocation,signal,current):useTransferredPluginInput(invocation);if(!current())return fail(selectedPluginStopped);
      result=results.mint(run,answer);
    }else if(selection.kind==='document'){
      const reader=new SelectedDocumentReader(()=>window.location.href,current);
      const cancel=()=>reader.cancel();signal.addEventListener('abort',cancel,{once:true});
      try{
        const target=reader.prepare(selection.choice);
        if(!current()||target.url!==selection.target.url)return fail(selectedDocumentStopped);
        const request=display({method:'GET',source:target.url,credentials:'omit',redirect:'error',type:'text/plain',maxBytes:131072,timeoutMs:8000});
        const allow=await permissionManager.checkPermission(tool,'agent-document:read','Read this exact plain-text document once without credentials, scripts, redirects or automatic links. No text goes to a model in this step.',
          signal,true,Object.freeze({kind:'agent-document',owner:run.sessionId,content:request}));
        if(!current())return fail(selectedDocumentStopped);
        if(!allow)return fail(selectedDocumentDenied);
        const evidence=await reader.read(target);
        if(!current())return fail(selectedDocumentStopped);
        const transfer=prepareDocumentTransfer(evidence,selection.question,selection.prefs.model,selection.prefs.points,selection.prefs.primary);
        try{
          const exact=display({source:transfer.source,sourceBytes:transfer.sourceBytes,untrustedExcerpt:transfer.excerpt,truncated:transfer.truncated,question:transfer.question,
            verifyModelAt:transfer.catalogUrl,recipient:transfer.chatUrl,model:transfer.model,exactRequestBody:transfer.body});
          if(bytes(exact)>16384)return fail(selectedDocumentStopped);
          const accepted=await permissionManager.checkPermission(tool,'agent-document:transfer','Send only the displayed excerpt and question to the selected local Ollama model after checking its catalog. A loopback service can forward requests. No other tool or provider.',
            signal,true,Object.freeze({kind:'agent-document',owner:run.sessionId,content:exact}));
          if(!current())return fail(selectedDocumentStopped);
          if(!accepted)return fail(selectedDocumentTransferDenied);
          const answer=await executeDocumentTransfer(transfer,signal,current);if(!current())return fail(selectedDocumentStopped);
          result=results.mint(run,answer);
        }finally{discardDocumentTransfer(transfer);}
      }finally{reader.cancel();signal.removeEventListener('abort',cancel);}
    }else{
    const p=selection.proposal,m=p.manifest;
    const call=display({endpoint:m.endpoint,server:m.serverName,version:m.serverVersion,protocol:m.protocolVersion,
      tool:m.toolName,title:m.title,description:m.description,validatedFields:m.fields,parameters:p.params});
    if(bytes(call)>8192)return fail();
    const approved=await permissionManager.checkPermission(selectedMcpName,'agent-mcp:call',
      'send the exact reviewed parameters to this selected loopback MCP server once, after rechecking its contract. Even declared read-only tools may have side effects. No credentials, redirect, remote endpoint or retry.',
      signal,true,Object.freeze({kind:'agent-mcp',owner:run.sessionId,content:call}));
    if(!current())return fail(selectedMcpStopped);
    if(!approved)return fail(selectedMcpDenied);
    const server=await executeSelectedLocalMCP(p,signal,current);
    if(!current())return fail(selectedMcpStopped);
    const text=readEligibleManualMcpText(m,server);
    if(text===undefined)return fail('The selected MCP call completed but did not return an eligible plain-text result. No result was sent to the model.');
    const review=prepareSelectedMcpResultReview(m,server,selection.prefs.model,selection.prefs.points,selection.question);
    try{
      if(!current()||!sameMcpSuggestionPrimary(review.primary,selection.prefs.primary))return fail(selectedMcpStopped);
      const exact=display({recipient:review.chatUrl,model:review.primary.model,question:selection.question,
        untrustedResult:text,exactRequestBody:review.body});
      if(bytes(exact)>16384)return fail('The selected MCP call completed, but its model transfer preview exceeds the limit. No summary request was sent.');
      const transfer=await permissionManager.checkPermission(selectedMcpName,'agent-mcp:transfer',
        'send the exact untrusted result, your question and the displayed request body to the selected Ollama endpoint once. Loopback is only the first hop; the local service may forward requests. Review for private information. No other provider or tool.',
        signal,true,Object.freeze({kind:'agent-mcp',owner:run.sessionId,content:exact}));
      if(!current())return fail(selectedMcpStopped);
      if(!transfer)return fail(selectedMcpTransferDenied);
      const summary=await executeSelectedMcpResultReview(review,signal,current);
      if(!current())return fail(selectedMcpStopped);
      result=results.mint(run,summary.answer);
    }finally{discardSelectedMcpResultReview(review);}
    }
  }catch{return fail(tool===selectedPluginName?selectedPluginStopped:tool===selectedDocumentName?selectedDocumentStopped:selectedMcpStopped);}
  finally{await auditService.writeLog({session_id:run.sessionId,event_type:'tool_execution_end',actor:'agent',tool_name:tool,success:result.success});}
  return current()?result:fail(selectedMcpStopped);
}
export function formatSelectedMcpResult(result:ToolResult,run:SelectedMcpRun){
  const output=results.read(result,run);if(!output||!selectedMcpCurrent(run))return;
  const answer=output.answer;
  if(typeof answer==='string'&&bytes(answer)<=(run.selectedTool===selectedPluginName?4096:2048)&&!unsafe.test(answer)){
    // Escape markup/link syntax as opaque literal JSON, never a follow-on
    // action or clickable server-provided link in the ordinary Markdown feed.
    const literal=JSON.stringify(answer).replace(/[<>&\x60\[\]():]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'));
    if(run.selectedTool===selectedPluginName)return 'Output of the approved local recipe (not a model response): '+literal;
    if(run.selectedTool===selectedDocumentName)return 'Local model interpretation of the approved document excerpt (not source text): '+literal;
    return 'Local model interpretation of the approved MCP result (not the server output): '+literal;
  }
}
