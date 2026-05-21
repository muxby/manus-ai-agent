


import React, { useMemo, useEffect, useState, useRef } from 'react';
import * as d3 from 'd3-hierarchy';
import { motion, AnimatePresence } from 'motion/react';
import { AgentEvent } from '../../agent-core/types';

interface AgentNode {
  id: string;
  name: string;
  task?: string;
  status: string;
  children?: AgentNode[];
}

interface AgentCoordinationPanelProps {
  events: AgentEvent[]; // Used to build the tree state
}

const NodeWidth = 180;
const NodeHeight = 80;

export const AgentCoordinationPanel: React.FC<AgentCoordinationPanelProps> = ({ events }) => {
  const [treeData, setTreeData] = useState<AgentNode>({
    id: 'orchestrator',
    name: '@orchestrator',
    status: 'idle',
    task: 'Main Objective',
    children: []
  });

  // Reconstruct tree state from events
  useEffect(() => {
    const newTree: AgentNode = {
      id: 'orchestrator',
      name: '@orchestrator',
      status: 'idle',
      task: 'Main Objective',
      children: []
    };

    const agentsMap = new Map<string, AgentNode>();
    agentsMap.set('orchestrator', newTree);

    // Track active subagents
    for (const event of events) {
      if (event.type === 'orchestrator_event') {
        if (event.eventType === 'sub_agent_spawned' && event.agentId) {
          const newAgent: AgentNode = {
            id: event.agentId + '_' + Date.now(), // simple unique id, ideally UUID
            name: event.agentId,
            status: 'thinking',
            task: event.task,
            children: []
          };
          agentsMap.set(event.agentId, newAgent);
          newTree.children!.push(newAgent);
        } else if (event.eventType === 'sub_agent_completed' && event.agentId) {
          const agent = agentsMap.get(event.agentId);
          if (agent) agent.status = 'completed';
        } else if (event.eventType === 'sub_agent_failed' && event.agentId) {
          const agent = agentsMap.get(event.agentId);
          if (agent) agent.status = 'failed';
        } else if (event.eventType === 'synthesis_started') {
           newTree.status = 'acting';
        } else if (event.eventType === 'synthesis_complete') {
           newTree.status = 'completed';
        }
      } else if (event.type === 'status_change') {
         if ((event as any).name) {
           // Sub-agent status
           const agent = agentsMap.get((event as any).name);
           if (agent) agent.status = event.status;
         } else {
           // Orchestrator status
           newTree.status = event.status;
         }
      }
    }

    setTreeData({ ...newTree }); // force reference change
  }, [events]);

  const resizeRef = useRef<HTMLDivElement>(null);
  const [dimensions, setDimensions] = useState({ width: 800, height: 600 });

  useEffect(() => {
    if (!resizeRef.current) return;
    const observer = new ResizeObserver(entries => {
      for (const entry of entries) {
        setDimensions({
          width: entry.contentRect.width,
          height: entry.contentRect.height
        });
      }
    });
    observer.observe(resizeRef.current);
    return () => observer.disconnect();
  }, []);

  const layout = useMemo(() => {
    const root = d3.hierarchy<AgentNode>(treeData);
    // Dynamic tree sizing based on available dimensions
    const treeLayout = d3.tree<AgentNode>().size([dimensions.width - 100, dimensions.height - 200]);
    return treeLayout(root);
  }, [treeData, dimensions]);

  return (
    <div className="w-full h-full bg-gray-50 dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-lg overflow-hidden relative" ref={resizeRef}>
      <svg width="100%" height="100%">
        <g transform="translate(50, 50)">
          {/* Render Links */}
          <AnimatePresence>
            {layout.links().map((link) => {
              // Standard straight line, or smooth curve
              const d = `M${link.source.x},${link.source.y + NodeHeight} C${link.source.x},${(link.source.y + link.target.y) / 2} ${link.target.x},${(link.source.y + link.target.y) / 2} ${link.target.x},${link.target.y}`;
              return (
                <g key={`link-${link.source.data.id}-${link.target.data.id}`}>
                  <motion.path
                    initial={{ pathLength: 0, opacity: 0 }}
                    animate={{ pathLength: 1, opacity: 1 }}
                    exit={{ opacity: 0 }}
                    d={d}
                    fill="none"
                    stroke="#9ca3af"
                    strokeWidth={2}
                    className="dark:stroke-gray-600"
                  />
                  {/* Moving dot on active execution */}
                  {['thinking', 'acting'].includes(link.target.data.status) && (
                     <motion.circle
                       r={4}
                       fill="#8b5cf6"
                       initial={{ offsetDistance: "0%" }}
                       animate={{ offsetDistance: "100%" }}
                       transition={{ duration: 1.5, repeat: Infinity, ease: "linear" }}
                       style={{ offsetPath: `path('${d}')` } as any} // Requires offset-path support in css, standard now
                     />
                  )}
                </g>
              );
            })}
          </AnimatePresence>

          {/* Render Nodes */}
          <AnimatePresence>
            {layout.descendants().map((node) => {
               // Assign color based on initial letter
               const initial = node.data.name.replace('@', '').charAt(0).toUpperCase();
               const colors = ['#f87171', '#60a5fa', '#34d399', '#fbbf24', '#a78bfa', '#ec4899'];
               const colorIndex = initial.charCodeAt(0) % colors.length;
               const avatarColor = colors[colorIndex];

               let statusColor = '#9ca3af';
               if (node.data.status === 'thinking') statusColor = '#8b5cf6';
               if (node.data.status === 'acting') statusColor = '#3b82f6';
               if (node.data.status === 'completed') statusColor = '#10b981';
               if (node.data.status === 'failed') statusColor = '#ef4444';

               return (
                  <motion.g
                    key={node.data.id}
                    initial={{ opacity: 0, scale: 0.8 }}
                    animate={{ opacity: 1, scale: 1, x: node.x - NodeWidth / 2, y: node.y }}
                    exit={{ opacity: 0, scale: 0.8 }}
                    transition={{ type: "spring", stiffness: 300, damping: 20 }}
                  >
                     <rect
                       width={NodeWidth}
                       height={NodeHeight}
                       rx={8}
                       fill="var(--color-bg-primary, white)"
                       stroke={statusColor}
                       strokeWidth={2}
                       className="shadow-sm filter dark:brightness-75"
                     />
                     <circle cx={25} cy={25} r={12} fill={avatarColor} />
                     <text x={25} y={29} textAnchor="middle" fontSize={12} fontWeight="bold" fill="white">{initial}</text>
                     <text x={45} y={29} fontSize={14} fontWeight="bold" fill="currentColor" className="dark:fill-gray-100">{node.data.name}</text>
                     <text x={10} y={55} fontSize={11} fill="#6b7280" className="dark:fill-gray-400">
                        {node.data.task ? (node.data.task.length > 25 ? node.data.task.substring(0, 25) + '...' : node.data.task) : 'Waiting'}
                     </text>
                     <text x={10} y={70} fontSize={10} fill={statusColor} fontWeight="bold" className="uppercase tracking-wider">
                        {node.data.status}
                     </text>

                     {/* Mini progress indicator if active */}
                     {['thinking', 'acting'].includes(node.data.status) && (
                        <g transform={`translate(${NodeWidth - 25}, 65)`}>
                           <circle cx="0" cy="0" r="4" fill={statusColor}>
                             <animate attributeName="opacity" values="1;0;1" dur="1s" repeatCount="indefinite" />
                           </circle>
                           <circle cx="8" cy="0" r="4" fill={statusColor}>
                             <animate attributeName="opacity" values="1;0;1" dur="1s" begin="0.3s" repeatCount="indefinite" />
                           </circle>
                           <circle cx="16" cy="0" r="4" fill={statusColor}>
                             <animate attributeName="opacity" values="1;0;1" dur="1s" begin="0.6s" repeatCount="indefinite" />
                           </circle>
                        </g>
                     )}
                  </motion.g>
               );
            })}
          </AnimatePresence>
        </g>
      </svg>
    </div>
  );
}

