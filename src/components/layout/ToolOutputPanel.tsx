


import React, { useState, useRef, memo, useMemo, useCallback, Suspense, lazy } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Terminal,
  Settings2,
  Layers,
  Search,
  Trash2,
  ChevronDown,
  ExternalLink,
  Code2,
  CheckCircle2,
  Loader2,
  XCircle,
  FileCode,
  Image as ImageIcon,
  ArrowDown,
  Globe,
  GitBranch,
  ArrowLeft
} from 'lucide-react';
import { AgentCoordinationPanel } from '../AgentCoordination';
import { useAgentStream } from '../../hooks/useAgentStream';
import { useVirtualizer } from '@tanstack/react-virtual';
import { CodeExecutionPipeline } from '../CodeEditor/CodeExecutionPipeline';

const BrowserPanel = lazy(() => import('../Browser').then(m => ({ default: m.BrowserPanel })));
const ExecutionGraphView = lazy(() => import('../ExecutionGraph/ExecutionGraphView').then(m => ({ default: m.ExecutionGraphView })));

type Tab = 'logs' | 'tools' | 'artifacts' | 'browser' | 'coordination' | 'execution';

const MOCK_LOGS = [
  { time: '[14:32:01]', level: 'DEBUG', msg: 'Initializing browser engine...', color: 'text-blue-400' },
  { time: '[14:32:04]', level: 'INFO', msg: 'Connected to session 0x7c3aed', color: 'text-accent-teal' },
  { time: '[14:32:05]', level: 'AGENT', msg: 'Executing plan segment: data_acquisition', color: 'text-accent-purple', italic: true },
  { time: '[14:32:08]', level: 'WARN', msg: 'Rate limit detected on finance.google.com. Retrying in 2s...', color: 'text-amber-400' },
  { time: '[14:32:10]', level: 'DEBUG', msg: 'Requesting selector: .ov-q-data', color: 'text-blue-400' },
];

const MOCK_TOOLS = [
  { id: '1', name: 'Browser.search', status: 'completed', input: '{ query: "NVIDIA FY2024 revenue" }' },
  { id: '2', name: 'Python.execute', status: 'running', input: 'import pandas as pd\\ndf = pd.read_csv("fin_data.csv")...' },
  { id: '3', name: 'FileSystem.read', status: 'completed', input: '{ path: "./project_manifest.json" }' }
];

const MOCK_ARTIFACTS = [
  { id: '1', name: 'nvidia_data.csv', type: 'csv', size: '14 KB' },
  { id: '2', name: 'growth_chart.png', type: 'image', size: '1.2 MB' },
  { id: '3', name: 'analysis.py', type: 'code', size: '4.8 KB', content: 'import pandas as pd\\nimport matplotlib.pyplot as plt\\n\\ndf = pd.read_csv("nvidia_data.csv")\\nplt.plot(df["Date"], df["Revenue"])\\nplt.show()' },
  { id: '4', name: 'summary_v1.pdf', type: 'pdf', size: '240 KB' }
];

const LogEntry = memo(({ log, style }: { log: any, style: React.CSSProperties }) => (
  <div style={style} className="flex gap-2">
    <span className="text-text-tertiary">{log.time}</span>
    <span className={log.color}>{log.level}</span>
    <span className={`text-text-${log.italic ? 'primary italic' : 'secondary'}`}>{log.msg}</span>
  </div>
), (prev, next) => prev.log === next.log);

