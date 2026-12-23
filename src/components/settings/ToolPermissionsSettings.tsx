import { useEffect, useState } from 'react';
import { AgentToolCatalog } from '../agent/AgentToolCatalog';
import { SettingsSection, useSettingsFilter } from './SharedUI';
import { permissionManager } from '../../agent-core/security/permissions';
import type { ToolPermission } from '../../db/schema';

const sections = [
  { id: 'permissions', text: 'tool permissions approvals workspace file access local utility revoke' },
  { id: 'tools', text: 'tools catalog list tool permission utility workspace file attachment default agent' },
];

function isAgentGrant(permission: ToolPermission) {
  // Do not present the prototype network/path lists as OS sandboxes or
  // approvals that apply to the default agent.
  return permission.tool_category === 'system:access' || permission.tool_category.startsWith('workspace:');
}

export const ToolPermissionsSettings = ({ searchQuery }: { searchQuery: string }) => {
  const matches = useSettingsFilter(sections, searchQuery);
  const [grants, setGrants] = useState(() => permissionManager.getPermissions().filter(isAgentGrant));

  useEffect(() => {
    const refresh = (permissions: ToolPermission[]) => setGrants(permissions.filter(isAgentGrant));
    permissionManager.on('updated', refresh);
    refresh(permissionManager.getPermissions());
    return () => { permissionManager.off('updated', refresh); };
  }, []);

  return (
    <div className="space-y-12">
      <SettingsSection title="Tool approvals" isVisible={matches.has('permissions')}>
        <p className="text-sm text-text-tertiary">
          Remembered approvals are held in this app run. A workspace approval is tied to the original selection. Each local utility input and attachment read needs a fresh approval. Use the composer to choose or disconnect a folder.
        </p>
        {grants.length === 0 ? (
          <p className="text-sm text-text-secondary">No remembered tool approvals.</p>
        ) : (
          <ul aria-label="Remembered tool approvals" className="space-y-2">
            {grants.map((grant, index) => {
              const name = grant.tool_category === 'system:access' ? 'Local utilities' : 'Selected workspace';
              return (
                <li key={grant.id} className="flex items-center justify-between gap-4 rounded-xl border border-border-subtle bg-bg-tertiary p-3 text-sm">
                  <div>
                    <p className="font-medium text-text-primary">{name}</p>
                    <p className="text-xs text-text-tertiary">
                      {grant.granted ? 'Allowed' : 'Denied'} · {new Date(grant.granted_at).toLocaleString()}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => permissionManager.revokePermission(grant.id)}
                    aria-label={`Revoke ${name} approval ${index + 1}`}
                    className="text-xs font-bold text-red-400 hover:text-red-300"
                  >
                    Revoke
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </SettingsSection>
      <SettingsSection title="Default agent tools" isVisible={matches.has('tools')}>
        <AgentToolCatalog />
      </SettingsSection>
    </div>
  );
};
