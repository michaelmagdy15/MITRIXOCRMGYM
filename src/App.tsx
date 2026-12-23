import { matchesPhoneSearch, getEgyptPhoneVariants, normalizeEgyptPhone } from './utils/phoneUtils';
import { scoreNameMatch } from './utils/fuzzyNameSearch';
import { isShortMemberIdSearchTerm } from './constants';
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { AnimatePresence, motion, MotionConfig } from 'motion/react';
import { AppProvider, useAppContext } from './context';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { SettingsProvider } from './contexts/SettingsContext';
import { HeaderSearchProvider } from './contexts/HeaderSearchContext';
import { AppNavigationProvider, useAppNavigation, useAppNavigationActions, type SalesHubSection } from './contexts/AppNavigationContext';
import { ThemeProvider, useTheme } from './contexts/ThemeContext';
import { LanguageProvider, useLanguage } from './contexts/LanguageContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { getTenantId, auth, db } from './firebase';
import { collection, query, where, getDocs, orderBy, startAt, endAt, limit, doc, getDoc } from 'firebase/firestore';
import {
  HeaderSearchScope,
  matchMemberIdOnly,
  matchMemberAccountInfo,
  MemberMatchResult,
  matchMemberAccountInfo,
  formatLeadRegisteredCairo,
  getClientSearchBadge,
} from './utils/memberSearch';
import { resolveExactSearchClient } from './utils/memberLookup';
import { buildSalesSidebarGroups, type SalesSidebarNavItem } from './utils/salesSidebarConfig';
import { SalesQuickToolkitDrawer } from './components/sales/SalesQuickToolkitDrawer';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Button } from '@/components/ui/button';
import { BrowserRouter } from 'react-router-dom';
import { Toaster } from 'sonner';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Activity, Users, UserPlus, CreditCard, LogOut, Calendar as CalendarIcon, Shield, ShieldAlert, Settings as SettingsIcon, Eye, EyeOff, CheckSquare, Package, Search, Scan, History, BarChart3, LayoutDashboard, MoreHorizontal, X, Sun, Moon, Smartphone, FileText, Coffee, Menu, ChevronLeft, ChevronRight, AlertCircle, Clock, ShoppingCart, Phone, MessageSquare, Star, Target, ClipboardList, Bell, Dumbbell, Building2, Hash, Award, ChevronDown, Lock, Briefcase, Zap, Download, Copy, Check, Calculator, Receipt, Globe, Trophy, Tag, Ban, Columns3, ShieldQuestion, CalendarCheck2, CalendarClock, HelpCircle } from 'lucide-react';
import { InzanLogo } from './components/InzanLogo';
import { isPlatformDeveloper, getScopedManagementHubCapabilities } from './utils/inzanOrg';
import { formatNavEntryLabel } from './utils/navHistoryStack';
import { buildDashboardHref, buildMemberProfileHref, buildTabHref, handleSpaAnchorClick } from './utils/memberLink';
import {
  detectHardwareProfile,
  emitLitePerfChanged,
  resolveLitePerfMode,
} from './utils/lowSpecPerf';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { NotificationsProvider } from './components/NotificationCenter';
import BuildVersionFooter from './components/BuildVersionFooter';
import { CartProvider, useCart } from './member/CartContext';
import { OfflineBanner } from './components/OfflineBanner';
import { GlobalLoadingBar, InlineSearchLoadingBar } from './components/ui/GlobalLoadingBar';
import { isD1AdapterActive, searchClientsFastD1, fetchRecentLeadsFastD1 } from './lib/d1FirestoreAdapter';
import { initGlobalErrorTelemetry } from './services/errorTelemetry';
import {
  canAccessLiveTelemetry,
  getOrCreateVisitorId,
  initLiveTelemetry,
  resolveTelemetryAudience,
  stopLiveTelemetry,
} from './services/liveTelemetryService';
import { TenantInitScreen } from './components/TenantInitScreen';
import { isKitchenUser, isNutritionistUser, isFitnessManagerUser, isSalesManagerUser, isSgfAcademyOwnerUser, isGeneralManagerOrCEO, isDedicatedSalesWorkspaceUser, SALES_WORKSPACE_ALLOWED_TABS } from './utils/permissions';
import { canUserAccessAdvancedMode, resolveEffectiveUiMode } from './utils/uiMode';
import { applyAppUpdateNow, isChunkLoadErrorMessage } from './utils/appUpdateManager';
import { RoleGuidedTour } from './components/RoleGuidedTour';
import { resolveTourRoleTrack, type RoleTourStep, type TourRoleTrack } from './config/roleTourSteps';
import {
  detectNativeApp,
  detectStandalonePwa,
  shouldShowStrikeLandingPage,
} from './utils/strikeAnalytics';
import type { UiDisplayMode } from './types';


type PreloadableLazy<T extends React.ComponentType<any>> = React.LazyExoticComponent<T> & {
  preload: () => Promise<{ default: T }>;
};

function lazyRetry<T extends React.ComponentType<any>>(
  factory: () => Promise<{ default: T } | any>
): PreloadableLazy<T> {
  const resolveModule = (module: any): { default: T } => {
    if (!module) throw new Error('Module export is undefined');
    if (module.default) return module;
    const keys = Object.keys(module || {});
    const fallback = keys.length > 0 ? (module as any)[keys[0] as string] : module;
    return { default: fallback };
  };

  let pendingLoad: Promise<{ default: T }> | null = null;
  const load = async (): Promise<{ default: T }> => {
    try {
      return resolveModule(await factory());
    } catch (firstErr: any) {
      console.warn('[lazyRetry] Chunk load failed, clearing stale caches and retrying once:', firstErr);
      if (typeof window !== 'undefined' && 'caches' in window) {
        try {
          const keys = await caches.keys();
          await Promise.all(keys.map((k) => caches.delete(k)));
        } catch (_) {}
      }
      await new Promise((r) => setTimeout(r, 350));
      try {
        return resolveModule(await factory());
      } catch (err: any) {
        const msg = String(err?.message || err || '');
        if (isChunkLoadErrorMessage(msg)) {
          const reloadKey = 'mitrixo_lazy_retry_at';
          const last = Number(sessionStorage.getItem(reloadKey) || '0');
          if (Date.now() - last > 8000) {
            sessionStorage.setItem(reloadKey, String(Date.now()));
            void applyAppUpdateNow();
            // Keep Suspense in its loading state while the fresh build loads instead of flashing an error card.
            await new Promise((r) => setTimeout(r, 4000));
          }
        }
        throw err;
      }
    }
  };

  const ensureLoaded = (): Promise<{ default: T }> => {
    if (!pendingLoad) {
      pendingLoad = load().catch((err) => {
        pendingLoad = null;
        throw err;
      });
    }
    return pendingLoad;
  };

  const Component = React.lazy(ensureLoaded) as PreloadableLazy<T>;
  Component.preload = ensureLoaded;
  return Component;
}

// Route & Tab Level Code-Splitting (Lazy-loaded modules with auto stale-chunk recovery)
const NotificationCenter = lazyRetry(() => import('./components/NotificationCenterPopover'));
const Dashboard = lazyRetry(() => import('./Dashboard'));
const Login = lazyRetry(() => import('./Login'));
const Attendance = lazyRetry(() => import('./Attendance'));
const MemberCheckin = lazyRetry(() => import('./MemberCheckin'));
const KitchenKioskView = lazyRetry(() => import('./components/KitchenKioskView'));
const InzanEntranceTVView = lazyRetry(() => import('./components/InzanEntranceTVView'));
const OnboardingWizard = lazyRetry(() => import('./OnboardingWizard'));
const SubscriptionCheckout = lazyRetry(() => import('./member/SubscriptionCheckout'));
const Checkout = lazyRetry(() => import('./member/Checkout'));
const CommandPalette = lazyRetry(() => import('./components/CommandPalette'));
const RedgitsLiveSyncDialog = lazyRetry(() => import('./components/RedgitsLiveSyncDialog').then(m => ({ default: m.RedgitsLiveSyncDialog })));
const QRCodePage = lazyRetry(() => import('./components/QRCodePage').then(m => ({ default: m.QRCodePage })));
const ForcePasswordChangeDialog = lazyRetry(() => import('./components/ForcePasswordChangeDialog').then(m => ({ default: m.ForcePasswordChangeDialog })));
const ClickToCallModal = lazyRetry(() => import('./components/ClickToCallModal').then(m => ({ default: m.ClickToCallModal })));
const Clients = lazyRetry(() => import('./Clients'));
const Payments = lazyRetry(() => import('./Payments'));
const Calendar = lazyRetry(() => import('./Calendar'));
const Packages = lazyRetry(() => import('./Packages'));
const PTPackages = lazyRetry(() => import('./PTPackages'));
const Tasks = lazyRetry(() => import('./Tasks'));
const Settings = lazyRetry(() => import('./Settings'));
const HelpPage = lazyRetry(() => import('./HelpPage'));
const Leads = lazyRetry(() => import('./Leads'));
const Reports = lazyRetry(() => import('./Reports'));
const AdvancedReports = lazyRetry(() => import('./AdvancedReports'));
const AuditLogs = lazyRetry(() => import('./AuditLogs'));
const Debtors = lazyRetry(() => import('./Debtors'));
const UnconfirmedMemberships = lazyRetry(() => import('./UnconfirmedMemberships'));
const NutritionModule = lazyRetry(() => import('./NutritionModule'));
const ExerciseLibraryHub = lazyRetry(() => import('./components/ExerciseLibraryHub'));
const QuoteGenerator = lazyRetry(() => import('./QuoteGenerator'));
const ClubOperations = lazyRetry(() => import('./ClubOperations'));
const AdminHub = lazyRetry(() => import('./AdminHub'));
const SuperAdminHub = lazyRetry(() => import('./SuperAdminHub'));
const InzanOpsEmbeddedView = lazyRetry(() => import('./components/InzanOpsEmbeddedView'));
const InzanMonthlyPlanReminderModal = lazyRetry(() => import('./components/InzanMonthlyPlanReminderModal'));
const AdminRequests = lazyRetry(() => import('./admin/AdminRequests'));
const PendingApprovals = lazyRetry(() => import('./PendingApprovals'));
const CallCenter = lazyRetry(() => import('./CallCenter'));
const LostAndFound = lazyRetry(() => import('./LostAndFound'));
const Complaints = lazyRetry(() => import('./Complaints'));
const Bookings = lazyRetry(() => import('./Bookings'));
const ClassManager = lazyRetry(() => import('./components/ClassManager').then(m => ({ default: m.ClassManager || m.default })));
const CoachPortal = lazyRetry(() => import('./coach/CoachPortal'));
const InstructorPortal = lazyRetry(() => import('./coach/InstructorPortal'));
const MemberPortal = lazyRetry(() => import('./member/MemberPortal'));
const GuestPortal = lazyRetry(() => import('./member/GuestPortal'));
const StrikeLandingPage = lazyRetry(() => import('./member/StrikeLandingPage'));
const CorporateAccountManager = lazyRetry(() => import('./components/CorporateAccountManager'));
const InzanLoyaltyHub = lazyRetry(() => import('./components/InzanLoyaltyHub'));
const InzanLockerConsole = lazyRetry(() => import('./components/InzanLockerConsole'));
const InzanGuestsReferralsHub = lazyRetry(() => import('./components/simple/InzanGuestsReferralsHub'));
const InzanMasterDashboardView = lazyRetry(() => import('./components/simple/InzanMasterDashboardView'));
const InzanUnifiedOmnibox = lazyRetry(() => import('./components/simple/InzanUnifiedOmnibox'));
const SimpleSaleWizardModal = lazyRetry(() => import('./components/simple/SimpleSaleWizardModal'));
const InzanManagementHub = lazyRetry(() => import('./components/InzanManagementHub'));
const InzanEntranceKiosk = lazyRetry(() => import('./components/InzanEntranceKiosk'));
const AccountingHub = lazyRetry(() => import('./components/accounting/AccountingHub'));
const AdminSubdomainsManager = lazyRetry(() => import('./components/AdminSubdomainsManager'));
const SgfOwnerDashboard = lazyRetry(() => import('./components/SgfOwnerDashboard'));
const LiveTelemetryDashboard = lazyRetry(() => import('./components/LiveTelemetryDashboard'));
const PostPaymentContractModal = lazyRetry(() => import('./components/PostPaymentContractModal'));
const NotificationsPage = lazyRetry(() => import('./components/NotificationsPage'));
const AppUpdateBanner = lazyRetry(() => import('./components/AppUpdateBanner').then(m => ({ default: m.AppUpdateBanner })));
const NotificationEnforcementGate = lazyRetry(() => import('./components/NotificationEnforcementGate').then(m => ({ default: m.NotificationEnforcementGate })));
const SmartPWAInstallGate = lazyRetry(() => import('./components/SmartPWAInstallGate').then(m => ({ default: m.SmartPWAInstallGate })));

const TAB_PRELOADERS: Record<string, Array<PreloadableLazy<any>>> = {
  dashboard: [InzanMasterDashboardView, Dashboard, SgfOwnerDashboard],
  notifications: [NotificationsPage],
  attendance: [Attendance],
  lockers: [InzanLockerConsole],
  clients: [Clients],
  leads: [Leads],
  payments: [Payments],
  accounting: [AccountingHub],
  debtors: [Debtors],
  'guests-hub': [InzanGuestsReferralsHub],
  calendar: [Calendar],
  bookings: [Bookings],
  'class-manager': [ClassManager],
  packages: [Packages],
  'pt-packages': [PTPackages],
  tasks: [Tasks],
  settings: [Settings],
  reports: [Reports],
  'advanced-reports': [AdvancedReports],
  audit: [AuditLogs],
  'unconfirmed-memberships': [UnconfirmedMemberships],
  unconfirmed: [UnconfirmedMemberships],
  nutrition: [NutritionModule],
  'workout-library': [ExerciseLibraryHub],
  quotes: [QuoteGenerator],
  operations: [ClubOperations],
  'admin-hub': [AdminHub],
  'super-admin-hub': [SuperAdminHub],
  'inzan-ops': [InzanOpsEmbeddedView],
  'management-hub': [InzanManagementHub],
  'sgf-academy': [SgfOwnerDashboard],
  subdomains: [AdminSubdomainsManager],
  requests: [AdminRequests],
  'pending-approvals': [PendingApprovals],
  'call-center': [CallCenter],
  'lost-and-found': [LostAndFound],
  complaints: [Complaints],
  'corporate-accounts': [CorporateAccountManager],
  loyalty: [InzanLoyaltyHub],
  qrcode: [QRCodePage],
  help: [HelpPage],
};

const preloadedTabSet = new Set<string>();

function preloadTab(tabId?: string | null): void {
  if (!tabId || preloadedTabSet.has(tabId)) return;
  const loaders = TAB_PRELOADERS[tabId];
  if (!loaders || loaders.length === 0) return;
  preloadedTabSet.add(tabId);
  for (const mod of loaders) {
    void mod.preload().catch(() => {
      preloadedTabSet.delete(tabId);
    });
  }
}

function preloadTabList(tabIds: Array<string | undefined>): void {
  for (const id of tabIds) {
    if (id) preloadTab(id);
  }
}

const ModuleLoadingFallback: React.FC = () => {
  const [visible, setVisible] = React.useState(false);
  React.useEffect(() => {
    const t = window.setTimeout(() => setVisible(true), 140);
    return () => window.clearTimeout(t);
  }, []);
  return (
    <div
      aria-busy="true"
      aria-label="Preparing view"
      className={`space-y-4 py-1 transition-opacity duration-200 ${visible ? 'opacity-100' : 'opacity-0'}`}
    >
      <div className="flex items-center justify-between gap-4">
        <div className="h-7 w-48 rounded-lg bg-muted/65 animate-pulse" />
        <div className="h-9 w-28 rounded-xl bg-muted/65 animate-pulse" />
      </div>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-24 rounded-2xl border border-border/40 bg-muted/45 animate-pulse" />
        ))}
      </div>
      <div className="rounded-2xl border border-border/40 bg-card/50 p-4 space-y-3">
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="h-10 w-full rounded-xl bg-muted/50 animate-pulse" />
        ))}
      </div>
    </div>
  );
};

const PortalLoadingFallback: React.FC = () => {
  const isInzan = typeof window !== 'undefined' && (
    window.location.hostname.includes('inzan') ||
    document.documentElement.dataset.tenantTheme === 'inzanathletics'
  );
  if (isInzan) {
    return (
      <div className="flex min-h-[100dvh] w-full flex-col items-center justify-center bg-background text-foreground px-6">
        <div className="flex flex-col items-center gap-6">
          <InzanLogo variant="primary" tone="auto" className="h-8 sm:h-10 w-auto max-w-[260px]" />
          <div className="h-[3px] w-32 overflow-hidden rounded-full bg-border relative">
            <div className="absolute inset-y-0 left-0 w-1/2 bg-foreground animate-pulse rounded-full" />
          </div>
          <p className="inzan-eyebrow text-muted-foreground">INZAN ATHLETICS</p>
        </div>
      </div>
    );
  }
  const logo = '/strikelogo_white.png';
  const label = 'STRIKE BOXING CLUB';
  const barColor = 'from-rose-600 via-white to-rose-600';

  return (
    <div className="flex min-h-[100dvh] w-full flex-col items-center justify-center bg-[#050507] text-white">
      <div className="flex flex-col items-center gap-5">
        <img src={logo} alt={label} className="h-12 w-auto object-contain drop-shadow-md animate-pulse" />
        <div className="h-1 w-32 overflow-hidden rounded-full bg-white/10 relative">
          <div className={`absolute inset-0 w-1/2 bg-gradient-to-r ${barColor} animate-pulse`} />
        </div>
        <p className="text-[10px] font-bold uppercase tracking-[0.3em] text-zinc-400">{label}</p>
      </div>
    </div>
  );
};

const QUOTE_GENERATOR_EMAILS = ['magd.gallab@gmail.com', 'michaelmitry13@gmail.com', 'simary@inzan.com'];
const PLATFORM_ADMIN_EMAILS = ['michaelmitry13@gmail.com', 'magd.gallab@gmail.com'];

interface HeaderSearchInputProps {
  searchQuery: string;
  setSearchQuery: (q: string) => void;
  onSubmitSearch: (q: string) => void;
  placeholder: string;
  onOpenCommandPalette?: () => void;
  resetNonce?: number;
}

const HeaderSearchInput: React.FC<HeaderSearchInputProps> = React.memo(({
  searchQuery,
  setSearchQuery,
  onSubmitSearch,
  placeholder,
  onOpenCommandPalette,
  resetNonce = 0,
}) => {
  const [localInput, setLocalInput] = React.useState(searchQuery);
  const isDirtyRef = React.useRef(false);

  React.useEffect(() => {
    if (!isDirtyRef.current && searchQuery !== localInput) {
      setLocalInput(searchQuery);
    }
    // Only sync on external searchQuery changes; avoid racing against live local typing
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchQuery]);

  React.useEffect(() => {
    if (resetNonce > 0) {
      isDirtyRef.current = false;
      setLocalInput('');
    }
  }, [resetNonce]);

  React.useEffect(() => {
    if (!isDirtyRef.current) return;
    const timer = window.setTimeout(() => {
      isDirtyRef.current = false;
      setSearchQuery(localInput);
    }, 200);
    return () => window.clearTimeout(timer);
  }, [localInput, setSearchQuery]);

  return (
    <div className="relative w-full">
      <Search className="absolute start-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
      <Input
        type="search"
        placeholder={placeholder}
        className={`w-full ps-9 bg-muted/50 border-none ${onOpenCommandPalette && !localInput ? 'pe-12' : ''}`}
        value={localInput}
        onChange={(e) => {
          isDirtyRef.current = true;
          setLocalInput(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            const q = localInput;
            isDirtyRef.current = false;
            setLocalInput('');
            onSubmitSearch(q);
          }
        }}
      />
      {onOpenCommandPalette && !localInput && (
        <button
          type="button"
          data-compact="true"
          onClick={onOpenCommandPalette}
          title="Quick Command Palette (Ctrl/Cmd + K)"
          className="hidden lg:inline-flex items-center rounded border border-border/80 bg-background/85 px-1.5 py-0.5 text-[10px] font-mono font-semibold text-muted-foreground hover:text-foreground transition-colors absolute end-2 top-1/2 -translate-y-1/2"
        >
          ⌘K
        </button>
      )}
    </div>
  );
});
HeaderSearchInput.displayName = 'HeaderSearchInput';

interface InzanDualHeaderSearchProps {
  clients: any[];
  searchQuery: string;
  searchScope: HeaderSearchScope;
  setSearchQuery: (q: string) => void;
  setSearchScope: (scope: HeaderSearchScope) => void;
  onSelectClient: (clientId: string) => void;
  onSubmitIdSearch: (q: string) => void;
  onSubmitAccountSearch: (q: string) => void;
  onOpenCommandPalette: () => void;
  compact?: boolean;
  resetNonce?: number;
}

