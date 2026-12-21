import React, { useMemo, useState } from 'react';
import {
  Users,
  Phone,
  MessageCircle,
  ExternalLink,
  Search,
  Download,
  AlertCircle,
  Clock,
  Snowflake,
  CreditCard,
  Activity,
  Zap,
} from 'lucide-react';
import { toast } from 'sonner';
import type { Attendance, Client, Payment, User } from '../../types';
import { openClickToCallModal } from '../../services/clickToCallService';
import { safeFormatDate } from '../../utils/dateUtils';
import { downloadFile } from '../../utils/download';
import {
  computeSalesMemberPortfolio,
  MemberLifecycleTab,
  MemberPortfolioRow,
} from '../../utils/salesAnalyticsEngine';
import {
  buildSmartSalesWhatsAppUrl,
  SmartSalesTemplateId,
} from '../../utils/salesIntelligence';
import type { SalesPolicySettings } from '../../utils/salesPolicyEngine';
import { buildMemberProfileHref, handleSpaAnchorClick } from '../../utils/memberLink';
import { RetentionRadarPanel } from './RetentionRadarPanel';
import { SalesSmartFiltersBar } from './SalesSmartFiltersBar';
import {
  EMPTY_SALES_SMART_FILTERS,
  extractUniqueSourcesAndBranches,
  hasActiveExpiryFilter,
  matchesSalesSmartFilters,
  type SalesSmartFilterState,
} from '../../utils/salesSmartFilters';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

interface SalesMemberTrackerPanelProps {
  allClients: Client[];
  payments: Payment[];
  attendances: Attendance[];
  repUser?: User | null;
  repName: string;
  lang: 'ar' | 'en';
  onOpenMemberProfile: (clientId: string) => void;
  onLaunchDialer?: (source: 'expired' | 'expiring') => void;
  salesPolicy?: SalesPolicySettings;
}

