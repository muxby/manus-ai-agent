
import React from 'react';
import { Titlebar } from './Titlebar';
import { UpdateNotification } from './UpdateNotification';
import { PermissionPromptOverlay } from './PermissionPromptOverlay';
import { CommandPalette } from './CommandPalette';
import { NotificationCenter } from './NotificationCenter';
import { ThemeToggle } from '../ui/ThemeToggle';
import { useNotifications } from '../../hooks/useNotifications';
import { Activity, BookOpen, LayoutTemplate, Zap } from 'lucide-react';

interface RootLayoutProps {
  children?: React.ReactNode;
}

export const RootLayout: React.FC<RootLayoutProps> = ({ children }) => {
  const notifications = useNotifications();

  return (
    <div className="h-screen w-screen flex flex-col bg-bg-primary text-text-primary font-sans select-none overflow-hidden">
      {/* Update notification bar (top, before titlebar) */}
      <UpdateNotification />

      {/* Custom Titlebar for frameless window */}
      <Titlebar />

      {/* Main content area */}
      <div className="flex-1 flex min-h-0 overflow-hidden relative">
        {children}
        <CommandPalette />
      </div>

      {/* Global UI Elements */}
      <div className="absolute bottom-4 right-4 flex flex-col gap-2 z-50">
        <div className="flex items-center gap-2">
          <NotificationCenter
            notifications={notifications.notifications}
            onDismiss={notifications.dismissNotification}
            onDismissAll={notifications.dismissAll}
            onMarkRead={notifications.markRead}
            onMarkAllRead={notifications.markAllRead}
          />
          <ThemeToggle size="sm" />
        </div>
      </div>
    </div>
  );
};
