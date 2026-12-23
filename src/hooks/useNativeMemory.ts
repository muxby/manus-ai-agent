import { useEffect, useState } from 'react';
import { readNativeMemory, type MemoryUsage } from '../agent-core/os/MemoryMonitor';

// The sidebar and the health view are mutually exclusive. No import-time
// sampling, random samples, simulated alerts or unrelated cache eviction.
export function useNativeMemory() {
  const [usage, setUsage] = useState<MemoryUsage | null>(null);
  useEffect(() => {
    if (typeof (window as Window & { __TAURI_INTERNALS__?: { invoke?: unknown } }).__TAURI_INTERNALS__?.invoke !== 'function') return;
    let live = true, busy = false;
    const sample = async () => {
      if (document.hidden || busy) return;
      busy = true;
      try { const m = await readNativeMemory(); if (live) setUsage(m); }
      catch { if (live) setUsage(null); }
      finally { busy = false; }
    };
    void sample();
    const timer = window.setInterval(sample, 30000);
    document.addEventListener('visibilitychange', sample);
    return () => { live = false; clearInterval(timer); document.removeEventListener('visibilitychange', sample); };
  }, []);
  return usage;
}