const InzanDualHeaderSearch: React.FC<InzanDualHeaderSearchProps> = React.memo(({
  clients,
  searchQuery,
  searchScope,
  setSearchQuery,
  setSearchScope,
  onSelectClient,
  onSubmitIdSearch,
  onSubmitAccountSearch,
  onOpenCommandPalette,
  compact = false,
  resetNonce = 0,
}) => {
  const [idInput, setIdInput] = React.useState(() => (searchScope === 'id' ? searchQuery : ''));
  const [accountInput, setAccountInput] = React.useState(() => (searchScope === 'account' ? searchQuery : ''));
  const [openDropdown, setOpenDropdown] = React.useState<'id' | 'account' | 'recent_leads' | null>(null);
  const [asyncMatches, setAsyncMatches] = React.useState<any[]>([]);
  const [recentLeads, setRecentLeads] = React.useState<any[]>([]);
  const [loadingRecentLeads, setLoadingRecentLeads] = React.useState(false);
  const [highlightedIdx, setHighlightedIdx] = React.useState(0);
  const [userMovedHighlight, setUserMovedHighlight] = React.useState(false);
  const [isDropdownSearching, setIsDropdownSearching] = React.useState(false);
  const recentLeadsAbortRef = React.useRef<AbortController | null>(null);
  const containerRef = React.useRef<HTMLDivElement>(null);
  const idDirtyRef = React.useRef(false);
  const accountDirtyRef = React.useRef(false);

  const openRecentLeadsDropdown = React.useCallback(() => {
    setOpenDropdown('recent_leads');
    setHighlightedIdx(0);
    setUserMovedHighlight(false);

    const optimistic = [...clients]
      .filter(
        (c) =>
          c &&
          !(c as any).isDeleted &&
          !(c as any).mergedInto &&
          String(c.status || '').trim().toLowerCase() === 'lead'
      )
      .sort((a, b) => {
        const ta = Date.parse(String(a.createdAt || '')) || 0;
        const tb = Date.parse(String(b.createdAt || '')) || 0;
        return tb - ta;
      })
      .slice(0, 10);
    setRecentLeads(optimistic);

    if (!isD1AdapterActive()) return;
    recentLeadsAbortRef.current?.abort();
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    recentLeadsAbortRef.current = ctrl;
    setLoadingRecentLeads(true);
    void fetchRecentLeadsFastD1<Record<string, any>>(10, ctrl?.signal, true)
      .then((res) => {
        if (!ctrl?.signal.aborted && res.docs.length > 0) {
          setRecentLeads(res.docs);
        }
      })
      .catch(() => {
        // keep optimistic leads
      })
      .finally(() => {
        if (!ctrl?.signal.aborted) setLoadingRecentLeads(false);
      });
  }, [clients]);

  React.useEffect(() => {
    if (resetNonce > 0) {
      idDirtyRef.current = false;
      accountDirtyRef.current = false;
      setIdInput('');
      setAccountInput('');
      setOpenDropdown(null);
    }
  }, [resetNonce]);

  React.useEffect(() => {
    if (searchScope === 'id') {
      if (!idDirtyRef.current && idInput !== searchQuery) setIdInput(searchQuery);
      if (!accountDirtyRef.current && accountInput !== '') setAccountInput('');
    } else if (searchScope === 'account') {
      if (!accountDirtyRef.current && accountInput !== searchQuery) setAccountInput(searchQuery);
      if (!idDirtyRef.current && idInput !== '') setIdInput('');
    } else if (!searchQuery) {
      if (!idDirtyRef.current && idInput !== '') setIdInput('');
      if (!accountDirtyRef.current && accountInput !== '') setAccountInput('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchQuery, searchScope]);

  React.useEffect(() => {
    if (!idDirtyRef.current) return;
    if (idInput.trim()) {
      idDirtyRef.current = false;
      return;
    }
    const timer = window.setTimeout(() => {
      idDirtyRef.current = false;
      if (searchQuery) {
        setSearchScope('default');
        setSearchQuery('');
      }
    }, 150);
    return () => window.clearTimeout(timer);
  }, [idInput, searchQuery, setSearchQuery, setSearchScope]);

  React.useEffect(() => {
    if (!accountDirtyRef.current) return;
    if (accountInput.trim()) {
      accountDirtyRef.current = false;
      return;
    }
    const timer = window.setTimeout(() => {
      accountDirtyRef.current = false;
      if (searchQuery) {
        setSearchScope('default');
        setSearchQuery('');
      }
    }, 150);
    return () => window.clearTimeout(timer);
  }, [accountInput, searchQuery, setSearchQuery, setSearchScope]);

  React.useEffect(() => {
    const handlePointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpenDropdown(null);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, []);

  const activeQuery = openDropdown === 'id' ? idInput.trim() : openDropdown === 'account' ? accountInput.trim() : '';

  React.useEffect(() => {
    if (!openDropdown || !activeQuery) {
      setAsyncMatches([]);
      setIsDropdownSearching(false);
      return;
    }
    let cancelled = false;
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    setIsDropdownSearching(true);

    const timer = window.setTimeout(async () => {
      try {
        const mergedMap = new Map<string, any>();
        const tid = getTenantId();
        if (tid && !isD1AdapterActive()) {
          try {
            const { searchMembersLocal, searchMembersLocalBroad } = await import('./services/localDb/gymLocalDb');
            const rows =
              openDropdown === 'account'
                ? await searchMembersLocalBroad(tid, activeQuery)
                : await searchMembersLocal(tid, activeQuery);
            if (!cancelled && rows && rows.length > 0) {
              for (const r of rows) {
                if (r?.id) mergedMap.set(r.id, r);
              }
              setAsyncMatches(Array.from(mergedMap.values()));
            }
          } catch {
            // ignore IndexedDB error
          }
        }

        if (typeof navigator === 'undefined' || navigator.onLine !== false) {
          if (isD1AdapterActive()) {
            const fastRes = await searchClientsFastD1<Record<string, any>>(
              activeQuery,
              openDropdown === 'id' ? 'id' : 'all',
              12,
              controller?.signal
            );
            if (!cancelled && fastRes.docs.length > 0) {
              for (const d of fastRes.docs) {
                if (d?.id) mergedMap.set(d.id, d);
              }
              setAsyncMatches(Array.from(mergedMap.values()));
            }
          }
        }
      } catch {
        // ignore abort / transient error
      } finally {
        if (!cancelled) {
          setIsDropdownSearching(false);
        }
      }
    }, 80);

    return () => {
      cancelled = true;
      controller?.abort();
      window.clearTimeout(timer);
    };
  }, [openDropdown, activeQuery]);

  const dropdownResults = React.useMemo(() => {
    if (!openDropdown || !activeQuery) return { items: [] as Array<{ client: any; match: MemberMatchResult }>, total: 0 };

    const mergedByKey = new Map<string, any>();
    const remoteIdSet = new Set(asyncMatches.map((c) => c?.id).filter(Boolean));
    for (const c of clients) {
      if (!c) continue;
      const key = (c as any).mergedInto || c.id;
      if (key && !mergedByKey.has(key)) mergedByKey.set(key, c);
    }
    for (const c of asyncMatches) {
      if (!c) continue;
      const key = (c as any).mergedInto || c.id;
      if (key && !mergedByKey.has(key)) mergedByKey.set(key, c);
    }

    const matcher = openDropdown === 'id' ? matchMemberIdOnly : matchMemberAccountInfo;
    const ranked: Array<{ client: any; match: MemberMatchResult }> = [];
    for (const client of mergedByKey.values()) {
      const match = matcher(client, activeQuery);
      if (match.matched) {
        ranked.push({ client, match });
      } else if (remoteIdSet.has(client.id)) {
        ranked.push({
          client,
          match: {
            matched: true,
            exact: false,
            score: 120,
            matchReason: 'Database Match',
            matchedValue: String(client.memberId || client.leadId || client.phone || client.name || activeQuery),
          },
        });
      }
    }
    ranked.sort((a, b) => b.match.score - a.match.score);
    return {
      items: ranked.slice(0, openDropdown === 'id' ? 6 : 10),
      total: ranked.length,
    };
  }, [clients, asyncMatches, openDropdown, activeQuery]);

  const isRecentLeadsOpen = openDropdown === 'recent_leads';
  const showDropdown =
    isRecentLeadsOpen ||
    (openDropdown !== null &&
      (openDropdown === 'id' ? idInput.trim().length >= 1 : accountInput.trim().length >= 1));

  const viewAllInMembers = () => {
    if (!openDropdown) return;
    if (openDropdown === 'id') {
      const q = idInput;
      idDirtyRef.current = false;
      setIdInput('');
      setOpenDropdown(null);
      setSearchScope('id');
      setSearchQuery(q);
      onSubmitIdSearch(q);
    } else {
      const q = accountInput;
      accountDirtyRef.current = false;
      setAccountInput('');
      setOpenDropdown(null);
      setSearchScope('account');
      setSearchQuery(q);
      setActiveTabJump('account', q);
    }
  };

  // Helper wired via props to avoid navigating stale filter queries
  const setActiveTabJump = (scope: 'id' | 'account', q: string) => {
    if (scope === 'account') {
      onSubmitAccountSearch(q);
    } else {
      onSubmitIdSearch(q);
    }
  };

  return (
    <div ref={containerRef} className="relative w-full min-w-0">
      <div className={`flex ${compact ? 'flex-col sm:flex-row' : 'items-center'} gap-2 w-full min-w-0`}>
        {/* Bar 1: Explicit ID-Only Search (hidden below xl on desktop header to avoid 1280px overlap; compact mobile drawer keeps both) */}
        <div className={`relative ${compact ? 'w-full sm:w-[165px]' : 'hidden xl:block w-[140px] 2xl:w-[168px]'} shrink-0`}>
          <Hash className="absolute start-2.5 top-2.5 h-4 w-4 text-primary/80 pointer-events-none" />
          <Input
            type="search"
            aria-label="Search explicitly by ID"
            title="ID-only search (Member ID, Lead ID, Account #, Barcode)"
            placeholder="ID only..."
            className="w-full ps-8 pe-7 bg-muted/50 border border-border/50 font-mono text-xs sm:text-sm focus-visible:ring-1"
            value={idInput}
            onFocus={() => {
              if (idInput.trim()) setOpenDropdown('id');
            }}
            onChange={(e) => {
              const val = e.target.value;
              idDirtyRef.current = true;
              accountDirtyRef.current = false;
              setIdInput(val);
              if (accountInput) setAccountInput('');
              setOpenDropdown(val.trim() ? 'id' : null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                if (!idInput.trim()) {
                  openRecentLeadsDropdown();
                  return;
                }
                const q = idInput;
                idDirtyRef.current = false;
                setIdInput('');
                setOpenDropdown(null);
                onSubmitIdSearch(q);
              } else if (e.key === 'Escape') {
                setOpenDropdown(null);
              }
            }}
          />
          {idInput && (
            <button
              type="button"
              data-compact="true"
              onClick={() => {
                idDirtyRef.current = false;
                setIdInput('');
                setOpenDropdown(null);
                setSearchScope('default');
                setSearchQuery('');
              }}
              title="Clear ID search"
              className="absolute end-1.5 top-1/2 -translate-y-1/2 h-6 w-6 inline-flex items-center justify-center rounded text-muted-foreground hover:text-foreground"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {/* Bar 2: Broad Member Account Info Search + Ctrl+K Trigger */}
        <div className="relative flex-1 min-w-0">
          <Search className="absolute start-2.5 top-2.5 h-4 w-4 text-muted-foreground pointer-events-none" />
          <Input
            type="search"
            aria-label="Search member account info"
            title="Search anything on a member's account (name, phone, ID, lead #, email, package)"
            placeholder="Search members & leads (Enter = latest 10 leads)"
            className={`w-full ps-9 bg-muted/50 border border-border/50 text-xs sm:text-sm focus-visible:ring-1 ${accountInput ? 'pe-8' : 'pe-14'}`}
            value={accountInput}
            onFocus={() => {
              if (accountInput.trim()) setOpenDropdown('account');
            }}
            onChange={(e) => {
              const val = e.target.value;
              accountDirtyRef.current = true;
              idDirtyRef.current = false;
              setAccountInput(val);
              setHighlightedIdx(0);
              setUserMovedHighlight(false);
              if (idInput) setIdInput('');
              setOpenDropdown(val.trim() ? 'account' : null);
            }}
            onKeyDown={(e) => {
              const navList = isRecentLeadsOpen ? recentLeads : dropdownResults.items;
              if (e.key === 'ArrowDown' && showDropdown && navList.length > 0) {
                e.preventDefault();
                setUserMovedHighlight(true);
                setHighlightedIdx((prev) => (prev + 1) % navList.length);
                return;
              }
              if (e.key === 'ArrowUp' && showDropdown && navList.length > 0) {
                e.preventDefault();
                setUserMovedHighlight(true);
                setHighlightedIdx((prev) => (prev - 1 + navList.length) % navList.length);
                return;
              }
              if (e.key === 'Enter') {
                e.preventDefault();
                if (!accountInput.trim()) {
                  if (isRecentLeadsOpen && userMovedHighlight && recentLeads[highlightedIdx]) {
                    const target = recentLeads[highlightedIdx];
                    setOpenDropdown(null);
                    onSelectClient((target as any).mergedInto || target.id);
                    return;
                  }
                  openRecentLeadsDropdown();
                  return;
                }
                if (userMovedHighlight && dropdownResults.items[highlightedIdx]) {
                  const chosen = dropdownResults.items[highlightedIdx]!.client;
                  accountDirtyRef.current = false;
                  setAccountInput('');
                  setOpenDropdown(null);
                  onSelectClient((chosen as any).mergedInto || chosen.id);
                  return;
                }
                const q = accountInput;
                accountDirtyRef.current = false;
                setAccountInput('');
                setOpenDropdown(null);
                onSubmitAccountSearch(q);
              } else if (e.key === 'Escape') {
                setOpenDropdown(null);
              }
            }}
          />
          {accountInput ? (
            <button
              type="button"
              data-compact="true"
              onClick={() => {
                accountDirtyRef.current = false;
                setAccountInput('');
                setOpenDropdown(null);
                setSearchScope('default');
                setSearchQuery('');
              }}
              title="Clear member search"
              className="absolute end-1.5 top-1/2 -translate-y-1/2 h-6 w-6 inline-flex items-center justify-center rounded text-muted-foreground hover:text-foreground"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          ) : (
            <button
              type="button"
              data-compact="true"
              onClick={onOpenCommandPalette}
              title="System-Wide Global Search (Ctrl/Cmd + K)"
              className="hidden sm:inline-flex items-center rounded border border-border/80 bg-background/85 px-1.5 py-0.5 text-[10px] font-mono font-semibold text-muted-foreground hover:text-foreground transition-colors absolute end-2 top-1/2 -translate-y-1/2"
            >
              ⌘K
            </button>
          )}
        </div>
      </div>

      {/* Live Dropdown Preview */}
      {showDropdown && (
        <div className="absolute left-0 right-0 top-full mt-1.5 z-[80] rounded-xl border border-border bg-popover text-popover-foreground shadow-2xl overflow-hidden">
          <div className="flex items-center justify-between px-3 py-1.5 border-b border-border/60 bg-muted/40 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            <span>
              {isRecentLeadsOpen
                ? 'Latest 10 Registered Leads'
                : openDropdown === 'id'
                ? 'ID-Only Matches (Member / Lead / Account / Barcode)'
                : 'Account Info Matches (Members & Fresh Leads)'}
            </span>
            <span>
              {isRecentLeadsOpen
                ? loadingRecentLeads
                  ? 'Loading...'
                  : `${recentLeads.length} shown`
                : isDropdownSearching
                ? 'Searching...'
                : `${dropdownResults.total} found`}
            </span>
          </div>

          <InlineSearchLoadingBar active={isRecentLeadsOpen ? loadingRecentLeads : isDropdownSearching} />

          {isRecentLeadsOpen ? (
            recentLeads.length === 0 ? (
              <div className="px-3 py-4 text-xs text-muted-foreground text-center">
                {loadingRecentLeads ? 'Loading latest registered leads...' : 'No leads found.'}
              </div>
            ) : (
              <div className="max-h-80 overflow-y-auto divide-y divide-border/40">
                {recentLeads.map((lead, idx) => {
                  const targetId = (lead as any).mergedInto || lead.id;
                  const displayCode = (lead as any).leadId || lead.memberId || '—';
                  const badge = getClientSearchBadge(lead);
                  const isActiveRow = userMovedHighlight && idx === highlightedIdx;
                  return (
                    <a
                      key={lead.id}
                      href={buildMemberProfileHref(targetId)}
                      data-compact="true"
                      onClick={(e) => handleSpaAnchorClick(e, () => {
                        setOpenDropdown(null);
                        onSelectClient(targetId);
                      })}
                      className={`w-full px-3 py-2 text-left transition-colors flex items-center justify-between gap-2 no-underline cursor-pointer ${
                        isActiveRow ? 'bg-primary/10' : 'hover:bg-muted/60'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-xs font-semibold text-foreground truncate">{lead.name || 'Unnamed Lead'}</span>
                          <Badge variant="outline" className="text-[10px] px-1.5 py-0 h-4 font-mono shrink-0">
                            #{displayCode}
                          </Badge>
                          <Badge
                            variant="secondary"
                            className={`text-[10px] px-1.5 py-0 h-4 shrink-0 ${
                              badge.kind === 'fresh_lead'
                                ? 'bg-sky-500/15 text-sky-600 dark:text-sky-300'
                                : badge.kind === 'blacklisted'
                                ? 'bg-rose-500/15 text-rose-500'
                                : 'bg-indigo-500/15 text-indigo-500'
                            }`}
                          >
                            {badge.label}
                          </Badge>
                        </div>
                        <div className="text-[11px] text-muted-foreground truncate mt-0.5">
                          {lead.phone || 'No phone'}
                          {lead.source ? ` • ${lead.source}` : ''}
                          {lead.salesName ? ` • ${lead.salesName}` : ''}
                        </div>
                      </div>
                      <span className="text-[10px] font-mono text-muted-foreground shrink-0">
                        {formatLeadRegisteredCairo(lead)}
                      </span>
                    </a>
                  );
                })}
              </div>
            )
          ) : dropdownResults.items.length === 0 ? (
            <div className="px-3 py-4 text-xs text-muted-foreground text-center">
              {isDropdownSearching
                ? `Searching all member & lead records for "${activeQuery}"...`
                : `No ${openDropdown === 'id' ? 'ID' : 'account'} match for "${activeQuery}". Press Enter to check cloud records.`}
            </div>
          ) : (
            <div className="max-h-80 overflow-y-auto divide-y divide-border/40">
              {dropdownResults.items.map(({ client, match }, idx) => {
                const targetId = (client as any).mergedInto || client.id;
                const displayCode = client.memberId || (client as any).leadId || (client as any).accountNumber || '—';
                const badge = getClientSearchBadge(client);
                const isActiveRow = userMovedHighlight && idx === highlightedIdx;
                return (
                  <a
                    key={client.id}
                    href={buildMemberProfileHref(targetId)}
                    data-compact="true"
                    onClick={(e) => handleSpaAnchorClick(e, () => {
                      idDirtyRef.current = false;
                      accountDirtyRef.current = false;
                      setIdInput('');
                      setAccountInput('');
                      setOpenDropdown(null);
                      onSelectClient(targetId);
                    })}
                    className={`w-full px-3 py-2 text-left transition-colors flex items-center justify-between gap-2 no-underline cursor-pointer ${
                      isActiveRow ? 'bg-primary/10' : 'hover:bg-muted/60'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-xs font-semibold text-foreground truncate">{client.name || 'Unnamed'}</span>
                        <Badge variant="outline" className="text-[10px] px-1.5 py-0 h-4 font-mono shrink-0">
                          #{displayCode}
                        </Badge>
                        <Badge
                          variant="secondary"
                          className={`text-[10px] px-1.5 py-0 h-4 shrink-0 ${
                            badge.kind === 'active'
                              ? 'bg-emerald-500/15 text-emerald-500'
                              : badge.kind === 'fresh_lead'
                              ? 'bg-sky-500/15 text-sky-600 dark:text-sky-300'
                              : badge.kind === 'lead'
                              ? 'bg-indigo-500/15 text-indigo-500'
                              : badge.kind === 'blacklisted' || badge.kind === 'expired'
                              ? 'bg-rose-500/15 text-rose-500'
                              : 'bg-amber-500/15 text-amber-500'
                          }`}
                        >
                          {badge.label}
                        </Badge>
                      </div>
                      <div className="text-[11px] text-muted-foreground truncate mt-0.5">
                        {client.phone || 'No phone'}
                        {client.packageType ? ` • ${client.packageType}` : ''}
                      </div>
                    </div>
                    <Badge
                      variant="outline"
                      className="text-[10px] px-1.5 py-0.5 h-auto shrink-0 border-primary/30 text-primary max-w-[165px] truncate"
                      title={`${match.matchReason}: ${match.matchedValue}`}
                    >
                      {match.matchReason}: {match.matchedValue}
                    </Badge>
                  </a>
                );
              })}
            </div>
          )}

          {!isRecentLeadsOpen && dropdownResults.total > 0 && (
            <button
              type="button"
              data-compact="true"
              onClick={viewAllInMembers}
              className="w-full px-3 py-2 text-xs font-semibold text-primary hover:bg-muted/60 border-t border-border/60 flex items-center justify-between transition-colors"
            >
              <span>View all {dropdownResults.total} matching account{dropdownResults.total === 1 ? '' : 's'} in Members</span>
              <span>↵</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
});
InzanDualHeaderSearch.displayName = 'InzanDualHeaderSearch';

function AppContent() {
  const { currentUser: authUser } = useAuth();
  const { currentUser, logout, isAuthReady, previewRole, setPreviewRole, effectiveRole, searchQuery, setSearchQuery, searchScope, setSearchScope, headerSearchResetNonce, clearHeaderSearch, branding, canAccessSettings, canViewGlobalDashboard, canDeletePayments, isManagerOrSama, features, clients, packages, activeTab, setActiveTab, activeClientId, setActiveClientId, setPrefilledLeadData, canGoBack, canGoForward, previousNavEntry, nextNavEntry, goBack, goForward, registerScrollContainer, loadingClients, loadingPayments, loadingPackages, can, canAny } = useAppContext();
  const { salesHubSection } = useAppNavigation();
  const { openSalesHubSection } = useAppNavigationActions();
  const [isTabPending, startTabTransition] = React.useTransition();
  const hasExplicitTemplate = Boolean(currentUser?.permissionTemplateId);
  const canUseQuoteGenerator =
    effectiveRole === 'admin' ||
    effectiveRole === 'crm_admin' ||
    effectiveRole === 'super_admin' ||
    isGeneralManagerOrCEO(currentUser) ||
    (hasExplicitTemplate
      ? can('operations.quotes')
      : (
          QUOTE_GENERATOR_EMAILS.includes((authUser?.email || currentUser?.email || '').toLowerCase()) ||
          (authUser?.email || currentUser?.email || '').toLowerCase().endsWith('@inzan.com') ||
          (authUser?.email || currentUser?.email || '').toLowerCase().includes('inzan')
        ));
  const { theme, toggleTheme, themeLocked } = useTheme();
  const { t, language, toggleLanguage, isRtl } = useLanguage();
  const [isKioskMode, setIsKioskMode] = React.useState(window.location.pathname === '/kiosk');
  const [isKitchenKioskMode, setIsKitchenKioskMode] = React.useState(
    window.location.pathname === '/kitchen' || window.location.pathname === '/kitchen-kiosk'
  );
  const [isEntranceTvMode, setIsEntranceTvMode] = React.useState(
    window.location.pathname === '/tv' || window.location.pathname === '/tv-promo'
  );
  const [isCheckinMode, setIsCheckinMode] = React.useState(window.location.pathname === '/checkin');
  const [isHelpMode, setIsHelpMode] = React.useState(window.location.pathname === '/help');
  const [isSubscribeMode, setIsSubscribeMode] = React.useState(window.location.pathname === '/subscribe');
  const [kioskAuthenticated, setKioskAuthenticated] = React.useState(false);
  const [pinInput, setPinInput] = React.useState('');
  const [pinError, setPinError] = React.useState(false);
  const [searchFallbackOpen, setSearchFallbackOpen] = React.useState(false);
  const [searchFallbackQuery, setSearchFallbackQuery] = React.useState('');
  const [macBoostOpen, setMacBoostOpen] = React.useState(false);
  const [macCmdCopied, setMacCmdCopied] = React.useState(false);
  const [winCmdCopied, setWinCmdCopied] = React.useState(false);
  const [hardwareProfile] = React.useState(() => detectHardwareProfile());
  const [liteModeActive, setLiteModeActive] = React.useState(() =>
    typeof document !== 'undefined' && document.documentElement.classList.contains('inzan-lite-perf')
  );
  const [isSidebarCollapsed, setIsSidebarCollapsed] = React.useState(() => {
    if (typeof window !== 'undefined' && window.innerWidth >= 768 && window.innerWidth < 1240) {
      return true;
    }
    return localStorage.getItem('sidebar_collapsed') === 'true';
  });

  React.useEffect(() => {
    const tid = getTenantId();
    if (typeof window === 'undefined') {
      document.documentElement.classList.remove('inzan-lite-perf');
      setLiteModeActive(false);
      emitLitePerfChanged(false);
      return;
    }
    try {
      document.documentElement.dataset.tenantTheme = tid;
      const params = new URLSearchParams(window.location.search);
      const liteParam = params.get('lite');
      if (liteParam === '1') {
        localStorage.setItem('inzan_lite_perf', '1');
      } else if (liteParam === '0') {
        localStorage.setItem('inzan_lite_perf', '0');
      }
      const savedLiteVal = localStorage.getItem('inzan_lite_perf');
      const { enabled } = resolveLitePerfMode({
        urlParam: liteParam,
        savedPref: savedLiteVal,
        hardware: hardwareProfile,
      });
      document.documentElement.classList.toggle('inzan-lite-perf', enabled);
      setLiteModeActive(enabled);
      emitLitePerfChanged(enabled);
    } catch {
      document.documentElement.classList.remove('inzan-lite-perf');
      setLiteModeActive(false);
      emitLitePerfChanged(false);
    }
  }, [hardwareProfile]);

  const toggleInzanLitePerf = () => {
    if (typeof document === 'undefined') return;
    const next = !liteModeActive;
    try {
      localStorage.setItem('inzan_lite_perf', next ? '1' : '0');
    } catch {}
    document.documentElement.classList.toggle('inzan-lite-perf', next);
    setLiteModeActive(next);
    emitLitePerfChanged(next);
  };

  React.useEffect(() => {
    const handleViewportResize = () => {
      if (window.innerWidth >= 768 && window.innerWidth < 1200) {
        setIsSidebarCollapsed(true);
      }
    };
    window.addEventListener('resize', handleViewportResize);
    return () => window.removeEventListener('resize', handleViewportResize);
  }, []);
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = React.useState(false);
  const [showPortalOverride, setShowPortalOverride] = React.useState<'crm' | 'store' | 'member' | null>(null);
  const [clientViewMode, setClientViewMode] = React.useState<'portal' | 'store'>('portal');
  const [memberPortalInitialTab, setMemberPortalInitialTab] = React.useState<string>('home');
  const [storeInitialPackageId, setStoreInitialPackageId] = React.useState<string | null>(null);
  const [notificationTabCounts, setNotificationTabCounts] = React.useState<Record<string, number>>({});
  const [logoLoadFailed, setLogoLoadFailed] = React.useState(false);
  const [avatarLoadFailed, setAvatarLoadFailed] = React.useState(false);
  const [quotaBanner, setQuotaBanner] = React.useState<{
    state: 'conserve' | 'shield_active';
    nextResetIso?: string;
    reason?: string;
    failoverActive?: boolean;
    failoverBackupAt?: string;
    dismissed?: boolean;
  } | null>(null);
  const { isCheckoutOpen, setIsCheckoutOpen } = useCart();
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = React.useState(false);
  const [inzanOpsInitialTab, setInzanOpsInitialTab] = React.useState<'priority' | 'monthly' | 'manuals' | 'insights' | 'support' | undefined>(undefined);
  const [dashboardResetNonce, setDashboardResetNonce] = React.useState(0);
  const [openPaymentNonce, setOpenPaymentNonce] = React.useState(0);
  const [localUiMode, setLocalUiMode] = React.useState<string | null>(null);
  const [isHeaderFastSaleOpen, setIsHeaderFastSaleOpen] = React.useState(false);
  const [isQuickToolkitOpen, setIsQuickToolkitOpen] = React.useState(false);
  const [advancedDashSubMode, setAdvancedDashSubMode] = React.useState<'master' | 'classic'>('master');
  const [loyaltyMemberPreselectId, setLoyaltyMemberPreselectId] = React.useState<string | null>(null);
  const [lockerPreselectClientId, setLockerPreselectClientId] = React.useState<string | null>(null);
  const [pendingCheckInClientId, setPendingCheckInClientId] = React.useState<string | null>(null);
  const consumeQuickCheckIn = React.useCallback(() => setPendingCheckInClientId(null), []);
  const [showAllSimpleTools, setShowAllSimpleTools] = React.useState(false);
  const [showOtherGymTools, setShowOtherGymTools] = React.useState(false);
  const [isSalesSidebarExpanded, setIsSalesSidebarExpanded] = React.useState<boolean>(() => activeTab === 'leads');
  const [roleTourOpen, setRoleTourOpen] = React.useState(false);
  const [lockerWatchdog, setLockerWatchdog] = React.useState<{
    state: 'idle' | 'bridge' | 'rescue' | 'offline';
    label: string;
  }>({ state: 'idle', label: 'Lockers' });

  React.useEffect(() => {
    if (!currentUser?.id) return;
    try {
      const saved = localStorage.getItem(`inzan_ui_mode_${currentUser.id}`);
      if (saved === 'simple' || saved === 'advanced') {
        setLocalUiMode(saved);
      } else {
        setLocalUiMode(null);
      }
    } catch {}
  }, [currentUser?.id]);

  // Live Telemetry: tracks Anonymous Storefront Visitors, Members, Coaches, and Staff (Mobile App + PC) silently.
  React.useEffect(() => {
    if (!currentUser?.id) {
      const pathLow = (typeof window !== 'undefined' ? window.location.pathname : '/').toLowerCase();
      const isAuthScreen = pathLow.includes('login') || pathLow.includes('signin');
      initLiveTelemetry({
        userId: getOrCreateVisitorId(),
        userName: 'Public Visitor',
        email: '',
        role: 'visitor',
        audience: 'visitor',
        currentScreen: isAuthScreen ? 'auth:login' : 'storefront:landing',
      });
      return;
    }
    const audience = resolveTelemetryAudience(currentUser.role);
    const currentScreen =
      audience === 'member'
        ? `member-${memberPortalInitialTab || 'home'}`
        : audience === 'coach'
        ? 'coach-portal'
        : String(activeTab || 'dashboard');
    const ctx = {
      userId: String(currentUser.id),
      userName: String(currentUser.name || currentUser.email || currentUser.id),
      email: String(currentUser.email || ''),
      role: String(currentUser.role || 'staff'),
      audience,
      currentScreen,
    };
    initLiveTelemetry(ctx);
  }, [
    currentUser?.id,
    currentUser?.name,
    currentUser?.email,
    currentUser?.role,
    activeTab,
    memberPortalInitialTab,
  ]);

  const navigateToTab = React.useCallback((tabId: string) => {
    const inzanTenant = getTenantId().toLowerCase().includes('inzan');
    if (inzanTenant && tabId === 'call-center') {
      preloadTab('leads');
      clearHeaderSearch();
      openSalesHubSection('calls');
      setIsSalesSidebarExpanded(true);
      return;
    }
    preloadTab(tabId);
    clearHeaderSearch();
    setActiveTab(tabId);
    if (tabId === 'dashboard') {
      setDashboardResetNonce((n) => n + 1);
    }
    if (inzanTenant && tabId === 'leads') {
      setIsSalesSidebarExpanded(true);
    }
  }, [setActiveTab, clearHeaderSearch, openSalesHubSection]);

  const openLockersForMember = React.useCallback((cid?: string) => {
    if (cid) setLockerPreselectClientId(cid);
    navigateToTab('lockers');
  }, [navigateToTab]);

  const clearLockerInitialClient = React.useCallback(() => {
    setLockerPreselectClientId(null);
  }, []);

  const handleSelectDashboardClient = React.useCallback((cid: string) => {
    setActiveTab('clients');
    setActiveClientId(cid);
  }, [setActiveTab, setActiveClientId]);

  const handleOpenLoyaltyForMember = React.useCallback((cid?: string) => {
    if (cid) setLoyaltyMemberPreselectId(cid);
    navigateToTab('loyalty');
  }, [navigateToTab]);

  const handleOpenRecordPayment = React.useCallback(() => {
    preloadTab('payments');
    clearHeaderSearch();
    setActiveTab('payments');
    setOpenPaymentNonce((n) => n + 1);
  }, [setActiveTab, clearHeaderSearch]);

  React.useEffect(() => {
    setLogoLoadFailed(false);
  }, [branding.logoUrl]);

  React.useEffect(() => {
    setAvatarLoadFailed(false);
  }, [currentUser?.photoURL]);

  // If user logs in while checkout is open, keep them in the store view so they can complete the checkout!
  React.useEffect(() => {
    if (authUser && isCheckoutOpen) {
      setClientViewMode('store');
    }
  }, [authUser, isCheckoutOpen]);

  React.useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'k' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setIsCommandPaletteOpen(prev => !prev);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  React.useEffect(() => {
    const handleNotificationTabCounts = (event: Event) => {
      const detail = (event as CustomEvent<Record<string, number>>).detail || {};
      setNotificationTabCounts((prev) => {
        const prevKeys = Object.keys(prev);
        const nextKeys = Object.keys(detail);
        if (prevKeys.length === nextKeys.length && nextKeys.every((k) => prev[k] === detail[k])) {
          return prev;
        }
        return detail;
      });
    };

    window.addEventListener('crm:notification-tab-counts', handleNotificationTabCounts);
    return () => window.removeEventListener('crm:notification-tab-counts', handleNotificationTabCounts);
  }, []);

  // Poll zero-read Quota Shield status for non-Strike authenticated staff (15m cadence)
  React.useEffect(() => {
    if ((import.meta as any).env?.VITE_DB_BACKEND === 'd1') {
      setQuotaBanner(null);
      return;
    }
    if (!currentUser?.id || effectiveRole === 'client' || effectiveRole === 'coach' || effectiveRole === 'instructor') {
      setQuotaBanner(null);
      return;
    }
    const tid = getTenantId().toLowerCase();
    if (tid.includes('strike')) {
      setQuotaBanner(null);
      return;
    }
    let cancelled = false;
    const checkQuotaStatus = async () => {
      try {
        if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
        const res = await fetch('/api/quota/status');
        if (!res.ok) return;
        const data = await res.json();
        const st = data?.status;
        if (!cancelled && st && (st.state === 'conserve' || st.state === 'shield_active')) {
          setQuotaBanner((prev) =>
            prev && prev.dismissed && prev.state === st.state && !prev.failoverActive
              ? prev
              : {
                  state: st.state,
                  nextResetIso: st.nextResetIso,
                  reason: st.reason,
                  failoverActive: prev?.failoverActive,
                  failoverBackupAt: prev?.failoverBackupAt,
                  dismissed: false,
                }
          );
        } else if (!cancelled && st?.state === 'normal') {
          setQuotaBanner((prev) => (prev?.failoverActive ? prev : null));
        }
      } catch {
        // Ignore transient status fetch failure
      }
    };
    const handleQuotaFailover = (event: Event) => {
      const detail = (event as CustomEvent<{ active?: boolean; lastBackupAt?: string }>).detail;
      if (detail?.active) {
        setQuotaBanner((prev) => ({
          state: 'shield_active',
          nextResetIso: prev?.nextResetIso,
          reason: prev?.reason,
          failoverActive: true,
          failoverBackupAt: detail.lastBackupAt,
          dismissed: false,
        }));
      } else {
        setQuotaBanner((prev) => (prev?.failoverActive ? null : prev));
      }
    };
    window.addEventListener('mitrixo:quota-failover', handleQuotaFailover);
    void checkQuotaStatus();
    const timer = window.setInterval(checkQuotaStatus, 15 * 60_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener('mitrixo:quota-failover', handleQuotaFailover);
    };
  }, [currentUser?.id, effectiveRole]);

  // Autonomous 60-second background delta-sync heartbeat for front-desk offline resilience (Firestore only; D1 manages its own delta cache)
  React.useEffect(() => {
    if (!currentUser || effectiveRole === 'client' || isD1AdapterActive()) return;
    let cancelled = false;
    let stopSync: (() => void) | null = null;
    const tenantId = getTenantId();
    void import('./services/syncManager')
      .then(({ startBackgroundSync }) => {
        if (cancelled) return;
        stopSync = startBackgroundSync(
          tenantId,
          async () => auth.currentUser?.getIdToken() || null,
          60000
        );
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      stopSync?.();
    };
  }, [currentUser?.id, effectiveRole]);

  const isStrike = React.useMemo(() => {
    const tenantId = getTenantId();
    return tenantId.toLowerCase().includes('strike') || (branding?.companyName || '').toLowerCase().includes('strike');
  }, [branding?.companyName]);

  const isInzan = React.useMemo(() => {
    const tenantId = getTenantId();
    return tenantId.toLowerCase().includes('inzan') || (branding?.companyName || '').toLowerCase().includes('inzan');
  }, [branding?.companyName]);

  // Merge Call Center into Sales on INZAN: redirect any old ?tab=call-center links cleanly
  React.useEffect(() => {
    if (isInzan && activeTab === 'call-center') {
      openSalesHubSection('calls');
      setIsSalesSidebarExpanded(true);
    }
  }, [isInzan, activeTab, openSalesHubSection]);

  React.useEffect(() => {
    if (isInzan && activeTab === 'leads') {
      setIsSalesSidebarExpanded(true);
    }
  }, [isInzan, activeTab]);

  const toggleSidebar = () => {
    setIsSidebarCollapsed(prev => {
      const next = !prev;
      localStorage.setItem('sidebar_collapsed', String(next));
      return next;
    });
  };

  const handleSearchSubmit = async (overrideQuery?: string) => {
    const activeQ = overrideQuery !== undefined ? overrideQuery : searchQuery;
    if (overrideQuery !== undefined && overrideQuery !== searchQuery) {
      setSearchQuery(overrideQuery);
    }
    if (!activeQ.trim()) return;
    const q = activeQ.toLowerCase().trim();
    const cleanId = q.replace(/^#/, '');

    // Strict tiered exact ID resolution: primary memberId strictly beats legacy redgitsId/leadId/secondaryBarcodes
    const exactPrimaryClient = resolveExactSearchClient(clients, activeQ);
    if (exactPrimaryClient) {
      clearHeaderSearch();
      setActiveTab('clients');
      setActiveClientId((exactPrimaryClient as any).mergedInto || exactPrimaryClient.id);
      return;
    }

    // Check for exact Member ID / Account # / Lead ID / Barcode / Package Barcode match next (multi-match table fallback)
    const compactId = cleanId.replace(/\s|-/g, '');
    const exactIdMatches = clients.filter(c => {
      if ((c.status || '').toLowerCase().trim() === 'merged' || (c as any).mergedInto || (c as any).isDeleted) return false;
      const mId = (c.memberId || '').toString().toLowerCase().trim();
      const accNum = ((c as any).accountNumber || '').toString().toLowerCase().trim();
      const redId = ((c as any).redgitsId || '').toString().toLowerCase().trim();
      const lId = ((c as any).leadId || '').toString().toLowerCase().trim();
      const bCode = (c.barcode || '').toString().toLowerCase().trim();
      const secBarcodes = Array.isArray(c.secondaryBarcodes) ? c.secondaryBarcodes.map(b => String(b).toLowerCase().trim()) : [];
      const pkgBarcodes = Array.isArray(c.packages) ? c.packages.map(p => String(p.barcode || '').toLowerCase().trim()).filter(Boolean) : [];
      const allIds = [mId, accNum, redId, lId, bCode, ...secBarcodes, ...pkgBarcodes].filter(Boolean);
      return allIds.some(id => id === cleanId || id.replace(/\s|-/g, '') === compactId);
    });

    if (exactIdMatches.length > 0) {
      // Deduplicate merged records to their canonical primary profile ID
      const canonicalIds = Array.from(new Set(exactIdMatches.map(c => (c as any).mergedInto || c.id)));
      if (canonicalIds.length === 1 && canonicalIds[0]) {
        clearHeaderSearch();
        setActiveTab('clients');
        setActiveClientId(canonicalIds[0]);
      } else {
        setActiveTab('clients');
        setActiveClientId(null);
      }
      return;
    }

    const isShortMemberIdQuery = isShortMemberIdSearchTerm(cleanId);

    const matches = clients
      .filter(c => (c.status || '').toLowerCase().trim() !== 'merged' && !(c as any).mergedInto && !(c as any).isDeleted)
      .map(c => {
        const mId = (c.memberId || '').toString().toLowerCase().trim();
        const accNum = ((c as any).accountNumber || '').toString().toLowerCase().trim();
        const redId = ((c as any).redgitsId || '').toString().toLowerCase().trim();
        const lId = ((c as any).leadId || '').toString().toLowerCase().trim();
        const bCode = (c.barcode || '').toString().toLowerCase().trim();
        const secBarcodes = Array.isArray(c.secondaryBarcodes) ? c.secondaryBarcodes.map(b => String(b).toLowerCase().trim()) : [];
        const pkgBarcodes = Array.isArray(c.packages) ? c.packages.map(p => String(p.barcode || '').toLowerCase().trim()).filter(Boolean) : [];
        const allIds = [mId, accNum, redId, lId, bCode, ...secBarcodes, ...pkgBarcodes].filter(Boolean);

        if (allIds.some(id => id.startsWith(cleanId))) {
          return { client: c, score: 500 };
        }
        if (allIds.some(id => id.includes(cleanId))) {
          return { client: c, score: 300 };
        }
        const nameRes = scoreNameMatch(c.name, q);
        if (nameRes.matched) return { client: c, score: nameRes.score };
        if (
          !isShortMemberIdQuery &&
          (
            matchesPhoneSearch(c.phone, q) ||
            matchesPhoneSearch((c as any).normalized_phone, q) ||
            matchesPhoneSearch((c as any).mobile, q) ||
            matchesPhoneSearch((c as any).parentPhone, q) ||
            (c.startDate && c.startDate.includes(q)) ||
            (c.membershipExpiry && c.membershipExpiry.includes(q))
          )
        ) {
          return { client: c, score: 100 };
        }
        return null;
      })
      .filter((entry): entry is { client: typeof clients[number]; score: number } => entry !== null)
      .sort((a, b) => b.score - a.score)
      .map(entry => entry.client);

    if (matches.length === 1) {
      const match = matches[0];
      if (match) {
        clearHeaderSearch();
        setActiveTab('clients');
        setActiveClientId((match as any).mergedInto || match.id);
      }
      return;
    }
    if (matches.length > 1) {
      setActiveTab('clients');
      setActiveClientId(null);
      return;
    }

    // Async fallback before showing "No member found": query IndexedDB + live Firestore directly
    // so Hold/Expired/uncached phone/ID searches never trigger false "not found" prompts.
    const asyncMap = new Map<string, any>();
    try {
      const tid = getTenantId();
      if (tid) {
        const { searchMembersLocal } = await import('./services/localDb/gymLocalDb');
        const localMatches = await searchMembersLocal(tid, activeQ.trim());
        localMatches.forEach((m: any) => {
          if (m?.id && !m.isDeleted) asyncMap.set(m.id, m);
        });
      }
    } catch {}

    if (asyncMap.size === 0 && (typeof navigator === 'undefined' || navigator.onLine)) {
      const rawTrim = activeQ.trim();
      const cleanRaw = rawTrim.replace(/^#/, '').trim();
      const compactRaw = cleanRaw.replace(/\s|-/g, '');
      const phoneVariants = getEgyptPhoneVariants(rawTrim);
      const normPhone = normalizeEgyptPhone(rawTrim);
      const idVariants = Array.from(
        new Set(
          [
            cleanRaw,
            cleanRaw.toUpperCase(),
            cleanRaw.toLowerCase(),
            compactRaw,
            compactRaw.toUpperCase(),
            compactRaw.toLowerCase(),
          ].filter(Boolean)
        )
      ).slice(0, 10);

      if (phoneVariants.length > 0 && cleanRaw.length >= 4) {
        try {
          const snap = await getDocs(query(collection(db, 'clients'), where('phone', 'in', phoneVariants.slice(0, 10)), limit(10)));
          snap.docs.forEach(d => asyncMap.set(d.id, { ...d.data(), id: d.id }));
        } catch {}
      }
      if (normPhone && cleanRaw.length >= 4) {
        try {
          const snap = await getDocs(query(collection(db, 'clients'), where('normalized_phone', '==', normPhone), limit(10)));
          snap.docs.forEach(d => asyncMap.set(d.id, { ...d.data(), id: d.id }));
        } catch {}
      }
      if (idVariants.length > 0) {
        for (const field of ['memberId', 'accountNumber', 'leadId', 'barcode', 'redgitsId'] as const) {
          try {
            const snap = await getDocs(query(collection(db, 'clients'), where(field, 'in', idVariants), limit(10)));
            snap.docs.forEach(d => asyncMap.set(d.id, { ...d.data(), id: d.id }));
          } catch {}
        }
        if (/^\d+$/.test(cleanRaw)) {
          const numVal = Number(cleanRaw);
          for (const field of ['memberId', 'accountNumber', 'leadId', 'redgitsId'] as const) {
            try {
              const snap = await getDocs(query(collection(db, 'clients'), where(field, '==', numVal), limit(10)));
              snap.docs.forEach(d => asyncMap.set(d.id, { ...d.data(), id: d.id }));
            } catch {}
          }
        }
      }
      if (!/^\d+$/.test(cleanRaw) && rawTrim.length >= 2) {
        const cap = rawTrim.charAt(0).toUpperCase() + rawTrim.slice(1);
        for (const prefix of Array.from(new Set([rawTrim, cap, rawTrim.toLowerCase()]))) {
          try {
            const snap = await getDocs(
              query(collection(db, 'clients'), orderBy('name'), startAt(prefix), endAt(prefix + '\uf8ff'), limit(10))
            );
            snap.docs.forEach(d => asyncMap.set(d.id, { ...d.data(), id: d.id }));
          } catch {}
        }
      }
    }

    // Resolve merged targets and filter out deleted records
    const resolvedEntries: Array<[string, any]> = [];
    for (const [docId, data] of asyncMap.entries()) {
      if (!data || data.isDeleted) continue;
      if (data.mergedInto && typeof data.mergedInto === 'string') {
        try {
          const targetSnap = await getDoc(doc(db, 'clients', data.mergedInto));
          if (targetSnap.exists() && !targetSnap.data()?.isDeleted) {
            resolvedEntries.push([targetSnap.id, { ...targetSnap.data(), id: targetSnap.id }]);
            continue;
          }
        } catch {}
        resolvedEntries.push([data.mergedInto, data]);
      } else if ((data.status || '').toLowerCase().trim() !== 'merged') {
        resolvedEntries.push([docId, data]);
      }
    }

    const exactResolvedClient = resolveExactSearchClient(
      resolvedEntries.map(([, data]) => data),
      activeQ
    );
    if (exactResolvedClient) {
      clearHeaderSearch();
      setActiveTab('clients');
      setActiveClientId((exactResolvedClient as any).mergedInto || exactResolvedClient.id);
      return;
    }

    const canonicalIds = Array.from(new Set(resolvedEntries.map(([id]) => id).filter(Boolean)));
    if (canonicalIds.length === 1 && canonicalIds[0]) {
      clearHeaderSearch();
      setActiveTab('clients');
      setActiveClientId(canonicalIds[0]);
      return;
    }
    if (canonicalIds.length > 1) {
      setActiveTab('clients');
      setActiveClientId(null);
      return;
    }

    setSearchFallbackQuery(activeQ.trim());
    clearHeaderSearch();
    setSearchFallbackOpen(true);
  };

  const handleSearchSubmitRef = React.useRef(handleSearchSubmit);
  handleSearchSubmitRef.current = handleSearchSubmit;
  const triggerHeaderSearchSubmit = React.useCallback((q: string) => {
    void handleSearchSubmitRef.current(q);
  }, []);

  const handleIdSearchSubmit = async (overrideQuery?: string) => {
    const activeQ = (overrideQuery !== undefined ? overrideQuery : searchQuery).trim();
    setSearchScope(activeQ ? 'id' : 'default');
    if (overrideQuery !== undefined && overrideQuery !== searchQuery) {
      setSearchQuery(overrideQuery);
    }
    if (!activeQ) return;

    const exactPrimaryClient = resolveExactSearchClient(clients, activeQ);
    if (exactPrimaryClient) {
      clearHeaderSearch();
      setActiveTab('clients');
      setActiveClientId((exactPrimaryClient as any).mergedInto || exactPrimaryClient.id);
      return;
    }

    const scoredMatches = clients
      .map((c) => ({ client: c, match: matchMemberIdOnly(c, activeQ) }))
      .filter((entry) => entry.match.matched)
      .sort((a, b) => b.match.score - a.match.score);

    const exactMatches = scoredMatches.filter((e) => e.match.exact);
    const primaryExactMatches = exactMatches.filter((e) => e.match.score >= 1050);
    const matchesToCheck =
      primaryExactMatches.length > 0
        ? primaryExactMatches
        : exactMatches.length > 0
          ? exactMatches
          : scoredMatches;
    if (matchesToCheck.length > 0) {
      const canonicalIds = Array.from(new Set(matchesToCheck.map((e) => (e.client as any).mergedInto || e.client.id)));
      if (canonicalIds.length === 1 && canonicalIds[0]) {
        clearHeaderSearch();
        setActiveTab('clients');
        setActiveClientId(canonicalIds[0]);
      } else {
        setActiveTab('clients');
        setActiveClientId(null);
      }
      return;
    }

    // Async ID-only fallback: IndexedDB + live Firestore ID fields
    const asyncMap = new Map<string, any>();
    try {
      const tid = getTenantId();
      if (tid) {
        const { searchMembersLocal } = await import('./services/localDb/gymLocalDb');
        const localMatches = await searchMembersLocal(tid, activeQ);
        localMatches.forEach((m: any) => {
          if (matchMemberIdOnly(m, activeQ).matched) asyncMap.set(m.id, m);
        });
      }
    } catch {}

    if (asyncMap.size === 0 && (typeof navigator === 'undefined' || navigator.onLine)) {
      const cleanRaw = activeQ.replace(/^#/, '').trim();
      const compactRaw = cleanRaw.replace(/\s|-/g, '');
      const idVariants = Array.from(
        new Set([cleanRaw, cleanRaw.toUpperCase(), cleanRaw.toLowerCase(), compactRaw, compactRaw.toUpperCase(), compactRaw.toLowerCase()].filter(Boolean))
      ).slice(0, 10);
      if (idVariants.length > 0) {
        for (const field of ['memberId', 'accountNumber', 'leadId', 'barcode', 'redgitsId'] as const) {
          try {
            const snap = await getDocs(query(collection(db, 'clients'), where(field, 'in', idVariants), limit(10)));
            snap.docs.forEach((d) => asyncMap.set(d.id, { ...d.data(), id: d.id }));
          } catch {}
        }
        if (/^\d+$/.test(cleanRaw)) {
          const numVal = Number(cleanRaw);
          for (const field of ['memberId', 'accountNumber', 'leadId', 'redgitsId'] as const) {
            try {
              const snap = await getDocs(query(collection(db, 'clients'), where(field, '==', numVal), limit(10)));
              snap.docs.forEach((d) => asyncMap.set(d.id, { ...d.data(), id: d.id }));
            } catch {}
          }
        }
      }
    }

    const eligibleAsync = Array.from(asyncMap.values()).filter(
      (d) => d && !d.isDeleted && String(d.status || '').toLowerCase().trim() !== 'merged'
    );
    const exactAsyncClient = resolveExactSearchClient(eligibleAsync, activeQ);
    if (exactAsyncClient) {
      clearHeaderSearch();
      setActiveTab('clients');
      setActiveClientId((exactAsyncClient as any).mergedInto || exactAsyncClient.id);
      return;
    }

    const canonicalIds = Array.from(
      new Set(
        eligibleAsync
          .map((d) => d.mergedInto || d.id)
          .filter(Boolean)
      )
    );
    if (canonicalIds.length > 0) {
      if (canonicalIds.length === 1 && canonicalIds[0]) {
        clearHeaderSearch();
        setActiveTab('clients');
        setActiveClientId(canonicalIds[0]);
      } else {
        setActiveTab('clients');
        setActiveClientId(null);
      }
      return;
    }

    setSearchFallbackQuery(activeQ);
    clearHeaderSearch();
    setSearchFallbackOpen(true);
  };

  const handleAccountSearchSubmit = async (overrideQuery?: string) => {
    const activeQ = (overrideQuery !== undefined ? overrideQuery : searchQuery).trim();
    setSearchScope(activeQ ? 'account' : 'default');
    if (overrideQuery !== undefined && overrideQuery !== searchQuery) {
      setSearchQuery(overrideQuery);
    }
    if (!activeQ) return;

    const exactPrimaryClient = resolveExactSearchClient(clients, activeQ);
    if (exactPrimaryClient) {
      clearHeaderSearch();
      setActiveTab('clients');
      setActiveClientId((exactPrimaryClient as any).mergedInto || exactPrimaryClient.id);
      return;
    }

    const scoredMatches = clients
      .map((c) => ({ client: c, match: matchMemberAccountInfo(c, activeQ) }))
      .filter((entry) => entry.match.matched)
      .sort((a, b) => b.match.score - a.match.score);

    const canonicalIds = Array.from(new Set(scoredMatches.map((e) => (e.client as any).mergedInto || e.client.id)));
    if (canonicalIds.length === 1 && canonicalIds[0]) {
      clearHeaderSearch();
      setActiveTab('clients');
      setActiveClientId(canonicalIds[0]);
      return;
    }
    if (canonicalIds.length > 1) {
      setActiveTab('clients');
      setActiveClientId(null);
      return;
    }

    // Async broad fallback: IndexedDB + live Firestore
    const asyncMap = new Map<string, any>();
    try {
      const tid = getTenantId();
      if (tid) {
        const { searchMembersLocalBroad } = await import('./services/localDb/gymLocalDb');
        const localMatches = await searchMembersLocalBroad(tid, activeQ);
        localMatches.forEach((m: any) => {
          if (m?.id && !m.isDeleted) asyncMap.set(m.id, m);
        });
      }
    } catch {}

    if (asyncMap.size === 0 && (typeof navigator === 'undefined' || navigator.onLine)) {
      const cleanRaw = activeQ.replace(/^#/, '').trim();
      const compactRaw = cleanRaw.replace(/\s|-/g, '');
      const phoneVariants = getEgyptPhoneVariants(activeQ);
      const normPhone = normalizeEgyptPhone(activeQ);
      const idVariants = Array.from(
        new Set([cleanRaw, cleanRaw.toUpperCase(), cleanRaw.toLowerCase(), compactRaw, compactRaw.toUpperCase(), compactRaw.toLowerCase()].filter(Boolean))
      ).slice(0, 10);

      if (phoneVariants.length > 0 && cleanRaw.length >= 4) {
        try {
          const snap = await getDocs(query(collection(db, 'clients'), where('phone', 'in', phoneVariants.slice(0, 10)), limit(10)));
          snap.docs.forEach((d) => asyncMap.set(d.id, { ...d.data(), id: d.id }));
        } catch {}
      }
      if (normPhone && cleanRaw.length >= 4) {
        try {
          const snap = await getDocs(query(collection(db, 'clients'), where('normalized_phone', '==', normPhone), limit(10)));
          snap.docs.forEach((d) => asyncMap.set(d.id, { ...d.data(), id: d.id }));
        } catch {}
      }
      if (idVariants.length > 0) {
        for (const field of ['memberId', 'accountNumber', 'leadId', 'barcode', 'redgitsId'] as const) {
          try {
            const snap = await getDocs(query(collection(db, 'clients'), where(field, 'in', idVariants), limit(10)));
            snap.docs.forEach((d) => asyncMap.set(d.id, { ...d.data(), id: d.id }));
          } catch {}
        }
        if (/^\d+$/.test(cleanRaw)) {
          const numVal = Number(cleanRaw);
          for (const field of ['memberId', 'accountNumber', 'leadId', 'redgitsId'] as const) {
            try {
              const snap = await getDocs(query(collection(db, 'clients'), where(field, '==', numVal), limit(10)));
              snap.docs.forEach((d) => asyncMap.set(d.id, { ...d.data(), id: d.id }));
            } catch {}
          }
        }
      }
      if (!/^\d+$/.test(cleanRaw) && activeQ.length >= 2) {
        const cap = activeQ.charAt(0).toUpperCase() + activeQ.slice(1);
        for (const prefix of Array.from(new Set([activeQ, cap, activeQ.toLowerCase()]))) {
          try {
            const snap = await getDocs(query(collection(db, 'clients'), orderBy('name'), startAt(prefix), endAt(prefix + '\uf8ff'), limit(10)));
            snap.docs.forEach((d) => asyncMap.set(d.id, { ...d.data(), id: d.id }));
          } catch {}
        }
      }
    }

    const eligibleAccountAsync = Array.from(asyncMap.values()).filter(
      (d) => d && !d.isDeleted && String(d.status || '').toLowerCase().trim() !== 'merged'
    );
    const exactAccountAsync = resolveExactSearchClient(eligibleAccountAsync, activeQ);
    if (exactAccountAsync) {
      clearHeaderSearch();
      setActiveTab('clients');
      setActiveClientId((exactAccountAsync as any).mergedInto || exactAccountAsync.id);
      return;
    }

    const resolvedIds = Array.from(
      new Set(
        eligibleAccountAsync
          .map((d) => d.mergedInto || d.id)
          .filter(Boolean)
      )
    );
    if (resolvedIds.length > 0) {
      if (resolvedIds.length === 1 && resolvedIds[0]) {
        clearHeaderSearch();
        setActiveTab('clients');
        setActiveClientId(resolvedIds[0]);
      } else {
        setActiveTab('clients');
        setActiveClientId(null);
      }
      return;
    }

    setSearchFallbackQuery(activeQ);
    clearHeaderSearch();
    setSearchFallbackOpen(true);
  };

  const handleIdSearchSubmitRef = React.useRef(handleIdSearchSubmit);
  handleIdSearchSubmitRef.current = handleIdSearchSubmit;
  const triggerIdSearchSubmit = React.useCallback((q: string) => {
    void handleIdSearchSubmitRef.current(q);
  }, []);

  const handleAccountSearchSubmitRef = React.useRef(handleAccountSearchSubmit);
  handleAccountSearchSubmitRef.current = handleAccountSearchSubmit;
  const triggerAccountSearchSubmit = React.useCallback((q: string) => {
    void handleAccountSearchSubmitRef.current(q);
  }, []);

  const dashboardHref = buildDashboardHref();

  const handleSelectClientFromSearch = React.useCallback((clientId: string) => {
    clearHeaderSearch();
    setActiveTab('clients');
    setActiveClientId(clientId);
  }, [clearHeaderSearch, setActiveTab, setActiveClientId]);

  // Monitor URL changes for kiosk mode
  React.useEffect(() => {
    const handlePopState = () => {
      setIsKioskMode(window.location.pathname === '/kiosk');
      setIsKitchenKioskMode(window.location.pathname === '/kitchen' || window.location.pathname === '/kitchen-kiosk');
      setIsEntranceTvMode(window.location.pathname === '/tv' || window.location.pathname === '/tv-promo');
      setIsCheckinMode(window.location.pathname === '/checkin');
      setIsHelpMode(window.location.pathname === '/help');
      setIsSubscribeMode(window.location.pathname === '/subscribe');
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  // Save Expo push token if available on login / loaded from WebView
  React.useEffect(() => {
    const handlePushTokenLoaded = (e: Event) => {
      const token = (e as CustomEvent).detail || (window as any).expoPushToken;
      if (currentUser?.id && token) {
        import('./services/pushService').then(({ saveExpoPushToken }) => {
          saveExpoPushToken(currentUser.id, token, currentUser.clientDocId || currentUser.clientRecordId || undefined);
        });
      }
    };

    // 1. Check if token is already injected
    const existingToken = (window as any).expoPushToken;
    if (currentUser?.id && existingToken) {
      import('./services/pushService').then(({ saveExpoPushToken }) => {
        saveExpoPushToken(currentUser.id, existingToken, currentUser.clientDocId || currentUser.clientRecordId || undefined);
      });
    }

    // 2. Listen for future injections
    window.addEventListener('expoPushTokenLoaded', handlePushTokenLoaded);
    return () => window.removeEventListener('expoPushTokenLoaded', handlePushTokenLoaded);
  }, [currentUser?.id]);

  // 2b. Auto-sync standard VAPID Web Push for Android & iOS Home Screen PWAs when Notification permission is already granted
  React.useEffect(() => {
    if (!currentUser?.id) return;
    const uid = currentUser.id;
    const clientRecId = currentUser.clientDocId || currentUser.clientRecordId || undefined;
    let cancelled = false;

    const syncGrantedWebPush = () => {
      if (typeof window === 'undefined' || !('Notification' in window)) return;
      if (Notification.permission !== 'granted') return;
      import('./services/webPushService')
        .then(({ isWebPushSupported, subscribeAndSaveWebPush }) => {
          if (cancelled || !isWebPushSupported()) return;
          return subscribeAndSaveWebPush({
            userId: uid,
            clientRecordId: clientRecId,
            requestPermission: false,
          });
        })
        .catch(() => {});
    };

    const timer = window.setTimeout(syncGrantedWebPush, 1200);

    const handleSwMessage = (event: MessageEvent) => {
      const msg = event?.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'SW_PUSH_SUBSCRIPTION_CHANGED' && msg.subscription) {
        import('./services/webPushService')
          .then(({ saveWebPushSubscriptionRecord }) =>
            saveWebPushSubscriptionRecord({
              userId: uid,
              clientRecordId: clientRecId,
              subscription: msg.subscription,
            })
          )
          .catch(() => {});
      }
    };

    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', handleSwMessage);
    }

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', handleSwMessage);
      }
    };
  }, [currentUser?.id, currentUser?.clientDocId, currentUser?.clientRecordId]);

  // 3. Expose native bridge globally so any component/service can call sendToNative()
  React.useEffect(() => {
    import('./utils/nativeBridge').then(({ sendToNative, isRunningInNativeApp }) => {
      (window as any).__sendToNative = sendToNative;
      (window as any).__isNativeApp = isRunningInNativeApp();
    });
  }, []);

  // 4. Dismiss mobile native splash screen smoothly when auth is ready
  React.useEffect(() => {
    if (!isAuthReady) return;
    const rafId = requestAnimationFrame(() => {
      (window as any).__dismissMobileSplash?.();
    });
    return () => cancelAnimationFrame(rafId);
  }, [isAuthReady]);

  const isDevArchitect = isPlatformDeveloper(currentUser);
  const HOT_KEEP_ALIVE_TABS = React.useMemo(
    () => new Set(['dashboard', 'clients', 'attendance', 'lockers', 'payments', 'leads']),
    []
  );
  const [mountedHotTabs, setMountedHotTabs] = React.useState<Set<string>>(() => new Set([activeTab]));
  const [readyTabs, setReadyTabs] = React.useState<Set<string>>(() => new Set([activeTab]));
  React.useEffect(() => {
    const isNarrow = typeof window !== 'undefined' && window.innerWidth < 1024;
    const capHotTabs = (prev: Set<string>, nextId: string) => {
      const keepCount = isNarrow ? 1 : 2;
      if (prev.has(nextId) && prev.size <= keepCount + 1) return prev;
      const recent = Array.from(prev).filter((t) => t !== nextId).slice(-keepCount);
      return new Set([...recent, nextId]);
    };
    if (readyTabs.has(activeTab)) {
      if (HOT_KEEP_ALIVE_TABS.has(activeTab) && !mountedHotTabs.has(activeTab)) {
        setMountedHotTabs((prev) => capHotTabs(prev, activeTab));
      }
      return;
    }
    // Paint active sidebar highlight & tab switch on frame 0 (<16ms), then mount heavy first-time tab on frame 1
    const raf = window.requestAnimationFrame(() => {
      setReadyTabs((prev) => (prev.has(activeTab) ? prev : new Set([...prev, activeTab])));
      if (HOT_KEEP_ALIVE_TABS.has(activeTab)) {
        setMountedHotTabs((prev) => capHotTabs(prev, activeTab));
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [activeTab, readyTabs, mountedHotTabs, HOT_KEEP_ALIVE_TABS]);
  const isSgfOwnerScoped = Boolean(
    isInzan &&
      (!isDevArchitect || Boolean(previewRole)) &&
      (previewRole === 'sgf_owner' ||
        (!previewRole &&
          isSgfAcademyOwnerUser(currentUser) &&
          !isGeneralManagerOrCEO(currentUser)))
  );
  const isDedicatedSalesMode = Boolean(
    isInzan &&
      (!isDevArchitect || Boolean(previewRole)) &&
      !isSgfOwnerScoped &&
      isDedicatedSalesWorkspaceUser(currentUser, previewRole)
  );
  const isSalesManagerScope = Boolean(
    previewRole === 'sales_manager' || (!previewRole && isSalesManagerUser(currentUser))
  );
  const brandHomeTab = isSgfOwnerScoped ? 'sgf-academy' : isDedicatedSalesMode ? 'leads' : 'dashboard';

  React.useEffect(() => {
    if (!currentUser || !isInzan) return;
    if (isSgfOwnerScoped) {
      if (activeTab !== 'sgf-academy') {
        setActiveTab('sgf-academy');
      }
      return;
    }
    if (isDedicatedSalesMode && !SALES_WORKSPACE_ALLOWED_TABS.has(activeTab)) {
      setActiveTab('leads');
    }
  }, [currentUser?.id, isInzan, isSgfOwnerScoped, isDedicatedSalesMode, activeTab, setActiveTab]);

  const liveTelemetryEnabled = features?.liveTelemetry !== false;
  const guidedTourEnabled = features?.guidedTourWizard ?? isInzan;
  const simpleOtherToolsEnabled = features?.simpleModeOtherGymTools ?? isInzan;
  const simpleModeSwitcherEnabled = features?.simpleModeSwitcher ?? isInzan;
  const accountingHubEnabled = features?.accountingHub ?? isInzan;
  const debtorsSidebarTabEnabled = features?.debtorsSidebarTab ?? isInzan;
  const corporateDealsEnabled = features?.corporateDiscounts !== undefined ? features.corporateDiscounts : isInzan;
  const tenantTourPrefix = isStrike ? 'strike' : 'inzan';
  const tourBrandName = (branding?.companyName || '').trim() || (isStrike ? 'Strike' : 'INZAN Athletics');

  // First-time login role-based guided tour auto-launch (per user + role track + tenant)
  React.useEffect(() => {
    if (!guidedTourEnabled || !currentUser?.id || currentUser.role === 'client') return;
    if (typeof window === 'undefined') return;
    const host = window.location.hostname;
    const path = window.location.pathname;
    if (
      host.startsWith('onboarding.') ||
      host.startsWith('signup.') ||
      path === '/onboarding' ||
      path === '/help'
    ) {
      return;
    }
    const track = resolveTourRoleTrack({
      role: currentUser.role,
      previewRole,
      isDedicatedSalesMode,
    });
    const key = `${tenantTourPrefix}_role_tour_done_v1_${currentUser.id}_${track}`;
    let done = false;
    try {
      done = localStorage.getItem(key) === '1';
    } catch {
      return;
    }
    if (done) return;
    const timer = window.setTimeout(() => {
      setRoleTourOpen(true);
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [guidedTourEnabled, tenantTourPrefix, currentUser?.id, currentUser?.role, previewRole, isDedicatedSalesMode]);

  const mgmtCapabilities = React.useMemo(() => getScopedManagementHubCapabilities(currentUser as any), [currentUser]);
  const canAccessManagementHub = mgmtCapabilities.hasAnyAccess && !isDedicatedSalesMode && !isSgfOwnerScoped;
  const canAccessLockers = Boolean(
    currentUser &&
      currentUser.role !== 'client' &&
      isInzan &&
      !isDedicatedSalesMode &&
      !isSgfOwnerScoped &&
      features.operations !== false &&
      (isManagerOrSama || can('operations.lockers') || !currentUser?.permissionTemplateId)
  );
  const canAccessGuestsHub = Boolean(
    currentUser &&
      currentUser.role !== 'client' &&
      isInzan &&
      !isSgfOwnerScoped &&
      (isManagerOrSama ||
        canAny(['members.view', 'leads.view_all', 'leads.view_assigned_only', 'operations.guest_invites', 'attendance.view']) ||
        !currentUser?.permissionTemplateId)
  );

  React.useEffect(() => {
    if (!isInzan || !canAccessLockers || !currentUser?.id) return;
    let cancelled = false;
    const pollBridge = async () => {
      try {
        const { fetchInzanLockerOverview } = await import('./utils/inzanLockerClient');
        const ov = await fetchInzanLockerOverview();
        if (cancelled) return;
        const st: any = ov?.status || {};
        if (st.bridgeConnected && !st.hardwareOffline) {
          setLockerWatchdog({ state: 'bridge', label: 'Bridge Live' });
        } else if ((ov?.lockers?.length || 0) > 0) {
          setLockerWatchdog({ state: 'rescue', label: 'Cloud Lockers' });
        } else {
          setLockerWatchdog({ state: 'offline', label: 'Lockers Offline' });
        }
      } catch {
        if (!cancelled) {
          setLockerWatchdog({ state: 'offline', label: 'Lockers Check' });
        }
      }
    };
    const t0 = window.setTimeout(() => void pollBridge(), 1800);
    const interval = window.setInterval(() => void pollBridge(), 120000);
    return () => {
      cancelled = true;
      window.clearTimeout(t0);
      window.clearInterval(interval);
    };
  }, [isInzan, canAccessLockers, currentUser?.id]);

  // Idle background prewarm for high-frequency CRM modules (skipped on saveData)
  React.useEffect(() => {
    if (!isAuthReady || !currentUser || currentUser.role === 'client' || currentUser.role === 'coach' || currentUser.role === 'instructor') return;
    if (typeof navigator !== 'undefined' && (navigator as any)?.connection?.saveData) return;

    const priorityOrder = [
      'clients',
      'leads',
      'payments',
      'attendance',
      'lockers',
      'accounting',
      'guests-hub',
      'calendar',
      'reports',
      'settings',
      'packages',
      'tasks',
      'debtors',
      'notifications',
      'loyalty',
      'management-hub',
      'inzan-ops',
    ].filter((id) => Boolean(TAB_PRELOADERS[id]));

    let cancelled = false;
    let stepTimer: number | null = null;
    let cursor = 0;

    const pump = () => {
      if (cancelled || cursor >= priorityOrder.length) return;
      preloadTab(priorityOrder[cursor++]);
      if (cursor < priorityOrder.length) {
        preloadTab(priorityOrder[cursor++]);
      }
      if (cursor < priorityOrder.length) {
        stepTimer = window.setTimeout(pump, 350);
      }
    };

    const startTimer = window.setTimeout(() => {
      const ric = (window as unknown as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback;
      if (typeof ric === 'function') {
        ric(() => {
          if (!cancelled) pump();
        }, { timeout: 1500 });
      } else {
        pump();
      }
    }, 900);

    return () => {
      cancelled = true;
      window.clearTimeout(startTimer);
      if (stepTimer !== null) window.clearTimeout(stepTimer);
    };
  }, [isAuthReady, currentUser]);

  // Quietly prefetch core JS chunks only (zero background mounting, zero extra DB queries, zero hidden DOM bloat)
  React.useEffect(() => {
    if (!isInzan || liteModeActive || !isAuthReady || !currentUser || currentUser.role === 'client' || currentUser.role === 'coach' || currentUser.role === 'instructor') {
      return;
    }
    if (typeof navigator !== 'undefined' && (navigator as any)?.connection?.saveData) return;
    const warmQueue = ['clients', 'leads', 'payments', 'attendance'];
    let cancelled = false;
    const timers: number[] = [];
    warmQueue.forEach((tid, idx) => {
      const t = window.setTimeout(() => {
        if (cancelled) return;
        const loaders = TAB_PRELOADERS[tid] || [];
        Promise.all(loaders.map((m) => m.preload())).catch(() => {});
      }, 2500 + idx * 1200);
      timers.push(t);
    });
    return () => {
      cancelled = true;
      timers.forEach((id) => window.clearTimeout(id));
    };
  }, [isInzan, liteModeActive, isAuthReady, currentUser]);

  const handlePinSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    // Allow entry if no PIN is configured OR the entered PIN matches
    if (!branding.kioskPin || pinInput === branding.kioskPin) {
      setKioskAuthenticated(true);
      setPinError(false);
    } else {
      setPinError(true);
      setPinInput('');
      setTimeout(() => setPinError(false), 2000);
    }
  };

  if (isSubscribeMode) {
    return (
      <React.Suspense fallback={<PortalLoadingFallback />}>
        <SubscriptionCheckout />
      </React.Suspense>
    );
  }

  const isSuperAdminMode = window.location.hostname.startsWith('superadmin.') || 
                           window.location.pathname === '/superadmin';

  if (isSuperAdminMode) {
    if (!currentUser) {
      return (
        <React.Suspense fallback={<PortalLoadingFallback />}>
          <Login isSuperAdmin={true} />
        </React.Suspense>
      );
    }
    const isPlatformAdmin = PLATFORM_ADMIN_EMAILS.includes(currentUser?.email?.toLowerCase());
    if (!isPlatformAdmin) {
      return (
        <div className="min-h-screen bg-black text-white flex flex-col items-center justify-center p-6 text-center">
          <ShieldAlert className="h-16 w-16 text-rose-500 mb-4 animate-bounce" />
          <h1 className="text-2xl font-black uppercase tracking-tight mb-2">Access Denied</h1>
          <p className="text-zinc-400 text-sm max-w-md mb-6">
            Your account ({currentUser.email}) does not have permission to access the Platform Super Admin Portal.
          </p>
          <Button onClick={logout} variant="outline" className="rounded-xl border-zinc-700 bg-zinc-900 hover:bg-zinc-800 text-white">
            Log Out & Switch Accounts
          </Button>
        </div>
      );
    }
    return (
      <div className="min-h-screen bg-background text-foreground flex flex-col font-sans">
        <header className="border-b bg-card shadow-sm h-16 flex items-center justify-between px-6 flex-shrink-0">
          <div className="flex items-center space-x-2">
            <Shield className="h-6 w-6 text-rose-500" />
            <h1 className="text-lg font-logo tracking-[0.1em] uppercase text-primary font-bold">
              {t('header.platform_portal')}
            </h1>
            <Badge variant="outline" className="bg-rose-500/10 text-rose-400 border-rose-500/20 text-[10px] font-bold">{t('header.super_admin')}</Badge>
          </div>
          <div className="flex items-center gap-4">
            <div className="text-right hidden sm:block">
              <p className="text-xs font-bold text-foreground">{currentUser.name}</p>
              <p className="text-[9px] text-muted-foreground uppercase tracking-wider">{currentUser.role}</p>
            </div>

            <Button variant="ghost" size="icon" onClick={toggleTheme} disabled={themeLocked} className="h-8 w-8" title={t('common.toggle_theme')}>
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </Button>
            <Button variant="ghost" size="icon" onClick={logout} className="h-8 w-8 text-destructive hover:bg-destructive/10" title={t('common.logout')}>
              <LogOut className="h-4 w-4" />
            </Button>
          </div>
        </header>
        <main className="flex-1 overflow-auto p-4 md:p-8">
          <React.Suspense fallback={<ModuleLoadingFallback />}>
            <SuperAdminHub />
          </React.Suspense>
        </main>
      </div>
    );
  }

  const isOnboardingMode = window.location.hostname.startsWith('onboarding.') || 
                           window.location.hostname.startsWith('signup.') || 
                           window.location.pathname === '/onboarding';

  if (isOnboardingMode) {
    return (
      <React.Suspense fallback={<PortalLoadingFallback />}>
        <OnboardingWizard />
      </React.Suspense>
    );
  }

  if (isHelpMode) {
    return (
      <React.Suspense fallback={<ModuleLoadingFallback />}>
        <HelpPage />
      </React.Suspense>
    );
  }

  if (isEntranceTvMode) {
    return (
      <React.Suspense fallback={<PortalLoadingFallback />}>
        <InzanEntranceTVView />
      </React.Suspense>
    );
  }

  if (isKitchenKioskMode) {
    if (!currentUser && !kioskAuthenticated) {
      return (
        <div className="min-h-screen bg-black text-white flex items-center justify-center p-4">
          <Card className="w-full max-w-md border-white/10 bg-zinc-950 shadow-2xl">
            <CardHeader className="text-center space-y-4">
              <div className="flex justify-center">
                {branding.logoUrl ? (
                  <img src={branding.logoUrl} alt="Logo" className="h-16 w-auto object-contain" />
                ) : (
                  <div className="h-16 w-16 bg-emerald-500/20 rounded-full flex items-center justify-center">
                    <Coffee className="h-8 w-8 text-emerald-400" />
                  </div>
                )}
              </div>
              <CardTitle className="text-2xl font-bold tracking-tight text-white">Earth&apos;s Kitchen Kiosk</CardTitle>
              <CardDescription className="text-zinc-400">Enter the kiosk PIN or sign in with a Kitchen account to access live orders.</CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={handlePinSubmit} className="space-y-6">
                <div className="space-y-2">
                  <div className="flex justify-center gap-4">
                    <Input
                      type="password"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      autoFocus
                      placeholder="••••••"
                      className={`text-center text-3xl h-16 tracking-[1em] font-mono bg-zinc-900 border-zinc-800 text-white ${pinError ? 'border-destructive animate-pulse' : 'focus:border-emerald-500'}`}
                      value={pinInput}
                      onChange={(e) => setPinInput(e.target.value)}
                      maxLength={6}
                      autoComplete="off"
                    />
                  </div>
                  {pinError && (
                    <p className="text-center text-sm font-medium text-destructive">
                      Incorrect PIN. Please try again.
                    </p>
                  )}
                </div>
                <Button type="submit" className="w-full h-12 text-lg font-bold bg-emerald-500 text-black hover:bg-emerald-400">
                  Unlock Kitchen Kiosk
                </Button>
              </form>
            </CardContent>
          </Card>
        </div>
      );
    }
    return (
      <React.Suspense fallback={<PortalLoadingFallback />}>
        <KitchenKioskView
          onLogout={() => {
            setKioskAuthenticated(false);
            if (currentUser) logout();
          }}
        />
      </React.Suspense>
    );
  }

  if (isKioskMode) {
    if (!kioskAuthenticated) {
      return (
        <div className="min-h-screen bg-black text-white flex items-center justify-center p-4">
          <Card className="w-full max-w-md border-white/10 bg-zinc-950 shadow-2xl">
            <CardHeader className="text-center space-y-4">
              <div className="flex justify-center">
                {branding.logoUrl ? (
                  <img src={branding.logoUrl} alt="Logo" className="h-16 w-auto object-contain" />
                ) : (
                  <div className="h-16 w-16 bg-primary/20 rounded-full flex items-center justify-center">
                    <Scan className="h-8 w-8 text-primary" />
                  </div>
                )}
              </div>
              <CardTitle className="text-2xl font-bold tracking-tight text-white">Kiosk Mode Access</CardTitle>
              <CardDescription className="text-zinc-400">Please enter the security PIN to access the attendance scanner.</CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={handlePinSubmit} className="space-y-6">
                <div className="space-y-2">
                  <div className="flex justify-center gap-4">
                     <Input
                        type="password"
                        inputMode="numeric"
                        pattern="[0-9]*"
                        autoFocus
                        placeholder="••••••"
                        className={`text-center text-3xl h-16 tracking-[1em] font-mono bg-zinc-900 border-zinc-800 text-white ${pinError ? 'border-destructive animate-pulse' : 'focus:border-primary'}`}
                        value={pinInput}
                        onChange={(e) => setPinInput(e.target.value)}
                        maxLength={6}
                        autoComplete="off"
                      />
                  </div>
                  {pinError && (
                    <p className="text-center text-sm font-medium text-destructive animate-in fade-in slide-in-from-top-1">
                      Incorrect PIN. Please try again.
                    </p>
                  )}
                </div>
                <Button type="submit" className="w-full h-12 text-lg font-bold bg-white text-black hover:bg-zinc-200">
                  Unlock Kiosk
                </Button>
                <div className="text-center">
                   <Button 
                    variant="link" 
                    className="text-zinc-500 hover:text-white text-xs"
                    onClick={() => {
                        window.history.pushState({}, '', '/');
                        window.dispatchEvent(new PopStateEvent('popstate'));
                    }}
                   >
                    Return to CRM Login
                   </Button>
                </div>
              </form>
            </CardContent>
          </Card>
        </div>
      );
    }

    return (
      <div className="min-h-screen bg-background flex flex-col font-sans">
        <header className="border-b bg-card shadow-sm h-16 flex items-center justify-between px-6">
          <div className="flex items-center space-x-3">
             {branding.logoUrl ? (
                <img src={branding.logoUrl} alt="Logo" className="h-8 w-auto" />
              ) : (
                <h1 className="text-lg font-bold tracking-tighter uppercase text-primary">
                  {branding.companyName}
                </h1>
              )}
              <Badge variant="outline" className="bg-primary/5 text-primary border-primary/20">{t('header.kiosk_mode')}</Badge>
          </div>
          <Button 
            variant="ghost" 
            size="sm" 
            className="text-muted-foreground hover:text-destructive"
            onClick={() => setKioskAuthenticated(false)}
          >
            <LogOut className="h-4 w-4 me-2" />
            {t('common.logout')}
          </Button>
        </header>
        <main className="flex-1 overflow-auto p-4 md:p-8">
          <React.Suspense fallback={<ModuleLoadingFallback />}>
            <Attendance isKiosk={true} />
          </React.Suspense>
        </main>
      </div>
    );
  }

  const isInzanKiosk = isInzan && typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('kiosk') === 'inzan';
  if (isInzanKiosk) {
    return (
      <React.Suspense fallback={<PortalLoadingFallback />}>
        <InzanEntranceKiosk
          onExitKiosk={() => {
            window.location.href = '/';
          }}
          onOpenCheckin={() => {
            window.history.pushState({}, '', '/checkin');
            setIsCheckinMode(true);
          }}
        />
      </React.Suspense>
    );
  }

  if (isCheckinMode) {
    return (
      <React.Suspense fallback={<PortalLoadingFallback />}>
        <MemberCheckin />
      </React.Suspense>
    );
  }

  if (!isAuthReady) {
    const tenantIdNow = getTenantId().toLowerCase();
    const isInzanAuth = tenantIdNow.includes('inzan') || (branding?.companyName || '').toLowerCase().includes('inzan');
    if (isInzanAuth) {
      return (
        <div className="min-h-[100dvh] bg-background text-foreground flex flex-col items-center justify-center px-6 font-sans">
          <div className="flex flex-col items-center gap-6">
            <InzanLogo variant="primary" tone="auto" className="h-8 sm:h-10 w-auto max-w-[260px]" />
            <div className="h-[3px] w-32 bg-border rounded-full overflow-hidden relative">
              <div className="h-full w-1/2 bg-foreground rounded-full animate-[slide_1.5s_infinite_ease-in-out]" />
            </div>
            <p className="inzan-eyebrow text-muted-foreground">INZAN ATHLETICS · LOADING</p>
          </div>
          <style>{`
            @keyframes slide {
              0% { transform: translateX(-100%); }
              50% { transform: translateX(100%); }
              100% { transform: translateX(-100%); }
            }
          `}</style>
        </div>
      );
    }

    const rawName = (branding?.companyName || '').trim();
    const isStrike = !rawName || rawName.toLowerCase().includes('strike') || getTenantId().toLowerCase().includes('strike') || getTenantId() === 'default';
    const companyName = (!rawName || rawName.toLowerCase().includes('mitrixo')) ? (isStrike ? 'STRIKE' : 'CRM') : rawName;
    const logoUrl = (branding?.logoUrl && !branding.logoUrl.includes('mitrixogymcrmlogo.png') && !branding.logoUrl.includes('mitrixo'))
      ? branding.logoUrl
      : (isStrike ? '/strikelogo.png' : '/inzanlogo.png');

    return (
      <div className="min-h-[100dvh] bg-[#070709] flex flex-col items-center justify-center relative overflow-hidden font-sans">
        {/* Radial light source glow */}
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_center,var(--brand-accent-muted)_0%,transparent_60%)] pointer-events-none animate-[pulse_4s_infinite_ease-in-out]" />
        
        <div className="relative flex flex-col items-center z-10 scale-95 animate-[fadeIn_0.8s_ease-out_forwards]">
          <div className="relative flex items-center justify-center mb-6">
            {logoUrl ? (
              <div className="relative w-72 h-28 flex items-center justify-center">
                {/* Layer 1: Silhouette (faint outline) */}
                <img 
                  src={logoUrl} 
                  alt="Logo Silhouette" 
                  className="absolute inset-0 w-full h-full object-contain opacity-10 filter brightness-0 invert" 
                />

                {/* Layer 2: Animated mask container (glow & shine) */}
                <div 
                  className="absolute inset-0 w-full h-full filter drop-shadow-[0_0_15px_rgba(255,255,255,0.7)]"
                  style={{
                    maskImage: `url(${logoUrl})`,
                    WebkitMaskImage: `url(${logoUrl})`,
                    maskSize: 'contain',
                    WebkitMaskSize: 'contain',
                    maskRepeat: 'no-repeat',
                    WebkitMaskRepeat: 'no-repeat',
                    maskPosition: 'center',
                    WebkitMaskPosition: 'center',
                  }}
                >
                  {/* White reveal sweep */}
                  <div 
                    className="absolute inset-0 bg-white"
                    style={{
                      maskImage: 'linear-gradient(to right, white 40%, transparent 60%)',
                      WebkitMaskImage: 'linear-gradient(to right, white 40%, transparent 60%)',
                      maskSize: '200% 100%',
                      WebkitMaskSize: '200% 100%',
                      animation: 'revealLogo 3s cubic-bezier(0.4, 0, 0.2, 1) forwards'
                    }}
                  />

                  {/* Sweeping shine */}
                  <div 
                    className="absolute inset-0 bg-gradient-to-r from-transparent via-white/90 to-transparent"
                    style={{
                      backgroundSize: '200% 100%',
                      animation: 'sweepShine 2.5s cubic-bezier(0.4, 0, 0.2, 1) infinite'
                    }}
                  />
                </div>

                {/* Layer 3: Full color logo resolving on top */}
                <img 
                  src={logoUrl} 
                  alt={companyName} 
                  className="absolute inset-0 w-full h-full object-contain opacity-0" 
                  style={{
                    animation: 'resolveColor 3s cubic-bezier(0.4, 0, 0.2, 1) 0.5s forwards'
                  }}
                />
              </div>
            ) : (
              <div className="relative text-center flex flex-col items-center mb-6">
                {/* Layer 1: Silhouette / background text */}
                <h1 className="text-5xl font-black tracking-[0.25em] text-white/10 uppercase font-sans">
                  {companyName}
                </h1>

                {/* Layer 2: White reveal sweep text */}
                <h1 
                  className="absolute inset-0 text-5xl font-black tracking-[0.25em] text-white uppercase font-sans select-none pointer-events-none filter drop-shadow-[0_0_15px_rgba(255,255,255,0.8)]"
                  style={{
                    maskImage: 'linear-gradient(to right, white 40%, transparent 60%)',
                    WebkitMaskImage: 'linear-gradient(to right, white 40%, transparent 60%)',
                    maskSize: '200% 100%',
                    WebkitMaskSize: '200% 100%',
                    animation: 'revealLogo 3s cubic-bezier(0.4, 0, 0.2, 1) forwards'
                  }}
                >
                  {companyName}
                </h1>

                {/* Layer 3: Sweeping shine on text */}
                <h1 
                  className="absolute inset-0 text-5xl font-black tracking-[0.25em] text-transparent uppercase font-sans select-none pointer-events-none"
                  style={{
                    backgroundImage: 'linear-gradient(to right, transparent 30%, white 50%, transparent 70%)',
                    backgroundSize: '200% 100%',
                    WebkitBackgroundClip: 'text',
                    backgroundClip: 'text',
                    animation: 'sweepShine 2.5s cubic-bezier(0.4, 0, 0.2, 1) infinite'
                  }}
                >
                  {companyName}
                </h1>
                

              </div>
            )}
          </div>
          
          {/* Glowing loader bar */}
          <div className="h-1 w-28 bg-zinc-900 mt-10 rounded-full overflow-hidden border border-white/5 relative">
            <div className="h-full bg-gradient-to-r from-rose-500 to-rose-600 rounded-full animate-[slide_1.5s_infinite_ease-in-out] shadow-[0_0_10px_var(--brand-accent)]" />
          </div>
          <p className="text-[10px] tracking-[0.3em] text-zinc-500 uppercase mt-4 font-semibold animate-pulse">Initializing CRM Portal...</p>
        </div>

        <style>{`
          @keyframes slide {
            0% { transform: translateX(-100%); }
            50% { transform: translateX(100%); }
            100% { transform: translateX(-100%); }
          }
          @keyframes fadeIn {
            0% { opacity: 0; transform: scale(0.95); filter: blur(5px); }
            100% { opacity: 1; transform: scale(1); filter: blur(0); }
          }
          @keyframes revealLogo {
            0% {
              mask-position: 100% 0;
              -webkit-mask-position: 100% 0;
            }
            60% {
              mask-position: 0% 0;
              -webkit-mask-position: 0% 0;
            }
            100% {
              mask-position: 0% 0;
              -webkit-mask-position: 0% 0;
            }
          }
          @keyframes sweepShine {
            0% {
              background-position: 200% 0;
            }
            70% {
              background-position: -200% 0;
            }
            100% {
              background-position: -200% 0;
            }
          }
          @keyframes resolveColor {
            0% {
              opacity: 0;
              filter: drop-shadow(0 0 0px rgba(255,255,255,0));
            }
            40% {
              opacity: 0;
              filter: drop-shadow(0 0 0px rgba(255,255,255,0));
            }
            80% {
              opacity: 1;
              filter: drop-shadow(0 0 15px rgba(255,255,255,0.4));
            }
            100% {
              opacity: 1;
              filter: drop-shadow(0 0 10px rgba(255,255,255,0.2));
            }
          }
        `}</style>
      </div>
    );
  }

  if (!currentUser) {
    // Inzan Athletics does not need a storefront now: direct all visitors straight to Login!
    if (isInzan) {
      return (
        <React.Suspense fallback={<PortalLoadingFallback />}>
          <Login />
        </React.Suspense>
      );
    }
    const isExplicitLogin = showPortalOverride === 'crm' || window.location.pathname === '/login';
    if (isStrike) {
      if (showPortalOverride === 'store' || showPortalOverride === 'member') {
        return (
          <React.Suspense fallback={<PortalLoadingFallback />}>
            <GuestPortal
              onSwitchToCRM={() => setShowPortalOverride('crm')}
              onLogoClick={() => {
                if (!detectNativeApp() && !detectStandalonePwa()) {
                  setShowPortalOverride(null);
                }
              }}
            />
          </React.Suspense>
        );
      }
      const showStrikeLanding =
        !isExplicitLogin &&
        shouldShowStrikeLandingPage({
          isStrike: true,
          isNativeApp: detectNativeApp(),
          isStandalonePwa: detectStandalonePwa(),
          isAuthenticated: false,
          search: window.location.search,
          pathname: window.location.pathname,
        });
      if (showStrikeLanding) {
        return (
          <React.Suspense fallback={<PortalLoadingFallback />}>
            <StrikeLandingPage
              onMemberLogin={() => setShowPortalOverride('crm')}
              onStaffLogin={() => setShowPortalOverride('crm')}
            />
          </React.Suspense>
        );
      }
      return (
        <React.Suspense fallback={<PortalLoadingFallback />}>
          <Login onSwitchToMemberStore={() => setShowPortalOverride('store')} />
        </React.Suspense>
      );
    }
    if (!isExplicitLogin || showPortalOverride === 'store' || showPortalOverride === 'member') {
      return (
        <React.Suspense fallback={<PortalLoadingFallback />}>
        <GuestPortal 
          onSwitchToCRM={() => setShowPortalOverride('crm')} 
        />
      </React.Suspense>
      );
    }
    return (
      <React.Suspense fallback={<PortalLoadingFallback />}>
        <Login onSwitchToMemberStore={() => setShowPortalOverride('store')} />
      </React.Suspense>
    );
  }

  // Block the app until user sets a real password
  if (currentUser.mustChangePassword) {
    return (
      <React.Suspense fallback={<PortalLoadingFallback />}>
        <ForcePasswordChangeDialog />
      </React.Suspense>
    );
  }

  // Kitchen Role ONLY sees the Earth's Kitchen Kiosk view (Member ID, Photo, Name, Phone, Items)
  if (isKitchenUser(currentUser)) {
    return (
      <React.Suspense fallback={<PortalLoadingFallback />}>
        <KitchenKioskView onLogout={logout} />
      </React.Suspense>
    );
  }

  if (currentUser.role === 'instructor') {
    return (
      <React.Suspense fallback={<PortalLoadingFallback />}>
        <InstructorPortal standalone />
      </React.Suspense>
    );
  }

  if (currentUser.role === 'coach' || currentUser.role === 'fitness_manager' || currentUser.role === 'studio_manager' || currentUser.isFitnessManager) {
    if (isStrike) {
      return (
        <React.Suspense fallback={<PortalLoadingFallback />}>
        <MemberPortal 
          onSwitchToStore={(packageId?: string) => {
            if (packageId) setStoreInitialPackageId(packageId);
            setClientViewMode('store');
          }} 
        />
      </React.Suspense>
      );
    }
    // If Nutritionist or SGF Academy Owner is given role 'coach' in Firestore, let Nutritionist / SGF Owner access CRM or CoachPortal appropriately
    if (!isNutritionistUser(currentUser) && !isSgfAcademyOwnerUser(currentUser)) {
      return <React.Suspense fallback={<PortalLoadingFallback />}>
        <CoachPortal />
      </React.Suspense>;
    }
  }

  if (currentUser.role === 'client') {
    if (clientViewMode === 'store' && !isInzan) {
      return (
        <React.Suspense fallback={<PortalLoadingFallback />}>
        <GuestPortal 
          initialPackageId={storeInitialPackageId}
          onSwitchToCRM={(tab?: any) => {
            if (tab) setMemberPortalInitialTab(tab);
            setStoreInitialPackageId(null);
            setClientViewMode('portal');
          }} 
        />
      </React.Suspense>
      );
    }
    return (
      <React.Suspense fallback={<PortalLoadingFallback />}>
        <MemberPortal 
        initialTab={memberPortalInitialTab}
        onSwitchToStore={isInzan ? undefined : (packageId?: string) => {
          if (packageId) setStoreInitialPackageId(packageId);
          setMemberPortalInitialTab('home');
          setClientViewMode('store');
        }} 
      />
      </React.Suspense>
    );
  }

  const isPlatformAdmin = PLATFORM_ADMIN_EMAILS.includes(currentUser?.email?.toLowerCase());

  const navItems = [
    { id: 'dashboard', label: t('nav.dashboard'), icon: LayoutDashboard, show: can('dashboard.view') },
    { id: 'notifications', label: t('nav.notifications') === 'nav.notifications' ? 'Notifications' : t('nav.notifications'), icon: Bell, show: !isSgfOwnerScoped },
    {
      id: 'leads',
      label: isInzan ? 'Sales' : t('nav.leads'),
      icon: UserPlus,
      show: (features.leads !== false) && canAny(['leads.view_all', 'leads.view_assigned_only', 'leads.create'])
    },
    { id: 'clients', label: isInzan ? 'Members' : t('nav.clients'), icon: Users, show: can('members.view') },
    { id: 'guests-hub', label: 'Guests & Referrals', icon: UserPlus, show: canAccessGuestsHub },
    { id: 'loyalty', label: 'Loyalty', icon: Award, show: isInzan && !isSgfOwnerScoped },
    { id: 'calendar', label: isInzan ? 'Schedules' : t('nav.calendar'), icon: CalendarIcon, show: canAny(['classes.view', 'coaches.schedule_pt']) },
    {
      id: 'bookings',
      label: 'Bookings',
      icon: ShoppingCart,
      show: (features.bookings !== false) && canAny(['classes.book_member', 'coaches.schedule_pt'])
    },
    {
      id: 'packages',
      label: isInzan ? 'Packages' : (t('nav.packages') === 'nav.packages' ? 'Packages' : t('nav.packages')),
      icon: Package,
      show: (effectiveRole === 'manager' || effectiveRole === 'admin' || effectiveRole === 'super_admin' || effectiveRole === 'crm_admin' || canAccessSettings || isSalesManagerUser(currentUser) || isGeneralManagerOrCEO(currentUser) || canAny(['packages.view', 'packages.create', 'packages.edit']))
    },
    {
      id: 'requests',
      label: 'Requests',
      icon: ClipboardList,
      show: (features.requests !== false) && (effectiveRole === 'manager' || effectiveRole === 'admin' || effectiveRole === 'super_admin' || effectiveRole === 'crm_admin' || isGeneralManagerOrCEO(currentUser) || isSalesManagerUser(currentUser))
    },
    {
      id: 'pending-approvals',
      label: 'Pending Approvals',
      icon: Clock,
      show: (features.pendingApprovals !== false) && (effectiveRole === 'manager' || effectiveRole === 'admin' || effectiveRole === 'super_admin' || effectiveRole === 'crm_admin' || isGeneralManagerOrCEO(currentUser) || isSalesManagerUser(currentUser) || isFitnessManagerUser(currentUser) || canAny(['payments.refund', 'finance.manage_vat_credit_notes']))
    },
    {
      id: 'class-manager',
      label: 'Class Manager',
      icon: Target,
      show: !isSgfOwnerScoped && (features.classBookingSystem === true || isSgfAcademyOwnerUser(currentUser)) && (can('classes.manage_schedule') || isSgfAcademyOwnerUser(currentUser))
    },
    {
      id: 'nutrition',
      label: 'Nutrition',
      icon: Activity,
      show: (features.nutrition !== undefined ? features.nutrition === true : isInzan) && (effectiveRole === 'manager' || effectiveRole === 'admin' || effectiveRole === 'super_admin' || effectiveRole === 'crm_admin' || effectiveRole === 'coach' || isNutritionistUser(currentUser) || isFitnessManagerUser(currentUser) || isGeneralManagerOrCEO(currentUser))
    },
    {
      id: 'workout-library',
      label: 'Workout Library',
      icon: Dumbbell,
      show: (features.workoutLibrary !== false) && (isManagerOrSama || effectiveRole === 'coach' || can('operations.workout_library') || (!currentUser?.permissionTemplateId && !isInzan))
    },
    { id: 'tasks', label: t('nav.tasks'), icon: CheckSquare, show: (features.tasks !== false) && canAny(['tasks.view', 'tasks.manage_templates', 'tasks.assign']) },
    {
      id: 'payments',
      label: isInzan ? 'Payments' : t('nav.payments'),
      icon: CreditCard,
      show: !isSgfOwnerScoped && (features.payments !== false) && can('payments.view')
    },
    {
      id: 'accounting',
      label: 'Accounting',
      icon: Calculator,
      show: accountingHubEnabled && !isSgfOwnerScoped && (isManagerOrSama || canAny([
        'finance.view_hub',
        'finance.view_pnl',
        'finance.manage_expenses',
        'finance.bank_reconciliation',
        'finance.view_deferred_revenue',
        'finance.manage_vat_credit_notes',
        'finance.view_payroll',
        'finance.manage_ar_bnpl',
        'finance.export_journals',
        'finance.lock_period',
        'payments.reconcile',
      ]))
    },
    {
      id: 'debtors',
      label: 'Debtors & AR',
      icon: Receipt,
      show: debtorsSidebarTabEnabled && !isSgfOwnerScoped && (features.debtors === true) && (isManagerOrSama || canAny(['payments.view_debtors', 'finance.manage_ar_bnpl']))
    },
    { id: 'attendance', label: isInzan ? 'Check-in' : t('nav.attendance'), icon: Scan, show: (features.attendance !== false) && can('attendance.view') },
    {
      id: 'reports',
      label: t('nav.reports'),
      icon: BarChart3,
      show: !isSgfOwnerScoped && (features.reports !== false) && (can('reports.view_basic') || can('reports.view_advanced') || isManagerOrSama)
    },
    {
      id: 'sgf-academy',
      label: 'SGF Academy',
      icon: Award,
      show: isInzan && (isSgfOwnerScoped || isManagerOrSama || isGeneralManagerOrCEO(currentUser) || isDevArchitect)
    },
    {
      id: 'audit',
      label: t('nav.audit'),
      icon: History,
      show: can('reports.view_audit_logs')
    },
    {
      id: 'settings',
      label: t('nav.settings'),
      icon: SettingsIcon,
      show: can('settings.access')
    },
    {
      id: 'qrcode',
      label: t('nav.qrcode'),
      icon: Smartphone,
      show: (features.appQrGenerator !== false) && can('settings.access') && !/mitrixogymcrmCRM-Mobile/i.test(navigator.userAgent)
    },
    {
      id: 'quotes',
      label: t('nav.quotes'),
      icon: FileText,
      show: (features.quotes !== false) && canUseQuoteGenerator
    },
    {
      id: 'corporate-accounts',
      label: 'Corporate Deals',
      icon: Building2,
      show: corporateDealsEnabled && (isManagerOrSama || isSalesManagerUser(currentUser) || canAny(['packages.edit', 'packages.delete']))
    },
    {
      id: 'lockers',
      label: 'Smart Lockers',
      icon: Lock,
      show: isInzan && (features.operations !== false) && (isManagerOrSama || can('operations.lockers') || !currentUser?.permissionTemplateId)
    },
    {
      id: 'operations',
      label: t('nav.operations'),
      icon: Coffee,
      show: (features.operations !== false) && (features.juiceBar !== false || features.locker !== false || features.inzanSmartLockers === true || features.guestInvites !== false) && (isManagerOrSama || canAny(['operations.pos_juice_bar', 'operations.manage_inventory', 'operations.lockers', 'operations.guest_invites', 'operations.petty_cash', 'operations.shift_handover']))
    },
    {
      id: 'management-hub',
      label: 'Management Hub',
      icon: Briefcase,
      show: isInzan && canAccessManagementHub
    },
    {
      id: 'subdomains',
      label: 'Subdomains & Guides',
      icon: Globe,
      show: isInzan && (canAccessSettings || canAccessManagementHub || isManagerOrSama || isDevArchitect)
    },
    {
      id: 'live-telemetry',
      label: 'Live Telemetry',
      icon: Activity,
      show: liveTelemetryEnabled && (isInzan || isStrike) && canAccessLiveTelemetry(currentUser?.email, isStrike ? 'strike' : 'inzan'),
    },
    {
      id: 'admin-hub',
      label: isInzan ? 'Feature Admin Hub' : t('nav.admin-hub'),
      icon: ShieldAlert,
      show: isInzan ? isDevArchitect : isManagerOrSama
    },
    {
      id: 'inzan-ops',
      label: (effectiveRole === 'super_admin' || effectiveRole === 'admin' || effectiveRole === 'manager' || effectiveRole === 'crm_admin' || isGeneralManagerOrCEO(currentUser))
        ? 'Management OS'
        : 'Club Manuals',
      icon: ClipboardList,
      show: isInzan && effectiveRole !== 'client' && (isManagerOrSama || isGeneralManagerOrCEO(currentUser) || can('operations.club_manuals') || !currentUser?.permissionTemplateId)
    },
    // --- Premium Modules (gated by feature flags) ---
    {
      id: 'call-center',
      label: 'Call Center',
      icon: Phone,
      show: !isInzan && features.callCenter === true && can('operations.call_center')
    },
    {
      id: 'lost-and-found',
      label: 'Lost & Found',
      icon: Search,
      show: features.lostAndFound === true && can('operations.lost_found')
    },
    {
      id: 'complaints',
      label: 'Complaints',
      icon: MessageSquare,
      show: features.complaints === true && can('operations.complaints')
    }
  ];

  const visibleNavItems = navItems.filter(item => item.show);
  const canToggleAdvanced = !simpleModeSwitcherEnabled || isDedicatedSalesMode || isSgfOwnerScoped
    ? false
    : isInzan
    ? canUserAccessAdvancedMode(currentUser)
    : (['super_admin', 'crm_admin', 'admin', 'manager'].includes(currentUser.role) || canUserAccessAdvancedMode(currentUser));
  const SALES_SIDEBAR_ICON_MAP: Record<SalesSidebarNavItem['iconKey'], React.ComponentType<{ className?: string }>> = {
    sun: Sun,
    kanban: Columns3,
    members: Users,
    toolkit: Tag,
    target: Trophy,
    guests: UserPlus,
    bell: Bell,
    corporate: Building2,
    templates: ClipboardList,
    blacklist: Ban,
  };
  const SALES_SIDEBAR_GROUPS = buildSalesSidebarGroups(isSalesManagerScope).map((group) => ({
    ...group,
    items: group.items.map((item) => ({
      ...item,
      icon: SALES_SIDEBAR_ICON_MAP[item.iconKey],
    })),
  }));
  const uiMode: UiDisplayMode = !simpleModeSwitcherEnabled
    ? 'advanced'
    : isInzan
    ? resolveEffectiveUiMode(currentUser, null)
    : (canToggleAdvanced
        ? (localUiMode === 'simple' || localUiMode === 'advanced'
            ? localUiMode
            : (currentUser?.preferredUiMode === 'simple' ? 'simple' : 'advanced'))
        : 'simple');
  const isSimpleUi = uiMode === 'simple';

  const handleToggleUiMode = (nextMode: UiDisplayMode) => {
    if (!canToggleAdvanced && nextMode === 'advanced') return;
    setLocalUiMode(nextMode);
    if (currentUser?.id) {
      try {
        localStorage.setItem(`inzan_ui_mode_${currentUser.id}`, nextMode);
      } catch {}
    }
  };

  // Calculator-simple primary hubs + expandable sub-tools for Simple Mode
  const SIMPLE_HUB_GROUPS = [
    { id: 'dashboard', label: isInzan ? 'Home & Master' : 'Front Desk', icon: LayoutDashboard, tabs: liveTelemetryEnabled && (isInzan || isStrike) && canAccessLiveTelemetry(currentUser?.email, isStrike ? 'strike' : 'inzan') ? ['dashboard', 'notifications', 'live-telemetry'] : ['dashboard', 'notifications'] },
    { id: 'attendance', label: 'Check-In', icon: Scan, tabs: ['attendance'] },
    { id: 'lockers', label: 'Smart Lockers', icon: Lock, tabs: ['lockers'] },
    { id: 'clients', label: 'Members & Sales', icon: Users, tabs: ['leads', 'clients', 'payments', 'packages', 'corporate-accounts', 'quotes'] },
    { id: 'accounting', label: 'Finance & Accounting', icon: Calculator, tabs: ['accounting', 'debtors', 'reports', 'audit'] },
    { id: 'guests-hub', label: 'Guests & Referrals', icon: UserPlus, tabs: ['guests-hub'] },
    { id: 'calendar', label: isInzan ? 'Schedules' : 'Classes & PT', icon: CalendarIcon, tabs: ['calendar', 'bookings', 'class-manager', 'nutrition', 'workout-library'] },
    { id: 'loyalty', label: 'INZAN Loyalty', icon: Award, tabs: ['loyalty'] },
    { id: 'tasks', label: 'Ops & Approvals', icon: ClipboardList, tabs: isInzan ? ['tasks', 'operations', 'requests', 'pending-approvals', 'complaints', 'lost-and-found', 'inzan-ops', 'management-hub', 'subdomains'] : ['tasks', 'operations', 'requests', 'pending-approvals', 'complaints', 'lost-and-found', 'call-center', 'inzan-ops', 'management-hub', 'subdomains'] },
  ];
  const visibleTabSet = new Set(visibleNavItems.map((i) => i.id));
  const simplePrimaryHubs = SIMPLE_HUB_GROUPS.map((g) => {
    const allowedTabs = g.tabs.filter((tid) => visibleTabSet.has(tid));
    return { ...g, allowedTabs };
  }).filter((g) => g.allowedTabs.length > 0);
  const simplePrimaryTabSet = new Set(simplePrimaryHubs.flatMap((h) => h.allowedTabs));
  const simpleExtraItems = visibleNavItems.filter((i) => !simplePrimaryTabSet.has(i.id));
  const activeSimpleHub = simplePrimaryHubs.find((h) => h.allowedTabs.includes(activeTab));

  const NAV_SECTIONS = [
    { id: 'OPERATIONS', label: 'Operations' },
    { id: 'PEOPLE', label: 'People' },
    { id: 'FINANCE', label: 'Finance' },
    { id: 'MANAGEMENT', label: 'Management' },
  ];

  const getNavSection = (id: string): string => {
    if (['dashboard', 'notifications', 'attendance', 'lockers', 'calendar', 'class-manager', 'workout-library', 'operations', 'call-center', 'lost-and-found', 'complaints'].includes(id)) {
      return 'OPERATIONS';
    }
    if (['clients', 'guests-hub', 'leads', 'nutrition', 'tasks'].includes(id)) {
      return 'PEOPLE';
    }
    if (['payments', 'accounting', 'debtors', 'bookings', 'quotes', 'corporate-accounts', 'reports', 'advanced-reports'].includes(id)) {
      return 'FINANCE';
    }
    return 'MANAGEMENT';
  };

  const pinnedBottomNavIds = isInzan
    ? ['dashboard', 'attendance', 'lockers', 'clients']
    : ['dashboard', 'attendance', 'clients', 'payments'];
  const mobilePinnedNavItems = pinnedBottomNavIds
    .map((id) => visibleNavItems.find((item) => item.id === id))
    .filter((item): item is (typeof visibleNavItems)[number] => Boolean(item));
  const pinnedNavIdSet = new Set(mobilePinnedNavItems.map((i) => i.id));
  const hasDrawerAlerts = visibleNavItems.some(
    (item) => !pinnedNavIdSet.has(item.id) && (notificationTabCounts[item.id] || 0) > 0
  );

  return (
    <div className="min-h-[100dvh] bg-background text-foreground flex font-sans overflow-x-hidden">
      {/* Floating Exit Preview Banner — ALWAYS visible when preview is active */}
      {previewRole && (
        <div className="fixed bottom-[calc(4.25rem+env(safe-area-inset-bottom,0px))] md:bottom-4 left-1/2 -translate-x-1/2 z-[9999] animate-in slide-in-from-bottom-4 duration-300 max-w-[calc(100vw-1.5rem)]">
          <button
            onClick={() => setPreviewRole(null)}
            className="flex items-center gap-2 px-4 py-2.5 bg-amber-500 hover:bg-amber-600 text-black font-bold text-sm rounded-full shadow-lg shadow-amber-500/30 transition-colors"
          >
            <Eye className="h-4 w-4" />
            Previewing: {previewRole.replace('_', ' ').toUpperCase()}
            <span className="mx-1">·</span>
            <X className="h-4 w-4" />
            Exit Preview
          </button>
        </div>
      )}
      <div className="flex-1 flex w-full">
        {/* Desktop Collapsible Sidebar */}
        <aside className={`hidden md:flex flex-col bg-card border-e border-border h-[100dvh] sticky top-0 z-40 sidebar-transition flex-shrink-0 ${isSidebarCollapsed ? 'w-16' : 'w-64'}`}>
          <div className="p-4 flex items-center justify-center border-b h-16 relative overflow-hidden flex-shrink-0">
            {/* Logo/Branding with transition */}
            <a
              href={dashboardHref}
              title="Dashboard (Ctrl+Click to open in new tab)"
              className={`flex items-center space-x-2 transition-all duration-300 absolute start-4 top-4 cursor-pointer hover:opacity-85 transition-opacity no-underline ${
                isSidebarCollapsed ? 'opacity-0 ltr:-translate-x-4 rtl:translate-x-4 pointer-events-none' : 'opacity-100 translate-x-0'
              }`}
              onClick={(e) => handleSpaAnchorClick(e, () => navigateToTab(brandHomeTab))}
            >
              {isInzan ? (
                <InzanLogo variant="primary" tone={theme === 'dark' ? 'white' : 'black'} className="h-5 w-auto max-w-[170px]" />
              ) : branding.logoUrl && !logoLoadFailed ? (
                <img 
                  src={branding.logoUrl} 
                  alt={branding.companyName} 
                  className={`h-8 w-auto object-contain ${branding.logoUrl.includes('_white') ? '' : 'dark:brightness-0 dark:invert'}`}
                  referrerPolicy="no-referrer"
                  onError={() => setLogoLoadFailed(true)}
                />
              ) : (
                <h1 className="text-lg font-logo tracking-[0.1em] uppercase text-primary font-bold truncate max-w-[150px]">
                  {branding.companyName}
                </h1>
              )}
            </a>
            
            {/* Collapsed Logo */}
            {(isInzan || (branding.logoUrl && !logoLoadFailed)) && (
              <a
                href={dashboardHref}
                title="Dashboard (Ctrl+Click to open in new tab)"
                className={`transition-all duration-300 absolute left-1/2 -translate-x-1/2 top-4 cursor-pointer hover:opacity-85 transition-opacity no-underline ${
                  isSidebarCollapsed ? 'opacity-100 scale-100' : 'opacity-0 scale-75 pointer-events-none'
                }`}
                onClick={(e) => handleSpaAnchorClick(e, () => navigateToTab(brandHomeTab))}
              >
                {isInzan ? (
                  <InzanLogo variant="emblem" tone={theme === 'dark' ? 'white' : 'black'} className="h-7 w-8" />
                ) : (
                  <img 
                    src={branding.logoUrl} 
                    alt="Logo" 
                    className={`h-8 w-8 object-contain ${branding.logoUrl.includes('_white') ? '' : 'dark:brightness-0 dark:invert'}`}
                    referrerPolicy="no-referrer"
                    onError={() => setLogoLoadFailed(true)}
                  />
                )}
              </a>
            )}
          </div>

          <nav data-tour="sidebar-nav" className="flex-1 overflow-y-auto p-3 space-y-4 no-scrollbar">
            {isSgfOwnerScoped ? (
              <div className="space-y-1.5">
                {!isSidebarCollapsed && (
                  <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground/70 px-3 pt-1 pb-0.5">
                    SGF Academy
                  </div>
                )}
                <a
                  href={buildTabHref('sgf-academy')}
                  onClick={(e) => handleSpaAnchorClick(e, () => navigateToTab('sgf-academy'))}
                  title={isSidebarCollapsed ? 'SGF Academy (Ctrl+Click for new tab)' : 'Ctrl+Click to open in new tab'}
                  className={`flex items-center rounded-xl transition-colors duration-100 text-left w-full h-11 px-3 border active:scale-[0.98] no-underline ${
                    activeTab === 'sgf-academy'
                      ? 'bg-primary text-primary-foreground font-semibold shadow-sm border-transparent'
                      : 'bg-transparent border-transparent text-muted-foreground hover:bg-muted/65 hover:text-foreground'
                  } ${isSidebarCollapsed ? 'justify-center' : ''}`}
                >
                  <Award className="h-5 w-5 flex-shrink-0" />
                  <span
                    className={`text-sm font-semibold transition-all duration-300 overflow-hidden whitespace-nowrap ${
                      isSidebarCollapsed ? 'opacity-0 max-w-0 ms-0 pointer-events-none' : 'opacity-100 max-w-[160px] ms-3'
                    }`}
                  >
                    SGF Academy
                  </span>
                </a>
              </div>
            ) : isDedicatedSalesMode ? (
              <div className="space-y-4">
                {SALES_SIDEBAR_GROUPS.map((group, groupIdx) => (
                  <div key={group.id} className="space-y-1">
                    {!isSidebarCollapsed ? (
                      <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground/70 px-3 pt-1 pb-0.5">
                        {group.label}
                      </div>
                    ) : (
                      groupIdx > 0 && <div className="my-1.5 border-t border-border/40" />
                    )}
                    {group.items.map((item) => {
                      const Icon = item.icon;
                      const isActive =
                        item.kind === 'sales'
                          ? activeTab === 'leads' &&
                            (item.matchSections ? item.matchSections.includes(salesHubSection) : salesHubSection === item.section)
                          : activeTab === item.tab;
                      const badgeCount = item.kind === 'tab' && item.tab ? notificationTabCounts[item.tab] || 0 : 0;
                      const itemHref =
                        item.kind === 'sales' && item.section
                          ? buildTabHref('leads', { salesSection: item.section })
                          : buildTabHref(item.tab || 'dashboard');
                      return (
                        <a
                          key={item.id}
                          href={itemHref}
                          data-tour={item.kind === 'sales' && item.section ? `sales-${item.section}` : undefined}
                          onClick={(e) => handleSpaAnchorClick(e, () => {
                            if (item.kind === 'sales' && item.section) {
                              preloadTab('leads');
                              openSalesHubSection(item.section);
                            } else if (item.tab) {
                              navigateToTab(item.tab);
                            }
                          })}
                          title={isSidebarCollapsed ? `${item.label} (Ctrl+Click for new tab)` : 'Ctrl+Click to open in new tab'}
                          className={`flex items-center rounded-xl transition-colors duration-100 text-left w-full h-9 px-3 relative overflow-hidden border active:scale-[0.98] no-underline ${
                            isActive
                              ? 'bg-primary text-primary-foreground font-semibold shadow-sm border-transparent'
                              : 'bg-transparent border-transparent text-muted-foreground hover:bg-muted/65 hover:text-foreground dark:text-zinc-300 dark:hover:bg-zinc-800/70'
                          } ${isSidebarCollapsed ? 'justify-center' : ''}`}
                        >
                          <Icon className="relative z-10 h-4 w-4 flex-shrink-0" />
                          {badgeCount > 0 && (
                            <span className="absolute z-10 right-2 top-1.5 h-4 min-w-4 px-1 flex items-center justify-center rounded-full bg-destructive text-[9px] font-bold text-destructive-foreground">
                              {badgeCount > 9 ? '9+' : badgeCount}
                            </span>
                          )}
                          <span
                            className={`relative z-10 text-xs sm:text-[13px] font-semibold transition-all duration-300 overflow-hidden whitespace-nowrap ${
                              isSidebarCollapsed ? 'opacity-0 max-w-0 ms-0 pointer-events-none' : 'opacity-100 max-w-[175px] ms-2.5'
                            }`}
                          >
                            {item.label}
                          </span>
                        </a>
                      );
                    })}
                  </div>
                ))}
              </div>
            ) : isSimpleUi ? (
              <div className="space-y-1.5">
                {!isSidebarCollapsed && (
                  <div className={`text-[10px] font-bold uppercase tracking-wider px-3 pt-1 pb-1 ${isInzan ? 'text-muted-foreground' : 'text-emerald-600 dark:text-emerald-400'}`}>
                    {isInzan ? '[ NAVIGATION · SIMPLE ]' : 'Simple Mode Hubs'}
                  </div>
                )}
                {(() => {
                  const CORE_SIMPLE_HUB_IDS = new Set(['dashboard', 'clients', 'attendance']);
                  const simpleCoreHubs = simplePrimaryHubs.filter((h) => CORE_SIMPLE_HUB_IDS.has(h.id));
                  const simpleOtherHubs = simplePrimaryHubs.filter((h) => !CORE_SIMPLE_HUB_IDS.has(h.id));
                  const activeInOther =
                    simpleOtherHubs.some((h) => h.allowedTabs.includes(activeTab)) ||
                    simpleExtraItems.some((item) => item.id === activeTab);
                  const otherToolsOpen = showOtherGymTools || activeInOther;
                  const otherToolsCount = simpleOtherHubs.length + simpleExtraItems.length;

                  const renderSimpleHub = (hub: (typeof simplePrimaryHubs)[number]) => {
                    const Icon = hub.icon;
                    const targetTab = hub.allowedTabs.includes(activeTab) ? activeTab : hub.allowedTabs[0];
                    const isActive = hub.allowedTabs.includes(activeTab);
                    const badgeCount = hub.allowedTabs.reduce((s, tid) => s + (notificationTabCounts[tid] || 0), 0);
                    const childItems = !isSidebarCollapsed && isActive && hub.allowedTabs.length > 1
                      ? hub.allowedTabs
                          .map((tid) => visibleNavItems.find((vi) => vi.id === tid))
                          .filter((vi): vi is (typeof visibleNavItems)[number] => Boolean(vi))
                      : [];
                    return (
                      <div key={hub.id} className="space-y-1">
                        <a
                          href={buildTabHref(targetTab || 'dashboard')}
                          data-tour={`simple-hub-${hub.id}`}
                          onClick={(e) => handleSpaAnchorClick(e, () => targetTab && navigateToTab(targetTab))}
                          onMouseEnter={() => preloadTabList([targetTab, ...hub.allowedTabs.slice(0, 2)])}
                          onFocus={() => preloadTabList([targetTab, ...hub.allowedTabs.slice(0, 2)])}
                          onPointerDown={() => preloadTab(targetTab)}
                          className={`flex items-center rounded-xl transition-colors duration-100 text-left w-full h-11 px-3 relative overflow-hidden border active:scale-[0.98] no-underline ${
                            isActive
                              ? 'bg-primary text-primary-foreground font-semibold shadow-sm border-transparent'
                              : 'bg-transparent border-transparent text-muted-foreground hover:bg-muted/65 hover:text-foreground dark:text-zinc-300 dark:hover:bg-zinc-800/70'
                          } ${isSidebarCollapsed ? 'justify-center' : ''}`}
                          title={isSidebarCollapsed ? `${hub.label} (Ctrl+Click for new tab)` : 'Ctrl+Click to open in new tab'}
                        >
                          <Icon className="relative z-10 h-5 w-5 flex-shrink-0" />
                          {badgeCount > 0 && (
                            <span className="absolute z-10 right-2 top-2.5 h-4 min-w-4 px-1 flex items-center justify-center rounded-full bg-destructive text-[9px] font-bold text-destructive-foreground">
                              {badgeCount > 9 ? '9+' : badgeCount}
                            </span>
                          )}
                          <span className={`relative z-10 text-sm font-semibold transition-all duration-300 overflow-hidden whitespace-nowrap ${
                            isSidebarCollapsed ? 'opacity-0 max-w-0 ms-0 pointer-events-none' : 'opacity-100 max-w-[160px] ms-3'
                          }`}>
                            {hub.label}
                          </span>
                        </a>
                        {childItems.length > 0 && (
                          <div className="ps-4 ms-4 border-s border-border/60 space-y-0.5 py-0.5">
                            {childItems.map((sub) => {
                              const SubIcon = sub.icon;
                              const subActive = activeTab === sub.id;
                              const subCount = notificationTabCounts[sub.id] || 0;
                              return (
                                <React.Fragment key={sub.id}>
                                <a
                                  href={buildTabHref(sub.id)}
                                  onClick={(e) => handleSpaAnchorClick(e, () => navigateToTab(sub.id))}
                                  onMouseEnter={() => preloadTab(sub.id)}
                                  onFocus={() => preloadTab(sub.id)}
                                  onPointerDown={() => preloadTab(sub.id)}
                                  title="Ctrl+Click to open in new tab"
                                  className={`flex items-center gap-2 rounded-lg text-left w-full h-8 px-2.5 text-xs transition-colors no-underline ${
                                    subActive
                                      ? 'bg-muted font-bold text-foreground'
                                      : 'text-muted-foreground hover:text-foreground hover:bg-muted/40'
                                  }`}
                                >
                                  <SubIcon className="h-3.5 w-3.5 shrink-0" />
                                  <span className="truncate flex-1">{sub.label}</span>
                                  {subCount > 0 && (
                                    <span className="h-3.5 min-w-3.5 px-1 rounded-full bg-destructive text-[9px] font-bold text-destructive-foreground flex items-center justify-center">
                                      {subCount > 9 ? '9+' : subCount}
                                    </span>
                                  )}
                                </a>
                                {isInzan && sub.id === 'leads' && isSalesSidebarExpanded && !isSidebarCollapsed && (
                                  <div className="ps-4 ms-2.5 border-s border-border/50 space-y-0.5 py-0.5">
                                    {([
                                      { section: 'queue', label: 'Call Queue' },
                                      { section: 'calls', label: 'Call Center' },
                                      { section: 'kanban', label: 'Leads Board' },
                                      { section: 'tasks', label: 'Follow-Up Tasks' },
                                      { section: 'rates', label: 'Prices & Quotes' },
                                      { section: 'analytics', label: 'Sales Analytics' },
                                    ] as const).map((sItem) => (
                                      <a
                                        key={sItem.section}
                                        href={buildTabHref('leads', { salesSection: sItem.section })}
                                        onClick={(e) => handleSpaAnchorClick(e, () => openSalesHubSection(sItem.section))}
                                        className={`flex items-center rounded-md h-7 px-2 text-[11px] font-semibold transition-colors no-underline ${
                                          activeTab === 'leads' && salesHubSection === sItem.section
                                            ? 'bg-foreground text-background'
                                            : 'text-muted-foreground hover:text-foreground hover:bg-muted/50'
                                        }`}
                                      >
                                        {sItem.label}
                                      </a>
                                    ))}
                                  </div>
                                )}
                                </React.Fragment>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  };

                  return (
                    <>
                      {simpleOtherToolsEnabled ? (
                        <>
                          {simpleCoreHubs.map(renderSimpleHub)}
                          {otherToolsCount > 0 && (
                        <div className="pt-2 mt-2 border-t border-border/50 space-y-1">
                          {!isSidebarCollapsed && (
                            <button
                              type="button"
                              data-tour="other-gym-tools"
                              onClick={() => setShowOtherGymTools((v) => !v)}
                              aria-expanded={otherToolsOpen}
                              className="w-full px-3 py-2.5 min-h-[40px] rounded-xl text-[11px] font-bold uppercase tracking-wider text-muted-foreground hover:text-foreground hover:bg-muted/40 flex items-center justify-between transition-colors cursor-pointer"
                            >
                              <span>Other Gym Tools ({otherToolsCount})</span>
                              <ChevronDown className={`h-3.5 w-3.5 transition-transform ${otherToolsOpen ? 'rotate-180' : ''}`} />
                            </button>
                          )}
                          {(otherToolsOpen || isSidebarCollapsed) && (
                            <div className="space-y-1">
                              {simpleOtherHubs.map(renderSimpleHub)}
                              {simpleExtraItems.map((item) => {
                                const Icon = item.icon;
                                const isActive = activeTab === item.id;
                                return (
                                  <a
                                    key={item.id}
                                    href={buildTabHref(item.id)}
                                    onClick={(e) => handleSpaAnchorClick(e, () => navigateToTab(item.id))}
                                    onMouseEnter={() => preloadTab(item.id)}
                                    onFocus={() => preloadTab(item.id)}
                                    onPointerDown={() => preloadTab(item.id)}
                                    title={isSidebarCollapsed ? `${item.label} (Ctrl+Click for new tab)` : 'Ctrl+Click to open in new tab'}
                                    className={`relative overflow-hidden flex items-center rounded-xl text-left w-full h-10 px-3 text-xs font-semibold transition-colors duration-100 active:scale-[0.98] no-underline ${
                                      isActive
                                        ? 'bg-primary text-primary-foreground shadow-sm'
                                        : 'text-muted-foreground hover:bg-muted/65 hover:text-foreground'
                                    } ${isSidebarCollapsed ? 'justify-center' : ''}`}
                                  >
                                    <Icon className={`relative z-10 h-4 w-4 shrink-0 ${isSidebarCollapsed ? '' : 'mr-2.5'}`} />
                                    {!isSidebarCollapsed && <span className="relative z-10 truncate">{item.label}</span>}
                                  </a>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      )}
                        </>
                      ) : (
                        <>
                          {simplePrimaryHubs.map(renderSimpleHub)}
                          {simpleExtraItems.map((item) => {
                            const Icon = item.icon;
                            const isActive = activeTab === item.id;
                            return (
                              <a
                                key={item.id}
                                href={buildTabHref(item.id)}
                                onClick={(e) => handleSpaAnchorClick(e, () => navigateToTab(item.id))}
                                onMouseEnter={() => preloadTab(item.id)}
                                onFocus={() => preloadTab(item.id)}
                                onPointerDown={() => preloadTab(item.id)}
                                title={isSidebarCollapsed ? `${item.label} (Ctrl+Click for new tab)` : 'Ctrl+Click to open in new tab'}
                                className={`relative overflow-hidden flex items-center rounded-xl text-left w-full h-10 px-3 text-xs font-semibold transition-colors duration-100 active:scale-[0.98] no-underline ${
                                  isActive
                                    ? 'bg-primary text-primary-foreground shadow-sm'
                                    : 'text-muted-foreground hover:bg-muted/65 hover:text-foreground'
                                } ${isSidebarCollapsed ? 'justify-center' : ''}`}
                              >
                                <Icon className={`relative z-10 h-4 w-4 shrink-0 ${isSidebarCollapsed ? '' : 'mr-2.5'}`} />
                                {!isSidebarCollapsed && <span className="relative z-10 truncate">{item.label}</span>}
                              </a>
                            );
                          })}
                        </>
                      )}
                    </>
                  );
                })()}
              </div>
            ) : (
              NAV_SECTIONS.map((sec, secIdx) => {
              const sectionItems = visibleNavItems.filter(item => getNavSection(item.id) === sec.id);
              if (sectionItems.length === 0) return null;
              return (
                <div key={sec.id} className="space-y-1">
                  {!isSidebarCollapsed ? (
                    <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground/70 px-3 pt-1 pb-0.5">
                      {sec.label}
                    </div>
                  ) : (
                    secIdx > 0 && <div className="my-1.5 border-t border-border/40" />
                  )}
                  {sectionItems.map(item => {
                    const Icon = item.icon;
                    const isActive = activeTab === item.id;
                    const notificationCount = notificationTabCounts[item.id] || 0;
                    const isExpandableSales = isInzan && item.id === 'leads' && !isSidebarCollapsed;
                    return (
                      <div key={item.id} className="space-y-0.5">
                        <div className="flex items-center gap-1">
                          <a
                            href={buildTabHref(item.id)}
                            onClick={(e) => handleSpaAnchorClick(e, () => navigateToTab(item.id))}
                            onMouseEnter={() => preloadTab(item.id)}
                            onFocus={() => preloadTab(item.id)}
                            onPointerDown={() => preloadTab(item.id)}
                            className={`flex items-center rounded-xl transition-colors duration-100 text-left flex-1 min-w-0 h-10 px-3 relative overflow-hidden border active:scale-[0.98] no-underline ${
                              isActive 
                                ? 'bg-primary text-primary-foreground font-semibold shadow-sm border-transparent' 
                                : 'bg-transparent border-transparent text-muted-foreground hover:bg-muted/65 hover:text-foreground dark:text-zinc-400 dark:hover:bg-zinc-800/70 dark:hover:text-white'
                            } ${isSidebarCollapsed ? 'justify-center' : ''}`}
                            title={isSidebarCollapsed ? `${item.label} (Ctrl+Click for new tab)` : 'Ctrl+Click to open in new tab'}
                          >
                            <Icon className="relative z-10 h-5 w-5 flex-shrink-0" />
                            {notificationCount > 0 && (
                              <span className={`absolute z-10 flex items-center justify-center rounded-full bg-destructive text-[9px] font-bold text-destructive-foreground ring-2 ring-card ${
                                isSidebarCollapsed
                                  ? 'right-2 top-1.5 h-3.5 min-w-3.5 px-0.5'
                                  : 'right-2 top-2 h-4 min-w-4 px-1'
                              }`}>
                                {notificationCount > 9 ? '9+' : notificationCount}
                              </span>
                            )}
                            <span className={`relative z-10 text-sm font-medium transition-all duration-300 overflow-hidden whitespace-nowrap ${
                              isSidebarCollapsed 
                                ? 'opacity-0 max-w-0 ms-0 pointer-events-none' 
                                : 'opacity-100 max-w-[150px] ms-3'
                            }`}>
                              {item.label}
                            </span>
                          </a>
                          {isExpandableSales && (
                            <button
                              type="button"
                              aria-label={isSalesSidebarExpanded ? 'Collapse Sales menu' : 'Expand Sales menu'}
                              onClick={() => setIsSalesSidebarExpanded((v) => !v)}
                              className="h-10 w-8 shrink-0 rounded-xl flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted/65 transition-colors cursor-pointer"
                            >
                              <ChevronDown className={`h-4 w-4 transition-transform ${isSalesSidebarExpanded ? 'rotate-180' : ''}`} />
                            </button>
                          )}
                        </div>
                        {isExpandableSales && isSalesSidebarExpanded && (
                          <div className="ps-4 ms-4 border-s border-border/60 space-y-0.5 py-1">
                            {([
                              { section: 'queue', label: 'Call Queue' },
                              { section: 'calls', label: 'Call Center' },
                              { section: 'kanban', label: 'Leads Board' },
                              { section: 'tasks', label: 'Follow-Up Tasks' },
                              { section: 'rates', label: 'Prices & Quotes' },
                              { section: 'analytics', label: 'Sales Analytics' },
                            ] as const).map((sItem) => (
                              <a
                                key={sItem.section}
                                href={buildTabHref('leads', { salesSection: sItem.section })}
                                onClick={(e) => handleSpaAnchorClick(e, () => openSalesHubSection(sItem.section))}
                                className={`flex items-center rounded-lg h-8 px-2.5 text-xs font-semibold transition-colors no-underline ${
                                  activeTab === 'leads' && salesHubSection === sItem.section
                                    ? 'bg-foreground text-background font-bold'
                                    : 'text-muted-foreground hover:text-foreground hover:bg-muted/50'
                                }`}
                              >
                                {sItem.label}
                              </a>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })
            )}
          </nav>

          <div className="p-3 border-t border-border flex flex-col gap-2 overflow-hidden flex-shrink-0">
            <div className={`flex items-center transition-all duration-300 ${isSidebarCollapsed ? 'justify-center px-0' : 'gap-3 px-1'}`}>
              <div
                className="h-8 w-8 rounded-full overflow-hidden flex-shrink-0 border border-primary/30 bg-primary/10 flex items-center justify-center cursor-pointer"
                onClick={() => {
                  if (!isDedicatedSalesMode && !isSgfOwnerScoped) setActiveTab('settings');
                }}
                title={isDedicatedSalesMode || isSgfOwnerScoped ? currentUser.name : 'My Profile'}
              >
                {currentUser.photoURL && !avatarLoadFailed ? (
                  <img
                    src={currentUser.photoURL}
                    alt={currentUser.name}
                    className="h-full w-full object-cover"
                    referrerPolicy="no-referrer"
                    onError={() => setAvatarLoadFailed(true)}
                  />
                ) : (
                  <span className="text-xs font-bold text-primary select-none">
                    {(currentUser.name || currentUser.email || '?').charAt(0).toUpperCase()}
                  </span>
                )}
              </div>
              <div className={`flex-1 min-w-0 transition-all duration-300 overflow-hidden ${
                isSidebarCollapsed ? 'max-w-0 opacity-0 pointer-events-none' : 'max-w-[150px] opacity-100'
              }`}>
                <p className="text-xs font-bold text-foreground truncate">{currentUser.name}</p>
                <p className="text-[10px] text-muted-foreground uppercase tracking-wider truncate">{currentUser.role}</p>
              </div>
            </div>
            
            {isInzan && (
              <Button
                type="button"
                variant="outline"
                size={isSidebarCollapsed ? 'icon' : 'sm'}
                onClick={() => setMacBoostOpen(true)}
                title="PC & Mac Speed Boost + Turbo Lite Mode"
                className={
                  isSidebarCollapsed
                    ? 'h-8 w-8 mx-auto border-amber-500/40 bg-amber-500/10 text-amber-500 hover:bg-amber-500/20'
                    : 'w-full h-8 justify-between px-2.5 text-[11px] font-bold border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400 hover:bg-amber-500/20'
                }
              >
                <span className="flex items-center gap-1.5 truncate">
                  <Zap className="h-3.5 w-3.5 shrink-0" />
                  {!isSidebarCollapsed && <span>PC &amp; Mac Speed Boost</span>}
                </span>
                {!isSidebarCollapsed && (
                  <span className={`text-[9px] font-mono px-1.5 py-0.5 rounded ${liteModeActive ? 'bg-emerald-500/20 text-emerald-400' : 'opacity-80'}`}>
                    {liteModeActive ? 'TURBO ON' : 'BOOST'}
                  </span>
                )}
              </Button>
            )}

            <div className={`flex items-center justify-between border-t border-border/50 pt-2 transition-all duration-300 ${
              isSidebarCollapsed ? 'flex-col gap-2' : 'flex-row'
            }`}>
              <Button variant="ghost" size="icon" onClick={toggleTheme} disabled={themeLocked} title={t('common.toggle_theme')} className="h-8 w-8">
                {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              </Button>

              {guidedTourEnabled && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={() => setRoleTourOpen(true)}
                  title="Replay Guided Tour"
                  aria-label="Replay Guided Tour"
                  className="h-8 w-8 text-emerald-500 hover:bg-emerald-500/10"
                >
                  <HelpCircle className="h-4 w-4" />
                </Button>
              )}
              
              <Button 
                variant="ghost" 
                size="icon" 
                onClick={toggleSidebar} 
                className="h-8 w-8 text-muted-foreground hover:text-foreground"
                title={isSidebarCollapsed ? t('common.expand_sidebar') : t('common.collapse_sidebar')}
              >
                {isSidebarCollapsed 
                  ? (isRtl ? <ChevronLeft className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />) 
                  : (isRtl ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />)}
              </Button>
              
              <Button variant="ghost" size="icon" onClick={logout} title={t('common.logout')} className="h-8 w-8 text-destructive hover:bg-destructive/10">
                <LogOut className="h-4 w-4" />
              </Button>
            </div>

            {!isSidebarCollapsed && (
              <div className="text-[10px] text-muted-foreground/40 text-center mt-1 pt-1 border-t border-border/30 animate-in fade-in duration-300">
                {t('common.made_by')}
              </div>
            )}
          </div>
        </aside>

        {/* Mobile Left Drawer Sidebar Overlay */}
        <AnimatePresence>
          {isMobileSidebarOpen && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}
              className="fixed inset-0 bg-background/80 backdrop-blur-sm z-50 md:hidden touch-none"
              onClick={() => setIsMobileSidebarOpen(false)}
            />
          )}
        </AnimatePresence>

        {/* Mobile Left Drawer Sidebar Panel */}
        <aside className={`fixed inset-y-0 start-0 w-72 bg-card border-e border-border z-50 md:hidden flex flex-col px-4 shadow-2xl transition-transform duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] transform ${isMobileSidebarOpen ? 'translate-x-0' : 'ltr:-translate-x-full rtl:translate-x-full'} pt-[calc(0.75rem+var(--safe-top))] pb-[max(1rem,var(--safe-bottom))]`}>
          <div className="flex items-center justify-between mb-6 pb-4 border-b">
            <a
              href={dashboardHref}
              title="Dashboard (Ctrl+Click to open in new tab)"
              className="flex items-center space-x-2 cursor-pointer hover:opacity-85 transition-opacity no-underline"
              onClick={(e) =>
                handleSpaAnchorClick(e, () => {
                  navigateToTab(brandHomeTab);
                  setIsMobileSidebarOpen(false);
                })
              }
            >
              {isInzan ? (
                <InzanLogo variant="primary" tone={theme === 'dark' ? 'white' : 'black'} className="h-5 w-auto max-w-[175px]" />
              ) : branding.logoUrl && !logoLoadFailed ? (
                <img 
                  src={branding.logoUrl} 
                  alt={branding.companyName} 
                  className={`h-8 w-auto object-contain ${branding.logoUrl.includes('_white') ? '' : 'dark:brightness-0 dark:invert'}`}
                  referrerPolicy="no-referrer"
                  onError={() => setLogoLoadFailed(true)}
                />
              ) : (
                <h1 className="text-lg font-logo tracking-[0.1em] uppercase text-primary font-bold">
                  {branding.companyName}
                </h1>
              )}
            </a>
            <Button variant="ghost" size="icon" onClick={() => setIsMobileSidebarOpen(false)} className="h-8 w-8">
              <X className="h-5 w-5" />
            </Button>
          </div>

          <nav className="flex-1 overflow-y-auto space-y-3 no-scrollbar mb-4">
            {isSgfOwnerScoped ? (
              <div className="space-y-1.5">
                <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground/70 px-3 pt-1 pb-0.5">
                  SGF Academy
                </div>
                <a
                  href={buildTabHref('sgf-academy')}
                  onClick={(e) => handleSpaAnchorClick(e, () => {
                    navigateToTab('sgf-academy');
                    setIsMobileSidebarOpen(false);
                  })}
                  className={`flex items-center gap-3 rounded-xl text-left w-full h-11 px-3 border no-underline ${
                    activeTab === 'sgf-academy'
                      ? 'bg-primary text-primary-foreground font-semibold border-transparent'
                      : 'bg-transparent border-transparent text-muted-foreground hover:bg-muted/65 hover:text-foreground'
                  }`}
                >
                  <Award className="h-5 w-5 shrink-0" />
                  <span className="text-sm font-semibold">SGF Academy</span>
                </a>
              </div>
            ) : isDedicatedSalesMode ? (
              <div className="space-y-4">
                {SALES_SIDEBAR_GROUPS.map((group) => (
                  <div key={group.id} className="space-y-1">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground/70 px-3 pt-1 pb-0.5">
                      {group.label}
                    </div>
                    {group.items.map((item) => {
                      const Icon = item.icon;
                      const isActive =
                        item.kind === 'sales'
                          ? activeTab === 'leads' &&
                            (item.matchSections ? item.matchSections.includes(salesHubSection) : salesHubSection === item.section)
                          : activeTab === item.tab;
                      const badgeCount = item.kind === 'tab' && item.tab ? notificationTabCounts[item.tab] || 0 : 0;
                      const mobileItemHref =
                        item.kind === 'sales' && item.section
                          ? buildTabHref('leads', { salesSection: item.section })
                          : buildTabHref(item.tab || 'dashboard');
                      return (
                        <a
                          key={item.id}
                          href={mobileItemHref}
                          data-tour={item.kind === 'sales' && item.section ? `sales-${item.section}` : undefined}
                          onClick={(e) => handleSpaAnchorClick(e, () => {
                            if (item.kind === 'sales' && item.section) {
                              preloadTab('leads');
                              openSalesHubSection(item.section);
                            } else if (item.tab) {
                              navigateToTab(item.tab);
                            }
                            setIsMobileSidebarOpen(false);
                          })}
                          className={`flex items-center gap-3 rounded-xl text-left w-full h-9 px-3 border no-underline ${
                            isActive
                              ? 'bg-primary text-primary-foreground font-semibold border-transparent'
                              : 'bg-transparent border-transparent text-muted-foreground hover:bg-muted/65 hover:text-foreground'
                          }`}
                        >
                          <Icon className="h-4 w-4 shrink-0" />
                          <span className="text-xs font-semibold truncate flex-1">{item.label}</span>
                          {badgeCount > 0 && (
                            <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-destructive px-1.5 text-[10px] font-bold text-destructive-foreground">
                              {badgeCount > 9 ? '9+' : badgeCount}
                            </span>
                          )}
                        </a>
                      );
                    })}
                  </div>
                ))}
              </div>
            ) : isSimpleUi ? (
              <div className="space-y-3">
                <div className={`text-[10px] font-bold uppercase tracking-wider px-1 ${isInzan ? 'text-muted-foreground' : 'text-emerald-500'}`}>
                  {isInzan ? '[ QUICK HUBS ]' : 'Quick Hubs'}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {simplePrimaryHubs.map((hub) => {
                    const Icon = hub.icon;
                    const targetTab = hub.allowedTabs.includes(activeTab) ? activeTab : hub.allowedTabs[0];
                    const isActive = hub.allowedTabs.includes(activeTab);
                    const badgeCount = hub.allowedTabs.reduce((s, tid) => s + (notificationTabCounts[tid] || 0), 0);
                    return (
                      <a
                        key={hub.id}
                        href={buildTabHref(targetTab || 'dashboard')}
                        onMouseEnter={() => preloadTab(targetTab)}
                        onFocus={() => preloadTab(targetTab)}
                        onPointerDown={() => preloadTab(targetTab)}
                        onClick={(e) => handleSpaAnchorClick(e, () => {
                          if (targetTab) navigateToTab(targetTab);
                          setIsMobileSidebarOpen(false);
                        })}
                        className={`relative rounded-2xl p-3 min-h-[68px] border flex flex-col justify-between text-left transition-colors active:scale-[0.98] no-underline ${
                          isActive
                            ? 'bg-primary text-primary-foreground border-transparent shadow-sm'
                            : 'bg-muted/35 border-border/70 text-foreground hover:bg-muted/70'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <Icon className="h-5 w-5 shrink-0" />
                          {badgeCount > 0 && (
                            <span className="h-4 min-w-4 px-1 rounded-full bg-destructive text-[9px] font-bold text-destructive-foreground flex items-center justify-center">
                              {badgeCount > 9 ? '9+' : badgeCount}
                            </span>
                          )}
                        </div>
                        <span className="text-xs font-bold leading-tight mt-2">{hub.label}</span>
                      </a>
                    );
                  })}
                </div>

                {simpleExtraItems.length > 0 && (
                  <div className="pt-2 border-t border-border/60 space-y-1.5">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground px-1">
                      {isInzan ? 'All Tools' : 'More Tools'}
                    </div>
                    <div className="space-y-1">
                      {simpleExtraItems.map((item) => {
                        const Icon = item.icon;
                        const isActive = activeTab === item.id;
                        return (
                          <a
                            key={item.id}
                            href={buildTabHref(item.id)}
                            onMouseEnter={() => preloadTab(item.id)}
                            onFocus={() => preloadTab(item.id)}
                            onPointerDown={() => preloadTab(item.id)}
                            onClick={(e) => handleSpaAnchorClick(e, () => {
                              navigateToTab(item.id);
                              setIsMobileSidebarOpen(false);
                            })}
                            className={`flex items-center gap-3 rounded-xl text-left w-full h-11 px-3 border no-underline ${
                              isActive
                                ? 'bg-primary text-primary-foreground font-semibold border-transparent'
                                : 'bg-transparent border-transparent text-muted-foreground hover:bg-muted/65 hover:text-foreground'
                            }`}
                          >
                            <Icon className="h-4 w-4 shrink-0" />
                            <span className="text-xs font-semibold truncate">{item.label}</span>
                          </a>
                        );
                      })}
                    </div>
                  </div>
                )}

                {canToggleAdvanced && !isInzan && (
                  <div className="pt-2 border-t border-border/60">
                    <div className="grid grid-cols-2 rounded-xl border bg-muted/60 p-1">
                      <button
                        type="button"
                        onClick={() => handleToggleUiMode('simple')}
                        className={`py-2 rounded-lg text-xs font-bold shadow-xs ${isInzan ? 'bg-primary text-primary-foreground' : 'bg-emerald-500 text-white'}`}
                      >
                        Simple
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleUiMode('advanced')}
                        className="py-2 rounded-lg text-xs font-bold text-muted-foreground hover:text-foreground transition-all"
                      >
                        Advanced
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              NAV_SECTIONS.map(sec => {
                const sectionItems = visibleNavItems.filter(item => getNavSection(item.id) === sec.id);
                if (sectionItems.length === 0) return null;
                return (
                  <div key={sec.id} className="space-y-1">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground/70 px-3 pt-1.5 pb-0.5">
                      {sec.label}
                    </div>
                    {sectionItems.map(item => {
                      const Icon = item.icon;
                      const isActive = activeTab === item.id;
                      const notificationCount = notificationTabCounts[item.id] || 0;
                      const isExpandableSales = isInzan && item.id === 'leads';
                      return (
                        <div key={item.id} className="space-y-0.5">
                          <div className="flex items-center gap-1">
                            <a
                              href={buildTabHref(item.id)}
                              onMouseEnter={() => preloadTab(item.id)}
                              onFocus={() => preloadTab(item.id)}
                              onPointerDown={() => preloadTab(item.id)}
                              onClick={(e) => handleSpaAnchorClick(e, () => {
                                navigateToTab(item.id);
                                if (!isExpandableSales) setIsMobileSidebarOpen(false);
                              })}
                              className={`flex items-center gap-3 rounded-xl transition-all duration-200 text-left flex-1 min-w-0 h-11 px-3 border active:scale-[0.98] no-underline ${
                                isActive 
                                  ? 'bg-primary text-primary-foreground font-semibold shadow-sm border-transparent' 
                                  : 'bg-transparent border-transparent text-muted-foreground hover:bg-muted/65 hover:text-foreground dark:text-zinc-400 dark:hover:bg-zinc-800/70 dark:hover:text-white'
                              }`}
                            >
                              <Icon className="h-5 w-5 flex-shrink-0" />
                              <span className="text-sm truncate flex-1">{item.label}</span>
                              {notificationCount > 0 && (
                                <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-destructive px-1.5 text-[10px] font-bold text-destructive-foreground">
                                  {notificationCount > 9 ? '9+' : notificationCount}
                                </span>
                              )}
                            </a>
                            {isExpandableSales && (
                              <button
                                type="button"
                                aria-label="Toggle Sales sub-menu"
                                onClick={() => setIsSalesSidebarExpanded((v) => !v)}
                                className="h-11 w-10 shrink-0 rounded-xl flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted/65"
                              >
                                <ChevronDown className={`h-4 w-4 transition-transform ${isSalesSidebarExpanded ? 'rotate-180' : ''}`} />
                              </button>
                            )}
                          </div>
                          {isExpandableSales && isSalesSidebarExpanded && (
                            <div className="ps-4 ms-4 border-s border-border/60 space-y-0.5 py-1">
                              {([
                                { section: 'queue', label: 'Call Queue' },
                                { section: 'calls', label: 'Call Center' },
                                { section: 'kanban', label: 'Leads Board' },
                                { section: 'tasks', label: 'Follow-Up Tasks' },
                                { section: 'rates', label: 'Prices & Quotes' },
                                { section: 'analytics', label: 'Sales Analytics' },
                              ] as const).map((sItem) => (
                                <a
                                  key={sItem.section}
                                  href={buildTabHref('leads', { salesSection: sItem.section })}
                                  onClick={(e) => handleSpaAnchorClick(e, () => {
                                    openSalesHubSection(sItem.section);
                                    setIsMobileSidebarOpen(false);
                                  })}
                                  className={`flex items-center rounded-lg h-10 px-3 text-xs font-semibold transition-colors no-underline ${
                                    activeTab === 'leads' && salesHubSection === sItem.section
                                      ? 'bg-foreground text-background font-bold'
                                      : 'text-muted-foreground hover:text-foreground hover:bg-muted/50'
                                  }`}
                                >
                                  {sItem.label}
                                </a>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                );
              })
            )}
          </nav>

          <div className="border-t pt-4 space-y-3">
            <div className="flex items-center gap-3 px-1">
              <div
                className="h-9 w-9 rounded-full overflow-hidden flex-shrink-0 border border-primary/30 bg-primary/10 flex items-center justify-center"
              >
                {currentUser.photoURL && !avatarLoadFailed ? (
                  <img
                    src={currentUser.photoURL}
                    alt={currentUser.name}
                    className="h-full w-full object-cover"
                    referrerPolicy="no-referrer"
                    onError={() => setAvatarLoadFailed(true)}
                  />
                ) : (
                  <span className="text-sm font-bold text-primary select-none">
                    {(currentUser.name || currentUser.email || '?').charAt(0).toUpperCase()}
                  </span>
                )}
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-bold text-foreground truncate">{currentUser.name}</p>
                <p className="text-xs text-muted-foreground uppercase tracking-wider truncate">{currentUser.role}</p>
              </div>
            </div>
            <div className="flex flex-col gap-2 pt-2 border-t mt-2">

              <div className="flex items-center justify-between">
                <Button variant="outline" size="sm" onClick={toggleTheme} disabled={themeLocked} className="flex-1 me-2 gap-2 h-9">
                  {theme === 'dark' ? (
                    <>
                      <Sun className="h-4 w-4" />
                      <span>{t('common.light_mode')}</span>
                    </>
                  ) : (
                    <>
                      <Moon className="h-4 w-4" />
                      <span>{t('common.dark_mode')}</span>
                    </>
                  )}
                </Button>
                <Button variant="destructive" size="sm" onClick={logout} className="flex-1 ms-2 gap-2 h-9">
                  <LogOut className="h-4 w-4" />
                  <span>{t('common.logout')}</span>
                </Button>
              </div>
            </div>

            <div className="text-[10px] text-muted-foreground/40 text-center mt-1 pt-1 border-t border-border/30">
              {t('common.made_by')}
            </div>
          </div>
        </aside>

        {/* Main Content Pane */}
        <div className="flex-1 flex flex-col min-w-0 h-[100dvh] overflow-hidden">
          {/* Header */}
          <header className="relative z-30 apple-glass-bar border-b flex items-center justify-between gap-1.5 sm:gap-2 xl:gap-3 px-2.5 sm:px-4 xl:px-6 flex-shrink-0 pt-[var(--safe-top)] ps-[max(0.625rem,var(--safe-left))] pe-[max(0.625rem,var(--safe-right))] min-h-[calc(3.75rem+var(--safe-top))]">
            <div className="flex items-center gap-1.5 sm:gap-2 xl:gap-3 flex-1 min-w-0">
              {/* Hamburger button on mobile */}
              <Button 
                variant="ghost" 
                size="icon" 
                className="h-8 w-8 md:hidden shrink-0" 
                onClick={() => setIsMobileSidebarOpen(true)}
                title="Open menu"
              >
                <Menu className="h-5 w-5" />
              </Button>

              {/* Back & Forward Navigation Controls (preserves state & scroll offset) */}
              <div className="inline-flex items-center rounded-xl border border-border/70 bg-muted/50 p-0.5 shrink-0">
                <button
                  type="button"
                  onClick={goBack}
                  disabled={!canGoBack}
                  title={
                    previousNavEntry
                      ? `Back to ${formatNavEntryLabel(previousNavEntry, isInzan)} (Alt+←)`
                      : 'No previous page'
                  }
                  aria-label="Go back"
                  className="h-7 w-7 sm:h-8 sm:w-8 inline-flex items-center justify-center rounded-lg text-foreground transition-all active:scale-95 hover:bg-background/80 disabled:opacity-30 disabled:pointer-events-none cursor-pointer"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <span className="h-4 w-px bg-border/70" />
                <button
                  type="button"
                  onClick={goForward}
                  disabled={!canGoForward}
                  title={
                    nextNavEntry
                      ? `Forward to ${formatNavEntryLabel(nextNavEntry, isInzan)} (Alt+→)`
                      : 'No forward page'
                  }
                  aria-label="Go forward"
                  className="h-7 w-7 sm:h-8 sm:w-8 inline-flex items-center justify-center rounded-lg text-foreground transition-all active:scale-95 hover:bg-background/80 disabled:opacity-30 disabled:pointer-events-none cursor-pointer"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
              
              {/* Show branding on mobile header only */}
              <a
                href={dashboardHref}
                title="Dashboard (Ctrl+Click to open in new tab)"
                className="md:hidden flex items-center cursor-pointer hover:opacity-85 transition-opacity min-w-0 overflow-hidden no-underline"
                onClick={(e) => handleSpaAnchorClick(e, () => navigateToTab(brandHomeTab))}
              >
                {isInzan ? (
                  <>
                    <InzanLogo
                      variant="emblem"
                      tone={theme === 'dark' ? 'white' : 'black'}
                      className="h-6 w-7 min-[420px]:hidden shrink-0"
                    />
                    <InzanLogo
                      variant="primary"
                      tone={theme === 'dark' ? 'white' : 'black'}
                      className="hidden min-[420px]:block h-4 w-auto max-w-[120px] shrink-0"
                    />
                  </>
                ) : branding.logoUrl && !logoLoadFailed ? (
                  <img 
                    src={branding.logoUrl} 
                    alt={branding.companyName} 
                    className={`h-6 max-w-[115px] w-auto object-contain ${branding.logoUrl.includes('_white') ? '' : 'dark:brightness-0 dark:invert'}`}
                    referrerPolicy="no-referrer"
                    onError={() => setLogoLoadFailed(true)}
                  />
                ) : (
                  <h1 className="text-sm font-logo tracking-[0.08em] uppercase text-primary font-bold truncate">
                    {branding.companyName}
                  </h1>
                )}
              </a>

              {/* Desktop search bar */}
              {!isSgfOwnerScoped && (isSimpleUi ? (
                <div data-tour="header-search" className="hidden md:flex items-center gap-2 flex-1 max-w-2xl min-w-0">
                  <React.Suspense fallback={null}>
                    <InzanUnifiedOmnibox
                      clients={clients}
                      searchQuery={searchQuery}
                      setSearchQuery={setSearchQuery}
                      onSelectClient={handleSelectClientFromSearch}
                      onQuickCheckIn={(cid: string) => {
                        clearHeaderSearch();
                        setPendingCheckInClientId(cid);
                        navigateToTab('attendance');
                      }}
                      onQuickAwardLoyalty={(cid: string) => {
                        clearHeaderSearch();
                        setLoyaltyMemberPreselectId(cid);
                        navigateToTab('loyalty');
                      }}
                      onQuickLocker={(cid: string) => openLockersForMember(cid)}
                      onSubmitSearch={triggerHeaderSearchSubmit}
                      canCheckIn={!isDedicatedSalesMode && can('attendance.view')}
                      canAwardLoyalty={isInzan && !isDedicatedSalesMode}
                      canAccessLockers={isInzan && canAccessLockers}
                      resetNonce={headerSearchResetNonce}
                    />
                  </React.Suspense>
                </div>
              ) : isInzan ? (
                <div className="hidden md:flex items-center gap-2 flex-1 max-w-2xl min-w-0">
                  <InzanDualHeaderSearch
                    clients={clients}
                    searchQuery={searchQuery}
                    searchScope={searchScope}
                    setSearchQuery={setSearchQuery}
                    setSearchScope={setSearchScope}
                    onSelectClient={handleSelectClientFromSearch}
                    onSubmitIdSearch={triggerIdSearchSubmit}
                    onSubmitAccountSearch={triggerAccountSearchSubmit}
                    onOpenCommandPalette={() => setIsCommandPaletteOpen(true)}
                    resetNonce={headerSearchResetNonce}
                  />
                </div>
              ) : (
                <div className="hidden md:flex w-full max-w-sm">
                    <HeaderSearchInput
                      searchQuery={searchQuery}
                      setSearchQuery={setSearchQuery}
                      onSubmitSearch={triggerHeaderSearchSubmit}
                      placeholder={t('header.search_placeholder')}
                      onOpenCommandPalette={() => setIsCommandPaletteOpen(true)}
                      resetNonce={headerSearchResetNonce}
                    />
                  </div>
                )
              )}

              {/* 1-Click Smart Lockers Header Shortcut */}
              {canAccessLockers && (
                <Button
                  asChild
                  size="sm"
                  data-tour="header-lockers"
                  variant={activeTab === 'lockers' ? 'default' : 'outline'}
                  className="hidden 2xl:inline-flex h-9 rounded-xl font-bold text-xs gap-1.5 shrink-0 no-underline"
                  title="Open Smart Lockers Console (Ctrl+Click for new tab)"
                >
                  <a
                    href={buildTabHref('lockers')}
                    onClick={(e) => handleSpaAnchorClick(e, () => openLockersForMember())}
                  >
                    <Lock className="h-3.5 w-3.5" />
                    <span>Lockers</span>
                  </a>
                </Button>
              )}

              {/* 1-Click Guests, Referrals & Invites Header Shortcut */}
              {canAccessGuestsHub && !isDedicatedSalesMode && (
                <Button
                  asChild
                  size="sm"
                  variant={activeTab === 'guests-hub' ? 'default' : 'outline'}
                  className="hidden 2xl:inline-flex h-9 rounded-xl font-bold text-xs gap-1.5 shrink-0 no-underline"
                  title="Open Guests, Referrals & Invites Hub (Ctrl+Click for new tab)"
                >
                  <a
                    href={buildTabHref('guests-hub')}
                    onClick={(e) => handleSpaAnchorClick(e, () => navigateToTab('guests-hub'))}
                  >
                    <UserPlus className="h-3.5 w-3.5" />
                    <span>Guests &amp; Invites</span>
                  </a>
                </Button>
              )}

              {/* 1-Click Prices & Scripts Toolkit Drawer (INZAN Sales, Reception & Managers) */}
              {isInzan && !isSgfOwnerScoped && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setIsQuickToolkitOpen(true)}
                  className="hidden sm:inline-flex h-9 rounded-xl font-bold text-xs gap-1.5 shrink-0"
                  title="Open Live Prices & Sales Scripts over any screen"
                >
                  <Tag className="h-3.5 w-3.5" />
                  <span className="hidden lg:inline">Prices &amp; Scripts</span>
                </Button>
              )}

              {/* 1-Click Fast Sale Shortcut (Strike Front Desk & Quick Enrollment) */}
              {simpleModeSwitcherEnabled && !isInzan && (can('payments.create') || isManagerOrSama) && (
                <Button
                  type="button"
                  size="sm"
                  onClick={() => setIsHeaderFastSaleOpen(true)}
                  className="h-9 rounded-xl font-bold text-xs gap-1.5 shrink-0 bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs"
                  title="Fast Sale & Member Enrollment Wizard"
                >
                  <Zap className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Fast Sale</span>
                </Button>
              )}

              {/* Simple / Advanced Switcher (Strike only — INZAN uses unified single-mode POS) */}
              {canToggleAdvanced && !isInzan && (
                <div data-tour="ui-mode-switch" className="hidden sm:inline-flex items-center rounded-xl border border-border bg-muted/60 p-0.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleToggleUiMode('simple')}
                    className={`relative overflow-hidden px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                      uiMode === 'simple'
                        ? (isInzan ? 'text-primary-foreground' : 'text-white')
                        : 'text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {uiMode === 'simple' && (
                      <motion.span
                        layoutId="crm-topbar-uimode-pill"
                        transition={{ type: 'spring', bounce: 0, duration: 0.28 }}
                        className={`absolute inset-0 rounded-lg shadow-xs ${isInzan ? 'bg-primary' : 'bg-emerald-500'}`}
                      />
                    )}
                    <span className="relative z-10">Simple</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleToggleUiMode('advanced')}
                    className={`relative overflow-hidden px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                      uiMode === 'advanced'
                        ? (isInzan ? 'text-foreground' : 'text-black')
                        : 'text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {!isInzan && uiMode === 'advanced' && (
                      <motion.span
                        layoutId="crm-topbar-uimode-pill"
                        transition={{ type: 'spring', bounce: 0, duration: 0.28 }}
                        className={`absolute inset-0 rounded-lg shadow-xs ${isInzan ? 'bg-foreground/15' : 'bg-amber-500'}`}
                      />
                    )}
                    <span className="relative z-10">Advanced</span>
                  </button>
                </div>
              )}

              {/* 1-Click Guided Tour Replay Button */}
              {guidedTourEnabled && (
                <Button
                  type="button"
                  size="sm"
                  data-tour="replay-guide-btn"
                  variant="outline"
                  onClick={() => setRoleTourOpen(true)}
                  className="h-9 rounded-xl font-bold text-xs gap-1.5 shrink-0 border-emerald-500/40 text-emerald-500 hover:bg-emerald-500/10"
                  title="Open or replay the step-by-step guided tour for your role"
                >
                  <HelpCircle className="h-3.5 w-3.5" />
                  <span className="hidden xl:inline">Guide</span>
                </Button>
              )}

              {/* Preview role selector (desktop only) */}
              {(currentUser.role === 'crm_admin' || currentUser.role === 'super_admin') && (
                <div data-tour="preview-role-select" className="hidden lg:flex items-center space-x-2 h-8 shrink-0">
                  <Select 
                    value={previewRole || "none"} 
                    onValueChange={(v) => setPreviewRole(v === "none" ? null : v as any)}
                  >
                    <SelectTrigger className={`h-8 w-[136px] xl:w-[155px] shrink-0 text-xs ${previewRole ? 'border-amber-500 text-amber-600 font-medium' : ''}`}>
                      <div className="flex items-center min-w-0 truncate">
                         {previewRole ? <Eye className="h-3.5 w-3.5 me-1.5 shrink-0" /> : <EyeOff className="h-3.5 w-3.5 me-1.5 shrink-0" />}
                         <SelectValue placeholder="Preview Role" />
                      </div>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">{previewRole ? t('header.exit_preview') : 'Preview as role'}</SelectItem>
                      <SelectItem value="owner">Gym Owner (Full Access)</SelectItem>
                      <SelectItem value="crm_admin">CRM Admin</SelectItem>
                      <SelectItem value="super_admin">Super Admin</SelectItem>
                      <SelectItem value="admin">Admin</SelectItem>
                      <SelectItem value="manager">Manager</SelectItem>
                      <SelectItem value="sales_manager">Sales Manager</SelectItem>
                      <SelectItem value="rep">Sales Rep</SelectItem>
                      <SelectItem value="sgf_owner">SGF Academy Owner</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>

            <div className="flex items-center gap-1 sm:gap-2.5 ms-auto shrink-0">
              {isInzan && canAccessLockers && lockerWatchdog.state !== 'idle' && (
                <button
                  type="button"
                  onClick={() => navigateToTab('lockers')}
                  title="INZAN Smart Locker Bridge status — click to open Lockers Console"
                  className={`hidden xl:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-bold border transition-all shrink-0 cursor-pointer ${
                    lockerWatchdog.state === 'bridge'
                      ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/35 hover:bg-emerald-500/20'
                      : lockerWatchdog.state === 'rescue'
                      ? 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/35 hover:bg-amber-500/20'
                      : 'bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/35 hover:bg-rose-500/20'
                  }`}
                >
                  <span
                    className={`h-2 w-2 rounded-full ${
                      lockerWatchdog.state === 'bridge'
                        ? 'bg-emerald-500'
                        : lockerWatchdog.state === 'rescue'
                        ? 'bg-amber-500 animate-pulse'
                        : 'bg-rose-500'
                    }`}
                  />
                  <span>{lockerWatchdog.label}</span>
                </button>
              )}
              {/* RedGITS live sync removed from live header for INZAN standalone financial verification */}

              {/* Search trigger on mobile */}
              <div className="md:hidden shrink-0">
                <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => {
                  const searchBar = document.getElementById('mobile-search');
                  if (searchBar) searchBar.classList.toggle('hidden');
                }} title="Search">
                  <Search className="h-4 w-4 sm:h-5 sm:w-5" />
                </Button>
              </div>

              {/* Quick Theme Toggle (Desktop Header; Mobile lives in Drawer) */}
              <Button
                variant="ghost"
                size="icon"
                onClick={toggleTheme}
                disabled={themeLocked}
                title={theme === 'dark' ? t('common.light_mode') : t('common.dark_mode')}
                className="hidden md:inline-flex h-9 w-9 text-muted-foreground hover:text-foreground"
              >
                {theme === 'dark' ? <Sun className="h-4 w-4 sm:h-5 sm:w-5" /> : <Moon className="h-4 w-4 sm:h-5 sm:w-5" />}
              </Button>

              {/* Notification Center */}
              {/* Notification Center */}
              <React.Suspense fallback={null}>
                <NotificationCenter />
              </React.Suspense>

              {/* Mobile-only avatar trigger */}
              <div className="md:hidden">
                <div
                  className="h-8 w-8 rounded-full overflow-hidden flex-shrink-0 border-2 border-primary/30 bg-primary/10 flex items-center justify-center cursor-pointer"
                  onClick={() => setIsMobileSidebarOpen(true)}
                  title="Open menu"
                >
                  {currentUser.photoURL && !avatarLoadFailed ? (
                    <img
                      src={currentUser.photoURL}
                      alt={currentUser.name}
                      className="h-full w-full object-cover"
                      referrerPolicy="no-referrer"
                      onError={() => setAvatarLoadFailed(true)}
                    />
                  ) : (
                    <span className="text-xs font-bold text-primary select-none">
                      {(currentUser.name || currentUser.email || '?').charAt(0).toUpperCase()}
                    </span>
                  )}
                </div>
              </div>
            </div>
          </header>

          {/* Subtle Top Loading Bar (GPU transform only — zero layout cost) */}
          {(loadingClients || loadingPayments || loadingPackages) && (
            <div className={`w-full h-[3px] overflow-hidden relative flex-shrink-0 z-50 ${isInzan ? 'bg-border/60' : 'bg-zinc-950/20'}`}>
              <div 
                className={`h-full w-1/3 rounded-full ${isInzan ? 'bg-foreground' : 'bg-gradient-to-r from-amber-500 via-amber-600 to-amber-500'}`}
                style={{
                  animation: 'loadingBarProgress 1.6s infinite cubic-bezier(0.23, 1, 0.32, 1)',
                  willChange: 'transform',
                }}
              />
              <style>{`
                @keyframes loadingBarProgress {
                  0% { transform: translateX(-100%); }
                  50% { transform: translateX(180%); }
                  100% { transform: translateX(320%); }
                }
              `}</style>
            </div>
          )}

          {/* Notification bar / mobile prompt scoped cleanly inside main pane */}
          <React.Suspense fallback={null}>
            <NotificationEnforcementGate />
          </React.Suspense>

          {/* Mobile search bar */}
          <div id="mobile-search" className={isSimpleUi ? 'hidden md:hidden bg-card/95 border-b px-3 py-2 flex-shrink-0' : 'hidden md:hidden bg-card border-b p-2 flex-shrink-0'}>
            {isSimpleUi ? (
              <React.Suspense fallback={null}>
                <InzanUnifiedOmnibox
                  clients={clients}
                  searchQuery={searchQuery}
                  setSearchQuery={setSearchQuery}
                  onSelectClient={handleSelectClientFromSearch}
                  onQuickCheckIn={(cid: string) => {
                    clearHeaderSearch();
                    setPendingCheckInClientId(cid);
                    navigateToTab('attendance');
                  }}
                  onQuickAwardLoyalty={(cid: string) => {
                    clearHeaderSearch();
                    setLoyaltyMemberPreselectId(cid);
                    navigateToTab('loyalty');
                  }}
                  onQuickLocker={(cid: string) => openLockersForMember(cid)}
                  onSubmitSearch={triggerHeaderSearchSubmit}
                  canCheckIn={can('attendance.view')}
                  canAwardLoyalty={isInzan}
                  canAccessLockers={isInzan && canAccessLockers}
                  compact
                  resetNonce={headerSearchResetNonce}
                />
              </React.Suspense>
            ) : isInzan ? (
              <InzanDualHeaderSearch
                clients={clients}
                searchQuery={searchQuery}
                searchScope={searchScope}
                setSearchQuery={setSearchQuery}
                setSearchScope={setSearchScope}
                onSelectClient={handleSelectClientFromSearch}
                onSubmitIdSearch={triggerIdSearchSubmit}
                onSubmitAccountSearch={triggerAccountSearchSubmit}
                onOpenCommandPalette={() => setIsCommandPaletteOpen(true)}
                compact
                resetNonce={headerSearchResetNonce}
              />
            ) : (
              <HeaderSearchInput
                searchQuery={searchQuery}
                setSearchQuery={setSearchQuery}
                onSubmitSearch={triggerHeaderSearchSubmit}
                placeholder={t('header.search_placeholder')}
                resetNonce={headerSearchResetNonce}
              />
            )}
          </div>

          {/* Main scrollable viewport */}
          <main data-tour="page-main-content" ref={registerScrollContainer} className={`relative flex-grow overflow-y-auto overflow-x-hidden apple-overscroll-contain px-3 py-4 sm:p-5 lg:p-6 xl:p-8 min-w-0 ${isInzan ? 'pb-[max(2rem,var(--safe-bottom))]' : 'pb-[calc(5.25rem+var(--safe-bottom))]'} md:pb-8 ps-[max(0.75rem,var(--safe-left))] pe-[max(0.75rem,var(--safe-right))]`}>
            {isTabPending && (
              <div className="fixed top-0 inset-x-0 z-50 h-0.5 overflow-hidden pointer-events-none">
                <div className={`h-full w-1/2 animate-pulse rounded-full ${isInzan ? 'bg-emerald-500' : 'bg-primary'}`} />
              </div>
            )}
            {(import.meta as any).env?.VITE_DB_BACKEND !== 'd1' && quotaBanner && !quotaBanner.dismissed && (
              <div
                className={`mb-4 rounded-xl border px-4 py-2.5 flex items-center justify-between gap-3 text-xs ${
                  quotaBanner.state === 'shield_active'
                    ? 'bg-rose-500/10 border-rose-500/30 text-rose-700 dark:text-rose-300'
                    : 'bg-amber-500/10 border-amber-500/30 text-amber-800 dark:text-amber-300'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <ShieldAlert className="h-4 w-4 shrink-0" />
                  <span className="font-medium truncate">
                    {quotaBanner.failoverActive
                      ? 'Read-Only Cloud Backup Snapshot Active: showing verified backup member records until daily Spark reset'
                      : quotaBanner.state === 'shield_active'
                      ? 'Quota Shield Active: non-essential background sync paused & cached backups active until daily Spark reset'
                      : 'Conserve Mode: background crons paused to protect daily Spark quota'}
                    {quotaBanner.nextResetIso
                      ? ` (${new Date(quotaBanner.nextResetIso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })})`
                      : ''}
                    .
                  </span>
                </div>
                <button
                  type="button"
                  data-compact="true"
                  onClick={() => setQuotaBanner((prev) => (prev ? { ...prev, dismissed: true } : null))}
                  className="p-1 rounded hover:bg-black/10 dark:hover:bg-white/10 shrink-0"
                  title="Dismiss"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
            {/* Simple Mode Hub Sub-Tool Bar */}
            {!isDedicatedSalesMode && !isSgfOwnerScoped && isSimpleUi && activeSimpleHub && activeSimpleHub.allowedTabs.length > 1 && !(activeTab === 'clients' && activeClientId) && (
              <div className="mb-4 flex flex-wrap items-center gap-2 p-2 rounded-2xl border bg-card/80">
                {activeSimpleHub.allowedTabs.map((tid) => {
                  const navDef = visibleNavItems.find((i) => i.id === tid);
                  if (!navDef) return null;
                  const Icon = navDef.icon;
                  const active = activeTab === tid;
                  return (
                    <a
                      key={tid}
                      href={buildTabHref(tid)}
                      onClick={(e) => handleSpaAnchorClick(e, () => navigateToTab(tid))}
                      onMouseEnter={() => preloadTab(tid)}
                      onFocus={() => preloadTab(tid)}
                      onPointerDown={() => preloadTab(tid)}
                      title="Ctrl+Click to open in new tab"
                      className={`relative overflow-hidden h-11 px-4 rounded-xl text-sm font-bold flex items-center gap-2 transition-colors duration-100 cursor-pointer active:scale-[0.98] no-underline ${
                        active
                          ? 'bg-primary text-primary-foreground shadow-xs'
                          : 'text-muted-foreground hover:text-foreground hover:bg-muted/70'
                      }`}
                    >
                      <Icon className="relative z-10 h-4 w-4 shrink-0" />
                      <span className="relative z-10">{navDef.label}</span>
                    </a>
                  );
                })}
              </div>
            )}
            <Tabs value={activeTab} onValueChange={navigateToTab} className="space-y-4 sm:space-y-6">
            <ErrorBoundary compact resetKey={activeTab}>
            {!readyTabs.has(activeTab) && !mountedHotTabs.has(activeTab) && (
              <ModuleLoadingFallback />
            )}
            <div className={!readyTabs.has(activeTab) && !mountedHotTabs.has(activeTab) ? 'hidden' : 'contents'}>
            <React.Suspense fallback={<ModuleLoadingFallback />}>
            <TabsContent value="notifications" className="m-0 focus-visible:outline-none">
              <NotificationsPage />
            </TabsContent>

            {isInzan ? (
              (activeTab === 'dashboard' || mountedHotTabs.has('dashboard')) && (
                isSgfOwnerScoped ? (
                  <div
                    role="tabpanel"
                    aria-hidden={activeTab !== 'dashboard'}
                    className={activeTab === 'dashboard' ? 'm-0 focus-visible:outline-none apple-panel-enter' : 'hidden'}
                  >
                    <SgfOwnerDashboard />
                  </div>
                ) : (
                <div
                  role="tabpanel"
                  aria-hidden={activeTab !== 'dashboard'}
                  className={activeTab === 'dashboard' ? 'm-0 focus-visible:outline-none apple-panel-enter' : 'hidden'}
                >
                  <div className="space-y-4">
                    {!isInzan && uiMode === 'advanced' && (
                      <div className="flex items-center justify-end">
                        <div className="inline-flex rounded-xl border bg-muted/60 p-1">
                          <button
                            type="button"
                            onClick={() => setAdvancedDashSubMode('master')}
                            className={`relative overflow-hidden px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                              advancedDashSubMode === 'master' ? 'text-foreground' : 'text-muted-foreground hover:text-foreground'
                            }`}
                          >
                            {advancedDashSubMode === 'master' && (
                              <motion.span
                                layoutId="crm-dashmode-pill"
                                transition={{ type: 'spring', bounce: 0, duration: 0.28 }}
                                className="absolute inset-0 rounded-lg bg-background shadow-xs"
                              />
                            )}
                            <span className="relative z-10">Master Dashboard (17 Modules)</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setAdvancedDashSubMode('classic')}
                            className={`relative overflow-hidden px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                              advancedDashSubMode === 'classic' ? 'text-foreground' : 'text-muted-foreground hover:text-foreground'
                            }`}
                          >
                            {advancedDashSubMode === 'classic' && (
                              <motion.span
                                layoutId="crm-dashmode-pill"
                                transition={{ type: 'spring', bounce: 0, duration: 0.28 }}
                                className="absolute inset-0 rounded-lg bg-background shadow-xs"
                              />
                            )}
                            <span className="relative z-10">Classic CRM Analytics</span>
                          </button>
                        </div>
                      </div>
                    )}
                    {uiMode === 'simple' || advancedDashSubMode === 'master' ? (
                      <InzanMasterDashboardView
                        isSimpleMode={uiMode === 'simple'}
                        onNavigateTab={navigateToTab}
                        onSelectClient={handleSelectDashboardClient}
                        onOpenLoyaltyForMember={handleOpenLoyaltyForMember}
                        onOpenRecordPayment={handleOpenRecordPayment}
                      />
                    ) : (
                      <Dashboard resetNonce={dashboardResetNonce} />
                    )}
                  </div>
                </div>
                )
              )
            ) : (
              <TabsContent
                value="dashboard"
                className="m-0 focus-visible:outline-none space-y-4"
              >
                {isSimpleUi && (
                  <Card className="border-emerald-500/30 bg-gradient-to-r from-emerald-500/10 via-background to-background">
                    <CardContent className="p-3 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-2">
                          <Badge variant="outline" className="bg-emerald-500/15 text-emerald-500 border-emerald-500/30 text-[10px] font-bold uppercase tracking-wider">
                            Simple Front-Desk Mode
                          </Badge>
                          <span className="text-xs text-muted-foreground font-medium">Quick reception actions</span>
                        </div>
                        <p className="text-xs text-muted-foreground">
                          Search any member by name, phone, or ID in the top bar for instant Check-In or Profile view.
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {(can('payments.create') || isManagerOrSama) && (
                          <Button
                            type="button"
                            size="sm"
                            onClick={() => setIsHeaderFastSaleOpen(true)}
                            className="h-9 px-3.5 rounded-xl font-bold text-xs bg-emerald-600 hover:bg-emerald-700 text-white gap-1.5"
                          >
                            <Zap className="h-3.5 w-3.5" />
                            Fast Sale Wizard
                          </Button>
                        )}
                        {can('attendance.view') && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => navigateToTab('attendance')}
                            onMouseEnter={() => preloadTab('attendance')}
                            className="h-9 px-3 rounded-xl font-bold text-xs gap-1.5"
                          >
                            <Scan className="h-3.5 w-3.5" />
                            Check-In
                          </Button>
                        )}
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => navigateToTab('clients')}
                          onMouseEnter={() => preloadTab('clients')}
                          className="h-9 px-3 rounded-xl font-bold text-xs gap-1.5"
                        >
                          <Users className="h-3.5 w-3.5" />
                          Members
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => navigateToTab('calendar')}
                          onMouseEnter={() => preloadTab('calendar')}
                          className="h-9 px-3 rounded-xl font-bold text-xs gap-1.5"
                        >
                          <CalendarIcon className="h-3.5 w-3.5" />
                          Schedules
                        </Button>
                      </div>
                    </CardContent>
                  </Card>
                )}
                <Dashboard resetNonce={dashboardResetNonce} />
              </TabsContent>
            )}

            {canAccessLockers && (
              mountedHotTabs.has('lockers') && (
                <div
                  role="tabpanel"
                  aria-hidden={activeTab !== 'lockers'}
                  className={activeTab === 'lockers' ? 'm-0 focus-visible:outline-none' : 'hidden'}
                >
                  <InzanLockerConsole
                    isSimpleMode={isSimpleUi}
                    isActiveTab={activeTab === 'lockers'}
                    initialClientId={lockerPreselectClientId}
                    onClearInitialClient={clearLockerInitialClient}
                  />
                </div>
              )
            )}

            {isInzan && (
              <TabsContent value="loyalty" className="m-0 focus-visible:outline-none">
                <InzanLoyaltyHub
                  initialMemberId={loyaltyMemberPreselectId}
                  onSelectClientProfile={(cid: string) => {
                    setActiveTab('clients');
                    setActiveClientId(cid);
                  }}
                />
              </TabsContent>
            )}

            {canAccessGuestsHub && (
              <TabsContent value="guests-hub" className="m-0 focus-visible:outline-none">
                <InzanGuestsReferralsHub
                  onSelectClientProfile={(cid: string) => {
                    setActiveTab('clients');
                    setActiveClientId(cid);
                  }}
                />
              </TabsContent>
            )}

            {(currentUser.role === 'manager' || currentUser.role === 'rep' || currentUser.role === 'admin' || currentUser.role === 'super_admin' || currentUser.role === 'crm_admin') && (
              isInzan ? (
                mountedHotTabs.has('leads') && (
                  <div
                    role="tabpanel"
                    aria-hidden={activeTab !== 'leads'}
                    className={activeTab === 'leads' ? 'm-0 focus-visible:outline-none' : 'hidden'}
                  >
                    <Leads />
                  </div>
                )
              ) : (
                <TabsContent
                  value="leads"
                  className="m-0 focus-visible:outline-none"
                >
                  <Leads />
                </TabsContent>
              )
            )}

            {isInzan ? (
              mountedHotTabs.has('clients') && (
                <div
                  role="tabpanel"
                  aria-hidden={activeTab !== 'clients'}
                  className={activeTab === 'clients' ? 'm-0 focus-visible:outline-none' : 'hidden'}
                >
                  <Clients
                    isSimpleMode={isSimpleUi}
                    onOpenLockerForMember={openLockersForMember}
                  />
                </div>
              )
            ) : (
              <TabsContent
                value="clients"
                className="m-0 focus-visible:outline-none"
              >
                <Clients
                  isSimpleMode={isSimpleUi}
                  onOpenLockerForMember={openLockersForMember}
                />
              </TabsContent>
            )}

            <TabsContent value="calendar" className="m-0 animate-in fade-in-50 duration-300 focus-visible:outline-none">
              <Calendar />
            </TabsContent>

            {features.bookings !== false && (
              <TabsContent value="bookings" className="m-0 animate-in fade-in-50 duration-300 focus-visible:outline-none">
                <Bookings />
              </TabsContent>
            )}

            <TabsContent value="packages" className="m-0 animate-in fade-in-50 duration-300 focus-visible:outline-none">
              <Packages />
            </TabsContent>

            {features.requests !== false && (
              <TabsContent value="requests" className="m-0 animate-in fade-in-50 duration-300 focus-visible:outline-none">
                <AdminRequests />
              </TabsContent>
            )}

            {features.pendingApprovals !== false && (
              <TabsContent value="pending-approvals" className="m-0 animate-in fade-in-50 duration-300 focus-visible:outline-none">
                <PendingApprovals />
              </TabsContent>
            )}

            {features.classBookingSystem === true && (
              <TabsContent value="class-manager" className="m-0 animate-in fade-in-50 duration-300 focus-visible:outline-none">
                <ClassManager />
              </TabsContent>
            )}

            {(features.nutrition !== undefined ? features.nutrition === true : isInzan) && (
              <TabsContent value="nutrition" className="m-0 animate-in fade-in-50 duration-300 focus-visible:outline-none">
                <NutritionModule />
              </TabsContent>
            )}

            {features.workoutLibrary !== false && (
              <TabsContent value="workout-library" className="m-0 animate-in fade-in-50 duration-300 focus-visible:outline-none">
                <ExerciseLibraryHub mode="staff" />
              </TabsContent>
            )}

            {features.tasks !== false && (
              <TabsContent value="tasks" className="m-0 animate-in fade-in-50 duration-300 focus-visible:outline-none">
                <Tasks />
              </TabsContent>
            )}

            {(canViewGlobalDashboard || canDeletePayments || can('payments.view')) && (
              isInzan ? (
                mountedHotTabs.has('payments') && (
                  <div
                    role="tabpanel"
                    aria-hidden={activeTab !== 'payments'}
                    className={activeTab === 'payments' ? 'm-0 focus-visible:outline-none' : 'hidden'}
                  >
                    <Payments isSimpleMode={isSimpleUi} openRecordPaymentNonce={openPaymentNonce} />
                  </div>
                )
              ) : (
                <TabsContent
                  value="payments"
                  className="m-0 focus-visible:outline-none"
                >
                  <Payments isSimpleMode={isSimpleUi} openRecordPaymentNonce={openPaymentNonce} />
                </TabsContent>
              )
            )}

            {isInzan ? (
              mountedHotTabs.has('attendance') && (
                <div
                  role="tabpanel"
                  aria-hidden={activeTab !== 'attendance'}
                  className={activeTab === 'attendance' ? 'm-0 focus-visible:outline-none' : 'hidden'}
                >
                  <Attendance
                    isActiveTab={activeTab === 'attendance'}
                    quickCheckInClientId={pendingCheckInClientId}
                    onConsumeQuickCheckIn={consumeQuickCheckIn}
                  />
                </div>
              )
            ) : (
              <TabsContent
                value="attendance"
                className="m-0 focus-visible:outline-none"
              >
                <Attendance
                  quickCheckInClientId={pendingCheckInClientId}
                  onConsumeQuickCheckIn={consumeQuickCheckIn}
                />
              </TabsContent>
            )}

            {accountingHubEnabled && (isManagerOrSama || canAny([
              'finance.view_hub',
              'finance.view_pnl',
              'finance.manage_expenses',
              'finance.bank_reconciliation',
              'finance.view_deferred_revenue',
              'finance.manage_vat_credit_notes',
              'finance.view_payroll',
              'finance.manage_ar_bnpl',
              'finance.export_journals',
              'finance.lock_period',
              'payments.reconcile',
            ])) && (
              isInzan ? (
                activeTab === 'accounting' && (
                  <div role="tabpanel" className="m-0 apple-panel-enter focus-visible:outline-none">
                    <AccountingHub />
                  </div>
                )
              ) : (
                <TabsContent value="accounting" className="m-0 animate-in fade-in-50 duration-300 focus-visible:outline-none">
                  <AccountingHub />
                </TabsContent>
              )
            )}

            {features.debtors === true && (
              isInzan ? (
                activeTab === 'debtors' && (
                  <div role="tabpanel" className="m-0 animate-in fade-in-50 duration-300 focus-visible:outline-none">
                    <Debtors />
                  </div>
                )
              ) : (
                <TabsContent value="debtors" className="m-0 animate-in fade-in-50 duration-300 focus-visible:outline-none">
                  <Debtors />
                </TabsContent>
              )
            )}

            {features.unconfirmedMemberships === true && (
              <TabsContent value="unconfirmed-memberships" className="m-0 animate-in fade-in-50 duration-300 focus-visible:outline-none">
                <UnconfirmedMemberships />
              </TabsContent>
            )}

            {corporateDealsEnabled && (isManagerOrSama || isSalesManagerUser(currentUser) || canAny(['packages.edit', 'packages.delete'])) && (
              <TabsContent value="corporate-accounts" className="m-0 animate-in fade-in-50 duration-300 focus-visible:outline-none">
                <CorporateAccountManager />
              </TabsContent>
            )}

            {(isManagerOrSama || can('reports.view_basic') || can('reports.view_advanced')) && (
              <TabsContent value="reports" className="m-0 animate-in fade-in-50 duration-300 focus-visible:outline-none">
                <Reports />
              </TabsContent>
            )}

            {(canAccessSettings || can('reports.view_audit_logs')) && (
              <TabsContent value="audit" className="m-0 animate-in fade-in-50 duration-300 focus-visible:outline-none">
                <AuditLogs />
              </TabsContent>
            )}

            {canAccessSettings && (
              <>
                <TabsContent value="settings" className="m-0 animate-in fade-in-50 duration-300 focus-visible:outline-none">
                  <Settings />
                </TabsContent>
                {!/mitrixogymcrmCRM-Mobile/i.test(navigator.userAgent) && (
                  <TabsContent value="qrcode" className="m-0 animate-in fade-in-50 duration-300 p-4 focus-visible:outline-none">
                    <QRCodePage />
                  </TabsContent>
                )}
              </>
            )}

            {canUseQuoteGenerator && (
              <TabsContent value="quotes" className="m-0 animate-in fade-in-50 duration-300 focus-visible:outline-none">
                <QuoteGenerator />
              </TabsContent>
            )}

            {(currentUser.role === 'manager' || currentUser.role === 'rep' || currentUser.role === 'admin' || currentUser.role === 'super_admin' || currentUser.role === 'crm_admin') && (
              <TabsContent value="operations" className="m-0 animate-in fade-in-50 duration-300 focus-visible:outline-none">
                <ClubOperations />
              </TabsContent>
            )}

            {((!isInzan && isPlatformAdmin) || (isInzan && isDevArchitect)) && (
              <TabsContent value="admin-hub" className="m-0 animate-in fade-in-50 duration-300 focus-visible:outline-none">
                <AdminHub />
              </TabsContent>
            )}

            {isInzan && canAccessManagementHub && (
              <TabsContent value="management-hub" className="m-0 animate-in fade-in-50 duration-300 focus-visible:outline-none">
                <InzanManagementHub onNavigateTab={navigateToTab} />
              </TabsContent>
            )}

            {isInzan && (isSgfOwnerScoped || isManagerOrSama || isGeneralManagerOrCEO(currentUser) || isDevArchitect) && (
              <TabsContent value="sgf-academy" className="m-0 animate-in fade-in-50 duration-300 focus-visible:outline-none">
                <SgfOwnerDashboard />
              </TabsContent>
            )}

            {isInzan && (canAccessSettings || canAccessManagementHub || isManagerOrSama || isDevArchitect) && (
              <TabsContent value="subdomains" className="m-0 animate-in fade-in-50 duration-300 focus-visible:outline-none">
                <AdminSubdomainsManager />
              </TabsContent>
            )}

            {isInzan && effectiveRole !== 'client' && (
              <TabsContent value="inzan-ops" className="m-0 animate-in fade-in-50 duration-300 focus-visible:outline-none">
                <InzanOpsEmbeddedView initialSubTab={inzanOpsInitialTab} />
              </TabsContent>
            )}

            {/* Premium Modules — only render when flag is enabled */}
            {features.advancedReports === true && (
              <TabsContent value="advanced-reports" className="m-0 animate-in fade-in-50 duration-300 focus-visible:outline-none">
                <AdvancedReports />
              </TabsContent>
            )}

            {features.callCenter === true && (
              <TabsContent value="call-center" className="m-0 animate-in fade-in-50 duration-300 focus-visible:outline-none">
                <CallCenter />
              </TabsContent>
            )}

            {features.lostAndFound === true && (
              <TabsContent value="lost-and-found" className="m-0 animate-in fade-in-50 duration-300 focus-visible:outline-none">
                <LostAndFound />
              </TabsContent>
            )}

            {features.complaints === true && (
              <TabsContent value="complaints" className="m-0 animate-in fade-in-50 duration-300 focus-visible:outline-none">
                <Complaints />
              </TabsContent>
            )}

            {liveTelemetryEnabled && (isInzan || isStrike) && canAccessLiveTelemetry(currentUser?.email, isStrike ? 'strike' : 'inzan') && (
              <TabsContent value="live-telemetry" className="m-0 animate-in fade-in-50 duration-300 focus-visible:outline-none">
                <LiveTelemetryDashboard tenant={isStrike ? 'strike' : 'inzan'} />
              </TabsContent>
            )}

            </React.Suspense>
            </div>
            </ErrorBoundary>
            </Tabs>
          </main>
        </div>
      </div>

      {/* Mobile Quick-Access Bottom Navigation Bar (disabled on INZAN — slide-push hamburger menu provides full desktop parity) */}
      {!isInzan && (
        <nav
          aria-label="Mobile quick navigation"
          className="md:hidden fixed bottom-0 inset-x-0 z-40 apple-glass-bar border-t border-border/80 px-2 pt-1.5 pb-[max(0.5rem,var(--safe-bottom))] flex items-center justify-around gap-1 shadow-[0_-8px_24px_-12px_rgba(0,0,0,0.25)]"
        >
          {mobilePinnedNavItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            const badgeCount = notificationTabCounts[item.id] || 0;
            return (
              <button
                key={item.id}
                type="button"
                onMouseEnter={() => preloadTab(item.id)}
                onFocus={() => preloadTab(item.id)}
                onPointerDown={() => preloadTab(item.id)}
                onClick={() => navigateToTab(item.id)}
                className={`relative flex-1 min-w-0 min-h-[52px] flex flex-col items-center justify-center gap-0.5 py-1.5 px-1 rounded-xl text-[10px] font-semibold transition-colors ${
                  isActive
                    ? 'text-primary bg-primary/10'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                <div className="relative">
                  <Icon className="h-4 w-4" />
                  {badgeCount > 0 && (
                    <span className="absolute -top-1 -right-2 h-2 w-2 rounded-full bg-destructive" />
                  )}
                </div>
                <span className="truncate max-w-full">{item.label}</span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setIsMobileSidebarOpen(true)}
            className="relative flex-1 min-w-0 flex flex-col items-center justify-center gap-0.5 py-1.5 px-1 rounded-xl text-[10px] font-semibold text-muted-foreground hover:text-foreground transition-colors"
          >
            <div className="relative">
              <Menu className="h-4 w-4" />
              {hasDrawerAlerts && (
                <span className="absolute -top-0.5 -right-1 h-2 w-2 rounded-full bg-destructive" />
              )}
            </div>
            <span>Menu</span>
          </button>
        </nav>
      )}

      {/* Global Search Fallback Dialog */}
      <Dialog open={searchFallbackOpen} onOpenChange={setSearchFallbackOpen}>
        <DialogContent className="sm:max-w-md border-border/80 bg-card backdrop-blur-xl">
          <DialogHeader>
            <DialogTitle className="text-xl font-bold flex items-center gap-2">
              <AlertCircle className="h-5 w-5 text-primary" />
              Member Not Found
            </DialogTitle>
            <DialogDescription className="text-muted-foreground pt-2">
              No member or lead was found matching "{searchFallbackQuery}". Would you like to create a new lead with this information?
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="mt-4 gap-2">
            <Button
              variant="outline"
              onClick={() => setSearchFallbackOpen(false)}
            >
              Cancel
            </Button>
            <Button
              variant="default"
              onClick={() => {
                const trimmed = searchFallbackQuery.trim();
                const isNumeric = /^\d+$/.test(trimmed);
                setPrefilledLeadData({
                  name: isNumeric ? '' : trimmed,
                  phone: isNumeric ? trimmed : ''
                });
                setActiveTab('leads');
                setSearchFallbackOpen(false);
              }}
            >
              Add New Lead
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {isCheckoutOpen && (
        <React.Suspense fallback={null}>
          <Checkout open={isCheckoutOpen} onOpenChange={setIsCheckoutOpen} />
        </React.Suspense>
      )}
      {isCommandPaletteOpen && (
        <React.Suspense fallback={null}>
          <CommandPalette isOpen={isCommandPaletteOpen} onClose={() => setIsCommandPaletteOpen(false)} />
        </React.Suspense>
      )}
      {isInzan && effectiveRole !== 'client' && (features as any)?.monthlyPlanReminders === true && (
        <React.Suspense fallback={null}>
          <InzanMonthlyPlanReminderModal
            onOpenMonthlyWizard={() => {
              setInzanOpsInitialTab('monthly');
              setActiveTab('inzan-ops');
            }}
          />
        </React.Suspense>
      )}
      {guidedTourEnabled && (
        <RoleGuidedTour
          open={roleTourOpen}
          brandName={tourBrandName}
          onOpenChange={(nextOpen) => {
            if (!nextOpen) setIsMobileSidebarOpen(false);
            setRoleTourOpen(nextOpen);
          }}
          defaultTrack={resolveTourRoleTrack({
            role: currentUser?.role,
            previewRole,
            isDedicatedSalesMode,
          })}
          canSwitchTrack={Boolean(
            currentUser?.role === 'crm_admin' ||
              currentUser?.role === 'super_admin' ||
              currentUser?.role === 'admin' ||
              currentUser?.role === 'manager'
          )}
          onComplete={(track: TourRoleTrack) => {
            if (currentUser?.id) {
              try {
                localStorage.setItem(`${tenantTourPrefix}_role_tour_done_v1_${currentUser.id}_${track}`, '1');
              } catch {}
            }
          }}
          onNavigateStep={(step: RoleTourStep) => {
            if (typeof window !== 'undefined' && window.innerWidth < 768) {
              setIsMobileSidebarOpen(Boolean(step.openMobileSidebar));
            }
            if (step.tab === 'leads' && step.salesSection) {
              openSalesHubSection(step.salesSection);
              if (step.analyticsTab) {
                window.setTimeout(() => {
                  window.dispatchEvent(
                    new CustomEvent('inzan-tour-analytics-tab', { detail: step.analyticsTab })
                  );
                }, 120);
              }
            } else if (step.tab) {
              navigateToTab(step.tab);
            }
          }}
        />
      )}
      {isInzan && (
        <SalesQuickToolkitDrawer
          open={isQuickToolkitOpen}
          onClose={() => setIsQuickToolkitOpen(false)}
          packages={packages}
        />
      )}
      {isInzan && (
        <Dialog open={macBoostOpen} onOpenChange={setMacBoostOpen}>
          <DialogContent className="sm:max-w-lg rounded-2xl">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-lg font-bold">
                <Zap className="h-5 w-5 text-amber-500" />
                PC &amp; Mac Reception Speed Boost
              </DialogTitle>
              <DialogDescription>
                Auto-tunes the CRM for dual-core / 3.5–4 GB RAM Windows laptops (like AMD E2-9000) and legacy 8 GB Macs by disabling blur filters, heavy animations, and excess background polling.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-4 py-2 text-xs">
              <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <div className="font-bold text-foreground">
                    Detected Device: {hardwareProfile.cores > 0 ? `${hardwareProfile.cores} CPU cores` : 'Standard CPU'} ·{' '}
                    {hardwareProfile.memoryGb ? `${hardwareProfile.memoryGb} GB RAM` : 'Standard RAM'}
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    Turbo Lite Mode:{' '}
                    <strong className={liteModeActive ? 'text-emerald-400' : 'text-foreground'}>
                      {liteModeActive ? 'ON (Low-Spec Turbo)' : 'OFF (Full Effects)'}
                    </strong>
                  </div>
                </div>
                <Button
                  type="button"
                  variant={liteModeActive ? 'default' : 'outline'}
                  onClick={toggleInzanLitePerf}
                  className="rounded-xl text-xs font-bold h-8"
                >
                  {liteModeActive ? 'Turbo Lite: ON' : 'Enable Turbo Lite'}
                </Button>
              </div>

              {/* Windows 10/11 Reception Laptop Boost */}
              <div className="space-y-1.5 rounded-xl border border-sky-500/30 bg-sky-500/5 p-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-bold text-foreground">Windows 10 / 11 Laptop Boost (PowerShell)</p>
                  <a
                    href="/inzan-windows-boost.ps1"
                    download="inzan-windows-boost.ps1"
                    className="inline-flex items-center gap-1 rounded-lg border border-sky-500/40 bg-background px-2.5 py-1 text-[11px] font-bold text-sky-400 hover:bg-sky-500/10"
                  >
                    <Download className="h-3 w-3" />
                    .ps1 Script
                  </a>
                </div>
                <div className="flex items-center gap-2 rounded-xl border border-border bg-muted/60 p-2">
                  <code className="flex-1 overflow-x-auto whitespace-nowrap font-mono text-[11px] text-foreground">
                    irm https://admin.inzanathletics.com/inzan-windows-boost.ps1 | iex
                  </code>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    className="h-7 shrink-0 px-2.5 text-[11px]"
                    onClick={() => {
                      navigator.clipboard?.writeText(
                        'irm https://admin.inzanathletics.com/inzan-windows-boost.ps1 | iex'
                      );
                      setWinCmdCopied(true);
                      setTimeout(() => setWinCmdCopied(false), 2000);
                    }}
                  >
                    {winCmdCopied ? (
                      <>
                        <Check className="h-3.5 w-3.5 mr-1 text-emerald-500" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5 mr-1" />
                        Copy
                      </>
                    )}
                  </Button>
                </div>
                <p className="text-[11px] text-muted-foreground">
                  Tip on 3.5 GB laptops: keep only 1–2 Chrome tabs open and enable Chrome Memory Saver (<code className="font-mono">chrome://settings/performance</code>).
                </p>
              </div>

              {/* macOS Reception iMac Boost */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-semibold text-foreground">
                    macOS Reception iMac Boost (Terminal):
                  </p>
                  <a
                    href="/inzan-imac-boost.sh"
                    download="inzan-imac-boost.sh"
                    className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-2.5 py-1 text-[11px] font-semibold text-foreground hover:bg-muted"
                  >
                    <Download className="h-3 w-3" />
                    .sh Script
                  </a>
                </div>
                <div className="flex items-center gap-2 rounded-xl border border-border bg-muted/60 p-2">
                  <code className="flex-1 overflow-x-auto whitespace-nowrap font-mono text-[11px] text-foreground">
                    curl -fsSL https://admin.inzanathletics.com/inzan-imac-boost.sh | bash
                  </code>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    className="h-7 shrink-0 px-2.5 text-[11px]"
                    onClick={() => {
                      navigator.clipboard?.writeText(
                        'curl -fsSL https://admin.inzanathletics.com/inzan-imac-boost.sh | bash'
                      );
                      setMacCmdCopied(true);
                      setTimeout(() => setMacCmdCopied(false), 2000);
                    }}
                  >
                    {macCmdCopied ? (
                      <>
                        <Check className="h-3.5 w-3.5 mr-1 text-emerald-500" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5 mr-1" />
                        Copy
                      </>
                    )}
                  </Button>
                </div>
              </div>
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setMacBoostOpen(false)}>
                Close
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      {!isInzan && (
        <React.Suspense fallback={null}>
          <SimpleSaleWizardModal
            open={isHeaderFastSaleOpen}
            onOpenChange={setIsHeaderFastSaleOpen}
            modeLabel="Strike Fast Sale & Member Enrollment"
            onSwitchToAdvanced={(cid) => {
              setIsHeaderFastSaleOpen(false);
              if (cid) {
                setActiveClientId(cid);
                navigateToTab('clients');
              } else {
                navigateToTab('payments');
              }
            }}
            onSuccess={(cid) => {
              if (cid) {
                setActiveClientId(cid);
              }
            }}
          />
        </React.Suspense>
      )}
      {currentUser && currentUser.role !== 'client' && (
        <React.Suspense fallback={null}>
          <PostPaymentContractModal />
        </React.Suspense>
      )}
    </div>
  );
}

/** Only mounts ClickToCallModal for signed-in staff so members/login never download its chunk */
function StaffClickToCallGate() {
  const { currentUser, isAuthReady } = useAuth();
  if (!isAuthReady || !currentUser || currentUser.role === 'client') {
    return null;
  }
  return (
    <React.Suspense fallback={null}>
      <ClickToCallModal />
    </React.Suspense>
  );
}

/** Bridges auth state into SettingsProvider so private collections only subscribe when logged in */
function AuthAwareSettingsProvider({ children }: { children: React.ReactNode }) {
  const { currentUser, isAuthReady } = useAuth();
  return (
    <SettingsProvider 
      isAuthenticated={isAuthReady && currentUser != null}
      role={currentUser?.role}
    >
      {children}
    </SettingsProvider>
  );
}

/**
 * Reads isAuthReady from AuthContext and passes it to TenantInitScreen.
 * Must live inside <AuthProvider> so useAuth() is available.
 */
function TenantInitWrapper({ children }: { children: React.ReactNode }) {
  const { isAuthReady } = useAuth();
  return (
    <TenantInitScreen ready={isAuthReady}>
      {children}
    </TenantInitScreen>
  );
}

function GlobalLoadingBarGate() {
  const { currentUser } = useAuth();
  const {
    loadingClients,
    loadingPayments,
    loadingPackages,
    isSearchingClients,
    loadingExpired,
    loadingHistoricalPayments,
  } = useAppContext();
  if (!currentUser) return null;
  return (
    <GlobalLoadingBar
      active={Boolean(
        loadingClients ||
          loadingPayments ||
          loadingPackages ||
          isSearchingClients ||
          loadingExpired ||
          loadingHistoricalPayments
      )}
    />
  );
}

export default function App() {
  const [litePerf, setLitePerf] = React.useState(() => {
    if (typeof window === 'undefined') return false;
    const params = new URLSearchParams(window.location.search);
    return resolveLitePerfMode({
      urlParam: params.get('lite'),
      savedPref: (() => {
        try {
          return window.localStorage?.getItem('inzan_lite_perf') ?? null;
        } catch {
          return null;
        }
      })(),
      hardware: detectHardwareProfile(),
    }).enabled;
  });

  React.useEffect(() => {
    initGlobalErrorTelemetry();
    const handler = (ev: Event) => {
      const enabled = Boolean((ev as CustomEvent<{ enabled?: boolean }>)?.detail?.enabled);
      setLitePerf(enabled);
    };
    window.addEventListener('inzan:lite-perf-change', handler as EventListener);
    return () => window.removeEventListener('inzan:lite-perf-change', handler as EventListener);
  }, []);

  return (
    <MotionConfig reducedMotion={litePerf ? 'always' : 'user'}>
    <ErrorBoundary>
      <BrowserRouter>
        <AuthProvider>
          <AuthAwareSettingsProvider>
            <HeaderSearchProvider>
              <AppNavigationProvider>
                <AppProvider>
              <ThemeProvider>
                <LanguageProvider>
                  <CartProvider>
                    <TenantInitWrapper>
                      <GlobalLoadingBarGate />
                      <OfflineBanner />
                      <React.Suspense fallback={null}>
                        <AppUpdateBanner />
                        <SmartPWAInstallGate />
                      </React.Suspense>
                      <NotificationsProvider>
                        <AppContent />
                      </NotificationsProvider>
                      <StaffClickToCallGate />
                      <BuildVersionFooter />
                      <Toaster richColors position="top-right" />
                    </TenantInitWrapper>
                  </CartProvider>
                </LanguageProvider>
              </ThemeProvider>
            </AppProvider>
            </AppNavigationProvider>
            </HeaderSearchProvider>
          </AuthAwareSettingsProvider>
        </AuthProvider>
      </BrowserRouter>
    </ErrorBoundary>
    </MotionConfig>
  );
}
