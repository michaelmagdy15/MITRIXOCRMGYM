import React, { useState, useEffect, useMemo, useRef } from 'react';
import { AnimatePresence, motion, MotionConfig } from 'motion/react';
import { awardAppDownloadWelcomePoints } from '../services/pointsService';
import { useAuth } from '../contexts/AuthContext';
import { useSettings } from '../contexts/SettingsContext';
import { useTheme } from '../contexts/ThemeContext';
import { useLanguage } from '../contexts/LanguageContext';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { QrCode, Lock, Globe, UserPlus, User, LogOut, Sun, Moon, Calendar, Users, History, TrendingUp, Package, ShoppingBag, Bell, Coins, AlertCircle, Activity, Dumbbell, Award, MoreHorizontal, Menu, X, ChevronLeft, Scale } from 'lucide-react';
import { InzanLogo } from '../components/InzanLogo';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { auth, db, getTenantId } from '../firebase';
import { isSgfOnlyClient } from '../utils/sgfScope';
import { resolveStrikeEffectiveClient } from '../utils/strikeActivePackage';
import { MemberLiveWorkout } from './MemberLiveWorkout';
import { getLiveWorkoutDocId, type LiveWorkoutSessionDoc } from '../utils/liveWorkoutSync';
import { collection, query, where, doc, documentId, getDoc, getDocs, limit, onSnapshot, setDoc } from 'firebase/firestore';
import { differenceInCalendarDays, parseISO } from 'date-fns';
import { Client } from '../types';
import { normalizeEgyptPhone, getEgyptPhoneVariants } from '../utils/phoneUtils';
import { getPreferredMemberCode, getMemberCodeSearchVariants } from '../constants';
import { prefetchMemberLockerStatus } from '../utils/inzanLockerClient';
import { getMemberCategory, toCanonicalTier, CANONICAL_TIER_LABELS } from '../utils/memberCategories';
import { triggerHaptic } from '../utils/haptics';
import { fetchMemberBootstrapD1, isD1AdapterActive, readCachedMemberBootstrap } from '../lib/d1FirestoreAdapter';

import MemberHome from './MemberHome';
import MemberNotificationBell from './MemberNotificationBell';
import { MemberScreenSkeleton } from './components/Skeleton';
import { AppleBottomSheet } from './components/AppleBottomSheet';
import { WorkoutTimerProvider } from './contexts/WorkoutTimerContext';
import { DynamicIslandActivity } from './components/DynamicIslandActivity';
import type { ExerciseHubSubView } from '../components/ExerciseLibraryHub';

const MemberSessions = React.lazy(() => import('./MemberSessions'));
const MemberPackages = React.lazy(() => import('./MemberPackages'));
const MemberAttendance = React.lazy(() => import('./MemberAttendance'));
const MemberProfile = React.lazy(() => import('./MemberProfile'));
const MemberClasses = React.lazy(() => import('./MemberClasses'));
const MemberSubscription = React.lazy(() => import('./MemberSubscription'));
const MemberProgress = React.lazy(() => import('./MemberProgress'));
const MemberLocker = React.lazy(() => import('./MemberLocker'));
const MemberJuiceBar = React.lazy(() => import('./MemberJuiceBar'));
const MemberInvites = React.lazy(() => import('./MemberInvites'));
const MemberNutrition = React.lazy(() => import('./MemberNutrition'));
const GuestPortal = React.lazy(() => import('./GuestPortal'));
const CartDrawer = React.lazy(() => import('./CartDrawer'));
const MemberWallet = React.lazy(() => import('./MemberWallet'));
const MemberBadges = React.lazy(() => import('./MemberBadges'));
const MemberRewards = React.lazy(() => import('./MemberRewards'));
const MemberBodyTracker = React.lazy(() => import('./MemberBodyTracker'));
const MemberInBodyBooking = React.lazy(() => import('./MemberInBodyBooking'));
const ExerciseLibraryHub = React.lazy(() => import('../components/ExerciseLibraryHub'));
const InzanGuestPortal = React.lazy(() => import('./InzanGuestPortal'));


type MemberTab = 'home' | 'booking' | 'workouts' | 'juicebar' | 'wallet' | 'locker' | 'loyalty' | 'invites' | 'nutrition' | 'profile';

const NAV_ITEMS: { tab: MemberTab; label: string; icon: React.ReactNode }[] = [
  { tab: 'home',     label: 'Pass',       icon: <QrCode className="h-5 w-5" /> },
  { tab: 'locker',   label: 'Locker',     icon: <Lock className="h-5 w-5" /> },
  { tab: 'booking',  label: 'Bookings',   icon: <Calendar className="h-5 w-5" /> },
  { tab: 'loyalty',  label: 'Loyalty',    icon: <Award className="h-5 w-5" /> },
  { tab: 'workouts', label: 'Workouts',   icon: <Dumbbell className="h-5 w-5" /> },
  { tab: 'juicebar', label: "Kitchen",    icon: <ShoppingBag className="h-5 w-5" /> },
  { tab: 'wallet',   label: 'Wallet',     icon: <Coins className="h-5 w-5" /> },
  { tab: 'invites',  label: 'Invites',    icon: <UserPlus className="h-5 w-5" /> },
  { tab: 'nutrition', label: 'Nutrition', icon: <Activity className="h-5 w-5" /> },
  { tab: 'profile',  label: 'Profile',    icon: <User className="h-5 w-5" /> },
];

interface MemberPortalProps {
  isGuest?: boolean;
  onSwitchToCRM?: (tab?: string) => void;
  onSwitchToStore?: (packageId?: string) => void;
  initialTab?: string;
}

const getClientTierBadge = (client?: Client | null): string => {
  if (!client) return 'Adults';
  const cat = getMemberCategory(client);
  return CANONICAL_TIER_LABELS[toCanonicalTier(cat)] || cat || 'Adults';
};

const formatSwitcherLabel = (client: Client, primaryClient?: Client | null): string => {
  const code = getPreferredMemberCode(client);
  const memberId = code ? ` #${code}` : '';
  const you = primaryClient && client.id === primaryClient.id ? ' (You)' : '';
  return `${client.name}${memberId} - ${getClientTierBadge(client)}${you}`;
};

