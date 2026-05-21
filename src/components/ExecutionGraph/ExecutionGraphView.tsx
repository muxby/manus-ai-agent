


import { Canvg } from 'canvg';
import React, { useCallback, useEffect, useState, useMemo } from 'react';
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  applyNodeChanges,
  applyEdgeChanges,
  NodeChange,
  EdgeChange,
  Panel,
  ReactFlowProvider,
  Handle,
  Position,
  useReactFlow,
  Node,
  Edge
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import dagre from '@dagrejs/dagre';
import mermaid from 'mermaid';
import { BrainCircuit, TerminalSquare, Search, GitBranch, Star, Code2, Globe, FileCode, CheckCircle2, XCircle } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';

// Custom Nodes

const ThoughtNode: React.FC<any> = ({ data }) => (
  <motion.div initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ type: 'spring', damping: 20 }} className="min-w-[200px] bg-bg-secondary border-2 border-accent-purple rounded-xl p-3 shadow-lg flex flex-col gap-2 relative pointer-events-auto">
    <Handle type="target" position={Position.Top} className="opacity-0" />
    <div className="flex items-center gap-2 text-accent-purple font-bold text-xs uppercase tracking-widest">
      <BrainCircuit size={14} /> Thought
    </div>
    <div className="text-sm font-medium text-text-secondary italic line-clamp-3 leading-relaxed">
      "{data.text}"
    </div>
    <Handle type="source" position={Position.Bottom} className="opacity-0" />
  </motion.div>
);

const ToolCallNode: React.FC<any> = ({ data }) => {
  const getAccent = () => {
    switch(data.category) {
      case 'browser': return 'border-l-blue-500 text-blue-500';
      case 'files': return 'border-l-green-500 text-green-500';
      case 'code': return 'border-l-orange-500 text-orange-500';
      case 'network': return 'border-l-red-500 text-red-500';
      default: return 'border-l-accent-purple text-accent-purple';
    }
  };

  const getIcon = () => {
    switch(data.category) {
      case 'browser': return <Globe size={14} />;
      case 'files': return <FileCode size={14} />;
      case 'code': return <Code2 size={14} />;
      default: return <TerminalSquare size={14} />;
    }
  };

  return (
    <motion.div initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ type: 'spring', damping: 20 }} className={`min-w-[180px] bg-bg-secondary shadow-lg rounded-r-xl border border-border-subtle border-l-4 ${getAccent()} p-3 relative pointer-events-auto`}>
      <Handle type="target" position={Position.Top} className="opacity-0" />
      <div className="flex items-center gap-2 font-bold text-xs mb-1">
        {getIcon()} {data.toolName}
      </div>
      <div className="text-[10px] font-mono text-text-tertiary bg-bg-primary/50 p-1.5 rounded truncate">
        {data.input}
      </div>
      <Handle type="source" position={Position.Bottom} className="opacity-0" />
    </motion.div>
  );
};

const ObservationNode: React.FC<any> = ({ data }) => (
  <motion.div initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ type: 'spring', damping: 20 }} className="min-w-[180px] bg-bg-secondary border border-accent-teal rounded-xl p-3 shadow-lg relative pointer-events-auto">
    <Handle type="target" position={Position.Top} className="opacity-0" />
    <div className="flex items-center gap-2 text-accent-teal font-bold text-xs uppercase tracking-widest mb-1">
       {data.success ? <CheckCircle2 size={14} /> : <XCircle size={14} className="text-red-500" />}
       <span className={data.success ? 'text-accent-teal' : 'text-red-500'}>Observation</span>
    </div>
    <div className="text-[10px] font-mono text-text-secondary line-clamp-2">
      {data.result}
    </div>
    <Handle type="source" position={Position.Bottom} className="opacity-0" />
  </motion.div>
);

const DecisionNode: React.FC<any> = ({ data }) => (
  <motion.div initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ type: 'spring', damping: 20 }} className="relative w-32 h-32 flex items-center justify-center rotate-45 bg-bg-secondary border-2 border-amber-500 rounded shadow-lg pointer-events-auto">
    <Handle type="target" position={Position.Top} className="-rotate-45 opacity-0" />
    <div className="-rotate-45 flex flex-col items-center text-center p-2">
      <GitBranch size={16} className="text-amber-500 mb-1" />
      <div className="text-[10px] font-bold text-amber-500 leading-tight">{data.text}</div>
    </div>
    <Handle type="source" position={Position.Bottom} className="-rotate-45 opacity-0" />
  </motion.div>
);

