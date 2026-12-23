import React, { useState, useEffect, useMemo } from 'react';
import { Client } from '../types';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { QRCodeSVG } from 'qrcode.react';
import { db, getTenantId } from '../firebase';
import { collection, query, where, getDocs, orderBy, limit, onSnapshot } from 'firebase/firestore';
import { format, parseISO, differenceInDays, differenceInCalendarDays, isToday, startOfDay } from 'date-fns';
import { safeFormatDate, toValidDate } from '../utils/dateUtils';
import { generateICSCalendar, downloadICS, CalendarEvent } from '../utils/calendarSync';
import { toast } from 'sonner';
import { 
  Sparkles, Calendar, CheckCircle2, Trophy, Activity, Dumbbell, Award, Users, UserPlus,
  ShoppingBag, Bell, Clock, Flame, ChevronRight, MapPin, Zap, User, 
  TrendingUp, Star, Timer, Target, Coins, AlertCircle, Lock, Maximize2, Minimize2, CalendarPlus,
  BellRing, Download, Smartphone, X, Megaphone, ExternalLink, Camera, MessageCircle
} from 'lucide-react';
import { openWhatsAppChat } from '../utils/whatsappTemplates';
import { useTheme } from '../contexts/ThemeContext';
import { useSettings } from '../contexts/SettingsContext';
import { useLanguage } from '../contexts/LanguageContext';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter, DialogTrigger } from '@/components/ui/dialog';
import { isRunningInNativeApp } from '../utils/nativeBridge';
import { SectionHeader } from './components/SectionHeader';
import { EmptyState } from './components/EmptyState';
import { Skeleton, SkeletonCard } from './components/Skeleton';
import { MemberAccountLinkCard } from './components/MemberAccountLinkCard';
import { MemberBenefitsWallet } from '../components/member/MemberBenefitsWallet';
import { SessionRatingDialog } from './components/SessionRatingDialog';
import { getPreferredMemberCode } from '../constants';
import { pickBestStrikeActivePackage } from '../utils/strikeActivePackage';
import { resolveMemberPhotoUrl, getMemberPhotoFallbackUrl } from '../services/storageService';
import { triggerHaptic } from '../utils/haptics';
import { AppleBottomSheet } from './components/AppleBottomSheet';
import { motion } from 'motion/react';

const BoxingGlovesIcon = ({ className }: { className?: string }) => (
  <svg
    viewBox="0 0 122.88 117.44"
    fill="currentColor"
    className={className}
  >
    <g>
      <path d="M21.86,19.78c2.94-2.56,6.34-4.67,10.2-6.3l-2.53-2.45c-3.63-0.09-5.12,0.47-8.62,3.17c-1.23,0.95-2.47,1.99-3.7,3.11 c-1.62,2.11-3.23,2.44-4.85,0.79l-0.88-0.79c-0.88-1.43-1.04-3,1.32-5.11l3.98-3.13c1.79-1.41,3.5-3.24,5.9-3.37 c0.44-0.03,0.91-0.01,1.38,0.05l-1.42-1.37c-0.57-0.45-1.15-0.81-1.75-1.07c-0.59-0.25-1.2-0.41-1.82-0.44 c-2.1-0.12-5.32,1.95-8.36,4.68c-3.69,3.31-6.97,7.49-7.68,9.98c-1.13,3.94,3.89,8.28,8.1,11.92c0.58,0.5,1.14,0.99,1.67,1.46 c2.24-4.06,5-7.53,8.26-10.42C21.32,20.24,21.59,20.01,21.86,19.78L21.86,19.78z M102.99,95.63c2.44-3.04,4.42-6.52,5.89-10.44 l2.55,2.43c0.24,3.62-0.27,5.14-2.82,8.74c-0.9,1.27-1.89,2.54-2.96,3.82c-2.04,1.7-2.31,3.33-0.6,4.87l0.83,0.85 c1.46,0.82,3.04,0.93,5.05-1.52l2.97-4.1c1.34-1.84,3.1-3.63,3.14-6.03c0.01-0.44-0.03-0.91-0.11-1.38l1.43,1.37 c0.47,0.55,0.85,1.12,1.13,1.71c0.28,0.58,0.46,1.18,0.52,1.81c0.2,2.09-1.74,5.4-4.34,8.54c-3.17,3.82-7.21,7.26-9.67,8.07 c-3.89,1.29-8.43-3.56-12.23-7.63c-0.52-0.56-1.03-1.1-1.53-1.62c3.97-2.4,7.32-5.29,10.09-8.66 C102.55,96.19,102.78,95.91,102.99,95.63L102.99,95.63z M75.6,69.87c0.36-0.7,0.09-1.56-0.61-1.92s-1.56-0.09-1.92,0.61 c-0.86,1.66-1.84,3.18-2.97,4.53c-1.12,1.33-2.39,2.49-3.84,3.46c-0.66,0.44-0.83,1.32-0.4,1.98c0.44,0.66,1.32,0.83,1.98,0.4 c1.69-1.12,3.16-2.47,4.44-4C73.55,73.42,74.64,71.72,75.6,69.87L75.6,69.87z M81.27,75.11c0.36-0.7,0.09-1.56-0.61-1.92 c-0.7-0.36-1.56-0.09-1.92,0.61c-0.86,1.66-1.84,3.18-2.97,4.53c-1.12,1.33-2.39,2.49-3.84,3.46c-0.66,0.44-0.83,1.32-0.4,1.98 c0.44,0.66,1.32,0.83,1.98,0.4c1.69-1.12,3.16-2.47,4.44-4C79.22,78.66,80.32,76.96,81.27,75.11L81.27,75.11z M92.67,68.4 c-1.54-2.57-3.1-4.77-4.67-6.61l-0.18-0.21c-1.93-3.05-3.32-6.1-1.89-7.18l0,0c0.92-0.69,2.3-0.77,3.76-0.51 c2.17,0.38,4.4,1.49,5.76,2.5c1.77,1.33,3.38,3.05,4.76,4.9c1.65,2.2,2.97,4.57,3.88,6.66c0.92,2.14,1.61,4.44,2.06,6.91 c0.43,2.41,0.62,4.98,0.56,7.73c-1.43,4.26-3.43,8.06-6.03,11.38c-0.19,0.24-0.39,0.48-0.59,0.71c-3,3.49-6.72,6.33-11.1,8.57l0,0 c-0.05,0.03-0.1,0.06-0.15,0.09c-0.54-0.02-1.09-0.05-1.65-0.1c-0.96-0.08-1.9-0.19-2.82-0.34c-3.02-0.5-5.59-1.3-8.03-2.42 c-2.47-1.13-4.82-2.57-7.4-4.32c-1.26-0.85-2.51-1.78-3.75-2.78c-1.24-0.99-2.42-2.03-3.55-3.11h0c-2.46-2.57-4.17-5.07-5.17-7.51 c-0.97-2.37-1.26-4.69-0.9-6.97c0.34-2.12,1.6-4.66,3.24-7.1c2.09-3.13,4.75-6.06,6.86-7.86c0.91-0.77,1.8-1.43,2.68-1.95 c2.86-1.71,5.75-2.25,8.6-1.53c2.91,0.73,5.86,2.77,8.8,6.18c1.24,1.98,2.63,3.83,3.67,5.24c0.29,0.38,0.54,0.72,0.93,1.26 c0.46,0.64,1.35,0.79,1.99,0.32C92.94,69.9,93.1,69.04,92.67,68.4L92.67,68.4z M82.75,56.96c-1.7-1.16-3.41-1.95-5.14-2.38 c-3.62-0.91-7.22-0.26-10.76,1.86c-1.05,0.63-2.07,1.37-3.08,2.23c-2.27,1.94-5.14,5.1-7.38,8.45c-1.84,2.75-3.28,5.67-3.69,8.25 c-0.44,2.79-0.09,5.61,1.09,8.48c1.14,2.79,3.06,5.6,5.79,8.45l0.04,0.04l0,0c-1.23,1.17-2.47,2.26,3.74,3.28 c1.25,1.01,2.57,1.98,3.94,2.91c2.71,1.84,5.19,3.36,7.82,4.56c2.66,1.21,5.45,2.09,8.75,2.64c1.05,0.17,2.07,0.3,3.06,0.38 c0.77,0.06,1.56,0.1,2.36,0.11c0.75,0.75,1.55,1.6,2.38,2.49c4.37,4.67,9.59,10.24,15.21,8.38c2.93-0.97,7.52-4.78,10.98-8.96 c3.03-3.66,5.27-7.7,4.99-10.62c-0.1-0.98-0.36-1.9-0.78-2.77c-0.4-0.84-0.94-1.63-1.59-2.38l0,0c-0.03-0.03-0.06-0.07-0.09-0.1 l-10.84-10.36c0.02-2.64-0.19-5.14-0.61-7.51c-0.48-2.67-1.23-5.18-2.25-7.53c-0.99-2.29-2.43-4.87-4.21-7.26 c-1.53-2.05-3.33-3.97-5.33-5.47c-1.64-1.23-4.35-2.57-6.97-3.03c-2.16-0.38-4.32-0.19-5.97,1.05l0,0l0,0 C82.67,53.28,82.36,55.01,82.75,56.96L82.75,56.96z M48.69,46.14c0.69-0.39,1.56-0.15,1.95,0.54c0.39,0.69,0.15,1.56-0.54,1.95 c-1.62,0.92-3.1,1.96-4.41,3.15c-1.29,1.17-2.4,2.48-3.3,3.97c-0.41,0.67-1.29,0.89-1.96,0.48c-0.67-0.41-0.89-1.29-0.48-1.96 c1.06-1.73,2.34-3.25,3.82-4.6C45.22,48.33,46.88,47.17,48.69,46.14L48.69,46.14z M43.22,40.68c0.69-0.39,1.56-0.15,1.95,0.54 c0.39,0.69,0.15,1.56-0.54,1.95c-1.62,0.92-3.1,1.96-4.41,3.15c-1.29,1.17-2.4,2.48-3.3,3.97c-0.41,0.67-1.29,0.89-1.96,0.48 c-0.67-0.41-0.89-1.29-0.48-1.96c1.06-1.73,2.34-3.25,3.82-4.6C39.76,42.86,41.41,41.7,43.22,40.68L43.22,40.68z M49.48,29.03 c2.63,1.44,4.89,2.91,6.79,4.41l0.21,0.17c3.12,1.8,6.23,3.07,7.25,1.61l0,0c0.66-0.95,0.68-2.33,0.36-3.77 c-0.47-2.15-1.66-4.34-2.72-5.65c-1.39-1.72-3.18-3.26-5.08-4.57c-2.27-1.56-4.68-2.79-6.81-3.61c-2.18-0.84-4.5-1.44-6.99-1.78 c-2.43-0.34-5.01-0.42-7.74-0.25c-4.2,1.6-7.92,3.75-11.13,6.47c-0.23,0.2-0.46,0.41-0.68,0.62c-3.37,3.14-6.06,6.96-8.12,11.43 l0,0c-0.02,0.05-0.05,0.1-0.08,0.15c0.04,0.54,0.09,1.09,0.16,1.64c0.12,0.96,0.27,1.89,0.46,2.8c0.62,3,1.52,5.53,2.73,7.92 c1.22,2.42,2.76,4.72,4.61,7.22c0.9,1.22,1.88,2.44,2.92,3.64c1.04,1.2,2.12,2.34,3.24,3.42h0c2.66,2.35,5.23,3.97,7.71,4.87 c2.41,0.88,4.74,1.08,7,0.63c2.11-0.42,4.59-1.79,6.97-3.52c3.04-2.21,5.87-4.99,7.58-7.16c0.74-0.94,1.35-1.86,1.85-2.76 c1.6-2.93,2.02-5.83,1.19-8.65c-0.85-2.88-2.99-5.75-6.52-8.55c-2.03-1.16-3.93-2.47-5.38-3.47c-0.39-0.27-0.74-0.51-1.3-0.88 c-0.66-0.44-0.84-1.32-0.4-1.98C47.97,28.81,48.83,28.62,49.48,29.03L49.48,29.03z M61.3,38.48c1.22,1.65,2.08,3.33,2.58,5.04 c1.05,3.58,0.55,7.21-1.43,10.82c-0.58,1.07-1.29,2.12-2.1,3.16c-1.85,2.35-4.89,5.34-8.15,7.71c-2.68,1.95-5.54,3.5-8.1,4.01 c-2.77,0.55-5.61,0.31-8.52-0.75c-2.83-1.03-5.72-2.84-8.67-5.46l-0.04-0.04l0,0c-1.22-1.18-2.36-2.38-3.42-3.6 c-1.06-1.21-2.08-2.49-3.06-3.82c-1.94-2.63-3.56-5.06-4.87-7.64c-1.32-2.61-2.31-5.37-2.98-8.64c-0.21-1.04-0.38-2.05-0.5-3.04 c-0.09-0.77-0.16-1.55-0.2-2.35c-0.77-0.72-1.66-1.49-2.58-2.28c-4.84-4.19-10.61-9.18-8.98-14.86c0.85-2.96,4.48-7.7,8.52-11.32 c3.53-3.17,7.49-5.57,10.42-5.4c0.99,0.06,1.92,0.29,2.8,0.67c0.85,0.37,1.67,0.87,2.44,1.49l0,0c0.03,0.03,0.07,0.06,0.1,0.09 l10.78,10.42c2.64-0.12,5.15-0.01,7.53,0.32c2.69,0.37,5.22,1.03,7.62,1.95c2.33,0.9,4.96,2.23,7.42,3.92 c2.11,1.45,4.09,3.17,5.67,5.11c1.3,1.59,2.74,4.24,3.31,6.85c0.47,2.15,0.36,4.31-0.81,6l0,0l0,0 C64.98,38.41,63.27,38.79,61.3,38.48L61.3,38.48z" />
    </g>
  </svg>
);

