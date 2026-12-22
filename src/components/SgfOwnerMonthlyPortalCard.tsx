import React, { useEffect, useMemo, useState } from 'react';
import { Wallet, Users, Dumbbell, Search, Calendar, AlertTriangle, Loader2, RefreshCw } from 'lucide-react';
import { Input } from '@/components/ui/input';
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
  const envUrl =
    (import.meta as any).env?.VITE_INZAN_DB_URL ||
    (import.meta as any).env?.VITE_INZAN_D1_API_URL ||
    (isD1AdapterActive() ? 'https://db.inzanathletics.com' : '');
  return String(envUrl || '').replace(/\/+$/, '');
}

function formatMonthTitle(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  if (!y || !m) return ym;
  return new Date(Date.UTC(y, m - 1, 1))
    .toLocaleDateString('en-US', {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    })
    .toUpperCase();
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
        if (targetCoach === 'Unattributed') {
          if (cl.coachName !== 'Unattributed' && cl.coachName !== 'Unassigned') return false;
        } else if (cl.coachName !== targetCoach) {
          return false;
        }
      }
      if (!q) return true;
      return `${cl.memberId} ${cl.name} ${cl.coachName} ${cl.discipline}`.toLowerCase().includes(q);
    });
  }, [data, selectedChip, search]);

  const monthTitle = formatMonthTitle(month);

  return (
    <div className="mx-auto max-w-3xl space-y-4 text-white">
      {/* MONTH Header Card */}
      <div className="rounded-2xl border border-white/10 bg-[#0d0d0d] p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.18em] text-zinc-400">
            <Calendar className="h-3.5 w-3.5 text-zinc-300" />
            <span>MONTH</span>
          </div>
          <h2 className="text-3xl font-black tracking-tight text-white uppercase leading-none">
            {monthTitle}
          </h2>
          <p className="text-xs text-zinc-400 pt-0.5">
            {data?.scopedToCoach
              ? `Monthly client and account details — ${data.scopedToCoach}`
              : 'Monthly client and account details'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Input
            type="month"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            className="h-9 w-[155px] rounded-xl border-white/15 bg-black text-white font-mono text-xs [color-scheme:dark]"
            aria-label="Select SGF month"
          />
          <button
            type="button"
            onClick={() => void fetchPortal(month)}
            title="Refresh"
            className="h-9 w-9 inline-flex items-center justify-center rounded-xl border border-white/15 bg-black text-zinc-300 hover:bg-white/10 hover:text-white transition-colors cursor-pointer"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {loading && !data ? (
        <div className="rounded-2xl border border-white/10 bg-[#0d0d0d] p-8 flex items-center justify-center gap-2 text-sm text-zinc-400">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading {monthTitle}…
        </div>
      ) : error ? (
        <div className="rounded-2xl border border-red-500/30 bg-[#0d0d0d] p-5 text-sm text-red-400 flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0" /> {error}
        </div>
      ) : data ? (
        <>
          {/* 1. TOTAL REVENUE */}
          <div className="rounded-2xl border border-white/10 bg-[#0d0d0d] p-5 space-y-2.5">
            <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.18em] text-zinc-400">
              <Wallet className="h-4 w-4 text-zinc-300" />
              <span>TOTAL REVENUE</span>
            </div>
            <div className="text-4xl font-black tracking-tight tabular-nums text-white">
              {Math.round(data.totalRevenue).toLocaleString()} EGP
            </div>
          </div>

          {/* 2. MONTHLY ACCOUNT (70% SGF / 30% INZAN) + per-coach breakdown */}
          <div className="rounded-2xl border border-white/10 bg-[#0d0d0d] p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.18em] text-zinc-400">
                <Wallet className="h-4 w-4 text-zinc-300" />
                <span>MONTHLY ACCOUNT</span>
              </div>
              <span className="rounded-full border border-white/15 px-2.5 py-0.5 text-[10px] font-semibold text-zinc-300">
                {Math.round(data.shareRate * 100)}% SGF · {Math.round((1 - data.shareRate) * 100)}% INZAN
              </span>
            </div>

            <div className="text-4xl font-black tracking-tight tabular-nums text-white">
              {Math.round(data.monthlyAccount).toLocaleString()} EGP
            </div>

            <div className="border-t border-white/10 pt-3 space-y-2.5">
              {data.coaches.map((c) => {
                const chipKey = `coach:${c.coachName}`;
                const active = selectedChip === chipKey;
                return (
                  <button
                    key={c.coachName}
                    type="button"
                    onClick={() => setSelectedChip(active ? 'all' : chipKey)}
                    className={`w-full flex items-center justify-between text-left rounded-lg px-1.5 py-1 transition-colors cursor-pointer ${
                      active ? 'bg-white/10 text-white' : 'hover:bg-white/5 text-zinc-200'
                    }`}
                  >
                    <span className="text-sm font-semibold truncate pr-3">C/ {c.coachName}</span>
                    <span className="text-sm font-bold tabular-nums shrink-0 text-white">
                      {Math.round(c.accountAmount).toLocaleString()} EGP
                    </span>
                  </button>
                );
              })}

              {data.unassigned.count > 0 && !data.scopedToCoach && (
                <button
                  type="button"
                  onClick={() => setSelectedChip(selectedChip === 'coach:Unattributed' ? 'all' : 'coach:Unattributed')}
                  className="w-full flex items-center justify-between text-left rounded-lg px-1.5 py-1 hover:bg-white/5 text-amber-400 cursor-pointer"
                >
                  <span className="text-sm font-semibold">Unattributed ({data.unassigned.count})</span>
                  <span className="text-sm font-bold tabular-nums shrink-0">
                    {Math.round(data.unassigned.accountAmount).toLocaleString()} EGP
                  </span>
                </button>
              )}

              {data.coaches.length === 0 && data.unassigned.count === 0 && (
                <p className="text-xs text-zinc-500">No SGF payments recorded for {monthTitle}.</p>
              )}
            </div>
          </div>

          {/* 3. CLIENTS */}
          <div className="rounded-2xl border border-white/10 bg-[#0d0d0d] p-5 space-y-2.5">
            <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.18em] text-zinc-400">
              <Users className="h-4 w-4 text-zinc-300" />
              <span>CLIENTS</span>
            </div>
            <div className="text-4xl font-black tracking-tight tabular-nums text-white">
              {data.clientsCount}
            </div>
          </div>

          {/* 4. SESSIONS DELIVERED (never prints 0 when sessions are not being logged) */}
          <div className="rounded-2xl border border-white/10 bg-[#0d0d0d] p-5 space-y-2.5">
            <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.18em] text-zinc-400">
              <Dumbbell className="h-4 w-4 text-zinc-300" />
              <span>SESSIONS DELIVERED</span>
            </div>
            {data.sessionsTracked ? (
              <div className="text-4xl font-black tracking-tight tabular-nums text-white">
                {data.sessionsDelivered}
              </div>
            ) : (
              <div className="space-y-0.5">
                <div className="text-base font-bold text-amber-400">No sessions logged yet</div>
                <div className="text-xs text-zinc-400">
                  Attendance is not being recorded for {monthTitle} yet.
                </div>
              </div>
            )}
          </div>

          {/* 5. Client Details Card matching Screenshot 2 */}
          <div className="rounded-2xl border border-white/10 bg-[#0d0d0d] overflow-hidden">
            <div className="p-5 pb-4 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-2xl font-black tracking-tight uppercase text-white leading-none">
                    {monthTitle}
                  </h3>
                  <p className="text-xs text-zinc-400 mt-1">
                    Client details and your account items
                  </p>
                </div>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-black px-3 py-1.5 text-xs font-bold tabular-nums text-white shrink-0">
                  <Users className="h-3.5 w-3.5 text-zinc-300" />
                  {filteredClients.length}
                </span>
              </div>

              {/* Horizontally scrollable filter chips */}
              <div className="flex items-center gap-2 overflow-x-auto pb-1">
                <button
                  type="button"
                  onClick={() => setSelectedChip('all')}
                  className={`shrink-0 px-4 py-1.5 rounded-full text-xs font-bold transition-colors cursor-pointer ${
                    selectedChip === 'all'
                      ? 'bg-white text-black'
                      : 'border border-white/15 bg-black text-zinc-300 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  All Clients
                </button>
                {chips.map((ch) => (
                  <button
                    key={ch.key}
                    type="button"
                    onClick={() => setSelectedChip(ch.key)}
                    className={`shrink-0 px-4 py-1.5 rounded-full text-xs font-semibold transition-colors cursor-pointer ${
                      selectedChip === ch.key
                        ? 'bg-white text-black font-bold'
                        : 'border border-white/15 bg-black text-zinc-300 hover:bg-white/10 hover:text-white'
                    }`}
                  >
                    {ch.label}
                  </button>
                ))}
              </div>

              {/* Search input */}
              <div className="relative">
                <Search className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search by Member ID, name, or coach..."
                  className="pl-9 h-9 rounded-xl border-white/15 bg-black text-white placeholder:text-zinc-500 text-xs"
                />
              </div>
            </div>

            <div className="overflow-x-auto border-t border-white/10">
              <table className="w-full text-left border-collapse min-w-[540px]">
                <thead>
                  <tr className="border-b border-white/10 text-[11px] font-bold uppercase tracking-[0.14em] text-zinc-400">
                    <th className="py-3 pl-5 pr-3 w-[110px]">MEMBER ID</th>
                    <th className="py-3 px-3">NAME</th>
                    <th className="py-3 px-3">PROGRAM</th>
                    <th className="py-3 pl-3 pr-5 text-right">AMOUNT</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/10">
                  {filteredClients.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-8 text-center text-xs text-zinc-500">
                        No clients match the current filter for {monthTitle}.
                      </td>
                    </tr>
                  ) : (
                    filteredClients.map((cl, i) => (
                      <tr key={`${cl.clientId || cl.name}-${cl.coachName}-${i}`} className="hover:bg-white/[0.03] transition-colors">
                        <td className="py-3.5 pl-5 pr-3 font-mono text-xs text-zinc-300 tabular-nums">
                          {cl.memberId || '—'}
                        </td>
                        <td className="py-3.5 px-3 text-sm font-medium text-white">
                          {cl.name}
                        </td>
                        <td className="py-3.5 px-3 text-xs text-zinc-400">
                          {cl.discipline} ·{' '}
                          <span className={cl.coachName === 'Unassigned' || cl.coachName === 'Unattributed' ? 'text-amber-400 font-semibold' : 'text-zinc-200'}>
                            {cl.coachName === 'Unassigned' || cl.coachName === 'Unattributed' ? 'Unattributed' : `C/ ${cl.coachName}`}
                          </span>
                        </td>
                        <td className="py-3.5 pl-3 pr-5 text-right font-mono text-xs font-bold text-white tabular-nums whitespace-nowrap">
                          {Math.round(cl.revenue).toLocaleString()} EGP
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
};
