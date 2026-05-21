


import React, { useState, useEffect } from 'react';
import { SettingsSection, useSettingsFilter } from './SharedUI';
import { Info, Webhook, FolderInput, Terminal, Globe, MousePointer2, Settings2, Plus, X } from 'lucide-react';
import { networkSandbox, filesystemSandbox } from '../../agent-core/security/sandbox';
import { permissionManager } from '../../agent-core/security/permissions';
import { ToolPermission } from '../../db/schema';

export const ToolPermissionsSettings: React.FC<{ searchQuery: string }> = ({ searchQuery }) => {
  const [permissions, setPermissions] = useState<ToolPermission[]>([]);
  const [allowlist, setAllowlist] = useState<string[]>([]);
  const [fsRoots, setFsRoots] = useState<string[]>([]);
  const [newDomain, setNewDomain] = useState('');
  const [newRoot, setNewRoot] = useState('');

  useEffect(() => {
    // Initial fetch
    setPermissions(permissionManager.getPermissions());
    setAllowlist(networkSandbox.getAllowedDomains());
    setFsRoots(filesystemSandbox.getAllowedRoots());

    // Subscription
    const handleUp = (perms: ToolPermission[]) => {
      setPermissions(perms);
    };
    permissionManager.on('updated', handleUp);
    return () => {
      permissionManager.off('updated', handleUp);
    };
  }, []);

  const handleRevoke = (id: string) => {
    permissionManager.revokePermission(id);
  };

  const handleAddDomain = () => {
    if (newDomain) {
      networkSandbox.addAllowedDomain(newDomain);
      setAllowlist(networkSandbox.getAllowedDomains());
      setNewDomain('');
    }
  };

  const handleRemoveDomain = (d: string) => {
    networkSandbox.removeAllowedDomain(d);
    setAllowlist(networkSandbox.getAllowedDomains());
  };

  const handleAddRoot = () => {
    if (newRoot) {
      filesystemSandbox.addAllowedRoot(newRoot);
      setFsRoots(filesystemSandbox.getAllowedRoots());
      setNewRoot('');
    }
  };

  const handleRemoveRoot = (r: string) => {
    filesystemSandbox.removeAllowedRoot(r);
    setFsRoots(filesystemSandbox.getAllowedRoots());
  };

  return (
    <div className="space-y-12">
      <SettingsSection title="Dynamic Permissions" isVisible={true}>
        <p className="text-sm text-text-tertiary mb-4">Permissions granted dynamically during sessions.</p>
        <div className="bg-bg-tertiary border border-border-subtle rounded-xl overflow-hidden">
          {permissions.length === 0 ? (
             <div className="p-6 text-center text-sm text-text-tertiary">No permissions granted yet.</div>
          ) : (
            <table className="w-full text-left text-sm">
              <thead className="bg-bg-secondary/50 border-b border-border-subtle text-text-tertiary text-xs uppercase tracking-wider font-semibold">
                <tr>
                  <th className="px-4 py-3 font-medium">Category</th>
                  <th className="px-4 py-3 font-medium">Scope</th>
                  <th className="px-4 py-3 font-medium">Granted At</th>
                  <th className="px-4 py-3 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle/50">
                {permissions.map(p => (
                  <tr key={p.id} className="group hover:bg-bg-secondary/30 transition-colors">
                    <td className="px-4 py-3 font-medium text-text-primary capitalize">{p.tool_category}</td>
                    <td className="px-4 py-3 text-text-secondary capitalize">{p.scope}</td>
                    <td className="px-4 py-3 text-text-tertiary">{new Date(p.granted_at).toLocaleString()}</td>
                    <td className="px-4 py-3 text-right">
                       <button onClick={() => handleRevoke(p.id)} className="text-red-400 hover:text-red-300 text-xs font-bold">Revoke</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </SettingsSection>

      <SettingsSection title="Network Sandboxing" isVisible={true}>
        <p className="text-sm text-text-tertiary mb-4">By default, Manus requires permission to connect to new domains. Add allowed domains here.</p>
        <div className="flex gap-2 mb-4">
           <input
             type="text"
             placeholder="e.g., api.custom.com"
             value={newDomain}
             onChange={e => setNewDomain(e.target.value)}
             className="flex-1 bg-bg-tertiary border border-border-subtle rounded-lg px-3 py-2 text-sm focus:border-accent-purple outline-none"
           />
           <button onClick={handleAddDomain} className="flex items-center gap-2 px-4 py-2 bg-accent-purple hover:bg-accent-purple/90 text-white rounded-lg text-sm font-medium transition-colors">
              <Plus size={16} /> Add Domain
           </button>
        </div>
        <div className="flex flex-wrap gap-2">
           {allowlist.map(domain => (
             <div key={domain} className="flex items-center gap-2 px-3 py-1.5 bg-bg-secondary border border-border-subtle rounded-full text-xs font-medium text-text-secondary">
                {domain}
                <button onClick={() => handleRemoveDomain(domain)} className="text-text-tertiary hover:text-text-primary">
                  <X size={12} />
                </button>
             </div>
           ))}
        </div>
      </SettingsSection>

      <SettingsSection title="File Access Sandboxing" isVisible={true}>
        <p className="text-sm text-text-tertiary mb-4">Manus operates in a secure file system jail. Manage allowed directory roots here.</p>
        <div className="flex gap-2 mb-4">
           <input
             type="text"
             placeholder="e.g., /home/user/workspace"
             value={newRoot}
             onChange={e => setNewRoot(e.target.value)}
             className="flex-1 bg-bg-tertiary border border-border-subtle rounded-lg px-3 py-2 text-sm focus:border-amber-400 outline-none"
           />
           <button onClick={handleAddRoot} className="flex items-center gap-2 px-4 py-2 bg-amber-500 hover:bg-amber-400 text-black rounded-lg text-sm font-medium transition-colors">
              <Plus size={16} /> Add Root
           </button>
        </div>
        <div className="flex flex-col gap-2">
           {fsRoots.map(root => (
             <div key={root} className="flex items-center justify-between px-4 py-2 bg-bg-secondary border border-border-subtle rounded-lg text-sm font-medium text-text-secondary">
                <div className="flex items-center gap-2">
                   <FolderInput size={14} className="text-amber-400" />
                   <span className="font-mono">{root}</span>
                </div>
                <button onClick={() => handleRemoveRoot(root)} className="text-text-tertiary hover:text-text-primary hover:bg-bg-tertiary p-1 rounded">
                  <X size={14} />
                </button>
             </div>
           ))}
        </div>
      </SettingsSection>
    </div>
  );
};

