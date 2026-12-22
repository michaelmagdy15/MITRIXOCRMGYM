import React, { useEffect, useMemo, useState } from 'react';
import { Wallet, Users, Dumbbell, Search, Calendar, AlertTriangle, Loader2, RefreshCw } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { auth } from '../firebase';
import { isD1AdapterActive } from '../lib/d1FirestoreAdapter';

interface SgfPortalCoachRow {
  coachName: string;
  coachId: string;
  discipline: string;
  revenue: number;
  accountAmount: number;
  clientCount: number;
  paymentCount: number;
  sessionsDelivered: number;
}

interface SgfPortalClientRow {
  clientId: string;
  memberId: string;
  name: string;
  discipline: string;
  coachName: string;
  revenue: number;
  accountAmount: number;
  paymentCount: number;
}

interface SgfPortalPayload {
  month: string;
  shareRate: number;
  scopedToCoach: string | null;
  totalRevenue: number;
  monthlyAccount: number;
  clientsCount: number;
  sessionsDelivered: number;
  sessionsTracked: boolean;
  coaches: SgfPortalCoachRow[];
  clients: SgfPortalClientRow[];
  unassigned: {
    count: number;
    revenue: number;
    accountAmount: number;
    rows: Array<{ id: string; date: string; clientName: string; memberId: string; amount: number; packageType: string }>;
  };
  paymentsCount: number;
}

function getWorkerBaseUrl(): string {
  const envUrl = (import.meta as any).env?.VITE_INZAN_D1_API_URL || '';
  return String(envUrl || '').replace(/\/+$/, '');
}

function formatMonthTitle(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  if (!y || !m) return ym;
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-US', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).toUpperCase();
}

function currentMonthYm(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Cairo',
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === 'year')?.value || '2026';
  const m = parts.find((p) => p.type === 'month')?.value || '12';
  return `${y}-${m}`;
}

