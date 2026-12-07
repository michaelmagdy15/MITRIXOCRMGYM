import { matchesPhoneSearch, getEgyptPhoneVariants, normalizeEgyptPhone } from './utils/phoneUtils';
import { scoreNameMatch } from './utils/fuzzyNameSearch';
import { isShortMemberIdSearchTerm } from './constants';
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { AppProvider, useAppContext } from './context';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { SettingsProvider } from './contexts/SettingsContext';
import { ThemeProvider, useTheme } from './contexts/ThemeContext';
import { LanguageProvider, useLanguage } from './contexts/LanguageContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { getTenantId, auth, db } from './firebase';
import { collection, query, where, getDocs, orderBy, startAt, endAt, limit, doc, getDoc } from 'firebase/firestore';
import { searchMembersLocal, searchMembersLocalBroad } from './services/localDb/gymLocalDb';
import {
  HeaderSearchScope,
  matchMemberIdOnly,
  matchMemberAccountInfo,
  MemberMatchResult,
} from './utils/memberSearch';
import { startBackgroundSync } from './services/syncManager';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Button } from '@/components/ui/button';
import { BrowserRouter } from 'react-router-dom';
import { Toaster } from 'sonner';
import Login from './Login';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Activity, Users, UserPlus, CreditCard, LogOut, Calendar as CalendarIcon, Shield, ShieldAlert, Settings as SettingsIcon, Eye, EyeOff, CheckSquare, Package, Search, Scan, History, BarChart3, LayoutDashboard, MoreHorizontal, X, Sun, Moon, Smartphone, FileText, Coffee, Menu, ChevronLeft, ChevronRight, AlertCircle, Clock, ShoppingCart, Phone, MessageSquare, Star, Target, ClipboardList, Bell, Dumbbell, Building2, Hash } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { NotificationCenter, NotificationsProvider, NotificationsPage } from './components/NotificationCenter';
import BuildVersionFooter from './components/BuildVersionFooter';
import { CartProvider, useCart } from './member/CartContext';
import { OfflineBanner } from './components/OfflineBanner';
import { AppUpdateBanner } from './components/AppUpdateBanner';
import { GlobalLoadingBar, InlineSearchLoadingBar } from './components/ui/GlobalLoadingBar';
import { isD1AdapterActive, searchClientsFastD1 } from './lib/d1FirestoreAdapter';
import { initGlobalErrorTelemetry } from './services/errorTelemetry';
import { TenantInitScreen } from './components/TenantInitScreen';
import { NotificationEnforcementGate } from './components/NotificationEnforcementGate';
import { SmartPWAInstallGate } from './components/SmartPWAInstallGate';
import { isKitchenUser, isNutritionistUser, isFitnessManagerUser, isSalesManagerUser, isSgfAcademyOwnerUser, isGeneralManagerOrCEO } from './utils/permissions';


function lazyRetry<T extends React.ComponentType<any>>(
  factory: () => Promise<{ default: T } | any>
): React.LazyExoticComponent<T> {
  return React.lazy(async () => {
    try {
      const module = await factory();
      if (!module) throw new Error('Module export is undefined');
      if (module.default) return module;
      const keys = Object.keys(module || {});
      const fallback = keys.length > 0 ? (module as any)[keys[0] as string] : module;
      return { default: fallback };
    } catch (err: any) {
      console.warn('[lazyRetry] Chunk load failed, clearing stale caches:', err);
      if (typeof window !== 'undefined' && 'caches' in window) {
        try {
          const keys = await caches.keys();
          await Promise.all(keys.map((k) => caches.delete(k)));
        } catch (_) {}
      }
      const reloadKey = 'mitrixo_lazy_retry_' + window.location.pathname;
      const last = Number(sessionStorage.getItem(reloadKey) || '0');
      if (Date.now() - last > 8000) {
        sessionStorage.setItem(reloadKey, String(Date.now()));
        window.location.reload();
      }
      throw err;
    }
  });
}

// Route & Tab Level Code-Splitting (Lazy-loaded modules with auto stale-chunk recovery)
const Dashboard = lazyRetry(() => import('./Dashboard'));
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
const MemberPortal = lazyRetry(() => import('./member/MemberPortal'));
const GuestPortal = lazyRetry(() => import('./member/GuestPortal'));
const CorporateAccountManager = lazyRetry(() => import('./components/CorporateAccountManager'));

const ModuleLoadingFallback: React.FC = () => {
  const isInzan = typeof window !== 'undefined' && (
    window.location.hostname.includes('inzan') ||
    document.documentElement.dataset.tenantTheme === 'inzanathletics'
  );
  return (
    <div className="flex h-[400px] w-full flex-col items-center justify-center gap-3">
      <div className={`h-8 w-8 animate-spin rounded-full border-2 border-t-transparent ${isInzan ? 'border-emerald-500' : 'border-rose-600'}`} />
      <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground animate-pulse">Loading module...</p>
    </div>
  );
};

