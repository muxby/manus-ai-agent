


import React, { useCallback, useState } from 'react';
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  applyNodeChanges,
  applyEdgeChanges,
  addEdge,
  NodeChange,
  EdgeChange,
  Edge,
  Connection,
  Panel,
  ReactFlowProvider
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';

import { nodeTypes } from './CustomNodes';
import { MessageSquare, Terminal, GitBranch, Repeat, SplitSquareHorizontal, Workflow, Play, Save, Settings2, Undo2, Redo2 } from 'lucide-react';
import { useAgentStore } from '../../store/useAgentStore';

const initialNodes = [
  { id: '1', type: 'UserMessage', position: { x: 250, y: 50 }, data: { label: 'Ask for instructions' } },
  { id: '2', type: 'ToolCall', position: { x: 250, y: 150 }, data: { label: 'Read README.md' } },
];
const initialEdges = [
  { id: 'e1-2', source: '1', target: '2', animated: true },
];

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
  const [nodes, setNodes] = useState<any[]>(initialNodes);
  const [edges, setEdges] = useState<any[]>(initialEdges);
  const { setView } = useAgentStore();

  const onNodesChange = useCallback(
    (changes: NodeChange[]) => setNodes((nds) => applyNodeChanges(changes, nds) as any),
    []
  );

  const onEdgesChange = useCallback(
    (changes: EdgeChange[]) => setEdges((eds) => applyEdgeChanges(changes, eds)),
    []
  );

  const onConnect = useCallback(
    (params: Connection) => setEdges((eds) => addEdge(params, eds)),
    []
  );

  const onDrop = useCallback(
    (event: React.DragEvent) => {
      event.preventDefault();

      const type = event.dataTransfer.getData('application/reactflow');
      if (!type) return;

      const position = { x: event.clientX - 300, y: event.clientY - 100 }; // rough offset approximation
      const newNode = {
        id: `node_${Date.now()}`,
        type,
        position,
        data: { label: `New ${type}` },
      };

      setNodes((nds) => nds.concat(newNode as any));
    },
    []
  );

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
                <p className="text-[10px] text-text-tertiary">Unsaved changes • Last run 10m ago</p>
             </div>
          </div>
          <div className="flex items-center gap-2">
             <button className="p-2 hover:bg-bg-tertiary rounded text-text-tertiary transition-colors" title="Undo"><Undo2 size={16}/></button>
             <button className="p-2 hover:bg-bg-tertiary rounded text-text-tertiary transition-colors" title="Redo"><Redo2 size={16}/></button>
             <div className="w-px h-6 bg-border-subtle mx-1" />
             <button className="flex items-center gap-2 bg-text-primary hover:bg-text-secondary text-bg-primary font-bold py-1.5 px-3 rounded-lg text-xs transition-colors shadow-sm">
                <Save size={14}/> Save
             </button>
             <button className="flex items-center gap-2 bg-accent-teal hover:bg-accent-teal/90 text-white font-bold py-1.5 px-3 rounded-lg text-xs transition-colors shadow-lg shadow-accent-teal/20">
                <Play size={14}/> Run Now
             </button>
             <button className="p-2 hover:bg-bg-tertiary rounded text-text-tertiary transition-colors ml-2" onClick={() => setView('workspace')}>
                Close
             </button>
          </div>
       </div>

       <div className="flex-1 flex overflow-hidden">
          <Sidebar />
          <div className="flex-1 h-full" style={{ background: '#0a0a0a' }}>
             <ReactFlow
               nodes={nodes}
               edges={edges}
               onNodesChange={onNodesChange}
               onEdgesChange={onEdgesChange}
               onConnect={onConnect}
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
                   <label className="flex items-center justify-between text-[10px]">
                     Type:
                     <select className="bg-bg-primary border border-border-subtle rounded outline-none p-0.5">
                       <option>Manual</option>
                       <option>Schedule (Cron)</option>
                       <option>Webhook</option>
                     </select>
                   </label>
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

