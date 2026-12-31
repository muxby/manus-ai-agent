import type {ToolContext, ToolResult, WorkspaceDestination} from './types';
import {outputSessionOwner,useAgentStore} from '../store/useAgentStore';
import {useSettingsStore} from '../store/useSettingsStore';
import {useTaskQueueStore,type TaskQueueItem} from '../store/useTaskQueueStore';
import {acceptPresetQueueRecord,type PresetQueueLease} from './agentPresetQueueLease';
import {localOllamaEndpoint,selectedOllamaTag,resolveOllamaEndpointChoice} from '../providers/localOllama';
import {loadPresetInventory,openWorkflowPreset,validatePresetName,WORKFLOW_PRESETS_KEY} from '../components/workflows/workflowPresets';
import type {WorkflowGraph} from '../components/workflows/workflowDraft';
import {previewTextWorkflow,startTextWorkflow,validateTextWorkflow} from './workflows/WorkflowRunner';
import {getWorkflowTextTool,prepareWorkflowTextInput} from '../tools/workflowTextTools';
import {globalRegistry,isAgentWorkflowStepDenial} from '../tools/registry';
import {permissionManager} from './security/permissions';
import {auditService} from './security/audit';
import {requireFlatJsonText} from '../lib/localFlatJsonSchema';
import {parseSelectedActionProposal,selectedActionProposalMessages} from './selectedActionProposal';
import type {ModelProvider} from './os';
import {createPresetResultLedger} from './workflows/presetResultReceipt';
import {executeSelectedWorkerBatch} from '../components/workflows/selectedTextWorkerBatch';
import {selectedTextTopology, type SelectedTextTopology} from './workflows/selectedTextTopology';

