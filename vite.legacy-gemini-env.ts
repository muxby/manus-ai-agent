import type { Plugin, ResolvedConfig } from 'vite';

// Never expose this retired cloud-credential setting to Vite's browser env.
export const LEGACY_GEMINI_BROWSER_KEY = 'VITE_GEMINI_API_KEY';

export function rejectLegacyGeminiBrowserEnv(config: Pick<ResolvedConfig, 'env'>): void {
  const field = Object.getOwnPropertyDescriptor(config.env, LEGACY_GEMINI_BROWSER_KEY);
  if (!field && !Reflect.has(config.env, LEGACY_GEMINI_BROWSER_KEY)) return;
  if (field && 'value' in field && (field.value === undefined || field.value === '')) return;
  // The final resolved env includes .env files and inherited process env.
  // Never echo the credential or its value in the failure.
  throw new Error('Remove VITE_GEMINI_API_KEY. Browser-bundled Gemini credentials are unsupported; use the installed Manus app and its OS keychain.');
}

export function legacyGeminiBrowserEnvGuard(): Plugin {
  return {
    name: 'manus-no-legacy-gemini-browser-credential',
    enforce: 'pre',
    configResolved: rejectLegacyGeminiBrowserEnv,
  };
}
