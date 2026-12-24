import { beforeEach, describe, expect, it, vi } from 'vitest';

// A complete stub of the cursor import. Never load the host bridge or emit
// real mouse, keyboard, shortcuts or filesystem requests in this suite.
const cursor = vi.hoisted(() => ({
  moveTo: vi.fn(), click: vi.fn(), rightClick: vi.fn(), doubleClick: vi.fn(),
  dragTo: vi.fn(), scroll: vi.fn(), type: vi.fn(), shortcut: vi.fn(),
}));
vi.mock('../../src/lib/tauri', () => ({ cursor }));
import { FindAndClickTool } from '../../src/tools/computer_use/automation';
import { OCRTool } from '../../src/tools/computer_use/ocr';

describe('legacy screen-driven action unavailable boundary (not native input acceptance)', () => {
  beforeEach(() => vi.clearAllMocks());
  function expectNoInput() {
    for (const method of Object.values(cursor)) expect(method).not.toHaveBeenCalled();
  }
  it('legacy OCR rejects instead of inventing a screen element', async () => {
    await expect(OCRTool.identifyElements('synthetic-screen-token')).rejects.toThrow('Screen recognition is not available.');
    expectNoInput();
  });
  it.each([undefined, true, false])('does not use the cursor bridge even if a legacy caller passes safetyMode=%s', async safetyMode => {
    const detection = vi.spyOn(OCRTool,'identifyElements').mockResolvedValue([
      {type:'button',x:100,y:50,width:80,height:30,label:'Synthetic fixture only'},
    ]);
    try {
      await expect(FindAndClickTool.execute('synthetic-screen-token','Synthetic fixture only',safetyMode)).resolves.toBe(false);
      expect(detection).not.toHaveBeenCalled();
      expectNoInput();
    } finally { detection.mockRestore(); }
  });
});
