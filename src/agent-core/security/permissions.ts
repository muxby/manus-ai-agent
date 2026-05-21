


import { ToolPermission } from '../../db/schema';
import { EventEmitter } from 'eventemitter3';

export type PermissionScope = 'always' | 'session' | 'once';

export interface PermissionRequest {
  toolName: string;
  category: string;
  actionDescription: string;
}

export type PermissionResponse = {
  granted: boolean;
  scope: PermissionScope;
};

// In-memory representation for the UI simulation
export class PermissionManager extends EventEmitter {
  private permissions: Map<string, ToolPermission> = new Map();
  private sessionGrantedCategories: Set<string> = new Set();

  constructor() {
    super();
    // Pre-populate some defaults
    this.addPermission({
      id: crypto.randomUUID(),
      tool_category: 'network:allowlist',
      granted: true,
      granted_at: Date.now(),
      scope: 'always'
    });
  }

  // Hook for UI to listen and present the dialog
  // Event: 'request' (req: PermissionRequest, callback: (res: PermissionResponse) => void)

  async checkPermission(toolName: string, category: string, actionDescription: string): Promise<boolean> {
    // 1. Check if 'always' granted
    const existing = Array.from(this.permissions.values()).find(
      p => p.tool_category === category && p.scope === 'always'
    );

    if (existing) {
      return existing.granted;
    }

    // 2. Check if 'session' granted
    if (this.sessionGrantedCategories.has(category)) {
      return true;
    }

    // 3. Otherwise emit an event and wait for user response
    return new Promise((resolve) => {
      this.emit('request', { toolName, category, actionDescription }, (res: PermissionResponse) => {
        if (res.scope === 'always' || res.scope === 'session') {
          this.addPermission({
             id: crypto.randomUUID(),
             tool_category: category,
             granted: res.granted,
             granted_at: Date.now(),
             scope: res.scope
          });
          if (res.scope === 'session' && res.granted) {
             this.sessionGrantedCategories.add(category);
          }
        }
        resolve(res.granted);
      });
    });
  }

  addPermission(perm: ToolPermission) {
    this.permissions.set(perm.id, perm);
    this.emit('updated', Array.from(this.permissions.values()));
  }

  getPermissions(): ToolPermission[] {
    return Array.from(this.permissions.values());
  }

  revokePermission(id: string) {
    const perm = this.permissions.get(id);
    if (perm) {
      if (perm.scope === 'session') {
         this.sessionGrantedCategories.delete(perm.tool_category);
      }
      this.permissions.delete(id);
      this.emit('updated', Array.from(this.permissions.values()));
    }
  }
}

export const permissionManager = new PermissionManager();

