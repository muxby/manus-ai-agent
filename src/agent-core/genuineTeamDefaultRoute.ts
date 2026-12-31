// Held first normal-runner route candidate. DATA/PREFLIGHT ONLY.
// No provider/ToolRegistry execution, permission request or IPC
// call exists here. The actual ED4 app-wide native broker, exact root/child
// ownership and real trusted team approval remain activation prerequisites.
// Do not route another task or fall back after a worker phase has begun.
import {planAgentTask,composerAttachmentCount,composerQuotedWordCount,composerQuotedWordCountPair} from './composerBrief';
import {decodeTextOnly} from './textOnly';
import {requireUtilityInputReviewTool} from './utilityInputReview';
import {literalUtilityArguments} from './namedUtility';
import {readPlan} from './genuineTeamContracts';
import type {Assignment,TeamTool} from './genuineTeamContracts';
import {prepareUtilityInput} from '../tools/utilityInput';
import type {UtilityParams} from '../tools/utilityInput';
import {WordCountTool,SlugifyTool} from '../tools/utilities';
import type {Tool} from './types';
import {localOllamaEndpoint,selectedOllamaTag} from '../providers/localOllama';
import {identifyTeamWorkerRequest,identifyOpenTeamProposalIntent,inspectTeamWorkerRequest} from './genuineTeamRuntime';
import type {TeamKernelRoot,TeamMember,TeamOwnerPins,TeamWorkerLease,TeamWorkerRequest,TeamWorkerPreview} from './genuineTeamRuntime';

type Recipient=Readonly<{provider:'ollama';model:string;endpoint:string}>;
// These flags describe the actual verified runner context. They are not
// capability tokens and must never be supplied by a model or queue payload.
type RouteInput=Readonly<{payload:string;source:'direct'|'verified-composer-queue';historyIsolated:boolean;
  attachmentBound:boolean;noteBound:boolean;privateFileBound:boolean;readWorkspaceSelected:boolean;outputFolderSelected:boolean;
  local:unknown;candidateCount:number}>;
declare const candidateBrand:unique symbol;
export type HeldIndependentUtilityCandidate=Readonly<{[candidateBrand]:true;kind:'held-independent-utility';
  toolName:TeamTool;assignment:Assignment;rawPlan:string;inputJson:string;recipient:Recipient}>;
type Result=Readonly<{kind:'held-candidate';candidate:HeldIndependentUtilityCandidate}>|
  Readonly<{kind:'not-applicable'|'invalid-literal-or-route'}>;
type StaticBaseline=Readonly<{tool:Tool;name:TeamTool;execute:Tool['execute'];schema:Tool['schema'];
  properties:object;field:object;required:readonly unknown[];maxLength:number;description:string}>;
type CandidateBinding={baseline:StaticBaseline;tool:Tool;input:UtilityParams;
  root?:TeamKernelRoot;member?:TeamMember;childId?:string;checking:boolean;retired:boolean};
const candidates=new WeakMap<object,CandidateBinding>();
const skip=():Result=>Object.freeze({kind:'not-applicable'});
const invalid=():Result=>Object.freeze({kind:'invalid-literal-or-route'});

