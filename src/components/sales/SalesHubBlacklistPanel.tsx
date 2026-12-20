import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  UserPlus,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import type { Client, User } from '../../types';
import { addAuditLog } from '../../services/auditService';
import { downloadFile } from '../../utils/download';
import { safeFormatDate } from '../../utils/dateUtils';
import {
  BLACKLIST_REP_ID,
  BLACKLIST_REP_NAME,
  isClientBlacklisted,
} from '../../utils/blacklist';
import { canApproveBlacklistRestore } from '../../utils/blacklistRestore';
import { directRestoreFromBlacklist } from '../../services/blacklistRestoreService';
import { BlacklistRestoreApprovals, BlacklistRestoreButton } from './BlacklistRestoreControls';
import { buildMemberProfileHref, handleSpaAnchorClick } from '../../utils/memberLink';
import {
  blacklistClientsD1,
  isD1AdapterActive,
  previewTransferFilterD1,
  searchClientsFastD1,
  syncRedgitsBlacklistD1,
} from '../../lib/d1FirestoreAdapter';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

export interface SalesHubBlacklistPanelProps {
  clients: Client[];
  currentUser: User | null;
  canBlacklist: boolean;
  updateClient: (clientId: string, data: Record<string, any>) => Promise<any>;
  onOpenMemberProfile: (clientId: string) => void;
}

const PAGE_SIZE = 25;

function getBlacklistReason(c: any): string {
  const direct = String(c?.blacklistedReason || c?.blacklistReason || '').trim();
  if (direct && direct.toLowerCase() !== 'blacklisted') return direct;
  if (Array.isArray(c?.comments) && c.comments.length > 0) {
    const last = String(c.comments[c.comments.length - 1]?.text || '').trim();
    if (last) return last;
  }
  const lc = String(c?.lastCall?.text || c?.lastCallText || '').trim();
  if (lc) return lc;
  return c?.outOfSelection ? 'Out of Selection / Rejected' : 'No reason recorded';
}

function normalizeDisplayPhone(raw?: string): string {
  const d = String(raw || '').replace(/\D/g, '');
  if (!d) return '—';
  if (d.startsWith('01') && d.length === 11) return `+2${d}`;
  if (d.startsWith('1') && d.length === 10) return `+20${d}`;
  if (d.startsWith('20')) return `+${d}`;
  return String(raw || '').trim();
}

