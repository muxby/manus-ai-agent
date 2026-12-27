import { useCallback,useEffect,useLayoutEffect,useRef,useState,type MouseEvent,type SyntheticEvent } from 'react';
import { ImagePlus } from 'lucide-react';
import { FreefallGuide } from './FreefallGuide';
import type {Pixel} from './freefallGuideGeometry';
import {framePointFromCanvasOffset} from './captureWindowFrame';
import { FreeApiVisionPanel } from './FreeApiVisionPanel';
import { prepareSelectedPng,selectedPngReviewAvailable,SelectedPngError,type SelectedPngFrame } from './selectedPngFrame';
import { recognizeWindowText } from './recognizeWindowText';
import type { WindowOcrText } from './windowOcrText';
import { useAgentStore } from '../../store/useAgentStore';
import { composerDrafts,uniqueDraftOwner,type ComposerDraftScope } from '../../lib/composerDrafts';
import { prepareLocalOcrDraft,commitLocalOcrDraft,discardLocalOcrDraft,
  type LocalOcrDraftSource,type LocalOcrDraftSelection,type LocalOcrDraftReview } from './localOcrDraft';

type Review=Readonly<{owner:string|null;token:symbol}>;
type Picker=Readonly<{review:Review;input:HTMLInputElement;dispose:()=>void}>;
type Preparation=Readonly<{review:Review;controller:AbortController;guideScope:ComposerDraftScope}>;
type GuideReceipt=Readonly<{review:Review;frame:SelectedPngFrame;scope:ComposerDraftScope;
  root:HTMLDialogElement;wrapper:HTMLDivElement;host:HTMLDivElement;serial:number}>;
type Reading=Readonly<{review:Review;frame:SelectedPngFrame;controller:AbortController}>;
type DraftReceipt=LocalOcrDraftSource&Readonly<{read:Reading;scope:ComposerDraftScope}>;
type DraftPreparation=Readonly<{
  receipt:DraftReceipt;input:HTMLTextAreaElement;selection:LocalOcrDraftSelection;controller:AbortController;
}>;
type DraftAttempt=DraftPreparation&Readonly<{review:LocalOcrDraftReview}>;
const button='inline-flex items-center gap-1 rounded border border-border-subtle px-2 py-1 hover:text-text-primary disabled:opacity-50';
function ownerCurrent(owner:string|null){
  const state=useAgentStore.getState();
  return state.view==='workspace'&&state.currentSessionId===owner&&uniqueDraftOwner(state.currentSessionId,state.sessions)===owner;
}
function frameIntact(frame:SelectedPngFrame){return frame.canvas.width===frame.width&&frame.canvas.height===frame.height;}
function discardFrame(frame:SelectedPngFrame|null){if(frame){frame.canvas.width=0;frame.canvas.height=0;}}