const PortalLoadingFallback: React.FC = () => {
  const isInzan = typeof window !== 'undefined' && (
    window.location.hostname.includes('inzan') ||
    document.documentElement.dataset.tenantTheme === 'inzanathletics'
  );
  const logo = isInzan ? '/inzanlogo_white.png' : '/strikelogo_white.png';
  const label = isInzan ? 'INZAN ATHLETICS' : 'STRIKE BOXING CLUB';
  const barColor = isInzan ? 'from-emerald-500 via-white to-emerald-500' : 'from-rose-600 via-white to-rose-600';

  return (
    <div className="flex min-h-screen w-full flex-col items-center justify-center bg-[#050507] text-white">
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
}

const HeaderSearchInput: React.FC<HeaderSearchInputProps> = React.memo(({
  searchQuery,
  setSearchQuery,
  onSubmitSearch,
  placeholder,
  onOpenCommandPalette,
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
            isDirtyRef.current = false;
            onSubmitSearch(localInput);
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
}) => {
  const [idInput, setIdInput] = React.useState(() => (searchScope === 'id' ? searchQuery : ''));
  const [accountInput, setAccountInput] = React.useState(() => (searchScope === 'account' ? searchQuery : ''));
  const [openDropdown, setOpenDropdown] = React.useState<'id' | 'account' | null>(null);
  const [asyncMatches, setAsyncMatches] = React.useState<any[]>([]);
  const [isDropdownSearching, setIsDropdownSearching] = React.useState(false);
  const containerRef = React.useRef<HTMLDivElement>(null);
  const idDirtyRef = React.useRef(false);
  const accountDirtyRef = React.useRef(false);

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
    const timer = window.setTimeout(() => {
      idDirtyRef.current = false;
      setSearchScope(idInput.trim() ? 'id' : 'default');
      setSearchQuery(idInput);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [idInput, setSearchQuery, setSearchScope]);

  React.useEffect(() => {
    if (!accountDirtyRef.current) return;
    const timer = window.setTimeout(() => {
      accountDirtyRef.current = false;
      setSearchScope(accountInput.trim() ? 'account' : 'default');
      setSearchQuery(accountInput);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [accountInput, setSearchQuery, setSearchScope]);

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
        if (tid) {
          try {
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
      }
    }
    ranked.sort((a, b) => b.match.score - a.match.score);
    return {
      items: ranked.slice(0, openDropdown === 'id' ? 6 : 8),
      total: ranked.length,
    };
  }, [clients, asyncMatches, openDropdown, activeQuery]);

  const showDropdown =
    openDropdown !== null &&
    (openDropdown === 'id' ? idInput.trim().length >= 1 : accountInput.trim().length >= 1);

  const viewAllInMembers = () => {
    if (!openDropdown) return;
    if (openDropdown === 'id') {
      idDirtyRef.current = false;
      setSearchScope('id');
      setSearchQuery(idInput);
      setOpenDropdown(null);
      onSubmitIdSearch(idInput);
    } else {
      accountDirtyRef.current = false;
      setSearchScope('account');
      setSearchQuery(accountInput);
      setOpenDropdown(null);
      setActiveTabJump('account', accountInput);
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
        {/* Bar 1: Explicit ID-Only Search */}
        <div className={`relative ${compact ? 'w-full sm:w-[165px]' : 'w-[140px] lg:w-[168px]'} shrink-0`}>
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
                idDirtyRef.current = false;
                setOpenDropdown(null);
                onSubmitIdSearch(idInput);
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
            placeholder="Search member info (name, phone, ID, lead...)"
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
              if (idInput) setIdInput('');
              setOpenDropdown(val.trim() ? 'account' : null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                accountDirtyRef.current = false;
                setOpenDropdown(null);
                onSubmitAccountSearch(accountInput);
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
              {openDropdown === 'id'
                ? 'ID-Only Matches (Member / Lead / Account / Barcode)'
                : 'Account Info Matches (ID, Lead, Phone, Name, Email, Package)'}
            </span>
            <span>{isDropdownSearching ? 'Searching...' : `${dropdownResults.total} found`}</span>
          </div>

          <InlineSearchLoadingBar active={isDropdownSearching} />

          {dropdownResults.items.length === 0 ? (
            <div className="px-3 py-4 text-xs text-muted-foreground text-center">
              {isDropdownSearching
                ? `Searching all member records for "${activeQuery}"...`
                : `No ${openDropdown === 'id' ? 'ID' : 'account'} match for "${activeQuery}". Press Enter to check cloud records.`}
            </div>
          ) : (
            <div className="max-h-80 overflow-y-auto divide-y divide-border/40">
              {dropdownResults.items.map(({ client, match }) => {
                const targetId = (client as any).mergedInto || client.id;
                const displayCode = client.memberId || (client as any).leadId || (client as any).accountNumber || '—';
                const statusLabel = client.status || 'Active';
                return (
                  <button
                    key={client.id}
                    type="button"
                    data-compact="true"
                    onClick={() => {
                      setOpenDropdown(null);
                      onSelectClient(targetId);
                    }}
                    className="w-full px-3 py-2 text-left hover:bg-muted/60 transition-colors flex items-center justify-between gap-2"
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
                            String(statusLabel).toLowerCase() === 'active'
                              ? 'bg-emerald-500/15 text-emerald-500'
                              : String(statusLabel).toLowerCase() === 'lead'
                              ? 'bg-sky-500/15 text-sky-500'
                              : 'bg-amber-500/15 text-amber-500'
                          }`}
                        >
                          {statusLabel}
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
                  </button>
                );
              })}
            </div>
          )}

          {dropdownResults.total > 0 && (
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
  const { currentUser, logout, isAuthReady, previewRole, setPreviewRole, effectiveRole, searchQuery, setSearchQuery, searchScope, setSearchScope, branding, canAccessSettings, canViewGlobalDashboard, canDeletePayments, isManagerOrSama, features, clients, activeTab, setActiveTab, activeClientId, setActiveClientId, setPrefilledLeadData, loadingClients, loadingPayments, loadingPackages, can, canAny } = useAppContext();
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
  const [isSidebarCollapsed, setIsSidebarCollapsed] = React.useState(() => {
    if (typeof window !== 'undefined' && window.innerWidth >= 768 && window.innerWidth < 1240) {
      return true;
    }
    return localStorage.getItem('sidebar_collapsed') === 'true';
  });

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
  const navigateToTab = React.useCallback((tabId: string) => {
    setActiveTab(tabId);
    if (tabId === 'dashboard') {
      setDashboardResetNonce((n) => n + 1);
    }
  }, [setActiveTab]);
  const [visitedCoreTabs, setVisitedCoreTabs] = React.useState<Set<string>>(() => new Set([activeTab]));
  React.useEffect(() => {
    if (['dashboard', 'clients', 'attendance', 'payments', 'leads'].includes(activeTab)) {
      setVisitedCoreTabs(prev => {
        if (prev.has(activeTab)) return prev;
        const next = new Set(prev);
        next.add(activeTab);
        return next;
      });
    }
  }, [activeTab]);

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
    if (!currentUser?.id || effectiveRole === 'client' || effectiveRole === 'coach') {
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

  // Autonomous 60-second background delta-sync heartbeat for front-desk offline resilience
  React.useEffect(() => {
    if (!currentUser || effectiveRole === 'client') return;
    const tenantId = getTenantId();
    const stopSync = startBackgroundSync(tenantId, async () => {
      return auth.currentUser?.getIdToken() || null;
    }, 60000);
    return () => stopSync();
  }, [currentUser?.id, effectiveRole]);

  const isStrike = React.useMemo(() => {
    const tenantId = getTenantId();
    return tenantId.toLowerCase().includes('strike') || (branding?.companyName || '').toLowerCase().includes('strike');
  }, [branding?.companyName]);

  const isInzan = React.useMemo(() => {
    const tenantId = getTenantId();
    return tenantId.toLowerCase().includes('inzan') || (branding?.companyName || '').toLowerCase().includes('inzan');
  }, [branding?.companyName]);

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

    // Check for exact Member ID / Account # / Lead ID / Barcode / Package Barcode match first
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
      setActiveTab('clients');
      if (canonicalIds.length === 1 && canonicalIds[0]) {
        setActiveClientId(canonicalIds[0]);
      } else {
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

    const canonicalIds = Array.from(new Set(resolvedEntries.map(([id]) => id).filter(Boolean)));
    if (canonicalIds.length === 1 && canonicalIds[0]) {
      setActiveTab('clients');
      setActiveClientId(canonicalIds[0]);
      return;
    }
    if (canonicalIds.length > 1) {
      setActiveTab('clients');
      setActiveClientId(null);
      return;
    }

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

    const scoredMatches = clients
      .map((c) => ({ client: c, match: matchMemberIdOnly(c, activeQ) }))
      .filter((entry) => entry.match.matched)
      .sort((a, b) => b.match.score - a.match.score);

    const exactMatches = scoredMatches.filter((e) => e.match.exact);
    const matchesToCheck = exactMatches.length > 0 ? exactMatches : scoredMatches;
    if (matchesToCheck.length > 0) {
      const canonicalIds = Array.from(new Set(matchesToCheck.map((e) => (e.client as any).mergedInto || e.client.id)));
      setActiveTab('clients');
      setActiveClientId(canonicalIds.length === 1 && canonicalIds[0] ? canonicalIds[0] : null);
      return;
    }

    // Async ID-only fallback: IndexedDB + live Firestore ID fields
    const asyncMap = new Map<string, any>();
    try {
      const tid = getTenantId();
      if (tid) {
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

    const canonicalIds = Array.from(
      new Set(
        Array.from(asyncMap.values())
          .filter((d) => d && !d.isDeleted && String(d.status || '').toLowerCase().trim() !== 'merged')
          .map((d) => d.mergedInto || d.id)
          .filter(Boolean)
      )
    );
    if (canonicalIds.length > 0) {
      setActiveTab('clients');
      setActiveClientId(canonicalIds.length === 1 && canonicalIds[0] ? canonicalIds[0] : null);
      return;
    }

    setSearchFallbackOpen(true);
  };

  const handleAccountSearchSubmit = async (overrideQuery?: string) => {
    const activeQ = (overrideQuery !== undefined ? overrideQuery : searchQuery).trim();
    setSearchScope(activeQ ? 'account' : 'default');
    if (overrideQuery !== undefined && overrideQuery !== searchQuery) {
      setSearchQuery(overrideQuery);
    }
    if (!activeQ) return;

    const scoredMatches = clients
      .map((c) => ({ client: c, match: matchMemberAccountInfo(c, activeQ) }))
      .filter((entry) => entry.match.matched)
      .sort((a, b) => b.match.score - a.match.score);

    const canonicalIds = Array.from(new Set(scoredMatches.map((e) => (e.client as any).mergedInto || e.client.id)));
    if (canonicalIds.length === 1 && canonicalIds[0]) {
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

    const resolvedIds = Array.from(
      new Set(
        Array.from(asyncMap.values())
          .filter((d) => d && !d.isDeleted && String(d.status || '').toLowerCase().trim() !== 'merged')
          .map((d) => d.mergedInto || d.id)
          .filter(Boolean)
      )
    );
    if (resolvedIds.length > 0) {
      setActiveTab('clients');
      setActiveClientId(resolvedIds.length === 1 && resolvedIds[0] ? resolvedIds[0] : null);
      return;
    }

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

  const handleSelectClientFromSearch = React.useCallback((clientId: string) => {
    setActiveTab('clients');
    setActiveClientId(clientId);
  }, [setActiveTab, setActiveClientId]);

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
      return <Login isSuperAdmin={true} />;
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
          <Button onClick={logout} variant="outline" className="rounded-xl border-zinc-800 hover:bg-zinc-900 text-white">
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

  if (isCheckinMode) {
    return (
      <React.Suspense fallback={<PortalLoadingFallback />}>
        <MemberCheckin />
      </React.Suspense>
    );
  }

  if (!isAuthReady) {
    const rawName = (branding?.companyName || '').trim();
    const isStrike = !rawName || rawName.toLowerCase().includes('strike') || getTenantId().toLowerCase().includes('strike') || getTenantId() === 'default';
    const companyName = (!rawName || rawName.toLowerCase().includes('mitrixo')) ? (isStrike ? 'STRIKE' : 'CRM') : rawName;
    const logoUrl = (branding?.logoUrl && !branding.logoUrl.includes('mitrixogymcrmlogo.png') && !branding.logoUrl.includes('mitrixo'))
      ? branding.logoUrl
      : (isStrike ? '/strikelogo.png' : '/inzanlogo.png');

    return (
      <div className="min-h-screen bg-[#070709] flex flex-col items-center justify-center relative overflow-hidden font-sans">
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
      return <Login />;
    }
    const isExplicitLogin = showPortalOverride === 'crm' || window.location.pathname === '/login';
    if (!isExplicitLogin || showPortalOverride === 'store' || showPortalOverride === 'member') {
      return (
        <React.Suspense fallback={<PortalLoadingFallback />}>
        <GuestPortal 
          onSwitchToCRM={() => setShowPortalOverride('crm')} 
        />
      </React.Suspense>
      );
    }
    return <Login onSwitchToMemberStore={() => setShowPortalOverride('store')} />;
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
    { id: 'notifications', label: t('nav.notifications') === 'nav.notifications' ? 'Notifications' : t('nav.notifications'), icon: Bell, show: true },
    {
      id: 'leads',
      label: t('nav.leads'),
      icon: UserPlus,
      show: (features.leads !== false) && canAny(['leads.view_all', 'leads.view_assigned_only', 'leads.create'])
    },
    { id: 'clients', label: isInzan ? 'Members' : t('nav.clients'), icon: Users, show: can('members.view') },
    { id: 'calendar', label: t('nav.calendar'), icon: CalendarIcon, show: canAny(['classes.view', 'coaches.schedule_pt']) },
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
      show: (features.pendingApprovals !== false) && (effectiveRole === 'manager' || effectiveRole === 'admin' || effectiveRole === 'super_admin' || effectiveRole === 'crm_admin' || isGeneralManagerOrCEO(currentUser) || isSalesManagerUser(currentUser) || isFitnessManagerUser(currentUser))
    },
    {
      id: 'class-manager',
      label: 'Class Manager',
      icon: Target,
      show: (features.classBookingSystem === true || isSgfAcademyOwnerUser(currentUser)) && (can('classes.manage_schedule') || isSgfAcademyOwnerUser(currentUser))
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
      show: (features.payments !== false) && can('payments.view')
    },
    { id: 'attendance', label: isInzan ? 'Check-in' : t('nav.attendance'), icon: Scan, show: (features.attendance !== false) && can('attendance.view') },
    {
      id: 'reports',
      label: t('nav.reports'),
      icon: BarChart3,
      show: (features.reports !== false) && (can('reports.view_basic') || can('reports.view_advanced') || isManagerOrSama)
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
      show: isManagerOrSama || canAny(['packages.view', 'packages.create', 'packages.edit'])
    },
    {
      id: 'operations',
      label: t('nav.operations'),
      icon: Coffee,
      show: (features.operations !== false) && (features.juiceBar !== false || features.locker !== false || features.inzanSmartLockers === true || features.guestInvites !== false) && (isManagerOrSama || canAny(['operations.pos_juice_bar', 'operations.manage_inventory', 'operations.lockers', 'operations.guest_invites', 'operations.petty_cash', 'operations.shift_handover']))
    },
    {
      id: 'admin-hub',
      label: t('nav.admin-hub'),
      icon: ShieldAlert,
      show: isManagerOrSama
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
      show: features.callCenter === true && can('operations.call_center')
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

  const NAV_SECTIONS = [
    { id: 'OPERATIONS', label: 'Operations' },
    { id: 'PEOPLE', label: 'People' },
    { id: 'FINANCE', label: 'Finance' },
    { id: 'MANAGEMENT', label: 'Management' },
  ];

  const getNavSection = (id: string): string => {
    if (['dashboard', 'notifications', 'attendance', 'calendar', 'class-manager', 'workout-library', 'operations', 'call-center', 'lost-and-found', 'complaints'].includes(id)) {
      return 'OPERATIONS';
    }
    if (['clients', 'leads', 'nutrition', 'tasks'].includes(id)) {
      return 'PEOPLE';
    }
    if (['payments', 'bookings', 'quotes', 'corporate-accounts', 'reports', 'advanced-reports'].includes(id)) {
      return 'FINANCE';
    }
    return 'MANAGEMENT';
  };

  const pinnedBottomNavIds = ['dashboard', 'attendance', 'clients', 'payments'];
  const mobilePinnedNavItems = pinnedBottomNavIds
    .map((id) => visibleNavItems.find((item) => item.id === id))
    .filter((item): item is (typeof visibleNavItems)[number] => Boolean(item));
  const pinnedNavIdSet = new Set(mobilePinnedNavItems.map((i) => i.id));
  const hasDrawerAlerts = visibleNavItems.some(
    (item) => !pinnedNavIdSet.has(item.id) && (notificationTabCounts[item.id] || 0) > 0
  );

  return (
    <div className="min-h-screen bg-background text-foreground flex font-sans overflow-x-hidden">
      {/* Floating Exit Preview Banner — ALWAYS visible when preview is active */}
      {previewRole && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-[9999] animate-in slide-in-from-bottom-4 duration-300">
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
        <aside className={`hidden md:flex flex-col bg-card border-e border-border h-screen sticky top-0 z-40 sidebar-transition flex-shrink-0 ${isSidebarCollapsed ? 'w-16' : 'w-64'}`}>
          <div className="p-4 flex items-center justify-center border-b h-16 relative overflow-hidden flex-shrink-0">
            {/* Logo/Branding with transition */}
            <div 
              className={`flex items-center space-x-2 transition-all duration-300 absolute start-4 top-4 cursor-pointer hover:opacity-85 transition-opacity ${
                isSidebarCollapsed ? 'opacity-0 ltr:-translate-x-4 rtl:translate-x-4 pointer-events-none' : 'opacity-100 translate-x-0'
              }`}
              onClick={() => navigateToTab('dashboard')}
            >
              {branding.logoUrl && !logoLoadFailed ? (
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
            </div>
            
            {/* Collapsed Logo */}
            {branding.logoUrl && !logoLoadFailed && (
              <div 
                className={`transition-all duration-300 absolute left-1/2 -translate-x-1/2 top-4 cursor-pointer hover:opacity-85 transition-opacity ${
                  isSidebarCollapsed ? 'opacity-100 scale-100' : 'opacity-0 scale-75 pointer-events-none'
                }`}
                onClick={() => navigateToTab('dashboard')}
              >
                <img 
                  src={branding.logoUrl} 
                  alt="Logo" 
                  className={`h-8 w-8 object-contain ${branding.logoUrl.includes('_white') ? '' : 'dark:brightness-0 dark:invert'}`}
                  referrerPolicy="no-referrer"
                  onError={() => setLogoLoadFailed(true)}
                />
              </div>
            )}
          </div>

          <nav className="flex-1 overflow-y-auto p-3 space-y-4 no-scrollbar">
            {NAV_SECTIONS.map((sec, secIdx) => {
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
                    return (
                      <button
                        key={item.id}
                        onClick={() => navigateToTab(item.id)}
                        className={`flex items-center rounded-xl transition-all duration-200 text-left w-full h-10 px-3 relative border active:scale-[0.98] ${
                          isActive 
                            ? 'bg-primary text-primary-foreground font-semibold shadow-sm border-transparent' 
                            : 'bg-transparent border-transparent text-muted-foreground hover:bg-muted/65 hover:text-foreground dark:text-zinc-400 dark:hover:bg-zinc-800/70 dark:hover:text-white'
                        } ${isSidebarCollapsed ? 'justify-center' : ''}`}
                        title={isSidebarCollapsed ? item.label : undefined}
                      >
                        <Icon className="h-5 w-5 flex-shrink-0" />
                        {notificationCount > 0 && (
                          <span className={`absolute flex items-center justify-center rounded-full bg-destructive text-[9px] font-bold text-destructive-foreground ring-2 ring-card ${
                            isSidebarCollapsed
                              ? 'right-2 top-1.5 h-3.5 min-w-3.5 px-0.5'
                              : 'right-2 top-2 h-4 min-w-4 px-1'
                          }`}>
                            {notificationCount > 9 ? '9+' : notificationCount}
                          </span>
                        )}
                        <span className={`text-sm font-medium transition-all duration-300 overflow-hidden whitespace-nowrap ${
                          isSidebarCollapsed 
                            ? 'opacity-0 max-w-0 ms-0 pointer-events-none' 
                            : 'opacity-100 max-w-[150px] ms-3'
                        }`}>
                          {item.label}
                        </span>
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </nav>

          <div className="p-3 border-t border-border flex flex-col gap-2 overflow-hidden flex-shrink-0">
            <div className={`flex items-center transition-all duration-300 ${isSidebarCollapsed ? 'justify-center px-0' : 'gap-3 px-1'}`}>
              <div
                className="h-8 w-8 rounded-full overflow-hidden flex-shrink-0 border border-primary/30 bg-primary/10 flex items-center justify-center cursor-pointer"
                onClick={() => setActiveTab('settings')}
                title="My Profile"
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
            
            <div className={`flex items-center justify-between border-t border-border/50 pt-2 transition-all duration-300 ${
              isSidebarCollapsed ? 'flex-col gap-2' : 'flex-row'
            }`}>
              <Button variant="ghost" size="icon" onClick={toggleTheme} disabled={themeLocked} title={t('common.toggle_theme')} className="h-8 w-8">
                {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              </Button>
              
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
        {isMobileSidebarOpen && (
          <div 
            className="fixed inset-0 bg-background/80 backdrop-blur-sm z-50 md:hidden animate-in fade-in duration-200"
            onClick={() => setIsMobileSidebarOpen(false)}
          />
        )}

        {/* Mobile Left Drawer Sidebar Panel */}
        <aside className={`fixed inset-y-0 start-0 w-72 bg-card border-e border-border z-50 md:hidden flex flex-col px-4 shadow-2xl transition-transform duration-300 transform ${isMobileSidebarOpen ? 'translate-x-0' : 'ltr:-translate-x-full rtl:translate-x-full'} pt-[calc(0.75rem+var(--safe-top))] pb-[max(1rem,var(--safe-bottom))]`}>
          <div className="flex items-center justify-between mb-6 pb-4 border-b">
            <div 
              className="flex items-center space-x-2 cursor-pointer hover:opacity-85 transition-opacity"
              onClick={() => {
                setActiveTab('dashboard');
                setIsMobileSidebarOpen(false);
              }}
            >
              {branding.logoUrl && !logoLoadFailed ? (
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
            </div>
            <Button variant="ghost" size="icon" onClick={() => setIsMobileSidebarOpen(false)} className="h-8 w-8">
              <X className="h-5 w-5" />
            </Button>
          </div>

          <nav className="flex-1 overflow-y-auto space-y-3 no-scrollbar mb-4">
            {NAV_SECTIONS.map(sec => {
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
                    return (
                      <button
                        key={item.id}
                        onClick={() => {
                          navigateToTab(item.id);
                          setIsMobileSidebarOpen(false);
                        }}
                        className={`flex items-center gap-3 rounded-xl transition-all duration-200 text-left w-full h-10 px-3 border active:scale-[0.98] ${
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
                      </button>
                    );
                  })}
                </div>
              );
            })}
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
              {isInzan && ['manager', 'admin', 'super_admin', 'crm_admin'].includes(currentUser.role) && (
                <div className="sm:hidden">
                  <React.Suspense fallback={null}>
                    <RedgitsLiveSyncDialog variant="button" />
                  </React.Suspense>
                </div>
              )}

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
        <div className="flex-1 flex flex-col min-w-0 h-screen overflow-hidden">
          {/* Header */}
          <header className="relative z-30 border-b bg-card/95 backdrop-blur-xl shadow-sm flex items-center justify-between px-3 sm:px-6 flex-shrink-0 pt-[var(--safe-top)] ps-[max(0.75rem,var(--safe-left))] pe-[max(0.75rem,var(--safe-right))] min-h-[calc(3.75rem+var(--safe-top))]">
            <div className="flex items-center gap-2 sm:gap-4 flex-1 min-w-0">
              {/* Hamburger button on mobile */}
              <Button 
                variant="ghost" 
                size="icon" 
                className="md:hidden shrink-0" 
                onClick={() => setIsMobileSidebarOpen(true)}
                title="Open menu"
              >
                <Menu className="h-5 w-5" />
              </Button>
              
              {/* Show branding on mobile header only */}
              <div 
                className="md:hidden flex items-center space-x-2 cursor-pointer hover:opacity-85 transition-opacity min-w-0"
                onClick={() => navigateToTab('dashboard')}
              >
                {branding.logoUrl && !logoLoadFailed ? (
                  <img 
                    src={branding.logoUrl} 
                    alt={branding.companyName} 
                    className={`h-7 max-w-[148px] w-auto object-contain ${branding.logoUrl.includes('_white') ? '' : 'dark:brightness-0 dark:invert'}`}
                    referrerPolicy="no-referrer"
                    onError={() => setLogoLoadFailed(true)}
                  />
                ) : (
                  <h1 className="text-base font-logo tracking-[0.08em] uppercase text-primary font-bold truncate">
                    {branding.companyName}
                  </h1>
                )}
              </div>

              {/* Desktop search bar */}
              {isInzan ? (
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
                  />
                </div>
              )}

              {/* Preview role selector (desktop only) */}
              {(currentUser.role === 'crm_admin' || currentUser.role === 'super_admin') && (
                <div className="hidden sm:flex items-center space-x-2 h-8">
                  <Select 
                    value={previewRole || "none"} 
                    onValueChange={(v) => setPreviewRole(v === "none" ? null : v as any)}
                  >
                    <SelectTrigger className={`h-8 w-[150px] text-xs ${previewRole ? 'border-amber-500 text-amber-600 font-medium' : ''}`}>
                      <div className="flex items-center">
                         {previewRole ? <Eye className="h-3.5 w-3.5 me-2" /> : <EyeOff className="h-3.5 w-3.5 me-2" />}
                         <SelectValue placeholder="Preview Role" />
                      </div>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">{t('header.exit_preview')}</SelectItem>
                      <SelectItem value="crm_admin">CRM Admin</SelectItem>
                      <SelectItem value="super_admin">Super Admin</SelectItem>
                      <SelectItem value="admin">Admin</SelectItem>
                      <SelectItem value="manager">Manager</SelectItem>
                      <SelectItem value="rep">Sales Rep</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2.5 ms-auto shrink-0">
              {isInzan && ['manager', 'admin', 'super_admin', 'crm_admin'].includes(currentUser.role) && (
                <div className="hidden sm:flex">
                  <React.Suspense fallback={null}>
                    <RedgitsLiveSyncDialog variant="header" />
                  </React.Suspense>
                </div>
              )}

              {/* Search trigger on mobile */}
              <div className="md:hidden">
                <Button variant="ghost" size="icon" onClick={() => {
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
              <NotificationCenter />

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

          {/* Subtle Top Loading Bar */}
          {(loadingClients || loadingPayments || loadingPackages) && (
            <div className="w-full h-[3px] bg-zinc-950/20 overflow-hidden relative flex-shrink-0 z-50">
              <div 
                className="h-full bg-gradient-to-r from-amber-500 via-amber-600 to-amber-500 absolute top-0 rounded-full"
                style={{
                  width: '35%',
                  animation: 'loadingBarProgress 1.8s infinite ease-in-out'
                }}
              />
              <style>{`
                @keyframes loadingBarProgress {
                  0% { left: -35%; }
                  50% { left: 100%; }
                  100% { left: -35%; }
                }
              `}</style>
            </div>
          )}

          {/* Notification bar / mobile prompt scoped cleanly inside main pane */}
          <NotificationEnforcementGate />

          {/* Mobile search bar if toggled */}
          <div id="mobile-search" className="hidden md:hidden bg-card border-b p-2 flex-shrink-0">
            {isInzan ? (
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
              />
            ) : (
              <HeaderSearchInput
                searchQuery={searchQuery}
                setSearchQuery={setSearchQuery}
                onSubmitSearch={triggerHeaderSearchSubmit}
                placeholder={t('header.search_placeholder')}
              />
            )}
          </div>

          {/* Main scrollable viewport */}
          <main className="flex-grow overflow-y-auto p-3 sm:p-4 lg:p-6 xl:p-8 min-w-0 pb-[calc(5.25rem+var(--safe-bottom))] md:pb-8 ps-[max(0.75rem,var(--safe-left))] pe-[max(0.75rem,var(--safe-right))]">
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
            <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4 sm:space-y-6">
            <ErrorBoundary compact resetKey={activeTab}>
            <TabsContent value="notifications" className="m-0 animate-in fade-in-50 duration-300 focus-visible:outline-none">
              <NotificationsPage />
            </TabsContent>

            <TabsContent
              value="dashboard"
              keepMounted={visitedCoreTabs.has('dashboard')}
              className={activeTab === 'dashboard' ? 'm-0 focus-visible:outline-none' : 'hidden'}
            >
              <React.Suspense fallback={<ModuleLoadingFallback />}>
                <Dashboard resetNonce={dashboardResetNonce} />
              </React.Suspense>
            </TabsContent>

            {(currentUser.role === 'manager' || currentUser.role === 'rep' || currentUser.role === 'admin' || currentUser.role === 'super_admin' || currentUser.role === 'crm_admin') && (
              <TabsContent
                value="leads"
                keepMounted={visitedCoreTabs.has('leads')}
                className={activeTab === 'leads' ? 'm-0 focus-visible:outline-none' : 'hidden'}
              >
                <React.Suspense fallback={<ModuleLoadingFallback />}>
                  <Leads />
                </React.Suspense>
              </TabsContent>
            )}

            <TabsContent
              value="clients"
              keepMounted={visitedCoreTabs.has('clients')}
              className={activeTab === 'clients' ? 'm-0 focus-visible:outline-none' : 'hidden'}
            >
              <React.Suspense fallback={<ModuleLoadingFallback />}>
                <Clients />
              </React.Suspense>
            </TabsContent>

            <TabsContent value="calendar" className="m-0 animate-in fade-in-50 duration-300 focus-visible:outline-none">
              <React.Suspense fallback={<ModuleLoadingFallback />}>
                <Calendar />
              </React.Suspense>
            </TabsContent>

            {features.bookings !== false && (
              <TabsContent value="bookings" className="m-0 animate-in fade-in-50 duration-300 focus-visible:outline-none">
                <React.Suspense fallback={<ModuleLoadingFallback />}>
                <Bookings />
              </React.Suspense>
              </TabsContent>
            )}

            <TabsContent value="packages" className="m-0 animate-in fade-in-50 duration-300 focus-visible:outline-none">
              <React.Suspense fallback={<ModuleLoadingFallback />}>
                <Packages />
              </React.Suspense>
            </TabsContent>

            {features.requests !== false && (
              <TabsContent value="requests" className="m-0 animate-in fade-in-50 duration-300 focus-visible:outline-none">
                <React.Suspense fallback={<ModuleLoadingFallback />}>
                <AdminRequests />
              </React.Suspense>
              </TabsContent>
            )}

            {features.pendingApprovals !== false && (
              <TabsContent value="pending-approvals" className="m-0 animate-in fade-in-50 duration-300 focus-visible:outline-none">
                <React.Suspense fallback={<ModuleLoadingFallback />}>
                <PendingApprovals />
              </React.Suspense>
              </TabsContent>
            )}

            {features.classBookingSystem === true && (
              <TabsContent value="class-manager" className="m-0 animate-in fade-in-50 duration-300 focus-visible:outline-none">
                <React.Suspense fallback={<ModuleLoadingFallback />}>
                <ClassManager />
              </React.Suspense>
              </TabsContent>
            )}

            {(features.nutrition !== undefined ? features.nutrition === true : isInzan) && (
              <TabsContent value="nutrition" className="m-0 animate-in fade-in-50 duration-300 focus-visible:outline-none">
                <React.Suspense fallback={<ModuleLoadingFallback />}>
                <NutritionModule />
              </React.Suspense>
              </TabsContent>
            )}

            {features.workoutLibrary !== false && (
              <TabsContent value="workout-library" className="m-0 animate-in fade-in-50 duration-300 focus-visible:outline-none">
                <React.Suspense fallback={<ModuleLoadingFallback />}>
                <ExerciseLibraryHub mode="staff" />
              </React.Suspense>
              </TabsContent>
            )}

            {features.tasks !== false && (
              <TabsContent value="tasks" className="m-0 animate-in fade-in-50 duration-300 focus-visible:outline-none">
                <React.Suspense fallback={<ModuleLoadingFallback />}>
                  <Tasks />
                </React.Suspense>
              </TabsContent>
            )}

            {(canViewGlobalDashboard || canDeletePayments || can('payments.view')) && (
              <TabsContent
                value="payments"
                keepMounted={visitedCoreTabs.has('payments')}
                className={activeTab === 'payments' ? 'm-0 focus-visible:outline-none' : 'hidden'}
              >
                <React.Suspense fallback={<ModuleLoadingFallback />}>
                  <Payments />
                </React.Suspense>
              </TabsContent>
            )}

            <TabsContent
              value="attendance"
              keepMounted={visitedCoreTabs.has('attendance')}
              className={activeTab === 'attendance' ? 'm-0 focus-visible:outline-none' : 'hidden'}
            >
              <React.Suspense fallback={<ModuleLoadingFallback />}>
                <Attendance />
              </React.Suspense>
            </TabsContent>

            {features.debtors === true && (
              <TabsContent value="debtors" className="m-0 animate-in fade-in-50 duration-300 focus-visible:outline-none">
                <React.Suspense fallback={<ModuleLoadingFallback />}>
                <Debtors />
              </React.Suspense>
              </TabsContent>
            )}

            {features.unconfirmedMemberships === true && (
              <TabsContent value="unconfirmed-memberships" className="m-0 animate-in fade-in-50 duration-300 focus-visible:outline-none">
                <React.Suspense fallback={<ModuleLoadingFallback />}>
                <UnconfirmedMemberships />
              </React.Suspense>
              </TabsContent>
            )}

            {(isManagerOrSama || canAny(['packages.view', 'packages.manage', 'payments.create'])) && (
              <TabsContent value="corporate-accounts" className="m-0 animate-in fade-in-50 duration-300 focus-visible:outline-none">
                <React.Suspense fallback={<ModuleLoadingFallback />}>
                  <CorporateAccountManager />
                </React.Suspense>
              </TabsContent>
            )}

            {(isManagerOrSama || can('reports.view_basic') || can('reports.view_advanced')) && (
              <TabsContent value="reports" className="m-0 animate-in fade-in-50 duration-300 focus-visible:outline-none">
                <React.Suspense fallback={<ModuleLoadingFallback />}>
                <Reports />
              </React.Suspense>
              </TabsContent>
            )}

            {canAccessSettings && (
              <>
                <TabsContent value="audit" className="m-0 animate-in fade-in-50 duration-300 focus-visible:outline-none">
                  <React.Suspense fallback={<ModuleLoadingFallback />}>
                  <AuditLogs />
                </React.Suspense>
                </TabsContent>
                <TabsContent value="settings" className="m-0 animate-in fade-in-50 duration-300 focus-visible:outline-none">
                  <React.Suspense fallback={<ModuleLoadingFallback />}>
                    <Settings />
                  </React.Suspense>
                </TabsContent>
                {!/mitrixogymcrmCRM-Mobile/i.test(navigator.userAgent) && (
                  <TabsContent value="qrcode" className="m-0 animate-in fade-in-50 duration-300 p-4 focus-visible:outline-none">
                    <React.Suspense fallback={<ModuleLoadingFallback />}>
                      <QRCodePage />
                    </React.Suspense>
                  </TabsContent>
                )}
              </>
            )}

            {canUseQuoteGenerator && (
              <TabsContent value="quotes" className="m-0 animate-in fade-in-50 duration-300 focus-visible:outline-none">
                <React.Suspense fallback={<ModuleLoadingFallback />}>
                <QuoteGenerator />
              </React.Suspense>
              </TabsContent>
            )}

            {(currentUser.role === 'manager' || currentUser.role === 'rep' || currentUser.role === 'admin' || currentUser.role === 'super_admin' || currentUser.role === 'crm_admin') && (
              <TabsContent value="operations" className="m-0 animate-in fade-in-50 duration-300 focus-visible:outline-none">
                <React.Suspense fallback={<ModuleLoadingFallback />}>
                <ClubOperations />
              </React.Suspense>
              </TabsContent>
            )}

            {isPlatformAdmin && (
              <TabsContent value="admin-hub" className="m-0 animate-in fade-in-50 duration-300 focus-visible:outline-none">
                <React.Suspense fallback={<ModuleLoadingFallback />}>
                <AdminHub />
              </React.Suspense>
              </TabsContent>
            )}

            {isInzan && effectiveRole !== 'client' && (
              <TabsContent value="inzan-ops" className="m-0 animate-in fade-in-50 duration-300 focus-visible:outline-none">
                <React.Suspense fallback={<ModuleLoadingFallback />}>
                  <InzanOpsEmbeddedView initialSubTab={inzanOpsInitialTab} />
                </React.Suspense>
              </TabsContent>
            )}

            {/* Premium Modules — only render when flag is enabled */}
            {features.advancedReports === true && (
              <TabsContent value="advanced-reports" className="m-0 animate-in fade-in-50 duration-300 focus-visible:outline-none">
                <React.Suspense fallback={<ModuleLoadingFallback />}>
                <AdvancedReports />
              </React.Suspense>
              </TabsContent>
            )}

            {features.callCenter === true && (
              <TabsContent value="call-center" className="m-0 animate-in fade-in-50 duration-300 focus-visible:outline-none">
                <React.Suspense fallback={<ModuleLoadingFallback />}>
                <CallCenter />
              </React.Suspense>
              </TabsContent>
            )}

            {features.lostAndFound === true && (
              <TabsContent value="lost-and-found" className="m-0 animate-in fade-in-50 duration-300 focus-visible:outline-none">
                <React.Suspense fallback={<ModuleLoadingFallback />}>
                <LostAndFound />
              </React.Suspense>
              </TabsContent>
            )}

            {features.complaints === true && (
              <TabsContent value="complaints" className="m-0 animate-in fade-in-50 duration-300 focus-visible:outline-none">
                <React.Suspense fallback={<ModuleLoadingFallback />}>
                <Complaints />
              </React.Suspense>
              </TabsContent>
            )}

            </ErrorBoundary>
            </Tabs>
          </main>
        </div>
      </div>

      {/* Mobile Quick-Access Bottom Navigation Bar */}
      <nav
        aria-label="Mobile quick navigation"
        className="md:hidden fixed bottom-0 inset-x-0 z-40 border-t border-border/80 bg-card/95 backdrop-blur-xl px-2 pt-1.5 pb-[max(0.5rem,var(--safe-bottom))] flex items-center justify-around gap-1 shadow-[0_-8px_24px_-12px_rgba(0,0,0,0.25)]"
      >
        {mobilePinnedNavItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          const badgeCount = notificationTabCounts[item.id] || 0;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => navigateToTab(item.id)}
              className={`relative flex-1 min-w-0 flex flex-col items-center justify-center gap-0.5 py-1.5 px-1 rounded-xl text-[10px] font-semibold transition-colors ${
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

      {/* Global Search Fallback Dialog */}
      <Dialog open={searchFallbackOpen} onOpenChange={setSearchFallbackOpen}>
        <DialogContent className="sm:max-w-md border-border/80 bg-card backdrop-blur-xl">
          <DialogHeader>
            <DialogTitle className="text-xl font-bold flex items-center gap-2">
              <AlertCircle className="h-5 w-5 text-primary" />
              Member Not Found
            </DialogTitle>
            <DialogDescription className="text-muted-foreground pt-2">
              No member or lead was found matching "{searchQuery}". Would you like to create a new lead with this information?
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
                const isNumeric = /^\d+$/.test(searchQuery.trim());
                setPrefilledLeadData({
                  name: isNumeric ? '' : searchQuery.trim(),
                  phone: isNumeric ? searchQuery.trim() : ''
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
  React.useEffect(() => {
    initGlobalErrorTelemetry();
  }, []);

  return (
    <ErrorBoundary>
      <BrowserRouter>
        <AuthProvider>
          <AuthAwareSettingsProvider>
            <AppProvider>
              <ThemeProvider>
                <LanguageProvider>
                  <CartProvider>
                    <TenantInitWrapper>
                      <GlobalLoadingBarGate />
                      <OfflineBanner />
                      <AppUpdateBanner />
                      <SmartPWAInstallGate />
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
          </AuthAwareSettingsProvider>
        </AuthProvider>
      </BrowserRouter>
    </ErrorBoundary>
  );
}
