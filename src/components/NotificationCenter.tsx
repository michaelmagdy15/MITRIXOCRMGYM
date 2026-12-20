import React, { useState, useEffect, useRef, useMemo, createContext, useContext, useCallback } from 'react';
import { useAppData } from '../context';
import { useAppNavigationActions } from '../contexts/AppNavigationContext';
import { useHeaderSearchActions } from '../contexts/HeaderSearchContext';
import { useAuth } from '../contexts/AuthContext';
import {
  Bell,
  AlertTriangle,
  Gift,
  CheckSquare,
  Clock,
  X,
  Check,
  ShoppingCart,
  Volume2,
  History,
  RotateCcw,
  Search,
  ExternalLink,
  CheckCircle2,
  Inbox,
  Archive,
  PhoneCall,
} from 'lucide-react';
import { differenceInDays, isSameDay, parseISO, isBefore, startOfDay, format, isValid } from 'date-fns';
import { db } from '../firebase';
import { arrayRemove, arrayUnion, collection, doc, limit, onSnapshot, orderBy, query, setDoc, updateDoc, where } from 'firebase/firestore';
import { DismissedNotificationRecord } from '../types';
import {
  CURRENT_DEVICE_SESSION_ID,
  triggerLocalDeviceDialer,
  updateCallRequestStatus,
} from '../services/clickToCallService';

const perClientGeneratedNotifCache = new WeakMap<
  object,
  { dayKey: string; items: AppNotification[] }
>();

export type NotificationType =
  | 'lead_stale'
  | 'member_expiring'
  | 'birthday'
  | 'task_due'
  | 'booking_request'
  | 'class_booking_created'
  | 'class_waitlist_joined'
  | 'click_to_call'
  | 'system';

export interface AppNotification {
  id: string;
  type: NotificationType;
  title: string;
  description: string;
  date: Date;
  dismissedAt?: Date;
  recordName: string;
  recordId: string;
  // 'user_notification' = per-user docs in `notifications` (e.g. Click-to-Call). They are ephemeral:
  // dismissing/opening marks the Firestore doc read instead of adding to dismissed history.
  source?: 'generated' | 'system' | 'user_notification';
  readBy?: string[];
  data?: Record<string, any>;
  isDismissed?: boolean;
  isRead?: boolean;
}

interface NotificationsContextValue {
  notifications: AppNotification[];
  activeNotifications: AppNotification[];
  dismissedNotificationsList: AppNotification[];
  allNotificationsWithHistory: AppNotification[];
  unreadCount: number;
  dismissNotification: (id: string, e?: React.MouseEvent) => void;
  dismissAll: () => void;
  restoreNotification: (id: string, e?: React.MouseEvent) => void;
  restoreAllDismissed: () => void;
  handleNotificationClick: (notification: AppNotification) => void;
  markAsRead: (id: string) => void;
  markAllAsRead: () => void;
}

const NotificationsContext = createContext<NotificationsContextValue | null>(null);

function safeParseDate(value?: string | Date | null, fallback: Date = new Date()): Date {
  if (!value) return fallback;
  if (value instanceof Date) return isValid(value) ? value : fallback;
  try {
    const parsed = parseISO(String(value));
    if (isValid(parsed)) return parsed;
    const direct = new Date(value);
    return isValid(direct) ? direct : fallback;
  } catch {
    return fallback;
  }
}

export function getNotificationTypeMeta(type: NotificationType) {
  switch (type) {
    case 'birthday':
      return {
        label: 'Birthday',
        icon: <Gift className="h-4 w-4 text-pink-500" />,
        badgeClass: 'bg-pink-500/10 text-pink-500 border-pink-500/20',
      };
    case 'lead_stale':
      return {
        label: 'Stale Lead',
        icon: <Clock className="h-4 w-4 text-amber-500" />,
        badgeClass: 'bg-amber-500/10 text-amber-500 border-amber-500/20',
      };
    case 'member_expiring':
      return {
        label: 'Expiring Member',
        icon: <AlertTriangle className="h-4 w-4 text-destructive" />,
        badgeClass: 'bg-destructive/10 text-destructive border-destructive/20',
      };
    case 'task_due':
      return {
        label: 'Task Due',
        icon: <CheckSquare className="h-4 w-4 text-blue-500" />,
        badgeClass: 'bg-blue-500/10 text-blue-500 border-blue-500/20',
      };
    case 'booking_request':
      return {
        label: 'Booking Request',
        icon: <ShoppingCart className="h-4 w-4 text-emerald-500" />,
        badgeClass: 'bg-emerald-500/10 text-emerald-500 border-emerald-500/20',
      };
    case 'class_booking_created':
      return {
        label: 'Class Booking',
        icon: <Volume2 className="h-4 w-4 text-emerald-500" />,
        badgeClass: 'bg-emerald-500/10 text-emerald-500 border-emerald-500/20',
      };
    case 'class_waitlist_joined':
      return {
        label: 'Waitlist Joined',
        icon: <ShoppingCart className="h-4 w-4 text-amber-500" />,
        badgeClass: 'bg-amber-500/10 text-amber-500 border-amber-500/20',
      };
    case 'click_to_call':
      return {
        label: 'Click to Call',
        icon: <PhoneCall className="h-4 w-4 text-blue-600 animate-pulse" />,
        badgeClass: 'bg-blue-500/10 text-blue-600 border-blue-500/20',
      };
    default:
      return {
        label: 'System',
        icon: <Bell className="h-4 w-4 text-primary" />,
        badgeClass: 'bg-primary/10 text-primary border-primary/20',
      };
  }
}

