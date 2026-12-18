import { useCallback, useEffect, useState } from 'react';
import { Bell, CheckCheck } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useDemo } from '../../context/DemoContext';
import {
  notificationService,
  type NotificationItem,
} from '../../services/notificationService';

export function NotificationBell() {
  const { isAuthenticated, isDemoMode } = useAuth();
  const { state: demoState, markNotificationReadDemo } = useDemo();

  const [open, setOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadUnreadCount = useCallback(async () => {
    if (!isAuthenticated) return;
    if (isDemoMode) {
      setUnreadCount(demoState.notifications.filter((n) => !n.isRead).length);
      return;
    }
    try {
      const count = await notificationService.getUnreadCount();
      setUnreadCount(count);
    } catch {
      // Keep badge silent on background poll error
    }
  }, [isAuthenticated, isDemoMode, demoState.notifications]);

  const loadNotifications = useCallback(async () => {
    if (!isAuthenticated) return;
    if (isDemoMode) {
      setNotifications(demoState.notifications);
      setUnreadCount(demoState.notifications.filter((n) => !n.isRead).length);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const data = await notificationService.list(1, 15);
      setNotifications(data.notifications);
      setUnreadCount(data.unreadCount);
    } catch {
      setError('Unable to load notifications.');
    } finally {
      setLoading(false);
    }
  }, [isAuthenticated, isDemoMode, demoState.notifications]);

  useEffect(() => {
    if (!isAuthenticated) return;
    void loadUnreadCount();
    const timer = setInterval(() => {
      void loadUnreadCount();
    }, 30_000);
    return () => clearInterval(timer);
  }, [isAuthenticated, loadUnreadCount]);

  function handleToggle() {
    const next = !open;
    setOpen(next);
    if (next) {
      void loadNotifications();
    }
  }

  async function handleMarkRead(item: NotificationItem) {
    if (item.isRead) return;
    if (isDemoMode) {
      markNotificationReadDemo(item.id);
      return;
    }
    try {
      await notificationService.markAsRead(item.id);
      setNotifications((prev) =>
        prev.map((n) => (n.id === item.id ? { ...n, isRead: true } : n))
      );
      setUnreadCount((prev) => Math.max(0, prev - 1));
    } catch {
      setError('Unable to mark notification as read.');
    }
  }

  async function handleMarkAllRead() {
    if (isDemoMode) {
      demoState.notifications.forEach((n) => markNotificationReadDemo(n.id));
      return;
    }
    try {
      await notificationService.markAllAsRead();
      setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
      setUnreadCount(0);
    } catch {
      setError('Unable to mark all as read.');
    }
  }

  if (!isAuthenticated) return null;

  return (
    <div className="relative">
      <button
        type="button"
        onClick={handleToggle}
        aria-label="Notifications"
        className="relative inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-slate-200 bg-white p-2 text-slate-700 hover:bg-slate-50 transition"
      >
        <Bell className="h-4 w-4" />
        {unreadCount > 0 && (
          <span className="absolute -top-1 -right-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-amber-500 px-1 text-[10px] font-bold text-white">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 z-50 mt-2 w-80 max-w-[90vw] rounded-2xl border border-slate-200 bg-white shadow-xl">
          <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
            <span className="text-sm font-semibold text-slate-900">Notifications</span>
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={() => void handleMarkAllRead()}
                className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:underline"
              >
                <CheckCheck className="h-3.5 w-3.5" />
                Mark all read
              </button>
            )}
          </div>

          <div className="max-h-80 overflow-y-auto divide-y divide-slate-100">
            {loading ? (
              <p className="p-4 text-xs text-slate-500">Loading notifications...</p>
            ) : error ? (
              <p className="p-4 text-xs text-rose-600">{error}</p>
            ) : notifications.length === 0 ? (
              <p className="p-4 text-xs text-slate-500">No notifications yet.</p>
            ) : (
              notifications.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => void handleMarkRead(item)}
                  className={`w-full text-left px-4 py-3 transition hover:bg-slate-50 ${
                    item.isRead ? 'opacity-70' : 'bg-teal-50/50'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-xs font-semibold text-slate-900">{item.title}</p>
                    {!item.isRead && (
                      <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-teal-600" />
                    )}
                  </div>
                  <p className="mt-0.5 text-xs text-slate-600">{item.message}</p>
                  <p className="mt-1 text-[10px] text-slate-400">
                    {new Date(item.createdAt).toLocaleString()}
                  </p>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
