
import { useState, useCallback } from 'react';
import { Notification, NotificationType } from '../components/layout/NotificationCenter';

let nextId = 1;

export function useNotifications() {
  const [notifications, setNotifications] = useState<Notification[]>([]);

  const addNotification = useCallback(({
    type,
    title,
    message,
    action,
  }: {
    type: NotificationType;
    title: string;
    message: string;
    action?: { label: string; onClick: () => void };
  }) => {
    const notification: Notification = {
      id: `notification_${nextId++}`,
      type,
      title,
      message,
      timestamp: Date.now(),
      read: false,
      action,
    };

    setNotifications(prev => [notification, ...prev]);

    // Auto-dismiss after 5 seconds for non-error notifications
    if (type !== 'error') {
      setTimeout(() => {
        dismissNotification(notification.id);
      }, 5000);
    }

    return notification.id;
  }, []);

  const dismissNotification = useCallback((id: string) => {
    setNotifications(prev => prev.filter(n => n.id !== id));
  }, []);

  const dismissAll = useCallback(() => {
    setNotifications([]);
  }, []);

  const markRead = useCallback((id: string) => {
    setNotifications(prev => prev.map(n =>
      n.id === id ? { ...n, read: true } : n
    ));
  }, []);

  const markAllRead = useCallback(() => {
    setNotifications(prev => prev.map(n => ({ ...n, read: true })));
  }, []);

  return {
    notifications,
    addNotification,
    dismissNotification,
    dismissAll,
    markRead,
    markAllRead,
    unreadCount: notifications.filter(n => !n.read).length,
  };
}

export default useNotifications;
