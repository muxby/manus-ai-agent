


import React, { useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { AgentEvent, AgentStatus } from '../../agent-core/types';
import { ChevronDown, ChevronRight, CheckCircle, XCircle, RotateCw } from 'lucide-react';

interface ThoughtProcessProps {
  events: AgentEvent[];
  active: boolean;
}

export function ThoughtProcess({ events, active }: ThoughtProcessProps) {
  // Group events by iteration
  const iterations = events.reduce((acc, event) => {
    const iter = 'iteration' in event ? ((event as any).iteration || 0) : 0;
    if (!acc[iter]) acc[iter] = [];
    acc[iter].push(event);
    return acc;
  }, {} as Record<number, AgentEvent[]>);

  const iterationNumbers = Object.keys(iterations).map(Number).sort((a, b) => a - b);

  return (
    <div className="thought-timeline flex flex-col gap-2 my-4 relative pl-4 border-l-2 border-gray-200 dark:border-gray-800">
      <AnimatePresence initial={false}>
        {iterationNumbers.map((iter) => (
          <ThoughtNode
            key={iter}
            iteration={iter}
            events={iterations[iter]}
            isActive={active && iter === iterationNumbers[iterationNumbers.length - 1]}
          />
        ))}
      </AnimatePresence>
    </div>
  );
}

function ThoughtNode({ iteration, events, isActive }: { iteration: number, events: AgentEvent[], isActive: boolean }) {
  const [expanded, setExpanded] = useState(false);

  const thought = events.find(e => e.type === 'thought')?.content;
  const toolCall = events.find(e => e.type === 'tool_call');
  const toolResult = events.find(e => e.type === 'tool_result');
  const error = events.find(e => e.type === 'error');

  const duration = toolResult && typeof (toolResult as any).duration_ms === 'number'
    ? `${(toolResult as any).duration_ms}ms` : null;

  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      className={`flex flex-col bg-white dark:bg-gray-900 border rounded-lg shadow-sm overflow-hidden ${isActive ? 'ring-2 ring-indigo-500 ring-opacity-50 pulse' : 'border-gray-200 dark:border-gray-800'}`}
    >
      <div
        className="flex items-center justify-between p-2 cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors"
        onClick={() => setExpanded(!expanded)}
      >
        <div className="flex items-center gap-2 overflow-hidden">
          {expanded ? <ChevronDown size={14} className="text-gray-400 shrink-0" /> : <ChevronRight size={14} className="text-gray-400 shrink-0" />}
          <span className="text-xs font-mono text-gray-500 uppercase shrink-0">Iter {iteration}</span>
          <span className="text-sm text-gray-700 dark:text-gray-300 truncate">
            {thought ? (thought.length > 50 ? thought.substring(0, 50) + '...' : thought) : 'Processing...'}
          </span>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {duration && <span className="text-xs text-gray-400 font-mono">{duration}</span>}
          {error ? <XCircle size={14} className="text-red-500" /> :
           toolResult ? <CheckCircle size={14} className="text-emerald-500" /> :
           <RotateCw size={14} className="text-indigo-500 animate-spin" />}
        </div>
      </div>

      <AnimatePresence>
        {expanded && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            className="overflow-hidden border-t border-gray-100 dark:border-gray-800"
          >
            <div className="p-3 text-sm space-y-3">
              {thought && (
                <div className="bg-amber-50 dark:bg-amber-900/20 p-2 rounded border-l-2 border-amber-400">
                  <div className="text-xs font-semibold text-amber-700 dark:text-amber-500 mb-1">Thought</div>
                  <div className="text-gray-700 dark:text-gray-300 whitespace-pre-wrap">{thought}</div>
                </div>
              )}
              {toolCall && (
                <div className="bg-blue-50 dark:bg-blue-900/20 p-2 rounded border-l-2 border-blue-400">
                  <div className="text-xs font-semibold text-blue-700 dark:text-blue-500 mb-1">
                    Action: <span className="font-mono">{(toolCall as any).tool}</span>
                  </div>
                  <pre className="text-xs text-gray-700 dark:text-gray-300 bg-white/50 dark:bg-black/50 p-2 rounded overflow-x-auto">
                    {JSON.stringify((toolCall as any).input, null, 2)}
                  </pre>
                </div>
              )}
              {toolResult && (
                <div className="bg-emerald-50 dark:bg-emerald-900/20 p-2 rounded border-l-2 border-emerald-400">
                  <div className="text-xs font-semibold text-emerald-700 dark:text-emerald-500 mb-1">Observation</div>
                  <div className="text-gray-700 dark:text-gray-300 max-h-40 overflow-y-auto whitespace-pre-wrap text-xs">
                    {typeof (toolResult as any).output === 'string' ? (toolResult as any).output : JSON.stringify((toolResult as any).output, null, 2)}
                  </div>
                </div>
              )}
              {error && (
                <div className="bg-red-50 dark:bg-red-900/20 p-2 rounded border-l-2 border-red-400">
                  <div className="text-xs font-semibold text-red-700 dark:text-red-500 mb-1">Error</div>
                  <div className="text-red-700 dark:text-red-300 whitespace-pre-wrap text-sm">{(error as any).message}</div>
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}

