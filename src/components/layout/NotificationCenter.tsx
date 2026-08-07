
import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Bell, X, Check, Info, AlertTriangle, CheckCircle, Clock, Trash2 } from 'lucide-react';

export type NotificationType = 'info' | 'success' | 'warning' | 'error';

export interface Notification {
  id: string;
  type: NotificationType;
  title: string;
  message: string;
  timestamp: number;
  read: boolean;
  action?: { label: string; onClick: () => void };
}

interface NotificationCenterProps {
  notifications: Notification[];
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
  const [isOpen, setIsOpen] = useState(false);
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const unreadCount = notifications.filter(n => !n.read).length;

  const filtered = filter === 'unread' ? notifications.filter(n => !n.read) : notifications;

  // Close on escape
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsOpen(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  return (
    <div className="relative">
      <button
        onClick={() => setIsOpen(!isOpen)}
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

      <AnimatePresence>
        {isOpen && (
          <>
            <div className="fixed inset-0 z-40" onClick={() => setIsOpen(false)} />
            <motion.div
              initial={{ opacity: 0, y: 8, scale: 0.95 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8, scale: 0.95 }}
              className="absolute top-full right-0 mt-2 z-50 bg-bg-secondary border border-border-subtle rounded-xl shadow-2xl w-96 overflow-hidden"
            >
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
                    onClick={onMarkAllRead}
                    className="p-1.5 hover:bg-bg-tertiary rounded-lg text-text-tertiary hover:text-text-secondary transition-colors"
                    title="Mark all read"
                  >
                    <Check size={14} />
                  </button>
                  <button
                    onClick={onDismissAll}
                    className="p-1.5 hover:bg-bg-tertiary rounded-lg text-text-tertiary hover:text-text-secondary transition-colors"
                    title="Dismiss all"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>

              {/* Filters */}
              <div className="flex gap-1 p-2 border-b border-border-subtle">
                <button
                  onClick={() => setFilter('all')}
                  className={`px-3 py-1 rounded-lg text-xs font-medium transition-all ${filter === 'all' ? 'bg-bg-tertiary text-text-primary' : 'text-text-tertiary hover:text-text-secondary'}`}
                >
                  All
                </button>
                <button
                  onClick={() => setFilter('unread')}
                  className={`px-3 py-1 rounded-lg text-xs font-medium transition-all ${filter === 'unread' ? 'bg-bg-tertiary text-text-primary' : 'text-text-tertiary hover:text-text-secondary'}`}
                >
                  Unread
                </button>
              </div>

              {/* Notification List */}
              <div className="max-h-[400px] overflow-y-auto">
                {filtered.length === 0 && (
                  <div className="flex flex-col items-center justify-center py-12 text-text-tertiary">
                    <Bell size={32} className="mb-2 opacity-30" />
                    <p className="text-xs">No notifications</p>
                  </div>
                )}

                <AnimatePresence>
                  {filtered.map((notification) => {
                    const Icon = NOTIFICATION_ICONS[notification.type];
                    const colors = NOTIFICATION_COLORS[notification.type];

                    return (
                      <motion.div
                        key={notification.id}
                        layout
                        initial={{ opacity: 0, x: 20 }}
                        animate={{ opacity: 1, x: 0 }}
                        exit={{ opacity: 0, x: -20 }}
                        className={`
                          group relative p-4 border-b border-border-subtle/50 transition-all
                          ${!notification.read ? 'bg-bg-tertiary/30' : ''}
                          hover:bg-bg-tertiary/50
                        `}
                        onClick={() => onMarkRead(notification.id)}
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
                              {notification.action && (
                                <button
                                  onClick={(e) => { e.stopPropagation(); notification.action?.onClick(); }}
                                  className="text-[10px] text-accent-purple hover:text-accent-purple/80 font-medium ml-auto"
                                >
                                  {notification.action.label}
                                </button>
                              )}
                            </div>
                          </div>
                          <button
                            onClick={(e) => { e.stopPropagation(); onDismiss(notification.id); }}
                            className="opacity-0 group-hover:opacity-100 p-1 hover:bg-hover-overlay rounded transition-all text-text-tertiary"
                          >
                            <X size={12} />
                          </button>
                        </div>
                      </motion.div>
                    );
                  })}
                </AnimatePresence>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </div>
  );
};

export default NotificationCenter;
