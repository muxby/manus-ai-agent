/**
 * Vault - Legacy API that delegates to SecretManager
 * Task 3: Environment-Driven API Key & Secret Management Vault
 */

import { secretManager } from '../secrets/SecretManager';

export async function loadApiKeys(): Promise<Record<string, string | undefined>> {
  const result: Record<string, string | undefined> = {};
  const providers = await secretManager.listProviders();
  for (const p of providers) {
    if (p.hasSecret) {
      result[p.provider] = await secretManager.getSecret(p.provider) || undefined;
    } else {
      result[p.provider] = undefined;
    }
  }
  return result;
}

export async function getApiKey(provider: string): Promise<string | null> {
  return secretManager.getSecret(provider);
}

export async function setApiKey(provider: string, value: string): Promise<void> {
  return secretManager.setSecret(provider, value);
}

export async function deleteApiKey(provider: string): Promise<void> {
  return secretManager.deleteSecret(provider);
}

// Legacy name alias
export const vaultService = {
  getSecret: (key: string) => secretManager.getSecret(key),
  setSecret: (key: string, value: string) => secretManager.setSecret(key, value),
  deleteSecret: (key: string) => secretManager.deleteSecret(key),
};
