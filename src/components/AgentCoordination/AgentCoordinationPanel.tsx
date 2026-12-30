


import React, { useMemo, useEffect, useState, useRef } from 'react';
import * as d3 from 'd3-hierarchy';
import { motion, AnimatePresence } from 'motion/react';
import { AssignedWorkersPanel } from './AssignedWorkersPanel';
import type { ScopedAgentEvent } from '../../agent-core/runScope';
import { coordinationPresentation, type AgentNode } from './coordinationPresentation';

interface AgentCoordinationPanelProps {
  events: ScopedAgentEvent[]; // The current session's observed run.
}

const NodeWidth = 180;
const NodeHeight = 80;
const NodeGap = 20;

function statusColor(status: AgentNode['status']) {
  if (status === 'thinking') return '#8b5cf6';
  if (status === 'acting') return '#3b82f6';
  if (status === 'completed') return '#10b981';
  if (status === 'failed') return '#ef4444';
  return '#9ca3af';
}

// Preserve the existing graph's spacing on a wide canvas. Its fixed-size
// cards would overlap on a narrow tools pane or cross levels on a short one.
// The roomier two-helper threshold also keeps solo and team runs on the
// same presentation in a compact pane. Unknown initial size is compact.
function graphHasRoom(dimensions: {width:number;height:number} | null, children:number) {
  return !!dimensions && Number.isFinite(dimensions.width) && Number.isFinite(dimensions.height)
    && dimensions.width >= 100 + Math.max(2,children) * (NodeWidth + NodeGap)
    && dimensions.height >= 320;
}

function CompactCoordinationRoster({ tree }: {tree: AgentNode}) {
  // Use exactly the same current-run presentation as the graph. No extra
  // subscriptions, history inference, or execution controls.
  return <div role="group" aria-label="Compact coordination roster" tabIndex={0}
    className="h-full w-full min-h-0 min-w-0 overflow-y-auto overflow-x-hidden overscroll-contain p-3 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent-purple">
    <ol className="m-0 flex min-w-0 list-none flex-col gap-2 p-0">
      {[tree, ...tree.children].map(node => {
        const active = node.status === 'thinking' || node.status === 'acting';
        const color = statusColor(node.status);
        return <li key={node.id} data-coordination-agent={node.name}
          className="flex min-w-0 flex-col gap-1 rounded-lg border-2 bg-bg-primary p-2 shadow-sm"
          style={{borderColor:color}}>
          <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
            <span data-coordination-label className="min-w-0 text-xs font-semibold text-text-primary [overflow-wrap:anywhere]">{node.name}</span>
            <span data-coordination-status className="flex min-w-0 items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-text-secondary [overflow-wrap:anywhere]">
              <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full"
                data-coordination-activity={active ? 'node' : undefined} style={{backgroundColor:color}} />
              <span className="min-w-0">{node.status}</span>
            </span>
          </div>
          <span className="min-w-0 text-[11px] text-text-tertiary [overflow-wrap:anywhere]">
            {node.task ? (node.task.length > 25 ? node.task.substring(0,25) + '...' : node.task) : 'Waiting'}
          </span>
        </li>;
      })}
    </ol>
  </div>;
}

export const AgentCoordinationPanel: React.FC<AgentCoordinationPanelProps> = ({ events }) => {
  const treeData = useMemo(() => coordinationPresentation(events), [events]);

  const resizeRef = useRef<HTMLDivElement>(null);
  const [dimensions, setDimensions] = useState<{width:number;height:number} | null>(null);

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
    if (!dimensions || !graphHasRoom(dimensions,treeData.children.length)) return null;
    const root = d3.hierarchy<AgentNode>(treeData);
    // Dynamic tree sizing based on available dimensions
    const treeLayout = d3.tree<AgentNode>().size([dimensions.width - 100, dimensions.height - 200]);
    return treeLayout(root);
  }, [treeData, dimensions]);

  return (
    <div role="region" aria-label="Agent coordination" className="flex w-full h-full flex-col bg-gray-50 dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-lg overflow-hidden relative">
      <AssignedWorkersPanel/>
      <div ref={resizeRef} className="relative min-h-0 min-w-0 flex-1">
      {layout ? <svg width="100%" height="100%" data-coordination-layout="graph">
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
                       data-coordination-activity="link"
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

               const color = statusColor(node.data.status);

               return (
                  <motion.g
                    key={node.data.id}
                    data-coordination-agent={node.data.name}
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
                       stroke={color}
                       strokeWidth={2}
                       className="shadow-sm filter dark:brightness-75"
                     />
                     <circle cx={25} cy={25} r={12} fill={avatarColor} />
                     <text x={25} y={29} textAnchor="middle" fontSize={12} fontWeight="bold" fill="white">{initial}</text>
                     <text x={45} y={29} fontSize={14} fontWeight="bold" fill="currentColor" className="dark:fill-gray-100">{node.data.name}</text>
                     <text x={10} y={55} fontSize={11} fill="#6b7280" className="dark:fill-gray-400">
                        {node.data.task ? (node.data.task.length > 25 ? node.data.task.substring(0, 25) + '...' : node.data.task) : 'Waiting'}
                     </text>
                     <text x={10} y={70} fontSize={10} fill={color} fontWeight="bold" className="uppercase tracking-wider">
                        {node.data.status}
                     </text>

                     {/* Mini progress indicator if active */}
                     {['thinking', 'acting'].includes(node.data.status) && (
                        <g data-coordination-activity="node" transform={`translate(${NodeWidth - 25}, 65)`}>
                           <circle cx="0" cy="0" r="4" fill={color}>
                             <animate attributeName="opacity" values="1;0;1" dur="1s" repeatCount="indefinite" />
                           </circle>
                           <circle cx="8" cy="0" r="4" fill={color}>
                             <animate attributeName="opacity" values="1;0;1" dur="1s" begin="0.3s" repeatCount="indefinite" />
                           </circle>
                           <circle cx="16" cy="0" r="4" fill={color}>
                             <animate attributeName="opacity" values="1;0;1" dur="1s" begin="0.6s" repeatCount="indefinite" />
                           </circle>
                        </g>
                     )}
                  </motion.g>
               );
            })}
          </AnimatePresence>
        </g>
      </svg> : <CompactCoordinationRoster tree={treeData} />}
      </div>
    </div>
  );
}