function ownData(value:unknown,keys:readonly string[]):Record<string,unknown>|null{
  try{
    if(!value||typeof value!=='object'||![Object.prototype,null].includes(Object.getPrototypeOf(value))||
      Reflect.ownKeys(value).length!==keys.length)return null;
    const out:Record<string,unknown>=Object.create(null);
    for(const key of keys){
      const d=Object.getOwnPropertyDescriptor(value,key);
      if(!d||!d.enumerable||!Object.hasOwn(d,'value'))return null;
      out[key]=d.value;
    }
    return out;
  }catch{return null;}
}
function localRecipient(value:unknown):Recipient|null{
  const x=ownData(value,['provider','model','endpoint']);
  if(!x||x.provider!=='ollama'||typeof x.model!=='string'||x.model.length>128||selectedOllamaTag(x.model)!==x.model||
    !/^[A-Za-z0-9][A-Za-z0-9._-]*(?:\/[A-Za-z0-9][A-Za-z0-9._-]*)*:[A-Za-z0-9][A-Za-z0-9._-]*$/.test(x.model)||
    !x.model||/^local:/i.test(x.model)||/(?::cloud|-cloud)$/i.test(x.model)||typeof x.endpoint!=='string')return null;
  try{
    if(localOllamaEndpoint(x.endpoint)!==x.endpoint)return null;
    // Match the first native assigned route rather than rewriting a selected
    // URL/tag at dispatch: plain loopback HTTP, explicit non-privileged port.
    const native=new URL(x.endpoint);
    if(native.protocol!=='http:'||!['localhost','127.0.0.1','[::1]'].includes(native.hostname)||
      !native.port||Number(native.port)<1024)return null;
    return Object.freeze({provider:'ollama',model:x.model,endpoint:x.endpoint});
  }catch{return null;}
}
function ownValue(object:object,key:string){
  const d=Object.getOwnPropertyDescriptor(object,key);
  return d?.enumerable&&Object.hasOwn(d,'value')?d.value:undefined;
}
// Capture actual static own data and nested schema references before ANY
// source/parser/registry callback. Subsequent checks inspect those original
// plain objects only, never a substituted nested schema or getter. This
// deliberately supports just the existing two simple text schemas.
function captureStatic(tool:Tool,name:TeamTool):StaticBaseline|null{
  const execute=ownValue(tool,'execute'),schema=ownValue(tool,'schema');
  if(ownValue(tool,'name')!==name||typeof execute!=='function'||!schema||typeof schema!=='object')return null;
  const root=ownData(schema,['type','additionalProperties','properties','required']);
  if(!root||root.type!=='object'||root.additionalProperties!==false||!root.properties||typeof root.properties!=='object'||
    !Array.isArray(root.required)||Object.getPrototypeOf(root.required)!==Array.prototype||
    Reflect.ownKeys(root.required).length!==2||root.required.length!==1||ownValue(root.required,'0')!=='text')return null;
  const props=ownData(root.properties,['text']);
  if(!props||!props.text||typeof props.text!=='object')return null;
  const field=ownData(props.text,['type','maxLength','description']);
  if(!field||field.type!=='string'||typeof field.maxLength!=='number'||!Number.isSafeInteger(field.maxLength)||
    field.maxLength<1||typeof field.description!=='string')return null;
  return Object.freeze({tool,name,execute,schema,properties:root.properties,field:props.text,required:root.required,
    maxLength:field.maxLength,description:field.description}) as StaticBaseline;
}
function baselineCurrent(b:StaticBaseline){
  // Do not inspect a replacement schema object or invoke a changed accessor.
  if(ownValue(b.tool,'name')!==b.name||ownValue(b.tool,'execute')!==b.execute||ownValue(b.tool,'schema')!==b.schema)return false;
  const root=ownData(b.schema,['type','additionalProperties','properties','required']);
  if(!root||root.type!=='object'||root.additionalProperties!==false||root.properties!==b.properties||root.required!==b.required||
    Object.getPrototypeOf(b.required)!==Array.prototype||Reflect.ownKeys(b.required).length!==2||
    b.required.length!==1||ownValue(b.required,'0')!=='text')return false;
  const props=ownData(b.properties,['text']);
  if(!props||props.text!==b.field)return false;
  const field=ownData(b.field,['type','maxLength','description']);
  return !!field&&field.type==='string'&&field.maxLength===b.maxLength&&field.description===b.description;
}
function staticTool(tool:Tool):tool is Tool&{name:TeamTool}{
  return (tool===WordCountTool&&tool.name==='Utility.wordCount')||
    (tool===SlugifyTool&&tool.name==='Utility.slugify');
}
// Inert metadata for review of a separately selected pair source. This is
// not an independent utility candidate: the actual registry must not accept
// it as per-child approval, execution or observation authority.
export type HeldCountPairSourceData=Readonly<{literals:readonly [string,string];recipient:Recipient}>;
export function prepareHeldCountPairSourceData(payload:string,local:unknown,offered:readonly Tool[],
  lookup:(name:string)=>Tool|undefined):HeldCountPairSourceData|null{
  try{
    const baseline=captureStatic(WordCountTool,'Utility.wordCount');if(!baseline)return null;
    const literals=composerQuotedWordCountPair(payload),recipient=localRecipient(local);
    if(!literals||!recipient||!baselineCurrent(baseline)||lookup('Utility.wordCount')!==WordCountTool||
      !Array.prototype.includes.call(offered,WordCountTool)||!baselineCurrent(baseline))return null;
    for(const text of literals){
      const input=prepareUtilityInput(WordCountTool,Object.freeze({text}));
      if(!input||'error' in input||input.input.text!==text||!baselineCurrent(baseline))return null;
    }
    return Object.freeze({literals,recipient});
  }catch{return null;}
}
// Accept the existing closed /review utility literal or one ordinary
// verified-isolated composer word-count question with a quoted literal.
// Neither path permits guessed arguments or arbitrary model-picked tools.
export function prepareHeldIndependentUtility(input:RouteInput,offered:readonly Tool[],lookup:(name:string)=>Tool|undefined):Result{
  // Baseline is fixed at entry, including the unselected static utility.
  // A lookup/offered/parser/input trap may not replace either reference and
  // have that replacement recorded as trusted candidate authority.
  let word:StaticBaseline|null,slug:StaticBaseline|null;
  try{word=captureStatic(WordCountTool,'Utility.wordCount');slug=captureStatic(SlugifyTool,'Utility.slugify');}
  catch{return invalid();}
  if(!word||!slug)return invalid();
  const unchanged=()=>baselineCurrent(word)&&baselineCurrent(slug);
  const x=ownData(input,['payload','source','historyIsolated','attachmentBound','noteBound','privateFileBound',
    'readWorkspaceSelected','outputFolderSelected','local','candidateCount']);
  if(!x||typeof x.payload!=='string'||x.payload.length>16384||new TextEncoder().encode(x.payload).length>16384||
    (x.source!=='direct'&&x.source!=='verified-composer-queue')||typeof x.historyIsolated!=='boolean'||
    ['attachmentBound','noteBound','privateFileBound','readWorkspaceSelected','outputFolderSelected'].some(k=>typeof x[k]!=='boolean'))return invalid();
  // No automatic history, profile/context, selected file/note/output
  // grant, other candidate, remote/model fallback or broader tool lane.
  if(x.attachmentBound||x.noteBound||x.privateFileBound||x.readWorkspaceSelected||x.outputFolderSelected||
    x.candidateCount!==1||(x.source==='verified-composer-queue'&&x.historyIsolated!==true))return skip();
  const recipient=localRecipient(x.local);
  if(!recipient)return skip(); // selected config only; catalogue/broker not proved here
  try{
    if(decodeTextOnly(x.payload))return skip();
    if(x.source==='verified-composer-queue'&&composerAttachmentCount(x.payload)!==0)return skip();
    const plan=planAgentTask(x.payload,x.source);
    const quotedWordCount=x.source==='verified-composer-queue'?composerQuotedWordCount(x.payload):undefined;
    if(quotedWordCount===undefined&&(plan.utilityInputReview!==true||plan.reviewers.length!==1||plan.reviewers[0]!=='reviewer'))return skip();
    if(!unchanged())return invalid();
    const exactLookup=(name:string)=>{
      const found=lookup(name);
      if(!unchanged())throw new Error('Static utility changed during candidate lookup.');
      return found;
    };
    // The ordinary form is a literal word-count request only. It cannot
    // select another tool or turn appended prose into an instruction.
    const tool=quotedWordCount===undefined?requireUtilityInputReviewTool(plan.objective,offered,exactLookup):
      exactLookup('Utility.wordCount');
    if(!tool||!unchanged()||!staticTool(tool)||quotedWordCount!==undefined&&(tool!==WordCountTool||!offered.includes(tool)))return invalid();
    const baseline=tool===word.tool?word:slug;
    const literal=quotedWordCount===undefined?literalUtilityArguments(tool,plan.objective):Object.freeze({text:quotedWordCount});
    if(!literal)return skip(); // broader prose retains its existing route
    if(Object.keys(literal).length!==1||typeof literal.text!=='string')return invalid();
    const prepared=prepareUtilityInput(tool,literal);
    if(!prepared||'error' in prepared||typeof prepared.input.text!=='string'||
      prepared.input.text!==literal.text)return invalid();
    const title=tool===WordCountTool?'Independent word-count helper':'Independent slug helper';
    const task='Use the assigned utility on the exact submitted literal and report the observed scalar.';
    const rawPlan=JSON.stringify({mode:'team',assignments:[{title,task,tools:[baseline.name],literalText:prepared.input.text}]});
    let assignment:Assignment;
    // The held worker protocol is narrower than the existing utility
    // parser. A larger, multiline/control-containing or empty text is not
    // moved to this first slice and no text is silently rewritten/truncated.
    try{assignment=readPlan(rawPlan).assignments[0];}catch{return skip();}
    if(!unchanged())return invalid();
    const candidate=Object.freeze({kind:'held-independent-utility',toolName:baseline.name,assignment,rawPlan,
      inputJson:prepared.json,recipient}) as HeldIndependentUtilityCandidate;
    candidates.set(candidate,{baseline,tool,input:prepared.input,checking:false,retired:false});
    return Object.freeze({kind:'held-candidate',candidate});
  }catch{return invalid();}
}
type ModelData=Readonly<{kind:'model-preview';childId:string;phase:'propose'|'answer';recipient:Recipient;
  messages:Extract<TeamWorkerPreview,{kind:'model'}>['messages'];responseFormat:Extract<TeamWorkerPreview,{kind:'model'}>['responseFormat']}>;
