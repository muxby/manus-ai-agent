import { describe, expect, it, vi } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveConfig } from 'vite';
import {
  LEGACY_GEMINI_BROWSER_KEY, legacyGeminiBrowserEnvGuard, rejectLegacyGeminiBrowserEnv,
} from '../../vite.legacy-gemini-env';

const syntheticOnly = 'synthetic-fixture-key-that-must-never-enter-a-browser-bundle';
const ordinaryEnv = { BASE_URL: '/', MODE: 'test', DEV: false, PROD: true, SSR: false };

describe('retired browser Gemini credential build guard', () => {
  it('fails closed on the final resolved browser env without reporting its credential', () => {
    let failure: unknown;
    try {
      rejectLegacyGeminiBrowserEnv({env: {...ordinaryEnv, [LEGACY_GEMINI_BROWSER_KEY]: syntheticOnly}});
    } catch (error) {
      failure = error;
    }
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toContain('Remove VITE_GEMINI_API_KEY');
    expect((failure as Error).message).not.toContain(syntheticOnly);
  });

  it('leaves ordinary preferences alone and permits a missing or empty retired setting', () => {
    const preferences = {...ordinaryEnv, VITE_DB_TABLE_PREFIX: 'fixture_', VITE_BACKEND_ADAPTER: 'tauri'};
    expect(() => rejectLegacyGeminiBrowserEnv({env: preferences})).not.toThrow();
    expect(() => rejectLegacyGeminiBrowserEnv({env: {...preferences, [LEGACY_GEMINI_BROWSER_KEY]: ''}})).not.toThrow();
  });

  it('rejects an accessor or inherited retired setting without reading its value', () => {
    let reads = 0;
    const accessor = {...ordinaryEnv};
    Object.defineProperty(accessor, LEGACY_GEMINI_BROWSER_KEY, {get: () => { reads++; return syntheticOnly; }});
    const inherited = Object.assign(Object.create(accessor), ordinaryEnv);
    expect(() => rejectLegacyGeminiBrowserEnv({env: accessor})).toThrow('Remove VITE_GEMINI_API_KEY');
    expect(() => rejectLegacyGeminiBrowserEnv({env: inherited})).toThrow('Remove VITE_GEMINI_API_KEY');
    expect(reads).toBe(0);
  });

  it('rejects actual Vite build and serve configuration resolution with a synthetic-only value', async () => {
    // Isolate env-file loading to a newly created empty test directory.
    // No real user .env, actual cloud key, provider, build, or server.
    const root = mkdtempSync(join(tmpdir(), 'manus-legacy-gemini-env-'));
    vi.stubEnv(LEGACY_GEMINI_BROWSER_KEY, syntheticOnly);
    try {
      for (const command of ['build', 'serve'] as const) {
        await expect(resolveConfig({
          root, envDir: root, configFile: false, envPrefix: LEGACY_GEMINI_BROWSER_KEY,
          plugins: [legacyGeminiBrowserEnvGuard()],
        }, command, 'test')).rejects.toThrow('Remove VITE_GEMINI_API_KEY');
      }
    } finally {
      vi.unstubAllEnvs();
      rmSync(root, {recursive: true, force: true});
    }
  });

  it('attaches the guard to Vite config resolution and removes the dead alternate agent path', () => {
    expect(legacyGeminiBrowserEnvGuard().configResolved).toBe(rejectLegacyGeminiBrowserEnv);
    const config = readFileSync(new URL('../../vite.config.ts', import.meta.url), 'utf8');
    expect(config).toMatch(/plugins:\s*\[\s*legacyGeminiBrowserEnvGuard\(\)/);
    expect(existsSync(new URL('../../src/services/gemini.ts', import.meta.url))).toBe(false);
  });
});
