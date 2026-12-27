import React,{useLayoutEffect,useRef,useState,useSyncExternalStore} from 'react';
import {useSettingsStore} from '../../store/useSettingsStore';
import {useAgentStore} from '../../store/useAgentStore';
import {composerDrafts,type ComposerDraftScope} from '../../lib/composerDrafts';
import {LOCAL_MCP_STORAGE_KEY} from '../../lib/localMcpInventory';
import {manualArgumentSuggestionSchema,type ManualManifest} from '../../agent-core/mcp/ManualToolContract';
import {
  discardMcpSuggestionReview,discardMcpSuggestionResult,executeMcpSuggestion,mcpSuggestionPrimary,
  prepareMcpSuggestionReview,sameMcpSuggestionPrimary,takeMcpSuggestionResult,
  type McpSuggestionReview,type McpSuggestionResult,
} from '../../agent-core/mcp/manualMcpModelSuggestion';

const action='rounded-lg border border-border-subtle bg-bg-tertiary px-3 py-2 text-xs font-semibold text-text-secondary hover:text-text-primary disabled:opacity-40';
const settingsKey='ai-agent-settings';
type SavedPrimary=Readonly<{raw:string;modelConfig:unknown;providerAccessPoints:unknown}>;
function savedPrimary():SavedPrimary{
  try{
    const raw=localStorage.getItem(settingsKey);
    if(raw===null||raw.length>65_536||new TextEncoder().encode(raw).length>65_536)throw Error();
    const state=JSON.parse(raw).state;
    if(!state||typeof state!=='object'||!Object.hasOwn(state,'modelConfig'))throw Error();
    const providerAccessPoints=state.providerAccessPoints??{};
    const saved=mcpSuggestionPrimary(state.modelConfig,providerAccessPoints);
    const live=useSettingsStore.getState();
    if(!sameMcpSuggestionPrimary(saved,mcpSuggestionPrimary(live.modelConfig,live.providerAccessPoints)))throw Error();
    return Object.freeze({raw,modelConfig:state.modelConfig,providerAccessPoints});
  }catch{throw Error('Select a primary Ollama model and save its exact loopback access point (for example http://localhost:11434) in Manage Endpoints first. No model was contacted.');}
}

