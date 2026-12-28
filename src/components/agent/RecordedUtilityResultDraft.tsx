import React,{useLayoutEffect,useRef,useState,useSyncExternalStore} from 'react';
import {composerDrafts,uniqueDraftOwner,type ComposerDraftScope} from '../../lib/composerDrafts';
import {useAgentStore} from '../../store/useAgentStore';
import {useTranscriptStore,type TranscriptEvent} from '../../store/useTranscriptStore';
import type {RecordedResultDisclosure} from './recordedUtilityResult';
import {
  commitRecordedResultDraft,discardRecordedResultDraft,ownsRecordedDraftSnapshot,prepareRecordedResultDraft,
  readRecordedDraftText,recordedDraftTextProblem,staleRecordedDraft,type RecordedDraftReview,type RecordedDraftSource,
} from './recordedResultComposerDraft';

const action='rounded border border-border-subtle px-2 py-1 text-[11px] text-text-tertiary hover:text-text-secondary disabled:opacity-50';
const prepareLabel='Review recorded text for draft';
const confirmLabel='Append reviewed recorded text to draft';
const discardLabel='Discard recorded text review';
type Owner=Readonly<{source:RecordedDraftSource;scope:ComposerDraftScope;host:HTMLDivElement;trigger:HTMLButtonElement;
  controller:AbortController;signal:AbortSignal}>;

function ownerMatches(state:ReturnType<typeof useAgentStore.getState>,scope:ComposerDraftScope){
  try{return state.view==='workspace'&&typeof scope.owner==='string'&&
    uniqueDraftOwner(state.currentSessionId,state.sessions)===scope.owner;}
  catch{return false;}
}
function eventsFor(state:ReturnType<typeof useTranscriptStore.getState>,owner:string):readonly TranscriptEvent[]|undefined{
  try{
    const slot=Object.getOwnPropertyDescriptor(state.eventsBySession,owner);
    return slot&&Object.hasOwn(slot,'value')&&Array.isArray(slot.value)?slot.value:undefined;
  }catch{return;}
}
// Only an existing connected presentation/action, not another dialog or a
// concealed old field. The result/preview may be scrollable for review.
function drawn(host:HTMLElement,node:HTMLElement|null):boolean{
  try{
    if(!node?.isConnected||!host.isConnected||!host.contains(node))return false;
    for(let el:HTMLElement|null=node,depth=0;el;el=el.parentElement){
      if(++depth>128||el.hidden||el.inert||el.getAttribute('aria-hidden')==='true')return false;
      const css=getComputedStyle(el);
      if(css.display==='none'||css.visibility!=='visible'||css.opacity==='0')return false;
    }
    return Array.from(node.getClientRects()).some(rect=>rect.width>0&&rect.height>0);
  }catch{return false;}
}
function isButton(host:HTMLElement,button:HTMLButtonElement|null,label:string){
  try{
    if(!button||button.type!=='button'||button.disabled||button.textContent!==label||!drawn(host,button))return false;
    const box=button.getBoundingClientRect();
    let left=Math.max(0,box.left),top=Math.max(0,box.top),right=Math.min(innerWidth,box.right),bottom=Math.min(innerHeight,box.bottom);
    for(let el=button.parentElement,depth=0;el;el=el.parentElement){
      if(++depth>128)return false;
      const css=getComputedStyle(el),rect=el.getBoundingClientRect();
      if(/^(auto|scroll|overlay|hidden|clip)$/.test(css.overflowX)){
        left=Math.max(left,rect.left+el.clientLeft);right=Math.min(right,rect.left+el.clientLeft+el.clientWidth);
      }
      if(/^(auto|scroll|overlay|hidden|clip)$/.test(css.overflowY)){
        top=Math.max(top,rect.top+el.clientTop);bottom=Math.min(bottom,rect.top+el.clientTop+el.clientHeight);
      }
    }
    if(![left,top,right,bottom].every(Number.isFinite)||right<=left||bottom<=top)return false;
    const hit=document.elementFromPoint((left+right)/2,(top+bottom)/2);
    return !!hit&&button.contains(hit)&&button.isConnected&&host.contains(button)&&!button.disabled&&button.textContent===label;
  }catch{return false;}
}

/** Nonmodal, local review of the one already expanded live timeline row.
 * No inference, execution, clipboard, permission, attachment or submission. */
