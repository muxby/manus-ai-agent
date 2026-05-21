


import { invoke } from '../../lib/tauri';
import { LRUCache } from 'lru-cache';
import { NotificationService } from './NotificationService';

export interface MemoryUsage {
  total_mb: number;
  used_mb: number;
  manus_rss_mb: number;
}

class MemoryMonitorService {
  private timer: number | null = null;
  public thumbnailCache: LRUCache<string, string>;

  constructor() {
    this.thumbnailCache = new LRUCache({
      maxSize: 200 * 1024 * 1024, // 200MB max size
      sizeCalculation: (value, key) => {
        return value.length; // Approximate size in bytes of base64 string
      }
    });
    this.start();
  }

  start() {
    if (this.timer) clearInterval(this.timer);

    // Mock for Rust sysinfo monitor
    this.timer = window.setInterval(async () => {
      // simulate memory usage fetching
      const usage: MemoryUsage = {
        total_mb: 16384,
        used_mb: 8192,
        manus_rss_mb: Math.random() * 500 + 1100 // Sometimes creeps over 1.5GB
      };

      window.dispatchEvent(new CustomEvent('system:memory_usage', { detail: usage }));

      if (usage.manus_rss_mb > 1500) {
        NotificationService.agentError('System', 'High Memory Usage: Consider clearing old sessions or reducing the artifact cache.');
        // Automatic eviction
        this.thumbnailCache.clear();
      }
    }, 10000); // check every 10 seconds
  }
}

export const MemoryMonitor = new MemoryMonitorService();

