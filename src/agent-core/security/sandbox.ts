


import { auditService } from './audit';
import { permissionManager } from './permissions';

export class NetworkSandbox {
  private allowedDomains: Set<string>;

  constructor() {
     // Default allowlist
     this.allowedDomains = new Set([
        'api.openai.com',
        'api.anthropic.com',
        'api.search.brave.com'
     ]);
  }

  async checkRequest(url: string, toolName: string): Promise<boolean> {
     try {
       const urlObj = new URL(url);
       const domain = urlObj.hostname;

       if (this.allowedDomains.has(domain)) {
          return true;
       }

       // Need permission
       const granted = await permissionManager.checkPermission(
          toolName,
          'network:access',
          `Access domain ${domain}`
       );

       if (granted) {
          // If the user granted 'always' or 'session', the permissionManager
          // stores it. Here we can also dynamically add it to the Set if we want,
          // but permissionManager check is fine. We will add to domain for simplicity.
          this.allowedDomains.add(domain);
          return true;
       }

       // Blocked
       await auditService.writeLog({
          event_type: 'network:blocked',
          actor: 'agent',
          tool_name: toolName,
          url: url,
          success: false,
          details: { reason: 'User denied network access' }
       });
       return false;
     } catch (e) {
       return false;
     }
  }

  getAllowedDomains(): string[] {
    return Array.from(this.allowedDomains);
  }

  addAllowedDomain(domain: string) {
    this.allowedDomains.add(domain);
  }

  removeAllowedDomain(domain: string) {
    this.allowedDomains.delete(domain);
  }
}

export class FilesystemSandbox {
  private allowedRoots: Set<string> = new Set(['/app_data/manus', '/workspace']);

  async checkAccess(filePath: string, toolName: string, op: 'read' | 'write' | 'delete'): Promise<boolean> {
     // Extremely simplified mock for UI purposes
     const isAllowed = Array.from(this.allowedRoots).some(root => filePath.startsWith(root));

     if (isAllowed) return true;

     const action = op === 'read' ? 'Read file' : op === 'write' ? 'Write to file' : 'Delete file';
     const granted = await permissionManager.checkPermission(
         toolName,
         `fs:${op}`,
         `${action} at ${filePath}`
     );

     if (!granted) {
         await auditService.writeLog({
             event_type: 'fs:blocked',
             actor: 'agent',
             tool_name: toolName,
             file_path: filePath,
             success: false,
             details: { reason: 'User denied file system access', operation: op }
         });
     }
     return granted;
  }

  getAllowedRoots(): string[] {
    return Array.from(this.allowedRoots);
  }

  addAllowedRoot(root: string) {
    this.allowedRoots.add(root);
  }

  removeAllowedRoot(root: string) {
    this.allowedRoots.delete(root);
  }
}

export const networkSandbox = new NetworkSandbox();
export const filesystemSandbox = new FilesystemSandbox();

