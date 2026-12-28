import React,{useLayoutEffect,useRef,useState,useSyncExternalStore} from 'react';
import {readEligibleManualMcpText,type MCPManualResult} from '../../agent-core/mcp/MCPClient';
import type {ManualManifest} from '../../agent-core/mcp/ManualToolContract';
import {composerDrafts,type ComposerDraftScope} from '../../lib/composerDrafts';
import {useAgentStore} from '../../store/useAgentStore';
import {
  prepareManualMcpResultDraft,commitManualMcpResultDraft,discardManualMcpResultDraft,staleMcpResultDraft,
  type ManualMcpResultDraftReview,type ManualMcpResultDraftSource,
} from '../../lib/manualMcpResultComposerDraft';

const action='rounded-lg border border-border-subtle bg-bg-tertiary px-3 py-2 text-xs font-semibold text-text-secondary hover:text-text-primary disabled:opacity-40';
type Owner=Readonly<{source:ManualMcpResultDraftSource;scope:ComposerDraftScope;view:string;host:HTMLDivElement;
  trigger:HTMLButtonElement;controller:AbortController;signal:AbortSignal}>;

export function ManualMcpResultDraft({manifest,source,selectionSignal,resultSignal,panelCurrent,panelOwnerCurrent}:{
  manifest:ManualManifest;source:MCPManualResult;selectionSignal:AbortSignal;resultSignal:AbortSignal;
  panelCurrent:()=>boolean;panelOwnerCurrent:()=>boolean;
}){
  const [review,setReview]=useState<ManualMcpResultDraftReview>();
  const [notice,setNotice]=useState('');
  const ownerRef=useRef<Owner|null>(null),reviewRef=useRef<ManualMcpResultDraftReview|null>(null);
  const group=useRef<HTMLDivElement>(null),prepareButton=useRef<HTMLButtonElement>(null);
  const confirmButton=useRef<HTMLButtonElement>(null),preview=useRef<HTMLTextAreaElement>(null);
  const scope=useSyncExternalStore(composerDrafts.subscribe,composerDrafts.getScope,composerDrafts.getScope);
  const sessionTitle=useAgentStore(state=>state.sessions.find(session=>session.id===state.currentSessionId)?.title);
  function retire(update=true,message=''){
    const owner=ownerRef.current,staged=reviewRef.current;
    ownerRef.current=null;reviewRef.current=null;
    if(staged)discardManualMcpResultDraft(staged);
    owner?.controller.abort();
    if(update){setReview(undefined);setNotice(message);}
  }
  function identity(owner:Owner){
    const exact=()=>ownerRef.current===owner&&owner.source.manifest===manifest&&owner.source.result===source&&
      owner.source.selectionSignal===selectionSignal&&owner.source.resultSignal===resultSignal&&!owner.signal.aborted&&
      !selectionSignal.aborted&&!resultSignal.aborted&&!document.hidden&&group.current===owner.host&&owner.host.isConnected&&
      prepareButton.current===owner.trigger&&owner.trigger.isConnected&&owner.host.contains(owner.trigger)&&
      composerDrafts.isCurrent(owner.scope)&&useAgentStore.getState().view===owner.view;
    return exact()&&panelOwnerCurrent()===true&&exact();
  }
  function owns(owner:Owner){
    try{
      if(!identity(owner))return false;
      // This performs the parent's exact raw inventory check. It may revoke
      // the selected result synchronously, including session/view ABA.
      return panelCurrent()===true&&identity(owner);
    }catch{return false;}
  }
  useLayoutEffect(()=>{
    if(!ownerRef.current)setReview(undefined);
    const invalidated=()=>{if(ownerRef.current)retire(true,staleMcpResultDraft);};
    const sessions=useAgentStore.subscribe((next,prev)=>{
      if(next.currentSessionId!==prev.currentSessionId||next.view!==prev.view)invalidated();
    });
    const drafts=composerDrafts.subscribe(()=>{
      if(ownerRef.current&&!composerDrafts.isCurrent(ownerRef.current.scope))invalidated();
    });
    const hidden=()=>{if(document.hidden)invalidated();};
    selectionSignal.addEventListener('abort',invalidated,{once:true});
    resultSignal.addEventListener('abort',invalidated,{once:true});
    document.addEventListener('visibilitychange',hidden);window.addEventListener('pagehide',invalidated);
    return ()=>{
      sessions();drafts();selectionSignal.removeEventListener('abort',invalidated);resultSignal.removeEventListener('abort',invalidated);
      document.removeEventListener('visibilitychange',hidden);window.removeEventListener('pagehide',invalidated);retire(false);
    };
  },[manifest,source,selectionSignal,resultSignal]);

  function prepare(event:React.MouseEvent<HTMLButtonElement>){
    const button=event.currentTarget,host=group.current;
    if(!event.nativeEvent.isTrusted||!host?.isConnected||!button.isConnected||button!==prepareButton.current||
        !host.contains(button)||ownerRef.current||reviewRef.current||document.hidden||!composerDrafts.isCurrent(scope)||
        selectionSignal.aborted||resultSignal.aborted||readEligibleManualMcpText(manifest,source)===undefined)return;
    const controller=new AbortController();
    const exactSource=Object.freeze({manifest,result:source,selectionSignal,resultSignal});
    const owner=Object.freeze({source:exactSource,scope,view:useAgentStore.getState().view,host,trigger:button,controller,
      signal:AbortSignal.any([controller.signal,selectionSignal,resultSignal])});
    ownerRef.current=owner;setNotice('');
    const prepared=prepareManualMcpResultDraft(exactSource,owner.signal,()=>owns(owner));
    if('message' in prepared){
      if(ownerRef.current===owner)retire(true,prepared.message);return;
    }
    if(!owns(owner)||prepared.review.scope!==owner.scope){
      discardManualMcpResultDraft(prepared.review);
      if(ownerRef.current===owner)retire(true,staleMcpResultDraft);
      return;
    }
    reviewRef.current=prepared.review;setReview(prepared.review);
  }
  function confirm(event:React.MouseEvent<HTMLButtonElement>,rendered:ManualMcpResultDraftReview){
    const owner=ownerRef.current,button=event.currentTarget,field=preview.current;
    if(!event.nativeEvent.isTrusted||!owner||reviewRef.current!==rendered||review!==rendered||
        button!==confirmButton.current||!button.isConnected)return;
    const host=owner.host,expectedPreview=JSON.stringify(rendered.text);
    const refs=()=>ownerRef.current===owner&&reviewRef.current===rendered&&review===rendered&&
      !document.hidden&&group.current===host&&host.isConnected&&
      button===confirmButton.current&&button.isConnected&&host.contains(button)&&!button.disabled&&
      field===preview.current&&!!field?.isConnected&&host.contains(field);
    const fields=()=>refs()&&field?.readOnly===true&&field.value===expectedPreview&&
      host.getClientRects().length>0&&field.getClientRects().length>0&&button.getClientRects().length>0&&refs();
    const confirmed=()=>{
      try{return refs()&&owns(owner)&&fields()&&owns(owner)&&fields();}
      catch{return false;}
    };
    if(!confirmed()){
      if(ownerRef.current===owner&&reviewRef.current===rendered)retire(true,staleMcpResultDraft);
      return;
    }
    const outcome=commitManualMcpResultDraft(rendered,owner.source,owner.signal,confirmed);
    if(ownerRef.current===owner&&reviewRef.current===rendered){
      retire(true,'message' in outcome?outcome.message:'Added exact MCP result text to this session’s editable draft. Nothing was sent or submitted.');
    }
  }
  const available=readEligibleManualMcpText(manifest,source)!==undefined&&!selectionSignal.aborted&&!resultSignal.aborted&&composerDrafts.isCurrent(scope);
  return <div ref={group} role="group" aria-label="Manual MCP result draft" className="mt-2 space-y-2 rounded-md border border-border-subtle bg-bg-primary p-3">
    <p className="font-semibold text-text-primary">Use exact MCP result in your composer draft</p>
    <p>Only the current successful plain-text result is eligible. It is untrusted server text and may contain private data or instructions. Review it carefully. Nothing is sent to a model or submitted automatically.</p>
    <button ref={prepareButton} type="button" className={action} disabled={!available||!!review} onClick={prepare}>Review exact result for draft</button>
    {review&&<div className="space-y-2 rounded-md border border-accent-purple/40 p-3">
      <p className="font-semibold text-text-primary">Draft destination: {review.scope.owner===null?'New session draft':sessionTitle||'Selected session draft'}</p>
      <label className="block space-y-1">Exact MCP result text for draft
        <textarea ref={preview} aria-label="Exact MCP result text for draft" rows={6} readOnly value={JSON.stringify(review.text)}
          dir="ltr" spellCheck={false} className="w-full rounded-lg border border-border-subtle bg-bg-tertiary p-2 font-mono"/>
      </label>
      <p>JSON string notation shows every character exactly; the surrounding quotes and escapes are not inserted. {review.hadDraft?'Existing draft text is preserved.':'The current draft was empty.'} Confirming saves this exact plain text locally in the selected draft. Settings stays open. If you later submit the draft, the selected model receives this text; review it again first. No extra tool call is made.</p>
      <div className="flex flex-wrap gap-2">
        <button ref={confirmButton} type="button" className={action} onClick={event=>confirm(event,review)}>Append reviewed MCP text to draft</button>
        <button type="button" className={action} onClick={()=>{if(reviewRef.current===review)retire(true,'Draft review discarded. Nothing was added.');}}>Discard MCP draft review</button>
      </div>
    </div>}
    {notice&&<p role="status">{notice}</p>}
  </div>;
}
