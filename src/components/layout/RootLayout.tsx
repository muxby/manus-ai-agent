
import React from 'react';
import { AppHeader } from './AppHeader';
import { PermissionPromptOverlay } from './PermissionPromptOverlay';
import { CommandPalette } from './CommandPalette';
import { NotificationCenter } from './NotificationCenter';
import { ThemeToggle } from '../ui/ThemeToggle';
import { ApprovalCenter } from '../agent/ApprovalCenter';
import { Settings } from 'lucide-react';
import { useNotifications } from '../../hooks/useNotifications';
import { useAgentRunner } from '../../hooks/useAgentRunner';
import { useAgentStore } from '../../store/useAgentStore';
import { canStopTextWorkflow, stopTextWorkflow } from '../workflows/textWorkflow';

interface RootLayoutProps {
  children?: React.ReactNode;
}

export const RootLayout: React.FC<RootLayoutProps> = ({ children }) => {
  const notifications = useNotifications();
  const { setView } = useAgentStore();
  const { canStopForPermission, stopForPermission } = useAgentRunner();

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
      {/*
        The operating system owns the real window chrome. This header only
        contains app controls and cannot replace the native caption buttons.
      */}
      <AppHeader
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
      <PermissionPromptOverlay
        canStopTask={signal => canStopTextWorkflow(signal) || canStopForPermission(signal)}
        onStopTask={signal => { if (!stopTextWorkflow(signal)) stopForPermission(signal); }}
        stopLabel={signal => canStopTextWorkflow(signal) ? 'Stop workflow' : 'Stop task'}
      />
    </div>
  );
};
