/**
 * SandboxConfigService - Configurable Sandbox, Path Rules & Execution Environment
 * Task 9: Configurable Sandbox, Path Rules & Execution Environment
 */

import { configManager } from '../config/ConfigManager';
import { SandboxConfig } from '../config/types';

export interface ResolvedSandbox {
  allowedRoots: string[];
  deniedPatterns: RegExp[];
  defaultWorkingDirectory: string;
  getTimeout(toolType: 'python' | 'node' | 'bash' | 'browser'): number;
  environmentVariables: Record<string, string>;
  validatePath(filePath: string): boolean;
}

export class SandboxConfigService {
  private static instance: SandboxConfigService;
  private sessionOverrides: Map<string, Partial<SandboxConfig>> = new Map();

  static getInstance(): SandboxConfigService {
    if (!SandboxConfigService.instance) {
      SandboxConfigService.instance = new SandboxConfigService();
    }
    return SandboxConfigService.instance;
  }

  getConfig(): SandboxConfig {
    return configManager.getSection('sandbox');
  }

  getResolved(sessionId?: string): ResolvedSandbox {
    const base = this.getConfig();
    const override = sessionId ? this.sessionOverrides.get(sessionId) : undefined;

    const allowedRoots = override?.allowedRoots || base.allowedRoots;
    const deniedPatterns = (override?.deniedPatterns || base.deniedPatterns).map(
      (p) => this.globToRegex(p)
    );
    const workingDir = override?.defaultWorkingDirectory || base.defaultWorkingDirectory;
    const timeouts = { ...base.executionTimeouts, ...(override?.executionTimeouts || {}) };
    const envVars = { ...base.environmentVariables, ...(override?.environmentVariables || {}) };

    return {
      allowedRoots,
      deniedPatterns,
      defaultWorkingDirectory: workingDir,
      getTimeout: (toolType: 'python' | 'node' | 'bash' | 'browser') =>
        timeouts[toolType] || timeouts.default || 30000,
      environmentVariables: envVars,
      validatePath: (filePath: string) => this.validatePath(filePath, allowedRoots, deniedPatterns),
    };
  }

  setSessionOverride(sessionId: string, override: Partial<SandboxConfig>): void {
    this.sessionOverrides.set(sessionId, override);
  }

  clearSessionOverride(sessionId: string): void {
    this.sessionOverrides.delete(sessionId);
  }

  getWorkingDirectory(sessionId?: string): string {
    return this.getResolved(sessionId).defaultWorkingDirectory;
  }

  private validatePath(filePath: string, allowedRoots: string[], deniedPatterns: RegExp[]): boolean {
    // Check denied patterns
    for (const pattern of deniedPatterns) {
      if (pattern.test(filePath)) return false;
    }

    // Check allowed roots
    for (const root of allowedRoots) {
      if (filePath.startsWith(root) || filePath.startsWith('./')) {
        return true;
      }
    }

    return false;
  }

  private globToRegex(pattern: string): RegExp {
    const regex = pattern
      .replace(/\*\*/g, '<<<GLOBSTAR>>>')
      .replace(/\*/g, '[^/]*')
      .replace(/<<<GLOBSTAR>>>/g, '.*')
      .replace(/\?/g, '.');
    return new RegExp(regex);
  }
}

export const sandboxConfigService = SandboxConfigService.getInstance();
