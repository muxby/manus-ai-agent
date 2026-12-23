
import React, { useEffect } from 'react';
import { Titlebar } from './Titlebar';
import { DesktopResizeHandles } from './DesktopResizeHandles';
import { UpdateNotification } from './UpdateNotification';
import { PermissionPromptOverlay } from './PermissionPromptOverlay';
import { CommandPalette } from './CommandPalette';
import { NotificationCenter } from './NotificationCenter';
import { ThemeToggle } from '../ui/ThemeToggle';
import { ApprovalCenter } from '../agent/ApprovalCenter';
import { Settings } from 'lucide-react';
import { useNotifications } from '../../hooks/useNotifications';
import { useAgentRunner } from '../../hooks/useAgentRunner';
import { ensureDesktopWindowBehavior } from '../../lib/desktopWindow';
import { useAgentStore } from '../../store/useAgentStore';

interface RootLayoutProps {
  children?: React.ReactNode;
}

export const RootLayout: React.FC<RootLayoutProps> = ({ children }) => {
  const notifications = useNotifications();
  const { setView } = useAgentStore();
  const { canStopForPermission, stopForPermission } = useAgentRunner();

  useEffect(() => {
    ensureDesktopWindowBehavior().catch(() => {});
  }, []);

  const openSettings = () => {
    try {
      window.localStorage.setItem('manus-settings-category', 'setup');
    } catch {
      // ignore storage failures
    }
    setView('settings');
  };

  return (
    <div className="h-screen w-screen flex flex-col bg-bg-primary text-text-primary font-sans overflow-hidden">
      <DesktopResizeHandles />

      {/* Update notification bar (top, before titlebar) */}
      <UpdateNotification />

      {/*
        Titlebar doubles as the app header: it owns the global controls so they
        sit in dedicated chrome instead of floating over the workspace.
      */}
      <Titlebar
        actions={
          <>
            <ApprovalCenter />
            <NotificationCenter
              notifications={notifications.notifications}
              onDismiss={notifications.dismissNotification}
              onDismissAll={notifications.dismissAll}
              onMarkRead={notifications.markRead}
              onMarkAllRead={notifications.markAllRead}
            />
            <ThemeToggle size="sm" />
            <button
              onClick={openSettings}
              className="flex h-8 w-8 items-center justify-center rounded-md text-text-tertiary transition-colors hover:bg-hover-overlay hover:text-text-primary"
              aria-label="Application settings"
              title="Application settings"
              type="button"
            >
              <Settings size={16} />
            </button>
          </>
        }
      />

      {/* Main content area */}
      <div className="flex-1 flex min-h-0 overflow-hidden relative">
        {children}
        <CommandPalette />
      </div>
      <PermissionPromptOverlay canStopTask={canStopForPermission} onStopTask={stopForPermission} />
    </div>
  );
};
