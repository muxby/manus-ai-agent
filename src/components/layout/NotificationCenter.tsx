
import React, { useState } from 'react';
import { Popover, PopoverTrigger, PopoverContent } from '../ui/popover';
import { motion, AnimatePresence } from 'motion/react';
import { Bell, X, Check, Info, AlertTriangle, CheckCircle, Clock, Trash2 } from 'lucide-react';

import { MAX_IN_APP_NOTICES, type InAppNotification, type NotificationType } from '../../agent-core/os/NotificationService';

interface NotificationCenterProps {
  notifications: readonly InAppNotification[];
  onDismiss: (id: string) => void;
  onDismissAll: () => void;
  onMarkRead: (id: string) => void;
  onMarkAllRead: () => void;
}

const NOTIFICATION_ICONS: Record<NotificationType, typeof Info> = {
  info: Info,
  success: CheckCircle,
  warning: AlertTriangle,
  error: AlertTriangle,
};

const NOTIFICATION_COLORS: Record<NotificationType, string> = {
  info: 'text-blue-400 bg-blue-400/10 border-blue-400/20',
  success: 'text-emerald-400 bg-emerald-400/10 border-emerald-400/20',
  warning: 'text-amber-400 bg-amber-400/10 border-amber-400/20',
  error: 'text-red-400 bg-red-400/10 border-red-400/20',
};