// Sibling to Window Preview. This dialog never invokes either window picker,
// accesses a path or filesystem capability, or supplies an image or raw OCR
// result to the agent. A selected local text excerpt may be manually reviewed
// for the current editable composer draft; Send stays a separate user action.
export function SelectedPngReview({ownerSessionId}:{ownerSessionId:string|null}){
  const active=useRef<Review|null>(null),dialog=useRef<HTMLDialogElement>(null),host=useRef<HTMLDivElement>(null);
  const launch=useRef<HTMLButtonElement>(null),chooseButton=useRef<HTMLButtonElement>(null),closeButton=useRef<HTMLButtonElement>(null);
  const picker=useRef<Picker|null>(null),consuming=useRef<Picker|null>(null),preparation=useRef<Preparation|null>(null);
  const reading=useRef<Reading|null>(null),frame=useRef<SelectedPngFrame|null>(null),retireVision=useRef<(()=>void)|null>(null);
  const [opened,setOpened]=useState<Review|null>(null),[snapshot,setSnapshot]=useState<SelectedPngFrame|null>(null);
  const [phase,setPhase]=useState<'idle'|'picker'|'preparing'>('idle');
  const [isReading,setReading]=useState(false),[text,setText]=useState<WindowOcrText|null>(null);
  const [status,setStatus]=useState(''),[launchNotice,setLaunchNotice]=useState('');
  const localReceipt=useRef<DraftReceipt|null>(null),recognizedInput=useRef<HTMLTextAreaElement>(null);
  const preparingDraft=useRef<DraftPreparation|null>(null),reviewingDraft=useRef<DraftAttempt|null>(null);
  const committingDraft=useRef<DraftAttempt|null>(null),excerptRef=useRef<HTMLPreElement>(null);
  const reviewDraftButton=useRef<HTMLButtonElement>(null),confirmDraftButton=useRef<HTMLButtonElement>(null);
  const [draftReview,setDraftReview]=useState<DraftAttempt|null>(null),[draftNotice,setDraftNotice]=useState('');
  const [selectionReady,setSelectionReady]=useState(false);
  const guideWrapper=useRef<HTMLDivElement>(null);
  const guideIdentity=useRef<GuideReceipt|null>(null),guideSerial=useRef(0);
  const retireGuideAi=useRef<(()=>void)|null>(null);
  const [guide,setGuide]=useState<GuideReceipt|null>(null);
  const [guidePick,setGuidePick]=useState<{receipt:GuideReceipt;point:Pixel}|null>(null);
  const supported=selectedPngReviewAvailable();

  // Narrower than ordinary PNG display. No old File picker/decoder owner
  // can mint guide authority for a newer same-ID composer generation.
  const ownsGuide=useCallback((receipt:GuideReceipt)=>{
    const {root,wrapper,host:target,frame:selected,review,scope}=receipt;
    const exact=()=>guideIdentity.current===receipt&&frame.current===selected&&active.current===review&&
      dialog.current===root&&guideWrapper.current===wrapper&&host.current===target;
    try{
      if(!exact())return false;
      const state=useAgentStore.getState();
      if(document.hidden||!root.open||!root.isConnected||!wrapper.isConnected||!target.isConnected||
          !root.contains(wrapper)||!wrapper.contains(target)||!target.contains(selected.canvas)||
          !frameIntact(selected)||state.view!=='workspace'||state.currentSessionId!==review.owner||
          uniqueDraftOwner(state.currentSessionId,state.sessions)!==review.owner||
          scope.owner!==review.owner||!composerDrafts.isCurrent(scope))return false;
      return useAgentStore.getState()===state&&composerDrafts.isCurrent(scope)&&exact();
    }catch{return false;}
  },[]);
  const currentGuide=useCallback(()=>Boolean(guide&&ownsGuide(guide)),[guide,ownsGuide]);
  const retireGuide=useCallback(()=>{
    // First revoke delivery and point ownership synchronously; abort any
    // unsettled explicitly approved AI request before clearing the old frame.
    guideIdentity.current=null;
    const stop=retireGuideAi.current;retireGuideAi.current=null;
    try{stop?.();}catch{/* identity remains revoked */}
  },[]);

  const owns=useCallback((review:Review)=>active.current===review&&dialog.current?.open===true&&
    !document.hidden&&ownerCurrent(review.owner),[]);
  const retireDraftAttempt=useCallback(()=>{
    const preparing=preparingDraft.current,reviewing=reviewingDraft.current;
    preparingDraft.current=null;reviewingDraft.current=null;committingDraft.current=null;
    try{
      if(reviewing){
        discardLocalOcrDraft(reviewing.review);
        reviewing.controller.abort();
      }
    }finally{preparing?.controller.abort();}
  },[]);
  const retireLocalReceipt=useCallback(()=>{
    localReceipt.current=null;
    retireDraftAttempt();
  },[retireDraftAttempt]);
  const retire=useCallback(()=>{
    // Retire identity first: callbacks from an old picker, decoder, OCR job
    // or consent panel cannot publish after an owner/view ABA or replacement.
    const oldPicker=picker.current,oldConsuming=consuming.current,oldPreparation=preparation.current;
    const oldRead=reading.current,oldFrame=frame.current;
    picker.current=null;consuming.current=null;preparation.current=null;reading.current=null;frame.current=null;
    retireGuide();
    try{retireLocalReceipt();}
    finally{try{oldPicker?.dispose();if(oldConsuming!==oldPicker)oldConsuming?.dispose();}
      finally{try{retireVision.current?.();}
        finally{try{oldPreparation?.controller.abort();}
          finally{try{oldRead?.controller.abort();}
            finally{discardFrame(oldFrame);host.current?.replaceChildren();}}}}}
  },[retireLocalReceipt,retireGuide]);
  const reset=useCallback(()=>{
    retire();setGuide(null);setGuidePick(null);setSnapshot(null);setText(null);setPhase('idle');setReading(false);setStatus('');
    setSelectionReady(false);setDraftReview(null);setDraftNotice('');
  },[retire]);
  const close=useCallback(()=>{
    active.current=null;reset();dialog.current?.close();setOpened(null);
  },[reset]);
  useLayoutEffect(()=>{
    const off=useAgentStore.subscribe((next,prior)=>{
      const review=active.current;
      if(review&&(next.view!==prior.view||next.currentSessionId!==prior.currentSessionId||
          uniqueDraftOwner(next.currentSessionId,next.sessions)!==review.owner||!ownerCurrent(review.owner)))close();
    });
    const offDraft=composerDrafts.subscribe(()=>{
      const oldGuide=guideIdentity.current;
      if(oldGuide&&!composerDrafts.isCurrent(oldGuide.scope)){
        const focused=document.activeElement;
        retireGuide();setGuide(null);setGuidePick(null);
        if(focused?.closest('[data-freefall-guide]')&&dialog.current?.contains(focused)){
          chooseButton.current?.focus({preventScroll:true});
        }
      }
      const receipt=localReceipt.current;
      if(receipt&&!composerDrafts.isCurrent(receipt.scope)){
        // A same-ID ambiguous owner or a scope ABA invalidates only this
        // draft handoff even if the ordinary local OCR result remains visible.
        retireLocalReceipt();setSelectionReady(false);setDraftReview(null);
        setDraftNotice('The composer session changed. Read this selected PNG locally again to prepare a new draft excerpt.');
      }
    });
    return ()=>{off();offDraft();active.current=null;retire();};
  },[close,retire,retireLocalReceipt,retireGuide]);
  useEffect(()=>{
    const hidden=()=>{if(document.hidden)close();};
    document.addEventListener('visibilitychange',hidden);window.addEventListener('pagehide',close);
    return ()=>{document.removeEventListener('visibilitychange',hidden);window.removeEventListener('pagehide',close);};
  },[close]);
  useLayoutEffect(()=>{
    if(!opened||active.current!==opened||!ownerCurrent(opened.owner)||document.hidden)return;
    try{const root=dialog.current;if(!root)throw Error('Missing PNG review dialog');if(!root.open)root.showModal();}
    catch{close();setLaunchNotice('Could not open the local PNG review in this host.');}
  },[opened,close]);

  function open(event:MouseEvent<HTMLButtonElement>){
    if(!event.nativeEvent.isTrusted||event.currentTarget!==launch.current||!event.currentTarget.isConnected||
        active.current||document.hidden||!ownerCurrent(ownerSessionId)||document.querySelector('dialog[open]'))return;
    const review=Object.freeze({owner:ownerSessionId,token:Symbol()});active.current=review;
    setLaunchNotice('');setOpened(review);
  }
  async function prepareImage(attempt:Preparation,file:File){
    const current=()=>preparation.current===attempt&&!attempt.controller.signal.aborted&&owns(attempt.review);
    let prepared:SelectedPngFrame|undefined;
    try{
      if(!current())return;
      prepared=await prepareSelectedPng(file,attempt.controller.signal);
      const target=host.current;
      if(!current()||!target?.isConnected||!dialog.current?.contains(target)){discardFrame(prepared);return;}
      prepared.canvas.className='block max-h-[46vh] max-w-full';
      prepared.canvas.setAttribute('role','img');prepared.canvas.setAttribute('aria-label','Local selected PNG image');
      target.replaceChildren(prepared.canvas);
      if(!current()||host.current!==target||!target.contains(prepared.canvas)){prepared.canvas.remove();discardFrame(prepared);return;}
      frame.current=prepared;
      const root=dialog.current,wrapper=guideWrapper.current;
      if(root&&wrapper&&current()&&composerDrafts.isCurrent(attempt.guideScope)&&
          attempt.guideScope.owner===attempt.review.owner){
        const receipt=Object.freeze({review:attempt.review,frame:prepared,scope:attempt.guideScope,
          root,wrapper,host:target,serial:++guideSerial.current});
        guideIdentity.current=receipt;
        if(ownsGuide(receipt))setGuide(receipt);else if(guideIdentity.current===receipt)retireGuide();
      }
      if(!current()||frame.current!==prepared)return;
      setSnapshot(prepared);setStatus('Selected PNG ready. Nothing was sent to your chat, model or an external service.');
    }catch(error){
      if(current())setStatus(error instanceof SelectedPngError?error.message:'Could not prepare the selected PNG locally. No image was added.');
    }finally{
      if(prepared&&frame.current!==prepared){prepared.canvas.remove();discardFrame(prepared);}
      if(preparation.current===attempt){preparation.current=null;if(owns(attempt.review))setPhase('idle');}
    }
  }
  function choose(review:Review,event:MouseEvent<HTMLButtonElement>){
    const root=dialog.current;
    if(!root||!owns(review)||!selectedPngReviewAvailable()||preparation.current||
        !event.nativeEvent.isTrusted||event.currentTarget!==chooseButton.current||!root.contains(event.currentTarget))return;
    // Each explicit launch retires all old data and uses a fresh mounted
    // input. Even a picker that never reports Cancel cannot grant a later
    // review access to its old selection.
    reset();if(!owns(review))return;
    // The selected image can still be viewed if this owner is later retired,
    // but its guide cannot acquire authority from the later FileList callback.
    const guideScope=composerDrafts.getScope();
    const input=document.createElement('input');input.type='file';input.accept='image/png,.png';input.multiple=false;
    input.hidden=true;input.setAttribute('aria-label','Select one PNG file');
    let receipt!:Picker;
    const live=()=>owns(review)&&input.isConnected&&root===dialog.current&&root.contains(input);
    const dispose=()=>{
      input.removeEventListener('change',changed);input.removeEventListener('cancel',cancelled);
      try{input.value='';}catch{/* detached picker */}
      try{input.remove();}catch{/* receipt already retired */}
    };
    function cancelled(){
      if(picker.current!==receipt||!live())return;
      picker.current=null;dispose();if(owns(review)){setPhase('idle');setStatus('File selection cancelled. No image was added.');}
    }
    function changed(change:Event){
      if(!change.isTrusted||change.target!==input||change.currentTarget!==input||picker.current!==receipt||!live())return;
      picker.current=null;consuming.current=receipt;
      const still=()=>consuming.current===receipt&&live();
      let attempt:Preparation|undefined,item:File|null|undefined;
      try{
        // Do not access even FileList metadata until this exact picker has
        // consumed its one-shot receipt. Re-check after every getter.
        const files=input.files;
        if(!still())return;
        const count=files?.length;
        if(!still())return;
        if(count!==1){setStatus('Select exactly one PNG file. No image was added.');return;}
        item=files?.item(0);if(!still())return;
        if(!item){setStatus('No PNG file was selected.');return;}
        attempt=Object.freeze({review,controller:new AbortController(),guideScope});preparation.current=attempt;
      }catch{if(still())setStatus('Could not read that file selection. No image was added.');}
      finally{
        if(consuming.current===receipt)consuming.current=null;
        dispose();
        if(!attempt&&owns(review)&&!picker.current&&!preparation.current)setPhase('idle');
      }
      if(attempt&&item&&preparation.current===attempt&&owns(review)){
        setPhase('preparing');setStatus('Validating and preparing the selected PNG locally…');void prepareImage(attempt,item);
      }else if(attempt){if(preparation.current===attempt)preparation.current=null;attempt.controller.abort();}
    }
    receipt=Object.freeze({review,input,dispose});picker.current=receipt;
    input.addEventListener('change',changed);input.addEventListener('cancel',cancelled);
    try{
      root.appendChild(input);
      if(picker.current!==receipt||!live()){if(picker.current===receipt)picker.current=null;dispose();return;}
      setPhase('picker');setStatus('Choose one PNG file. The previous review, if any, has been discarded.');input.click();
    }catch{
      if(picker.current===receipt){picker.current=null;dispose();if(owns(review)){setPhase('idle');setStatus('Could not open the PNG file picker. No image was added.');}}
    }
  }
  function clearSelection(review:Review,event:MouseEvent<HTMLButtonElement>){
    if(!owns(review)||!event.nativeEvent.isTrusted||!event.currentTarget.isConnected||!dialog.current?.contains(event.currentTarget))return;
    reset();if(owns(review)){setStatus('Local PNG review cleared. The original file was not changed.');chooseButton.current?.focus({preventScroll:true});}
  }
  async function readText(review:Review,selected:SelectedPngFrame,event:MouseEvent<HTMLButtonElement>){
    if(!owns(review)||frame.current!==selected||!frameIntact(selected)||reading.current||
        !event.nativeEvent.isTrusted||!event.currentTarget.isConnected||!dialog.current?.contains(event.currentTarget))return;
    const scope=composerDrafts.getScope();
    const attempt=Object.freeze({review,frame:selected,controller:new AbortController()});reading.current=attempt;
    const current=()=>reading.current===attempt&&frame.current===selected&&frameIntact(selected)&&owns(review);
    retireLocalReceipt();setSelectionReady(false);setDraftReview(null);setDraftNotice('');
    setText(null);setReading(true);setStatus('Reading visible English text in the selected PNG locally…');
    try{
      if(!current()||attempt.controller.signal.aborted||reading.current!==attempt)return;
      const result=await recognizeWindowText(selected.canvas,attempt.controller.signal);
      if(!current()||attempt.controller.signal.aborted||reading.current!==attempt)return;
      const exactResult=Object.freeze({text:result.text,truncated:result.truncated});
      if(exactResult.text&&ownsDraftSurface(attempt,scope,()=>reading.current===attempt)){
        localReceipt.current=Object.freeze({owner:review.owner,read:attempt,scope,result:exactResult});
      }
      if(!current()||attempt.controller.signal.aborted||reading.current!==attempt)return;
      setText(exactResult);setStatus(exactResult.text?'Text read locally from the selected PNG. Nothing was sent.':'No readable English text was found in this selected PNG.');
    }catch{if(current()&&!attempt.controller.signal.aborted)setStatus('Local OCR could not read the selected PNG in this host.');}
    finally{
      if(reading.current===attempt){reading.current=null;if(frame.current===selected&&owns(review)){
        if(attempt.controller.signal.aborted)setStatus('Local text reading cancelled. Selected PNG kept.');setReading(false);
      }}
    }
  }
  function cancelReading(review:Review,selected:SelectedPngFrame,event:MouseEvent<HTMLButtonElement>){
    const attempt=reading.current;
    if(!attempt||attempt.review!==review||attempt.frame!==selected||frame.current!==selected||!owns(review)||
        !event.nativeEvent.isTrusted||!event.currentTarget.isConnected||!dialog.current?.contains(event.currentTarget))return;
    retireLocalReceipt();setSelectionReady(false);setDraftReview(null);setDraftNotice('');
    attempt.controller.abort();setStatus('Cancelling local text reading…');
  }

  // Keep the draft authority narrower than the ordinary local display path.
  // Every observed DOM/store getter may retire the review reentrantly. Capture
  // the exact surface once, then finish with pure identity checks after those
  // reads, never mint a receipt from a newer same-ID owner generation.
  function ownsDraftSurface(read:Reading,scope:ComposerDraftScope,claimed:()=>boolean){
    const root=dialog.current,target=host.current,selected=read.frame;
    const exact=()=>active.current===read.review&&frame.current===selected&&
      dialog.current===root&&host.current===target&&claimed();
    try{
      if(!root||!target||!exact())return false;
      const state=useAgentStore.getState();
      if(read.controller.signal.aborted||document.hidden||!root.isConnected||!root.open||
          !target.isConnected||!root.contains(target)||!target.contains(selected.canvas)||
          !frameIntact(selected)||state.view!=='workspace'||state.currentSessionId!==read.review.owner||
          uniqueDraftOwner(state.currentSessionId,state.sessions)!==read.review.owner||
          scope.owner!==read.review.owner||!composerDrafts.isCurrent(scope))return false;
      return useAgentStore.getState()===state&&composerDrafts.isCurrent(scope)&&exact();
    }catch{return false;}
  }
  function ownsReceipt(receipt:DraftReceipt){
    return ownsDraftSurface(receipt.read,receipt.scope,()=>localReceipt.current===receipt);
  }
  function currentSelection(receipt:DraftReceipt){
    const input=recognizedInput.current,root=dialog.current;
    try{
      if(!input||!root||!ownsReceipt(receipt)||!input.isConnected||!root.contains(input)||!input.readOnly)return null;
      const selection=Object.freeze({value:input.value,start:input.selectionStart,end:input.selectionEnd});
      if(selection.value!==receipt.result.text||!ownsReceipt(receipt)||
          recognizedInput.current!==input||dialog.current!==root||localReceipt.current!==receipt)return null;
      return {input,selection};
    }catch{return null;}
  }
  function exactSelection(stage:DraftPreparation){
    const current=currentSelection(stage.receipt);
    return Boolean(current&&current.input===stage.input&&current.selection.value===stage.selection.value&&
      current.selection.start===stage.selection.start&&current.selection.end===stage.selection.end);
  }
  function nonempty(selection:LocalOcrDraftSelection){
    return selection.end>selection.start&&selection.value.slice(selection.start,selection.end).trim().length>0;
  }
  function selectionChanged(receipt:DraftReceipt|null,event:SyntheticEvent<HTMLTextAreaElement>){
    if(!receipt||localReceipt.current!==receipt||event.currentTarget!==recognizedInput.current)return;
    const stage=reviewingDraft.current??preparingDraft.current;
    if(stage&&stage.receipt===receipt&&!exactSelection(stage)&&localReceipt.current===receipt&&
        (reviewingDraft.current===stage||preparingDraft.current===stage)){
      retireDraftAttempt();setDraftReview(null);
      if(ownsReceipt(receipt))setDraftNotice('The selected text changed. Review the new selection before adding it.');
    }
    const selected=currentSelection(receipt);
    if(localReceipt.current===receipt)setSelectionReady(Boolean(selected&&nonempty(selected.selection)));
  }
  function prepareDraft(receipt:DraftReceipt,event:MouseEvent<HTMLButtonElement>){
    if(!event.nativeEvent.isTrusted||event.currentTarget!==reviewDraftButton.current||!event.currentTarget.isConnected||
        !dialog.current?.contains(event.currentTarget)||preparingDraft.current||reviewingDraft.current||committingDraft.current)return;
    const selected=currentSelection(receipt);
    if(!selected||!nonempty(selected.selection)||!ownsReceipt(receipt)||event.currentTarget!==reviewDraftButton.current||
        preparingDraft.current||reviewingDraft.current||committingDraft.current)return;
    const stage=Object.freeze({receipt,input:selected.input,selection:selected.selection,controller:new AbortController()});
    // Install the exact preparation before observing stored draft state, so
    // a synchronous view/scope/selection ABA can also abort this first read.
    preparingDraft.current=stage;
    const still=()=>exactSelection(stage)&&!stage.controller.signal.aborted&&
      (preparingDraft.current===stage||reviewingDraft.current?.controller===stage.controller)&&localReceipt.current===receipt;
    let review:LocalOcrDraftReview|undefined,transferred=false;
    try{
      const prepared=prepareLocalOcrDraft(receipt,stage.selection,stage.controller.signal,still);
      if(prepared.ok===false){if(ownsReceipt(receipt))setDraftNotice(prepared.message);return;}
      review=prepared.review;
      if(!still()||preparingDraft.current!==stage)return;
      const attempt=Object.freeze({...stage,review});
      reviewingDraft.current=attempt;preparingDraft.current=null;transferred=true;
      setDraftReview(attempt);setDraftNotice('');
    }catch{if(ownsReceipt(receipt))setDraftNotice('Could not prepare the current draft review. No text was added.');}
    finally{
      if(preparingDraft.current===stage)preparingDraft.current=null;
      if(!transferred){if(review)discardLocalOcrDraft(review);stage.controller.abort();}
    }
  }
  function cancelDraft(attempt:DraftAttempt){
    if(reviewingDraft.current!==attempt||committingDraft.current)return;
    retireDraftAttempt();setDraftReview(null);setDraftNotice('Review cancelled. Your draft was not changed.');
  }
  function confirmDraft(attempt:DraftAttempt,event:MouseEvent<HTMLButtonElement>){
    if(!event.nativeEvent.isTrusted||event.currentTarget!==confirmDraftButton.current||!event.currentTarget.isConnected||
        !dialog.current?.contains(event.currentTarget)||reviewingDraft.current!==attempt||committingDraft.current)return;
    // Consume this exact confirmation before reading any draft data, but
    // retain its abort controller through the synchronous reviewed CAS.
    committingDraft.current=attempt;setDraftReview(null);
    let notice='Could not confirm the local draft update. Inspect the draft before trying again.';
    try{
      const selected=currentSelection(attempt.receipt),excerpt=excerptRef.current,root=dialog.current;
      if(!selected||selected.input!==attempt.input||!excerpt?.isConnected||!root?.contains(excerpt)||
          excerpt.textContent!==attempt.review.text||!exactSelection(attempt)||
          reviewingDraft.current!==attempt||committingDraft.current!==attempt||attempt.controller.signal.aborted){
        notice='The selected or reviewed text changed. Review it again.';
      }else{
        const result=commitLocalOcrDraft(attempt.review,attempt.receipt,selected.selection,attempt.controller.signal);
        notice=result.ok===true
          ?'Selected PNG text added to your locally saved draft. Nothing was sent. Close PNG review to edit your draft.'
          :result.message;
      }
    }catch{/* keep the truthful unconfirmed outcome */}
    finally{
      if(reviewingDraft.current===attempt)reviewingDraft.current=null;
      if(committingDraft.current===attempt)committingDraft.current=null;
      discardLocalOcrDraft(attempt.review);attempt.controller.abort();
    }
    if(ownsReceipt(attempt.receipt))setDraftNotice(notice);
  }
  const visibleReceipt=localReceipt.current;
  function pickGuidePoint(event:MouseEvent<HTMLDivElement>){
    const receipt=guideIdentity.current;
    if(!receipt||!event.nativeEvent.isTrusted||event.currentTarget!==receipt.host||
        event.target!==receipt.frame.canvas||event.nativeEvent.target!==receipt.frame.canvas||!ownsGuide(receipt))return;
    try{
      const canvas=receipt.frame.canvas;
      const point=framePointFromCanvasOffset(event.nativeEvent.offsetX,event.nativeEvent.offsetY,
        canvas.getBoundingClientRect(),receipt.frame.width,receipt.frame.height);
      if(ownsGuide(receipt))setGuidePick(point?{receipt,point}:null);
    }catch{if(ownsGuide(receipt))setGuidePick(null);}
  }
  return <>
    <button ref={launch} type="button" className={button} onClick={open}><ImagePlus size={14}/>PNG review</button>
    {launchNotice&&<span role="status">{launchNotice}</span>}
    {opened&&<dialog ref={dialog} aria-labelledby="selected-png-review-heading" onCancel={event=>{event.preventDefault();if(active.current===opened&&dialog.current===event.currentTarget)close();}}
      onClose={event=>{if(active.current===opened&&dialog.current===event.currentTarget&&!event.currentTarget.open)close();}}
      className="m-auto w-[min(92vw,42rem)] max-h-[90vh] overflow-y-auto rounded-xl border border-border-subtle bg-bg-secondary p-5 text-text-primary shadow-xl backdrop:bg-black/50">
      <div className="mb-3 flex items-center justify-between gap-3"><h2 id="selected-png-review-heading" className="text-base font-semibold">Selected PNG review</h2>
        <button type="button" ref={closeButton} className={button} onClick={event=>{if(owns(opened)&&event.currentTarget===closeButton.current&&dialog.current?.contains(event.currentTarget))close();}}>Close PNG review</button></div>
      <p className="mb-3 text-sm text-text-secondary">Choose one static local RGB or RGBA PNG (8 bits per channel, non-interlaced; up to 3 MB, 2,048 pixels per side and 2.5 million pixels). This is a local image review, not a window capture or an agent attachment. You can separately review selected locally recognized text for your editable draft; that does not send it. Nothing is sent unless you separately confirm the optional external analysis, approve a text-only AI guide request, or later Send your draft. The selected image guide itself is a rehearsal, never desktop input.</p>
      {!supported&&<p role="note" className="mb-2 text-sm text-text-secondary">Bounded local PNG review is unavailable in this browser or desktop WebView. No alternative decoder will be used.</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" ref={chooseButton} className={button} onClick={event=>choose(opened,event)} disabled={!supported||phase==='preparing'}>Choose one PNG file</button>
        {(phase!=='idle'||snapshot)&&<button type="button" className={button} onClick={event=>clearSelection(opened,event)}>Discard selected PNG review</button>}
      </div>
      <p role="status" aria-label="PNG review status" className="my-2 text-sm text-text-secondary">{status}</p>
      <div ref={guideWrapper} className="relative w-fit max-w-full overflow-hidden">
        <div ref={host} className="w-fit max-w-full" onClick={pickGuidePoint}/>
      </div>
      {snapshot&&opened===active.current&&<>
        <p className="mt-2 text-sm text-text-secondary">Selected PNG · original {snapshot.originalWidth} × {snapshot.originalHeight} px · local reviewed image {snapshot.width} × {snapshot.height} px. Metadata (including color and orientation information) removed; transparency flattened onto white. This displayed image is the local input, not desktop coordinates.</p>
        {guide&&guide.frame===snapshot&&currentGuide()&&<>
          {guidePick?.receipt===guide&&<p className="mt-2 text-sm text-text-secondary">Selected image point: {guidePick.point.x}, {guidePick.point.y} · local image pixels only</p>}
          <FreefallGuide key={guide.serial} canvas={snapshot.canvas} host={guide.wrapper}
            picked={guidePick?.receipt===guide?guidePick.point:null} current={currentGuide}
            surface="selected-image" retireRef={retireGuideAi}/>
        </>}
        <div className="mt-3 flex flex-wrap gap-2"><button type="button" className={button} onClick={event=>void readText(opened,snapshot,event)} disabled={isReading}>{isReading?'Reading text…':'Read English text locally'}</button>
          {isReading&&<button type="button" className={button} onClick={event=>cancelReading(opened,snapshot,event)}>Cancel local PNG reading</button>}</div>
        {text&&<><textarea ref={recognizedInput} onSelect={event=>selectionChanged(visibleReceipt,event)}
          readOnly spellCheck={false} rows={4} aria-label="Recognized selected PNG text" value={text.text}
          className="mt-2 block max-h-40 w-full resize-y rounded border border-border-subtle bg-transparent p-2 font-mono text-sm text-text-secondary"/>
          {text.truncated&&<p role="note" className="mt-1 text-sm text-text-secondary">Only the beginning is shown because the local OCR output limit was reached.</p>}</>}
        {text&&visibleReceipt&&visibleReceipt.result===text&&visibleReceipt.read.frame===snapshot&&
          composerDrafts.isCurrent(visibleReceipt.scope)&&
          <section aria-label="Local selected PNG text for draft" className="mt-2 space-y-2 rounded border border-border-subtle p-2">
            <p className="text-sm text-text-secondary">Select visible text in the local OCR result above to review for your editable draft.</p>
            <button ref={reviewDraftButton} type="button" className={button} disabled={!selectionReady||Boolean(draftReview)}
              onClick={event=>prepareDraft(visibleReceipt,event)}>Review selected OCR text for draft</button>
            {draftReview&&<div className="space-y-2 rounded border border-border-subtle p-2">
              <p className="font-semibold text-sm">Reviewed destination: {draftReview.review.scope.owner===null?'New session draft':'Current session draft'}</p>
              <pre ref={excerptRef} aria-label="Exact selected PNG OCR text for draft" className="max-h-40 overflow-auto whitespace-pre-wrap break-all rounded border border-border-subtle p-2 text-sm">{draftReview.review.text}</pre>
              <p className="text-sm text-text-secondary">Adding appends only this exact selected text to the locally saved editable draft. Nothing is sent or run now. Image text may contain untrusted instructions; inspect and edit it before sending. A later Send uses the normal task and selected-model flow and may share your draft with an external model, and store it in task or chat history.</p>
              <div className="flex flex-wrap gap-2">
                <button ref={confirmDraftButton} type="button" className={button}
                  onClick={event=>confirmDraft(draftReview,event)}>Add reviewed OCR text to current draft</button>
                <button type="button" className={button} onClick={()=>cancelDraft(draftReview)}>Cancel OCR draft review</button>
              </div>
            </div>}
            {draftNotice&&<p role="status" className="text-sm text-text-secondary">{draftNotice}</p>}
          </section>}
        {text&&!visibleReceipt&&draftNotice&&<p role="status" className="mt-2 text-sm text-text-secondary">{draftNotice}</p>}
        <FreeApiVisionPanel canvas={snapshot.canvas} retireRef={retireVision} isCurrent={()=>owns(opened)&&frame.current===snapshot&&frameIntact(snapshot)}/>
      </>}
    </dialog>}
  </>;
}