import {presetToolName,workflowPresetUnavailable,workflowPresetInvalid,workflowPresetStopped,workflowPresetNoProposal} from './agentWorkflowPresetTool';
export {RunAgentPresetTool,presetToolName,workflowPresetUnavailable,workflowPresetInvalid,workflowPresetStopped} from './agentWorkflowPresetTool';
const nameLead=/^\s*(?:(?:\/solo|\/review|\/panel)\s+)?(?:please[ \t]+)?(?:use|run|call)[ \t]+Workflow\.runTextPreset(?=\s|$|[.!?])/i;
const fullLead=/^\s*(?:(?:\/solo|\/review|\/panel)\s+)?(?:please[ \t]+)?(?:use|run|call)[ \t]+(Workflow\.runTextPreset)[ \t]+with[ \t]+arguments[ \t]*:[ \t]*/i;
const chars=/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\p{Cf}\u2028\u2029\uD800-\uDFFF]/u;
const bytes=(s:string)=>new TextEncoder().encode(s).length;
type PresetRequest=Readonly<{name:string;text:string}>;
function ownStrings(value:unknown,keys:readonly string[]):Readonly<Record<string,string>>|undefined{
  if(!value||typeof value!=='object'||Array.isArray(value)||![Object.prototype,null].includes(Object.getPrototypeOf(value)))return;
  if(Reflect.ownKeys(value).length!==keys.length)return;
  const out:Record<string,string>=Object.create(null);
  for(const key of keys){const d=Object.getOwnPropertyDescriptor(value,key);
    if(!d?.enumerable||!Object.hasOwn(d,'value')||typeof d.value!=='string')return;
    out[key]=d.value;
  }
  return Object.freeze(out);
}
function parseOwnStrings(raw:string,keys:readonly string[]){
  requireFlatJsonText(raw);
  // All of this closed schema's fields are strings; reject equivalent escaped
  // duplicate keys as well as extra fields and malformed/trailing JSON.
  const value=JSON.parse(raw), seen=new Set<string>();
  for(const token of raw.matchAll(/"(?:\\.|[^"\\])*"/gs)){
    if(!/^\s*:/.test(raw.slice(token.index!+token[0].length)))continue;
    const key=JSON.parse(token[0]);
    if(seen.has(key))throw Error(workflowPresetInvalid);seen.add(key);
  }
  if(seen.size!==keys.length)throw Error(workflowPresetInvalid);
  const out=ownStrings(value,keys);if(!out)throw Error(workflowPresetInvalid);return out;
}
export function requestsAgentWorkflowPreset(objective:string){return nameLead.test(objective);}
export function parseAgentWorkflowRequest(objective:string):PresetRequest|undefined{
  if(!requestsAgentWorkflowPreset(objective))return;
  const lead=fullLead.exec(objective);if(!lead||lead[1]!==presetToolName)throw Error(workflowPresetInvalid);
  try{
    const {name,text}=parseOwnStrings(objective.slice(lead[0].length).trim(),['name','text']);
    if(name!==validatePresetName(name)||chars.test(name)||!text.trim()||chars.test(text)||bytes(text)>2048)throw Error();
    return Object.freeze({name,text});
  }catch{throw Error(workflowPresetInvalid);}
}
export function presetTaskObjective(name:string,text:string){
  const exact='Use '+presetToolName+' with arguments: '+JSON.stringify({name,text});
  if(!parseAgentWorkflowRequest(exact))throw Error(workflowPresetInvalid);return exact;
}
function freezeGraph(graph:WorkflowGraph){
  for(const node of graph.nodes){
    const child=node.data.subworkflow;
    if(child){for(const step of child.steps)Object.freeze(step);Object.freeze(child.steps);Object.freeze(child);}
    Object.freeze(node.data);Object.freeze(node.position);Object.freeze(node);}
  for(const edge of graph.edges)Object.freeze(edge);
  Object.freeze(graph.nodes);Object.freeze(graph.edges);return Object.freeze(graph);
}
export type PreparedAgentPreset=Readonly<{request:PresetRequest;raw:string;diagram:string;graph:WorkflowGraph;topology:SelectedTextTopology;plan:readonly string[]}>;
const prepared=new WeakSet<PreparedAgentPreset>();
export function prepareAgentPreset(request:PresetRequest,storage:Pick<Storage,'getItem'>=localStorage):PreparedAgentPreset{
  const inventory=loadPresetInventory(storage),entry=inventory.entries.find(item=>item.name===request.name);
  if(!entry||inventory.raw===null)throw Error(workflowPresetUnavailable);
  const graph=openWorkflowPreset(storage,inventory,request.name);
  if(validateTextWorkflow(graph)!==null)throw Error(workflowPresetInvalid);
  const topology=selectedTextTopology(graph);
  if(!topology)throw Error(workflowPresetInvalid);
  const plan=Object.freeze([...previewTextWorkflow(graph,request.text,true)]);
  if(plan.length===0||plan.length>6)throw Error(workflowPresetInvalid);
  const receipt=Object.freeze({request:Object.freeze({...request}),raw:inventory.raw,diagram:entry.diagram,graph:freezeGraph(graph),topology,plan});
  if(!samePresetRaw(receipt,storage))throw Error(workflowPresetUnavailable);
  prepared.add(receipt);return receipt;
}
function samePresetRaw(receipt:PreparedAgentPreset,storage:Pick<Storage,'getItem'>=localStorage){
  try{return storage.getItem(WORKFLOW_PRESETS_KEY)===receipt.raw;}catch{return false;}
}
type Grant={selection:PreparedAgentPreset;sessionId:string;taskId:string;epoch:object;controller:AbortController;
  owned:()=>boolean;retire:()=>void;recipientKey:string;queueLease:PresetQueueLease;run?:AgentWorkflowRun;unlinkRun?:()=>void;used:boolean};
