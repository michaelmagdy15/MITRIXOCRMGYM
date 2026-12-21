import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Clock,
  Download,
  Flame,
  History,
  Lock,
  Megaphone,
  Monitor,
  MousePointerClick,
  Pause,
  Play,
  RefreshCw,
  Search,
  ShieldAlert,
  Smartphone,
  Tablet,
  Users,
  Zap,
} from 'lucide-react';
import { collection, getDocs, limit, orderBy, query } from 'firebase/firestore';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { db, getTenantId } from '../firebase';
import { useAuth } from '../contexts/AuthContext';
import { useSettings } from '../contexts/SettingsContext';
import { useAppData } from '../context';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { toast } from 'sonner';
import { isValidMetaPixelId, sendMetaPixelTestEvent } from '../services/metaPixelService';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
  aggregateTelemetrySnapshot,
  buildGoogleOfflineConversionsCsv,
  buildMetaCapiPayload,
  canAccessLiveTelemetry,
  getCairoDayKey,
  getLiveTelemetryOwnerLabel,
  normalizeTelemetryTenant,
  type CrmAuditLogInput,
  type LiveTelemetryEventBatch,
  type LiveTelemetrySession,
  type TelemetryAudience,
  type TelemetryDeviceType,
  type UnifiedLogKind,
} from '../services/liveTelemetryService';

type TelemetryTab = 'radar' | 'media' | 'staff' | 'features' | 'perf' | 'logs';
type TimeRange = 'live' | 'today' | '7d';
type RadarFilter = 'all' | 'online' | 'visitor' | 'member' | 'staff' | 'coach' | 'mobile' | 'desktop';
type LogFilter = 'all' | 'audit' | 'click' | 'screen' | 'issues';

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

const TOOLTIP_STYLE = {
  backgroundColor: '#121212',
  border: '1px solid #2a2a2a',
  borderRadius: '10px',
  fontSize: '12px',
  color: '#f5f5f5',
};

function formatRelative(ts: number, nowMs: number): string {
  if (!ts) return 'Never';
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 45) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return new Date(ts).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
}

