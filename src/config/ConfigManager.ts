/**
 * ConfigManager - Unified Configuration Management
 * Task 16: Comprehensive Configuration Schema, Validation & Documentation Generation
 */

import { UnifiedConfig } from './types';
import { defaultConfig } from './defaults';

type ConfigChangeListener = (config: UnifiedConfig, changedPaths: string[]) => void;

export class ConfigManager {
  private static instance: ConfigManager;
  private config: UnifiedConfig;
  private listeners: ConfigChangeListener[] = [];
  private changedPaths: Set<string> = new Set();

  private constructor() {
    this.config = this.loadConfig();
  }

  static getInstance(): ConfigManager {
    if (!ConfigManager.instance) {
      ConfigManager.instance = new ConfigManager();
    }
    return ConfigManager.instance;
  }

  private loadConfig(): UnifiedConfig {
    const env = (import.meta as any).env?.MODE || 'development';
    let userOverrides: Partial<UnifiedConfig> = {};

    try {
      const stored = localStorage.getItem('agent-config-overrides');
      if (stored) {
        userOverrides = JSON.parse(stored);
      }
    } catch {
      // ignore
    }

    const config: UnifiedConfig = {
      ...defaultConfig,
      ...userOverrides,
      persona: { ...defaultConfig.persona, ...userOverrides.persona },
      providers: { ...defaultConfig.providers, ...userOverrides.providers },
      secrets: { ...defaultConfig.secrets, ...userOverrides.secrets },
      features: { ...defaultConfig.features, ...userOverrides.features },
      subAgents: { ...defaultConfig.subAgents, ...userOverrides.subAgents },
      tools: { ...defaultConfig.tools, ...userOverrides.tools },
      database: { ...defaultConfig.database, ...userOverrides.database },
      search: { ...defaultConfig.search, ...userOverrides.search },
      sandbox: { ...defaultConfig.sandbox, ...userOverrides.sandbox },
      themes: { ...defaultConfig.themes, ...userOverrides.themes },
      agent: { ...defaultConfig.agent, ...userOverrides.agent },
      backend: { ...defaultConfig.backend, ...userOverrides.backend },
      mcp: { ...defaultConfig.mcp, ...userOverrides.mcp },
      journeys: { ...defaultConfig.journeys, ...userOverrides.journeys },
      export: { ...defaultConfig.export, ...userOverrides.export },
      sessions: { ...defaultConfig.sessions, ...userOverrides.sessions },
    };

    // Apply environment-specific prefix
    const tablePrefix = (import.meta as any).env?.VITE_DB_TABLE_PREFIX;
    if (tablePrefix) {
      config.database.tablePrefix = tablePrefix;
    }

    // Apply environment-specific overrides
    if (env === 'development') {
      config.secrets.backend = { type: 'memory' };
    }

    return config;
  }

  get(): UnifiedConfig {
    return this.config;
  }

  getSection<K extends keyof UnifiedConfig>(section: K): UnifiedConfig[K] {
    return this.config[section];
  }

  updateSection<K extends keyof UnifiedConfig>(section: K, value: Partial<UnifiedConfig[K]>): void {
    const currentSection = this.config[section] as Record<string, unknown>;
    const newSection = { ...currentSection, ...value as Record<string, unknown> } as UnifiedConfig[K];
    this.config = {
      ...this.config,
      [section]: newSection,
    } as UnifiedConfig;
    this.changedPaths.add(section as string);
    this.persist();
    this.notifyListeners();
  }

  updatePath(path: string, value: unknown): void {
    const parts = path.split('.');
    let current: any = this.config;
    for (let i = 0; i < parts.length - 1; i++) {
      current = current[parts[i]];
    }
    current[parts[parts.length - 1]] = value;
    this.changedPaths.add(path);
    this.persist();
    this.notifyListeners();
  }

  private persist(): void {
    try {
      localStorage.setItem('agent-config-overrides', JSON.stringify(this.config));
    } catch {
      // ignore storage errors
    }
  }

  onChange(listener: ConfigChangeListener): () => void {
    this.listeners.push(listener);
    return () => {
      this.listeners = this.listeners.filter((l) => l !== listener);
    };
  }

  private notifyListeners(): void {
    const paths = Array.from(this.changedPaths);
    this.changedPaths.clear();
    for (const listener of this.listeners) {
      try {
        listener(this.config, paths);
      } catch (e) {
        console.error('Config listener error:', e);
      }
    }
  }

  requiresRestart(changedPaths: string[]): boolean {
    const restartPaths = ['features', 'tools', 'database', 'backend', 'mcp'];
    return changedPaths.some((p) => restartPaths.some((rp) => p.startsWith(rp)));
  }

  resetToDefaults(): void {
    this.config = { ...defaultConfig };
    localStorage.removeItem('agent-config-overrides');
    this.notifyListeners();
  }
}

export const configManager = ConfigManager.getInstance();