// ─── Helper: Get time-based greeting ───
function getGreeting(): { text: string; emoji: string } {
  const hour = new Date().getHours();
  if (hour < 6) return { text: 'Good Night', emoji: '🌙' };
  if (hour < 12) return { text: 'Good Morning', emoji: '☀️' };
  if (hour < 17) return { text: 'Good Afternoon', emoji: '🌤️' };
  if (hour < 21) return { text: 'Good Evening', emoji: '🌅' };
  return { text: 'Good Night', emoji: '🌙' };
}

// ─── Helper: Calculate streak from attendance records ───
function calculateStreak(records: { date: string }[]): { current: number; best: number } {
  if (!records.length) return { current: 0, best: 0 };
  
  // Get unique dates, sorted descending
  const dateStrings: string[] = records.map(r => {
    try { return startOfDay(parseISO(r.date)).toISOString(); } catch { return ''; }
  }).filter(d => d !== '');
  const uniqueDates = [...new Set(dateStrings)].sort().reverse();
  
  if (uniqueDates.length === 0) return { current: 0, best: 0 };
  
  // Calculate current streak (from today backwards)
  const today = startOfDay(new Date());
  let current = 0;
  let checkDate = today;
  
  for (const dateStr of uniqueDates) {
    const d = new Date(dateStr);
    const diff = differenceInDays(checkDate, d);
    if (diff <= 1) {
      current++;
      checkDate = d;
    } else {
      break;
    }
  }
  
  // Calculate best streak
  let best = 1;
  let tempStreak = 1;
  for (let i = 1; i < uniqueDates.length; i++) {
    const prev = new Date(uniqueDates[i - 1]!);
    const curr = new Date(uniqueDates[i]!);
    const diff = differenceInDays(prev, curr);
    if (diff === 1) {
      tempStreak++;
      best = Math.max(best, tempStreak);
    } else {
      tempStreak = 1;
    }
  }
  best = Math.max(best, current);
  
  return { current, best };
}

const getClientTierBadge = (client?: Client | null): string => {
  if (!client) return 'Adult';
  const packages: any[] = Array.isArray(client.packages) ? client.packages : [];
  const activePackage = pickBestStrikeActivePackage(packages) || packages[0];
  const raw = [
    activePackage?.tier,
    activePackage?.category,
    activePackage?.type,
    activePackage?.name,
    activePackage?.packageName,
    client.packageType,
    (client as any).memberCategory,
    (client as any).category
  ].filter(Boolean).join(' ').toLowerCase();

  if (raw.includes('kids pro') || raw.includes('kid pro')) return 'Kids Pro';
  if (raw.includes('junior')) return 'Juniors';
  if (raw.includes('kid')) return 'Kids';
  return 'Adult';
};

interface QuickShortcut {
  icon: React.ReactNode;
  label: string;
  action: () => void;
  color: string;
}

interface Announcement {
  id: string;
  title: string;
  body: string;
  imageUrl?: string;
  linkUrl?: string;
  priority?: number;
  startDate?: string;
  endDate?: string;
  createdAt?: string;
  isActive?: boolean;
  createdBy?: string;
  createdByName?: string;
}