const grants=new Map<string,Grant>();
export type AgentWorkflowRun=Readonly<{sessionId:string;taskId:string;runId:string;signal:AbortSignal;name:string}>;
type Binding={grant:Grant;destination:WorkspaceDestination;recipient:()=>WorkspaceDestination|undefined;scope:AgentWorkflowRun;outerSignal:AbortSignal;executionSignal?:AbortSignal};
const bindings=new WeakMap<AgentWorkflowRun,Binding>();
const presetResults=createPresetResultLedger<AgentWorkflowRun>();
function endpoint(value:WorkspaceDestination|undefined){
  try{return value?.provider==='ollama'&&selectedOllamaTag(value.model)===value.model&&localOllamaEndpoint(value.endpoint)===value.endpoint?
    JSON.stringify([value.provider,value.model,value.endpoint]):undefined;}catch{return;}
}
export function stageAgentPreset(selection:PreparedAgentPreset,sessionId:string,taskId:string,initialOwner:string|null):boolean{
  let cleanup:(()=>void)|undefined;
  try{
    if(!prepared.has(selection)||grants.has(taskId)||!samePresetRaw(selection)||!sessionId||!taskId||grants.size>=100)return false;
    prepared.delete(selection);
    const epoch=outputSessionOwner(useAgentStore.getState().sessions,sessionId);
    const prefs=useSettingsStore.getState(),model=prefs.modelConfig,points=prefs.providerAccessPoints;
    if(!epoch||model.provider!=='ollama')return false;
    const modelName=model.model,modelEndpoint=model.baseUrl,point=points.ollama;
    const tag=selectedOllamaTag(modelName),choice=resolveOllamaEndpointChoice(point,modelEndpoint);
    if(!tag||!choice.ok)return false;
    const recipientKey=endpoint({provider:'ollama',model:tag,endpoint:choice.endpoint});if(!recipientKey)return false;
    // Compare only the actual saved public routing fields, not unrelated
    // UI tip/appearance changes or raw credential-bearing obsolete content.
    const persistedRecipient=()=>{
      const raw=localStorage.getItem('ai-agent-settings');if(raw===null)return;
      const state=JSON.parse(raw)?.state,config=state?.modelConfig;
      if(config?.provider!=='ollama')return;
      const tag=selectedOllamaTag(config.model),choice=resolveOllamaEndpointChoice(state.providerAccessPoints?.ollama,config.baseUrl);
      return tag&&choice.ok?endpoint({provider:'ollama',model:tag,endpoint:choice.endpoint}):undefined;
    };
    if(persistedRecipient()!==recipientKey)return false;
    const ctrl=new AbortController();
    let adopted=initialOwner===sessionId, grant:Grant;
    const ownerAt=(state:ReturnType<typeof useAgentStore.getState>)=>state.view==='workspace'&&
      outputSessionOwner(state.sessions,sessionId)===epoch&&(state.currentSessionId===sessionId||
        (!adopted&&initialOwner===null&&state.currentSessionId===null));
    const queueAtStage=useTaskQueueStore.getState().tasks.filter(task=>task.id===taskId);
    const initial=queueAtStage.length===1?queueAtStage[0]:undefined;
    const queueLease=initial&&initial.sessionId===sessionId?acceptPresetQueueRecord(initial):undefined;
    if(!queueLease)return false;
    const queue=()=>queueLease.current(useTaskQueueStore.getState().tasks)&&(!grant?.run||!!queueLease.runningRecord());
    const shell=()=>!ctrl.signal.aborted&&grants.get(taskId)===grant&&ownerAt(useAgentStore.getState())&&
      !document.hidden&&document.visibilityState==='visible'&&queue()&&useSettingsStore.getState().modelConfig===model&&
      useSettingsStore.getState().providerAccessPoints===points&&model.provider==='ollama'&&
      model.model===modelName&&model.baseUrl===modelEndpoint&&points.ollama===point;
    const owned=()=>{
      try{return shell()&&samePresetRaw(selection)&&persistedRecipient()===recipientKey&&shell();}
      catch{return false;}
    };
    let off:Array<()=>void>=[];
    const retire=()=>{
      ctrl.abort();if(grants.get(taskId)===grant)grants.delete(taskId);
      grant?.unlinkRun?.();
      for(const unsub of off.splice(0))unsub();
    };
    cleanup=retire;
    grant={selection,sessionId,taskId,epoch,controller:ctrl,owned,retire,recipientKey,queueLease,used:false};
    grants.set(taskId,grant);
    off.push(useAgentStore.subscribe((next,previous)=>{
      if(!ownerAt(previous)||!ownerAt(next)){retire();return;}
      if(next.currentSessionId===sessionId)adopted=true;
      if(!owned())retire();
    }));
    off.push(useSettingsStore.subscribe((next,previous)=>{
      if(next.modelConfig!==previous.modelConfig||next.providerAccessPoints!==previous.providerAccessPoints||!owned())retire();
    }));
    off.push(useTaskQueueStore.subscribe((next,previous)=>{if(!queueLease.observe(next.tasks,previous.tasks)||!owned())retire();}));
    const storage=(event:StorageEvent)=>{if(event.key===null||event.key===WORKFLOW_PRESETS_KEY||event.key==='ai-agent-settings')retire();};
    const hide=()=>{if(document.hidden)retire();};
    window.addEventListener('storage',storage);window.addEventListener('pagehide',retire);document.addEventListener('visibilitychange',hide);
    off.push(()=>{window.removeEventListener('storage',storage);window.removeEventListener('pagehide',retire);document.removeEventListener('visibilitychange',hide);});
    if(!owned()){retire();return false;}return true;
  }catch{cleanup?.();return false;}
}
export function revokeAgentPreset(taskId:string){grants.get(taskId)?.retire();}
export function hasStagedAgentPreset(sessionId:string,taskId:string,request:PresetRequest){
  const grant=grants.get(taskId);
  return !!grant&&grant.sessionId===sessionId&&!grant.run&&grant.selection.request.name===request.name&&
    grant.selection.request.text===request.text&&grant.owned()&&useAgentStore.getState().currentSessionId===sessionId;
}
export function bindAgentPreset(sessionId:string,taskId:string,runId:string,request:PresetRequest,signal:AbortSignal,
  recipient:()=>WorkspaceDestination|undefined,runningRecord:TaskQueueItem):AgentWorkflowRun|undefined{
  if(!hasStagedAgentPreset(sessionId,taskId,request)||signal.aborted||!runId)return;
  const grant=grants.get(taskId)!,dest=recipient(),key=endpoint(dest);
  if(!dest||!key||key!==grant.recipientKey||!grant.owned()||grant.queueLease.runningRecord()!==runningRecord)return;
  const scope=Object.freeze({sessionId,taskId,runId,signal:AbortSignal.any([signal,grant.controller.signal]),name:request.name});
  grant.run=scope;bindings.set(scope,{grant,destination:Object.freeze({...dest}),recipient,scope,outerSignal:signal});
  signal.addEventListener('abort',grant.retire,{once:true});
  grant.unlinkRun=()=>signal.removeEventListener('abort',grant.retire);
  return agentPresetCurrent(scope)?scope:undefined;
}
export function agentPresetCurrent(scope:AgentWorkflowRun|undefined){
  if(!scope)return false;const b=bindings.get(scope);
  try{
    const identity=()=>!!b&&b.scope===scope&&b.grant.run===scope&&!scope.signal.aborted&&b.grant.owned()&&
      useAgentStore.getState().currentSessionId===scope.sessionId;
    if(!b||!identity()||endpoint(b.recipient())!==endpoint(b.destination)||!identity()){b?.grant.retire();return false;}return true;
  }catch{b?.grant.retire();return false;}
}
export function attachAgentPresetExecution(scope:AgentWorkflowRun,outerSignal:AbortSignal,executionSignal:AbortSignal,objective:string){
  const b=bindings.get(scope),request=parseAgentWorkflowRequest(objective);
  if(!b||!request||b.grant.selection.request.name!==request.name||b.grant.selection.request.text!==request.text||
    b.outerSignal!==outerSignal||b.executionSignal||executionSignal.aborted||!agentPresetCurrent(scope))return false;
  b.executionSignal=executionSignal;return true;
}
export function agentPresetContextCurrent(scope:AgentWorkflowRun,context:ToolContext){
  return context.agentWorkflowRun===scope&&context.sessionId===scope.sessionId&&context.runId===scope.runId&&
    bindings.get(scope)?.executionSignal===context.signal&&!context.signal.aborted&&agentPresetCurrent(scope);
}
export type AgentWorkflowStepScope=Readonly<{run:AgentWorkflowRun;signal:AbortSignal;name:string;position:number;input:unknown;preview:string}>;
const stepScopes=new WeakSet<AgentWorkflowStepScope>(),startedSteps=new WeakSet<AgentWorkflowStepScope>();
export function claimAgentPresetStep(step:AgentWorkflowStepScope|undefined,context:ToolContext,name:string,input:unknown){
  if(!step||startedSteps.has(step)||!agentPresetStepCurrent(step,context,name,input))return false;
  startedSteps.add(step);return true;
}
export function agentPresetStepCurrent(step:AgentWorkflowStepScope|undefined,context:ToolContext,name:string,input:unknown){
  return !!step&&stepScopes.has(step)&&step.run===context.agentWorkflowRun&&step.signal===context.signal&&
    step.name===name&&step.input===input&&agentPresetContextCurrent(step.run,context);
}
function display(value:unknown){const json=JSON.stringify(value,null,2);if(typeof json!=='string')throw Error(workflowPresetStopped);
  return json.replace(/[\u007f-\u009f\p{Cf}\u2028\u2029]/gu,c=>c.split('').map(unit=>'\\u'+unit.charCodeAt(0).toString(16).padStart(4,'0')).join(''));}
