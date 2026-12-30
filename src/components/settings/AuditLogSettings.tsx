


import React, { useEffect, useState } from 'react';
import { auditService, auditLimit, auditSummary } from '../../agent-core/security/audit';
import { RetainedAuditSettings } from './RetainedAuditSettings';
import { AuditLog } from '../../db/schema';
import { ShieldAlert, Download, FileText, Globe, Code, FileLock, CheckCircle2, XCircle, Search } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';

export const AuditLogSettings: React.FC<{ searchQuery: string }> = ({ searchQuery }) => {
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [filteredLogs, setFilteredLogs] = useState<AuditLog[]>([]);
  const [filterText, setFilterText] = useState('');
  const [expandedLogId, setExpandedLogId] = useState<string | null>(null);

  useEffect(() => {
    const fetchLogs = async () => {
      const allLogs = await auditService.getLogs();
      setLogs(allLogs);
    };
    fetchLogs();

    const handleNewLog = (log: AuditLog) => {
      setLogs(prev => [log, ...prev].slice(0, auditLimit));
    };

    auditService.on('new_log', handleNewLog);
    return () => {
      auditService.off('new_log', handleNewLog);
    };
  }, []);

  useEffect(() => {
    let result = logs;
    const term = filterText.toLowerCase() || searchQuery.toLowerCase();
    if (term) {
      result = result.filter(l =>
        (l.tool_name?.toLowerCase().includes(term)) ||
        (l.event_type.toLowerCase().includes(term)) ||
        (l.url?.toLowerCase().includes(term))
      );
    }
    setFilteredLogs(result);
  }, [logs, filterText, searchQuery]);

  function download(text:string, type:string, stem:string, extension:string) {
    const url=URL.createObjectURL(new Blob([text],{type}));
    const a=document.createElement('a');
    a.href=url;
    a.download=stem+'_'+new Date().toISOString().slice(0,10)+'.'+extension;
    document.body.appendChild(a);
    try { a.click(); } finally { a.remove(); setTimeout(()=>URL.revokeObjectURL(url),1000); }
  }
  const handleExportCSV = () => download(auditService.exportToCSV(),'text/csv;charset=utf-8','manus_activity','csv');
  const handleGenerateReport = () => download(auditSummary(logs),'text/plain;charset=utf-8','manus_activity_summary','txt');

  const getToolIcon = (toolName?: string, eventType?: string) => {
    if (!toolName) {
      if (eventType?.includes('network')) return <Globe size={14} className="text-blue-400" />;
      if (eventType?.includes('fs')) return <FileLock size={14} className="text-amber-400" />;
      return <ShieldAlert size={14} className="text-text-tertiary" />;
    }
    if (toolName.toLowerCase().includes('browser')) return <Globe size={14} className="text-blue-400" />;
    if (toolName.toLowerCase().includes('file')) return <FileText size={14} className="text-amber-400" />;
    if (toolName.toLowerCase().includes('code')) return <Code size={14} className="text-purple-400" />;
    return <ShieldAlert size={14} className="text-text-tertiary" />;
  };

  return (
    <div className="min-w-0 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
           <h2 className="text-xl font-bold font-mono tracking-tight text-text-primary">Local Activity Log</h2>
           <p className="text-sm text-text-tertiary mt-1">Up to {auditLimit} recorded events from this app run. This is not a complete or tamper-proof history. Network addresses show the origin only. Paths and payloads are omitted.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
           <button
              disabled={!logs.length}
              onClick={handleGenerateReport}
              className="flex items-center gap-2 px-3 py-1.5 bg-bg-tertiary border border-border-subtle rounded-lg text-sm font-medium hover:bg-bg-secondary transition-colors text-text-primary"
           >
              <FileText size={16} /> Activity summary
           </button>
           <button
              disabled={!logs.length}
              onClick={handleExportCSV}
              className="flex items-center gap-2 px-3 py-1.5 bg-bg-tertiary border border-border-subtle rounded-lg text-sm font-medium hover:bg-bg-secondary transition-colors text-text-primary"
           >
              <Download size={16} /> Export CSV
           </button>
        </div>
      </div>

      <RetainedAuditSettings />

      <div className="bg-bg-secondary border border-border-subtle rounded-2xl overflow-hidden flex flex-col h-[500px]">
        <div className="p-3 border-b border-border-subtle bg-bg-primary/50 flex gap-2">
           <div className="relative flex-1 max-w-sm">
             <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 text-text-tertiary" size={14} />
             <input
               type="text"
               placeholder="Filter logs..."
               value={filterText}
               onChange={e => setFilterText(e.target.value)}
               className="w-full bg-bg-tertiary border border-border-subtle focus:border-accent-purple/40 outline-none rounded-lg py-1.5 pl-8 pr-3 text-xs text-text-primary transition-all shadow-inner"
             />
           </div>
        </div>

        <div className="min-w-0 flex-1 overflow-auto w-full">
           <table className="w-full text-left text-xs whitespace-nowrap">
              <thead className="bg-bg-secondary sticky top-0 z-10 border-b border-border-subtle shadow-sm">
                 <tr>
                    <th className="px-4 py-2 font-medium text-text-secondary w-32">Timestamp</th>
                    <th className="px-4 py-2 font-medium text-text-secondary w-40">Event / Tool</th>
                    <th className="px-4 py-2 font-medium text-text-secondary w-20">Status</th>
                    <th className="px-4 py-2 font-medium text-text-secondary">Summary</th>
                    <th className="px-4 py-2 font-medium text-text-secondary w-20">Action</th>
                 </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle">
                 {filteredLogs.map(log => (
                    <React.Fragment key={log.id}>
                       <tr className="hover:bg-bg-primary/50 transition-colors">
                          <td className="px-4 py-2.5 text-text-tertiary font-mono">
                             {new Date(log.timestamp).toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' })}.{String(log.timestamp % 1000).padStart(3, '0')}
                          </td>
                          <td className="px-4 py-2.5">
                             <div className="flex items-center gap-2">
                                {getToolIcon(log.tool_name, log.event_type)}
                                <span className="font-medium text-text-primary">
                                   {log.tool_name || log.event_type}
                                </span>
                             </div>
                          </td>
                          <td className="px-4 py-2.5">
                             <div className="flex items-center gap-1.5 w-max">
                                {log.success === true ? (
                                   <><CheckCircle2 size={12} className="text-accent-teal" /> <span className="text-accent-teal uppercase text-[10px] font-bold">Success</span></>
                                ) : log.success === false ? (
                                   <><XCircle size={12} className="text-red-500" /> <span className="text-red-500 uppercase text-[10px] font-bold">Failed</span></>
                                ) : (
                                   <span className="text-text-tertiary uppercase text-[10px] font-bold">Info</span>
                                )}
                             </div>
                          </td>
                          <td className="px-4 py-2.5 text-text-tertiary min-w-40 whitespace-normal" title={log.url || log.event_type}>
                             {/* Keep the sanitized event/origin readable rather than clipping the only visible label. */}
                             <span className="block [overflow-wrap:anywhere]">{log.url || log.event_type}</span>
                          </td>
                          <td className="px-4 py-2.5">
                             <button
                                onClick={() => setExpandedLogId(expandedLogId === log.id ? null : log.id)}
                                className="text-accent-purple hover:text-accent-teal font-medium"
                             >
                                {expandedLogId === log.id ? 'Close' : 'Details'}
                             </button>
                          </td>
                       </tr>
                       <AnimatePresence>
                          {expandedLogId === log.id && (
                             <tr className="bg-bg-primary/30">
                                <td colSpan={5} className="p-0 border-b border-border-subtle">
                                   <motion.div
                                      initial={{ height: 0, opacity: 0 }}
                                      animate={{ height: 'auto', opacity: 1 }}
                                      exit={{ height: 0, opacity: 0 }}
                                      className="overflow-hidden"
                                   >
                                      <div className="p-4 flex gap-6 font-mono text-[11px]">
                                         <div className="flex-1 space-y-2">
                                            <div className="text-text-tertiary uppercase tracking-widest font-bold">Log Details</div>
                                            <div className="grid grid-cols-[100px_1fr] gap-x-2 gap-y-1">
                                               <span className="text-text-tertiary">ID:</span><span className="text-text-secondary select-all">{log.id}</span>
                                               <span className="text-text-tertiary">Session:</span><span className="text-text-secondary select-all">{log.session_id || 'N/A'}</span>
                                               <span className="text-text-tertiary">Actor:</span><span className="text-text-secondary">{log.actor}</span>
                                            </div>
                                         </div>
                                         <div className="flex-1 space-y-2 pl-6 border-l border-border-subtle max-h-48 overflow-y-auto custom-scrollbar">
                                            <div className="text-text-tertiary uppercase tracking-widest font-bold">Recorded details</div>
                                            {log.details ? (
                                               <pre className="text-accent-purple bg-bg-tertiary p-2 rounded border border-border-subtle whitespace-pre-wrap">
                                                  {JSON.stringify(log.details, null, 2)}
                                               </pre>
                                            ) : (
                                               <span className="text-text-tertiary">No additional details recorded.</span>
                                            )}
                                         </div>
                                      </div>
                                   </motion.div>
                                </td>
                             </tr>
                          )}
                       </AnimatePresence>
                    </React.Fragment>
                 ))}
                 {filteredLogs.length === 0 && (
                    <tr>
                       <td colSpan={5} className="px-4 py-8 text-center text-text-tertiary">
                          {logs.length ? 'No recorded events match this filter.' : 'No events recorded in this app run.'}
                       </td>
                    </tr>
                 )}
              </tbody>
           </table>
        </div>
      </div>
    </div>
  );
};

