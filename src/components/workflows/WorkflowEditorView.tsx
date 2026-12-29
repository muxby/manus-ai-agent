import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  Panel,
  ReactFlowProvider,
  useReactFlow,
  type Connection,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';

import { nodeTypes } from './CustomNodes';
import { WorkflowTransferDialog } from './WorkflowTransferDialog';
import { WorkflowPresetsDialog } from './WorkflowPresetsDialog';
import { WorkflowRunPreflight } from './WorkflowRunPreflight';
import { ParallelPairConfigurator } from './ParallelPairConfigurator';
import { hasParallelPair,readParallelPair,validParallelInput,parallelConsentPreview,PARALLEL_INPUT_PROBLEM,type ParallelPair } from './workflowParallelPair';
import { createParallelWorkflowLifetime } from './parallelWorkflowOwner';
import { createLineIterationLifetime } from './lineIterationOwner';
import { hasLineIteration,planLineIterationInput,LINE_ITERATION_INPUT_PROBLEM } from './workflowLineIteration';
import { parallelWorkerAvailabilityProblem } from './parallelTextWorkers';
import { WorkflowFinalTextResult } from './WorkflowFinalTextResult';
import { WorkflowFileInput } from './WorkflowFileInput';
import { workflowFileInputProblem,type WorkflowFileInputLease } from './workflowFileInputText';
import { createWorkflowResultReuseOwner,workflowResultReuseProblem,type WorkflowResultReuseOwner } from './workflowResultReuse';
import {captureWorkflowBranchText,branchDraftActionLabel,branchDraftReviewLabel,branchDraftControlExposed,workflowBranchOwnerRecord,type WorkflowBranchTextReceipt} from './workflowBranchComposerDraft';
import { prepareWorkflowComposerDraft,commitWorkflowComposerDraft,discardWorkflowComposerDraft,workflowResultDraftProblem,staleWorkflowDraft,type WorkflowComposerReview,type WorkflowComposerSource } from './workflowResultComposerDraft';
import { clearStalePointerError, type WorkflowEditorError } from './workflowEditorStatus';
import { workflowPasteExceedsLimit } from './workflowPasteGuard';
import { revealWorkflowInput,workflowControlVisibleHit } from './workflowInputNavigation';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../ui/dialog';
import { MessageSquare, Terminal, GitBranch, Repeat, SplitSquareHorizontal, Workflow, Play, Square, Save, Settings2, Undo2, Redo2, AlignLeft, Link2, ListFilter, ListChecks, Plus, Filter, Eye } from 'lucide-react';
import { useAgentStore } from '../../store/useAgentStore';

import {
  createHistory, isWorkflowNodeKind, sampleGraph, loadStoredDraft, saveStoredDraft, clearUnreadableDraft, newWorkflowNodeData,
  sameDraftObservation, WORKFLOW_DRAFT_KEY,
  serializeDraft, workflowReducer, MAX_DRAFT_NODES, MAX_DRAFT_EDGES, MAX_DRAFT_POSITION, validDraftPosition,
  nextWorkflowNodePosition, prepareManualConnection, prepareManualRemoval,
} from './workflowDraft';
import type { LoadedWorkflowDraft, WorkflowGraph, ManualRemovalItem } from './workflowDraft';
import { MAX_WORKFLOW_INPUT, MAX_WORKFLOW_STEPS, startTextWorkflow, validateTextWorkflow, previewTextWorkflow } from './textWorkflow';
import { MAX_WORKFLOW_LITERAL, validWorkflowLiteral } from '../../lib/workflowLiteral';
import { MIN_WORKFLOW_COPIES, MAX_WORKFLOW_COPIES, validWorkflowCopies } from '../../lib/workflowRepeat';

type WorkflowRun = ReturnType<typeof startTextWorkflow>;
type WorkflowOutcome = Awaited<WorkflowRun['outcome']>;
type CompletedWorkflowRun = Readonly<{diagram:string;submittedText:string;outcome:WorkflowOutcome;reuseOwner:WorkflowResultReuseOwner|null;navigationOwner:WorkflowResultReuseOwner|null;branchGeneration:number}>;
type BranchActionSource=Readonly<{
  record:CompletedWorkflowRun;outcome:WorkflowOutcome;diagram:string;input:string;generation:number;owner:WorkflowResultReuseOwner;ownerRecord:object;
  source:WorkflowBranchTextReceipt;editor:HTMLDivElement;dock:HTMLElement;region:HTMLElement;card:HTMLElement;
  trigger:HTMLButtonElement;field:HTMLTextAreaElement;
}>;
type BranchCommittedSource=Readonly<{record:CompletedWorkflowRun|null;outcome:WorkflowOutcome|null;diagram:string;input:string}>;
type ComposerHandoff=Readonly<{source:WorkflowComposerSource;review:WorkflowComposerReview;controller:AbortController}>;
type ResultReuseReview = Readonly<{record:CompletedWorkflowRun;diagram:string;input:string;output:string;inputPreview:string;outputPreview:string;owner:WorkflowResultReuseOwner;handoff?:ComposerHandoff;branch?:BranchActionSource}>;
function discardResultHandoff(review:ResultReuseReview|null){
  if(review?.handoff){discardWorkflowComposerDraft(review.handoff.review);review.handoff.controller.abort();}
}

function loadDraft(): LoadedWorkflowDraft {
  try { return loadStoredDraft(window.localStorage); }
  catch { return { graph: sampleGraph, saved: null, error: 'Local storage is unavailable. Showing the sample diagram.', rejected: false, observation: { kind: 'unavailable' } }; }
}

const Sidebar = ({ disabled, full, onAdd }: {
  disabled: boolean; full: boolean; onAdd: (type: string) => void;
}) => {
  const onDragStart = (event: React.DragEvent, nodeType: string) => {
    if (disabled || full) { event.preventDefault(); return; }
    event.dataTransfer.setData('application/reactflow', nodeType);
    event.dataTransfer.effectAllowed = 'move';
  };

  const steps = [
    { type: 'UserMessage', label: 'Text input', icon: MessageSquare, color: 'text-blue-500' },
    { type: 'NormalizeWhitespace', label: 'Normalize whitespace', icon: AlignLeft, color: 'text-accent-teal' },
    { type: 'TrimNonblankLines', label: 'Trim nonblank lines', icon: ListFilter, color: 'text-accent-teal' },
    { type: 'DeduplicateLines', label: 'Remove duplicate lines', icon: ListChecks, color: 'text-pink-500' },
    { type: 'ReviewText', label: 'Review text (checkpoint)', icon: Eye, color: 'text-accent-teal' },
    { type: 'SplitFirstLine', label: 'Split first line', icon: GitBranch, color: 'text-accent-teal' },
    { type: 'FilterLines', label: 'Keep matching lines', icon: Filter, color: 'text-accent-teal' },
    { type: 'CreateSlug', label: 'Create slug', icon: Link2, color: 'text-pink-500' },
    { type: 'JoinText', label: 'Join text', icon: Link2, color: 'text-accent-teal' },
    { type: 'ToolCall', label: 'Word count', icon: Terminal, color: 'text-purple-500' },
    { type: 'Condition', label: 'If text contains', icon: GitBranch, color: 'text-amber-500' },
    { type: 'Loop', label: 'Repeat text (fixed count)', icon: Repeat, color: 'text-accent-teal' },
    { type: 'ForEachLine', label: 'For each nonblank line', icon: Repeat, color: 'text-accent-teal' },
    { type: 'Parallel', label: 'Parallel Form', icon: SplitSquareHorizontal, color: 'text-pink-500', configurablePair: true },
    { type: 'SubWorkflow', label: 'Sub-Workflow', icon: Workflow, color: 'text-slate-500' },
  ];

  return (
    <aside aria-label="Step Library" className="w-64 shrink-0 overflow-y-auto bg-bg-secondary border-r border-border-subtle p-4 flex flex-col gap-4">
       <div className="font-bold text-sm tracking-tight border-b border-border-subtle pb-2">Step Library</div>
       <p className="text-[10px] text-text-tertiary">Drag a step, or use its Add button. Connect or remove steps without dragging in the Manual workflow panel.</p>
       <div className="flex flex-col gap-2">
         {steps.map(s => (
           <div
             key={s.type}
             className="flex items-center gap-2 p-2 bg-bg-primary border border-border-subtle rounded-lg cursor-grab hover:border-accent-purple/50 transition-colors"
             onDragStart={(e) => onDragStart(e, s.type)}
             draggable={!disabled && !full}
             aria-disabled={disabled || full}
           >
              <s.icon size={16} className={s.color} />
              <span className="text-xs font-semibold">{s.label}</span>
              {s.configurablePair && <span className="text-[9px] text-text-tertiary">Configure pair</span>}
              <button type="button" aria-label={`Add ${s.label}`} title={`Add ${s.label}`} draggable={false}
                disabled={disabled || full} onClick={() => onAdd(s.type)}
                className="ml-auto shrink-0 rounded border border-border-subtle p-1 text-text-primary hover:bg-bg-tertiary focus-visible:outline-2 focus-visible:outline-accent-purple disabled:opacity-50">
                <Plus size={14} aria-hidden="true" />
              </button>
           </div>
         ))}
       </div>
    </aside>
  );
};

const nodeLabels: Record<string, string> = {
  UserMessage: 'Text input', ToolCall: 'Word count', NormalizeWhitespace: 'Normalize whitespace',
  CreateSlug: 'Create slug', JoinText: 'Join text', TrimNonblankLines: 'Trim nonblank lines',
  DeduplicateLines: 'Remove duplicate lines', ReviewText: 'Review text (checkpoint)', SplitFirstLine: 'Split first line', FilterLines: 'Keep matching lines', Condition: 'If text contains', Loop: 'Repeat text (fixed count)',
  ForEachLine: 'For each nonblank line', Parallel: 'Parallel Form', SubWorkflow: 'Sub-Workflow',
};

function labelledSteps(graph: WorkflowGraph) {
  return graph.nodes.map((node, index) => ({
    id: node.id, type: node.type,
    label: `${index + 1}. ${nodeLabels[node.type] ?? node.type} (x ${Math.round(node.position.x)}, y ${Math.round(node.position.y)})`,
  }));
}

