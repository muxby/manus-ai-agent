import { test, expect } from '@playwright/test';
import { MouseTool, KeyboardTool, FindAndClickTool } from '../../src/tools/computer_use/automation';
import { OCRTool } from '../../src/tools/computer_use/ocr';
import { archive, cursor } from '../../src/lib/tauri';

function patchMethod<T extends Record<string, any>, K extends keyof T>(
  target: T,
  key: K,
  implementation: T[K]
) {
  const original = target[key];
  target[key] = implementation;
  return () => {
    target[key] = original;
  };
}

test.describe('Cursor Automation Tools', () => {
  test('MouseTool.moveTo dispatches cursor move', async () => {
    const calls: any[] = [];
    const restore = patchMethod(cursor, 'moveTo', (async (x: number, y: number) => {
      calls.push({ x, y });
    }) as typeof cursor.moveTo);

    try {
      await MouseTool.moveTo(400, 300, 'fast');
      expect(calls).toContainEqual({ x: 400, y: 300 });
    } finally {
      restore();
    }
  });

  test('MouseTool.moveTo adds human-like delay before moving', async () => {
    const restore = patchMethod(cursor, 'moveTo', (async () => {}) as typeof cursor.moveTo);
    const start = Date.now();

    try {
      await MouseTool.moveTo(0, 0, 'human');
      expect(Date.now() - start).toBeGreaterThanOrEqual(300);
    } finally {
      restore();
    }
  });

  test('MouseTool.click calls cursor click with the correct button', async () => {
    const calls: any[] = [];
    const restore = patchMethod(cursor, 'click', (async (button?: string) => {
      calls.push({ button });
    }) as typeof cursor.click);

    try {
      await MouseTool.click('right', 0);
      expect(calls).toContainEqual({ button: 'right' });
    } finally {
      restore();
    }
  });

  test('MouseTool.click respects delayBeforeClick', async () => {
    const restore = patchMethod(cursor, 'click', (async () => {}) as typeof cursor.click);
    const start = Date.now();

    try {
      await MouseTool.click('left', 150);
      expect(Date.now() - start).toBeGreaterThanOrEqual(140);
    } finally {
      restore();
    }
  });

  test('MouseTool.scroll dispatches cursor scroll', async () => {
    const calls: any[] = [];
    const restore = patchMethod(cursor, 'scroll', (async (clicks: number, direction: string) => {
      calls.push({ clicks, direction });
    }) as typeof cursor.scroll);

    try {
      await MouseTool.scroll(3, 'down');
      expect(calls).toContainEqual({ clicks: 3, direction: 'down' });
    } finally {
      restore();
    }
  });

  test('KeyboardTool.type dispatches bulk typing', async () => {
    const calls: any[] = [];
    const restore = patchMethod(cursor, 'type', (async (text: string) => {
      calls.push({ text });
    }) as typeof cursor.type);

    try {
      await KeyboardTool.type('hello', false);
      expect(calls).toContainEqual({ text: 'hello' });
    } finally {
      restore();
    }
  });

  test('KeyboardTool.type with humanDelay sends chars one at a time', async () => {
    const calls: any[] = [];
    const restore = patchMethod(cursor, 'type', (async (text: string) => {
      calls.push({ text });
    }) as typeof cursor.type);
    const start = Date.now();

    try {
      await KeyboardTool.type('ab', true);
      expect(Date.now() - start).toBeGreaterThanOrEqual(60);
      expect(calls).toEqual([{ text: 'a' }, { text: 'b' }]);
    } finally {
      restore();
    }
  });

  test('KeyboardTool.sendShortcut dispatches cursor shortcut', async () => {
    const calls: any[] = [];
    const restore = patchMethod(cursor, 'shortcut', (async (key: string, modifiers?: string[]) => {
      calls.push({ key, modifiers });
    }) as typeof cursor.shortcut);

    try {
      await KeyboardTool.sendShortcut('c', ['ctrl']);
      expect(calls).toContainEqual({ key: 'c', modifiers: ['ctrl'] });
    } finally {
      restore();
    }
  });

  test('OCRTool reports unavailable rather than returning sample detections', async () => {
    await expect(OCRTool.identifyElements('sample-image')).rejects.toThrow('Screen recognition is not available.');
  });

  for (const safetyMode of [undefined, true, false]) {
    test(`FindAndClickTool emits no cursor input (safetyMode: ${safetyMode})`, async () => {
      const calls: string[] = [];
      const restoreMove = patchMethod(cursor, 'moveTo', async () => {
        calls.push('moveTo');
      });
      const restoreClick = patchMethod(cursor, 'click', async () => {
        calls.push('click');
      });
      // Simulated detections must not reach the input layer even if returned by OCR.
      const restoreOcr = patchMethod(OCRTool, 'identifyElements', async () => [
        { type: 'button', x: 100, y: 50, width: 80, height: 30, label: 'Search' },
      ]);

      try {
        await expect(FindAndClickTool.execute('sample-image', 'Search', safetyMode)).resolves.toBe(false);
        expect(calls).toEqual([]);
      } finally {
        restoreOcr();
        restoreClick();
        restoreMove();
      }
    });
  }
});

test.describe('File Archive Tools', () => {
  test('CopyItems dispatches archive copy with validated sources and destination', async () => {
    const calls: any[] = [];
    const restore = patchMethod(archive, 'copyItems', (async (sources: string[], destination: string) => {
      calls.push({ sources, destination });
      return 'copied';
    }) as typeof archive.copyItems);

    try {
      const { CopyItemsTool } = await import('../../src/tools/filesystem');
      const result = await CopyItemsTool.execute(
        { sources: ['/tmp/test.txt'], destination: '/tmp/dest' },
        { sessionId: 'test', onProgress: () => {} } as any
      );

      expect(result.success).toBe(true);
      expect(calls).toContainEqual({ sources: ['/tmp/test.txt'], destination: '/tmp/dest' });
    } finally {
      restore();
    }
  });

  test('CreateZipTool dispatches archive create with array of sources', async () => {
    const calls: any[] = [];
    const restore = patchMethod(archive, 'createZip', (async (sources: string[], output: string) => {
      calls.push({ sources, output });
      return 'created';
    }) as typeof archive.createZip);

    try {
      const { CreateZipTool } = await import('../../src/tools/filesystem');
      const result = await CreateZipTool.execute(
        { sourcePaths: ['/tmp/folder1', '/tmp/file.txt'], outputPath: '/tmp/backup.zip' },
        { sessionId: 'test', onProgress: () => {} } as any
      );

      expect(result.success).toBe(true);
      expect(calls).toContainEqual({
        sources: ['/tmp/folder1', '/tmp/file.txt'],
        output: '/tmp/backup.zip',
      });
    } finally {
      restore();
    }
  });

  test('ExtractZipTool dispatches archive extract', async () => {
    const calls: any[] = [];
    const restore = patchMethod(archive, 'extractZip', (async (zipPath: string, destination: string) => {
      calls.push({ zipPath, destination });
      return 'extracted';
    }) as typeof archive.extractZip);

    try {
      const { ExtractZipTool } = await import('../../src/tools/filesystem');
      const result = await ExtractZipTool.execute(
        { zipPath: '/tmp/archive.zip', destination: '/tmp/extracted' },
        { sessionId: 'test', onProgress: () => {} } as any
      );

      expect(result.success).toBe(true);
      expect(calls).toContainEqual({ zipPath: '/tmp/archive.zip', destination: '/tmp/extracted' });
    } finally {
      restore();
    }
  });
});
