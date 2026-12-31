import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type FormEvent, type MouseEvent } from 'react';
import { ArrowLeft, FileJson, Package, Pencil, Trash2, Upload } from 'lucide-react';
import { useAgentStore } from '../../store/useAgentStore';
import { uniqueDraftOwner } from '../../lib/composerDrafts';
import { pluginManifestReads, type PluginManifestReadLease } from '../../lib/pluginManifestReadScope';
import { LocalTextPluginPanel } from './LocalTextPluginPanel';
import { InstalledTextPluginPanel } from './InstalledTextPluginPanel';
import { PluginInventoryTransferDialog } from './PluginInventoryTransferDialog';
import {
  forgetManifest, loadInventory, ManifestReviewExpiredError, PLUGIN_INVENTORY_KEY, readPluginManifest, saveManifest, updateManifest, type ManifestMetadata,
} from '../../lib/pluginInventory';

const primary = 'rounded-lg bg-accent-purple px-4 py-2 text-sm font-semibold text-white disabled:opacity-50';
const subtle = 'rounded-lg border border-border-subtle px-3 py-2 text-sm text-text-secondary hover:bg-bg-tertiary';
const editInput = 'w-full rounded-lg border border-border-subtle bg-bg-primary px-3 py-2 text-sm text-text-primary focus:outline-none focus:border-accent-purple/40';
const panel = 'rounded-xl border border-border-subtle bg-bg-secondary p-5';
function explain(e: unknown): string {
  if (e instanceof DOMException) return 'Local storage is unavailable or full. No changes were saved.';
  return e instanceof Error ? e.message : 'The operation could not be completed.';
}

type Owner=Readonly<{owner:string|null;token:symbol}>;
type Picker=Readonly<{owner:Owner;input:HTMLInputElement;dispose:()=>void}>;
type Preview=Readonly<{owner:Owner;epoch:number;metadata:Readonly<ManifestMetadata>}>;
type PreviewElements=Readonly<{host:HTMLElement;card:HTMLDivElement;name:HTMLSpanElement;
  version:HTMLSpanElement;description:HTMLParagraphElement;button:HTMLButtonElement}>;

