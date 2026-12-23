import type { ToolPermission } from '../../db/schema';

export function isAgentGrant(permission: ToolPermission) {
  // Match the actual Agent Tool Permissions settings. Prototype network
  // allowlists and unrelated permissions are not a broad access/reset switch.
  return permission.tool_category === 'system:access' || permission.tool_category.startsWith('workspace:');
}

type PermissionStore = {
  getPermissions(): ToolPermission[];
  revokePermission(id: string): void;
};

/** Forget exactly the reviewed app-run decisions, not new grants that appeared
 * after the user opened confirmation. This does not stop an already granted action. */
export function forgetReviewedAgentGrants(store: PermissionStore, reviewed: readonly ToolPermission[]): number {
  const approved = new Map(reviewed.map(p=>[p.id,p]));
  const current = store.getPermissions().filter(p=>{
    const prior = approved.get(p.id);
    return isAgentGrant(p) && prior && prior.tool_category===p.tool_category &&
      prior.granted===p.granted && prior.scope===p.scope && prior.granted_at===p.granted_at;
  });
  for (const permission of current) store.revokePermission(permission.id);
  const remaining = new Set(store.getPermissions().filter(isAgentGrant).map(p=>p.id));
  return current.filter(p=>!remaining.has(p.id)).length;
}
