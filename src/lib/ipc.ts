/**
 * IPC - Generic Backend Command Abstraction Layer
 * Task 12: Generic IPC & Backend Command Abstraction Layer
 * 
 * All backend commands are now routed through the BackendAdapter interface.
 * The adapter implementation is selected at build time via VITE_BACKEND_ADAPTER.
 */

import { backendAdapter, BackendAdapterFactory } from '../ipclib/BackendAdapter';

/**
 * Generic invoke function that uses the active BackendAdapter.
 * Maps legacy command names to the adapter's command mappings.
 */
export async function invoke<T = any>(command: string, args?: Record<string, unknown>): Promise<T> {
  return backendAdapter.invoke<T>(command, args);
}

// Re-export all commands using the backend adapter
export async function readFile(path: string): Promise<string> {
  return backendAdapter.readFile(path);
}

export async function writeFile(path: string, content: string): Promise<void> {
  return backendAdapter.writeFile(path, content);
}

export async function listDirectory(path: string): Promise<string[]> {
  return backendAdapter.listDirectory(path);
}

export async function executeCommand(command: string): Promise<string> {
  return backendAdapter.executeCommand(command);
}

export async function executePython(code: string): Promise<string> {
  return backendAdapter.executePython(code);
}

export async function executeNode(code: string): Promise<string> {
  return backendAdapter.executeNode(code);
}

export async function spawnTerminal(cols: number, rows: number): Promise<number> {
  return backendAdapter.spawnTerminal(cols, rows);
}

export async function terminalWrite(pid: number, data: string): Promise<void> {
  return backendAdapter.terminalWrite(pid, data);
}

export async function terminalResize(pid: number, cols: number, rows: number): Promise<void> {
  return backendAdapter.terminalResize(pid, cols, rows);
}

export async function terminalKill(pid: number): Promise<void> {
  return backendAdapter.terminalKill(pid);
}

export async function dbInit(path: string): Promise<string> {
  return backendAdapter.dbInit(path);
}

export async function dbExecute(query: string): Promise<{ columns: string[]; rows: any[][] }> {
  return backendAdapter.dbExecute(query);
}

export async function getAppVersion(): Promise<string> {
  return backendAdapter.getAppVersion();
}

export async function openExternalUrl(url: string): Promise<void> {
  return backendAdapter.openExternalUrl(url);
}

/**
 * Reset the backend adapter - useful for testing or adapter switching
 */
export function resetBackendAdapter(): void {
  BackendAdapterFactory.reset();
}
