import React,{useLayoutEffect,useRef,useState,useSyncExternalStore} from 'react';
import {executeManualMCP,type MCPManualResult} from '../../agent-core/mcp';
import {prepareManualProposal,type ManualManifest,type ManualProposal} from '../../agent-core/mcp/ManualToolContract';
import { ManualMcpSuggestion } from './ManualMcpSuggestion';
import { ManualMcpResultSummary } from './ManualMcpResultSummary';
import {AgentMcpDraftHandoff} from './AgentMcpDraftHandoff';
import { ManualMcpResultDraft } from './ManualMcpResultDraft';
import {readEligibleManualMcpText} from '../../agent-core/mcp/MCPClient';
import { composerDrafts,type ComposerDraftScope } from '../../lib/composerDrafts';
import { useAgentStore } from '../../store/useAgentStore';
import { prepareManualMcpDraft, discardManualMcpDraft, type CommitManualMcpDraft, type ManualMcpDraftReview } from '../../lib/manualMcpComposerDraft';

type PreviewOwner=Readonly<{proposal:ManualProposal;generation:number;scope:ComposerDraftScope;view:string;signal:AbortSignal}>;
const retiredCall='The selected MCP endpoint or call owner changed. Nothing was called. Prepare and approve a new preview.';
type SummaryOwner=Readonly<{result:MCPManualResult;generation:number;scope:ComposerDraftScope;view:string;lease:AbortController}>;
const action='rounded-lg border border-border-subtle bg-bg-tertiary px-3 py-2 text-xs font-semibold text-text-secondary hover:text-text-primary disabled:opacity-40';