export const SalesMemberTrackerPanel: React.FC<SalesMemberTrackerPanelProps> = ({
  allClients,
  payments,
  attendances,
  repUser,
  repName,
  lang,
  onOpenMemberProfile,
  onLaunchDialer,
  salesPolicy,
}) => {
  const [trackerMode, setTrackerMode] = useState<'radar' | 'table'>('radar');
  const [activeTab, setActiveTab] = useState<MemberLifecycleTab>('expiring_14d');
  const [search, setSearch] = useState('');
  const [visibleLimit, setVisibleLimit] = useState(40);
  const [smartFilters, setSmartFilters] = useState<SalesSmartFilterState>(EMPTY_SALES_SMART_FILTERS);
  const [showFilters, setShowFilters] = useState(false);

  const portfolio = useMemo(
    () => computeSalesMemberPortfolio(allClients, payments, attendances, repUser),
    [allClients, payments, attendances, repUser]
  );

  const filterMeta = useMemo(
    () => extractUniqueSourcesAndBranches(allClients || []),
    [allClients]
  );

  const expiryWindowRows = useMemo(() => {
    if (!hasActiveExpiryFilter(smartFilters)) return [];
    const seen = new Set<string>();
    const combined: MemberPortfolioRow[] = [];
    for (const r of [
      ...portfolio.active,
      ...portfolio.expiringSoon,
      ...portfolio.recentlyExpired,
      ...portfolio.frozen,
    ]) {
      if (r.client?.id && !seen.has(r.client.id)) {
        seen.add(r.client.id);
        combined.push(r);
      }
    }
    return combined;
  }, [portfolio, smartFilters]);

  const tabItems: Array<{
    id: MemberLifecycleTab;
    label: string;
    rows: MemberPortfolioRow[];
    icon: React.ReactNode;
    accentClass: string;
  }> = [
    {
      id: 'expiring_14d',
      label: 'Expiring ≤14d',
      rows: portfolio.expiringSoon,
      icon: <Clock className="h-3.5 w-3.5 text-amber-400" />,
      accentClass: 'border-amber-500/40 text-amber-400',
    },
    {
      id: 'win_back',
      label: 'Win-Back (Expired)',
      rows: portfolio.recentlyExpired,
      icon: <AlertCircle className="h-3.5 w-3.5 text-rose-400" />,
      accentClass: 'border-rose-500/40 text-rose-400',
    },
    {
      id: 'debtors',
      label: 'Debtors (Balance Due)',
      rows: portfolio.debtors,
      icon: <CreditCard className="h-3.5 w-3.5 text-orange-400" />,
      accentClass: 'border-orange-500/40 text-orange-400',
    },
    {
      id: 'at_risk',
      label: 'At-Risk Inactive (14d+)',
      rows: portfolio.atRiskInactive,
      icon: <Activity className="h-3.5 w-3.5 text-sky-400" />,
      accentClass: 'border-sky-500/40 text-sky-400',
    },
    {
      id: 'frozen',
      label: 'Frozen / Hold',
      rows: portfolio.frozen,
      icon: <Snowflake className="h-3.5 w-3.5 text-cyan-400" />,
      accentClass: 'border-cyan-500/40 text-cyan-400',
    },
    {
      id: 'all_active',
      label: 'All Active',
      rows: portfolio.active,
      icon: <Users className="h-3.5 w-3.5 text-emerald-400" />,
      accentClass: 'border-emerald-500/40 text-emerald-400',
    },
  ];

  const activeTabDef = tabItems.find((t) => t.id === activeTab) || tabItems[0]!;

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const base = hasActiveExpiryFilter(smartFilters) ? expiryWindowRows : activeTabDef.rows;
    return base.filter((r) => {
      if (!matchesSalesSmartFilters(r.client, smartFilters)) return false;
      if (!q) return true;
      const c = r.client;
      const hay = `${c.name || ''} ${c.memberId || ''} ${c.barcode || ''} ${c.phone || ''} ${c.packageType || ''} ${c.source || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [activeTabDef.rows, expiryWindowRows, search, smartFilters]);

  const handleSendWhatsApp = (row: MemberPortfolioRow) => {
    const c = row.client;
    let tplId: SmartSalesTemplateId = 'renewal_vip';
    if (activeTab === 'debtors' && row.balanceDueLe > 0) {
      const digits = String(c.phone || '').replace(/\D/g, '');
      const clean = digits.startsWith('0') ? `20${digits.slice(1)}` : digits;
      if (!clean || clean.length < 10) {
        toast.error('Member has no valid phone.');
        return;
      }
      const firstName = String(c.name || 'Champion').split(/\s+/)[0] || 'Champion';
      const msg =
        lang === 'ar'
          ? `أهلاً يا ${firstName} 👋 معاك ${repName} من INZAN Athletics. بنفكرك إن متبقي رصيد ${row.balanceDueLe.toLocaleString()} جنيه على اشتراكك (${c.packageType || ''}) — تقدر تسويه في أي وقت عند الريسبشن أو إنستاباي.`
          : `Hi ${firstName} 👋 ${repName} from INZAN Athletics here — friendly reminder that ${row.balanceDueLe.toLocaleString()} EGP remains on your ${c.packageType || 'membership'} balance. You can settle anytime at Reception or via InstaPay.`;
      window.open(`https://wa.me/${clean}?text=${encodeURIComponent(msg)}`, '_blank', 'noopener,noreferrer');
      return;
    }
    if (activeTab === 'at_risk') {
      tplId = 'follow_up_offer';
    }
    const url = buildSmartSalesWhatsAppUrl(c, tplId, lang, repName);
    if (!url) {
      toast.error('Member has no valid phone.');
      return;
    }
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  const handleExportCsv = () => {
    const rows = [
      ['Member', 'ID', 'Phone', 'Package', 'Status', 'Expiry', 'LTV (LE)', 'Balance Due (LE)', 'Last Check-In'],
      ...filteredRows.map((r) => [
        r.client.name || '',
        r.client.memberId || r.client.barcode || '',
        r.client.phone || '',
        r.client.packageType || '',
        r.healthTag,
        safeFormatDate(r.client.membershipExpiry, 'yyyy-MM-dd'),
        String(r.ltvLe),
        String(r.balanceDueLe),
        r.lastCheckInDate ? safeFormatDate(r.lastCheckInDate, 'yyyy-MM-dd') : 'None',
      ]),
    ];
    const csv = rows
      .map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(','))
      .join('\n');
    downloadFile(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `INZAN_Member_Portfolio_${activeTab}.csv`);
  };

  return (
    <div className="space-y-4">
      {/* Summary Portfolio Metrics (clickable shortcuts into filtered portfolio views) */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <Card
          role="button"
          tabIndex={0}
          onClick={() => {
            setTrackerMode('table');
            setActiveTab('all_active');
            setVisibleLimit(40);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              setTrackerMode('table');
              setActiveTab('all_active');
              setVisibleLimit(40);
            }
          }}
          className="border-emerald-500/30 bg-emerald-500/5 cursor-pointer hover:ring-1 hover:ring-emerald-500/50 transition"
        >
          <CardContent className="p-3.5 space-y-1">
            <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
              Active Portfolio
            </div>
            <div className="text-2xl font-black text-emerald-400 tabular-nums">
              {portfolio.active.length}
            </div>
            <div className="text-[10px] text-muted-foreground">
              LTV: {portfolio.totalPortfolioLtvLe.toLocaleString()} LE
            </div>
          </CardContent>
        </Card>

        <Card
          role="button"
          tabIndex={0}
          onClick={() => {
            setTrackerMode('table');
            setActiveTab('expiring_14d');
            setVisibleLimit(40);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              setTrackerMode('table');
              setActiveTab('expiring_14d');
              setVisibleLimit(40);
            }
          }}
          className="border-amber-500/30 bg-amber-500/5 cursor-pointer hover:ring-1 hover:ring-amber-500/50 transition"
        >
          <CardContent className="p-3.5 space-y-1">
            <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
              Expiring ≤ 14 Days
            </div>
            <div className="text-2xl font-black text-amber-400 tabular-nums">
              {portfolio.expiringSoon.length}
            </div>
            <div className="text-[10px] text-muted-foreground">Priority renewal calls</div>
          </CardContent>
        </Card>

        <Card
          role="button"
          tabIndex={0}
          onClick={() => {
            setTrackerMode('table');
            setActiveTab('debtors');
            setVisibleLimit(40);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              setTrackerMode('table');
              setActiveTab('debtors');
              setVisibleLimit(40);
            }
          }}
          className="border-orange-500/30 bg-orange-500/5 cursor-pointer hover:ring-1 hover:ring-orange-500/50 transition"
        >
          <CardContent className="p-3.5 space-y-1">
            <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
              Outstanding AR / Debt
            </div>
            <div className="text-2xl font-black text-orange-400 tabular-nums">
              {portfolio.totalDebtLe.toLocaleString()} <span className="text-xs">LE</span>
            </div>
            <div className="text-[10px] text-muted-foreground">
              Across {portfolio.debtors.length} member(s)
            </div>
          </CardContent>
        </Card>

        <Card
          role="button"
          tabIndex={0}
          onClick={() => {
            setTrackerMode('table');
            setActiveTab('win_back');
            setVisibleLimit(40);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              setTrackerMode('table');
              setActiveTab('win_back');
              setVisibleLimit(40);
            }
          }}
          className="border-sky-500/30 bg-sky-500/5 cursor-pointer hover:ring-1 hover:ring-sky-500/50 transition"
        >
          <CardContent className="p-3.5 space-y-1">
            <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
              Retention Watch
            </div>
            <div className="text-2xl font-black text-sky-400 tabular-nums">
              {portfolio.atRiskInactive.length + portfolio.recentlyExpired.length}
            </div>
            <div className="text-[10px] text-muted-foreground">
              {portfolio.atRiskInactive.length} inactive · {portfolio.recentlyExpired.length} expired
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Top-Level Radar vs Table Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-xl border bg-muted/50 p-1 gap-1">
          <button
            type="button"
            onClick={() => setTrackerMode('radar')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
              trackerMode === 'radar'
                ? 'bg-background text-foreground shadow-xs'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            3-Lane Retention &amp; Ghost Radar
          </button>
          <button
            type="button"
            onClick={() => setTrackerMode('table')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
              trackerMode === 'table'
                ? 'bg-background text-foreground shadow-xs'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            Full Portfolio Table
          </button>
        </div>
      </div>

      {/* Smart Filters Bar (same controls as Today's Calls + Expiration Month/Range Picker) */}
      <SalesSmartFiltersBar
        filters={smartFilters}
        onChange={(next) => {
          setSmartFilters(next);
          if (hasActiveExpiryFilter(next) && trackerMode === 'radar') {
            setTrackerMode('table');
          }
          setVisibleLimit(40);
        }}
        sources={filterMeta.sources}
        branches={filterMeta.branches}
        statuses={filterMeta.statuses}
        showExpiryFilter={true}
        collapsible={true}
        open={showFilters}
        onToggleOpen={() => setShowFilters((v) => !v)}
      />

      {trackerMode === 'radar' ? (
        <RetentionRadarPanel
          allClients={allClients}
          attendances={attendances}
          repUser={repUser}
          policy={salesPolicy}
          onOpenProfile={onOpenMemberProfile}
        />
      ) : (
        <>
      {/* Sub-Tabs */}
      <div className="flex flex-wrap gap-2">
        {tabItems.map((tab) => {
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setActiveTab(tab.id);
                setVisibleLimit(40);
              }}
              className={`px-3 py-2 rounded-xl border text-xs font-bold flex items-center gap-1.5 cursor-pointer transition ${
                isActive
                  ? 'bg-primary text-primary-foreground border-transparent shadow-xs'
                  : `bg-card border-border text-muted-foreground hover:text-foreground`
              }`}
            >
              {tab.icon}
              <span>{tab.label}</span>
              <Badge
                variant="secondary"
                className={`text-[10px] font-mono px-1.5 py-0 ${
                  isActive ? 'bg-black/20 text-white' : ''
                }`}
              >
                {tab.rows.length}
              </Badge>
            </button>
          );
        })}
      </div>

      {/* Search + Export */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="relative flex-1 min-w-[220px] max-w-md">
          <Search className="h-4 w-4 absolute left-3 top-2.5 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search member name, #ID, phone, package..."
            className="h-9 pl-9 text-xs"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {onLaunchDialer && (activeTab === 'win_back' || activeTab === 'expiring_14d') && (
            <Button
              type="button"
              size="sm"
              disabled={filteredRows.length === 0}
              onClick={() => onLaunchDialer(activeTab === 'win_back' ? 'expired' : 'expiring')}
              className="bg-gradient-to-r from-orange-600 to-amber-600 hover:from-orange-700 hover:to-amber-700 text-white font-bold text-xs gap-1.5"
            >
              <Zap className="h-3.5 w-3.5" />
              {activeTab === 'win_back'
                ? `Power-Dial Expired (${filteredRows.length})`
                : `Power-Dial Expiring (${filteredRows.length})`}
            </Button>
          )}
          <Button type="button" variant="outline" size="sm" onClick={handleExportCsv}>
            <Download className="h-3.5 w-3.5 mr-1.5" />
            Export Portfolio CSV
          </Button>
        </div>
      </div>

      {/* Member Cards */}
      <div className="space-y-2.5">
        {filteredRows.length === 0 ? (
          <Card>
            <CardContent className="p-10 text-center text-xs text-muted-foreground">
              No members match this portfolio filter.
            </CardContent>
          </Card>
        ) : (
          filteredRows.slice(0, visibleLimit).map((row) => {
            const c = row.client;
            const profileHref = buildMemberProfileHref(c.id);
            return (
              <Card key={c.id} className="sales-card-perf border-border/80">
                <CardContent className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <a
                        href={profileHref}
                        onClick={(e) => handleSpaAnchorClick(e, () => onOpenMemberProfile(c.id))}
                        title="Open member profile (Ctrl+Click for new tab)"
                        className="font-extrabold text-sm text-foreground hover:underline no-underline"
                      >
                        {c.name || 'Member'}
                      </a>
                      <a
                        href={profileHref}
                        onClick={(e) => handleSpaAnchorClick(e, () => onOpenMemberProfile(c.id))}
                        title="Open member profile (Ctrl+Click for new tab)"
                        className="no-underline"
                      >
                        <Badge variant="outline" className="font-mono text-[10px] hover:border-primary cursor-pointer">
                          #{c.memberId || c.barcode || c.id}
                        </Badge>
                      </a>
                      <Badge variant="outline" className={`text-[10px] ${activeTabDef.accentClass}`}>
                        {row.healthTag}
                      </Badge>
                      {row.balanceDueLe > 0 && (
                        <Badge className="bg-orange-500/20 text-orange-400 border-orange-500/40 text-[10px] font-mono">
                          Debt: {row.balanceDueLe.toLocaleString()} LE
                        </Badge>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                      <span className="font-mono text-foreground font-semibold">
                        {c.phone || 'No phone'}
                      </span>
                      <span>{c.packageType || 'Membership'}</span>
                      {c.membershipExpiry && (
                        <a
                          href={profileHref}
                          onClick={(e) => handleSpaAnchorClick(e, () => onOpenMemberProfile(c.id))}
                          title="Open member profile to view or renew expiry (Ctrl+Click for new tab)"
                          className="inline-flex items-center rounded-md border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 text-[11px] font-semibold text-amber-400 hover:bg-amber-500/20 no-underline cursor-pointer"
                        >
                          Expiry: {safeFormatDate(c.membershipExpiry, 'MMM d, yyyy')}
                        </a>
                      )}
                      <span className="text-emerald-400 font-semibold font-mono">
                        LTV: {row.ltvLe.toLocaleString()} LE
                      </span>
                      {row.daysSinceCheckIn !== null && (
                        <span>Last visit: {row.daysSinceCheckIn}d ago</span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <Button
                      type="button"
                      size="sm"
                      className="h-8 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold"
                      onClick={() =>
                        openClickToCallModal({
                          clientId: c.id,
                          memberId: c.memberId,
                          name: c.name || 'Member',
                          phone: c.phone || '',
                          branch: c.branch,
                          packageType: c.packageType,
                          status: c.status,
                        })
                      }
                    >
                      <Phone className="h-3.5 w-3.5 mr-1" /> Call
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-8 text-xs text-emerald-400 border-emerald-500/40"
                      onClick={() => handleSendWhatsApp(row)}
                    >
                      <MessageCircle className="h-3.5 w-3.5 mr-1" /> WhatsApp ({lang.toUpperCase()})
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-8 text-xs"
                      onClick={() => onOpenMemberProfile(c.id)}
                    >
                      <ExternalLink className="h-3.5 w-3.5 mr-1" /> Profile
                    </Button>
                  </div>
                </CardContent>
              </Card>
            );
          })
        )}

        {filteredRows.length > visibleLimit && (
          <div className="flex justify-center pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setVisibleLimit((v) => v + 40)}
            >
              Show More ({filteredRows.length - visibleLimit} remaining)
            </Button>
          </div>
        )}
      </div>
        </>
      )}
    </div>
  );
};

export default SalesMemberTrackerPanel;