type OwnedReview=Readonly<{review:McpSuggestionReview;saved:SavedPrimary;scope:ComposerDraftScope;view:string;objective:string}>;
type OwnedResult=Readonly<{owner:OwnedReview;result:McpSuggestionResult}>;
type Attempt=Readonly<{owner:OwnedReview;controller:AbortController}>;
export function ManualMcpSuggestion({manifest,selectionSignal,selectionCurrent,panelCurrent,onUse}:{
  manifest:ManualManifest;selectionSignal:AbortSignal;selectionCurrent:()=>boolean;
  panelCurrent:()=>boolean;onUse:(argsJson:string)=>boolean;
}){
  const [objective,setObjective]=useState('');
  const objectiveRef=useRef('');
  const [review,setReview]=useState<OwnedReview>();
  const reviewed=useRef<OwnedReview|undefined>(undefined);
  const [result,setResult]=useState<OwnedResult>();
  const resultRef=useRef<OwnedResult|undefined>(undefined);
  const [busy,setBusy]=useState(false);
  const [renderedAttempt,setRenderedAttempt]=useState<Attempt>();
  const active=useRef<AbortController|undefined>(undefined);
  const [notice,setNotice]=useState('');
  const scope=useSyncExternalStore(composerDrafts.subscribe,composerDrafts.getScope,composerDrafts.getScope);

  function retire(update=true,message=''){
    const prior=reviewed.current;reviewed.current=undefined;
    if(prior)discardMcpSuggestionReview(prior.review);
    const suggestion=resultRef.current;resultRef.current=undefined;
    if(suggestion)discardMcpSuggestionResult(suggestion.result);
    const controller=active.current;active.current=undefined;controller?.abort();
    if(update){setReview(undefined);setResult(undefined);setBusy(false);setRenderedAttempt(undefined);setNotice(message);}
  }
  function owns(owner:OwnedReview){
    if(reviewed.current!==owner||!panelCurrent()||selectionSignal.aborted||!selectionCurrent()||
        owner.objective!==objectiveRef.current||!composerDrafts.isCurrent(owner.scope)||
        useAgentStore.getState().view!==owner.view)return false;
    try{
      const live=savedPrimary();
      return owner.saved.raw===live.raw&&sameMcpSuggestionPrimary(owner.review.primary,
        mcpSuggestionPrimary(live.modelConfig,live.providerAccessPoints));
    }catch{return false;}
  }

  // Retire synchronously on every relevant store transition, including an
  // A→B→A change between React renders. Exact reads before/after transport
  // additionally cover storage that changed before its event was delivered.
  useLayoutEffect(()=>{
    const invalidated=()=>{if(reviewed.current||active.current||resultRef.current)
      retire(true,'Suggestion cleared because its session, model, or selected contract changed. Prepare a new review.');};
    const session=useAgentStore.subscribe((next,prev)=>{
      if(next.currentSessionId!==prev.currentSessionId||next.view!==prev.view||
          reviewed.current&&!composerDrafts.isCurrent(reviewed.current.scope))invalidated();
    });
    const drafts=composerDrafts.subscribe(()=>{
      if(reviewed.current&&!composerDrafts.isCurrent(reviewed.current.scope))invalidated();
    });
    const preferences=useSettingsStore.subscribe((next,prev)=>{
      if(next.modelConfig!==prev.modelConfig||next.providerAccessPoints!==prev.providerAccessPoints)invalidated();
    });
    const storage=(event:StorageEvent)=>{
      if(event.key===settingsKey||event.key===LOCAL_MCP_STORAGE_KEY||event.key===null)invalidated();
    };
    selectionSignal.addEventListener('abort',invalidated,{once:true});
    window.addEventListener('storage',storage);
    return ()=>{
      session();drafts();preferences();selectionSignal.removeEventListener('abort',invalidated);
      window.removeEventListener('storage',storage);retire(false);
    };
  },[manifest,selectionSignal]);

  function prepare(){
    if(active.current)return;
    retire();
    try{
      if(!panelCurrent()||selectionSignal.aborted||!selectionCurrent()||!composerDrafts.isCurrent(scope))throw Error('The selected contract or session changed.');
      const saved=savedPrimary();
      const prepared=prepareMcpSuggestionReview(manifest,saved.modelConfig,saved.providerAccessPoints,objectiveRef.current);
      const owner=Object.freeze({review:prepared,saved,scope,view:useAgentStore.getState().view,objective:objectiveRef.current});
      reviewed.current=owner;
      if(!owns(owner)){retire();throw Error('The selected contract, session or model changed.');}
      setReview(owner);
    }catch(error){setNotice(error instanceof Error?error.message:'Could not prepare the local suggestion review.');}
  }
  async function confirm(event:React.MouseEvent<HTMLButtonElement>){
    const owner=reviewed.current;
    if(!event.nativeEvent.isTrusted||!event.currentTarget.isConnected||!owner||owner!==review||active.current||resultRef.current)return;
    if(!owns(owner)){retire(true,'This review is no longer current. No new model request was sent.');return;}
    const controller=new AbortController();active.current=controller;
    setRenderedAttempt(Object.freeze({owner,controller}));setBusy(true);setReview(undefined);setNotice('Checking the selected model tag, then requesting one suggestion…');
    const current=()=>active.current===controller&&!controller.signal.aborted&&owns(owner);
    try{
      const answer=await executeMcpSuggestion(owner.review,AbortSignal.any([controller.signal,selectionSignal]),current);
      if(!current()){discardMcpSuggestionResult(answer);if(active.current===controller)retire(true,'Suggestion cleared because its review changed. Existing arguments are unchanged.');return;}
      const accepted=Object.freeze({owner,result:answer});resultRef.current=accepted;setResult(accepted);
      setNotice('Validated argument suggestion. It has not been copied, approved or run.');
    }catch(error){
      if(active.current===controller&&!current())retire(true,'Suggestion cleared because its review changed. Existing arguments are unchanged.');
      else if(current())retire(true,error instanceof Error&&error.name!=='TimeoutError'&&error.name!=='AbortError'
        ? error.message:'The suggestion did not finish. No retry or fallback was sent.');
    }finally{
      if(active.current===controller){active.current=undefined;setBusy(false);setRenderedAttempt(undefined);}
    }
  }
  function decline(owner:OwnedReview,event:React.MouseEvent<HTMLButtonElement>){
    if(!event.currentTarget.isConnected||owner!==reviewed.current||owner!==review||active.current||resultRef.current)return;
    retire(true,'Review declined. No model request was sent.');
  }
  function cancel(attempt:Attempt,event:React.MouseEvent<HTMLButtonElement>){
    if(!event.currentTarget.isConnected||attempt!==renderedAttempt||active.current!==attempt.controller||reviewed.current!==attempt.owner)return;
    retire(true,'Suggestion cancelled locally. If sent, the local service may already have received it. No retry was sent.');
  }
  function discard(exact:OwnedResult,event:React.MouseEvent<HTMLButtonElement>){
    if(!event.currentTarget.isConnected||exact!==resultRef.current||exact!==result||reviewed.current!==exact.owner||active.current)return;
    retire(true,'Suggestion discarded. Existing arguments are unchanged.');
  }
  function useResult(event:React.MouseEvent<HTMLButtonElement>){
    const exact=resultRef.current;
    if(!event.nativeEvent.isTrusted||!event.currentTarget.isConnected||!exact||exact!==result||active.current)return;
    if(!owns(exact.owner)){retire(true,'The reviewed suggestion is no longer current. Existing arguments are unchanged.');return;}
    const argsJson=takeMcpSuggestionResult(exact.owner.review,exact.result,()=>owns(exact.owner));
    retire();
    if(argsJson===undefined||!onUse(argsJson))setNotice('The selected contract or arguments changed. Existing arguments are unchanged.');
  }
  let eligible=true;
  try{manualArgumentSuggestionSchema(manifest);}catch{eligible=false;}
  if(!eligible)return <p className="text-text-tertiary">AI suggestion is unavailable for this contract. Use manual arguments; only nonempty enum-free string, integer and boolean fields are supported.</p>;
  return <div className="space-y-2 rounded-md border border-border-subtle bg-bg-primary p-3" aria-label="Local AI argument suggestion" role="group">
    <p className="font-semibold text-text-primary">Local AI argument suggestion</p>
    <p>Optional preparation with your saved primary Ollama model and explicitly saved loopback access point. Save http://localhost:11434 in Manage Endpoints if using the usual local address. It receives only this objective and the selected tool’s structural field schema. Do not enter secrets or private information. Loopback is the first hop, not proof of on-device inference. No model request can run or approve an MCP call.</p>
    <label className="block space-y-1">Suggestion objective
      <textarea rows={3} maxLength={1024} value={objective} className="w-full rounded-lg border border-border-subtle bg-bg-tertiary p-2"
        onChange={event=>{retire();objectiveRef.current=event.target.value;setObjective(event.target.value);}}/>
    </label>
    <button className={action} type="button" disabled={busy||!objective.trim()} onClick={prepare}>Review local model request</button>
    {review&&<div className="space-y-2 rounded-md border border-accent-purple/40 p-3">
      <p>Exact recipient: <span dir="ltr" className="break-all font-mono">{review.review.chatUrl}</span></p>
      <p>Availability check first: GET <span dir="ltr" className="break-all font-mono">{review.review.catalogUrl}</span>, with no request body. One POST only if the selected tag is listed and not explicitly remote.</p>
      <pre aria-label="Exact local model request body" dir="ltr" className="max-h-64 overflow-auto whitespace-pre-wrap break-all rounded bg-bg-tertiary p-2 font-mono">{review.review.body}</pre>
      <div className="flex flex-wrap gap-2">
        <button className={action} type="button" onClick={event=>void confirm(event)}>Send reviewed request to Ollama once</button>
        <button className={action} type="button" onClick={event=>decline(review,event)}>Do not send suggestion request</button>
      </div>
    </div>}
    {busy&&renderedAttempt&&<button className={action} type="button" onClick={event=>cancel(renderedAttempt,event)}>Cancel suggestion</button>}
    {result&&<div className="space-y-2 rounded-md border border-accent-purple/40 p-3">
      <p className="font-semibold">Validated suggestion, not a trusted call</p>
      <pre aria-label="Validated suggested arguments" dir="ltr" className="max-h-64 overflow-auto whitespace-pre-wrap break-all rounded bg-bg-tertiary p-2 font-mono">{result.result.argsJson}</pre>
      <p>Using the suggestion copies only this JSON into the argument editor. Validate and preview the exact call separately, and approve Run only yourself.</p>
      <button className={action} type="button" onClick={useResult}>Use validated suggestion</button>
      <button className={action} type="button" onClick={event=>discard(result,event)}>Discard suggestion</button>
    </div>}
    {notice&&<p role="status">{notice}</p>}
  </div>;
}
