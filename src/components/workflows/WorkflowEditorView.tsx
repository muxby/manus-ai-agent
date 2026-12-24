import React, { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  Panel,
  ReactFlowProvider,
  useReactFlow,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';

import { nodeTypes } from './CustomNodes';
import { WorkflowTransferDialog } from './WorkflowTransferDialog';
import { MessageSquare, Terminal, GitBranch, Repeat, SplitSquareHorizontal, Workflow, Play, Square, Save, Settings2, Undo2, Redo2, AlignLeft, Link2 } from 'lucide-react';
import { useAgentStore } from '../../store/useAgentStore';

import {
  createHistory, isWorkflowNodeKind, sampleGraph, loadStoredDraft, saveStoredDraft, clearUnreadableDraft,
  serializeDraft, workflowReducer, MAX_DRAFT_NODES, MAX_DRAFT_EDGES, MAX_DRAFT_POSITION, validDraftPosition,
} from './workflowDraft';
import type { WorkflowGraph } from './workflowDraft';
import { MAX_WORKFLOW_INPUT, MAX_WORKFLOW_STEPS, startTextWorkflow, validateTextWorkflow } from './textWorkflow';

type WorkflowRun = ReturnType<typeof startTextWorkflow>;
type WorkflowOutcome = Awaited<WorkflowRun['outcome']>;

function loadDraft() {
  try { return loadStoredDraft(window.localStorage); }
  catch { return { graph: sampleGraph, saved: null, error: 'Local storage is unavailable. Showing the sample diagram.', rejected: false }; }
}

const Sidebar = ({ disabled }: { disabled: boolean }) => {
  const onDragStart = (event: React.DragEvent, nodeType: string) => {
    if (disabled) { event.preventDefault(); return; }
    event.dataTransfer.setData('application/reactflow', nodeType);
    event.dataTransfer.effectAllowed = 'move';
  };

  const steps = [
    { type: 'UserMessage', label: 'Text input', icon: MessageSquare, color: 'text-blue-500' },
    { type: 'NormalizeWhitespace', label: 'Normalize whitespace', icon: AlignLeft, color: 'text-accent-teal' },
    { type: 'CreateSlug', label: 'Create slug', icon: Link2, color: 'text-pink-500' },
    { type: 'JoinText', label: 'Join text', icon: Link2, color: 'text-accent-teal' },
    { type: 'ToolCall', label: 'Word count', icon: Terminal, color: 'text-purple-500' },
    { type: 'Condition', label: 'Condition', icon: GitBranch, color: 'text-amber-500', diagramOnly: true },
    { type: 'Loop', label: 'Loop', icon: Repeat, color: 'text-accent-teal', diagramOnly: true },
    { type: 'Parallel', label: 'Parallel Form', icon: SplitSquareHorizontal, color: 'text-pink-500', diagramOnly: true },
    { type: 'SubWorkflow', label: 'Sub-Workflow', icon: Workflow, color: 'text-slate-500', diagramOnly: true },
  ];

  return (
    <aside aria-label="Step Library" className="w-64 shrink-0 overflow-y-auto bg-bg-secondary border-r border-border-subtle p-4 flex flex-col gap-4">
       <div className="font-bold text-sm tracking-tight border-b border-border-subtle pb-2">Step Library</div>
       <div className="flex flex-col gap-2">
         {steps.map(s => (
           <div
             key={s.type}
             className="flex items-center gap-3 p-3 bg-bg-primary border border-border-subtle rounded-lg cursor-grab hover:border-accent-purple/50 transition-colors"
             onDragStart={(e) => onDragStart(e, s.type)}
             draggable={!disabled}
             aria-disabled={disabled}
           >
              <s.icon size={16} className={s.color} />
              <span className="text-xs font-semibold">{s.label}</span>
              {s.diagramOnly && <span className="ml-auto text-[9px] text-text-tertiary">Diagram only</span>}
           </div>
         ))}
       </div>
    </aside>
  );
};

const Editor = () => {
  const [loaded] = useState(loadDraft);
  const [{ present, past, future }, dispatch] = useReducer(workflowReducer, loaded.graph, createHistory);
  const [saved, setSaved] = useState(loaded.saved);
  const [error, setError] = useState(loaded.error);
  const [rejectedDraft, setRejectedDraft] = useState(loaded.rejected);
  const [textInput, setTextInput] = useState('');
  const [running, setRunning] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false);
  const [fitAfterImport, setFitAfterImport] = useState(false);
  const [progress, setProgress] = useState<{ step: number; total: number; label: string } | null>(null);
  const [lastRun, setLastRun] = useState<{
    diagram: string;
    submittedText: string;
    outcome: WorkflowOutcome;
  } | null>(null);
  const activeRun = useRef<WorkflowRun | null>(null);
  const stopRequested = useRef<WorkflowRun | null>(null);
  useEffect(() => () => {
    activeRun.current?.stop();
    activeRun.current = null;
    stopRequested.current = null;
  }, []);
  const setView = useAgentStore(state => state.setView);
  const { screenToFlowPosition, fitView } = useReactFlow<WorkflowGraph['nodes'][number], WorkflowGraph['edges'][number]>();
  useEffect(() => {
    if (!fitAfterImport) return;
    const frame = requestAnimationFrame(() => {
      void fitView();
      setFitAfterImport(false);
    });
    return () => cancelAnimationFrame(frame);
  }, [fitAfterImport, present, fitView]);
  const serialized = useMemo(() => serializeDraft(present), [present]);
  // Editing a diagram invalidates previous output permanently. Undoing the
  // edit restores the diagram, not an old run result.
  useEffect(() => {
    setLastRun(previous => previous && previous.diagram !== serialized ? null : previous);
  }, [serialized]);
  const graphProblem = useMemo(() => validateTextWorkflow(present), [present]);
  const result = lastRun?.diagram === serialized && lastRun.submittedText === textInput ? lastRun.outcome : null;
  const canRun = !running && !graphProblem && Boolean(textInput.trim());
  const dirty = serialized !== (saved ?? serializeDraft(sampleGraph));
  const status = error || (dirty ? 'Unsaved changes' : saved !== null ? 'Saved on this device' : 'Sample diagram · Not saved');

  const onDrop = useCallback(
    (event: React.DragEvent) => {
      event.preventDefault();
      const type = event.dataTransfer.getData('application/reactflow');
      if (activeRun.current || !isWorkflowNodeKind(type)) return;

      if (present.nodes.length >= MAX_DRAFT_NODES) {
        setError('Diagram limit: remove a node before adding another.');
        return;
      }
      const position = screenToFlowPosition({ x: event.clientX, y: event.clientY });
      if (!validDraftPosition(position)) { setError('Choose a position within the diagram bounds.'); return; }
      setError('');
      dispatch({
        type: 'add',
        node: { id: `node_${crypto.randomUUID()}`, type, position, data: { label: `New ${type}` } },
      });
    },
    [screenToFlowPosition, present.nodes.length],
  );

  const editWhileIdle = (action: Parameters<typeof workflowReducer>[1]) => {
    if (!activeRun.current) dispatch(action);
  };

  const save = () => {
    if (activeRun.current) return;
    try {
      const result = saveStoredDraft(window.localStorage, present, rejectedDraft);
      if ('message' in result) { setError(result.message); return; }
      setSaved(result.json);
      setRejectedDraft(false);
      setError('');
    } catch {
      setError('Could not save on this device. Your diagram is still open.');
    }
  };

  const clearRejected = () => {
    if (!rejectedDraft || activeRun.current ||
        !window.confirm('Clear the unreadable saved diagram? The open diagram will not change.')) return;
    try {
      const result = clearUnreadableDraft(window.localStorage);
      if ('message' in result) { setError(result.message); return; }
      setSaved(null);
      setRejectedDraft(false);
      setError('');
    } catch {
      setError('Could not clear the saved draft. Your open diagram is unchanged.');
    }
  };

  const run = async () => {
    if (activeRun.current || transferOpen || !canRun) return;
    setLastRun(null);
    setStopping(false);
    stopRequested.current = null;
    const job = startTextWorkflow(present, textInput, setProgress);
    activeRun.current = job;
    setRunning(true);
    const outcome = await job.outcome;
    if (activeRun.current !== job) return;
    const stopped = stopRequested.current === job;
    activeRun.current = null;
    stopRequested.current = null;
    setRunning(false);
    setStopping(false);
    setProgress(null);
    setLastRun({ diagram: serialized, submittedText: textInput,
      outcome: stopped ? { status: 'cancelled' } : outcome });
  };

  const stopRun = () => {
    const job = activeRun.current;
    if (!job || stopRequested.current === job) return;
    stopRequested.current = job;
    setStopping(true);
    job.stop();
  };

  const importDiagram = (graph: WorkflowGraph) => {
    if (activeRun.current) return;
    dispatch({ type: 'replace', graph });
    setTextInput('');
    setLastRun(null);
    setProgress(null);
    setError('');
    setTransferOpen(false);
    setFitAfterImport(true);
  };

  const close = () => {
    if (activeRun.current) return;
    if (dirty && !window.confirm('Discard unsaved changes to this workflow?')) return;
    setView('workspace');
  };

  const onDragOver = useCallback((event: React.DragEvent) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
  }, []);

  return (
    <div className="flex-1 flex flex-col h-full bg-bg-primary h-screen w-full">
       <div className="h-14 border-b border-border-subtle flex justify-between items-center px-4 bg-bg-secondary shrink-0">
          <div className="flex items-center gap-4">
             <Workflow size={20} className="text-accent-teal" />
             <div>
                <h1 className="text-sm font-bold">Local text workflow</h1>
                <p role="status" className="text-[10px] text-text-tertiary">{status}</p>
             </div>
          </div>
          <div className="flex items-center gap-2">
             <button className="p-2 hover:bg-bg-tertiary rounded text-text-tertiary transition-colors disabled:opacity-50" title="Undo" aria-label="Undo" disabled={running || !past.length} onClick={() => editWhileIdle({ type: 'undo' })}><Undo2 size={16}/></button>
             <button className="p-2 hover:bg-bg-tertiary rounded text-text-tertiary transition-colors disabled:opacity-50" title="Redo" aria-label="Redo" disabled={running || !future.length} onClick={() => editWhileIdle({ type: 'redo' })}><Redo2 size={16}/></button>
             <div className="w-px h-6 bg-border-subtle mx-1" />
             <button className="p-2 hover:bg-bg-tertiary rounded text-text-tertiary text-xs font-semibold disabled:opacity-50"
               disabled={running} onClick={() => { if (!activeRun.current) setTransferOpen(true); }}>Transfer diagram</button>
             <button className="flex items-center gap-2 bg-text-primary hover:bg-text-secondary text-bg-primary font-bold py-1.5 px-3 rounded-lg text-xs transition-colors shadow-sm disabled:opacity-50" disabled={running} onClick={save}>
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
             <button className="p-2 hover:bg-bg-tertiary rounded text-text-tertiary transition-colors ml-2 disabled:opacity-50" disabled={running} onClick={close}>
                Close
             </button>
          </div>
       </div>

       {rejectedDraft && (
         <div role="alert" className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border-subtle bg-bg-secondary px-4 py-2 text-xs text-text-secondary">
           <span>The unreadable saved draft was not modified. Save explicitly replaces it, or clear it without changing the open diagram.</span>
           <button type="button" className="rounded border border-border-subtle px-3 py-1 font-semibold text-text-primary hover:bg-bg-tertiary disabled:opacity-50"
             disabled={running} onClick={clearRejected}>Clear unreadable draft</button>
         </div>
       )}
       <div className="flex-1 flex overflow-hidden">
          <Sidebar disabled={running} />
          <div className="flex-1 h-full" style={{ background: '#0a0a0a' }}>
             <ReactFlow
               nodes={present.nodes}
               edges={present.edges}
               onNodesChange={changes => editWhileIdle({ type: 'nodes', changes })}
               onEdgesChange={changes => editWhileIdle({ type: 'edges', changes })}
               onConnect={connection => {
                 if (activeRun.current) return;
                 if (present.edges.length >= MAX_DRAFT_EDGES) { setError('Diagram limit: remove a connection before adding another.'); return; }
                 setError('');
                 editWhileIdle({ type: 'connect', connection });
               }}
               onDelete={({ nodes, edges }) => editWhileIdle({
                 type: 'delete', nodeIds: nodes.map(node => node.id), edgeIds: edges.map(edge => edge.id),
               })}
               onDrop={onDrop}
               onDragOver={onDragOver}
               nodeTypes={nodeTypes}
               nodeExtent={[[-MAX_DRAFT_POSITION, -MAX_DRAFT_POSITION], [MAX_DRAFT_POSITION, MAX_DRAFT_POSITION]]}
               nodesDraggable={!running}
               nodesConnectable={!running}
               deleteKeyCode={running ? null : 'Backspace'}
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

               <Panel position="top-right" className="bg-bg-secondary border border-border-subtle p-2 rounded-lg shadow-xl shadow-black/50 text-xs font-mono text-text-secondary flex flex-col gap-1 w-64">
                   <div className="font-bold border-b border-border-subtle/50 pb-1 mb-1 flex items-center gap-2">
                     <Settings2 size={14}/> Manual workflow
                   </div>
                   <p id="workflow-run-requirements" className="text-[10px]">
                     {graphProblem || `Up to ${MAX_WORKFLOW_STEPS} local steps. Fork text into branches; only Join text may receive two parents, one at First and one at Second. A join inserts one line break. Word count ends its branch. Steps run one-by-one with approval; no AI model is used.`}
                   </p>
                   <label htmlFor="workflow-run-text" className="mt-2 text-[10px] font-bold">Input text</label>
                   <textarea
                     id="workflow-run-text"
                     className="nodrag nowheel min-h-16 w-full resize-y rounded border border-border-subtle bg-bg-primary p-2"
                     value={textInput}
                     placeholder="Enter text for this run"
                     maxLength={MAX_WORKFLOW_INPUT}
                     onChange={event => { if (!activeRun.current) { setTextInput(event.target.value); setLastRun(null); } }}
                     disabled={running}
                   />
                   <p role="status" className="break-words text-[10px]">
                     {stopping ? 'Stopping workflow…' : running ? (progress ? `Step ${progress.step} of ${progress.total}: ${progress.label}. Waiting for approval or a result.` : 'Preparing workflow…') :
                       result?.status === 'done' ? `Word count: ${result.words}` :
                       result?.status === 'cancelled' ? 'Workflow cancelled. No result was produced.' :
                       result?.status === 'failed' ? result.message :
                       result?.status === 'branches' ? `Workflow completed with ${result.outputs.length} branch outputs.` :
                       result?.status === 'text' ? 'Workflow completed.' : ''}
                   </p>
                   {result?.status === 'text' && (
                     <pre aria-label="Final text" className="nowheel max-h-28 overflow-auto whitespace-pre-wrap break-all rounded border border-border-subtle bg-bg-primary p-2">
                       {result.output || '(empty text)'}
                     </pre>
                   )}
                   {result?.status === 'branches' && (
                     <div aria-label="Final branch results" className="nowheel max-h-44 overflow-y-auto space-y-2">
                       {result.outputs.map(output => (
                         <section key={output.step} className="rounded border border-border-subtle bg-bg-primary p-2">
                           <p className="text-[10px] font-bold">Step {output.step}: {output.label}</p>
                           {output.status === 'done' ? (
                             <p className="mt-1">Word count: {output.words}</p>
                           ) : (
                             <pre className="mt-1 whitespace-pre-wrap break-all">{output.output || '(empty text)'}</pre>
                           )}
                         </section>
                       ))}
                     </div>
                   )}
                   <p className="text-[10px] text-text-tertiary" aria-label="Diagram size">{present.nodes.length}/{MAX_DRAFT_NODES} nodes · {present.edges.length}/{MAX_DRAFT_EDGES} connections</p>
                   <p className="text-[10px] text-text-tertiary">Run text isn’t saved. Scheduling and webhooks aren’t available.</p>
               </Panel>
             </ReactFlow>
          </div>
       </div>
       {transferOpen && <WorkflowTransferDialog graph={present} onImport={importDiagram} onClose={() => setTransferOpen(false)} />}
    </div>
  );
};

export const WorkflowEditorView = () => (
  <ReactFlowProvider>
    <Editor />
  </ReactFlowProvider>
);

