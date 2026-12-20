import React, { useEffect, useMemo, useState } from 'react';
import {
  Award,
  TrendingUp,
  Users,
  Download,
  Search,
  RefreshCw,
  ShieldCheck,
  CreditCard,
} from 'lucide-react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from 'recharts';
import { useAppContext } from '../context';
import { computeSgfOwnerMetrics, SgfDateRange } from '../utils/sgfScope';
import { getEffectivePaymentCollected } from '../utils/pricing';
import { safeFormatDate } from '../utils/dateUtils';
import { downloadFile } from '../utils/download';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

export const SgfOwnerDashboard: React.FC = () => {
  const {
    payments,
    allClients,
    clients,
    packages,
    historicalPaymentsLoaded,
    loadingHistoricalPayments,
    fetchHistoricalPayments,
  } = useAppContext();

  const [dateRange, setDateRange] = useState<SgfDateRange>('month');
  const [searchQuery, setSearchQuery] = useState('');
  const [memberFilter, setMemberFilter] = useState<'all' | 'active' | 'expired' | 'q_id'>('all');

  useEffect(() => {
    if (!historicalPaymentsLoaded && !loadingHistoricalPayments && fetchHistoricalPayments) {
      void fetchHistoricalPayments();
    }
  }, [historicalPaymentsLoaded, loadingHistoricalPayments, fetchHistoricalPayments]);

  const clientPool = allClients && allClients.length > 0 ? allClients : clients;

  const metrics = useMemo(
    () => computeSgfOwnerMetrics(payments, clientPool, packages, dateRange),
    [payments, clientPool, packages, dateRange]
  );

  const clientById = useMemo(
    () => new Map(clientPool.map((c) => [c.id, c])),
    [clientPool]
  );

  const filteredPayments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return metrics.scopedPayments;
    return metrics.scopedPayments.filter((p) => {
      const c = clientById.get(p.clientId);
      const hay = `${c?.name || p.client_name || ''} ${c?.memberId || ''} ${p.packageType || ''} ${p.method || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [metrics.scopedPayments, searchQuery, clientById]);

  const filteredMembers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return metrics.scopedClients.filter((c) => {
      if (memberFilter === 'active' && c.status !== 'Active' && c.status !== 'Nearly Expired') return false;
      if (memberFilter === 'expired' && c.status !== 'Expired') return false;
      if (
        memberFilter === 'q_id' &&
        String(c.memberCodePrefix || '').toUpperCase() !== 'Q' &&
        !/^Q\d+/i.test(String(c.memberId || ''))
      ) {
        return false;
      }
      if (!q) return true;
      const hay = `${c.name || ''} ${c.memberId || ''} ${c.phone || ''} ${c.packageType || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [metrics.scopedClients, memberFilter, searchQuery]);

  const handleExportCsv = () => {
    const rows = [
      ['Date', 'Member', 'Member ID', 'Program / Package', 'Method', 'Amount Collected (LE)'],
      ...filteredPayments.map((p) => {
        const c = clientById.get(p.clientId);
        return [
          safeFormatDate(p.date || p.created_at, 'yyyy-MM-dd'),
          c?.name || p.client_name || '',
          c?.memberId || '',
          p.packageType || '',
          p.method || '',
          String(getEffectivePaymentCollected(p)),
        ];
      }),
    ];
    const csv = rows
      .map((r) => r.map((v) => `"${String(v || '').replace(/"/g, '""')}"`).join(','))
      .join('\n');
    downloadFile(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `SGF_Academy_Income_${dateRange}.csv`);
  };

  return (
    <div className="space-y-6 p-4 md:p-6 max-w-7xl mx-auto">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="h-11 w-11 rounded-2xl bg-amber-500/15 border border-amber-500/35 text-amber-400 flex items-center justify-center shrink-0">
            <Award className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-2xl font-black tracking-tight uppercase">
                SGF / MMA Academy Portal
              </h1>
              <Badge className="bg-emerald-500/15 text-emerald-400 border-emerald-500/30 text-[10px]">
                <ShieldCheck className="h-3 w-3 mr-1" /> SGF Revenue Scope Only
              </Badge>
            </div>
            <p className="text-xs text-muted-foreground">
              Dedicated financial and roster breakdown strictly for SGF / MMA / Kickboxing / Martial Arts programs.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl border bg-muted/50 p-1">
            {(
              [
                { id: 'today', label: 'Today' },
                { id: 'month', label: 'This Month' },
                { id: 'quarter', label: 'Quarter' },
                { id: 'all', label: 'All Time' },
              ] as Array<{ id: SgfDateRange; label: string }>
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setDateRange(opt.id)}
                className={`px-3 py-1 rounded-lg text-xs font-bold cursor-pointer ${
                  dateRange === opt.id
                    ? 'bg-amber-500 text-black'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {!historicalPaymentsLoaded && fetchHistoricalPayments && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={loadingHistoricalPayments}
              onClick={() => void fetchHistoricalPayments()}
            >
              <RefreshCw
                className={`h-3.5 w-3.5 mr-1.5 ${loadingHistoricalPayments ? 'animate-spin' : ''}`}
              />
              Sync Full History
            </Button>
          )}

          <Button type="button" variant="outline" size="sm" onClick={handleExportCsv}>
            <Download className="h-3.5 w-3.5 mr-1.5" />
            Export SGF CSV
          </Button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="border-amber-500/30 bg-amber-500/5">
          <CardContent className="p-4 space-y-1">
            <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-muted-foreground">
              <span>SGF Income ({dateRange})</span>
              <TrendingUp className="h-4 w-4 text-amber-400" />
            </div>
            <div className="text-2xl font-black text-amber-400 tabular-nums">
              {Math.round(metrics.totalRevenue).toLocaleString()} LE
            </div>
            <div className="text-xs text-muted-foreground">
              Today: {Math.round(metrics.todayRevenue).toLocaleString()} LE
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4 space-y-1">
            <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-muted-foreground">
              <span>SGF Transactions</span>
              <CreditCard className="h-4 w-4 text-emerald-400" />
            </div>
            <div className="text-2xl font-black tabular-nums">{metrics.transactionCount}</div>
            <div className="text-xs text-muted-foreground">Settled Academy payments</div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4 space-y-1">
            <div className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
              Member vs Outsider (Q-ID)
            </div>
            <div className="text-base font-black text-emerald-400 tabular-nums">
              Gym Members: {Math.round(metrics.memberRateRevenue).toLocaleString()} LE
            </div>
            <div className="text-sm font-bold text-sky-400 tabular-nums">
              Outsiders (Q-ID): {Math.round(metrics.outsiderQRevenue).toLocaleString()} LE
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4 space-y-1">
            <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-muted-foreground">
              <span>SGF Athletes Roster</span>
              <Users className="h-4 w-4 text-purple-400" />
            </div>
            <div className="text-2xl font-black tabular-nums">
              {metrics.activeSgfMembers}{' '}
              <span className="text-xs font-semibold text-emerald-400">Active</span>
            </div>
            <div className="text-xs text-muted-foreground">
              {metrics.expiredSgfMembers} Expired · {metrics.scopedClients.length} Total
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">6-Month SGF Academy Revenue Trend</CardTitle>
            <CardDescription className="text-xs">Excludes non-SGF Gym, PT, Physio &amp; Nutrition</CardDescription>
          </CardHeader>
          <CardContent className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={metrics.monthlyTrend}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} width={55} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#121212',
                    border: '1px solid #2a2a2a',
                    borderRadius: '10px',
                    fontSize: '12px',
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="amount"
                  name="Revenue (LE)"
                  stroke="#d4af37"
                  fill="#d4af37"
                  fillOpacity={0.22}
                  strokeWidth={2}
                />
              </AreaChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Revenue by SGF Program</CardTitle>
            <CardDescription className="text-xs">Breakdown inside selected date filter</CardDescription>
          </CardHeader>
          <CardContent className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={metrics.byPackage.slice(0, 8)}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                <XAxis dataKey="packageName" tick={{ fontSize: 10 }} />
                <YAxis tick={{ fontSize: 11 }} width={55} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#121212',
                    border: '1px solid #2a2a2a',
                    borderRadius: '10px',
                    fontSize: '12px',
                  }}
                />
                <Bar dataKey="amount" name="Revenue (LE)" fill="#10b981" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
      </div>

      {/* Search Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[240px] max-w-md">
          <Search className="h-4 w-4 absolute left-3 top-2.5 text-muted-foreground" />
          <Input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filter SGF athletes, programs, IDs..."
            className="h-9 pl-9 text-xs"
          />
        </div>
        <div className="flex items-center gap-1.5">
          {(
            [
              { id: 'all', label: 'All SGF' },
              { id: 'active', label: 'Active' },
              { id: 'expired', label: 'Expired' },
              { id: 'q_id', label: 'Q-ID Outsiders' },
            ] as const
          ).map((f) => (
            <Button
              key={f.id}
              type="button"
              size="sm"
              variant={memberFilter === f.id ? 'default' : 'outline'}
              onClick={() => setMemberFilter(f.id)}
              className="h-8 text-xs"
            >
              {f.label}
            </Button>
          ))}
        </div>
      </div>

      {/* SGF Payments + Athletes Tables */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <Card className="lg:col-span-7">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">SGF Academy Payments ({filteredPayments.length})</CardTitle>
          </CardHeader>
          <CardContent className="p-0 max-h-96 overflow-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-xs">Date</TableHead>
                  <TableHead className="text-xs">Athlete</TableHead>
                  <TableHead className="text-xs">Program</TableHead>
                  <TableHead className="text-xs">Method</TableHead>
                  <TableHead className="text-xs text-right">Collected</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredPayments.slice(0, 100).map((p) => {
                  const c = clientById.get(p.clientId);
                  return (
                    <TableRow key={p.id}>
                      <TableCell className="text-xs text-muted-foreground">
                        {safeFormatDate(p.date || p.created_at, 'MMM d, yyyy')}
                      </TableCell>
                      <TableCell className="text-xs font-semibold">
                        {c?.name || p.client_name || 'Member'}{' '}
                        {c?.memberId && (
                          <span className="font-mono text-[10px] text-muted-foreground">
                            ({c.memberId})
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="text-xs">{p.packageType}</TableCell>
                      <TableCell className="text-xs">{p.method}</TableCell>
                      <TableCell className="text-xs font-bold text-right text-emerald-400">
                        {getEffectivePaymentCollected(p).toLocaleString()} LE
                      </TableCell>
                    </TableRow>
                  );
                })}
                {filteredPayments.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={5} className="text-center text-xs text-muted-foreground py-8">
                      No SGF Academy transactions in this range.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        <Card className="lg:col-span-5">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">SGF Athletes ({filteredMembers.length})</CardTitle>
          </CardHeader>
          <CardContent className="p-0 max-h-96 overflow-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-xs">Member</TableHead>
                  <TableHead className="text-xs">Code</TableHead>
                  <TableHead className="text-xs">Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredMembers.slice(0, 100).map((m) => (
                  <TableRow key={m.id}>
                    <TableCell className="text-xs font-semibold">
                      {m.name}
                      <div className="text-[10px] text-muted-foreground truncate max-w-[180px]">
                        {m.packageType || 'SGF'}
                      </div>
                    </TableCell>
                    <TableCell className="text-xs font-mono">
                      {m.memberId || m.barcode || '-'}
                    </TableCell>
                    <TableCell className="text-xs">
                      <Badge
                        variant="outline"
                        className={
                          m.status === 'Active' || m.status === 'Nearly Expired'
                            ? 'border-emerald-500/40 text-emerald-400 text-[10px]'
                            : 'text-[10px]'
                        }
                      >
                        {m.status}
                      </Badge>
                    </TableCell>
                  </TableRow>
                ))}
                {filteredMembers.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={3} className="text-center text-xs text-muted-foreground py-8">
                      No SGF athletes match this filter.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </div>
    </div>
  );
};

export default SgfOwnerDashboard;
