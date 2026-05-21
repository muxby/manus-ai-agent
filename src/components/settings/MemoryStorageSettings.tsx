


import React, { useMemo } from 'react';
import { SettingsSection, SettingRow, useSettingsFilter } from './SharedUI';
import { Database, Trash2, DownloadCloud, Gauge } from 'lucide-react';
import { invoke } from '../../lib/tauri';

export const MemoryStorageSettings: React.FC<{ searchQuery: string }> = ({ searchQuery }) => {
  const items = [
    { id: 'storage', text: 'Storage Usage SVG chart size capacity memory db' },
    { id: 'vector', text: 'Clear Vector Memory embeddings documents knowledge base' },
    { id: 'artifacts', text: 'Clear All Artifacts files downloads outputs images' },
    { id: 'export', text: 'Export All Sessions backup zip archive download' },
    { id: 'vacuum', text: 'Vacuum Database sqlite reclaim space optimize' }
  ];

  const matches = useSettingsFilter(items, searchQuery);
  const isVisible = matches.size > 0;

  // Mock sizes in MB
  const sizes = [
    { label: 'SQLite DB', value: 45, color: '#8b5cf6' },
    { label: 'Vector Store', value: 120, color: '#3b82f6' },
    { label: 'Artifacts', value: 340, color: '#10b981' },
    { label: 'Model Cache', value: 85, color: '#fbbf24' },
  ];
  const total = sizes.reduce((acc, s) => acc + s.value, 0);

  const StorageChart = () => {
    let currentX = 0;
    return (
      <div className="w-full flex flex-col gap-3">
        <svg width="100%" height="24" className="w-full rounded-md overflow-hidden bg-bg-tertiary">
           {sizes.map((s, i) => {
             const width = (s.value / total) * 100;
             const x = currentX;
             currentX += width;
             return (
               <rect
                 key={s.label}
                 x={`${x}%`}
                 y="0"
                 width={`${width}%`}
                 height="24"
                 fill={s.color}
                 className="transition-all hover:opacity-80"
               >
                  <title>{s.label}: {s.value}MB</title>
               </rect>
             );
           })}
        </svg>
        <div className="flex flex-wrap items-center gap-4 text-xs font-medium">
           {sizes.map(s => (
             <div key={s.label} className="flex items-center gap-1.5">
               <div className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: s.color }} />
               <span className="text-text-secondary">{s.label}</span>
               <span className="text-text-tertiary font-mono">{s.value}MB</span>
             </div>
           ))}
           <div className="ml-auto text-text-primary font-bold">Total: {total}MB</div>
        </div>
      </div>
    );
  };

  return (
    <SettingsSection title="Memory & Storage" isVisible={isVisible}>

      <SettingRow
        title="Storage Breakdown"
        description="Current disk space used by Manus across databases and files."
        isMatch={matches.has('storage')} searchQuery={searchQuery}
      >
         <div className="w-full px-2 mt-2" style={{minWidth: '250px'}}>
            <StorageChart />
         </div>
      </SettingRow>

      <SettingRow
        title="Vector Knowledge Base"
        description="The LanceDB vector store powers semantic search. Clearing it will make the agent forget indexed documents."
        isMatch={matches.has('vector')} searchQuery={searchQuery}
      >
        <button className="flex items-center justify-center gap-2 bg-red-500/10 hover:bg-red-500/20 text-red-500 font-semibold py-1.5 px-4 rounded-lg transition-colors border border-red-500/20 w-full">
          <Trash2 size={14} />
          <span className="text-sm">Clear Vectors</span>
        </button>
      </SettingRow>

      <SettingRow
        title="Generated Artifacts"
        description="Delete all files generated or downloaded by the agent during sessions."
        isMatch={matches.has('artifacts')} searchQuery={searchQuery}
      >
        <button className="flex items-center justify-center gap-2 bg-red-500/10 hover:bg-red-500/20 text-red-500 font-semibold py-1.5 px-4 rounded-lg transition-colors border border-red-500/20 w-full">
          <Trash2 size={14} />
          <span className="text-sm">Clear Artifacts</span>
        </button>
      </SettingRow>

      <SettingRow
        title="Session Backup"
        description="Export a ZIP file containing the SQLite database and all artifacts."
        isMatch={matches.has('export')} searchQuery={searchQuery}
      >
        <button className="flex items-center justify-center gap-2 bg-text-primary hover:bg-text-secondary text-bg-primary font-semibold py-1.5 px-4 rounded-lg transition-colors w-full">
          <DownloadCloud size={14} />
          <span className="text-sm">Export Sessions</span>
        </button>
      </SettingRow>

      <SettingRow
        title="Database Optimization"
        description="Reclaim unused disk space by running SQLite VACUUM."
        isMatch={matches.has('vacuum')} searchQuery={searchQuery}
      >
        <button className="flex items-center justify-center gap-2 bg-bg-tertiary hover:bg-bg-secondary border border-border-subtle text-text-secondary font-semibold py-1.5 px-4 rounded-lg transition-colors w-full">
          <Gauge size={14} />
          <span className="text-sm">Vacuum DB</span>
        </button>
      </SettingRow>

      <div className="mt-8 pt-8 border-t border-border-subtle">
        <h3 className="text-sm font-bold tracking-tight mb-4 text-text-primary">Indexed Documents (Vector Store)</h3>
        <div className="bg-bg-tertiary border border-border-subtle rounded-xl overflow-hidden">
          <table className="w-full text-left text-sm">
             <thead className="bg-bg-secondary/50 border-b border-border-subtle text-text-tertiary text-xs uppercase tracking-wider font-semibold">
               <tr>
                 <th className="px-4 py-3 font-medium">Document Source</th>
                 <th className="px-4 py-3 font-medium text-right">Chunks</th>
                 <th className="px-4 py-3 font-medium w-16 text-center">Action</th>
               </tr>
             </thead>
             <tbody className="divide-y divide-border-subtle/50">
               {[
                 { id: '1', name: 'react-docs.pdf', chunks: 142 },
                 { id: '2', name: 'NVIDIA_10k_2023.pdf', chunks: 589 },
                 { id: '3', name: 'https://docs.anthropic.com/claude', chunks: 84 },
               ].map(doc => (
                 <tr key={doc.id} className="group hover:bg-bg-secondary/30 transition-colors">
                    <td className="px-4 py-3 text-text-primary font-medium font-mono text-xs">{doc.name}</td>
                    <td className="px-4 py-3 text-right text-text-secondary">{doc.chunks}</td>
                    <td className="px-4 py-3 text-center">
                      <button className="p-1.5 text-text-tertiary hover:bg-red-500/10 hover:text-red-500 rounded transition-colors w-full flex justify-center mx-auto">
                        <Trash2 size={14} />
                      </button>
                    </td>
                 </tr>
               ))}
             </tbody>
          </table>
        </div>
      </div>

    </SettingsSection>
  );
};

