import { test, expect, Page } from '@playwright/test';
import { MouseTool, KeyboardTool, FindAndClickTool } from '../../src/tools/computer_use/automation';

/** Installs a Tauri mock on the page before the test runs. */
async function mockTauri(page: Page, spy: Record<string, Function>) {
  await page.addInitScript(() => {
    (window as any).__TAURI__ = {
      core: {
        invoke: async (cmd: string, args: any) => {
          const fn = (window as any).__spyMap?.[cmd];
          if (fn) await fn(args);
          return Promise.resolve(undefined);
        },
      },
      event: { listen: () => ({ then: () => {} }) },
    };
    (window as any).__spyMap = {};
  });
}

/** Attach a spy to a specific IPC command. */
async function spyOn(page: Page, cmd: string, fn: Function) {
  await page.evaluate(({ command, fnBody }) => {
    ((window as any).__spyMap ??= {})[command] = fnBody;
  }, { command: cmd, fnBody: fn });
}

test.describe('Cursor Automation Tools', () => {

  test('MouseTool.moveTo dispatches mouse_move IPC', async ({ page }) => {
    await page.goto('http://localhost:3000');
    const calls: any[] = [];
    await mockTauri(page, {});
    await spyOn(page, 'mouse_move', (a: any) => calls.push(a));

    await MouseTool.moveTo(400, 300, 'fast');
    expect(calls).toContainEqual({ x: 400, y: 300 });
  });

  test('MouseTool.moveTo adds human-like delay before IPC when speed=human', async ({ page }) => {
    await page.goto('http://localhost:3000');
    await mockTauri(page, {});
    const start = Date.now();
    await MouseTool.moveTo(0, 0, 'human');
    expect(Date.now() - start).toBeGreaterThanOrEqual(300);
  });

  test('MouseTool.click calls mouse_click with the correct button', async ({ page }) => {
    await page.goto('http://localhost:3000');
    const calls: any[] = [];
    await mockTauri(page, {});
    await spyOn(page, 'mouse_click', (a: any) => calls.push(a));

    await MouseTool.click('right');
    expect(calls).toContainEqual({ button: 'right' });
  });

  test('MouseTool.click respects delayBeforeClick', async ({ page }) => {
    await page.goto('http://localhost:3000');
    await mockTauri(page, {});
    const start = Date.now();
    await MouseTool.click('left', 150);
    expect(Date.now() - start).toBeGreaterThanOrEqual(140);
  });

  test('MouseTool.scroll dispatches mouse_scroll IPC', async ({ page }) => {
    await page.goto('http://localhost:3000');
    const calls: any[] = [];
    await mockTauri(page, {});
    await spyOn(page, 'mouse_scroll', (a: any) => calls.push(a));

    await MouseTool.scroll(3, 'down');
    expect(calls).toContainEqual({ clicks: 3, direction: 'down' });
  });

  test('KeyboardTool.type dispatches keyboard_type IPC (bulk mode)', async ({ page }) => {
    await page.goto('http://localhost:3000');
    const calls: any[] = [];
    await mockTauri(page, {});
    await spyOn(page, 'keyboard_type', (a: any) => calls.push(a));

    await KeyboardTool.type('hello', false);
    expect(calls).toContainEqual({ text: 'hello' });
  });

  test('KeyboardTool.type with humanDelay sends chars one at a time with delays', async ({ page }) => {
    await page.goto('http://localhost:3000');
    const calls: any[] = [];
    await mockTauri(page, {});
    await spyOn(page, 'keyboard_type', (a: any) => calls.push(a));

    const start = Date.now();
    await KeyboardTool.type('ab', true);
    // 2 chars × ~30–80ms delay ≈ at least 60ms
    expect(Date.now() - start).toBeGreaterThanOrEqual(60);
    expect(calls).toEqual([{ text: 'a' }, { text: 'b' }]);
  });

  test('KeyboardTool.sendShortcut dispatches keyboard_shortcut IPC', async ({ page }) => {
    await page.goto('http://localhost:3000');
    const calls: any[] = [];
    await mockTauri(page, {});
    await spyOn(page, 'keyboard_shortcut', (a: any) => calls.push(a));

    await KeyboardTool.sendShortcut('c', ['ctrl']);
    expect(calls).toContainEqual({ key: 'c', modifiers: ['ctrl'] });
  });

  test('FindAndClickTool returns false when no element matches description', async ({ page }) => {
    await page.goto('http://localhost:3000');
    await mockTauri(page, {});
    const result = await FindAndClickTool.execute('fake_base64', 'nonexistent', false);
    expect(result).toBe(false);
  });

  test('FindAndClickTool moves to and clicks the matched element center', async ({ page }) => {
    await page.goto('http://localhost:3000');
    const calls: { cmd: string; args: any }[] = [];
    await mockTauri(page, {});
    await spyOn(page, 'mouse_move', (a: any) => calls.push({ cmd: 'mouse_move', args: a }));
    await spyOn(page, 'mouse_click', (a: any) => calls.push({ cmd: 'mouse_click', args: a }));

    const result = await FindAndClickTool.execute('fake_base64', 'Search', false);
    expect(result).toBe(true);

    const moveCall = calls.find(c => c.cmd === 'mouse_move');
    const clickCall = calls.find(c => c.cmd === 'mouse_click');
    expect(moveCall).toBeDefined();
    expect(clickCall).toBeDefined();
    // Mock OCR element: { type:'button', x:100, y:50, width:80, height:30 }
    // Center = (100+40, 50+15) = (140, 65)
    expect(moveCall!.args).toMatchObject({ x: 140, y: 65 });
    expect(clickCall!.args).toMatchObject({ button: 'left' });
  });
});

