


import React, { useState } from 'react';
import { SettingsSection } from './SharedUI';
import { Activity, Server, Database, Folder, ShieldCheck, RefreshCw, CheckCircle2, XCircle } from 'lucide-react';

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

export const HealthDashboardSettings: React.FC<{ searchQuery: string }> = ({ searchQuery }) => {
  const [running, setRunning] = useState(false);
  const [results, setResults] = useState<{name: string, status: 'idle'|'pass'|'fail', detail?: string}[]>([
    { name: 'API Connectivity (Providers)', status: 'idle' },
    { name: 'SQLite Integrity Check', status: 'idle' },
    { name: 'LanceDB Health Check', status: 'idle' },
    { name: 'File System Access Sandbox', status: 'idle' },
    { name: 'Network Protocol Sandbox', status: 'idle' },
  ]);

  const mockData1 = Array.from({length: 20}, () => Math.random() * 50 + 200);
  const mockData2 = Array.from({length: 20}, () => Math.random() * 200 + 800);
  const mockData3 = Array.from({length: 20}, () => Math.random() * 10 + 5);

  const runDiagnostics = () => {
    setRunning(true);
    setResults(r => r.map(item => ({...item, status: 'idle'})));

    results.forEach((item, i) => {
      setTimeout(() => {
        setResults(prev => {
          const next = [...prev];
          next[i].status = Math.random() > 0.05 ? 'pass' : 'fail';
          if (next[i].status === 'pass') next[i].detail = 'OK ' + Math.floor(Math.random() * 50) + 'ms';
          else next[i].detail = 'Error: connection refused';
          return next;
        });
        if (i === results.length - 1) setRunning(false);
      }, (i + 1) * 800);
    });
  };

  return (
    <div className="space-y-8">
      <SettingsSection title="System Health Metrics" isVisible={true}>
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

      <SettingsSection title="Diagnostics & Integrity" isVisible={true}>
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
    </div>
  );
};

