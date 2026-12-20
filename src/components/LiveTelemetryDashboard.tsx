import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Clock,
  Lock,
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
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import {
  aggregateTelemetrySnapshot,
  canAccessLiveTelemetry,
  getCairoDayKey,
  getLiveTelemetryOwnerLabel,
  normalizeTelemetryTenant,
  type LiveTelemetryEventBatch,
  type LiveTelemetrySession,
  type TelemetryAudience,
  type TelemetryDeviceType,
} from '../services/liveTelemetryService';

type TelemetryTab = 'radar' | 'staff' | 'features' | 'perf';
type TimeRange = 'live' | 'today' | '7d';
type RadarFilter = 'all' | 'online' | 'member' | 'staff' | 'coach' | 'mobile' | 'desktop';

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

function formatMs(ms: number): string {
  if (!ms || ms <= 0) return '—';
  return ms >= 1000 ? `${(ms / 1000).toFixed(2)}s` : `${ms}ms`;
}

function DeviceIcon({ type }: { type: TelemetryDeviceType }) {
  if (type === 'mobile') return <Smartphone className="h-3.5 w-3.5 text-emerald-400 shrink-0" />;
  if (type === 'tablet') return <Tablet className="h-3.5 w-3.5 text-sky-400 shrink-0" />;
  return <Monitor className="h-3.5 w-3.5 text-amber-400 shrink-0" />;
}

interface LiveTelemetryDashboardProps {
  tenant?: string;
}