const ToolCallCard = memo(({ tool, style }: { tool: any, style: React.CSSProperties }) => {
  return (
    <div style={{ ...style, height: `${parseInt(style.height as string) - 16}px`, marginBottom: '16px' }} className="bg-bg-primary/50 border border-border-subtle rounded-xl overflow-hidden shadow-sm group">
      <div className="flex items-center justify-between px-3 py-2 border-b border-border-subtle flex-1 min-w-0 bg-white/[0.02]">
        <div className="flex items-center gap-2 overflow-hidden">
           {tool.name.includes('Browser') ? <Search size={14} className="text-blue-400" /> :
            tool.name.includes('Python') ? <Code2 size={14} className="text-accent-purple" /> :
            <Layers size={14} className="text-accent-teal" />}
           <span className="text-[11px] font-bold text-text-secondary truncate">{tool.name}</span>
        </div>
        {tool.status === 'completed' ? (
          <CheckCircle2 size={14} className="text-accent-teal" />
        ) : (
          <Loader2 size={14} className="text-amber-400 animate-spin" />
        )}
      </div>
      <div className="p-3 bg-black/20 h-full">
         <div className="flex items-center justify-between mb-2">
            <span className="text-[9px] font-bold text-text-tertiary uppercase tracking-widest">Input Parameters</span>
            <button className="text-[9px] text-accent-purple font-bold hover:underline">View Output</button>
         </div>
         <pre className="font-mono text-[10px] text-text-tertiary bg-white/[0.01] p-2 rounded border border-white/5 overflow-x-auto">
            {tool.input}
         </pre>
      </div>
    </div>
  );
}, (prev, next) => prev.tool.id === next.tool.id && prev.tool.status === next.tool.status);

const ArtifactCard = memo(({ art, style, onClick }: { art: any, style: React.CSSProperties, onClick: () => void }) => (
  <div onClick={onClick} style={{ ...style, height: `${parseInt(style.height as string) - 16}px`, marginBottom: '16px' }} className="aspect-square bg-bg-tertiary border border-border-subtle rounded-xl p-3 flex flex-col group cursor-pointer hover:border-accent-purple/40 transition-all">
     <div className="flex-1 flex items-center justify-center text-text-tertiary group-hover:text-accent-purple transition-colors">
        {art.type === 'csv' ? <Layers size={24} /> :
         art.type === 'image' ? <ImageIcon size={24} /> :
         art.type === 'code' ? <FileCode size={24} /> :
         <ExternalLink size={24} />}
     </div>
     <div className="mt-auto overflow-hidden">
        <p className="text-[10px] font-bold text-text-secondary truncate">{art.name}</p>
        <p className="text-[8px] text-text-tertiary uppercase font-medium">{art.size}</p>
     </div>
  </div>
), (prev, next) => prev.art.id === next.art.id);

