import { expect, test } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

test('selecting a real folder is visible, revocable, and not persisted across reload', async ({ page }, info) => {
  const fixture = info.outputPath('workspace-sample');
  await mkdir(join(fixture, 'notes'), { recursive: true });
  await writeFile(join(fixture, 'notes', 'brief.txt'), 'A short, synthetic note.');
  const base = process.env.MANUS_TEST_BASE_URL || 'http://localhost:3000';
  const origin = new URL(base).origin;
  await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await page.goto(base);
  await page.getByRole('button', { name: /skip setup/i }).click();
  const choose = page.getByLabel('Select workspace folder');
  const disconnect = page.getByRole('button', { name: 'Disconnect folder' });
  await choose.setInputFiles(fixture);
  await expect(page.getByText(/workspace-sample · 1 eligible text file/)).toBeVisible();
  await disconnect.click();
  await expect(disconnect).toHaveCount(0);
  await choose.setInputFiles(fixture);
  await expect(disconnect).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Choose workspace folder' })).toBeVisible();
  await expect(disconnect).toHaveCount(0);
});
