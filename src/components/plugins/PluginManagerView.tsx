import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowLeft, FileJson, Package, Pencil, Trash2, Upload } from 'lucide-react';
import { useAgentStore } from '../../store/useAgentStore';
import { PluginInventoryTransferDialog } from './PluginInventoryTransferDialog';
import {
  forgetManifest, loadInventory, PLUGIN_INVENTORY_KEY, readPluginManifest, saveManifest, updateManifest, type ManifestMetadata,
} from '../../lib/pluginInventory';

const primary = 'rounded-lg bg-accent-purple px-4 py-2 text-sm font-semibold text-white disabled:opacity-50';
const subtle = 'rounded-lg border border-border-subtle px-3 py-2 text-sm text-text-secondary hover:bg-bg-tertiary';
const editInput = 'w-full rounded-lg border border-border-subtle bg-bg-primary px-3 py-2 text-sm text-text-primary focus:outline-none focus:border-accent-purple/40';
const panel = 'rounded-xl border border-border-subtle bg-bg-secondary p-5';
function explain(e: unknown): string {
  if (e instanceof DOMException) return 'Local storage is unavailable or full. No changes were saved.';
  return e instanceof Error ? e.message : 'The operation could not be completed.';
}

export function PluginManagerView() {
  const setView = useAgentStore(s => s.setView);
  const [entries, setEntries] = useState<ManifestMetadata[]>([]);
  const [preview, setPreview] = useState<ManifestMetadata | null>(null);
  const [edit, setEdit] = useState<{original: ManifestMetadata; draft: ManifestMetadata} | null>(null);
  const [reading, setReading] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const [storageError, setStorageError] = useState('');
  const [transferOpen,setTransferOpen] = useState(false);
  const input = useRef<HTMLInputElement>(null), operation = useRef(0);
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
    return () => { operation.current++; window.removeEventListener('storage', changed); };
  }, [reloadInventory]);
  const inventoryBusy = !!edit || !!preview || reading || transferOpen;
  const refreshSaved = () => {
    // This retries the existing local inventory read only. Do not discard an
    // active review/edit/transfer or modify any saved entry to refresh the UI.
    if (!inventoryBusy) reloadInventory(true);
  };
  async function choose(file?: File) {
    if (edit) return;
    const seq = ++operation.current; setPreview(null); setError(''); setNotice('');
    if (!file) { setReading(false); return; }
    setReading(true);
    try { const item = await readPluginManifest(file); if (seq === operation.current) setPreview(item); }
    catch (e) { if (seq === operation.current) setError(explain(e)); }
    finally { if (seq === operation.current) setReading(false); }
  }
  function save() {
    if (!preview || edit) return;
    setError(''); setNotice('');
    try {
      const next = saveManifest(window.localStorage, preview); setEntries(next); setPreview(null);
      setNotice('Metadata saved on this device. No plugin was installed.');
    } catch (e) { setError(explain(e)); }
  }
  function beginEdit(item: ManifestMetadata) {
    if (preview || reading || edit || storageError) return;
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
  return <div className="flex h-full flex-col bg-bg-primary text-text-primary">
    <header className="flex h-16 shrink-0 items-center gap-4 border-b border-border-subtle bg-bg-secondary px-6">
      <button type="button" aria-label="Back to workspace" title="Back to workspace" onClick={() => setView('workspace')}
        className="rounded-lg p-2 text-text-tertiary hover:bg-bg-tertiary hover:text-text-primary"><ArrowLeft size={18}/></button>
      <h1 className="flex items-center gap-2 text-lg font-bold"><Package size={20} className="text-accent-purple"/>Plugin Manager</h1>
    </header>
    <main className="flex-1 overflow-y-auto p-6"><div className="mx-auto flex max-w-3xl flex-col gap-5">
      <section className={panel} aria-labelledby="plugin-inventory-title">
        <h2 id="plugin-inventory-title" className="text-xl font-bold">Local manifest inventory</h2>
        <p className="mb-4 mt-1 text-sm text-text-secondary">Choose one JSON file to preview its name, version, and description. Saving or editing keeps only those three fields on this device; the source file is unchanged. Manus does not install the plugin, run its code, or grant it access to your files.</p>
        <input ref={input} type="file" accept=".json,application/json" aria-label="Plugin manifest JSON" className="hidden"
          onChange={e => { const file = e.currentTarget.files?.[0]; e.currentTarget.value = ''; void choose(file); }}/>
        <button type="button" disabled={!!edit} className={primary + ' inline-flex items-center gap-2'} onClick={() => input.current?.click()}><Upload size={15}/>Choose manifest</button>
        <span className="ml-3 text-xs text-text-tertiary">.json · up to 64 KiB</span>
        {reading && <p role="status" className="mt-3 text-sm">Reading selected manifest…</p>}
        {preview && <div className="mt-4 rounded-lg border border-accent-purple/40 bg-bg-tertiary p-4" aria-label="Manifest preview">
          <h3 className="mb-2 text-sm font-bold text-accent-purple">Preview · not saved</h3>
          <div className="break-words font-semibold">{preview.name} <span className="font-mono text-xs text-text-tertiary">{preview.version}</span></div>
          <p className="my-2 break-words text-sm text-text-secondary">{preview.description}</p>
          <div className="flex gap-2"><button type="button" disabled={Boolean(storageError)} onClick={save} className={primary}>Save metadata</button>
          <button type="button" onClick={() => {setPreview(null); setError('');}} className={subtle}>Discard preview</button></div>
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
            <button type="button" disabled={!!edit || !!preview || reading || Boolean(storageError)} aria-label={'Edit metadata for ' + item.name + ' ' + item.version}
              title="Edit saved metadata only" className={subtle + ' disabled:opacity-40'} onClick={() => beginEdit(item)}><Pencil size={15}/></button>
            <button type="button" disabled={!!edit || Boolean(storageError)} aria-label={'Remove metadata for ' + item.name + ' ' + item.version}
              title="Remove metadata only" className={subtle + ' disabled:opacity-40'} onClick={() => forget(item)}><Trash2 size={15}/></button>
          </div>
        </li>)}</ul>
      </section>
      <aside className="text-sm text-text-tertiary"><strong className="text-text-secondary">Not available in this build:</strong> marketplace downloads, unpacked or executable plugins, plugin configuration, and adding plugin tools to the agent. A saved manifest is a reference, not an installed plugin.</aside>
    </div></main>
    {transferOpen&&<PluginInventoryTransferDialog onClose={()=>setTransferOpen(false)} onImported={(next,added)=>{setEntries(next);setError('');setNotice('Added '+added+' new metadata entr'+(added===1?'y':'ies')+'. No plugin was installed.');}}/>}
  </div>;
}
