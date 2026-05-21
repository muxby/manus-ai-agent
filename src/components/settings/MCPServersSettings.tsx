


import React, { useState } from 'react';
import { SettingsSection, SettingRow, useSettingsFilter } from './SharedUI';
import { Server, Plus, Trash2, Webhook, Terminal } from 'lucide-react';

export const MCPServersSettings: React.FC<{ searchQuery: string }> = ({ searchQuery }) => {
  const [servers, setServers] = useState([
    { id: '1', name: 'GitHub MCP', transport: 'stdio', command: 'npx @modelcontextprotocol/server-github', args: '' },
    { id: '2', name: 'Local Database', transport: 'http', url: 'http://localhost:8080/mcp' }
  ]);

  const items = [
    { id: 'mcp_servers', text: 'MCP Servers Model Context Protocol tools dynamic fetch add connect' }
  ];

  const matches = useSettingsFilter(items, searchQuery);
  const isVisible = matches.size > 0;

  return (
    <SettingsSection title="MCP Servers" isVisible={isVisible}>

      <div className="bg-bg-tertiary border border-border-subtle rounded-xl overflow-hidden">
         <table className="w-full text-left text-sm">
           <thead className="bg-bg-secondary/50 border-b border-border-subtle text-text-tertiary text-xs uppercase tracking-wider font-semibold">
             <tr>
               <th className="px-4 py-3 font-medium">Server Name</th>
               <th className="px-4 py-3 font-medium">Configuration</th>
               <th className="px-4 py-3 font-medium text-center">Actions</th>
             </tr>
           </thead>
           <tbody className="divide-y divide-border-subtle/50">
             {servers.map(s => (
               <tr key={s.id} className="group hover:bg-bg-secondary/30 transition-colors">
                 <td className="px-4 py-3">
                    <div className="flex items-center gap-2 text-text-primary font-medium">
                      <Server size={14} className="text-accent-teal" />
                      {s.name}
                    </div>
                 </td>
                 <td className="px-4 py-3">
                    <div className="flex items-center gap-2 text-text-secondary text-xs font-mono bg-bg-primary py-1 px-2 rounded border border-border-subtle inline-flex">
                       {s.transport === 'stdio' ? <Terminal size={12}/> : <Webhook size={12}/>}
                       {s.transport === 'stdio' ? s.command : s.url}
                    </div>
                 </td>
                 <td className="px-4 py-3 text-center">
                    <button className="p-1.5 text-text-tertiary hover:bg-red-500/10 hover:text-red-500 rounded transition-colors" title="Remove Server">
                      <Trash2 size={14} />
                    </button>
                 </td>
               </tr>
             ))}
             {servers.length === 0 && (
               <tr><td colSpan={3} className="px-4 py-8 text-center text-text-tertiary text-xs">No MCP servers configured.</td></tr>
             )}
           </tbody>
         </table>
         <div className="p-3 border-t border-border-subtle bg-bg-secondary/30">
            <button className="flex items-center justify-center gap-2 w-full py-2 bg-text-primary text-bg-primary font-semibold rounded-lg text-sm hover:scale-[0.99] transition-transform">
               <Plus size={16} /> Add MCP Server
            </button>
         </div>
      </div>

    </SettingsSection>
  );
};

