import { useCallback,useEffect,useLayoutEffect,useRef,useState,type MouseEvent } from 'react';
import { ImagePlus } from 'lucide-react';
import { FreeApiVisionPanel } from './FreeApiVisionPanel';
import { prepareSelectedPng,selectedPngReviewAvailable,SelectedPngError,type SelectedPngFrame } from './selectedPngFrame';
import { recognizeWindowText } from './recognizeWindowText';
import type { WindowOcrText } from './windowOcrText';
import { useAgentStore } from '../../store/useAgentStore';
import { uniqueDraftOwner } from '../../lib/composerDrafts';

type Review=Readonly<{owner:string|null;token:symbol}>;
type Picker=Readonly<{review:Review;input:HTMLInputElement;dispose:()=>void}>;
type Preparation=Readonly<{review:Review;controller:AbortController}>;
type Reading=Readonly<{review:Review;frame:SelectedPngFrame;controller:AbortController}>;
const button='inline-flex items-center gap-1 rounded border border-border-subtle px-2 py-1 hover:text-text-primary disabled:opacity-50';
function ownerCurrent(owner:string|null){
  const state=useAgentStore.getState();
  return state.view==='workspace'&&state.currentSessionId===owner&&uniqueDraftOwner(state.currentSessionId,state.sessions)===owner;
}
function frameIntact(frame:SelectedPngFrame){return frame.canvas.width===frame.width&&frame.canvas.height===frame.height;}
function discardFrame(frame:SelectedPngFrame|null){if(frame){frame.canvas.width=0;frame.canvas.height=0;}}

