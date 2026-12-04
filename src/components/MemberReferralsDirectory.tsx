import React, { useMemo, useState } from 'react';
import type { Client } from '../types';
import {
  buildReferralRelationships,
  buildReferrerLeaderboard,
  type ReferralRelationship,
} from '../utils/referralLinkHelpers';
import { safeFormatDate } from '../utils/dateUtils';
import { downloadCSV } from '../utils/download';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  ArrowRight,
  Award,
  CheckCircle2,
  Download,
  ExternalLink,
  GitBranch,
  Search,
  UserCheck,
  UserPlus,
  Users,
} from 'lucide-react';

interface MemberReferralsDirectoryProps {
  clients: Client[];
  onOpenProfile: (clientId: string) => void;
  branches?: string[];
  defaultBranch?: string;
}

function getStatusBadgeClass(status: ReferralRelationship['statusLabel']): string {
  switch (status) {
    case 'Active Member':
      return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30';
    case 'Expired Member':
      return 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30';
    case 'On Hold':
      return 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30';
    default:
      return 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30';
  }
}

/**
 * Interactive club-wide "Who Referred Whom" directory with pair view, grouped-by-referrer view,
 * conversion stats, filtering, CSV export, and direct clickable links to both profiles.
 */
export function MemberReferralsDirectory({
  clients,
  onOpenProfile,
  branches = [],
  defaultBranch = 'all',
}: MemberReferralsDirectoryProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'converted' | 'leads'>('all');
  const [branchFilter, setBranchFilter] = useState<string>(defaultBranch || 'all');
  const [viewMode, setViewMode] = useState<'pairs' | 'grouped'>('pairs');

  const allRelationships = useMemo(() => buildReferralRelationships(clients), [clients]);

  const availableBranches = useMemo(() => {
    const set = new Set<string>(branches.filter(Boolean));
    for (const rel of allRelationships) {
      if (rel.branch) set.add(rel.branch);
    }
    return Array.from(set).sort();
  }, [branches, allRelationships]);

  const filteredRelationships = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allRelationships.filter((rel) => {
      if (statusFilter === 'converted' && !rel.isConverted) return false;
      if (statusFilter === 'leads' && rel.isConverted) return false;
      if (branchFilter !== 'all' && rel.branch !== branchFilter) return false;
      if (!q) return true;
      const haystack = [
        rel.referrerName,
        rel.referrerMemberId || '',
        rel.referrerPhone || '',
        rel.referredName,
        rel.referredMemberId || '',
        rel.referredLeadId || '',
        rel.referredPhone || '',
        rel.packageName || '',
        rel.branch,
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [allRelationships, statusFilter, branchFilter, searchQuery]);

  const allLeaderboard = useMemo(
    () => buildReferrerLeaderboard(allRelationships),
    [allRelationships]
  );
  const filteredLeaderboard = useMemo(
    () => buildReferrerLeaderboard(filteredRelationships),
    [filteredRelationships]
  );

  const totalReferrals = allRelationships.length;
  const convertedCount = allRelationships.filter((r) => r.isConverted).length;
  const leadCount = totalReferrals - convertedCount;
  const conversionRate = totalReferrals > 0 ? Math.round((convertedCount / totalReferrals) * 100) : 0;

  const handleExportCsv = () => {
    const escape = (val: string) => `"${String(val || '').replace(/"/g, '""')}"`;
    const headers = [
      'Referrer Name',
      'Referrer Member ID',
      'Referred Name',
      'Referred ID',
      'Referred Phone',
      'Status',
      'Package',
      'Branch',
      'Date',
    ];
    const rows = filteredRelationships.map((r) => [
      r.referrerName,
      r.referrerMemberId || '',
      r.referredName,
      r.referredMemberId ? `#${r.referredMemberId}` : r.referredLeadId || '',
      r.referredPhone || '',
      r.statusLabel,
      r.packageName || '',
      r.branch || '',
      r.createdAt ? safeFormatDate(r.createdAt, 'yyyy-MM-dd', '') : '',
    ]);
    const csv = [headers, ...rows].map((row) => row.map(escape).join(',')).join('\n');
    downloadCSV(csv, `member-referrals-${new Date().toISOString().slice(0, 10)}.csv`);
  };

  return (
    <div className="space-y-4">
      {/* KPI Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Card className="border-border/70">
          <CardContent className="p-4 flex items-center justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                Total Referrals
              </p>
              <p className="text-2xl font-extrabold text-foreground mt-0.5">{totalReferrals}</p>
            </div>
            <div className="h-10 w-10 rounded-xl bg-primary/10 text-primary flex items-center justify-center shrink-0">
              <GitBranch className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>

        <Card className="border-emerald-500/30 bg-emerald-500/5">
          <CardContent className="p-4 flex items-center justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-300 uppercase tracking-wider">
                Became Members
              </p>
              <div className="flex items-baseline gap-2 mt-0.5">
                <p className="text-2xl font-extrabold text-emerald-600 dark:text-emerald-400">
                  {convertedCount}
                </p>
                <span className="text-xs font-bold text-emerald-600/80 dark:text-emerald-400/80">
                  {conversionRate}%
                </span>
              </div>
            </div>
            <div className="h-10 w-10 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
              <UserCheck className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>

        <Card className="border-amber-500/30 bg-amber-500/5">
          <CardContent className="p-4 flex items-center justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-amber-700 dark:text-amber-300 uppercase tracking-wider">
                In Lead Pipeline
              </p>
              <p className="text-2xl font-extrabold text-amber-600 dark:text-amber-400 mt-0.5">
                {leadCount}
              </p>
            </div>
            <div className="h-10 w-10 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
              <UserPlus className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>

        <Card className="border-border/70">
          <CardContent className="p-4 flex items-center justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                Referring Members
              </p>
              <p className="text-2xl font-extrabold text-foreground mt-0.5">
                {allLeaderboard.length}
              </p>
            </div>
            <div className="h-10 w-10 rounded-xl bg-primary/10 text-primary flex items-center justify-center shrink-0">
              <Award className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Controls Bar */}
      <Card className="border-border/70">
        <CardContent className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 flex-1">
            <div className="relative flex-1 min-w-[220px] max-w-md">
              <Search className="h-4 w-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search referrer, referred member, ID, or phone..."
                className="pl-9 h-9 bg-background text-sm"
              />
            </div>

            <div className="inline-flex items-center rounded-lg border bg-muted/40 p-1">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'converted', label: 'Converted Members' },
                  { id: 'leads', label: 'Leads Only' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setStatusFilter(opt.id)}
                  className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors ${
                    statusFilter === opt.id
                      ? 'bg-primary text-primary-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {availableBranches.length > 1 && (
              <select
                value={branchFilter}
                onChange={(e) => setBranchFilter(e.target.value)}
                className="h-9 rounded-lg border border-border bg-background px-3 text-xs font-medium text-foreground"
              >
                <option value="all">All Branches</option>
                {availableBranches.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div className="inline-flex items-center rounded-lg border bg-muted/40 p-1">
              <button
                type="button"
                onClick={() => setViewMode('pairs')}
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-semibold transition-colors ${
                  viewMode === 'pairs'
                    ? 'bg-primary text-primary-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                <ArrowRight className="h-3.5 w-3.5" />
                Who Referred Whom
              </button>
              <button
                type="button"
                onClick={() => setViewMode('grouped')}
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-semibold transition-colors ${
                  viewMode === 'grouped'
                    ? 'bg-primary text-primary-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                <Users className="h-3.5 w-3.5" />
                By Referrer ({filteredLeaderboard.length})
              </button>
            </div>

            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-9 text-xs font-semibold gap-1.5"
              onClick={handleExportCsv}
              disabled={filteredRelationships.length === 0}
            >
              <Download className="h-3.5 w-3.5" />
              Export CSV
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Main Results */}
      {filteredRelationships.length === 0 ? (
        <Card className="border-dashed">
          <CardContent className="p-10 text-center text-sm text-muted-foreground">
            {totalReferrals === 0
              ? 'No member referrals recorded yet.'
              : 'No referrals match the current search or filter.'}
          </CardContent>
        </Card>
      ) : viewMode === 'pairs' ? (
        <Card className="overflow-hidden border-border/70">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader className="bg-muted/30">
                <TableRow>
                  <TableHead className="text-[11px] uppercase font-bold">Referring Member</TableHead>
                  <TableHead className="text-[11px] uppercase font-bold">Referred Member / Lead</TableHead>
                  <TableHead className="text-[11px] uppercase font-bold">Phone</TableHead>
                  <TableHead className="text-[11px] uppercase font-bold">Status</TableHead>
                  <TableHead className="text-[11px] uppercase font-bold">Package</TableHead>
                  <TableHead className="text-[11px] uppercase font-bold">Branch</TableHead>
                  <TableHead className="text-[11px] uppercase font-bold">Date</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredRelationships.map((rel) => (
                  <TableRow key={rel.id} className="hover:bg-muted/30">
                    <TableCell className="py-3">
                      <div className="flex flex-col gap-0.5">
                        {rel.referrerClientId ? (
                          <button
                            type="button"
                            onClick={() => onOpenProfile(rel.referrerClientId!)}
                            className="inline-flex items-center gap-1.5 font-bold text-sm text-primary hover:underline cursor-pointer text-left"
                          >
                            <span>{rel.referrerName}</span>
                            <ExternalLink className="h-3 w-3 shrink-0" />
                          </button>
                        ) : (
                          <span className="font-semibold text-sm text-foreground">
                            {rel.referrerName}
                          </span>
                        )}
                        {rel.referrerMemberId && (
                          <span className="text-[11px] font-mono text-muted-foreground">
                            #{rel.referrerMemberId}
                          </span>
                        )}
                      </div>
                    </TableCell>

                    <TableCell className="py-3">
                      <div className="flex flex-col gap-0.5">
                        {rel.referredClientId ? (
                          <button
                            type="button"
                            onClick={() => onOpenProfile(rel.referredClientId!)}
                            className="inline-flex items-center gap-1.5 font-bold text-sm text-primary hover:underline cursor-pointer text-left"
                          >
                            <span>{rel.referredName}</span>
                            <ExternalLink className="h-3 w-3 shrink-0" />
                          </button>
                        ) : (
                          <span className="font-semibold text-sm text-foreground">
                            {rel.referredName}
                          </span>
                        )}
                        {(rel.referredMemberId || rel.referredLeadId) && (
                          <span className="text-[11px] font-mono text-muted-foreground">
                            {rel.referredMemberId
                              ? `#${rel.referredMemberId}`
                              : `Lead #${rel.referredLeadId}`}
                          </span>
                        )}
                      </div>
                    </TableCell>

                    <TableCell className="py-3 text-xs font-mono text-muted-foreground">
                      {rel.referredPhone || '—'}
                    </TableCell>

                    <TableCell className="py-3">
                      <Badge
                        variant="outline"
                        className={`text-[11px] font-semibold ${getStatusBadgeClass(rel.statusLabel)}`}
                      >
                        {rel.isConverted && <CheckCircle2 className="h-3 w-3 mr-1" />}
                        {rel.statusLabel}
                      </Badge>
                    </TableCell>

                    <TableCell className="py-3 text-xs">
                      {rel.packageName ? (
                        <Badge variant="outline" className="font-medium text-[11px]">
                          {rel.packageName}
                        </Badge>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>

                    <TableCell className="py-3 text-xs text-muted-foreground">
                      {rel.branch || '—'}
                    </TableCell>

                    <TableCell className="py-3 text-xs text-muted-foreground whitespace-nowrap">
                      {rel.createdAt ? safeFormatDate(rel.createdAt, 'dd MMM yyyy', '—') : '—'}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredLeaderboard.map((entry, idx) => (
            <Card key={entry.key} className="border-border/70">
              <CardHeader className="pb-3 border-b border-border/50 flex flex-row items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <Badge variant="outline" className="font-mono text-[10px] shrink-0">
                      #{idx + 1}
                    </Badge>
                    {entry.referrerClientId ? (
                      <button
                        type="button"
                        onClick={() => onOpenProfile(entry.referrerClientId!)}
                        className="inline-flex items-center gap-1.5 font-bold text-base text-primary hover:underline cursor-pointer truncate text-left"
                      >
                        <span className="truncate">{entry.referrerName}</span>
                        <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                      </button>
                    ) : (
                      <CardTitle className="text-base font-bold truncate">
                        {entry.referrerName}
                      </CardTitle>
                    )}
                    {entry.referrerMemberId && (
                      <Badge variant="secondary" className="font-mono text-[10px] shrink-0">
                        #{entry.referrerMemberId}
                      </Badge>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <Badge variant="secondary" className="text-[11px] font-bold">
                    {entry.totalReferred} Referred
                  </Badge>
                  <Badge className="bg-emerald-600 text-white text-[11px] font-bold">
                    {entry.convertedCount} Member{entry.convertedCount === 1 ? '' : 's'}
                  </Badge>
                </div>
              </CardHeader>
              <CardContent className="p-3 space-y-2 max-h-72 overflow-y-auto">
                {entry.referrals.map((rel) => (
                  <div
                    key={rel.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-border/60 bg-muted/20 px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      {rel.referredClientId ? (
                        <button
                          type="button"
                          onClick={() => onOpenProfile(rel.referredClientId!)}
                          className="inline-flex items-center gap-1.5 font-bold text-foreground hover:text-primary hover:underline cursor-pointer truncate text-left"
                        >
                          <span className="truncate">{rel.referredName}</span>
                          <ExternalLink className="h-3 w-3 shrink-0 text-primary" />
                        </button>
                      ) : (
                        <span className="font-semibold text-foreground">{rel.referredName}</span>
                      )}
                      <div className="text-[11px] text-muted-foreground font-mono">
                        {rel.referredMemberId
                          ? `#${rel.referredMemberId}`
                          : rel.referredLeadId
                          ? `Lead #${rel.referredLeadId}`
                          : 'Lead'}
                        {rel.referredPhone ? ` · ${rel.referredPhone}` : ''}
                      </div>
                    </div>
                    <Badge
                      variant="outline"
                      className={`text-[10px] shrink-0 font-semibold ${getStatusBadgeClass(rel.statusLabel)}`}
                    >
                      {rel.statusLabel}
                    </Badge>
                  </div>
                ))}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
