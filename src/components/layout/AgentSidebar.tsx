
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
  Star,
} from 'lucide-react';
import { useAgentStore, AgentSession } from '../../store/useAgentStore';
import { useCostStore } from '../../store/useCostStore';
import { useSettingsStore } from '../../store/useSettingsStore';
import { apiFeeLabel, API_FEE_EXPLANATION, scopedUsageRecords, summarizeUsage, TOKEN_USAGE_EXPLANATION } from '../../lib/recordedUsage';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useNativeMemory } from '../../hooks/useNativeMemory';
import { useFeatureFlags } from '../../store/useFeatureFlags';
import { useSessionSearch } from '../../hooks/useSessionSearch';
import { sessionTagOptions, validateSessionTitle } from '../../lib/sessionPresentation';
import { SessionContextMenu } from './SessionContextMenu';
import { ConfirmDialog, PromptDialog } from '../ui/SessionDialogs';
import { ExportDialog } from '../Export/ExportDialog';
import { snapshotTranscript, type TranscriptExport } from '../../lib/sessionTranscriptExport';
import { useTranscriptStore } from '../../store/useTranscriptStore';
import { sessionHasPendingTasks, useTaskQueueStore } from '../../store/useTaskQueueStore';
import { SessionFolders, MoveSessionFolderDialog } from './SessionFolders';
import { sessionIdsForFolder, type FolderSelection } from '../../lib/sessionFolders';