const FinalAnswerNode: React.FC<any> = ({ data }) => (
  <motion.div initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ type: 'spring', damping: 20 }} className="min-w-[200px] bg-bg-secondary border-4 border-accent-purple rounded-xl p-4 shadow-xl shadow-accent-purple/20 flex flex-col gap-2 relative pointer-events-auto">
    <Handle type="target" position={Position.Top} className="opacity-0" />
    <div className="flex items-center gap-2 text-accent-purple font-black text-sm uppercase tracking-widest">
      <Star size={16} className="fill-accent-purple" /> Final Answer
    </div>
    <div className="text-sm font-bold text-text-primary line-clamp-3">
      {data.text}
    </div>
  </motion.div>
);

const nodeTypes = {
  Thought: ThoughtNode,
  ToolCall: ToolCallNode,
  Observation: ObservationNode,
  Decision: DecisionNode,
  FinalAnswer: FinalAnswerNode,
};

const getLayoutedElements = (nodes: Node[], edges: Edge[], direction = 'TB') => {
  const dagreGraph = new dagre.graphlib.Graph();
  dagreGraph.setDefaultEdgeLabel(() => ({}));

  const nodeWidth = 250;
  const nodeHeight = 100;

  dagreGraph.setGraph({ rankdir: direction, nodesep: 50, ranksep: 80 });

  nodes.forEach((node) => {
    dagreGraph.setNode(node.id, { width: nodeWidth, height: nodeHeight });
  });

  edges.forEach((edge) => {
    dagreGraph.setEdge(edge.source, edge.target);
  });

  dagre.layout(dagreGraph);

  const newNodes = nodes.map((node) => {
    const nodeWithPosition = dagreGraph.node(node.id);
    const newNode = {
      ...node,
      position: {
        x: nodeWithPosition.x - nodeWidth / 2,
        y: nodeWithPosition.y - nodeHeight / 2,
      },
    };
    return newNode;
  });

  return { nodes: newNodes, edges };
};

// Initial data
const initialNodes: Node[] = [
  { id: '1', type: 'Thought', position: { x: 0, y: 0 }, data: { text: 'I need to check the local files to understand the project structure.' } },
  { id: '2', type: 'ToolCall', position: { x: 0, y: 0 }, data: { toolName: 'fs_list', category: 'files', input: '{ "path": "." }' } },
  { id: '3', type: 'Observation', position: { x: 0, y: 0 }, data: { success: true, result: '["package.json", "src", "README.md"]' } },
  { id: '4', type: 'Decision', position: { x: 0, y: 0 }, data: { text: 'Has src folder?' } },
  { id: '5', type: 'FinalAnswer', position: { x: 0, y: 0 }, data: { text: 'The project is a standard Node.js app with a src directory.' } }
];

const initialEdges: Edge[] = [
  { id: 'e1-2', source: '1', target: '2', animated: true, style: { stroke: '#a855f7' } },
  { id: 'e2-3', source: '2', target: '3', animated: true, style: { stroke: '#14b8a6' } },
  { id: 'e3-4', source: '3', target: '4', animated: true, style: { stroke: '#f59e0b' } },
  { id: 'e4-5', source: '4', target: '5', animated: true, style: { stroke: '#a855f7' } },
];

import { AgentEvent } from '../../agent-core/types';

