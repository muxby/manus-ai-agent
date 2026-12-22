import { cursor } from '../../lib/tauri';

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
  static async execute(
    _screenshotBase64: string,
    _targetDescription: string,
    _safetyMode: boolean = true,
  ): Promise<boolean> {
    // Disable screen-driven clicks until real detections and user approval exist.
    // Keep the previous arguments for callers, but don't let the old flag bypass this.
    return false;
  }
}
