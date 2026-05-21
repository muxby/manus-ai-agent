/**
 * FeatureFlagService - Dynamic Feature Flag & Capability System
 * Task 4: Runtime Feature Flag & Capability System
 */

import { configManager } from '../config/ConfigManager';
import { FeatureFlagMetadata } from '../config/types';

type FlagValue = boolean | string | number;

interface FlagCache {
  value: FlagValue;
  source: string;
  timestamp: number;
}

export class FeatureFlagService {
  private static instance: FeatureFlagService;
  private localOverrides: Map<string, FlagValue> = new Map();
  private remoteCache: Map<string, FlagCache> = new Map();
  private pollInterval: number | null = null;
  private listeners: Set<(flags: Record<string, FlagValue>) => void> = new Set();

  private constructor() {
    this.loadLocalOverrides();
    this.startPolling();
  }

  static getInstance(): FeatureFlagService {
    if (!FeatureFlagService.instance) {
      FeatureFlagService.instance = new FeatureFlagService();
    }
    return FeatureFlagService.instance;
  }

  private loadLocalOverrides(): void {
    try {
      const stored = localStorage.getItem('feature-flag-overrides');
      if (stored) {
        const parsed = JSON.parse(stored);
        for (const [key, value] of Object.entries(parsed)) {
          this.localOverrides.set(key, value as FlagValue);
        }
      }
    } catch {
      // ignore
    }
  }

  private saveLocalOverrides(): void {
    const obj: Record<string, FlagValue> = {};
    for (const [key, value] of this.localOverrides) {
      obj[key] = value;
    }
    localStorage.setItem('feature-flag-overrides', JSON.stringify(obj));
  }

  private startPolling(): void {
    const config = configManager.get();
    const pollMs = 60000; // 1 minute
    this.pollInterval = window.setInterval(() => {
      this.fetchRemoteFlags();
    }, pollMs);
    this.fetchRemoteFlags();
  }

  private async fetchRemoteFlags(): Promise<void> {
    try {
      const remoteUrl = (import.meta as any).env?.VITE_FEATURE_FLAGS_URL;
      if (!remoteUrl) return;

      const res = await fetch(remoteUrl, { cache: 'no-store' });
      if (res.ok) {
        const remote = await res.json();
        for (const [key, value] of Object.entries(remote)) {
          this.remoteCache.set(key, {
            value: value as FlagValue,
            source: 'remote',
            timestamp: Date.now(),
          });
        }
        this.notifyListeners();
      }
    } catch {
      // silent fail - use defaults
    }
  }

  getMetadata(flagName: string): FeatureFlagMetadata | undefined {
    return configManager.getSection('features').flags[flagName];
  }

  getAllFlags(): Record<string, FeatureFlagMetadata> {
    return configManager.getSection('features').flags;
  }

  isEnabled(flagName: string): boolean {
    return this.getValue(flagName, false) as boolean;
  }

  getVariation<T extends FlagValue>(flagName: string, defaultValue: T): T {
    return this.getValue(flagName, defaultValue) as T;
  }

  private getValue<T extends FlagValue>(flagName: string, defaultValue: T): T {
    // Priority 1: Local storage overrides
    if (this.localOverrides.has(flagName)) {
      return this.localOverrides.get(flagName) as T;
    }

    // Priority 2: Environment variables (FF_*)
    const envKey = `FF_${flagName.toUpperCase()}`;
    const envValue = (import.meta as any).env?.[envKey];
    if (envValue !== undefined) {
      return this.parseValue(envValue, defaultValue) as T;
    }

    // Priority 3: Remote cache
    const cached = this.remoteCache.get(flagName);
    if (cached) {
      return cached.value as T;
    }

    // Priority 4: Default config
    const metadata = this.getMetadata(flagName);
    if (metadata) {
      return metadata.defaultValue as T;
    }

    return defaultValue;
  }

  private parseValue<T extends FlagValue>(raw: string, fallback: T): T {
    if (typeof fallback === 'boolean') {
      return (raw === 'true' || raw === '1') as T;
    }
    if (typeof fallback === 'number') {
      const num = Number(raw);
      return (isNaN(num) ? fallback : num) as T;
    }
    return raw as T;
  }

  setLocalOverride(flagName: string, value: FlagValue): void {
    this.localOverrides.set(flagName, value);
    this.saveLocalOverrides();
    this.notifyListeners();
  }

  removeLocalOverride(flagName: string): void {
    this.localOverrides.delete(flagName);
    this.saveLocalOverrides();
    this.notifyListeners();
  }

  clearLocalOverrides(): void {
    this.localOverrides.clear();
    this.saveLocalOverrides();
    this.notifyListeners();
  }

  requiresRestart(flagName: string): boolean {
    return this.getMetadata(flagName)?.requiresRestart || false;
  }

  isAllowedInEnvironment(flagName: string): boolean {
    const metadata = this.getMetadata(flagName);
    if (!metadata) return true;
    const env = (import.meta as any).env?.MODE || 'development';
    return metadata.allowedEnvironments.includes(env as any);
  }

  onChange(listener: (flags: Record<string, FlagValue>) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notifyListeners(): void {
    const allFlags = this.getAllFlags();
    const current: Record<string, FlagValue> = {};
    for (const key of Object.keys(allFlags)) {
      current[key] = this.getValue(key, allFlags[key].defaultValue);
    }
    for (const listener of this.listeners) {
      try {
        listener(current);
      } catch (e) {
        console.error('Feature flag listener error:', e);
      }
    }
  }

  dispose(): void {
    if (this.pollInterval) {
      clearInterval(this.pollInterval);
      this.pollInterval = null;
    }
  }
}

export const featureFlagService = FeatureFlagService.getInstance();
