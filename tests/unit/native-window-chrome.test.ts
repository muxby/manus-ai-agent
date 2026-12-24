import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

test('the main desktop window leaves caption controls and resizing to the OS', () => {
  const config = JSON.parse(readFileSync(new URL('../../src-tauri/tauri.conf.json', import.meta.url), 'utf8'));
  expect(config.app.windows.find((window: { label: string }) => window.label === 'main')).toMatchObject({
    decorations: true, resizable: true, minimizable: true, maximizable: true, closable: true,
  });
  const capability = JSON.parse(readFileSync(new URL('../../src-tauri/capabilities/default.json', import.meta.url), 'utf8'));
  // Caption controls are provided by the OS, not a renderer window grant.
  expect(capability.permissions.filter((permission: string) => permission.startsWith('core:'))).toEqual([
    'core:app:allow-version', 'core:event:allow-listen', 'core:event:allow-unlisten',
  ]);
  expect(capability.permissions.some((permission: string) => permission.startsWith('core:window:'))).toBe(false);
});
