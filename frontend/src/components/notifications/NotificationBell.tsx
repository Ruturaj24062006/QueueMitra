import { useCallback, useEffect, useState } from 'react';
import { Bell, CheckCheck } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  notificationService,
  type NotificationItem,
} from '../../services/notificationService';

export function NotificationBell() {
  const { isAuthenticated } = useAuth();
  const [open, setOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchUnreadCount = useCallback(async () => {
    if (!isAuthenticated) return;
    try {
      const count = await notificationService.getUnreadCount();
      setUnreadCount(count);
    } catch {
      // Keep badge non-intrusive on background refresh failure
    }
  }, [isAuthenticated]);

  const fetchList = useCallback(async () => {
    if (!isAuthenticated) return;
    setLoading(true);
    setError(null);
    try {
      const res = await notificationService.list(1, 15);
      setItems(res.notifications);
      setUnreadCount(res.unreadCount);
    } catch {
      setError('Unable to load notifications.');
    } finally {
      setLoading(false);
    }
  }, [isAuthenticated]);

  useEffect(() => {
    if (!isAuthenticated) return;
    void fetchUnreadCount();
    const timer = setInterval(() => {
      void fetchUnreadCount();
    }, 30_000);
    return () => clearInterval(timer);
  }, [isAuthenticated, fetchUnreadCount]);

  function handleToggle() {
    const next = !open;
    setOpen(next);
    if (next) {
      void fetchList();
    }
  }

  async function handleMarkRead(id: string) {
    try {
      const updated = await notificationService.markAsRead(id);
      setItems((prev) => prev.map((n) => (n.id === id ? updated : n)));
      setUnreadCount((prev) => Math.max(0, prev - 1));
    } catch {
      setError('Unable to mark notification as read.');
    }
  }

  async function handleMarkAllRead() {
    try {
      await notificationService.markAllAsRead();
      setItems((prev) => prev.map((n) => ({ ...n, isRead: true })));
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
        className="relative inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800 transition"
      >
        <Bell className="h-4 w-4" />
        {unreadCount > 0 && (
          <span className="absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-sky-500 px-1 text-[10px] font-bold text-slate-950">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 z-50 mt-2 w-80 sm:w-96 rounded-xl border border-slate-800 bg-slate-900 shadow-2xl">
          <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
            <span className="text-sm font-semibold text-white">Notifications</span>
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={() => void handleMarkAllRead()}
                className="inline-flex items-center gap-1 text-xs text-sky-400 hover:underline"
              >
                <CheckCheck className="h-3.5 w-3.5" />
                Mark all read
              </button>
            )}
          </div>

          <div className="max-h-80 overflow-y-auto p-2 space-y-1.5">
            {loading ? (
              <p className="p-4 text-center text-xs text-slate-400">Loading...</p>
            ) : error ? (
              <p className="p-4 text-center text-xs text-rose-300">{error}</p>
            ) : items.length === 0 ? (
              <p className="p-4 text-center text-xs text-slate-400">
                No notifications yet.
              </p>
            ) : (
              items.map((item) => (
                <div
                  key={item.id}
                  onClick={() => {
                    if (!item.isRead) void handleMarkRead(item.id);
                  }}
                  className={`cursor-pointer rounded-lg border p-3 text-xs transition ${
                    item.isRead
                      ? 'border-slate-800/60 bg-slate-950/40 text-slate-400'
                      : 'border-sky-500/30 bg-sky-500/10 text-slate-100'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-semibold">{item.title}</p>
                    {!item.isRead && (
                      <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-sky-400" />
                    )}
                  </div>
                  <p className="mt-1">{item.message}</p>
                  <p className="mt-1 text-[10px] text-slate-500">
                    {new Date(item.createdAt).toLocaleString()}
                  </p>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
