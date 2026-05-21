


import { invoke } from '../../lib/tauri';

class DesktopNotificationService {
  public async requestPermission() {
    if (Notification.permission !== 'granted' && Notification.permission !== 'denied') {
      await Notification.requestPermission();
    }
  }

  public agentTaskComplete(sessionId: string, title: string) {
    if (Notification.permission === 'granted') {
      const notification = new Notification('Manus Task Complete', {
        body: title,
        icon: '/manus-logo.png' // assume exists
      });
      notification.onclick = () => {
        window.focus();
        window.dispatchEvent(new CustomEvent('focus-session', { detail: { sessionId } }));
      };
    }
  }

  public agentNeedsApproval(sessionId: string, action: string) {
    // In Tauri, we'd use @tauri-apps/plugin-notification with actions
    // For now we use standard web notifications or custom UI
    if (Notification.permission === 'granted') {
      const notification = new Notification('Action Required', {
        body: action,
        icon: '/alert-icon.png'
      });
      notification.onclick = () => {
        window.focus();
        window.dispatchEvent(new CustomEvent('focus-session', { detail: { sessionId } }));
      };
    }
    window.dispatchEvent(new CustomEvent('agent-needs-approval', { detail: { sessionId, action } }));
  }

  public agentError(sessionId: string, message: string) {
    if (Notification.permission === 'granted') {
      new Notification('Manus Error', {
        body: message,
        icon: '/error-icon.png'
      });
    }
  }

  public downloadComplete(filename: string) {
    if (Notification.permission === 'granted') {
      new Notification('Download Complete', {
        body: filename,
        icon: '/download-icon.png'
      });
    }
  }
}

export const NotificationService = new DesktopNotificationService();