function formatClock(ts: number): string {
  if (!ts) return '—';
  try {
    return new Date(ts).toLocaleString('en-GB', {
      timeZone: 'Africa/Cairo',
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
  } catch {
    return new Date(ts).toISOString().slice(11, 19);
  }
}

function formatMs(ms: number): string {
  if (!ms || ms <= 0) return '—';
  return ms >= 1000 ? `${(ms / 1000).toFixed(2)}s` : `${ms}ms`;
}

function csvCell(v: unknown): string {
  const s = String(v ?? '');
  return `"${s.replace(/"/g, '""')}"`;
}

function triggerCsvDownload(filename: string, headers: string[], rows: unknown[][]): void {
  const csv = [headers.map(csvCell).join(','), ...rows.map((r) => r.map(csvCell).join(','))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function DeviceIcon({ type }: { type: TelemetryDeviceType }) {
  if (type === 'mobile') return <Smartphone className="h-3.5 w-3.5 text-emerald-400 shrink-0" />;
  if (type === 'tablet') return <Tablet className="h-3.5 w-3.5 text-sky-400 shrink-0" />;
  return <Monitor className="h-3.5 w-3.5 text-amber-400 shrink-0" />;
}

function logBadgeClass(kind: UnifiedLogKind): string {
  if (kind === 'audit') return 'bg-purple-500/15 text-purple-300 border-purple-500/35';
  if (kind === 'error' || kind === 'api_error') return 'bg-rose-500/15 text-rose-300 border-rose-500/35';
  if (kind === 'rage_click' || kind === 'dead_click') return 'bg-orange-500/15 text-orange-300 border-orange-500/35';
  if (kind === 'funnel' || kind === 'form_abandon') return 'bg-amber-500/15 text-amber-300 border-amber-500/35';
  if (kind === 'click') return 'bg-sky-500/15 text-sky-300 border-sky-500/35';
  return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35';
}

interface LiveTelemetryDashboardProps {
  tenant?: string;
}

export const LiveTelemetryDashboard: React.FC<LiveTelemetryDashboardProps> = ({ tenant }) => {
  const { currentUser } = useAuth();
  const { storefrontConfig, updateStorefrontConfig } = useSettings();
  const { allClients = [], payments = [] } = useAppData();
  const resolvedTenant = tenant || getTenantId();
  const allowed = canAccessLiveTelemetry(currentUser?.email, resolvedTenant);
  const ownerLabel = getLiveTelemetryOwnerLabel(resolvedTenant);
  const isStrikeTenant = normalizeTelemetryTenant(resolvedTenant) === 'strike';

  const [sessions, setSessions] = useState<LiveTelemetrySession[]>([]);
  const [batches, setBatches] = useState<LiveTelemetryEventBatch[]>([]);
  const [auditLogs, setAuditLogs] = useState<CrmAuditLogInput[]>([]);
  const [staffDirectory, setStaffDirectory] = useState<
    Array<{ id: string; name?: string; email?: string; role?: string }>
  >([]);
  const [loading, setLoading] = useState(true);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number>(Date.now());
  const [isLive, setIsLive] = useState(true);
  const [activeTab, setActiveTab] = useState<TelemetryTab>('radar');
  const [timeRange, setTimeRange] = useState<TimeRange>('today');
  const [radarFilter, setRadarFilter] = useState<RadarFilter>('all');
  const [search, setSearch] = useState('');
  const [featureAudience, setFeatureAudience] = useState<'all' | TelemetryAudience>('all');
  const [featureDevice, setFeatureDevice] = useState<'all' | 'mobile' | 'desktop'>('all');
  const [logFilter, setLogFilter] = useState<LogFilter>('all');
  const [logSearch, setLogSearch] = useState('');
  const [selectedSession, setSelectedSession] = useState<LiveTelemetrySession | null>(null);
  const [campaignSpend, setCampaignSpend] = useState<Record<string, string>>({});
  const [pixelIdDraft, setPixelIdDraft] = useState<string>('');
  const [pixelEnabledDraft, setPixelEnabledDraft] = useState<boolean>(false);
  const [pixelTestCodeDraft, setPixelTestCodeDraft] = useState<string>('');
  const [whatsappLeadDraft, setWhatsappLeadDraft] = useState<string>('');
  const [savingPixel, setSavingPixel] = useState<boolean>(false);

  useEffect(() => {
    const mkt = storefrontConfig?.marketing;
    setPixelIdDraft(mkt?.metaPixelId || '');
    setPixelEnabledDraft(Boolean(mkt?.metaPixelEnabled));
    setPixelTestCodeDraft(mkt?.metaTestEventCode || '');
    setWhatsappLeadDraft(mkt?.whatsappLeadNumber || '');
  }, [
    storefrontConfig?.marketing?.metaPixelId,
    storefrontConfig?.marketing?.metaPixelEnabled,
    storefrontConfig?.marketing?.metaTestEventCode,
    storefrontConfig?.marketing?.whatsappLeadNumber,
  ]);

  const handleSaveMetaPixel = async () => {
    const cleanId = pixelIdDraft.trim();
    if (pixelEnabledDraft && !isValidMetaPixelId(cleanId)) {
      toast.error('Please enter a valid numeric Meta Pixel ID (8–20 digits).');
      return;
    }
    setSavingPixel(true);
    try {
      await updateStorefrontConfig({
        marketing: {
          ...storefrontConfig?.marketing,
          metaPixelId: cleanId,
          metaPixelEnabled: pixelEnabledDraft,
          metaTestEventCode: pixelTestCodeDraft.trim(),
          whatsappLeadNumber: whatsappLeadDraft.trim(),
        },
      });
      toast.success(
        pixelEnabledDraft
          ? `Meta Pixel ${cleanId} saved and active on your storefront.`
          : 'Meta Pixel settings saved (tracking paused).'
      );
    } catch (err: any) {
      toast.error(err?.message || 'Failed to save Meta Pixel settings.');
    } finally {
      setSavingPixel(false);
    }
  };

  const handleSendPixelTest = () => {
    const cleanId = pixelIdDraft.trim();
    if (!isValidMetaPixelId(cleanId)) {
      toast.error('Enter a valid numeric Meta Pixel ID (8–20 digits) first.');
      return;
    }
    const res = sendMetaPixelTestEvent(cleanId, pixelTestCodeDraft.trim() || undefined);
    if (res.sent) {
      toast.success(`Test Lead event sent (ID: ${res.eventId}). Check Meta Events Manager → Test Events.`);
    } else {
      toast.error('Could not dispatch test event.');
    }
  };

  const fetchTelemetry = useCallback(async () => {
    if (!allowed) return;
    try {
      const fetchAuditSafe = async () => {
        try {
          return await getDocs(
            query(collection(db, 'auditLogs'), orderBy('timestamp', 'desc'), limit(250))
          );
        } catch {
          return await getDocs(query(collection(db, 'auditLogs'), limit(250)));
        }
      };

      const [sessSnap, evSnap, usersSnap, auditSnap] = await Promise.all([
        getDocs(query(collection(db, 'live_telemetry_sessions'), orderBy('lastSeenAt', 'desc'), limit(300))),
        getDocs(query(collection(db, 'live_telemetry_events'), orderBy('createdAt', 'desc'), limit(350))),
        getDocs(collection(db, 'users')),
        fetchAuditSafe().catch(() => null),
      ]);

      setSessions(
        sessSnap.docs.map((d) => ({ ...(d.data() as LiveTelemetrySession), id: d.id }))
      );
      setBatches(
        evSnap.docs.map((d) => ({ ...(d.data() as LiveTelemetryEventBatch), id: d.id }))
      );
      setStaffDirectory(
        usersSnap.docs.map((d) => {
          const data = d.data() as Record<string, unknown>;
          return {
            id: d.id,
            name: String(data.name || ''),
            email: String(data.email || ''),
            role: String(data.role || ''),
          };
        })
      );
      if (auditSnap) {
        setAuditLogs(
          auditSnap.docs.map((d) => ({ ...(d.data() as Record<string, unknown>), id: d.id })) as CrmAuditLogInput[]
        );
      }
      setLastUpdatedAt(Date.now());
    } catch (err) {
      console.warn('[LiveTelemetry] fetch error:', err);
    } finally {
      setLoading(false);
    }
  }, [allowed]);

  useEffect(() => {
    if (!allowed) return;
    void fetchTelemetry();
  }, [allowed, fetchTelemetry]);

  useEffect(() => {
    if (!allowed || !isLive) return;
    const timer = window.setInterval(() => {
      void fetchTelemetry();
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [allowed, isLive, fetchTelemetry]);

  const { scopedSessions, scopedBatches, scopedAuditLogs } = useMemo(() => {
    const now = Date.now();
    const todayKey = getCairoDayKey(now);
    const cutoff7d = now - 7 * 24 * 60 * 60 * 1000;
    const cutoffLive = now - 2 * 60 * 1000;

    const sFilter = (s: LiveTelemetrySession) => {
      if (timeRange === 'live') return (s.lastSeenAt || 0) >= cutoffLive;
      if (timeRange === 'today') return s.dayKey === todayKey;
      return (s.lastSeenAt || 0) >= cutoff7d;
    };
    const bFilter = (b: LiveTelemetryEventBatch) => {
      if (timeRange === 'live') return (b.createdAt || 0) >= cutoffLive;
      if (timeRange === 'today') return b.dayKey === todayKey;
      return (b.createdAt || 0) >= cutoff7d;
    };
    const aFilter = (a: CrmAuditLogInput) => {
      const ts = typeof a.timestamp === 'number' ? a.timestamp : Date.parse(String(a.timestamp || ''));
      if (!Number.isFinite(ts)) return false;
      if (timeRange === 'live') return ts >= cutoffLive;
      if (timeRange === 'today') return getCairoDayKey(ts) === todayKey;
      return ts >= cutoff7d;
    };

    return {
      scopedSessions: sessions.filter(sFilter),
      scopedBatches: batches.filter(bFilter),
      scopedAuditLogs: auditLogs.filter(aFilter),
    };
  }, [sessions, batches, auditLogs, timeRange]);

  const snapshot = useMemo(
    () =>
      aggregateTelemetrySnapshot(
        scopedSessions,
        scopedBatches,
        lastUpdatedAt,
        staffDirectory,
        scopedAuditLogs,
        allClients,
        payments
      ),
    [scopedSessions, scopedBatches, lastUpdatedAt, staffDirectory, scopedAuditLogs, allClients, payments]
  );

  const metaCapiEvents = useMemo(
    () => buildMetaCapiPayload(sessions, payments),
    [sessions, payments]
  );
  const googleOfflineExport = useMemo(
    () => buildGoogleOfflineConversionsCsv(sessions, payments),
    [sessions, payments]
  );

  const handleExportMetaCapi = () => {
    const blob = new Blob([JSON.stringify(metaCapiEvents, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `meta-capi-conversions-${getCairoDayKey()}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleExportGoogleOffline = () => {
    const blob = new Blob([googleOfflineExport.csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `google-offline-conversions-${getCairoDayKey()}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const featureSnapshot = useMemo(() => {
    const filteredBatches = scopedBatches.filter((b) => {
      if (featureAudience !== 'all' && b.audience !== featureAudience) return false;
      if (featureDevice === 'mobile' && b.deviceType !== 'mobile' && b.deviceType !== 'tablet') {
        return false;
      }
      if (featureDevice === 'desktop' && b.deviceType !== 'desktop') return false;
      return true;
    });
    return aggregateTelemetrySnapshot(scopedSessions, filteredBatches, lastUpdatedAt, staffDirectory, []);
  }, [scopedSessions, scopedBatches, featureAudience, featureDevice, lastUpdatedAt, staffDirectory]);

  const filteredRadar = useMemo(() => {
    const q = search.trim().toLowerCase();
    return snapshot.allSessionsSorted.filter((s) => {
      if (radarFilter === 'online' && lastUpdatedAt - (s.lastSeenAt || 0) > 120_000) return false;
      if (radarFilter === 'visitor' && s.audience !== 'visitor') return false;
      if (radarFilter === 'member' && s.audience !== 'member') return false;
      if (radarFilter === 'staff' && s.audience !== 'staff') return false;
      if (radarFilter === 'coach' && s.audience !== 'coach') return false;
      if (radarFilter === 'mobile' && s.deviceType !== 'mobile' && s.deviceType !== 'tablet') {
        return false;
      }
      if (radarFilter === 'desktop' && s.deviceType !== 'desktop') return false;
      if (q) {
        const hay = `${s.userName} ${s.email} ${s.role} ${s.currentScreen} ${s.os} ${s.browser} ${s.attribution?.utmCampaign || ''} ${s.attribution?.channel || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [snapshot.allSessionsSorted, radarFilter, search, lastUpdatedAt]);

  const filteredLogs = useMemo(() => {
    const q = logSearch.trim().toLowerCase();
    return snapshot.unifiedLogs.filter((entry) => {
      if (logFilter === 'audit' && entry.kind !== 'audit') return false;
      if (logFilter === 'click' && entry.kind !== 'click') return false;
      if (logFilter === 'screen' && entry.kind !== 'screen') return false;
      if (logFilter === 'issues' && entry.kind !== 'error' && entry.kind !== 'rage_click') {
        return false;
      }
      if (q) {
        const hay = `${entry.userName} ${entry.role} ${entry.screenOrEntity} ${entry.summary} ${entry.details} ${entry.channel || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [snapshot.unifiedLogs, logFilter, logSearch]);

  const selectedJourney = useMemo(() => {
    if (!selectedSession) return [];
    const events: Array<{ ts: number; type: string; label: string; screen: string; detail: string }> = [];
    for (const b of batches) {
      if (b.userId !== selectedSession.userId) continue;
      for (const ev of b.events || []) {
        events.push({
          ts: Number(ev.ts || b.createdAt || 0),
          type: ev.type,
          label: ev.label,
          screen: ev.screen,
          detail: ev.errorMsg || (ev.dwellMs ? `${Math.round(ev.dwellMs / 1000)}s dwell` : ev.loadMs ? `${ev.loadMs}ms load` : ''),
        });
      }
    }
    return events.sort((a, b) => b.ts - a.ts).slice(0, 80);
  }, [selectedSession, batches]);

  const handleExportCsv = () => {
    if (activeTab === 'media') {
      triggerCsvDownload(
        `telemetry-campaigns-${getCairoDayKey()}.csv`,
        ['Campaign', 'Channel', 'Source', 'Medium', 'Creative', 'Sessions', 'Unique Users', 'Click IDs', 'Package Views', 'Payment Views', 'Est. Conv %', 'Ad Spend (EGP)', 'Est. CPL/CAC'],
        snapshot.mediaBuying.campaigns.map((c) => {
          const spend = Number(campaignSpend[c.key] || 0);
          const cpa = spend > 0 && c.paymentViews > 0 ? Math.round(spend / c.paymentViews) : '';
          return [c.campaign, c.channel, c.source, c.medium, c.content, c.sessions, c.uniqueUsers, c.clickIds, c.packageViews, c.paymentViews, `${c.convPct}%`, spend || '', cpa];
        })
      );
      return;
    }
    triggerCsvDownload(
      `telemetry-audit-history-${getCairoDayKey()}.csv`,
      ['Timestamp (Cairo)', 'Type', 'User', 'Role/Branch', 'Device', 'Screen/Entity', 'Summary', 'Details', 'Channel'],
      filteredLogs.map((l) => [formatClock(l.ts), l.kind, l.userName, l.role, l.deviceLabel, l.screenOrEntity, l.summary, l.details, l.channel || ''])
    );
  };

  if (!allowed) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center p-6">
        <Card className="max-w-md w-full border-rose-500/40 bg-rose-500/5">
          <CardHeader className="text-center space-y-2">
            <div className="mx-auto h-12 w-12 rounded-2xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center">
              <Lock className="h-6 w-6 text-rose-400" />
            </div>
            <CardTitle className="text-lg">Restricted — Owner Telemetry Only</CardTitle>
            <CardDescription>
              This live surveillance dashboard is strictly locked to {isStrikeTenant ? 'Magd Gallab and Michael' : 'Fadi and Michael'}. Your account does not have permission to view this screen.
            </CardDescription>
          </CardHeader>
        </Card>
      </div>
    );
  }

  const activeStaffCount = snapshot.staffActivityRows.filter((r) => r.activeToday).length;
  const totalStaffCount = snapshot.staffActivityRows.length;

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-xl sm:text-2xl font-black tracking-tight flex items-center gap-2">
              <Activity className="h-6 w-6 text-emerald-400" />
              Live Telemetry &amp; Surveillance
            </h1>
            <Badge className="bg-emerald-500/15 text-emerald-400 border-emerald-500/35 text-[10px] font-bold gap-1.5">
              <span className={`h-2 w-2 rounded-full ${isLive ? 'bg-emerald-400 animate-pulse' : 'bg-muted-foreground'}`} />
              {isLive ? 'LIVE · 15s' : 'PAUSED'}
            </Badge>
            <Badge variant="outline" className="text-[10px] gap-1 border-amber-500/40 text-amber-400">
              <Lock className="h-3 w-3" />
              {ownerLabel}
            </Badge>
          </div>
          <p className="text-xs sm:text-sm text-muted-foreground">
            Enterprise live radar, media-buying UTM &amp; funnel attribution, rage-click alerts, shared-account anomaly checks, and unified CRM audit logs.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <div className="inline-flex rounded-xl border border-border bg-muted/40 p-1 gap-1">
            {(
              [
                { id: 'live', label: 'Live' },
                { id: 'today', label: 'Today' },
                { id: '7d', label: '7 Days' },
              ] as const
            ).map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => setTimeRange(r.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                  timeRange === r.id
                    ? 'bg-background text-foreground shadow-sm border border-border/80'
                    : 'text-muted-foreground hover:text-foreground border border-transparent'
                }`}
              >
                {r.label}
              </button>
            ))}
          </div>

          <Button type="button" variant="outline" size="sm" onClick={handleExportCsv} className="h-9 text-xs font-bold gap-1.5">
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={() => setIsLive((v) => !v)} className="h-9 text-xs font-bold gap-1.5">
            {isLive ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            {isLive ? 'Pause' : 'Resume'}
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={() => void fetchTelemetry()} className="h-9 text-xs font-bold gap-1.5">
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
        </div>
      </div>

      {/* Shared-Account Anomaly Alert Banner */}
      {snapshot.sharedAccountAlerts.length > 0 && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
          <div className="flex items-start gap-2.5">
            <ShieldAlert className="h-4 w-4 text-rose-400 shrink-0 mt-0.5" />
            <div>
              <span className="font-bold text-rose-300">
                Shared-Account Alert: {snapshot.sharedAccountAlerts.length} staff account(s) active on multiple devices within 15 min
              </span>
              <div className="text-rose-200/80 mt-0.5">
                {snapshot.sharedAccountAlerts
                  .map((a) => `${a.userName} (${a.deviceCount} devices: ${a.devices.join(' / ')})`)
                  .join(' · ')}
              </div>
            </div>
          </div>
          <Button type="button" size="sm" variant="outline" onClick={() => setActiveTab('staff')} className="h-8 text-xs border-rose-500/40 text-rose-300 shrink-0">
            Inspect Staff
          </Button>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-2.5 sm:gap-3">
        <Card className="border-emerald-500/30 bg-emerald-500/5">
          <CardContent className="p-3.5 space-y-1">
            <div className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground flex items-center justify-between">
              Online Now
              <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
            </div>
            <div className="text-2xl font-black tabular-nums text-emerald-400">{snapshot.onlineNow}</div>
            <div className="text-[11px] text-muted-foreground">Active in last 2 min</div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-3.5 space-y-1">
            <div className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground flex items-center justify-between">
              Active / Stickiness
              <Users className="h-3.5 w-3.5 text-sky-400" />
            </div>
            <div className="text-2xl font-black tabular-nums">{snapshot.activeToday}</div>
            <div className="text-[11px] text-muted-foreground">
              {snapshot.byAudience.visitor || 0}V · {snapshot.byAudience.member}M · {snapshot.byAudience.staff}S · {snapshot.byAudience.coach}C
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-3.5 space-y-1">
            <div className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground flex items-center justify-between">
              Mobile vs PC
              <Smartphone className="h-3.5 w-3.5 text-emerald-400" />
            </div>
            <div className="text-2xl font-black tabular-nums">
              {snapshot.mobileCount + snapshot.tabletCount} <span className="text-sm font-semibold text-muted-foreground">/ {snapshot.desktopCount}</span>
            </div>
            <div className="text-[11px] text-muted-foreground">App/Phone vs Desktop</div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-3.5 space-y-1">
            <div className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground flex items-center justify-between">
              Ad Attribution
              <Megaphone className="h-3.5 w-3.5 text-amber-400" />
            </div>
            <div className="text-2xl font-black tabular-nums">{snapshot.mediaBuying.attributionCoveragePct}%</div>
            <div className="text-[11px] text-muted-foreground">
              {snapshot.mediaBuying.clickIdCount} click IDs captured
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-3.5 space-y-1">
            <div className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground flex items-center justify-between">
              Avg Load Speed
              <Zap className="h-3.5 w-3.5 text-purple-400" />
            </div>
            <div className="text-2xl font-black tabular-nums">{formatMs(snapshot.avgLoadMs)}</div>
            <div className="text-[11px] text-muted-foreground">
              Mob {formatMs(snapshot.avgMobileLoadMs)} · PC {formatMs(snapshot.avgDesktopLoadMs)}
            </div>
          </CardContent>
        </Card>

        <Card className={snapshot.totalErrors + snapshot.totalRageClicks > 0 ? 'border-rose-500/40 bg-rose-500/5' : ''}>
          <CardContent className="p-3.5 space-y-1">
            <div className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground flex items-center justify-between">
              Errors / Rage
              <Flame className={`h-3.5 w-3.5 ${snapshot.totalErrors + snapshot.totalRageClicks > 0 ? 'text-rose-400' : 'text-muted-foreground'}`} />
            </div>
            <div className={`text-2xl font-black tabular-nums ${snapshot.totalErrors + snapshot.totalRageClicks > 0 ? 'text-rose-400' : ''}`}>
              {snapshot.totalErrors} <span className="text-sm font-semibold text-orange-400">/ {snapshot.totalRageClicks}</span>
            </div>
            <div className="text-[11px] text-muted-foreground">
              {snapshot.unifiedLogs.length} logs · {snapshot.totalClicks} clicks
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Sub-Navigation Tabs */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="inline-flex flex-wrap rounded-xl border border-border bg-muted/40 p-1 gap-1">
          {(
            [
              { id: 'radar', label: 'Live Radar', icon: Activity },
              { id: 'media', label: 'Media Buying & Ads', icon: Megaphone },
              { id: 'staff', label: `Staff (${activeStaffCount}/${totalStaffCount})`, icon: Users },
              { id: 'features', label: 'Features & Clicks', icon: MousePointerClick },
              { id: 'perf', label: `Issues (${snapshot.totalErrors + snapshot.totalRageClicks})`, icon: AlertTriangle },
              { id: 'logs', label: `Audit & History (${snapshot.unifiedLogs.length})`, icon: History },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                  activeTab === t.id
                    ? 'bg-background text-foreground shadow-sm border border-border/80'
                    : 'text-muted-foreground hover:text-foreground border border-transparent'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>
        <span className="text-[11px] text-muted-foreground inline-flex items-center gap-1">
          <Clock className="h-3 w-3" />
          Updated {formatRelative(lastUpdatedAt, Date.now())}
        </span>
      </div>

      {/* TAB 1: LIVE RADAR (CLICKABLE FOR USER JOURNEY REPLAY) */}
      {activeTab === 'radar' && (
        <Card>
          <CardHeader className="pb-3 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <CardTitle className="text-sm font-bold">Who Is Using the App or PC</CardTitle>
                <CardDescription className="text-xs">
                  Click any row to inspect that user’s full timestamped journey, clicks, attribution tags, and errors.
                </CardDescription>
              </div>
              <div className="relative w-full sm:w-64">
                <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search user, campaign, screen…"
                  className="pl-8 h-9 text-xs"
                />
              </div>
            </div>
            <div className="flex items-center gap-1.5 flex-wrap">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'online', label: 'Online Now' },
                  { id: 'visitor', label: 'Visitors' },
                  { id: 'member', label: 'Members' },
                  { id: 'staff', label: 'Staff' },
                  { id: 'coach', label: 'Coaches' },
                  { id: 'mobile', label: 'Mobile App' },
                  { id: 'desktop', label: 'PC / Desktop' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setRadarFilter(f.id)}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-bold border cursor-pointer transition-colors ${
                    radarFilter === f.id
                      ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-400'
                      : 'bg-muted/40 border-border text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </CardHeader>
          <CardContent className="p-0 overflow-x-auto">
            {filteredRadar.length === 0 ? (
              <div className="p-8 text-center text-xs text-muted-foreground">
                No telemetry sessions match this filter yet.
              </div>
            ) : (
              <table className="w-full text-xs">
                <thead className="border-y border-border bg-muted/30 text-[10px] uppercase tracking-wider text-muted-foreground">
                  <tr>
                    <th className="text-left px-4 py-2.5">User</th>
                    <th className="text-left px-3 py-2.5">Type</th>
                    <th className="text-left px-3 py-2.5">Device</th>
                    <th className="text-left px-3 py-2.5">Channel</th>
                    <th className="text-left px-3 py-2.5">Current Screen</th>
                    <th className="text-right px-3 py-2.5">Actions</th>
                    <th className="text-right px-3 py-2.5">Issues</th>
                    <th className="text-right px-4 py-2.5">Last Seen</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {filteredRadar.map((s) => {
                    const online = lastUpdatedAt - (s.lastSeenAt || 0) <= 120_000;
                    const issueSum = (s.errorsCount || 0) + (s.rageClicksCount || 0);
                    return (
                      <tr
                        key={s.id}
                        onClick={() => setSelectedSession(s)}
                        className="hover:bg-muted/30 cursor-pointer transition-colors"
                      >
                        <td className="px-4 py-2.5 font-semibold whitespace-nowrap">
                          <div className="flex items-center gap-2">
                            <span className={`h-2 w-2 rounded-full shrink-0 ${online ? 'bg-emerald-400 animate-pulse' : 'bg-muted-foreground/40'}`} />
                            <div>
                              <div className="text-foreground">{s.userName || s.email || s.userId}</div>
                              <div className="text-[10px] text-muted-foreground font-normal">{s.email}</div>
                            </div>
                          </div>
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <Badge variant="outline" className="text-[10px] capitalize">
                            {s.audience} · {s.role}
                          </Badge>
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <span className="inline-flex items-center gap-1.5">
                            <DeviceIcon type={s.deviceType} />
                            <span className="capitalize">{s.deviceType}</span>
                            <span className="text-muted-foreground">· {s.os}</span>
                          </span>
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap text-muted-foreground">
                          {s.attribution?.channel || 'Direct / App'}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-[11px] text-emerald-400 whitespace-nowrap">
                          {s.currentScreen || '—'}
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums">{s.actionsCount || 0}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums">
                          {issueSum > 0 ? <span className="text-rose-400 font-bold">{issueSum}</span> : <span className="text-muted-foreground">0</span>}
                        </td>
                        <td className="px-4 py-2.5 text-right text-muted-foreground whitespace-nowrap">
                          {formatRelative(s.lastSeenAt, lastUpdatedAt)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </CardContent>
        </Card>
      )}

      {/* TAB 2: MEDIA BUYING & ADS INTELLIGENCE */}
      {activeTab === 'media' && (
        <div className="space-y-4">
          {/* Meta Pixel & Lead Tracking Live Setup */}
          <Card className={pixelEnabledDraft && isValidMetaPixelId(pixelIdDraft) ? 'border-emerald-500/35 bg-emerald-500/5' : 'border-amber-500/35 bg-amber-500/5'}>
            <CardHeader className="pb-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle className="text-sm flex items-center gap-2">
                    <Megaphone className="h-4 w-4 text-emerald-400" />
                    Meta Pixel &amp; Lead Generation Tracking
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Paste your Meta Pixel ID to track PageView, ViewContent, AddToCart, InitiateCheckout, Lead &amp; Purchase automatically across the storefront.
                  </CardDescription>
                </div>
                <Badge
                  variant="outline"
                  className={
                    storefrontConfig?.marketing?.metaPixelEnabled && isValidMetaPixelId(storefrontConfig?.marketing?.metaPixelId)
                      ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-400 text-[10px] font-bold'
                      : 'border-amber-500/40 bg-amber-500/15 text-amber-400 text-[10px] font-bold'
                  }
                >
                  {storefrontConfig?.marketing?.metaPixelEnabled && isValidMetaPixelId(storefrontConfig?.marketing?.metaPixelId)
                    ? `Active · Pixel ${storefrontConfig.marketing.metaPixelId}`
                    : 'Not Connected'}
                </Badge>
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
                <div className="space-y-1">
                  <Label htmlFor="telemetry-pixel-id" className="text-[11px] font-bold">Meta Pixel ID (numeric)</Label>
                  <Input
                    id="telemetry-pixel-id"
                    value={pixelIdDraft}
                    onChange={(e) => setPixelIdDraft(e.target.value)}
                    placeholder="e.g. 123456789012345"
                    className="h-9 text-xs bg-background font-mono"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="telemetry-test-code" className="text-[11px] font-bold">Test Event Code (optional)</Label>
                  <Input
                    id="telemetry-test-code"
                    value={pixelTestCodeDraft}
                    onChange={(e) => setPixelTestCodeDraft(e.target.value)}
                    placeholder="e.g. TEST12345"
                    className="h-9 text-xs bg-background font-mono"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="telemetry-wa-lead" className="text-[11px] font-bold">WhatsApp Lead Number (optional)</Label>
                  <Input
                    id="telemetry-wa-lead"
                    value={whatsappLeadDraft}
                    onChange={(e) => setWhatsappLeadDraft(e.target.value)}
                    placeholder="e.g. 201001234567"
                    className="h-9 text-xs bg-background font-mono"
                  />
                </div>
                <div className="flex items-center justify-between gap-2 h-9 px-3 rounded-lg border bg-background">
                  <span className="text-xs font-semibold">Enable Pixel</span>
                  <Switch checked={pixelEnabledDraft} onCheckedChange={setPixelEnabledDraft} />
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button type="button" size="sm" disabled={savingPixel} onClick={handleSaveMetaPixel} className="h-8 text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white">
                  {savingPixel ? 'Saving…' : 'Save & Activate Pixel'}
                </Button>
                <Button type="button" size="sm" variant="outline" onClick={handleSendPixelTest} className="h-8 text-xs font-bold">
                  Send Test Event
                </Button>
                <span className="text-[11px] text-muted-foreground">
                  Events auto-fired: <strong>PageView</strong>, <strong>ViewContent</strong>, <strong>AddToCart</strong>, <strong>InitiateCheckout</strong>, <strong>Lead</strong>, <strong>CompleteRegistration</strong>, <strong>Purchase</strong>
                </span>
              </div>
            </CardContent>
          </Card>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm flex items-center gap-2">
                  <Megaphone className="h-4 w-4 text-amber-400" />
                  Traffic by Acquisition Channel
                </CardTitle>
                <CardDescription className="text-xs">
                  Auto-captured from UTM parameters, fbclid, gclid, ttclid &amp; referrer
                </CardDescription>
              </CardHeader>
              <CardContent className="h-60 px-2">
                {snapshot.mediaBuying.channels.length === 0 ? (
                  <div className="h-full flex items-center justify-center text-xs text-muted-foreground">
                    No sessions captured yet.
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={snapshot.mediaBuying.channels} layout="vertical" margin={{ left: 16, right: 20 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                      <XAxis type="number" allowDecimals={false} tick={{ fontSize: 10 }} />
                      <YAxis dataKey="label" type="category" width={115} tick={{ fontSize: 10 }} />
                      <Tooltip contentStyle={TOOLTIP_STYLE} itemStyle={{ color: '#f5f5f5' }} labelStyle={{ color: '#e2e8f0', fontWeight: 700 }} />
                      <Bar dataKey="count" name="Sessions" fill="#f59e0b" radius={[0, 6, 6, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm flex items-center gap-2">
                  <BarChart3 className="h-4 w-4 text-emerald-400" />
                  Conversion Funnel &amp; Drop-Off
                </CardTitle>
                <CardDescription className="text-xs">
                  Shows exactly where paid &amp; organic visitors leave the journey
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-2.5 pt-2">
                {snapshot.mediaBuying.funnel.map((step, idx) => (
                  <div key={step.step} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-foreground">{step.step}</span>
                      <span className="tabular-nums text-muted-foreground">
                        <strong className="text-foreground">{step.count}</strong> users · {step.pctOfTop}%
                        {idx > 0 && step.dropOffPct > 0 && (
                          <span className="text-rose-400 ml-1.5">(-{step.dropOffPct}% drop)</span>
                        )}
                      </span>
                    </div>
                    <div className="h-2.5 w-full rounded-full bg-muted overflow-hidden">
                      <div
                        className="h-full rounded-full bg-emerald-500 transition-all"
                        style={{ width: `${Math.max(step.count > 0 ? 4 : 0, step.pctOfTop)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm flex items-center gap-2">
                  <AlertTriangle className="h-4 w-4 text-rose-400" />
                  Where Visitors Stop (Drop-Off Screens)
                </CardTitle>
                <CardDescription className="text-xs">
                  Exact last screen seen for public visitors and members before leaving
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-2 pt-2">
                {snapshot.mediaBuying.exitScreens.length === 0 ? (
                  <div className="text-xs text-muted-foreground py-6 text-center">
                    No visitor exit screens recorded yet.
                  </div>
                ) : (
                  snapshot.mediaBuying.exitScreens.map((row) => (
                    <div key={row.label} className="space-y-1">
                      <div className="flex items-center justify-between text-xs gap-2">
                        <span className="font-mono text-[11px] text-foreground truncate">{row.label}</span>
                        <span className="tabular-nums text-muted-foreground whitespace-nowrap">
                          <strong className="text-foreground">{row.count}</strong> · {row.pct}%
                        </span>
                      </div>
                      <div className="h-2 w-full rounded-full bg-muted overflow-hidden">
                        <div
                          className="h-full rounded-full bg-rose-500/80 transition-all"
                          style={{ width: `${Math.max(4, row.pct)}%` }}
                        />
                      </div>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader className="pb-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle className="text-sm">Campaign &amp; Ad Creative Attribution (with Live CPL / CAC)</CardTitle>
                  <CardDescription className="text-xs">
                    Enter optional ad spend (EGP) per campaign to compute instant cost per payment-intent user.
                  </CardDescription>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  <Button type="button" size="sm" variant="outline" className="h-8 text-[11px] gap-1.5" onClick={handleExportMetaCapi}>
                    <Download className="h-3.5 w-3.5 text-sky-400" />
                    Meta CAPI JSON ({metaCapiEvents.length})
                  </Button>
                  <Button type="button" size="sm" variant="outline" className="h-8 text-[11px] gap-1.5" onClick={handleExportGoogleOffline}>
                    <Download className="h-3.5 w-3.5 text-emerald-400" />
                    Google Offline CSV ({googleOfflineExport.rowCount})
                  </Button>
                </div>
              </div>
            </CardHeader>
            <CardContent className="p-0 overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="border-y border-border bg-muted/30 text-[10px] uppercase tracking-wider text-muted-foreground">
                  <tr>
                    <th className="text-left px-4 py-2.5">Campaign</th>
                    <th className="text-left px-3 py-2.5">Channel</th>
                    <th className="text-left px-3 py-2.5">Creative (utm_content)</th>
                    <th className="text-right px-3 py-2.5">Sessions</th>
                    <th className="text-right px-3 py-2.5">Click IDs</th>
                    <th className="text-right px-3 py-2.5">Pkg Views</th>
                    <th className="text-right px-3 py-2.5">Payments</th>
                    <th className="text-right px-3 py-2.5">Ad Spend (EGP)</th>
                    <th className="text-right px-4 py-2.5">Est. CAC</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {snapshot.mediaBuying.campaigns.map((c) => {
                    const spend = Number(campaignSpend[c.key] || 0);
                    const cac = spend > 0 && c.paymentViews > 0 ? Math.round(spend / c.paymentViews) : 0;
                    return (
                      <tr key={c.key} className="hover:bg-muted/20">
                        <td className="px-4 py-2.5 font-semibold whitespace-nowrap">{c.campaign}</td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <Badge variant="outline" className="text-[10px]">{c.channel}</Badge>
                        </td>
                        <td className="px-3 py-2.5 font-mono text-[11px] text-muted-foreground">{c.content}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums">{c.sessions}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-amber-400">{c.clickIds}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums">{c.packageViews}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-emerald-400 font-bold">
                          {c.paymentViews} <span className="font-normal text-muted-foreground">({c.convPct}%)</span>
                        </td>
                        <td className="px-3 py-2 text-right">
                          <Input
                            type="number"
                            min={0}
                            placeholder="0"
                            value={campaignSpend[c.key] || ''}
                            onChange={(e) => setCampaignSpend((p) => ({ ...p, [c.key]: e.target.value }))}
                            className="h-7 w-24 ml-auto text-right text-xs"
                          />
                        </td>
                        <td className="px-4 py-2.5 text-right tabular-nums font-bold">
                          {cac > 0 ? `${cac.toLocaleString()} LE` : '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle className="text-sm">Peak Activity Hours Heatmap (Africa/Cairo)</CardTitle>
                  <CardDescription className="text-xs">
                    Focus paid ad budgets and WhatsApp drops on your hottest hours.
                  </CardDescription>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {snapshot.mediaBuying.topWindows.map((w) => (
                    <Badge key={w.label} className="bg-emerald-500/15 text-emerald-400 border-emerald-500/35 text-[10px]">
                      Peak: {w.label} ({w.count})
                    </Badge>
                  ))}
                </div>
              </div>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              <div className="min-w-[640px] space-y-1">
                <div className="grid grid-cols-[40px_repeat(24,1fr)] gap-0.5 text-[9px] text-muted-foreground text-center">
                  <div />
                  {Array.from({ length: 24 }, (_, h) => (
                    <div key={h}>{h % 3 === 0 ? `${h}h` : ''}</div>
                  ))}
                </div>
                {snapshot.mediaBuying.peakHoursHeatmap.map((row, dayIdx) => (
                  <div key={DAY_NAMES[dayIdx]} className="grid grid-cols-[40px_repeat(24,1fr)] gap-0.5 items-center">
                    <div className="text-[10px] font-semibold text-muted-foreground">{DAY_NAMES[dayIdx]}</div>
                    {row.map((val, hr) => {
                      const intensity =
                        snapshot.mediaBuying.maxHeatmapCell > 0
                          ? val / snapshot.mediaBuying.maxHeatmapCell
                          : 0;
                      const bg =
                        val === 0
                          ? 'bg-muted/35'
                          : intensity > 0.75
                          ? 'bg-emerald-400'
                          : intensity > 0.45
                          ? 'bg-emerald-500/75'
                          : intensity > 0.2
                          ? 'bg-emerald-600/50'
                          : 'bg-emerald-800/40';
                      return (
                        <div
                          key={hr}
                          title={`${DAY_NAMES[dayIdx]} ${String(hr).padStart(2, '0')}:00 — ${val} events`}
                          className={`h-5 rounded-sm ${bg}`}
                        />
                      );
                    })}
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* TAB 3: STAFF ADOPTION */}
      {activeTab === 'staff' && (
        <div className="space-y-4">
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-sm font-bold">Staff &amp; Coach System Adoption</CardTitle>
            <CardDescription className="text-xs">
              Every staff &amp; coach account vs. live telemetry logged today. Red rows show zero recorded activity.
            </CardDescription>
          </CardHeader>
          <CardContent className="p-0 overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="border-y border-border bg-muted/30 text-[10px] uppercase tracking-wider text-muted-foreground">
                <tr>
                  <th className="text-left px-4 py-2.5">Staff Member</th>
                  <th className="text-left px-3 py-2.5">Role</th>
                  <th className="text-left px-3 py-2.5">Status</th>
                  <th className="text-left px-3 py-2.5">Device</th>
                  <th className="text-left px-3 py-2.5">Last Screen</th>
                  <th className="text-right px-3 py-2.5">Screens</th>
                  <th className="text-right px-3 py-2.5">Clicks</th>
                  <th className="text-right px-3 py-2.5">Rage</th>
                  <th className="text-right px-4 py-2.5">Last Seen</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {snapshot.staffActivityRows.map((row) => (
                  <tr key={row.userId} className={`hover:bg-muted/20 ${!row.activeToday ? 'bg-rose-500/[0.03]' : ''}`}>
                    <td className="px-4 py-2.5 font-semibold whitespace-nowrap">
                      <div className="text-foreground">{row.name}</div>
                      <div className="text-[10px] text-muted-foreground font-normal">{row.email}</div>
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap"><Badge variant="outline" className="text-[10px]">{row.role}</Badge></td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      {row.isOnline ? (
                        <Badge className="bg-emerald-500/15 text-emerald-400 border-emerald-500/35 text-[10px]">Online</Badge>
                      ) : row.activeToday ? (
                        <Badge className="bg-sky-500/15 text-sky-400 border-sky-500/35 text-[10px]">Used Today</Badge>
                      ) : (
                        <Badge className="bg-rose-500/15 text-rose-400 border-rose-500/35 text-[10px]">No Activity</Badge>
                      )}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap text-muted-foreground">{row.deviceLabel}</td>
                    <td className="px-3 py-2.5 font-mono text-[11px]">{row.currentScreen}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{row.screensVisited}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums font-bold">{row.actionsCount}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-orange-400">{row.rageClicksCount || 0}</td>
                    <td className="px-4 py-2.5 text-right text-muted-foreground whitespace-nowrap">
                      {formatRelative(row.lastSeenAt, lastUpdatedAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-bold">Shift Activity vs. Output Score</CardTitle>
            <CardDescription className="text-xs">
              Compares active vs. idle minutes against actual clicks, calls, and payments recorded per staff member.
            </CardDescription>
          </CardHeader>
          <CardContent className="p-0 overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="border-y border-border bg-muted/30 text-[10px] uppercase tracking-wider text-muted-foreground">
                <tr>
                  <th className="text-left px-4 py-2.5">Staff Member</th>
                  <th className="text-left px-3 py-2.5">Role</th>
                  <th className="text-right px-3 py-2.5">Active Min</th>
                  <th className="text-right px-3 py-2.5">Idle Min</th>
                  <th className="text-right px-3 py-2.5">Actions</th>
                  <th className="text-right px-3 py-2.5">Payments</th>
                  <th className="text-right px-3 py-2.5">Calls</th>
                  <th className="text-right px-4 py-2.5">Score</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {snapshot.staffShiftScores.map((s) => (
                  <tr key={s.userId} className="hover:bg-muted/20">
                    <td className="px-4 py-2.5 font-semibold whitespace-nowrap">{s.userName}</td>
                    <td className="px-3 py-2.5 whitespace-nowrap"><Badge variant="outline" className="text-[10px]">{s.role}</Badge></td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-emerald-400">{s.activeMinutes}m</td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-muted-foreground">{s.idleMinutes}m</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{s.actions}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums font-bold">{s.paymentsLogged}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{s.callsLogged}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums">
                      <Badge className={s.efficiencyScore >= 60 ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/35' : s.efficiencyScore >= 25 ? 'bg-amber-500/15 text-amber-400 border-amber-500/35' : 'bg-rose-500/15 text-rose-400 border-rose-500/35'}>
                        {s.efficiencyScore}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
        </div>
      )}

      {/* TAB 4: FEATURES & CLICKS */}
      {activeTab === 'features' && (
        <div className="space-y-4">
          <div className="flex items-center gap-2 flex-wrap">
            {(['all', 'member', 'staff', 'coach'] as const).map((aud) => (
              <button
                key={aud}
                type="button"
                onClick={() => setFeatureAudience(aud)}
                className={`px-3 py-1.5 rounded-full text-[11px] font-bold border cursor-pointer capitalize ${
                  featureAudience === aud
                    ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-400'
                    : 'bg-muted/40 border-border text-muted-foreground hover:text-foreground'
                }`}
              >
                {aud === 'all' ? 'All Users' : `${aud}s`}
              </button>
            ))}
            <span className="text-muted-foreground text-xs">|</span>
            {(['all', 'mobile', 'desktop'] as const).map((dev) => (
              <button
                key={dev}
                type="button"
                onClick={() => setFeatureDevice(dev)}
                className={`px-3 py-1.5 rounded-full text-[11px] font-bold border cursor-pointer capitalize ${
                  featureDevice === dev
                    ? 'bg-amber-500/15 border-amber-500/40 text-amber-400'
                    : 'bg-muted/40 border-border text-muted-foreground hover:text-foreground'
                }`}
              >
                {dev === 'all' ? 'All Devices' : dev === 'mobile' ? 'Mobile App' : 'PC / Desktop'}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm flex items-center gap-2"><BarChart3 className="h-4 w-4 text-emerald-400" />Most Used Features</CardTitle>
              </CardHeader>
              <CardContent className="h-64 px-2">
                {featureSnapshot.topFeatures.length === 0 ? (
                  <div className="h-full flex items-center justify-center text-xs text-muted-foreground">No screen views recorded yet.</div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={featureSnapshot.topFeatures} layout="vertical" margin={{ left: 20, right: 20 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                      <XAxis type="number" allowDecimals={false} tick={{ fontSize: 10 }} />
                      <YAxis dataKey="label" type="category" width={110} tick={{ fontSize: 10 }} />
                      <Tooltip contentStyle={TOOLTIP_STYLE} itemStyle={{ color: '#f5f5f5' }} labelStyle={{ color: '#e2e8f0', fontWeight: 700 }} />
                      <Bar dataKey="count" name="Views" fill="#10b981" radius={[0, 6, 6, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm flex items-center gap-2"><MousePointerClick className="h-4 w-4 text-sky-400" />Most Clicked Buttons</CardTitle>
              </CardHeader>
              <CardContent className="h-64 px-2">
                {featureSnapshot.topButtons.length === 0 ? (
                  <div className="h-full flex items-center justify-center text-xs text-muted-foreground">No button clicks recorded yet.</div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={featureSnapshot.topButtons.slice(0, 8)} layout="vertical" margin={{ left: 20, right: 20 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                      <XAxis type="number" allowDecimals={false} tick={{ fontSize: 10 }} />
                      <YAxis dataKey="label" type="category" width={125} tick={{ fontSize: 10 }} />
                      <Tooltip contentStyle={TOOLTIP_STYLE} itemStyle={{ color: '#f5f5f5' }} labelStyle={{ color: '#e2e8f0', fontWeight: 700 }} />
                      <Bar dataKey="count" name="Clicks" fill="#38bdf8" radius={[0, 6, 6, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm flex items-center gap-2">
                  <AlertTriangle className="h-4 w-4 text-rose-400" />
                  Where Visitors Stop (Drop-Off Screens)
                </CardTitle>
                <CardDescription className="text-xs">
                  Exact last screen seen for public visitors and members before leaving
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-2 pt-2">
                {snapshot.mediaBuying.exitScreens.length === 0 ? (
                  <div className="text-xs text-muted-foreground py-6 text-center">
                    No visitor exit screens recorded yet.
                  </div>
                ) : (
                  snapshot.mediaBuying.exitScreens.map((row) => (
                    <div key={row.label} className="space-y-1">
                      <div className="flex items-center justify-between text-xs gap-2">
                        <span className="font-mono text-[11px] text-foreground truncate">{row.label}</span>
                        <span className="tabular-nums text-muted-foreground whitespace-nowrap">
                          <strong className="text-foreground">{row.count}</strong> · {row.pct}%
                        </span>
                      </div>
                      <div className="h-2 w-full rounded-full bg-muted overflow-hidden">
                        <div
                          className="h-full rounded-full bg-rose-500/80 transition-all"
                          style={{ width: `${Math.max(4, row.pct)}%` }}
                        />
                      </div>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-sm">Least Used Features</CardTitle></CardHeader>
              <CardContent className="flex flex-wrap gap-2">
                {featureSnapshot.leastUsedFeatures.length === 0 ? (
                  <span className="text-xs text-muted-foreground">Not enough data yet.</span>
                ) : featureSnapshot.leastUsedFeatures.map((row) => (
                  <Badge key={row.label} variant="outline" className="text-xs px-2.5 py-1 font-mono gap-1.5">
                    <span>{row.label}</span><span className="text-amber-400 font-bold">{row.count}</span>
                  </Badge>
                ))}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-sm">Avg Time on Screen</CardTitle></CardHeader>
              <CardContent className="flex flex-wrap gap-2">
                {featureSnapshot.featureDwell.length === 0 ? (
                  <span className="text-xs text-muted-foreground">Dwell samples collect as users navigate.</span>
                ) : featureSnapshot.featureDwell.map((row) => (
                  <Badge key={row.screen} variant="outline" className="text-xs px-2.5 py-1 font-mono gap-1.5">
                    <span>{row.screen}</span><span className="text-emerald-400 font-bold">{row.avgSec}s</span>
                  </Badge>
                ))}
              </CardContent>
            </Card>

            <Card className={featureSnapshot.rageClicks.length > 0 ? 'border-orange-500/40 bg-orange-500/5' : ''}>
              <CardHeader className="pb-2"><CardTitle className="text-sm flex items-center gap-1.5"><Flame className="h-4 w-4 text-orange-400" />Rage-Click Alerts</CardTitle></CardHeader>
              <CardContent className="flex flex-wrap gap-2">
                {featureSnapshot.rageClicks.length === 0 ? (
                  <span className="text-xs text-emerald-400">Zero rage clicks detected.</span>
                ) : featureSnapshot.rageClicks.map((row) => (
                  <Badge key={row.label} className="bg-orange-500/15 text-orange-300 border-orange-500/35 text-xs gap-1.5">
                    <span>{row.label}</span><span className="font-bold">×{row.count}</span>
                  </Badge>
                ))}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm flex items-center gap-2">
                  <AlertTriangle className="h-4 w-4 text-rose-400" />
                  Where Visitors Stop (Drop-Off Screens)
                </CardTitle>
                <CardDescription className="text-xs">
                  Exact last screen seen for public visitors and members before leaving
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-2 pt-2">
                {snapshot.mediaBuying.exitScreens.length === 0 ? (
                  <div className="text-xs text-muted-foreground py-6 text-center">
                    No visitor exit screens recorded yet.
                  </div>
                ) : (
                  snapshot.mediaBuying.exitScreens.map((row) => (
                    <div key={row.label} className="space-y-1">
                      <div className="flex items-center justify-between text-xs gap-2">
                        <span className="font-mono text-[11px] text-foreground truncate">{row.label}</span>
                        <span className="tabular-nums text-muted-foreground whitespace-nowrap">
                          <strong className="text-foreground">{row.count}</strong> · {row.pct}%
                        </span>
                      </div>
                      <div className="h-2 w-full rounded-full bg-muted overflow-hidden">
                        <div
                          className="h-full rounded-full bg-rose-500/80 transition-all"
                          style={{ width: `${Math.max(4, row.pct)}%` }}
                        />
                      </div>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-bold">Form &amp; Checkout Abandonment</CardTitle>
                <CardDescription className="text-xs">Last field touched before navigating away without submitting (never stores typed values).</CardDescription>
              </CardHeader>
              <CardContent className="p-0 overflow-x-auto">
                {snapshot.formAbandonment.length === 0 ? (
                  <div className="p-6 text-center text-xs text-emerald-400">Zero abandoned forms recorded in this window.</div>
                ) : (
                  <table className="w-full text-xs">
                    <thead className="border-y border-border bg-muted/30 text-[10px] uppercase tracking-wider text-muted-foreground">
                      <tr>
                        <th className="text-left px-4 py-2">Form / Dialog</th>
                        <th className="text-left px-3 py-2">Last Field</th>
                        <th className="text-right px-4 py-2">Drops</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/60">
                      {snapshot.formAbandonment.map((f) => (
                        <tr key={`${f.formName}|${f.lastField}`}>
                          <td className="px-4 py-2 font-semibold">{f.formName}</td>
                          <td className="px-3 py-2 font-mono text-[11px] text-amber-400">{f.lastField}</td>
                          <td className="px-4 py-2 text-right tabular-nums font-bold text-rose-400">{f.count}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-bold">Member Stickiness &amp; Silent-Churn Radar</CardTitle>
                <CardDescription className="text-xs">
                  DAU/WAU/MAU ratios and active paying members with 0 app opens in 14+ days.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="grid grid-cols-4 gap-2 text-center">
                  <div className="rounded-lg border bg-muted/30 p-2"><div className="text-[10px] text-muted-foreground">DAU</div><div className="text-base font-black tabular-nums">{snapshot.memberStickiness.dau}</div></div>
                  <div className="rounded-lg border bg-muted/30 p-2"><div className="text-[10px] text-muted-foreground">WAU</div><div className="text-base font-black tabular-nums">{snapshot.memberStickiness.wau}</div></div>
                  <div className="rounded-lg border bg-muted/30 p-2"><div className="text-[10px] text-muted-foreground">MAU</div><div className="text-base font-black tabular-nums">{snapshot.memberStickiness.mau}</div></div>
                  <div className="rounded-lg border bg-emerald-500/10 border-emerald-500/30 p-2"><div className="text-[10px] text-emerald-400">Stickiness</div><div className="text-base font-black tabular-nums text-emerald-400">{snapshot.memberStickiness.stickinessPct}%</div></div>
                </div>
                {snapshot.memberStickiness.silentChurnMembers.length === 0 ? (
                  <div className="text-xs text-emerald-400">No silent-churn members flagged right now.</div>
                ) : (
                  <div className="max-h-48 overflow-y-auto border rounded-lg divide-y divide-border/60 text-xs">
                    {snapshot.memberStickiness.silentChurnMembers.slice(0, 12).map((m) => (
                      <div key={m.clientId} className="flex items-center justify-between gap-2 px-3 py-2">
                        <div className="min-w-0">
                          <div className="font-semibold truncate">{m.name}</div>
                          <div className="text-[10px] text-muted-foreground truncate">{m.packageType}{m.phone ? ` · ${m.phone}` : ''}</div>
                        </div>
                        <Badge className="bg-rose-500/15 text-rose-400 border-rose-500/35 text-[10px] shrink-0">
                          {m.daysSinceOpen === null ? 'Never opened' : `${m.daysSinceOpen}d quiet`}
                        </Badge>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm flex items-center gap-2">
                  <AlertTriangle className="h-4 w-4 text-rose-400" />
                  Where Visitors Stop (Drop-Off Screens)
                </CardTitle>
                <CardDescription className="text-xs">
                  Exact last screen seen for public visitors and members before leaving
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-2 pt-2">
                {snapshot.mediaBuying.exitScreens.length === 0 ? (
                  <div className="text-xs text-muted-foreground py-6 text-center">
                    No visitor exit screens recorded yet.
                  </div>
                ) : (
                  snapshot.mediaBuying.exitScreens.map((row) => (
                    <div key={row.label} className="space-y-1">
                      <div className="flex items-center justify-between text-xs gap-2">
                        <span className="font-mono text-[11px] text-foreground truncate">{row.label}</span>
                        <span className="tabular-nums text-muted-foreground whitespace-nowrap">
                          <strong className="text-foreground">{row.count}</strong> · {row.pct}%
                        </span>
                      </div>
                      <div className="h-2 w-full rounded-full bg-muted overflow-hidden">
                        <div
                          className="h-full rounded-full bg-rose-500/80 transition-all"
                          style={{ width: `${Math.max(4, row.pct)}%` }}
                        />
                      </div>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      )}

      {/* TAB 5: PERFORMANCE & ISSUES */}
      {activeTab === 'perf' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
            <Card><CardContent className="p-4 space-y-1"><div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Avg Load</div><div className="text-xl font-black tabular-nums">{formatMs(snapshot.avgLoadMs)}</div></CardContent></Card>
            <Card><CardContent className="p-4 space-y-1"><div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Mobile Load</div><div className="text-xl font-black tabular-nums">{formatMs(snapshot.avgMobileLoadMs)}</div></CardContent></Card>
            <Card><CardContent className="p-4 space-y-1"><div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">PC Load</div><div className="text-xl font-black tabular-nums">{formatMs(snapshot.avgDesktopLoadMs)}</div></CardContent></Card>
            <Card><CardContent className="p-4 space-y-1"><div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">LCP</div><div className="text-xl font-black tabular-nums text-emerald-400">{formatMs(snapshot.networkAndVitals.webVitals.lcpMs)}</div></CardContent></Card>
            <Card><CardContent className="p-4 space-y-1"><div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">INP</div><div className="text-xl font-black tabular-nums text-sky-400">{formatMs(snapshot.networkAndVitals.webVitals.inpMs)}</div></CardContent></Card>
            <Card><CardContent className="p-4 space-y-1"><div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">CLS</div><div className="text-xl font-black tabular-nums text-amber-400">{snapshot.networkAndVitals.webVitals.cls || '0'}</div></CardContent></Card>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-bold">Network Quality &amp; Offline Drops</CardTitle>
                <CardDescription className="text-xs">Avg RTT: {snapshot.networkAndVitals.avgRttMs > 0 ? `${snapshot.networkAndVitals.avgRttMs}ms` : '—'} · Offline drops: {snapshot.networkAndVitals.totalOfflineDrops}</CardDescription>
              </CardHeader>
              <CardContent className="flex flex-wrap gap-2">
                {snapshot.networkAndVitals.byConnectionType.length === 0 ? (
                  <span className="text-xs text-muted-foreground">No network type telemetry yet.</span>
                ) : snapshot.networkAndVitals.byConnectionType.map((c) => (
                  <Badge key={c.label} variant="outline" className="text-xs gap-1.5"><span>{c.label}</span><span className="font-bold text-emerald-400">{c.count}</span></Badge>
                ))}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-bold">Dead-Click Detector ({snapshot.totalDeadClicks})</CardTitle>
                <CardDescription className="text-xs">Taps on pointer-styled elements with no button/link handler.</CardDescription>
              </CardHeader>
              <CardContent className="flex flex-wrap gap-2">
                {snapshot.deadClicks.length === 0 ? (
                  <span className="text-xs text-emerald-400">Zero dead clicks detected.</span>
                ) : snapshot.deadClicks.map((d) => (
                  <Badge key={`${d.screen}|${d.label}`} className="bg-orange-500/15 text-orange-300 border-orange-500/35 text-xs gap-1.5">
                    <span>{d.label}</span><span className="font-mono text-[10px] opacity-80">({d.screen})</span><span className="font-bold">×{d.count}</span>
                  </Badge>
                ))}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-bold">Viewport, Version &amp; PWA Funnel</CardTitle>
                <CardDescription className="text-xs">
                  PWA Active: {snapshot.environmentBreakdown.pwaFunnel.activePwaUsers} · Prompts: {snapshot.environmentBreakdown.pwaFunnel.promptsShown} · Installed: {snapshot.environmentBreakdown.pwaFunnel.installed} ({snapshot.environmentBreakdown.pwaFunnel.installRatePct}%)
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-2">
                <div className="flex flex-wrap gap-1.5">
                  {snapshot.environmentBreakdown.appVersions.map((v) => (
                    <Badge key={v.label} variant="outline" className="text-[10px] font-mono">{v.label}: {v.count}</Badge>
                  ))}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {snapshot.environmentBreakdown.viewports.slice(0, 5).map((vp) => (
                    <Badge key={vp.label} variant="secondary" className="text-[10px] font-mono">{vp.label} ({vp.count})</Badge>
                  ))}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm flex items-center gap-2">
                  <AlertTriangle className="h-4 w-4 text-rose-400" />
                  Where Visitors Stop (Drop-Off Screens)
                </CardTitle>
                <CardDescription className="text-xs">
                  Exact last screen seen for public visitors and members before leaving
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-2 pt-2">
                {snapshot.mediaBuying.exitScreens.length === 0 ? (
                  <div className="text-xs text-muted-foreground py-6 text-center">
                    No visitor exit screens recorded yet.
                  </div>
                ) : (
                  snapshot.mediaBuying.exitScreens.map((row) => (
                    <div key={row.label} className="space-y-1">
                      <div className="flex items-center justify-between text-xs gap-2">
                        <span className="font-mono text-[11px] text-foreground truncate">{row.label}</span>
                        <span className="tabular-nums text-muted-foreground whitespace-nowrap">
                          <strong className="text-foreground">{row.count}</strong> · {row.pct}%
                        </span>
                      </div>
                      <div className="h-2 w-full rounded-full bg-muted overflow-hidden">
                        <div
                          className="h-full rounded-full bg-rose-500/80 transition-all"
                          style={{ width: `${Math.max(4, row.pct)}%` }}
                        />
                      </div>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-bold">Slow API Calls (&ge;2s) &amp; HTTP 4xx/5xx Errors ({snapshot.networkAndVitals.apiErrorRatePct}% err rate)</CardTitle>
            </CardHeader>
            <CardContent className="p-0 overflow-x-auto">
              {snapshot.networkAndVitals.slowApiCalls.length === 0 ? (
                <div className="p-6 text-center text-xs text-emerald-400">Zero slow or failing API endpoints detected.</div>
              ) : (
                <table className="w-full text-xs">
                  <thead className="border-y border-border bg-muted/30 text-[10px] uppercase tracking-wider text-muted-foreground">
                    <tr>
                      <th className="text-left px-4 py-2">Endpoint</th>
                      <th className="text-right px-3 py-2">Calls</th>
                      <th className="text-right px-3 py-2">Avg Latency</th>
                      <th className="text-right px-4 py-2">Errors</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/60">
                    {snapshot.networkAndVitals.slowApiCalls.map((api) => (
                      <tr key={api.endpoint}>
                        <td className="px-4 py-2 font-mono text-[11px]">{api.endpoint}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{api.count}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{formatMs(api.avgMs)}</td>
                        <td className="px-4 py-2 text-right tabular-nums font-bold text-rose-400">{api.errorCount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm flex items-center gap-2"><AlertTriangle className="h-4 w-4 text-rose-400" />Live Errors &amp; Rage-Clicks Feed</CardTitle>
            </CardHeader>
            <CardContent className="p-0 overflow-x-auto">
              {snapshot.recentErrors.length === 0 ? (
                <div className="p-8 text-center text-xs text-emerald-400 font-semibold">Zero issues reported in this window.</div>
              ) : (
                <table className="w-full text-xs">
                  <thead className="border-y border-border bg-muted/30 text-[10px] uppercase tracking-wider text-muted-foreground">
                    <tr>
                      <th className="text-left px-4 py-2.5">Type</th>
                      <th className="text-left px-3 py-2.5">User</th>
                      <th className="text-left px-3 py-2.5">Device</th>
                      <th className="text-left px-3 py-2.5">Screen</th>
                      <th className="text-left px-3 py-2.5">Message</th>
                      <th className="text-right px-4 py-2.5">When</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/60">
                    {snapshot.recentErrors.map((err) => (
                      <tr key={err.id} className="hover:bg-muted/20">
                        <td className="px-4 py-2.5 whitespace-nowrap">
                          <Badge className={logBadgeClass(err.kind === 'rage_click' ? 'rage_click' : 'error')}>
                            {err.kind === 'rage_click' ? 'RAGE CLICK' : 'ERROR'}
                          </Badge>
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap font-semibold">{err.userName}</td>
                        <td className="px-3 py-2.5 whitespace-nowrap"><span className="inline-flex items-center gap-1.5"><DeviceIcon type={err.deviceType} />{err.os}</span></td>
                        <td className="px-3 py-2.5 font-mono text-[11px] text-amber-400">{err.screen || '—'}</td>
                        <td className="px-3 py-2.5 font-mono text-[11px] text-rose-300 max-w-md truncate" title={err.message}>{err.message}</td>
                        <td className="px-4 py-2.5 text-right text-muted-foreground whitespace-nowrap">{formatRelative(err.ts, lastUpdatedAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* TAB 6: UNIFIED AUDIT & HISTORY LOGS */}
      {activeTab === 'logs' && (
        <Card>
          <CardHeader className="pb-3 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <CardTitle className="text-sm font-bold flex items-center gap-2">
                  <History className="h-4 w-4 text-purple-400" />
                  Unified Audit &amp; History Logs
                </CardTitle>
                <CardDescription className="text-xs">
                  Combines CRM business audit logs (payments, deletes, edits, approvals) with granular user click, screen &amp; error history.
                </CardDescription>
              </div>
              <div className="relative w-full sm:w-64">
                <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
                <Input
                  value={logSearch}
                  onChange={(e) => setLogSearch(e.target.value)}
                  placeholder="Search user, action, entity…"
                  className="pl-8 h-9 text-xs"
                />
              </div>
            </div>
            <div className="flex items-center gap-1.5 flex-wrap">
              {(
                [
                  { id: 'all', label: 'All Events' },
                  { id: 'audit', label: 'Business Audit' },
                  { id: 'click', label: 'User Clicks' },
                  { id: 'screen', label: 'Screen Views' },
                  { id: 'issues', label: 'Errors & Rage' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setLogFilter(f.id)}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-bold border cursor-pointer transition-colors ${
                    logFilter === f.id
                      ? 'bg-purple-500/15 border-purple-500/40 text-purple-300'
                      : 'bg-muted/40 border-border text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </CardHeader>
          <CardContent className="p-0 overflow-x-auto">
            {filteredLogs.length === 0 ? (
              <div className="p-8 text-center text-xs text-muted-foreground">No log entries match this filter.</div>
            ) : (
              <table className="w-full text-xs">
                <thead className="border-y border-border bg-muted/30 text-[10px] uppercase tracking-wider text-muted-foreground">
                  <tr>
                    <th className="text-left px-4 py-2.5">Time (Cairo)</th>
                    <th className="text-left px-3 py-2.5">Type</th>
                    <th className="text-left px-3 py-2.5">User</th>
                    <th className="text-left px-3 py-2.5">Source / Device</th>
                    <th className="text-left px-3 py-2.5">Screen / Entity</th>
                    <th className="text-left px-4 py-2.5">Action &amp; Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {filteredLogs.map((l) => (
                    <tr key={l.id} className="hover:bg-muted/20">
                      <td className="px-4 py-2 font-mono text-[10.5px] text-muted-foreground whitespace-nowrap">{formatClock(l.ts)}</td>
                      <td className="px-3 py-2 whitespace-nowrap"><Badge className={`text-[9.5px] uppercase ${logBadgeClass(l.kind)}`}>{l.kind.replace('_', ' ')}</Badge></td>
                      <td className="px-3 py-2 font-semibold whitespace-nowrap">{l.userName}</td>
                      <td className="px-3 py-2 text-muted-foreground whitespace-nowrap">{l.deviceLabel}</td>
                      <td className="px-3 py-2 font-mono text-[11px] whitespace-nowrap">{l.screenOrEntity}</td>
                      <td className="px-4 py-2">
                        <span className="font-semibold text-foreground">{l.summary}</span>
                        {l.details ? <span className="text-muted-foreground ml-1.5">— {l.details}</span> : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </CardContent>
        </Card>
      )}

      {/* User Session Journey Replay Drawer */}
      <Dialog open={Boolean(selectedSession)} onOpenChange={(o) => !o && setSelectedSession(null)}>
        <DialogContent className="sm:max-w-xl max-h-[85dvh] flex flex-col overflow-hidden">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base font-extrabold">
              <Activity className="h-4 w-4 text-emerald-400" />
              Session Journey — {selectedSession?.userName}
            </DialogTitle>
            <DialogDescription className="text-xs">
              {selectedSession?.audience} · {selectedSession?.role} · {selectedSession?.deviceType} ({selectedSession?.os} / {selectedSession?.browser})
              {selectedSession?.attribution?.channel ? ` · Channel: ${selectedSession.attribution.channel}` : ''}
              {selectedSession?.attribution?.utmCampaign ? ` · Campaign: ${selectedSession.attribution.utmCampaign}` : ''}
            </DialogDescription>
          </DialogHeader>
          <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-border/60 pr-1">
            {selectedJourney.length === 0 ? (
              <div className="p-6 text-center text-xs text-muted-foreground">No granular events recorded for this user yet.</div>
            ) : (
              selectedJourney.map((ev, idx) => (
                <div key={`${ev.ts}-${idx}`} className="py-2 flex items-start justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <div className="font-semibold text-foreground">
                      <span className="uppercase text-[10px] font-mono text-emerald-400 mr-2">{ev.type.replace('_', ' ')}</span>
                      {ev.label}
                    </div>
                    <div className="text-[11px] text-muted-foreground truncate">
                      Screen: {ev.screen || '—'} {ev.detail ? `· ${ev.detail}` : ''}
                    </div>
                  </div>
                  <div className="text-[10px] font-mono text-muted-foreground shrink-0">{formatClock(ev.ts)}</div>
                </div>
              ))
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default LiveTelemetryDashboard;
