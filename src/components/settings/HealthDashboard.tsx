


import React, { useEffect, useRef, useState } from 'react';
import { useNativeMemory } from '../../hooks/useNativeMemory';
import { taskDurations, formatElapsed } from '../../lib/recordedActivity';
import { useAgentStore } from '../../store/useAgentStore';
import { SettingsSection } from './SharedUI';
import { Activity, Info, Server, Database, RefreshCw, CheckCircle2, XCircle, AlertTriangle, Trash2, Copy, Download, X } from 'lucide-react';
import { useSettingsStore } from '../../store/useSettingsStore';
import { useTaskQueueStore } from '../../store/useTaskQueueStore';
import { useTranscriptStore } from '../../store/useTranscriptStore';
import { useCrashReportStore } from '../../store/useCrashReportStore';
import { crashShareText, crashRecordView } from '../../lib/crashReports';
import { DOWNLOAD_REQUESTED } from '../../lib/saveTranscript';
import { credentialPresenceSummary, probeDisposableStorage } from '../../lib/healthDiagnostics';

type DiagnosticStatus = 'idle' | 'info' | 'pass' | 'fail';

interface DiagnosticResult {
  name: string;
  status: DiagnosticStatus;
  detail?: string;
}

function requestCrashDownload(text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  let link: HTMLAnchorElement | undefined;
  try {
    link=document.createElement('a');
    link.href=url;
    link.download='Manus-crash-report.json';
    document.body.appendChild(link);
    link.click();
  } finally {
    link?.remove();
    // Do not revoke before the browser has a chance to consume the download.
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
}

export const HealthDashboardSettings: React.FC<{ searchQuery: string }> = ({ searchQuery }) => {
  const { apiKeys } = useSettingsStore();
  const { tasks } = useTaskQueueStore();
  const { messagesBySession, eventsBySession } = useTranscriptStore();
  const { reports, markSharedLocally, clearReports } = useCrashReportStore();
  const reportCount=Array.isArray(reports)?reports.length:0;
  const [preview,setPreview]=useState<{id:string;text:string}|null>(null);
  const [feedback,setFeedback]=useState<{ok:boolean;message:string}|null>(null);
  const [copying,setCopying]=useState(false);
  const operation=useRef(0);
  useEffect(()=>()=>{operation.current++;},[]);
  const [results, setResults] = useState<DiagnosticResult[]>([
    { name: 'Provider Key Presence', status: 'idle' },
    { name: 'Local storage probe', status: 'idle' },
    { name: 'Loaded transcript records', status: 'idle' },
    { name: 'Task Queue State', status: 'idle' },
    { name: 'Crash Report Buffer', status: 'idle' },
    { name: 'Notification delivery', status: 'idle' },
  ]);

  const sessions = useAgentStore(s => s.sessions);
  const durations = taskDurations(tasks, sessions).sort((a,b) => a-b);
  const mid = Math.floor(durations.length / 2);
  const median = durations.length === 0 ? null : durations.length % 2 ? durations[mid] : (durations[mid - 1] + durations[mid]) / 2;
  const memory = useNativeMemory();

  const isVisible = !searchQuery || [
    'system health metrics',
    'diagnostics integrity',
    'provider key presence',
    'transcript persistence loaded transcript records local storage probe',
    'task queue state',
    'crash report buffer',
    'notification delivery',
    'crash reports local share package',
  ].some((text) => text.includes(searchQuery.toLowerCase()));

  const buildDiagnostics = (): DiagnosticResult[] => {
    const transcriptCount = Object.values(messagesBySession).reduce((total, messages) => total + messages.length, 0);
    const eventCount = Object.values(eventsBySession).reduce((total, events) => total + events.length, 0);
    const activeTasks = tasks.filter((task) => task.status === 'queued' || task.status === 'running' || task.status === 'paused').length;
    const latestCrash = Array.isArray(reports)?reports[0]:null;
    const latestDate=crashRecordView(latestCrash).capturedAt;

    let localStoragePass=false;
    try {localStoragePass=probeDisposableStorage(window.localStorage,()=>crypto.randomUUID());}
    catch {/* localStorage getter may itself be unavailable */}

    return [
      {
        name: 'Provider Key Presence',
        status: 'info',
        detail: credentialPresenceSummary(apiKeys),
      },
      {
        name: 'Local storage probe',
        status: localStoragePass ? 'pass' : 'fail',
        detail: localStoragePass ? 'Temporary marker was written, read and removed. Transcript persistence was not verified.' : 'Could not complete the temporary marker write/read/remove check. Existing records were not checked.',
      },
      {
        name: 'Loaded transcript records',
        status: 'info',
        detail: `${transcriptCount} message${transcriptCount===1?'':'s'}, ${eventCount} event${eventCount===1?'':'s'} in current app state. Disk persistence was not tested.`,
      },
      {
        name: 'Task Queue State',
        status: 'info',
        detail: `${activeTasks} marked queued/running/paused, ${tasks.length} total task${tasks.length === 1 ? '' : 's'} in current state. Task liveness was not tested.`,
      },
      {
        name: 'Crash Report Buffer',
        status: Array.isArray(reports)?'info':'fail',
        detail: !Array.isArray(reports)?'Local report data could not be read':reportCount?`${reportCount} local record${reportCount===1?'':'s'}${latestDate?`, latest ${new Date(latestDate).toLocaleTimeString()}`:''}`:'No local reports saved',
      },
      {
        name: 'Notification delivery',
        status: 'info',
        detail: 'In-app lifecycle notices only; no operating-system notification access required.',
      },
    ];
  };

  const runDiagnostics = () => {
    setResults(buildDiagnostics());
  };

  const dismissPreview = () => {
    operation.current++;
    setPreview(null); setCopying(false); setFeedback(null);
  };
  const reviewCrashPackage = (id:string, report:unknown) => {
    operation.current++;
    setPreview({id,text:crashShareText(report)}); setCopying(false); setFeedback(null);
  };
  const copyReviewedPackage = async () => {
    if(!preview||copying)return;
    const current=++operation.current;
    setCopying(true); setFeedback(null);
    try {
      if(!navigator.clipboard?.writeText)throw Error('Clipboard unavailable');
      await navigator.clipboard.writeText(preview.text);
      if(current===operation.current)setFeedback({ok:true,message:'Copied reviewed JSON.'});
    } catch {
      if(current===operation.current)setFeedback({ok:false,message:'Could not copy. Select the preview text or download the JSON.'});
    } finally {
      if(current===operation.current)setCopying(false);
    }
  };
  const downloadReviewedPackage = () => {
    if(!preview)return;
    operation.current++; setCopying(false);
    try {requestCrashDownload(preview.text);setFeedback({ok:true,message:DOWNLOAD_REQUESTED});}
    catch {setFeedback({ok:false,message:'Could not request the JSON download.'});}
  };
  const markReviewedShared = () => {
    if(!preview)return;
    operation.current++; setCopying(false);
    const result=markSharedLocally(preview.id);
    setFeedback(result.ok===true?{ok:true,message:'Marked shared locally. Manus has not sent anything.'}:{ok:false,message:result.error});
  };
  const clearLocalRecords = () => {
    dismissPreview();
    const result=clearReports();
    setFeedback(result.ok===true?{ok:true,message:'Local reports cleared.'}:{ok:false,message:result.error});
  };
  const reviewedReport=preview&&Array.isArray(reports)?reports.find(row=>row?.id===preview.id):undefined;
  const actionClasses='flex items-center gap-1.5 rounded-lg border border-border-subtle px-3 py-1.5 text-xs font-medium text-text-tertiary hover:bg-bg-tertiary hover:text-text-secondary disabled:cursor-not-allowed disabled:opacity-40';

  return (
    <div className="space-y-8">
      <SettingsSection title="System Health Metrics" isVisible={isVisible}>
        <div className="grid grid-cols-3 gap-4">
          <div className="bg-bg-secondary border border-border-subtle rounded-xl p-4 space-y-2">
            <h4 className="text-xs text-text-tertiary font-bold uppercase tracking-wider flex items-center justify-between">Completed task duration <Activity size={12}/></h4>
            <div className="text-xl font-mono text-text-primary">{median === null ? 'Not recorded' : formatElapsed(median)}</div>
            <p className="text-xs text-text-tertiary">Median elapsed time across {durations.length} completed tasks with both timestamps.</p>
          </div>
          <div className="bg-bg-secondary border border-border-subtle rounded-xl p-4 space-y-2">
            <h4 className="text-xs text-text-tertiary font-bold uppercase tracking-wider flex items-center justify-between">Model API latency <Server size={12}/></h4>
            <div className="text-xl font-mono text-text-primary">Not measured</div>
            <p className="text-xs text-text-tertiary">No model request timing is recorded here.</p>
          </div>
          <div className="bg-bg-secondary border border-border-subtle rounded-xl p-4 space-y-2">
            <h4 className="text-xs text-text-tertiary font-bold uppercase tracking-wider flex items-center justify-between">App process RSS <Database size={12}/></h4>
            <div className="text-xl font-mono text-text-primary">{memory ? memory.manus_rss_mb + ' MiB' : 'Unavailable'}</div>
            <p className="text-xs text-text-tertiary">Native Manus process only; excludes separate webview and model processes.</p>
          </div>
        </div>
      </SettingsSection>

      <SettingsSection title="Diagnostics & Integrity" isVisible={isVisible}>
         <div className="flex items-center gap-4 mb-4">
            <p className="text-sm text-text-tertiary flex-1">Inspect current app state and test a disposable local storage marker. This does not read the keychain, check model availability, verify transcript persistence, or contact a model provider.</p>
            <button
              onClick={runDiagnostics}
              className="flex items-center gap-2 px-4 py-2 bg-bg-tertiary border border-border-subtle hover:bg-bg-secondary transition-colors rounded-lg font-medium text-sm"
            >
              <RefreshCw size={16} />
              Run Diagnostics
            </button>
         </div>

         {results.some(result=>result.status!=='idle')&&<p className="mb-2 text-xs text-text-tertiary">Results reflect the last diagnostic run. Run again to refresh the snapshot.</p>}
         <div className="bg-bg-secondary border border-border-subtle rounded-xl overflow-hidden divide-y divide-border-subtle">
            {results.map((r, i) => (
              <div key={i} className="flex items-center justify-between p-4 bg-bg-primary/30">
                 <div className="flex items-center gap-3">
                    {r.status === 'info' && <Info size={16} className="text-text-tertiary" />}
                    {r.status === 'idle' && <div className="w-4 h-4 rounded-full border-2 border-text-tertiary" />}
                    {r.status === 'pass' && <CheckCircle2 size={16} className="text-accent-teal" />}
                    {r.status === 'fail' && <XCircle size={16} className="text-red-500" />}
                    <span className="text-sm font-medium text-text-secondary">{r.name}</span>
                 </div>
                 {r.detail && <span className={`text-xs font-mono ${r.status === 'fail' ? 'text-red-400' : 'text-text-tertiary'}`}>{r.detail}</span>}
              </div>
            ))}
         </div>
      </SettingsSection>

      <SettingsSection title="Crash Reports" isVisible={isVisible}>
        <div className="flex items-center justify-between gap-4">
          <p className="text-sm text-text-tertiary">
            Reports stay on this computer. Review a minimal, safe-to-share JSON package before copying or downloading it. Manus does not upload reports.
          </p>
          <button onClick={clearLocalRecords} disabled={reportCount===0} className={actionClasses} type="button">
            <Trash2 size={14} aria-hidden="true" /> Clear Reports
          </button>
        </div>
        {!Array.isArray(reports)?<p className="text-sm text-amber-300">Local report data could not be read.</p>:
          <div className="bg-bg-secondary border border-border-subtle rounded-xl overflow-hidden divide-y divide-border-subtle">
            {reportCount===0?<div className="p-4 text-sm text-text-tertiary">No local reports saved.</div>:
              reports.slice(0,5).map((report,index)=>{
                const view=crashRecordView(report);
                const unique=typeof report?.id==='string'&&report.id.length>0&&reports.filter(row=>row?.id===report.id).length===1;
                return <article key={index} aria-label={`Local crash report: ${view.errorCategory}`} className="p-4 bg-bg-primary/30">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <AlertTriangle size={16} aria-hidden="true" className={view.markedShared?'text-accent-teal':'text-amber-300'} />
                      <div className="min-w-0">
                        <div className="truncate text-sm font-medium text-text-secondary">{view.errorCategory}</div>
                        <div className="mt-1 text-[11px] text-text-tertiary">{view.capturedAt?new Date(view.capturedAt).toLocaleString():'Time not recorded'} · {view.status}</div>
                      </div>
                    </div>
                    <span className="shrink-0 rounded-full border border-border-subtle px-2 py-1 text-[10px] uppercase tracking-wider text-text-tertiary">
                      {view.format==='local-minimal'?'Minimal local record':'Legacy local record'}
                    </span>
                  </div>
                  {view.hasLocalNote&&<p className="mt-3 text-xs text-text-tertiary">Optional local note saved (excluded from share packages).</p>}
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <button onClick={()=>reviewCrashPackage(report.id,report)} disabled={!unique} className={actionClasses} type="button">Review share package</button>
                  </div>
                </article>;
              })}
          </div>}
        {reportCount>5&&<p className="text-xs text-text-tertiary">Showing 5 of {reportCount} local records. Older records remain stored.</p>}
        {preview&&reviewedReport&&<section aria-label="Review crash share package" className="rounded-xl border border-border-subtle bg-bg-secondary p-4 space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h4 className="text-sm font-semibold text-text-secondary">Exact reviewed share package</h4>
              <p className="mt-1 text-xs text-text-tertiary">Only a timestamp, capture format and error category. No raw messages, stacks, local notes, session contents, tool output or provider data are included.</p>
            </div>
            <button type="button" aria-label="Close share preview" onClick={dismissPreview} className={actionClasses}><X size={14} aria-hidden="true"/></button>
          </div>
          <pre aria-label="Exact crash share JSON" tabIndex={0} className="select-text whitespace-pre-wrap break-words rounded-lg bg-bg-tertiary p-3 text-xs text-text-secondary">{preview.text}</pre>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={copyReviewedPackage} disabled={copying} className={actionClasses}><Copy size={13} aria-hidden="true"/>{copying?'Copying…':'Copy reviewed JSON'}</button>
            <button type="button" onClick={downloadReviewedPackage} className={actionClasses}><Download size={13} aria-hidden="true"/>Download reviewed JSON</button>
            <button type="button" onClick={markReviewedShared} disabled={crashRecordView(reviewedReport).markedShared} className={actionClasses}>Mark shared locally</button>
          </div>
          <p className="text-xs text-text-tertiary">Mark shared locally only if you shared it yourself; this does not send anything.</p>
        </section>}
        {feedback&&<p role={feedback.ok?'status':'alert'} className={feedback.ok?'text-xs text-text-tertiary':'text-xs text-amber-300'}>{feedback.message}</p>}
      </SettingsSection>
    </div>
  );
};
