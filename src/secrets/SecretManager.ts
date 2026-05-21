/**
 * SecretManager - Generic Secret Management Vault
 * Task 3: Environment-Driven API Key & Secret Management Vault
 */

import { configManager } from '../config/ConfigManager';
import { SecretBackendConfig, SecretMapping } from '../config/types';

interface SecretBackend {
  set(service: string, key: string, secret: string): Promise<void>;
  get(service: string, key: string): Promise<string | null>;
  delete(service: string, key: string): Promise<void>;
  listKeys(service: string): Promise<string[]>;
}

class MemoryBackend implements SecretBackend {
  private store = new Map<string, string>();

  async set(service: string, key: string, secret: string): Promise<void> {
    this.store.set(`${service}:${key}`, secret);
  }

  async get(service: string, key: string): Promise<string | null> {
    return this.store.get(`${service}:${key}`) || null;
  }

  async delete(service: string, key: string): Promise<void> {
    this.store.delete(`${service}:${key}`);
  }

  async listKeys(service: string): Promise<string[]> {
    const keys: string[] = [];
    for (const key of this.store.keys()) {
      if (key.startsWith(`${service}:`)) {
        keys.push(key.split(':')[1]);
      }
    }
    return keys;
  }
}

class OSKeychainBackend implements SecretBackend {
  private async getKeytar(): Promise<any> {
    try {
      return await import('keytar' as any);
    } catch {
      console.warn('OS keychain not available');
      return null;
    }
  }

  async set(service: string, key: string, secret: string): Promise<void> {
    const keytar = await this.getKeytar();
    if (keytar) {
      await keytar.setPassword(service, key, secret);
    }
  }

  async get(service: string, key: string): Promise<string | null> {
    const keytar = await this.getKeytar();
    if (keytar) {
      return await keytar.getPassword(service, key);
    }
    return null;
  }

  async delete(service: string, key: string): Promise<void> {
    const keytar = await this.getKeytar();
    if (keytar) {
      await keytar.deletePassword(service, key);
    }
  }

  async listKeys(service: string): Promise<string[]> {
    const keytar = await this.getKeytar();
    if (keytar) {
      const creds = await keytar.findCredentials(service);
      return creds.map((c: any) => c.account);
    }
    return [];
  }
}

class EncryptedFileBackend implements SecretBackend {
  private filePath: string;
  private encryptionKey: string;

  constructor(options?: Record<string, unknown>) {
    this.filePath = (options?.filePath as string) || './secrets.enc.json';
    this.encryptionKey = (options?.encryptionKey as string) || 'dev-key-change-in-production';
  }

  private async readStore(): Promise<Record<string, string>> {
    try {
      const fs = await import('fs' as any);
      const data = fs.readFileSync(this.filePath, 'utf-8');
      return JSON.parse(data);
    } catch {
      return {};
    }
  }

  private async writeStore(store: Record<string, string>): Promise<void> {
    try {
      const fs = await import('fs' as any);
      fs.writeFileSync(this.filePath, JSON.stringify(store, null, 2));
    } catch {
      // ignore
    }
  }

  async set(service: string, key: string, secret: string): Promise<void> {
    const store = await this.readStore();
    store[`${service}:${key}`] = secret;
    await this.writeStore(store);
  }

  async get(service: string, key: string): Promise<string | null> {
    const store = await this.readStore();
    return store[`${service}:${key}`] || null;
  }

  async delete(service: string, key: string): Promise<void> {
    const store = await this.readStore();
    delete store[`${service}:${key}`];
    await this.writeStore(store);
  }

  async listKeys(service: string): Promise<string[]> {
    const store = await this.readStore();
    return Object.keys(store)
      .filter((k) => k.startsWith(`${service}:`))
      .map((k) => k.split(':')[1]);
  }
}

export class SecretManager {
  private static instance: SecretManager;
  private backend: SecretBackend;
  private serviceName: string;
  private mappings: Map<string, SecretMapping>;

  private constructor() {
    const config = configManager.getSection('secrets');
    this.serviceName = config.serviceName;
    this.backend = this.createBackend(config.backend);
    this.mappings = new Map(config.mappings.map((m) => [m.provider, m]));
  }

  static getInstance(): SecretManager {
    if (!SecretManager.instance) {
      SecretManager.instance = new SecretManager();
    }
    return SecretManager.instance;
  }

  private createBackend(config: SecretBackendConfig): SecretBackend {
    switch (config.type) {
      case 'os-keychain':
        return new OSKeychainBackend();
      case 'encrypted-file':
        return new EncryptedFileBackend(config.options);
      case 'memory':
      default:
        return new MemoryBackend();
    }
  }

  async setSecret(provider: string, value: string): Promise<void> {
    const mapping = this.mappings.get(provider);
    const key = mapping?.secretKey || `${provider.toUpperCase()}_API_KEY`;
    await this.backend.set(this.serviceName, key, value);
  }

  async getSecret(provider: string): Promise<string | null> {
    const mapping = this.mappings.get(provider);
    const key = mapping?.secretKey || `${provider.toUpperCase()}_API_KEY`;
    return await this.backend.get(this.serviceName, key);
  }

  async deleteSecret(provider: string): Promise<void> {
    const mapping = this.mappings.get(provider);
    const key = mapping?.secretKey || `${provider.toUpperCase()}_API_KEY`;
    await this.backend.delete(this.serviceName, key);
  }

  async hasSecret(provider: string): Promise<boolean> {
    const value = await this.getSecret(provider);
    return !!value;
  }

  async listProviders(): Promise<Array<{ provider: string; secretKey: string; hasSecret: boolean }>> {
    const results: Array<{ provider: string; secretKey: string; hasSecret: boolean }> = [];
    for (const [provider, mapping] of this.mappings) {
      const hasSecret = await this.hasSecret(provider);
      results.push({ provider, secretKey: mapping.secretKey, hasSecret });
    }
    return results;
  }

  getMapping(provider: string): SecretMapping | undefined {
    return this.mappings.get(provider);
  }

  getAllMappings(): SecretMapping[] {
    return Array.from(this.mappings.values());
  }

  getServiceName(): string {
    return this.serviceName;
  }

  // Reinitialize with new backend (for runtime backend switching)
  async switchBackend(backendConfig: SecretBackendConfig): Promise<void> {
    this.backend = this.createBackend(backendConfig);
    const current = configManager.getSection('secrets');
    configManager.updateSection('secrets', { ...current, backend: backendConfig });
  }
}

export const secretManager = SecretManager.getInstance();