test.describe('File Archive Tools (IPC)', () => {

  test('CopyItems dispatches copy_items IPC with validated sources and destination', async ({ page }) => {
    await page.goto('http://localhost:3000');
    const calls: any[] = [];
    await mockTauri(page, {});
    await spyOn(page, 'copy_items', (a: any) => calls.push(a));

    // Import and call the tool directly (it calls archive.copyItems → invoke)
    const { CopyItemsTool } = await import('../../src/tools/filesystem');
    const result = await CopyItemsTool.execute(
      { sources: ['/tmp/test.txt'], destination: '/tmp/dest' },
      { sessionId: 'test', onProgress: () => {} } as any
    );

    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      sources: ['/tmp/test.txt'],
      destination: '/tmp/dest',
    });
  });

  test('CreateZipTool dispatches create_zip IPC with array of sources', async ({ page }) => {
    await page.goto('http://localhost:3000');
    const calls: any[] = [];
    await mockTauri(page, {});
    await spyOn(page, 'create_zip', (a: any) => calls.push(a));

    const { CreateZipTool } = await import('../../src/tools/filesystem');
    await CreateZipTool.execute(
      {
        sourcePaths: ['/tmp/folder1', '/tmp/file.txt'],
        outputPath: '/tmp/backup.zip',
      },
      { sessionId: 'test', onProgress: () => {} } as any
    );

    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      source_paths: ['/tmp/folder1', '/tmp/file.txt'],
      output_path: '/tmp/backup.zip',
    });
  });

  test('ExtractZipTool dispatches extract_zip IPC', async ({ page }) => {
    await page.goto('http://localhost:3000');
    const calls: any[] = [];
    await mockTauri(page, {});
    await spyOn(page, 'extract_zip', (a: any) => calls.push(a));

    const { ExtractZipTool } = await import('../../src/tools/filesystem');
    await ExtractZipTool.execute(
      { zipPath: '/tmp/archive.zip', destination: '/tmp/extracted' },
      { sessionId: 'test', onProgress: () => {} } as any
    );

    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      zip_path: '/tmp/archive.zip',
      destination: '/tmp/extracted',
    });
  });
});