export function ManualMCPCall({manifest,selectionSignal,selectionCurrent,onClose,onComposerDraft}:{
  manifest:ManualManifest;selectionSignal:AbortSignal;selectionCurrent:()=>boolean;onClose:()=>void;onComposerDraft?:CommitManualMcpDraft;
}) {
  const [args,setArgs]=useState('{}');
  const [proposal,setProposal]=useState<ManualProposal>();
  const previewOwnerRef=useRef<PreviewOwner|undefined>(undefined);
  const [trusted,setTrusted]=useState(false);
  const [busy,setBusy]=useState(false);
  const [result,setResult]=useState<MCPManualResult>();
  const [status,setStatus]=useState('');
  const active=useRef<AbortController|null>(null);
  const suggestionEpoch=useRef(0);
  const [suggestionGeneration,setSuggestionGeneration]=useState(0);
  const summaryEpoch=useRef(0);
  const summaryOwnerRef=useRef<SummaryOwner|undefined>(undefined);
  const [summaryOwner,setSummaryOwner]=useState<SummaryOwner>();
  function retirePreview(update=true){
    previewOwnerRef.current=undefined;
    if(update){setProposal(undefined);setTrusted(false);}
  }
  function previewIdentityCurrent(owner:PreviewOwner){
    return previewOwnerRef.current===owner&&summaryEpoch.current===owner.generation&&
      owner.proposal.manifest===manifest&&owner.signal===selectionSignal&&!owner.signal.aborted&&
      composerDrafts.isCurrent(owner.scope)&&useAgentStore.getState().view===owner.view&&!active.current;
  }
  function previewCurrent(owner:PreviewOwner){
    if(!previewIdentityCurrent(owner))return false;
    let selected=false;
    try{selected=selectionCurrent()===true;}catch{/* unverifiable selection */}
    return selected&&previewIdentityCurrent(owner);
  }
  function retireSummary(update=true){
    const prior=summaryOwnerRef.current;
    summaryEpoch.current++;summaryOwnerRef.current=undefined;prior?.lease.abort();
    if(update)setSummaryOwner(undefined);
  }
  // Pure identity check for the child after its own raw storage read.
  function summaryIdentityCurrent(owner:SummaryOwner){
    return summaryOwnerRef.current===owner&&summaryEpoch.current===owner.generation&&!active.current&&
      !owner.lease.signal.aborted&&!selectionSignal.aborted&&composerDrafts.isCurrent(owner.scope)&&useAgentStore.getState().view===owner.view;
  }
  function summaryCurrent(owner:SummaryOwner){
    if(!summaryIdentityCurrent(owner))return false;
    let selected=false;
    try{selected=selectionCurrent();}catch{/* no current selection */}
    // Selection reads raw storage, which can synchronously retire the old
    // owner. Never grant it back or retire a different/newer owner.
    if(!summaryIdentityCurrent(owner))return false;
    // An observed out-of-band inventory mismatch permanently retires this
    // result lease even if the old bytes are restored.
    if(!selected){retireSummary();return false;}
    return true;
  }
  useLayoutEffect(()=>{
    // A changed selection can reuse the React component instance. Clear
    // retired state on the new lease rather than leaving old controls shown.
    if(!summaryOwnerRef.current)setSummaryOwner(undefined);
    let observedScope=composerDrafts.getScope();
    // A session or view transition retires result eligibility even if it
    // occurs during the manual call or returns to the same session (ABA).
    const sessions=useAgentStore.subscribe((next,prev)=>{
      if(next.currentSessionId!==prev.currentSessionId||next.view!==prev.view){retirePreview();retireSummary();}
    });
    const drafts=composerDrafts.subscribe(()=>{
      const current=composerDrafts.getScope();
      if(current!==observedScope){observedScope=current;retirePreview();retireSummary();}
    });
    const invalidated=()=>{retirePreview();retireSummary();};
    selectionSignal.addEventListener('abort',invalidated,{once:true});
    return ()=>{
      sessions();drafts();selectionSignal.removeEventListener('abort',invalidated);
      retirePreview(false);retireSummary(false);
    };
  },[manifest,selectionSignal]);
  function retireSuggestion(){suggestionEpoch.current++;setSuggestionGeneration(suggestionEpoch.current);}
  const scope=useSyncExternalStore(composerDrafts.subscribe,composerDrafts.getScope,composerDrafts.getScope);
  const selectedSessionTitle=useAgentStore(state=>state.sessions.find(session=>session.id===state.currentSessionId)?.title);
  const [helpReview,setHelpReview]=useState<ManualMcpDraftReview|null>(null);
  const reviewRef=useRef<ManualMcpDraftReview|null>(null),helpEpoch=useRef(0);
  const [helpNotice,setHelpNotice]=useState('');
  // Draft help is offered only before local call data or a result exists,
  // since navigating to the composer unmounts this manual panel.
  const canPrepareHelp=Boolean(onComposerDraft)&&args==='{}'&&!proposal&&!trusted&&!result&&!busy&&
    !selectionSignal.aborted&&composerDrafts.isCurrent(scope);
  function clearHelp(){
    helpEpoch.current++;
    if(reviewRef.current)discardManualMcpDraft(reviewRef.current);
    reviewRef.current=null;setHelpReview(null);
  }
  useLayoutEffect(()=>()=>{active.current?.abort();active.current=null;helpEpoch.current++;
    if(reviewRef.current)discardManualMcpDraft(reviewRef.current);
    reviewRef.current=null;
  },[]);
  useLayoutEffect(()=>{
    if(reviewRef.current){clearHelp();setHelpNotice('The selected MCP contract changed. Prepare a new summary.');}
  },[manifest,selectionSignal]);
  useLayoutEffect(()=>{
    if(reviewRef.current&&reviewRef.current.scope!==scope){
      clearHelp();setHelpNotice('The selected composer session changed. Prepare a new summary.');
    }
  },[scope]);
  function helpCurrent(){
    try{return canPrepareHelp&&!active.current&&!selectionSignal.aborted&&composerDrafts.isCurrent(scope)&&
      selectionCurrent()===true&&!active.current&&!selectionSignal.aborted&&composerDrafts.isCurrent(scope);}
    catch{return false;}
  }
  function prepareHelp(){
    const initial=helpEpoch.current;
    if(!helpCurrent()||helpEpoch.current!==initial)return;
    retireSuggestion();
    clearHelp();setHelpNotice('');
    const generation=helpEpoch.current;
    // The same closure is checked during preparation and after the observed
    // saved draft read in the one-use append. It cannot revive a cleared,
    // edited or substituted same-owner review once the reference is minted.
    let exact:ManualMcpDraftReview|null=null;
    const identity=()=>helpEpoch.current===generation&&reviewRef.current===exact;
    const current=()=>identity()&&helpCurrent()&&identity();
    try{
      const reviewed=prepareManualMcpDraft(manifest,selectionSignal,composerDrafts,current);
      if(!current()){discardManualMcpDraft(reviewed);return;}
      exact=reviewed;reviewRef.current=reviewed;setHelpReview(reviewed);
    }catch(error){if(identity())setHelpNotice(error instanceof Error?error.message:'Could not prepare argument help.');}
  }
  function addReviewedHelp(){
    const reviewed=reviewRef.current,generation=helpEpoch.current;
    const identity=()=>reviewRef.current===reviewed&&helpEpoch.current===generation;
    if(!reviewed||reviewed!==helpReview||!identity()||!helpCurrent()||!identity()||
        reviewed.scope!==scope||!onComposerDraft){
      if(identity()){clearHelp();setHelpNotice('The selected contract or composer session changed. Prepare a new summary.');}
      return;
    }
    const added=onComposerDraft(reviewed,manifest,selectionSignal);
    if(identity()){
      clearHelp();
      setHelpNotice(added.ok?'Summary added to the reviewed composer draft. Nothing was sent.':
        'message' in added?added.message:'Could not add the reviewed summary.');
    }
  }
  function prepare() {
    retirePreview();retireSummary();retireSuggestion();clearHelp();setHelpNotice('');
    setResult(undefined);setStatus('');
    const preparedScope=composerDrafts.getScope(),preparedView=useAgentStore.getState().view;
    const generation=summaryEpoch.current;
    try {
      // Reject over-budget drafts before JSON.parse; the contract additionally
      // bounds the exact validated serialized parameters and display preview.
      if(new TextEncoder().encode(args).length>4096)throw Error('Argument JSON is limited to 4 KiB.');
      let value:unknown;
      try {value=JSON.parse(args);} catch{throw Error('Enter one valid JSON object.');}
      const exact=prepareManualProposal(manifest,value);
      const owner=Object.freeze({proposal:exact,generation,scope:preparedScope,view:preparedView,signal:selectionSignal});
      previewOwnerRef.current=owner;
      if(!previewCurrent(owner)){retirePreview();throw Error(retiredCall);}
      setProposal(exact);
    } catch(error){setStatus(error instanceof Error?error.message:'Could not validate this proposal.');}
  }
  async function run() {
    if(!proposal || !trusted || active.current || selectionSignal.aborted)return;
    const prepared=previewOwnerRef.current;
    if(!prepared||prepared.proposal!==proposal||!previewCurrent(prepared)){
      retirePreview();setStatus(retiredCall);return;
    }
    // Retire the prepare-time receipt before beginning the single-use call.
    // The execution lease inherits that exact owner, never a replacement.
    retirePreview();retireSummary();retireSuggestion();clearHelp();setHelpNotice('');
    // Exactly one known epoch retirement belongs to this transition; if
    // another transition was observed, do not mint a newer owner's lease.
    const owner={generation:prepared.generation+1,scope:prepared.scope,view:prepared.view};
    if(summaryEpoch.current!==owner.generation||selectionSignal.aborted||
        !composerDrafts.isCurrent(owner.scope)||useAgentStore.getState().view!==owner.view){
      setStatus(retiredCall);return;
    }
    const exact=proposal, controller=new AbortController();
    active.current=controller;setBusy(true);setProposal(undefined);setTrusted(false);setStatus('Rechecking the exact local MCP contract…');
    // The approved call owns the exact manifest, selection, current session
    // epoch and view. A raw same-view inventory read can itself retire the
    // owner synchronously (including an A→B→A transition); recheck after it.
    const ownsCall=()=>active.current===controller&&!controller.signal.aborted&&!selectionSignal.aborted&&
      exact.manifest===manifest&&summaryEpoch.current===owner.generation&&
      composerDrafts.isCurrent(owner.scope)&&useAgentStore.getState().view===owner.view;
    let retired=false;
    const currentCall=()=>{
      if(retired||!ownsCall()){retired=true;return false;}
      let selected=false;
      try{selected=selectionCurrent()===true;}catch{/* unverifiable inventory */}
      if(!selected||!ownsCall()){retired=true;return false;}
      return true;
    };
    try{
      const response=await executeManualMCP(exact,AbortSignal.any([controller.signal,selectionSignal]),currentCall);
      // Verify again on return from the async transport before displaying
      // any raw result or minting its separate optional interpretation.
      let eligible=false;
      try{eligible=readEligibleManualMcpText(manifest,response)!==undefined;}catch{/* unsupported summary shape */}
      if(!currentCall()){
        if(active.current===controller&&!controller.signal.aborted&&!selectionSignal.aborted)
          setStatus('No confirmed tool result. The server may already have run the call; no retry was sent.');
        return;
      }
      setResult(response);setStatus(response.isError?'Server reported a tool error.':'Server returned a tool result.');
      if(eligible){
        const selected=Object.freeze({...owner,result:response,lease:new AbortController()});
        summaryOwnerRef.current=selected;setSummaryOwner(selected);
      }
    }catch(error){
      if(active.current===controller && !controller.signal.aborted && !selectionSignal.aborted)setStatus(error instanceof Error?error.message:'No confirmed tool result.');
    }finally{
      if(active.current===controller){active.current=null;setBusy(false);}
    }
  }
  function cancel(){
    retireSummary();active.current?.abort();active.current=null;setBusy(false);
    setStatus('Cancelled locally. If sent, the server may already have run the call. No retry was sent.');
  }
  return <div role="group" aria-label="Manual local MCP tool" className="mt-2 space-y-2 rounded-md border border-border-subtle p-3 text-xs text-text-secondary">
    <h4 className="font-semibold text-text-primary">Manual tool call</h4>
    <p className="break-all">Endpoint: <span className="font-mono">{manifest.endpoint}</span></p>
    <p className="break-all">Server: {manifest.serverName} · {manifest.serverVersion} · MCP {manifest.protocolVersion}</p>
    <p className="break-all">Tool: <span className="font-mono">{manifest.toolName}</span></p>
    <p>Server read-only and nondestructive annotations are claims, not guarantees. Only use a local server you trust. Calls may have effects and cannot be undone by Manus.</p>
    <p>Arguments must match the supported schema. Manual arguments and raw server results are not automatically saved or handed to the agent or a model. Eligible plain text can be separately reviewed for a local composer draft. Optional AI suggestion sends only a separately reviewed objective and structural schema. An eligible successful plain-text result can be sent only after its own separate model request review and confirmation.</p>
    <ul className="space-y-1">{manifest.fields.map(field=><li key={field.key} className="break-all">
      <span className="font-mono">{field.key}</span> · {field.type} · {field.required?'required':'optional'}
      {field.enum && ' · choices: '+JSON.stringify(field.enum).replace(/[\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/gu,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'))}
    </li>)}</ul>
    <div className="space-y-2 rounded-md border border-border-subtle bg-bg-primary p-3">
      <p className="font-semibold text-text-primary">Argument help in the normal composer</p>
      <p>This argument-help draft cannot authorize an MCP call. Review a structural summary from this reported contract and add it only as a local composer draft. No argument, result, endpoint, server description or enum value is included. If you later submit the draft, the chosen model receives its text; manual call validation and approval stay here in Settings. A separate selected agent task starts from an exact validated call below.</p>
      <button type="button" className={action} disabled={!canPrepareHelp} onClick={prepareHelp}>Prepare argument-help draft</button>
      {!canPrepareHelp&&<p>{!onComposerDraft?'Complete setup before using composer help.':
        !composerDrafts.isCurrent(scope)?'Select a live composer session first.':
        'Argument help is available before entering or validating arguments or receiving a result. Your current manual call data stays here.'}</p>}
      {helpReview&&<div className="space-y-2 rounded-md border border-accent-purple/40 p-3">
        <p className="font-semibold text-text-primary">Reviewed draft destination: {helpReview.scope.owner===null?'New session draft':selectedSessionTitle||'Selected session draft'}</p>
        <pre aria-label="Exact argument-help draft" dir="ltr" className="max-h-64 overflow-auto whitespace-pre-wrap break-all rounded bg-bg-tertiary p-2 font-mono">{helpReview.text}</pre>
        <p>Adding appends this exact summary to the current session draft and opens the composer. It does not send a message, register or call an MCP tool.</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={action} disabled={!canPrepareHelp||helpReview.scope!==scope} onClick={addReviewedHelp}>Add reviewed summary to composer</button>
          <button type="button" className={action} onClick={()=>{clearHelp();setHelpNotice('');}}>Discard help draft</button>
        </div>
      </div>}
      {helpNotice&&<p role="status">{helpNotice}</p>}
    </div>
    {args==='{}'&&!proposal&&!trusted&&!result&&!busy&&!helpReview&&!selectionSignal.aborted&&
      <ManualMcpSuggestion key={suggestionGeneration} manifest={manifest} selectionSignal={selectionSignal}
        selectionCurrent={selectionCurrent}
        panelCurrent={()=>suggestionEpoch.current===suggestionGeneration&&!active.current}
        onUse={json=>{
          if(suggestionEpoch.current!==suggestionGeneration||active.current||selectionSignal.aborted||!selectionCurrent())return false;
          retirePreview();retireSummary();retireSuggestion();clearHelp();setHelpNotice('');setArgs(json);setResult(undefined);setStatus('');return true;
        }}/>}
    <label className="block space-y-1">Tool arguments (JSON)
      <textarea rows={4} className="w-full rounded-lg border border-border-subtle bg-bg-tertiary p-2 font-mono" value={args}
        disabled={busy} onChange={event=>{retirePreview();retireSummary();retireSuggestion();clearHelp();setHelpNotice('');setArgs(event.target.value);setResult(undefined);setStatus('');}} />
    </label>
    <div className="flex flex-wrap gap-2">
      <button type="button" className={action} disabled={busy} onClick={prepare}>Validate and preview call</button>
      {busy && <button type="button" className={action} onClick={cancel}>Cancel manual call</button>}
      <button type="button" className={action} disabled={busy} onClick={()=>{retireSummary();retireSuggestion();onClose();}}>Close manual call</button>
    </div>
    {proposal && <div className="space-y-2 rounded-lg border border-accent-purple/40 p-3">
      <p className="font-semibold">Exact call to {proposal.manifest.endpoint}</p>
      <pre aria-label="Exact MCP call parameters" dir="ltr" className="max-h-64 overflow-auto whitespace-pre-wrap break-all rounded bg-bg-tertiary p-2 font-mono">{proposal.jsonPreview}</pre>
      {!busy&&<AgentMcpDraftHandoff proposal={proposal} signal={selectionSignal}
        current={()=>{const owner=previewOwnerRef.current;return !!owner&&owner.proposal===proposal&&previewCurrent(owner);}}/>}
      <label className="flex items-start gap-2"><input type="checkbox" checked={trusted} onChange={event=>setTrusted(event.target.checked)} />
        I trust this local server and approve these exact arguments for one call.</label>
      <button type="button" className={action} disabled={!trusted} onClick={()=>void run()}>Run approved call once</button>
    </div>}
    {status && <p role="status">{status}</p>}
    {result && <div>
      <p className="font-semibold">Actual server result (untrusted text)</p>
      <pre aria-label="Actual MCP tool result" dir="ltr" className="max-h-64 overflow-auto whitespace-pre-wrap break-all rounded bg-bg-tertiary p-2 font-mono">{result.resultJson}</pre>
      {summaryOwner?.result===result&&!busy&&!selectionSignal.aborted
        ?<React.Fragment key={summaryOwner.generation}>
          <ManualMcpResultDraft manifest={manifest} source={result} selectionSignal={selectionSignal} resultSignal={summaryOwner.lease.signal}
            panelCurrent={()=>summaryCurrent(summaryOwner)} panelOwnerCurrent={()=>summaryIdentityCurrent(summaryOwner)}/>
          <ManualMcpResultSummary manifest={manifest} source={result} selectionSignal={selectionSignal} resultSignal={summaryOwner.lease.signal}
            panelCurrent={()=>summaryCurrent(summaryOwner)} panelOwnerCurrent={()=>summaryIdentityCurrent(summaryOwner)}/>
        </React.Fragment>
        :<p className="mt-2 text-text-tertiary">Local AI summary is unavailable for this result. Draft handoff is also unavailable. Only a current successful single plain-text JSON result is supported.</p>}
    </div>}
  </div>;
}