export const ToolOutputPanel: React.FC = () => {
  const [activeTab, setActiveTab] = useState<Tab>('coordination');
  const [selectedArtifact, setSelectedArtifact] = useState<any | null>(null);
  const { events } = useAgentStream();

  const handleTabChange = useCallback((tab: Tab) => {
    React.startTransition(() => {
      setActiveTab(tab);
      setSelectedArtifact(null); // Reset selection on tab change
    });
  }, []);

  const logsRef = useRef<HTMLDivElement>(null);
  const toolsRef = useRef<HTMLDivElement>(null);
  const artifactsRef = useRef<HTMLDivElement>(null);

  const logsVirtualizer = useVirtualizer({
    count: MOCK_LOGS.length,
    getScrollElement: () => logsRef.current,
    estimateSize: () => 24,
  });

  const toolsVirtualizer = useVirtualizer({
    count: MOCK_TOOLS.length,
    getScrollElement: () => toolsRef.current,
    estimateSize: () => 140,
  });

  const artifactsVirtualizer = useVirtualizer({
    count: MOCK_ARTIFACTS.length,
    getScrollElement: () => artifactsRef.current,
    estimateSize: () => 160,
    lanes: 2, // Grid layout virtualization equivalent
  });

  return (
    <div className="h-full flex flex-col bg-bg-secondary select-none">
      {/* Tabs */}
      <div className="h-14 border-b border-border-subtle flex items-center px-4 gap-6 bg-bg-secondary/50 backdrop-blur-xl overflow-x-auto no-scrollbar">
        {(['logs', 'tools', 'artifacts', 'browser', 'coordination', 'execution'] as Tab[]).map((tab) => (
          <button
            key={tab}
            onClick={() => handleTabChange(tab)}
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
                 <ExecutionGraphView events={events} />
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
                <BrowserPanel />
              </Suspense>
            </motion.div>
          )}
          {activeTab === 'logs' && (
            <motion.div
              key="logs"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className="h-full flex flex-col p-4 font-mono text-[11px] bg-bg-primary/30"
            >
              <div className="flex-1 overflow-y-auto no-scrollbar" ref={logsRef}>
                <div style={{ height: `${logsVirtualizer.getTotalSize()}px`, width: '100%', position: 'relative' }}>
                   {logsVirtualizer.getVirtualItems().map(virtualRow => (
                     <LogEntry
                       key={virtualRow.index}
                       log={MOCK_LOGS[virtualRow.index]}
                       style={{
                         position: 'absolute',
                         top: 0,
                         left: 0,
                         width: '100%',
                         height: `${virtualRow.size}px`,
                         transform: `translateY(${virtualRow.start}px)`
                       }}
                     />
                   ))}
                </div>
              </div>
              <button className="mt-4 flex items-center justify-center gap-2 py-1.5 px-3 rounded bg-bg-tertiary border border-border-subtle text-[10px] font-bold text-text-tertiary hover:text-text-secondary transition-colors uppercase tracking-widest">
                 <ArrowDown size={12} />
                 Jump to latest
              </button>
            </motion.div>
          )}

          {activeTab === 'tools' && (
            <motion.div
              key="tools"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className="h-full flex flex-col p-4 overflow-y-auto"
              ref={toolsRef}
            >
              <div style={{ height: `${toolsVirtualizer.getTotalSize()}px`, width: '100%', position: 'relative' }}>
                 {toolsVirtualizer.getVirtualItems().map(virtualRow => (
                   <ToolCallCard
                      key={MOCK_TOOLS[virtualRow.index].id}
                      tool={MOCK_TOOLS[virtualRow.index]}
                      style={{
                        position: 'absolute',
                        top: 0,
                        left: 0,
                        width: '100%',
                        height: `${virtualRow.size}px`,
                        transform: `translateY(${virtualRow.start}px)`
                      }}
                    />
                 ))}
              </div>
            </motion.div>
          )}

          {activeTab === 'artifacts' && !selectedArtifact && (
            <motion.div
               key="artifacts"
               initial={{ opacity: 0, y: 10 }}
               animate={{ opacity: 1, y: 0 }}
               exit={{ opacity: 0, y: -10 }}
               className="h-full p-4 overflow-y-auto"
               ref={artifactsRef}
            >
               <div style={{ height: `${artifactsVirtualizer.getTotalSize()}px`, width: '100%', position: 'relative' }}>
                 {artifactsVirtualizer.getVirtualItems().map(virtualRow => (
                   <ArtifactCard
                     key={MOCK_ARTIFACTS[virtualRow.index].id}
                     art={MOCK_ARTIFACTS[virtualRow.index]}
                     onClick={() => setSelectedArtifact(MOCK_ARTIFACTS[virtualRow.index])}
                     style={{
                        position: 'absolute',
                        top: 0,
                        left: `${virtualRow.lane * 50}%`,
                        width: '48%',
                        height: `${virtualRow.size}px`,
                        transform: `translateY(${virtualRow.start}px)`
                     }}
                   />
                 ))}
               </div>
            </motion.div>
          )}

          {activeTab === 'artifacts' && selectedArtifact && (
             <motion.div
               key="artifact-viewer"
               initial={{ opacity: 0, x: 20 }}
               animate={{ opacity: 1, x: 0 }}
               exit={{ opacity: 0, x: 20 }}
               className="h-full w-full flex flex-col bg-bg-secondary"
             >
                <div className="flex items-center gap-2 p-3 border-b border-border-subtle shrink-0">
                   <button onClick={() => setSelectedArtifact(null)} className="p-1 hover:bg-bg-tertiary rounded text-text-tertiary hover:text-text-primary transition-colors">
                      <ArrowLeft size={16} />
                   </button>
                   <span className="text-xs font-bold text-text-secondary truncate">{selectedArtifact.name}</span>
                </div>
                <div className="flex-1 overflow-hidden p-4">
                   {selectedArtifact.type === 'code' ? (
                      <CodeExecutionPipeline
                         initialCode={selectedArtifact.content || ''}
                         language={selectedArtifact.name.endsWith('.py') ? 'python' : 'javascript'}
                         readOnly={true}
                         height="100%"
                      />
                   ) : (
                      <div className="flex items-center justify-center h-full text-text-tertiary text-sm">
                         Preview not available for {selectedArtifact.type} files yet.
                      </div>
                   )}
                </div>
             </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
};