export const SgfOwnerMonthlyPortalCard: React.FC = () => {
  const [month, setMonth] = useState<string>(() => currentMonthYm());
  const [data, setData] = useState<SgfPortalPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedChip, setSelectedChip] = useState<string>('all');
  const [search, setSearch] = useState('');

  const fetchPortal = async (targetMonth: string) => {
    setLoading(true);
    setError(null);
    try {
      const baseUrl = getWorkerBaseUrl();
      if (!isD1AdapterActive() || !baseUrl) {
        setError('SGF server portal requires INZAN live API.');
        setLoading(false);
        return;
      }
      const token = await auth.currentUser?.getIdToken().catch(() => null);
      if (!token) {
        setError('Sign in required to load SGF portal.');
        setLoading(false);
        return;
      }
      const res = await fetch(`${baseUrl}/v1/sgf/portal?month=${encodeURIComponent(targetMonth)}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error((body as any).error || `HTTP ${res.status}`);
      }
      const json = (await res.json()) as SgfPortalPayload;
      setData(json);
      setSelectedChip('all');
    } catch (err: any) {
      setError(err?.message || 'Failed to load SGF monthly portal.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchPortal(month);
  }, [month]);

  const chips = useMemo(() => {
    if (!data) return [];
    const list = data.coaches.map((c) => ({
      key: `coach:${c.coachName}`,
      label: `${c.discipline} · C/ ${c.coachName}`,
      coachName: c.coachName,
    }));
    if (data.unassigned.count > 0 && !data.scopedToCoach) {
      list.push({
        key: 'coach:Unattributed',
        label: `Unattributed (${data.unassigned.count})`,
        coachName: 'Unattributed',
      });
    }
    return list;
  }, [data]);

  const filteredClients = useMemo(() => {
    if (!data) return [];
    const q = search.trim().toLowerCase();
    return data.clients.filter((cl) => {
      if (selectedChip !== 'all') {
        const targetCoach = selectedChip.replace(/^coach:/, '');
        if (cl.coachName !== targetCoach) return false;
      }
      if (!q) return true;
      return `${cl.memberId} ${cl.name} ${cl.coachName} ${cl.discipline}`.toLowerCase().includes(q);
    });
  }, [data, selectedChip, search]);

  const monthTitle = formatMonthTitle(month);

  return (
    <div className="space-y-4">
      {/* Month Selector Header */}
      <Card className="border-border bg-card">
        <CardHeader className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-widest text-muted-foreground flex items-center gap-1.5">
              <Calendar className="h-3.5 w-3.5" /> MONTH
            </p>
            <CardTitle className="text-2xl font-black tracking-tight mt-0.5">{monthTitle}</CardTitle>
            <CardDescription className="text-xs">
              {data?.scopedToCoach
                ? `Showing only ${data.scopedToCoach}'s monthly account and clients`
                : 'Monthly client and account details — computed live from payment & session records'}
            </CardDescription>
          </div>
          <div className="flex items-center gap-2">
            <Input
              type="month"
              value={month}
              onChange={(e) => setMonth(e.target.value)}
              className="h-9 w-[160px] font-mono text-xs"
              aria-label="Select SGF month"
            />
            <Button type="button" variant="outline" size="icon" className="h-9 w-9" onClick={() => void fetchPortal(month)} title="Refresh">
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            </Button>
          </div>
        </CardHeader>
      </Card>

      {loading && !data ? (
        <Card><CardContent className="p-8 flex items-center justify-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Loading {monthTitle}…</CardContent></Card>
      ) : error ? (
        <Card className="border-destructive/40"><CardContent className="p-6 text-sm text-destructive flex items-center gap-2"><AlertTriangle className="h-4 w-4" /> {error}</CardContent></Card>
      ) : data ? (
        <>
          {/* 4 Headline KPI Cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            <Card className="bg-card border-border">
              <CardContent className="p-5 space-y-1">
                <div className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                  <Wallet className="h-4 w-4" /> TOTAL REVENUE
                </div>
                <div className="text-3xl font-black tabular-nums">{Math.round(data.totalRevenue).toLocaleString()} EGP</div>
                <div className="text-[11px] text-muted-foreground">{data.paymentsCount} payment record{data.paymentsCount === 1 ? '' : 's'}</div>
              </CardContent>
            </Card>

            <Card className="bg-card border-border md:col-span-2 lg:col-span-1">
              <CardContent className="p-5 space-y-2">
                <div className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                  <Wallet className="h-4 w-4" /> MONTHLY ACCOUNT ({Math.round(data.shareRate * 100)}% SGF / {Math.round((1 - data.shareRate) * 100)}% INZAN)
                </div>
                <div className="text-3xl font-black tabular-nums">{Math.round(data.monthlyAccount).toLocaleString()} EGP</div>
                <div className="border-t pt-2 space-y-1 max-h-40 overflow-y-auto">
                  {data.coaches.map((c) => (
                    <div key={c.coachName} className="flex items-center justify-between text-xs">
                      <span className="font-semibold truncate pr-2">C/ {c.coachName}</span>
                      <span className="font-mono tabular-nums shrink-0">{Math.round(c.accountAmount).toLocaleString()} EGP</span>
                    </div>
                  ))}
                  {data.unassigned.count > 0 && !data.scopedToCoach && (
                    <div className="flex items-center justify-between text-xs text-amber-600 font-semibold">
                      <span>Unattributed ({data.unassigned.count} open)</span>
                      <span className="font-mono tabular-nums">{Math.round(data.unassigned.accountAmount).toLocaleString()} EGP</span>
                    </div>
                  )}
                  {data.coaches.length === 0 && data.unassigned.count === 0 && (
                    <div className="text-xs text-muted-foreground">No SGF payments recorded for this month.</div>
                  )}
                </div>
              </CardContent>
            </Card>

            <Card className="bg-card border-border">
              <CardContent className="p-5 space-y-1">
                <div className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                  <Users className="h-4 w-4" /> CLIENTS
                </div>
                <div className="text-3xl font-black tabular-nums">{data.clientsCount}</div>
                <div className="text-[11px] text-muted-foreground">Paying clients in {month}</div>
              </CardContent>
            </Card>

            <Card className="bg-card border-border">
              <CardContent className="p-5 space-y-1">
                <div className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                  <Dumbbell className="h-4 w-4" /> SESSIONS DELIVERED
                </div>
                {data.sessionsTracked ? (
                  <>
                    <div className="text-3xl font-black tabular-nums">{data.sessionsDelivered}</div>
                    <div className="text-[11px] text-muted-foreground">Logged attendance check-ins</div>
                  </>
                ) : (
                  <div className="pt-1">
                    <div className="text-sm font-bold text-amber-600 dark:text-amber-400">
                      No sessions logged yet
                    </div>
                    <div className="text-[11px] text-muted-foreground mt-0.5">
                      Session attendance is not being recorded for {formatMonthTitle(month)} yet.
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>

          {/* Searchable Client List with Discipline / Coach Filter Chips */}
          <Card className="bg-card border-border">
            <CardHeader className="p-4 pb-3 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle className="text-lg font-black tracking-tight">{monthTitle}</CardTitle>
                  <CardDescription className="text-xs">Client details and your account items</CardDescription>
                </div>
                <Badge variant="secondary" className="font-mono text-xs gap-1">
                  <Users className="h-3.5 w-3.5" /> {filteredClients.length}
                </Badge>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedChip('all')}
                  className={`px-3 py-1.5 rounded-full text-xs font-bold border transition-colors cursor-pointer ${
                    selectedChip === 'all'
                      ? 'bg-primary text-primary-foreground border-primary'
                      : 'bg-background text-foreground border-border hover:bg-muted'
                  }`}
                >
                  All Clients
                </button>
                {chips.map((ch) => (
                  <button
                    key={ch.key}
                    type="button"
                    onClick={() => setSelectedChip(ch.key)}
                    className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors cursor-pointer ${
                      selectedChip === ch.key
                        ? 'bg-primary text-primary-foreground border-primary'
                        : 'bg-background text-foreground border-border hover:bg-muted'
                    }`}
                  >
                    {ch.label}
                  </button>
                ))}
              </div>

              <div className="relative max-w-sm">
                <Search className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search by Member ID, name, or coach..."
                  className="pl-9 h-9 text-xs"
                />
              </div>
            </CardHeader>
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-[110px]">MEMBER ID</TableHead>
                    <TableHead>NAME</TableHead>
                    <TableHead>PROGRAM / COACH</TableHead>
                    <TableHead className="text-right">AMOUNT</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredClients.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={4} className="text-center py-8 text-xs text-muted-foreground">
                        No clients match the current filter for {monthTitle}.
                      </TableCell>
                    </TableRow>
                  ) : (
                    filteredClients.map((cl, i) => (
                      <TableRow key={`${cl.clientId || cl.name}-${cl.coachName}-${i}`}>
                        <TableCell className="font-mono text-xs">{cl.memberId || '—'}</TableCell>
                        <TableCell className="font-semibold text-sm">{cl.name}</TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {cl.discipline} · <span className="text-foreground font-medium">{cl.coachName === 'Unassigned' || cl.coachName === 'Unattributed' ? 'Unattributed (open)' : `C/ ${cl.coachName}`}</span>
                        </TableCell>
                        <TableCell className="text-right font-mono font-bold text-xs tabular-nums">
                          {Math.round(cl.revenue).toLocaleString()} EGP
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </>
      ) : null}
    </div>
  );
};
