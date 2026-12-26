import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../ui/dialog';
import { MAX_TRANSFER_BYTES, readWorkflowTransfer, writeWorkflowTransfer } from './workflowTransfer';
import type { WorkflowGraph } from './workflowDraft';

const button = 'rounded-lg border border-border-subtle px-3 py-2 text-xs font-semibold text-text-secondary hover:bg-bg-tertiary disabled:opacity-50';
const field = 'w-full rounded-lg border border-border-subtle bg-bg-primary p-3 text-xs font-mono text-text-primary';

export function WorkflowTransferDialog({ graph, onImport, onClose, returnFocus }: {
  graph: WorkflowGraph;
  onImport: (graph: WorkflowGraph) => void;
  onClose: () => void;
  returnFocus: () => void;
}) {
  const [mode, setMode] = useState<'export' | 'import'>('export');
  const [raw, setRaw] = useState('');
  const [reading, setReading] = useState(false);
  const [notice, setNotice] = useState('');
  const fileRead = useRef(0);
  const exportField = useRef<HTMLTextAreaElement>(null);
  const payload = useMemo(() => writeWorkflowTransfer(graph), [graph]);
  const preview = useMemo(() => raw ? readWorkflowTransfer(raw) : null, [raw]);
  useEffect(() => () => { fileRead.current += 1; }, []);

  const switchMode = (next: typeof mode) => {
    fileRead.current += 1;
    setReading(false);
    setNotice('');
    setMode(next);
  };
  const changeText = (value: string) => {
    fileRead.current += 1;
    setReading(false);
    setNotice('');
    setRaw(value);
  };
  const chooseFile = async (file: File | undefined) => {
    const request = ++fileRead.current;
    setRaw('');
    setNotice('');
    setReading(false);
    if (!file) return;
    if (file.size > MAX_TRANSFER_BYTES) {
      setNotice('Workflow JSON must be at most 256 KiB.');
      return;
    }
    setReading(true);
    try {
      const bytes = await file.arrayBuffer();
      if (fileRead.current !== request) return;
      // Do not silently repair corrupt bytes or import a replacement character.
      const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      setRaw(text);
    } catch {
      if (fileRead.current === request) setNotice('Could not read this UTF-8 workflow JSON file.');
    } finally {
      if (fileRead.current === request) setReading(false);
    }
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

  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent className="max-h-[90vh] w-full max-w-2xl overflow-auto rounded-2xl border-border-subtle bg-bg-secondary text-text-primary p-6"
      onCloseAutoFocus={event => { event.preventDefault(); returnFocus(); }}>
      <DialogTitle className="text-lg font-bold">Transfer diagram</DialogTitle>
      <DialogDescription className="text-text-secondary">
        Import or export local workflow JSON (version 1, or version 2 for named Sub-Workflow snapshots). Only the diagram, its labels, configured filter/condition literals and named snapshots are included, not run text, results, permissions, model settings or execution history.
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
          <input className={field + ' mt-1'} type="file" accept=".json,application/json" onChange={event => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            void chooseFile(file);
          }}/>
        </label>
        <label className="text-xs font-semibold">JSON to import
          <textarea className={field + ' mt-1 h-48'} value={raw} maxLength={MAX_TRANSFER_BYTES + 1}
            onChange={event => changeText(event.target.value)} placeholder="Paste workflow JSON" spellCheck={false}/>
        </label>
        {reading ? <p role="status" className="text-xs text-text-secondary">Reading selected file…</p> :
          preview && 'graph' in preview ? <p role="status" className="text-xs text-text-secondary">Valid diagram: {preview.graph.nodes.length} nodes, {preview.graph.edges.length} connections. Imported steps still need validation and approval to run.</p> :
          preview && 'message' in preview ? <p role="alert" className="text-xs text-text-secondary">{preview.message}</p> : null}
        <button className="justify-self-end rounded-lg bg-accent-teal px-3 py-2 text-xs font-semibold text-white disabled:opacity-50"
          disabled={reading || !preview?.ok} onClick={() => { if (preview?.ok) onImport(preview.graph); }}>Replace diagram</button>
      </>}
      {notice && <p role="status" className="text-xs text-text-secondary">{notice}</p>}
    </DialogContent>
  </Dialog>;
}
