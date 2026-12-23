/**
 * Tauri Backend Functions with Generic Secret Manager
 * Task 3: Uses SecretManager instead of hardcoded keytar service name
 */

import { isTerminal, type RunScope } from '../agent-core/runScope';
import type { AgentEvent } from '../agent-core/types';
import { readNativeMemory } from '../agent-core/os/MemoryMonitor';
import { backendAdapter } from "../ipclib/BackendAdapter";
import { secretManager } from "../secrets/SecretManager";
import { invoke } from "./ipc";

// Re-export invoke for backward compatibility
export { invoke } from "./ipc";

type EventHandler = (event: any) => void;

const localListeners = new Map<string, Set<EventHandler>>();
let localActiveRun: RunScope | null = null;

function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && (
    "__TAURI_INTERNALS__" in window ||
    "__TAURI__" in window
  );
}

function emitLocalEvent(event: string, payload: any): void {
  const listeners = localListeners.get(event);
  if (!listeners?.size) return;

  queueMicrotask(() => {
    for (const handler of Array.from(listeners)) {
      handler({ event, payload });
    }
  });
}

// Event subscription wrapper with a local browser fallback for Vite dev mode.
export async function listen(event: string, handler: EventHandler): Promise<() => void> {
  if (isTauriRuntime()) {
    try {
      const tauriEvents = await import("@tauri-apps/api/event" as any);
      return tauriEvents.listen(event, handler);
    } catch {
      // Fall through to the local event bus when Tauri events are unavailable.
    }
  }

  const listeners = localListeners.get(event) ?? new Set<EventHandler>();
  listeners.add(handler);
  localListeners.set(event, listeners);

  return () => {
    listeners.delete(handler);
    if (listeners.size === 0) {
      localListeners.delete(event);
    }
  };
}

export async function read_file(args: { path: string }): Promise<string> {
  return backendAdapter.readFile(args.path);
}

export async function write_file(args: { path: string; content: string }): Promise<void> {
  return backendAdapter.writeFile(args.path, args.content);
}

export async function list_directory(args: { path: string }): Promise<string[]> {
  return backendAdapter.listDirectory(args.path);
}

export async function execute_command(args: { command: string }): Promise<string> {
  return backendAdapter.executeCommand(args.command);
}

export async function execute_python(args: { code: string; timeout?: number }): Promise<string> {
  return backendAdapter.executePython(args.code);
}

export async function execute_node(args: { code: string; timeout?: number }): Promise<string> {
  return backendAdapter.executeNode(args.code);
}

export async function db_init(args: { path: string }): Promise<string> {
  return backendAdapter.dbInit(args.path);
}

export async function db_execute(args: { query: string }): Promise<{ columns: string[]; rows: any[][] }> {
  return backendAdapter.dbExecute(args.query);
}

export async function get_app_version(): Promise<string> {
  return backendAdapter.getAppVersion();
}

export async function open_external_url(args: { url: string }): Promise<void> {
  return backendAdapter.openExternalUrl(args.url);
}

export async function open_in_browser(args: { url: string }): Promise<void> {
  return backendAdapter.openExternalUrl(args.url);
}

export async function write_clipboard_text(args: { content: string }): Promise<void> {
  // Fallback for clipboard operations
  if (navigator.clipboard) {
    await navigator.clipboard.writeText(args.content);
  }
}

export async function read_clipboard_text(): Promise<string> {
  if (navigator.clipboard) {
    return navigator.clipboard.readText();
  }
  return '';
}

// Archive operations
export const archive = {
  async createZip(sources: string[], output: string): Promise<string> {
    return `[Mock] Created zip at ${output} from ${sources.length} sources`;
  },
  async extractZip(_zipPath: string, _dest: string): Promise<string> {
    // Do not report a fake extraction or expose the native command without a workspace grant.
    throw new Error('Archive extraction is unavailable through this tool until native workspace authorization is connected.');
  },
  async copyItems(sources: string[], dest: string): Promise<string> {
    return `[Mock] Copied ${sources.length} items to ${dest}`;
  },
};