export function PluginManagerView() {
  const setView = useAgentStore(s => s.setView);
  const [entries, setEntries] = useState<ManifestMetadata[]>([]);
  const [preview, setPreview] = useState<ManifestMetadata | null>(null);
  const [edit, setEdit] = useState<{original: ManifestMetadata; draft: ManifestMetadata} | null>(null);
  const [reading, setReading] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const [storageError, setStorageError] = useState('');
  const [transferOpen,setTransferOpen] = useState(false);
  const pane=useRef<HTMLElement>(null),chooseButton=useRef<HTMLButtonElement>(null);
  const previewPane=useRef<HTMLDivElement>(null),previewName=useRef<HTMLSpanElement>(null);
  const previewVersion=useRef<HTMLSpanElement>(null),previewDescription=useRef<HTMLParagraphElement>(null);
  const saveButton=useRef<HTMLButtonElement>(null),discardButton=useRef<HTMLButtonElement>(null);
  const mounted=useRef(false),ownerRef=useRef<Owner|null>(null),picker=useRef<Picker|null>(null),consuming=useRef<Picker|null>(null);
  const currentRead=useRef<PluginManifestReadLease|null>(null),previewRef=useRef<Preview|null>(null),saving=useRef<Preview|null>(null);
  const ownerEpoch=useRef(0),reviewEpoch=useRef(0);
  const [owner,setOwner]=useState<Owner|null>(null),[pickerPending,setPickerPending]=useState(false);
  const readBusy=useSyncExternalStore(pluginManifestReads.subscribe,pluginManifestReads.busy,()=>false);
  const owns=useCallback((scope:Owner)=>{
    if(!mounted.current||ownerRef.current!==scope)return false;
    const epoch=ownerEpoch.current;
    try{
      const state=useAgentStore.getState(),view=state.view,id=state.currentSessionId,sessions=state.sessions;
      const hidden=document.hidden,unique=uniqueDraftOwner(id,sessions);
      // Host visibility and store metadata can synchronously retire this
      // exact scope; an equal view/session after ABA is not the same owner.
      return !hidden&&view==='plugins'&&id===scope.owner&&unique===scope.owner&&
        useAgentStore.getState()===state&&mounted.current&&ownerRef.current===scope&&ownerEpoch.current===epoch;
    }catch{return false;}
  },[]);
  const retireReview=useCallback(()=>{
    const epoch=++reviewEpoch.current,scope=ownerRef.current;
    const oldPicker=picker.current,oldConsuming=consuming.current,oldRead=currentRead.current;
    picker.current=null;consuming.current=null;currentRead.current=null;previewRef.current=null;
    try{oldPicker?.dispose();}catch{/* retired input */}
    try{if(oldConsuming!==oldPicker)oldConsuming?.dispose();}catch{/* retired input */}
    try{if(oldRead)pluginManifestReads.cancel(oldRead);}catch{/* actual read still owns its slot until settlement */}
    if(mounted.current&&ownerRef.current===scope&&reviewEpoch.current===epoch){
      setPreview(null);setReading(false);setPickerPending(false);setError('');setNotice('');
    }
    return epoch;
  },[]);
  useLayoutEffect(()=>{
    mounted.current=true;
    const fresh=(retiredEpoch=ownerEpoch.current)=>{
      if(!mounted.current||ownerEpoch.current!==retiredEpoch||ownerRef.current!==null)return;
      const attempt=++ownerEpoch.current;
      try{
        const state=useAgentStore.getState(),view=state.view,current=state.currentSessionId,sessions=state.sessions;
        const hidden=document.hidden,id=uniqueDraftOwner(current,sessions);
        const scope=view==='plugins'&&!hidden&&id!==undefined?Object.freeze({owner:id,token:Symbol()}):null;
        if(!mounted.current||ownerEpoch.current!==attempt||ownerRef.current!==null||useAgentStore.getState()!==state)return;
        ownerRef.current=scope;setOwner(scope);
      }catch{/* an uncertain owner cannot launch a picker */}
    };
    const retireOwner=()=>{
      const epoch=++ownerEpoch.current;ownerRef.current=null;retireReview();
      if(mounted.current&&ownerEpoch.current===epoch&&ownerRef.current===null)setOwner(null);
      return epoch;
    };
    fresh();
    // Use delivered next/prior transitions, not just the final visible
    // store. Even a same-turn ABA irreversibly retires the original owner.
    const off=useAgentStore.subscribe((next,prior)=>{
      const epoch=ownerEpoch.current;
      let changed=true;
      try{changed=next.view!==prior.view||next.currentSessionId!==prior.currentSessionId||
        uniqueDraftOwner(next.currentSessionId,next.sessions)!==uniqueDraftOwner(prior.currentSessionId,prior.sessions);}
      catch{/* uncertain transition is a retirement */}
      if(changed&&ownerEpoch.current===epoch)fresh(retireOwner());
    });
    const visibility=()=>{
      const epoch=retireOwner();try{if(!document.hidden&&ownerEpoch.current===epoch)fresh(epoch);}catch{/* retired */}
    };
    const pageHide=()=>{retireOwner();};
    const pageShow=()=>{const epoch=ownerEpoch.current;try{if(!ownerRef.current&&!document.hidden&&ownerEpoch.current===epoch)fresh(epoch);}catch{/* unavailable */}};
    document.addEventListener('visibilitychange',visibility);window.addEventListener('pagehide',pageHide);window.addEventListener('pageshow',pageShow);
    return ()=>{
      mounted.current=false;ownerEpoch.current++;ownerRef.current=null;off();retireReview();
      document.removeEventListener('visibilitychange',visibility);window.removeEventListener('pagehide',pageHide);window.removeEventListener('pageshow',pageShow);
    };
  },[retireReview]);
  const reloadInventory = useCallback((explicit=false) => {
    if (explicit) { setError(''); setNotice(''); }
    try {
      setEntries(loadInventory(window.localStorage)); setStorageError('');
      if (explicit) setNotice('Saved manifests refreshed from local storage. No metadata was changed.');
    } catch (e) {
      setEntries([]); setNotice('');
      setStorageError(e instanceof DOMException ? 'Local storage is unavailable. Saved inventory was not changed.' : explain(e));
    }
  }, []);
  useEffect(() => {
    const changed = (e: StorageEvent) => { if (e.storageArea === window.localStorage && (!e.key || e.key === PLUGIN_INVENTORY_KEY)) reloadInventory(); };
    reloadInventory(); window.addEventListener('storage', changed);
    return () => { window.removeEventListener('storage', changed); };
  }, [reloadInventory]);
  const inventoryBusy = !!edit || !!preview || reading || pickerPending || transferOpen;
  const refreshSaved = () => {
    // This retries the existing local inventory read only. Do not discard an
    // active review/edit/transfer or modify any saved entry to refresh the UI.
    if (!inventoryBusy) reloadInventory(true);
  };
  function readCurrent(scope:Owner,lease:PluginManifestReadLease,epoch:number):boolean{
    return currentRead.current===lease&&lease.owner===scope&&reviewEpoch.current===epoch&&
      pluginManifestReads.current(lease)&&owns(scope)&&pluginManifestReads.current(lease)&&
      currentRead.current===lease&&ownerRef.current===scope&&reviewEpoch.current===epoch&&mounted.current;
  }
  async function readSelected(scope:Owner,lease:PluginManifestReadLease,epoch:number){
    const current=()=>readCurrent(scope,lease,epoch);
    try{
      if(!current())return;
      const item=Object.freeze(await readPluginManifest(lease.file,lease.controller.signal));
      if(current()){
        const exact=Object.freeze({owner:scope,epoch,metadata:item});
        if(current()){previewRef.current=exact;setPreview(item);}
      }
    }catch(error){if(current())setError(explain(error));}
    finally{
      const wasCurrent=currentRead.current===lease&&reviewEpoch.current===epoch;
      if(currentRead.current===lease)currentRead.current=null;
      pluginManifestReads.finish(lease);
      if(wasCurrent&&owns(scope)&&currentRead.current===null&&reviewEpoch.current===epoch)setReading(false);
    }
  }
  function choose(scope:Owner|null,event:MouseEvent<HTMLButtonElement>){
    const host=pane.current,control=event.currentTarget;
    if(!scope||!host||edit||transferOpen||pluginManifestReads.busy()||
        !event.nativeEvent.isTrusted||control!==chooseButton.current||control.disabled||
        !control.isConnected||!host.contains(control)||!owns(scope)||pane.current!==host||chooseButton.current!==control)return;
    // A new explicit launch retires the previous chooser and unsaved review.
    const epoch=retireReview();if(!owns(scope)||reviewEpoch.current!==epoch||pane.current!==host||chooseButton.current!==control)return;
    const input=document.createElement('input');input.type='file';input.accept='.json,application/json';input.multiple=false;
    input.hidden=true;input.setAttribute('aria-label','Plugin manifest JSON');
    let receipt!:Picker;
    const live=()=>{try{
      return input.isConnected&&host.contains(input)&&owns(scope)&&pane.current===host&&reviewEpoch.current===epoch;
    }catch{return false;}};
    const pickerLive=()=>picker.current===receipt&&live()&&picker.current===receipt;
    const dispose=()=>{
      try{input.removeEventListener('change',changed);}catch{/* receipt retired */}
      try{input.removeEventListener('cancel',cancelled);}catch{/* receipt retired */}
      try{input.value='';}catch{/* detached */}
      try{input.remove();}catch{/* receipt retired */}
    };
    function cancelled(){
      if(!pickerLive())return;
      picker.current=null;dispose();
      if(owns(scope)&&reviewEpoch.current===epoch&&picker.current===null&&consuming.current===null){
        setPickerPending(false);setNotice('Manifest selection cancelled. No metadata was saved.');
      }
    }
    function changed(change:Event){
      if(!change.isTrusted||change.target!==input||change.currentTarget!==input||!pickerLive())return;
      picker.current=null;consuming.current=receipt;
      const still=()=>consuming.current===receipt&&live()&&consuming.current===receipt;
      let lease:PluginManifestReadLease|undefined;
      try{
        const files=input.files;if(!still())return;
        const count=files?.length;if(!still())return;
        if(count!==1){setError('Choose exactly one JSON manifest file.');return;}
        const file=files?.item(0);if(!still())return;
        const valid=file instanceof File;if(!still())return;
        if(!valid){setError('No manifest file was selected.');return;}
        const relative=(file as File).webkitRelativePath;if(!still())return;
        if(relative){setError('Choose a .json manifest file, not a folder.');return;}
        lease=pluginManifestReads.begin(scope,file as File);
        if(!lease){if(still())setError('The previous manifest read is still finishing. Choose again when it finishes.');return;}
        if(still()&&pluginManifestReads.current(lease)&&still()&&currentRead.current===null)currentRead.current=lease;
      }catch{if(still())setError('Could not read that file selection. No metadata was saved.');}
      finally{
        const consumed=consuming.current===receipt;if(consumed)consuming.current=null;
        dispose();if(consumed&&owns(scope)&&reviewEpoch.current===epoch&&picker.current===null&&consuming.current===null)setPickerPending(false);
      }
      if(lease&&readCurrent(scope,lease,epoch)){
        setReading(true);void readSelected(scope,lease,epoch);
      }else if(lease){if(currentRead.current===lease)currentRead.current=null;pluginManifestReads.cancel(lease);pluginManifestReads.finish(lease);}
    }
    receipt=Object.freeze({owner:scope,input,dispose});
    if(!owns(scope)||reviewEpoch.current!==epoch||pane.current!==host||picker.current!==null||consuming.current!==null)return;
    picker.current=receipt;
    try{
      input.addEventListener('change',changed);input.addEventListener('cancel',cancelled);
      host.appendChild(input);if(!pickerLive()){if(picker.current===receipt)picker.current=null;dispose();return;}
      setPickerPending(true);if(pickerLive())input.click();
    }catch{
      if(picker.current===receipt){picker.current=null;dispose();
        if(owns(scope)&&reviewEpoch.current===epoch&&picker.current===null){setPickerPending(false);setError('Could not open the manifest file picker.');}}
    }
  }
  function cancelPicker(scope:Owner|null,receipt:Picker|null,event:MouseEvent<HTMLButtonElement>){
    const control=event.currentTarget,host=pane.current,epoch=reviewEpoch.current;
    if(!scope||!receipt||receipt.owner!==scope||!host||!event.nativeEvent.isTrusted||!control.isConnected||
        !host.contains(control)||!owns(scope)||picker.current!==receipt||pane.current!==host||reviewEpoch.current!==epoch)return;
    picker.current=null;receipt.dispose();
    if(owns(scope)&&reviewEpoch.current===epoch&&picker.current===null&&consuming.current===null){
      setPickerPending(false);setNotice('Manifest selection cancelled. No metadata was saved.');
    }
  }
  function cancelRead(scope:Owner|null,lease:PluginManifestReadLease|null,event:MouseEvent<HTMLButtonElement>){
    const control=event.currentTarget,host=pane.current,epoch=reviewEpoch.current;
    if(!scope||!lease||!host||!event.nativeEvent.isTrusted||!control.isConnected||
      !host.contains(control)||!readCurrent(scope,lease,epoch)||pane.current!==host)return;
    currentRead.current=null;previewRef.current=null;pluginManifestReads.cancel(lease);
    if(owns(scope)&&reviewEpoch.current===epoch&&currentRead.current===null&&previewRef.current===null){
      setPreview(null);setReading(false);setError('');setNotice('Manifest read cancelled locally. No metadata was saved.');
    }
  }
  function capturePreviewElements(button:HTMLButtonElement):PreviewElements|undefined{
    const host=pane.current,card=previewPane.current,name=previewName.current,version=previewVersion.current,
      description=previewDescription.current;
    return host&&card&&name&&version&&description?Object.freeze({host,card,name,version,description,button}):undefined;
  }
  function visibleReview(scope:Owner,exact:Preview,item:ManifestMetadata,elements:PreviewElements):boolean{
    if(previewRef.current!==exact||exact.owner!==scope||exact.metadata!==item||reviewEpoch.current!==exact.epoch)return false;
    const {host,card,name,version,description,button}=elements;
    try{
      if(!host.isConnected||!card.isConnected||!name.isConnected||!version.isConnected||!description.isConnected||
        !button.isConnected||button.disabled||!host.contains(card)||!card.contains(name)||!card.contains(version)||
        !card.contains(description)||!card.contains(button)||name.textContent!==item.name||
        version.textContent!==item.version||description.textContent!==item.description)return false;
      // Final refs/receipt after all visible DOM and session getters.
      return owns(scope)&&previewRef.current===exact&&reviewEpoch.current===exact.epoch&&pane.current===host&&
        previewPane.current===card&&previewName.current===name&&previewVersion.current===version&&
        previewDescription.current===description&&saveButton.current===button;
    }catch{return false;}
  }
  function expirePreview(scope:Owner,exact:Preview){
    if(previewRef.current!==exact)return;
    previewRef.current=null;
    if(owns(scope)&&reviewEpoch.current===exact.epoch&&previewRef.current===null){
      setPreview(null);setNotice('');setError(new ManifestReviewExpiredError().message);
    }
  }
  function save(scope:Owner|null,exact:Preview|null,item:ManifestMetadata,event:MouseEvent<HTMLButtonElement>){
    const button=event.currentTarget;
    if(!scope||!exact||!event.nativeEvent.isTrusted||!button.isConnected||button!==saveButton.current||
      previewRef.current!==exact||exact.owner!==scope||exact.metadata!==item||edit||transferOpen||saving.current)return;
    const elements=capturePreviewElements(button);
    if(!elements||!visibleReview(scope,exact,item,elements)){expirePreview(scope,exact);return;}
    saving.current=exact;setError('');setNotice('');
    const current=()=>saving.current===exact&&visibleReview(scope,exact,item,elements)&&saving.current===exact;
    try{
      const storage=window.localStorage;
      if(!current())throw new ManifestReviewExpiredError();
      // The actual bounded storage read and setItem getter can retire the
      // scope reentrantly. Recheck this same visible receipt inside the
      // helper, immediately before the one bound write.
      const next=saveManifest(storage,item,current);
      if(current()){
        setEntries(next);previewRef.current=null;setPreview(null);
        setNotice('Metadata saved on this device. No plugin was installed.');
      }else expirePreview(scope,exact);
    }catch(error){
      if(error instanceof ManifestReviewExpiredError||!current())expirePreview(scope,exact);
      else setError(explain(error));
    }finally{if(saving.current===exact)saving.current=null;}
  }
  function discardPreview(scope:Owner|null,exact:Preview|null,item:ManifestMetadata,event:MouseEvent<HTMLButtonElement>){
    const control=event.currentTarget,host=pane.current;
    if(!scope||!exact||!host||!event.nativeEvent.isTrusted||control!==discardButton.current||
      !control.isConnected||!host.contains(control)||!owns(scope)||previewRef.current!==exact||
      exact.owner!==scope||exact.metadata!==item||reviewEpoch.current!==exact.epoch||pane.current!==host||discardButton.current!==control)return;
    previewRef.current=null;setPreview(null);setError('');
  }
  function beginEdit(item: ManifestMetadata) {
    if (preview || reading || pickerPending || edit || storageError) return;
    setError(''); setNotice('');
    setEdit({original:{...item},draft:{...item}});
  }
  function updateDraft(field: keyof ManifestMetadata, value: string) {
    setEdit(old => old ? {...old, draft:{...old.draft, [field]:value}} : old);
  }
  function commitEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!edit || storageError) return;
    setError(''); setNotice('');
    try {
      setEntries(updateManifest(window.localStorage, edit.original, edit.draft));
      setEdit(null);
      setNotice('Saved metadata updated on this device. The original file was not changed.');
    } catch(e) { setError(explain(e)); }
  }
  function forget(item: ManifestMetadata) {
    setError(''); setNotice('');
    try { setEntries(forgetManifest(window.localStorage, item)); setNotice('Metadata removed. The original file was not changed.'); }
    catch (e) { setError(explain(e)); }
  }
  const renderedPicker=picker.current,renderedRead=currentRead.current,renderedPreview=previewRef.current;
  return <div className="flex h-full flex-col bg-bg-primary text-text-primary">
    <header className="flex h-16 shrink-0 items-center gap-4 border-b border-border-subtle bg-bg-secondary px-6">
      <button type="button" aria-label="Back to workspace" title="Back to workspace" onClick={() => setView('workspace')}
        className="rounded-lg p-2 text-text-tertiary hover:bg-bg-tertiary hover:text-text-primary"><ArrowLeft size={18}/></button>
      <h1 className="flex items-center gap-2 text-lg font-bold"><Package size={20} className="text-accent-purple"/>Plugin Manager</h1>
    </header>
    <main className="flex-1 overflow-y-auto p-6"><div className="mx-auto flex max-w-3xl flex-col gap-5">
      <section ref={pane} className={panel} aria-labelledby="plugin-inventory-title">
        <h2 id="plugin-inventory-title" className="text-xl font-bold">Local manifest inventory</h2>
        <p className="mb-4 mt-1 text-sm text-text-secondary">Choose one JSON file to preview its name, version, and description. Saving or editing keeps only those three fields on this device; the source file is unchanged. Manus does not install the plugin, run its code, or grant it access to your files.</p>
        <button type="button" ref={chooseButton} disabled={!owner||!!edit||transferOpen||readBusy} className={primary + ' inline-flex items-center gap-2'} onClick={event=>choose(owner,event)}><Upload size={15}/>Choose manifest</button>
        <span className="ml-3 text-xs text-text-tertiary">.json · up to 64 KiB</span>
        {pickerPending&&<div className="mt-3 flex flex-wrap items-center gap-2"><p role="status" className="text-sm">Choose one manifest in the file picker.</p>
          <button type="button" className={subtle} onClick={event=>cancelPicker(owner,renderedPicker,event)}>Cancel selection</button></div>}
        {reading&&<div className="mt-3 flex flex-wrap items-center gap-2"><p role="status" className="text-sm">Reading selected manifest…</p>
          <button type="button" className={subtle} onClick={event=>cancelRead(owner,renderedRead,event)}>Cancel read</button></div>}
        {readBusy&&!reading&&<p role="note" className="mt-3 text-sm text-text-secondary">A previous local manifest read is still finishing. Choose another file after it settles. Other inventory actions remain available.</p>}
        {preview && <div ref={previewPane} className="mt-4 rounded-lg border border-accent-purple/40 bg-bg-tertiary p-4" aria-label="Manifest preview">
          <h3 className="mb-2 text-sm font-bold text-accent-purple">Preview · not saved</h3>
          <div className="break-words font-semibold"><span ref={previewName}>{preview.name}</span> <span ref={previewVersion} className="font-mono text-xs text-text-tertiary">{preview.version}</span></div>
          <p ref={previewDescription} className="my-2 break-words text-sm text-text-secondary">{preview.description}</p>
          <div className="flex gap-2"><button ref={saveButton} type="button" disabled={Boolean(storageError)} onClick={event=>save(owner,renderedPreview,preview,event)} className={primary}>Save metadata</button>
          <button ref={discardButton} type="button" onClick={event=>discardPreview(owner,renderedPreview,preview,event)} className={subtle}>Discard preview</button></div>
        </div>}
      </section>
      {(storageError || error) && <p role="alert" className="text-sm text-amber-400">{storageError || error}</p>}
      {notice && <p role="status" className="text-sm text-accent-teal">{notice}</p>}
      <section className={panel} aria-labelledby="plugin-saved-title"><div className="flex flex-wrap items-center justify-between gap-2"><h2 id="plugin-saved-title" className="text-lg font-bold">Saved manifests</h2>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={subtle+' disabled:opacity-40'} disabled={inventoryBusy} onClick={refreshSaved}>Refresh saved manifests</button>
          <button type="button" className={subtle+' disabled:opacity-40'} disabled={inventoryBusy||Boolean(storageError)} onClick={()=>setTransferOpen(true)}>Transfer inventory</button>
        </div></div>
        {edit && <form onSubmit={commitEdit} aria-label="Edit saved metadata" className="mt-4 space-y-3 rounded-lg border border-accent-purple/40 bg-bg-tertiary p-4">
          <h3 className="text-sm font-bold text-accent-purple">Edit local metadata</h3>
          <p className="text-xs text-text-secondary">Change the saved reference only. This does not modify the source manifest or configure or install a plugin.</p>
          <label className="block text-xs font-semibold text-text-secondary">Name
            <input className={editInput} value={edit.draft.name} onChange={e=>updateDraft('name', e.target.value)} required maxLength={96} autoFocus/>
          </label>
          <label className="block text-xs font-semibold text-text-secondary">Version
            <input className={editInput} value={edit.draft.version} onChange={e=>updateDraft('version',e.target.value)} required maxLength={64}/>
          </label>
          <label className="block text-xs font-semibold text-text-secondary">Description
            <input className={editInput} value={edit.draft.description} onChange={e=>updateDraft('description',e.target.value)} required maxLength={512}/>
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="submit" className={primary} disabled={Boolean(storageError)}>Update saved metadata</button>
            <button type="button" className={subtle} onClick={()=>{setEdit(null);setError('');}}>Cancel edit</button>
          </div>
        </form>}
        {!entries.length && !storageError && <p className="mt-2 text-sm text-text-tertiary">No manifests saved on this device.</p>}
        <ul className="mt-3 flex flex-col gap-3">{entries.map(item => <li key={JSON.stringify([item.name, item.version])}
          className="flex items-start justify-between gap-4 rounded-lg border border-border-subtle bg-bg-tertiary p-3">
          <div className="min-w-0"><h3 className="flex items-center gap-2 break-all font-semibold"><FileJson size={16} className="shrink-0 text-accent-purple"/>{item.name}</h3>
            <p className="mt-1 font-mono text-xs text-text-tertiary">{item.version}</p><p className="mt-2 break-words text-sm text-text-secondary">{item.description}</p></div>
          <div className="flex shrink-0 gap-1">
            <button type="button" disabled={!!edit || !!preview || reading || pickerPending || Boolean(storageError)} aria-label={'Edit metadata for ' + item.name + ' ' + item.version}
              title="Edit saved metadata only" className={subtle + ' disabled:opacity-40'} onClick={() => beginEdit(item)}><Pencil size={15}/></button>
            <button type="button" disabled={!!edit || Boolean(storageError)} aria-label={'Remove metadata for ' + item.name + ' ' + item.version}
              title="Remove metadata only" className={subtle + ' disabled:opacity-40'} onClick={() => forget(item)}><Trash2 size={15}/></button>
          </div>
        </li>)}</ul>
      </section>
      {owner&&!transferOpen&&<LocalTextPluginPanel key={ownerEpoch.current} owns={()=>owns(owner)}/>}
      {owner&&!transferOpen&&<InstalledTextPluginPanel key={'installed:'+ownerEpoch.current} owns={()=>owns(owner)}/>}
      <aside className="text-sm text-text-tertiary"><strong className="text-text-secondary">Not available in this build:</strong> marketplace downloads, executable plugins (including JavaScript and native extensions), arbitrary plugin configuration, or registering third-party tools with the agent. A saved manifest is descriptive metadata, not an installed recipe. Only reviewed data-only recipes can run with separate approval; a selected recipe task is not a permanent tool grant.</aside>
    </div></main>
    {transferOpen&&<PluginInventoryTransferDialog onClose={()=>setTransferOpen(false)} onImported={(next,added)=>{setEntries(next);setError('');setNotice('Added '+added+' new metadata entr'+(added===1?'y':'ies')+'. No plugin was installed.');}}/>}
  </div>;
}
