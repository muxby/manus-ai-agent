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
export type KeyPresence = {
  saved: boolean;
  unavailable?: boolean;
  lastUpdated?: number;
};

// Unique, nonpersisted metadata objects invalidate a local check when an
// explicit keychain change starts or ends (including a failed change).
export type CredentialActivity = Readonly<{pending:number}>;
export const useCredentialActivityStore=create<{byProvider:ReadonlyMap<string,CredentialActivity>}>(()=>({byProvider:new Map()}));
function credentialActivityChange(provider:string,delta:1|-1) {
  // Unknown/unsupported names still go through the existing vault
  // validation, but cannot create activity entries for arbitrary keys.
  if(!secretManager.getMapping(provider))return;
  useCredentialActivityStore.setState(state=>({byProvider:new Map(state.byProvider).set(provider,{
    pending:Math.max(0,(state.byProvider.get(provider)?.pending??0)+delta),
  })}));
}

interface SettingsState {
  onboarding_complete: boolean;
  setOnboardingComplete: (complete: boolean) => void;
  shownTips: string[];
  markTipShown: (tipId: string) => void;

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

// modelConfig is public preference metadata, never a credential container.
const publicModel = (config: ResolvedModelConfig): ResolvedModelConfig => ({
  provider: config.provider, model: config.model, baseUrl: config.baseUrl,
  maxTokens: config.maxTokens, temperature: config.temperature,
});

export const useSettingsStore = create<SettingsState>()(
  persist(
    (set, _get) => ({
      onboarding_complete: false,
      shownTips: [],
      setOnboardingComplete: (complete) => set({ onboarding_complete: complete }),
      markTipShown: (tipId) =>
        set((state) => ({
          shownTips: [...new Set([...state.shownTips, tipId])],
        })),

      // ── API Keys ─────────────────────────────────────────────────────
      apiKeys: {},

      /** Probe each vault key on startup; update presence metadata. */
      loadApiKeys: async () => {
        const before = _get().apiKeys, beforeChanges=useCredentialActivityStore.getState().byProvider;
        const presence: Record<string, KeyPresence> = {};
        const providers = providerRegistry.getAllProviders();
        await Promise.all(
          providers.map(async (provider) => {
            if (beforeChanges.get(provider.id)?.pending) return;
            try {
              const hasSecret = await secretManager.hasSecret(provider.id);
              presence[provider.id] = { saved: hasSecret };
            } catch {
              presence[provider.id] = { saved: false, unavailable: true };
            }
          })
        );
        set(state => {
          const current = { ...state.apiKeys };
          for (const [id, status] of Object.entries(presence)) {
            // Do not publish a presence answer across a keychain mutation,
            // even if that mutation has not yet updated the presence record.
            if (current[id] === before[id] &&
                useCredentialActivityStore.getState().byProvider.get(id) === beforeChanges.get(id)) current[id] = status;
          }
          return { apiKeys: current };
        });
      },

      /** Store value in secret manager; update presence. */
      setApiKey: async (provider, value) => {
        credentialActivityChange(provider,1);
        try {
          await secretManager.setSecret(provider, value);
          set((state) => ({
            apiKeys: {
              ...state.apiKeys,
              [provider]: { saved: true, lastUpdated: Date.now() },
            },
          }));
        } finally {
          credentialActivityChange(provider,-1);
        }
      },

      /** Remove from secret manager; update presence. */
      deleteApiKey: async (provider) => {
        credentialActivityChange(provider,1);
        try {
          await secretManager.deleteSecret(provider);
          set((state) => {
            return { apiKeys: { ...state.apiKeys, [provider]: { saved: false } } };
          });
        } finally {
          credentialActivityChange(provider,-1);
        }
      },

      // ── Model Config ─────────────────────────────────────────────────
      modelConfig: getDefaultModelConfig(),
      providerAccessPoints: {},
      fallbackProviderIds: [],
      setModelConfig: (config) =>
        set((state) => ({
          modelConfig: publicModel({ ...state.modelConfig, ...config }),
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
      // Ignore obsolete credential-bearing fields during hydration. Do not scan,
      // migrate, or delete credentials; only write safe fields on normal saves.
      merge: (persisted, current) => {
        const data = (persisted ?? {}) as Partial<SettingsState>;
        return {
          ...current,
          onboarding_complete: data.onboarding_complete ?? current.onboarding_complete,
          shownTips: data.shownTips ?? current.shownTips,
          modelConfig: publicModel({ ...current.modelConfig, ...data.modelConfig }),
          providerAccessPoints: data.providerAccessPoints ?? current.providerAccessPoints,
          fallbackProviderIds: data.fallbackProviderIds ?? current.fallbackProviderIds,
        };
      },
      // Only persist public preferences, never a key or its presence.
      partialize: (state) => ({
        onboarding_complete: state.onboarding_complete,
        shownTips: state.shownTips,
        modelConfig: publicModel(state.modelConfig),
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
  return (await secretManager.getSecret(provider)) ?? '';
}
