import { invoke, isTauri } from '@tauri-apps/api/core';
import { configManager } from '../config/ConfigManager';
import type { SecretBackendConfig, SecretMapping } from '../config/types';

// Do not take a service, keychain account or storage destination from web content/config.
const accounts = new Map([
  ['anthropic', 'ANTHROPIC_API_KEY'], ['openai', 'OPENAI_API_KEY'],
  ['google', 'GEMINI_API_KEY'], ['groq', 'GROQ_API_KEY'],
  ['cohere', 'COHERE_API_KEY'], ['mistral', 'MISTRAL_API_KEY'],
]);
const service = 'ai-agent-platform';
const unavailable = 'Secure key storage is unavailable. Use the installed Manus app with its OS keychain, or choose local Ollama without a key.';
const locked = 'The OS keychain is locked or access was denied. Unlock it or grant access, then try again.';
export function canUseDesktopVault(): boolean {
  if (!isTauri() || typeof window === 'undefined' || configManager.getSection('secrets').backend.type !== 'os-keychain') return false;
  const {protocol, hostname, port} = window.location;
  return !port && ((protocol === 'tauri:' && hostname === 'localhost') ||
    (['http:', 'https:'].includes(protocol) && hostname === 'tauri.localhost'));
}

export class SecretManager {
  private static instance: SecretManager;
  private constructor() {}
  static getInstance(): SecretManager {
    return SecretManager.instance ??= new SecretManager();
  }
  private async run<T>(command: 'vault_set'|'vault_get'|'vault_has'|'vault_delete', provider: string, value?: string): Promise<T> {
    if (!accounts.has(provider)) throw new Error('No cloud credential slot exists for this provider.');
    if (!canUseDesktopVault()) throw new Error(unavailable);
    try {
      return await invoke<T>(command, command === 'vault_set' ? { provider, value } : { provider });
    } catch (error) {
      // Platform errors must never put a submitted key, path or backend detail in the UI or logs.
      throw new Error(error === 'vault_locked' ? locked : unavailable);
    }
  }
  async setSecret(provider: string, value: string): Promise<void> {
    if (!value.trim() || value.length > 8192 || /[\u0000-\u001f\u007f]/.test(value)) {
      throw new Error('Enter a nonempty, single-line API key.');
    }
    await this.run<void>('vault_set', provider, value);
  }
  async getSecret(provider: string): Promise<string|null> {
    if (provider === 'ollama') return null;
    return this.run<string|null>('vault_get', provider);
  }
  async deleteSecret(provider: string): Promise<void> {
    return this.run<void>('vault_delete', provider);
  }
  async hasSecret(provider: string): Promise<boolean> {
    return provider === 'ollama' ? false : this.run<boolean>('vault_has', provider);
  }
  async listProviders(): Promise<Array<{ provider:string; secretKey:string; hasSecret:boolean }>> {
    return Promise.all([...accounts].map(async ([provider,secretKey]) => ({ provider, secretKey, hasSecret: await this.hasSecret(provider) })));
  }
  getMapping(provider: string): SecretMapping|undefined {
    const secretKey=accounts.get(provider);
    return secretKey ? {provider,secretKey} : undefined;
  }
  getAllMappings(): SecretMapping[] {
    return [...accounts].map(([provider,secretKey]) => ({provider,secretKey}));
  }
  getServiceName(): string { return service; }
  // No code here ever reads, writes, migrates or deletes alternate-backend data.
  async switchBackend(config: SecretBackendConfig): Promise<void> {
    if (config.type !== 'os-keychain') throw new Error('Only the native OS keychain is supported.');
    const current=configManager.getSection('secrets');
    configManager.updateSection('secrets', {...current, backend:{type:'os-keychain'}});
  }
}
export const secretManager = SecretManager.getInstance();
