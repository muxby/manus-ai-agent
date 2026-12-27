import React,{useLayoutEffect,useRef,useState,useSyncExternalStore} from 'react';
import {useSettingsStore} from '../../store/useSettingsStore';
import {useAgentStore} from '../../store/useAgentStore';
import {composerDrafts,type ComposerDraftScope} from '../../lib/composerDrafts';
import {LOCAL_MCP_STORAGE_KEY} from '../../lib/localMcpInventory';
import {readEligibleManualMcpText,type MCPManualResult} from '../../agent-core/mcp/MCPClient';
import type {ManualManifest} from '../../agent-core/mcp/ManualToolContract';
import {
  discardMcpResultSummaryReview,executeMcpResultSummary,mcpSuggestionPrimary,
  prepareMcpResultSummaryReview,sameMcpSuggestionPrimary,type McpResultSummaryReview,type McpResultSummary,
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
  }catch{throw Error('Select a primary Ollama model and save its exact loopback access point in Manage Endpoints first. No model was contacted.');}
}

type OwnedReview=Readonly<{review:McpResultSummaryReview;saved:SavedPrimary;scope:ComposerDraftScope;view:string;question:string;text:string}>;
type OwnedAnswer=Readonly<{owner:OwnedReview;answer:McpResultSummary}>;
type Attempt=Readonly<{owner:OwnedReview;controller:AbortController}>;
export function ManualMcpResultSummary({manifest,source,selectionSignal,resultSignal,panelCurrent,panelOwnerCurrent}:{
  manifest:ManualManifest;source:MCPManualResult;selectionSignal:AbortSignal;resultSignal:AbortSignal;panelCurrent:()=>boolean;panelOwnerCurrent:()=>boolean;
}){
  const [question,setQuestion]=useState('');
  const questionRef=useRef('');
  const [review,setReview]=useState<OwnedReview>();
  const reviewed=useRef<OwnedReview|undefined>(undefined);
  const [answer,setAnswer]=useState<OwnedAnswer>();
  const answerRef=useRef<OwnedAnswer|undefined>(undefined);
  const [busy,setBusy]=useState(false);
  const [renderedAttempt,setRenderedAttempt]=useState<Attempt>();
  const active=useRef<AbortController|undefined>(undefined);
  const [notice,setNotice]=useState('');
  const scope=useSyncExternalStore(composerDrafts.subscribe,composerDrafts.getScope,composerDrafts.getScope);

  function retire(update=true,message=''){
    const prior=reviewed.current;reviewed.current=undefined;
    if(prior)discardMcpResultSummaryReview(prior.review);
    answerRef.current=undefined;
    const controller=active.current;active.current=undefined;controller?.abort();
    if(update){setReview(undefined);setAnswer(undefined);setBusy(false);setRenderedAttempt(undefined);setNotice(message);}
  }
  function ownerCurrent(owner:OwnedReview){
    return reviewed.current===owner&&panelOwnerCurrent()&&!selectionSignal.aborted&&!resultSignal.aborted&&
      owner.question===questionRef.current&&composerDrafts.isCurrent(owner.scope)&&
      useAgentStore.getState().view===owner.view&&readEligibleManualMcpText(manifest,source)===owner.text;
  }
  function owns(owner:OwnedReview){
    if(!ownerCurrent(owner))return false;
    try{
      // Both reads can synchronously revoke a lease. Recheck pure identity
      // after each one; a returned old byte string must not revive an ABA.
      if(!panelCurrent()||!ownerCurrent(owner))return false;
      const live=savedPrimary();
      const same=owner.saved.raw===live.raw&&sameMcpSuggestionPrimary(owner.review.primary,
        mcpSuggestionPrimary(live.modelConfig,live.providerAccessPoints));
      return same&&ownerCurrent(owner);
    }catch{return false;}
  }
  useLayoutEffect(()=>{
    // Revoke immediately on model/session/inventory changes, even ABA
    // changes between renders. Never publish an answer from a retired call.
    const invalidated=()=>{if(reviewed.current||active.current||answerRef.current)
      retire(true,'Summary cleared because its session, model, or selected result changed. Prepare a new review.');};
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
    resultSignal.addEventListener('abort',invalidated,{once:true});
    window.addEventListener('storage',storage);
    return ()=>{
      session();drafts();preferences();selectionSignal.removeEventListener('abort',invalidated);
      resultSignal.removeEventListener('abort',invalidated);
      window.removeEventListener('storage',storage);retire(false);
    };
  },[manifest,source,selectionSignal,resultSignal]);

  function prepare(){
    if(active.current)return;
    retire();
    try{
      if(!panelCurrent()||selectionSignal.aborted||resultSignal.aborted||!composerDrafts.isCurrent(scope))throw Error('The selected result or session changed.');
      const text=readEligibleManualMcpText(manifest,source);
      if(text===undefined)throw Error('This result is not eligible for local AI summary.');
      const saved=savedPrimary();
      const prepared=prepareMcpResultSummaryReview(manifest,source,saved.modelConfig,saved.providerAccessPoints,questionRef.current);
      const owner=Object.freeze({review:prepared,saved,scope,view:useAgentStore.getState().view,question:questionRef.current,text});
      reviewed.current=owner;
      if(!owns(owner)){
        if(reviewed.current===owner)retire(true,'The selected result, session or model changed.');
        return;
      }
      setReview(owner);
    }catch(error){setNotice(error instanceof Error?error.message:'Could not prepare the local summary review.');}
  }
  async function confirm(event:React.MouseEvent<HTMLButtonElement>){
    const owner=reviewed.current;
    if(!event.nativeEvent.isTrusted||!event.currentTarget.isConnected||!owner||owner!==review||active.current||answerRef.current)return;
    if(!owns(owner)){
      if(reviewed.current===owner)retire(true,'This review is no longer current. No new model request was sent.');
      return;
    }
    if(!ownerCurrent(owner)||active.current||answerRef.current)return;
    const controller=new AbortController();active.current=controller;
    setRenderedAttempt(Object.freeze({owner,controller}));setBusy(true);setReview(undefined);
    setNotice('Checking the selected model tag, then requesting one answer…');
    const attemptCurrent=()=>active.current===controller&&!controller.signal.aborted&&ownerCurrent(owner);
    const current=()=>attemptCurrent()&&owns(owner)&&attemptCurrent();
    try{
      const response=await executeMcpResultSummary(owner.review,AbortSignal.any([controller.signal,selectionSignal,resultSignal]),current);
      if(!current()){
        if(active.current===controller&&reviewed.current===owner)retire(true,'Summary cleared because its review changed.');
        return;
      }
      const accepted=Object.freeze({owner,answer:response});answerRef.current=accepted;setAnswer(accepted);
      setNotice('One unverified local AI answer. It is not a tool result or an action.');
    }catch(error){
      const valid=current();
      if(active.current===controller&&reviewed.current===owner){
        if(!valid)retire(true,'Summary cleared because its review changed.');
        else retire(true,error instanceof Error&&error.name!=='TimeoutError'&&error.name!=='AbortError'
          ?error.message:'The summary did not finish. No retry or fallback was sent.');
      }
    }finally{
      if(active.current===controller){active.current=undefined;setBusy(false);setRenderedAttempt(undefined);}
    }
  }
  function decline(owner:OwnedReview,event:React.MouseEvent<HTMLButtonElement>){
    if(!event.currentTarget.isConnected||owner!==reviewed.current||owner!==review||active.current||answerRef.current)return;
    retire(true,'Review declined. No model request was sent.');
  }
  function cancel(attempt:Attempt,event:React.MouseEvent<HTMLButtonElement>){
    if(!event.currentTarget.isConnected||attempt!==renderedAttempt||active.current!==attempt.controller||reviewed.current!==attempt.owner)return;
    retire(true,'Summary cancelled locally. If sent, the local service may already have received it. No retry was sent.');
  }
  function discard(exact:OwnedAnswer,event:React.MouseEvent<HTMLButtonElement>){
    if(!event.currentTarget.isConnected||exact!==answerRef.current||exact!==answer||reviewed.current!==exact.owner||active.current)return;
    retire(true,'Summary discarded. The server result is unchanged.');
  }
  return <div className="mt-2 space-y-2 rounded-md border border-border-subtle bg-bg-primary p-3" aria-label="Local AI result summary" role="group">
    <p className="font-semibold text-text-primary">Local AI result summary</p>
    <p>Optional interpretation of this current plain-text server result by your saved primary Ollama model. Server text and questions may contain private information or untrusted instructions. Review every character; do not send secrets or private data. Loopback is only the first hop, not proof of on-device inference. No model answer can register, approve or run a tool.</p>
    <label className="block space-y-1">Question about this result
      <textarea rows={3} maxLength={1024} value={question} className="w-full rounded-lg border border-border-subtle bg-bg-tertiary p-2"
        onChange={event=>{retire();questionRef.current=event.target.value;setQuestion(event.target.value);}}/>
    </label>
    <button className={action} type="button" disabled={busy||!question.trim()} onClick={prepare}>Review result summary request</button>
    {review&&<div className="space-y-2 rounded-md border border-accent-purple/40 p-3">
      <p>Exact recipient: <span dir="ltr" className="break-all font-mono">{review.review.chatUrl}</span></p>
      <p>Availability check first: GET <span dir="ltr" className="break-all font-mono">{review.review.catalogUrl}</span>, no body. One POST only if the selected tag is uniquely listed and not explicitly remote.</p>
      <p>Exact untrusted result text (JSON-escaped to show controls):</p>
      <pre aria-label="Reviewed server result text" dir="ltr" className="max-h-48 overflow-auto whitespace-pre-wrap break-all rounded bg-bg-tertiary p-2 font-mono">{JSON.stringify(review.text)}</pre>
      <p>Exact question (JSON-escaped):</p>
      <pre aria-label="Reviewed result question" dir="ltr" className="max-h-40 overflow-auto whitespace-pre-wrap break-all rounded bg-bg-tertiary p-2 font-mono">{JSON.stringify(review.question)}</pre>
      <p>Complete exact request body:</p>
      <pre aria-label="Exact local result summary request body" dir="ltr" className="max-h-64 overflow-auto whitespace-pre-wrap break-all rounded bg-bg-tertiary p-2 font-mono">{review.review.body}</pre>
      <div className="flex flex-wrap gap-2">
        <button className={action} type="button" onClick={event=>void confirm(event)}>Send reviewed result to Ollama once</button>
        <button className={action} type="button" onClick={event=>decline(review,event)}>Do not send result summary</button>
      </div>
    </div>}
    {busy&&renderedAttempt&&<button className={action} type="button" onClick={event=>cancel(renderedAttempt,event)}>Cancel result summary</button>}
    {answer&&<div className="space-y-2 rounded-md border border-accent-purple/40 p-3">
      <p className="font-semibold">Unverified local AI answer (plain text)</p>
      <pre aria-label="Local AI result answer" dir="ltr" className="max-h-64 overflow-auto whitespace-pre-wrap break-all rounded bg-bg-tertiary p-2 font-mono">{answer.answer.answer}</pre>
      <p>Not a verified server result. Compare with the original text. Manus does not save, submit, or act on this answer.</p>
      <button className={action} type="button" onClick={event=>discard(answer,event)}>Discard result answer</button>
    </div>}
    {notice&&<p role="status">{notice}</p>}
  </div>;
}