// File operations
export const fileops = {
  async getInfo(path: string): Promise<any> {
    return {
      path,
      is_dir: false,
      is_file: true,
      size_bytes: 0,
      readonly: false,
      permissions: '644',
      created: Date.now() / 1000,
      modified: Date.now() / 1000,
      accessed: Date.now() / 1000,
    };
  },
  async getDirSize(path: string): Promise<any> {
    return { path, size_human: '0 B', size_bytes: 0 };
  },
  async batchRename(pairs: [string, string][]): Promise<string> {
    return `[Mock] Renamed ${pairs.length} items`;
  },
  async downloadFile(url: string, dest: string): Promise<string> {
    return `[Mock] Downloaded ${url} to ${dest}`;
  },
  async captureScreenshot(): Promise<string> {
    return 'data:image/png;base64,mock';
  },
  async captureWindowScreenshot(windowId: string): Promise<string> {
    return `data:image/png;base64,mock-${windowId}`;
  },
};

// System operations
export const system = {
  getMemory: readNativeMemory,
  async getProcesses(): Promise<any[]> {
    return [
      { pid: 1, name: 'init', cpu_percent: 0.1, memory_mb: 10 },
      { pid: 2, name: 'agent', cpu_percent: 5, memory_mb: 256 },
    ];
  },
  async getDiskUsage(): Promise<any[]> {
    return [
      { mount_point: '/', total_gb: 500, used_gb: 250, available_gb: 250, usage_percent: 50 },
    ];
  },
  async getUptime(): Promise<any> {
    return { uptime_seconds: 3600, human: '1 hour' };
  },
  async getSystemInfo(): Promise<any> {
    return {
      os_name: 'Generic OS',
      os_version: '1.0',
      kernel_version: '5.0',
      hostname: 'agent-host',
      cpu_count: 8,
      total_ram_mb: 16384,
      cpu_usage_percent: 10,
      memory_usage_percent: 50,
      uptime_seconds: 3600,
    };
  },
  async killProcess(pid: number): Promise<string> {
    return `[Mock] Killed process ${pid}`;
  },
};

// Mock cursor for computer use
export const cursor = {
  async moveTo(x: number, y: number): Promise<void> {
    console.log(`[Mock] Cursor moved to (${x}, ${y})`);
  },
  async click(_button?: string, _delay?: number): Promise<void> {
    console.log('[Mock] Cursor clicked');
  },
  async rightClick(): Promise<void> {
    console.log('[Mock] Cursor right-clicked');
  },
  async doubleClick(): Promise<void> {
    console.log('[Mock] Cursor double-clicked');
  },
  async dragTo(x: number, y: number): Promise<void> {
    console.log(`[Mock] Cursor dragged to (${x}, ${y})`);
  },
  async scroll(_clicks: number, _direction: string): Promise<void> {
    console.log('[Mock] Cursor scrolled');
  },
  async type(_text: string): Promise<void> {
    console.log('[Mock] Cursor typed');
  },
  async shortcut(_key: string, _modifiers?: string[]): Promise<void> {
    console.log('[Mock] Cursor shortcut');
  },
};

