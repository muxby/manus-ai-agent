import { useEffect, useRef, useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../ui/dialog';
import {
  commitInventoryImport, discardInventoryImport, exportInventoryTransfer, prepareInventoryImport,
  PLUGIN_INVENTORY_KEY, type InventoryImportPlan, type ManifestMetadata,
} from '../../lib/pluginInventory';

const button = 'rounded-lg border border-border-subtle px-3 py-2 text-xs font-semibold text-text-secondary hover:bg-bg-tertiary disabled:opacity-50';
const field = 'w-full rounded-lg border border-border-subtle bg-bg-primary p-3 text-xs font-mono text-text-primary';
function explain(error: unknown) {
  return error instanceof DOMException ? 'Local storage is unavailable or full. No changes were saved.' :
    error instanceof Error ? error.message : 'Inventory transfer could not be completed.';
}

export function PluginInventoryTransferDialog({onImported,onClose}: {
  onImported: (entries: ManifestMetadata[], added: number) => void;
  onClose: () => void;
}) {
  const [mode,setMode] = useState<'export'|'import'>('export');
  const [payload,setPayload] = useState(''), [error,setError] = useState(''), [notice,setNotice] = useState('');
  const [plan,setPlan] = useState<InventoryImportPlan|null>(null), [reading,setReading] = useState(false);
  const activePlan = useRef<InventoryImportPlan|null>(null);
  const seq = useRef(0), fieldRef = useRef<HTMLTextAreaElement>(null);
  const revoke = () => {
    if (activePlan.current) discardInventoryImport(activePlan.current);
    activePlan.current=null;
  };
  const resetImport = () => {
    seq.current++; revoke(); setPlan(null); setReading(false);
  };
  const loadExport = () => {
    setError('');setNotice('');
    try {setPayload(exportInventoryTransfer(window.localStorage));}
    catch(e) {setPayload('');setError(explain(e));}
  };
  useEffect(()=>{
    loadExport();
    const changed=(e:StorageEvent)=>{
      if (e.storageArea!==window.localStorage || (e.key && e.key!==PLUGIN_INVENTORY_KEY)) return;
      resetImport();setPayload('');setError('Saved inventory changed in another window. Review the latest inventory before transferring.');setNotice('');
    };
    window.addEventListener('storage',changed);
    return ()=>{seq.current++;revoke();window.removeEventListener('storage',changed);};
  },[]);
  const switchMode=(next: typeof mode)=>{
    resetImport();setMode(next);setPayload('');setError('');setNotice('');
    if(next==='export')loadExport();
  };
  const choose=async(file?:File)=>{
    resetImport();
    const request=seq.current;
    setError('');setNotice('');
    if(!file)return;
    setReading(true);
    try {
      const prepared=await prepareInventoryImport(window.localStorage,file);
      if(request!==seq.current){discardInventoryImport(prepared);return;}
      activePlan.current=prepared;setPlan(prepared);
    } catch(e) {
      if(request===seq.current)setError(explain(e));
    } finally {
      if(request===seq.current)setReading(false);
    }
  };
  const confirm=()=>{
    if(!plan||activePlan.current!==plan||reading||!plan.additions.length)return;
    setError('');setNotice('');
    try {
      const next=commitInventoryImport(window.localStorage,plan);
      activePlan.current=null;setPlan(null);
      onImported(next,plan.additions.length);onClose();
    }catch(e){resetImport();setError(explain(e));}
  };
  const download=()=>{
    if(!payload)return;
    let url: string|undefined,link: HTMLAnchorElement|undefined;
    try {
      url=URL.createObjectURL(new Blob([payload],{type:'application/json;charset=utf-8'}));
      link=document.createElement('a');link.download='manus-plugin-inventory.json';link.href=url;
      document.body.appendChild(link);link.click();
      setNotice('Download requested. Check your downloads; if nothing appears, select and copy the JSON.');
    }catch{setNotice('Could not prepare a download. Select and copy the JSON instead.');}
    finally{
      link?.remove();
      const objectURL=url;
      if(objectURL!==undefined)window.setTimeout(()=>URL.revokeObjectURL(objectURL),1000);
    }
  };
  const row=(item: Readonly<ManifestMetadata>)=><li key={JSON.stringify([item.name,item.version])} className="break-words rounded border border-border-subtle bg-bg-primary p-2">
    <span className="font-semibold">{item.name}</span> <span className="font-mono text-text-tertiary">{item.version}</span>
    <p className="text-text-secondary">{item.description}</p>
  </li>;
  return <Dialog open onOpenChange={open=>{if(!open)onClose();}}>
    <DialogContent className="max-h-[90vh] w-full max-w-2xl overflow-auto rounded-2xl border-border-subtle bg-bg-secondary p-6 text-text-primary">
      <DialogTitle className="text-lg font-bold">Transfer manifest inventory</DialogTitle>
      <DialogDescription className="text-text-secondary">Back up or merge saved local name, version and description fields. No plugin code, source paths, configuration or grants are imported, and credential settings are never accessed. Review the visible text before sharing.</DialogDescription>
      <div className="flex gap-2">
        <button type="button" className={button} aria-pressed={mode==='export'} onClick={()=>switchMode('export')}>Export inventory JSON</button>
        <button type="button" className={button} aria-pressed={mode==='import'} onClick={()=>switchMode('import')}>Import inventory JSON</button>
      </div>
      {mode==='export'?<>
        <p className="text-xs text-text-secondary">The preview contains only saved metadata, not the original manifest or any hidden fields.</p>
        {payload?<><label className="text-xs font-semibold">Inventory export JSON
          <textarea ref={fieldRef} className={field+' mt-1 h-60'} readOnly value={payload} spellCheck={false}/>
        </label><div className="flex flex-wrap gap-2">
          <button type="button" className={button} onClick={()=>{fieldRef.current?.focus();fieldRef.current?.select();}}>Select JSON to copy</button>
          <button type="button" className={button} onClick={download}>Download inventory JSON</button>
        </div></>:<button type="button" className={button} onClick={loadExport}>Read latest inventory</button>}
      </>:<>
        <p className="text-xs text-text-secondary">Choose a version 1 inventory JSON backup (128 KiB maximum). Only new metadata will be added after confirmation. Exact saved duplicates are skipped; conflicting entries are rejected. The source file is unchanged.</p>
        <label className="text-xs font-semibold">Choose inventory backup JSON
          <input className={field+' mt-1'} type="file" accept=".json,application/json" onChange={e=>{
            const file=e.currentTarget.files?.[0];e.currentTarget.value='';void choose(file);
          }}/>
        </label>
        {reading&&<p role="status" className="text-xs text-text-secondary">Reading selected inventory…</p>}
        {plan&&<section aria-label="Inventory import preview" className="space-y-2 text-xs">
          <h3 className="font-semibold">Preview · not saved</h3>
          <p>{plan.additions.length} new · {plan.identical.length} identical already saved</p>
          {plan.additions.length>0&&<ul aria-label="Metadata to add" className="space-y-2">{plan.additions.map(row)}</ul>}
          {plan.identical.length>0&&<ul aria-label="Identical metadata to skip" className="space-y-2">{plan.identical.map(row)}</ul>}
          <div className="flex flex-wrap gap-2">
            <button type="button" className={button} disabled={reading||!plan.additions.length} onClick={confirm}>Add new metadata</button>
            <button type="button" className={button} onClick={()=>{resetImport();setError('');}}>Discard inventory preview</button>
          </div>
        </section>}
      </>}
      {error&&<p role="alert" className="text-xs text-amber-400">{error}</p>}
      {notice&&<p role="status" className="text-xs text-text-secondary">{notice}</p>}
    </DialogContent>
  </Dialog>;
}
