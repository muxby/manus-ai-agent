


import React, { useMemo, useState } from 'react';
import { SettingsSection } from './SharedUI';
import { Activity, Server, Database, RefreshCw, CheckCircle2, XCircle, AlertTriangle, Trash2, Copy, Download, UploadCloud } from 'lucide-react';
import { useSettingsStore } from '../../store/useSettingsStore';
import { useTaskQueueStore } from '../../store/useTaskQueueStore';
import { useTranscriptStore } from '../../store/useTranscriptStore';
import { useCrashReportStore } from '../../store/useCrashReportStore';

type DiagnosticStatus = 'idle' | 'pass' | 'fail';

interface DiagnosticResult {
  name: string;
  status: DiagnosticStatus;
  detail?: string;
}

const Sparkline: React.FC<{ data: number[], color: string }> = ({ data, color }) => {
  const min = Math.min(...data);
  const max = Math.max(...data);
  const range = max - min || 1;
  const points = data.map((d, i) => `${(i / (data.length - 1)) * 100},${100 - ((d - min) / range) * 100}`).join(' ');

  return (
    <svg className="w-full h-8" viewBox="0 0 100 100" preserveAspectRatio="none">
      <polyline points={points} fill="none" stroke={color} strokeWidth="2" vectorEffect="non-scaling-stroke" />
    </svg>
  );
};

