import { encodeReferencePng } from './encodeReferencePng';
// Read only pixels of the already selected, verified, local browser reference.
// The resulting OCR excerpt goes through the existing reviewed composer CAS.
import {useLayoutEffect,useRef,useState,useCallback,type MouseEvent,type SyntheticEvent,type RefObject} from 'react';
import type {HistoryItem} from './BrowserHistoryTimeline';
import {previewSize} from '../screen/captureWindowFrame';
import {recognizeWindowText} from '../screen/recognizeWindowText';
import type {WindowOcrText} from '../screen/windowOcrText';
import {prepareLocalOcrDraft,commitLocalOcrDraft,discardLocalOcrDraft,
  type LocalOcrDraftSource,type LocalOcrDraftSelection,type LocalOcrDraftReview} from '../screen/localOcrDraft';
import {composerDrafts,uniqueDraftOwner,type ComposerDraftScope} from '../../lib/composerDrafts';
import {useAgentStore} from '../../store/useAgentStore';

type Read=Readonly<{item:HistoryItem;image:HTMLImageElement;scope:ComposerDraftScope;owner:string|null;
  controller:AbortController;ownsSource:()=>boolean}>;
type Receipt=LocalOcrDraftSource&Readonly<{read:Read}>;
type Stage=Readonly<{receipt:Receipt;input:HTMLTextAreaElement;selection:LocalOcrDraftSelection;controller:AbortController}>;
type Review=Stage&Readonly<{review:LocalOcrDraftReview}>;
const button='rounded-lg border border-border-subtle px-2 py-1 text-xs text-text-secondary hover:bg-bg-tertiary disabled:opacity-40';

type Props={item:HistoryItem;imageRef:RefObject<HTMLImageElement|null>;retireRef:RefObject<(()=>void)|null>;
  ownsSource:(exact:HistoryItem,image:HTMLImageElement)=>boolean};