function ConnectionDialog({ graph, onConnect, onClose, returnFocus }: {
  graph: WorkflowGraph; onConnect: (connection: Connection) => string | null;
  onClose: () => void; returnFocus: () => void;
}) {
  const sourceId = useId();
  const sourcePortId = useId();
  const targetId = useId();
  const portId = useId();
  const [source, setSource] = useState('');
  const [sourcePort, setSourcePort] = useState('');
  const [target, setTarget] = useState('');
  const [port, setPort] = useState('');
  const [error, setError] = useState('');
  const joining = graph.nodes.find(node => node.id === target)?.type === 'JoinText';
  const sourceKind = graph.nodes.find(node => node.id === source)?.type;
  const branching = sourceKind === 'Condition' || sourceKind === 'SplitFirstLine';
  const split = sourceKind === 'SplitFirstLine';
  const choice = prepareManualConnection(graph, source, target, joining ? port || null : null, branching ? sourcePort || null : null);
  const choices = labelledSteps(graph);
  const field = 'w-full rounded-lg border border-border-subtle bg-bg-primary p-2 text-sm text-text-primary';
  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent className="max-h-[90vh] w-full max-w-md overflow-auto border-border-subtle bg-bg-secondary text-text-primary"
      onCloseAutoFocus={event => { event.preventDefault(); returnFocus(); }}>
      <DialogTitle className="text-lg font-bold">Connect steps</DialogTitle>
      <DialogDescription className="text-text-secondary">Choose an output and an input. This only edits the diagram; it does not save or run it.</DialogDescription>
      <form className="flex flex-col gap-3" onSubmit={event => {
        event.preventDefault();
        if (!choice.connection) return;
        const problem = onConnect(choice.connection);
        if (problem) setError(problem);
      }}>
        <div className="flex flex-col gap-1">
          <label htmlFor={sourceId} className="text-xs font-semibold">From step</label>
          <select id={sourceId} className={field} value={source} onChange={event => { setSource(event.target.value); setSourcePort(''); setError(''); }}>
            <option value="">Choose output</option>
            {choices.filter(node => node.type !== 'ToolCall'&&node.type!=='ForEachLine').map(node =>
              <option key={node.id} value={node.id}>{node.label}</option>)}
          </select>
        </div>
        {branching && <div className="flex flex-col gap-1">
          <label htmlFor={sourcePortId} className="text-xs font-semibold">{split ? 'Split output' : 'Condition output'}</label>
          <select id={sourcePortId} className={field} value={sourcePort} onChange={event => { setSourcePort(event.target.value); setError(''); }}>
            <option value="">Choose output port</option>
            {split ? <><option value="first-line">First line</option><option value="rest">Rest</option></>
              : <><option value="match">Match</option><option value="otherwise">Otherwise</option></>}
          </select>
        </div>}
        <div className="flex flex-col gap-1">
          <label htmlFor={targetId} className="text-xs font-semibold">To step</label>
          <select id={targetId} className={field} value={target} onChange={event => { setTarget(event.target.value); setPort(''); setError(''); }}>
            <option value="">Choose input</option>
            {choices.filter(node => node.type !== 'UserMessage').map(node =>
              <option key={node.id} value={node.id}>{node.label}</option>)}
          </select>
        </div>
        {joining && <div className="flex flex-col gap-1">
          <label htmlFor={portId} className="text-xs font-semibold">Join input</label>
          <select id={portId} className={field} value={port} onChange={event => { setPort(event.target.value); setError(''); }}>
            <option value="">Choose port</option>
            <option value="first">First</option>
            <option value="second">Second</option>
          </select>
        </div>}
        <p role="status" className="text-xs text-text-secondary">{error || choice.message || 'Ready to add this connection.'}</p>
        <button type="submit" disabled={!choice.connection}
          className="self-end rounded-lg bg-accent-teal px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">Add connection</button>
      </form>
    </DialogContent>
  </Dialog>;
}

function RemovalControl({ graph, diagram, disabled, onRemove }: {
  graph: WorkflowGraph; diagram: string; disabled: boolean;
  onRemove: (item: ManualRemovalItem, observedDiagram: string) => string | null;
}) {
  const selectId = useId();
  const descriptionId = useId();
  const summary = useRef<HTMLElement>(null);
  const [selection, setSelection] = useState<{ key: string; diagram: string } | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    // Never reuse a selection after importing, reloading, editing or undoing
    // the graph, or after a run/modal has owned the editor.
    setSelection(previous => !disabled && previous?.diagram === diagram ? previous : null);
    setError('');
  }, [diagram, disabled]);

  const steps = labelledSteps(graph);
  const stepLabel = new Map(steps.map(step => [step.id, step.label]));
  const sourcePort = (handle?: string | null) => handle === 'match' ? ' (Match output)'
    : handle === 'otherwise' ? ' (Otherwise output)' : handle === 'first-line' ? ' (First line output)'
    : handle === 'rest' ? ' (Rest output)' : handle ? ` (output ${handle})` : '';
  const targetPort = (handle?: string | null) => handle === 'first' ? ' (First input)'
    : handle === 'second' ? ' (Second input)' : handle ? ` (input ${handle})` : '';
  const nodeChoices = steps.map(step => ({
    key: 'node:' + step.id, label: step.label, item: { kind: 'node', id: step.id } as const,
  }));
  const edgeChoices = graph.edges.map((edge, index) => ({
    key: 'edge:' + edge.id, item: { kind: 'edge', id: edge.id } as const,
    label: `${index + 1}. ${stepLabel.get(edge.source) ?? 'Unknown step'}${sourcePort(edge.sourceHandle)} → ${stepLabel.get(edge.target) ?? 'Unknown step'}${targetPort(edge.targetHandle)}`,
  }));
  const key = !disabled && selection?.diagram === diagram ? selection.key : '';
  const selected = [...nodeChoices, ...edgeChoices].find(choice => choice.key === key);
  const preview = selected && prepareManualRemoval(graph, selected.item);
  const notice = selected && preview?.action
    ? selected.item.kind === 'node'
      ? `Remove this step and ${preview.incidentEdges} connected arrow${preview.incidentEdges === 1 ? '' : 's'}. You can undo this edit.`
      : 'Remove only this connection. You can undo this edit.'
    : preview?.message || 'Choose a step or connection. Removing edits only the open diagram; Save and Run are separate.';
  return <details className="rounded border border-border-subtle p-2 text-[10px]">
    <summary ref={summary} className="cursor-pointer font-semibold text-text-primary">Remove steps or connections</summary>
    <label htmlFor={selectId} className="mt-2 block font-semibold">Item to remove</label>
    <select id={selectId} aria-describedby={descriptionId} value={key}
      className="nodrag nowheel mt-1 w-full rounded border border-border-subtle bg-bg-primary p-1 text-xs"
      disabled={disabled || (!nodeChoices.length && !edgeChoices.length)}
      onChange={event => { setSelection({ key: event.target.value, diagram }); setError(''); }}>
      <option value="">Choose an item</option>
      <optgroup label="Steps">
        {nodeChoices.map(choice => <option key={choice.key} value={choice.key}>{choice.label}</option>)}
      </optgroup>
      <optgroup label="Connections">
        {edgeChoices.map(choice => <option key={choice.key} value={choice.key}>{choice.label}</option>)}
      </optgroup>
    </select>
    <p id={descriptionId} role="status" className="mt-1 break-words text-text-secondary">{error || notice}</p>
    <button type="button" disabled={disabled || !preview?.action || !selected}
      className="mt-2 w-full rounded border border-border-subtle bg-bg-primary px-2 py-1 text-xs font-semibold text-text-primary hover:bg-bg-tertiary disabled:opacity-50"
      onClick={() => {
        if (disabled || !selected || !preview?.action || !selection || selection.diagram !== diagram) return;
        const problem = onRemove(selected.item, selection.diagram);
        if (problem) { setError(problem); return; }
        setSelection(null);
        setError('');
        summary.current?.focus({preventScroll:true});
      }}>Remove selected item</button>
  </details>;
}

