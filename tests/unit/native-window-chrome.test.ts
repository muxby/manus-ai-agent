import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

test('the main desktop window leaves caption controls and resizing to the OS', () => {
  const config = JSON.parse(readFileSync(new URL('../../src-tauri/tauri.conf.json', import.meta.url), 'utf8'));
  expect(config.app.windows.find((window: { label: string }) => window.label === 'main')).toMatchObject({
    decorations: true, resizable: true, minimizable: true, maximizable: true, closable: true,
  });
  const capability = JSON.parse(readFileSync(new URL('../../src-tauri/capabilities/default.json', import.meta.url), 'utf8'));
  expect(capability.permissions).toEqual(['core:default']);
});
