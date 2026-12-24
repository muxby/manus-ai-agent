import { useEffect, useId, useState, type FormEvent } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../ui/dialog';
import { decodeDraft, serializeDraft, type WorkflowGraph } from './workflowDraft';
import { inspectPresetChain, preparePresetInsertion, presetInsertionAnchors } from './workflowPresetInsertion';
import {
  WORKFLOW_PRESETS_KEY, MAX_WORKFLOW_PRESETS, MAX_PRESET_NAME,
  loadPresetInventory, saveWorkflowPreset, openWorkflowPreset, removeWorkflowPreset, type PresetInventory,
} from './workflowPresets';

type View = {inventory:PresetInventory;storageError:''}|{inventory:null;storageError:string};
const secondary='rounded-lg border border-border-subtle bg-bg-primary px-3 py-2 text-xs font-semibold text-text-primary hover:bg-bg-tertiary disabled:opacity-50';
const primary='rounded-lg bg-accent-teal px-3 py-2 text-xs font-semibold text-white disabled:opacity-50';
const field='w-full rounded-lg border border-border-subtle bg-bg-primary p-2 text-sm text-text-primary';
const message=(error:unknown)=>error instanceof Error && !(error instanceof DOMException)?error.message:'Local preset storage is unavailable. Existing storage was not changed.';

function read():View{
  try{return {inventory:loadPresetInventory(window.localStorage),storageError:''};}
  catch(error){return {inventory:null,storageError:message(error)};}
}

