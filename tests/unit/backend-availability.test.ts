import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.doUnmock('@tauri-apps/api/core');
  vi.doUnmock('../../src/config/ConfigManager');
  vi.resetModules();
});

describe('native adapter availability', () => {
  it('does not claim to have written a file without a desktop bridge', async () => {
    vi.stubGlobal('window', {});
    const { backendAdapter } = await import('../../src/ipclib/BackendAdapter');
    await expect(backendAdapter.writeFile('unused.txt', 'test')).rejects.toThrow('legacy desktop operation is not available');
    await expect(backendAdapter.getAppVersion()).rejects.toThrow('desktop app');
  });

  it('rejects an unavailable native bridge module instead of installing a no-op', async () => {
    vi.stubGlobal('window', { __TAURI_INTERNALS__: { invoke: vi.fn() } });
    vi.doMock('@tauri-apps/api/core', () => { throw new Error('simulated offline chunk'); });
    const { backendAdapter } = await import('../../src/ipclib/BackendAdapter');
    await expect(backendAdapter.writeFile('unused.txt', 'test')).rejects.toThrow('legacy desktop operation is not available');
    await expect(backendAdapter.getAppVersion()).rejects.toThrow('could not load');
  });

  it('routes a harmless version query and preserves actual backend rejections', async () => {
    const invoke = vi.fn().mockResolvedValueOnce('1.2.3').mockRejectedValueOnce(new Error('denied'));
    vi.stubGlobal('window', { __TAURI_INTERNALS__: { invoke } });
    const { backendAdapter } = await import('../../src/ipclib/BackendAdapter');
    await expect(backendAdapter.getAppVersion()).resolves.toBe('1.2.3');
    await expect(backendAdapter.getAppVersion()).rejects.toThrow('denied');
    await expect(backendAdapter.writeFile('unused.txt', 'test')).rejects.toThrow('legacy desktop operation is not available');
    expect(invoke.mock.calls.map(c => c[0])).toEqual(['get_app_version', 'get_app_version']);
  });

  it('rejects direct retired/unknown commands before calling the native bridge', async () => {
    const invoke = vi.fn().mockRejectedValue(new Error('Unexpected IPC'));
    vi.stubGlobal('window', { __TAURI_INTERNALS__: { invoke } });
    const { backendAdapter } = await import('../../src/ipclib/BackendAdapter');
    for (const command of [
      'mouse_move', 'mouse_click', 'mouse_scroll', 'keyboard_type', 'keyboard_shortcut',
      'capture_screenshot', 'capture_window_screenshot', 'get_env_vars',
      'read_file', 'write_file', 'list_directory', 'kill_process', 'download_file',
      'create_zip', 'extract_zip', 'copy_items', 'batch_delete', 'batch_rename',
      'db_init', 'db_execute', 'query_database', 'execute_command', 'execute_python',
      'execute_node', 'terminal_spawn', 'url_shorten', 'url_expand', 'unrecognized_command',
    ]) {
      await expect(backendAdapter.invoke(command, {})).rejects.toThrow('legacy desktop operation is not available');
    }
    expect(invoke).not.toHaveBeenCalled();
  });

  it('keeps explicit browser preview methods, but rejects unsupported raw commands', async () => {
    vi.doMock('../../src/config/ConfigManager', () => ({ configManager: {getSection: () => ({type: 'mock'})} }));
    const { backendAdapter } = await import('../../src/ipclib/BackendAdapter');
    await expect(backendAdapter.getAppVersion()).resolves.toBe('0.0.0-mock');
    await expect(backendAdapter.invoke('nonexistent')).rejects.toThrow('not available in browser preview');
  });
});
