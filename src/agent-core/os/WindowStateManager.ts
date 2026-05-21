


import { invoke } from '../../lib/tauri';

export interface WindowState {
  width: number;
  height: number;
  x: number;
  y: number;
  isMaximized: boolean;
  [key: string]: unknown;
}

class WindowStateManagerService {
  private saveTimeout: number | null = null;

  constructor() {
    this.init();
  }

  private init() {
    // Listen for resize and move events to save state
    window.addEventListener('resize', this.debounceSave);
  }

  private debounceSave = () => {
    if (this.saveTimeout) clearTimeout(this.saveTimeout);
    this.saveTimeout = window.setTimeout(async () => {
      const state: WindowState = {
        width: window.innerWidth,
        height: window.innerHeight,
        x: window.screenX,
        y: window.screenY,
        isMaximized: false // mock value
      };
      localStorage.setItem('manus-window-state', JSON.stringify(state));
    }, 500);
  };

  public restoreState() {
    try {
      const stored = localStorage.getItem('manus-window-state');
      if (stored) {
        const state: WindowState = JSON.parse(stored);
        // In Tauri, we'd call window.setSize and window.setPosition here
        console.log('Restoring window state:', state);
        invoke('window_set_state', state);
      }
    } catch (e) {
      console.warn('Failed to restore window state', e);
    }
  }

  public async openNewWindow() {
    // Open a new isolated window instance
    await invoke('window_open_new');
    window.open(window.location.href, '_blank', 'noopener,noreferrer');
  }
}

export const WindowStateManager = new WindowStateManagerService();

