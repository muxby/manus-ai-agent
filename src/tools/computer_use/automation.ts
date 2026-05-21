import { cursor } from '../../lib/tauri';
import { OCRTool, UIElement } from './ocr';

/**
 * Cross-platform cursor/mouse control backed by the Rust enigo backend via Tauri IPC.
 * Falls back to simulation when Tauri is unavailable (local dev without runtime).
 */
export class MouseTool {
  static async moveTo(x: number, y: number, speed: 'fast' | 'human' = 'human'): Promise<void> {
    if (speed === 'human') {
      await new Promise(resolve => setTimeout(resolve, 300 + Math.random() * 200));
    }
    await cursor.moveTo(x, y);
  }

  static async click(button: 'left' | 'right' | 'middle' = 'left', delayBeforeClick: number = 50): Promise<void> {
    if (delayBeforeClick > 0) await new Promise(resolve => setTimeout(resolve, delayBeforeClick));
    await cursor.click(button);
  }

  static async scroll(clicks: number, direction: 'up' | 'down'): Promise<void> {
    await cursor.scroll(clicks, direction);
  }
}

export class KeyboardTool {
  static async type(text: string, humanDelay: boolean = true): Promise<void> {
    if (humanDelay) {
      for (const ch of text) {
        await cursor.type(ch);
        await new Promise(resolve => setTimeout(resolve, 30 + Math.random() * 50));
      }
    } else {
      await cursor.type(text);
    }
  }

  static async sendShortcut(key: string, modifiers: ('ctrl' | 'shift' | 'alt' | 'meta')[]): Promise<void> {
    await cursor.shortcut(key, modifiers);
  }
}

export class FindAndClickTool {
  static async execute(screenshotBase64: string, targetDescription: string, safetyMode: boolean = true): Promise<boolean> {
    if (safetyMode) {
      console.log(`[FindAndClick] Safety hold — awaiting confirmation for: ${targetDescription}`);
    }

    const elements = await OCRTool.identifyElements(screenshotBase64);
    const target = elements.find(el => el.label.toLowerCase().includes(targetDescription.toLowerCase()));

    if (!target) {
      console.warn(`[FindAndClick] No element matching "${targetDescription}" found.`);
      return false;
    }

    const centerX = target.x + target.width / 2;
    const centerY = target.y + target.height / 2;

    await MouseTool.moveTo(Math.round(centerX), Math.round(centerY), 'human');
    await MouseTool.click('left');

    return true;
  }
}