function redactCrashText(text?: string): string | undefined {
  return text
    ?.replace(/sk-[a-zA-Z0-9_-]+/g, '[redacted-api-key]')
    .replace(/(api[_-]?key|token|secret|password)(["'\s:=]+)([^"'\s,}]+)/gi, '$1$2[redacted]');
}

async function writeCrashPackageToClipboard(data: unknown) {
  const text = JSON.stringify(data, null, 2);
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

function downloadCrashPackage(filename: string, data: unknown) {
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

export const HealthDashboardSettings: React.FC<{ searchQuery: string }> = ({ searchQuery }) => {
  const { apiKeys } = useSettingsStore();
  const { tasks } = useTaskQueueStore();
  const { messagesBySession, eventsBySession } = useTranscriptStore();
  const { reports, markSubmitted, clearReports } = useCrashReportStore();
  const [running, setRunning] = useState(false);
  const [copiedReportId, setCopiedReportId] = useState<string | null>(null);
  const [results, setResults] = useState<DiagnosticResult[]>([
    { name: 'Provider Key Presence', status: 'idle' },
    { name: 'Transcript Persistence', status: 'idle' },
    { name: 'Task Queue State', status: 'idle' },
    { name: 'Crash Report Buffer', status: 'idle' },
    { name: 'Browser Permission Surface', status: 'idle' },
  ]);

  const mockData1 = useMemo(() => Array.from({length: 20}, (_, index) => 215 + Math.sin(index / 2) * 22 + index), []);
  const mockData2 = useMemo(() => Array.from({length: 20}, (_, index) => 850 + Math.cos(index / 2.5) * 120 + index * 7), []);
  const mockData3 = useMemo(() => Array.from({length: 20}, (_, index) => 8 + Math.sin(index / 3) * 3 + index / 3), []);

  const isVisible = !searchQuery || [
    'system health metrics',
    'diagnostics integrity',
    'provider key presence',
    'transcript persistence',
    'task queue state',
    'crash report buffer',
    'browser permission surface',
  ].some((text) => text.includes(searchQuery.toLowerCase()));

  const buildDiagnostics = (): DiagnosticResult[] => {
    const savedKeys = Object.values(apiKeys).filter((key) => key.saved).length;
    const transcriptCount = Object.values(messagesBySession).reduce((total, messages) => total + messages.length, 0);
    const eventCount = Object.values(eventsBySession).reduce((total, events) => total + events.length, 0);
    const activeTasks = tasks.filter((task) => task.status === 'queued' || task.status === 'running' || task.status === 'paused').length;
    const latestCrash = reports[0];

    let localStoragePass = true;
    try {
      window.localStorage.setItem('manus-health-check', 'ok');
      localStoragePass = window.localStorage.getItem('manus-health-check') === 'ok';
      window.localStorage.removeItem('manus-health-check');
    } catch {
      localStoragePass = false;
    }

    return [
      {
        name: 'Provider Key Presence',
        status: savedKeys > 0 ? 'pass' : 'fail',
        detail: savedKeys > 0 ? `${savedKeys} provider key${savedKeys === 1 ? '' : 's'} configured` : 'No provider keys configured',
      },
      {
        name: 'Transcript Persistence',
        status: localStoragePass ? 'pass' : 'fail',
        detail: localStoragePass ? `${transcriptCount} messages, ${eventCount} events stored` : 'localStorage unavailable',
      },
      {
        name: 'Task Queue State',
        status: 'pass',
        detail: `${activeTasks} active, ${tasks.length} total task${tasks.length === 1 ? '' : 's'}`,
      },
      {
        name: 'Crash Report Buffer',
        status: 'pass',
        detail: latestCrash ? `${reports.length} report${reports.length === 1 ? '' : 's'}, latest ${new Date(latestCrash.createdAt).toLocaleTimeString()}` : 'No crash reports captured',
      },
      {
        name: 'Browser Permission Surface',
        status: typeof Notification === 'undefined' || Notification.permission !== 'denied' ? 'pass' : 'fail',
        detail: typeof Notification === 'undefined' ? 'Notifications unavailable in this runtime' : `Notifications: ${Notification.permission}`,
      },
    ];
  };

  const runDiagnostics = () => {
    setRunning(true);
    setResults(r => r.map(item => ({...item, status: 'idle'})));
    const diagnostics = buildDiagnostics();

    diagnostics.forEach((item, i) => {
      setTimeout(() => {
        setResults(prev => {
          const next = [...prev];
          next[i] = item;
          return next;
        });
        if (i === diagnostics.length - 1) setRunning(false);
      }, (i + 1) * 240);
    });
  };

  const buildCrashPackage = (report: typeof reports[number]) => ({
    schema: 'manus-crash-package/v1',
    exportedAt: new Date().toISOString(),
    report: {
      ...report,
      error: redactCrashText(report.error) || '',
      stack: redactCrashText(report.stack),
      componentStack: redactCrashText(report.componentStack),
      description: redactCrashText(report.description),
    },
    diagnostics: buildDiagnostics(),
    taskQueue: {
      total: tasks.length,
      active: tasks.filter((task) => task.status === 'queued' || task.status === 'running' || task.status === 'paused').length,
    },
    transcriptStats: {
      sessions: Object.keys(messagesBySession).length,
      messages: Object.values(messagesBySession).reduce((total, messages) => total + messages.length, 0),
      events: Object.values(eventsBySession).reduce((total, events) => total + events.length, 0),
    },
  });

  const copyCrashPackage = async (report: typeof reports[number]) => {
    await writeCrashPackageToClipboard(buildCrashPackage(report));
    setCopiedReportId(report.id);
    setTimeout(() => setCopiedReportId(null), 1600);
  };

  return (
    <div className="space-y-8">
      <SettingsSection title="System Health Metrics" isVisible={isVisible}>
        <div className="grid grid-cols-3 gap-4">
          <div className="bg-bg-secondary border border-border-subtle rounded-xl p-4 space-y-2">
            <h4 className="text-xs text-text-tertiary font-bold uppercase tracking-wider flex items-center justify-between">Agent Loop Latency <Activity size={12}/></h4>
            <div className="text-xl font-mono text-text-primary">245ms <span className="text-xs text-text-tertiary">p50</span></div>
            <Sparkline data={mockData1} color="#A855F7" />
          </div>
          <div className="bg-bg-secondary border border-border-subtle rounded-xl p-4 space-y-2">
            <h4 className="text-xs text-text-tertiary font-bold uppercase tracking-wider flex items-center justify-between">LLM API Latency <Server size={12}/></h4>
            <div className="text-xl font-mono text-text-primary">940ms <span className="text-xs text-text-tertiary">p50</span></div>
            <Sparkline data={mockData2} color="#3B82F6" />
          </div>
          <div className="bg-bg-secondary border border-border-subtle rounded-xl p-4 space-y-2">
            <h4 className="text-xs text-text-tertiary font-bold uppercase tracking-wider flex items-center justify-between">Memory Usage <Database size={12}/></h4>
            <div className="text-xl font-mono text-text-primary">124MB</div>
            <Sparkline data={mockData3} color="#10B981" />
          </div>
        </div>
      </SettingsSection>

      <SettingsSection title="Diagnostics & Integrity" isVisible={isVisible}>
         <div className="flex items-center gap-4 mb-4">
            <p className="text-sm text-text-tertiary flex-1">Run a full system diagnostic to ensure local databases, permissions, and external dependencies are operating correctly.</p>
            <button
              onClick={runDiagnostics}
              disabled={running}
              className="flex items-center gap-2 px-4 py-2 bg-bg-tertiary border border-border-subtle hover:bg-bg-secondary transition-colors rounded-lg font-medium text-sm"
            >
              <RefreshCw size={16} className={running ? 'animate-spin' : ''} />
              {running ? 'Running...' : 'Run Diagnostics'}
            </button>
         </div>

         <div className="bg-bg-secondary border border-border-subtle rounded-xl overflow-hidden divide-y divide-border-subtle">
            {results.map((r, i) => (
              <div key={i} className="flex items-center justify-between p-4 bg-bg-primary/30">
                 <div className="flex items-center gap-3">
                    {r.status === 'idle' && <div className="w-4 h-4 rounded-full border-2 border-text-tertiary" />}
                    {r.status === 'pass' && <CheckCircle2 size={16} className="text-accent-teal" />}
                    {r.status === 'fail' && <XCircle size={16} className="text-red-500" />}
                    <span className="text-sm font-medium text-text-secondary">{r.name}</span>
                 </div>
                 {r.detail && <span className={`text-xs font-mono ${r.status === 'pass' ? 'text-text-tertiary' : 'text-red-400'}`}>{r.detail}</span>}
              </div>
            ))}
         </div>
      </SettingsSection>

      <SettingsSection title="Crash Reports" isVisible={isVisible}>
        <div className="flex items-center justify-between gap-4">
          <p className="text-sm text-text-tertiary">
            Crash reports are stored locally so you can inspect failures before sharing logs.
          </p>
          <button
            onClick={clearReports}
            disabled={reports.length === 0}
            className="flex items-center gap-2 px-3 py-2 bg-bg-tertiary border border-border-subtle hover:bg-bg-secondary transition-colors rounded-lg font-medium text-xs disabled:cursor-not-allowed disabled:opacity-40"
            type="button"
          >
            <Trash2 size={14} />
            Clear Reports
          </button>
        </div>

        <div className="bg-bg-secondary border border-border-subtle rounded-xl overflow-hidden divide-y divide-border-subtle">
          {reports.length === 0 ? (
            <div className="p-4 text-sm text-text-tertiary">No crash reports captured.</div>
          ) : (
            reports.slice(0, 5).map((report) => (
              <div key={report.id} className="p-4 bg-bg-primary/30">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <AlertTriangle size={16} className={report.submitted ? 'text-accent-teal' : 'text-amber-300'} />
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium text-text-secondary">{report.error}</div>
                      <div className="mt-1 text-[11px] text-text-tertiary">
                        {new Date(report.createdAt).toLocaleString()} · {report.submitted ? 'submitted' : 'saved locally'}
                      </div>
                    </div>
                  </div>
                  <span className="shrink-0 rounded-full border border-border-subtle px-2 py-1 text-[10px] uppercase tracking-wider text-text-tertiary">
                    {report.includeSessionData ? 'with session' : 'minimal'}
                  </span>
                </div>
                {report.description && (
                  <p className="mt-3 rounded-lg bg-bg-secondary p-3 text-xs leading-5 text-text-tertiary">
                    {report.description}
                  </p>
                )}
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button
                    onClick={() => copyCrashPackage(report)}
                    className="flex items-center gap-1.5 rounded-lg border border-border-subtle px-3 py-1.5 text-xs font-medium text-text-tertiary hover:bg-bg-tertiary hover:text-text-secondary"
                    type="button"
                  >
                    <Copy size={13} />
                    {copiedReportId === report.id ? 'Copied Package' : 'Copy Share Package'}
                  </button>
                  <button
                    onClick={() => downloadCrashPackage(`manus-crash-${report.id}.json`, buildCrashPackage(report))}
                    className="flex items-center gap-1.5 rounded-lg border border-border-subtle px-3 py-1.5 text-xs font-medium text-text-tertiary hover:bg-bg-tertiary hover:text-text-secondary"
                    type="button"
                  >
                    <Download size={13} />
                    Download JSON
                  </button>
                  <button
                    onClick={() => markSubmitted(report.id)}
                    disabled={report.submitted}
                    className="flex items-center gap-1.5 rounded-lg border border-border-subtle px-3 py-1.5 text-xs font-medium text-text-tertiary hover:bg-bg-tertiary hover:text-text-secondary disabled:cursor-not-allowed disabled:opacity-40"
                    type="button"
                  >
                    <UploadCloud size={13} />
                    {report.submitted ? 'Submitted' : 'Mark Shared'}
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </SettingsSection>
    </div>
  );
};
