import React, { lazy, Suspense, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Terminal, Settings2, Layers, Loader2, Globe, GitBranch } from 'lucide-react';
import { AgentCoordinationPanel } from '../AgentCoordination';
import { AgentToolCatalog } from '../agent/AgentToolCatalog';
import { useAgentStream } from '../../hooks/useAgentStream';
import { useAgentStore } from '../../store/useAgentStore';
import { useTranscriptStore, type TranscriptEvent } from '../../store/useTranscriptStore';

const BrowserPanel = lazy(() => import('../Browser').then(m => ({ default: m.BrowserPanel })));
const ExecutionGraphView = lazy(() => import('../ExecutionGraph/ExecutionGraphView').then(m => ({ default: m.ExecutionGraphView })));

type Tab = 'logs' | 'tools' | 'artifacts' | 'browser' | 'coordination' | 'execution';

const NO_EVENTS: TranscriptEvent[] = [];
const LOG_EVENT_TYPES: ReadonlySet<TranscriptEvent['type']> = new Set([
  'status_change', 'tool_call', 'tool_result', 'error', 'breakpoint_hit', 'final_answer',
]);

export const ToolOutputPanel: React.FC = () => {
  const [activeTab, setActiveTab] = useState<Tab>('coordination');
  const activeTabRef=useRef<Tab>('coordination');
  const retireBrowserOcr=useRef<(()=>void)|null>(null);
  const sessionId = useAgentStore(state => state.currentSessionId);
  const workspaceVisible = useAgentStore(state => state.view==='workspace');
  const { events } = useAgentStream(sessionId);
  const sessionEvents = useTranscriptStore(state =>
    (sessionId && state.eventsBySession[sessionId]) || NO_EVENTS);
  const recordedActivity = sessionEvents.filter(event => LOG_EVENT_TYPES.has(event.type));

  return (
    <div className="h-full flex flex-col bg-bg-secondary select-none">
      {/* Tabs */}
      <div className="h-14 border-b border-border-subtle flex items-center px-4 gap-6 bg-bg-secondary/50 backdrop-blur-xl overflow-x-auto no-scrollbar">
        {(['logs', 'tools', 'artifacts', 'browser', 'coordination', 'execution'] as Tab[]).map((tab) => (
          <button
            key={tab}
            type="button"
            aria-label={tab[0].toUpperCase() + tab.slice(1)}
            aria-pressed={activeTab === tab}
            onClick={() => {activeTabRef.current=tab;if(tab!=='browser')retireBrowserOcr.current?.();setActiveTab(tab);}}
            className={`
              relative h-full flex items-center gap-2 text-[11px] font-bold uppercase tracking-widest transition-colors whitespace-nowrap
              ${activeTab === tab ? 'text-text-primary' : 'text-text-tertiary hover:text-text-secondary'}
            `}
          >
            {tab === 'logs' && <Terminal size={14} />}
            {tab === 'tools' && <Settings2 size={14} />}
            {tab === 'artifacts' && <Layers size={14} />}
            {tab === 'browser' && <Globe size={14} />}
            {tab === 'coordination' && <Layers size={14} />}
            {tab === 'execution' && <GitBranch size={14} />}
            {tab}
            {activeTab === tab && (
              <motion.div
                layoutId="activeTab"
                className="absolute bottom-0 left-0 right-0 h-[2px] bg-accent-purple"
              />
            )}
          </button>
        ))}
      </div>

      {/* Content Area */}
      <div className="flex-1 overflow-hidden relative">
        <AnimatePresence mode="wait">
          {activeTab === 'execution' && (
            <motion.div
              key="execution"
              initial={{ opacity: 0, scale: 0.98 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.98 }}
              className="h-full w-full"
            >
              <Suspense fallback={<div className="p-4"><Loader2 className="animate-spin text-accent-purple" size={24} /></div>}>
                 {workspaceVisible&&<ExecutionGraphView key={sessionId ?? 'no-session'} sessionId={sessionId} />}
              </Suspense>
            </motion.div>
          )}
          {activeTab === 'coordination' && (
            <motion.div
              key="coordination"
              initial={{ opacity: 0, scale: 0.98 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.98 }}
              className="h-full w-full"
            >
              <AgentCoordinationPanel events={events} />
            </motion.div>
          )}
          {activeTab === 'browser' && (
            <motion.div
              key="browser"
              initial={{ opacity: 0, scale: 0.98 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.98 }}
              className="h-full w-full"
            >
              <Suspense fallback={<div className="p-4"><Loader2 className="animate-spin text-blue-400" size={24} /></div>}>
                {workspaceVisible&&<BrowserPanel key={sessionId ?? 'no-session'} tabCurrent={()=>activeTabRef.current==='browser'} retireOcrRef={retireBrowserOcr}/>}
              </Suspense>
            </motion.div>
          )}
          {activeTab === 'logs' && (
            <motion.div
              key="logs"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className="h-full overflow-y-auto p-4 text-xs text-text-secondary"
            >
              {recordedActivity.length === 0 ? <p>No activity recorded for this session.</p> : (
                <ol aria-label="Recorded session activity" className="space-y-2">
                  {recordedActivity.map(event => (
                    <li key={event.id} className="flex flex-wrap gap-x-2 break-all">
                      <span className="font-mono text-text-tertiary">{new Date(event.timestamp).toLocaleTimeString()}</span>
                      <span>{event.label}</span>
                      {event.success !== undefined && <span>{event.success ? 'Succeeded' : 'Did not succeed'}</span>}
                    </li>
                  ))}
                </ol>
              )}
            </motion.div>
          )}

          {activeTab === 'tools' && (
            <motion.div
              key="tools"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className="h-full overflow-y-auto p-4 select-text"
            >
              <AgentToolCatalog />
            </motion.div>
          )}

          {activeTab === 'artifacts' && (
            <motion.div
              key="artifacts"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className="h-full p-4 text-xs text-text-secondary"
            >
              <p>Default agent tools don’t publish downloadable artifacts here. Read tool results in the session.</p>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
};