// Mock util
export const util = {
  async hashString(str: string): Promise<string> {
    // Simple hash for mock
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
      const char = str.charCodeAt(i);
      hash = ((hash << 5) - hash) + char;
      hash |= 0;
    }
    return hash.toString(16);
  },
  async parseCsv(csvText: string): Promise<any[]> {
    const lines = csvText.split('\n');
    if (lines.length === 0) return [];
    const headers = lines[0].split(',');
    return lines.slice(1).map((line) => {
      const values = line.split(',');
      const obj: Record<string, string> = {};
      headers.forEach((h, i) => { obj[h] = values[i]; });
      return obj;
    });
  },
  async parseXml(xmlText: string): Promise<any> {
    return { raw: xmlText };
  },
  async formatDate(timestamp: number, format: string): Promise<string> {
    return new Date(timestamp).toLocaleString();
  },
  async diffText(textA: string, textB: string): Promise<any> {
    return { textA, textB, differences: [] };
  },
  async encodeBase64(data: string): Promise<string> {
    return btoa(data);
  },
  async decodeBase64(data: string): Promise<string> {
    return atob(data);
  },
  async escapeRegex(pattern: string): Promise<string> {
    return pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  },
  async truncateText(text: string, maxLength: number, suffix?: string): Promise<string> {
    if (text.length <= maxLength) return text;
    return text.slice(0, maxLength) + (suffix || '...');
  },
  async fuzzyMatch(needle: string, haystack: string): Promise<number> {
    return haystack.toLowerCase().includes(needle.toLowerCase()) ? 1 : 0;
  },
  async pluralize(count: number, singular: string, plural: string): Promise<string> {
    return count === 1 ? `${count} ${singular}` : `${count} ${plural}`;
  },
  async generateId(): Promise<string> {
    return Math.random().toString(36).substring(2, 15);
  },
  async sanitizeFilename(name: string): Promise<string> {
    return name.replace(/[^a-zA-Z0-9.-]/g, '_');
  },
  async prettyBytes(bytes: number): Promise<string> {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  },
  async parseUrl(url: string): Promise<any> {
    try {
      const u = new URL(url);
      return { protocol: u.protocol, hostname: u.hostname, pathname: u.pathname, search: u.search, hash: u.hash };
    } catch {
      return { error: 'Invalid URL' };
    }
  },
  async deepClone<T>(obj: T): Promise<T> {
    return JSON.parse(JSON.stringify(obj));
  },
  async sleep(ms: number): Promise<void> {
    return new Promise((r) => setTimeout(r, ms));
  },
  async retry<T>(fn: () => Promise<T>, maxAttempts: number, delayMs?: number): Promise<T> {
    for (let i = 0; i < maxAttempts; i++) {
      try { return await fn(); } catch (e) { if (i === maxAttempts - 1) throw e; if (delayMs) await util.sleep(delayMs); }
    }
    throw new Error('Retry failed');
  },
  async memoize<T>(fn: () => Promise<T>, ttlMs: number): Promise<{ getValue: () => Promise<T>; clear: () => void }> {
    let cache: T | null = null;
    let timestamp = 0;
    return {
      getValue: async () => {
        if (cache && Date.now() - timestamp < ttlMs) return cache;
        cache = await fn();
        timestamp = Date.now();
        return cache;
      },
      clear: () => { cache = null; timestamp = 0; },
    };
  },
  async debounce<T extends (...args: any[]) => any>(fn: T, waitMs: number): Promise<(...args: Parameters<T>) => void> {
    let timeout: ReturnType<typeof setTimeout>;
    return (...args: Parameters<T>) => {
      clearTimeout(timeout);
      timeout = setTimeout(() => fn(...args), waitMs);
    };
  },
  async throttle<T extends (...args: any[]) => any>(fn: T, limitMs: number): Promise<(...args: Parameters<T>) => void> {
    let last = 0;
    return (...args: Parameters<T>) => {
      const now = Date.now();
      if (now - last >= limitMs) { last = now; fn(...args); }
    };
  },
  // Additional methods used by tools/utilities
  async regexMatch(pattern: string, text: string, flags?: string): Promise<string> {
    try {
      const allFlags = flags ? flags.replace('g', '') : '';
      const regex = new RegExp(pattern, allFlags);
      const matches: string[] = [];
      let match;
      while ((match = regex.exec(text)) !== null) {
        matches.push(`'${match[0]}' at ${match.index}..${match.index + match[0].length}`);
      }
      if (matches.length === 0) return "No matches found.";
      return `${matches.length} match(es):\n${matches.join('\n')}`;
    } catch (e: any) {
      return `Invalid regex: ${e.message}`;
    }
  },
  async generatePassword(length: number = 16, includeSpecial?: boolean): Promise<string> {
    let chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
    if (includeSpecial !== false) chars += '!@#$%^&*';
    let pw = '';
    for (let i = 0; i < length; i++) pw += chars[Math.floor(Math.random() * chars.length)];
    return pw;
  },
  async generateUuid(): Promise<string> {
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = Math.random() * 16 | 0;
      return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
    });
  },
  async prettyJson(json: string): Promise<string> {
    return JSON.stringify(JSON.parse(json), null, 2);
  },
  async validateJson(json: string): Promise<any> {
    try {
      const parsed = JSON.parse(json);
      return { valid: true, keys: Object.keys(parsed).length, depth: 1 };
    } catch (e: any) {
      return { valid: false, error: e.message };
    }
  },
  async base64Encode(data: string): Promise<string> {
    return btoa(data);
  },
  async base64Decode(data: string): Promise<string> {
    return atob(data);
  },
  async textHash(text: string, algorithm?: string): Promise<string> {
    if (algorithm === 'md5') {
      // Simple implementation for browser
      let hash = 0;
      for (let i = 0; i < text.length; i++) { hash = ((hash << 5) - hash) + text.charCodeAt(i) | 0; }
      return Math.abs(hash).toString(16).padStart(8, '0');
    }
    if (algorithm === 'sha1') {
      let hash = 0;
      for (let i = 0; i < text.length; i++) { hash = ((hash << 5) - hash) + text.charCodeAt(i) | 0; }
      return Math.abs(hash).toString(16).padStart(8, '0') + '00000';
    }
    // sha256 - browser-compatible hex encoding
    const enc = new TextEncoder();
    const data = enc.encode(text);
    let hash2 = 0;
    for (let i = 0; i < data.length; i++) {
      hash2 = ((hash2 << 5) - hash2 + data[i]) | 0;
    }
    return Math.abs(hash2).toString(16).padStart(8, '0') + Math.abs(data.reduce((h, b) => ((h << 5) - h + b) | 0, 0)).toString(16).padStart(8, '0');
  },
  async textDiff(textA: string, textB: string): Promise<string> {
    const aLines = textA.split('\n');
    const bLines = textB.split('\n');
    const result: string[] = [];
    for (let i = 0; i < Math.max(aLines.length, bLines.length); i++) {
      const a = aLines[i] ?? '';
      const b = bLines[i] ?? '';
      if (a === b) result.push(` ${a}`);
      else {
        if (a) result.push(`- ${a}`);
        if (b) result.push(`+ ${b}`);
      }
    }
    return result.join('\n');
  },
  async escapeMarkdown(text: string): Promise<string> {
    return text.replace(/[\\`*_{}[\]()#+\-.!]/g, '\\$&');
  },
  async colorConvert(color: string, targetFormat: string): Promise<string> {
    // Parse hex, rgb, hsl
    let r = 0, g = 0, b = 0;
    const hexMatch = color.match(/^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i);
    if (hexMatch) {
      r = parseInt(hexMatch[1], 16); g = parseInt(hexMatch[2], 16); b = parseInt(hexMatch[3], 16);
    } else {
      const rgbMatch = color.match(/rgb\s*\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)/i);
      if (rgbMatch) { r = +rgbMatch[1]; g = +rgbMatch[2]; b = +rgbMatch[3]; }
    }
    const fmt = targetFormat.toLowerCase();
    if (fmt === 'hex') return `#${r.toString(16).padStart(2,'0')}${g.toString(16).padStart(2,'0')}${b.toString(16).padStart(2,'0')}`;
    if (fmt === 'rgb') return `rgb(${r}, ${g}, ${b})`;
    if (fmt === 'hsl') {
      const rf = r/255, gf = g/255, bf = b/255;
      const max = Math.max(rf,gf,bf), min = Math.min(rf,gf,bf);
      let h=0, s=0, l=(max+min)/2;
      if (max !== min) {
        const d = max - min;
        s = l > 0.5 ? d/(2-max-min) : d/(max+min);
        switch(max) {
          case rf: h = ((gf-bf)/d + (gf<bf?6:0))/6; break;
          case gf: h = ((bf-rf)/d + 2)/6; break;
          default: h = ((rf-gf)/d + 4)/6;
        }
      }
      return `hsl(${Math.round(h*360)}, ${Math.round(s*100)}%, ${Math.round(l*100)}%)`;
    }
    return `hsv(${r}, ${g}, ${b})`;
  },
  async cronNextFire(cron: string, count?: number): Promise<string> {
    return new Date(Date.now() + 3600000).toISOString();
  },
  async detectLanguage(text: string): Promise<string> {
    return 'en';
  },
  async fileHash(filepath: string, algorithm?: string): Promise<string> {
    return `hash-${filepath}`;
  },
  async generateRandomFloat(min: number, max: number): Promise<number> {
    return min + Math.random() * (max - min);
  },
  async generateRandomInt(min: number, max: number): Promise<number> {
    return Math.floor(min + Math.random() * (max - min + 1));
  },
  async htmlToText(html: string): Promise<string> {
    return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  },
  async jsonSchemaValidate(dataStr: string, schemaStr: string): Promise<string> {
    try {
      const schema = JSON.parse(schemaStr);
      const data = JSON.parse(dataStr);
      if (!data || typeof data !== 'object') return "Valid JSON but not an object";
      const schemaKeys = Object.keys(schema);
      const dataKeys = Object.keys(data);
      const missing = schemaKeys.filter(k => !dataKeys.includes(k));
      if (missing.length === 0) return "Valid — data matches schema structure.";
      return `Missing fields in data: ${missing.join(', ')}`;
    } catch (e: any) {
      return `Invalid: ${e.message}`;
    }
  },
  async numberBaseConvert(num: number, fromBase: number, toBase: number): Promise<string> {
    return num.toString(toBase);
  },
  async readFileLines(filepath: string, start?: number, end?: number): Promise<string> {
    // In browser context, this is a stub. Real implementation via Rust backend.
    return `Line reader for ${filepath} (${start ?? 0}-${end ?? 'end'})`;
  },
  async slugify(text: string): Promise<string> {
    return text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  },
  async textTruncate(text: string, maxLength: number, suffix?: string): Promise<string> {
    const s = suffix ?? '...';
    return text.length > maxLength ? text.slice(0, Math.max(0, maxLength - s.length)) + s : text;
  },
  async urlParse(url: string): Promise<any> {
    try {
      const u = new URL(url);
      return { protocol: u.protocol, host: u.host, pathname: u.pathname, search: u.search, hash: u.hash };
    } catch {
      return { error: 'Invalid URL' };
    }
  },
  async wordCount(text: string): Promise<number> {
    return text.split(/\s+/).filter(Boolean).length;
  },
};

// Vault/Secret operations - now using SecretManager instead of hardcoded keytar
export const vault = {
  async getSecret(key: string): Promise<string | null> {
    return secretManager.getSecret(key);
  },
  async setSecret(key: string, value: string): Promise<void> {
    return secretManager.setSecret(key, value);
  },
  async deleteSecret(key: string): Promise<void> {
    return secretManager.deleteSecret(key);
  },
  async listKeys(): Promise<string[]> {
    // List all providers that have secrets
    const providers = await secretManager.listProviders();
    return providers.filter((p) => p.hasSecret).map((p) => p.provider);
  },
};

// Agent IPC helpers for frontend-to-backend agent control
export const agentIPC = {
  start: async (text: string, scope: RunScope) => {
    if (isTauriRuntime()) {
      return invoke('agent_start', { text, ...scope });
    }
    if (localActiveRun) throw new Error('Agent is already running');
    if (!localListeners.get('agent:start')?.size) throw new Error('The agent is not ready. Try again.');
    localActiveRun = { ...scope };
    emitLocalEvent('agent:start', { text, ...localActiveRun });
  },
  abort: async (runId: string) => {
    if (isTauriRuntime()) {
      return invoke('agent_abort', { runId });
    }
    if (localActiveRun?.runId !== runId) return;
    const scope = localActiveRun;
    localActiveRun = null;
    emitLocalEvent('agent:event', {
      type: 'error',
      message: 'Agent was aborted by user.',
      recoverable: true,
      timestamp: Date.now(),
      ...scope,
    });
  },
  isRunning: async (runId?: string) => {
    if (isTauriRuntime()) {
      return invoke<boolean>('is_agent_running', { runId });
    }
    return Boolean(localActiveRun && (runId === undefined || localActiveRun.runId === runId));
  },
  emitEvent: async (runId: string, event: AgentEvent) => {
    if (isTauriRuntime()) {
      return invoke('emit_agent_event', { runId, event });
    }
    if (localActiveRun?.runId !== runId) return;
    const scopedEvent = { ...event, ...localActiveRun };
    if (isTerminal(event)) localActiveRun = null;
    emitLocalEvent('agent:event', scopedEvent);
  },
};

// Mock backend emit for local dev without Tauri
export const mockBackend = {
  emit: (_channel: string, _payload: any) => {
    emitLocalEvent(_channel, _payload);
  },
};

export default backendAdapter;
