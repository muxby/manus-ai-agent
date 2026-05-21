


import { invoke } from '../../lib/tauri';

class ClipboardMonitorService {
  private history: string[] = [];
  private lastCaptured: string = '';
  private timer: number | null = null;
  private onHistoryUpdate: ((history: string[]) => void)[] = [];

  constructor() {
    this.startPolling();
  }

  // Poll clipboard every 1000ms
  private startPolling() {
    if (this.timer) clearInterval(this.timer);
    this.timer = window.setInterval(async () => {
      try {
        const text = await navigator.clipboard.readText();
        if (text && text !== this.lastCaptured && !this.history.includes(text)) {
          this.lastCaptured = text;
          this.history.unshift(text);
          if (this.history.length > 20) {
            this.history.pop();
          }
          this.notifyListeners();

          // Optional toast notification handled via context/UI
          window.dispatchEvent(new CustomEvent('clipboard-captured', { detail: { text } }));
        }
      } catch (e) {
        // Ignore clipboard read errors (e.g. denied permission)
      }
    }, 1000);
  }

  public getHistory(): string[] {
    return this.history;
  }

  public subscribe(callback: (history: string[]) => void): () => void {
    this.onHistoryUpdate.push(callback);
    return () => {
      this.onHistoryUpdate = this.onHistoryUpdate.filter(cb => cb !== callback);
    };
  }

  private notifyListeners() {
    this.onHistoryUpdate.forEach(cb => cb(this.history));
  }

  public stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}

export const ClipboardMonitor = new ClipboardMonitorService();

