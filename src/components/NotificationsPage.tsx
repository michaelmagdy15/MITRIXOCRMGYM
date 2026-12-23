import React, { useEffect, useMemo, useState } from 'react';
import { format } from 'date-fns';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import {
  Archive,
  Bell,
  BellRing,
  Check,
  CheckCircle2,
  ExternalLink,
  Inbox,
  Loader2,
  RotateCcw,
  Search,
  Send,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { getTenantId } from '../firebase';
import { InzanPageHeader } from './inzan/InzanPageShell';
import {
  getNotificationTypeMeta,
  useNotifications,
  type NotificationType,
} from './NotificationCenter';
import {
  getCurrentDeviceWebPushStatus,
  isWebPushSupported,
  sendTestWebPushToSelf,
  subscribeAndSaveWebPush,
} from '../services/webPushService';

export function NotificationsPage() {
  const { currentUser } = useAuth();
  const {
    activeNotifications,
    dismissedNotificationsList,
    allNotificationsWithHistory,
    unreadCount,
    dismissNotification,
    dismissAll,
    restoreNotification,
    restoreAllDismissed,
    handleNotificationClick,
    markAllAsRead,
  } = useNotifications();

  const [viewFilter, setViewFilter] = useState<'all' | 'active' | 'dismissed'>('all');
  const [typeFilter, setTypeFilter] = useState<'all' | NotificationType>('all');
  const [localSearch, setLocalSearch] = useState('');
  const [webPushStatus, setWebPushStatus] = useState<{
    supported: boolean;
    subscribed: boolean;
    permission: NotificationPermission | 'unsupported';
  }>({ supported: false, subscribed: false, permission: 'default' });
  const [pushBusy, setPushBusy] = useState(false);

  useEffect(() => {
    if (!isWebPushSupported()) return;
    let cancelled = false;
    void getCurrentDeviceWebPushStatus().then((st) => {
      if (!cancelled) {
        setWebPushStatus({
          supported: st.supported,
          subscribed: st.subscribed,
          permission: st.permission,
        });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [currentUser?.id]);

  const handleEnableDevicePush = async () => {
    if (!currentUser?.id || pushBusy) return;
    setPushBusy(true);
    try {
      const res = await subscribeAndSaveWebPush({
        userId: currentUser.id,
        clientRecordId: currentUser.clientDocId || currentUser.clientRecordId || undefined,
        requestPermission: true,
      });
      setWebPushStatus((prev) => ({
        ...prev,
        subscribed: res.subscribed,
        permission: res.permission,
      }));
      if (res.subscribed) {
        toast.success('Home Screen push notifications active on this device!');
      } else if (res.permission === 'denied') {
        toast.error('Notifications are blocked in browser settings. Enable Notifications for this site and retry.');
      } else {
        toast.warning(res.reason || 'Could not enable Home Screen push notifications.');
      }
    } finally {
      setPushBusy(false);
    }
  };

  const handleSendTestPush = async () => {
    if (!currentUser?.id || pushBusy) return;
    setPushBusy(true);
    try {
      const res = await sendTestWebPushToSelf(currentUser.id);
      if (res.ok) {
        setWebPushStatus((prev) => ({ ...prev, subscribed: true, permission: 'granted' }));
        toast.success('Test Home Screen push sent! Lock or minimize the app to see the banner.');
      } else {
        toast.error(res.error || 'Could not deliver test push notification.');
      }
    } finally {
      setPushBusy(false);
    }
  };

  const typeCounts = useMemo(() => {
    const baseList =
      viewFilter === 'active'
        ? activeNotifications
        : viewFilter === 'dismissed'
        ? dismissedNotificationsList
        : allNotificationsWithHistory;

    const counts: Record<string, number> = { all: baseList.length };
    baseList.forEach((n) => {
      counts[n.type] = (counts[n.type] || 0) + 1;
    });
    return counts;
  }, [viewFilter, activeNotifications, dismissedNotificationsList, allNotificationsWithHistory]);

  const filteredList = useMemo(() => {
    const base =
      viewFilter === 'active'
        ? activeNotifications
        : viewFilter === 'dismissed'
        ? dismissedNotificationsList
        : allNotificationsWithHistory;

    return base.filter((item) => {
      if (typeFilter !== 'all' && item.type !== typeFilter) return false;
      if (localSearch.trim()) {
        const q = localSearch.toLowerCase().trim();
        const matchesTitle = item.title.toLowerCase().includes(q);
        const matchesDesc = item.description.toLowerCase().includes(q);
        const matchesRecord = (item.recordName || '').toLowerCase().includes(q);
        if (!matchesTitle && !matchesDesc && !matchesRecord) return false;
      }
      return true;
    });
  }, [viewFilter, typeFilter, localSearch, activeNotifications, dismissedNotificationsList, allNotificationsWithHistory]);

  const filterChips: { id: 'all' | NotificationType; label: string }[] = [
    { id: 'all', label: 'All Types' },
    { id: 'member_expiring', label: 'Expiring Members' },
    { id: 'lead_stale', label: 'Stale Leads' },
    { id: 'booking_request', label: 'Booking Requests' },
    { id: 'task_due', label: 'Tasks Due' },
    { id: 'birthday', label: 'Birthdays' },
    { id: 'class_booking_created', label: 'Class Bookings' },
    { id: 'class_waitlist_joined', label: 'Waitlist' },
    { id: 'system', label: 'System' },
  ];

  const isInzan = getTenantId().toLowerCase().includes('inzan');

  return (
    <div className="space-y-5">
      {isInzan ? (
        <InzanPageHeader
          eyebrow="ALERTS & HISTORY"
          title="Notifications"
          subtitle="Active alerts and dismissed history with one-tap restore."
          actions={
            <>
              {webPushStatus.supported && currentUser?.id && (
                webPushStatus.subscribed ? (
                  <Button
                    variant="outline"
                    disabled={pushBusy}
                    onClick={() => void handleSendTestPush()}
                    className="h-11 px-4 rounded-2xl text-xs font-bold gap-1.5"
                  >
                    {pushBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                    Test Push
                  </Button>
                ) : (
                  <Button
                    disabled={pushBusy}
                    onClick={() => void handleEnableDevicePush()}
                    className="h-11 px-5 rounded-2xl text-sm font-extrabold gap-2"
                  >
                    {pushBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <BellRing className="h-4 w-4" />}
                    Enable Push
                  </Button>
                )
              )}
              {unreadCount > 0 && (
                <Button variant="outline" onClick={markAllAsRead} className="h-11 px-4 rounded-2xl text-xs font-bold gap-1.5">
                  <CheckCircle2 className="h-4 w-4" />
                  Mark Read ({unreadCount})
                </Button>
              )}
              {activeNotifications.length > 0 && (
                <Button variant="outline" onClick={dismissAll} className="h-11 px-4 rounded-2xl text-xs font-bold gap-1.5">
                  <Check className="h-4 w-4" />
                  Dismiss All
                </Button>
              )}
              {dismissedNotificationsList.length > 0 && (
                <Button variant="outline" onClick={restoreAllDismissed} className="h-11 px-4 rounded-2xl text-xs font-bold gap-1.5">
                  <RotateCcw className="h-4 w-4" />
                  Restore ({dismissedNotificationsList.length})
                </Button>
              )}
            </>
          }
        />
      ) : (
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2.5">
            <Bell className="h-6 w-6 text-primary" />
            Notifications &amp; History
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            View all active alerts and browse or restore your saved history of dismissed notifications.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {webPushStatus.supported && currentUser?.id && (
            webPushStatus.subscribed ? (
              <div className="flex items-center gap-1.5">
                <Badge
                  variant="outline"
                  className="h-8 px-2.5 text-xs font-semibold bg-emerald-500/10 text-emerald-500 border-emerald-500/30 gap-1.5"
                >
                  <BellRing className="h-3.5 w-3.5" />
                  Home Screen Push Active
                </Badge>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={pushBusy}
                  onClick={() => void handleSendTestPush()}
                  className="gap-1.5 h-8 text-xs"
                >
                  {pushBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                  Test Push
                </Button>
              </div>
            ) : (
              <Button
                size="sm"
                disabled={pushBusy}
                onClick={() => void handleEnableDevicePush()}
                className="gap-1.5 bg-emerald-600 hover:bg-emerald-500 text-white"
              >
                {pushBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <BellRing className="h-4 w-4" />}
                Enable Home Screen Push
              </Button>
            )
          )}
          {unreadCount > 0 && (
            <Button variant="outline" size="sm" onClick={markAllAsRead} className="gap-1.5">
              <CheckCircle2 className="h-4 w-4" />
              Mark all read ({unreadCount})
            </Button>
          )}
          {activeNotifications.length > 0 && (
            <Button variant="outline" size="sm" onClick={dismissAll} className="gap-1.5">
              <Check className="h-4 w-4" />
              Dismiss All Active ({activeNotifications.length})
            </Button>
          )}
          {dismissedNotificationsList.length > 0 && (
            <Button
              variant="secondary"
              size="sm"
              onClick={restoreAllDismissed}
              className="gap-1.5"
              title="Restore all dismissed notifications back to active"
            >
              <RotateCcw className="h-4 w-4" />
              Restore All Dismissed ({dismissedNotificationsList.length})
            </Button>
          )}
        </div>
      </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Card
          className={`cursor-pointer transition-all border ${
            viewFilter === 'all' ? 'border-primary ring-1 ring-primary/30 bg-primary/[0.03]' : 'hover:border-border/80'
          }`}
          onClick={() => setViewFilter('all')}
        >
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">All Notifications</p>
              <p className="text-2xl font-bold mt-1">{allNotificationsWithHistory.length}</p>
              <p className="text-xs text-muted-foreground mt-0.5">Active + saved history</p>
            </div>
            <div className="h-10 w-10 rounded-xl bg-primary/10 flex items-center justify-center text-primary">
              <Bell className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>

        <Card
          className={`cursor-pointer transition-all border ${
            viewFilter === 'active' ? 'border-primary ring-1 ring-primary/30 bg-primary/[0.03]' : 'hover:border-border/80'
          }`}
          onClick={() => setViewFilter('active')}
        >
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">Active Notifications</p>
              <p className="text-2xl font-bold mt-1">{activeNotifications.length}</p>
              <p className="text-xs text-muted-foreground mt-0.5">{unreadCount} unread right now</p>
            </div>
            <div className="h-10 w-10 rounded-xl bg-emerald-500/10 flex items-center justify-center text-emerald-500">
              <Inbox className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>

        <Card
          className={`cursor-pointer transition-all border ${
            viewFilter === 'dismissed' ? 'border-primary ring-1 ring-primary/30 bg-primary/[0.03]' : 'hover:border-border/80'
          }`}
          onClick={() => setViewFilter('dismissed')}
        >
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">Dismissed History</p>
              <p className="text-2xl font-bold mt-1">{dismissedNotificationsList.length}</p>
              <p className="text-xs text-muted-foreground mt-0.5">Saved permanently in history</p>
            </div>
            <div className="h-10 w-10 rounded-xl bg-amber-500/10 flex items-center justify-center text-amber-500">
              <Archive className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardContent className="p-4 space-y-4">
          <div className="flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between">
            <div className="inline-flex rounded-lg border bg-muted/40 p-1 gap-1 self-start">
              <button
                type="button"
                onClick={() => setViewFilter('all')}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-all ${
                  viewFilter === 'all' ? 'bg-primary text-primary-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                All ({allNotificationsWithHistory.length})
              </button>
              <button
                type="button"
                onClick={() => setViewFilter('active')}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-all ${
                  viewFilter === 'active' ? 'bg-primary text-primary-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                Active ({activeNotifications.length})
              </button>
              <button
                type="button"
                onClick={() => setViewFilter('dismissed')}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-all ${
                  viewFilter === 'dismissed' ? 'bg-primary text-primary-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                Dismissed History ({dismissedNotificationsList.length})
              </button>
            </div>

            <div className="relative w-full md:w-80">
              <Search className="absolute start-3 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                type="search"
                placeholder="Search notifications by name or details..."
                value={localSearch}
                onChange={(e) => setLocalSearch(e.target.value)}
                className="ps-9 h-9 text-sm"
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {filterChips.map((chip) => {
              const count = typeCounts[chip.id] || 0;
              if (chip.id !== 'all' && count === 0 && typeFilter !== chip.id) return null;
              const isSelected = typeFilter === chip.id;
              return (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => setTypeFilter(chip.id)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border transition-colors ${
                    isSelected
                      ? 'bg-primary text-primary-foreground border-primary'
                      : 'bg-background hover:bg-muted text-muted-foreground border-border'
                  }`}
                >
                  <span>{chip.label}</span>
                  <span
                    className={`text-[10px] px-1.5 py-0.2 rounded-full ${
                      isSelected ? 'bg-primary-foreground/20 text-primary-foreground' : 'bg-muted text-foreground'
                    }`}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-0">
          {filteredList.length === 0 ? (
            <div className="p-12 text-center text-muted-foreground flex flex-col items-center justify-center">
              <Bell className="h-10 w-10 opacity-20 mb-3" />
              <p className="text-base font-medium text-foreground">No notifications found</p>
              <p className="text-xs text-muted-foreground mt-1 max-w-md">
                {localSearch
                  ? `No notifications match "${localSearch}". Try clearing your search filter.`
                  : viewFilter === 'dismissed'
                  ? 'You have no dismissed notifications in history yet.'
                  : 'You are all caught up!'}
              </p>
            </div>
          ) : (
            <div className="divide-y divide-border">
              {filteredList.map((notification) => {
                const meta = getNotificationTypeMeta(notification.type);
                const isDismissed = Boolean(notification.isDismissed);

                return (
                  <div
                    key={notification.id}
                    onClick={() => handleNotificationClick(notification)}
                    className={`p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-muted/40 cursor-pointer transition-colors ${
                      isDismissed ? 'opacity-80 bg-muted/10' : !notification.isRead ? 'bg-primary/[0.02]' : ''
                    }`}
                  >
                    <div className="flex items-start gap-3.5 min-w-0">
                      <div className="mt-0.5 rounded-xl bg-background p-2.5 shadow-sm border shrink-0">
                        {meta.icon}
                      </div>
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          {!isDismissed && !notification.isRead && (
                            <span className="h-2 w-2 rounded-full bg-primary shrink-0" title="Unread" />
                          )}
                          <p className="text-sm font-semibold text-foreground">{notification.title}</p>
                          <Badge variant="outline" className={`text-[10px] font-medium ${meta.badgeClass}`}>
                            {meta.label}
                          </Badge>
                          {isDismissed ? (
                            <Badge variant="outline" className="text-[10px] bg-zinc-500/10 text-zinc-400 border-zinc-500/20">
                              Dismissed
                            </Badge>
                          ) : (
                            <Badge variant="outline" className="text-[10px] bg-emerald-500/10 text-emerald-500 border-emerald-500/20">
                              Active
                            </Badge>
                          )}
                        </div>
                        <p className="text-sm text-muted-foreground">{notification.description}</p>
                        <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground/75 pt-0.5">
                          <span>Date: {format(notification.date, 'MMM d, yyyy')}</span>
                          {isDismissed && notification.dismissedAt && (
                            <span>• Saved to history: {format(notification.dismissedAt, 'MMM d, yyyy h:mm a')}</span>
                          )}
                          {notification.recordName && <span>• Record: {notification.recordName}</span>}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 self-end sm:self-center shrink-0">
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-8 text-xs gap-1.5"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleNotificationClick(notification);
                        }}
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        Open
                      </Button>

                      {isDismissed ? (
                        <Button
                          variant="secondary"
                          size="sm"
                          className="h-8 text-xs gap-1.5"
                          onClick={(e) => restoreNotification(notification.id, e)}
                          title="Restore this notification back to active"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          Restore
                        </Button>
                      ) : (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-8 text-xs gap-1.5 text-muted-foreground hover:text-destructive"
                          onClick={(e) => dismissNotification(notification.id, e)}
                          title="Dismiss notification and save to history"
                        >
                          <X className="h-3.5 w-3.5" />
                          Dismiss
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

export default NotificationsPage;
