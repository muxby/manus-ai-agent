import { useSyncExternalStore } from 'react';
import { NotificationService, type InAppNotification } from '../agent-core/os/NotificationService';

const noServerNotices:readonly InAppNotification[]=Object.freeze([]);
export function useNotifications() {
  const notifications=useSyncExternalStore(NotificationService.subscribe,NotificationService.getSnapshot,()=>noServerNotices);
  return {
    notifications,
    dismissNotification:NotificationService.dismiss,
    dismissAll:NotificationService.dismissAll,
    markRead:NotificationService.markRead,
    markAllRead:NotificationService.markAllRead,
    unreadCount:notifications.filter(row=>!row.read).length,
  };
}
export default useNotifications;
