import React, { useCallback, useMemo, useReducer, useState } from 'react';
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
import { MessageSquare, Terminal, GitBranch, Repeat, SplitSquareHorizontal, Workflow, Play, Save, Settings2, Undo2, Redo2 } from 'lucide-react';
import { useAgentStore } from '../../store/useAgentStore';

import {
  createHistory, isWorkflowNodeKind, parseDraft, sampleGraph,
  serializeDraft, WORKFLOW_DRAFT_KEY, workflowReducer,
} from './workflowDraft';
import type { WorkflowGraph } from './workflowDraft';

function loadDraft() {
  try {
    const raw = window.localStorage.getItem(WORKFLOW_DRAFT_KEY);
    if (raw === null) return { graph: sampleGraph, saved: null, error: '' };
    const graph = parseDraft(raw);
    if (graph) return { graph, saved: serializeDraft(graph), error: '' };
  } catch {
    return { graph: sampleGraph, saved: null, error: 'Local storage is unavailable. Showing the sample diagram.' };
  }
  return { graph: sampleGraph, saved: null, error: 'Could not read the saved draft. Showing the sample diagram.' };
}

const Sidebar = () => {
  const onDragStart = (event: React.DragEvent, nodeType: string) => {
    event.dataTransfer.setData('application/reactflow', nodeType);
    event.dataTransfer.effectAllowed = 'move';
  };

  const steps = [
    { type: 'UserMessage', label: 'User Message', icon: MessageSquare, color: 'text-blue-500' },
    { type: 'ToolCall', label: 'Tool Call', icon: Terminal, color: 'text-purple-500' },
    { type: 'Condition', label: 'Condition', icon: GitBranch, color: 'text-amber-500' },
    { type: 'Loop', label: 'Loop', icon: Repeat, color: 'text-accent-teal' },
    { type: 'Parallel', label: 'Parallel Form', icon: SplitSquareHorizontal, color: 'text-pink-500' },
    { type: 'SubWorkflow', label: 'Sub-Workflow', icon: Workflow, color: 'text-slate-500' },
  ];

  return (
    <div className="w-64 bg-bg-secondary border-r border-border-subtle p-4 flex flex-col gap-4">
       <div className="font-bold text-sm tracking-tight border-b border-border-subtle pb-2">Step Library</div>
       <div className="flex flex-col gap-2">
         {steps.map(s => (
           <div
             key={s.type}
             className="flex items-center gap-3 p-3 bg-bg-primary border border-border-subtle rounded-lg cursor-grab hover:border-accent-purple/50 transition-colors"
             onDragStart={(e) => onDragStart(e, s.type)}
             draggable
           >
              <s.icon size={16} className={s.color} />
              <span className="text-xs font-semibold">{s.label}</span>
           </div>
         ))}
       </div>
    </div>
  );
};

const Editor = () => {
  const [loaded] = useState(loadDraft);
  const [{ present, past, future }, dispatch] = useReducer(workflowReducer, loaded.graph, createHistory);
  const [saved, setSaved] = useState(loaded.saved);
  const [error, setError] = useState(loaded.error);
  const setView = useAgentStore(state => state.setView);
  const { screenToFlowPosition } = useReactFlow<WorkflowGraph['nodes'][number], WorkflowGraph['edges'][number]>();
  const serialized = useMemo(() => serializeDraft(present), [present]);
  const dirty = serialized !== (saved ?? serializeDraft(sampleGraph));
  const status = error || (dirty ? 'Unsaved changes' : saved !== null ? 'Saved on this device' : 'Sample diagram · Not saved');

  const onDrop = useCallback(
    (event: React.DragEvent) => {
      event.preventDefault();
      const type = event.dataTransfer.getData('application/reactflow');
      if (!isWorkflowNodeKind(type)) return;

      const position = screenToFlowPosition({ x: event.clientX, y: event.clientY });
      dispatch({
        type: 'add',
        node: { id: `node_${crypto.randomUUID()}`, type, position, data: { label: `New ${type}` } },
      });
    },
    [screenToFlowPosition],
  );

  const save = () => {
    try {
      window.localStorage.setItem(WORKFLOW_DRAFT_KEY, serialized);
      setSaved(serialized);
      setError('');
    } catch {
      setError('Could not save on this device. Your diagram is still open.');
    }
  };

  const close = () => {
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
                <h1 className="text-sm font-bold">Data Extraction Pipeline</h1>
                <p role="status" className="text-[10px] text-text-tertiary">{status}</p>
             </div>
          </div>
          <div className="flex items-center gap-2">
             <button className="p-2 hover:bg-bg-tertiary rounded text-text-tertiary transition-colors disabled:opacity-50" title="Undo" aria-label="Undo" disabled={!past.length} onClick={() => dispatch({ type: 'undo' })}><Undo2 size={16}/></button>
             <button className="p-2 hover:bg-bg-tertiary rounded text-text-tertiary transition-colors disabled:opacity-50" title="Redo" aria-label="Redo" disabled={!future.length} onClick={() => dispatch({ type: 'redo' })}><Redo2 size={16}/></button>
             <div className="w-px h-6 bg-border-subtle mx-1" />
             <button className="flex items-center gap-2 bg-text-primary hover:bg-text-secondary text-bg-primary font-bold py-1.5 px-3 rounded-lg text-xs transition-colors shadow-sm" onClick={save}>
                <Save size={14}/> Save
             </button>
             <button className="flex items-center gap-2 bg-accent-teal hover:bg-accent-teal/90 text-white font-bold py-1.5 px-3 rounded-lg text-xs transition-colors shadow-lg shadow-accent-teal/20 disabled:opacity-50" disabled title="Workflow execution is not yet available">
                <Play size={14}/> Run Now
             </button>
             <button className="p-2 hover:bg-bg-tertiary rounded text-text-tertiary transition-colors ml-2" onClick={close}>
                Close
             </button>
          </div>
       </div>

       <div className="flex-1 flex overflow-hidden">
          <Sidebar />
          <div className="flex-1 h-full" style={{ background: '#0a0a0a' }}>
             <ReactFlow
               nodes={present.nodes}
               edges={present.edges}
               onNodesChange={changes => dispatch({ type: 'nodes', changes })}
               onEdgesChange={changes => dispatch({ type: 'edges', changes })}
               onConnect={connection => dispatch({ type: 'connect', connection })}
               onDelete={({ nodes, edges }) => dispatch({
                 type: 'delete', nodeIds: nodes.map(node => node.id), edgeIds: edges.map(edge => edge.id),
               })}
               onDrop={onDrop}
               onDragOver={onDragOver}
               nodeTypes={nodeTypes}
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
                     <Settings2 size={14}/> Trigger Configuration
                   </div>
                   <p className="text-[10px]">Execution, schedules, and webhooks aren’t available. You can edit and save this diagram locally.</p>
               </Panel>
             </ReactFlow>
          </div>
       </div>
    </div>
  );
};

export const WorkflowEditorView = () => (
  <ReactFlowProvider>
    <Editor />
  </ReactFlowProvider>
);