export default function MemberPortal({ isGuest = false, onSwitchToCRM, onSwitchToStore, initialTab }: MemberPortalProps = {}) {
  const { currentUser, logout } = useAuth();
  const { branding, features } = useSettings();
  const { theme, toggleTheme, themeLocked } = useTheme();
  const { language, toggleLanguage, isRtl } = useLanguage();

  const isStrike = useMemo(() => {
    const tenantId = getTenantId();
    return tenantId.toLowerCase().includes('strike') || (branding?.companyName || '').toLowerCase().includes('strike');
  }, [branding?.companyName]);

  const isInzan = useMemo(() => {
    const tenantId = getTenantId();
    return tenantId.toLowerCase().includes('inzan') || (branding?.companyName || '').toLowerCase().includes('inzan');
  }, [branding?.companyName]);

  // Strike-only temporary feature hide (until team meeting decides on rollout)
  const strikeHidePointsAndWorkouts = isStrike;

  const isMobile = useMemo(() => {
    return /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|mitrixogymcrmCRM-Mobile|Strike.*Mobile|Inzan.*Mobile/i.test(navigator.userAgent) || window.innerWidth < 768;
  }, []);
  
  const filteredNavItems = useMemo(() => {
    const arLabels: Record<MemberTab, string> = {
      home: 'بطاقتي',
      locker: 'الخزنة',
      booking: 'الحجوزات',
      loyalty: 'المكافآت',
      workouts: 'التمارين',
      juicebar: 'الكافيتريا',
      wallet: 'المحفظة',
      invites: 'الدعوات',
      nutrition: 'التغذية',
      profile: 'حسابي',
    };
    return NAV_ITEMS.filter((item) => {
      if (item.tab === 'home' && features.qrCheckin === false) return false;
      if (item.tab === 'loyalty' && !isInzan) return false;
      if (item.tab === 'workouts' && (features.workoutLibrary === false || strikeHidePointsAndWorkouts)) return false;
      if (item.tab === 'juicebar') {
        if (isStrike && isMobile && features.juiceBar !== true) return false;
        if (features.juiceBar === false) return false;
      }
      if (item.tab === 'locker') {
        const smartLockersOn = features.inzanSmartLockers !== undefined ? features.inzanSmartLockers : isInzan;
        if (features.locker === false && !smartLockersOn) return false;
      }
      if (item.tab === 'wallet' && features.wallet === false) return false;
      if (item.tab === 'invites' && (features.operations === false || features.guestInvites === false)) return false;
      if (item.tab === 'nutrition') {
        const nutritionOn = features.nutrition !== undefined ? features.nutrition : isInzan;
        if (!nutritionOn) return false;
      }
      return true;
    }).map(item => {
      if (language === 'ar') {
        return { ...item, label: arLabels[item.tab] || item.label };
      }
      if (item.tab === 'home' && isStrike && isMobile) {
        return { ...item, label: 'Home Screen' };
      }
      if (item.tab === 'juicebar' && !isInzan) {
        return { ...item, label: 'Juice Bar' };
      }
      return item;
    });
  }, [features, isStrike, isInzan, isMobile, language, strikeHidePointsAndWorkouts]);

  const [activeTab, setActiveTabState] = useState<MemberTab>((initialTab as MemberTab) || 'home');
  const [navDirection, setNavDirection] = useState<1 | -1>(1);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);

  const navigateMemberTab = (nextTab: MemberTab) => {
    setNavDirection(() => {
      if (nextTab === 'home') return -1;
      if (activeTab === 'home') return 1;
      const curIdx = visibleNavItems.findIndex((i) => i.tab === activeTab);
      const nextIdx = visibleNavItems.findIndex((i) => i.tab === nextTab);
      if (curIdx !== -1 && nextIdx !== -1 && nextIdx < curIdx) return -1;
      return 1;
    });
    React.startTransition(() => setActiveTabState(nextTab));
  };
  const setActiveTab = navigateMemberTab;

  useEffect(() => {
    if (initialTab) {
      setActiveTab(initialTab as MemberTab);
    }
  }, [initialTab]);

  useEffect(() => {
    (window as any).__dismissMobileSplash?.();
  }, []);

  const [primaryClient, setPrimaryClient] = useState<Client | null>(null);
  const [activeClient, setActiveClient] = useState<Client | null>(null);
  const [linkedClients, setLinkedClients] = useState<Client[]>([]);
  const [liveWorkoutDoc, setLiveWorkoutDoc] = useState<LiveWorkoutSessionDoc | null>(null);
  const [liveWorkoutOpen, setLiveWorkoutOpen] = useState(false);
  const autoOpenedLiveStartedAtRef = React.useRef<string>('');
    const [selectedClientId, setSelectedClientId] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [workoutsInitialSubView, setWorkoutsInitialSubView] = useState<ExerciseHubSubView | undefined>(undefined);
  const welcomeAwardCheckedRef = useRef<Set<string>>(new Set());
  const bootstrappedSiblingClientIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!primaryClient?.id || !isInzan || features.wallet === false) return;
    if (welcomeAwardCheckedRef.current.has(primaryClient.id)) return;
    welcomeAwardCheckedRef.current.add(primaryClient.id);
    awardAppDownloadWelcomePoints(primaryClient.id, primaryClient.name).catch(() => {});
  }, [primaryClient?.id, primaryClient?.name, isInzan, features.wallet]);

  // Background prefetch MemberLocker chunk + API data so tapping Locker opens instantaneously
  useEffect(() => {
    if (!activeClient?.id || !isInzan) return;
    const t = window.setTimeout(() => {
      void import('./MemberLocker');
      void prefetchMemberLockerStatus(activeClient.id);
    }, 600);
    return () => window.clearTimeout(t);
  }, [activeClient?.id, isInzan]);

  // Booking and Profile Sub-tabs state (default to group classes schedule, or PT if member has PT package)
  const [bookingSubTab, setBookingSubTab] = useState<'pt' | 'group' | 'inbody'>('group');

  useEffect(() => {
    if (activeClient) {
      const packages: any[] = Array.isArray(activeClient.packages) ? activeClient.packages : [];
      const hasActivePt = packages.some(p => {
        const pStatus = (p.status || '').toLowerCase();
        if (pStatus === 'expired' || pStatus === 'inactive' || pStatus === 'cancelled') return false;
        return p.type === 'pt' || p.isPT === true || 
          (p.name || '').toLowerCase().includes('pt') || 
          (p.packageName || '').toLowerCase().includes('pt') ||
          (p.name || '').toLowerCase().includes('private') || 
          (p.packageName || '').toLowerCase().includes('private');
      });
      const hasActiveClass = packages.some(p => {
        const pStatus = (p.status || '').toLowerCase();
        if (pStatus === 'expired' || pStatus === 'inactive' || pStatus === 'cancelled') return false;
        const isPt = p.type === 'pt' || p.isPT === true || 
          (p.name || '').toLowerCase().includes('pt') || 
          (p.packageName || '').toLowerCase().includes('pt') ||
          (p.name || '').toLowerCase().includes('private') || 
          (p.packageName || '').toLowerCase().includes('private');
        return !isPt;
      });

      if (hasActivePt && !hasActiveClass) {
        setBookingSubTab('pt');
      }
    }
  }, [activeClient]);
  
  const profileSubTabsList = useMemo(() => {
    const list = [
      { id: 'settings', label: language === 'ar' ? 'الإعدادات' : 'Settings' },
      { id: 'progress', label: language === 'ar' ? 'التقدم و InBody' : 'Progress', pointSystemRequired: true },
      { id: 'membership', label: language === 'ar' ? 'العضوية' : 'Membership' },
      { id: 'attendance', label: language === 'ar' ? 'الحضور' : 'History' },
      { id: 'badges', label: language === 'ar' ? 'الأوسمة' : 'Badges', pointSystemRequired: true },
      { id: 'rewards', label: language === 'ar' ? 'المكافآت' : 'Rewards', pointSystemRequired: true },
    ];
    return list.filter(tab => !tab.pointSystemRequired || (!strikeHidePointsAndWorkouts && features.pointsSystem !== false));
  }, [features.pointsSystem, language, strikeHidePointsAndWorkouts]);

  const [profileSubTab, setProfileSubTab] = useState<'settings' | 'progress' | 'membership' | 'attendance' | 'badges' | 'rewards'>('settings');

  // Ensure active tab resets if current active tab gets disabled
  useEffect(() => {
    if (features.qrCheckin === false && activeTab === 'home') {
      setActiveTab('booking');
    }
    if (strikeHidePointsAndWorkouts && activeTab === 'workouts') {
      setActiveTab('home');
    }
  }, [features.qrCheckin, activeTab, strikeHidePointsAndWorkouts]);

  // Ensure profile sub-tab resets if current subtab gets disabled
  useEffect(() => {
    const isAllowed = profileSubTabsList.some(tab => tab.id === profileSubTab);
    if (!isAllowed) {
      setProfileSubTab('settings');
    }
  }, [profileSubTabsList, profileSubTab]);

  // Navigation handler for quick shortcuts from MemberHome and MemberProfile
  const handleNavigate = (target: string) => {
    const isPendingOnboarding = Boolean(activeClient?.onboardingPending) || String(activeClient?.status || '').toUpperCase() === 'PENDING_ONBOARDING';
    if (isPendingOnboarding && target.startsWith('booking')) {
      setActiveTab('home');
      return;
    }

    if (target === 'booking') {
      setActiveTab('booking');
      const packages: any[] = Array.isArray(activeClient?.packages) ? activeClient!.packages : [];
      const pkgType = (activeClient?.packageType || '').toLowerCase();
      const hasPt = pkgType.includes('pt') || pkgType.includes('private') || 
        packages.some(p => (p.packageName || '').toLowerCase().includes('pt') || p.type === 'pt' || (p.name || '').toLowerCase().includes('pt'));
      if (hasPt) {
        setBookingSubTab('pt');
      }
    } else if (target === 'booking-pt') {
      setActiveTab('booking');
      setBookingSubTab('pt');
    } else if (target === 'booking-group') {
      setActiveTab('booking');
      setBookingSubTab('group');
    } else if (target === 'booking-inbody') {
      setActiveTab('booking');
      setBookingSubTab('inbody');
    } else if (target === 'profile') setActiveTab('profile');
    else if (target === 'profile-progress') {
      if (!strikeHidePointsAndWorkouts && features.pointsSystem !== false) {
        setActiveTab('profile');
        setProfileSubTab('progress');
      }
    } else if (target === 'profile-membership') {
      setActiveTab('profile');
      setProfileSubTab('membership');
    } else if (target === 'profile-attendance') {
      setActiveTab('profile');
      setProfileSubTab('attendance');
    } else if (target === 'profile-settings' || target === 'profile-photo') {
      setActiveTab('profile');
      setProfileSubTab('settings');
    } else if (target === 'packages' || target === 'store' || target === 'renew') {
      if (onSwitchToStore) {
        onSwitchToStore();
      } else {
        setActiveTab('profile');
        setProfileSubTab('membership');
      }
    } else if (target === 'juicebar') {
      if (features.juiceBar !== false) setActiveTab('juicebar');
    } else if (target === 'wallet') {
      if (features.wallet !== false) setActiveTab('wallet');
    } else if (target === 'locker') {
      if (features.locker !== false || isInzan) setActiveTab('locker');
    } else if (target === 'invites') {
      if (features.operations !== false) setActiveTab('invites');
    } else if (target === 'nutrition') {
      if (features.nutrition !== false || isInzan) setActiveTab('nutrition');
    } else if (target === 'loyalty' || target === 'rewards') {
      if (strikeHidePointsAndWorkouts) return;
      if (isInzan) {
        setActiveTab('loyalty');
      } else {
        setActiveTab('profile');
        setProfileSubTab('rewards');
      }
    } else if (target === 'workouts') {
      if (!strikeHidePointsAndWorkouts) setActiveTab('workouts');
    }
  };

  // Listen for deep link URL query params and custom navigation events
  useEffect(() => {
    const handleUrlAndParams = () => {
      try {
        const params = new URLSearchParams(window.location.search);
        const urlTab = params.get('tab');
        const urlSubTab = params.get('subtab');
        const urlAction = params.get('action');

        if (urlAction === 'upload_photo') {
          setActiveTab('profile');
          setProfileSubTab('settings');
          setTimeout(() => {
            const input = document.getElementById('member-photo-upload');
            input?.click();
          }, 350);
          return;
        }

        if (urlTab) {
          handleNavigate(urlSubTab ? `${urlTab}-${urlSubTab}` : urlTab);
        }
      } catch (err) {
        console.warn('[MemberPortal] Error parsing URL params:', err);
      }
    };

    handleUrlAndParams();

    const onCustomNav = (e: any) => {
      const detail = e.detail;
      if (!detail) return;
      if (typeof detail === 'string') {
        handleNavigate(detail);
      } else if (typeof detail === 'object') {
        const { tab, subtab, action } = detail;
        if (action === 'upload_photo') {
          setActiveTab('profile');
          setProfileSubTab('settings');
          setTimeout(() => {
            const input = document.getElementById('member-photo-upload');
            input?.click();
          }, 350);
        } else if (action === 'renew') {
          if (onSwitchToStore) {
            onSwitchToStore();
          } else {
            setActiveTab('profile');
            setProfileSubTab('membership');
          }
        } else if (tab) {
          handleNavigate(subtab ? `${tab}-${subtab}` : tab);
        }
      }
    };

    window.addEventListener('member:navigate-tab', onCustomNav);
    window.addEventListener('popstate', handleUrlAndParams);

    return () => {
      window.removeEventListener('member:navigate-tab', onCustomNav);
      window.removeEventListener('popstate', handleUrlAndParams);
    };
  }, [onSwitchToStore]);

  // 1. Fetch primary client record
  useEffect(() => {
    let active = true;

    const findClient = async () => {
      try {
        // RedGITS Speed Fast-Path: synchronous warm-start + 1-hop D1 /v1/member/bootstrap
        if (isD1AdapterActive() && currentUser?.id) {
          const cachedBoot = readCachedMemberBootstrap(currentUser.id);
          if (cachedBoot?.primaryClient && active) {
            const cClient = cachedBoot.primaryClient as unknown as Client;
            setPrimaryClient(cClient);
            setActiveClient(cClient);
            setSelectedClientId(prev => prev || cClient.id);
            if (Array.isArray(cachedBoot.linkedClients) && cachedBoot.linkedClients.length > 0) {
              setLinkedClients(cachedBoot.linkedClients as unknown as Client[]);
            }
            setLoading(false);
          }

          const boot = await fetchMemberBootstrapD1(currentUser.id);
          if (boot?.primaryClient && active) {
            const bClient = boot.primaryClient as unknown as Client;
            bootstrappedSiblingClientIdRef.current = bClient.id;
            setPrimaryClient(bClient);
            setActiveClient(bClient);
            setSelectedClientId(prev => prev || bClient.id);
            setLinkedClients((boot.linkedClients || []) as unknown as Client[]);
            setLoading(false);
            return;
          }
        }

        // Option 0: Direct clientDocId read (1 Firestore read, works for letter-prefixed codes like P20)
        if (currentUser?.clientDocId) {
          const directSnap = await getDoc(doc(db, 'clients', currentUser.clientDocId));
          if (directSnap.exists()) {
            const pClient = { ...directSnap.data(), id: directSnap.id } as Client;
            if (active) {
              setPrimaryClient(pClient);
              setActiveClient(pClient);
              setSelectedClientId(prev => prev || pClient.id);
              setLoading(false);
            }
            return;
          }
        }

        // Option A: Match by memberId or barcode (clientRecordId)
        if (currentUser?.clientRecordId) {
          const codeVariants = getMemberCodeSearchVariants(currentUser.clientRecordId);
          if (codeVariants.length > 0) {
            const snapshot = await getDocs(
              query(collection(db, 'clients'), where('memberId', 'in', codeVariants), limit(1))
            );
            let docSnap = !snapshot.empty ? snapshot.docs[0] : null;
            if (!docSnap) {
              const bcSnapshot = await getDocs(
                query(collection(db, 'clients'), where('barcode', 'in', codeVariants), limit(1))
              );
              if (!bcSnapshot.empty) docSnap = bcSnapshot.docs[0];
            }
            if (docSnap) {
              const pClient = { ...docSnap.data(), id: docSnap.id } as Client;
              if (active) {
                setPrimaryClient(pClient);
                setActiveClient(pClient);
                setSelectedClientId(prev => prev || pClient.id);
                setLoading(false);
              }
              return;
            }
          }
        }

        // Option B: Match by portalUserId (user's auth UID)
        if (currentUser?.id) {
          const qUid = query(
            collection(db, 'clients'),
            where('portalUserId', '==', currentUser.id),
            limit(1)
          );
          const uidSnap = await getDocs(qUid);
          if (!uidSnap.empty && uidSnap.docs[0]) {
            const docSnap = uidSnap.docs[0];
            const pClient = { ...docSnap.data(), id: docSnap.id } as Client;
            if (active) {
              setPrimaryClient(pClient);
              setActiveClient(pClient);
              setSelectedClientId(prev => prev || pClient.id);
              setLoading(false);
            }
            return;
          }
        }

        // Option C: Match by Phone Number (indexed queries only — no full collection scans)
        const userPhone = currentUser?.phone || '';
        if (userPhone) {
          const normPhone = normalizeEgyptPhone(userPhone);
          if (normPhone) {
            try {
              const normQ = query(collection(db, 'clients'), where('normalized_phone', '==', normPhone), limit(1));
              const normSnap = await getDocs(normQ);
              if (!normSnap.empty && normSnap.docs[0] && active) {
                const docSnap = normSnap.docs[0];
                const pClient = { ...docSnap.data(), id: docSnap.id } as Client;
                setPrimaryClient(pClient);
                setActiveClient(pClient);
                setSelectedClientId(prev => prev || pClient.id);
                setLoading(false);
                return;
              }
            } catch {}
          }

          const variants = getEgyptPhoneVariants(userPhone).slice(0, 10);
          if (variants.length > 0) {
            try {
              const phoneQ = query(collection(db, 'clients'), where('phone', 'in', variants), limit(1));
              const phoneSnap = await getDocs(phoneQ);
              if (!phoneSnap.empty && phoneSnap.docs[0] && active) {
                const docSnap = phoneSnap.docs[0];
                const pClient = { ...docSnap.data(), id: docSnap.id } as Client;
                setPrimaryClient(pClient);
                setActiveClient(pClient);
                setSelectedClientId(prev => prev || pClient.id);
                setLoading(false);
                return;
              }
            } catch {}
          }
        }

        // Option D: Match by Email
        if (currentUser?.email) {
          const qEmail = query(
            collection(db, 'clients'),
            where('email', '==', currentUser.email.trim().toLowerCase())
          );
          const emailSnap = await getDocs(qEmail);
          if (!emailSnap.empty && emailSnap.docs[0] && active) {
            const docSnap = emailSnap.docs[0];
            const pClient = { ...docSnap.data(), id: docSnap.id } as Client;
            setPrimaryClient(pClient);
            setActiveClient(pClient);
            setSelectedClientId(prev => prev || pClient.id);
            setLoading(false);
            return;
          }
        }
      } catch (err: any) {
        console.warn("Could not load client record:", err.code || err.message);
      } finally {
        if (active) setLoading(false);
      }
    };

    findClient();

    return () => {
      active = false;
    };
  }, [currentUser?.clientRecordId, currentUser?.id, currentUser?.phone, currentUser?.email]);

  // 2. Listen to active client record in real-time
  useEffect(() => {
    if (!selectedClientId) return;

    const docRef = doc(db, 'clients', selectedClientId);
    const unsub = onSnapshot(docRef, (docSnap) => {
      if (docSnap.exists()) {
        setActiveClient({ ...docSnap.data(), id: docSnap.id } as Client);
      }
    }, (err) => {
      if ((err.code === 'permission-denied' || err.message?.includes('Missing or insufficient permissions')) && !auth.currentUser) {
        return;
      }
      console.warn("Could not listen to active client record:", err.code || err.message);
    });

    return () => unsub();
  }, [selectedClientId]);

  // 3. Fetch linked clients (family members sharing phone, parentId, or linkedClientIds)
  useEffect(() => {
    if (!primaryClient) {
      setLinkedClients([]);
      return;
    }
    if (bootstrappedSiblingClientIdRef.current === primaryClient.id) {
      return;
    }

    const parentPhone = primaryClient.phone || (primaryClient as any).parentPhone;
    const parentId = (primaryClient as any).parentId;
    const linkedIds = primaryClient.linkedClientIds || [];

    const loadSiblings = async () => {
      const siblingsMap = new Map<string, Client>();

      // A. Load by linkedClientIds
      if (linkedIds.length > 0) {
        try {
          const q = query(
            collection(db, 'clients'),
            where(documentId(), 'in', linkedIds.slice(0, 10))
          );
          const snap = await getDocs(q);
          snap.docs.forEach(d => {
            if (d.id !== primaryClient.id) {
              siblingsMap.set(d.id, { ...d.data(), id: d.id } as Client);
            }
          });
        } catch {}
      }

      // B. Load siblings sharing the same parentId
      if (parentId) {
        try {
          const qParent = query(
            collection(db, 'clients'),
            where('parentId', '==', parentId)
          );
          const snap = await getDocs(qParent);
          snap.docs.forEach(d => {
            if (d.id !== primaryClient.id) {
              siblingsMap.set(d.id, { ...d.data(), id: d.id } as Client);
            }
          });
        } catch {}
      }

      // C. Load siblings sharing the same phone (using normalized phone & variants)
      if (parentPhone) {
        try {
          const norm = normalizeEgyptPhone(parentPhone);
          const variants = getEgyptPhoneVariants(parentPhone);

          if (norm) {
            const qNorm = query(
              collection(db, 'clients'),
              where('normalized_phone', '==', norm)
            );
            const snapNorm = await getDocs(qNorm);
            snapNorm.docs.forEach(d => {
              if (d.id !== primaryClient.id) {
                siblingsMap.set(d.id, { ...d.data(), id: d.id } as Client);
              }
            });
          }

          if (variants.length > 0) {
            const qPhone = query(
              collection(db, 'clients'),
              where('phone', 'in', variants.slice(0, 10))
            );
            const snap = await getDocs(qPhone);
            snap.docs.forEach(d => {
              if (d.id !== primaryClient.id) {
                siblingsMap.set(d.id, { ...d.data(), id: d.id } as Client);
              }
            });
          }
        } catch (phoneErr) {
          console.warn("Could not query siblings by phone variants:", phoneErr);
        }
      }

      setLinkedClients(Array.from(siblingsMap.values()));
    };

    loadSiblings().catch(err => console.warn("Could not load family siblings:", err));
  }, [primaryClient?.id, primaryClient?.phone, primaryClient?.linkedClientIds, (primaryClient as any)?.parentId]);

  // Member app presence heartbeat for admin live-member visibility.
  useEffect(() => {
    if (isGuest || !activeClient?.id || !currentUser?.id) return;

    const presenceRef = doc(db, 'memberPresence', activeClient.id);
    const writePresence = async (online: boolean = true) => {
      try {
        const now = new Date().toISOString();
        await setDoc(presenceRef, {
          clientId: activeClient.id,
          userId: currentUser.id,
          memberName: activeClient.name || currentUser.name || 'Member',
          memberId: activeClient.memberId || '',
          phone: activeClient.phone || currentUser.phone || '',
          status: activeClient.status || '',
          online,
          appSurface: 'member_portal',
          userAgent: navigator.userAgent,
          lastSeen: now,
          updatedAt: now,
        }, { merge: true });
      } catch (err) {
        console.warn('[MemberPresence] Failed to update member presence:', err);
      }
    };

    writePresence(true);
    const interval = window.setInterval(() => writePresence(true), 60_000);
    const handleVisibility = () => {
      writePresence(document.visibilityState === 'visible');
    };
    const handleBeforeUnload = () => {
      writePresence(false);
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('beforeunload', handleBeforeUnload);

    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('beforeunload', handleBeforeUnload);
      writePresence(false);
    };
  }, [activeClient?.id, activeClient?.name, activeClient?.memberId, activeClient?.phone, activeClient?.status, currentUser?.id]);

  const effectiveActiveClient = useMemo(
    () => (isStrike ? resolveStrikeEffectiveClient(activeClient) : activeClient),
    [isStrike, activeClient]
  );
  const isPendingOnboarding = Boolean(effectiveActiveClient?.onboardingPending || primaryClient?.onboardingPending) || String(effectiveActiveClient?.status || primaryClient?.status || '').toUpperCase() === 'PENDING_ONBOARDING';
  const isSgfOnly = useMemo(() => (isInzan ? isSgfOnlyClient(effectiveActiveClient) : false), [isInzan, effectiveActiveClient]);
  const isActiveMember =
    !effectiveActiveClient ||
    effectiveActiveClient.status === 'Active' ||
    effectiveActiveClient.status === 'Nearly Expired';
  const visibleNavItems = useMemo(() => {
    let base = isPendingOnboarding
      ? filteredNavItems.filter(item => item.tab !== 'booking')
      : filteredNavItems;
    if (isSgfOnly) {
      base = base
        .filter(item => item.tab === 'booking' || item.tab === 'home' || item.tab === 'profile')
        .map(item =>
          item.tab === 'booking'
            ? { ...item, label: language === 'ar' ? 'حصص SGF' : 'SGF Classes' }
            : item.tab === 'home'
            ? { ...item, label: language === 'ar' ? 'بطاقة SGF' : 'SGF Pass' }
            : { ...item, label: language === 'ar' ? 'اشتراكي' : 'My Plan' }
        );
    }
    return base;
  }, [isPendingOnboarding, filteredNavItems, isSgfOnly, language]);

  useEffect(() => {
    if (isPendingOnboarding && activeTab === 'booking') {
      setActiveTab('home');
    } else if (isSgfOnly && !['booking', 'home', 'profile'].includes(activeTab)) {
      setActiveTab('booking');
    }
  }, [isPendingOnboarding, isSgfOnly, activeTab]);

  // Live Coach <-> Member PT Session auto-takeover listener (workoutLogs/live_{clientId})
  useEffect(() => {
    if (!activeClient?.id) {
      setLiveWorkoutDoc(null);
      setLiveWorkoutOpen(false);
      return;
    }
    const ref = doc(db, 'workoutLogs', getLiveWorkoutDocId(activeClient.id));
    const unsub = onSnapshot(
      ref,
      (snap) => {
        if (!snap.exists()) {
          setLiveWorkoutDoc(null);
          return;
        }
        const data = snap.data() as LiveWorkoutSessionDoc;
        if (data?.kind !== 'live_floor_session' || data.status !== 'active') {
          setLiveWorkoutDoc(null);
          setLiveWorkoutOpen(false);
          return;
        }
        const startedMs = Date.parse(data.startedAt || '');
        const isFresh = Number.isFinite(startedMs) && Date.now() - startedMs < 4 * 60 * 60 * 1000;
        if (!isFresh) {
          setLiveWorkoutDoc(null);
          return;
        }
        setLiveWorkoutDoc(data);
        if (autoOpenedLiveStartedAtRef.current !== data.startedAt) {
          autoOpenedLiveStartedAtRef.current = data.startedAt;
          setLiveWorkoutOpen(true);
        }
      },
      () => {}
    );
    return () => unsub();
  }, [activeClient?.id]);

  if (isGuest) {
    return (
      <React.Suspense fallback={<MemberScreenSkeleton />}>
        <GuestPortal onSwitchToCRM={onSwitchToCRM || (() => {})} />
      </React.Suspense>
    );
  }

  if (loading) {
    return (
      <div className="min-h-[100dvh] bg-background">
        <div className="h-[calc(3.75rem+var(--safe-top))] pt-[var(--safe-top)]" />
        <main className="px-4 py-6 max-w-md mx-auto w-full">
          <MemberScreenSkeleton />
        </main>
      </div>
    );
  }

  if (primaryClient?.status === 'Lead') {
    return (
      <React.Suspense fallback={<MemberScreenSkeleton />}>
        <GuestPortal 
          onSwitchToCRM={onSwitchToCRM || logout} 
          isLeadPending={true} 
          client={primaryClient} 
        />
      </React.Suspense>
    );
  }

  const effectiveDir = isRtl ? ((navDirection * -1) as 1 | -1) : navDirection;
  const tabPushVariants = {
    enter: (dir: number) => ({
      opacity: 0,
      transform: `translate3d(${dir > 0 ? 22 : -22}px, 0px, 0px) scale(0.988)`,
    }),
    center: {
      opacity: 1,
      transform: 'translate3d(0px, 0px, 0px) scale(1)',
    },
    exit: (dir: number) => ({
      opacity: 0,
      transform: `translate3d(${dir > 0 ? -14 : 14}px, 0px, 0px) scale(0.992)`,
    }),
  };


  return (
    <MotionConfig reducedMotion="user">
    <WorkoutTimerProvider>
    <DynamicIslandActivity
      onOpenTimer={() => {
        setWorkoutsInitialSubView('timers');
        navigateMemberTab('workouts');
      }}
    />
    <div dir={isRtl ? 'rtl' : 'ltr'} className="h-[100dvh] overflow-hidden bg-background flex flex-col font-sans relative">
      <header className="apple-glass-bar border-b border-border/60 min-h-[calc(3.75rem+var(--safe-top))] pt-[var(--safe-top)] flex items-center justify-between px-2.5 min-[390px]:px-3 sm:px-6 sticky top-0 z-50">
        <div className="flex items-center gap-1.5 min-[390px]:gap-2 sm:gap-3 min-w-0">
          {isInzan && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => {
                triggerHaptic('light');
                setMoreMenuOpen(true);
              }}
              aria-label="Open navigation menu"
              className="h-9 w-9 rounded-lg border border-border/70 shrink-0"
            >
              <Menu className="h-5 w-5" />
            </Button>
          )}
          <AnimatePresence mode="popLayout" initial={false}>
            {isInzan && activeTab !== 'home' && (
              <motion.button
                key="header-back-pass"
                type="button"
                initial={{ opacity: 0, transform: 'translate3d(-8px, 0, 0) scale(0.94)' }}
                animate={{ opacity: 1, transform: 'translate3d(0px, 0, 0) scale(1)' }}
                exit={{ opacity: 0, transform: 'translate3d(-8px, 0, 0) scale(0.94)' }}
                transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}
                onClick={() => {
                  triggerHaptic('light');
                  navigateMemberTab('home');
                }}
                className="h-8 px-2 min-[380px]:px-2.5 rounded-full bg-primary/10 text-primary border border-primary/25 text-xs font-bold inline-flex items-center gap-0.5 touch-manipulation select-none active:scale-95 transition-[transform,background-color] duration-150 shrink-0"
              >
                <ChevronLeft className={`h-3.5 w-3.5 ${isRtl ? 'rotate-180' : ''}`} />
                <span className="hidden min-[380px]:inline">{language === 'ar' ? 'البطاقة' : 'Pass'}</span>
              </motion.button>
            )}
          </AnimatePresence>
          <div 
            className="flex items-center gap-2 cursor-pointer hover:opacity-85 transition-opacity min-w-0"
            onClick={() => {
              triggerHaptic('light');
              navigateMemberTab('home');
            }}
          >
            {isInzan ? (
              <InzanLogo variant="primary" className="h-4 sm:h-5 w-auto max-w-[92px] min-[390px]:max-w-[118px] sm:max-w-[140px]" />
            ) : branding.logoUrl ? (
              <img src={branding.logoUrl} alt={branding.companyName} className="h-7 w-auto object-contain dark:brightness-0 dark:invert" referrerPolicy="no-referrer" />
            ) : (
              <h1 className="text-base font-bold tracking-tight uppercase text-foreground">{branding.companyName}</h1>
            )}
          </div>
          <Badge variant="outline" className="text-[10px] font-semibold tracking-wider uppercase text-muted-foreground border-border hidden sm:inline-flex">
            {isInzan ? `[ ${activeTab.toUpperCase()} ]` : (language === 'ar' ? 'عضو' : 'Member')}
          </Badge>
        </div>

        {/* Profile Switcher dropdown next to theme toggle (only if other family members exist) */}
        <div className="flex items-center gap-1 min-[390px]:gap-1.5 shrink-0">
          {primaryClient && linkedClients.filter(c => c.id !== primaryClient.id).length > 0 && (
            <div className="flex items-center gap-1.5">
              <Users className="h-4 w-4 text-muted-foreground shrink-0" />
              <Select
                value={selectedClientId}
                onValueChange={(val) => {
                  const next = [primaryClient, ...linkedClients].find(c => c?.id === val);
                  if (next) setActiveClient(next);
                  setSelectedClientId(val || '');
                }}
              >
                <SelectTrigger className="h-8 text-[11px] font-semibold bg-background border-border max-w-[140px] truncate px-2.5">
                  <span className="truncate">
                    {activeClient 
                      ? formatSwitcherLabel(activeClient, primaryClient)
                      : formatSwitcherLabel(primaryClient, primaryClient)}
                  </span>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={primaryClient.id}>
                    {formatSwitcherLabel(primaryClient, primaryClient)}
                  </SelectItem>
                  {linkedClients
                    .filter(c => c.id !== primaryClient.id)
                    .map(c => (
                      <SelectItem key={c.id} value={c.id}>
                        {formatSwitcherLabel(c, primaryClient)}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </div>
          )}

          <Button
            variant="outline"
            size="sm"
            onClick={toggleLanguage}
            title={language === 'ar' ? 'Switch to English' : 'التبديل إلى العربية'}
            className="h-7 px-2 text-[11px] font-bold border-border/70 text-foreground"
          >
            {language === 'ar' ? 'EN' : 'عربي'}
          </Button>

          <MemberNotificationBell clientId={activeClient?.id} onNavigate={handleNavigate} />

          <React.Suspense fallback={null}>
            <CartDrawer />
          </React.Suspense>

          <Button variant="ghost" size="icon" onClick={toggleTheme} disabled={themeLocked} className="h-8 w-8 text-muted-foreground hover:text-foreground">
            {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </Button>

          <Button variant="ghost" size="icon" onClick={logout} title="Logout" className="h-8 w-8 text-muted-foreground hover:text-foreground">
            <LogOut className="h-4 w-4" />
          </Button>
        </div>
      </header>

      <main className={`flex-1 overflow-y-auto overflow-x-hidden apple-overscroll-contain px-3 sm:px-4 py-4 sm:py-5 ${isInzan ? 'pb-[max(2rem,var(--safe-bottom))]' : 'pb-[calc(6.5rem+var(--safe-bottom))]'} mx-auto w-full ${activeTab === 'workouts' || activeTab === 'nutrition' ? 'max-w-5xl' : 'max-w-md'}`}>
        {!strikeHidePointsAndWorkouts && liveWorkoutDoc && !liveWorkoutOpen && (
          <button
            type="button"
            onClick={() => setLiveWorkoutOpen(true)}
            className="w-full mb-4 p-3 rounded-2xl bg-emerald-500/15 border border-emerald-500/40 text-left flex items-center justify-between gap-3 shadow-sm active:scale-[0.99] transition-transform"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="h-3 w-3 rounded-full bg-emerald-500 animate-pulse shrink-0" />
              <div className="min-w-0">
                <div className="text-[11px] font-black uppercase tracking-wider text-emerald-500">
                  Live PT Session Active
                </div>
                <div className="text-xs font-bold text-foreground truncate">
                  Coach {liveWorkoutDoc.coachName} — Tap to open Calculator Mode
                </div>
              </div>
            </div>
            <span className="px-2.5 py-1 rounded-xl bg-emerald-500 text-zinc-950 font-black text-[10px] shrink-0">
              OPEN
            </span>
          </button>
        )}
                {effectiveActiveClient?.status === 'Expired' && (
          <div className="mb-4 p-3 bg-rose-500/10 border border-rose-500/20 text-rose-500 dark:text-rose-400 rounded-xl text-xs font-semibold space-y-2.5 shadow-sm">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0 text-rose-500" />
                <span>{isInzan ? 'Gym Membership Inactive — Free Club Tools Unlocked' : (language === 'ar' ? 'انتهت العضوية' : 'Membership Expired')}</span>
              </div>
              {!isInzan && (
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs bg-rose-500 text-white hover:bg-rose-600 border-none font-bold"
                  onClick={() => {
                    if (onSwitchToStore) {
                      onSwitchToStore();
                    } else {
                      handleNavigate('profile-membership');
                    }
                  }}
                >
                  {language === 'ar' ? 'تجديد الباقة' : 'Renew Plan'}
                </Button>
              )}
              {isInzan && (
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs bg-rose-500 text-white hover:bg-rose-600 border-none font-bold"
                  onClick={() => handleNavigate('profile-membership')}
                >
                  View Renewal Options
                </Button>
              )}
            </div>
            {isInzan && (
              <div className="flex flex-wrap gap-1.5">
                <Button size="sm" variant="secondary" className="h-7 text-[11px] font-bold" onClick={() => setActiveTab('workouts')}>
                  Home &amp; Travel Workouts
                </Button>
                <Button size="sm" variant="secondary" className="h-7 text-[11px] font-bold" onClick={() => setActiveTab('nutrition')}>
                  Macro Calculator
                </Button>
                <Button size="sm" variant="secondary" className="h-7 text-[11px] font-bold" onClick={() => setActiveTab('booking')}>
                  Studio Classes
                </Button>
              </div>
            )}
          </div>
        )}

        {isInzan && activeClient && !isActiveMember && activeClient.status !== 'Expired' && (
          <div className="mb-4 p-3 bg-card border border-border rounded-xl text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2 shadow-sm">
            <div className="space-y-0.5">
              <p className="font-bold text-foreground uppercase tracking-wider text-[11px]">
                [ CLIENT · STUDIO &amp; GROUP CLASSES ]
              </p>
              <p className="text-muted-foreground">
                Book Group Classes &amp; Studio sessions or access free workouts &amp; macro calculator anytime.
              </p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <Button size="sm" className="h-8 text-xs font-bold" onClick={() => setActiveTab('booking')}>
                Book Group Class
              </Button>
              <Button size="sm" variant="outline" className="h-8 text-xs" onClick={() => setActiveTab('workouts')}>
                Workouts
              </Button>
            </div>
          </div>
        )}

        {effectiveActiveClient?.status !== 'Expired' && effectiveActiveClient?.membershipExpiry && (() => {
          try {
            const diff = differenceInCalendarDays(parseISO(effectiveActiveClient.membershipExpiry), new Date());
            if (diff >= 0 && diff <= 7) {
              return (
                <div className="mb-4 p-3 bg-amber-500/10 border border-amber-500/30 text-amber-600 dark:text-amber-400 rounded-xl text-xs font-semibold flex items-center justify-between shadow-sm">
                  <div className="flex items-center gap-2">
                    <AlertCircle className="h-4 w-4 shrink-0 text-amber-500" />
                    <span>
                      {language === 'ar'
                        ? (diff === 0 ? 'تنتهي العضوية اليوم' : diff === 1 ? 'تنتهي العضوية غداً' : `تنتهي العضوية خلال ${diff} أيام`)
                        : `Membership expires ${diff === 0 ? 'today' : diff === 1 ? 'tomorrow' : `in ${diff} days`}`}
                    </span>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 text-xs bg-amber-500 text-white hover:bg-amber-600 border-none font-bold"
                    onClick={() => {
                      if (onSwitchToStore) {
                        onSwitchToStore();
                      } else {
                        handleNavigate('profile-membership');
                      }
                    }}
                  >
                    {language === 'ar' ? 'تجديد الباقة' : 'Renew Plan'}
                  </Button>
                </div>
              );
            }
          } catch {}
          return null;
        })()}

        <AnimatePresence mode="popLayout" initial={false} custom={effectiveDir}>
          <motion.div
            key={activeTab}
            custom={effectiveDir}
            variants={tabPushVariants}
            initial="enter"
            animate="center"
            exit="exit"
            transition={{ type: 'spring', bounce: 0, duration: 0.34 }}
          >
            {activeTab === 'home' ? (
              <MemberHome 
                client={effectiveActiveClient} 
                linkedClients={linkedClients}
                onSelectClient={(c) => {
                  setActiveClient(c);
                  setSelectedClientId(c.id);
                }}
                onSwitchToStore={onSwitchToStore} 
                onNavigate={handleNavigate} 
                onClientLinked={(linked) => {
                  setPrimaryClient(linked);
                  setActiveClient(linked);
                  setSelectedClientId(linked.id);
                }}
              />
            ) : (
              <React.Suspense fallback={<MemberScreenSkeleton />}>
                {activeTab === 'booking' && (
                  <div className="space-y-4">
                    <div className={`grid ${features.ptPackages !== false ? 'grid-cols-3' : 'grid-cols-2'} p-1 bg-muted/60 rounded-xl border border-border/60 gap-1`}>
                      <button 
                        type="button"
                        data-pill="true"
                        onClick={() => {
                          triggerHaptic('light');
                          setBookingSubTab('group');
                        }} 
                        className={`relative min-w-0 py-2 px-1.5 text-[11px] sm:text-xs font-bold rounded-lg touch-manipulation select-none active:scale-[0.97] transition-colors duration-150 flex items-center justify-center gap-1 whitespace-nowrap ${
                          bookingSubTab === 'group' 
                            ? 'text-foreground' 
                            : 'text-muted-foreground hover:text-foreground'
                        }`}
                      >
                        {bookingSubTab === 'group' && (
                          <motion.span
                            layoutId="booking-subtab-pill"
                            transition={{ type: 'spring', bounce: 0, duration: 0.32 }}
                            className="absolute inset-0 rounded-lg bg-background shadow-xs"
                          />
                        )}
                        <Dumbbell className="h-3.5 w-3.5 shrink-0 relative z-10" />
                        <span className="relative z-10">{language === 'ar' ? 'الحصص' : 'Classes'}</span>
                      </button>
                      {features.ptPackages !== false && (
                        <button 
                          type="button"
                          data-pill="true"
                          onClick={() => {
                            triggerHaptic('light');
                            setBookingSubTab('pt');
                          }} 
                          className={`relative min-w-0 py-2 px-1.5 text-[11px] sm:text-xs font-bold rounded-lg touch-manipulation select-none active:scale-[0.97] transition-colors duration-150 flex items-center justify-center gap-1 whitespace-nowrap ${
                            bookingSubTab === 'pt' 
                              ? 'text-foreground' 
                              : 'text-muted-foreground hover:text-foreground'
                          }`}
                        >
                          {bookingSubTab === 'pt' && (
                            <motion.span
                              layoutId="booking-subtab-pill"
                              transition={{ type: 'spring', bounce: 0, duration: 0.32 }}
                              className="absolute inset-0 rounded-lg bg-background shadow-xs"
                            />
                          )}
                          <User className="h-3.5 w-3.5 shrink-0 relative z-10" />
                          <span className="relative z-10">{language === 'ar' ? 'PT خاص' : '1-on-1 PT'}</span>
                        </button>
                      )}
                      <button 
                        type="button"
                        data-pill="true"
                        onClick={() => {
                          triggerHaptic('light');
                          setBookingSubTab('inbody');
                        }} 
                        className={`relative min-w-0 py-2 px-1.5 text-[11px] sm:text-xs font-bold rounded-lg touch-manipulation select-none active:scale-[0.97] transition-colors duration-150 flex items-center justify-center gap-1 whitespace-nowrap ${
                          bookingSubTab === 'inbody' 
                            ? 'text-foreground' 
                            : 'text-muted-foreground hover:text-foreground'
                        }`}
                      >
                        {bookingSubTab === 'inbody' && (
                          <motion.span
                            layoutId="booking-subtab-pill"
                            transition={{ type: 'spring', bounce: 0, duration: 0.32 }}
                            className="absolute inset-0 rounded-lg bg-background shadow-xs"
                          />
                        )}
                        <Scale className="h-3.5 w-3.5 shrink-0 relative z-10 text-cyan-500" />
                        <span className="relative z-10">{language === 'ar' ? 'InBody' : 'InBody'}</span>
                      </button>
                    </div>
                    {bookingSubTab === 'inbody' ? (
                      <MemberInBodyBooking client={effectiveActiveClient} />
                    ) : bookingSubTab === 'pt' && features.ptPackages !== false ? (
                      <MemberSessions client={effectiveActiveClient} onSwitchToStore={onSwitchToStore} />
                    ) : (
                      <MemberClasses client={effectiveActiveClient} onSwitchToStore={onSwitchToStore} />
                    )}
                  </div>
                )}

                {activeTab === 'workouts' && !strikeHidePointsAndWorkouts && (
                  isInzan && !isActiveMember ? (
                    <InzanGuestPortal
                      embeddedForClient={{
                        name: effectiveActiveClient?.name || currentUser?.name || 'Client',
                        phone: effectiveActiveClient?.phone,
                        email: effectiveActiveClient?.email,
                        initialSection: 'workouts',
                      }}
                    />
                  ) : (
                    <ExerciseLibraryHub
                      mode="member"
                      memberClient={effectiveActiveClient}
                      initialSubView={workoutsInitialSubView}
                    />
                  )
                )}
                {activeTab === 'juicebar' && <MemberJuiceBar client={effectiveActiveClient} />}
                {activeTab === 'wallet' && <MemberWallet client={effectiveActiveClient} />}
                {activeTab === 'locker' && <MemberLocker client={effectiveActiveClient} />}
                {activeTab === 'loyalty' && !strikeHidePointsAndWorkouts && <MemberRewards client={effectiveActiveClient} />}
                {activeTab === 'invites' && <MemberInvites client={effectiveActiveClient} />}
                {activeTab === 'nutrition' && (
                  isInzan && !isActiveMember ? (
                    <InzanGuestPortal
                      embeddedForClient={{
                        name: effectiveActiveClient?.name || currentUser?.name || 'Client',
                        phone: effectiveActiveClient?.phone,
                        email: effectiveActiveClient?.email,
                        initialSection: 'nutrition',
                      }}
                    />
                  ) : (
                    <MemberNutrition client={effectiveActiveClient} />
                  )
                )}
                
                {activeTab === 'profile' && (
                  <div className="space-y-4">
                    <div className="flex sm:grid sm:grid-cols-3 p-1 bg-muted/60 rounded-xl border border-border/60 gap-1 overflow-x-auto no-scrollbar max-w-full">
                      {profileSubTabsList.map((tab) => (
                        <button 
                          key={tab.id}
                          type="button"
                          data-pill="true"
                          onClick={() => {
                            triggerHaptic('light');
                            React.startTransition(() => setProfileSubTab(tab.id as any));
                          }}
                          className={`relative flex-[1_0_auto] sm:flex-auto min-w-0 px-2.5 sm:px-1 py-1.5 text-[11px] font-semibold rounded-lg transition-colors whitespace-nowrap sm:truncate ${profileSubTab === tab.id ? 'text-foreground' : 'text-muted-foreground hover:text-foreground'}`}
                        >
                          {profileSubTab === tab.id && (
                            <motion.span
                              layoutId="profile-subtab-pill"
                              transition={{ type: 'spring', bounce: 0, duration: 0.32 }}
                              className="absolute inset-0 rounded-lg bg-background shadow-xs"
                            />
                          )}
                          <span className="relative z-10">{tab.label}</span>
                        </button>
                      ))}
                    </div>

                    {profileSubTab === 'settings' && <MemberProfile client={effectiveActiveClient} onNavigate={handleNavigate} />}
                    {profileSubTab === 'progress' && !strikeHidePointsAndWorkouts && (
                      <div className="space-y-6">
                        <MemberProgress client={effectiveActiveClient} />
                        <MemberBodyTracker
                          client={effectiveActiveClient}
                          onBookInBody={() => handleNavigate('booking-inbody')}
                        />
                      </div>
                    )}
                    {profileSubTab === 'membership' && (
                      <div className="space-y-6">
                        <MemberPackages 
                          client={effectiveActiveClient} 
                          onSwitchToStore={onSwitchToStore} 
                          onBookSession={(pkg) => {
                            const isPt = pkg?.type === 'pt' || 
                              (pkg?.name || '').toLowerCase().includes('pt') || 
                              (pkg?.packageName || '').toLowerCase().includes('pt') ||
                              (pkg?.name || '').toLowerCase().includes('private') || 
                              (pkg?.packageName || '').toLowerCase().includes('private');
                            setBookingSubTab(isPt ? 'pt' : 'group');
                            navigateMemberTab('booking');
                          }}
                        />
                        <MemberSubscription client={effectiveActiveClient} />
                      </div>
                    )}
                    {profileSubTab === 'attendance' && <MemberAttendance client={effectiveActiveClient} />}
                    {profileSubTab === 'badges' && !strikeHidePointsAndWorkouts && <MemberBadges client={effectiveActiveClient} />}
                    {profileSubTab === 'rewards' && !strikeHidePointsAndWorkouts && <MemberRewards client={effectiveActiveClient} />}

                  </div>
                )}
              </React.Suspense>
            )}
          </motion.div>
        </AnimatePresence>
      </main>

      {!isInzan && (
      <nav className="fixed bottom-0 left-0 right-0 apple-glass-bar border-t border-border/60 z-50 pb-safe">
        {primaryClient && linkedClients.filter(c => c.id !== primaryClient.id).length > 0 && (
          <div className="max-w-md mx-auto px-3 pt-2">
            <Select
              value={selectedClientId}
              onValueChange={(val) => {
                const next = [primaryClient, ...linkedClients].find(c => c?.id === val);
                if (next) setActiveClient(next);
                setSelectedClientId(val || '');
              }}
            >
              <SelectTrigger className="h-9 w-full bg-card border-border text-xs font-semibold">
                <Users className="h-3.5 w-3.5 mr-2 text-muted-foreground" />
                <SelectValue placeholder="Switch family profile" />
              </SelectTrigger>
              <SelectContent>
                {[primaryClient, ...linkedClients].filter(Boolean).map(c => (
                  <SelectItem key={c!.id} value={c!.id}>
                    {formatSwitcherLabel(c!, primaryClient)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}

        {isPendingOnboarding && (
          <div className="mb-4 p-3 bg-amber-500/10 border border-amber-500/20 text-amber-700 dark:text-amber-300 rounded-xl text-xs font-semibold shadow-sm">
            Your account is pending activation. Visit the front desk to complete registration.
          </div>
        )}
        {(() => {
          if (isInzan) {
            const primaryTabsOrder: MemberTab[] = ['home', 'locker', 'booking', 'loyalty'];
            const pinnedItems = primaryTabsOrder
              .map((tid) => visibleNavItems.find((i) => i.tab === tid))
              .filter((x): x is (typeof visibleNavItems)[number] => Boolean(x))
              .slice(0, 4);
            const pinnedSet = new Set(pinnedItems.map((i) => i.tab));
            const moreItems = visibleNavItems.filter((i) => !pinnedSet.has(i.tab));
            const isMoreActive = moreItems.some((i) => i.tab === activeTab);

            return (
              <>
                <div className="flex justify-around items-stretch max-w-md mx-auto h-16 px-1">
                  {pinnedItems.map(({ tab, label, icon }) => {
                    const isActive = activeTab === tab;
                    return (
                      <button
                        key={tab}
                        type="button"
                        onClick={() => setActiveTab(tab)}
                        aria-current={isActive ? 'page' : undefined}
                        className={`relative flex flex-col items-center justify-center gap-1 flex-1 min-h-[52px] px-2 pt-1 rounded-xl transition-colors duration-150 ${
                          isActive ? 'text-primary font-semibold' : 'text-muted-foreground hover:text-foreground'
                        }`}
                      >
                        <span className="relative">
                          {icon}
                          {isActive && (
                            <span className="absolute -bottom-1 left-1/2 -translate-x-1/2 h-1 w-1 rounded-full bg-primary" />
                          )}
                        </span>
                        <span className={`text-[10px] tracking-tight truncate max-w-full ${
                          isActive ? 'font-semibold text-primary' : 'font-medium text-muted-foreground'
                        }`}>
                          {label}
                        </span>
                      </button>
                    );
                  })}
                  {moreItems.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setMoreMenuOpen(true)}
                      className={`relative flex flex-col items-center justify-center gap-1 flex-1 min-h-[52px] px-2 pt-1 rounded-xl transition-colors duration-150 ${
                        isMoreActive ? 'text-primary font-semibold' : 'text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      <MoreHorizontal className="h-5 w-5" />
                      <span className={`text-[10px] tracking-tight ${
                        isMoreActive ? 'font-semibold text-primary' : 'font-medium text-muted-foreground'
                      }`}>
                        {language === 'ar' ? 'المزيد' : 'More'}
                      </span>
                    </button>
                  )}
                </div>

                <Dialog open={moreMenuOpen} onOpenChange={setMoreMenuOpen}>
                  <DialogContent className="w-[calc(100vw-2rem)] sm:max-w-md rounded-3xl p-5">
                    <DialogHeader>
                      <DialogTitle className="text-base font-bold">
                        {language === 'ar' ? 'كل خدمات النادي' : 'All Club Features'}
                      </DialogTitle>
                    </DialogHeader>
                    <div className="grid grid-cols-2 gap-2.5 pt-2">
                      {moreItems.map(({ tab, label, icon }) => {
                        const active = activeTab === tab;
                        return (
                          <button
                            key={tab}
                            type="button"
                            onClick={() => {
                              setMoreMenuOpen(false);
                              setActiveTab(tab);
                            }}
                            className={`p-3.5 min-h-[68px] rounded-2xl border flex flex-col items-start justify-between text-left transition-colors ${
                              active
                                ? 'bg-primary text-primary-foreground border-transparent shadow-sm'
                                : 'bg-muted/35 border-border/70 text-foreground hover:bg-muted/70'
                            }`}
                          >
                            <div>{icon}</div>
                            <span className="text-xs font-bold mt-2">{label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </DialogContent>
                </Dialog>
              </>
            );
          }

          return (
            <div className="flex justify-around items-stretch max-w-md mx-auto h-16">
              {visibleNavItems.map(({ tab, label, icon }) => {
                const isActive = activeTab === tab;
                return (
                  <button
                    key={tab}
                    onClick={() => React.startTransition(() => setActiveTab(tab))}
                    aria-current={isActive ? 'page' : undefined}
                    className={`relative flex flex-col items-center justify-center gap-1 flex-1 min-h-[48px] px-2 pt-1 touch-manipulation select-none active:scale-95 transition-[transform,color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] ${
                      isActive ? 'text-foreground font-semibold' : 'text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    <span className="relative">
                      {icon}
                      {isActive && (
                        <span className="absolute -bottom-1 left-1/2 -translate-x-1/2 h-1 w-1 rounded-full bg-primary" />
                      )}
                    </span>
                    <span className={`text-[10px] tracking-tight ${
                      isActive ? 'font-semibold text-foreground' : 'font-medium text-muted-foreground'
                    }`}>
                      {label}
                    </span>
                  </button>
                );
              })}
            </div>
          );
        })()}
      </nav>
      )}

      {/* INZAN Drag-to-Dismiss Apple Bottom Sheet for Full Club Directory & Account */}
      {isInzan && (
        <AppleBottomSheet
          open={moreMenuOpen}
          onOpenChange={setMoreMenuOpen}
          title={language === 'ar' ? 'كل خدمات النادي' : 'Club Services'}
          subtitle={activeClient?.name || currentUser?.email || 'INZAN Member'}
          footer={
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  triggerHaptic('light');
                  toggleLanguage();
                }}
                className="flex-1 h-10 rounded-xl text-xs font-bold"
              >
                <Globe className="h-3.5 w-3.5 mr-1.5" />
                {language === 'ar' ? 'English' : 'عربي'}
              </Button>
              <Button
                variant="destructive"
                size="sm"
                onClick={() => {
                  triggerHaptic('medium');
                  void logout();
                }}
                className="flex-1 h-10 rounded-xl text-xs font-bold gap-1.5"
              >
                <LogOut className="h-3.5 w-3.5" />
                {language === 'ar' ? 'تسجيل الخروج' : 'Sign Out'}
              </Button>
            </div>
          }
        >
          <div className="space-y-4 py-1">
            <div className="grid grid-cols-2 gap-2.5">
              {visibleNavItems.map(({ tab, label, icon }) => {
                const isActive = activeTab === tab;
                return (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => {
                      triggerHaptic('light');
                      React.startTransition(() => setActiveTab(tab));
                      setMoreMenuOpen(false);
                    }}
                    className={`p-3.5 min-h-[64px] rounded-2xl border flex flex-col items-start justify-between text-left touch-manipulation select-none active:scale-[0.97] transition-[transform,background-color,border-color,color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] ${
                      isActive
                        ? 'bg-primary text-primary-foreground border-transparent shadow-sm'
                        : 'bg-muted/35 border-border/70 text-foreground hover:bg-muted/65'
                    }`}
                  >
                    <span className="shrink-0">{icon}</span>
                    <span className="text-xs font-bold mt-2 truncate w-full">{label}</span>
                  </button>
                );
              })}
            </div>

            {primaryClient && linkedClients.filter((c) => c.id !== primaryClient.id).length > 0 && (
              <div className="pt-2 border-t border-border/60 space-y-1.5">
                <div className="inzan-eyebrow text-muted-foreground">[ FAMILY PROFILE ]</div>
                <Select
                  value={selectedClientId}
                  onValueChange={(val) => {
                    triggerHaptic('light');
                    const next = [primaryClient, ...linkedClients].find((c) => c?.id === val);
                    if (next) setActiveClient(next);
                    setSelectedClientId(val || '');
                  }}
                >
                  <SelectTrigger className="h-10 w-full bg-background border-border text-xs font-semibold rounded-xl">
                    <SelectValue placeholder="Switch family profile" />
                  </SelectTrigger>
                  <SelectContent>
                    {[primaryClient, ...linkedClients].filter(Boolean).map((c) => (
                      <SelectItem key={c!.id} value={c!.id}>
                        {formatSwitcherLabel(c!, primaryClient)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>
        </AppleBottomSheet>
      )}
      {!strikeHidePointsAndWorkouts && liveWorkoutDoc && liveWorkoutOpen && effectiveActiveClient && (
        <MemberLiveWorkout
          liveDoc={liveWorkoutDoc}
          client={effectiveActiveClient}
          onMinimize={() => setLiveWorkoutOpen(false)}
        />
      )}
        </div>
    </WorkoutTimerProvider>
    </MotionConfig>
  );
}