export function RecordedUtilityResultDraft({selection,parentCurrent}:{
  selection:RecordedResultDisclosure;
  parentCurrent:()=>boolean;
}){
  const scope=useSyncExternalStore(composerDrafts.subscribe,composerDrafts.getScope,composerDrafts.getScope);
  const [review,setReview]=useState<RecordedDraftReview>();
  const [notice,setNotice]=useState('');
  const mounted=useRef(false),ownerRef=useRef<Owner|null>(null),reviewRef=useRef<RecordedDraftReview|null>(null);
  const committing=useRef<Owner|null>(null);
  const group=useRef<HTMLDivElement>(null),recorded=useRef<HTMLPreElement>(null),sourceLabel=useRef<HTMLParagraphElement>(null),prepareButton=useRef<HTMLButtonElement>(null);
  const confirmButton=useRef<HTMLButtonElement>(null),discardButton=useRef<HTMLButtonElement>(null),preview=useRef<HTMLTextAreaElement>(null);
  function retire(update=true,message=''){
    const old=ownerRef.current,staged=reviewRef.current;
    ownerRef.current=null;reviewRef.current=null;
    if(staged)discardRecordedResultDraft(staged);
    old?.controller.abort();
    if(update&&mounted.current){setReview(undefined);setNotice(message);}
  }
  function liveEvents(ownedScope:ComposerDraftScope):readonly TranscriptEvent[]|undefined{
    try{
      if(!mounted.current||document.hidden||document.visibilityState!=='visible'||
        ownedScope.owner!==selection.owner||!composerDrafts.isCurrent(ownedScope)||parentCurrent()!==true)return;
      const agent=useAgentStore.getState(),transcript=useTranscriptStore.getState();
      if(!ownerMatches(agent,ownedScope))return;
      const rows=eventsFor(transcript,selection.owner);
      if(!rows||useAgentStore.getState()!==agent||useTranscriptStore.getState()!==transcript||
        !composerDrafts.isCurrent(ownedScope)||document.hidden||parentCurrent()!==true||
        useAgentStore.getState()!==agent||useTranscriptStore.getState()!==transcript)return;
      return rows;
    }catch{return;}
  }
  function sourceDrawn(host:HTMLDivElement,ownedScope:ComposerDraftScope){
    try{
      const field=recorded.current,label=sourceLabel.current,expectedLabel='Recorded source: '+selection.label;
      return mounted.current&&group.current===host&&!!field&&field.childNodes.length===1&&
        field.firstChild?.nodeType===Node.TEXT_NODE&&field.firstChild.nodeValue===selection.detail&&
        field.getAttribute('aria-label')==='Recorded utility result'&&drawn(host,field)&&!!label&&label.textContent===expectedLabel&&drawn(host,label)&&
        readRecordedDraftText(selection,selection.owner,liveEvents(ownedScope))===selection.detail&&
        group.current===host&&recorded.current===field&&field.isConnected&&field.textContent===selection.detail&&
        sourceLabel.current===label&&label.isConnected&&label.textContent===expectedLabel;
    }catch{return false;}
  }
  function owns(owner:Owner){
    const exact=()=>ownerRef.current===owner&&owner.source.selection===selection&&!owner.signal.aborted&&
      composerDrafts.isCurrent(owner.scope)&&group.current===owner.host&&prepareButton.current===owner.trigger&&
      owner.trigger.isConnected&&owner.host.contains(owner.trigger)&&owner.trigger.textContent===prepareLabel&&drawn(owner.host,owner.trigger);
    try{return exact()&&sourceDrawn(owner.host,owner.scope)&&exact();}
    catch{return false;}
  }
  useLayoutEffect(()=>{
    mounted.current=true;
    if(!reviewRef.current){setReview(undefined);setNotice('');}
    // Check both delivered states: a reentrant subscriber may already have
    // returned to A by the time the outer B transition reaches us.
    const offAgent=useAgentStore.subscribe((next,previous)=>{
      const owner=ownerRef.current;
      if(owner&&(!ownerMatches(next,owner.scope)||!ownerMatches(previous,owner.scope)||!owns(owner))&&ownerRef.current===owner)
        retire(true,staleRecordedDraft);
    });
    const offEvents=useTranscriptStore.subscribe((next,previous)=>{
      const owner=ownerRef.current;
      if(owner&&(readRecordedDraftText(selection,selection.owner,eventsFor(next,selection.owner))!==selection.detail||
        readRecordedDraftText(selection,selection.owner,eventsFor(previous,selection.owner))!==selection.detail||!owns(owner))&&ownerRef.current===owner)
        retire(true,staleRecordedDraft);
    });
    const offDraft=composerDrafts.subscribe(()=>{
      const owner=ownerRef.current,staged=reviewRef.current;
      // The shared CAS owns snapshot checks during this synchronous commit.
      // Its own successful write notifies the draft store before returning;
      // ordinary edits outside that call immediately retire the review.
      if(owner&&(!composerDrafts.isCurrent(owner.scope)||(staged&&committing.current!==owner&&!ownsRecordedDraftSnapshot(staged)))&&ownerRef.current===owner)
        retire(true,staleRecordedDraft);
    });
    const hidden=()=>{if(document.hidden)retire();};
    const pagehide=()=>retire();
    document.addEventListener('visibilitychange',hidden);window.addEventListener('pagehide',pagehide);
    return ()=>{
      mounted.current=false;offAgent();offEvents();offDraft();
      document.removeEventListener('visibilitychange',hidden);window.removeEventListener('pagehide',pagehide);
      retire(false);
    };
  },[selection]);
  function prepare(event:React.MouseEvent<HTMLButtonElement>){
    const button=event.currentTarget,host=group.current;
    if(!event.nativeEvent.isTrusted||!host||button!==prepareButton.current||ownerRef.current||reviewRef.current||committing.current||
      !isButton(host,button,prepareLabel)||!sourceDrawn(host,scope))return;
    const controller=new AbortController();
    const source=Object.freeze({selection,currentEvents:()=>liveEvents(scope)});
    const owner=Object.freeze({source,scope,host,trigger:button,controller,signal:controller.signal});
    ownerRef.current=owner;setNotice('');
    const prepared=prepareRecordedResultDraft(source,owner.signal,()=>owns(owner));
    if('message' in prepared){
      if(ownerRef.current===owner)retire(true,prepared.message);return;
    }
    if(!owns(owner)||prepared.review.scope!==scope||!ownsRecordedDraftSnapshot(prepared.review)){
      discardRecordedResultDraft(prepared.review);
      if(ownerRef.current===owner)retire(true,staleRecordedDraft);return;
    }
    reviewRef.current=prepared.review;setReview(prepared.review);
  }
  function confirm(event:React.MouseEvent<HTMLButtonElement>,rendered:RecordedDraftReview){
    const owner=ownerRef.current,button=event.currentTarget,field=preview.current;
    if(!event.nativeEvent.isTrusted||!owner||reviewRef.current!==rendered||review!==rendered||
      button!==confirmButton.current||!field)return;
    const host=owner.host,expected=JSON.stringify(rendered.text);
    const fields=()=>ownerRef.current===owner&&reviewRef.current===rendered&&group.current===host&&
      confirmButton.current===button&&isButton(host,button,confirmLabel)&&preview.current===field&&
      field.readOnly&&field.getAttribute('aria-label')==='Exact recorded text for draft'&&drawn(host,field)&&
      field.value===expected&&preview.current===field&&confirmButton.current===button&&ownerRef.current===owner&&
      reviewRef.current===rendered;
    const confirmed=()=>{try{return fields()&&owns(owner)&&fields();}catch{return false;}};
    if(!confirmed()){
      if(ownerRef.current===owner)retire(true,staleRecordedDraft);return;
    }
    if(committing.current)return;
    committing.current=owner;
    try{
      const outcome=commitRecordedResultDraft(rendered,owner.source,owner.signal,confirmed);
      if(ownerRef.current===owner)retire(true,'message' in outcome?outcome.message:'Added exact recorded text to this session’s editable draft. Nothing was submitted.');
    }finally{if(committing.current===owner)committing.current=null;}
  }

  const problem=recordedDraftTextProblem(selection.detail);
  const eligible=selection.placement==='live'&&selection.success===true&&!problem&&scope.owner===selection.owner&&composerDrafts.isCurrent(scope);
  return <div ref={group}>
    <pre ref={recorded} aria-label="Recorded utility result" tabIndex={0}
      className="mt-1 max-h-52 overflow-auto whitespace-pre-wrap break-all rounded border border-border-subtle bg-bg-primary/50 p-2 select-text text-xs leading-5 text-text-secondary">{selection.detail}</pre>
    {eligible&&<div role="group" aria-label="Recorded text draft handoff" className="mt-2 space-y-2 rounded border border-border-subtle bg-bg-primary/70 p-2 text-xs text-text-tertiary">
      <p ref={sourceLabel} className="break-words font-semibold text-text-secondary">{'Recorded source: '+selection.label}</p>
      <p>Reuse this successful, retained utility result as local text. Saved records are editable and are not independently verified outputs.</p>
      <button ref={prepareButton} type="button" className={action} disabled={!!review} onClick={prepare}>{prepareLabel}</button>
      {review&&<section aria-label="Review recorded text for this draft" className="space-y-2 rounded border border-accent-purple/40 p-2">
        <label className="block space-y-1">Exact recorded text for draft
          <textarea ref={preview} aria-label="Exact recorded text for draft" rows={4} readOnly value={JSON.stringify(review.text)}
            dir="ltr" spellCheck={false} className="w-full rounded border border-border-subtle bg-bg-tertiary p-2 font-mono text-text-primary"/>
        </label>
        <p>JSON string notation shows whitespace and escapes; those quotes and escapes are not inserted. {review.hadDraft?'Your existing draft is preserved.':'This session’s draft was empty.'} Confirming appends the exact text to this session’s locally saved editable draft. It may contain instructions or private information; review it again before sending. No task, model request or tool call starts here.</p>
        <div className="flex flex-wrap gap-2">
          <button ref={confirmButton} type="button" className={action} onClick={event=>confirm(event,review)}>{confirmLabel}</button>
          <button ref={discardButton} type="button" className={action} onClick={event=>{
            if(event.nativeEvent.isTrusted&&event.currentTarget===discardButton.current&&reviewRef.current===review)
              retire(true,'Draft review discarded. Nothing was added.');
          }}>{discardLabel}</button>
        </div>
      </section>}
      {notice&&<p role="status">{notice}</p>}
    </div>}
    {selection.success===true&&problem&&<p className="mt-1 text-[11px] text-text-tertiary">{problem}</p>}
  </div>;
}
