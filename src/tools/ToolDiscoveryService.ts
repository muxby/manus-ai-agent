/**
 * ToolDiscoveryService - Pluggable Tool Registry with Dynamic Discovery
 * Task 6: Pluggable Tool Registry with Dynamic Discovery
 */

import { configManager } from '../config/ConfigManager';
import { ToolManifest } from '../config/types';
import { Tool, ToolCategory } from './types';

export interface DiscoveredTool {
  manifest: ToolManifest;
  instance?: Tool;
  loaded: boolean;
  error?: string;
}

export class ToolDiscoveryService {
  private static instance: ToolDiscoveryService;
  private builtinTools: Map<string, Tool> = new Map();
  private discoveredTools: Map<string, DiscoveredTool> = new Map();
  private lazyLoadEnabled: boolean;

  static getInstance(): ToolDiscoveryService {
    if (!ToolDiscoveryService.instance) {
      ToolDiscoveryService.instance = new ToolDiscoveryService();
    }
    return ToolDiscoveryService.instance;
  }

  private constructor() {
    this.lazyLoadEnabled = configManager.getSection('tools').lazyLoad;
  }

  registerBuiltin(tool: Tool): void {
    this.builtinTools.set(tool.name, tool);
  }

  getBuiltin(name: string): Tool | undefined {
    return this.builtinTools.get(name);
  }

  getAllBuiltins(): Tool[] {
    return Array.from(this.builtinTools.values());
  }

  getAllTools(): Tool[] {
    const all: Tool[] = [...this.getAllBuiltins()];
    for (const discovered of this.discoveredTools.values()) {
      if (discovered.instance) {
        all.push(discovered.instance);
      }
    }
    return all;
  }

  getTool(name: string): Tool | undefined {
    const builtin = this.builtinTools.get(name);
    if (builtin) return builtin;

    const discovered = this.discoveredTools.get(name);
    if (discovered) {
      if (!discovered.instance && this.lazyLoadEnabled) {
        this.loadTool(name);
      }
      return discovered.instance;
    }
    return undefined;
  }

  scanForTools(): void {
    // In a real implementation, this would scan manifest directories
    // For now, we just mark the discovery system as ready
    const config = configManager.getSection('tools');
    console.log(`ToolDiscovery: scanning ${config.manifestDirectories.join(', ')}`);
  }

  loadTool(name: string): boolean {
    const discovered = this.discoveredTools.get(name);
    if (!discovered) return false;

    try {
      // In a real implementation, this would dynamically import the entryPoint
      discovered.loaded = true;
      return true;
    } catch (e: any) {
      discovered.error = e.message;
      return false;
    }
  }

  installTool(manifest: ToolManifest): boolean {
    this.discoveredTools.set(manifest.name, {
      manifest,
      loaded: false,
    });
    if (!this.lazyLoadEnabled) {
      return this.loadTool(manifest.name);
    }
    return true;
  }

  uninstallTool(name: string): boolean {
    return this.discoveredTools.delete(name);
  }

  getToolStatus(name: string): DiscoveredTool | undefined {
    return this.discoveredTools.get(name);
  }

  getAllDiscovered(): DiscoveredTool[] {
    return Array.from(this.discoveredTools.values());
  }

  validateDependencies(manifest: ToolManifest): { valid: boolean; missing: string[] } {
    const missing: string[] = [];
    for (const dep of manifest.dependencies) {
      if (!this.builtinTools.has(dep) && !this.discoveredTools.has(dep)) {
        missing.push(dep);
      }
    }
    return { valid: missing.length === 0, missing };
  }
}

export const toolDiscovery = ToolDiscoveryService.getInstance();