// Sibling to Window Preview. This dialog never invokes either window picker,
// accesses a path or filesystem capability, or supplies data to the agent.
export function SelectedPngReview({ownerSessionId}:{ownerSessionId:string|null}){
  const active=useRef<Review|null>(null),dialog=useRef<HTMLDialogElement>(null),host=useRef<HTMLDivElement>(null);
  const launch=useRef<HTMLButtonElement>(null),chooseButton=useRef<HTMLButtonElement>(null),closeButton=useRef<HTMLButtonElement>(null);
  const picker=useRef<Picker|null>(null),consuming=useRef<Picker|null>(null),preparation=useRef<Preparation|null>(null);
  const reading=useRef<Reading|null>(null),frame=useRef<SelectedPngFrame|null>(null),retireVision=useRef<(()=>void)|null>(null);
  const [opened,setOpened]=useState<Review|null>(null),[snapshot,setSnapshot]=useState<SelectedPngFrame|null>(null);
  const [phase,setPhase]=useState<'idle'|'picker'|'preparing'>('idle');
  const [isReading,setReading]=useState(false),[text,setText]=useState<WindowOcrText|null>(null);
  const [status,setStatus]=useState(''),[launchNotice,setLaunchNotice]=useState('');
  const supported=selectedPngReviewAvailable();

  const owns=useCallback((review:Review)=>active.current===review&&dialog.current?.open===true&&
    !document.hidden&&ownerCurrent(review.owner),[]);
  const retire=useCallback(()=>{
    // Retire identity first: callbacks from an old picker, decoder, OCR job
    // or consent panel cannot publish after an owner/view ABA or replacement.
    const oldPicker=picker.current,oldConsuming=consuming.current,oldPreparation=preparation.current;
    const oldRead=reading.current,oldFrame=frame.current;
    picker.current=null;consuming.current=null;preparation.current=null;reading.current=null;frame.current=null;
    try{oldPicker?.dispose();if(oldConsuming!==oldPicker)oldConsuming?.dispose();}
    finally{try{retireVision.current?.();}
      finally{try{oldPreparation?.controller.abort();}
        finally{try{oldRead?.controller.abort();}
          finally{discardFrame(oldFrame);host.current?.replaceChildren();}}}}
  },[]);
  const reset=useCallback(()=>{
    retire();setSnapshot(null);setText(null);setPhase('idle');setReading(false);setStatus('');
  },[retire]);
  const close=useCallback(()=>{
    active.current=null;reset();dialog.current?.close();setOpened(null);
  },[reset]);
  useLayoutEffect(()=>{
    const off=useAgentStore.subscribe((next,prior)=>{
      const review=active.current;
      if(review&&(next.view!==prior.view||next.currentSessionId!==prior.currentSessionId||!ownerCurrent(review.owner)))close();
    });
    return ()=>{off();active.current=null;retire();};
  },[close,retire]);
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
      frame.current=prepared;setSnapshot(prepared);setStatus('Selected PNG ready. Nothing was sent to your chat, model or an external service.');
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
        attempt=Object.freeze({review,controller:new AbortController()});preparation.current=attempt;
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
    const attempt=Object.freeze({review,frame:selected,controller:new AbortController()});reading.current=attempt;
    const current=()=>reading.current===attempt&&frame.current===selected&&frameIntact(selected)&&owns(review);
    setText(null);setReading(true);setStatus('Reading visible English text in the selected PNG locally…');
    try{
      const result=await recognizeWindowText(selected.canvas,attempt.controller.signal);
      if(!current()||attempt.controller.signal.aborted)return;
      setText(result);setStatus(result.text?'Text read locally from the selected PNG. Nothing was sent.':'No readable English text was found in this selected PNG.');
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
    attempt.controller.abort();setStatus('Cancelling local text reading…');
  }
  return <>
    <button ref={launch} type="button" className={button} onClick={open}><ImagePlus size={14}/>PNG review</button>
    {launchNotice&&<span role="status">{launchNotice}</span>}
    {opened&&<dialog ref={dialog} aria-labelledby="selected-png-review-heading" onCancel={event=>{event.preventDefault();if(active.current===opened&&dialog.current===event.currentTarget)close();}}
      onClose={event=>{if(active.current===opened&&dialog.current===event.currentTarget&&!event.currentTarget.open)close();}}
      className="m-auto w-[min(92vw,42rem)] max-h-[90vh] overflow-y-auto rounded-xl border border-border-subtle bg-bg-secondary p-5 text-text-primary shadow-xl backdrop:bg-black/50">
      <div className="mb-3 flex items-center justify-between gap-3"><h2 id="selected-png-review-heading" className="text-base font-semibold">Selected PNG review</h2>
        <button type="button" ref={closeButton} className={button} onClick={event=>{if(owns(opened)&&event.currentTarget===closeButton.current&&dialog.current?.contains(event.currentTarget))close();}}>Close PNG review</button></div>
      <p className="mb-3 text-sm text-text-secondary">Choose one static local RGB or RGBA PNG (8 bits per channel, non-interlaced; up to 3 MB, 2,048 pixels per side and 2.5 million pixels). This is a local image review, not a window capture or an agent attachment. Nothing is sent unless you separately confirm the optional external analysis.</p>
      {!supported&&<p role="note" className="mb-2 text-sm text-text-secondary">Bounded local PNG review is unavailable in this browser or desktop WebView. No alternative decoder will be used.</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" ref={chooseButton} className={button} onClick={event=>choose(opened,event)} disabled={!supported||phase==='preparing'}>Choose one PNG file</button>
        {(phase!=='idle'||snapshot)&&<button type="button" className={button} onClick={event=>clearSelection(opened,event)}>Discard selected PNG review</button>}
      </div>
      <p role="status" aria-label="PNG review status" className="my-2 text-sm text-text-secondary">{status}</p>
      <div ref={host} className="w-fit max-w-full"/>
      {snapshot&&opened===active.current&&<>
        <p className="mt-2 text-sm text-text-secondary">Selected PNG · original {snapshot.originalWidth} × {snapshot.originalHeight} px · local reviewed image {snapshot.width} × {snapshot.height} px. Metadata (including color and orientation information) removed; transparency flattened onto white. This displayed image is the local input, not desktop coordinates.</p>
        <div className="mt-3 flex flex-wrap gap-2"><button type="button" className={button} onClick={event=>void readText(opened,snapshot,event)} disabled={isReading}>{isReading?'Reading text…':'Read English text locally'}</button>
          {isReading&&<button type="button" className={button} onClick={event=>cancelReading(opened,snapshot,event)}>Cancel local PNG reading</button>}</div>
        {text&&<><textarea readOnly spellCheck={false} rows={4} aria-label="Recognized selected PNG text" value={text.text}
          className="mt-2 block max-h-40 w-full resize-y rounded border border-border-subtle bg-transparent p-2 font-mono text-sm text-text-secondary"/>
          {text.truncated&&<p role="note" className="mt-1 text-sm text-text-secondary">Only the beginning is shown because the local OCR output limit was reached.</p>}</>}
        <FreeApiVisionPanel canvas={snapshot.canvas} retireRef={retireVision} isCurrent={()=>owns(opened)&&frame.current===snapshot&&frameIntact(snapshot)}/>
      </>}
    </dialog>}
  </>;
}
