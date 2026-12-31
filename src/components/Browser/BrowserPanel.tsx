import React,{useLayoutEffect,useRef,useState} from 'react';
import { ArrowLeft, ArrowRight, ExternalLink, Globe, ImagePlus, Trash2 } from 'lucide-react';
import {SelectedDocumentReaderPanel} from './SelectedDocumentReaderPanel';
import { BrowserHistoryTimeline,type HistoryItem } from './BrowserHistoryTimeline';
import { MAX_REFERENCE_FILES,MAX_REFERENCE_TOTAL_BYTES,MAX_REFERENCE_TOTAL_PIXELS,REFERENCE_LABEL_LIMIT,prepareLocalReference,referenceError,referenceSourceLabel } from './localReferenceImage';
import { canonicalManualBrowserAddress,INVALID_MANUAL_ADDRESS,MAX_MANUAL_BROWSER_ADDRESS_BYTES,requestSystemBrowserOpen,systemBrowserAvailable } from '../../lib/manualBrowser';
import { useAgentStore } from '../../store/useAgentStore';
import { BrowserReviewScope } from './reviewScope';
import {BrowserReferenceOcr} from './BrowserReferenceOcr';

// This is intentionally a manual reference viewer, not a browser engine.
// No arbitrary address navigation, agent event listeners, or remote iframe.
export const BrowserPanel:React.FC<{tabCurrent:()=>boolean;retireOcrRef:React.RefObject<(()=>void)|null>}>=({tabCurrent,retireOcrRef})=>{
  const [items,setItems]=useState<HistoryItem[]>([]);
  const itemsRef=useRef<HistoryItem[]>([]);
  const [selectedId,setSelectedId]=useState<string|undefined>();
  const [labelDraft,setLabelDraft]=useState('');
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState('');
  const [error,setError]=useState('');
  const [address,setAddress]=useState('');
  const [opening,setOpening]=useState(false);
  const [openNotice,setOpenNotice]=useState('');
  const [openError,setOpenError]=useState('');
  const browserAvailable=systemBrowserAvailable();
  let canonicalAddress:string|undefined;
  try{if(address)canonicalAddress=canonicalManualBrowserAddress(address);}catch{/* invalid stays inactive */}
  const openRequest=useRef<AbortController|null>(null);
  const picker=useRef<HTMLInputElement>(null);
  const selectedImage=useRef<HTMLImageElement>(null);
  const selectedItem=useRef<HistoryItem|undefined>(undefined);
  const ocrRetire=useRef<(()=>void)|null>(null);
  const panelRef=useRef<HTMLElement>(null);
  const pending=useRef<AbortController|null>(null);
  const mounted=useRef(false);
  const serial=useRef(0);
  const owner=useRef(new BrowserReviewScope(useAgentStore.getState().currentSessionId)).current;
  const [reviewEpoch,setReviewEpoch]=useState(owner.generation);
  const current=(epoch=reviewEpoch)=>mounted.current&&owner.owns(epoch,useAgentStore.getState());

  const replaceItems=(next:HistoryItem[])=>{
    itemsRef.current=next;
    setItems(next);
  };
  const cancelPending=()=>{
    pending.current?.abort();
    pending.current=null;
  };
  const releaseReview=()=>{
    selectedItem.current=undefined;ocrRetire.current?.();
    cancelPending();
    // A delivered native open request may already have been acted on. We
    // invalidate only its local pending status, never claim to undo it.
    openRequest.current?.abort();openRequest.current=null;
    const retired=itemsRef.current;itemsRef.current=[];
    retired.forEach(item=>URL.revokeObjectURL(item.previewUrl));
  };
  useLayoutEffect(()=>{
    mounted.current=true;setReviewEpoch(owner.generation);
    const retireOcr=()=>ocrRetire.current?.();retireOcrRef.current=retireOcr;
    // AppShell keeps the workspace mounted for the queue/transcript. Revoke
    // the review synchronously on a view/session transition, before React can
    // hide that workspace or a deferred picker/decoder can publish there.
    const off=useAgentStore.subscribe((next,previous)=>{
      if(next.currentSessionId===previous.currentSessionId&&next.view===previous.view)return;
      const epoch=owner.invalidate();releaseReview();
      if(mounted.current){
        setReviewEpoch(epoch);setItems([]);setSelectedId(undefined);setLabelDraft('');
        setBusy(false);setNotice('');setError('');setAddress('');setOpening(false);setOpenNotice('');setOpenError('');
      }
    });
    return ()=>{mounted.current=false;if(retireOcrRef.current===retireOcr)retireOcrRef.current=null;off();owner.invalidate();releaseReview();};
  },[owner,retireOcrRef]);

  const selectedIndex=items.findIndex(item=>item.id===selectedId);
  const selected=items[selectedIndex];
  const ownsSelected=(exact:HistoryItem,image:HTMLImageElement)=>{
    const panel=panelRef.current;
    const owned=()=>current()&&tabCurrent()&&!pending.current&&panelRef.current===panel&&
      selectedImage.current===image&&selectedItem.current===exact&&itemsRef.current.includes(exact);
    return owned()&&panel?.contains(image)===true&&owned();
  };
  const choose=(item:HistoryItem|undefined)=>{
    if(!current())return;
    selectedItem.current=item;ocrRetire.current?.();setSelectedId(item?.id);
    setLabelDraft(item?.label??'');
    setError('');
  };
  const addReference=async(file:File)=>{
    const epoch=reviewEpoch;
    if(!current(epoch)||pending.current)return;
    if(itemsRef.current.length>=MAX_REFERENCE_FILES){
      setError('At most four references per review. Remove one before adding another.');
      return;
    }
    ocrRetire.current?.();
    const controller=new AbortController();
    pending.current=controller;setBusy(true);setNotice('');setError('');
    try{
      const budget={
        bytes:MAX_REFERENCE_TOTAL_BYTES-itemsRef.current.reduce((n,item)=>n+item.bytes,0),
        pixels:MAX_REFERENCE_TOTAL_PIXELS-itemsRef.current.reduce((n,item)=>n+item.width*item.height,0),
      };
      const prepared=await prepareLocalReference(file,budget,controller.signal);
      if(!current(epoch)||pending.current!==controller||controller.signal.aborted){
        URL.revokeObjectURL(prepared.previewUrl);return;
      }
      const item:HistoryItem=Object.freeze({...prepared,id:`reference-${++serial.current}`,label:prepared.fileName,timestamp:Date.now()});
      replaceItems([...itemsRef.current,item]);
      choose(item);setNotice('Local reference added. Nothing was opened online or sent to the agent.');
    }catch(err){
      if(current(epoch)&&pending.current===controller&&!controller.signal.aborted)setError(referenceError(err));
    }finally{
      if(current(epoch)&&pending.current===controller){pending.current=null;setBusy(false);}
    }
  };
  const removeSelected=()=>{
    if(!current()||!selected)return;
    const next=itemsRef.current.filter(item=>item.id!==selected.id);
    selectedItem.current=undefined;ocrRetire.current?.();
    URL.revokeObjectURL(selected.previewUrl);
    replaceItems(next);
    choose(next[Math.min(selectedIndex,next.length-1)]);
    setNotice('Reference removed from this review; the original file was not changed.');
  };
  const clearReview=()=>{
    if(!current())return;
    selectedItem.current=undefined;ocrRetire.current?.();
    cancelPending();setBusy(false);
    itemsRef.current.forEach(item=>URL.revokeObjectURL(item.previewUrl));
    replaceItems([]);choose(undefined);
    setNotice('Local references cleared. Original files were not changed.');
  };
  const setSource=()=>{
    if(!current()||!selected)return;
    try{
      const label=referenceSourceLabel(labelDraft);
      const updated=Object.freeze({...selected,label});
      replaceItems(itemsRef.current.map(item=>item.id===updated.id?updated:item));
      choose(updated);setNotice('Source label saved for this review only; no address was opened.');
    }catch(err){setError(referenceError(err));}
  };

  const openSystemBrowser=async()=>{
    const epoch=reviewEpoch;
    if(!current(epoch)||!canonicalAddress||!browserAvailable||openRequest.current)return;
    const controller=new AbortController();
    openRequest.current=controller;setOpening(true);setOpenNotice('');setOpenError('');
    try{
      await requestSystemBrowserOpen(canonicalAddress,controller.signal);
      if(current(epoch)&&openRequest.current===controller)setOpenNotice('System browser open requested. Manus cannot see whether the page loaded.');
    }catch{
      if(current(epoch)&&openRequest.current===controller&&!controller.signal.aborted)setOpenError('The system browser request could not be completed.');
    }finally{
      if(current(epoch)&&openRequest.current===controller){openRequest.current=null;setOpening(false);}
    }
  };
  const iconButton='rounded-lg border border-border-subtle p-2 text-text-secondary hover:bg-bg-tertiary disabled:cursor-not-allowed disabled:opacity-40';
  return (
    <section ref={panelRef} aria-label="Browser references" className="flex h-full min-h-0 flex-col overflow-y-auto bg-bg-primary text-text-primary">
      <div className="shrink-0 space-y-3 border-b border-border-subtle bg-bg-secondary/60 p-3">
        <div className="flex items-center gap-2">
          <Globe size={16} className="text-accent-purple"/>
          <h2 className="text-sm font-semibold">Browser references</h2>
        </div>
        <p className="text-xs leading-5 text-text-tertiary">
          Live in-app browsing and agent browser control are unavailable. Open addresses manually in the desktop system browser or review screenshots locally. References and address drafts clear when you leave this panel or workspace, or change sessions. A system browser request already issued cannot be recalled.
        </p>
        <SelectedDocumentReaderPanel key={reviewEpoch} owns={()=>current()&&tabCurrent()}/>
        <div className="space-y-1">
          <label htmlFor="manual-web-address" className="text-xs font-medium text-text-secondary">Web address (system browser)</label>
          <div className="flex items-center gap-1.5">
            <input id="manual-web-address" type="text" value={address} maxLength={MAX_MANUAL_BROWSER_ADDRESS_BYTES}
              placeholder="https://example.test" disabled={opening}
              onChange={event=>{if(current()){setAddress(event.target.value);setOpenNotice('');setOpenError('');}}}
              className="min-w-0 flex-1 rounded-lg border border-border-subtle bg-bg-primary px-2 py-1.5 text-xs text-text-secondary"/>
            <button type="button" disabled={!browserAvailable||!canonicalAddress||opening} aria-label="Open system browser"
              onClick={()=>void openSystemBrowser()} className="flex items-center gap-1 rounded-lg border border-border-subtle px-2 py-1.5 text-xs text-text-secondary hover:bg-bg-tertiary disabled:opacity-40">
              <ExternalLink size={13}/>{opening?'Requesting…':'Open'}
            </button>
          </div>
          {!browserAvailable&&<p className="text-[11px] text-text-tertiary">System browser opening is unavailable in this preview.</p>}
          {address&&!canonicalAddress&&<p role="alert" className="text-[11px] text-red-400">{INVALID_MANUAL_ADDRESS}</p>}
          {canonicalAddress&&canonicalAddress!==address&&<p className="text-[11px] break-all text-text-tertiary">Address to open: {canonicalAddress}</p>}
          {openNotice&&<p role="status" className="text-xs text-text-tertiary">{openNotice}</p>}
          {openError&&<p role="alert" className="text-xs text-red-400">{openError}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" aria-label="Previous reference" title="Previous local reference" disabled={selectedIndex<=0} className={iconButton} onClick={()=>choose(items[selectedIndex-1])}><ArrowLeft size={15}/></button>
          <button type="button" aria-label="Next reference" title="Next local reference" disabled={selectedIndex<0||selectedIndex>=items.length-1} className={iconButton} onClick={()=>choose(items[selectedIndex+1])}><ArrowRight size={15}/></button>
          <button type="button" disabled={busy||items.length>=MAX_REFERENCE_FILES} onClick={()=>{if(current()){ocrRetire.current?.();picker.current?.click();}}}
            className="flex items-center gap-1.5 rounded-lg bg-accent-purple px-2.5 py-2 text-xs font-medium text-white disabled:opacity-50">
            <ImagePlus size={14}/>{busy?'Preparing…':'Add image'}
          </button>
          <input key={reviewEpoch} ref={picker} type="file" aria-label="Select browser reference image" accept="image/png,image/jpeg,.png,.jpg,.jpeg" className="hidden"
            onChange={event=>{const file=event.currentTarget.files?.[0];event.currentTarget.value='';if(file&&current()&&event.currentTarget===picker.current)void addReference(file);}}/>
          {busy&&<button type="button" className="text-xs text-text-secondary underline" onClick={()=>{if(current()){cancelPending();setBusy(false);setNotice('Reference preparation cancelled.');}}}>Cancel preparation</button>}
        </div>
        <div className="space-y-1">
          <label htmlFor="browser-reference-source" className="text-xs font-medium text-text-secondary">Image source label (not opened)</label>
          <div className="flex gap-1.5">
            <input id="browser-reference-source" value={labelDraft} disabled={!selected} maxLength={REFERENCE_LABEL_LIMIT}
              placeholder="Choose an image first" onChange={event=>{if(current())setLabelDraft(event.target.value);}}
              onKeyDown={event=>{if(event.key==='Enter'){event.preventDefault();setSource();}}}
              className="min-w-0 flex-1 rounded-lg border border-border-subtle bg-bg-primary px-2 py-1.5 text-xs text-text-secondary disabled:opacity-50"/>
            <button type="button" disabled={!selected||labelDraft===selected.label} onClick={setSource}
              className="rounded-lg border border-border-subtle px-2 text-xs text-text-secondary disabled:opacity-40 hover:bg-bg-tertiary">Set label</button>
          </div>
        </div>
        {notice&&<p role="status" className="text-xs leading-5 text-text-tertiary">{notice}</p>}
        {error&&<p role="alert" className="text-xs leading-5 text-red-400">{error}</p>}
      </div>

      <div className="flex min-h-24 flex-1 items-center justify-center overflow-auto p-3">
        {selected&&selected.previewUrl.startsWith('blob:')?<figure className="flex max-h-full min-h-0 w-full flex-col items-center gap-2">
          <img ref={selectedImage} key={selected.id} src={selected.previewUrl} alt="Selected local browser reference" draggable={false}
            className="max-h-[min(48vh,100%)] max-w-full rounded-lg border border-border-subtle object-contain"
            onError={()=>{if(current()){ocrRetire.current?.();setError('This preview is unavailable. Remove it and select a valid image again.');}}}/>
          <figcaption className="max-w-full shrink-0 text-center text-xs text-text-tertiary break-words">
            {selected.fileName} · {selected.width} × {selected.height} · {Math.max(1,Math.round(selected.bytes/1024))} KiB
          </figcaption>
        </figure>:<div className="space-y-2 p-4 text-center text-xs text-text-tertiary">
          <Globe size={34} className="mx-auto opacity-50"/>
          <p>{selected?'Reference preview unavailable.':'No image selected.'}</p>
          <p>Choose a PNG or JPEG, up to 4 MiB per file.</p>
        </div>}
      </div>

      {selected&&<BrowserReferenceOcr key={selected.id} item={selected} imageRef={selectedImage} retireRef={ocrRetire} ownsSource={ownsSelected}/>}
      <div className="shrink-0 border-t border-border-subtle bg-bg-secondary/60">
        <div className="flex flex-wrap items-center justify-between gap-1.5 px-3 pt-2 text-xs text-text-tertiary">
          <span>{items.length} / {MAX_REFERENCE_FILES} local references</span>
          <div className="flex gap-2">
            <button type="button" disabled={!selected} onClick={removeSelected} className="text-text-secondary underline disabled:opacity-40">Remove selected</button>
            <button type="button" disabled={!items.length&&!busy} onClick={clearReview} className="flex items-center gap-1 text-text-secondary underline disabled:opacity-40"><Trash2 size={12}/>Clear review</button>
          </div>
        </div>
        <BrowserHistoryTimeline items={items} selectedId={selectedId} onItemClick={choose}/>
      </div>
    </section>
  );
};