export async function executeAgentWorkflowPreset(input:unknown,context:ToolContext):Promise<ToolResult>{
  const refuse=(error=workflowPresetUnavailable):ToolResult=>({success:false,output:null,error,duration_ms:0});
  try{
    const run=context.agentWorkflowRun,b=run&&bindings.get(run),args=ownStrings(input,['name']);
    if(!run||!b||!args||args.name!==run.name||b.grant.used||!agentPresetContextCurrent(run,context))return refuse();
    b.grant.used=true;
    let operationNotGranted=false;
    const current=()=>agentPresetContextCurrent(run,context);
    await auditService.writeLog({session_id:run.sessionId,event_type:'tool_execution_start',actor:'agent',tool_name:presetToolName});
    let result:ToolResult=refuse(workflowPresetStopped);
    try{
      const selection=b.grant.selection;
      const content=display({preset:run.name,steps:selection.plan,...(selection.topology.mode==='control-flow'?{nodes:selection.topology.nodes,links:selection.topology.links}:{}),text:selection.request.text});
      if(!current()||content.length>8192)return refuse();
      const signal=context.signal;
      const approved=await permissionManager.checkPermission(presetToolName,'agent-workflow:plan',
        'review this exact selected local text preset, ordered operations and input. Every operation requires separate approval. The text and graph are not sent to the model.',
        signal,true,Object.freeze({kind:'agent-workflow',owner:run.sessionId,content}));
      if(!current())return refuse();
      if(!approved){result=presetResults.deny(run,'plan');return result;}
      const handle=startTextWorkflow(selection.graph,selection.request.text,
        progress=>context.onProgress('Review preset step '+progress.step+' / '+progress.total),undefined,{
          signal,current,
          invokeWorkers:(batch,inputs,positions)=>executeSelectedWorkerBatch(batch,inputs,positions,{
            signal,current,
            review:async step=>{
              if(!current()||signal.aborted)return false;
              const content=display({preset:run.name,step:step.position,operation:step.name,input:step.input});
              if(content.length>8192)return false;
              context.onProgress('Review parallel preset operation '+step.position+' / '+selection.plan.length);
              if(!current())return false;
              const granted=await permissionManager.checkPermission(step.name,'agent-workflow:step',
                'review this exact local worker branch. Both displayed branch inputs need independent approval before either worker starts; each downstream operation still requires review.',
                signal,true,Object.freeze({kind:'agent-workflow',owner:run.sessionId,content}));
              const live=current();if(!granted&&live)operationNotGranted=true;return granted&&live;
            },
            reviewRetry:async checkpoint=>{
              if(!current())return false;
              const content=display({preset:run.name,retry:'one clean worker timeout',attempt:2,operations:checkpoint.positions,
                inputs:checkpoint.inputs,first:checkpoint.batch.firstKind,second:checkpoint.batch.secondKind});
              if(content.length>8192)return false;
              return await permissionManager.checkPermission(presetToolName,'agent-workflow:plan',
                'both workers stopped after a timeout. Retry this exact checkpoint once without rerunning previous steps? Both worker inputs and the join still require fresh separate approvals.',
                signal,true,Object.freeze({kind:'agent-workflow',owner:run.sessionId,content}))&&current();
            },
            record:async(name,event,success)=>{await auditService.writeLog({session_id:run.sessionId,actor:'agent',tool_name:name,
              event_type:event==='start'?'tool_execution_start':'tool_execution_end',...(event==='end'?{success}:{} )});},
          }),
          invoke:async(name,raw,position)=>{
            const tool=getWorkflowTextTool(name),stepInput=tool&&prepareWorkflowTextInput(name,raw);
            if(!tool||!stepInput||!current()||signal.aborted)return refuse(workflowPresetStopped);
            const preview=display({preset:run.name,step:position,operation:name,input:stepInput});
            if(preview.length>8192)return refuse(workflowPresetStopped);
            const exact=Object.freeze({run,signal,name,position,input:stepInput,preview});
            stepScopes.add(exact);
            try{const outcome=await globalRegistry.execute(name,stepInput,{
              sessionId:run.sessionId,runId:run.runId,signal,workingDirectory:'',onProgress:()=>{},agentWorkflowRun:run,agentWorkflowStep:exact,
            },'agent-text-workflow-step');
              if(current()&&isAgentWorkflowStepDenial(outcome,exact))operationNotGranted=true;
              return outcome;
            }finally{stepScopes.delete(exact);}
          },
        });
      const outcome=await handle.outcome;
      if(!current()||signal.aborted)return refuse(workflowPresetStopped);
      if(outcome.status==='text')result=presetResults.mint(run,{kind:'text',text:outcome.output});
      else if(outcome.status==='done')result=presetResults.mint(run,{kind:'word-count',words:outcome.words});
      else if(outcome.status==='failed'&&operationNotGranted)result=presetResults.deny(run,'step');
    }finally{
      await auditService.writeLog({session_id:run.sessionId,event_type:'tool_execution_end',actor:'agent',tool_name:presetToolName,success:result.success});
    }
    return current()?result:refuse(workflowPresetStopped);
  }catch{return refuse(workflowPresetStopped);}
}