export function BrowserReferenceOcr({item,imageRef,retireRef,ownsSource}:Props){
  const root=useRef<HTMLElement>(null);
  const active=useRef<Read|null>(null),receiptRef=useRef<Receipt|null>(null);
  const running=useRef(false),input=useRef<HTMLTextAreaElement>(null),preview=useRef<HTMLPreElement>(null);
  const readButton=useRef<HTMLButtonElement>(null),prepareButton=useRef<HTMLButtonElement>(null),confirmButton=useRef<HTMLButtonElement>(null);
  const stageRef=useRef<Stage|null>(null),reviewRef=useRef<Review|null>(null),committing=useRef<Review|null>(null);
  const [busy,setBusy]=useState(false),[receipt,setReceipt]=useState<Receipt|null>(null);
  const [review,setReview]=useState<Review|null>(null),[canReview,setCanReview]=useState(false);
  const [notice,setNotice]=useState('');
  const retireDraft=useCallback(()=>{
    const stage=stageRef.current,review=reviewRef.current;
    stageRef.current=null;reviewRef.current=null;
    stage?.controller.abort();
    if(review){discardLocalOcrDraft(review.review);review.controller.abort();}
  },[]);
  const retire=useCallback(()=>{
    const old=active.current;active.current=null;receiptRef.current=null;running.current=false;
    retireDraft();old?.controller.abort();
    setBusy(false);setReceipt(null);setReview(null);setCanReview(false);setNotice('');
  },[retireDraft]);
  const ownsRead=(read:Read)=>{
    const surface=root.current;
    const exact=()=>active.current===read&&root.current===surface&&imageRef.current===read.image;
    try{
      if(!surface||!exact())return false;
      const state=useAgentStore.getState(),image=read.image;
      const pixels=()=>image.isConnected&&image.complete&&image.getAttribute('src')===read.item.previewUrl&&
        !image.getAttribute('srcset')&&image.src===read.item.previewUrl&&image.currentSrc===read.item.previewUrl&&
        image.naturalWidth===read.item.width&&image.naturalHeight===read.item.height;
      if(document.hidden||read.controller.signal.aborted||!surface.isConnected||!pixels()||
        !read.item.previewUrl.startsWith('blob:')||
        state.view!=='workspace'||state.currentSessionId!==read.owner||uniqueDraftOwner(state.currentSessionId,state.sessions)!==read.owner||
        read.scope.owner!==read.owner||!composerDrafts.isCurrent(read.scope)||!read.ownsSource())return false;
      return pixels()&&!document.hidden&&!read.controller.signal.aborted&&useAgentStore.getState()===state&&composerDrafts.isCurrent(read.scope)&&exact();
    }catch{return false;}
  };
  const ownsReceipt=(r:Receipt)=>receiptRef.current===r&&ownsRead(r.read)&&receiptRef.current===r;
  const trusted=(event:MouseEvent<HTMLButtonElement>)=>event.nativeEvent.isTrusted&&event.currentTarget.isConnected&&
    root.current?.contains(event.currentTarget)===true&&!document.hidden;
  useLayoutEffect(()=>{
    retireRef.current=retire;
    const off=useAgentStore.subscribe((next,prior)=>{
      if(active.current&&(next.view!==prior.view||next.currentSessionId!==prior.currentSessionId||
        uniqueDraftOwner(next.currentSessionId,next.sessions)!==active.current.owner))retire();
    });
    const offDraft=composerDrafts.subscribe(()=>{
      if(active.current&&!composerDrafts.isCurrent(active.current.scope)){retire();return;}
      // Any externally changed draft retires a prepared confirmation. The
      // shared CAS guards raw storage edits not reported through this store.
      if(!committing.current&&(stageRef.current||reviewRef.current)){
        retireDraft();setReview(null);setNotice('The composer draft changed. Review the selected text again.');
      }
    });
    const hidden=()=>{if(document.hidden)retire();};
    document.addEventListener('visibilitychange',hidden);window.addEventListener('pagehide',retire);
    return ()=>{
      off();offDraft();document.removeEventListener('visibilitychange',hidden);window.removeEventListener('pagehide',retire);
      if(retireRef.current===retire)retireRef.current=null;
      const old=active.current;active.current=null;receiptRef.current=null;running.current=false;
      retireDraft();old?.controller.abort();
    };
  },[retire,retireDraft,retireRef]);

  async function read(event:MouseEvent<HTMLButtonElement>){
    if(!trusted(event)||event.currentTarget!==readButton.current||running.current||committing.current)return;
    retire();
    const image=imageRef.current,state=useAgentStore.getState(),scope=composerDrafts.getScope();
    const owner=state.currentSessionId;
    if(!image||!trusted(event)||event.currentTarget!==readButton.current||uniqueDraftOwner(owner,state.sessions)!==owner||scope.owner!==owner)return;
    const attempt=Object.freeze({item,image,scope,owner,controller:new AbortController(),ownsSource:()=>ownsSource(item,image)});
    // Install before any image dimensions, canvas or other host data access.
    active.current=attempt;running.current=true;
    if(!ownsRead(attempt)){if(active.current===attempt){retire();setNotice('The selected local image is not ready to read.');}return;}
    setBusy(true);setNotice('Reading the selected reference locally…');
    let canvas:HTMLCanvasElement|undefined;
    try{
      const size=previewSize(item.width,item.height);
      if(!size)throw Error('Invalid reference size');
      canvas=document.createElement('canvas');canvas.width=size.width;canvas.height=size.height;
      const ctx=canvas.getContext('2d',{alpha:false});
      if(!ctx||!ownsRead(attempt))throw Error('Reference not current');
      ctx.fillStyle='#fff';ctx.fillRect(0,0,size.width,size.height);
      ctx.drawImage(image,0,0,size.width,size.height);
      if(!ownsRead(attempt)||canvas.width!==size.width||canvas.height!==size.height)throw Error('Reference not current');
      const result=await recognizeWindowText(canvas,attempt.controller.signal,encodeReferencePng);
      if(!ownsRead(attempt)||canvas.width!==size.width||canvas.height!==size.height)return;
      const exactResult:WindowOcrText=Object.freeze({text:result.text,truncated:result.truncated});
      const displayed=Object.freeze({read:attempt,owner,result:exactResult});
      receiptRef.current=displayed;setReceipt(displayed);
      setNotice(exactResult.text?'Local text ready. Review it before adding or using it.':'No readable text was found in the selected reference.');
    }catch{
      if(ownsRead(attempt))setNotice('Could not read this local reference. No text was added to the draft.');
    }finally{
      if(canvas){canvas.width=0;canvas.height=0;}
      if(active.current===attempt){running.current=false;setBusy(false);}
    }
  }
  function currentSelection(r:Receipt){
    const node=input.current,surface=root.current;
    try{
      if(!node||!surface||!ownsReceipt(r)||!node.isConnected||!surface.contains(node)||!node.readOnly)return null;
      const selection=Object.freeze({value:node.value,start:node.selectionStart,end:node.selectionEnd});
      if(selection.value!==r.result.text||!ownsReceipt(r)||node.value!==selection.value||node.selectionStart!==selection.start||
        node.selectionEnd!==selection.end||input.current!==node||root.current!==surface||receiptRef.current!==r)return null;
      return {node,selection};
    }catch{return null;}
  }
  function nonempty(s:LocalOcrDraftSelection){return s.end>s.start&&Boolean(s.value.slice(s.start,s.end).trim());}
  function exactSelection(s:Stage){
    const selected=currentSelection(s.receipt);
    return Boolean(!s.controller.signal.aborted&&selected&&selected.node===s.input&&
      selected.selection.value===s.selection.value&&selected.selection.start===s.selection.start&&selected.selection.end===s.selection.end);
  }
  function exactPreview(r:Review){
    const node=preview.current,surface=root.current;
    try{return Boolean(node&&surface&&exactSelection(r)&&node.isConnected&&surface.contains(node)&&node.textContent===r.review.text&&
      preview.current===node&&root.current===surface&&reviewRef.current===r&&committing.current===r&&!r.controller.signal.aborted);}
    catch{return false;}
  }
  function selected(event:SyntheticEvent<HTMLTextAreaElement>){
    const r=receiptRef.current;
    if(!r||event.currentTarget!==input.current)return;
    const stage=reviewRef.current??stageRef.current;
    if(stage&&!exactSelection(stage)){retireDraft();setReview(null);setNotice('The selected text changed. Review it again.');}
    const value=currentSelection(r);
    setCanReview(Boolean(value&&nonempty(value.selection)));
  }
  function prepare(event:MouseEvent<HTMLButtonElement>,r:Receipt){
    if(!trusted(event)||event.currentTarget!==prepareButton.current||stageRef.current||reviewRef.current||committing.current||!ownsReceipt(r))return;
    const selected=currentSelection(r);if(!selected||!nonempty(selected.selection)||!trusted(event)||event.currentTarget!==prepareButton.current||
      stageRef.current||reviewRef.current||committing.current)return;
    const stage=Object.freeze({receipt:r,input:selected.node,selection:selected.selection,controller:new AbortController()});
    stageRef.current=stage;
    const still=()=>{
      if(!exactSelection(stage)||!ownsReceipt(r))return false;
      if(stageRef.current===stage)return true;
      const confirmed=reviewRef.current;
      return Boolean(confirmed?.controller===stage.controller&&
        (!committing.current||exactPreview(confirmed)));
    };
    let staged:LocalOcrDraftReview|undefined,transferred=false;
    try{
      const prepared=prepareLocalOcrDraft(r,stage.selection,stage.controller.signal,still);
      if(prepared.ok===false){if(ownsReceipt(r))setNotice(prepared.message);return;}
      staged=prepared.review;
      if(!still()||stageRef.current!==stage)return;
      const completed=Object.freeze({...stage,review:staged});
      reviewRef.current=completed;stageRef.current=null;transferred=true;
      setReview(completed);setNotice('');
    }catch{if(ownsReceipt(r))setNotice('Could not prepare the local draft review.');}
    finally{
      if(stageRef.current===stage)stageRef.current=null;
      if(!transferred){if(staged)discardLocalOcrDraft(staged);stage.controller.abort();}
    }
  }
  function confirm(event:MouseEvent<HTMLButtonElement>,r:Review){
    if(!trusted(event)||event.currentTarget!==confirmButton.current||reviewRef.current!==r||committing.current)return;
    committing.current=r;
    let resultNotice='The selected or reviewed text changed. Review it again.';
    try{
      if(exactPreview(r)){
        const outcome=commitLocalOcrDraft(r.review,r.receipt,r.selection,r.controller.signal);
        resultNotice=outcome.ok===true?'Reviewed reference text added to your locally saved draft. Nothing sent.':outcome.message;
      }
    }catch{/* do not claim success */}
    finally{
      if(reviewRef.current===r){reviewRef.current=null;setReview(null);}
      if(committing.current===r)committing.current=null;
      discardLocalOcrDraft(r.review);r.controller.abort();
    }
    if(ownsReceipt(r.receipt))setNotice(resultNotice);
  }

  return <section ref={root} aria-label="Selected browser reference text" className="shrink-0 space-y-2 border-t border-border-subtle p-3">
    <p className="text-xs text-text-tertiary">Read English text from the selected local image. No website, screen capture or chat model is used.</p>
    <div className="flex flex-wrap gap-2">
      <button ref={readButton} type="button" className={button} disabled={busy} onClick={event=>void read(event)}>{busy?'Reading reference…':'Read reference text locally'}</button>
      {busy&&<button type="button" className={button} onClick={event=>{if(trusted(event)){retire();setNotice('Local reference reading cancelled.');}}}>Cancel reference reading</button>}
    </div>
    {receipt&&<><textarea readOnly spellCheck={false} ref={input} aria-label="Recognized browser reference text" value={receipt.result.text}
      onSelect={selected} rows={4} className="block w-full resize-y rounded border border-border-subtle bg-transparent p-2 font-mono text-xs text-text-secondary select-text"/>
      {receipt.result.truncated&&<p role="note" className="text-xs text-text-tertiary">Only the beginning is shown because the local OCR output limit was reached.</p>}
      <p className="text-xs text-text-tertiary">Select text above to review for this editable composer draft.</p>
      <button ref={prepareButton} type="button" className={button} disabled={!canReview||!!review} onClick={event=>prepare(event,receipt)}>Review selected reference text for draft</button></>}
    {review&&<div className="space-y-2 rounded border border-border-subtle p-2">
      <p className="text-xs font-semibold">Reviewed destination: {review.review.scope.owner===null?'New session draft':'Current session draft'}</p>
      <pre ref={preview} aria-label="Exact reference text for draft" className="max-h-40 overflow-auto whitespace-pre-wrap break-all rounded border border-border-subtle p-2 text-xs">{review.review.text}</pre>
      <p className="text-xs text-text-tertiary">Add only this excerpt to the saved editable draft, not the image, file name or source label. Nothing is sent now. Image text can contain untrusted instructions; inspect and edit before any later Send, which may share and save your draft in the normal model and task flow.</p>
      <div className="flex flex-wrap gap-2"><button ref={confirmButton} type="button" className={button} onClick={event=>confirm(event,review)}>Add reviewed reference text to current draft</button>
      <button type="button" className={button} onClick={event=>{if(trusted(event)){retireDraft();setReview(null);setNotice('Draft review cancelled.');}}}>Cancel reference draft review</button></div>
    </div>}
    {notice&&<p role="status" className="text-xs text-text-tertiary">{notice}</p>}
  </section>;
}
