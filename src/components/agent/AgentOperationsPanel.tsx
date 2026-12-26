import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  Copy,
  Database,
  DollarSign,
  Download,
  FileDown,
  FileSearch,
  Loader2,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useAgentStore } from '../../store/useAgentStore';
import { isPrivateTranscriptRecord, useTranscriptStore } from '../../store/useTranscriptStore';
import { transcriptText } from '../../lib/sessionTranscriptExport';
import { composerDrafts, type ComposerDraftScope } from '../../lib/composerDrafts';
import { captureCurrentTranscript, copyScopedText } from '../../lib/scopedTranscriptActions';
import { downloadError, DOWNLOAD_REQUESTED, saveTranscript } from '../../lib/saveTranscript';
import { useWorkspaceIndexStore, workspaceIndexBodyExcerpt } from '../../store/useWorkspaceIndexStore';
import { useCostStore } from '../../store/useCostStore';
import { apiFeeLabel, API_FEE_EXPLANATION, recordTokenBasis, scopedUsageRecords, summarizeUsage, TOKEN_USAGE_EXPLANATION } from '../../lib/recordedUsage';
import { read_file } from '../../lib/tauri';

type OperationsTab = 'search' | 'cost' | 'index' | 'export';

interface AgentOperationsPanelProps {
  activeSessionId?: string | null;
  onClose: () => void;
}

const TABS: Array<{ id: OperationsTab; label: string; icon: React.ElementType }> = [
  { id: 'search', label: 'Search', icon: Search },
  { id: 'cost', label: 'Costs', icon: DollarSign },
  { id: 'index', label: 'Index', icon: Database },
  { id: 'export', label: 'Export', icon: FileDown },
];


function getSessionTitle(sessionId: string, sessions: ReturnType<typeof useAgentStore.getState>['sessions']) {
  return sessions.find((session) => session.id === sessionId)?.title || sessionId;
}

function getPathTitle(path: string) {
  return path.split(/[\\/]/).filter(Boolean).pop() || path;
}

