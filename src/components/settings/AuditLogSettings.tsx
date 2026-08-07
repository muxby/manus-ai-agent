


import React, { useEffect, useState } from 'react';
import { auditService } from '../../agent-core/security/audit';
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
      setLogs(prev => [log, ...prev]);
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
        (l.file_path?.toLowerCase().includes(term)) ||
        (l.url?.toLowerCase().includes(term))
      );
    }
    setFilteredLogs(result);
  }, [logs, filterText, searchQuery]);

  const handleExportCSV = () => {
    const csv = auditService.exportToCSV();
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `manus_audit_log_${new Date().toISOString().split('T')[0]}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleGenerateReport = () => {
    const totalCalls = logs.filter(l => l.event_type === 'tool_execution_start').length;
    const callsByTool = logs.reduce((acc, l) => {
        if (l.tool_name && l.event_type === 'tool_execution_start') acc[l.tool_name] = (acc[l.tool_name] || 0) + 1;
        return acc;
    }, {} as Record<string, number>);
    const filesModified = new Set(logs.filter(l => l.file_path && l.event_type.includes('write')).map(l => l.file_path)).size;
    const urlsVisited = new Set(logs.filter(l => l.url || (l.details as any)?.url).map(l => l.url || (l.details as any)?.url)).size;
    const permissionDenials = logs.filter(l => l.success === false && l.event_type.includes('blocked')).length;

    const report = `
SECURITY RISK REPORT
====================
Generated: ${new Date().toLocaleString()}

SUMMARY
Total Tool Calls: ${totalCalls}
Files Modified: ${filesModified}
Unique URLs Visited: ${urlsVisited}
Permission Denials Contextual & UI: ${permissionDenials}

BREAKDOWN BY TOOL
${Object.entries(callsByTool).map(([tool, count]) => `- ${tool}: ${count}`).join('\n')}

Ensure to review blocked attempts for potential reconnaissance patterns from the LLM.
`;

    // Using an alert for demo purposes or a blob download
    const blob = new Blob([report], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `security_report_${new Date().toISOString().split('T')[0]}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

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
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
           <h2 className="text-xl font-bold font-mono tracking-tight text-text-primary">Immutable Audit Log</h2>
           <p className="text-sm text-text-tertiary mt-1">A cryptographically verified history of all agent actions, network requests, and file modifications.</p>
        </div>
        <div className="flex items-center gap-2">
           <button
              onClick={handleGenerateReport}
              className="flex items-center gap-2 px-3 py-1.5 bg-bg-tertiary border border-border-subtle rounded-lg text-sm font-medium hover:bg-bg-secondary transition-colors text-text-primary"
           >
              <FileText size={16} /> Security Report
           </button>
           <button
              onClick={handleExportCSV}
              className="flex items-center gap-2 px-3 py-1.5 bg-bg-tertiary border border-border-subtle rounded-lg text-sm font-medium hover:bg-bg-secondary transition-colors text-text-primary"
           >
              <Download size={16} /> Export CSV
           </button>
        </div>
      </div>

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

        <div className="flex-1 overflow-y-auto w-full">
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
                          <td className="px-4 py-2.5 text-text-tertiary overflow-hidden text-ellipsis max-w-xs" title={log.url || log.file_path || log.event_type}>
                             {log.url ? log.url : log.file_path ? log.file_path : (log.details ? JSON.stringify(log.details).substring(0, 40) + '...' : log.event_type)}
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
                                               {log.input_hash && <><span className="text-text-tertiary">Input Hash:</span><span className="text-text-secondary select-all">{log.input_hash}</span></>}
                                               {log.output_hash && <><span className="text-text-tertiary">Output Hash:</span><span className="text-text-secondary select-all">{log.output_hash}</span></>}
                                            </div>
                                         </div>
                                         <div className="flex-1 space-y-2 pl-6 border-l border-border-subtle max-h-48 overflow-y-auto custom-scrollbar">
                                            <div className="text-text-tertiary uppercase tracking-widest font-bold">Metadata / JSON</div>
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
                          No audit logs found matching criteria.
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

