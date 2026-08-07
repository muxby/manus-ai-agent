import React, { useMemo, useState } from 'react';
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
import {
  exportTranscriptMarkdown,
  useTranscriptStore,
} from '../../store/useTranscriptStore';
import { useWorkspaceIndexStore } from '../../store/useWorkspaceIndexStore';
import { useCostStore } from '../../store/useCostStore';
import { useApprovalStore } from '../../store/useApprovalStore';
import { useCrashReportStore } from '../../store/useCrashReportStore';
import { read_file } from '../../lib/tauri';

type OperationsTab = 'search' | 'cost' | 'index' | 'export';

interface AgentOperationsPanelProps {
  activeSessionId?: string | null;
  displayTitle: string;
  onClose: () => void;
}

const TABS: Array<{ id: OperationsTab; label: string; icon: React.ElementType }> = [
  { id: 'search', label: 'Search', icon: Search },
  { id: 'cost', label: 'Costs', icon: DollarSign },
  { id: 'index', label: 'Index', icon: Database },
  { id: 'export', label: 'Export', icon: FileDown },
];

async function writeClipboard(text: string) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    document.execCommand('copy');
    document.body.removeChild(textarea);
  }
}

function downloadJson(filename: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function getSessionTitle(sessionId: string, sessions: ReturnType<typeof useAgentStore.getState>['sessions']) {
  return sessions.find((session) => session.id === sessionId)?.title || sessionId;
}

function getPathTitle(path: string) {
  return path.split(/[\\/]/).filter(Boolean).pop() || path;
}

export const AgentOperationsPanel: React.FC<AgentOperationsPanelProps> = ({
  activeSessionId,
  displayTitle,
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
  const [copied, setCopied] = useState(false);
  const { sessions, setCurrentSession } = useAgentStore();
  const {
    messagesBySession,
    eventsBySession,
    summariesBySession,
  } = useTranscriptStore();
  const {
    documents,
    upsertDocument,
    removeDocument,
    clearIndex,
    search: searchWorkspaceIndex,
  } = useWorkspaceIndexStore();
  const {
    records,
    clearSessionCosts,
    clearAllCosts,
  } = useCostStore();
  const { requests } = useApprovalStore();
  const { reports } = useCrashReportStore();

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
      messages.forEach((message) => {
        if (!message.content.toLowerCase().includes(query)) return;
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
      events.forEach((event) => {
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
  }, [eventsBySession, messagesBySession, searchQuery, sessions, summariesBySession]);

  const workspaceResults = useMemo(
    () => searchQuery.trim() ? searchWorkspaceIndex(searchQuery, 8) : [],
    [documents, searchQuery, searchWorkspaceIndex]
  );

  const indexResults = useMemo(
    () => indexQuery.trim() ? searchWorkspaceIndex(indexQuery, 8) : [],
    [documents, indexQuery, searchWorkspaceIndex]
  );

  const activeSessionCostRecords = activeSessionId
    ? records.filter((record) => record.sessionId === activeSessionId)
    : records;
  const totalCost = activeSessionCostRecords.reduce((total, record) => total + record.estimatedCostUsd, 0);
  const totalPromptTokens = activeSessionCostRecords.reduce((total, record) => total + record.promptTokens, 0);
  const totalCompletionTokens = activeSessionCostRecords.reduce((total, record) => total + record.completionTokens, 0);

  const activeMessages = activeSessionId ? messagesBySession[activeSessionId] || [] : [];
  const activeEvents = activeSessionId ? eventsBySession[activeSessionId] || [] : [];
  const activeSummary = activeSessionId ? summariesBySession[activeSessionId] : undefined;

  const buildExportBundle = () => ({
    exportedAt: new Date().toISOString(),
    session: activeSessionId
      ? {
          id: activeSessionId,
          title: displayTitle,
          summary: activeSummary,
          markdown: exportTranscriptMarkdown(displayTitle, activeMessages, activeEvents, activeSummary),
          messages: activeMessages,
          events: activeEvents,
        }
      : null,
    costs: activeSessionId
      ? records.filter((record) => record.sessionId === activeSessionId)
      : records,
    approvals: activeSessionId
      ? requests.filter((request) => request.sessionId === activeSessionId)
      : requests,
    crashReports: reports,
    workspaceIndex: activeSessionId
      ? documents.filter((document) => document.sessionId === activeSessionId || document.source !== 'session')
      : documents,
  });

  const copyMarkdownExport = async () => {
    if (!activeSessionId) return;
    const bundle = buildExportBundle();
    const costSummary = `\n\n## Cost Summary\n\n- Estimated cost: $${totalCost.toFixed(4)}\n- Prompt tokens: ${totalPromptTokens}\n- Completion tokens: ${totalCompletionTokens}\n`;
    await writeClipboard(`${bundle.session?.markdown || ''}${costSummary}`);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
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
    const content = memoryContent.trim();
    if (!content) return;
    const title = memoryTitle.trim() || content.slice(0, 48);
    upsertDocument({
      id: `memory:${Date.now()}`,
      source: 'memory',
      title,
      content,
      sessionId: activeSessionId || undefined,
    });
    setMemoryTitle('');
    setMemoryContent('');
    setIndexStatus('Memory added.');
  };

  return (
    <section className="border-b border-border-subtle bg-bg-secondary/30 px-6 py-3">
      <div className="mx-auto max-w-5xl overflow-hidden rounded-lg border border-border-subtle bg-bg-primary/70">
        <div className="flex items-center justify-between gap-3 border-b border-border-subtle p-3">
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-text-primary">Operations Center</h3>
            <p className="text-[11px] text-text-tertiary">Search transcripts, manage index memory, track costs, and export bundles.</p>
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
                            {result.highlights[0] || result.document.content.slice(0, 180)}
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
                  <div className="text-[10px] font-bold uppercase tracking-wider text-text-tertiary">Estimated Cost</div>
                  <div className="mt-1 font-mono text-xl text-text-primary">${totalCost.toFixed(4)}</div>
                </div>
                <div className="rounded-lg border border-border-subtle bg-bg-secondary/50 p-3">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-text-tertiary">Prompt Tokens</div>
                  <div className="mt-1 font-mono text-xl text-text-primary">{totalPromptTokens}</div>
                </div>
                <div className="rounded-lg border border-border-subtle bg-bg-secondary/50 p-3">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-text-tertiary">Completion Tokens</div>
                  <div className="mt-1 font-mono text-xl text-text-primary">{totalCompletionTokens}</div>
                </div>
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
                  <p className="p-3 text-xs text-text-tertiary">No cost records yet. Completed runs are estimated automatically.</p>
                ) : (
                  activeSessionCostRecords.slice(0, 8).map((record) => (
                    <div key={record.id} className="flex items-center justify-between gap-3 border-b border-border-subtle p-3 last:border-b-0">
                      <div>
                        <div className="text-xs font-semibold text-text-secondary">{record.provider}/{record.model}</div>
                        <div className="mt-1 text-[11px] text-text-tertiary">{new Date(record.createdAt).toLocaleString()}</div>
                      </div>
                      <div className="text-right font-mono text-xs text-text-primary">
                        ${record.estimatedCostUsd.toFixed(4)}
                        <div className="mt-1 text-[10px] text-text-tertiary">{record.promptTokens + record.completionTokens} tokens</div>
                      </div>
                    </div>
                  ))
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
                  placeholder={`${documents.length} indexed documents. Search index...`}
                  className="w-full rounded-lg border border-border-subtle bg-bg-secondary py-2 pl-9 pr-3 text-sm text-text-primary outline-none focus:border-accent-purple/40"
                />
              </div>

              <div className="flex items-center justify-end">
                <button
                  onClick={clearIndex}
                  disabled={documents.length === 0}
                  className="flex items-center gap-1.5 rounded-lg border border-border-subtle px-3 py-1.5 text-xs font-medium text-text-tertiary hover:bg-bg-tertiary disabled:cursor-not-allowed disabled:opacity-40"
                  type="button"
                >
                  <Trash2 size={13} />
                  Clear Index
                </button>
              </div>

              <div className="grid gap-2">
                {(indexQuery.trim() ? indexResults.map((result) => result.document) : documents.slice(0, 8)).map((document) => (
                  <div key={document.id} className="flex items-start gap-3 rounded-lg bg-bg-secondary/50 p-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-xs font-semibold text-text-secondary">{document.title}</span>
                        <span className="rounded-full border border-border-subtle px-2 py-0.5 text-[10px] uppercase text-text-tertiary">{document.source}</span>
                      </div>
                      <p className="mt-1 line-clamp-2 text-[11px] leading-4 text-text-tertiary">{document.path || document.content}</p>
                    </div>
                    <button
                      onClick={() => removeDocument(document.id)}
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
                <div className="text-sm font-semibold text-text-primary">Export Bundle</div>
                <p className="mt-1 text-xs leading-5 text-text-tertiary">
                  Bundles include transcript messages, timeline events, summaries, cost records, approvals, crash reports, and workspace index documents.
                </p>
              </div>

              <div className="grid gap-2 sm:grid-cols-2">
                <button
                  onClick={() => downloadJson(`manus-export-${activeSessionId || 'workspace'}-${Date.now()}.json`, buildExportBundle())}
                  className="flex items-center justify-center gap-2 rounded-lg border border-border-subtle bg-bg-tertiary px-4 py-3 text-sm font-semibold text-text-secondary hover:border-accent-purple/30"
                  type="button"
                >
                  <Download size={15} />
                  Download JSON Bundle
                </button>
                <button
                  onClick={copyMarkdownExport}
                  disabled={!activeSessionId}
                  className="flex items-center justify-center gap-2 rounded-lg border border-border-subtle bg-bg-tertiary px-4 py-3 text-sm font-semibold text-text-secondary hover:border-accent-purple/30 disabled:cursor-not-allowed disabled:opacity-40"
                  type="button"
                >
                  <Copy size={15} />
                  {copied ? 'Copied Markdown' : 'Copy Markdown Export'}
                </button>
              </div>

              <div className="grid gap-2 sm:grid-cols-4">
                <div className="rounded-lg bg-bg-secondary/50 p-3">
                  <div className="text-[10px] uppercase tracking-wider text-text-tertiary">Messages</div>
                  <div className="mt-1 font-mono text-lg text-text-primary">{activeMessages.length}</div>
                </div>
                <div className="rounded-lg bg-bg-secondary/50 p-3">
                  <div className="text-[10px] uppercase tracking-wider text-text-tertiary">Events</div>
                  <div className="mt-1 font-mono text-lg text-text-primary">{activeEvents.length}</div>
                </div>
                <div className="rounded-lg bg-bg-secondary/50 p-3">
                  <div className="text-[10px] uppercase tracking-wider text-text-tertiary">Costs</div>
                  <div className="mt-1 font-mono text-lg text-text-primary">{activeSessionCostRecords.length}</div>
                </div>
                <div className="rounded-lg bg-bg-secondary/50 p-3">
                  <div className="text-[10px] uppercase tracking-wider text-text-tertiary">Index Docs</div>
                  <div className="mt-1 font-mono text-lg text-text-primary">{documents.length}</div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
};
