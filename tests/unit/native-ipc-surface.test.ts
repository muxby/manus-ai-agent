import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { nativeAppCommands } from '../../src/ipclib/BackendAdapter';

const source = readFileSync(new URL('../../src-tauri/src/main.rs', import.meta.url), 'utf8');
const expected = [
  'capture_native_window_preview', 'native_window_preview_state',
  'review_native_window_control', 'retire_native_window_control',
  'get_system_memory', 'get_app_version', 'open_external_url',
  'workspace_pick_output', 'workspace_revoke_output', 'workspace_create_new_text',
  'agent_start', 'agent_abort', 'is_agent_running', 'emit_agent_event',
  'vault_set', 'vault_has', 'vault_get', 'vault_delete',
];
const retired = [
  'db_init', 'db_execute', 'query_database',
  'read_file', 'write_file', 'list_directory', 'create_zip', 'extract_zip',
  'copy_items', 'get_file_info', 'get_directory_size', 'batch_delete', 'batch_rename',
  'get_running_processes', 'get_disk_usage', 'get_system_uptime', 'get_env_vars',
  'get_system_info', 'kill_process', 'capture_screenshot', 'capture_window_screenshot',
  'download_file', 'mouse_move', 'mouse_click', 'mouse_scroll', 'keyboard_type',
  'keyboard_shortcut', 'read_file_lines', 'file_hash', 'pretty_json', 'validate_json',
  'regex_match', 'generate_password', 'generate_uuid', 'slugify', 'word_count',
  'text_truncate', 'text_hash', 'base64_encode', 'base64_decode', 'text_diff',
  'detect_language', 'html_to_text', 'number_base_convert', 'json_schema_validate',
  'url_parse', 'url_shorten', 'url_expand', 'qr_generate', 'cron_next_fire',
  'timezone_convert', 'color_convert', 'generate_random_int', 'generate_random_float',
];

describe('native IPC surface (source-level; no native device or file calls)', () => {
  it('registers exactly the reviewed native app commands in one handler', () => {
    expect(source.match(/\.invoke_handler\s*\(/g)).toHaveLength(1);
    const handler = source.match(/\.invoke_handler\(tauri::generate_handler!\[([\s\S]*?)\]\)/);
    expect(handler).not.toBeNull();
    const entries = handler![1].split(',').map(value => value.trim()).filter(Boolean);
    expect(entries.every(entry => /^[A-Za-z_][A-Za-z0-9_]*(?:::[A-Za-z_][A-Za-z0-9_]*)*$/.test(entry))).toBe(true);
    const rustNames = entries.map(entry => entry.split('::').at(-1));
    expect(rustNames).toEqual(expected);
    expect(nativeAppCommands).toEqual(expected);
  });

  it('declares the identical build manifest and permits only the local main WebView', () => {
    const build = readFileSync(new URL('../../src-tauri/build.rs', import.meta.url), 'utf8');
    expect(build).toContain('.app_manifest(tauri_build::AppManifest::new().commands(APP_COMMANDS))');
    expect(build).toContain('tauri_build::try_build(');
    const declared = build.match(/const APP_COMMANDS: &\[&str\] = &\[([\s\S]*?)\];/);
    expect(declared).not.toBeNull();
    const commands = [...declared![1].matchAll(/"([a-z_]+)"/g)].map(match => match[1]);
    expect(commands).toEqual(expected);
    const capability = JSON.parse(readFileSync(new URL('../../src-tauri/capabilities/default.json', import.meta.url), 'utf8'));
    expect(capability.identifier).toBe('default');
    expect(capability.local).toBe(true);
    expect(capability.webviews).toEqual(['main']);
    expect(capability).not.toHaveProperty('windows');
    expect(capability).not.toHaveProperty('remote');
    expect(capability.permissions).toEqual([
      'core:app:allow-version',
      'core:event:allow-listen',
      'core:event:allow-unlisten',
      ...expected.map(name => 'allow-' + name.replaceAll('_', '-')),
    ]);
    const config = JSON.parse(readFileSync(new URL('../../src-tauri/tauri.conf.json', import.meta.url), 'utf8'));
    expect(config.app.security.capabilities).toEqual(['default']);
    expect(config.app.windows.map((window: { label: string }) => window.label)).toEqual(['main']);
  });

  it('declares the reviewed stable security pins and preserves the GTK3/RFD and Enigo stack', () => {
    const cargo = readFileSync(new URL('../../src-tauri/Cargo.toml', import.meta.url), 'utf8');
    expect(cargo).toContain('tauri = { version = "=2.12.6", features = [] }');
    expect(cargo).toContain('tauri-build = { version = "=2.7.5", features = [] }');
    expect(cargo).toContain('rfd = { version = "=0.15.4", default-features = false, features = ["gtk3"] }');
    expect(cargo).toContain('enigo = "0.3"');
    const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
    expect(pkg.devDependencies['@tauri-apps/api']).toBe('2.12.5');
    expect(pkg.devDependencies['@tauri-apps/cli']).toBe('2.12.6');
  });

  it('does not leave command wrappers on the retained legacy implementations', () => {
    for (const name of retired) {
      // Retain the source as internal implementation only; do not re-enable IPC.
      expect(source).toMatch(new RegExp('(?:async )?fn ' + name + '\\('));
      expect(source).not.toMatch(new RegExp('#\\[tauri::command(?:[^\\]]*)\\]\\s*(?:async )?fn ' + name + '\\('));
    }
  });
});
