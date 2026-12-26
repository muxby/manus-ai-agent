import {pickWorkspaceFolder} from './workspace-folder-picker';
import { expect, test, type Page } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const url = process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';

async function start(page: Page) {
  const posts: string[] = [];
  page.on('request', request => { if (request.method() === 'POST') posts.push(request.url()); });
  await page.route('**/*', route => new URL(route.request().url()).origin === new URL(url).origin ? route.continue() : route.abort());
  await page.goto(url);
  await page.getByRole('button', { name: /skip setup/i }).click();
  return posts;
}

test('tool catalog mirrors registered defaults and tracks read-only workspace selection', async ({ page }, info) => {
  const folder = info.outputPath('catalog-workspace');
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, 'note.txt'), 'Synthetic catalog fixture. No task will read it.');

  const posts = await start(page);
  await page.getByRole('button', { name: 'Tools', exact: true }).click();
  const list = page.getByRole('list', { name: 'Default agent tools', exact: true });
  await expect(list).toBeVisible();
  const registered = await page.evaluate(async () => {
    const module = '/src/tools/registry.ts';
    const { globalRegistry } = await import(module);
    return globalRegistry.getAll().map((tool: { name: string }) => tool.name).sort();
  });
  expect((await list.locator('code').allTextContents()).sort()).toEqual(registered);
  await expect(list.getByText('Utility.wordCount', { exact: true })).toBeVisible();
  await expect(list.getByText('Utility.slugify', { exact: true })).toBeVisible();
  await expect(list.getByText('Local Ollama required', { exact: true })).toBeVisible();
  await expect(list.getByText('Choose a workspace folder', { exact: true })).toHaveCount(2);
  await expect(list.getByText(/Browser\.search|Python\.execute|FileSystem\.read|CaptureScreenshot/)).toHaveCount(0);
  await expect(list.getByRole('button')).toHaveCount(0);

  await pickWorkspaceFolder(page,folder);
  await expect(list.getByText('Workspace selected', { exact: true })).toHaveCount(2);
  await expect(list.getByText(/Approval is scoped to the file/)).toBeVisible();
  await page.getByRole('button', { name: 'Disconnect folder', exact: true }).click();
  await expect(list.getByText('Choose a workspace folder', { exact: true })).toHaveCount(2);

  await page.getByRole('button', { name: 'Logs', exact: true }).click();
  await expect(page.getByText('No activity recorded for this session.')).toBeVisible();
  await expect(page.getByText('Initializing browser engine...')).toHaveCount(0);
  await page.evaluate(async () => {
    const agentModule = '/src/store/useAgentStore.ts';
    const transcriptModule = '/src/store/useTranscriptStore.ts';
    const { useAgentStore } = await import(agentModule);
    const { useTranscriptStore } = await import(transcriptModule);
    const active = useAgentStore.getState().currentSessionId;
    const record = useTranscriptStore.getState().addEvent;
    record(active, {
      id: 'catalog-log-one', sessionId: active, type: 'tool_result', label: 'Result: Utility.wordCount',
      detail: 'synthetic private tool output', timestamp: Date.now(), success: true,
    });
    record('different-session', {
      id: 'catalog-log-other-session', sessionId: 'different-session', type: 'tool_result',
      label: 'Result: Utility.slugify', detail: 'synthetic other session', timestamp: Date.now(), success: true,
    });
  });
  const logs = page.getByRole('list', { name: 'Recorded session activity', exact: true });
  await expect(logs.getByText('Result: Utility.wordCount', { exact: true })).toBeVisible();
  await expect(logs.getByText('Succeeded', { exact: true })).toBeVisible();
  await expect(logs.getByText(/slugify|synthetic private tool output/)).toHaveCount(0);

  await page.getByRole('button', { name: 'Artifacts', exact: true }).click();
  await expect(page.getByText(/don’t publish downloadable artifacts/)).toBeVisible();
  await expect(page.getByText(/nvidia_data|analysis.py|summary_v1.pdf/)).toHaveCount(0);
  expect(posts).toEqual([]);
});

test('Tool Permissions lists real revocable grants and no fake controls', async ({ page }) => {
  const posts = await start(page);
  await page.evaluate(async () => {
    const settingsModule = '/src/store/useSettingsStore.ts';
    const permissionsModule = '/src/agent-core/security/permissions.ts';
    const { useSettingsStore } = await import(settingsModule);
    const { permissionManager } = await import(permissionsModule);
    useSettingsStore.getState().setModelConfig({ provider: 'ollama', model: 'local:qa' });
    permissionManager.addPermission({
      id: 'catalog-utility-grant', tool_category: 'system:access',
      scope: 'always', granted: true, granted_at: Date.now(),
    });
  });

  await page.getByRole('button', { name: 'Application settings', exact: true }).click();
  await page.getByRole('button', { name: 'Tool Permissions', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Tool approvals', exact: true })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Default agent tools', exact: true })
    .getByText('Task-scoped attachment', { exact: true })).toBeVisible();
  await expect(page.getByText(/each read needs one-time approval/)).toBeVisible();
  const grants = page.getByRole('list', { name: 'Remembered tool approvals' });
  await expect(grants.getByText('Local utilities', { exact: true })).toBeVisible();
  await grants.getByRole('button', { name: 'Revoke Local utilities approval 1' }).click();
  await expect(page.getByText('No remembered tool approvals.')).toBeVisible();
  await expect(page.getByRole('button', { name: /Add Domain|Add Root|Run Tool/i })).toHaveCount(0);
  await expect(page.getByText(/secure file system jail/i)).toHaveCount(0);
  expect(posts).toEqual([]);
});