export default function MemberHome({ client, linkedClients, onSelectClient, onSwitchToStore, onNavigate, onClientLinked }: { 
  client: Client | null; 
  linkedClients?: Client[];
  onSelectClient?: (client: Client) => void;
  onSwitchToStore?: () => void;
  onNavigate?: (tab: string) => void;
  onClientLinked?: (newClient: Client) => void;
}) {
  const { theme } = useTheme();
  const { branding, features } = useSettings();
  const { language } = useLanguage();
  const isAr = language === 'ar';
  const [installPromptEvent, setInstallPromptEvent] = useState<any>(null);
  const [installBannerDismissed, setInstallBannerDismissed] = useState(() => {
    try {
      return localStorage.getItem('inzan_pwa_install_dismissed') === '1';
    } catch {
      return false;
    }
  });
  const isStandalonePwa = useMemo(() => {
    if (typeof window === 'undefined') return false;
    return (
      window.matchMedia?.('(display-mode: standalone)').matches ||
      (window.navigator as any).standalone === true
    );
  }, []);
  const isIosSafari = useMemo(() => {
    if (typeof navigator === 'undefined') return false;
    return /iphone|ipad|ipod/i.test(navigator.userAgent);
  }, []);

  useEffect(() => {
    const onBeforeInstall = (e: any) => {
      e.preventDefault();
      setInstallPromptEvent(e);
    };
    const onAppInstalled = () => {
      setInstallPromptEvent(null);
      setInstallBannerDismissed(true);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onAppInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onAppInstalled);
    };
  }, []);
  const [lastCheckIn, setLastCheckIn] = useState<string | null>(null);
  const [totalCheckIns, setTotalCheckIns] = useState(0);
  const [streak, setStreak] = useState({ current: 0, best: 0 });
  const [performanceLogs, setPerformanceLogs] = useState<any[]>([]);
  const [loadingPerformance, setLoadingPerformance] = useState(true);
  const [trafficData, setTrafficData] = useState<any[]>([]);
  const [loadingTraffic, setLoadingTraffic] = useState(true);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [currentAnnouncementIndex, setCurrentAnnouncementIndex] = useState(0);
  const [upcomingSessions, setUpcomingSessions] = useState<any[]>([]);
  const [assignedWorkouts, setAssignedWorkouts] = useState<any[]>([]);
  const [assignedCoachProfile, setAssignedCoachProfile] = useState<any | null>(null);
  const [recentUnratedSession, setRecentUnratedSession] = useState<any | null>(null);
  const [ratingDialogSession, setRatingDialogSession] = useState<any | null>(null);
  const [activeAnnouncementModal, setActiveAnnouncementModal] = useState<Announcement | null>(null);
  const [isPushPromptDismissed, setIsPushPromptDismissed] = useState(() => {
    try {
      return sessionStorage.getItem('dismissed_push_prompt') === 'true';
    } catch {
      return false;
    }
  });
  const [isAppDownloadModalOpen, setIsAppDownloadModalOpen] = useState(false);
  const [qrSheetOpen, setQrSheetOpen] = useState(false);

  const isNativeApp = useMemo(() => isRunningInNativeApp(), []);
  const isInzan = useMemo(() => {
    const tid = getTenantId().toLowerCase();
    return tid.includes('inzan') || (branding?.companyName || '').toLowerCase().includes('inzan');
  }, [branding?.companyName]);
  const brandDisplayName = branding?.companyName || (isInzan ? 'INZAN Athletics' : 'Strike Boxing');
  const hasPushToken = Boolean(
    client?.expoPushToken || 
    (window as any).expoPushToken ||
    (client as any)?.fcmToken
  );

  const greeting = useMemo(() => getGreeting(), []);
  const firstName = (client?.name?.split(' ')[0] || 'Member').toUpperCase();

  // ─── Fetch attendance data ───
  useEffect(() => {
    if (!client?.id) return;
    const attendanceRef = collection(db, 'attendance');
    const q = query(attendanceRef, where('clientId', '==', client.id));

    getDocs(q)
      .then((snapshot) => {
        const records = snapshot.docs.map(doc => doc.data());
        setTotalCheckIns(records.length);
        records.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
        setLastCheckIn(records[0]?.date || null);
        setStreak(calculateStreak(records as { date: string }[]));
      })
      .catch((err) => {
        console.warn("Could not load attendance:", err.code || err.message);
      });
  }, [client?.id]);

  // ─── Fetch performance logs & assigned workouts ───
  useEffect(() => {
    if (!client?.id) {
      setLoadingPerformance(false);
      setAssignedWorkouts([]);
      return;
    }
    const q = query(collection(db, 'clientPerformance'), where('clientId', '==', client.id));
    getDocs(q)
      .then((snapshot) => {
        const list = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
        list.sort((a: any, b: any) => (b.date || '').localeCompare(a.date || ''));
        setPerformanceLogs(list);
      })
      .catch((err) => {
        console.warn("Could not load performance logs:", err.code || err.message);
        setPerformanceLogs([]);
      })
      .finally(() => setLoadingPerformance(false));

    const assignedQ = query(collection(db, 'assignedWorkouts'), where('clientId', '==', client.id));
    const unsubAssigned = onSnapshot(
      assignedQ,
      (snap) => {
        const list = snap.docs
          .map(d => ({ id: d.id, ...d.data() } as any))
          .filter(w => w.status !== 'Completed')
          .sort((a, b) => String(b.scheduledDate || b.createdAt || '').localeCompare(String(a.scheduledDate || a.createdAt || '')));
        setAssignedWorkouts(list);
      },
      () => {}
    );
    return () => unsubAssigned();
  }, [client?.id]);

  // ─── Fetch gym traffic data (cached 6h in localStorage + 14-day indexed window) ───
  useEffect(() => {
    const CACHE_KEY = 'inzan_gym_traffic_v1';
    const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
    try {
      const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(CACHE_KEY) : null;
      if (raw) {
        const parsed = JSON.parse(raw) as { ts?: number; data?: Array<{ hour: number; label: string; count: number }> };
        if (parsed && typeof parsed.ts === 'number' && Date.now() - parsed.ts < CACHE_TTL_MS && Array.isArray(parsed.data)) {
          setTrafficData(parsed.data);
          setLoadingTraffic(false);
          return;
        }
      }
    } catch {
      // Ignore corrupt cache and re-fetch
    }

    const fourteenDaysAgo = new Date();
    fourteenDaysAgo.setDate(fourteenDaysAgo.getDate() - 14);
    const attendanceRef = collection(db, 'attendance');
    const q = query(attendanceRef, where('date', '>=', fourteenDaysAgo.toISOString()));

    getDocs(q)
      .then((snapshot) => {
        const records = snapshot.docs.map(doc => doc.data());
        const hourLabels: Record<number, string> = {
          6: '6am', 7: '7am', 8: '8am', 9: '9am', 10: '10am', 11: '11am',
          12: '12pm', 13: '1pm', 14: '2pm', 15: '3pm', 16: '4pm', 17: '5pm',
          18: '6pm', 19: '7pm', 20: '8pm', 21: '9pm', 22: '10pm'
        };
        const hoursMap = Array.from({ length: 17 }, (_, i) => {
          const h = i + 6;
          return { hour: h, label: hourLabels[h] || `${h}:00`, count: 0 };
        });
        records.forEach(r => {
          try {
            if (r.date) {
              const hr = new Date(r.date).getHours();
              const entry = hoursMap.find(d => d.hour === hr);
              if (entry) entry.count += 1;
            }
          } catch (e) { /* ignore */ }
        });
        try {
          if (typeof localStorage !== 'undefined') {
            localStorage.setItem(CACHE_KEY, JSON.stringify({ ts: Date.now(), data: hoursMap }));
          }
        } catch {
          // Ignore storage quota errors
        }
        setTrafficData(hoursMap);
        setLoadingTraffic(false);
      })
      .catch((err) => {
        console.warn("Could not load traffic data:", err.code || err.message);
        setTrafficData([]);
        setLoadingTraffic(false);
      });
  }, []);

  // ─── Real-time announcements listener & Pop-up Modal Check ───
  useEffect(() => {
    const unsub = onSnapshot(collection(db, 'announcements'), (snapshot) => {
      const now = new Date();
      const list = snapshot.docs
        .map(doc => ({ id: doc.id, ...doc.data() } as Announcement))
        .filter(a => {
          if (a.isActive === false) return false;
          try {
            if (a.startDate) {
              const start = toValidDate(a.startDate);
              if (start && now < start) return false;
            }
            if (a.endDate) {
              const end = toValidDate(a.endDate);
              if (end && now > end) return false;
            }
            return true;
          } catch {
            return true;
          }
        })
        .sort((a, b) => {
          const prioDiff = (b.priority || 0) - (a.priority || 0);
          if (prioDiff !== 0) return prioDiff;
          const bDate = b.createdAt || b.startDate || '';
          const aDate = a.createdAt || a.startDate || '';
          return bDate.localeCompare(aDate);
        });

      setAnnouncements(list);

      // Check if there is an unseen active announcement to show in the Pop-up Modal
      if (list.length > 0 && list[0]) {
        const latest = list[0];
        const seenKey = `seen_announcement_${latest.id}`;
        try {
          const hasSeen = localStorage.getItem(seenKey);
          if (!hasSeen) {
            setActiveAnnouncementModal(latest);
          }
        } catch {}
      }
    }, (err) => {
      console.warn("Could not load announcements:", err.code || err.message);
    });

    return () => unsub();
  }, []);

  // ─── Live listener on Assigned Coach public profile ───
  useEffect(() => {
    const coachRefId = client?.assignedCoachId || (client as any)?.staffAssignments?.coach?.uid || client?.assignedTo || '';
    const coachCustomId = (client as any)?.assignedCoachCustomId || '';
    const coachNameLower = String(client?.assignedCoachName || (client as any)?.trainerName || (client as any)?.coach || '').trim().toLowerCase();

    if (!coachRefId && !coachCustomId && !coachNameLower) {
      setAssignedCoachProfile(null);
      return;
    }

    const unsub = onSnapshot(
      collection(db, 'coaches'),
      (snap) => {
        const match = snap.docs.find((d) => {
          const c = d.data() as any;
          if (coachRefId && (d.id === coachRefId || c.userId === coachRefId || c.coachId === coachRefId)) return true;
          if (coachCustomId && (c.coachId === coachCustomId || c.customId === coachCustomId || d.id === coachCustomId)) return true;
          if (coachNameLower && String(c.name || '').trim().toLowerCase() === coachNameLower) return true;
          return false;
        });
        if (match) {
          setAssignedCoachProfile({ id: match.id, ...match.data() });
        } else if (client?.assignedCoachName) {
          setAssignedCoachProfile({ name: client.assignedCoachName, headline: 'Personal Trainer' });
        } else {
          setAssignedCoachProfile(null);
        }
      },
      () => {}
    );
    return () => unsub();
  }, [client?.assignedCoachId, client?.assignedTo, (client as any)?.assignedCoachCustomId, client?.assignedCoachName]);

  // ─── Fetch upcoming bookings for "Export All Upcoming" (live listeners) ───
  useEffect(() => {
    if (!client?.id) {
      setUpcomingSessions([]);
      return;
    }

    const todayStr = format(startOfDay(new Date()), 'yyyy-MM-dd');
    const horizon = new Date();
    horizon.setDate(horizon.getDate() + 60);
    const horizonStr = format(horizon, 'yyyy-MM-dd');

    const isUpcomingStatus = (s: any) => {
      const st = String(s?.status || '').toLowerCase();
      if (!st) return true;
      return ['scheduled', 'confirmed', 'approved', 'booked', 'pending'].includes(st);
    };

    let ptList: any[] = [];
    let classList: any[] = [];
    const mergeAndSet = () => {
      const seen = new Set<string>();
      const combined = [...ptList, ...classList].filter((item) => {
        if (seen.has(item.id)) return false;
        seen.add(item.id);
        return true;
      });
      combined.sort((a: any, b: any) => String(a.date || '').localeCompare(String(b.date || '')));
      setUpcomingSessions(combined);
    };

    const unsubPt = onSnapshot(
      query(collection(db, 'sessions'), where('clientId', '==', client.id)),
      (snapshot) => {
        const docs = snapshot.docs.map(d => ({ id: d.id, kind: 'session' as const, ...d.data() } as any));
        ptList = docs
          .filter((s: any) => isUpcomingStatus(s))
          .filter((s: any) => {
            const dateStr = s.date || '';
            return dateStr >= todayStr && dateStr <= horizonStr;
          });
        const unratedAttended = docs
          .filter((s: any) => (s.status === 'Attended' || s.status === 'Completed') && !(typeof s.rating === 'number' && s.rating > 0))
          .sort((a: any, b: any) => String(b.date || '').localeCompare(String(a.date || '')));
        setRecentUnratedSession(unratedAttended[0] || null);
        mergeAndSet();
      },
      () => {}
    );

    const memberIds = [client.id, client.memberId, client.portalUserId].filter(Boolean) as string[];
    const unsubClasses = onSnapshot(
      query(collection(db, 'classSchedules'), where('date', '>=', todayStr), where('date', '<=', horizonStr)),
      (snapshot) => {
        if (memberIds.length === 0) return;
        classList = snapshot.docs
          .map(d => ({ id: d.id, kind: 'class' as const, ...d.data() }))
          .filter((c: any) => Array.isArray(c.attendees) && c.attendees.some((a: string) => memberIds.includes(a)));
        mergeAndSet();
      },
      () => {}
    );

    return () => {
      unsubPt();
      unsubClasses();
    };
  }, [client?.id, client?.memberId, client?.portalUserId]);

  // ─── Auto-rotate announcements ───
  useEffect(() => {
    if (announcements.length <= 1) return;
    const timer = setInterval(() => {
      setCurrentAnnouncementIndex(prev => (prev + 1) % announcements.length);
    }, 5000);
    return () => clearInterval(timer);
  }, [announcements.length]);

  // ─── Extract PRs ───
  const prsMap = new Map<string, { weight: number; reps: number; date: string }>();
  performanceLogs.forEach(log => {
    if (log.prs && Array.isArray(log.prs)) {
      log.prs.forEach((pr: any) => {
        const key = pr.exercise.trim().toLowerCase();
        const existing = prsMap.get(key);
        if (!existing || pr.weight > existing.weight) {
          prsMap.set(key, { weight: pr.weight, reps: pr.reps, date: log.date });
        }
      });
    }
  });
  const prsList = Array.from(prsMap.entries()).map(([exercise, data]) => ({
    exercise: exercise.toUpperCase(),
    ...data
  }));

  // ─── Calculate days until expiry ───
  const daysToExpiry = useMemo(() => {
    if (!client?.membershipExpiry) return null;
    try {
      return differenceInCalendarDays(parseISO(client.membershipExpiry), new Date());
    } catch { return null; }
  }, [client?.membershipExpiry]);

  const isStrike = useMemo(() => {
    const tenantId = getTenantId();
    return tenantId.toLowerCase().includes('strike') || (branding?.companyName || '').toLowerCase().includes('strike');
  }, [branding?.companyName]);

  const formatOptionalDate = (dateStr?: string) => {
    if (!dateStr) return 'N/A';
    try { return format(parseISO(dateStr), 'dd MMM yyyy'); } catch { return 'N/A'; }
  };

  // ─── Upcoming bookings → calendar events ───
  const upcomingCalendarEvents = useMemo<CalendarEvent[]>(() => {
    return upcomingSessions.map((s: any) => {
      const dateStr = s.date || format(new Date(), 'yyyy-MM-dd');
      const isClass = s.kind === 'class';
      const startTime = s.startTime && String(s.startTime).length >= 10
        ? String(s.startTime)
        : `${dateStr}T${String(s.startTime || '10:00').length === 5 ? `${s.startTime}:00` : s.startTime || '10:00:00'}`;
      const endTime = s.endTime && String(s.endTime).length >= 10
        ? String(s.endTime)
        : (() => {
            const [h = 10, m = 0] = String(s.startTime || '10:00').split(':').map(Number);
            const endH = String((h + 1) % 24).padStart(2, '0');
            return `${dateStr}T${endH}:${String(m).padStart(2, '0')}:00`;
          })();

      const location = s.branch || s.location || branding?.companyName || 'STRIKE';
      return {
        title: isClass
          ? `${s.name || s.title || 'Group Class'}${s.instructor ? ` with ${s.instructor}` : ''}`
          : `PT Session${s.type ? ` (${s.type})` : ''}${s.coachName ? ` with ${s.coachName}` : ''}`,
        description: isClass
          ? `Group class booking at ${location}.${s.notes ? `\nNotes: ${s.notes}` : ''}`
          : `Personal training session at ${location}.${s.type ? `\nType: ${s.type}` : ''}${s.notes ? `\nNotes: ${s.notes}` : ''}`,
        location,
        startTime,
        endTime,
      };
    });
  }, [upcomingSessions, branding?.companyName]);

  const handleExportUpcoming = () => {
    try {
      const ics = generateICSCalendar(upcomingCalendarEvents);
      if (!ics) {
        toast.error('No upcoming bookings with a valid date to export');
        return;
      }
      const slug = (branding?.companyName || 'gym').toLowerCase().replace(/[^a-z0-9]+/g, '-');
      downloadICS(`${slug}-upcoming-${format(new Date(), 'yyyy-MM-dd')}`, ics);
      toast.success(`${upcomingCalendarEvents.length} upcoming booking${upcomingCalendarEvents.length === 1 ? '' : 's'} exported`);
    } catch (err) {
      console.error('Failed to export upcoming bookings:', err);
      toast.error('Failed to export calendar file');
    }
  };

  // ─── Quick Shortcuts ───
  const shortcuts = useMemo(() => {
    const list = [
      { 
        icon: isStrike ? (
          <BoxingGlovesIcon className="h-5 w-5 text-foreground" />
        ) : (
          <Calendar className="h-5 w-5 text-foreground" />
        ), 
        label: isAr ? 'الحجوزات' : 'Bookings', 
        action: () => onNavigate?.('booking'),
      },
      { 
        icon: <Lock className="h-5 w-5 text-foreground" />, 
        label: isAr ? 'الخزنة' : 'Locker', 
        action: () => onNavigate?.('locker'),
        lockerRequired: true
      },
      { 
        icon: <Coins className="h-5 w-5 text-foreground" />, 
        label: isAr ? 'المحفظة' : 'Wallet', 
        action: () => onNavigate?.('wallet'),
        walletRequired: true
      },
      { 
        icon: <Trophy className="h-5 w-5 text-foreground" />, 
        label: isAr ? 'التقدم' : 'Progress', 
        action: () => onNavigate?.('profile-progress'),
        pointsRequired: true
      },
      { 
        icon: <User className="h-5 w-5 text-foreground" />, 
        label: isAr ? 'حسابي' : 'Profile', 
        action: () => onNavigate?.('profile'),
      },
    ];
    return list.filter(item => {
      if ((item as any).lockerRequired && features.locker === false && !isInzan) return false;
      if (item.walletRequired && features.wallet === false) return false;
      if (item.pointsRequired && (features.pointsSystem === false || isStrike)) return false;
      return true;
    });
  }, [features, onNavigate, onSwitchToStore, isStrike, isInzan, isAr]);

  if (!client) {
    return (
      <div className="py-2 animate-in fade-in duration-300">
        <MemberAccountLinkCard onClientLinked={onClientLinked || (() => window.location.reload())} />
      </div>
    );
  }

  const displayMemberCode = getPreferredMemberCode(client);
  const memberQrValue = displayMemberCode || client.id;
  const normalizedStatus = String(client.status || '').toUpperCase();
  const isPendingOnboarding = Boolean(client.onboardingPending) || normalizedStatus === 'PENDING_ONBOARDING';

  if (isPendingOnboarding) {
    return (
      <div className="space-y-5 animate-in fade-in duration-200">
        <Card className="border border-amber-500/30 bg-amber-500/10 rounded-3xl shadow-sm overflow-hidden">
          <CardContent className="p-5 space-y-4">
            <div className="flex items-start gap-3">
              <div className="h-10 w-10 rounded-2xl bg-amber-500/15 text-amber-600 flex items-center justify-center shrink-0">
                <Clock className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <p className="text-[10px] font-black uppercase tracking-widest text-amber-600">Pending Activation</p>
                <h2 className="text-xl font-black text-foreground mt-1 truncate">{client.name}</h2>
                <p className="text-sm text-muted-foreground leading-relaxed mt-2">
                  Your account is pending activation. Visit the front desk to complete registration and activate your pass.
                </p>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="rounded-2xl border border-border/70 bg-background/80 p-3">
                <p className="text-[10px] uppercase font-bold text-muted-foreground">Member ID</p>
                <p className="font-mono text-lg font-black text-foreground">{displayMemberCode ? `#${displayMemberCode}` : 'Pending'}</p>
              </div>
              <div className="rounded-2xl border border-border/70 bg-background/80 p-3">
                <p className="text-[10px] uppercase font-bold text-muted-foreground">Status</p>
                <p className="font-black text-amber-600">Pending</p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-5 animate-in fade-in duration-200">
      {/* ─── Greeting & Header ─── */}
      <div 
        className="pt-1 flex items-center justify-between cursor-pointer group"
        onClick={() => onNavigate?.('profile')}
      >
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            {greeting.text} {greeting.emoji}
          </p>
          <h1 className="text-2xl font-bold tracking-tight text-foreground mt-0.5 group-hover:text-primary transition-colors">
            {firstName}
          </h1>
          <p className="text-xs text-muted-foreground mt-1 flex items-center gap-1.5 font-medium">
            <span className="inline-block h-1.5 w-1.5 rounded-full bg-emerald-500" />
            {client.sessionsRemaining === 'unlimited'
              ? (isAr ? 'حصص غير محدودة فعّالة' : 'Unlimited sessions active')
              : Number(client.sessionsRemaining || 0) > 0
              ? (isAr
                  ? `${client.sessionsRemaining} حصة متاحة`
                  : `${client.sessionsRemaining} session${Number(client.sessionsRemaining) === 1 ? '' : 's'} available`)
              : (isAr ? 'لا توجد حصص فعّالة' : 'No active sessions')}
          </p>
        </div>

        {/* Member Status Badge */}
        <Badge 
          variant="outline" 
          className={`text-[11px] font-semibold px-2.5 py-1 rounded-full ${
            client.status === 'Active'
              ? 'bg-emerald-500/10 text-emerald-500 border-emerald-500/20'
              : 'bg-muted text-muted-foreground border-border'
          }`}
        >
          {isAr
            ? (client.status === 'Active' ? 'نشط' : client.status === 'Nearly Expired' ? 'ينتهي قريباً' : client.status === 'Expired' ? 'منتهي' : client.status === 'Hold' ? 'موقوف مؤقتاً' : (client.status || 'نشط'))
            : (client.status || 'Active')}
        </Badge>
      </div>

      {/* ─── App Download & Push Notification Enablement Campaign ─── */}
      {!hasPushToken && !isPushPromptDismissed && (
        <Card className="border-2 border-primary/30 bg-gradient-to-r from-primary/10 via-primary/5 to-background rounded-3xl shadow-sm overflow-hidden animate-in fade-in duration-300">
          <CardContent className="p-4 sm:p-5">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="h-10 w-10 rounded-2xl bg-primary/20 text-primary flex items-center justify-center shrink-0 mt-0.5 shadow-xs">
                  <BellRing className="h-5 w-5 text-primary animate-pulse" />
                </div>
                <div className="space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="font-extrabold text-sm text-foreground uppercase tracking-tight">
                      Never Miss a Class Update
                    </h3>
                    <Badge variant="outline" className="border-primary/40 text-primary text-[10px] font-bold px-2 py-0">
                      Recommended
                    </Badge>
                  </div>
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    Enable push notifications on your phone to never miss a class update, schedule change, or club announcement.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setIsPushPromptDismissed(true);
                  try {
                    sessionStorage.setItem('dismissed_push_prompt', 'true');
                  } catch {}
                }}
                className="text-muted-foreground hover:text-foreground p-1 rounded-lg hover:bg-muted/50 transition-colors"
                title="Dismiss for this session"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-3.5 pt-3 border-t border-border/50 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5">
              <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
                <Smartphone className="h-3.5 w-3.5 text-primary shrink-0" />
                <span>Available for iPhone & Android</span>
              </div>
              <div className="flex items-center gap-2">
                {isNativeApp ? (
                  <Button
                    size="sm"
                    className="h-8 text-xs font-bold bg-primary text-primary-foreground hover:bg-primary/90 rounded-xl px-4 gap-1.5"
                    onClick={() => {
                      toast.info(`Please open your phone's Settings > ${brandDisplayName} > Notifications, and toggle 'Allow Notifications' to ON.`);
                    }}
                  >
                    <Bell className="h-3.5 w-3.5" /> Enable Notifications
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    className="h-8 text-xs font-bold bg-primary text-primary-foreground hover:bg-primary/90 rounded-xl px-4 gap-1.5"
                    onClick={() => setIsAppDownloadModalOpen(true)}
                  >
                    <Download className="h-3.5 w-3.5" /> Download App & Enable
                  </Button>
                )}
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* ─── Family Athlete Profile Switcher ─── */}
      {linkedClients && linkedClients.length > 0 && (
        <Card className="border border-primary/25 bg-primary/5 rounded-2xl shadow-xs overflow-hidden">
          <CardContent className="p-3.5 space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Users className="h-4 w-4 text-primary" />
                <span className="text-xs font-bold text-foreground">Family Athletes</span>
              </div>
              <Badge variant="outline" className="text-[10px] bg-background">
                {linkedClients.length + 1} Profiles
              </Badge>
            </div>
            <div className="flex items-center gap-2 overflow-x-auto pb-1 no-scrollbar">
              {[client, ...linkedClients].filter(Boolean).map((member) => {
                const isCurrent = member!.id === client.id;
                return (
                  <button
                    key={member!.id}
                    onClick={() => {
                      triggerHaptic('light');
                      if (onSelectClient) onSelectClient(member!);
                    }}
                    className={`relative overflow-hidden flex items-center gap-2 px-3 py-1.5 min-h-[36px] rounded-xl text-xs font-semibold shrink-0 touch-manipulation select-none active:scale-[0.97] transition-[transform,border-color,color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] border ${
                      isCurrent
                        ? 'text-primary-foreground border-primary shadow-xs'
                        : 'bg-background text-foreground border-border/80 hover:border-primary/40'
                    }`}
                  >
                    {isCurrent && (
                      <motion.span
                        layoutId="family-athlete-pill"
                        transition={{ type: 'spring', bounce: 0, duration: 0.32 }}
                        className="absolute inset-0 rounded-xl bg-primary"
                      />
                    )}
                    <span className="relative z-10 flex items-center gap-2">
                      <User className="h-3 w-3" />
                      <span>{member!.name}</span>
                      <span className="text-[10px] opacity-80">{getClientTierBadge(member)}</span>
                      {getPreferredMemberCode(member) && (
                        <span className="text-[10px] opacity-75">#{getPreferredMemberCode(member)}</span>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          </CardContent>
        </Card>
      )}

      {/* ─── PWA Install App Banner ─── */}
      {!isNativeApp && !isStandalonePwa && !installBannerDismissed && (installPromptEvent || isIosSafari) && (
        <div className="p-3.5 rounded-2xl border border-emerald-500/35 bg-gradient-to-r from-emerald-500/15 via-card to-card flex items-center justify-between gap-2.5 shadow-xs">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="h-9 w-9 rounded-xl bg-emerald-500/20 text-emerald-500 flex items-center justify-center shrink-0">
              <Smartphone className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-extrabold text-foreground truncate">
                {isAr ? `تثبيت تطبيق ${brandDisplayName}` : `Install ${brandDisplayName} App`}
              </p>
              <p className="text-[11px] text-muted-foreground truncate">
                {isAr ? 'وصول أسرع للخزائن الذكية وبطاقة الدخول' : '1-tap Home Screen launch for QR pass & Smart Lockers'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <Button
              type="button"
              size="sm"
              className="h-8 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white"
              onClick={async () => {
                if (installPromptEvent) {
                  try {
                    await installPromptEvent.prompt();
                    await installPromptEvent.userChoice;
                    setInstallPromptEvent(null);
                  } catch {}
                } else {
                  setIsAppDownloadModalOpen(true);
                }
              }}
            >
              <Download className="h-3.5 w-3.5 mr-1" />
              {isAr ? 'تثبيت' : 'Install'}
            </Button>
            <button
              type="button"
              onClick={() => {
                setInstallBannerDismissed(true);
                try {
                  localStorage.setItem('inzan_pwa_install_dismissed', '1');
                } catch {}
              }}
              className="h-7 w-7 rounded-lg hover:bg-muted flex items-center justify-center text-muted-foreground"
              aria-label="Dismiss install banner"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* ─── Expired Status Warning Banner ─── */}
      {client.status === 'Expired' && (
        <div className="p-3.5 bg-rose-500/10 border border-rose-500/20 text-rose-500 dark:text-rose-400 rounded-2xl flex items-center justify-between gap-3 shadow-xs">
          <div className="flex items-start gap-3">
            <AlertCircle className="h-5 w-5 shrink-0 mt-0.5 text-rose-500" />
            <div className="space-y-0.5">
              <p className="font-bold text-xs">Membership Expired</p>
              <p className="text-[11px] opacity-90 leading-relaxed">
                Your membership has expired. Renew your plan to continue booking classes and sessions.
              </p>
            </div>
          </div>
          <Button
            size="sm"
            className="h-8 text-xs font-bold bg-rose-500 hover:bg-rose-600 text-white shrink-0 shadow-sm"
            onClick={() => {
              if (onSwitchToStore) onSwitchToStore();
              else onNavigate?.('profile-membership');
            }}
          >
            Renew Plan
          </Button>
        </div>
      )}

      {/* ─── Expiring Soon Status Warning Banner ─── */}
      {client.status !== 'Expired' && daysToExpiry !== null && daysToExpiry >= 0 && daysToExpiry <= 7 && (
        <div className="p-3.5 bg-amber-500/10 border border-amber-500/30 text-amber-600 dark:text-amber-400 rounded-2xl flex items-center justify-between gap-3 shadow-xs">
          <div className="flex items-start gap-3">
            <AlertCircle className="h-5 w-5 shrink-0 mt-0.5 text-amber-500" />
            <div className="space-y-0.5">
              <p className="font-bold text-xs">Membership Expiring Soon</p>
              <p className="text-[11px] opacity-90 leading-relaxed">
                Your membership expires {daysToExpiry === 0 ? 'today' : daysToExpiry === 1 ? 'tomorrow' : `in ${daysToExpiry} days`}. Renew now to keep uninterrupted access.
              </p>
            </div>
          </div>
          <Button
            size="sm"
            className="h-8 text-xs font-bold bg-amber-500 hover:bg-amber-600 text-white shrink-0 shadow-sm"
            onClick={() => {
              if (onSwitchToStore) onSwitchToStore();
              else onNavigate?.('profile-membership');
            }}
          >
            Renew Plan
          </Button>
        </div>
      )}

      {/* ─── Profile Picture Compliance Banners ─── */}
      {!client.photoURL && !client.pendingPhotoURL && (
        <div className="p-3.5 bg-amber-500/10 border border-amber-500/30 rounded-2xl flex items-center justify-between gap-3 shadow-xs">
          <div className="flex items-start gap-3">
            <div className="h-8 w-8 rounded-xl bg-amber-500/20 text-amber-500 flex items-center justify-center shrink-0 mt-0.5">
              <Camera className="h-4 w-4" />
            </div>
            <div className="space-y-0.5">
              <p className="font-bold text-xs text-foreground">Profile Picture Required</p>
              <p className="text-[11px] text-muted-foreground leading-relaxed">
                Please upload a front-facing photo (no sunglasses, no caps) for turnstile check-in.
              </p>
            </div>
          </div>
          <Button
            size="sm"
            variant="outline"
            className="h-8 text-xs font-bold border-amber-500/40 text-amber-600 dark:text-amber-400 hover:bg-amber-500/10 shrink-0"
            onClick={() => onNavigate?.('profile-settings')}
          >
            Upload Photo
          </Button>
        </div>
      )}

      {(client.photoModerationStatus === 'pending' || (!client.photoURL && client.pendingPhotoURL)) && (
        <div className="p-3.5 bg-blue-500/10 border border-blue-500/20 text-blue-500 dark:text-blue-400 rounded-2xl flex items-center justify-between gap-3 shadow-xs">
          <div className="flex items-center gap-3">
            {client.pendingPhotoURL ? (
              <img src={client.pendingPhotoURL} alt="Pending" className="h-9 w-9 rounded-xl object-cover border border-blue-500/30 shrink-0" />
            ) : (
              <Clock className="h-5 w-5 text-blue-500 shrink-0" />
            )}
            <div className="space-y-0.5">
              <p className="font-bold text-xs">Photo Under Admin Review</p>
              <p className="text-[11px] text-muted-foreground leading-relaxed">
                Your uploaded picture is pending gym compliance approval (no caps/sunglasses).
              </p>
            </div>
          </div>
          <Badge variant="outline" className="text-[10px] bg-blue-500/10 text-blue-500 border-blue-500/30 font-semibold shrink-0">
            Pending
          </Badge>
        </div>
      )}

      {client.photoModerationStatus === 'rejected' && (
        <div className="p-3.5 bg-rose-500/10 border border-rose-500/20 text-rose-500 dark:text-rose-400 rounded-2xl flex items-center justify-between gap-3 shadow-xs">
          <div className="flex items-start gap-3">
            <AlertCircle className="h-5 w-5 shrink-0 mt-0.5 text-rose-500" />
            <div className="space-y-0.5">
              <p className="font-bold text-xs">Photo Rejected by Admin</p>
              <p className="text-[11px] opacity-90 leading-relaxed">
                {client.photoRejectionReason || 'Photo must have a clear face with no caps, hats, or sunglasses.'}
              </p>
            </div>
          </div>
          <Button
            size="sm"
            variant="outline"
            className="h-8 text-xs font-bold border-rose-500/40 text-rose-500 hover:bg-rose-500/10 shrink-0"
            onClick={() => onNavigate?.('profile-settings')}
          >
            Re-upload
          </Button>
        </div>
      )}

      {/* ─── New Member Quick Start / How to Book Guide ─── */}
      {(Number(client.sessionsRemaining || 0) <= 0 || totalCheckIns === 0) && (
        <Card className="border border-primary/30 bg-gradient-to-br from-primary/10 via-card to-background rounded-3xl shadow-md overflow-hidden">
          <CardContent className="p-4 sm:p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="h-8 w-8 rounded-xl bg-primary/20 text-primary flex items-center justify-center font-black">
                  {isInzan ? <Dumbbell className="h-4 w-4" /> : '🥊'}
                </div>
                <div>
                  <h3 className="font-black text-sm text-foreground uppercase tracking-tight">How to Book in 3 Steps</h3>
                  <p className="text-[10px] text-muted-foreground">
                    New to {isInzan ? 'INZAN Athletics' : 'Strike'}? Follow this quick guide:
                  </p>
                </div>
              </div>
              <Badge variant="outline" className="text-[10px] bg-primary/10 text-primary border-primary/30 font-bold">
                Quick Guide
              </Badge>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1 text-xs">
              <div className="bg-background/80 p-2.5 rounded-xl border border-border/50 space-y-1">
                <div className="font-bold text-primary flex items-center gap-1.5">
                  <span className="h-4 w-4 rounded-full bg-primary text-primary-foreground flex items-center justify-center text-[10px]">1</span>
                  <span>Activate Plan</span>
                </div>
                <p className="text-[10px] text-muted-foreground leading-relaxed">
                  Visit the front desk or pay cash/Instapay to activate your {isInzan ? 'membership credits' : 'boxing credits'}.
                </p>
              </div>

              <div className="bg-background/80 p-2.5 rounded-xl border border-border/50 space-y-1">
                <div className="font-bold text-primary flex items-center gap-1.5">
                  <span className="h-4 w-4 rounded-full bg-primary text-primary-foreground flex items-center justify-center text-[10px]">2</span>
                  <span>Book Class</span>
                </div>
                <p className="text-[10px] text-muted-foreground leading-relaxed">
                  Go to <strong>Bookings</strong>, pick your branch {isInzan ? '' : '(Maxim / Mivida / Impact) '}and reserve your spot.
                </p>
              </div>

              <div className="bg-background/80 p-2.5 rounded-xl border border-border/50 space-y-1">
                <div className="font-bold text-primary flex items-center gap-1.5">
                  <span className="h-4 w-4 rounded-full bg-primary text-primary-foreground flex items-center justify-center text-[10px]">3</span>
                  <span>Scan & Train</span>
                </div>
                <p className="text-[10px] text-muted-foreground leading-relaxed">
                  Show your QR Pass at reception for instant check-in.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 pt-1">
              <Button
                size="sm"
                className="w-full h-9 rounded-xl text-xs font-bold bg-primary text-primary-foreground hover:bg-primary/90"
                onClick={() => onNavigate?.('booking')}
              >
                <Calendar className="h-3.5 w-3.5 mr-1.5" /> {isAr ? 'عرض جدول الحصص والحجز' : 'View Class Schedule & Book'}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* ─── Streak & Stats Badges ─── */}
      <div className="flex items-center gap-2 flex-wrap">
        <div className="flex items-center gap-1.5 bg-card border border-border/60 text-foreground px-3 py-1 rounded-full text-xs font-semibold shadow-xs">
          <Flame className="h-3.5 w-3.5 text-amber-500" />
          <span>{isAr ? `سلسلة ${streak.current} يوم` : `${streak.current} Day Streak`}</span>
        </div>
        <div className="flex items-center gap-1.5 bg-card border border-border/60 text-foreground px-3 py-1 rounded-full text-xs font-semibold shadow-xs">
          <Activity className="h-3.5 w-3.5 text-emerald-500" />
          <span>{isAr ? `${totalCheckIns} زيارة إجمالية` : `${totalCheckIns} Total Visits`}</span>
        </div>
        {streak.best > 0 && (
          <div className="flex items-center gap-1.5 bg-card border border-border/60 text-muted-foreground px-3 py-1 rounded-full text-xs font-medium shadow-xs">
            <Star className="h-3.5 w-3.5 text-amber-400" />
            <span>{isAr ? `الأفضل: ${streak.best}ي` : `Best: ${streak.best}d`}</span>
          </div>
        )}
      </div>

      {/* ─── Member Entitlements & Benefits Wallet ─── */}
      <MemberBenefitsWallet client={client} clubName={branding?.companyName} />

      {/* ─── Live Assigned Coach Card ─── */}
      {assignedCoachProfile && (
        <Card className="border border-emerald-500/30 bg-gradient-to-br from-emerald-500/5 via-card to-background rounded-2xl shadow-xs overflow-hidden">
          <CardContent className="p-4 space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="h-12 w-12 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 overflow-hidden flex items-center justify-center font-black text-base text-emerald-500 shrink-0">
                  {assignedCoachProfile.photoURL ? (
                    <img src={assignedCoachProfile.photoURL} alt={assignedCoachProfile.name} className="h-full w-full object-cover" referrerPolicy="no-referrer" />
                  ) : (
                    (assignedCoachProfile.name || 'C').charAt(0).toUpperCase()
                  )}
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-[10px] font-extrabold uppercase tracking-wider text-emerald-500">Your Personal Coach</span>
                    {assignedCoachProfile.coachId && (
                      <Badge variant="outline" className="text-[9px] font-mono px-1.5 py-0 border-emerald-500/30 text-emerald-600 dark:text-emerald-400">
                        {assignedCoachProfile.coachId}
                      </Badge>
                    )}
                  </div>
                  <p className="text-base font-black text-foreground truncate">{assignedCoachProfile.name}</p>
                  <p className="text-xs text-muted-foreground truncate">
                    {assignedCoachProfile.headline || assignedCoachProfile.specialty || 'Certified Strength & Fitness Coach'}
                    {assignedCoachProfile.yearsExperience ? ` • ${assignedCoachProfile.yearsExperience} yrs exp` : ''}
                  </p>
                </div>
              </div>
            </div>

            {assignedCoachProfile.bio && (
              <p className="text-xs text-muted-foreground leading-relaxed line-clamp-2">
                {assignedCoachProfile.bio}
              </p>
            )}

            {((Array.isArray(assignedCoachProfile.specialties) && assignedCoachProfile.specialties.length > 0) ||
              (Array.isArray(assignedCoachProfile.certifications) && assignedCoachProfile.certifications.length > 0)) && (
              <div className="flex flex-wrap gap-1.5">
                {(assignedCoachProfile.specialties || []).slice(0, 3).map((sp: string) => (
                  <Badge key={sp} variant="secondary" className="text-[10px] font-semibold px-2 py-0.5">{sp}</Badge>
                ))}
                {(assignedCoachProfile.certifications || []).slice(0, 2).map((cert: string) => (
                  <Badge key={cert} variant="outline" className="text-[10px] font-semibold px-2 py-0.5 border-amber-500/30 text-amber-600 dark:text-amber-400">{cert}</Badge>
                ))}
              </div>
            )}

            <div className="flex items-center gap-2 pt-1">
              <Button
                size="sm"
                className="flex-1 h-9 rounded-xl text-xs font-bold"
                onClick={() => onNavigate?.('booking-pt')}
              >
                <Calendar className="h-3.5 w-3.5 mr-1.5" /> {isAr ? 'احجز حصة خاصة' : 'Book PT Session'}
              </Button>
              {!isStrike && (
                <Button
                  size="sm"
                  variant="outline"
                  className="h-9 rounded-xl text-xs font-bold"
                  onClick={() => onNavigate?.('workouts')}
                >
                  <Dumbbell className="h-3.5 w-3.5 mr-1.5" /> {isAr ? 'التمارين' : 'Workouts'}
                </Button>
              )}
              {assignedCoachProfile.phone && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => openWhatsAppChat({ phone: String(assignedCoachProfile.phone) })}
                  className="h-9 px-3 rounded-xl text-xs font-bold border-emerald-500/40 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10"
                  title="WhatsApp Coach"
                >
                  <MessageCircle className="h-3.5 w-3.5" />
                </Button>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      {/* ─── Coach Assigned Workout Quick Card (Hidden on Strike until rollout) ─── */}
      {!isStrike && assignedWorkouts.length > 0 && (
        <Card className="border border-primary/40 bg-gradient-to-br from-primary/10 via-card to-background rounded-2xl shadow-xs overflow-hidden">
          <CardHeader className="pb-2">
            <SectionHeader
              title="Your Assigned Workout"
              subtitle={`From Coach ${assignedWorkouts[0].coachName || 'Trainer'} • ${safeFormatDate(assignedWorkouts[0].scheduledDate || assignedWorkouts[0].createdAt, 'dd MMM yyyy')}`}
              action={<Dumbbell className="h-4 w-4 text-primary" />}
            />
          </CardHeader>
          <CardContent className="space-y-2.5 pt-0">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-black text-foreground">{assignedWorkouts[0].title}</p>
              <Badge variant="outline" className="text-[9px] font-bold border-primary/30 text-primary">
                {(assignedWorkouts[0].exercises || []).length} Exercises
              </Badge>
            </div>
            {assignedWorkouts[0].coachNotes && (
              <p className="text-[11px] text-muted-foreground italic line-clamp-2">
                &ldquo;{assignedWorkouts[0].coachNotes}&rdquo;
              </p>
            )}
            <div className="space-y-1">
              {(assignedWorkouts[0].exercises || []).slice(0, 4).map((ex: any, i: number) => (
                <div key={i} className="flex items-center justify-between text-xs bg-background/80 border rounded-lg px-2.5 py-1.5">
                  <span className="font-semibold truncate pr-2">{i + 1}. {ex.name}</span>
                  <span className="font-mono text-[10px] font-bold text-primary shrink-0">
                    {ex.targetSets || 3} × {ex.targetReps || 10}
                    {Number(ex.targetWeightKg) > 0 ? ` @ ${ex.targetWeightKg}kg` : ''}
                  </span>
                </div>
              ))}
              {(assignedWorkouts[0].exercises || []).length > 4 && (
                <p className="text-[10px] text-muted-foreground text-center pt-0.5">
                  + {(assignedWorkouts[0].exercises || []).length - 4} more exercises
                </p>
              )}
            </div>
            <Button
              size="sm"
              className="w-full h-9 rounded-xl text-xs font-bold bg-primary text-primary-foreground hover:bg-primary/90"
              onClick={() => onNavigate?.('workouts')}
            >
              <Dumbbell className="h-3.5 w-3.5 mr-1.5" /> Open Full Workout & Exercise Demos
            </Button>
          </CardContent>
        </Card>
      )}

      {/* ─── Private Post-Session Rating Prompt ─── */}
      {recentUnratedSession && (
        <div className="p-3.5 rounded-2xl border border-amber-500/35 bg-amber-500/10 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="h-9 w-9 rounded-xl bg-amber-500/20 text-amber-500 flex items-center justify-center shrink-0">
              <Star className="h-4 w-4 fill-amber-500" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-bold text-foreground truncate">
                Rate Your Recent Session {recentUnratedSession.coachName ? `with ${recentUnratedSession.coachName}` : ''}
              </p>
              <p className="text-[11px] text-muted-foreground truncate">
                Private to Management &amp; Fitness Manager — never shown to your coach.
              </p>
            </div>
          </div>
          <Button
            size="sm"
            onClick={() => setRatingDialogSession(recentUnratedSession)}
            className="h-8 text-xs font-bold bg-amber-500 hover:bg-amber-400 text-zinc-950 shrink-0 rounded-xl"
          >
            Rate Now
          </Button>
        </div>
      )}

      {/* ─── Upcoming Bookings + Calendar Export ─── */}
      <SessionRatingDialog
        session={ratingDialogSession}
        client={client ? { id: client.id, name: client.name } : null}
        onSubmitted={() => setRecentUnratedSession(null)}
        onOpenChange={(open) => { if (!open) setRatingDialogSession(null); }}
      />
      {upcomingSessions.length > 0 && (
        <Card className="border border-border/60 rounded-2xl shadow-xs">
          <CardHeader className="pb-2">
            <SectionHeader
              title="Upcoming Bookings"
              subtitle={`${upcomingSessions.length} scheduled`}
              action={<CalendarPlus className="h-4 w-4 text-primary" />}
            />
          </CardHeader>
          <CardContent className="space-y-2 pt-0">
            <div className="max-h-52 overflow-y-auto space-y-1.5 pr-1">
              {upcomingSessions.slice(0, 10).map((s: any) => {
                const isClass = s.kind === 'class';
                return (
                  <div key={`${s.kind}-${s.id}`} className="flex items-center justify-between gap-2 bg-muted/40 rounded-lg px-2.5 py-2">
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-foreground truncate">
                        {isClass
                          ? (s.name || s.title || 'Group Class')
                          : `PT Session${s.type ? ` (${s.type})` : ''}`}
                      </p>
                      <p className="text-[10px] text-muted-foreground truncate">
                        {safeFormatDate(s.date, 'dd MMM yyyy')}
                        {s.startTime ? ` · ${String(s.startTime).substring(0, 5)}` : ''}
                        {s.branch ? ` · ${s.branch}` : ''}
                      </p>
                    </div>
                    <Badge variant="outline" className="text-[9px] shrink-0">
                      {isClass ? 'Class' : 'PT'}
                    </Badge>
                  </div>
                );
              })}
            </div>
            <Button
              size="sm"
              variant="outline"
              className="w-full h-9 rounded-xl text-xs font-bold border-primary/20 text-primary hover:bg-primary/10"
              onClick={handleExportUpcoming}
            >
              <CalendarPlus className="h-3.5 w-3.5 mr-1.5" /> Export All to Calendar
            </Button>
          </CardContent>
        </Card>
      )}

      {/* ─── Announcement Carousel ─── */}
      {announcements.length > 0 && (
        <div className="relative overflow-hidden rounded-2xl border border-border/60 bg-card">
          {announcements.map((announcement, idx) => (
            <div
              key={announcement.id}
              className={`p-4 transition-all duration-300 ${
                idx === currentAnnouncementIndex ? 'block' : 'hidden'
              }`}
            >
              <div 
                className="cursor-pointer space-y-1"
                onClick={() => announcement.linkUrl && window.open(announcement.linkUrl, '_blank')}
              >
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-primary">Notice</span>
                  <span className="text-[10px] text-muted-foreground">{announcements.length > 1 ? `${idx + 1}/${announcements.length}` : ''}</span>
                </div>
                <p className="text-sm font-bold text-foreground">{announcement.title}</p>
                <p className="text-xs text-muted-foreground line-clamp-2 leading-relaxed">{announcement.body}</p>
              </div>
            </div>
          ))}
          {announcements.length > 1 && (
            <div className="flex justify-center gap-1.5 pb-2.5">
              {announcements.map((_, idx) => (
                <button
                  key={idx}
                  onClick={() => setCurrentAnnouncementIndex(idx)}
                  className={`h-1 rounded-full transition-all duration-200 ${
                    idx === currentAnnouncementIndex ? 'w-4 bg-primary' : 'w-1 bg-muted-foreground/30'
                  }`}
                />
              ))}
            </div>
          )}
        </div>
      )}

      {/* ─── Inzan Smart Locker Phone Key Quick Card ─── */}
      {isInzan && (
        <div
          onClick={() => onNavigate?.('locker')}
          className="cursor-pointer rounded-2xl border border-amber-500/30 bg-gradient-to-r from-amber-500/15 via-amber-500/5 to-card p-3.5 shadow-xs hover:border-amber-500/50 active:scale-[0.99] transition-all flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="h-10 w-10 rounded-xl bg-amber-500/20 border border-amber-500/30 text-amber-500 flex items-center justify-center shrink-0">
              <Lock className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-extrabold uppercase tracking-tight text-foreground">
                  {isAr ? 'مفتاح الخزنة الذكية' : 'Smart Locker Phone Key'}
                </span>
                <Badge variant="outline" className="text-[9px] font-bold px-1.5 py-0 border-amber-500/40 text-amber-500 bg-amber-500/10">
                  {isAr ? 'مباشر' : 'Live'}
                </Badge>
              </div>
              <p className="text-[11px] text-muted-foreground truncate mt-0.5">
                {isAr
                  ? 'اسحب لفتح خزنتك أو احجز خزنة جديدة أو أدخل رمز PIN'
                  : "Slide to unlock your locker, claim a Men's/Women's locker, or enter your PIN"}
              </p>
            </div>
          </div>
          <ChevronRight className="h-4 w-4 text-amber-500 shrink-0" />
        </div>
      )}

      {/* ─── Quick Shortcuts ─── */}
      <div className="bg-card border border-border/60 rounded-2xl p-3 shadow-xs">
        <div className={`grid ${shortcuts.length >= 5 ? 'grid-cols-5' : 'grid-cols-4'} gap-2`}>
          {shortcuts.map((s, idx) => (
            <button
              key={idx}
              onClick={s.action}
              className="flex flex-col items-center justify-center text-center py-2 px-1 rounded-xl hover:bg-muted/50 active:scale-95 transition-all outline-none group"
            >
              <div className="w-10 h-10 rounded-xl bg-muted/60 border border-border/50 flex items-center justify-center text-foreground group-hover:border-primary/30 group-hover:text-primary transition-all">
                {s.icon}
              </div>
              <span className="text-[11px] font-medium text-muted-foreground group-hover:text-foreground mt-1.5 transition-colors truncate w-full">
                {s.label}
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* ─── Minimalist Member Pass Card ─── */}
      <motion.div
        initial={{ opacity: 0, transform: 'translateY(12px) scale(0.975)' }}
        animate={{ opacity: 1, transform: 'translateY(0px) scale(1)' }}
        transition={{ duration: 0.42, ease: [0.23, 1, 0.32, 1] }}
        className="relative rounded-2xl bg-zinc-950 dark:bg-zinc-900 border border-zinc-800 text-white p-4.5 shadow-md overflow-hidden"
      >
        {/* Subtle accent border */}
        <div className="absolute top-0 left-0 right-0 h-[2px] bg-gradient-to-r from-transparent via-emerald-500/50 to-transparent" />
        {/* Signature metallic edge sheen */}
        <div aria-hidden="true" className="apple-card-sheen" />
        
        {/* Top Header: Member Photo, Name & Prominent ID */}
        <div className="pb-3 border-b border-zinc-800/80">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              {/* Member Photo on Pass */}
              {(() => {
                const passPhotoUrl = resolveMemberPhotoUrl(client.photoURL, (client as any).photoLocal);
                return (
                  <div 
                    className="relative h-12 w-12 rounded-xl bg-zinc-800 border border-zinc-700/80 shrink-0 overflow-hidden flex items-center justify-center cursor-pointer group"
                    onClick={() => onNavigate?.('profile')}
                    title={passPhotoUrl ? 'View Profile' : 'Upload Profile Photo'}
                  >
                    {passPhotoUrl ? (
                      <img
                        src={passPhotoUrl}
                        alt={client.name}
                        className="w-full h-full object-cover"
                        onError={(e) => {
                          const el = e.currentTarget as HTMLImageElement;
                          const fallback = getMemberPhotoFallbackUrl(passPhotoUrl, (client as any).photoLocal);
                          if (fallback && !el.dataset.triedFallback) {
                            el.dataset.triedFallback = '1';
                            el.src = fallback;
                            return;
                          }
                          el.style.display = 'none';
                        }}
                      />
                    ) : client.pendingPhotoURL ? (
                      <>
                        <img src={client.pendingPhotoURL} alt="Pending" className="w-full h-full object-cover opacity-75" />
                        <div className="absolute inset-0 bg-black/40 flex items-center justify-center">
                          <Clock className="h-4 w-4 text-amber-400" />
                        </div>
                      </>
                    ) : (
                      <div className="flex flex-col items-center justify-center text-zinc-400 group-hover:text-emerald-400 transition-colors">
                        <Camera className="h-4 w-4" />
                        <span className="text-[8px] font-bold mt-0.5">+Photo</span>
                      </div>
                    )}
                  </div>
                );
              })()}

              <div className="min-w-0">
                <div className="flex items-center gap-2 mb-0.5">
                  <span className="h-2 w-2 rounded-full bg-emerald-400" />
                  <span className="text-[10px] font-bold tracking-widest uppercase text-zinc-300">
                    {branding?.companyName || 'STRIKE'}
                  </span>
                  {client.photoModerationStatus === 'pending' && (
                    <span className="text-[9px] bg-amber-500/20 text-amber-400 px-1.5 py-0.2 rounded font-semibold">
                      Photo Pending
                    </span>
                  )}
                  {client.photoModerationStatus === 'rejected' && (
                    <span className="text-[9px] bg-rose-500/20 text-rose-400 px-1.5 py-0.2 rounded font-semibold">
                      Photo Rejected
                    </span>
                  )}
                </div>
                <h3 className="text-base sm:text-lg font-bold text-white tracking-tight truncate leading-snug">
                  {client.name}
                </h3>
              </div>
            </div>
            <span className="font-mono text-xl sm:text-2xl font-black text-white leading-none shrink-0 tracking-normal">
              {displayMemberCode ? `#${displayMemberCode}` : 'MEMBER'}
            </span>
          </div>
        </div>

        {/* Card Body: Member Info + QR Code */}
        <div className="flex items-center justify-between gap-4 pt-3.5">
          {/* Left Column */}
          <div className="flex-1 min-w-0 space-y-2.5">
            <div>
              <p className="text-[9px] font-semibold text-zinc-400 uppercase tracking-wider">Member Pass</p>
              <p className="text-sm font-bold text-white tracking-tight truncate leading-snug">
                {getClientTierBadge(client)} Membership
              </p>
            </div>

            <div className="space-y-1 text-xs">
              <p className="text-zinc-400 text-[11px]">
                Branch: <span className="font-semibold text-zinc-200">{client.branch || 'Main Branch'}</span>
              </p>
              <p className="text-zinc-400 text-[11px]">
                Valid: <span className="font-semibold text-zinc-200">{formatOptionalDate(client.membershipExpiry)}</span>
              </p>
            </div>
          </div>

          {/* Right Column: QR Code (Opens Apple Wallet-Style Drag Sheet) */}
          <div className="flex flex-col items-center shrink-0">
            {client.status !== 'Expired' ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light');
                    setQrSheetOpen(true);
                  }}
                  className="bg-white p-2 rounded-xl border border-zinc-700/80 shadow-sm w-20 h-20 flex items-center justify-center cursor-pointer hover:scale-105 active:scale-95 touch-manipulation transition-transform duration-150 ease-[cubic-bezier(0.23,1,0.32,1)]"
                  title="Tap to open Member Wallet Pass"
                >
                  <QRCodeSVG 
                    value={memberQrValue} 
                    size={68} 
                    level="H" 
                    includeMargin={false}
                    fgColor="#09090b"
                  />
                </button>
                <AppleBottomSheet
                  open={qrSheetOpen}
                  onOpenChange={setQrSheetOpen}
                  title={branding?.companyName || 'INZAN Member Pass'}
                  subtitle="Scan at reception or turnstile to check in"
                >
                  <div className="py-3 flex flex-col items-center text-center space-y-4">
                    <div className="bg-white p-5 rounded-3xl border border-border/60 shadow-lg inline-block">
                      <QRCodeSVG 
                        value={memberQrValue} 
                        size={200} 
                        level="H" 
                        includeMargin={false}
                        fgColor="#09090b"
                      />
                    </div>
                    <div className="space-y-1">
                      <div className="font-mono text-2xl font-black tracking-tight tabular-nums text-foreground">
                        {displayMemberCode ? `#${displayMemberCode}` : client.name}
                      </div>
                      <div className="text-xs font-semibold text-muted-foreground">
                        {client.name} · {getClientTierBadge(client)} Membership
                      </div>
                    </div>
                    <div className="w-full grid grid-cols-2 gap-2.5 text-left pt-1">
                      <div className="rounded-2xl border border-border/70 bg-muted/40 p-3">
                        <div className="text-[10px] font-bold uppercase text-muted-foreground">Branch</div>
                        <div className="text-xs font-bold text-foreground mt-0.5 truncate">
                          {client.branch || 'Main Branch'}
                        </div>
                      </div>
                      <div className="rounded-2xl border border-border/70 bg-muted/40 p-3">
                        <div className="text-[10px] font-bold uppercase text-muted-foreground">Valid Until</div>
                        <div className="text-xs font-bold text-foreground mt-0.5 tabular-nums">
                          {formatOptionalDate(client.membershipExpiry)}
                        </div>
                      </div>
                    </div>
                  </div>
                </AppleBottomSheet>
              </>
            ) : (
              <div className="bg-zinc-800/80 border border-zinc-700 rounded-xl w-20 h-20 flex flex-col items-center justify-center text-zinc-400 gap-1">
                <Lock className="h-5 w-5" />
                <span className="text-[9px] font-bold uppercase tracking-wider">Locked</span>
              </div>
            )}
            <span className="text-[9px] text-zinc-400 font-medium tracking-wide mt-1">Tap to enlarge</span>
          </div>
        </div>
      </motion.div>

      {/* ─── Dumbproof 2x3 Quick-Action Pad (INZAN Member Mobile) ─── */}
      {isInzan && (
        <div className="space-y-2.5">
          <div className="grid grid-cols-2 gap-2.5">
            {[
              {
                id: 'locker',
                label: isAr ? 'الخزنة الذكية' : 'Smart Locker',
                sub: isAr ? 'فتح وحجز الخزائن' : 'Unlock & Phone Key',
                icon: Lock,
                color: 'text-foreground bg-muted border border-border/60',
              },
              {
                id: 'booking',
                label: isAr ? 'احجز حصة / PT' : 'Book Class / PT',
                sub: isAr ? 'جدولة التدريبات' : 'Reserve Sessions',
                icon: Calendar,
                color: 'text-foreground bg-muted border border-border/60',
              },
              {
                id: 'loyalty',
                label: isAr ? 'ولاء إنزان' : 'INZAN Loyalty',
                sub: isAr ? 'النقاط والمستويات' : 'Points & Tier Perks',
                icon: Award,
                color: 'text-foreground bg-muted border border-border/60',
              },
              {
                id: 'juicebar',
                label: isAr ? 'إيرثز كيتشن' : "Earth's Kitchen",
                sub: isAr ? 'مشروبات ووجبات' : 'Order Shakes & Food',
                icon: ShoppingBag,
                color: 'text-foreground bg-muted border border-border/60',
              },
              {
                id: 'invites',
                label: isAr ? 'الضيوف والإحالات' : 'Guests & Referrals',
                sub: isAr ? 'دعوات الأصدقاء والإحالات' : 'Invites & Friend Passes',
                icon: UserPlus,
                color: 'text-foreground bg-muted border border-border/60',
              },
              {
                id: 'workouts',
                label: isAr ? 'التمارين' : 'Workouts',
                sub: isAr ? 'مؤقتات · تسجيل حر · خطتك' : 'Timers · Custom Log · Plan',
                icon: Dumbbell,
                color: 'text-foreground bg-muted border border-border/60',
              },
            ].map((tile, idx) => {
              const Icon = tile.icon;
              return (
                <motion.button
                  key={tile.id}
                  type="button"
                  initial={{ opacity: 0, transform: 'translateY(10px) scale(0.97)' }}
                  animate={{ opacity: 1, transform: 'translateY(0px) scale(1)' }}
                  transition={{
                    duration: 0.34,
                    delay: [0.04, 0.085, 0.12, 0.15, 0.175, 0.195][idx] ?? 0.18,
                    ease: [0.23, 1, 0.32, 1],
                  }}
                  whileTap={{ scale: 0.965 }}
                  onClick={() => {
                    triggerHaptic('light');
                    onNavigate?.(tile.id);
                  }}
                  className="apple-glass-card p-2.5 min-[390px]:p-3.5 rounded-2xl border border-border/70 bg-card hover:bg-muted/60 touch-manipulation select-none transition-[background-color,border-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] text-left flex items-center gap-2 min-[390px]:gap-3 min-h-[64px] min-[390px]:min-h-[68px]"
                >
                  <div className={`h-9 w-9 min-[390px]:h-10 min-[390px]:w-10 rounded-xl flex items-center justify-center shrink-0 ${tile.color}`}>
                    <Icon className="h-4.5 w-4.5 min-[390px]:h-5 min-[390px]:w-5" />
                  </div>
                  <div className="min-w-0">
                    <p className="font-bold text-xs text-foreground truncate">{tile.label}</p>
                    <p className="text-[10px] text-muted-foreground truncate">{tile.sub}</p>
                  </div>
                </motion.button>
              );
            })}
          </div>

          {/* Big Full-Width Monochrome Action Button for Guests, Referrals & Invites */}
          <button
            type="button"
            onClick={() => onNavigate?.('invites')}
            className="w-full min-h-[76px] p-4 rounded-2xl border-2 border-foreground bg-card hover:bg-muted/60 active:scale-[0.99] transition-all text-left flex items-center justify-between gap-3 shadow-xs cursor-pointer"
          >
            <div className="flex items-center gap-3.5 min-w-0">
              <div className="h-12 w-12 rounded-xl bg-foreground text-background flex items-center justify-center shrink-0">
                <UserPlus className="h-6 w-6" />
              </div>
              <div className="min-w-0">
                <p className="inzan-eyebrow text-muted-foreground truncate">
                  {isAr ? '[ الضيوف · الإحالات · الدعوات ]' : '[ GUESTS · REFERRALS · INVITES ]'}
                </p>
                <p className="font-bold text-sm text-foreground mt-0.5 truncate">
                  {isAr ? 'أرسل دعوة ضيف أو أحل أصدقاءك' : 'Send a Free Friend Guest Pass or Refer Friends'}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Badge variant="outline" className="font-mono text-[10px] font-bold">
                [ {Number(client.guestInvitesRemaining ?? (client as any).invitationsRemaining ?? 0)} {isAr ? 'دعوات' : 'PASSES'} ]
              </Badge>
              <ChevronRight className="h-4 w-4 text-muted-foreground" />
            </div>
          </button>
        </div>
      )}

      {/* ─── Minimalist Stats Grid ─── */}
      <div className="grid grid-cols-2 gap-3">
        {/* Package Card */}
        <div className="p-3.5 bg-card border border-border/60 rounded-2xl flex flex-col justify-between h-[96px] shadow-xs">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="text-[10px] font-semibold uppercase tracking-wider">Package</span>
            <Trophy className="h-3.5 w-3.5 text-muted-foreground" />
          </div>
          <div>
            <p className="text-sm font-bold text-foreground truncate" title={client.packageType || 'None'}>
              {client.packageType || 'No Active Plan'}
            </p>
            <p className="text-[10px] text-muted-foreground font-medium mt-0.5">
              {daysToExpiry !== null 
                ? (daysToExpiry < 0 ? 'Expired' : daysToExpiry === 0 ? 'Expires today' : `${daysToExpiry} days remaining`)
                : 'Standard Plan'}
            </p>
          </div>
        </div>

        {/* Sessions Card */}
        <div className="p-3.5 bg-card border border-border/60 rounded-2xl flex flex-col justify-between h-[96px] shadow-xs">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="text-[10px] font-semibold uppercase tracking-wider">{isAr ? 'الحصص' : 'Sessions'}</span>
            <Sparkles className="h-3.5 w-3.5 text-muted-foreground" />
          </div>
          <div>
            {client.sessionsRemaining === 'unlimited' ? (
              <p className="text-xl font-bold font-mono text-emerald-500">{isAr ? 'غير محدود' : 'Unlimited'}</p>
            ) : (
              <p className="text-2xl font-bold font-mono text-foreground tracking-tight">
                {client.sessionsRemaining ?? 0}
                <span className="text-xs font-normal text-muted-foreground font-sans ml-1">{isAr ? 'متبقي' : 'left'}</span>
              </p>
            )}
            <p className="text-[10px] text-muted-foreground font-medium mt-0.5">
              {client.sessionsRemaining === 'unlimited' || Number(client.sessionsRemaining || 0) > 0
                ? (isAr ? 'جاهز للحجز' : 'Ready to book')
                : (isAr ? 'يحتاج تجديد' : 'Needs renewal')}
            </p>
          </div>
        </div>

        {/* Streak Card */}
        <div className="p-3.5 bg-card border border-border/60 rounded-2xl flex flex-col justify-between h-[96px] shadow-xs">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="text-[10px] font-semibold uppercase tracking-wider">{isAr ? 'السلسلة' : 'Streak'}</span>
            <Flame className="h-3.5 w-3.5 text-amber-500" />
          </div>
          <div>
            <p className="text-2xl font-bold font-mono text-foreground tracking-tight">
              {streak.current}
              <span className="text-xs font-normal text-muted-foreground font-sans ml-1">{isAr ? 'يوم' : 'days'}</span>
            </p>
            <p className="text-[10px] text-muted-foreground font-medium mt-0.5">
              {isAr ? `الأفضل: ${streak.best} يوم` : `Best record: ${streak.best} days`}
            </p>
          </div>
        </div>

        {/* Last Check-in Card */}
        <div className="p-3.5 bg-card border border-border/60 rounded-2xl flex flex-col justify-between h-[96px] shadow-xs">
          <div className="flex items-center justify-between text-muted-foreground">
            <span className="text-[10px] font-semibold uppercase tracking-wider">{isAr ? 'آخر زيارة' : 'Last Visit'}</span>
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
          </div>
          <div>
            {lastCheckIn ? (
              <>
                <p className="text-sm font-bold text-foreground truncate">
                  {(() => {
                    const d = toValidDate(lastCheckIn);
                    return d && isToday(d) ? 'Today' : safeFormatDate(lastCheckIn, 'EEE, dd MMM');
                  })()}
                </p>
                <p className="text-[10px] text-muted-foreground font-medium mt-0.5">
                  {safeFormatDate(lastCheckIn, 'h:mm a')}
                </p>
              </>
            ) : (
              <>
                <p className="text-sm font-semibold text-muted-foreground">No visits</p>
                <p className="text-[10px] text-muted-foreground/60 mt-0.5">Start today</p>
              </>
            )}
          </div>
        </div>
      </div>

      {/* ─── Shop Button ─── */}
      {onSwitchToStore && (
        <Button 
          onClick={onSwitchToStore}
          className="w-full bg-primary hover:bg-primary/90 text-primary-foreground rounded-xl h-11 text-xs font-bold shadow-xs flex items-center justify-center gap-2"
        >
          <ShoppingBag className="h-4 w-4" /> Shop Session Packages
        </Button>
      )}

      {/* ─── Gym Peak Hours ─── */}
      <Card className="border border-border/60 bg-card rounded-2xl shadow-xs overflow-hidden">
        <CardHeader className="p-4 pb-2">
          <CardTitle className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
            <Users className="h-3.5 w-3.5 text-primary" /> Gym Peak Hours
          </CardTitle>
          <CardDescription className="text-[11px] text-muted-foreground mt-0.5">
            Average hourly gym occupancy
          </CardDescription>
        </CardHeader>
        <CardContent className="p-4 pt-2">
          {loadingTraffic ? (
            <div className="flex items-center justify-center py-6">
              <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-primary" />
            </div>
          ) : trafficData.some(d => d.count > 0) ? (
            (() => {
              const maxCount = Math.max(1, ...trafficData.map((d: any) => Number(d.count) || 0));
              return (
                <div className="pt-2">
                  <div className="h-24 w-full flex items-end gap-1 border-b border-border/50 pb-1">
                    {trafficData.map((d: any) => {
                      const count = Number(d.count) || 0;
                      const pct = count > 0 ? Math.max(8, Math.round((count / maxCount) * 100)) : 3;
                      return (
                        <div
                          key={d.hour ?? d.label}
                          title={`${d.label}: ${count} check-ins`}
                          className="flex-1 h-full flex items-end group"
                        >
                          <div
                            style={{ height: `${pct}%` }}
                            className={`w-full rounded-t-sm transition-opacity group-hover:opacity-80 ${
                              count === 0
                                ? 'bg-muted/60'
                                : theme === 'dark'
                                ? 'bg-zinc-200'
                                : 'bg-zinc-900'
                            }`}
                          />
                        </div>
                      );
                    })}
                  </div>
                  <div className="flex justify-between items-center pt-1.5 text-[9px] text-muted-foreground font-medium">
                    <span>{trafficData[0]?.label || '6am'}</span>
                    <span>{trafficData[Math.floor(trafficData.length / 2)]?.label || '2pm'}</span>
                    <span>{trafficData[trafficData.length - 1]?.label || '10pm'}</span>
                  </div>
                </div>
              );
            })()
          ) : (
            <div className="py-4 text-center text-xs text-muted-foreground italic">
              No recent attendance data available.
            </div>
          )}
        </CardContent>
      </Card>



      {/* ─── Personal Records & Recent Fitness Logs (Hidden on Strike until rollout) ─── */}
      {!isStrike && (
        <>
      {/* ─── Personal Records (PRs) ─── */}
      {prsList.length > 0 && (
        <div className="space-y-3">
          <h3 className="text-sm font-bold flex items-center gap-1.5">
            <Award className="h-4 w-4 text-primary" /> Personal Records
          </h3>
          <div className="flex flex-wrap gap-2">
            {prsList.map((pr, idx) => (
              <div
                key={idx}
                className="bg-primary/5 text-primary border border-primary/20 text-[10px] py-2 px-3 rounded-xl flex flex-col items-start gap-0.5 leading-snug max-w-full"
              >
                <span className="font-bold leading-tight break-words">{pr.exercise}</span>
                <span className="font-mono text-xs leading-tight">{pr.weight} kg × {pr.reps}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ─── Recent Fitness Logs ─── */}
      <div className="space-y-3">
        <h3 className="text-sm font-bold flex items-center gap-1.5">
          <Activity className="h-4 w-4 text-primary" /> Recent Workouts
        </h3>

        {performanceLogs.length > 0 ? (
          <div className="space-y-3">
            {performanceLogs.slice(0, 3).map(log => (
              <Card key={log.id} className="border bg-card/40 hover:bg-card/75 transition-colors shadow-sm">
                <CardContent className="p-4 space-y-2">
                  <div className="flex justify-between items-center text-[10px] font-mono text-muted-foreground border-b pb-2">
                    <span className="font-bold text-foreground">Coach {log.coachName}</span>
                    <span>{safeFormatDate(log.date, 'dd MMM yyyy')}</span>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-xs">
                    {log.weight && (
                      <div className="bg-muted/40 p-2.5 rounded-xl border">
                        <span className="text-[9px] text-muted-foreground block uppercase font-bold">Weight</span>
                        <strong className="text-sm font-bold text-foreground">{log.weight} kg</strong>
                      </div>
                    )}
                  </div>

                  {log.workoutNotes && (
                    <div className="text-xs">
                      <span className="text-[9px] text-muted-foreground block uppercase font-bold">Notes</span>
                      <p className="mt-1 text-muted-foreground leading-relaxed bg-muted/20 p-2 rounded-lg border text-[11px]">"{log.workoutNotes}"</p>
                    </div>
                  )}

                  {log.prs && log.prs.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {log.prs.map((pr: any, i: number) => (
                        <Badge
                          key={i}
                          variant="outline"
                          className="h-auto whitespace-normal py-1 px-2.5 leading-snug text-left bg-primary/5 text-primary border-primary/20 text-[9px] font-medium"
                        >
                          {pr.exercise}: {pr.weight}kg × {pr.reps}
                        </Badge>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>
            ))}
            {performanceLogs.length > 3 && (
              <Button 
                variant="ghost" 
                className="w-full text-xs text-muted-foreground hover:text-foreground"
                onClick={() => onNavigate?.('profile-progress')}
              >
                View all {performanceLogs.length} workout logs <ChevronRight className="h-3 w-3 ml-1" />
              </Button>
            )}
          </div>
        ) : (
          <Card className="border-dashed bg-muted/20">
            <CardContent className="py-8 text-center text-muted-foreground text-xs italic">
              No fitness logs yet. Ask your coach to log your stats during your next session!
            </CardContent>
          </Card>
        )}
      </div>
        </>
      )}

      {/* ─── Club Announcement Pop-Up Modal ─── */}
      <Dialog 
        open={!!activeAnnouncementModal} 
        onOpenChange={(open) => {
          if (!open && activeAnnouncementModal) {
            try {
              localStorage.setItem(`seen_announcement_${activeAnnouncementModal.id}`, 'true');
            } catch {}
            setActiveAnnouncementModal(null);
          }
        }}
      >
        <DialogContent className="sm:max-w-md border-2 border-primary/30 p-0 overflow-hidden rounded-3xl bg-card">
          <div className="bg-gradient-to-r from-primary/20 via-primary/10 to-background p-5 border-b border-border/60">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="h-9 w-9 rounded-xl bg-primary text-primary-foreground flex items-center justify-center shadow-sm">
                  <Megaphone className="h-5 w-5" />
                </div>
                <div>
                  <Badge variant="outline" className="text-[10px] font-bold border-primary/40 text-primary">
                    Club Announcement
                  </Badge>
                  <p className="text-[10px] text-muted-foreground mt-0.5">
                    {activeAnnouncementModal?.createdAt ? safeFormatDate(activeAnnouncementModal.createdAt, 'EEE, d MMM yyyy') : 'Important Update'}
                  </p>
                </div>
              </div>
            </div>
            <h2 className="text-lg font-black tracking-tight text-foreground uppercase mt-3">
              {activeAnnouncementModal?.title}
            </h2>
          </div>

          <div className="p-5 space-y-4">
            {activeAnnouncementModal?.imageUrl && (
              <img 
                src={activeAnnouncementModal.imageUrl} 
                alt="Announcement" 
                className="w-full h-44 object-cover rounded-2xl border"
              />
            )}
            <p className="text-sm text-foreground/90 leading-relaxed whitespace-pre-line font-medium">
              {activeAnnouncementModal?.body}
            </p>
          </div>

          <div className="p-4 bg-muted/20 border-t flex items-center justify-between gap-2">
            {activeAnnouncementModal?.linkUrl ? (
              <Button
                variant="outline"
                size="sm"
                className="text-xs font-bold gap-1 rounded-xl h-9"
                onClick={() => window.open(activeAnnouncementModal.linkUrl, '_blank')}
              >
                Learn More <ExternalLink className="h-3 w-3" />
              </Button>
            ) : <div />}

            <Button
              size="sm"
              className="text-xs font-bold bg-primary text-primary-foreground hover:bg-primary/90 rounded-xl px-5 h-9"
              onClick={() => {
                if (activeAnnouncementModal) {
                  try {
                    localStorage.setItem(`seen_announcement_${activeAnnouncementModal.id}`, 'true');
                  } catch {}
                  setActiveAnnouncementModal(null);
                }
              }}
            >
              Got It
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* ─── App Download & Setup Instructions Modal ─── */}
      <Dialog open={isAppDownloadModalOpen} onOpenChange={setIsAppDownloadModalOpen}>
        <DialogContent className="sm:max-w-md border-2 border-primary/30 rounded-3xl p-5 bg-card">
          <DialogHeader>
            <DialogTitle className="text-base font-black uppercase tracking-tight flex items-center gap-2 text-foreground">
              <Smartphone className="h-5 w-5 text-primary" /> Download {brandDisplayName} App
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              Get the native mobile experience with real-time class announcements and instant check-in.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2 text-xs">
            <div className="bg-primary/5 p-3.5 rounded-2xl border border-primary/20 space-y-2">
              <p className="font-bold text-foreground flex items-center gap-2">
                <span className="h-5 w-5 rounded-full bg-primary text-primary-foreground flex items-center justify-center text-[10px] font-black">1</span>
                <span>Your App Login Details:</span>
              </p>
              <div className="bg-background/80 p-2.5 rounded-xl border border-border/60 font-mono text-[11px] space-y-1">
                <p><span className="text-muted-foreground">Member ID:</span> <strong className="text-foreground">#{displayMemberCode || client.id}</strong></p>
                <p><span className="text-muted-foreground">Phone:</span> <strong className="text-foreground">{client.phone || 'On file'}</strong></p>
                <p><span className="text-muted-foreground">Default Password:</span> <strong className="text-primary">12345678</strong></p>
              </div>
            </div>

            <div className="space-y-2.5">
              <div className="flex items-start gap-3 bg-muted/30 p-3 rounded-2xl border border-border/50">
                <div className="text-lg">🍏</div>
                <div className="space-y-0.5">
                  <p className="font-bold text-foreground">Apple iOS (iPhone / iPad)</p>
                  <p className="text-[11px] text-muted-foreground">
                    Available on Apple App Store or via {brandDisplayName} TestFlight. When installing, tap <strong>Allow Notifications</strong> when prompted.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3 bg-muted/30 p-3 rounded-2xl border border-border/50">
                <div className="text-lg">🤖</div>
                <div className="space-y-0.5">
                  <p className="font-bold text-foreground">Google Android</p>
                  <p className="text-[11px] text-muted-foreground">
                    Download via Google Play or the direct {brandDisplayName} APK link. Enable notification permissions to receive schedule updates.
                  </p>
                </div>
              </div>
            </div>

            <div className="bg-amber-500/10 border border-amber-500/20 p-3 rounded-2xl text-[11px] text-amber-600 dark:text-amber-400">
              💡 <strong>Instant Web App (PWA):</strong> On Safari (iPhone), tap the <strong>Share</strong> button and choose <strong>"Add to Home Screen"</strong> for a full-screen app experience.
            </div>
          </div>

          <DialogFooter>
            <Button
              className="w-full rounded-xl text-xs font-bold h-10 bg-primary text-primary-foreground"
              onClick={() => setIsAppDownloadModalOpen(false)}
            >
              Got It
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