export const ExecutionGraphEditor: React.FC<{ events?: AgentEvent[] }> = ({ events = [] }) => {
  const [nodes, setNodes] = useState<Node[]>([]);
  const [edges, setEdges] = useState<Edge[]>([]);
  const { fitView } = useReactFlow();
  const [menu, setMenu] = useState<{ id: string; top: number; left: number; right: number; bottom: number } | null>(null);
  const [drawerNode, setDrawerNode] = useState<Node | null>(null);

  useEffect(() => {
    let currentNodes: Node[] = [];
    let currentEdges: Edge[] = [];
    let lastNodeId = '';

    const addNode = (node: Node) => {
        currentNodes.push(node);
        if (lastNodeId) {
            currentEdges.push({
                id: `e${lastNodeId}-${node.id}`,
                source: lastNodeId,
                target: node.id,
                animated: true,
                style: { stroke: node.type === 'Thought' ? '#a855f7' : node.type === 'ToolCall' ? '#3b82f6' : node.type === 'Observation' ? '#14b8a6' : '#ef4444' }
            });
        }
        lastNodeId = node.id;
    }

    if (events.length === 0) {
       // use mock data initially
       currentNodes = [...initialNodes];
       currentEdges = [...initialEdges];
    } else {
       events.forEach((event, idx) => {
          const id = `node-${idx}`;
          const pos = { x: 0, y: 0 };

          if (event.type === 'thought') {
             if (event.content.includes('?')) {
                 addNode({ id: `dec-${idx}`, type: 'Decision', position: pos, data: { text: 'Evaluate Option' } });
             }
             addNode({ id, type: 'Thought', position: pos, data: { text: event.content } });
          } else if (event.type === 'tool_call') {
             let cat = 'system';
             if (event.toolName.includes('fs_') || event.toolName.includes('file')) cat = 'files';
             else if (event.toolName.includes('browser') || event.toolName.includes('web')) cat = 'browser';
             else if (event.toolName.includes('python') || event.toolName.includes('code')) cat = 'code';
             else if (event.toolName.includes('http') || event.toolName.includes('fetch')) cat = 'network';

             addNode({ id, type: 'ToolCall', position: pos, data: { toolName: event.toolName, category: cat, input: typeof event.input === 'string' ? event.input : JSON.stringify(event.input) } });
          } else if (event.type === 'tool_result') {
             const resultPreview = typeof event.output === 'string' ? event.output : JSON.stringify(event.output);
             addNode({ id, type: 'Observation', position: pos, data: { success: !resultPreview.toLowerCase().includes('error'), result: resultPreview } });
          } else if (event.type === 'final_answer') {
             addNode({ id, type: 'FinalAnswer', position: pos, data: { text: event.content } });
          } else if (event.type === 'error') {
             addNode({ id, type: 'Observation', position: pos, data: { success: false, result: event.message } });
          }
       });
    }

    const { nodes: layoutedNodes, edges: layoutedEdges } = getLayoutedElements(
      currentNodes,
      currentEdges
    );
    setNodes(layoutedNodes);
    setEdges(layoutedEdges);
  }, [events]);

  const onNodesChange = useCallback(
    (changes: NodeChange<Node>[]) => setNodes((nds) => applyNodeChanges(changes, nds)),
    []
  );

  const onEdgesChange = useCallback(
    (changes: EdgeChange[]) => setEdges((eds) => applyEdgeChanges(changes, eds)),
    []
  );

  useEffect(() => {
     if (nodes.length > 0) {
        setTimeout(() => fitView({ padding: 0.2, duration: 800 }), 100);
     }
  }, [nodes.length, fitView]);

  const onNodeContextMenu = useCallback(
    (event: React.MouseEvent, node: Node) => {
      event.preventDefault();
      setMenu({
        id: node.id,
        top: event.clientY,
        left: event.clientX,
        right: window.innerWidth - event.clientX,
        bottom: window.innerHeight - event.clientY,
      });
    },
    [setMenu]
  );

  const onNodeClick = useCallback((event: React.MouseEvent, node: Node) => {
      if (node.type === 'Thought' || node.type === 'ToolCall') {
          setDrawerNode(node);
      }
      setMenu(null);
  }, []);

  const onPaneClick = useCallback(() => setMenu(null), [setMenu]);

  return (
    <div className="w-full h-full bg-bg-primary relative" style={{ background: '#0a0a0a' }}>
      <ReactFlow
        nodes={nodes}
        edges={edges}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onNodeContextMenu={onNodeContextMenu}
        onNodeClick={onNodeClick}
        onPaneClick={onPaneClick}
        nodeTypes={nodeTypes}
        fitView
        colorMode="dark"
        minZoom={0.1}
        maxZoom={1.5}
      >
        <Background color="#333" gap={16} />
        <Controls showInteractive={false} className="bg-bg-secondary border-border-subtle fill-text-secondary" />
        <MiniMap
          nodeColor={(n) => {
            if (n.type === 'Thought') return '#a855f7';
            if (n.type === 'ToolCall') return '#3b82f6';
            if (n.type === 'Observation') return '#14b8a6';
            if (n.type === 'Decision') return '#f59e0b';
            if (n.type === 'FinalAnswer') return '#ef4444';
            return '#fff';
          }}
          maskColor="rgba(0,0,0,0.5)"
          className="bg-bg-secondary border border-border-subtle rounded overflow-hidden"
        />
      </ReactFlow>

      {menu && (
         <div
            style={{ top: menu.top, left: menu.left }}
            className="fixed z-50 bg-bg-secondary border border-border-subtle shadow-xl rounded-lg py-1 min-w-[160px] text-xs font-medium text-text-primary pointer-events-auto"
            onMouseLeave={() => setMenu(null)}
         >
            <button className="w-full text-left px-3 py-1.5 hover:bg-bg-tertiary transition-colors" onClick={() => setMenu(null)}>Copy content</button>
            <button className="w-full text-left px-3 py-1.5 hover:bg-bg-tertiary transition-colors" onClick={() => setMenu(null)}>Explain this step</button>
            <div className="h-px bg-border-subtle my-1" />
            <button className="w-full text-left px-3 py-1.5 hover:bg-accent-teal/10 text-accent-teal transition-colors" onClick={() => setMenu(null)}>Re-run from here</button>
         </div>
      )}

      {/* Drawer */}
      <AnimatePresence>
         {drawerNode && (
            <motion.div
               initial={{ x: '100%' }}
               animate={{ x: 0 }}
               exit={{ x: '100%' }}
               transition={{ type: 'spring', damping: 25, stiffness: 200 }}
               className="absolute top-0 right-0 bottom-0 w-80 bg-bg-secondary border-l border-border-subtle shadow-2xl z-40 flex flex-col pointer-events-auto"
            >
               <div className="p-4 border-b border-border-subtle flex items-center justify-between">
                  <h3 className="font-bold text-sm">
                     {drawerNode.type === 'Thought' ? 'Thought Context' : 'Tool Invocation'}
                  </h3>
                  <button onClick={() => setDrawerNode(null)} className="p-1 hover:bg-bg-tertiary rounded text-text-tertiary">
                     <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M18 6L6 18M6 6l12 12"/></svg>
                  </button>
               </div>
               <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-4">
                  {drawerNode.type === 'Thought' && (
                     <>
                        <div>
                           <div className="text-[10px] font-bold uppercase tracking-widest text-text-tertiary mb-2">Prompt Context</div>
                           <div className="bg-bg-primary rounded border border-border-subtle p-2 text-xs font-mono text-text-secondary overflow-x-auto whitespace-pre">
                              {`System: You are Manus...
User: Find files...`}
                           </div>
                        </div>
                        <div>
                           <div className="text-[10px] font-bold uppercase tracking-widest text-text-tertiary mb-2">Full Thought</div>
                           <div className="bg-accent-purple/10 border border-accent-purple/20 rounded p-3 text-sm text-text-primary italic">
                              "{String(drawerNode.data.text)}"
                           </div>
                        </div>
                     </>
                  )}
                  {drawerNode.type === 'ToolCall' && (
                     <>
                        <div>
                           <div className="text-[10px] font-bold uppercase tracking-widest text-text-tertiary mb-2">Input</div>
                           <pre className="bg-bg-primary rounded border border-border-subtle p-2 text-xs font-mono text-text-secondary overflow-x-auto">
                              {String(drawerNode.data.input)}
                           </pre>
                        </div>
                        <div>
                           <div className="text-[10px] font-bold uppercase tracking-widest text-text-tertiary mb-2">Output</div>
                           <pre className="bg-accent-teal/10 border border-accent-teal/20 rounded p-2 text-xs font-mono text-text-primary overflow-x-auto">
                              {`["package.json", "src", "README.md"]`}
                           </pre>
                        </div>
                     </>
                  )}
               </div>
            </motion.div>
         )}
      </AnimatePresence>
    </div>
  );
};

