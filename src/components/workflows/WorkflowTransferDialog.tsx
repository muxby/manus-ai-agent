import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../ui/dialog';
import { MAX_TRANSFER_BYTES, readWorkflowTransfer, writeWorkflowTransfer } from './workflowTransfer';
import type { WorkflowGraph } from './workflowDraft';
import { WorkflowImportDraft, type ImportFileRefusal } from './workflowImportDraft';

const button = 'rounded-lg border border-border-subtle px-3 py-2 text-xs font-semibold text-text-secondary hover:bg-bg-tertiary disabled:opacity-50';
const field = 'w-full rounded-lg border border-border-subtle bg-bg-primary p-3 text-xs font-mono text-text-primary';
const refusedFile:Readonly<Record<ImportFileRefusal,string>> = {
  oversized:'Workflow JSON must be at most 256 KiB.',
  unreadable:'Could not read this UTF-8 workflow JSON file.',
  cancelled:'The selected file read was cancelled.',
};

export function WorkflowTransferDialog({ graph, onImport, onClose, returnFocus }: {
  graph: WorkflowGraph;
  onImport: (graph: WorkflowGraph) => void;
  onClose: () => void;
  returnFocus: () => void;
}) {
  const [mode, setMode] = useState<'export' | 'import'>('export');
  const modeRef = useRef(mode);
  const live = useRef(false);
  const [draft] = useState(()=>new WorkflowImportDraft());
  const [snapshot, setSnapshot] = useState(()=>draft.snapshot());
  const [notice, setNotice] = useState('');
  const exportField = useRef<HTMLTextAreaElement>(null);
  const importField = useRef<HTMLTextAreaElement>(null);
  const fileField = useRef<HTMLInputElement>(null);
  const replaceButton = useRef<HTMLButtonElement>(null);
  const keepButton = useRef<HTMLButtonElement>(null);
  const payload = useMemo(() => writeWorkflowTransfer(graph), [graph]);
  const {raw,phase}=snapshot;
  const preview = useMemo(() => raw ? readWorkflowTransfer(raw) : null, [raw]);
  useLayoutEffect(()=>{
    live.current=true;
    return ()=>{live.current=false;draft.cancelPending();};
  },[draft]);
  const isImportCurrent=()=>live.current && modeRef.current==='import';
  const refresh=()=>setSnapshot(draft.snapshot());

  const switchMode = (next: typeof mode) => {
    if(!live.current)return;
    modeRef.current=next;
    if(draft.cancelPending())refresh();
    setNotice('');
    setMode(next);
  };
  const closeTransfer=()=>{
    if(!live.current)return;
    live.current=false;
    draft.cancelPending();
    onClose();
  };
  const changeText = (value: string) => {
    if(!isImportCurrent() || value===draft.snapshot().raw)return;
    // A different valid edit is explicit recovery from a refused or
    // pending file. Invalid text remains editable, and cannot be imported.
    const valid=draft.snapshot().phase!=='idle' && readWorkflowTransfer(value).ok;
    if(draft.edit(value,valid))refresh();
    setNotice('');
  };
  const chooseFile = async (file: File | undefined) => {
    if(!isImportCurrent())return;
    if(!file){
      if(draft.cancelPending())refresh();
      return;
    }
    const lease=draft.beginRead();
    refresh();
    setNotice('');
    const current=()=>isImportCurrent() && draft.readCurrent(lease);
    const refuse=(reason:ImportFileRefusal)=>{
      if(current() && draft.refuseRead(lease,reason))refresh();
    };
    try {
      if(!current())return;
      const size=file.size;
      if(!current())return;
      if(size>MAX_TRANSFER_BYTES){refuse('oversized');return;}
      const read=file.arrayBuffer;
      if(!current())return;
      const bytes=await read.call(file);
      if(!current())return;
      const byteLength=bytes.byteLength;
      if(!current())return;
      if(byteLength>MAX_TRANSFER_BYTES){refuse('oversized');return;}
      // Do not silently repair corrupt bytes or import a replacement character.
      const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
      if(current() && draft.finishRead(lease,text))refresh();
    } catch {
      refuse('unreadable');
    }
  };
  const keepExisting=(button:HTMLButtonElement)=>{
    if(!isImportCurrent() || keepButton.current!==button || !button.isConnected ||
      draft.snapshot()!==snapshot || !draft.keep())return;
    refresh();
    const field=importField.current;
    if(field?.isConnected)field.focus({preventScroll:true});
  };
  const replaceDiagram=(button:HTMLButtonElement)=>{
    // An already-rendered button cannot apply the old JSON during an exact
    // newer read/refusal/edit, even before React renders the next snapshot.
    if(isImportCurrent() && replaceButton.current===button && button.isConnected &&
      draft.canReplace(snapshot) && preview?.ok)onImport(preview.graph);
  };
  const selectJSON = () => {
    exportField.current?.focus();
    exportField.current?.select();
  };
  const downloadJSON = () => {
    if (!payload.ok) return;
    let url: string | undefined;
    let link: HTMLAnchorElement | undefined;
    try {
      url = URL.createObjectURL(new Blob([payload.json], { type: 'application/json;charset=utf-8' }));
      link = document.createElement('a');
      link.download = 'manus-workflow.json';
      link.href = url;
      document.body.appendChild(link);
      link.click();
      // No claim that a browser or native webview actually saved a file.
      setNotice('If the download does not start, select and copy the JSON.');
    } catch {
      setNotice('Could not prepare a download. Select and copy the JSON instead.');
    } finally {
      link?.remove();
      const objectURL = url;
      if (objectURL !== undefined) window.setTimeout(() => URL.revokeObjectURL(objectURL), 1000);
    }
  };

  return <Dialog open onOpenChange={open => { if (!open) closeTransfer(); }}>
    <DialogContent className="max-h-[90vh] w-full max-w-2xl overflow-auto rounded-2xl border-border-subtle bg-bg-secondary text-text-primary p-6"
      onCloseAutoFocus={event => { event.preventDefault(); returnFocus(); }}>
      <DialogTitle className="text-lg font-bold">Transfer diagram</DialogTitle>
      <DialogDescription className="text-text-secondary">
        Import or export local workflow JSON (version 1, version 2 for named Sub-Workflow snapshots, version 3 for configured Parallel pairs, or version 4 for fixed line iteration). Only the diagram, its labels and inert configuration are included, not run text, results, permissions, model settings or execution history.
      </DialogDescription>
      <div className="flex gap-2">
        <button className={button} aria-pressed={mode === 'export'} onClick={() => switchMode('export')}>Export JSON</button>
        <button className={button} aria-pressed={mode === 'import'} onClick={() => switchMode('import')}>Import JSON</button>
      </div>
      {mode === 'export' ? <>
        <p className="text-xs text-text-secondary">This exports the open diagram, including unsaved edits. Review labels and filter/condition literals before sharing; do not save secrets in them.</p>
        {'json' in payload ? <>
          <label className="text-xs font-semibold">Diagram JSON
            <textarea ref={exportField} className={field + ' mt-1 h-60'} readOnly value={payload.json} spellCheck={false}/>
          </label>
          <div className="flex flex-wrap gap-2">
            <button className={button} onClick={selectJSON}>Select JSON to copy</button>
            <button className={button} onClick={downloadJSON}>Download JSON</button>
          </div>
        </> : <p role="alert" className="text-xs text-text-secondary">{payload.message}</p>}
      </> : <>
        <p className="text-xs text-text-secondary">Choose a local UTF-8 JSON file or paste its text. Import replaces the open diagram as one undoable edit and clears current run text and results. It does not save or run the imported workflow.</p>
        <label className="text-xs font-semibold">Choose JSON file
          <input ref={fileField} className={field + ' mt-1'} type="file" accept=".json,application/json" onChange={event => {
            const control=event.currentTarget, before=draft.snapshot();
            const current=()=>isImportCurrent() && control===fileField.current && control.isConnected && draft.snapshot()===before;
            if(!current())return;
            const files=control.files;
            if(!current())return;
            const file=files?.[0];
            if(!current())return;
            control.value='';
            if(current())void chooseFile(file);
          }}/>
        </label>
        <label className="text-xs font-semibold">JSON to import
          <textarea ref={importField} className={field + ' mt-1 h-48'} value={raw} maxLength={MAX_TRANSFER_BYTES + 1}
            onChange={event => {
              const control=event.currentTarget,before=draft.snapshot();
              const current=()=>isImportCurrent()&&control===importField.current&&control.isConnected&&draft.snapshot()===before;
              if(!current())return;
              const value=control.value;
              if(current())changeText(value);
            }} placeholder="Paste workflow JSON" spellCheck={false}/>
        </label>
        {phase==='reading' ? <p role="status" className="text-xs text-text-secondary">Reading selected file… Your existing import text is unchanged.</p> :
          preview && 'graph' in preview ? <p role="status" className="text-xs text-text-secondary">Valid diagram: {preview.graph.nodes.length} nodes, {preview.graph.edges.length} connections. Imported steps still need validation and approval to run.</p> :
          preview && 'message' in preview ? <p role="alert" className="text-xs text-text-secondary">{preview.message}</p> : null}
        {snapshot.phase==='refused' && <div className="space-y-2 rounded-lg border border-border-subtle p-3">
          <p role="status" className="text-xs text-amber-300">{refusedFile[snapshot.refusal]} The previous import text was kept. Keep the current JSON, edit it to a valid diagram, or choose another file.</p>
          <button ref={keepButton} type="button" className={button} onClick={event=>keepExisting(event.currentTarget)}>Keep existing JSON</button>
        </div>}
        <button ref={replaceButton} type="button" className="justify-self-end rounded-lg bg-accent-teal px-3 py-2 text-xs font-semibold text-white disabled:opacity-50"
          disabled={phase!=='idle' || !preview?.ok} onClick={event=>replaceDiagram(event.currentTarget)}>Replace diagram</button>
      </>}
      {notice && <p role="status" className="text-xs text-text-secondary">{notice}</p>}
    </DialogContent>
  </Dialog>;
}
