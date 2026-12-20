import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Download,
  PanelRightOpen,
  Phone,
  PhoneCall,
  PhoneMissed,
  Search,
  Sparkles,
} from 'lucide-react';
import type { Client, User } from '../../types';
import { openClickToCallModal } from '../../services/clickToCallService';
import { safeFormatDate } from '../../utils/dateUtils';
import { cairoCurrentMonthKey, cairoDayKey, monthBounds } from '../../utils/noteMeta';
import { downloadFile } from '../../utils/download';
import {
  computeCallLogMetrics,
  extractUnifiedCallLogs,
  type UnifiedCallLogRow,
} from '../../utils/frappeSalesSuite';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

export interface SalesCallLogsPanelProps {
  leads: Client[];
  users: User[];
  currentUser: User | null;
  canSeeAllSalesNumbers: boolean;
  onOpenLeadWorkspace: (lead: Client) => void;
}

/**
 * Frappe CRM-inspired unified Call & Activity Logs view tailored for gym sales reps & managers.
 */
export const SalesCallLogsPanel: React.FC<SalesCallLogsPanelProps> = ({
  leads,
  users,
  currentUser,
  canSeeAllSalesNumbers,
  onOpenLeadWorkspace,
}) => {
  const [search, setSearch] = useState('');
  const [channelFilter, setChannelFilter] = useState<string>('all');
  const [outcomeFilter, setOutcomeFilter] = useState<string>('all');
  const [dateRange, setDateRange] = useState<'today' | '7d' | '30d' | 'all'>('7d');
  const [monthFilter, setMonthFilter] = useState<string>(() => cairoCurrentMonthKey());
  const [authorFilter, setAuthorFilter] = useState<string>('all');

  const leadMap = useMemo(() => {
    const map = new Map<string, Client>();
    for (const l of leads) map.set(l.id, l);
    return map;
  }, [leads]);

  const allLogs = useMemo(
    () =>
      extractUnifiedCallLogs(leads, {
        canSeeAllSalesNumbers,
        currentUserId: currentUser?.id,
        currentUserName: currentUser?.name,
      }),
    [leads, canSeeAllSalesNumbers, currentUser?.id, currentUser?.name]
  );

  const authorOptions = useMemo(() => {
    if (!canSeeAllSalesNumbers) return [];
    const set = new Set<string>();
    for (const r of allLogs) {
      if (r.author) set.add(r.author);
    }
    for (const u of users) {
      if (u.name) set.add(u.name);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [allLogs, users, canSeeAllSalesNumbers]);

  const filteredLogs = useMemo(() => {
    const q = search.trim().toLowerCase();
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const cutoffMs =
      dateRange === 'today'
        ? startOfToday
        : dateRange === '7d'
        ? Date.now() - 7 * 24 * 60 * 60 * 1000
        : dateRange === '30d'
        ? Date.now() - 30 * 24 * 60 * 60 * 1000
        : 0;

    return allLogs.filter((row) => {
      if (monthFilter) {
        if (!cairoDayKey(row.timestampMs).startsWith(monthFilter)) return false;
      } else if (cutoffMs > 0 && row.timestampMs < cutoffMs) {
        return false;
      }
      if (channelFilter !== 'all' && row.channel.toLowerCase() !== channelFilter.toLowerCase()) {
        return false;
      }
      if (
        outcomeFilter !== 'all' &&
        row.outcome.trim().toLowerCase() !== outcomeFilter.trim().toLowerCase()
      ) {
        return false;
      }
      if (
        canSeeAllSalesNumbers &&
        authorFilter !== 'all' &&
        row.author.toLowerCase() !== authorFilter.toLowerCase()
      ) {
        return false;
      }
      if (q) {
        const hit =
          row.leadName.toLowerCase().includes(q) ||
          row.leadPhone.includes(q) ||
          row.notes.toLowerCase().includes(q) ||
          row.author.toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
  }, [allLogs, search, channelFilter, outcomeFilter, dateRange, monthFilter, authorFilter, canSeeAllSalesNumbers]);

  const metrics = useMemo(() => computeCallLogMetrics(filteredLogs), [filteredLogs]);

  const handleExportCsv = () => {
    const header = ['Date', 'Lead', 'Phone', 'Channel', 'Outcome', 'Notes', 'Rep'];
    const lines = filteredLogs.slice(0, 2000).map((r) =>
      [
        r.dateIso,
        r.leadName,
        r.leadPhone,
        r.channel,
        r.outcome,
        (r.notes || '').replace(/"/g, '""'),
        r.author,
      ]
        .map((cell) => `"${String(cell || '')}"`)
        .join(',')
    );
    downloadFile(
      [header.join(','), ...lines].join('\n'),
      `inzan-call-logs-${new Date().toISOString().slice(0, 10)}.csv`,
      'text/csv;charset=utf-8;'
    );
  };

  const renderCallBack = (row: UnifiedCallLogRow) => {
    const lead = leadMap.get(row.leadId);
    return (
      <Button
        type="button"
        size="sm"
        className="h-7 px-2 bg-emerald-600 hover:bg-emerald-500 text-white text-[11px]"
        onClick={() =>
          openClickToCallModal({
            clientId: row.leadId,
            memberId: lead?.memberId,
            name: row.leadName,
            phone: row.leadPhone,
            branch: lead?.branch,
            source: row.leadSource,
            status: row.leadStatus,
          })
        }
      >
        <Phone className="h-3 w-3 mr-1" /> Call Back
      </Button>
    );
  };

  return (
    <div className="space-y-4">
      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Card>
          <CardContent className="p-3.5 flex items-center justify-between">
            <div>
              <div className="text-[11px] text-muted-foreground uppercase font-semibold">
                Total Logged Touchpoints
              </div>
              <div className="text-2xl font-bold font-mono">{metrics.totalCalls}</div>
            </div>
            <PhoneCall className="h-5 w-5 text-sky-400" />
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3.5 flex items-center justify-between">
            <div>
              <div className="text-[11px] text-muted-foreground uppercase font-semibold">
                Answer / Connect Rate
              </div>
              <div className="text-2xl font-bold font-mono text-emerald-400">
                {metrics.answerRatePct}%
              </div>
            </div>
            <CheckCircle2 className="h-5 w-5 text-emerald-400" />
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3.5 flex items-center justify-between">
            <div>
              <div className="text-[11px] text-muted-foreground uppercase font-semibold">
                Trials / Tours Booked
              </div>
              <div className="text-2xl font-bold font-mono text-purple-400">
                {metrics.trialsScheduled}
              </div>
            </div>
            <Sparkles className="h-5 w-5 text-purple-400" />
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3.5 flex items-center justify-between">
            <div>
              <div className="text-[11px] text-muted-foreground uppercase font-semibold">
                Interested Outcomes
              </div>
              <div className="text-2xl font-bold font-mono text-amber-400">
                {metrics.interestedCount}
              </div>
            </div>
            <PhoneMissed className="h-5 w-5 text-amber-400" />
          </CardContent>
        </Card>
      </div>

      {/* Filters */}
      <Card>
        <CardContent className="p-3 flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 top-2.5" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search lead, phone, note, or rep..."
              className="h-8 text-xs pl-8"
            />
          </div>
          <div className="flex items-center gap-1.5">
            <Input
              type="month"
              value={monthFilter}
              onChange={(e) => setMonthFilter(e.target.value)}
              aria-label="Filter logs by month"
              className="h-8 w-[145px] text-xs"
            />
            {monthFilter && (
              <>
                <Badge variant="secondary" className="text-[10px] whitespace-nowrap">
                  {monthBounds(monthFilter)?.label || monthFilter} · {filteredLogs.length} entries
                </Badge>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-8 px-2 text-xs"
                  onClick={() => setMonthFilter('')}
                >
                  Clear
                </Button>
              </>
            )}
          </div>
          <Select value={dateRange} onValueChange={(v) => { setMonthFilter(''); setDateRange(v as typeof dateRange); }}>
            <SelectTrigger className="h-8 w-[120px] text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="today">Today</SelectItem>
              <SelectItem value="7d">Last 7 Days</SelectItem>
              <SelectItem value="30d">Last 30 Days</SelectItem>
              <SelectItem value="all">All Time</SelectItem>
            </SelectContent>
          </Select>
          <Select value={channelFilter} onValueChange={setChannelFilter}>
            <SelectTrigger className="h-8 w-[120px] text-xs">
              <SelectValue placeholder="Channel" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Channels</SelectItem>
              <SelectItem value="Call">Call</SelectItem>
              <SelectItem value="WhatsApp">WhatsApp</SelectItem>
              <SelectItem value="Visit">Visit</SelectItem>
              <SelectItem value="Email">Email</SelectItem>
            </SelectContent>
          </Select>
          <Select value={outcomeFilter} onValueChange={setOutcomeFilter}>
            <SelectTrigger className="h-8 w-[145px] text-xs">
              <SelectValue placeholder="Outcome" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Outcomes</SelectItem>
              <SelectItem value="Interested">Interested</SelectItem>
              <SelectItem value="Scheduled Trial">Scheduled Trial</SelectItem>
              <SelectItem value="Not Answered">Not Answered</SelectItem>
              <SelectItem value="Not Interested">Not Interested</SelectItem>
              <SelectItem value="Rejected">Rejected</SelectItem>
              <SelectItem value="Other">Other</SelectItem>
            </SelectContent>
          </Select>
          {canSeeAllSalesNumbers && authorOptions.length > 0 && (
            <Select value={authorFilter} onValueChange={setAuthorFilter}>
              <SelectTrigger className="h-8 w-[150px] text-xs">
                <SelectValue placeholder="All Reps" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Sales Reps</SelectItem>
                {authorOptions.map((a) => (
                  <SelectItem key={a} value={a}>
                    {a}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-8 text-xs gap-1.5"
            onClick={handleExportCsv}
          >
            <Download className="h-3.5 w-3.5" /> Export CSV
          </Button>
        </CardContent>
      </Card>

      {/* Logs Table */}
      <Card>
        <CardContent className="p-0 overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="text-xs">Timestamp</TableHead>
                <TableHead className="text-xs">Lead / Member</TableHead>
                <TableHead className="text-xs">Channel</TableHead>
                <TableHead className="text-xs">Outcome</TableHead>
                <TableHead className="text-xs">Notes</TableHead>
                <TableHead className="text-xs">Consultant</TableHead>
                <TableHead className="text-xs text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredLogs.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={7} className="text-center py-10 text-xs text-muted-foreground">
                    No call logs match the selected filters.
                  </TableCell>
                </TableRow>
              ) : (
                filteredLogs.slice(0, 120).map((row) => {
                  const lead = leadMap.get(row.leadId);
                  return (
                    <TableRow key={row.id}>
                      <TableCell className="text-[11px] font-mono text-muted-foreground whitespace-nowrap">
                        {safeFormatDate(row.dateIso, 'MMM d, HH:mm')}
                      </TableCell>
                      <TableCell className="text-xs">
                        <div className="font-semibold text-foreground">{row.leadName}</div>
                        <div className="text-[10px] font-mono text-muted-foreground">
                          {row.leadPhone || 'No phone'}
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className="text-[10px]">
                          {row.channel}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant={
                            row.outcome.toLowerCase().includes('not answer')
                              ? 'destructive'
                              : 'secondary'
                          }
                          className="text-[10px]"
                        >
                          {row.outcome}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground max-w-[280px] truncate">
                        {row.notes || '—'}
                      </TableCell>
                      <TableCell className="text-xs">{row.author}</TableCell>
                      <TableCell className="text-right">
                        <div className="inline-flex items-center gap-1">
                          {renderCallBack(row)}
                          {lead && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="h-7 px-2 text-[11px]"
                              onClick={() => onOpenLeadWorkspace(lead)}
                              title="Open Split Workspace"
                            >
                              <PanelRightOpen className="h-3 w-3 text-sky-400" />
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
};