// Mermaid Viewer

export const MermaidViewer: React.FC<{ events?: AgentEvent[] }> = ({ events = [] }) => {
   const [svgContent, setSvgContent] = useState<string>('');

   const latestMermaid = useMemo(() => {
      const decompEvents = events.filter(e => e.type === 'task_decomposed') as any[];
      return decompEvents.length > 0 ? decompEvents[decompEvents.length - 1].mermaid : '';
   }, [events]);

   const defaultChart = `
      graph TD
        A[Start Task] --> B{Analyze Request}
        B -->|Needs Info| C[Search Local Files]
        C --> D[Extract Content]
        D --> E[Synthesize Plan]
        B -->|Actionable| E
        E --> F[Execute Commands]
        F --> G[Verify Output]
        G -->|Error| E
        G -->|Success| H[Generate Response]
   `;

   const chartToRender = latestMermaid || defaultChart;

   useEffect(() => {
      mermaid.initialize({
         theme: 'dark',
         themeVariables: {
           primaryColor: '#0a0a0a',
           primaryTextColor: '#fff',
           primaryBorderColor: '#a855f7',
           lineColor: '#14b8a6',
           secondaryColor: '#141414',
           tertiaryColor: '#1e1e1e'
         }
      });

      mermaid.render('mermaid-svg', chartToRender).then((result) => {
         setSvgContent(result.svg);
      }).catch(e => console.error(e));
   }, [chartToRender]);

   const copySource = () => {
     navigator.clipboard.writeText(chartToRender);
   };

   const exportPNG = async () => {
      if (!svgContent) return;
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const v = await Canvg.fromString(ctx, svgContent);
      v.start();
      canvas.toBlob((blob) => {
         if (!blob) return;
         const url = URL.createObjectURL(blob);
         const a = document.createElement('a');
         a.href = url;
         a.download = 'mermaid-chart.png';
         a.click();
         URL.revokeObjectURL(url);
      }, 'image/png');
   };

   return (
      <div className="w-full h-full flex flex-col bg-bg-primary relative overflow-hidden">
         <Panel position="top-right" className="absolute top-4 right-4 z-10 flex gap-2">
            <button onClick={copySource} className="bg-bg-secondary hover:bg-bg-tertiary text-text-secondary text-[10px] font-bold px-3 py-1.5 rounded border border-border-subtle transition-colors uppercase tracking-widest shadow-sm pointer-events-auto">
               Copy Source
            </button>
            <button onClick={exportPNG} className="bg-accent-purple hover:bg-accent-purple/90 text-white text-[10px] font-bold px-3 py-1.5 rounded transition-colors uppercase tracking-widest shadow-sm pointer-events-auto">
               Export PNG
            </button>
         </Panel>
         <div className="flex-1 w-full h-full flex items-center justify-center p-8 overflow-auto">
            {svgContent ? (
               <div dangerouslySetInnerHTML={{ __html: svgContent }} className="scale-100 transform origin-center max-w-full max-h-full" />
            ) : (
               <div className="text-text-tertiary text-sm font-mono animate-pulse">Rendering graph...</div>
            )}
         </div>
      </div>
   );
};

