
import React, { useState, useDeferredValue, useTransition, useCallback, useMemo, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Plus,
  Search,
  Settings,
  MoreVertical,
  Clock,
  Zap,
  Activity,
  LayoutTemplate,
  BarChart3,
  BookOpen,
  Sparkles,
} from 'lucide-react';
import { useAgentStore, AgentSession } from '../../store/useAgentStore';
import { useVirtualizer } from '@tanstack/react-virtual';
import { MemoryMonitor, MemoryUsage } from '../../agent-core/os/MemoryMonitor';
import { useFeatureFlags } from '../../store/useFeatureFlags';
import { useSessionSearch, GroupedSessions } from '../../hooks/useSessionSearch';
import { SessionContextMenu } from './SessionContextMenu';
import { ExportDialog, ExportFormat } from '../Export/ExportDialog';
import { ExportService } from '../../agent-core/export';
import { SessionFolders } from './SessionFolders';
import { SessionFolder } from './SessionFolders';
import jsPDF from 'jspdf';
import html2canvas from 'html2canvas';

const SessionItem = React.memo(({
  session, isActive, onClick, onContextMenu
}: {
  session: AgentSession;
  isActive: boolean;
  onClick: (id: string) => void;
  onContextMenu: (e: React.MouseEvent, session: AgentSession) => void;
}) => {
  const handleClick = useCallback(() => onClick(session.id), [onClick, session.id]);
  const handleContext = useCallback((e: React.MouseEvent) => onContextMenu(e, session), [onContextMenu, session]);

  return (
    <div
      onClick={handleClick}
      onContextMenu={handleContext}
      className={`
        group flex items-center gap-3 px-3 py-2.5 rounded-lg cursor-pointer transition-all duration-200
        ${isActive ? 'bg-bg-tertiary shadow-sm' : 'hover:bg-bg-tertiary/50'}
        ${isActive ? 'border-l-2 border-accent-purple pl-2.5' : 'border-l-2 border-transparent hover:translate-x-[2px]'}
      `}
    >
      <div className={`w-1.5 h-1.5 rounded-full shrink-0 ${
        session.status === 'completed' ? 'bg-accent-teal' :
        session.status === 'running' ? 'bg-amber-400' :
        session.status === 'failed' ? 'bg-red-500' : 'bg-text-tertiary'
      }`} />
      <div className="flex-1 min-w-0">
        <div className="text-[13px] font-medium text-text-secondary truncate group-hover:text-text-primary transition-colors">
          {session.title}
        </div>
        <div className="text-[10px] text-text-tertiary flex items-center gap-1">
          <Clock size={10} />
          {new Date(session.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
        </div>
      </div>
      <button
        onClick={(e) => { e.stopPropagation(); onContextMenu(e, session); }}
        className="opacity-0 group-hover:opacity-100 p-1 hover:bg-white/5 rounded transition-all text-text-tertiary hover:text-text-secondary"
        title="Session options"
      >
        <MoreVertical size={14} />
      </button>
    </div>
  );
});

interface AgentSidebarProps {
  onShowActivity?: () => void;
  onShowPromptLibrary?: () => void;
  onShowTemplates?: () => void;
}

export const AgentSidebar: React.FC<AgentSidebarProps> = ({
  onShowActivity,
  onShowPromptLibrary,
  onShowTemplates,
}) => {
  const { sessions, currentSessionId, setCurrentSession, addSession, status } = useAgentStore();
  const { flags } = useFeatureFlags();
  const [searchQuery, setSearchQuery] = useState('');
  const deferredSearchQuery = useDeferredValue(searchQuery);
  const [isPending, startTransition] = useTransition();
  const [memUsage, setMemUsage] = useState<MemoryUsage | null>(null);
  const [folders, setFolders] = useState<SessionFolder[]>([]);

  // Context menu state
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; session: AgentSession } | null>(null);

  // Export state
  const [exportSession, setExportSession] = useState<AgentSession | null>(null);
  const [exportPreview, setExportPreview] = useState<Record<ExportFormat, string> | undefined>(undefined);

  const { grouped, filteredCount } = useSessionSearch(deferredSearchQuery);

  // Build flat list for virtualizer (group headers + session items)
  const flatItems = useMemo(() => {
    const items: { type: 'header' | 'session'; data: any }[] = [];
    for (const group of grouped) {
      items.push({ type: 'header', data: group.label });
      for (const session of group.sessions) {
        items.push({ type: 'session', data: session });
      }
    }
    return items;
  }, [grouped]);

  const handleNewSession = useCallback(() => {
    if (flags.enableSessionTemplates && onShowTemplates) {
      onShowTemplates();
      return;
    }
    const id = `session_${Date.now()}`;
    addSession({
      id,
      title: 'New Session',
      status: 'idle',
      timestamp: Date.now(),
    });
    setCurrentSession(id);
  }, [addSession, setCurrentSession, flags.enableSessionTemplates, onShowTemplates]);

  const handleContextMenu = useCallback((e: React.MouseEvent, session: AgentSession) => {
    e.preventDefault();
    e.stopPropagation();
    setContextMenu({ x: e.clientX, y: e.clientY, session });
  }, []);

  const handleContextAction = useCallback((actionId: string) => {
    if (!contextMenu) return;
    const session = contextMenu.session;

    switch (actionId) {
      case 'rename': {
        const newTitle = prompt('Rename session:', session.title);
        if (newTitle && newTitle.trim()) {
          useAgentStore.getState().updateSession(session.id, { title: newTitle.trim() });
        }
        break;
      }
      case 'duplicate': {
        const newId = `session_${Date.now()}`;
        addSession({
          id: newId,
          title: `${session.title} (copy)`,
          status: 'idle',
          timestamp: Date.now(),
          tags: session.tags,
        });
        break;
      }
      case 'export': {
        handleExport(session);
        break;
      }
      case 'delete': {
        if (confirm(`Delete "${session.title}"?`)) {
          useAgentStore.getState().deleteSession(session.id);
        }
        break;
      }
    }
    setContextMenu(null);
  }, [contextMenu, addSession]);

  const handleExport = useCallback((session: AgentSession) => {
    const mockSessionObj = { id: session.id, title: session.title, status: session.status, created_at: session.timestamp, updated_at: Date.now(), model_id: 'claude-3.5-sonnet', total_tokens: 15320, metadata: { tags: session.tags || [] } };
    const mockMessages = [
      { id: '1', session_id: session.id, role: 'user' as const, content: 'Task description', created_at: Date.now() - 60000 },
      { id: '2', session_id: session.id, role: 'assistant' as const, content: 'Response content.', created_at: Date.now() - 30000 }
    ];

    setExportPreview({
      markdown: ExportService.generateMarkdown(mockSessionObj, mockMessages, [], []),
      html: ExportService.generateHTML(mockSessionObj, mockMessages, [], []),
      json: ExportService.generateJSON(mockSessionObj, mockMessages, [], []),
      csv: ExportService.generateCSV([]),
      pdf: 'PDF preview not supported inline.'
    });
    setExportSession(session);
  }, []);

  const handleConfirmExport = async (format: ExportFormat, options: any) => {
    if (format === 'pdf' && exportPreview?.html) {
      const container = document.createElement('div');
      container.innerHTML = exportPreview.html;
      container.style.position = 'absolute';
      container.style.top = '-9999px';
      container.style.width = '800px';
      container.style.background = '#0A0A0B';
      container.style.color = '#D1D5DB';
      container.style.padding = '20px';
      document.body.appendChild(container);
      try {
        const canvas = await html2canvas(container, { scale: 2 });
        const imgData = canvas.toDataURL('image/jpeg', 0.95);
        const pdf = new jsPDF(options.pdfOrientation || 'portrait', 'mm', options.pdfPageSize || 'A4');
        const pdfWidth = pdf.internal.pageSize.getWidth();
        const pdfHeight = (canvas.height * pdfWidth) / canvas.width;
        pdf.addImage(imgData, 'JPEG', 0, 0, pdfWidth, pdfHeight);
        pdf.save(`${exportSession?.title}_export.pdf`);
      } finally {
        document.body.removeChild(container);
      }
      return;
    }

    if (exportPreview) {
      const content = exportPreview[format];
      const blob = new Blob([content], { type: format === 'json' ? 'application/json' : format === 'csv' ? 'text/csv' : format === 'html' ? 'text/html' : 'text/plain' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${exportSession?.title}_export.${format}`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }
  };

  useEffect(() => {
    MemoryMonitor.start();
    const handleMem = (e: any) => setMemUsage(e.detail);
    window.addEventListener('system:memory_usage', handleMem);
    return () => window.removeEventListener('system:memory_usage', handleMem);
  }, []);

  const parentRef = useRef<HTMLDivElement>(null);

  const rowVirtualizer = useVirtualizer({
    count: flatItems.length,
    getScrollElement: () => parentRef.current,
    estimateSize: (index) => flatItems[index]?.type === 'header' ? 32 : 48,
    overscan: 5,
  });

  const handleSessionClick = useCallback((id: string) => {
    startTransition(() => setCurrentSession(id));
  }, [setCurrentSession]);

  return (
    <div className="h-full flex flex-col bg-bg-secondary select-none">
      {/* Header */}
      <div className="p-4 flex flex-col gap-4">
        <div className="flex items-center gap-2">
          <div className="w-6 h-6 flex items-center justify-center">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
              <path d="M4 20L12 4L20 20" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-accent-purple"/>
              <path d="M8 20L12 12L16 20" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-accent-purple opacity-60"/>
            </svg>
          </div>
          <span className="font-bold tracking-tighter text-text-primary text-lg">Manus</span>
        </div>

        <button
          onClick={handleNewSession}
          className="flex items-center justify-center gap-2 bg-accent-purple hover:bg-accent-purple/90 text-white font-medium py-2 px-4 rounded-lg transition-all active:scale-[0.98] shadow-lg shadow-accent-purple/20"
        >
          <Plus size={16} />
          <span className="text-sm">New Session</span>
          <span className="text-[10px] bg-white/20 px-1.5 py-0.5 rounded opacity-60 ml-1">⌘N</span>
        </button>

        <div className="relative group">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-text-tertiary group-focus-within:text-accent-purple transition-colors" size={14} />
          <input
            type="text"
            placeholder="Search sessions..."
            className="w-full bg-bg-tertiary border border-border-subtle focus:border-accent-purple/40 outline-none rounded-lg py-2 pl-9 pr-4 text-xs text-text-secondary transition-all"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>

        {/* Tags */}
        <div className="flex flex-wrap gap-1.5 mt-2">
          {['Research', 'Coding', 'Writing', 'Analysis', 'Automation'].map(tag => (
            <button
              key={tag}
              onClick={() => setSearchQuery(prev => prev.includes(tag) ? prev.replace(tag, '').trim() : `${prev} ${tag}`.trim())}
              className={`px-2 py-0.5 text-[10px] font-medium rounded-full border transition-colors ${
                searchQuery.includes(tag)
                  ? 'bg-accent-purple/20 text-accent-purple border-accent-purple/50'
                  : 'bg-bg-tertiary text-text-tertiary border-border-subtle hover:text-text-secondary hover:border-gray-500'
              }`}
            >
              {tag}
            </button>
          ))}
        </div>
      </div>

      {/* Session Folders */}
      {flags.enableSessionFolders && folders.length > 0 && (
        <div className="border-t border-border-subtle/50 mt-2 pt-2">
          <SessionFolders
            folders={folders}
            onFoldersChange={setFolders}
            onMoveSession={(sessionId, folderId) => {
              setFolders(prev => prev.map(f => ({
                ...f,
                sessionIds: folderId === f.id
                  ? [...f.sessionIds.filter(id => id !== sessionId), sessionId]
                  : f.sessionIds.filter(id => id !== sessionId)
              })));
            }}
            currentSessionId={currentSessionId}
            onSelectSession={setCurrentSession}
          />
        </div>
      )}

      {/* Session List — grouped by date, virtualized */}
      <div className="flex-1 overflow-y-auto overflow-x-hidden p-2" ref={parentRef}>
        <div style={{ height: `${rowVirtualizer.getTotalSize()}px`, width: '100%', position: 'relative' }}>
          {rowVirtualizer.getVirtualItems().map((virtualRow) => {
            const item = flatItems[virtualRow.index];
            if (!item) return null;

            if (item.type === 'header') {
              return (
                <div
                  key={`header-${item.data}`}
                  style={{
                    position: 'absolute', top: 0, left: 0, width: '100%',
                    height: `${virtualRow.size}px`,
                    transform: `translateY(${virtualRow.start}px)`,
                  }}
                  className="px-4 pt-3 pb-1"
                >
                  <span className="text-[10px] font-bold uppercase tracking-widest text-text-tertiary">
                    {item.data}
                  </span>
                </div>
              );
            }

            const session = item.data as AgentSession;
            const isActive = currentSessionId === session.id;

            return (
              <div
                key={session.id}
                style={{
                  position: 'absolute', top: 0, left: 0, width: '100%',
                  height: `${virtualRow.size}px`,
                  transform: `translateY(${virtualRow.start}px)`,
                }}
                className="px-2"
              >
                <SessionItem
                  session={session}
                  isActive={isActive}
                  onClick={handleSessionClick}
                  onContextMenu={handleContextMenu}
                />
              </div>
            );
          })}
        </div>

        {flatItems.length === 0 && (
          <div className="flex flex-col items-center justify-center p-8 opacity-20 text-center">
            <Zap size={32} className="mb-2" />
            <span className="text-xs uppercase tracking-widest font-bold">
              {searchQuery ? 'No matches' : 'No sessions'}
            </span>
          </div>
        )}
      </div>

      {/* Footer */}
      <div className="p-4 border-t border-border-subtle bg-bg-secondary/80 backdrop-blur-md flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <button
            onClick={() => useAgentStore.getState().setView('history')}
            className="flex items-center justify-between text-text-tertiary hover:text-text-secondary transition-colors text-xs font-medium w-full group px-2 py-1.5 rounded-lg hover:bg-white/5"
          >
            <div className="flex items-center gap-2"><Clock size={14} /> History</div>
          </button>

          {flags.enableActivityDashboard && (
            <button
              onClick={onShowActivity}
              className="flex items-center justify-between text-text-tertiary hover:text-text-secondary transition-colors text-xs font-medium w-full group px-2 py-1.5 rounded-lg hover:bg-white/5"
            >
              <div className="flex items-center gap-2"><BarChart3 size={14} /> Activity</div>
            </button>
          )}

          {flags.enablePromptLibrary && (
            <button
              onClick={onShowPromptLibrary}
              className="flex items-center justify-between text-text-tertiary hover:text-text-secondary transition-colors text-xs font-medium w-full group px-2 py-1.5 rounded-lg hover:bg-white/5"
            >
              <div className="flex items-center gap-2"><BookOpen size={14} /> Prompts</div>
            </button>
          )}

          {flags.enableWorkflows && (
            <button
              onClick={() => useAgentStore.getState().setView('workflows')}
              className="flex items-center justify-between text-text-tertiary hover:text-text-secondary transition-colors text-xs font-medium w-full group px-2 py-1.5 rounded-lg hover:bg-white/5"
            >
              <div className="flex items-center gap-2"><Zap size={14} /> Workflows</div>
            </button>
          )}

          {flags.enablePlugins && (
            <button
              onClick={() => useAgentStore.getState().setView('plugins')}
              className="flex items-center justify-between text-text-tertiary hover:text-text-secondary transition-colors text-xs font-medium w-full group px-2 py-1.5 rounded-lg hover:bg-white/5"
            >
              <div className="flex items-center gap-2">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/></svg>
                Plugins
              </div>
            </button>
          )}

          <button
            onClick={() => useAgentStore.getState().setView('settings')}
            className="flex items-center justify-between text-text-tertiary hover:text-text-secondary transition-colors text-xs font-medium w-full group px-2 py-1.5 rounded-lg hover:bg-white/5"
          >
            <div className="flex items-center gap-2"><Settings size={14} /> Settings</div>
            <div className="text-[10px] font-mono text-accent-purple bg-accent-purple/10 px-1.5 py-0.5 rounded opacity-0 group-hover:opacity-100 transition-opacity">
              Claude 3.5
            </div>
          </button>
        </div>

        <div className="flex flex-col gap-1.5 pt-2 border-t border-border-subtle/50">
          <div className="flex justify-between items-center text-[10px] text-text-tertiary font-medium uppercase tracking-tighter">
            <span>Token Usage</span>
            <span className="text-text-secondary uppercase">2,481 / 100K</span>
          </div>
          <div className="w-full h-1 bg-bg-tertiary rounded-full overflow-hidden mb-2">
            <motion.div className="h-full bg-accent-purple" initial={{ width: 0 }} animate={{ width: '24%' }} transition={{ duration: 1 }} />
          </div>
          {memUsage && (
            <div className="flex justify-between items-center text-[10px] text-text-tertiary font-medium">
              <div className="flex items-center gap-1">
                <Activity size={10} className={memUsage.manus_rss_mb > 1500 ? "text-red-500" : "text-accent-teal"} />
                <span>Memory RSS</span>
              </div>
              <span className={memUsage.manus_rss_mb > 1500 ? "text-red-500" : "text-text-secondary"}>
                {Math.round(memUsage.manus_rss_mb)} MB
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Context Menu */}
      <SessionContextMenu
        x={contextMenu?.x ?? 0}
        y={contextMenu?.y ?? 0}
        visible={!!contextMenu}
        onClose={() => setContextMenu(null)}
        onAction={handleContextAction}
      />

      {/* Export Dialog */}
      <ExportDialog
        isOpen={!!exportSession}
        onClose={() => setExportSession(null)}
        onExport={handleConfirmExport}
        previewData={exportPreview}
      />
    </div>
  );
};