/** 2481 -> "2.5K", 1_250_000 -> "1.3M". Keeps the footer readout to a fixed width. */
function formatTokenCount(tokens: number): string {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M`;
  if (tokens >= 1_000) return `${(tokens / 1_000).toFixed(1)}K`;
  return String(tokens);
}

const SessionItem = React.memo(({
  session, isActive, onClick, onContextMenu, onToggleFavorite
}: {
  session: AgentSession;
  isActive: boolean;
  onClick: (id: string) => void;
  onContextMenu: (e: React.MouseEvent, session: AgentSession) => void;
  onToggleFavorite: (id: string) => void;
}) => {
  const handleClick = useCallback(() => onClick(session.id), [onClick, session.id]);
  const handleContext = useCallback((e: React.MouseEvent) => onContextMenu(e, session), [onContextMenu, session]);
  const handleFavorite = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    onToggleFavorite(session.id);
  }, [onToggleFavorite, session.id]);

  return (
    <div
      data-session-id={session.id}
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
        <div className="flex items-center gap-1.5">
          <div className="text-[13px] font-medium text-text-secondary truncate group-hover:text-text-primary transition-colors">
            {session.title}
          </div>
          {session.favorite && <Star size={10} className="shrink-0 fill-amber-300 text-amber-300" />}
        </div>
        <div className="text-[10px] text-text-tertiary flex items-center gap-1">
          <Clock size={10} />
          {new Date(session.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
        </div>
      </div>
      <button
        onClick={handleFavorite}
        className={`p-1 rounded transition-all ${
          session.favorite
            ? 'text-amber-300 hover:bg-amber-300/10'
            : 'text-text-tertiary opacity-0 hover:bg-hover-overlay hover:text-amber-300 group-hover:opacity-100'
        }`}
        title={session.favorite ? 'Remove from favorites' : 'Add to favorites'}
      >
        <Star size={14} className={session.favorite ? 'fill-current' : undefined} />
      </button>
      <button
        onClick={(e) => { e.stopPropagation(); onContextMenu(e, session); }}
        className="opacity-0 group-hover:opacity-100 p-1 hover:bg-hover-overlay rounded transition-all text-text-tertiary hover:text-text-secondary"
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
  const { sessions, currentSessionId, setCurrentSession, addSession, renameSession, copySessionLabels, toggleSessionFavorite, status } = useAgentStore();
  const { flags } = useFeatureFlags();
  const costRecords = useCostStore((state) => state.records);
  const modelConfig = useSettingsStore((state) => state.modelConfig);
  const [searchQuery, setSearchQuery] = useState('');
  const [favoriteOnly, setFavoriteOnly] = useState(false);
  const [statusFilter, setStatusFilter] = useState<AgentSession['status'] | 'all'>('all');
  const [selectedTags,setSelectedTags]=useState<string[]>([]);
  const [showAllTags,setShowAllTags]=useState(false);
  const deferredSearchQuery = useDeferredValue(searchQuery);
  const [isPending, startTransition] = useTransition();
  const memUsage = useNativeMemory();
  const folders=useAgentStore(state=>state.sessionFolders);
  const [folderSelection,setFolderSelection]=useState<FolderSelection>('all');
  const [folderMoveTarget,setFolderMoveTarget]=useState<string|null>(null);
  useEffect(()=>{if(!flags.enableSessionFolders){setFolderMoveTarget(null);setFolderSelection('all');}},[flags.enableSessionFolders]);
  const folderIds=useMemo(()=>flags.enableSessionFolders?sessionIdsForFolder(folders,sessions,folderSelection):undefined,
    [flags.enableSessionFolders,folders,sessions,folderSelection]);

  // Context menu state
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; session: AgentSession } | null>(null);

  // Rename/delete run through in-app dialogs — `prompt()` is a no-op in WebView2.
  const [renameTarget, setRenameTarget] = useState<AgentSession | null>(null);
  const [renameError,setRenameError]=useState('');
  const [deleteTarget, setDeleteTarget] = useState<AgentSession | null>(null);
  const [deleteError, setDeleteError] = useState('');
  const deleteSessionBusy = useTaskQueueStore(state => !!deleteTarget && sessionHasPendingTasks(state.tasks, deleteTarget.id)) ||
    (!!deleteTarget && sessions.some(session => session.id === deleteTarget.id && session.status === 'running'));

  // Export state
  const [exportData, setExportData] = useState<TranscriptExport | null>(null);

  const { grouped, filteredCount, totalCount } = useSessionSearch(deferredSearchQuery, {
    favoriteOnly,
    status: statusFilter,
    tags: selectedTags,
    sessionIds: folderIds,
  });
  const tagOptions=useMemo(()=>sessionTagOptions(sessions),[sessions]);
  const visibleTags=tagOptions.filter((tag,index)=>showAllTags||index<6||selectedTags.includes(tag.key));
  // A deleted last session must not silently clear a selected filter.
  const staleTags=selectedTags.filter(key=>!tagOptions.some(tag=>tag.key===key)).map(key=>({key,label:key,count:0}));
  const filtersActive=favoriteOnly||statusFilter!=='all'||!!searchQuery.trim()||selectedTags.length>0||(flags.enableSessionFolders&&folderSelection!=='all');
  const favoriteCount = useMemo(() => sessions.filter(session => session.favorite).length, [sessions]);

  // Cumulative saved counts never imply the current model's context fill.
  // Historical tariffs and orphaned session records are not billing evidence.
  const usage = useMemo(() => ({
    ...summarizeUsage(scopedUsageRecords(costRecords, sessions.map(session => session.id), currentSessionId)),
    scope: currentSessionId ? 'session' : 'all sessions',
  }), [costRecords, currentSessionId, sessions]);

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
    // The menu can outlive a rename/delete. Resolve the actual selected ID
    // again before an edit, copy, export, or delete, not its captured title.
    const session=useAgentStore.getState().sessions.find(item=>item.id===contextMenu.session.id);
    if(!session){setContextMenu(null);return;}

    switch (actionId) {
      case 'favorite': {
        toggleSessionFavorite(session.id);
        break;
      }
      case 'rename': {
        setRenameError('');
        setRenameTarget(session);
        break;
      }
      case 'duplicate': {
        const newId=copySessionLabels(session.id);
        if(newId)setCurrentSession(newId);
        break;
      }
      case 'export': {
        const messages = useTranscriptStore.getState().messagesBySession;
        setExportData(snapshotTranscript(session, Object.hasOwn(messages, session.id) ? messages[session.id] : []));
        break;
      }
      case 'folder': {
        if(flags.enableSessionFolders)setFolderMoveTarget(session.id);
        break;
      }
      case 'delete': {
        setDeleteError('');
        setDeleteTarget(session);
        break;
      }
    }
    setContextMenu(null);
  }, [contextMenu, copySessionLabels, setCurrentSession, toggleSessionFavorite,flags.enableSessionFolders]);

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
      {/* Header — branding lives in the app header, so this starts at the primary action */}
      <div className="p-3 flex flex-col gap-3">
        <button
          onClick={handleNewSession}
          className="flex items-center justify-center gap-2 bg-accent-purple hover:bg-accent-purple/90 text-white font-medium py-2 px-4 rounded-lg transition-all active:scale-[0.98] shadow-lg shadow-accent-purple/20"
        >
          <Plus size={16} />
          <span className="text-sm">New Session</span>
        </button>

        <div className="relative group">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-text-tertiary group-focus-within:text-accent-purple transition-colors" size={14} />
          <input
            type="text"
            placeholder="Search sessions..."
            aria-label="Search session titles and tags"
            className="w-full bg-bg-tertiary border border-border-subtle focus:border-accent-purple/40 outline-none rounded-lg py-2 pl-9 pr-4 text-xs text-text-secondary transition-all"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>

        <div className="flex items-center justify-between gap-2 text-[10px] text-text-tertiary">
          <span>{filteredCount} of {totalCount} sessions</span>
          {filtersActive && (
            <button
              onClick={() => {
                setFavoriteOnly(false);
                setStatusFilter('all');
                setSearchQuery('');
                setSelectedTags([]);
                setFolderSelection('all');
              }}
              className="font-medium text-accent-purple hover:text-accent-purple/80"
              type="button"
            >
              Clear filters
            </button>
          )}
        </div>

        <div className="flex flex-wrap gap-1.5">
          <button
            onClick={() => setFavoriteOnly(prev => !prev)}
            aria-pressed={favoriteOnly}
            className={`flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium transition-colors ${
              favoriteOnly
                ? 'border-amber-300/50 bg-amber-300/10 text-amber-300'
                : 'border-border-subtle bg-bg-tertiary text-text-tertiary hover:text-text-secondary'
            }`}
            type="button"
          >
            <Star size={10} className={favoriteOnly ? 'fill-current' : undefined} />
            Favorites {favoriteCount > 0 ? favoriteCount : ''}
          </button>
          {[
            { id: 'all', label: 'All' },
            { id: 'running', label: 'Active' },
            { id: 'completed', label: 'Done' },
            { id: 'failed', label: 'Failed' },
          ].map(filter => (
            <button
              key={filter.id}
              onClick={() => setStatusFilter(filter.id as AgentSession['status'] | 'all')}
              aria-pressed={statusFilter===filter.id}
              className={`rounded-full border px-2 py-0.5 text-[10px] font-medium transition-colors ${
                statusFilter === filter.id
                  ? 'border-accent-purple/50 bg-accent-purple/20 text-accent-purple'
                  : 'border-border-subtle bg-bg-tertiary text-text-tertiary hover:text-text-secondary'
              }`}
              type="button"
            >
              {filter.label}
            </button>
          ))}
        </div>

        {/* Actual stored tags are independent exact filters; all selected
            tags must match, along with the separate title/tag search text. */}
        {(tagOptions.length>0||staleTags.length>0) && (
          <div className="flex flex-wrap gap-1.5 mt-2" role="group" aria-label="Session tag filters">
            {[...visibleTags,...staleTags].map(tag => (
              <button
                key={tag.key}
                type="button"
                aria-label={`Filter by tag ${tag.label}`}
                aria-pressed={selectedTags.includes(tag.key)}
                title={`${tag.count} matching saved sessions`}
                onClick={()=>setSelectedTags(prev=>prev.includes(tag.key)?prev.filter(key=>key!==tag.key):[...prev,tag.key])}
                className={`px-2 py-0.5 text-[10px] font-medium rounded-full border transition-colors ${
                  selectedTags.includes(tag.key)
                    ? 'bg-accent-purple/20 text-accent-purple border-accent-purple/50'
                    : 'bg-bg-tertiary text-text-tertiary border-border-subtle hover:text-text-secondary hover:border-accent-purple/30'
                }`}
              >
                {tag.label}
              </button>
            ))}
            {tagOptions.length>6 && <button type="button" aria-expanded={showAllTags}
              className="px-1 text-[10px] text-text-tertiary hover:text-text-secondary"
              onClick={()=>setShowAllTags(value=>!value)}>{showAllTags?'Fewer tags':'More tags'}</button>}
          </div>
        )}
      </div>

      {/* Session folders constrain the same search/date list. Empty folders
          and the first creation action are visible, not gated on membership. */}
      {flags.enableSessionFolders&&(
        <div className="border-t border-border-subtle/50 shrink-0 overflow-y-auto max-h-[40%]">
          <SessionFolders selection={folderSelection} onSelect={setFolderSelection}/>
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
                  onToggleFavorite={toggleSessionFavorite}
                />
              </div>
            );
          })}
        </div>

        {flatItems.length === 0 && (
          <div className="flex flex-col items-center justify-center p-8 opacity-20 text-center">
            <Zap size={32} className="mb-2" />
            <span className="text-xs uppercase tracking-widest font-bold">
              {filtersActive ? 'No matches' : 'No sessions'}
            </span>
          </div>
        )}
      </div>

      {/* Footer */}
      <div className="p-4 border-t border-border-subtle bg-bg-secondary/80 backdrop-blur-md flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <button
            onClick={() => useAgentStore.getState().setView('history')}
            className="flex items-center justify-between text-text-tertiary hover:text-text-secondary transition-colors text-xs font-medium w-full group px-2 py-1.5 rounded-lg hover:bg-hover-overlay"
          >
            <div className="flex items-center gap-2"><Clock size={14} /> History</div>
          </button>

          {flags.enableActivityDashboard && (
            <button
              onClick={onShowActivity}
              className="flex items-center justify-between text-text-tertiary hover:text-text-secondary transition-colors text-xs font-medium w-full group px-2 py-1.5 rounded-lg hover:bg-hover-overlay"
            >
              <div className="flex items-center gap-2"><BarChart3 size={14} /> Activity</div>
            </button>
          )}

          {flags.enablePromptLibrary && (
            <button
              onClick={onShowPromptLibrary}
              className="flex items-center justify-between text-text-tertiary hover:text-text-secondary transition-colors text-xs font-medium w-full group px-2 py-1.5 rounded-lg hover:bg-hover-overlay"
            >
              <div className="flex items-center gap-2"><BookOpen size={14} /> Prompts</div>
            </button>
          )}

          {flags.enableWorkflows && (
            <button
              onClick={() => useAgentStore.getState().setView('workflows')}
              className="flex items-center justify-between text-text-tertiary hover:text-text-secondary transition-colors text-xs font-medium w-full group px-2 py-1.5 rounded-lg hover:bg-hover-overlay"
            >
              <div className="flex items-center gap-2"><Zap size={14} /> Workflows</div>
            </button>
          )}

          {flags.enablePlugins && (
            <button
              onClick={() => useAgentStore.getState().setView('plugins')}
              className="flex items-center justify-between text-text-tertiary hover:text-text-secondary transition-colors text-xs font-medium w-full group px-2 py-1.5 rounded-lg hover:bg-hover-overlay"
            >
              <div className="flex items-center gap-2">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/></svg>
                Plugins
              </div>
            </button>
          )}

          <button
            onClick={() => useAgentStore.getState().setView('settings')}
            className="flex items-center justify-between text-text-tertiary hover:text-text-secondary transition-colors text-xs font-medium w-full group px-2 py-1.5 rounded-lg hover:bg-hover-overlay"
          >
            <div className="flex items-center gap-2"><Settings size={14} /> Settings</div>
            <div
              className="max-w-[46%] truncate text-[10px] font-mono text-accent-purple bg-accent-purple/10 px-1.5 py-0.5 rounded opacity-0 group-hover:opacity-100 transition-opacity"
              title={`${modelConfig.provider} / ${modelConfig.model}`}
            >
              {modelConfig.model}
            </div>
          </button>
        </div>

        <div aria-label="Saved usage summary" className="flex flex-col gap-1.5 pt-2 border-t border-border-subtle/50">
          <div className="flex justify-between items-center gap-2 text-[10px] text-text-tertiary font-medium uppercase tracking-tighter">
            <span title={TOKEN_USAGE_EXPLANATION}>Saved tokens ({usage.scope})</span>
            <span className="text-text-secondary uppercase" title={usage.tokens === null ? 'No valid saved token counts' : `${usage.tokens.toLocaleString()} recorded or estimated tokens. ${TOKEN_USAGE_EXPLANATION}`}>
              {usage.tokens === null ? 'Not recorded' : formatTokenCount(usage.tokens)}
            </span>
          </div>
          <div className="flex justify-between items-center gap-2 text-[10px] text-text-tertiary font-medium mb-2">
            <span title={API_FEE_EXPLANATION}>API fee estimate</span>
            <span className="text-text-secondary font-mono text-right" title={API_FEE_EXPLANATION}>{apiFeeLabel(usage)}</span>
          </div>
          {usage.count > 0 && <p className="text-[10px] text-text-tertiary leading-4 -mt-1">Saved counts{usage.missingTokenFields > 0 ? ' (partial)' : ''}, not live context usage.</p>}
          {memUsage && (
            <div className="flex justify-between items-center text-[10px] text-text-tertiary font-medium">
              <div className="flex items-center gap-1">
                <Activity size={10} className={memUsage.manus_rss_mb > 1500 ? "text-red-500" : "text-accent-teal"} />
                <span>App process RSS</span>
              </div>
              <span className={memUsage.manus_rss_mb > 1500 ? "text-red-500" : "text-text-secondary"}>
                {Math.round(memUsage.manus_rss_mb)} MiB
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
        showFolderAction={flags.enableSessionFolders}
        onClose={() => setContextMenu(null)}
        onAction={handleContextAction}
      />

      {flags.enableSessionFolders&&<MoveSessionFolderDialog sessionId={folderMoveTarget} onClose={()=>setFolderMoveTarget(null)}/>}

      <PromptDialog
        open={!!renameTarget}
        title="Rename session"
        label="Give this session a name you'll recognize later."
        initialValue={renameTarget?.title ?? ''}
        confirmLabel="Rename"
        validateValue={value=>{const result=validateSessionTitle(value);return result.ok===false?result.error:undefined;}}
        error={renameError}
        onConfirm={(title) => {
          if (!renameTarget)return;
          const result=renameSession(renameTarget.id,title);
          if(result.ok===false){setRenameError(result.error);return;}
          setRenameTarget(null);setRenameError('');
        }}
        onCancel={() => {setRenameTarget(null);setRenameError('');}}
      />

      <ConfirmDialog
        open={!!deleteTarget}
        title={`Delete "${deleteTarget?.title ?? ''}"?`}
        description={deleteError || (deleteSessionBusy
          ? 'Stop or cancel this session’s unfinished tasks before deleting it.'
          : 'Remove this session, its unsent saved draft, chat, task records, and transcript search entry from this app. This does not delete exported files, model provider copies, or separate audit records. This cannot be undone.')}
        confirmLabel="Delete"
        confirmDisabled={deleteSessionBusy}
        destructive
        onConfirm={() => {
          if (!deleteTarget) return;
          try {
            const outcome = useAgentStore.getState().deleteSession(deleteTarget.id);
            if (outcome === 'busy') return;
            setDeleteTarget(null);
          } catch {
            setDeleteError('Could not remove all local records. Try again before leaving this dialog.');
          }
        }}
        onCancel={() => setDeleteTarget(null)}
      />

      {/* Export Dialog */}
      {exportData && <ExportDialog data={exportData} onClose={() => setExportData(null)} />}
    </div>
  );
};
