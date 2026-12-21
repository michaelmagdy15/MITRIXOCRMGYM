import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { useAppContext } from '../context';
import { matchMemberAccountInfo, getClientSearchBadge } from '../utils/memberSearch';
import { rankPackagesForSearch } from '../utils/packageSearch';
import { getTenantId } from '../firebase';
import { searchMembersLocalBroad } from '../services/localDb';
import { isD1AdapterActive, searchClientsFastD1 } from '../lib/d1FirestoreAdapter';
import { InlineSearchLoadingBar } from './ui/GlobalLoadingBar';
import {
  Search,
  BarChart3,
  Users,
  Activity,
  DollarSign,
  Calendar,
  Shield,
  Settings,
  FileText,
  CornerDownLeft,
  X,
  Sparkles,
  Package,
  Bell,
  Dumbbell,
  Building2,
  ClipboardList,
  QrCode,
  Phone,
  MessageSquare,
  CheckSquare,
  Coffee,
  Target,
  Clock,
  CreditCard,
  ShieldAlert,
  UserPlus,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';

interface CommandPaletteProps {
  isOpen: boolean;
  onClose: () => void;
}

type PaletteEntry =
  | { kind: 'nav'; key: string; item: { id: string; name: string; description: string; icon: React.ComponentType<{ className?: string }> } }
  | { kind: 'client'; key: string; client: any; matchReason: string; matchedValue: string }
  | { kind: 'coach'; key: string; coach: any }
  | { kind: 'package'; key: string; pkg: any }
  | { kind: 'payment'; key: string; payment: any };

export default function CommandPalette({ isOpen, onClose }: CommandPaletteProps) {
  const {
    clients,
    coaches,
    packages,
    payments,
    setActiveTab,
    setActiveClientId,
  } = useAppContext();

  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [remoteClients, setRemoteClients] = useState<any[]>([]);
  const [isRemoteSearching, setIsRemoteSearching] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (isOpen) {
      setQuery('');
      setSelectedIndex(0);
      setRemoteClients([]);
      setIsRemoteSearching(false);
      setTimeout(() => inputRef.current?.focus(), 50);
      document.body.style.overflow = 'hidden';
    } else {
      setRemoteClients([]);
      setIsRemoteSearching(false);
      document.body.style.overflow = '';
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [isOpen]);

  const navigationItems = useMemo(
    () => [
      { id: 'dashboard', name: 'Go to Dashboard', description: 'KPIs, revenue summary, attendance & trainer overview', icon: BarChart3 },
      { id: 'notifications', name: 'Go to Notifications', description: 'Active alerts and dismissed notification history', icon: Bell },
      { id: 'clients', name: 'Go to Members Directory', description: 'View and manage active, hold, expired & lead profiles', icon: Users },
      { id: 'leads', name: 'Go to Leads Pipeline', description: 'Track leads, trials, and sales follow-ups', icon: UserPlus },
      { id: 'attendance', name: 'Go to Check-in Desk', description: 'Scan QR codes and check members in for workouts/sessions', icon: QrCode },
      { id: 'calendar', name: 'Go to Calendar', description: 'Schedule and manage PT sessions & group classes', icon: Calendar },
      { id: 'class-manager', name: 'Go to Class Manager', description: 'Class schedules, rosters, capacity & waitlists', icon: Target },
      { id: 'bookings', name: 'Go to Bookings Center', description: 'Group class bookings, 1-on-1 PT & store requests', icon: ClipboardList },
      { id: 'workout-library', name: 'Go to Workout Library', description: 'Exercises, workout plans & peer review feedback', icon: Dumbbell },
      { id: 'nutrition', name: 'Go to Nutrition', description: 'Nutrition consultations, plans & body tracking', icon: Activity },
      { id: 'operations', name: 'Go to Club Operations', description: 'Kitchen / Juice Bar, Smart Lockers & shift handover', icon: Coffee },
      { id: 'packages', name: 'Go to Packages Management', description: 'Configure memberships, PT tiers, benefits & pricing', icon: Package },
      { id: 'payments', name: 'Go to Payments & Ledger', description: 'Record payments, receipts, refunds & revenue tracking', icon: DollarSign },
      { id: 'requests', name: 'Go to Requests Queue', description: 'Assessments, package freeze requests & approvals', icon: ClipboardList },
      { id: 'pending-approvals', name: 'Go to Pending Approvals', description: 'Approve portal sign-ups and pending requests', icon: Clock },
      { id: 'tasks', name: 'Go to Tasks', description: 'Staff follow-ups, daily checklists & task assignments', icon: CheckSquare },
      { id: 'corporate-accounts', name: 'Go to Corporate Deals', description: 'Corporate gym agreements & company memberships', icon: Building2 },
      { id: 'reports', name: 'Go to Reports Hub', description: 'Interactive charts & 18 detailed club reports', icon: BarChart3 },
      { id: 'quotes', name: 'Go to Quote Generator', description: 'Generate custom membership & corporate proposals', icon: FileText },
      { id: 'call-center', name: 'Go to Call Center', description: 'Outbound/inbound call logs and follow-ups', icon: Phone },
      { id: 'complaints', name: 'Go to Complaints', description: 'Member feedback and complaint tickets', icon: MessageSquare },
      { id: 'settings', name: 'Go to Settings & Staff / Coaches', description: 'Branches, coaches directory, staff accounts & roles', icon: Settings },
      { id: 'admin-hub', name: 'Go to Admin Hub', description: 'Feature toggles, booking cutoff & tenant admin controls', icon: ShieldAlert },
      { id: 'audit', name: 'Go to Audit Logs', description: 'System events, database changes & staff action logs', icon: FileText },
    ],
    []
  );

  const trimmedQuery = query.trim();
  const lowerQuery = trimmedQuery.toLowerCase();

  useEffect(() => {
    if (!isOpen || !trimmedQuery) {
      setRemoteClients([]);
      setIsRemoteSearching(false);
      return;
    }

    let cancelled = false;
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    setIsRemoteSearching(true);

    const timer = window.setTimeout(async () => {
      try {
        const mergedMap = new Map<string, any>();
        const tid = getTenantId();
        if (tid) {
          try {
            const localRows = await searchMembersLocalBroad(tid, trimmedQuery);
            if (!cancelled && localRows && localRows.length > 0) {
              for (const row of localRows) {
                if (row?.id) mergedMap.set(row.id, row);
              }
              setRemoteClients(Array.from(mergedMap.values()));
            }
          } catch {
            // ignore local cache error
          }
        }

        if (typeof navigator === 'undefined' || navigator.onLine !== false) {
          if (isD1AdapterActive()) {
            const fastRes = await searchClientsFastD1<Record<string, any>>(
              trimmedQuery,
              'all',
              12,
              controller?.signal
            );
            if (!cancelled && fastRes.docs.length > 0) {
              for (const docItem of fastRes.docs) {
                if (docItem?.id) mergedMap.set(docItem.id, docItem);
              }
              setRemoteClients(Array.from(mergedMap.values()));
            }
          }
        }
      } catch {
        // ignore abort or transient network failures
      } finally {
        if (!cancelled) {
          setIsRemoteSearching(false);
        }
      }
    }, 80);

    return () => {
      cancelled = true;
      controller?.abort();
      window.clearTimeout(timer);
    };
  }, [isOpen, trimmedQuery]);

  const filteredNav = useMemo(() => {
    if (!lowerQuery) return navigationItems.slice(0, 10);
    return navigationItems.filter(
      (item) =>
        item.name.toLowerCase().includes(lowerQuery) ||
        item.description.toLowerCase().includes(lowerQuery) ||
        item.id.toLowerCase().includes(lowerQuery)
    );
  }, [navigationItems, lowerQuery]);

  const filteredClients = useMemo(() => {
    if (!trimmedQuery) return [];
    const seen = new Set<string>();
    const out: Array<{ client: any; score: number; matchReason: string; matchedValue: string }> = [];
    const remoteIdSet = new Set(remoteClients.map((rc) => rc?.id).filter(Boolean));
    const combinedPool = [...clients, ...remoteClients];
    for (const c of combinedPool) {
      if (!c) continue;
      const canonicalId = (c as any).mergedInto || c.id;
      if (seen.has(canonicalId)) continue;
      const res = matchMemberAccountInfo(c, trimmedQuery);
      if (res.matched) {
        seen.add(canonicalId);
        out.push({ client: c, score: res.score, matchReason: res.matchReason, matchedValue: res.matchedValue });
      } else if (remoteIdSet.has(c.id)) {
        seen.add(canonicalId);
        out.push({
          client: c,
          score: 50,
          matchReason: 'Database Match',
          matchedValue: String(c.memberId || c.phone || c.name || trimmedQuery),
        });
      }
    }
    return out.sort((a, b) => b.score - a.score).slice(0, 10);
  }, [clients, remoteClients, trimmedQuery]);

  const filteredCoaches = useMemo(() => {
    if (!lowerQuery) return [];
    return (coaches || [])
      .filter((coach) => {
        const hay = [
          coach.name,
          coach.coachId,
          coach.phone,
          coach.email,
          ...(Array.isArray(coach.specialties) ? coach.specialties : []),
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        return hay.includes(lowerQuery);
      })
      .slice(0, 5);
  }, [coaches, lowerQuery]);

  const filteredPackages = useMemo(() => {
    if (!trimmedQuery) return [];
    const visiblePkgs = (packages || []).filter((pkg: any) => {
      if (!pkg || pkg.archivedAt || pkg.onHold === true) return false;
      const st = String(pkg.status || 'Active').trim().toLowerCase();
      if (st === 'inactive' || st === 'hold' || st === 'archived') return false;
      const name = String(pkg.name || '').trim();
      const cat = String(pkg.category || '').trim();
      if (!name || name === 'Package Code' || (/^\d+$/.test(name) && !cat)) return false;
      return true;
    });
    return rankPackagesForSearch(visiblePkgs, trimmedQuery)
      .slice(0, 6)
      .map((r) => r.pkg);
  }, [packages, trimmedQuery]);

  const filteredPayments = useMemo(() => {
    if (!lowerQuery) return [];
    return (payments || [])
      .filter((p) => !(p as any).deleted_at)
      .filter((p) => {
        const hay = [
          p.id,
          p.client_name,
          p.clientName,
          p.guestName,
          p.memberId,
          p.packageType,
          p.method,
          p.instapayRef,
          p.branch,
          p.salesName,
          String(p.amount_paid ?? p.amount ?? ''),
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        return hay.includes(lowerQuery);
      })
      .slice(0, 5);
  }, [payments, lowerQuery]);

  const flatItems: PaletteEntry[] = useMemo(() => {
    const items: PaletteEntry[] = [];
    for (const item of filteredNav) {
      items.push({ kind: 'nav', key: `nav_${item.id}`, item });
    }
    for (const entry of filteredClients) {
      items.push({
        kind: 'client',
        key: `client_${entry.client.id}`,
        client: entry.client,
        matchReason: entry.matchReason,
        matchedValue: entry.matchedValue,
      });
    }
    for (const coach of filteredCoaches) {
      items.push({ kind: 'coach', key: `coach_${coach.id}`, coach });
    }
    for (const pkg of filteredPackages) {
      items.push({ kind: 'package', key: `pkg_${pkg.id}`, pkg });
    }
    for (const payment of filteredPayments) {
      items.push({ kind: 'payment', key: `pay_${payment.id}`, payment });
    }
    return items;
  }, [filteredNav, filteredClients, filteredCoaches, filteredPackages, filteredPayments]);

  const indexByKey = useMemo(() => {
    const map = new Map<string, number>();
    flatItems.forEach((entry, idx) => map.set(entry.key, idx));
    return map;
  }, [flatItems]);

  const totalResults = flatItems.length;

  const handleSelectEntry = useCallback(
    (entry: PaletteEntry) => {
      if (entry.kind === 'nav') {
        setActiveTab(entry.item.id);
      } else if (entry.kind === 'client') {
        setActiveTab('clients');
        setActiveClientId((entry.client as any).mergedInto || entry.client.id);
      } else if (entry.kind === 'coach') {
        setActiveTab('settings');
      } else if (entry.kind === 'package') {
        setActiveTab('packages');
      } else if (entry.kind === 'payment') {
        setActiveTab('payments');
      }
      onClose();
    },
    [setActiveTab, setActiveClientId, onClose]
  );

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!isOpen) return;

      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIndex((prev) => (prev + 1) % (totalResults || 1));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIndex((prev) => (prev - 1 + (totalResults || 1)) % (totalResults || 1));
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const chosen = flatItems[selectedIndex];
        if (chosen) handleSelectEntry(chosen);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, selectedIndex, flatItems, totalResults, handleSelectEntry, onClose]);

  useEffect(() => {
    if (listRef.current) {
      const activeEl = listRef.current.querySelector('[data-active="true"]');
      if (activeEl) {
        activeEl.scrollIntoView({ block: 'nearest' });
      }
    }
  }, [selectedIndex]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[1000] flex items-start justify-center pt-[10vh] px-4 md:px-0">
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-background/80 backdrop-blur-md transition-opacity duration-300"
        onClick={onClose}
      />

      {/* Spotlight Window */}
      <div className="relative w-full max-w-2xl bg-card border rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[75vh] animate-in fade-in zoom-in-95 duration-200">
        {/* Header Input */}
        <div className="flex items-center px-4 border-b h-14 bg-muted/20 shrink-0">
          <Search className="h-5 w-5 text-muted-foreground mr-3 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            className="flex-1 bg-transparent border-none text-sm placeholder:text-muted-foreground focus:outline-none h-full text-foreground"
            placeholder="Search entire system: members, leads, IDs, phones, coaches, packages, payments, pages..."
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIndex(0);
            }}
          />
          <kbd className="hidden md:inline-flex h-5 select-none items-center gap-0.5 rounded border bg-background px-1.5 font-mono text-[10px] font-medium text-muted-foreground ml-2">
            ESC
          </kbd>
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8 ml-2 text-muted-foreground hover:text-foreground shrink-0 md:hidden"
            onClick={onClose}
          >
            <X className="h-4 w-4" />
          </Button>
        </div>

        <InlineSearchLoadingBar active={isRemoteSearching} label="Searching entire database..." />

        {/* Results List */}
        <div ref={listRef} className="flex-1 overflow-y-auto p-2 space-y-4 no-scrollbar">
          {totalResults === 0 && !isRemoteSearching && (
            <div className="py-12 text-center text-sm text-muted-foreground">
              No system results found for &ldquo;{query}&rdquo;
            </div>
          )}
          {totalResults === 0 && isRemoteSearching && (
            <div className="py-12 text-center text-sm text-muted-foreground animate-pulse">
              Searching members, packages &amp; payments for &ldquo;{query}&rdquo;...
            </div>
          )}

          {/* Navigation Section */}
          {filteredNav.length > 0 && (
            <div className="space-y-1">
              <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground px-3 py-1.5">
                Navigation Shortcuts
              </p>
              {filteredNav.map((item) => {
                const idx = indexByKey.get(`nav_${item.id}`) ?? -1;
                const isSelected = selectedIndex === idx;
                const IconComponent = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    data-active={isSelected}
                    className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-left transition-all ${
                      isSelected
                        ? 'bg-primary text-primary-foreground shadow-md scale-[1.01]'
                        : 'hover:bg-muted/50 text-foreground'
                    }`}
                    onClick={() => handleSelectEntry({ kind: 'nav', key: `nav_${item.id}`, item })}
                    onMouseEnter={() => idx >= 0 && setSelectedIndex(idx)}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className={`p-2 rounded-lg shrink-0 ${isSelected ? 'bg-primary-foreground/10 text-primary-foreground' : 'bg-muted text-muted-foreground'}`}>
                        <IconComponent className="h-4 w-4" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-bold truncate">{item.name}</p>
                        <p className={`text-[10px] truncate ${isSelected ? 'text-primary-foreground/75' : 'text-muted-foreground'} mt-0.5`}>
                          {item.description}
                        </p>
                      </div>
                    </div>
                    {isSelected && (
                      <span className="flex items-center gap-0.5 text-[9px] font-mono opacity-80 mr-1 bg-primary-foreground/10 px-1 rounded shrink-0">
                        enter <CornerDownLeft className="h-2.5 w-2.5" />
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}

          {/* Members & Leads Section */}
          {filteredClients.length > 0 && (
            <div className="space-y-1">
              <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground px-3 py-1.5 flex items-center gap-1">
                Members &amp; Leads <Sparkles className="h-3 w-3 text-amber-500" />
              </p>
              {filteredClients.map(({ client, matchReason, matchedValue }) => {
                const idx = indexByKey.get(`client_${client.id}`) ?? -1;
                const isSelected = selectedIndex === idx;
                const code = client.memberId || (client as any).leadId || (client as any).accountNumber || 'N/A';
                const badge = getClientSearchBadge(client);
                return (
                  <button
                    key={client.id}
                    type="button"
                    data-active={isSelected}
                    className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-left transition-all gap-2 ${
                      isSelected
                        ? 'bg-primary text-primary-foreground shadow-md scale-[1.01]'
                        : 'hover:bg-muted/50 text-foreground'
                    }`}
                    onClick={() => handleSelectEntry({ kind: 'client', key: `client_${client.id}`, client, matchReason, matchedValue })}
                    onMouseEnter={() => idx >= 0 && setSelectedIndex(idx)}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className={`h-8 w-8 rounded-full flex items-center justify-center font-bold text-xs shrink-0 ${
                        isSelected ? 'bg-primary-foreground/15 text-primary-foreground' : 'bg-primary/10 text-primary'
                      }`}>
                        {String(client.name || '?').split(' ').map((n: string) => n[0]).slice(0, 2).join('').toUpperCase()}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="text-xs font-bold truncate">{client.name}</p>
                          <Badge className={`text-[9px] font-normal leading-none ${
                            badge.kind === 'active'
                              ? 'bg-green-500/10 text-green-500 border-green-500/20'
                              : badge.kind === 'fresh_lead'
                              ? 'bg-sky-500/15 text-sky-500 border-sky-500/30'
                              : badge.kind === 'lead'
                              ? 'bg-indigo-500/10 text-indigo-500 border-indigo-500/20'
                              : badge.kind === 'blacklisted' || badge.kind === 'expired'
                              ? 'bg-rose-500/10 text-rose-500 border-rose-500/20'
                              : 'bg-amber-500/10 text-amber-500 border-amber-500/20'
                          }`}>
                            #{code} • {badge.label}
                          </Badge>
                          <Badge variant="outline" className="text-[9px] px-1.5 py-0 h-4">
                            {matchReason}: {matchedValue}
                          </Badge>
                        </div>
                        <p className={`text-[10px] truncate ${isSelected ? 'text-primary-foreground/75' : 'text-muted-foreground'} mt-0.5`}>
                          {client.phone || 'No phone'} {client.packageType ? `• ${client.packageType}` : ''}
                        </p>
                      </div>
                    </div>
                    {isSelected && (
                      <span className="flex items-center gap-0.5 text-[9px] font-mono opacity-80 mr-1 bg-primary-foreground/10 px-1 rounded shrink-0">
                        open <CornerDownLeft className="h-2.5 w-2.5" />
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}

          {/* Coaches Section */}
          {filteredCoaches.length > 0 && (
            <div className="space-y-1">
              <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground px-3 py-1.5 flex items-center gap-1">
                Coaches <Shield className="h-3 w-3 text-primary" />
              </p>
              {filteredCoaches.map((coach) => {
                const idx = indexByKey.get(`coach_${coach.id}`) ?? -1;
                const isSelected = selectedIndex === idx;
                return (
                  <button
                    key={coach.id}
                    type="button"
                    data-active={isSelected}
                    className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-left transition-all ${
                      isSelected
                        ? 'bg-primary text-primary-foreground shadow-md scale-[1.01]'
                        : 'hover:bg-muted/50 text-foreground'
                    }`}
                    onClick={() => handleSelectEntry({ kind: 'coach', key: `coach_${coach.id}`, coach })}
                    onMouseEnter={() => idx >= 0 && setSelectedIndex(idx)}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <p className="text-xs font-bold truncate">{coach.name}</p>
                        {coach.coachId && (
                          <Badge variant="outline" className="text-[9px] px-1.5 py-0 h-4 font-mono">
                            {coach.coachId}
                          </Badge>
                        )}
                      </div>
                      <p className={`text-[10px] truncate ${isSelected ? 'text-primary-foreground/75' : 'text-muted-foreground'}`}>
                        {coach.phone || coach.email || 'Coach'}
                        {Array.isArray(coach.specialties) && coach.specialties.length > 0 ? ` • ${coach.specialties.join(', ')}` : ''}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {/* Packages Section */}
          {filteredPackages.length > 0 && (
            <div className="space-y-1">
              <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground px-3 py-1.5 flex items-center gap-1">
                Packages <Package className="h-3 w-3 text-primary" />
              </p>
              {filteredPackages.map((pkg) => {
                const idx = indexByKey.get(`pkg_${pkg.id}`) ?? -1;
                const isSelected = selectedIndex === idx;
                return (
                  <button
                    key={pkg.id}
                    type="button"
                    data-active={isSelected}
                    className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-left transition-all ${
                      isSelected
                        ? 'bg-primary text-primary-foreground shadow-md scale-[1.01]'
                        : 'hover:bg-muted/50 text-foreground'
                    }`}
                    onClick={() => handleSelectEntry({ kind: 'package', key: `pkg_${pkg.id}`, pkg })}
                    onMouseEnter={() => idx >= 0 && setSelectedIndex(idx)}
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-bold truncate">{pkg.name}</p>
                      <p className={`text-[10px] truncate ${isSelected ? 'text-primary-foreground/75' : 'text-muted-foreground'}`}>
                        {pkg.category || pkg.type} • {pkg.branch} • {Number(pkg.price || 0).toLocaleString()} LE
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {/* Payments Section */}
          {filteredPayments.length > 0 && (
            <div className="space-y-1">
              <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground px-3 py-1.5 flex items-center gap-1">
                Payments &amp; Receipts <CreditCard className="h-3 w-3 text-primary" />
              </p>
              {filteredPayments.map((payment) => {
                const idx = indexByKey.get(`pay_${payment.id}`) ?? -1;
                const isSelected = selectedIndex === idx;
                const amt = Number(payment.amount_paid ?? payment.amount ?? 0);
                return (
                  <button
                    key={payment.id}
                    type="button"
                    data-active={isSelected}
                    className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-left transition-all ${
                      isSelected
                        ? 'bg-primary text-primary-foreground shadow-md scale-[1.01]'
                        : 'hover:bg-muted/50 text-foreground'
                    }`}
                    onClick={() => handleSelectEntry({ kind: 'payment', key: `pay_${payment.id}`, payment })}
                    onMouseEnter={() => idx >= 0 && setSelectedIndex(idx)}
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-bold truncate">
                        {payment.client_name || payment.clientName || payment.guestName || 'Payment'} — {amt.toLocaleString()} LE
                      </p>
                      <p className={`text-[10px] truncate ${isSelected ? 'text-primary-foreground/75' : 'text-muted-foreground'}`}>
                        {payment.packageType} • {payment.method}
                        {payment.instapayRef ? ` • Ref ${payment.instapayRef}` : ''}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer Instructions */}
        <div className="flex items-center justify-between px-4 h-10 border-t bg-muted/40 shrink-0 text-[10px] text-muted-foreground">
          <div className="flex items-center gap-3">
            <span>↑↓ Navigate</span>
            <span>↵ Select</span>
            <span>ESC Close</span>
          </div>
          <div className="font-semibold text-primary">
            System-Wide Search
          </div>
        </div>
      </div>
    </div>
  );
}