/** Parse a proposed value only; the actual selected run and permission
 * boundary still belongs to the live agent/registry. No legacy rescue path. */
export function decodeAgentPresetProposal(raw:string,name:string):Readonly<{name:string}> {
  let proposal:ReturnType<typeof parseSelectedActionProposal>;
  try{proposal=parseSelectedActionProposal(raw,presetToolName,name);}
  catch{throw Error(workflowPresetStopped);}
  if(proposal.kind==='refuse')throw Error(workflowPresetNoProposal);
  // Map only the exact returned reference, not the host's expected string.
  return Object.freeze({name:proposal.reference});
}
export async function proposeAgentPreset(provider:Pick<ModelProvider,'chat'>,run:AgentWorkflowRun,signal:AbortSignal){
  const current=()=>!signal.aborted&&agentPresetCurrent(run);
  if(!current())throw Error(workflowPresetUnavailable);
  let reply='';
  // Same fixed generic schema for every selected route. The only selected
  // values in the offer are the action and name. Never send graph, source,
  // history, private text or preset inventory, and never force a proposal.
  for await(const chunk of provider.chat(selectedActionProposalMessages(presetToolName,run.name),{signal,selectedActionProposal:true})){
    if(!current())throw Error(workflowPresetUnavailable);
    if(chunk.type==='error')throw Error(workflowPresetStopped);
    if(chunk.type==='text'&&chunk.text){reply+=chunk.text;if(reply.length>4096)throw Error(workflowPresetStopped);}
  }
  if(!current())throw Error(workflowPresetUnavailable);
  const input=decodeAgentPresetProposal(reply,run.name);
  if(!current())throw Error(workflowPresetUnavailable);
  return input;
}
export function formatAgentPresetResult(result:ToolResult,run:AgentWorkflowRun):string|undefined{
  // Checked on both sides of the synchronous tool-result event. The inspector
  // can read the receipt twice; retaining/replaying it in another run fails.
  const value=presetResults.read(result,run);
  if(!value||!agentPresetCurrent(run))return;
  if(value.kind==='text'&&typeof value.text==='string'&&value.text.length<=8192){
    // The conversation renders Markdown. Keep untrusted text an opaque JSON
    // literal, not an embedded link, image, HTML tag or another operation.
    const literal=display(value.text).replace(/[<>&\x60\[\]():*_~|!#]/g,c=>
      '\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'));
    return 'Actual approved local workflow result (not model-generated): '+literal;
  }
  if(value.kind==='word-count'&&Number.isSafeInteger(value.words)&&value.words>=0&&value.words<=8192)
    return 'Actual approved local workflow word count (not model-generated): '+value.words;
}

export function formatAgentPresetDenial(result:ToolResult,run:AgentWorkflowRun):string|undefined{
  const denied=presetResults.denial(result,run);
  return denied&&agentPresetCurrent(run)?denied:undefined;
}