export function NotificationsProvider({ children }: { children: React.ReactNode }) {
  const {
    clients,
    allClients,
    tasks,
    allTasks,
  } = useAppData();
  const { setActiveTab, setActiveClientId } = useAppNavigationActions();
  const { clearHeaderSearch } = useHeaderSearchActions();
  const { currentUser, updateUser } = useAuth();

  // Always use unfiltered role-scoped clients so typing in the search bar or clicking a notification
  // never wipes out notifications for other members/leads.
  const sourceClients = allClients && allClients.length > 0 ? allClients : clients;
  const sourceTasks = allTasks && allTasks.length > 0 ? allTasks : tasks;

  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [dismissedIds, setDismissedIds] = useState<Set<string>>(new Set());
  const [readIds, setReadIds] = useState<Set<string>>(new Set());
  const [restoredSystemIds, setRestoredSystemIds] = useState<Set<string>>(new Set());
  const [historyMap, setHistoryMap] = useState<Map<string, DismissedNotificationRecord>>(new Map());
  const [allBookings, setAllBookings] = useState<any[]>([]);
  const [systemNotifications, setSystemNotifications] = useState<AppNotification[]>([]);
  const [userNotifications, setUserNotifications] = useState<AppNotification[]>([]);

  const hasSeenInitialSystemSnapshot = useRef(false);
  const hasSeenInitialUserSnapshot = useRef(false);
  const hasSeenInitialBookingSnapshot = useRef(false);
  const lastLoadedUserIdRef = useRef<string | null>(null);
  const soundEnabledRef = useRef(true);
  const pendingUserNotifPatchRef = useRef<Record<string, any>>({});
  const pendingUserNotifTimerRef = useRef<number | null>(null);

  const scheduleUserNotificationSync = useCallback(
    (uid: string, patch: Record<string, any>) => {
      pendingUserNotifPatchRef.current = {
        ...pendingUserNotifPatchRef.current,
        ...patch,
      };
      if (pendingUserNotifTimerRef.current !== null) {
        window.clearTimeout(pendingUserNotifTimerRef.current);
      }
      pendingUserNotifTimerRef.current = window.setTimeout(() => {
        pendingUserNotifTimerRef.current = null;
        const payload = pendingUserNotifPatchRef.current;
        pendingUserNotifPatchRef.current = {};
        if (!uid || Object.keys(payload).length === 0) return;
        updateUser(uid, payload).catch((err) => {
          console.error('Failed to persist notification state to DB:', err);
        });
      }, 1500);
    },
    [updateUser]
  );

  useEffect(() => {
    return () => {
      if (pendingUserNotifTimerRef.current !== null) {
        window.clearTimeout(pendingUserNotifTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    void import('../services/browserNotificationService')
      .then((m) => m.initGlobalAudioUnlock())
      .catch(() => {});
  }, []);

  const playAlertSound = () => {
    if (!soundEnabledRef.current) return;
    void import('../services/browserNotificationService')
      .then((m) => m.playBrowserNotificationPing('default'))
      .catch(() => {});
  };

  // Subscribe to booking requests (both Pending for active notifications and recent processed ones for history reconstruction)
  useEffect(() => {
    if (!currentUser?.id || currentUser.role === 'client') return;
    hasSeenInitialBookingSnapshot.current = false;
    const q = query(collection(db, 'bookingRequests'), limit(150));
    const unsub = onSnapshot(
      q,
      (snapshot) => {
        const addedPending = snapshot.docChanges().filter((change) => {
          const data = change.doc.data();
          return change.type === 'added' && data.status === 'Pending';
        });
        const list = snapshot.docs.map((d) => ({
          id: d.id,
          ...d.data(),
        }));
        setAllBookings(list);

        if (hasSeenInitialBookingSnapshot.current && addedPending.length > 0) {
          const first = addedPending[0]?.doc.data();
          void import('../services/browserNotificationService')
            .then((m) =>
              m.showBrowserNotificationWithPing({
                id: `booking_req_${addedPending[0]?.doc.id}`,
                title: 'New Booking Request',
                body: `${first?.clientName || 'A member'} requested ${first?.packageName || 'a session'}.`,
              })
            )
            .catch(() => {});
        }
        hasSeenInitialBookingSnapshot.current = true;
      },
      (err) => {
        console.error('Error loading booking requests for notifications:', err);
      }
    );
    return () => unsub();
  }, [currentUser?.id, currentUser?.role]);

  const pendingBookings = useMemo(
    () => allBookings.filter((b) => b.status === 'Pending'),
    [allBookings]
  );

  // Subscribe to durable staff system notifications generated by server/cloud functions.
  useEffect(() => {
    if (!currentUser?.id || currentUser.role === 'client') return;
    const q = query(
      collection(db, 'systemNotifications'),
      orderBy('createdAt', 'desc'),
      limit(150)
    );

    const unsub = onSnapshot(
      q,
      (snapshot) => {
        const addedSystemAlerts = snapshot.docChanges().filter((change) => {
          return change.type === 'added';
        });

        const rows = snapshot.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            type: (data.type as NotificationType) || 'system',
            title: data.title || 'System notification',
            description: data.body || data.description || '',
            date: safeParseDate(data.createdAt),
            recordName: data.data?.memberName || data.data?.className || 'System',
            recordId: data.data?.clientId || data.data?.classId || d.id,
            source: 'system' as const,
            readBy: Array.isArray(data.readBy) ? data.readBy : [],
            data: data.data || {},
          } as AppNotification;
        });
        setSystemNotifications(rows);

        if (hasSeenInitialSystemSnapshot.current && addedSystemAlerts.length > 0) {
          const newest = addedSystemAlerts[0]?.doc;
          const newestData = newest?.data();
          void import('../services/browserNotificationService')
            .then((m) =>
              m.showBrowserNotificationWithPing({
                id: `sys_${newest?.id || Date.now()}`,
                title: newestData?.title || 'Club Notification',
                body: newestData?.body || newestData?.description || 'New update received.',
              })
            )
            .catch(() => {});
        }
        hasSeenInitialSystemSnapshot.current = true;
      },
      (err) => {
        console.error('[Notifications] Error loading system notifications:', err);
      }
    );

    return () => unsub();
  }, [currentUser?.id, currentUser?.role]);

  // Subscribe to per-user notifications addressed to this staff member (e.g. Click-to-Call requests
  // sent from their laptop). The tab that sent the request is excluded via CURRENT_DEVICE_SESSION_ID.
  useEffect(() => {
    if (!currentUser?.id || currentUser.role === 'client') return;
    hasSeenInitialUserSnapshot.current = false;
    const q = query(
      collection(db, 'notifications'),
      where('recipientUid', '==', currentUser.id),
      where('read', '==', false),
      limit(50)
    );

    const unsub = onSnapshot(
      q,
      (snapshot) => {
        const nowMs = Date.now();
        const isLiveUserNotification = (data: Record<string, any>) => {
          if (data.type === 'click_to_call') {
            return (
              data.senderSessionId !== CURRENT_DEVICE_SESSION_ID &&
              (!data.expiresAtMs || Number(data.expiresAtMs) > nowMs)
            );
          }
          return true;
        };

        const addedUserNotifs = snapshot
          .docChanges()
          .filter((change) => change.type === 'added' && isLiveUserNotification(change.doc.data()));

        const rows = snapshot.docs
          .filter((d) => isLiveUserNotification(d.data()))
          .map((d) => {
            const data = d.data();
            const isClickToCall = data.type === 'click_to_call';
            return {
              id: d.id,
              type: (isClickToCall ? 'click_to_call' : 'system') as NotificationType,
              title: data.title || (isClickToCall ? `📞 Click to Call: ${data.leadName || 'Member'}` : 'Notification'),
              description: data.description || data.body || data.message || (isClickToCall ? `Tap to dial ${data.phoneNumber || ''}` : ''),
              date: safeParseDate(data.createdAt),
              recordName: data.clientName || data.leadName || 'Member',
              recordId: data.clientId || data.memberId || d.id,
              source: 'user_notification' as const,
              data,
            } as AppNotification;
          })
          .sort((a, b) => b.date.getTime() - a.date.getTime());

        setUserNotifications(rows);

        if (hasSeenInitialUserSnapshot.current && addedUserNotifs.length > 0) {
          const newest = addedUserNotifs[0]?.doc;
          const newestData = newest?.data() || {};
          const isClickToCall = newestData.type === 'click_to_call';
          void import('../services/browserNotificationService')
            .then((m) =>
              m.showBrowserNotificationWithPing({
                id: `usr_${newest?.id || Date.now()}`,
                title:
                  newestData.title ||
                  (isClickToCall ? `📞 Click to Call: ${newestData.leadName || 'Member'}` : 'Notification'),
                body:
                  newestData.description ||
                  newestData.body ||
                  newestData.message ||
                  (isClickToCall ? `Tap to dial ${newestData.phoneNumber || ''}` : ''),
                urgent: isClickToCall,
              })
            )
            .catch(() => {});
        }
        hasSeenInitialUserSnapshot.current = true;
      },
      (err) => {
        console.error('[Notifications] Error loading user notifications:', err);
      }
    );

    return () => unsub();
  }, [currentUser?.id, currentUser?.role]);

  // Load dismissed IDs, read IDs, and dismissed history from Firestore user doc + localStorage
  useEffect(() => {
    if (!currentUser?.id || currentUser.role === 'client') return;

    // 1. Dismissed IDs
    const dbDismissed = currentUser.dismissedNotifications || [];
    const storedDismissed = localStorage.getItem(`crm_notifications_dismissed_${currentUser.id}`);
    const mergedDismissed = new Set<string>(dbDismissed);
    if (storedDismissed) {
      try {
        const parsed = JSON.parse(storedDismissed);
        if (Array.isArray(parsed)) parsed.forEach((id) => mergedDismissed.add(id));
      } catch (e) {
        console.error('Failed to parse dismissed notifications from localStorage', e);
      }
    }
    setDismissedIds(mergedDismissed);

    // 2. Read IDs
    const dbRead = currentUser.readNotifications || [];
    const storedRead = localStorage.getItem(`crm_notifications_read_${currentUser.id}`);
    const mergedRead = new Set<string>(dbRead);
    if (storedRead) {
      try {
        const parsed = JSON.parse(storedRead);
        if (Array.isArray(parsed)) parsed.forEach((id) => mergedRead.add(id));
      } catch (e) {
        console.error('Failed to parse read notifications from localStorage', e);
      }
    }
    const isSameUser = lastLoadedUserIdRef.current === currentUser.id;
    lastLoadedUserIdRef.current = currentUser.id;
    if (isSameUser) {
      setReadIds((prev) => {
        const next = new Set(prev);
        mergedRead.forEach((id) => next.add(id));
        return next;
      });
    } else {
      setReadIds(mergedRead);
    }

    // 3. Restored System IDs
    const storedRestoredSys = localStorage.getItem(`crm_notifications_restored_sys_${currentUser.id}`);
    if (storedRestoredSys) {
      try {
        const parsed = JSON.parse(storedRestoredSys);
        if (Array.isArray(parsed)) setRestoredSystemIds(new Set(parsed));
      } catch {
        // ignore
      }
    }

    // 4. Dismissed Notification History objects
    const dbHistory = Array.isArray(currentUser.dismissedNotificationHistory)
      ? currentUser.dismissedNotificationHistory
      : [];
    const storedHistory = localStorage.getItem(`crm_notifications_history_${currentUser.id}`);
    const nextHistoryMap = new Map<string, DismissedNotificationRecord>();

    dbHistory.forEach((item) => {
      if (item && item.id) nextHistoryMap.set(item.id, item);
    });

    if (storedHistory) {
      try {
        const parsed = JSON.parse(storedHistory);
        if (Array.isArray(parsed)) {
          parsed.forEach((item: DismissedNotificationRecord) => {
            if (item && item.id && !nextHistoryMap.has(item.id)) {
              nextHistoryMap.set(item.id, item);
            }
          });
        }
      } catch (e) {
        console.error('Failed to parse notification history from localStorage', e);
      }
    }

    setHistoryMap(nextHistoryMap);
  }, [
    currentUser?.id,
    currentUser?.dismissedNotifications,
    currentUser?.readNotifications,
    currentUser?.dismissedNotificationHistory,
  ]);

  // Generate current notifications from unfiltered sourceClients, tasks, pendingBookings, and systemNotifications
  useEffect(() => {
    if (!currentUser?.id || currentUser.role === 'client') {
      setNotifications([]);
      return;
    }
    const today = startOfDay(new Date());
    const dayKey = format(today, 'yyyy-MM-dd');
    const generated: AppNotification[] = [];

    sourceClients.forEach((client) => {
      const cached = perClientGeneratedNotifCache.get(client as object);
      if (cached && cached.dayKey === dayKey) {
        if (cached.items.length > 0) {
          generated.push(...cached.items);
        }
        return;
      }

      const clientItems: AppNotification[] = [];

      // Birthdays
      if (client.dateOfBirth) {
        const dob = safeParseDate(client.dateOfBirth, new Date(0));
        if (dob.getTime() !== 0 && dob.getMonth() === today.getMonth() && dob.getDate() === today.getDate()) {
          clientItems.push({
            id: `bday_${client.id}_${today.getFullYear()}`,
            type: 'birthday',
            title: 'Birthday Today!',
            description: `${client.name} is celebrating their birthday today.`,
            date: today,
            recordName: client.name,
            recordId: client.id,
            source: 'generated',
          });
        }
      }

      if (client.status === 'Lead') {
        // Stale leads (not contacted in 7+ days)
        if (client.lastContactDate) {
          const lastContact = safeParseDate(client.lastContactDate, today);
          const daysPassed = differenceInDays(today, startOfDay(lastContact));
          if (daysPassed >= 7) {
            clientItems.push({
              id: `lead_stale_${client.id}_${lastContact.toISOString()}`,
              type: 'lead_stale',
              title: 'Stale Lead',
              description: `${client.name} hasn't been contacted in ${daysPassed} days.`,
              date: lastContact,
              recordName: client.name,
              recordId: client.id,
              source: 'generated',
            });
          }
        }
      } else if (client.status !== 'Hold') {
        // Expiring members (0 to 3 days)
        if (client.membershipExpiry) {
          const expiryDate = safeParseDate(client.membershipExpiry, new Date(0));
          if (expiryDate.getTime() !== 0) {
            const daysToExpiry = differenceInDays(startOfDay(expiryDate), today);
            if (daysToExpiry >= 0 && daysToExpiry <= 3) {
              clientItems.push({
                id: `expiring_${client.id}_${expiryDate.toISOString()}`,
                type: 'member_expiring',
                title: 'Membership Expiring',
                description: `${client.name}'s membership expires ${daysToExpiry === 0 ? 'today' : `in ${daysToExpiry} days`}.`,
                date: expiryDate,
                recordName: client.name,
                recordId: client.id,
                source: 'generated',
              });
            }
          }
        }
      }

      perClientGeneratedNotifCache.set(client as object, { dayKey, items: clientItems });
      if (clientItems.length > 0) {
        generated.push(...clientItems);
      }
    });

    // Tasks due today or overdue
    tasks.forEach((task) => {
      if (task.status !== 'Completed') {
        const dueDate = safeParseDate(task.dueDate, today);
        const startOfDue = startOfDay(dueDate);

        if (isBefore(startOfDue, today) || isSameDay(startOfDue, today)) {
          const isOverdue = isBefore(startOfDue, today);
          generated.push({
            id: `task_${task.id}_${dueDate.toISOString()}`,
            type: 'task_due',
            title: isOverdue ? 'Overdue Task' : 'Task Due Today',
            description: task.title,
            date: dueDate,
            recordName: task.title,
            recordId: task.id,
            source: 'generated',
          });
        }
      }
    });

    // Pending booking requests
    pendingBookings.forEach((booking) => {
      const itemsList = Array.isArray(booking.items)
        ? booking.items
            .map((i: any) => i.packageName || i.name)
            .filter(Boolean)
            .join(', ')
        : booking.packageName || booking.type || 'Package Request';
      const priceText = typeof booking.totalPrice === 'number' ? ` (${booking.totalPrice} EGP)` : '';

      generated.push({
        id: `booking_req_${booking.id}`,
        type: 'booking_request',
        title: 'New Booking Request',
        description: `${booking.clientName || 'Client'} requested: ${itemsList}${priceText}`,
        date: safeParseDate(booking.createdAt, today),
        recordName: booking.clientName || 'Client',
        recordId: booking.id,
        source: 'generated',
      });
    });

    generated.sort((a, b) => b.date.getTime() - a.date.getTime());
    setNotifications([...userNotifications, ...systemNotifications, ...generated]);
  }, [sourceClients, tasks, pendingBookings, systemNotifications, userNotifications]);

  // Fast O(1) lookup maps for notification reconstruction
  const sourceClientByIdMap = useMemo(() => {
    const map = new Map<string, typeof sourceClients[0]>();
    for (const c of sourceClients) {
      if (c.id) map.set(c.id, c);
    }
    return map;
  }, [sourceClients]);

  const sourceTaskByIdMap = useMemo(() => {
    const map = new Map<string, typeof sourceTasks[0]>();
    for (const t of sourceTasks) {
      if (t.id) map.set(t.id, t);
    }
    return map;
  }, [sourceTasks]);

  const bookingByIdMap = useMemo(() => {
    const map = new Map<string, any>();
    for (const b of allBookings) {
      if (b.id) map.set(b.id, b);
    }
    return map;
  }, [allBookings]);

  const liveNotifByIdMap = useMemo(() => {
    const map = new Map<string, AppNotification>();
    for (const n of notifications) {
      if (n.id) map.set(n.id, n);
    }
    return map;
  }, [notifications]);

  // Helper to reconstruct a legacy dismissed notification ID that wasn't saved with full metadata yet
  const reconstructFromLegacyId = useCallback(
    (id: string): DismissedNotificationRecord | null => {
      const nowIso = new Date().toISOString();

      // 1. Check current notifications list first
      const liveMatch = liveNotifByIdMap.get(id);
      if (liveMatch) {
        return {
          id: liveMatch.id,
          type: liveMatch.type,
          title: liveMatch.title,
          description: liveMatch.description,
          date: liveMatch.date.toISOString(),
          dismissedAt: nowIso,
          recordName: liveMatch.recordName,
          recordId: liveMatch.recordId,
          source: liveMatch.source === 'system' ? 'system' : 'generated',
          data: liveMatch.data || {},
        };
      }

      // 2. Birthday: bday_<clientId>_<year>
      if (id.startsWith('bday_')) {
        const parts = id.split('_');
        const yearStr = parts[parts.length - 1];
        const clientId = parts.slice(1, parts.length - 1).join('_');
        const client = sourceClientByIdMap.get(clientId);
        if (client) {
          const dob = client.dateOfBirth ? safeParseDate(client.dateOfBirth) : new Date();
          const bdayDate = new Date(Number(yearStr) || new Date().getFullYear(), dob.getMonth(), dob.getDate());
          return {
            id,
            type: 'birthday',
            title: 'Birthday Today!',
            description: `${client.name} celebrated their birthday.`,
            date: isValid(bdayDate) ? bdayDate.toISOString() : nowIso,
            dismissedAt: nowIso,
            recordName: client.name,
            recordId: client.id,
            source: 'generated',
          };
        }
      }

      // 3. Stale lead: lead_stale_<clientId>_<isoDate>
      if (id.startsWith('lead_stale_')) {
        const rest = id.slice('lead_stale_'.length);
        const isoMatch = rest.match(/_(\d{4}-\d{2}-\d{2}.*)$/);
        const clientId = isoMatch ? rest.slice(0, rest.length - isoMatch[0].length) : rest;
        const dateIso = isoMatch ? isoMatch[1] : nowIso;
        const client = sourceClientByIdMap.get(clientId);
        const contactDate = safeParseDate(dateIso);
        const daysPassed = Math.max(7, differenceInDays(startOfDay(new Date()), startOfDay(contactDate)));
        return {
          id,
          type: 'lead_stale',
          title: 'Stale Lead',
          description: client
            ? `${client.name} hadn't been contacted in ${daysPassed} days.`
            : `Lead follow-up reminder (${clientId}).`,
          date: contactDate.toISOString(),
          dismissedAt: nowIso,
          recordName: client?.name || 'Lead',
          recordId: clientId,
          source: 'generated',
        };
      }

      // 4. Expiring member: expiring_<clientId>_<isoDate>
      if (id.startsWith('expiring_')) {
        const rest = id.slice('expiring_'.length);
        const isoMatch = rest.match(/_(\d{4}-\d{2}-\d{2}.*)$/);
        const clientId = isoMatch ? rest.slice(0, rest.length - isoMatch[0].length) : rest;
        const dateIso = isoMatch ? isoMatch[1] : nowIso;
        const client = sourceClientByIdMap.get(clientId);
        const expDate = safeParseDate(dateIso);
        return {
          id,
          type: 'member_expiring',
          title: 'Membership Expiring',
          description: client
            ? `${client.name}'s membership expiry alert (${format(expDate, 'MMM d, yyyy')}).`
            : `Membership expiry alert (${format(expDate, 'MMM d, yyyy')}).`,
          date: expDate.toISOString(),
          dismissedAt: nowIso,
          recordName: client?.name || 'Member',
          recordId: clientId,
          source: 'generated',
        };
      }

      // 5. Task due: task_<taskId>_<isoDate>
      if (id.startsWith('task_')) {
        const rest = id.slice('task_'.length);
        const isoMatch = rest.match(/_(\d{4}-\d{2}-\d{2}.*)$/);
        const taskId = isoMatch ? rest.slice(0, rest.length - isoMatch[0].length) : rest;
        const dateIso = isoMatch ? isoMatch[1] : nowIso;
        const task = sourceTaskByIdMap.get(taskId);
        const dueDate = safeParseDate(dateIso);
        return {
          id,
          type: 'task_due',
          title: 'Task Due',
          description: task ? task.title : `Task reminder (${format(dueDate, 'MMM d, yyyy')})`,
          date: dueDate.toISOString(),
          dismissedAt: nowIso,
          recordName: task?.title || 'Task',
          recordId: taskId,
          source: 'generated',
        };
      }

      // 6. Booking request: booking_req_<bookingId>
      if (id.startsWith('booking_req_')) {
        const bookingId = id.slice('booking_req_'.length);
        const booking = bookingByIdMap.get(bookingId);
        if (booking) {
          const itemsList = Array.isArray(booking.items)
            ? booking.items
                .map((i: any) => i.packageName || i.name)
                .filter(Boolean)
                .join(', ')
            : booking.packageName || booking.type || 'Package Request';
          const priceText = typeof booking.totalPrice === 'number' ? ` (${booking.totalPrice} EGP)` : '';
          return {
            id,
            type: 'booking_request',
            title: 'Booking Request',
            description: `${booking.clientName || 'Client'} requested: ${itemsList}${priceText}`,
            date: safeParseDate(booking.createdAt).toISOString(),
            dismissedAt: nowIso,
            recordName: booking.clientName || 'Client',
            recordId: booking.id,
            source: 'generated',
          };
        }
      }

      return null;
    },
    [liveNotifByIdMap, sourceClientByIdMap, sourceTaskByIdMap, bookingByIdMap]
  );

  const attemptedBackfillIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    attemptedBackfillIdsRef.current.clear();
  }, [currentUser?.id]);

  // Backfill any dismissed IDs that don't yet have full history records in historyMap (once per ID per session)
  useEffect(() => {
    if (!currentUser?.id) return;
    if (sourceClients.length === 0 && notifications.length === 0) return;

    let addedAny = false;
    const updatedMap = new Map(historyMap);

    // Only attempt backfill for up to the most recent 500 dismissed IDs to match the 500-item history cap
    const recentDismissedIds = Array.from(dismissedIds).slice(-500);
    recentDismissedIds.forEach((id) => {
      if (!updatedMap.has(id) && !attemptedBackfillIdsRef.current.has(id)) {
        attemptedBackfillIdsRef.current.add(id);
        const reconstructed = reconstructFromLegacyId(id);
        if (reconstructed) {
          updatedMap.set(id, reconstructed);
          addedAny = true;
        }
      }
    });

    // Also include systemNotifications that were marked readBy currentUser
    systemNotifications.forEach((sysNotif) => {
      const wasReadByUser =
        (sysNotif.readBy || []).includes(currentUser.id) && !restoredSystemIds.has(sysNotif.id);
      if (wasReadByUser && !updatedMap.has(sysNotif.id) && !attemptedBackfillIdsRef.current.has(sysNotif.id)) {
        attemptedBackfillIdsRef.current.add(sysNotif.id);
        updatedMap.set(sysNotif.id, {
          id: sysNotif.id,
          type: sysNotif.type,
          title: sysNotif.title,
          description: sysNotif.description,
          date: sysNotif.date.toISOString(),
          dismissedAt: sysNotif.date.toISOString(),
          recordName: sysNotif.recordName,
          recordId: sysNotif.recordId,
          source: 'system',
          data: sysNotif.data || {},
        });
        addedAny = true;
      }
    });

    if (addedAny) {
      setHistoryMap(updatedMap);
      const historyArray = Array.from(updatedMap.values()).slice(-40);
      localStorage.setItem(`crm_notifications_history_${currentUser.id}`, JSON.stringify(historyArray));
      scheduleUserNotificationSync(currentUser.id, { dismissedNotificationHistory: historyArray });
    }
  }, [
    currentUser?.id,
    dismissedIds,
    systemNotifications,
    restoredSystemIds,
    sourceClients.length,
    notifications.length,
    reconstructFromLegacyId,
  ]);

  const isNotificationDismissed = useCallback(
    (n: AppNotification) => {
      if (dismissedIds.has(n.id)) return true;
      if (n.source === 'system') {
        const inReadBy = (n.readBy || []).includes(currentUser?.id || '');
        if (inReadBy && !restoredSystemIds.has(n.id)) return true;
      }
      return false;
    },
    [dismissedIds, currentUser?.id, restoredSystemIds]
  );

  const activeNotifications = useMemo(() => {
    return notifications
      .filter((n) => !isNotificationDismissed(n))
      .map((n) => ({
        ...n,
        isDismissed: false,
        isRead:
          readIds.has(n.id) ||
          (n.source === 'system' && (n.readBy || []).includes(currentUser?.id || '')),
      }));
  }, [notifications, isNotificationDismissed, readIds, currentUser?.id]);

  const dismissedNotificationsList = useMemo(() => {
    const resultMap = new Map<string, AppNotification>();

    // 1. Add from saved historyMap (only those currently dismissed)
    historyMap.forEach((rec, id) => {
      const sysMatch = systemNotifications.find((s) => s.id === id);
      const isCurrentlyDismissed =
        dismissedIds.has(id) ||
        (sysMatch &&
          (sysMatch.readBy || []).includes(currentUser?.id || '') &&
          !restoredSystemIds.has(id));

      if (isCurrentlyDismissed) {
        resultMap.set(id, {
          id: rec.id,
          type: (rec.type as NotificationType) || 'system',
          title: rec.title,
          description: rec.description,
          date: safeParseDate(rec.date),
          dismissedAt: safeParseDate(rec.dismissedAt, safeParseDate(rec.date)),
          recordName: rec.recordName,
          recordId: rec.recordId,
          source: rec.source || 'generated',
          data: rec.data || {},
          isDismissed: true,
          isRead: true,
        });
      }
    });

    // 2. Also ensure any currently generated/system notification that is dismissed is included
    notifications.forEach((n) => {
      if (isNotificationDismissed(n) && !resultMap.has(n.id)) {
        const savedRec = historyMap.get(n.id);
        resultMap.set(n.id, {
          ...n,
          dismissedAt: savedRec ? safeParseDate(savedRec.dismissedAt) : n.date,
          isDismissed: true,
          isRead: true,
        });
      }
    });

    return Array.from(resultMap.values()).sort((a, b) => {
      const timeA = (a.dismissedAt || a.date).getTime();
      const timeB = (b.dismissedAt || b.date).getTime();
      return timeB - timeA;
    });
  }, [historyMap, dismissedIds, systemNotifications, currentUser?.id, restoredSystemIds, notifications, isNotificationDismissed]);

  const allNotificationsWithHistory = useMemo(() => {
    const combined = [...activeNotifications, ...dismissedNotificationsList];
    const seen = new Set<string>();
    return combined.filter((item) => {
      if (seen.has(item.id)) return false;
      seen.add(item.id);
      return true;
    });
  }, [activeNotifications, dismissedNotificationsList]);

  const unreadCount = useMemo(
    () => activeNotifications.filter((n) => !n.isRead).length,
    [activeNotifications]
  );

  const getNotificationDestination = (notification: AppNotification) => {
    switch (notification.type) {
      case 'booking_request':
      case 'class_booking_created':
        return {
          tab: 'bookings',
          clientId: notification.data?.clientId || notification.recordId,
        };
      case 'class_waitlist_joined':
        return {
          tab: 'class-manager',
          clientId: notification.data?.clientId,
        };
      case 'task_due':
        return {
          tab: 'tasks',
        };
      case 'lead_stale':
      case 'member_expiring':
      case 'birthday':
      case 'click_to_call':
        return {
          tab: 'clients',
          clientId: notification.recordId,
        };
      default:
        return {
          tab: 'dashboard',
          clientId: notification.data?.clientId,
        };
    }
  };

  // Broadcast unread badge counts to sidebar tabs (including the 'notifications' sidebar tab!)
  useEffect(() => {
    const unread = activeNotifications.filter((n) => !n.isRead);
    const tabCounts = unread.reduce<Record<string, number>>((counts, notification) => {
      const destination = getNotificationDestination(notification);
      counts[destination.tab] = (counts[destination.tab] || 0) + 1;
      return counts;
    }, {});

    tabCounts['notifications'] = unread.length;

    window.dispatchEvent(new CustomEvent('crm:notification-tab-counts', { detail: tabCounts }));
  }, [activeNotifications]);

  const persistDismissedState = useCallback(
    (nextDismissedIds: Set<string>, nextHistoryMap: Map<string, DismissedNotificationRecord>) => {
      if (!currentUser?.id) return;
      const dismissedArr = Array.from(nextDismissedIds).slice(-150);
      const historyArr = Array.from(nextHistoryMap.values()).slice(-40);

      try {
        localStorage.setItem(`crm_notifications_dismissed_${currentUser.id}`, JSON.stringify(dismissedArr));
        localStorage.setItem(`crm_notifications_history_${currentUser.id}`, JSON.stringify(historyArr));
      } catch {}

      scheduleUserNotificationSync(currentUser.id, {
        dismissedNotifications: dismissedArr,
        dismissedNotificationHistory: historyArr,
      });
    },
    [currentUser?.id, scheduleUserNotificationSync]
  );

  const dismissNotification = useCallback(
    (id: string, e?: React.MouseEvent) => {
      if (e) e.stopPropagation();
      if (!currentUser?.id) return;

      // Ephemeral per-user notifications (Click-to-Call): mark read in Firestore and cancel the request.
      const userNotif = userNotifications.find((n) => n.id === id);
      if (userNotif) {
        setUserNotifications((prev) => prev.filter((n) => n.id !== id));
        if (userNotif.type === 'click_to_call' && userNotif.data?.requestId) {
          void updateCallRequestStatus(userNotif.data.requestId, 'cancelled', { notificationId: id });
        } else {
          updateDoc(doc(db, 'notifications', id), {
            read: true,
            updatedAt: new Date().toISOString(),
          }).catch((err) => console.error('Failed to dismiss user notification:', err));
        }
        return;
      }

      const target =
        notifications.find((n) => n.id === id) ||
        activeNotifications.find((n) => n.id === id);

      const nowIso = new Date().toISOString();
      const record: DismissedNotificationRecord = target
        ? {
            id: target.id,
            type: target.type,
            title: target.title,
            description: target.description,
            date: target.date.toISOString(),
            dismissedAt: nowIso,
            recordName: target.recordName,
            recordId: target.recordId,
            source: target.source === 'system' ? 'system' : 'generated',
            data: target.data || {},
          }
        : reconstructFromLegacyId(id) || {
            id,
            type: 'system',
            title: 'Notification',
            description: '',
            date: nowIso,
            dismissedAt: nowIso,
            recordName: 'System',
            recordId: id,
            source: 'generated',
          };

      if (target?.source === 'system' || systemNotifications.some((s) => s.id === id)) {
        setRestoredSystemIds((prev) => {
          const next = new Set(prev);
          next.delete(id);
          localStorage.setItem(
            `crm_notifications_restored_sys_${currentUser.id}`,
            JSON.stringify(Array.from(next))
          );
          return next;
        });
        updateDoc(doc(db, 'systemNotifications', id), {
          readBy: arrayUnion(currentUser.id),
          updatedAt: nowIso,
        }).catch((err) => {
          console.error('Failed to mark system notification dismissed:', err);
        });
      }

      const nextDismissed = new Set(dismissedIds);
      nextDismissed.add(id);

      const nextHistory = new Map(historyMap);
      nextHistory.set(id, record);

      setDismissedIds(nextDismissed);
      setHistoryMap(nextHistory);
      persistDismissedState(nextDismissed, nextHistory);
    },
    [
      currentUser?.id,
      userNotifications,
      notifications,
      activeNotifications,
      reconstructFromLegacyId,
      systemNotifications,
      dismissedIds,
      historyMap,
      persistDismissedState,
    ]
  );

  const dismissAll = useCallback(() => {
    if (!currentUser?.id) return;
    const nowIso = new Date().toISOString();

    const nextDismissed = new Set(dismissedIds);
    const nextHistory = new Map(historyMap);

    activeNotifications.forEach((n) => {
      // Ephemeral Click-to-Call / per-user notifications: mark read in Firestore, skip history.
      if (n.source === 'user_notification') {
        if (n.type === 'click_to_call' && n.data?.requestId) {
          void updateCallRequestStatus(n.data.requestId, 'cancelled', { notificationId: n.id });
        } else {
          updateDoc(doc(db, 'notifications', n.id), { read: true, updatedAt: nowIso }).catch((err) =>
            console.error('Failed to mark user notification read:', err)
          );
        }
        return;
      }

      nextDismissed.add(n.id);
      nextHistory.set(n.id, {
        id: n.id,
        type: n.type,
        title: n.title,
        description: n.description,
        date: n.date.toISOString(),
        dismissedAt: nowIso,
        recordName: n.recordName,
        recordId: n.recordId,
        source: n.source === 'system' ? 'system' : 'generated',
        data: n.data || {},
      });

      if (n.source === 'system') {
        updateDoc(doc(db, 'systemNotifications', n.id), {
          readBy: arrayUnion(currentUser.id),
          updatedAt: nowIso,
        }).catch((err) => console.error('Failed to mark system notification read:', err));
      }
    });

    setRestoredSystemIds((prev) => {
      if (prev.size === 0) return prev;
      localStorage.setItem(`crm_notifications_restored_sys_${currentUser.id}`, JSON.stringify([]));
      return new Set();
    });

    setUserNotifications([]);
    setDismissedIds(nextDismissed);
    setHistoryMap(nextHistory);
    persistDismissedState(nextDismissed, nextHistory);
  }, [currentUser?.id, dismissedIds, historyMap, activeNotifications, persistDismissedState]);

  const restoreNotification = useCallback(
    (id: string, e?: React.MouseEvent) => {
      if (e) e.stopPropagation();
      if (!currentUser?.id) return;

      const nextDismissed = new Set(dismissedIds);
      nextDismissed.delete(id);

      const sysMatch = systemNotifications.find((s) => s.id === id);
      if (sysMatch) {
        setRestoredSystemIds((prev) => {
          const next = new Set(prev);
          next.add(id);
          localStorage.setItem(
            `crm_notifications_restored_sys_${currentUser.id}`,
            JSON.stringify(Array.from(next))
          );
          return next;
        });
        updateDoc(doc(db, 'systemNotifications', id), {
          readBy: arrayRemove(currentUser.id),
          updatedAt: new Date().toISOString(),
        }).catch((err) => {
          console.error('Failed to restore system notification:', err);
        });
      }

      setDismissedIds(nextDismissed);
      persistDismissedState(nextDismissed, historyMap);
    },
    [currentUser?.id, dismissedIds, systemNotifications, historyMap, persistDismissedState]
  );

  const restoreAllDismissed = useCallback(() => {
    if (!currentUser?.id) return;

    const sysIds = systemNotifications.map((s) => s.id);
    if (sysIds.length > 0) {
      setRestoredSystemIds((prev) => {
        const next = new Set(prev);
        sysIds.forEach((id) => next.add(id));
        localStorage.setItem(
          `crm_notifications_restored_sys_${currentUser.id}`,
          JSON.stringify(Array.from(next))
        );
        return next;
      });
      systemNotifications
        .filter((s) => (s.readBy || []).includes(currentUser.id))
        .forEach((s) => {
          updateDoc(doc(db, 'systemNotifications', s.id), {
            readBy: arrayRemove(currentUser.id),
            updatedAt: new Date().toISOString(),
          }).catch(() => {});
        });
    }

    const emptyDismissed = new Set<string>();
    setDismissedIds(emptyDismissed);
    persistDismissedState(emptyDismissed, historyMap);
  }, [currentUser?.id, systemNotifications, historyMap, persistDismissedState]);

  const markAsRead = useCallback(
    (id: string) => {
      if (!currentUser?.id) return;
      const userNotifMatch = userNotifications.find((n) => n.id === id);
      if (userNotifMatch) {
        setUserNotifications((prev) => prev.filter((n) => n.id !== id));
        updateDoc(doc(db, 'notifications', id), {
          read: true,
          updatedAt: new Date().toISOString(),
        }).catch(() => {});
      }
      setReadIds((prev) => {
        if (prev.has(id)) return prev;
        const next = new Set(prev);
        next.add(id);
        const capped = Array.from(next).slice(-150);
        try {
          localStorage.setItem(`crm_notifications_read_${currentUser.id}`, JSON.stringify(capped));
        } catch {}
        scheduleUserNotificationSync(currentUser.id, { readNotifications: capped });
        return next;
      });
    },
    [currentUser?.id, scheduleUserNotificationSync, userNotifications]
  );

  const markAllAsRead = useCallback(() => {
    if (!currentUser?.id) return;
    const nowIso = new Date().toISOString();
    const userNotifIdsToClear: string[] = [];
    activeNotifications.forEach((n) => {
      if (n.source === 'user_notification') {
        userNotifIdsToClear.push(n.id);
        updateDoc(doc(db, 'notifications', n.id), { read: true, updatedAt: nowIso }).catch(() => {});
      }
    });
    if (userNotifIdsToClear.length > 0) {
      setUserNotifications((prev) => prev.filter((u) => !userNotifIdsToClear.includes(u.id)));
    }
    setReadIds((prev) => {
      const next = new Set(prev);
      activeNotifications.forEach((n) => next.add(n.id));
      const capped = Array.from(next).slice(-150);
      try {
        localStorage.setItem(`crm_notifications_read_${currentUser.id}`, JSON.stringify(capped));
      } catch {}
      scheduleUserNotificationSync(currentUser.id, { readNotifications: capped });
      return next;
    });
  }, [currentUser?.id, activeNotifications, scheduleUserNotificationSync]);

  // Opening a notification navigates to its record and marks it as read,
  // WITHOUT dismissing it and WITHOUT polluting searchQuery (which previously wiped client notifications!).
  const handleNotificationClick = useCallback(
    (notification: AppNotification) => {
      // Click-to-Call: tapping the notification on the logged-in mobile device dials the lead immediately.
      if (notification.type === 'click_to_call' && notification.data?.phoneNumber) {
        const requestId: string = notification.data.requestId || `call_${currentUser?.id || ''}`;
        setUserNotifications((prev) => prev.filter((n) => n.id !== notification.id));
        void updateCallRequestStatus(requestId, 'dialing', { notificationId: notification.id });
        triggerLocalDeviceDialer(notification.data.phoneNumber, notification.recordName, requestId);
        return;
      }

      const destination = getNotificationDestination(notification);
      clearHeaderSearch();
      setActiveTab(destination.tab);
      if (destination.tab === 'clients' && destination.clientId) {
        setActiveClientId(destination.clientId);
      }
      markAsRead(notification.id);
    },
    [currentUser?.id, clearHeaderSearch, setActiveTab, setActiveClientId, markAsRead]
  );

  const value = useMemo<NotificationsContextValue>(
    () => ({
      notifications,
      activeNotifications,
      dismissedNotificationsList,
      allNotificationsWithHistory,
      unreadCount,
      dismissNotification,
      dismissAll,
      restoreNotification,
      restoreAllDismissed,
      handleNotificationClick,
      markAsRead,
      markAllAsRead,
    }),
    [
      notifications,
      activeNotifications,
      dismissedNotificationsList,
      allNotificationsWithHistory,
      unreadCount,
      dismissNotification,
      dismissAll,
      restoreNotification,
      restoreAllDismissed,
      handleNotificationClick,
      markAsRead,
      markAllAsRead,
    ]
  );

  return <NotificationsContext.Provider value={value}>{children}</NotificationsContext.Provider>;
}

export function useNotifications() {
  const ctx = useContext(NotificationsContext);
  if (!ctx) {
    throw new Error('useNotifications must be used within a NotificationsProvider');
  }
  return ctx;
}