export const ExecutionGraphView: React.FC<{ events?: AgentEvent[] }> = ({ events = [] }) => {
   const [viewType, setViewType] = useState<'nodes' | 'mermaid'>('nodes');

   return (
      <div className="w-full h-full flex flex-col">
         <div className="flex bg-bg-secondary border-b border-border-subtle px-2 py-2 gap-2 shrink-0">
            <button
               onClick={() => setViewType('nodes')}
               className={`text-[10px] font-bold uppercase tracking-widest px-3 py-1.5 rounded transition-colors ${viewType === 'nodes' ? 'bg-bg-primary text-text-primary shadow-sm border border-border-subtle' : 'text-text-tertiary hover:text-text-secondary'}`}
            >
               Real-time Graph
            </button>
            <button
               onClick={() => setViewType('mermaid')}
               className={`text-[10px] font-bold uppercase tracking-widest px-3 py-1.5 rounded transition-colors ${viewType === 'mermaid' ? 'bg-bg-primary text-text-primary shadow-sm border border-border-subtle' : 'text-text-tertiary hover:text-text-secondary'}`}
            >
               Task Hierarchy
            </button>
         </div>
         <div className="flex-1 overflow-hidden relative">
            {viewType === 'nodes' ? (
               <ReactFlowProvider>
                  <ExecutionGraphEditor events={events} />
               </ReactFlowProvider>
            ) : (
               <MermaidViewer events={events} />
            )}
         </div>
      </div>
   );
};