type ApprovalData=Readonly<{kind:'approval-preview';sessionId:string;runId:string;childId:string;title:string;recipient:Recipient;
  // Exact existing utility consent data, not a real request, grant or
  // sufficient child-owner proof. Production must bind a new exact team
  // consent event/receipt to these values at the actual UI/action boundary.
  legacyPermissionData:Readonly<{toolName:TeamTool;category:'system:access';actionDescription:string;signal:AbortSignal;onceOnly:true;
    preview:Readonly<{kind:'utility';content:string}>}>}>;
function sameAssignment(a:Assignment,b:Assignment){
  return a.title===b.title&&a.task===b.task&&a.tool===b.tool&&a.literal===b.literal;
}
// Untrusted native-facing correlation DATA only. This is NOT a native
// root/member, selection, proposal attempt, grant or request to a provider.
// The prospective native owner MUST independently resolve the actual accepted
// root/member and selected installation, and construct its own prompt.
// No renderer-observed scalar, provider recipient, prompt or schema is exported.
export type HeldNativeProposalCorrelation=Readonly<{kind:'held-native-proposal-correlation';
  purpose:'agent-assigned-utility';phase:'propose';
  correlation:Readonly<{sessionId:string;runId:string;childId:string}>;
  assignment:Readonly<{tool:TeamTool;literal:string}>}>;
