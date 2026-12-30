/**
 * BackendAdapter - Generic IPC & Backend Command Abstraction Layer
 * Task 12: Generic IPC & Backend Command Abstraction Layer
 */

import { configManager } from '../config/ConfigManager';

// Keep in sync with the actual Rust invoke_handler allowlist. The native list,
// not this renderer-side diagnostic, prevents direct invocation of legacy IPC.
export const nativeAppCommands = Object.freeze([
  'capture_native_window_preview', 'native_window_preview_state',
  'review_native_window_control', 'retire_native_window_control',
  'get_system_memory', 'get_app_version', 'open_external_url',
  'workspace_pick_output', 'workspace_revoke_output', 'workspace_create_new_text',
  'agent_start', 'agent_abort', 'is_agent_running', 'emit_agent_event',
  'vault_set', 'vault_has', 'vault_get', 'vault_delete',
] as const);
const permittedNativeCommands: ReadonlySet<string> = new Set(nativeAppCommands);
const unavailableNativeCommand = 'This legacy desktop operation is not available. Use an explicitly supported scoped tool.';


export interface BackendAdapter {
  readFile(path: string): Promise<string>;
  writeFile(path: string, content: string): Promise<void>;
  listDirectory(path: string): Promise<string[]>;
  executeCommand(command: string): Promise<string>;
  executePython(code: string): Promise<string>;
  executeNode(code: string): Promise<string>;
  spawnTerminal(cols: number, rows: number): Promise<number>;
  terminalWrite(pid: number, data: string): Promise<void>;
  terminalResize(pid: number, cols: number, rows: number): Promise<void>;
  terminalKill(pid: number): Promise<void>;
  dbInit(path: string): Promise<string>;
  dbExecute(query: string): Promise<{ columns: string[]; rows: any[][] }>;
  getAppVersion(): Promise<string>;
  openExternalUrl(url: string): Promise<void>;
  invoke<T = any>(command: string, args?: Record<string, unknown>): Promise<T>;
}

class TauriBackendAdapter implements BackendAdapter {
  private commandMap: Record<string, string>;

  constructor() {
    this.commandMap = configManager.getSection('backend').commandMappings;
  }

  async invoke<T = any>(command: string, args?: Record<string, unknown>): Promise<T> {
    if (!permittedNativeCommands.has(command)) {
      throw new Error(unavailableNativeCommand);
    }
    const desktop = typeof window !== 'undefined'
      ? (window as Window & { __TAURI_INTERNALS__?: { invoke?: unknown } }).__TAURI_INTERNALS__
      : undefined;
    if (typeof desktop?.invoke !== 'function') {
      throw new Error('This operation requires the Manus desktop app.');
    }
    // Dynamic imports are cached on success. Do not cache a fake function on
    // failure: callers must never mistake an unavailable backend for success.
    const { invoke } = await import('@tauri-apps/api/core').catch(() => {
      throw new Error('The desktop bridge could not load. Reopen the desktop app.');
    });
    return invoke<T>(command, args);
  }

  async readFile(path: string): Promise<string> {
    return this.invoke<string>(this.commandMap.readFile, { path });
  }

  async writeFile(path: string, content: string): Promise<void> {
    return this.invoke<void>(this.commandMap.writeFile, { path, content });
  }

  async listDirectory(path: string): Promise<string[]> {
    return this.invoke<string[]>(this.commandMap.listDirectory, { path });
  }

  async executeCommand(command: string): Promise<string> {
    return this.invoke<string>(this.commandMap.executeCommand, { command });
  }

  async executePython(code: string): Promise<string> {
    return this.invoke<string>(this.commandMap.executePython, { code });
  }

  async executeNode(code: string): Promise<string> {
    return this.invoke<string>(this.commandMap.executeNode, { code });
  }

  async spawnTerminal(cols: number, rows: number): Promise<number> {
    return this.invoke<number>(this.commandMap.spawnTerminal, { cols, rows });
  }

  async terminalWrite(pid: number, data: string): Promise<void> {
    return this.invoke<void>(this.commandMap.terminalWrite, { pid, data });
  }

  async terminalResize(pid: number, cols: number, rows: number): Promise<void> {
    return this.invoke<void>(this.commandMap.terminalResize, { pid, cols, rows });
  }

  async terminalKill(pid: number): Promise<void> {
    return this.invoke<void>(this.commandMap.terminalKill, { pid });
  }

  async dbInit(path: string): Promise<string> {
    return this.invoke<string>(this.commandMap.dbInit, { path });
  }

  async dbExecute(query: string): Promise<{ columns: string[]; rows: any[][] }> {
    return this.invoke<{ columns: string[]; rows: any[][] }>(this.commandMap.dbExecute, { query });
  }

  async getAppVersion(): Promise<string> {
    return this.invoke<string>(this.commandMap.getAppVersion);
  }

  async openExternalUrl(url: string): Promise<void> {
    return this.invoke<void>(this.commandMap.openExternalUrl, { url });
  }
}

class MockBackendAdapter implements BackendAdapter {
  async invoke<T = any>(_command: string, _args?: Record<string, unknown>): Promise<T> {
    throw new Error(`Command ${_command} is not available in browser preview.`);
  }

  async readFile(path: string): Promise<string> {
    return `[Mock] Content of ${path}`;
  }

  async writeFile(path: string, _content: string): Promise<void> {
    console.log(`[Mock] Write to ${path}`);
  }

  async listDirectory(path: string): Promise<string[]> {
    return [`${path}/file1.txt`, `${path}/file2.txt`];
  }

  async executeCommand(command: string): Promise<string> {
    return `[Mock] Executed: ${command}`;
  }

  async executePython(code: string): Promise<string> {
    return `[Mock] Python executed: ${code.slice(0, 50)}...`;
  }

  async executeNode(code: string): Promise<string> {
    return `[Mock] Node executed: ${code.slice(0, 50)}...`;
  }

  async spawnTerminal(_cols: number, _rows: number): Promise<number> {
    return Date.now();
  }

  async terminalWrite(_pid: number, _data: string): Promise<void> {}
  async terminalResize(_pid: number, _cols: number, _rows: number): Promise<void> {}
  async terminalKill(_pid: number): Promise<void> {}

  async dbInit(path: string): Promise<string> {
    return `[Mock] DB initialized at ${path}`;
  }

  async dbExecute(query: string): Promise<{ columns: string[]; rows: any[][] }> {
    return { columns: ['mock'], rows: [[`Result for: ${query.slice(0, 30)}...`]] };
  }

  async getAppVersion(): Promise<string> {
    return '0.0.0-mock';
  }

  async openExternalUrl(_url: string): Promise<void> {
    throw new Error('System browser requests are available only in the Manus desktop app.');
  }
}

export class BackendAdapterFactory {
  private static instance: BackendAdapter;

  static getAdapter(): BackendAdapter {
    if (!BackendAdapterFactory.instance) {
      const config = configManager.getSection('backend');
      switch (config.type) {
        case 'tauri':
          BackendAdapterFactory.instance = new TauriBackendAdapter();
          break;
        case 'mock':
        default:
          BackendAdapterFactory.instance = new MockBackendAdapter();
          break;
      }
    }
    return BackendAdapterFactory.instance;
  }

  static reset(): void {
    BackendAdapterFactory.instance = undefined as any;
  }
}

export const backendAdapter = BackendAdapterFactory.getAdapter();