export const LiveTelemetryDashboard: React.FC<LiveTelemetryDashboardProps> = ({ tenant }) => {
  const { currentUser } = useAuth();
  const resolvedTenant = tenant || getTenantId();
  const allowed = canAccessLiveTelemetry(currentUser?.email, resolvedTenant);
  const ownerLabel = getLiveTelemetryOwnerLabel(resolvedTenant);
  const isStrikeTenant = normalizeTelemetryTenant(resolvedTenant) === 'strike';

  const [sessions, setSessions] = useState<LiveTelemetrySession[]>([]);
  const [batches, setBatches] = useState<LiveTelemetryEventBatch[]>([]);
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

  const fetchTelemetry = useCallback(async () => {
    if (!allowed) return;
    try {
      const [sessSnap, evSnap, usersSnap] = await Promise.all([
        getDocs(query(collection(db, 'live_telemetry_sessions'), orderBy('lastSeenAt', 'desc'), limit(250))),
        getDocs(query(collection(db, 'live_telemetry_events'), orderBy('createdAt', 'desc'), limit(300))),
        getDocs(collection(db, 'users')),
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

  // Scope sessions & batches by selected time range
  const { scopedSessions, scopedBatches } = useMemo(() => {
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

    return {
      scopedSessions: sessions.filter(sFilter),
      scopedBatches: batches.filter(bFilter),
    };
  }, [sessions, batches, timeRange]);

  const snapshot = useMemo(
    () => aggregateTelemetrySnapshot(scopedSessions, scopedBatches, lastUpdatedAt, staffDirectory),
    [scopedSessions, scopedBatches, lastUpdatedAt, staffDirectory]
  );

  // Audience/device-filtered feature & button breakdown for the Features tab
  const featureSnapshot = useMemo(() => {
    const filteredBatches = scopedBatches.filter((b) => {
      if (featureAudience !== 'all' && b.audience !== featureAudience) return false;
      if (featureDevice === 'mobile' && b.deviceType !== 'mobile' && b.deviceType !== 'tablet') {
        return false;
      }
      if (featureDevice === 'desktop' && b.deviceType !== 'desktop') return false;
      return true;
    });
    return aggregateTelemetrySnapshot(scopedSessions, filteredBatches, lastUpdatedAt, staffDirectory);
  }, [scopedSessions, scopedBatches, featureAudience, featureDevice, lastUpdatedAt, staffDirectory]);

  const filteredRadar = useMemo(() => {
    const q = search.trim().toLowerCase();
    return snapshot.allSessionsSorted.filter((s) => {
      if (radarFilter === 'online' && lastUpdatedAt - (s.lastSeenAt || 0) > 120_000) return false;
      if (radarFilter === 'member' && s.audience !== 'member') return false;
      if (radarFilter === 'staff' && s.audience !== 'staff') return false;
      if (radarFilter === 'coach' && s.audience !== 'coach') return false;
      if (radarFilter === 'mobile' && s.deviceType !== 'mobile' && s.deviceType !== 'tablet') {
        return false;
      }
      if (radarFilter === 'desktop' && s.deviceType !== 'desktop') return false;
      if (q) {
        const hay = `${s.userName} ${s.email} ${s.role} ${s.currentScreen} ${s.os} ${s.browser}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [snapshot.allSessionsSorted, radarFilter, search, lastUpdatedAt]);

  // Hard security deny for anyone other than Michael & Fady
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
            Real-time visibility into who is using the Mobile App and PC, staff adoption, most/least used features, most clicked buttons, performance, and errors.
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

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setIsLive((v) => !v)}
            className="h-9 text-xs font-bold gap-1.5"
          >
            {isLive ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            {isLive ? 'Pause' : 'Resume'}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void fetchTelemetry()}
            className="h-9 text-xs font-bold gap-1.5"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
        </div>
      </div>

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
              Active Today
              <Users className="h-3.5 w-3.5 text-sky-400" />
            </div>
            <div className="text-2xl font-black tabular-nums">{snapshot.activeToday}</div>
            <div className="text-[11px] text-muted-foreground">
              {snapshot.byAudience.member}M · {snapshot.byAudience.staff}S · {snapshot.byAudience.coach}C
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-3.5 space-y-1">
            <div className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground flex items-center justify-between">
              Mobile App
              <Smartphone className="h-3.5 w-3.5 text-emerald-400" />
            </div>
            <div className="text-2xl font-black tabular-nums">{snapshot.mobileCount + snapshot.tabletCount}</div>
            <div className="text-[11px] text-muted-foreground">{snapshot.tabletCount} tablet · iOS/Android</div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-3.5 space-y-1">
            <div className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground flex items-center justify-between">
              Desktop / PC
              <Monitor className="h-3.5 w-3.5 text-amber-400" />
            </div>
            <div className="text-2xl font-black tabular-nums">{snapshot.desktopCount}</div>
            <div className="text-[11px] text-muted-foreground">Web browser sessions</div>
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

        <Card className={snapshot.totalErrors > 0 ? 'border-rose-500/40 bg-rose-500/5' : ''}>
          <CardContent className="p-3.5 space-y-1">
            <div className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground flex items-center justify-between">
              Issues / Errors
              <AlertTriangle className={`h-3.5 w-3.5 ${snapshot.totalErrors > 0 ? 'text-rose-400' : 'text-muted-foreground'}`} />
            </div>
            <div className={`text-2xl font-black tabular-nums ${snapshot.totalErrors > 0 ? 'text-rose-400' : ''}`}>
              {snapshot.totalErrors}
            </div>
            <div className="text-[11px] text-muted-foreground">
              {snapshot.totalClicks} clicks logged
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
              { id: 'staff', label: `Staff Adoption (${activeStaffCount}/${totalStaffCount})`, icon: Users },
              { id: 'features', label: 'Features & Clicks', icon: MousePointerClick },
              { id: 'perf', label: `Performance & Issues (${snapshot.totalErrors})`, icon: ShieldAlert },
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

      {/* TAB 1: LIVE RADAR */}
      {activeTab === 'radar' && (
        <Card>
          <CardHeader className="pb-3 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <CardTitle className="text-sm font-bold">Who Is Using the App or PC</CardTitle>
                <CardDescription className="text-xs">
                  Live presence across Members, Staff, and Coaches — updated every 45 seconds.
                </CardDescription>
              </div>
              <div className="relative w-full sm:w-64">
                <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search user, screen, OS…"
                  className="pl-8 h-9 text-xs"
                />
              </div>
            </div>
            <div className="flex items-center gap-1.5 flex-wrap">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'online', label: 'Online Now' },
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
                No telemetry sessions match this filter yet. As users open screens or tap buttons, they will appear here automatically.
              </div>
            ) : (
              <table className="w-full text-xs">
                <thead className="border-y border-border bg-muted/30 text-[10px] uppercase tracking-wider text-muted-foreground">
                  <tr>
                    <th className="text-left px-4 py-2.5">User</th>
                    <th className="text-left px-3 py-2.5">Type</th>
                    <th className="text-left px-3 py-2.5">Device</th>
                    <th className="text-left px-3 py-2.5">Current Screen</th>
                    <th className="text-right px-3 py-2.5">Actions</th>
                    <th className="text-right px-3 py-2.5">Errors</th>
                    <th className="text-right px-4 py-2.5">Last Seen</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {filteredRadar.map((s) => {
                    const online = lastUpdatedAt - (s.lastSeenAt || 0) <= 120_000;
                    return (
                      <tr key={s.id} className="hover:bg-muted/20">
                        <td className="px-4 py-2.5 font-semibold whitespace-nowrap">
                          <div className="flex items-center gap-2">
                            <span
                              className={`h-2 w-2 rounded-full shrink-0 ${
                                online ? 'bg-emerald-400 animate-pulse' : 'bg-muted-foreground/40'
                              }`}
                            />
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
                            {s.isNativeApp || s.isPwa ? (
                              <Badge className="bg-sky-500/15 text-sky-400 border-sky-500/30 text-[9px] px-1.5 py-0">
                                APP
                              </Badge>
                            ) : null}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 font-mono text-[11px] text-emerald-400 whitespace-nowrap">
                          {s.currentScreen || '—'}
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums">{s.actionsCount || 0}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums">
                          {s.errorsCount > 0 ? (
                            <span className="text-rose-400 font-bold">{s.errorsCount}</span>
                          ) : (
                            <span className="text-muted-foreground">0</span>
                          )}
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

      {/* TAB 2: STAFF ADOPTION */}
      {activeTab === 'staff' && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-sm font-bold">Staff &amp; Coach System Adoption</CardTitle>
            <CardDescription className="text-xs">
              Every staff &amp; coach account vs. actual telemetry logged today. Red rows show accounts with zero recorded activity.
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
                  <th className="text-right px-4 py-2.5">Last Seen</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {snapshot.staffActivityRows.map((row) => (
                  <tr
                    key={row.userId}
                    className={`hover:bg-muted/20 ${!row.activeToday ? 'bg-rose-500/[0.03]' : ''}`}
                  >
                    <td className="px-4 py-2.5 font-semibold whitespace-nowrap">
                      <div className="text-foreground">{row.name}</div>
                      <div className="text-[10px] text-muted-foreground font-normal">{row.email}</div>
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <Badge variant="outline" className="text-[10px]">
                        {row.role}
                      </Badge>
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      {row.isOnline ? (
                        <Badge className="bg-emerald-500/15 text-emerald-400 border-emerald-500/35 text-[10px]">
                          Online
                        </Badge>
                      ) : row.activeToday ? (
                        <Badge className="bg-sky-500/15 text-sky-400 border-sky-500/35 text-[10px]">
                          Used Today
                        </Badge>
                      ) : (
                        <Badge className="bg-rose-500/15 text-rose-400 border-rose-500/35 text-[10px]">
                          No Activity
                        </Badge>
                      )}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap text-muted-foreground">{row.deviceLabel}</td>
                    <td className="px-3 py-2.5 font-mono text-[11px]">{row.currentScreen}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{row.screensVisited}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums font-bold">{row.actionsCount}</td>
                    <td className="px-4 py-2.5 text-right text-muted-foreground whitespace-nowrap">
                      {formatRelative(row.lastSeenAt, lastUpdatedAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}

      {/* TAB 3: FEATURES & MOST CLICKED BUTTONS */}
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
                <CardTitle className="text-sm flex items-center gap-2">
                  <BarChart3 className="h-4 w-4 text-emerald-400" />
                  Most Used Features / Screens
                </CardTitle>
                <CardDescription className="text-xs">Ranked by screen views in selected window</CardDescription>
              </CardHeader>
              <CardContent className="h-64 px-2">
                {featureSnapshot.topFeatures.length === 0 ? (
                  <div className="h-full flex items-center justify-center text-xs text-muted-foreground">
                    No screen views recorded yet.
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={featureSnapshot.topFeatures} layout="vertical" margin={{ left: 20, right: 20 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                      <XAxis type="number" allowDecimals={false} tick={{ fontSize: 10 }} />
                      <YAxis dataKey="label" type="category" width={110} tick={{ fontSize: 10 }} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#121212',
                          border: '1px solid #2a2a2a',
                          borderRadius: '10px',
                          fontSize: '12px',
                          color: '#f5f5f5',
                        }}
                        itemStyle={{ color: '#f5f5f5' }}
                        labelStyle={{ color: '#e2e8f0', fontWeight: 700 }}
                      />
                      <Bar dataKey="count" name="Views" fill="#10b981" radius={[0, 6, 6, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm flex items-center gap-2">
                  <MousePointerClick className="h-4 w-4 text-sky-400" />
                  Most Clicked Buttons
                </CardTitle>
                <CardDescription className="text-xs">Top UI controls tapped across Mobile &amp; PC</CardDescription>
              </CardHeader>
              <CardContent className="h-64 px-2">
                {featureSnapshot.topButtons.length === 0 ? (
                  <div className="h-full flex items-center justify-center text-xs text-muted-foreground">
                    No button clicks recorded yet.
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={featureSnapshot.topButtons.slice(0, 8)} layout="vertical" margin={{ left: 20, right: 20 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                      <XAxis type="number" allowDecimals={false} tick={{ fontSize: 10 }} />
                      <YAxis dataKey="label" type="category" width={125} tick={{ fontSize: 10 }} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#121212',
                          border: '1px solid #2a2a2a',
                          borderRadius: '10px',
                          fontSize: '12px',
                          color: '#f5f5f5',
                        }}
                        itemStyle={{ color: '#f5f5f5' }}
                        labelStyle={{ color: '#e2e8f0', fontWeight: 700 }}
                      />
                      <Bar dataKey="count" name="Clicks" fill="#38bdf8" radius={[0, 6, 6, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm">Least Used Features</CardTitle>
              <CardDescription className="text-xs">
                Screens with the lowest visit counts — useful for spotting confusing menus or unused modules.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-wrap gap-2">
              {featureSnapshot.leastUsedFeatures.length === 0 ? (
                <span className="text-xs text-muted-foreground">Not enough data yet.</span>
              ) : (
                featureSnapshot.leastUsedFeatures.map((row) => (
                  <Badge key={row.label} variant="outline" className="text-xs px-3 py-1 font-mono gap-2">
                    <span>{row.label}</span>
                    <span className="text-amber-400 font-bold">{row.count}</span>
                  </Badge>
                ))
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* TAB 4: PERFORMANCE & ISSUES */}
      {activeTab === 'perf' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <Card>
              <CardContent className="p-4 space-y-1">
                <div className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                  Overall Avg Load
                </div>
                <div className="text-2xl font-black tabular-nums">{formatMs(snapshot.avgLoadMs)}</div>
                <div className="text-xs text-muted-foreground">NavigationTiming load event</div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4 space-y-1">
                <div className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                  <Smartphone className="h-3.5 w-3.5 text-emerald-400" />
                  Mobile App Load
                </div>
                <div className="text-2xl font-black tabular-nums">{formatMs(snapshot.avgMobileLoadMs)}</div>
                <div className="text-xs text-muted-foreground">iOS, Android &amp; tablets</div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4 space-y-1">
                <div className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                  <Monitor className="h-3.5 w-3.5 text-amber-400" />
                  Desktop / PC Load
                </div>
                <div className="text-2xl font-black tabular-nums">{formatMs(snapshot.avgDesktopLoadMs)}</div>
                <div className="text-xs text-muted-foreground">Reception &amp; sales PCs</div>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-rose-400" />
                Live Issues &amp; Error Feed
              </CardTitle>
              <CardDescription className="text-xs">
                Exact runtime errors and failed requests hit by members, staff, or coaches — showing who hit them and on which screen.
              </CardDescription>
            </CardHeader>
            <CardContent className="p-0 overflow-x-auto">
              {snapshot.recentErrors.length === 0 ? (
                <div className="p-8 text-center text-xs text-emerald-400 font-semibold">
                  Zero app issues reported in this time window.
                </div>
              ) : (
                <table className="w-full text-xs">
                  <thead className="border-y border-border bg-muted/30 text-[10px] uppercase tracking-wider text-muted-foreground">
                    <tr>
                      <th className="text-left px-4 py-2.5">User</th>
                      <th className="text-left px-3 py-2.5">Device</th>
                      <th className="text-left px-3 py-2.5">Screen</th>
                      <th className="text-left px-3 py-2.5">Error Message</th>
                      <th className="text-right px-4 py-2.5">When</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/60">
                    {snapshot.recentErrors.map((err) => (
                      <tr key={err.id} className="hover:bg-muted/20">
                        <td className="px-4 py-2.5 whitespace-nowrap">
                          <div className="font-semibold text-foreground">{err.userName}</div>
                          <div className="text-[10px] text-muted-foreground capitalize">
                            {err.audience} · {err.role}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <span className="inline-flex items-center gap-1.5">
                            <DeviceIcon type={err.deviceType} />
                            <span className="capitalize">{err.deviceType}</span>
                            <span className="text-muted-foreground">· {err.os}</span>
                          </span>
                        </td>
                        <td className="px-3 py-2.5 font-mono text-[11px] text-amber-400 whitespace-nowrap">
                          {err.screen || '—'}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-[11px] text-rose-400 max-w-md truncate" title={err.message}>
                          {err.message}
                        </td>
                        <td className="px-4 py-2.5 text-right text-muted-foreground whitespace-nowrap">
                          {formatRelative(err.ts, lastUpdatedAt)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
};

export default LiveTelemetryDashboard;
