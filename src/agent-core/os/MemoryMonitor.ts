export interface MemoryUsage {
  total_mb: number;
  used_mb: number;
  available_mb: number;
  usage_percent: number;
  manus_rss_mb: number;
}

export async function readNativeMemory(): Promise<MemoryUsage> {
  if (typeof window === 'undefined' || typeof (window as Window & { __TAURI_INTERNALS__?: { invoke?: unknown } }).__TAURI_INTERNALS__?.invoke !== 'function') {
    throw new Error('Process memory is unavailable outside the native app.');
  }
  const { invoke } = await import('@tauri-apps/api/core');
  const raw = await invoke<string>('get_system_memory');
  const m = JSON.parse(raw) as MemoryUsage;
  if (!m || ![m.total_mb, m.used_mb, m.available_mb, m.usage_percent, m.manus_rss_mb].every(n => Number.isFinite(n) && n >= 0) || m.total_mb <= 0) {
    throw new Error('No valid memory measurement available.');
  }
  return m;
}
