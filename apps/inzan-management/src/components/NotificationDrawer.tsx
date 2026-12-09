import { useCallback, useEffect, useState } from 'react';
import { Bell, CheckCheck, ShieldAlert, X } from 'lucide-react';
import { toast } from 'sonner';
import type { NotificationItem } from '@shared/types';
import { api } from '../lib/api';
import type { NavSection } from '../context/AuthContext';
import { Button, cn } from './ui';

export function NotificationDrawer({
  open,
  onClose,
  onNavigate,
  onCountsChanged,
}: {
  open: boolean;
  onClose: () => void;
  onNavigate: (section: NavSection) => void;
  onCountsChanged: () => void;
}) {
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getNotifications();
      setItems(res.notifications);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to load notifications');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) {
      void load();
    }
  }, [open, load]);

  if (!open) return null;

  const handleMarkRead = async (item: NotificationItem) => {
    if (!item.isRead) {
      try {
        await api.markNotificationRead(item.id);
        setItems((prev) => prev.map((n) => (n.id === item.id ? { ...n, isRead: true } : n)));
        onCountsChanged();
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Failed updating notification');
      }
    }
    if (item.actionUrl) {
      onNavigate(item.actionUrl as NavSection);
      onClose();
    }
  };

  const handleMarkAll = async () => {
    try {
      await api.markAllNotificationsRead();
      setItems((prev) => prev.map((n) => ({ ...n, isRead: true })));
      onCountsChanged();
      toast.success('All notifications marked read');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed clearing notifications');
    }
  };

  const severityBadge = (sev: NotificationItem['severity']) => {
    switch (sev) {
      case 'critical':
        return 'bg-red-500/15 text-red-600 dark:text-red-300 border-red-500/35';
      case 'high':
        return 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/35';
      case 'medium':
        return 'bg-blue-500/15 text-blue-600 dark:text-blue-300 border-blue-500/35';
      default:
        return 'bg-zinc-500/12 text-zinc-500 border-zinc-500/25';
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-xs">
      <div className="w-full max-w-md h-[100dvh] pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] bg-[var(--popover)] border-l border-[var(--border)] flex flex-col shadow-2xl">
        <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-[var(--border)] flex items-center justify-between">
          <div className="flex items-center gap-2 min-w-0">
            <Bell className="w-4 h-4 shrink-0" />
            <h2 className="text-sm font-semibold truncate">Action Notifications & Escalations</h2>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <Button variant="ghost" size="xs" onClick={handleMarkAll}>
              <CheckCheck className="w-3.5 h-3.5" /> Read All
            </Button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-lg text-[var(--muted-foreground)] hover:bg-[var(--secondary)] cursor-pointer"
              aria-label="Close notifications"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto overscroll-contain p-3 space-y-2">
          {loading ? (
            <p className="text-xs text-[var(--muted-foreground)] text-center py-8">Loading alerts...</p>
          ) : items.length === 0 ? (
            <div className="text-center py-12 px-4">
              <Bell className="w-8 h-8 mx-auto text-[var(--muted-foreground)] mb-2 opacity-60" />
              <p className="text-sm font-medium">Inbox zero</p>
              <p className="text-xs text-[var(--muted-foreground)] mt-1">
                Q1 urgent assignments, approvals, delegations, and escalations appear here.
              </p>
            </div>
          ) : (
            items.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => void handleMarkRead(item)}
                className={cn(
                  'w-full text-left p-3.5 rounded-xl border transition cursor-pointer',
                  item.isRead
                    ? 'bg-[var(--card)]/50 border-[var(--border)] opacity-75'
                    : 'bg-[var(--card)] border-[var(--ring)]/40 shadow-xs'
                )}
              >
                <div className="flex items-center justify-between gap-2 mb-1">
                  <span
                    className={cn(
                      'inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold uppercase rounded-full border',
                      severityBadge(item.severity)
                    )}
                  >
                    {item.type === 'escalation' && <ShieldAlert className="w-3 h-3" />}
                    {item.severity} · {item.type.replace('_', ' ')}
                  </span>
                  <span className="text-[11px] text-[var(--muted-foreground)] shrink-0">
                    {new Date(item.createdAt).toLocaleString(undefined, {
                      month: 'short',
                      day: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                </div>
                <p className="text-sm font-semibold leading-snug">{item.title}</p>
                <p className="text-xs text-[var(--muted-foreground)] mt-1 leading-relaxed">{item.message}</p>
                {!item.isRead && (
                  <p className="text-[11px] font-medium text-blue-500 mt-1.5">Tap to open & mark read →</p>
                )}
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