export const NotificationCenter: React.FC<NotificationCenterProps> = ({
  notifications,
  onDismiss,
  onDismissAll,
  onMarkRead,
  onMarkAllRead,
}) => {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const unreadCount = notifications.filter(n => !n.read).length;

  const filtered = filter === 'unread' ? notifications.filter(n => !n.read) : notifications;

  return (
    <Popover open={open} onOpenChange={setOpen} modal={false}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label="Notifications"
          title="Notifications"
          className="relative p-2 rounded-xl text-text-tertiary hover:text-text-secondary hover:bg-hover-overlay transition-all"
        >
          <Bell size={16} />
          {unreadCount > 0 && (
            <motion.span
              initial={{ scale: 0 }}
              animate={{ scale: 1 }}
              className="absolute -top-0.5 -right-0.5 w-4 h-4 bg-accent-purple rounded-full text-[9px] font-bold text-white flex items-center justify-center"
            >
              {unreadCount}
            </motion.span>
          )}
        </button>
      </PopoverTrigger>

      <PopoverContent align="end" sideOffset={8} collisionPadding={8} aria-label="Notifications"
        className="z-[60] w-96 max-w-[calc(100vw-16px)] max-h-[var(--radix-popover-content-available-height)] overflow-y-auto rounded-xl border-border-subtle bg-bg-secondary p-0 text-text-primary shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b border-border-subtle">
          <div className="flex items-center gap-2">
            <h3 className="font-semibold text-text-primary text-sm">Notifications</h3>
            {unreadCount > 0 && (
              <span className="px-1.5 py-0.5 bg-accent-purple/20 text-accent-purple rounded text-[10px] font-bold">
                {unreadCount}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1">
            <button
              onClick={onMarkAllRead} type="button" aria-label="Mark all read" disabled={unreadCount===0}
              className="p-1.5 disabled:opacity-40 hover:bg-bg-tertiary rounded-lg text-text-tertiary hover:text-text-secondary transition-colors"
              title="Mark all read"
            >
              <Check size={14} />
            </button>
            <button
              onClick={onDismissAll} type="button" aria-label="Dismiss all" disabled={notifications.length===0}
              className="p-1.5 disabled:opacity-40 hover:bg-bg-tertiary rounded-lg text-text-tertiary hover:text-text-secondary transition-colors"
              title="Dismiss all"
            >
              <Trash2 size={14} />
            </button>
            <button onClick={() => setOpen(false)} type="button" aria-label="Close notifications" title="Close notifications"
              className="p-1.5 hover:bg-bg-tertiary rounded-lg text-text-tertiary hover:text-text-secondary">
              <X size={14} />
            </button>
          </div>
        </div>

        {/* Filters */}
        <div className="flex gap-1 p-2 border-b border-border-subtle">
          <button type="button" aria-pressed={filter==='all'}
            onClick={() => setFilter('all')}
            className={`px-3 py-1 rounded-lg text-xs font-medium transition-all ${filter === 'all' ? 'bg-bg-tertiary text-text-primary' : 'text-text-tertiary hover:text-text-secondary'}`}
          >
            All
          </button>
          <button type="button" aria-pressed={filter==='unread'}
            onClick={() => setFilter('unread')}
            className={`px-3 py-1 rounded-lg text-xs font-medium transition-all ${filter === 'unread' ? 'bg-bg-tertiary text-text-primary' : 'text-text-tertiary hover:text-text-secondary'}`}
          >
            Unread
          </button>
        </div>

        <p className="px-3 py-2 text-[10px] leading-4 text-text-tertiary border-b border-border-subtle">
          In-app status only for this app run. Up to {MAX_IN_APP_NOTICES} recent notices; the oldest is replaced when full. No operating-system notifications.
        </p>
        {/* Notification List */}
        <div className="max-h-[400px] overflow-y-auto" role="list" aria-label="In-app status notices">
          {filtered.length === 0 && (
            <div className="flex flex-col items-center justify-center py-12 text-text-tertiary">
              <Bell size={32} className="mb-2 opacity-30" />
              <p className="text-xs">{filter==='unread'?'No unread notifications':'No notifications'}</p>
            </div>
          )}

          <AnimatePresence>
            {filtered.map((notification) => {
              const Icon = NOTIFICATION_ICONS[notification.type];
              const colors = NOTIFICATION_COLORS[notification.type];

              return (
                <motion.div
                  key={notification.id}
                  role="listitem"
                  layout
                  initial={{ opacity: 0, x: 20 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -20 }}
                  className={`
                    group relative p-4 border-b border-border-subtle/50 transition-all
                    ${!notification.read ? 'bg-bg-tertiary/30' : ''}
                    hover:bg-bg-tertiary/50
                  `}
                >
                  <div className="flex gap-3">
                    <div className={`w-8 h-8 rounded-lg border flex items-center justify-center shrink-0 ${colors}`}>
                      <Icon size={14} />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <h4 className={`text-xs font-semibold ${!notification.read ? 'text-text-primary' : 'text-text-secondary'}`}>
                          {notification.title}
                        </h4>
                        {!notification.read && (
                          <span className="w-1.5 h-1.5 bg-accent-purple rounded-full shrink-0" />
                        )}
                      </div>
                      <p className="text-[11px] text-text-tertiary mt-0.5 line-clamp-2">{notification.message}</p>
                      <div className="flex items-center gap-2 mt-2">
                        <Clock size={10} className="text-text-tertiary" />
                        <span className="text-[10px] text-text-tertiary">
                          {new Date(notification.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </span>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-start gap-1">
                      {!notification.read && <button type="button" aria-label="Mark notification read" title="Mark notification read"
                        onClick={() => onMarkRead(notification.id)}
                        className="p-1 hover:bg-hover-overlay rounded transition-all text-text-tertiary focus-visible:ring-1 focus-visible:ring-accent-purple">
                        <Check size={12} aria-hidden="true" />
                      </button>}
                      <button type="button" aria-label="Dismiss notification" title="Dismiss notification"
                        onClick={() => onDismiss(notification.id)}
                        className="p-1 hover:bg-hover-overlay rounded transition-all text-text-tertiary focus-visible:ring-1 focus-visible:ring-accent-purple">
                        <X size={12} aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </motion.div>
              );
            })}
          </AnimatePresence>
        </div>
      </PopoverContent>
    </Popover>
  );
};

export default NotificationCenter;
