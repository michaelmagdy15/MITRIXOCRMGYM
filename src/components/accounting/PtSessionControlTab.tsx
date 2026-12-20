import React, { useMemo, useState } from 'react';
import type { Client, Coach, Package } from '../../types';
import { buildPtSessionControlRows, type PtSessionControlRow } from '../../utils/accountingWorkflow';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Activity, Download, Search } from 'lucide-react';

interface PtSessionControlTabProps {
  clients: Client[];
  packages: Package[];
  coaches: Coach[];
}

const formatEgp = (amount: number) => `${Math.round(Number(amount || 0)).toLocaleString()} EGP`;

const STATUS_BADGE_CLASS: Record<PtSessionControlRow['status'], string> = {
  Active: 'border-emerald-500/40 text-emerald-500',
  'Expiring Soon': 'border-amber-500/50 text-amber-500',
  Depleted: 'border-slate-500/40 text-slate-400',
  'Over-used': 'border-destructive/50 text-destructive',
  Expired: 'border-rose-500/40 text-rose-500',
};

export function PtSessionControlTab({ clients, packages, coaches }: PtSessionControlTabProps) {
  const [coachFilter, setCoachFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  const allRows = useMemo(() => buildPtSessionControlRows(clients, packages), [clients, packages]);

  const coachOptions = useMemo(() => {
    const set = new Set<string>();
    for (const c of coaches) if (c.name) set.add(c.name);
    for (const r of allRows) if (r.coachName) set.add(r.coachName);
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [coaches, allRows]);

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allRows.filter((r) => {
      if (coachFilter !== 'ALL' && r.coachName !== coachFilter) return false;
      if (statusFilter !== 'ALL' && r.status !== statusFilter) return false;
      if (q) {
        const hay = `${r.memberCode} ${r.memberName} ${r.phone} ${r.packageName} ${r.coachName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allRows, coachFilter, statusFilter, searchQuery]);

  const totals = useMemo(() => {
    let sessionsSold = 0;
    let sessionsUsed = 0;
    let sessionsRemaining = 0;
    let overUsedCount = 0;
    for (const r of filteredRows) {
      sessionsSold += r.sessionsTotal;
      sessionsUsed += r.sessionsUsed;
      sessionsRemaining += Math.max(0, r.sessionsRemaining);
      if (r.status === 'Over-used') overUsedCount += 1;
    }
    return { sessionsSold, sessionsUsed, sessionsRemaining, overUsedCount };
  }, [filteredRows]);

  const handleExportExcel = async () => {
    const XLSX = await import('xlsx');
    const sheetRows = filteredRows.map((r) => ({
      'Member ID': r.memberCode,
      'Member Name': r.memberName,
      Phone: r.phone,
      Package: r.packageName,
      Coach: r.coachName,
      'Paid (EGP)': r.paidAmount,
      'Total Sessions': r.sessionsTotal,
      'Used Sessions': r.sessionsUsed,
      'Remaining Sessions': r.sessionsRemaining,
      'Start Date': r.startDate,
      'Expiry Date': r.endDate,
      Status: r.status,
    }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(sheetRows), 'PT Session Control');
    XLSX.writeFile(wb, `INZAN_PT_Session_Control_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Card>
          <CardContent className="p-3.5">
            <p className="text-[11px] uppercase text-muted-foreground font-semibold">Tracked PT Packages</p>
            <p className="text-lg font-bold mt-1">{filteredRows.length}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3.5">
            <p className="text-[11px] uppercase text-muted-foreground font-semibold">Sessions Used / Sold</p>
            <p className="text-lg font-bold mt-1">
              {totals.sessionsUsed} / {totals.sessionsSold}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3.5">
            <p className="text-[11px] uppercase text-muted-foreground font-semibold">Sessions Remaining</p>
            <p className="text-lg font-bold mt-1 text-emerald-500">{totals.sessionsRemaining}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3.5">
            <p className="text-[11px] uppercase text-muted-foreground font-semibold">Over-Used Alerts</p>
            <p className="text-lg font-bold mt-1 text-destructive">{totals.overUsedCount}</p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
            <div>
              <CardTitle className="text-base flex items-center gap-2">
                <Activity className="w-4 h-4 text-primary" />
                PT & Session Package Control Tracker
              </CardTitle>
              <CardDescription>
                Live session consumption, remaining balance, and expiry audit across PT, Nutrition, SGF, and multi-session packs.
              </CardDescription>
            </div>
            <Button variant="outline" size="sm" onClick={handleExportExcel}>
              <Download className="w-3.5 h-3.5 mr-1.5" />
              Export Control Sheet (.xlsx)
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={coachFilter}
              onChange={(e) => setCoachFilter(e.target.value)}
              className="h-8 rounded-md border bg-background px-2.5 text-xs"
            >
              <option value="ALL">All Coaches</option>
              {coachOptions.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="h-8 rounded-md border bg-background px-2.5 text-xs"
            >
              <option value="ALL">All Statuses</option>
              <option value="Active">Active</option>
              <option value="Expiring Soon">Expiring Soon (7d)</option>
              <option value="Depleted">Depleted</option>
              <option value="Over-used">Over-used</option>
              <option value="Expired">Expired</option>
            </select>

            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-2.5" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search member name, #ID, phone, package..."
                className="h-8 pl-8 text-xs"
              />
            </div>
          </div>

          <div className="rounded-md border overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-muted/50 text-muted-foreground">
                <tr>
                  <th className="text-left p-2.5 font-semibold">Member</th>
                  <th className="text-left p-2.5 font-semibold">Package</th>
                  <th className="text-left p-2.5 font-semibold">Coach</th>
                  <th className="text-right p-2.5 font-semibold">Paid</th>
                  <th className="text-right p-2.5 font-semibold">Total</th>
                  <th className="text-right p-2.5 font-semibold">Used</th>
                  <th className="text-right p-2.5 font-semibold">Remaining</th>
                  <th className="text-left p-2.5 font-semibold">Expiry</th>
                  <th className="text-right p-2.5 font-semibold">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {filteredRows.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="p-6 text-center text-muted-foreground">
                      No session packages match your current filters.
                    </td>
                  </tr>
                ) : (
                  filteredRows.map((r, idx) => (
                    <tr key={`${r.clientId}-${r.packageName}-${idx}`} className="hover:bg-muted/30">
                      <td className="p-2.5">
                        <div className="font-semibold">{r.memberName}</div>
                        <div className="text-[11px] text-muted-foreground font-mono">#{r.memberCode}</div>
                      </td>
                      <td className="p-2.5 font-medium">{r.packageName}</td>
                      <td className="p-2.5">{r.coachName}</td>
                      <td className="p-2.5 text-right whitespace-nowrap">
                        {r.paidAmount > 0 ? formatEgp(r.paidAmount) : '—'}
                      </td>
                      <td className="p-2.5 text-right">{r.sessionsTotal}</td>
                      <td className="p-2.5 text-right">{r.sessionsUsed}</td>
                      <td className="p-2.5 text-right font-bold">{r.sessionsRemaining}</td>
                      <td className="p-2.5 whitespace-nowrap">{r.endDate || '—'}</td>
                      <td className="p-2.5 text-right whitespace-nowrap">
                        <Badge variant="outline" className={`text-[10px] ${STATUS_BADGE_CLASS[r.status]}`}>
                          {r.status}
                        </Badge>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
