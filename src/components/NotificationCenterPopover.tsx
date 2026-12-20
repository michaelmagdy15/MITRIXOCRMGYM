import React, { useState, useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { Bell, BellRing, Check, History, Loader2, X } from 'lucide-react';
import { format } from 'date-fns';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { useAuth } from '../contexts/AuthContext';
import { useAppNavigationActions } from '../contexts/AppNavigationContext';
import { getNotificationTypeMeta, useNotifications } from './NotificationCenter';
import {
  getCurrentDeviceWebPushStatus,
  isWebPushSupported,
  subscribeAndSaveWebPush,
} from '../services/webPushService';

export function NotificationCenter() {
  const { setActiveTab } = useAppNavigationActions();
  const { currentUser } = useAuth();
  const {
    activeNotifications,
    dismissedNotificationsList,
    unreadCount,
    dismissNotification,
    dismissAll,
    handleNotificationClick,
    markAllAsRead,
  } = useNotifications();

  const [isOpen, setIsOpen] = useState(false);
  const [panelStyle, setPanelStyle] = useState<React.CSSProperties>({});
  const [webPushSupported, setWebPushSupported] = useState(false);
  const [webPushSubscribed, setWebPushSubscribed] = useState(true);
  const [isEnablingPush, setIsEnablingPush] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen || !currentUser?.id) return;
    if (!isWebPushSupported()) {
      setWebPushSupported(false);
      return;
    }
    setWebPushSupported(true);
    let cancelled = false;
    void getCurrentDeviceWebPushStatus().then((status) => {
      if (!cancelled) {
        setWebPushSubscribed(status.subscribed);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [isOpen, currentUser?.id]);

  const handleEnableWebPush = async () => {
    if (!currentUser?.id || isEnablingPush) return;
    setIsEnablingPush(true);
    try {
      const res = await subscribeAndSaveWebPush({
        userId: currentUser.id,
        clientRecordId: currentUser.clientDocId || currentUser.clientRecordId || undefined,
        requestPermission: true,
      });
      if (res.subscribed) {
        setWebPushSubscribed(true);
        toast.success('Home Screen push notifications enabled on this device!');
      } else if (res.permission === 'denied') {
        toast.error('Notifications are blocked in browser settings. Allow notifications for this site and retry.');
      } else {
        toast.warning(res.reason || 'Could not enable Home Screen push on this browser.');
      }
    } finally {
      setIsEnablingPush(false);
    }
  };

  const updatePanelPosition = useCallback(() => {
    const triggerEl = dropdownRef.current;
    if (!triggerEl || typeof window === 'undefined') return;
    const rect = triggerEl.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const top = Math.max(Math.round(rect.bottom + 8), 56);
    const maxHeight = Math.max(220, vh - top - 16);

    if (vw < 768) {
      setPanelStyle({
        position: 'fixed',
        top: `${top}px`,
        left: '12px',
        right: '12px',
        width: 'auto',
        maxHeight: `${maxHeight}px`,
      });
      return;
    }

    const panelWidth = Math.min(384, vw - 24);
    const rightOffset = Math.max(12, Math.round(vw - rect.right));
    const wouldOverflowLeft = vw - rightOffset - panelWidth < 12;

    setPanelStyle(
      wouldOverflowLeft
        ? {
            position: 'fixed',
            top: `${top}px`,
            left: `${Math.max(12, Math.round(rect.left))}px`,
            width: `${panelWidth}px`,
            maxHeight: `${maxHeight}px`,
          }
        : {
            position: 'fixed',
            top: `${top}px`,
            right: `${rightOffset}px`,
            width: `${panelWidth}px`,
            maxHeight: `${maxHeight}px`,
          }
    );
  }, []);

  // Anchor, reposition, Escape-close, and click-outside for portalled panel
  useEffect(() => {
    if (!isOpen) return;
    updatePanelPosition();

    const handleResize = () => updatePanelPosition();
    const handleScroll = (event: Event) => {
      if (panelRef.current && event.target instanceof Node && panelRef.current.contains(event.target)) {
        return;
      }
      updatePanelPosition();
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsOpen(false);
      }
    };
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      const insideTrigger = Boolean(dropdownRef.current?.contains(target));
      const insidePanel = Boolean(panelRef.current?.contains(target));
      if (!insideTrigger && !insidePanel) {
        setIsOpen(false);
      }
    };

    window.addEventListener('resize', handleResize);
    window.addEventListener('scroll', handleScroll, true);
    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handleClickOutside);
    return () => {
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('scroll', handleScroll, true);
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isOpen, updatePanelPosition]);

  return (
    <div className="relative" ref={dropdownRef}>
      <Button
        variant="ghost"
        size="icon"
        className="relative h-8 w-8 sm:h-10 sm:w-10 rounded-full"
        onClick={() => setIsOpen(prev => !prev)}
        title="Notifications"
        aria-expanded={isOpen}
        aria-haspopup="dialog"
      >
        <Bell className="h-4 w-4 sm:h-5 sm:w-5" />
        {unreadCount > 0 && (
          <motion.span
            key={unreadCount > 99 ? '99+' : unreadCount}
            initial={{ scale: 0.5, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ type: 'spring', stiffness: 520, damping: 24 }}
            className="absolute top-1 right-1 flex h-4 min-w-4 px-1 items-center justify-center rounded-full bg-destructive text-[9px] font-bold text-destructive-foreground ring-1 ring-background"
          >
            {unreadCount > 99 ? '99+' : unreadCount}
          </motion.span>
        )}
      </Button>

      {typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {isOpen && (
              <>
                <motion.div
                  key="notif-backdrop"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.16, ease: [0.23, 1, 0.32, 1] }}
                  className="fixed inset-0 z-[90] bg-black/45 backdrop-blur-[2px] md:bg-transparent md:backdrop-blur-none"
                  onClick={() => setIsOpen(false)}
                  aria-hidden="true"
                />
                <motion.div
                  key="notif-panel"
                  ref={panelRef}
                  role="dialog"
                  aria-label="Notifications"
                  style={panelStyle}
                  initial={{ opacity: 0, scale: 0.94, y: -8 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.96, y: -6 }}
                  transition={{ type: 'spring', stiffness: 460, damping: 32, mass: 0.8 }}
                  className="z-[100] origin-top-right flex flex-col rounded-2xl border border-border bg-popover text-popover-foreground shadow-2xl overflow-hidden"
                >
              <div className="shrink-0 flex items-center justify-between gap-2 px-4 py-3 border-b border-border bg-muted/40">
                <div className="flex items-center gap-2 min-w-0">
                  <h3 className="font-semibold text-sm">Notifications</h3>
                  {unreadCount > 0 ? (
                    <Badge variant="secondary" className="text-[10px] px-1.5 py-0 h-4">
                      {unreadCount} unread
                    </Badge>
                  ) : activeNotifications.length > 0 ? (
                    <Badge variant="outline" className="text-[10px] px-1.5 py-0 h-4 text-muted-foreground">
                      {activeNotifications.length} read
                    </Badge>
                  ) : null}
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {unreadCount > 0 && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2 text-xs text-primary hover:text-primary"
                      onClick={markAllAsRead}
                    >
                      Mark all read
                    </Button>
                  )}
                  {activeNotifications.length > 0 && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
                      onClick={dismissAll}
                    >
                      Dismiss all <Check className="ml-1 h-3 w-3" />
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8 text-muted-foreground hover:text-foreground shrink-0"
                    aria-label="Close notifications"
                    onClick={() => setIsOpen(false)}
                  >
                    <X className="h-4 w-4" />
                  </Button>
                </div>
              </div>

              <div className="min-h-0 shrink overflow-y-auto no-scrollbar md:max-h-[380px]">
                {webPushSupported && !webPushSubscribed && currentUser?.id && (
                  <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 bg-emerald-500/10 border-b border-emerald-500/20">
                    <div className="flex items-center gap-2 min-w-0">
                      <BellRing className="h-4 w-4 text-emerald-500 shrink-0" />
                      <span className="text-[11px] font-semibold text-foreground truncate">
                        Enable Home Screen alerts on this device
                      </span>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      disabled={isEnablingPush}
                      onClick={() => void handleEnableWebPush()}
                      className="h-7 px-2.5 text-[11px] font-bold bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg shrink-0 gap-1"
                    >
                      {isEnablingPush ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
                      Enable
                    </Button>
                  </div>
                )}
                {activeNotifications.length === 0 ? (
                  <div className="p-8 text-center text-muted-foreground text-sm flex flex-col items-center">
                    <Bell className="h-8 w-8 opacity-20 mb-2" />
                    <p>You have no active notifications.</p>
                    {dismissedNotificationsList.length > 0 && (
                      <p className="text-xs text-muted-foreground/70 mt-1">
                        {dismissedNotificationsList.length} saved in dismissed history
                      </p>
                    )}
                  </div>
                ) : (
                  <div className="divide-y divide-border">
                    {activeNotifications.map((notification) => {
                      const meta = getNotificationTypeMeta(notification.type);
                      return (
                        <div
                          key={notification.id}
                          className={`flex flex-col p-3 sm:p-4 hover:bg-muted/50 cursor-pointer transition-colors ${
                            !notification.isRead ? 'bg-primary/[0.03]' : ''
                          }`}
                          onClick={() => {
                            handleNotificationClick(notification);
                            setIsOpen(false);
                          }}
                        >
                          <div className="flex justify-between items-start gap-2">
                            <div className="flex items-start gap-3 min-w-0">
                              <div className="mt-0.5 rounded-full bg-background p-1.5 shadow-sm border shrink-0">
                                {meta.icon}
                              </div>
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 mb-1">
                                  {!notification.isRead && (
                                    <span className="h-2 w-2 rounded-full bg-primary shrink-0" />
                                  )}
                                  <p className="text-sm font-medium leading-none truncate">
                                    {notification.title}
                                  </p>
                                </div>
                                <p className="text-xs text-muted-foreground line-clamp-2">
                                  {notification.description}
                                </p>
                                <p className="text-[10px] text-muted-foreground/70 mt-1">
                                  {format(notification.date, 'MMM d, yyyy')}
                                </p>
                              </div>
                            </div>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-6 w-6 text-muted-foreground hover:text-destructive shrink-0"
                              title="Dismiss notification (saves to history)"
                              onClick={(e) => dismissNotification(notification.id, e)}
                            >
                              <X className="h-3 w-3" />
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="shrink-0 p-2.5 border-t border-border bg-muted/20 flex items-center justify-between gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  className="w-full text-xs font-medium justify-center gap-1.5 h-8"
                  onClick={() => {
                    setActiveTab('notifications');
                    setIsOpen(false);
                  }}
                >
                  <History className="h-3.5 w-3.5" />
                  View All Notifications & Dismissed History ({activeNotifications.length + dismissedNotificationsList.length})
                </Button>
              </div>
                </motion.div>
              </>
            )}
          </AnimatePresence>,
          document.body
        )}
    </div>
  );
}

export default NotificationCenter;