type NativeCorrelationContext=Readonly<{root:TeamKernelRoot;sourceCurrent:()=>boolean}>;
const correlationId=(value:string)=>typeof value==='string'&&/^[A-Za-z0-9_.:-]{1,128}$/.test(value);
// A candidate may bind one actual R8 kernel root/member only. Compare the
// exact worker phase/request/recipient/assignment; inspect is inert and does
// not claim a catalogue, generation, consent, execution or settlement effect.
export function inspectHeldIndependentWorker(candidate:HeldIndependentUtilityCandidate,request:TeamWorkerRequest,
  lease:TeamWorkerLease,sessionId:string,runId:string,member:TeamMember|null,pins:TeamOwnerPins,endpoint:string,
  offered:readonly Tool[],lookup:(name:string)=>Tool|undefined):ModelData|ApprovalData|null{
  const result=inspectWorkerCandidate(candidate,request,lease,sessionId,runId,member,pins,endpoint,offered,lookup,null);
  return result?.kind==='model-preview'||result?.kind==='approval-preview'?result:null;
}
// Lower-level local-kernel data check. The selected-root/presenter adapter
// additionally binds the actual selected source and its exact locally
// reviewed kernel. A positive DATA result never creates native authority.
export function inspectHeldNativeProposalCorrelation(candidate:HeldIndependentUtilityCandidate,request:TeamWorkerRequest,
  lease:TeamWorkerLease,sessionId:string,runId:string,member:TeamMember|null,pins:TeamOwnerPins,endpoint:string,
  offered:readonly Tool[],lookup:(name:string)=>Tool|undefined,root:TeamKernelRoot,sourceCurrent:()=>boolean):HeldNativeProposalCorrelation|null{
  const result=inspectWorkerCandidate(candidate,request,lease,sessionId,runId,member,pins,endpoint,offered,lookup,{root,sourceCurrent});
  return result?.kind==='held-native-proposal-correlation'?result:null;
}
function inspectWorkerCandidate(candidate:HeldIndependentUtilityCandidate,request:TeamWorkerRequest,
  lease:TeamWorkerLease,sessionId:string,runId:string,member:TeamMember|null,pins:TeamOwnerPins,endpoint:string,
  offered:readonly Tool[],lookup:(name:string)=>Tool|undefined,native:NativeCorrelationContext|null):ModelData|ApprovalData|HeldNativeProposalCorrelation|null{
  const b=candidates.get(candidate);
  if(!b||b.retired)return null;
  if(b.checking){b.retired=true;return null;}
  b.checking=true;
  try{
    const identify=native?identifyOpenTeamProposalIntent:identifyTeamWorkerRequest;
    const id=identify(request,lease,sessionId,runId,member,pins,endpoint);
    if(!id||b.retired||id.endpoint!==candidate.recipient.endpoint||id.pins.recipient!==candidate.recipient||
      !sameAssignment(id.assignment,candidate.assignment)||
      (b.root!==undefined&&(b.root!==id.root||b.member!==id.member||b.childId!==id.childId))||
      (b.root===undefined&&id.kind!=='propose'))return null;
    // The native side only has a held proposal-preparation association today.
    // A renderer approval/answer is not a substitute for native consent or
    // an actual native operation/audit result. Never project those phases.
    if(native&&(id.root!==native.root||id.kind!=='propose'||request.phase!=='propose'||
      Object.hasOwn(request,'observation')||!correlationId(id.sessionId)||!correlationId(id.runId)||!correlationId(id.childId)))return null;
    // A changed static tool identity/schema/execute reference observed here
    // permanently retires this local candidate. Real registry dispatch must
    // revalidate after its last await/permission before any actual tool call.
    const exactStatic=()=>b.baseline.tool===b.tool&&b.baseline.name===candidate.toolName&&baselineCurrent(b.baseline);
    if(!exactStatic()||lookup(candidate.toolName)!==b.tool||!Array.prototype.includes.call(offered,b.tool)||!exactStatic()){
      b.retired=true;return null;
    }
    const prepared=prepareUtilityInput(b.tool,b.input);
    if(!prepared||'error' in prepared||prepared.json!==candidate.inputJson||b.retired||!exactStatic()){b.retired=true;return null;}
    // Last actual kernel-current check follows external registry and source
    // callbacks. Native-facing data deliberately does NOT construct a
    // renderer prompt/format or read a renderer result to send to native.
    let p:TeamWorkerPreview|null=null;
    if(native){
      if(!native.sourceCurrent()||b.retired){b.retired=true;return null;}
      const now=identifyOpenTeamProposalIntent(request,lease,sessionId,runId,member,pins,endpoint);
      if(!now||b.retired||now.root!==id.root||now.member!==id.member||now.childId!==id.childId||
        now.assignment!==id.assignment||now.kind!=='propose')return null;
    }else{
      p=inspectTeamWorkerRequest(request,lease,sessionId,runId,member,pins,endpoint);
      if(!p||b.retired||p.childId!==id.childId)return null;
    }
    // The actual kernel-current callback above is trusted plumbing, but it
    // may synchronously replace a registered function/schema. Revalidate
    // the original plain static schema and exact prepared JSON AFTER it,
    // without another external lookup or capability/owner callback.
    if(!exactStatic()){b.retired=true;return null;}
    const finalPrepared=prepareUtilityInput(b.tool,b.input);
    if(!finalPrepared||'error' in finalPrepared||finalPrepared.json!==candidate.inputJson||!exactStatic()){
      b.retired=true;return null;
    }
    let result:ModelData|ApprovalData|HeldNativeProposalCorrelation;
    if(native){
      const literal=id.assignment.literal,tool=id.assignment.tool;
      if(typeof literal!=='string'||tool!==candidate.toolName)return null;
      result=Object.freeze({kind:'held-native-proposal-correlation',purpose:'agent-assigned-utility',phase:'propose',
        correlation:Object.freeze({sessionId:id.sessionId,runId:id.runId,childId:id.childId}),
        assignment:Object.freeze({tool,literal})});
    }else if(p?.kind==='model'){
      result=Object.freeze({kind:'model-preview',childId:id.childId,phase:p.phase,recipient:candidate.recipient,messages:p.messages,responseFormat:p.responseFormat});
    }else{
      if(!p||p.tool!==candidate.toolName||p.inputJson!==candidate.inputJson)return null;
      result=Object.freeze({kind:'approval-preview',sessionId,runId,childId:id.childId,title:p.title,recipient:candidate.recipient,
        legacyPermissionData:Object.freeze({toolName:candidate.toolName,category:'system:access',
          actionDescription:'Execute tool '+candidate.toolName,signal:lease.signal,onceOnly:true,
          preview:Object.freeze({kind:'utility',content:p.inputJson})})});
    }
    if(b.root===undefined){b.root=id.root;b.member=id.member;b.childId=id.childId;}
    return result;
  }catch{b.retired=true;return null;}finally{b.checking=false;}
}