export const AgentOperationsPanel: React.FC<AgentOperationsPanelProps> = ({
  activeSessionId,
  onClose,
}) => {
  const [activeTab, setActiveTab] = useState<OperationsTab>('search');
  const [searchQuery, setSearchQuery] = useState('');
  const [indexQuery, setIndexQuery] = useState('');
  const [filePath, setFilePath] = useState('');
  const [memoryTitle, setMemoryTitle] = useState('');
  const [memoryContent, setMemoryContent] = useState('');
  const [indexStatus, setIndexStatus] = useState<string | null>(null);
  const [isIndexingFile, setIsIndexingFile] = useState(false);
  const exportScope=useSyncExternalStore(composerDrafts.subscribe,composerDrafts.getScope,composerDrafts.getScope);
  const exportEpoch=useRef(0);
  useEffect(()=>()=>{++exportEpoch.current;},[]);
  const [exportFeedback,setExportFeedback]=useState<{scope:ComposerDraftScope;action:'copy'|'download';ok:boolean;message?:string}|null>(null);
  const visibleFeedback=exportFeedback?.scope===exportScope?exportFeedback:null;
  const copied=visibleFeedback?.action==='copy'&&visibleFeedback.ok;
  const downloadNotice=visibleFeedback?.action==='download'&&visibleFeedback.ok;
  const exportError=visibleFeedback&&!visibleFeedback.ok?visibleFeedback.message:'';
  const { sessions, setCurrentSession } = useAgentStore();
  const {
    messagesBySession,
    eventsBySession,
    summariesBySession,
  } = useTranscriptStore();
  const {
    documents,
    upsertDocument,
    saveMemoryNote,
    removeMemoryNote,
    removeDocument,
    clearIndex,
    search: searchWorkspaceIndex,
  } = useWorkspaceIndexStore();
  const knownSessions = useMemo(() => new Set(sessions.map(session => session.id)), [sessions]);
  const isVisibleDocument = (document: (typeof documents)[number]) => document.source !== 'session' ||
    (!!document.sessionId && knownSessions.has(document.sessionId));
  const visibleDocuments = documents.filter(isVisibleDocument);
  const {
    records,
    clearSessionCosts,
    clearAllCosts,
  } = useCostStore();

  const transcriptSearchResults = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return [];

    const results: Array<{
      id: string;
      sessionId: string;
      title: string;
      label: string;
      snippet: string;
      timestamp: number;
    }> = [];

    Object.entries(messagesBySession).forEach(([sessionId, messages]) => {
      if (!knownSessions.has(sessionId)) return;
      messages.forEach((message) => {
        if (isPrivateTranscriptRecord(message) || !message.content.toLowerCase().includes(query)) return;
        results.push({
          id: message.id,
          sessionId,
          title: getSessionTitle(sessionId, sessions),
          label: `${message.role} message`,
          snippet: message.content.replace(/\s+/g, ' ').slice(0, 220),
          timestamp: message.timestamp,
        });
      });
    });

    Object.entries(eventsBySession).forEach(([sessionId, events]) => {
      if (!knownSessions.has(sessionId)) return;
      events.forEach((event) => {
        if (isPrivateTranscriptRecord(event)) return;
        const content = `${event.label} ${event.detail}`;
        if (!content.toLowerCase().includes(query)) return;
        results.push({
          id: event.id,
          sessionId,
          title: getSessionTitle(sessionId, sessions),
          label: event.label,
          snippet: event.detail.replace(/\s+/g, ' ').slice(0, 220),
          timestamp: event.timestamp,
        });
      });
    });

    Object.entries(summariesBySession).forEach(([sessionId, summary]) => {
      if (!knownSessions.has(sessionId)) return;
      if (!summary.toLowerCase().includes(query)) return;
      results.push({
        id: `summary-${sessionId}`,
        sessionId,
        title: getSessionTitle(sessionId, sessions),
        label: 'summary',
        snippet: summary.replace(/\s+/g, ' ').slice(0, 220),
        timestamp: sessions.find((session) => session.id === sessionId)?.timestamp || Date.now(),
      });
    });

    return results.sort((a, b) => b.timestamp - a.timestamp).slice(0, 10);
  }, [eventsBySession, knownSessions, messagesBySession, searchQuery, sessions, summariesBySession]);

  const workspaceResults = useMemo(
    () => searchQuery.trim() ? searchWorkspaceIndex(searchQuery, documents.length)
      .filter(({document}) => isVisibleDocument(document)).slice(0,8) : [],
    [documents, knownSessions, searchQuery, searchWorkspaceIndex]
  );

  const indexResults = useMemo(
    () => indexQuery.trim() ? searchWorkspaceIndex(indexQuery, documents.length)
      .filter(({document}) => isVisibleDocument(document)).slice(0,8) : [],
    [documents, knownSessions, indexQuery, searchWorkspaceIndex]
  );

  const activeSessionCostRecords = scopedUsageRecords(records, sessions.map(session => session.id), activeSessionId);
  const usage = summarizeUsage(activeSessionCostRecords);

  const selected = sessions.find(session => session.id === activeSessionId);
  const beginExport = (button:HTMLButtonElement) => {
    const snapshot=captureCurrentTranscript(exportScope,activeSessionId);
    if(!snapshot||!button.isConnected)return;
    const epoch=++exportEpoch.current;
    const current=()=>exportEpoch.current===epoch&&button.isConnected&&snapshot.isCurrent();
    if(!current())return;
    setExportFeedback(null);
    return {data:snapshot.data,current,epoch};
  };

  const saveChatJson = async (event:React.MouseEvent<HTMLButtonElement>) => {
    const exportAction=beginExport(event.currentTarget);
    if(!exportAction)return;
    const {data,current}=exportAction;
    try {
      if(!current())return;
      await saveTranscript(data, 'json', {size:'a4', orientation:'portrait'});
      if(current())setExportFeedback({scope:exportScope,action:'download',ok:true});
    } catch (error) {
      if(current())setExportFeedback({scope:exportScope,action:'download',ok:false,message:downloadError(error)});
    }
  };

  const copyMarkdownExport = async (event:React.MouseEvent<HTMLButtonElement>) => {
    const exportAction=beginExport(event.currentTarget);
    if(!exportAction)return;
    const {data,current,epoch}=exportAction;
    const result=await copyScopedText(transcriptText(data,'markdown'),current);
    if(result==='stale'||!current())return;
    setExportFeedback({scope:exportScope,action:'copy',ok:result==='copied',
      message:result==='failed'?'Could not copy the chat.':undefined});
    if(result==='copied')setTimeout(()=>{if(exportEpoch.current===epoch)setExportFeedback(null);},1500);
  };

  const indexFile = async () => {
    if (!filePath.trim()) return;
    setIsIndexingFile(true);
    setIndexStatus(null);
    try {
      const content = await read_file({ path: filePath.trim() });
      upsertDocument({
        id: `file:${filePath.trim()}`,
        source: 'file',
        title: getPathTitle(filePath.trim()),
        path: filePath.trim(),
        content,
      });
      setFilePath('');
      setIndexStatus('File indexed.');
    } catch (error: any) {
      setIndexStatus(error?.message || 'Unable to read file.');
    } finally {
      setIsIndexingFile(false);
    }
  };

  const addMemory = () => {
    try {
      saveMemoryNote(memoryTitle, memoryContent);
      setMemoryTitle('');
      setMemoryContent('');
      setIndexStatus('Memory added.');
    } catch (error) {
      setIndexStatus(error instanceof Error ? error.message : 'Could not save the memory note.');
    }
  };

  return (
    <section className="border-b border-border-subtle bg-bg-secondary/30 px-6 py-3">
      <div className="mx-auto max-w-5xl overflow-hidden rounded-lg border border-border-subtle bg-bg-primary/70">
        <div className="flex items-center justify-between gap-3 border-b border-border-subtle p-3">
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-text-primary">Operations Center</h3>
            <p className="text-[11px] text-text-tertiary">Search transcripts, manage index memory, track costs, and export saved chat.</p>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-text-tertiary hover:bg-bg-tertiary hover:text-text-primary"
            type="button"
            title="Close operations center"
          >
            <X size={16} />
          </button>
        </div>

        <div className="flex flex-wrap gap-1 border-b border-border-subtle bg-bg-secondary/40 p-2">
          {TABS.map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                  activeTab === tab.id
                    ? 'bg-text-primary text-bg-primary'
                    : 'text-text-tertiary hover:bg-hover-overlay hover:text-text-secondary'
                }`}
                type="button"
              >
                <Icon size={13} />
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="max-h-[360px] overflow-y-auto p-3">
          {activeTab === 'search' && (
            <div className="space-y-3">
              <div className="relative">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-text-tertiary" />
                <input
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  placeholder="Search all transcripts and indexed workspace memory..."
                  className="w-full rounded-lg border border-border-subtle bg-bg-secondary py-2 pl-9 pr-3 text-sm text-text-primary outline-none focus:border-accent-purple/40"
                />
              </div>

              <div className="grid gap-2 md:grid-cols-2">
                <div className="rounded-lg border border-border-subtle bg-bg-secondary/40 p-3">
                  <div className="mb-2 text-[11px] font-bold uppercase tracking-wider text-text-tertiary">Transcript Results</div>
                  {transcriptSearchResults.length === 0 ? (
                    <p className="text-xs text-text-tertiary">No matching messages, events, or summaries.</p>
                  ) : (
                    <div className="space-y-2">
                      {transcriptSearchResults.map((result) => (
                        <button
                          key={result.id}
                          onClick={() => setCurrentSession(result.sessionId)}
                          className="w-full rounded-lg bg-bg-primary/70 p-2 text-left hover:bg-bg-tertiary"
                          type="button"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate text-xs font-semibold text-text-secondary">{result.title}</span>
                            <span className="shrink-0 text-[10px] text-accent-teal">{result.label}</span>
                          </div>
                          <p className="mt-1 line-clamp-2 text-[11px] leading-4 text-text-tertiary">{result.snippet}</p>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="rounded-lg border border-border-subtle bg-bg-secondary/40 p-3">
                  <div className="mb-2 text-[11px] font-bold uppercase tracking-wider text-text-tertiary">Workspace Index Results</div>
                  {workspaceResults.length === 0 ? (
                    <p className="text-xs text-text-tertiary">No matching indexed files, sessions, or memory notes.</p>
                  ) : (
                    <div className="space-y-2">
                      {workspaceResults.map((result) => (
                        <button
                          key={result.document.id}
                          onClick={() => result.document.sessionId && setCurrentSession(result.document.sessionId)}
                          className="w-full rounded-lg bg-bg-primary/70 p-2 text-left hover:bg-bg-tertiary"
                          type="button"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate text-xs font-semibold text-text-secondary">{result.document.title}</span>
                            <span className="shrink-0 text-[10px] text-accent-purple">{result.document.source}</span>
                          </div>
                          <p className="mt-1 line-clamp-2 text-[11px] leading-4 text-text-tertiary">
                            {result.highlights[0] || workspaceIndexBodyExcerpt(result.document.content)}
                          </p>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {activeTab === 'cost' && (
            <div className="space-y-3">
              <div className="grid gap-2 sm:grid-cols-3">
                <div className="rounded-lg border border-border-subtle bg-bg-secondary/50 p-3">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-text-tertiary">API fee estimate</div>
                  <div className="mt-1 font-mono text-xl text-text-primary">{apiFeeLabel(usage)}</div>
                </div>
                <div className="rounded-lg border border-border-subtle bg-bg-secondary/50 p-3">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-text-tertiary">Saved Prompt Tokens</div>
                  <div className="mt-1 font-mono text-xl text-text-primary">{usage.promptTokens ?? 'Not recorded'}</div>
                </div>
                <div className="rounded-lg border border-border-subtle bg-bg-secondary/50 p-3">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-text-tertiary">Saved Completion Tokens</div>
                  <div className="mt-1 font-mono text-xl text-text-primary">{usage.completionTokens ?? 'Not recorded'}</div>
                </div>
              </div>

              <div className="rounded-lg border border-border-subtle bg-bg-secondary/40 p-3 space-y-1 text-xs leading-5 text-text-tertiary">
                <p>{usage.localRecords} verified loopback local record{usage.localRecords === 1 ? '' : 's'} · {usage.unpricedRecords} unpriced</p>
                <p>{API_FEE_EXPLANATION}</p>
                <p>{TOKEN_USAGE_EXPLANATION}</p>
                {usage.missingTokenFields > 0 && <p>{usage.missingTokenFields} token fields were unavailable; totals include known counts only.</p>}
              </div>

              <div className="flex items-center justify-end gap-2">
                <button
                  onClick={() => activeSessionId && clearSessionCosts(activeSessionId)}
                  disabled={!activeSessionId || activeSessionCostRecords.length === 0}
                  className="rounded-lg border border-border-subtle px-3 py-1.5 text-xs font-medium text-text-tertiary hover:bg-bg-tertiary disabled:cursor-not-allowed disabled:opacity-40"
                  type="button"
                >
                  Clear Session Costs
                </button>
                <button
                  onClick={clearAllCosts}
                  disabled={records.length === 0}
                  className="rounded-lg border border-border-subtle px-3 py-1.5 text-xs font-medium text-text-tertiary hover:bg-bg-tertiary disabled:cursor-not-allowed disabled:opacity-40"
                  type="button"
                >
                  Clear All Costs
                </button>
              </div>

              <div className="rounded-lg border border-border-subtle bg-bg-secondary/40">
                {activeSessionCostRecords.length === 0 ? (
                  <p className="p-3 text-xs text-text-tertiary">No saved usage records for this selection.</p>
                ) : (
                  activeSessionCostRecords.slice(0, 8).map(record => {
                    const rowUsage = summarizeUsage([record]);
                    return (
                    <div key={record.id} className="flex items-center justify-between gap-3 border-b border-border-subtle p-3 last:border-b-0">
                      <div>
                        <div className="text-xs font-semibold text-text-secondary">{record.provider}/{record.model}</div>
                        <div className="mt-1 text-[11px] text-text-tertiary">{new Date(record.createdAt).toLocaleString()}</div>
                      </div>
                      <div className="text-right font-mono text-xs text-text-primary">
                        {apiFeeLabel(rowUsage)}
                        <div className="mt-1 text-[10px] text-text-tertiary">
                          {rowUsage.tokens === null ? 'No saved tokens' : `${rowUsage.tokens} tokens`}
                          {' · '}{recordTokenBasis(record)}
                        </div>
                      </div>
                    </div>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {activeTab === 'index' && (
            <div className="space-y-3">
              <div className="grid gap-2 md:grid-cols-[1fr_auto]">
                <input
                  value={filePath}
                  onChange={(event) => setFilePath(event.target.value)}
                  placeholder="File path to index, e.g. src/components/App.tsx"
                  className="rounded-lg border border-border-subtle bg-bg-secondary px-3 py-2 text-sm text-text-primary outline-none focus:border-accent-purple/40"
                />
                <button
                  onClick={indexFile}
                  disabled={!filePath.trim() || isIndexingFile}
                  className="flex items-center justify-center gap-2 rounded-lg border border-border-subtle bg-bg-tertiary px-3 py-2 text-sm font-semibold text-text-secondary hover:border-accent-purple/30 disabled:cursor-not-allowed disabled:opacity-40"
                  type="button"
                >
                  {isIndexingFile ? <Loader2 size={14} className="animate-spin" /> : <FileSearch size={14} />}
                  Index File
                </button>
              </div>

              <div className="grid gap-2 md:grid-cols-[0.65fr_1fr_auto]">
                <input
                  value={memoryTitle}
                  onChange={(event) => setMemoryTitle(event.target.value)}
                  placeholder="Memory title"
                  className="rounded-lg border border-border-subtle bg-bg-secondary px-3 py-2 text-sm text-text-primary outline-none focus:border-accent-purple/40"
                />
                <input
                  value={memoryContent}
                  onChange={(event) => setMemoryContent(event.target.value)}
                  placeholder="Memory content to make searchable"
                  className="rounded-lg border border-border-subtle bg-bg-secondary px-3 py-2 text-sm text-text-primary outline-none focus:border-accent-purple/40"
                />
                <button
                  onClick={addMemory}
                  disabled={!memoryContent.trim()}
                  className="flex items-center justify-center gap-2 rounded-lg border border-border-subtle bg-bg-tertiary px-3 py-2 text-sm font-semibold text-text-secondary hover:border-accent-purple/30 disabled:cursor-not-allowed disabled:opacity-40"
                  type="button"
                >
                  <Plus size={14} />
                  Add Memory
                </button>
              </div>

              {indexStatus && <div className="text-xs text-text-tertiary">{indexStatus}</div>}

              <div className="relative">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-text-tertiary" />
                <input
                  value={indexQuery}
                  onChange={(event) => setIndexQuery(event.target.value)}
                  placeholder={`${visibleDocuments.length} indexed documents. Search index...`}
                  className="w-full rounded-lg border border-border-subtle bg-bg-secondary py-2 pl-9 pr-3 text-sm text-text-primary outline-none focus:border-accent-purple/40"
                />
              </div>

              <div className="flex items-center justify-end">
                <button
                  onClick={() => { if (window.confirm('Clear saved file and session search records? Manual memory notes will remain.')) clearIndex(); }}
                  disabled={!visibleDocuments.some(document => document.source !== 'memory')}
                  className="flex items-center gap-1.5 rounded-lg border border-border-subtle px-3 py-1.5 text-xs font-medium text-text-tertiary hover:bg-bg-tertiary disabled:cursor-not-allowed disabled:opacity-40"
                  type="button"
                >
                  <Trash2 size={13} />
                  Clear file & session index
                </button>
              </div>

              <div className="grid gap-2">
                {(indexQuery.trim() ? indexResults.map((result) => result.document) : visibleDocuments.slice(0, 8)).map((document) => (
                  <div key={document.id} className="flex items-start gap-3 rounded-lg bg-bg-secondary/50 p-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-xs font-semibold text-text-secondary">{document.title}</span>
                        <span className="rounded-full border border-border-subtle px-2 py-0.5 text-[10px] uppercase text-text-tertiary">{document.source}</span>
                      </div>
                      <p className="mt-1 line-clamp-2 text-[11px] leading-4 text-text-tertiary">{document.path || document.content}</p>
                    </div>
                    <button
                      onClick={() => {
                        if (document.source === 'memory') {
                          if (window.confirm('Remove this saved memory note from the local profile?')) removeMemoryNote(document.id);
                        } else removeDocument(document.id);
                      }}
                      className="rounded-lg p-1.5 text-text-tertiary hover:bg-bg-tertiary hover:text-red-400"
                      type="button"
                      title="Remove document"
                    >
                      <X size={13} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {activeTab === 'export' && (
            <div className="space-y-3">
              <div className="rounded-lg border border-border-subtle bg-bg-secondary/40 p-3">
                <div className="text-sm font-semibold text-text-primary">Export saved chat</div>
                <p className="mt-1 text-xs leading-5 text-text-tertiary">
                  Only the selected session’s saved user and assistant messages are included, including any visible file or note-based answers. Separate source files, tool logs, diagnostic data, and indexed files are excluded. Review your chat before sharing.
                </p>
              </div>

              <div className="grid gap-2 sm:grid-cols-2">
                <button
                  onClick={saveChatJson}
                  disabled={!selected}
                  className="flex items-center justify-center gap-2 rounded-lg border border-border-subtle bg-bg-tertiary px-4 py-3 text-sm font-semibold text-text-secondary hover:border-accent-purple/30 disabled:cursor-not-allowed disabled:opacity-40"
                  type="button"
                >
                  <Download size={15} />
                  Download chat JSON
                </button>
                <button
                  onClick={copyMarkdownExport}
                  disabled={!selected}
                  className="flex items-center justify-center gap-2 rounded-lg border border-border-subtle bg-bg-tertiary px-4 py-3 text-sm font-semibold text-text-secondary hover:border-accent-purple/30 disabled:cursor-not-allowed disabled:opacity-40"
                  type="button"
                >
                  <Copy size={15} />
                  {copied ? 'Copied Markdown' : 'Copy chat Markdown'}
                </button>
              </div>

              {!selected && <p className="text-xs text-text-tertiary">Open a session to export its chat.</p>}
              {selected && downloadNotice && <p role="status" className="text-xs text-text-secondary">{DOWNLOAD_REQUESTED}</p>}
              {exportError && <p role="alert" className="text-xs text-red-400">{exportError}</p>}
            </div>
          )}
        </div>
      </div>
    </section>
  );
};