const Editor = () => {
  const [loaded] = useState(loadDraft);
  const [{ present, past, future }, dispatchDiagram] = useReducer(workflowReducer, loaded.graph, createHistory);
  // Branch-draft receipts must not come back after an edit/undo within one
  // React batch. This epoch changes only the new branch bridge, not graph
  // history, ordinary runs or the existing single-final reuse paths.
  const branchGeneration=useRef(0);
  const dispatch=useCallback((action:Parameters<typeof workflowReducer>[1])=>{
    const mutation=action.type==='nodes'
      ? action.changes.some(change=>change.type!=='select'&&change.type!=='dimensions'&&change.type!=='remove')
      : action.type==='edges'?action.changes.some(change=>change.type!=='select'&&change.type!=='remove'):true;
    if(mutation)++branchGeneration.current;
    dispatchDiagram(action);
  },[dispatchDiagram]);
  const [observedDraft, setObservedDraft] = useState(loaded.observation);
  const [editorError, setEditorError] = useState<WorkflowEditorError>(() => ({ message: loaded.error }));
  const setError = useCallback((message: string) => setEditorError({ message }), []);
  const [draftConflict, setDraftConflict] = useState(false);
  const saved = observedDraft.kind === 'valid' ? observedDraft.canonical : null;
  const rejectedDraft = observedDraft.kind === 'unreadable';
  const incompatibleDraft = observedDraft.kind === 'incompatible';
  const [textInput, setEditorTextInput] = useState('');
  const setTextInput=useCallback((text:string)=>{
    ++branchGeneration.current;setEditorTextInput(text);
  },[]);
  const [pasteBlocked, setPasteBlocked] = useState(false);
  const pasteBlockedRef = useRef(false);
  const workflowInput = useRef<HTMLTextAreaElement>(null);
  const editorRootRef=useRef<HTMLDivElement>(null);
  const resultDockRef=useRef<HTMLElement>(null),resultJumpButton=useRef<HTMLButtonElement>(null);
  const resultReturnButton=useRef<HTMLButtonElement>(null);
  const [inputReturnNotice,setInputReturnNotice]=useState('');
  const setPasteGuard = (blocked: boolean) => {
    pasteBlockedRef.current = blocked;
    setPasteBlocked(blocked);
  };
  const [running, setRunning] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false);
  const [connectOpen, setConnectOpen] = useState(false);
  const [presetOpen, setPresetOpen] = useState(false);
  const [reuseReview,setReuseReview]=useState<ResultReuseReview|null>(null);
  const reuseReviewRef=useRef<ResultReuseReview|null>(null);
  const reuseOwnerRef=useRef<WorkflowResultReuseOwner|null>(null);
  const reuseButton=useRef<HTMLButtonElement>(null);
  const composerDraftButton=useRef<HTMLButtonElement>(null);
  const branchButtons=useRef(new Map<number,HTMLButtonElement>());
  const branchLive=useRef<BranchCommittedSource|null>(null);
  const branchActivation=useRef<{event:React.MouseEvent<HTMLButtonElement>['nativeEvent'];source:BranchActionSource}|null>(null);
  const branchFocus=useRef<BranchActionSource|null>(null);
  const branchReviewLabel=useRef<HTMLParagraphElement>(null);
  const [draftNotice,setDraftNotice]=useState('');
  const reuseConfirmButton=useRef<HTMLButtonElement>(null);
  const reuseCurrentPreview=useRef<HTMLTextAreaElement>(null);
  const reuseNextPreview=useRef<HTMLTextAreaElement>(null);
  const reuseFocus=useRef<'trigger'|'draft-trigger'|'input'|'branch-trigger'|null>(null);
  const [,refreshReuseOwner]=useState(0);
  const modalOpen = transferOpen || connectOpen || presetOpen || reuseReview!==null;
  const modalBusy=()=>modalOpen||reuseReviewRef.current!==null;
  const [removalGeneration, setRemovalGeneration] = useState(0);
  const transferButton = useRef<HTMLButtonElement>(null);
  const connectButton = useRef<HTMLButtonElement>(null);
  const presetButton = useRef<HTMLButtonElement>(null);
  const [fitAfterLayoutChange, setFitAfterLayoutChange] = useState(false);
  const [progress, setProgress] = useState<{ step: number; total: number; label: string; conditional?: boolean; expanded?: boolean } | null>(null);
  const [lastRun, setLastRun] = useState<CompletedWorkflowRun|null>(null);
  const activeRun = useRef<WorkflowRun | null>(null);
  const parallelLifetime=useRef<ReturnType<typeof createParallelWorkflowLifetime>|null>(null);
  const stopRequested = useRef<WorkflowRun | null>(null);
  useEffect(() => () => {
    discardResultHandoff(reuseReviewRef.current);
    reuseReviewRef.current=null;
    reuseFocus.current=null;branchActivation.current=null;branchFocus.current=null;branchLive.current=null;
    reuseOwnerRef.current?.dispose();reuseOwnerRef.current=null;
    parallelLifetime.current?.dispose();
    parallelLifetime.current=null;
    activeRun.current?.stop();
    activeRun.current = null;
    stopRequested.current = null;
  }, []);
  useLayoutEffect(()=>{
    // The normal result owner already observes session/view ABA. For the
    // new branch bridge, also retire a delivered replacement of the exact
    // same-ID session record, without changing single-result/navigation flow.
    const off=useAgentStore.subscribe((next,previous)=>{
      const n=workflowBranchOwnerRecord(next),p=workflowBranchOwnerRecord(previous);
      if(n&&n===p)return;
      if(!n&&!p&&next.view!=='workflows'&&previous.view!=='workflows')return;
      ++branchGeneration.current;branchActivation.current=null;branchFocus.current=null;
      const review=reuseReviewRef.current;
      if(review?.branch){
        reuseReviewRef.current=null;reuseFocus.current=null;discardResultHandoff(review);setReuseReview(null);setDraftNotice('');
      }
      if(branchLive.current?.outcome?.status==='branches')refreshReuseOwner(value=>value+1);
    });
    return off;
  },[]);
  useEffect(() => {
    // Another tab may write this key while an open editor owns unsaved work.
    // Warn only; never reload its diagram or erase current edits automatically.
    const checkStoredDraft = (event: StorageEvent) => {
      if (event.key !== WORKFLOW_DRAFT_KEY && event.key !== null) return;
      const latest = loadDraft().observation;
      if (latest.kind !== 'unavailable' && !sameDraftObservation(observedDraft, latest)) setDraftConflict(true);
    };
    window.addEventListener('storage', checkStoredDraft);
    return () => window.removeEventListener('storage', checkStoredDraft);
  }, [observedDraft]);
  const setView = useAgentStore(state => state.setView);
  const { screenToFlowPosition, fitView } = useReactFlow<WorkflowGraph['nodes'][number], WorkflowGraph['edges'][number]>();
  useEffect(() => {
    if (!fitAfterLayoutChange) return;
    const frame = requestAnimationFrame(() => {
      void fitView();
      setFitAfterLayoutChange(false);
    });
    return () => cancelAnimationFrame(frame);
  }, [fitAfterLayoutChange, present, fitView]);
  const serialized = useMemo(() => serializeDraft(present), [present]);
  // Canonical geometry/wiring changes retire a pointer rejection permanently;
  // undo/redo must not bring it back. Selection-only changes serialize alike.
  useLayoutEffect(() => {
    setEditorError(previous => clearStalePointerError(previous, serialized));
  }, [serialized]);
  // Editing a diagram invalidates previous output permanently. Undoing the
  // edit restores the diagram, not an old run result.
  useEffect(() => {
    setLastRun(previous => previous && previous.diagram !== serialized ? null : previous);
  }, [serialized]);
  useLayoutEffect(()=>{
    if(!activeRun.current&&reuseOwnerRef.current&&lastRun?.navigationOwner!==reuseOwnerRef.current){
      reuseOwnerRef.current.dispose();reuseOwnerRef.current=null;
    }
  },[lastRun]);
  const filterNodes = present.nodes.filter(node => node.type === 'FilterLines');
  const conditionNodes = present.nodes.filter(node => node.type === 'Condition');
  const repeatNodes = present.nodes.filter(node => node.type === 'Loop');
  const subflowNodes = present.nodes.filter(node => node.type === 'SubWorkflow');
  const parallelNodes=present.nodes.filter(node=>node.type==='Parallel');
  const configuredParallel=hasParallelPair(present);
  const configuredIteration=hasLineIteration(present);
  const lineInputProblem=configuredIteration&&textInput.length>0&&!planLineIterationInput(textInput)?LINE_ITERATION_INPUT_PROBLEM:undefined;
  const parallelInputProblem=configuredParallel&&textInput.length>0&&!validParallelInput(textInput)?PARALLEL_INPUT_PROBLEM:undefined;
  const parallelRuntimeProblem=configuredParallel?parallelWorkerAvailabilityProblem():null;
  const graphProblem = useMemo(() => validateTextWorkflow(present), [present]);
  const planInput=configuredIteration?textInput:undefined;
  const operationPlan = useMemo(() => previewTextWorkflow(present,planInput), [present,planInput]);
  const result = lastRun?.diagram === serialized && lastRun.submittedText === textInput ? lastRun.outcome : null;
  useLayoutEffect(()=>{
    branchLive.current=Object.freeze({record:lastRun,outcome:result,diagram:serialized,input:textInput});
  },[lastRun,result,serialized,textInput]);
  const canJumpToResult=!running&&!modalOpen&&!pasteBlocked&&
    (result?.status==='done'||result?.status==='text'||result?.status==='branches')&&
    lastRun?.navigationOwner===reuseOwnerRef.current&&lastRun?.navigationOwner?.current()===true;
  const reuseProblem=result?.status==='text'
    ? !lastRun?.reuseOwner?.current()?'This completed result no longer belongs to the current editor session.'
      : pasteBlocked?'Resolve the refused paste before reusing a result.'
      : workflowResultReuseProblem(result.output,configuredParallel)
    : null;
  const composerDraftProblem=result?.status==='text'
    ? !lastRun?.reuseOwner?.current()?'This completed result no longer belongs to the current editor session.'
      : pasteBlocked?'Resolve the refused paste before adding a result.'
      : workflowResultDraftProblem(result.output)
    : null;
  useLayoutEffect(()=>{
    // Editing/undoing, input changes or replacing the run cannot transfer a
    // former result. The ordinary review owner independently retires on ABA.
    const review=reuseReviewRef.current;
    if(review?.handoff&&(lastRun!==review.record||result!==review.record.outcome||serialized!==review.diagram||textInput!==review.input)){
      reuseReviewRef.current=null;discardResultHandoff(review);setReuseReview(null);reuseFocus.current=null;branchFocus.current=null;
    }
    setDraftNotice('');setInputReturnNotice('');
  },[lastRun,result,serialized,textInput]);
  const canRun = !running && !modalOpen && !graphProblem && !pasteBlocked && !parallelInputProblem && !parallelRuntimeProblem && !lineInputProblem && Boolean(textInput.trim());
  const dirty = serialized !== (saved ?? serializeDraft(sampleGraph));
  const status = clearStalePointerError(editorError, serialized).message || (dirty ? 'Unsaved changes' : saved !== null ? 'Saved on this device' : 'Sample diagram · Not saved');

  // A file review only owns the temporary, currently empty editor input.
  // Existing graph/view/input epochs and the ordinary setter remain the
  // complete boundary; no workspace file grant or execution is created.
  const fileInputAvailable=!running&&!modalOpen&&!pasteBlocked&&!graphProblem&&textInput==='';
  const acquireFileInput=():WorkflowFileInputLease|undefined=>{
    try{
      const field=workflowInput.current,root=editorRootRef.current,source=branchLive.current,generation=branchGeneration.current;
      const owner=workflowBranchOwnerRecord(useAgentStore.getState());
      if(!fileInputAvailable||!field||!root||!source||!owner||source.input!=='')return;
      const controls=()=>workflowInput.current===field&&editorRootRef.current===root&&root.isConnected&&root.contains(field)&&
        field.isConnected&&!field.disabled&&field.id==='workflow-run-text'&&field.value===''&&
        document.querySelectorAll('#workflow-run-text').length===1;
      // No raw DOM reads in this final generation/owner check. A getter
      // read by controls() may itself reenter the editor or change owners.
      const identity=()=>{
        const state=useAgentStore.getState();
        return workflowBranchOwnerRecord(state)===owner&&useAgentStore.getState()===state&&
          !activeRun.current&&!modalBusy()&&!pasteBlockedRef.current&&
          branchGeneration.current===generation&&branchLive.current===source&&source.diagram===serialized&&source.input===''&&
          workflowInput.current===field&&editorRootRef.current===root;
      };
      const current=()=>identity()&&!document.hidden&&
        !document.querySelector('[role="dialog"],[role="alertdialog"],dialog[open]')&&controls()&&identity();
      const problem=(text:string)=>workflowFileInputProblem(text,configuredParallel)||
        (configuredIteration&&!planLineIterationInput(text)?LINE_ITERATION_INPUT_PROBLEM:null);
      const apply=(text:string,ownsReview:()=>boolean,exactReview:()=>boolean)=>{
        if(!current()||problem(text)||!ownsReview()||!current()||!ownsReview()||!controls()||!identity()||!exactReview())return false;
        // Last checks are only live owner/ref/epoch checks, not another
        // field value or preview DOM read. Apply remains one local setter.
        setTextInput(text);setLastRun(null);
        return true;
      };
      return current()?Object.freeze({parallel:configuredParallel,identity,current,problem,apply}):undefined;
    }catch{return;}
  };

  const onDrop = useCallback(
    (event: React.DragEvent) => {
      event.preventDefault();
      const type = event.dataTransfer.getData('application/reactflow');
      if (activeRun.current || modalBusy() || !isWorkflowNodeKind(type)) return;

      if (present.nodes.length >= MAX_DRAFT_NODES) {
        setError('Diagram limit: remove a node before adding another.');
        return;
      }
      const position = screenToFlowPosition({ x: event.clientX, y: event.clientY });
      if (!validDraftPosition(position)) { setError('Choose a position within the diagram bounds.'); return; }
      setError('');
      dispatch({
        type: 'add',
        node: { id: `node_${crypto.randomUUID()}`, type, position, data: newWorkflowNodeData(type) },
      });
    },
    [screenToFlowPosition, present.nodes.length, modalOpen],
  );

  const addStep = (type: string) => {
    if (activeRun.current || modalBusy() || !isWorkflowNodeKind(type)) return;
    const position = nextWorkflowNodePosition(present);
    if (!position) { setError('No free diagram slot. Remove a node before adding another.'); return; }
    setError('');
    dispatch({
      type: 'add',
      node: { id: `node_${crypto.randomUUID()}`, type, position, data: newWorkflowNodeData(type) },
    });
    setFitAfterLayoutChange(true);
  };

  const addManualConnection = (connection: Connection): string | null => {
    if (activeRun.current || reuseReviewRef.current!==null || !connectOpen || presetOpen || transferOpen) return 'Wait for the current run or editor action to finish.';
    const checked = prepareManualConnection(present, connection.source, connection.target, connection.targetHandle, connection.sourceHandle);
    if (!checked.connection) return checked.message;
    setError('');
    dispatch({ type: 'connect', connection: checked.connection });
    setConnectOpen(false);
    return null;
  };

  const removeManualItem = (item: ManualRemovalItem, expectedDiagram: string): string | null => {
    if (activeRun.current || modalBusy() || expectedDiagram !== serializeDraft(present)) {
      return 'The editor changed or is busy. Choose the item again.';
    }
    const checked = prepareManualRemoval(present, item);
    if (!checked.action) return checked.message;
    setError('');
    dispatch(checked.action);
    return null;
  };

  const setNodeLiteral = (type: 'filter-literal' | 'condition-literal', nodeId: string, literal: string) => {
    if (activeRun.current || modalBusy()) return;
    if (!validWorkflowLiteral(literal, true)) {
      setError('Use a single-line literal without control characters.');
      return;
    }
    setError('');
    dispatch({ type, nodeId, literal });
  };

  const setRepeatCount = (nodeId: string, selected: string) => {
    if (activeRun.current || modalBusy()) return;
    const count = selected === '' ? undefined : Number(selected);
    if (count !== undefined && !validWorkflowCopies(count)) { setError('Choose a supported total copy count.'); return; }
    setError('');
    dispatch({ type: 'repeat-count', nodeId, count });
  };

  const editWhileIdle = (action: Parameters<typeof workflowReducer>[1]) => {
    if (!activeRun.current && !modalBusy()) dispatch(action);
  };

  const save = () => {
    if (activeRun.current || modalBusy()) return;
    try {
      const result = saveStoredDraft(window.localStorage, present, observedDraft);
      if ('message' in result) {
        setError(result.message);
        if (result.incompatibleVersion) setObservedDraft({ kind: 'incompatible' });
        if (result.conflict) setDraftConflict(true);
        return;
      }
      setObservedDraft({ kind: 'valid', canonical: result.json });
      setDraftConflict(false);
      setError('');
    } catch {
      setError('Could not save on this device. Your diagram is still open.');
    }
  };

  const clearRejected = () => {
    if (!rejectedDraft || activeRun.current || modalBusy() ||
        !window.confirm('Clear the unreadable saved diagram? The open diagram will not change.')) return;
    try {
      const result = clearUnreadableDraft(window.localStorage);
      if ('message' in result) {
        setError(result.message);
        if (result.incompatibleVersion) setObservedDraft({ kind: 'incompatible' });
        if (result.conflict) setDraftConflict(true);
        return;
      }
      setObservedDraft({ kind: 'empty' });
      setDraftConflict(false);
      setError('');
    } catch {
      setError('Could not clear the saved draft. Your open diagram is unchanged.');
    }
  };

  const reloadSavedDiagram = () => {
    if (activeRun.current || modalBusy() ||
        !window.confirm('Read the latest saved diagram? If readable, it replaces your open diagram, undo history, run text and results.')) return;
    const latest = loadDraft();
    if (latest.observation.kind === 'unavailable') {
      setError('Could not read the saved draft on this device. Your open diagram is unchanged.');
      return;
    }
    if (latest.observation.kind === 'incompatible') {
      // Never replace the open diagram with fallback data or turn a
      // recognizable different version into something Clear can erase.
      setObservedDraft(latest.observation);
      setDraftConflict(false);
      setError(latest.error);
      return;
    }
    if (latest.observation.kind === 'unreadable') {
      // Do not replace good unsaved work with the fallback sample merely
      // because another window stored an invalid value. Enable explicit
      // recovery instead, leaving the open diagram and its history intact.
      setObservedDraft(latest.observation);
      setDraftConflict(false);
      setError('The latest saved draft is unreadable. Your open diagram is unchanged.');
      return;
    }
    dispatch({ type: 'reset', graph: latest.graph });
    setRemovalGeneration(value => value + 1);
    setObservedDraft(latest.observation);
    setDraftConflict(false);
    setError('');
    setTextInput('');
    setPasteGuard(false);
    setLastRun(null);
    setProgress(null);
    setFitAfterLayoutChange(true);
  };

  const run = async () => {
    if (activeRun.current || modalBusy() || pasteBlockedRef.current || !canRun) return;
    const executedBranchGeneration=++branchGeneration.current;
    branchActivation.current=null;branchFocus.current=null;
    setLastRun(null);
    setStopping(false);
    stopRequested.current = null;
    reuseOwnerRef.current?.dispose();reuseOwnerRef.current=null;
    const resultOwner:WorkflowResultReuseOwner=createWorkflowResultReuseOwner(()=>{
      if(reuseOwnerRef.current!==resultOwner)return;
      const retired=reuseReviewRef.current;
      reuseReviewRef.current=null;reuseFocus.current=null;branchActivation.current=null;branchFocus.current=null;
      discardResultHandoff(retired);setDraftNotice('');setInputReturnNotice('');
      setReuseReview(null);refreshReuseOwner(value=>value+1);
    });
    reuseOwnerRef.current=resultOwner;
    const lifetime=configuredIteration?createLineIterationLifetime():configuredParallel?createParallelWorkflowLifetime():null;
    parallelLifetime.current=lifetime;
    const job = startTextWorkflow(present, textInput, setProgress,lifetime?.owner);
    activeRun.current = job;
    setRunning(true);
    const outcome = await job.outcome;
    if (activeRun.current !== job) {lifetime?.dispose();resultOwner.dispose();return;}
    const stopped = stopRequested.current === job || (!!lifetime&&!lifetime.owner.current());
    lifetime?.dispose();
    parallelLifetime.current=null;
    activeRun.current = null;
    stopRequested.current = null;
    setRunning(false);
    setStopping(false);
    setProgress(null);
    const finalOutcome:WorkflowOutcome=stopped && !(outcome.status==='failed'&&outcome.stopUnconfirmed) ? { status: 'cancelled' } : outcome;
    // The existing navigation owner remains shared by successful outcomes.
    // Only the distinct completed branch-text bridge below may use it for
    // a reviewed handoff; ordinary next-input and single-final reuse stay text-only.
    const navigationOwner=(finalOutcome.status==='text'||finalOutcome.status==='done'||finalOutcome.status==='branches')&&
      resultOwner.current()?resultOwner:null;
    const reuseOwner=finalOutcome.status==='text'?navigationOwner:null;
    if(!navigationOwner){resultOwner.dispose();if(reuseOwnerRef.current===resultOwner)reuseOwnerRef.current=null;}
    setLastRun({diagram:serialized,submittedText:textInput,outcome:finalOutcome,reuseOwner,navigationOwner,branchGeneration:executedBranchGeneration});
  };

  // Only this explicit keyboard/pointer action moves focus from the graph's
  // input controls to their current actual result in the normal-flow dock.
  // It neither runs a step nor reads the result nor grants any handoff.
  const jumpToResult=(event:React.MouseEvent<HTMLButtonElement>)=>{
    const button=event.currentTarget,dock=resultDockRef.current,field=workflowInput.current;
    const state=useAgentStore.getState(),owner=lastRun?.navigationOwner;
    if(!event.nativeEvent.isTrusted||!canJumpToResult||!lastRun||!result||!dock||!field||!owner||
      state.view!=='workflows'||resultJumpButton.current!==button)return;
    const exact=()=>useAgentStore.getState()===state&&resultDockRef.current===dock&&workflowInput.current===field&&
      resultJumpButton.current===button&&reuseOwnerRef.current===owner&&!activeRun.current&&!modalBusy()&&!pasteBlockedRef.current&&!document.hidden;
    try{
      if(!exact()||!owner.current()||!button.isConnected||!dock.isConnected||!field.isConnected||
        lastRun.diagram!==serialized||lastRun.outcome!==result||lastRun.submittedText!==textInput||
        field.value!==lastRun.submittedText||!dock.querySelector('#workflow-run-status'))return;
      if(owner.current()&&exact())dock.focus({preventScroll:true});
    }catch{/* A retired or unreadable editor needs no focus action. */}
  };

  // A completed result can reduce the graph's available height. On a
  // separate explicit action, reveal only the original input in its own
  // Manual workflow panel. Do not inspect either value or run anything.
  const returnToWorkflowInput=(event:React.MouseEvent<HTMLButtonElement>)=>{
    const button=event.currentTarget,dock=resultDockRef.current,field=workflowInput.current,editor=editorRootRef.current;
    const state=useAgentStore.getState(),owner=lastRun?.navigationOwner;
    if(!event.nativeEvent.isTrusted||!canJumpToResult||!lastRun||!result||!dock||!field||!editor||!owner||
      state.view!=='workflows'||resultReturnButton.current!==button)return;
    const panel=field.parentElement,graph=dock.nextElementSibling,status=dock.querySelector('#workflow-run-status');
    if(!panel||!graph||!status)return;
    const exact=()=>useAgentStore.getState()===state&&editorRootRef.current===editor&&resultDockRef.current===dock&&
      workflowInput.current===field&&resultReturnButton.current===button&&reuseOwnerRef.current===owner&&
      !activeRun.current&&!modalBusy()&&!pasteBlockedRef.current&&!document.hidden&&
      lastRun.diagram===serialized&&lastRun.outcome===result&&lastRun.submittedText===textInput;
    const current=()=>{
      try{
        return exact()&&owner.current()&&editor.isConnected&&dock.isConnected&&button.isConnected&&field.isConnected&&panel.isConnected&&
          dock.parentElement===editor&&dock.getAttribute('aria-label')==='Workflow run result'&&
          dock.contains(button)&&button.getAttribute('type')==='button'&&button.getAttribute('aria-controls')==='workflow-run-text'&&
          dock.nextElementSibling===graph&&graph.parentElement===editor&&
          graph.contains(panel)&&field.parentElement===panel&&field.id==='workflow-run-text'&&
          !field.hasAttribute('disabled')&&!field.hasAttribute('readonly')&&
          editor.querySelector('#workflow-run-text')===field&&editor.querySelectorAll('#workflow-run-text').length===1&&
          panel.matches('.react-flow__panel.top.right')&&editor.querySelectorAll('.react-flow__panel.top.right').length===1&&
          dock.contains(status)&&status.getAttribute('role')==='status'&&
          editor.querySelector('#workflow-run-status')===status&&editor.querySelectorAll('#workflow-run-status').length===1&&
          owner.current()&&exact();
      }catch{return false;}
    };
    if(!current()||!workflowControlVisibleHit(button)||!current())return;
    const revealed=revealWorkflowInput(panel,field,current);
    if(current())setInputReturnNotice(revealed?'Input focused.':'Input not fully visible. Resize or scroll Manual workflow.');
  };

  const returnInputControl=canJumpToResult&&<div className="min-w-0">
    <button ref={resultReturnButton} type="button" aria-controls="workflow-run-text" aria-describedby="workflow-input-return-status"
      className="w-full rounded border border-border-subtle bg-bg-tertiary px-2 py-1 text-xs font-semibold text-text-primary hover:bg-bg-primary"
      onClick={returnToWorkflowInput}>Return to workflow input</button>
    <p role="status" id="workflow-input-return-status" className="h-7 overflow-y-auto break-words text-[10px] text-text-tertiary">
      {inputReturnNotice}
    </p>
  </div>;

  const branchAvailable=result?.status==='branches'&&!!lastRun?.navigationOwner&&
    lastRun.navigationOwner===reuseOwnerRef.current&&lastRun.branchGeneration===branchGeneration.current&&
    !pasteBlocked&&!!workflowBranchOwnerRecord(useAgentStore.getState())&&lastRun.navigationOwner.current();

  const branchSourceCurrent=(selection:BranchActionSource,visible=false)=>{
    const live=branchLive.current,{record,outcome,owner,ownerRecord,source,editor,dock,region,card,trigger,field}=selection;
    const currentOwner=()=>{
      const state=useAgentStore.getState();
      return workflowBranchOwnerRecord(state)===ownerRecord&&useAgentStore.getState()===state;
    };
    const exact=()=>!!live&&branchLive.current===live&&live.record===record&&live.outcome===outcome&&
      live.diagram===selection.diagram&&live.input===selection.input&&record.diagram===selection.diagram&&
      record.submittedText===selection.input&&record.outcome===outcome&&record.branchGeneration===selection.generation&&
      branchGeneration.current===selection.generation&&record.navigationOwner===owner&&reuseOwnerRef.current===owner&&
      !activeRun.current&&!pasteBlockedRef.current&&!document.hidden&&document.visibilityState==='visible'&&
      editorRootRef.current===editor&&resultDockRef.current===dock&&branchButtons.current.get(source.step)===trigger;
    const structure=()=>editor.isConnected&&dock.isConnected&&region.isConnected&&card.isConnected&&
      trigger.isConnected&&field.isConnected&&dock.parentElement===editor&&dock.getAttribute('aria-label')==='Workflow run result'&&
      region.parentElement===dock&&region.getAttribute('aria-label')==='Final branch results'&&
      dock.querySelectorAll('[aria-label="Final branch results"]').length===1&&
      card.parentElement===region&&card.getAttribute('data-workflow-branch-step')===String(source.step)&&
      card.getAttribute('data-workflow-branch-label')===source.label&&
      region.querySelectorAll('[data-workflow-branch-step="'+source.step+'"]').length===1&&
      card.contains(trigger)&&card.querySelectorAll('[data-branch-draft-trigger]').length===1&&
      trigger.getAttribute('data-branch-draft-trigger')===String(source.step)&&trigger.type==='button'&&
      card.contains(field)&&card.querySelectorAll('textarea').length===1&&
      field.readOnly&&field.getAttribute('aria-label')==='Final branch text for step '+source.step;
    const exposed=()=>!visible||(!trigger.disabled&&!modalBusy()&&
      !document.querySelector('[role="dialog"],[role="alertdialog"],dialog[open]')&&branchDraftControlExposed(trigger)&&
      trigger.textContent===branchDraftActionLabel(source.step));
    // Only the exact in-memory completed branch and submitted input state
    // are inspected. The original editor input/output fields may be clipped
    // or modal-inert: never read either value to authorize this new bridge.
    try{return exact()&&structure()&&exposed()&&owner.current()&&currentOwner()&&source.current(outcome)&&
      exact()&&structure()&&exposed()&&owner.current()&&currentOwner()&&source.current(outcome)&&exact();}
    catch{return false;}
  };

  const captureBranchDraft=(event:React.MouseEvent<HTMLButtonElement>,step:number,expectedBranch:object)=>{
    branchActivation.current=null;
    const trigger=event.currentTarget,live=branchLive.current,record=live?.record,outcome=live?.outcome;
    const editor=editorRootRef.current,dock=resultDockRef.current,owner=record?.navigationOwner;
    if(!event.nativeEvent.isTrusted||!(event.target instanceof Node)||!trigger.contains(event.target)||
      modalBusy()||activeRun.current||pasteBlockedRef.current||!record||!outcome||outcome.status!=='branches'||
      record.outcome!==outcome||record.diagram!==live?.diagram||record.submittedText!==live.input||
      record.branchGeneration!==branchGeneration.current||!editor||!dock||!owner||owner!==reuseOwnerRef.current||
      branchButtons.current.get(step)!==trigger||!!document.querySelector('[role="dialog"],[role="alertdialog"],dialog[open]'))return;
    try{
      // Actual trusted user control before even reading the selected result.
      if(!branchDraftControlExposed(trigger)||trigger.disabled||!owner.current()||branchLive.current!==live||
        branchGeneration.current!==record.branchGeneration)return;
      const card=trigger.closest<HTMLElement>('[data-workflow-branch-step]'),region=card?.parentElement;
      const field=card?.querySelector('textarea');
      if(!card||!region||!field||!(field instanceof HTMLTextAreaElement))return;
      const state=useAgentStore.getState(),ownerRecord=workflowBranchOwnerRecord(state);
      if(!ownerRecord||useAgentStore.getState()!==state||record.branchGeneration!==branchGeneration.current)return;
      const source=captureWorkflowBranchText(outcome,step,expectedBranch);
      if(!source)return;
      const selection=Object.freeze({record,outcome,diagram:record.diagram,input:record.submittedText,
        generation:record.branchGeneration,owner,ownerRecord,source,editor,dock,region,card,trigger,field});
      if(branchSourceCurrent(selection,true))branchActivation.current={event:event.nativeEvent,source:selection};
    }catch{/* A changed source never authorizes a preview. */}
  };

  const reviewBranchDraft=(event:React.MouseEvent<HTMLButtonElement>)=>{
    const activation=branchActivation.current;branchActivation.current=null;
    if(!event.nativeEvent.isTrusted||!activation||activation.event!==event.nativeEvent||
      activation.source.trigger!==event.currentTarget||!(event.target instanceof Node)||
      !event.currentTarget.contains(event.target)||!branchSourceCurrent(activation.source,true))return;
    const branch=activation.source,{record,owner}=branch;
    const source=Object.freeze({owner,text:branch.source.text}),controller=new AbortController();
    const common=Object.freeze({record,diagram:branch.diagram,input:branch.input,output:source.text,
      inputPreview:parallelConsentPreview(branch.input),outputPreview:parallelConsentPreview(source.text),owner,branch});
    let receipt:ResultReuseReview|null=null;
    // The visible trigger owns preparation; after the modal opens the exact
    // source still has to be current, but is intentionally not read under it.
    const current=()=>reuseReviewRef.current===receipt&&!activeRun.current&&!transferOpen&&!connectOpen&&!presetOpen&&
      (!receipt||receipt.branch===branch)&&branchSourceCurrent(branch,receipt===null)&&reuseReviewRef.current===receipt;
    setDraftNotice('');
    const prepared=prepareWorkflowComposerDraft(source,controller.signal,current);
    if('message' in prepared){controller.abort();if(branchSourceCurrent(branch))setDraftNotice(prepared.message);return;}
    if(!current()){discardWorkflowComposerDraft(prepared.review);controller.abort();return;}
    receipt=Object.freeze({...common,handoff:Object.freeze({source,review:prepared.review,controller})});
    reuseReviewRef.current=receipt;reuseFocus.current=null;branchFocus.current=null;setReuseReview(receipt);
  };

  const appendReviewedBranchDraft=(event:React.MouseEvent<HTMLButtonElement>,review:ResultReuseReview)=>{
    const button=event.currentTarget,handoff=review.handoff,branch=review.branch;
    if(!branch||!handoff||!event.nativeEvent.isTrusted||button!==reuseConfirmButton.current||!button.isConnected||
      !(event.target instanceof Node)||!button.contains(event.target))return;
    const oldPreview=reuseCurrentPreview.current,newPreview=reuseNextPreview.current,label=branchReviewLabel.current;
    const dialog=button.closest('[role="dialog"][data-slot="dialog-content"]');
    if(!dialog||!oldPreview||!newPreview||!label)return;
    const exact=()=>reuseReviewRef.current===review&&review.branch===branch&&review.handoff===handoff&&
      !activeRun.current&&!transferOpen&&!connectOpen&&!presetOpen&&!pasteBlockedRef.current&&
      review.record===branch.record&&review.owner===branch.owner&&review.diagram===branch.diagram&&
      review.input===branch.input&&review.output===branch.source.text&&handoff.source.text===review.output&&
      handoff.review.text===review.output&&branchSourceCurrent(branch)&&reuseReviewRef.current===review;
    const references=()=>exact()&&button===reuseConfirmButton.current&&oldPreview===reuseCurrentPreview.current&&
      newPreview===reuseNextPreview.current&&label===branchReviewLabel.current&&dialog.isConnected&&
      dialog.getAttribute('data-state')==='open'&&dialog.getAttribute('aria-hidden')!=='true'&&
      document.querySelectorAll('[role="dialog"][data-slot="dialog-content"][data-state="open"]').length===1&&
      document.querySelector('[role="dialog"][data-slot="dialog-content"][data-state="open"]')===dialog&&
      button.closest('[role="dialog"][data-slot="dialog-content"]')===dialog&&dialog.contains(oldPreview)&&
      dialog.contains(newPreview)&&dialog.contains(label)&&dialog.contains(button)&&
      oldPreview.isConnected&&newPreview.isConnected&&label.isConnected&&button.isConnected&&!button.disabled&&
      oldPreview.readOnly&&newPreview.readOnly&&oldPreview.getAttribute('aria-label')==='Exact submitted branch run input'&&
      newPreview.getAttribute('aria-label')==='Exact selected branch text';
    const exposed=()=>references()&&[button,oldPreview,newPreview,label].every(branchDraftControlExposed)&&references();
    const fields=()=>exposed()&&button.textContent==='Append reviewed branch text to draft'&&
      label.textContent===branchDraftReviewLabel(branch.source)&&oldPreview.value===review.inputPreview&&
      newPreview.value===review.outputPreview&&exposed();
    const confirmCurrent=()=>{
      // Only read the actual exposed modal preview controls, never a
      // hidden original workflow input or unchosen branch output.
      try{return references()&&branch.owner.current()&&fields()&&branch.owner.current()&&fields()&&exact();}
      catch{return false;}
    };
    if(!confirmCurrent()){
      if(reuseReviewRef.current===review){closeReuseReview(review);setDraftNotice(staleWorkflowDraft);}
      return;
    }
    const outcome=commitWorkflowComposerDraft(handoff.review,handoff.source,handoff.controller.signal,confirmCurrent);
    if(reuseReviewRef.current===review){
      closeReuseReview(review);
      setDraftNotice('message' in outcome?outcome.message:'Added only the selected completed branch text to this session’s editable composer draft. No task was submitted; the workflow remains open.');
    }
  };

  const reviewFinalText=(event:React.MouseEvent<HTMLButtonElement>)=>{
    if(!event.nativeEvent.isTrusted||event.currentTarget!==reuseButton.current||!event.currentTarget.isConnected||
      activeRun.current||modalBusy()||pasteBlockedRef.current||!lastRun||result?.status!=='text'||reuseProblem)return;
    const owner=lastRun.reuseOwner,button=event.currentTarget,inputField=workflowInput.current;
    if(!owner||reuseOwnerRef.current!==owner||workflowResultReuseProblem(result.output,configuredParallel))return;
    const review=Object.freeze({record:lastRun,diagram:serialized,input:textInput,output:result.output,
      inputPreview:parallelConsentPreview(textInput),outputPreview:parallelConsentPreview(result.output),owner});
    let exactInput=false;
    try{exactInput=!!inputField?.isConnected&&inputField.value===review.input&&button.isConnected;}catch{/* Refuse unreadable controls. */}
    // Recheck after every DOM read before claiming the receipt. The owner
    // can retire synchronously during a reentrant getter or store listener.
    const stillOwned=owner.current();
    if(!exactInput||!stillOwned||reuseReviewRef.current!==null||reuseOwnerRef.current!==owner||
      activeRun.current||modalOpen||pasteBlockedRef.current||reuseButton.current!==button||workflowInput.current!==inputField)return;
    reuseReviewRef.current=review;reuseFocus.current=null;setReuseReview(review);
  };

  const reviewFinalDraft=(event:React.MouseEvent<HTMLButtonElement>)=>{
    const button=event.currentTarget,inputField=workflowInput.current;
    if(!event.nativeEvent.isTrusted||button!==composerDraftButton.current||!button.isConnected||
      activeRun.current||modalBusy()||pasteBlockedRef.current||!lastRun||result?.status!=='text'||composerDraftProblem)return;
    const owner=lastRun.reuseOwner;
    if(!owner||reuseOwnerRef.current!==owner||workflowResultDraftProblem(result.output))return;
    const record=lastRun,source=Object.freeze({owner,text:result.output}),controller=new AbortController();
    const common=Object.freeze({record,diagram:serialized,input:textInput,output:source.text,
      inputPreview:parallelConsentPreview(textInput),outputPreview:parallelConsentPreview(source.text),owner});
    let receipt:ResultReuseReview|null=null;
    const exact=()=>reuseReviewRef.current===receipt&&reuseOwnerRef.current===owner&&
      !activeRun.current&&!modalOpen&&!pasteBlockedRef.current&&composerDraftButton.current===button&&workflowInput.current===inputField;
    const current=()=>{
      try{
        if(!exact()||!owner.current()||!inputField?.isConnected||inputField.value!==common.input||!button.isConnected)return false;
        if(!owner.current()||!exact())return false;
        return inputField.isConnected&&inputField.value===common.input&&button.isConnected&&exact();
      }catch{return false;}
    };
    setDraftNotice('');
    const prepared=prepareWorkflowComposerDraft(source,controller.signal,current);
    if('message' in prepared){controller.abort();if(owner.current())setDraftNotice(prepared.message);return;}
    if(!current()){
      discardWorkflowComposerDraft(prepared.review);controller.abort();return;
    }
    receipt=Object.freeze({...common,handoff:Object.freeze({source,review:prepared.review,controller})});
    reuseReviewRef.current=receipt;reuseFocus.current=null;setReuseReview(receipt);
  };

  const closeReuseReview=(review:ResultReuseReview)=>{
    if(reuseReviewRef.current!==review)return;
    reuseReviewRef.current=null;discardResultHandoff(review);
    if(review.branch){
      branchFocus.current=review.owner.current()?review.branch:null;
      reuseFocus.current=branchFocus.current?'branch-trigger':null;
    }else{
      branchFocus.current=null;
      reuseFocus.current=review.owner.current()?(review.handoff?'draft-trigger':'trigger'):null;
    }
    setReuseReview(null);
  };

  const appendReviewedFinalDraft=(event:React.MouseEvent<HTMLButtonElement>,review:ResultReuseReview)=>{
    const button=event.currentTarget,handoff=review.handoff;
    if(!handoff||!event.nativeEvent.isTrusted||button!==reuseConfirmButton.current||!button.isConnected)return;
    const inputField=workflowInput.current,oldPreview=reuseCurrentPreview.current,newPreview=reuseNextPreview.current;
    const dialog=button.closest('[role="dialog"][data-slot="dialog-content"]');
    const exactReceipt=()=>reuseReviewRef.current===review&&!activeRun.current&&!transferOpen&&!connectOpen&&!presetOpen&&
      !pasteBlockedRef.current&&reuseOwnerRef.current===review.owner&&lastRun===review.record&&
      serialized===review.diagram&&textInput===review.input&&result===review.record.outcome&&
      result?.status==='text'&&result.output===review.output&&handoff.review.text===review.output;
    const references=()=>exactReceipt()&&button===reuseConfirmButton.current&&
      inputField===workflowInput.current&&oldPreview===reuseCurrentPreview.current&&newPreview===reuseNextPreview.current&&
      !!dialog?.isConnected&&dialog.getAttribute('data-state')==='open'&&dialog.getAttribute('aria-hidden')!=='true'&&
      !!oldPreview?.isConnected&&!!newPreview?.isConnected&&button.isConnected&&
      dialog.contains(oldPreview)&&dialog.contains(newPreview)&&dialog.contains(button)&&
      !!inputField?.isConnected&&!document.hidden;
    const fields=()=>references()&&oldPreview?.readOnly===true&&newPreview?.readOnly===true&&
      inputField?.value===review.input&&oldPreview.value===review.inputPreview&&newPreview.value===review.outputPreview&&
      dialog!.getClientRects().length>0&&oldPreview.getClientRects().length>0&&newPreview.getClientRects().length>0&&
      button.getClientRects().length>0&&references();
    const confirmCurrent=()=>{
      try{
        // Verify actual visible read-only controls, then repeat their
        // exact readback after owner validation (also on CAS reentry).
        return references()&&review.owner.current()&&fields()&&review.owner.current()&&fields();
      }catch{return false;}
    };
    if(!confirmCurrent()){
      if(reuseReviewRef.current===review){closeReuseReview(review);setDraftNotice(staleWorkflowDraft);}
      return;
    }
    const outcome=commitWorkflowComposerDraft(handoff.review,handoff.source,handoff.controller.signal,confirmCurrent);
    if(reuseReviewRef.current===review){
      closeReuseReview(review);
      setDraftNotice('message' in outcome?outcome.message:'Added to this session’s editable composer draft. No task was submitted; the workflow remains open.');
    }
  };

  const replaceRunInput=(event:React.MouseEvent<HTMLButtonElement>,review:ResultReuseReview)=>{
    const button=event.currentTarget;
    if(review.handoff||!event.nativeEvent.isTrusted||button!==reuseConfirmButton.current||!button.isConnected)return;
    const inputField=workflowInput.current,oldPreview=reuseCurrentPreview.current,newPreview=reuseNextPreview.current;
    const exactReceipt=()=>reuseReviewRef.current===review&&!activeRun.current&&!transferOpen&&!connectOpen&&!presetOpen&&
      !pasteBlockedRef.current&&reuseOwnerRef.current===review.owner&&lastRun===review.record&&
      serialized===review.diagram&&textInput===review.input&&result===review.record.outcome&&
      result?.status==='text'&&result.output===review.output;
    let exactFields=false;
    if(exactReceipt()&&!workflowResultReuseProblem(review.output,configuredParallel)){
      try{exactFields=!!inputField?.isConnected&&inputField.value===review.input&&
        !!oldPreview?.isConnected&&oldPreview.value===review.inputPreview&&
        !!newPreview?.isConnected&&newPreview.value===review.outputPreview&&button.isConnected;}catch{/* Refuse unreadable controls. */}
    }
    const stillOwned=review.owner.current();
    // Check the exact live references again only after the potentially
    // reentrant DOM and owner reads. A retired review is never revived.
    if(!exactFields||!stillOwned||!exactReceipt()||button!==reuseConfirmButton.current||
      inputField!==workflowInput.current||oldPreview!==reuseCurrentPreview.current||newPreview!==reuseNextPreview.current){
      if(reuseReviewRef.current===review){
        closeReuseReview(review);
        setError('The reviewed result or current workflow changed. Nothing was replaced.');
      }
      return;
    }
    // Consume this exact receipt before replacing only the ephemeral text.
    // No task, tool, provider, clipboard, storage write or approval is invoked.
    reuseReviewRef.current=null;reuseFocus.current='input';reuseOwnerRef.current=null;
    setReuseReview(null);setTextInput(review.output);setLastRun(null);
    // Cleanup follows the exact local commit; it cannot revive the receipt.
    review.owner.dispose();
  };

  const applyParallelPair=(id:string,pair:ParallelPair|undefined)=>{
    if(activeRun.current||modalBusy()||hasLineIteration(present))return;
    setError('');
    dispatch({type:'parallel-pair',nodeId:id,pair});
  };

  const stopRun = () => {
    const job = activeRun.current;
    if (!job || stopRequested.current === job) return;
    stopRequested.current = job;
    setStopping(true);
    job.stop();
  };

  const replaceOpenDiagram = (graph: WorkflowGraph, source: 'transfer' | 'preset') => {
    if (activeRun.current || reuseReviewRef.current!==null || connectOpen || (source === 'transfer' ? !transferOpen || presetOpen : !presetOpen || transferOpen)) return;
    dispatch({ type: 'replace', graph });
    setRemovalGeneration(value => value + 1);
    setTextInput('');
    setPasteGuard(false);
    setLastRun(null);
    setProgress(null);
    setError('');
    setTransferOpen(false);
    setPresetOpen(false);
    setFitAfterLayoutChange(true);
  };

  const insertPreset = (graph: WorkflowGraph, expectedDiagram: string): string | null => {
    if (activeRun.current || reuseReviewRef.current!==null || !presetOpen || transferOpen || connectOpen || serializeDraft(present) !== expectedDiagram) {
      return 'The open diagram changed or is busy. Choose the insertion step again.';
    }
    replaceOpenDiagram(graph,'preset');
    return null;
  };

  const close = () => {
    if (activeRun.current || modalBusy()) return;
    const hasRunInput = textInput.length > 0;
    const message = dirty
      ? hasRunInput
        ? 'Discard unsaved changes to this workflow and its temporary run input and results? Run text is not saved.'
        : 'Discard unsaved changes to this workflow?'
      : hasRunInput
        ? 'Discard this workflow’s temporary run input and results? Run text is not saved.'
        : '';
    if (message && !window.confirm(message)) return;
    setView('workspace');
  };

  const onDragOver = useCallback((event: React.DragEvent) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
  }, []);

  return (
    <div ref={editorRootRef} className="flex-1 flex flex-col h-full min-h-0 min-w-0 bg-bg-primary w-full overflow-hidden">
       <div className="h-14 border-b border-border-subtle flex justify-between items-center px-4 bg-bg-secondary shrink-0">
          <div className="flex items-center gap-4">
             <Workflow size={20} className="text-accent-teal" />
             <div>
                <h1 className="text-sm font-bold">Local text workflow</h1>
                <p role="status" className="text-[10px] text-text-tertiary">{status}</p>
             </div>
          </div>
          <div className="flex items-center gap-2">
             <button className="p-2 hover:bg-bg-tertiary rounded text-text-tertiary transition-colors disabled:opacity-50" title="Undo" aria-label="Undo" disabled={running || modalOpen || !past.length} onClick={() => editWhileIdle({ type: 'undo' })}><Undo2 size={16}/></button>
             <button className="p-2 hover:bg-bg-tertiary rounded text-text-tertiary transition-colors disabled:opacity-50" title="Redo" aria-label="Redo" disabled={running || modalOpen || !future.length} onClick={() => editWhileIdle({ type: 'redo' })}><Redo2 size={16}/></button>
             <div className="w-px h-6 bg-border-subtle mx-1" />
             <button ref={transferButton} className="p-2 hover:bg-bg-tertiary rounded text-text-tertiary text-xs font-semibold disabled:opacity-50"
               disabled={running || modalOpen} onClick={() => { if (!activeRun.current && !modalBusy()) setTransferOpen(true); }}>Transfer diagram</button>
             <button className="flex items-center gap-2 bg-text-primary hover:bg-text-secondary text-bg-primary font-bold py-1.5 px-3 rounded-lg text-xs transition-colors shadow-sm disabled:opacity-50" disabled={running || modalOpen || incompatibleDraft} title={incompatibleDraft ? 'Reload a compatible saved version before saving' : undefined} onClick={save}>
                <Save size={14}/> Save
             </button>
             <button className="flex items-center gap-2 bg-accent-teal hover:bg-accent-teal/90 text-white font-bold py-1.5 px-3 rounded-lg text-xs transition-colors shadow-lg shadow-accent-teal/20 disabled:opacity-50" disabled={!canRun} onClick={run} aria-describedby="workflow-run-requirements">
                <Play size={14}/> Run Now
             </button>
             {running && (
               <button type="button" className="flex items-center gap-2 rounded-lg border border-border-subtle bg-bg-primary px-3 py-1.5 text-xs font-semibold text-text-primary hover:bg-bg-tertiary disabled:opacity-50"
                 onClick={stopRun} disabled={stopping}>
                 <Square size={14}/> {stopping ? 'Stopping…' : 'Stop Run'}
               </button>
             )}
             <button className="p-2 hover:bg-bg-tertiary rounded text-text-tertiary transition-colors ml-2 disabled:opacity-50" disabled={running || modalOpen} onClick={close}>
                Close
             </button>
          </div>
       </div>

       {(draftConflict || incompatibleDraft) && (
         <div role="alert" className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border-subtle bg-bg-secondary px-4 py-2 text-xs text-text-secondary">
           <span>{incompatibleDraft
             ? 'The stored diagram uses a different version and cannot be overwritten here. Your open edits are untouched. Export them with Transfer diagram, or reload after a compatible version is saved.'
             : 'The stored diagram changed while this editor was open. Your open edits are untouched. Export them with Transfer diagram, or reload the latest saved version.'}</span>
           <button type="button" className="rounded border border-border-subtle px-3 py-1 font-semibold text-text-primary hover:bg-bg-tertiary disabled:opacity-50"
             disabled={running || modalOpen} onClick={reloadSavedDiagram}>Reload saved diagram</button>
         </div>
       )}
       {rejectedDraft && (
         <div role="alert" className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border-subtle bg-bg-secondary px-4 py-2 text-xs text-text-secondary">
           <span>The unreadable saved draft was not modified. Save explicitly replaces it, or clear it without changing the open diagram.</span>
           <button type="button" className="rounded border border-border-subtle px-3 py-1 font-semibold text-text-primary hover:bg-bg-tertiary disabled:opacity-50"
             disabled={running || modalOpen} onClick={clearRejected}>Clear unreadable draft</button>
         </div>
       )}
       {/* Run output is actual completed editor state, not a graph overlay.
           Keep its single read-only field and handoff buttons in normal flow
           so the graph's viewport and absolute panel cannot clip the result. */}
       {(running||stopping||result)&&(
         <section ref={resultDockRef} aria-label="Workflow run result" tabIndex={0} className="shrink-0 min-w-0 max-h-[45%] overflow-y-auto space-y-2 border-b border-border-subtle bg-bg-secondary/60 px-4 py-2 text-xs text-text-secondary focus-visible:outline focus-visible:outline-1 focus-visible:outline-accent-purple">
           <p id="workflow-run-status" role="status" className="break-words text-[10px]">
             {stopping ? 'Stopping workflow…' : running ? (progress ? `${progress.expanded ? (progress.conditional ? 'Planned operation' : 'Operation') : progress.conditional ? 'Graph step' : 'Step'} ${progress.step} of ${progress.total}: ${progress.label}. Waiting for approval or a result.${progress.conditional ? ' Unselected branch steps are skipped.' : ''}` : 'Preparing workflow…') :
               result?.status === 'done' ? `Word count: ${result.words}` :
               result?.status === 'cancelled' ? 'Workflow cancelled. No final result was returned.' :
               result?.status === 'failed' ? result.message :
               result?.status === 'branches' ? `Workflow completed with ${result.outputs.length} branch outputs.` :
               result?.status === 'text' ? 'Workflow completed.' : ''}
           </p>
           {result && 'condition' in result && result.condition && (
             <p role="status" className="text-[10px] text-text-secondary" aria-label="Condition path">
               Condition chose {result.condition.selected === 'match' ? 'Match' : 'Otherwise'}; skipped {result.condition.skippedSteps} {subflowNodes.length ? 'expanded' : 'graph'} step{result.condition.skippedSteps === 1 ? '' : 's'}.
             </p>
           )}
           {result?.status === 'text' && <div className="grid min-w-0 gap-2 lg:grid-cols-[minmax(0,1fr)_minmax(12rem,16rem)]">
             <WorkflowFinalTextResult label="Final text" content={result.output} />
             <div className="flex min-w-0 flex-col gap-1">
               {returnInputControl}
               <button ref={reuseButton} type="button" disabled={running||modalOpen||reuseProblem!==null}
                 className="rounded border border-border-subtle bg-bg-tertiary px-2 py-1 text-xs font-semibold text-text-primary hover:bg-bg-primary disabled:opacity-50"
                 onClick={reviewFinalText}>Use final text as next run input</button>
               {reuseProblem&&<p className="text-[10px] text-text-tertiary">{reuseProblem}</p>}
               <button ref={composerDraftButton} type="button" disabled={running||modalOpen||composerDraftProblem!==null}
                 className="rounded border border-border-subtle bg-bg-tertiary px-2 py-1 text-xs font-semibold text-text-primary hover:bg-bg-primary disabled:opacity-50"
                 onClick={reviewFinalDraft}>Add final text to composer draft</button>
               {composerDraftProblem&&<p className="text-[10px] text-text-tertiary">{composerDraftProblem}</p>}
               {draftNotice&&<p role="status" className="text-[10px] text-text-secondary">{draftNotice}</p>}
             </div>
           </div>}
           {result?.status === 'branches' && (
             <div role="region" aria-label="Final branch results" className="nowheel max-h-44 overflow-y-auto space-y-2">
               {result.outputs.map(output => (
                 <section key={output.step} data-workflow-branch-step={output.step} data-workflow-branch-label={output.label}
                   className="rounded border border-border-subtle bg-bg-primary p-2">
                   <p className="text-[10px] font-bold">{repeatNodes.length ? 'Graph step' : 'Step'} {output.step}: {output.label}</p>
                   {output.status === 'done' ? (
                     <p className="mt-1">Word count: {output.words}</p>
                   ) : (
                     <>
                       <WorkflowFinalTextResult label={`Final branch text for step ${output.step}`} content={output.output} />
                       <button ref={control=>{if(control)branchButtons.current.set(output.step,control);else branchButtons.current.delete(output.step);}}
                         type="button" data-branch-draft-trigger={output.step}
                         disabled={running||modalOpen||!branchAvailable||workflowResultDraftProblem(output.output)!==null}
                         className="mt-1 rounded border border-border-subtle bg-bg-tertiary px-2 py-1 text-xs font-semibold text-text-primary hover:bg-bg-primary disabled:opacity-50"
                         onClickCapture={event=>captureBranchDraft(event,output.step,output)}
                         onClick={reviewBranchDraft}>{branchDraftActionLabel(output.step)}</button>
                     </>
                   )}
                 </section>
               ))}
             </div>
           )}
           {result?.status==='branches'&&result.outputs.some(output=>output.status==='text')&&!branchAvailable&&<p className="text-[10px] text-text-tertiary">
             {pasteBlocked?'Resolve the refused paste before reviewing branch text.':'Run the workflow again before reviewing text from a retired branch result.'}
           </p>}
           {result?.status==='branches'&&draftNotice&&<p role="status" className="text-[10px] text-text-secondary">{draftNotice}</p>}
           {result?.status!=='text'&&returnInputControl}
         </section>
       )}
       <div className="min-h-0 min-w-0 flex-1 flex overflow-hidden">
          <Sidebar disabled={running || modalOpen} full={present.nodes.length >= MAX_DRAFT_NODES} onAdd={addStep} />
          <div className="flex-1 h-full min-h-0 min-w-0" style={{ background: '#0a0a0a' }}>
             <ReactFlow
               nodes={present.nodes}
               edges={present.edges}
               onNodesChange={changes => editWhileIdle({ type: 'nodes', changes })}
               onEdgesChange={changes => editWhileIdle({ type: 'edges', changes })}
               onConnect={connection => {
                 if (activeRun.current || modalBusy()) return;
                 const checked = prepareManualConnection(present, connection.source, connection.target, connection.targetHandle, connection.sourceHandle);
                 if (!checked.connection) { setEditorError({ message: checked.message, pointerDiagram: serialized }); return; }
                 setError('');
                 editWhileIdle({ type: 'connect', connection: checked.connection });
               }}
               onDelete={({ nodes, edges }) => editWhileIdle({
                 type: 'delete', nodeIds: nodes.map(node => node.id), edgeIds: edges.map(edge => edge.id),
               })}
               onDrop={onDrop}
               onDragOver={onDragOver}
               nodeTypes={nodeTypes}
               nodeExtent={[[-MAX_DRAFT_POSITION, -MAX_DRAFT_POSITION], [MAX_DRAFT_POSITION, MAX_DRAFT_POSITION]]}
               nodesDraggable={!running && !modalOpen}
               nodesConnectable={!running && !modalOpen}
               deleteKeyCode={running || modalOpen ? null : 'Backspace'}
               fitView
               colorMode="dark"
             >
               <Background color="#333" gap={16} />
               <Controls />
               <MiniMap
                 nodeColor={(n) => {
                   if (n.type === 'UserMessage') return '#3b82f6';
                   if (n.type === 'ToolCall') return '#a855f7';
                   if (n.type === 'Condition') return '#f59e0b';
                   return '#fff';
                 }}
                 maskColor="rgba(0,0,0,0.5)"
               />

               <Panel position="top-right" className="bg-bg-secondary border border-border-subtle p-2 rounded-lg shadow-xl shadow-black/50 text-xs font-mono text-text-secondary flex flex-col gap-1 w-64 max-h-[calc(100%_-_2rem)] overflow-y-auto nowheel [&>*]:shrink-0">
                   <div className="font-bold border-b border-border-subtle/50 pb-1 mb-1 flex items-center gap-2">
                     <Settings2 size={14}/> Manual workflow
                   </div>
                   <button ref={connectButton} type="button" disabled={running || modalOpen || present.nodes.length < 2 || present.edges.length >= MAX_DRAFT_EDGES}
                     onClick={() => { if (!activeRun.current && !modalBusy()) setConnectOpen(true); }}
                     className="mb-1 rounded border border-border-subtle bg-bg-primary px-2 py-1 text-xs font-semibold text-text-primary hover:bg-bg-tertiary disabled:opacity-50">Connect steps</button>
                   <button ref={presetButton} type="button" disabled={running || modalOpen}
                     onClick={() => { if (!activeRun.current && !modalBusy()) setPresetOpen(true); }}
                     className="mb-1 rounded border border-border-subtle bg-bg-primary px-2 py-1 text-xs font-semibold text-text-primary hover:bg-bg-tertiary disabled:opacity-50">Workflow presets</button>
                   <RemovalControl key={removalGeneration} graph={present} diagram={serialized} disabled={running || modalOpen} onRemove={removeManualItem} />
                   <WorkflowRunPreflight problem={graphProblem} running={running} modalOpen={modalOpen}
                     hasInput={Boolean(textInput.trim())} inputProblem={pasteBlocked ? 'Resolve the refused paste before running.' : lineInputProblem??parallelInputProblem??parallelRuntimeProblem??undefined}
                     plan={operationPlan} showOrdinaryPlan={!subflowNodes.length} maxSteps={MAX_WORKFLOW_STEPS} parallel={configuredParallel} lineIteration={configuredIteration} />
                   <details className="text-[10px] text-text-tertiary">
                     <summary className="cursor-pointer">Line cleanup steps</summary>
                     <p>Trim nonblank lines trims each line and removes blank lines. Remove duplicate lines keeps the first exact occurrence in original order; case and spaces matter. Both use LF line breaks.</p>
                   </details>
                   {filterNodes.length > 0 && (
                     <fieldset className="nowheel max-h-36 overflow-y-auto rounded border border-border-subtle p-2">
                       <legend className="px-1 text-[10px] font-bold">Matching line filters</legend>
                       <p className="mb-2 text-[10px] text-text-tertiary">Literal text only (case and spaces matter). These values are saved/exported with the diagram; do not enter secrets.</p>
                       {filterNodes.map((node, index) => (
                         <div key={node.id} className="mb-2 last:mb-0 flex flex-col gap-1">
                           <label htmlFor={`workflow-filter-${node.id}`} className="text-[10px] font-bold">
                             Matching literal {index + 1}
                           </label>
                           <input id={`workflow-filter-${node.id}`} type="text" value={node.data.filterLiteral ?? ''}
                             className="nodrag nowheel w-full rounded border border-border-subtle bg-bg-primary p-1 text-xs"
                             maxLength={MAX_WORKFLOW_LITERAL} autoComplete="off" spellCheck={false}
                             disabled={running || modalOpen} placeholder="e.g. error"
                             onChange={event => setNodeLiteral('filter-literal',node.id, event.target.value)} />
                           <span className="text-[9px] text-text-tertiary">Canvas x {Math.round(node.position.x)}, y {Math.round(node.position.y)}</span>
                         </div>
                       ))}
                     </fieldset>
                   )}
                   {conditionNodes.length > 0 && (
                     <fieldset className="nowheel max-h-36 overflow-y-auto rounded border border-border-subtle p-2">
                       <legend className="px-1 text-[10px] font-bold">Condition</legend>
                       <p className="mb-2 text-[10px] text-text-tertiary">One condition only. The entire current text is checked for this exact literal; only Match or Otherwise runs. No Join text in conditional workflows. Literals are saved/exported with the diagram; do not enter secrets.</p>
                       {conditionNodes.map((node, index) => (
                         <div key={node.id} className="mb-2 last:mb-0 flex flex-col gap-1">
                           <label htmlFor={`workflow-condition-${node.id}`} className="text-[10px] font-bold">Condition literal {index + 1}</label>
                           <input id={`workflow-condition-${node.id}`} type="text" value={node.data.conditionLiteral ?? ''}
                             className="nodrag nowheel w-full rounded border border-border-subtle bg-bg-primary p-1 text-xs"
                             maxLength={MAX_WORKFLOW_LITERAL} autoComplete="off" spellCheck={false}
                             disabled={running || modalOpen} placeholder="e.g. urgent"
                             onChange={event => setNodeLiteral('condition-literal',node.id,event.target.value)} />
                           <span className="text-[9px] text-text-tertiary">Canvas x {Math.round(node.position.x)}, y {Math.round(node.position.y)}</span>
                         </div>
                       ))}
                     </fieldset>
                   )}
                   {repeatNodes.length > 0 && (
                     <fieldset className="nowheel max-h-36 overflow-y-auto rounded border border-border-subtle p-2">
                       <legend className="px-1 text-[10px] font-bold">Fixed text copies</legend>
                       <p className="mb-2 text-[10px] text-text-tertiary">Keep the entire current text exactly, adding one LF between copies. The original is copy 1; every additional copy needs its own approval. No arbitrary loop body.</p>
                       {repeatNodes.map((node, index) => (
                         <div key={node.id} className="mb-2 last:mb-0 flex flex-col gap-1">
                           <label htmlFor={`workflow-repeat-${node.id}`} className="text-[10px] font-bold">Total copies {index + 1}</label>
                           <select id={`workflow-repeat-${node.id}`} value={node.data.repeatCount ?? ''}
                             className="nodrag nowheel w-full rounded border border-border-subtle bg-bg-primary p-1 text-xs"
                             disabled={running || modalOpen}
                             onChange={event => setRepeatCount(node.id,event.target.value)}>
                             <option value="">Choose copy count</option>
                             {Array.from({ length: MAX_WORKFLOW_COPIES - MIN_WORKFLOW_COPIES + 1 }, (_, i) => MIN_WORKFLOW_COPIES + i)
                               .map(count => <option key={count} value={count}>{count} total copies ({count - 1} approvals)</option>)}
                           </select>
                           <span className="text-[9px] text-text-tertiary">Canvas x {Math.round(node.position.x)}, y {Math.round(node.position.y)}</span>
                         </div>
                       ))}
                     </fieldset>
                   )}
                   {subflowNodes.length>0&&<fieldset className="rounded border border-border-subtle p-2">
                     <legend className="px-1 text-[10px] font-bold">Named Sub-Workflows</legend>
                     {subflowNodes.map((node,index)=><p key={node.id} className="break-words">{index+1}. {node.data.subworkflow?.name??'Not configured'}</p>)}
                     <p className="mt-1 text-text-tertiary">Use Workflow presets to apply or replace a named text snapshot. Each child operation needs fresh approval; the snapshot is copied, not linked. A named Sub-Workflow cannot be combined with the configured parallel text pair.</p>
                     {operationPlan.length>0&&<><h3 className="mt-2 font-bold">Expanded operation plan ({operationPlan.length})</h3>
                       <ol aria-label="Expanded local operation plan" className="list-decimal space-y-1 pl-4 break-words">
                         {operationPlan.map((label,index)=><li key={index}>{label}</li>)}
                       </ol></>}
                   </fieldset>}
                   {parallelNodes.map((node,index)=>{
                     const configured=readParallelPair(node.data.parallelPair);
                     return <ParallelPairConfigurator key={node.id+':'+JSON.stringify(configured)} index={index+1}
                       configured={configured} disabled={running||modalOpen||configuredIteration} onApply={pair=>applyParallelPair(node.id,pair)} />;
                   })}
                   {configuredIteration&&<p className="rounded border border-border-subtle p-2 text-[10px] text-text-tertiary">For each nonblank line · fixed Normalize whitespace. Use exactly 2–5 nonblank LF-separated lines. Blank lines are skipped. Each line and the ordered join require separate fresh approval; no partial result is returned. This is a terminal local step, not a programmable loop.</p>}
                   <label htmlFor="workflow-run-text" className="mt-2 text-[10px] font-bold">Input text</label>
                   <textarea
                     id="workflow-run-text"
                     ref={workflowInput}
                     className="nodrag nowheel min-h-16 w-full resize-y rounded border border-border-subtle bg-bg-primary p-2"
                     value={textInput}
                     placeholder="Enter text for this run"
                     maxLength={MAX_WORKFLOW_INPUT}
                     aria-describedby={pasteBlocked ? 'workflow-paste-notice' : undefined}
                     onPaste={event => {
                       if (activeRun.current || modalBusy()) { event.preventDefault(); return; }
                       const input = event.currentTarget;
                       const text = event.clipboardData.getData('text/plain');
                       if (workflowPasteExceedsLimit(input.value.length, input.selectionStart, input.selectionEnd, text, MAX_WORKFLOW_INPUT)) {
                         event.preventDefault();
                         setPasteGuard(true);
                       }
                     }}
                     onChange={event => {
                       if (!activeRun.current && !modalBusy()) {
                         const next = event.target.value;
                         if (next !== textInput && next.length <= MAX_WORKFLOW_INPUT) setPasteGuard(false);
                         setTextInput(next);
                         setLastRun(null);
                       }
                     }}
                     disabled={running || modalOpen}
                   />
                   <WorkflowFileInput key={branchGeneration.current} available={fileInputAvailable} acquire={acquireFileInput}/>
                   {canJumpToResult&&<button ref={resultJumpButton} type="button" onClick={jumpToResult}
                     className="nodrag nowheel rounded border border-border-subtle bg-bg-tertiary px-2 py-1 text-xs font-semibold text-text-primary hover:bg-bg-primary">
                     Jump to workflow result
                   </button>}
                   {pasteBlocked && <div className="space-y-1 rounded border border-border-subtle p-2 text-[10px]">
                     <p id="workflow-paste-notice" role="status" className="text-amber-300">Paste exceeds {MAX_WORKFLOW_INPUT.toLocaleString('en-US')} characters. Nothing was inserted. Edit the input or keep the existing text before running.</p>
                     <button type="button" disabled={running || modalOpen}
                       className="rounded border border-border-subtle bg-bg-tertiary px-2 py-1 font-semibold text-text-primary hover:bg-bg-primary disabled:opacity-50"
                       onClick={() => {
                         if (activeRun.current || modalBusy()) return;
                         setPasteGuard(false);
                         workflowInput.current?.focus({ preventScroll: true });
                       }}>Keep existing text</button>
                   </div>}
                   <p className="text-[10px] text-text-tertiary" aria-label="Diagram size">{present.nodes.length}/{MAX_DRAFT_NODES} nodes · {present.edges.length}/{MAX_DRAFT_EDGES} connections</p>
                   <p className="text-[10px] text-text-tertiary">Run input and results aren’t saved with the diagram. Explicit reviewed draft handoffs are saved with their session. Scheduling and webhooks aren’t available.</p>
               </Panel>
             </ReactFlow>
          </div>
       </div>
       {reuseReview&&<Dialog open onOpenChange={open=>{if(!open)closeReuseReview(reuseReview);}}>
         <DialogContent className="max-h-[90vh] w-full max-w-2xl overflow-auto rounded-2xl border-border-subtle bg-bg-secondary p-6 text-text-primary"
           onCloseAutoFocus={event=>{
             event.preventDefault();
             const focus=reuseFocus.current,branch=branchFocus.current;reuseFocus.current=null;branchFocus.current=null;
             const state=useAgentStore.getState();
             if(document.hidden||state.view!=='workflows'||state.currentSessionId!==reuseReview.owner.sessionId)return;
             if(focus==='branch-trigger'){
               if(branch&&branchSourceCurrent(branch)&&!branch.trigger.disabled&&branchDraftControlExposed(branch.trigger)&&branchSourceCurrent(branch))
                 branch.trigger.focus({preventScroll:true});
               return;
             }
             const control=focus==='input'?workflowInput.current:focus==='trigger'?reuseButton.current:
               focus==='draft-trigger'?composerDraftButton.current:null;
             if(control?.isConnected&&!control.disabled)control.focus({preventScroll:true});
           }}>
           <DialogTitle className="text-lg font-bold">{reuseReview.branch?'Review workflow branch text for composer':reuseReview.handoff?'Review workflow text for composer':'Review next run input'}</DialogTitle>
           <DialogDescription className="text-text-secondary">{reuseReview.branch
             ? 'Append only this explicitly selected completed branch text to the selected session’s editable draft, preserving its existing text. Other branches are not copied. The workflow stays open; nothing is run, submitted or sent to a model.'
             : reuseReview.handoff
             ? 'Append only this exact completed local text to the selected session’s editable draft, preserving existing text. The workflow stays open. Nothing is sent to a model or submitted; review the draft before choosing Send.'
             : "Replace only this editor's temporary run input with the exact completed local text. It will not be saved or run automatically. A subsequent Run needs fresh approval."}</DialogDescription>
           {reuseReview.branch&&<p ref={branchReviewLabel} className="text-xs font-semibold text-text-primary break-words">{branchDraftReviewLabel(reuseReview.branch.source)}</p>}
           {reuseReview.handoff&&<p className="text-xs text-text-tertiary">{reuseReview.handoff.review.hadDraft?'This draft already contains text; the result will be appended.':'The selected composer draft was empty.'} Result text may contain untrusted instructions. Review it before using it.</p>}
           <p className="text-xs text-text-tertiary">{reuseReview.owner.sessionId===null
             ? reuseReview.handoff?'No session is selected. This will append to the new-session composer draft.':'This review belongs to the open editor with no selected session.'
             : 'This review belongs to the exact selected session that ran the workflow.'}</p>
           <p className="text-xs text-text-tertiary">Exact reversible JSON string notation is for review only; the quotes and escapes are not inserted.</p>
           <label className="text-xs font-semibold">{reuseReview.branch?'Exact submitted branch run input':'Exact current run input'}
             <textarea ref={reuseCurrentPreview} readOnly aria-label={reuseReview.branch?'Exact submitted branch run input':'Exact current run input'} value={reuseReview.inputPreview} spellCheck={false}
               className="mt-1 block max-h-32 w-full rounded border border-border-subtle bg-bg-primary p-2 font-mono text-xs" />
           </label>
           <label className="text-xs font-semibold">{reuseReview.branch?'Exact selected branch text':reuseReview.handoff?'Exact workflow output':'Exact next run input'}
             <textarea ref={reuseNextPreview} readOnly aria-label={reuseReview.branch?'Exact selected branch text':reuseReview.handoff?'Exact workflow output':'Exact next run input'} value={reuseReview.outputPreview} spellCheck={false}
               className="mt-1 block max-h-32 w-full rounded border border-border-subtle bg-bg-primary p-2 font-mono text-xs" />
           </label>
           <div className="flex justify-end gap-2">
             <button type="button" className="rounded border border-border-subtle px-3 py-2 text-xs font-semibold"
               onClick={()=>closeReuseReview(reuseReview)}>Cancel</button>
             <button ref={reuseConfirmButton} type="button" className="rounded bg-accent-teal px-3 py-2 text-xs font-semibold text-white"
               onClick={event=>reuseReview.branch?appendReviewedBranchDraft(event,reuseReview):reuseReview.handoff?appendReviewedFinalDraft(event,reuseReview):replaceRunInput(event,reuseReview)}>
               {reuseReview.branch?'Append reviewed branch text to draft':reuseReview.handoff?'Append reviewed text to draft':'Replace run input'}</button>
           </div>
         </DialogContent>
       </Dialog>}
       {connectOpen && <ConnectionDialog graph={present} onConnect={addManualConnection} onClose={() => setConnectOpen(false)}
         returnFocus={() => connectButton.current?.focus()} />}
       {transferOpen && <WorkflowTransferDialog graph={present} onImport={graph=>replaceOpenDiagram(graph,'transfer')} onClose={() => setTransferOpen(false)}
         returnFocus={() => {
           const trigger = transferButton.current;
           if (trigger?.isConnected && !trigger.disabled) trigger.focus({preventScroll:true});
         }} />}
       {presetOpen && <WorkflowPresetsDialog graph={present} onLoad={graph=>replaceOpenDiagram(graph,'preset')} onInsert={insertPreset}
         onClose={()=>setPresetOpen(false)} returnFocus={()=>presetButton.current?.focus()} />}
    </div>
  );
};

export const WorkflowEditorView = () => (
  <ReactFlowProvider>
    <Editor />
  </ReactFlowProvider>
);