export const SalesHubBlacklistPanel: React.FC<SalesHubBlacklistPanelProps> = ({
  clients,
  currentUser,
  canBlacklist,
  updateClient,
  onOpenMemberProfile,
}) => {
  const d1Active = isD1AdapterActive();

  const [tableSearch, setTableSearch] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [page, setPage] = useState(1);
  const [loadingList, setLoadingList] = useState(false);
  const [serverRows, setServerRows] = useState<Client[]>([]);
  const [serverTotal, setServerTotal] = useState(0);
  const [serverTotalPages, setServerTotalPages] = useState(1);

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [busyAction, setBusyAction] = useState(false);

  // Sync / Sweep Out-of-Selection states
  const [syncingRedgits, setSyncingRedgits] = useState(false);
  const [sweepPreview, setSweepPreview] = useState<{
    total: number;
    matchedIds: string[];
    repBreakdown: Array<{ rep: string; count: number }>;
    sampleNames: string[];
  } | null>(null);
  const [sweepReason, setSweepReason] = useState('');
  const [loadingSweep, setLoadingSweep] = useState(false);

  // Quick Add Search Bar state
  const [addSearchQuery, setAddSearchQuery] = useState('');
  const [addReason, setAddReason] = useState('');
  const [addSearching, setAddSearching] = useState(false);
  const [addCandidates, setAddCandidates] = useState<Client[] | null>(null);

  const loadBlacklistPage = useCallback(
    async (targetPage: number, queryText: string) => {
      if (!d1Active) return;
      setLoadingList(true);
      try {
        const res = await previewTransferFilterD1<Client>(
          { autoReport: 'blacklisted' },
          undefined,
          5000,
          {
            page: targetPage,
            pageSize: PAGE_SIZE,
            tableSearch: queryText.trim(),
          }
        );
        setServerRows(Array.isArray(res.preview) ? res.preview : []);
        setServerTotal(Number(res.total || 0));
        setServerTotalPages(Math.max(1, Number(res.totalPages || 1)));
      } catch (err: any) {
        toast.error(err?.message || 'Failed to load Blacklist from server');
      } finally {
        setLoadingList(false);
      }
    },
    [d1Active]
  );

  useEffect(() => {
    if (d1Active) {
      void loadBlacklistPage(page, appliedSearch);
    }
  }, [d1Active, page, appliedSearch, loadBlacklistPage]);

  // Local fallback if D1 is disabled
  const localFiltered = useMemo(() => {
    if (d1Active) return [];
    const q = appliedSearch.trim().toLowerCase();
    return (clients || [])
      .filter((c) => c && !c.isDeleted && isClientBlacklisted(c))
      .filter((c) => {
        if (!q) return true;
        const hay = `${c.name || ''} ${c.phone || ''} ${c.memberId || ''} ${c.leadId || ''} ${getBlacklistReason(c)}`.toLowerCase();
        return hay.includes(q);
      });
  }, [d1Active, clients, appliedSearch]);

  const displayedRows = useMemo(() => {
    if (d1Active) return serverRows;
    const start = (page - 1) * PAGE_SIZE;
    return localFiltered.slice(start, start + PAGE_SIZE);
  }, [d1Active, serverRows, localFiltered, page]);

  const totalCount = d1Active ? serverTotal : localFiltered.length;
  const totalPages = d1Active
    ? serverTotalPages
    : Math.max(1, Math.ceil(localFiltered.length / PAGE_SIZE));

  const allDisplayedSelected =
    displayedRows.length > 0 && displayedRows.every((r) => selectedIds.includes(r.id));

  const toggleSelectRow = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const toggleSelectAllDisplayed = () => {
    if (allDisplayedSelected) {
      const visibleSet = new Set(displayedRows.map((r) => r.id));
      setSelectedIds((prev) => prev.filter((id) => !visibleSet.has(id)));
    } else {
      const merged = new Set([...selectedIds, ...displayedRows.map((r) => r.id)]);
      setSelectedIds(Array.from(merged));
    }
  };

  const applyBlacklistChange = async (
    ids: string[],
    blacklisted: boolean,
    reason?: string
  ) => {
    if (!canBlacklist) {
      toast.error('Requires members.blacklist permission.');
      return;
    }
    if (ids.length === 0) return;
    if (!blacklisted) {
      // Restores are approval-gated: only approvers may restore directly (auto-recorded as approved requests).
      if (!canApproveBlacklistRestore(currentUser)) {
        toast.error('Restoring requires General Manager / CEO approval. Use "Request restore" on the row.');
        return;
      }
      setBusyAction(true);
      try {
        const byId = new Map<string, Client>([...(clients || []), ...serverRows].map((c) => [c.id, c]));
        for (const id of ids) {
          await directRestoreFromBlacklist(byId.get(id) || ({ id } as any), currentUser, reason || 'Bulk restore by approver');
        }
        toast.success(`Restored ${ids.length} account(s) from Black-List.`);
        setSelectedIds((prev) => prev.filter((id) => !ids.includes(id)));
        if (d1Active) await loadBlacklistPage(page, appliedSearch);
      } catch (err: any) {
        toast.error(err?.message || 'Restore failed');
      } finally {
        setBusyAction(false);
      }
      return;
    }
    setBusyAction(true);
    try {
      if (d1Active) {
        const res = await blacklistClientsD1({
          clientIds: ids,
          blacklisted,
          reason: reason?.trim() || (blacklisted ? 'Rejected / Blacklisted' : 'Restored from Black-List'),
        });
        toast.success(
          blacklisted
            ? `Blacklisted ${res.updated} account(s).`
            : `Removed ${res.updated} account(s) from Black-List.`
        );
      } else {
        const nowIso = new Date().toISOString();
        const actorName = currentUser?.name || currentUser?.email || 'Admin';
        await Promise.all(
          ids.map((id) =>
            updateClient(
              id,
              blacklisted
                ? {
                    isBlacklisted: true,
                    blacklisted: true,
                    assignedTo: BLACKLIST_REP_ID,
                    salesName: BLACKLIST_REP_NAME,
                    salesRep: BLACKLIST_REP_NAME,
                    outOfSelection: true,
                    stage: 'Lost',
                    blacklistedReason: reason?.trim() || 'Rejected / Blacklisted',
                    blacklistedAt: nowIso,
                    blacklistedBy: actorName,
                    blacklistedById: currentUser?.id || null,
                  }
                : {
                    isBlacklisted: false,
                    blacklisted: false,
                    outOfSelection: false,
                    stage: 'Follow Up',
                    blacklistedReason: '',
                    restoredAt: nowIso,
                    restoredBy: actorName,
                  }
            )
          )
        );
        toast.success(
          blacklisted
            ? `Blacklisted ${ids.length} account(s).`
            : `Removed ${ids.length} account(s) from Black-List.`
        );
      }

      const auditAction = blacklisted ? ('REJECT' as const) : ('APPROVE' as const);
      const targetEntityId = ids.length === 1 ? String(ids[0] || '') : `bulk:${ids.length}`;
      void addAuditLog(
        auditAction,
        'CLIENT',
        targetEntityId,
        `${blacklisted ? 'Blacklisted' : 'Unblacklisted'} ${ids.length} account(s)${reason ? `: ${reason}` : ''}`,
        currentUser?.name || currentUser?.email || 'Staff',
        { reason: reason?.trim() || (blacklisted ? 'Blacklisted' : 'Removed from Black-List') }
      ).catch(() => {});

      setSelectedIds((prev) => prev.filter((id) => !ids.includes(id)));
      if (d1Active) {
        await loadBlacklistPage(page, appliedSearch);
      }
    } catch (err: any) {
      toast.error(err?.message || 'Blacklist update failed');
    } finally {
      setBusyAction(false);
    }
  };

  const handleSyncRedgits = async () => {
    if (!canBlacklist || !d1Active) return;
    if (!window.confirm('Sync the Black-List from RedGITS now? This will mark newly matched RedGITS Black-List accounts in the CRM.')) {
      return;
    }
    setSyncingRedgits(true);
    try {
      const res = await syncRedgitsBlacklistD1();
      toast.success(
        `RedGITS Black-List synced: ${res.backfilled} newly marked · ${res.totalBlacklisted} total.`
      );
      await loadBlacklistPage(1, appliedSearch);
      setPage(1);
    } catch (err: any) {
      toast.error(err?.message || 'RedGITS Black-List sync failed');
    } finally {
      setSyncingRedgits(false);
    }
  };

  const handlePreviewSweepOutOfSelection = async () => {
    if (!canBlacklist || !d1Active) return;
    setLoadingSweep(true);
    try {
      const res = await previewTransferFilterD1<Client>(
        { autoReport: 'out_of_selection_unblacklisted' },
        undefined,
        5000,
        { page: 1, pageSize: 25 }
      );
      const sampleNames = Array.isArray((res as any).sampleDocs || (res as any).docs)
        ? ((res as any).sampleDocs || (res as any).docs).slice(0, 10).map((d: any) => String(d?.name || d?.id || 'Unnamed'))
        : [];
      setSweepPreview({
        total: Number(res.total || 0),
        matchedIds: Array.isArray(res.matchedIds) ? res.matchedIds : [],
        repBreakdown: Array.isArray(res.repBreakdown) ? res.repBreakdown : [],
        sampleNames,
      });
      setSweepReason('');
      if ((res.total || 0) === 0) {
        toast.info('Zero unblacklisted Out-of-Selection leads found — already clean.');
      }
    } catch (err: any) {
      toast.error(err?.message || 'Failed to scan Out-of-Selection leads');
    } finally {
      setLoadingSweep(false);
    }
  };

  const handleConfirmSweep = async () => {
    if (!sweepPreview || sweepPreview.matchedIds.length === 0) return;
    if (sweepPreview.total > sweepPreview.matchedIds.length) {
      toast.error(`Safety block: ${sweepPreview.total.toLocaleString()} matched exceeds the ${sweepPreview.matchedIds.length.toLocaleString()} batch cap. Filter down before moving.`);
      return;
    }
    if (sweepReason.trim().length < 3) {
      toast.error('Please enter a reason (at least 3 characters) before moving records to Black-List.');
      return;
    }
    await applyBlacklistChange(
      sweepPreview.matchedIds,
      true,
      sweepReason.trim()
    );
    setSweepPreview(null);
    setSweepReason('');
  };

  const handleQuickAddSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = addSearchQuery.trim();
    if (!q) return;
    setAddSearching(true);
    try {
      if (d1Active) {
        const res = await searchClientsFastD1<Client>(q, 'all', 12);
        setAddCandidates(Array.isArray(res.docs) ? res.docs : []);
      } else {
        const ql = q.toLowerCase();
        setAddCandidates(
          (clients || [])
            .filter((c) => !c.isDeleted)
            .filter((c) =>
              `${c.name || ''} ${c.phone || ''} ${c.memberId || ''} ${c.leadId || ''}`
                .toLowerCase()
                .includes(ql)
            )
            .slice(0, 12)
        );
      }
    } catch {
      toast.error('Search failed');
    } finally {
      setAddSearching(false);
    }
  };

  const handleExportCsv = () => {
    const header = ['ID', 'Member / Lead Name', 'Phone', 'Status', 'Reason', 'Blacklisted By', 'Date'];
    const rows = displayedRows.map((c) => [
      String(c.memberId || c.leadId || c.id || ''),
      String(c.name || ''),
      String(c.phone || ''),
      String(c.status || 'Blacklisted'),
      getBlacklistReason(c),
      String((c as any).blacklistedBy || c.salesName || BLACKLIST_REP_NAME),
      safeFormatDate((c as any).blacklistedAt || c.updatedAt || c.createdAt, 'yyyy-MM-dd'),
    ]);
    const csv = [header, ...rows]
      .map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(','))
      .join('\n');
    downloadFile(new Blob([csv], { type: 'text/csv;charset=utf-8' }), 'INZAN_Sales_Hub_Blacklist.csv');
  };

  return (
    <div className="space-y-4">
      <BlacklistRestoreApprovals
        currentUser={currentUser}
        clients={[...(clients || []), ...serverRows]}
        onChanged={() => (d1Active ? void loadBlacklistPage(page, appliedSearch) : undefined)}
      />
      {/* Header KPI & Action Strip */}
      <Card className="border-rose-500/35 bg-rose-500/[0.04]">
        <CardContent className="p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <Ban className="h-4 w-4 text-rose-500" />
              <h3 className="text-sm font-black uppercase tracking-wider">
                Sales Hub Blacklist &amp; Rejected Registry
              </h3>
              <Badge className="bg-rose-600 text-white font-mono text-xs px-2">
                {totalCount.toLocaleString()} Blacklisted
              </Badge>
              {!canBlacklist && (
                <Badge variant="outline" className="text-[10px] border-amber-500/40 text-amber-400">
                  View-only (ask Admin to enable members.blacklist)
                </Badge>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              Rejected members &amp; leads blocked from check-in and active calling queues (synced with legacy RedGITS Black-List).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canBlacklist && d1Active && (
              <>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={syncingRedgits}
                  onClick={() => void handleSyncRedgits()}
                  className="h-8 text-xs font-bold border-amber-500/40 text-amber-400 hover:bg-amber-500/10 gap-1.5"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${syncingRedgits ? 'animate-spin' : ''}`} />
                  Sync RedGITS Black-List
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={loadingSweep}
                  onClick={() => void handlePreviewSweepOutOfSelection()}
                  className="h-8 text-xs font-bold border-rose-500/40 text-rose-400 hover:bg-rose-500/10 gap-1.5"
                >
                  {loadingSweep ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <ShieldAlert className="h-3.5 w-3.5" />
                  )}
                  Scan Out-of-Selection
                </Button>
              </>
            )}
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={handleExportCsv}
              className="h-8 text-xs font-bold gap-1.5"
            >
              <Download className="h-3.5 w-3.5" />
              Export Page CSV
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Out-of-Selection Sweep Confirmation Banner (pinned above the fold) */}
      {sweepPreview && sweepPreview.total > 0 && (
        <Card className="border-rose-500 bg-rose-500/10">
          <CardContent className="p-3.5 space-y-3 text-xs">
            <div className="space-y-1">
              <div className="font-black text-rose-400 flex items-center gap-1.5">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                Found {sweepPreview.total.toLocaleString()} scattered &ldquo;Out of Selection&rdquo; lead(s) not yet blacklisted
              </div>
              {sweepPreview.total > sweepPreview.matchedIds.length && (
                <div className="text-[11px] font-bold text-amber-400">
                  Safety block: {sweepPreview.total.toLocaleString()} matches exceed the {sweepPreview.matchedIds.length.toLocaleString()} scan cap. Narrow the filter before moving.
                </div>
              )}
              {sweepPreview.repBreakdown.length > 0 && (
                <div className="text-[11px] text-muted-foreground flex flex-wrap gap-1.5">
                  <span>By Rep:</span>
                  {sweepPreview.repBreakdown.slice(0, 8).map((r) => (
                    <Badge key={r.rep} variant="outline" className="text-[10px]">
                      {r.rep}: {r.count}
                    </Badge>
                  ))}
                </div>
              )}
              {sweepPreview.sampleNames.length > 0 && (
                <div className="text-[11px] text-muted-foreground">
                  <span className="font-semibold text-foreground/80">Sample ({sweepPreview.sampleNames.length}): </span>
                  {sweepPreview.sampleNames.join(', ')}
                </div>
              )}
            </div>
            <div className="flex flex-col sm:flex-row sm:items-center gap-2">
              <Input
                value={sweepReason}
                onChange={(e) => setSweepReason(e.target.value)}
                placeholder="Reason for blacklisting these records (required)"
                aria-label="Sweep reason"
                className="h-8 text-xs flex-1 bg-background"
              />
              <div className="flex items-center gap-2 shrink-0">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setSweepPreview(null);
                    setSweepReason('');
                  }}
                  className="h-8 text-xs"
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={
                    busyAction ||
                    sweepPreview.total > sweepPreview.matchedIds.length ||
                    sweepReason.trim().length < 3
                  }
                  onClick={() => void handleConfirmSweep()}
                  className="h-8 text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white gap-1"
                >
                  <Check className="h-3.5 w-3.5" />
                  Move ALL {sweepPreview.matchedIds.length.toLocaleString()} → Black-List
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Quick Add / Reject Search Bar */}
      {canBlacklist && (
        <Card className="border-border/80">
          <CardContent className="p-3.5 space-y-2.5">
            <form onSubmit={handleQuickAddSearch} className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[220px]">
                <UserPlus className="h-4 w-4 absolute left-3 top-2.5 text-rose-400 pointer-events-none" />
                <Input
                  value={addSearchQuery}
                  onChange={(e) => setAddSearchQuery(e.target.value)}
                  placeholder="Add member/lead to Black-List by name, phone, or #ID..."
                  className="h-9 pl-9 pr-8 text-xs"
                />
                {addSearchQuery && (
                  <button
                    type="button"
                    onClick={() => {
                      setAddSearchQuery('');
                      setAddCandidates(null);
                    }}
                    className="absolute right-2.5 top-2.5 text-muted-foreground hover:text-foreground cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              <Input
                value={addReason}
                onChange={(e) => setAddReason(e.target.value)}
                placeholder="Reason (optional, e.g. Repeated abuse / Non-payment)"
                className="h-9 w-full sm:w-64 text-xs"
              />
              <Button type="submit" size="sm" disabled={addSearching || !addSearchQuery.trim()} className="h-9 text-xs font-bold">
                {addSearching ? <Loader2 className="h-3.5 w-3.5 animate-spin mr-1" /> : <Search className="h-3.5 w-3.5 mr-1" />}
                Find Account
              </Button>
            </form>

            {addCandidates !== null && (
              <div className="rounded-lg border border-border bg-muted/20 p-2 space-y-1.5">
                {addCandidates.length === 0 ? (
                  <div className="text-xs text-muted-foreground px-2 py-1">
                    No accounts matched &ldquo;{addSearchQuery}&rdquo;.
                  </div>
                ) : (
                  addCandidates.map((cand) => {
                    const alreadyBlack = isClientBlacklisted(cand);
                    return (
                      <div
                        key={cand.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/60 bg-background px-2.5 py-1.5 text-xs"
                      >
                        <div className="flex flex-wrap items-center gap-2 min-w-0">
                          <a
                            href={buildMemberProfileHref(cand.id)}
                            onClick={(e) => handleSpaAnchorClick(e, () => onOpenMemberProfile(cand.id))}
                            className="font-bold text-foreground hover:underline no-underline"
                          >
                            {cand.name || 'Unnamed'}
                          </a>
                          <span className="font-mono text-muted-foreground">{cand.phone}</span>
                          <Badge variant="outline" className="text-[10px]">
                            #{cand.memberId || cand.leadId || cand.id}
                          </Badge>
                          <Badge variant="secondary" className="text-[10px]">
                            {cand.status || 'Lead'}
                          </Badge>
                        </div>
                        <div className="flex items-center gap-1.5">
                          {alreadyBlack ? (
                            <Badge className="bg-rose-600 text-white text-[10px]">Already Blacklisted</Badge>
                          ) : (
                            <Button
                              type="button"
                              size="sm"
                              disabled={busyAction}
                              onClick={() => void applyBlacklistChange([cand.id], true, addReason || undefined)}
                              className="h-7 text-[11px] font-bold bg-rose-600 hover:bg-rose-700 text-white gap-1"
                            >
                              <Ban className="h-3 w-3" />
                              Reject &amp; Blacklist
                            </Button>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Search & Bulk Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setPage(1);
            setAppliedSearch(tableSearch);
          }}
          className="flex items-center gap-2 flex-1 min-w-[240px] max-w-md"
        >
          <div className="relative flex-1">
            <Search className="h-4 w-4 absolute left-3 top-2.5 text-muted-foreground pointer-events-none" />
            <Input
              value={tableSearch}
              onChange={(e) => setTableSearch(e.target.value)}
              placeholder="Search blacklisted name, phone, #ID, reason..."
              className="h-9 pl-9 text-xs"
            />
          </div>
          <Button type="submit" size="sm" variant="outline" className="h-9 text-xs font-bold">
            Filter
          </Button>
          {appliedSearch && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                setTableSearch('');
                setAppliedSearch('');
                setPage(1);
              }}
              className="h-9 text-xs"
            >
              Clear
            </Button>
          )}
        </form>

        <div className="flex items-center gap-2">
          {canBlacklist && canApproveBlacklistRestore(currentUser) && selectedIds.length > 0 && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busyAction}
              onClick={() => void applyBlacklistChange(selectedIds, false)}
              className="h-8 text-xs font-bold border-emerald-500/40 text-emerald-400 hover:bg-emerald-500/10 gap-1"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Remove Selected ({selectedIds.length})
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={loadingList}
            onClick={() => (d1Active ? void loadBlacklistPage(page, appliedSearch) : undefined)}
            className="h-8 text-xs gap-1"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingList ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
        </div>
      </div>

      {/* Blacklist Table */}
      <Card>
        <CardContent className="p-0 overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                {canBlacklist && (
                  <TableHead className="w-9 text-center">
                    <input
                      type="checkbox"
                      aria-label="Select all visible blacklisted rows"
                      checked={allDisplayedSelected}
                      onChange={toggleSelectAllDisplayed}
                      className="rounded cursor-pointer"
                    />
                  </TableHead>
                )}
                <TableHead className="text-xs">Member / Lead</TableHead>
                <TableHead className="text-xs">Phone</TableHead>
                <TableHead className="text-xs">Reason / Note</TableHead>
                <TableHead className="text-xs">Actor / Date</TableHead>
                <TableHead className="text-xs text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loadingList && displayedRows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={canBlacklist ? 6 : 5} className="py-12 text-center text-xs text-muted-foreground">
                    <Loader2 className="h-4 w-4 animate-spin inline-block mr-2" />
                    Loading blacklisted records...
                  </TableCell>
                </TableRow>
              ) : displayedRows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={canBlacklist ? 6 : 5} className="py-12 text-center text-xs text-muted-foreground">
                    No blacklisted records matched.
                  </TableCell>
                </TableRow>
              ) : (
                (() => {
                  const phoneCounts = new Map<string, number>();
                  const deduped: Client[] = [];
                  for (const row of displayedRows) {
                    const norm = normalizeDisplayPhone(row.phone);
                    const key = norm !== '—' ? norm.replace(/\D/g, '') : `id:${row.id}`;
                    phoneCounts.set(key, (phoneCounts.get(key) || 0) + 1);
                    if (phoneCounts.get(key) === 1) deduped.push(row);
                  }
                  return deduped.map((c) => {
                  const isChecked = selectedIds.includes(c.id);
                  const reason = getBlacklistReason(c);
                  const actor = (c as any).blacklistedBy || c.salesName || BLACKLIST_REP_NAME;
                  const dt = (c as any).blacklistedAt || c.updatedAt || c.createdAt;
                  const normPhone = normalizeDisplayPhone(c.phone);
                  const phoneKey = normPhone !== '—' ? normPhone.replace(/\D/g, '') : `id:${c.id}`;
                  const dupCount = phoneCounts.get(phoneKey) || 1;
                  return (
                    <TableRow key={c.id}>
                      {canBlacklist && (
                        <TableCell className="text-center">
                          <input
                            type="checkbox"
                            aria-label={`Select ${c.name || c.id}`}
                            checked={isChecked}
                            onChange={() => toggleSelectRow(c.id)}
                            className="rounded cursor-pointer"
                          />
                        </TableCell>
                      )}
                      <TableCell className="text-xs">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <a
                            href={buildMemberProfileHref(c.id)}
                            onClick={(e) => handleSpaAnchorClick(e, () => onOpenMemberProfile(c.id))}
                            title="Open profile (Ctrl+Click for new tab)"
                            className="font-extrabold text-foreground hover:underline no-underline"
                          >
                            {c.name || 'Unnamed'}
                          </a>
                          <a
                            href={buildMemberProfileHref(c.id)}
                            onClick={(e) => handleSpaAnchorClick(e, () => onOpenMemberProfile(c.id))}
                            className="no-underline"
                          >
                            <Badge variant="outline" className="font-mono text-[10px] hover:border-primary">
                              #{c.memberId || c.leadId || c.id}
                            </Badge>
                          </a>
                          {dupCount > 1 && (
                            <Badge variant="outline" className="text-[9px] border-amber-500/40 text-amber-400">
                              {dupCount} accounts
                            </Badge>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="text-xs font-mono text-muted-foreground">
                        {normPhone}
                      </TableCell>
                      <TableCell className="text-xs max-w-[260px]">
                        <span className="text-rose-400 font-medium line-clamp-2">{reason}</span>
                      </TableCell>
                      <TableCell className="text-[11px] text-muted-foreground">
                        <div>{actor}</div>
                        <div className="font-mono text-[10px]">
                          {dt ? safeFormatDate(dt, 'MMM d, yyyy') : '—'}
                        </div>
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => onOpenMemberProfile(c.id)}
                            className="h-7 px-2 text-[11px] gap-1"
                          >
                            <ExternalLink className="h-3 w-3" /> Profile
                          </Button>
                          {canBlacklist && (
                            <BlacklistRestoreButton
                              client={c}
                              currentUser={currentUser}
                              onDone={() => (d1Active ? void loadBlacklistPage(page, appliedSearch) : undefined)}
                            />
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                });
                })()
              )}
            </TableBody>
          </Table>

          {/* Pagination */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 border-t border-border text-xs text-muted-foreground">
            <div>
              Showing page <strong>{page}</strong> of <strong>{totalPages}</strong> ({totalCount.toLocaleString()} total)
            </div>
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={page <= 1 || loadingList}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="h-7 px-2 text-xs gap-1"
              >
                <ChevronLeft className="h-3.5 w-3.5" /> Prev
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={page >= totalPages || loadingList}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="h-7 px-2 text-xs gap-1"
              >
                Next <ChevronRight className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
};

export default SalesHubBlacklistPanel;
