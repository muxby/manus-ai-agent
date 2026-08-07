/**
 * Settings Store with Generic Provider Registry & Secret Manager
 * Task 2 & Task 3: Uses ProviderRegistry and SecretManager instead of hardcoded values
 */

import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { providerRegistry } from '../providers/ProviderRegistry';
import { secretManager } from '../secrets/SecretManager';
import { ResolvedModelConfig } from '../providers/ProviderRegistry';

// API key presence metadata — never stores the secret value in the store
type KeyPresence = {
  saved: boolean;
  lastUpdated?: number;
};

interface SettingsState {
  onboarding_complete: boolean;
  setOnboardingComplete: (complete: boolean) => void;
  shownTips: string[];
  markTipShown: (tipId: string) => void;
  dismissedUpdateVersion: string | null;
  dismissedUpdateDate: number | null;
  setDismissedUpdate: (version: string) => void;

  // ── API key presence (not secret values) ────────────────────────────
  apiKeys: Record<string, KeyPresence>;
  loadApiKeys: () => Promise<void>;
  setApiKey: (provider: string, value: string) => Promise<void>;
  deleteApiKey: (provider: string) => Promise<void>;

  // ── Model config (non-secret preferences) ────────────────────────────
  modelConfig: ResolvedModelConfig;
  providerAccessPoints: Record<string, string>;
  fallbackProviderIds: string[];
  setModelConfig: (config: Partial<ResolvedModelConfig>) => void;
  setProviderAccessPoint: (provider: string, accessPoint: string) => void;
  setFallbackProviderIds: (providers: string[]) => void;
}

// Get default model config from provider registry instead of hardcoded constants
const getDefaultModelConfig = (): ResolvedModelConfig => {
  return providerRegistry.getDefaultModelConfig();
};

export const useSettingsStore = create<SettingsState>()(
  persist(
    (set, _get) => ({
      onboarding_complete: false,
      shownTips: [],
      dismissedUpdateVersion: null,
      dismissedUpdateDate: null,
      setOnboardingComplete: (complete) => set({ onboarding_complete: complete }),
      markTipShown: (tipId) =>
        set((state) => ({
          shownTips: [...new Set([...state.shownTips, tipId])],
        })),
      setDismissedUpdate: (version) =>
        set({ dismissedUpdateVersion: version, dismissedUpdateDate: Date.now() }),

      // ── API Keys ─────────────────────────────────────────────────────
      apiKeys: {},

      /** Probe each vault key on startup; update presence metadata. */
      loadApiKeys: async () => {
        const presence: Record<string, KeyPresence> = {};
        const providers = providerRegistry.getAllProviders();
        await Promise.all(
          providers.map(async (provider) => {
            try {
              const hasSecret = await secretManager.hasSecret(provider.id);
              presence[provider.id] = { saved: hasSecret, lastUpdated: hasSecret ? Date.now() : undefined };
            } catch {
              presence[provider.id] = { saved: false };
            }
          })
        );
        set({ apiKeys: presence });
      },

      /** Store value in secret manager; update presence. */
      setApiKey: async (provider, value) => {
        await secretManager.setSecret(provider, value);
        set((state) => ({
          apiKeys: {
            ...state.apiKeys,
            [provider]: { saved: true, lastUpdated: Date.now() },
          },
        }));
      },

      /** Remove from secret manager; update presence. */
      deleteApiKey: async (provider) => {
        try { await secretManager.deleteSecret(provider); } catch { /* ignore if missing */ }
        set((state) => {
          const { [provider]: _removed, ...rest } = state.apiKeys;
          return { apiKeys: rest };
        });
      },

      // ── Model Config ─────────────────────────────────────────────────
      modelConfig: getDefaultModelConfig(),
      providerAccessPoints: {},
      fallbackProviderIds: ['openai', 'google', 'ollama'],
      setModelConfig: (config) =>
        set((state) => ({
          modelConfig: { ...state.modelConfig, ...config },
        })),
      setProviderAccessPoint: (provider, accessPoint) =>
        set((state) => {
          const normalizedAccessPoint = accessPoint.trim();
          return {
            providerAccessPoints: {
              ...state.providerAccessPoints,
              [provider]: normalizedAccessPoint,
            },
            modelConfig: state.modelConfig.provider === provider
              ? { ...state.modelConfig, baseUrl: normalizedAccessPoint || undefined }
              : state.modelConfig,
          };
        }),
      setFallbackProviderIds: (providers) =>
        set({ fallbackProviderIds: [...new Set(providers)].slice(0, 5) }),
    }),
    {
      name: 'ai-agent-settings',
      // Only persist modelConfig — NEVER persist secret values
      partialize: (state) => ({
        onboarding_complete: state.onboarding_complete,
        shownTips: state.shownTips,
        dismissedUpdateVersion: state.dismissedUpdateVersion,
        dismissedUpdateDate: state.dismissedUpdateDate,
        modelConfig: state.modelConfig,
        providerAccessPoints: state.providerAccessPoints,
        fallbackProviderIds: state.fallbackProviderIds,
      }),
    }
  )
);

/**
 * Read an API key from secret manager at execution time.
 * Use this when you need the actual key value (e.g. before calling LLM).
 * Returns empty string if not found.
 */
export async function getApiKey(provider: string): Promise<string> {
  try {
    return (await secretManager.getSecret(provider)) ?? '';
  } catch {
    return '';
  }
}
