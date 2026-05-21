


import { invoke, listen } from '../../lib/tauri';

export type TrayState = 'idle' | 'working' | 'error';

class TrayManagerService {
  private currentState: TrayState = 'idle';

  constructor() {
    this.init();
  }

  private async init() {
    // In a real Tauri app, this would register context menus via src-tauri/src/tray.rs
    // For this mock, we just track the state
    listen('tray_menu_action', (e: any) => {
      const action = e.payload;
      if (action === 'open_manus') {
        // focus window
      } else if (action === 'new_session') {
        window.dispatchEvent(new CustomEvent('tray-new-session'));
      }
    });
  }

  public async setState(state: TrayState) {
    if (this.currentState === state) return;
    this.currentState = state;

    // Tauri specific call to update tray icon
    // Using mock invoke
    await invoke('tray_set_icon', { state });
  }
}

export const TrayManager = new TrayManagerService();