export function WorkflowPresetsDialog({graph,onLoad,onInsert,onClose,returnFocus}:{
  graph:WorkflowGraph;onLoad:(graph:WorkflowGraph)=>void;onInsert:(graph:WorkflowGraph,observedDiagram:string)=>string|null;
  onClose:()=>void;returnFocus:()=>void;
}){
  const [view,setView]=useState(read);
  const [name,setName]=useState('');
  const [selected,setSelected]=useState('');
  const [anchor,setAnchor]=useState<{id:string;diagram:string}|null>(null);
  const [notice,setNotice]=useState('');
  const [error,setError]=useState('');
  const nameId=useId(),selectId=useId(),anchorFieldId=useId();
  const entries=view.inventory?.entries??[];
  const choice=entries.find(entry=>entry.name===selected);
  const preview=choice?decodeDraft(choice.diagram):undefined;
  const source=preview&&'graph' in preview?preview.graph:undefined;
  const chain=source?inspectPresetChain(source):undefined;
  const observedDiagram=serializeDraft(graph);
  const anchorId=anchor?.diagram===observedDiagram?anchor.id:'';
  const anchorChoices=presetInsertionAnchors(graph);
  const insertion=source&&chain?.ok&&anchorId?preparePresetInsertion(graph,source,anchorId,observedDiagram):undefined;
  useEffect(()=>{
    setAnchor(previous=>previous?.diagram===observedDiagram?previous:null);
  },[observedDiagram]);
  useEffect(()=>{
    const changed=(event:StorageEvent)=>{
      if(event.key!==WORKFLOW_PRESETS_KEY&&event.key!==null)return;
      setView(read());setSelected('');setAnchor(null);setError('');setNotice('Saved presets changed. Choose the item again.');
    };
    window.addEventListener('storage',changed);
    return()=>window.removeEventListener('storage',changed);
  },[]);

  function refresh(){
    setView(read());setSelected('');setAnchor(null);setError('');setNotice('');
  }
  function failed(problem:unknown){
    setView(read());setSelected('');setAnchor(null);setError(message(problem));setNotice('');
  }
  function save(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(!view.inventory)return;
    try{
      const inventory=saveWorkflowPreset(window.localStorage,view.inventory,name,graph);
      setView({inventory,storageError:''});setName('');setSelected('');setAnchor(null);setError('');
      setNotice('Preset copy saved on this device. The open diagram and saved draft are unchanged.');
    }catch(problem){failed(problem);}
  }
  function load(){
    if(!view.inventory||!choice)return;
    try{
      const loaded=openWorkflowPreset(window.localStorage,view.inventory,choice.name);
      onLoad(loaded);
    }catch(problem){failed(problem);}
  }
  function insert(){
    if(!view.inventory||!choice||!anchor||anchor.diagram!==observedDiagram)return;
    try{
      // Resolve the selected inert preset freshly after the actual click.
      const source=openWorkflowPreset(window.localStorage,view.inventory,choice.name);
      const plan=preparePresetInsertion(graph,source,anchor.id,anchor.diagram);
      if('message' in plan){setError(plan.message);return;}
      const rejected=onInsert(plan.graph,anchor.diagram);
      if(rejected){setError(rejected);setAnchor(null);}
    }catch(problem){failed(problem);}
  }
  function remove(){
    if(!view.inventory||!choice||!window.confirm('Remove the selected saved preset? The open diagram and current saved draft are unchanged.'))return;
    try{
      const inventory=removeWorkflowPreset(window.localStorage,view.inventory,choice.name);
      setView({inventory,storageError:''});setSelected('');setAnchor(null);setError('');
      setNotice('Selected preset removed. The open diagram and saved draft are unchanged.');
    }catch(problem){failed(problem);}
  }

  return <Dialog open onOpenChange={open=>{if(!open)onClose();}}>
    <DialogContent className="max-h-[90vh] w-full max-w-lg overflow-auto border-border-subtle bg-bg-secondary text-text-primary"
      onCloseAutoFocus={event=>{event.preventDefault();returnFocus();}}>
      <DialogTitle className="text-lg font-bold">Workflow presets</DialogTitle>
      <DialogDescription className="text-text-secondary">Keep up to {MAX_WORKFLOW_PRESETS} named local diagram copies (512 KiB total). A preset is an inert diagram, not a scheduled or automatic workflow.</DialogDescription>
      <section className="space-y-2 rounded-lg border border-border-subtle p-3 text-xs text-text-secondary"
        aria-label="Save diagram copy">
        <h3 className="font-semibold text-text-primary">Save the open diagram as a new preset</h3>
        <p>Configured filter/condition literals are included; do not store secrets in diagrams. Run text, results and approvals are never saved here. This does not replace the current saved draft.</p>
        <form className="space-y-2" onSubmit={save}>
          <label htmlFor={nameId} className="block font-semibold text-text-primary">Preset name</label>
          <input id={nameId} className={field} value={name} onChange={event=>setName(event.target.value)}
            disabled={!view.inventory||entries.length>=MAX_WORKFLOW_PRESETS}
            maxLength={MAX_PRESET_NAME} autoComplete="off" required placeholder="e.g. Clean a list" />
          <button type="submit" className={primary} disabled={!view.inventory||!name.trim()||entries.length>=MAX_WORKFLOW_PRESETS}>Save new preset</button>
        </form>
      </section>
      <section className="space-y-2 rounded-lg border border-border-subtle p-3 text-xs text-text-secondary"
        aria-label="Saved preset library">
        <h3 className="font-semibold text-text-primary">Saved presets ({entries.length}/{MAX_WORKFLOW_PRESETS})</h3>
        {!entries.length&&!view.storageError&&<p>No presets saved on this device.</p>}
        <label htmlFor={selectId} className="block font-semibold text-text-primary">Saved preset</label>
        <select id={selectId} className={field} value={selected} disabled={!view.inventory||!entries.length}
          onChange={event=>{setSelected(event.target.value);setAnchor(null);setError('');setNotice('');}}>
          <option value="">Choose a preset</option>
          {entries.map(entry=><option key={entry.name} value={entry.name}>{entry.name}</option>)}
        </select>
        {preview&&'graph' in preview&&<p>{preview.graph.nodes.length} node{preview.graph.nodes.length===1?'':'s'} · {preview.graph.edges.length} connection{preview.graph.edges.length===1?'':'s'}. Loading replaces the open diagram as one undoable edit, clears run text/results, and never saves or runs it automatically.</p>}
        <div className="flex flex-wrap gap-2">
          <button type="button" className={primary} disabled={!choice||!view.inventory} onClick={load}>Load preset into editor</button>
          <button type="button" className={secondary} disabled={!choice||!view.inventory} onClick={remove}>Remove selected preset</button>
        </div>
        {choice&&<div className="space-y-2 rounded-lg border border-border-subtle bg-bg-primary p-3">
          <h4 className="font-semibold text-text-primary">Insert a linear preset as visible steps</h4>
          <p>Copy its steps onto an ordinary text output of the open diagram. This is not a linked or automatic subworkflow: later preset edits do not affect the copied steps. Insert is one undoable diagram edit, never Save or Run. Run text and past results are cleared; each operation still needs fresh approval.</p>
          <label htmlFor={anchorFieldId} className="block font-semibold text-text-primary">Insert after text output</label>
          <select id={anchorFieldId} className={field} value={anchorId} disabled={!chain?.ok||!anchorChoices.length||!view.inventory}
            onChange={event=>{setAnchor({id:event.target.value,diagram:observedDiagram});setError('');setNotice('');}}>
            <option value="">Choose an output step</option>
            {anchorChoices.map(item=><option key={item.id} value={item.id}>{item.label}</option>)}
          </select>
          <p role="status" className="break-words">
            {chain&&'message' in chain?chain.message:insertion&&'message' in insertion?insertion.message:
              insertion&&'graph' in insertion?`Ready to insert ${insertion.insertedSteps} visible step(s) and ${insertion.insertedOperations} planned operation(s). The combined diagram passes manual preflight.`:
              chain?.ok?'Choose an existing text output step.':'Select a valid linear preset.'}
          </p>
          <button type="button" className={primary} disabled={!insertion?.ok||!view.inventory} onClick={insert}>Insert preset steps</button>
        </div>}
      </section>
      {(view.storageError||error)&&<p role="alert" className="text-xs text-red-400">{view.storageError||error}</p>}
      {view.storageError&&<button type="button" className={secondary} onClick={refresh}>Reload saved presets</button>}
      {notice&&<p role="status" className="text-xs text-text-secondary">{notice}</p>}
      <button type="button" className={secondary+' self-end'} onClick={onClose}>Close presets</button>
    </DialogContent>
  </Dialog>;
}
