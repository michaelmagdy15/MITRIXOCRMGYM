import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRightLeft,
  Ban,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Download,
  Loader2,
  RotateCcw,
  Search,
  UserCheck,
  Users,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { addAuditLog } from '../../services/auditService';
import { downloadFile } from '../../utils/download';
import {
  blacklistClientsD1,
  executeBulkTransferD1,
  isD1AdapterActive,
  previewTransferFilterD1,
  syncRedgitsBlacklistD1,
} from '../../lib/d1FirestoreAdapter';
import {
  BLACKLIST_REP_ID,
  BLACKLIST_REP_NAME,
  isBlacklistRepValue,
  isClientBlacklisted,
} from '../../utils/blacklist';
import { canApproveBlacklistRestore } from '../../utils/blacklistRestore';
import {
  applyAutoReportPreset,
  buildRotationSliceTargets,
  clientMatchesTransferCriteria,
  computeEqualQuotaSplit,
  DEFAULT_TRANSFER_FILTERS,
  type AutoReportPreset,
  type TransferFilterCriteria,
} from '../../utils/transferLeadFilter';

export interface TransferRepSummary {
  value: string;
  label: string;
  userId?: string;
  count: number;
  isLegacyName?: boolean;
  isNonWorking?: boolean;
}

export interface TransferPortfolioDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  clients: any[];
  allLeads: any[];
  users: any[];
  coaches?: any[];
  packages?: any[];
  repSummaries: TransferRepSummary[];
  currentUser: any;
  resolveRepTarget: (keyOrName: string) => {
    assignedTo: string;
    salesName: string;
    salesRep: string;
  };
  updateClient: (clientId: string, data: Record<string, any>) => Promise<any>;
  onFilterTableByRep?: (repKey: string) => void;
  onTransferComplete?: () => void;
  canBlacklist?: boolean;
}

const AUTO_REPORT_OPTIONS: Array<{ value: AutoReportPreset; label: string }> = [
  { value: 'none', label: 'No Report' },
  { value: 'fresh_leads_30d', label: 'New Leads (Last 30 Days)' },
  { value: 'expiring_7d', label: 'Expiring Renewals (Next 7 Days)' },
  { value: 'expiring_14d', label: 'Expiring Renewals (Next 14 Days)' },
  { value: 'expired_30d', label: 'Expired Members (Last 30 Days)' },
  { value: 'expired_90d', label: 'Expired Members (Last 90 Days)' },
  { value: 'expired_followup_60d', label: 'Expired Follow-Up (60d+ No Comment · Reassignable)' },
  { value: 'out_of_selection_unblacklisted', label: 'Out of Selection (Not Yet Blacklisted — Sweep)' },
  { value: 'untouched_leads', label: 'Untouched Leads (No Call Logged)' },
  { value: 'birthdays_this_month', label: 'Birthdays This Month' },
  { value: 'blacklisted', label: 'Blacklisted / Rejected Members' },
];

const TYPE_OPTIONS = [
  { value: 'all', label: 'ALL' },
  { value: 'active', label: 'Active Member' },
  { value: 'expired', label: 'Expired' },
  { value: 'lead', label: 'Guest or Lead' },
  { value: 'expired_followup_60d', label: 'Expired Follow-Up (60d+ Reassignable)' },
  { value: 'out_of_selection_unblacklisted', label: 'Out of Selection (Unblacklisted)' },
  { value: 'hold', label: 'Hold / Frozen' },
  { value: 'nearly_expired', label: 'Nearly Expired' },
  { value: 'blacklisted', label: 'Blacklisted / Rejected' },
];

const GENDER_OPTIONS = [
  { value: 'male', label: 'Male' },
  { value: 'female', label: 'Female' },
];

const PACKAGE_CATEGORY_OPTIONS = [
  { value: 'ALL', label: 'ALL' },
  { value: 'Classes', label: 'Classes' },
  { value: 'Complimentary', label: 'Complimentary' },
  { value: 'Gymnastics', label: 'Gymnastics' },
  { value: 'Membership', label: 'Membership' },
  { value: 'Nutrition', label: 'Nutrition' },
  { value: 'Personal Training', label: 'Personal Training' },
  { value: 'Physiotherapy', label: 'Physiotherapy' },
  { value: 'MMA', label: 'MMA' },
  { value: 'Adults', label: 'Adults' },
  { value: 'Youth', label: 'Youth' },
  { value: 'Kids Only', label: 'Kids Only' },
];

const ASK_FOR_OPTIONS = [
  { value: '12 Month', label: '12 Month' },
  { value: '6 Month', label: '6 Month' },
  { value: '3 Month', label: '3 Month' },
  { value: '1 Month', label: '1 Month' },
  { value: 'Private Training', label: 'PT / Coaching' },
  { value: 'Classes', label: 'Classes' },
  { value: 'Nutrition', label: 'Nutrition' },
  { value: 'Physiotherapy', label: 'Physiotherapy' },
  { value: 'Transformation', label: 'Transformation' },
];

const MONTH_OPTIONS = [
  { value: 'all', label: '-- Select Month --' },
  { value: '01', label: 'January' },
  { value: '02', label: 'February' },
  { value: '03', label: 'March' },
  { value: '04', label: 'April' },
  { value: '05', label: 'May' },
  { value: '06', label: 'June' },
  { value: '07', label: 'July' },
  { value: '08', label: 'August' },
  { value: '09', label: 'September' },
  { value: '10', label: 'October' },
  { value: '11', label: 'November' },
  { value: '12', label: 'December' },
];

const CALL_HISTORY_OPTIONS = [
  { value: 'all', label: 'All Call History' },
  { value: 'no_call', label: 'No Call Logged' },
  { value: 'has_call', label: 'Has Call Logged' },
];

const STAGE_OPTIONS = ['All', 'New', 'Contacted', 'Interested', 'Follow Up', 'Converted', 'Lost'];

const PAGE_SIZE_OPTIONS = [25, 50, 100];

interface ListboxOption {
  value: string;
  label: string;
}

interface ScrollableMultiListboxProps {
  label: string;
  options: ListboxOption[];
  selected: string[];
  onChange: (next: string[]) => void;
  heightClass?: string;
}

function ScrollableMultiListbox({
  label,
  options,
  selected,
  onChange,
  heightClass = 'h-28',
}: ScrollableMultiListboxProps) {
  const lastIndexRef = useRef<number | null>(null);

  const handleOptionClick = (idx: number, val: string, e: React.MouseEvent<HTMLButtonElement>) => {
    const isAllValue = val.toLowerCase() === 'all';
    if (isAllValue) {
      lastIndexRef.current = idx;
      if (selected.includes(val)) {
        onChange([]);
      } else {
        onChange([val]);
      }
      return;
    }

    const withoutAll = selected.filter((v) => v.toLowerCase() !== 'all');

    if (e.shiftKey && lastIndexRef.current !== null) {
      const start = Math.min(lastIndexRef.current, idx);
      const end = Math.max(lastIndexRef.current, idx);
      const rangeValues = options
        .slice(start, end + 1)
        .map((o) => o.value)
        .filter((v) => v.toLowerCase() !== 'all');
      const merged = Array.from(new Set([...withoutAll, ...rangeValues]));
      onChange(merged);
      return;
    }

    lastIndexRef.current = idx;
    if (withoutAll.includes(val)) {
      onChange(withoutAll.filter((v) => v !== val));
    } else {
      onChange([...withoutAll, val]);
    }
  };

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-foreground">{label}</span>
        <div className="flex items-center gap-1.5">
          {selected.length > 0 && (
            <>
              <span className="rounded bg-blue-600/15 px-1.5 py-0.5 text-[10px] font-semibold text-blue-600 dark:text-blue-400">
                {selected.length}
              </span>
              <button
                type="button"
                onClick={() => onChange([])}
                className="text-[10px] font-medium text-muted-foreground hover:text-foreground underline"
              >
                Clear
              </button>
            </>
          )}
        </div>
      </div>
      <div
        className={`${heightClass} overflow-y-auto rounded-md border border-input bg-background shadow-xs select-none`}
      >
        {options.length === 0 ? (
          <div className="px-2.5 py-2 text-xs text-muted-foreground">No options</div>
        ) : (
          options.map((opt, idx) => {
            const isSelected = selected.includes(opt.value);
            return (
              <button
                key={opt.value}
                type="button"
                onClick={(e) => handleOptionClick(idx, opt.value, e)}
                className={`flex w-full items-center justify-between px-2.5 py-1 text-left text-xs transition-colors ${
                  isSelected
                    ? 'bg-blue-600 text-white font-medium'
                    : 'text-foreground hover:bg-muted/70'
                }`}
              >
                <span className="truncate">{opt.label}</span>
                {isSelected && <Check className="h-3 w-3 shrink-0 ml-1" />}
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}

function formatDateCell(val: any): string {
  if (!val) return '';
  if (typeof val === 'object' && typeof val.seconds === 'number') {
    return new Date(val.seconds * 1000).toISOString().slice(0, 10);
  }
  const str = String(val).trim();
  if (!str) return '';
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) return str.slice(0, 10);
  const parsed = new Date(str);
  return Number.isNaN(parsed.getTime()) ? str : parsed.toISOString().slice(0, 10);
}

function formatDateTimeCell(val: any): string {
  if (!val) return '';
  let d: Date | null = null;
  if (typeof val === 'object' && typeof val.seconds === 'number') {
    d = new Date(val.seconds * 1000);
  } else {
    const parsed = new Date(String(val));
    if (!Number.isNaN(parsed.getTime())) d = parsed;
  }
  if (!d) return String(val);
  return d.toISOString().replace('T', ' ').slice(0, 19);
}

function getClientCode(c: any): string {
  return String(c.barcode || c.accountNumber || c.leadId || c.memberId || c.redgitsId || '').trim();
}

function getClientMemberId(c: any): string {
  return String(c.memberId || c.redgitsId || c.leadId || c.id || '').trim();
}

function getClientPackage(c: any): string {
  return String(c.packageType || c.primaryPackageName || '').trim();
}

function getClientTrainer(c: any): string {
  return String(c.trainerName || c.coachName || '').trim();
}

function getClientSource(c: any): string {
  return String(c.advertisingSource || c.comeFromType || c.source || '').trim();
}

function getClientLastComment(c: any): { text: string; author?: string; date?: string } | null {
  const sum = c?.lastCommentSummary;
  if (sum && typeof sum === 'object' && typeof sum.text === 'string' && sum.text.trim()) {
    return {
      text: sum.text.trim(),
      author: sum.author ? String(sum.author).trim() : undefined,
      date: sum.date ? formatDateCell(sum.date) : undefined,
    };
  }
  const lc = c?.lastComment;
  if (lc && typeof lc === 'object' && typeof lc.text === 'string' && lc.text.trim()) {
    return {
      text: lc.text.trim(),
      author: lc.author ? String(lc.author).trim() : lc.staffName ? String(lc.staffName).trim() : undefined,
      date: formatDateCell(lc.createdAt || lc.date || lc.timestamp) || undefined,
    };
  }
  if (typeof lc === 'string' && lc.trim()) {
    return { text: lc.trim() };
  }
  const lcall = c?.lastCall;
  if (lcall && typeof lcall === 'object' && typeof lcall.text === 'string' && lcall.text.trim()) {
    return {
      text: lcall.text.trim(),
      author: lcall.author ? String(lcall.author).trim() : lcall.staffName ? String(lcall.staffName).trim() : undefined,
      date: formatDateCell(lcall.createdAt || lcall.date || lcall.timestamp) || undefined,
    };
  }
  if (typeof c?.lastCallText === 'string' && c.lastCallText.trim()) {
    return {
      text: c.lastCallText.trim(),
      date: formatDateCell(c.lastContactDate || c.lastCalledAt) || undefined,
    };
  }
  if (Array.isArray(c?.comments) && c.comments.length > 0) {
    const valid = c.comments.filter(
      (item: any) => item && typeof (item.text || item.comment || item.note) === 'string' && String(item.text || item.comment || item.note).trim()
    );
    if (valid.length > 0) {
      const latest = valid[valid.length - 1];
      return {
        text: String(latest.text || latest.comment || latest.note).trim(),
        author: String(latest.author || latest.createdByName || latest.staffName || '').trim() || undefined,
        date: formatDateCell(latest.createdAt || latest.date || latest.timestamp) || undefined,
      };
    }
  }
  if (Array.isArray(c?.interactions) && c.interactions.length > 0) {
    const valid = c.interactions.filter(
      (item: any) => item && typeof (item.notes || item.summary || item.text || item.outcome) === 'string' && String(item.notes || item.summary || item.text || item.outcome).trim()
    );
    if (valid.length > 0) {
      const latest = valid[valid.length - 1];
      return {
        text: String(latest.notes || latest.summary || latest.text || latest.outcome).trim(),
        author: String(latest.author || latest.staffName || latest.salesName || '').trim() || undefined,
        date: formatDateCell(latest.createdAt || latest.date || latest.timestamp) || undefined,
      };
    }
  }
  const fallback = String(c?.notes || c?.frontDeskNote || '').trim();
  if (fallback) return { text: fallback };
  return null;
}

function getStatusBadgeStyle(statusRaw: any): string {
  const s = String(statusRaw || '').trim().toLowerCase();
  if (s === 'active' || s === 'converted') {
    return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30';
  }
  if (s === 'expired') {
    return 'bg-red-500/15 text-red-700 dark:text-red-300 border-red-500/30';
  }
  if (s === 'nearly expired' || s === 'nearly_expired' || s === 'hold' || s === 'frozen') {
    return 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30';
  }
  return 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30';
}

export function TransferPortfolioDialog({
  open,
  onOpenChange,
  clients,
  allLeads,
  users,
  coaches = [],
  packages = [],
  repSummaries,
  currentUser,
  resolveRepTarget,
  updateClient,
  onFilterTableByRep,
  onTransferComplete,
  canBlacklist = true,
}: TransferPortfolioDialogProps) {
  const [criteria, setCriteria] = useState<TransferFilterCriteria>({ ...DEFAULT_TRANSFER_FILTERS });
  const [hasSearched, setHasSearched] = useState(false);

  // Results & pagination state
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [tableSearch, setTableSearch] = useState('');
  const [debouncedTableSearch, setDebouncedTableSearch] = useState('');

  // Server D1 query state
  const [d1Loading, setD1Loading] = useState(false);
  const [d1Result, setD1Result] = useState<{
    total: number;
    page: number;
    pageSize: number;
    totalPages: number;
    capped?: boolean;
    matchedIds: string[];
    repBreakdown?: Array<{ rep: string; count: number }>;
    preview: any[];
  } | null>(null);

  // Selection state (supports picking across pages + "Select All N Matched")
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [selectedAllMatched, setSelectedAllMatched] = useState(false);

  // Action panel mode: none | change_salesman | rotation | blacklist
  const [actionMode, setActionMode] = useState<'none' | 'change_salesman' | 'rotation' | 'blacklist'>('none');

  // Blacklist action state
  const [blacklistReasonInput, setBlacklistReasonInput] = useState('');
  const [syncingRedgitsBlacklist, setSyncingRedgitsBlacklist] = useState(false);
  const [excludeRejectedOnTransfer, setExcludeRejectedOnTransfer] = useState(true);

  // Change SalesMan single-rep mode
  const [singleTargetKey, setSingleTargetKey] = useState('');
  const [singleRepSearch, setSingleRepSearch] = useState('');
  const [transferNote, setTransferNote] = useState('');

  // Rotation Data mode (Screenshot 2 exact workflow)
  const [rotationRepSearch, setRotationRepSearch] = useState('');
  const [rotationCheckedKeys, setRotationCheckedKeys] = useState<string[]>([]);
  const [rotationQuotas, setRotationQuotas] = useState<Record<string, number>>({});

  const [isTransferring, setIsTransferring] = useState(false);

  // Synced top + bottom horizontal drag scrollbar refs for wide ALL MEMBERS table
  const topScrollRef = useRef<HTMLDivElement | null>(null);
  const tableScrollRef = useRef<HTMLDivElement | null>(null);
  const syncingScrollRef = useRef<'top' | 'table' | null>(null);
  const [tableScrollWidth, setTableScrollWidth] = useState<number>(1500);

  const d1Enabled = isD1AdapterActive();

  // Debounce table quick search
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedTableSearch(tableSearch.trim());
    }, 250);
    return () => clearTimeout(timer);
  }, [tableSearch]);

  // Unified Sales Rep target catalog (all active sales / managers + repSummaries)
  const repOptions = useMemo(() => {
    const map = new Map<string, { key: string; name: string; role?: string }>();
    for (const u of users || []) {
      const uid = String(u.id || u.uid || '').trim();
      const name = String(u.name || u.displayName || '').trim();
      if (!uid || !name) continue;
      if (u.isActive === false) continue;
      map.set(uid, { key: uid, name, role: String(u.role || '') });
    }
    for (const r of repSummaries || []) {
      const rKey = String(r.userId || r.value || '').trim();
      if (!rKey || rKey === 'unassigned') continue;
      if (!map.has(rKey)) {
        map.set(rKey, { key: rKey, name: r.label || rKey });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [users, repSummaries]);

  // Sales Man filter listbox includes Unassigned + Black-List + all reps
  const salesFilterOptions = useMemo<ListboxOption[]>(() => {
    const list: ListboxOption[] = [
      { value: 'unassigned', label: 'Unassigned' },
      { value: BLACKLIST_REP_ID, label: 'Black-List (Rejected)' },
    ];
    const seenLabels = new Set<string>(['unassigned', 'black-list', 'blacklist']);
    for (const r of repOptions) {
      const low = r.name.toLowerCase();
      if (seenLabels.has(low) || isBlacklistRepValue(r.key) || isBlacklistRepValue(r.name)) continue;
      seenLabels.add(low);
      list.push({ value: r.key, label: r.name });
    }
    return list;
  }, [repOptions]);

  // Trainer filter listbox
  const trainerOptions = useMemo<ListboxOption[]>(() => {
    const names = new Set<string>();
    for (const c of coaches || []) {
      const n = String(c.name || c.displayName || '').trim();
      if (n) names.add(n);
    }
    for (const cl of clients || []) {
      const n = String(cl.trainerName || cl.coachName || '').trim();
      if (n) names.add(n);
    }
    return Array.from(names)
      .sort((a, b) => a.localeCompare(b))
      .map((n) => ({ value: n, label: n }));
  }, [coaches, clients]);

  // Package filter listbox
  const packageOptions = useMemo<ListboxOption[]>(() => {
    const names = new Set<string>();
    for (const p of packages || []) {
      const n = String(p.name || p.packageName || '').trim();
      if (n) names.add(n);
    }
    for (const cl of clients || []) {
      const n = String(cl.packageType || cl.primaryPackageName || '').trim();
      if (n) names.add(n);
    }
    return Array.from(names)
      .sort((a, b) => a.localeCompare(b))
      .map((n) => ({ value: n, label: n }));
  }, [packages, clients]);

  // Lead From & Advertising select options derived from loaded clients + common gym sources
  const leadFromOptions = useMemo<string[]>(() => {
    const set = new Set<string>(['Walk In', 'Calls in', 'Instagram', 'Facebook', 'Website', 'Referral']);
    for (const cl of clients || []) {
      const v = String(cl.comeFromType || cl.typeOfClient || '').trim();
      if (v) set.add(v);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [clients]);

  const advertisingOptions = useMemo<string[]>(() => {
    const set = new Set<string>([
      'WordOfMouth',
      'Instagram',
      'Facebook',
      'TikTok',
      'Google',
      'Walk By',
      'RedGITS Import',
    ]);
    for (const cl of clients || []) {
      const v = String(cl.advertisingSource || cl.source || '').trim();
      if (v) set.add(v);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [clients]);

  // Build rep alias lookup map for Worker & local matching
  const repAliasMap = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const r of repSummaries || []) {
      const aliases = Array.from(new Set([r.value, r.userId || '', r.label].filter(Boolean)));
      if (r.value) map.set(r.value, aliases);
      if (r.userId) map.set(r.userId, aliases);
      if (r.label) map.set(r.label.toLowerCase(), aliases);
    }
    for (const u of users || []) {
      const uid = String(u.id || u.uid || '').trim();
      const name = String(u.name || '').trim();
      if (uid && name && !map.has(uid)) {
        map.set(uid, [uid, name]);
      }
    }
    return map;
  }, [repSummaries, users]);

  // Merged unique local dataset (clients + allLeads) for instant non-D1 filtering & offline fallback
  const localUniverse = useMemo(() => {
    const byId = new Map<string, any>();
    for (const c of allLeads || []) {
      if (c?.id) byId.set(c.id, c);
    }
    for (const c of clients || []) {
      if (c?.id) byId.set(c.id, c);
    }
    return Array.from(byId.values());
  }, [clients, allLeads]);

  const localMatchedRows = useMemo(() => {
    if (!hasSearched) return [];
    const base = localUniverse.filter((doc) => clientMatchesTransferCriteria(doc, criteria, repAliasMap));
    if (!debouncedTableSearch) return base;
    const q = debouncedTableSearch.toLowerCase();
    return base.filter((doc) => {
      const lc = getClientLastComment(doc);
      const hay = [
        doc.name,
        doc.phone,
        doc.memberId,
        doc.leadId,
        doc.redgitsId,
        doc.barcode,
        doc.email,
        doc.salesName,
        doc.salesRep,
        doc.trainerName,
        doc.coachName,
        doc.packageType,
        doc.source,
        doc.advertisingSource,
        doc.comeFromType,
        doc.status,
        lc?.text,
        lc?.author,
      ]
        .map((v) => String(v || '').toLowerCase())
        .join(' ');
      return hay.includes(q);
    });
  }, [hasSearched, localUniverse, criteria, repAliasMap, debouncedTableSearch]);

  // Execute D1 server search for given page / pageSize / search
  const runD1Query = async (
    targetCriteria: TransferFilterCriteria,
    targetPage: number,
    targetPageSize: number,
    targetTableSearch: string,
    resetSelection: boolean
  ) => {
    setD1Loading(true);
    try {
      const aliasObj: Record<string, string[]> = {};
      repAliasMap.forEach((aliases, key) => {
        aliasObj[key] = aliases;
      });
      const res = await previewTransferFilterD1(targetCriteria as unknown as Record<string, unknown>, aliasObj, 5000, {
        page: targetPage,
        pageSize: targetPageSize,
        tableSearch: targetTableSearch,
      });
      setD1Result(res);
      setPage(res.page || targetPage);
      if (resetSelection) {
        setSelectedIds([]);
        setSelectedAllMatched(false);
      }
    } catch (err: any) {
      toast.error(err?.message || 'Failed to query D1 database');
    } finally {
      setD1Loading(false);
    }
  };

  // Run primary filter search when user clicks Search
  const handleRunSearch = async () => {
    setHasSearched(true);
    setPage(1);
    setActionMode('none');
    setSelectedIds([]);
    setSelectedAllMatched(false);
    if (d1Enabled) {
      await runD1Query(criteria, 1, pageSize, debouncedTableSearch, true);
    }
  };

  // Re-fetch D1 page automatically when page / pageSize / debouncedTableSearch changes after search
  useEffect(() => {
    if (!hasSearched || !d1Enabled) return;
    runD1Query(criteria, page, pageSize, debouncedTableSearch, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, pageSize, debouncedTableSearch]);

  // Unified paginated view values
  const totalMatched = d1Enabled && d1Result ? d1Result.total : localMatchedRows.length;
  const totalPages =
    d1Enabled && d1Result
      ? Math.max(1, d1Result.totalPages)
      : Math.max(1, Math.ceil(localMatchedRows.length / pageSize));
  const currentPage = Math.min(page, totalPages);

  const pageRows = useMemo(() => {
    if (d1Enabled && d1Result) return d1Result.preview;
    const start = (currentPage - 1) * pageSize;
    return localMatchedRows.slice(start, start + pageSize);
  }, [d1Enabled, d1Result, localMatchedRows, currentPage, pageSize]);

  // Keep synced top horizontal scrollbar width matched to the table scrollWidth
  useEffect(() => {
    const el = tableScrollRef.current;
    if (!el) return;
    const syncWidth = () => {
      const nextWidth = Math.max(el.scrollWidth || 0, el.clientWidth || 0, 1200);
      setTableScrollWidth((prev) => (prev !== nextWidth ? nextWidth : prev));
    };
    syncWidth();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(syncWidth);
      ro.observe(el);
      return () => ro.disconnect();
    }
    return undefined;
  }, [open, hasSearched, pageRows, pageSize]);

  const allMatchedIds = useMemo(() => {
    if (d1Enabled && d1Result) return d1Result.matchedIds;
    return localMatchedRows.map((r) => String(r.id)).filter(Boolean);
  }, [d1Enabled, d1Result, localMatchedRows]);

  // Toggle Auto Report preset
  const handleAutoReportChange = (presetKey: AutoReportPreset) => {
    const patch = applyAutoReportPreset(presetKey);
    setCriteria((prev) => ({
      ...DEFAULT_TRANSFER_FILTERS,
      ...prev,
      ...patch,
      autoReport: presetKey,
    }));
  };

  const handleResetFilters = () => {
    setCriteria({ ...DEFAULT_TRANSFER_FILTERS });
    setHasSearched(false);
    setD1Result(null);
    setSelectedIds([]);
    setSelectedAllMatched(false);
    setTableSearch('');
    setPage(1);
    setActionMode('none');
  };

  // Master checkbox: toggle current page rows
  const pageRowIds = useMemo(() => pageRows.map((r) => String(r.id)).filter(Boolean), [pageRows]);
  const allPageSelected =
    pageRowIds.length > 0 && pageRowIds.every((id) => selectedIds.includes(id));

  const toggleSelectAllOnPage = () => {
    setSelectedAllMatched(false);
    if (allPageSelected) {
      const pageSet = new Set(pageRowIds);
      setSelectedIds((prev) => prev.filter((id) => !pageSet.has(id)));
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...pageRowIds])));
    }
  };

  const toggleSelectAllMatched = () => {
    if (selectedAllMatched) {
      setSelectedAllMatched(false);
      setSelectedIds([]);
    } else {
      setSelectedAllMatched(true);
      setSelectedIds(allMatchedIds.slice(0, 5000));
    }
  };

  const toggleRowSelection = (id: string) => {
    setSelectedAllMatched(false);
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  // Export CSV of selected rows (or loaded rows)
  const handleExportCsv = () => {
    const sourceRows =
      selectedIds.length > 0
        ? (d1Enabled && d1Result ? d1Result.preview : localMatchedRows).filter((r) =>
            selectedIds.includes(String(r.id))
          )
        : d1Enabled && d1Result
          ? d1Result.preview
          : localMatchedRows;

    if (sourceRows.length === 0) {
      toast.error('No rows to export. Run a search first.');
      return;
    }

    const header = [
      'Code',
      'Member Name',
      'Member ID',
      'Phone',
      'Member Package',
      'Package Status',
      'Salesman',
      'Trainer',
      'Start Date',
      'End Date',
      'Date',
      'Last Comment',
      'Source',
    ];
    const escapeCsv = (val: unknown) => {
      const s = String(val ?? '').replace(/"/g, '""');
      return `"${s}"`;
    };
    const lines = [header.join(',')];
    for (const r of sourceRows) {
      const lc = getClientLastComment(r);
      const commentCell = lc
        ? `${lc.text}${lc.author || lc.date ? ` (${[lc.author, lc.date].filter(Boolean).join(' · ')})` : ''}`
        : '';
      lines.push(
        [
          getClientCode(r),
          r.name || '',
          getClientMemberId(r),
          r.phone || '',
          getClientPackage(r),
          r.status || '',
          r.salesName || r.salesRep || '',
          getClientTrainer(r),
          formatDateCell(r.membershipStart || r.startDate),
          formatDateCell(r.membershipExpiry),
          formatDateTimeCell(r.createdAt),
          commentCell,
          getClientSource(r),
        ]
          .map(escapeCsv)
          .join(',')
      );
    }
    const stamp = new Date().toISOString().slice(0, 10);
    downloadFile(
      new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' }),
      `inzan-transfer-members-${stamp}.csv`
    );
    toast.success(`Exported ${sourceRows.length} rows to CSV.`);
  };

  // Rotation Data live calculations (exact Screenshot 2 behavior)
  const selectedCount = selectedIds.length;
  const filteredRotationReps = useMemo(() => {
    const q = rotationRepSearch.trim().toLowerCase();
    if (!q) return repOptions;
    return repOptions.filter((r) => r.name.toLowerCase().includes(q));
  }, [repOptions, rotationRepSearch]);

  const filteredSingleReps = useMemo(() => {
    const q = singleRepSearch.trim().toLowerCase();
    if (!q) return repOptions;
    return repOptions.filter((r) => r.name.toLowerCase().includes(q));
  }, [repOptions, singleRepSearch]);

  const assignedTotal = useMemo(() => {
    return rotationCheckedKeys.reduce((sum, k) => {
      const n = Math.max(0, Math.floor(Number(rotationQuotas[k]) || 0));
      return sum + n;
    }, 0);
  }, [rotationCheckedKeys, rotationQuotas]);

  const remainingCount = selectedCount - assignedTotal;

  const toggleRotationRep = (key: string) => {
    setRotationCheckedKeys((prev) => {
      if (prev.includes(key)) {
        const nextQuotas = { ...rotationQuotas };
        delete nextQuotas[key];
        setRotationQuotas(nextQuotas);
        return prev.filter((k) => k !== key);
      }
      return [...prev, key];
    });
  };

  const handleFillEqually = () => {
    if (rotationCheckedKeys.length === 0) {
      toast.error('Select at least one Sales Person first.');
      return;
    }
    if (selectedCount === 0) {
      toast.error('Select at least one row from the table first.');
      return;
    }
    setRotationQuotas(computeEqualQuotaSplit(selectedCount, rotationCheckedKeys));
  };

  const openActionMode = (mode: 'change_salesman' | 'rotation' | 'blacklist') => {
    if (selectedIds.length === 0) {
      toast.error('Select at least one row using the checkboxes first.');
      return;
    }
    setActionMode((prev) => (prev === mode ? 'none' : mode));
  };

  const handleSyncRedgitsBlacklist = async () => {
    const nextCriteria: TransferFilterCriteria = {
      ...DEFAULT_TRANSFER_FILTERS,
      autoReport: 'blacklisted',
      types: ['blacklisted'],
    };
    setCriteria(nextCriteria);
    setHasSearched(true);
    setPage(1);
    setActionMode('none');

    if (d1Enabled) {
      setSyncingRedgitsBlacklist(true);
      try {
        const res = await syncRedgitsBlacklistD1();
        toast.success(
          `Synced RedGITS Black-List (${res.backfilled} newly flagged, ${res.totalBlacklisted.toLocaleString()} total blacklisted).`
        );
        await runD1Query(nextCriteria, 1, pageSize, debouncedTableSearch, true);
      } catch (err: any) {
        toast.error(err?.message || 'Failed to sync RedGITS Black-List');
      } finally {
        setSyncingRedgitsBlacklist(false);
      }
    } else {
      toast.success('Filtered local RedGITS Black-List records.');
    }
  };

  const handleSweepOutOfSelection = async () => {
    const sweepCriteria: TransferFilterCriteria = {
      ...DEFAULT_TRANSFER_FILTERS,
      ...applyAutoReportPreset('out_of_selection_unblacklisted'),
    };
    setCriteria(sweepCriteria);
    setHasSearched(true);
    setPage(1);
    setActionMode('none');
    setSelectedIds([]);
    setSelectedAllMatched(false);
    if (d1Enabled) {
      await runD1Query(sweepCriteria, 1, pageSize, debouncedTableSearch, true);
    }
    toast.info('Scanned full D1 comments & interactions for unblacklisted Out-of-Selection records.');
  };

  const handleOpenMoveAllToBlacklist = () => {
    const ids = allMatchedIds.slice(0, 5000);
    setSelectedIds(ids);
    setSelectedAllMatched(true);
    setBlacklistReasonInput(
      criteria.commentQuery?.trim()
        ? `Swept by comment "${criteria.commentQuery.trim()}" -> Black-List`
        : 'Out of Selection — swept from sales reps into Black-List'
    );
    setActionMode('blacklist');
  };

  const handleApplyBlacklist = async (blacklisted: boolean) => {
    if (selectedIds.length === 0) {
      toast.error('No rows selected.');
      return;
    }
    if (!blacklisted && !canApproveBlacklistRestore(currentUser)) {
      toast.error('Restoring from Black-List requires General Manager / CEO approval. Use "Request restore" in the Black-List panel.');
      return;
    }
    setIsTransferring(true);
    try {
      const idsToUpdate = selectedIds.slice(0, 5000);
      const reason = blacklistReasonInput.trim();
      if (d1Enabled) {
        let totalUpdated = 0;
        for (let idx = 0; idx < idsToUpdate.length; idx += 500) {
          const chunk = idsToUpdate.slice(idx, idx + 500);
          const res = await blacklistClientsD1({
            clientIds: chunk,
            blacklisted,
            reason: reason || (blacklisted ? 'Rejected / Blacklisted via Transfer Panel' : undefined),
          });
          totalUpdated += Number(res.updated || 0);
        }
        toast.success(
          blacklisted
            ? `Blacklisted ${totalUpdated} records (moved to Black-List & blocked from Check-In).`
            : `Removed ${totalUpdated} records from Black-List.`
        );
      } else {
        const actorName = currentUser?.name || currentUser?.email || 'Manager';
        const nowIso = new Date().toISOString();
        for (const cid of idsToUpdate) {
          await updateClient(
            cid,
            blacklisted
              ? {
                  isBlacklisted: true,
                  outOfSelection: true,
                  blacklistedAt: nowIso,
                  blacklistedBy: actorName,
                  blacklistReason: reason || 'Rejected / Blacklisted',
                  assignedTo: BLACKLIST_REP_ID,
                  salesName: BLACKLIST_REP_NAME,
                  salesRep: BLACKLIST_REP_ID,
                }
              : {
                  isBlacklisted: false,
                  outOfSelection: false,
                  blacklistedAt: null,
                  blacklistReason: null,
                  assignedTo: '',
                  salesName: '',
                  salesRep: '',
                }
          );
        }
        await addAuditLog(
          'UPDATE',
          'CLIENT',
          'bulk_blacklist',
          `${blacklisted ? 'Blacklisted' : 'Unblacklisted'} ${idsToUpdate.length} records${reason ? `: ${reason}` : ''}`,
          actorName
        ).catch(() => {});
        toast.success(
          blacklisted
            ? `Blacklisted ${idsToUpdate.length} records.`
            : `Removed ${idsToUpdate.length} records from Black-List.`
        );
      }
      onTransferComplete?.();
      setActionMode('none');
      setBlacklistReasonInput('');
      setSelectedIds([]);
      setSelectedAllMatched(false);
      if (d1Enabled) {
        await runD1Query(criteria, currentPage, pageSize, debouncedTableSearch, true);
      }
    } catch (err: any) {
      toast.error(err?.message || 'Blacklist update failed.');
    } finally {
      setIsTransferring(false);
    }
  };

  // Execute Single SalesMan transfer
  const handleApplySingleSalesMan = async () => {
    if (selectedIds.length === 0) {
      toast.error('No rows selected.');
      return;
    }
    if (!singleTargetKey) {
      toast.error('Choose a target Sales Person.');
      return;
    }
    const tgt = resolveRepTarget(singleTargetKey);
    if (!tgt.assignedTo && !tgt.salesName) {
      toast.error('Invalid target sales representative.');
      return;
    }

    setIsTransferring(true);
    try {
      const rawIds = selectedIds.slice(0, 5000);
      let idsToTransfer = rawIds;
      if (excludeRejectedOnTransfer) {
        const docLookup = new Map<string, any>();
        localUniverse.forEach((c) => c?.id && docLookup.set(c.id, c));
        (d1Result?.preview || []).forEach((c: any) => c?.id && docLookup.set(c.id, c));
        idsToTransfer = rawIds.filter((cid) => {
          const doc = docLookup.get(cid);
          if (!doc) return true;
          return !isClientBlacklisted(doc) && doc.outOfSelection !== true;
        });
        const skipped = rawIds.length - idsToTransfer.length;
        if (skipped > 0) {
          toast.info(`Skipped ${skipped} Blacklisted / Out-of-Selection record(s) from rep transfer.`);
        }
      }
      if (idsToTransfer.length === 0) {
        toast.error('All selected records are Blacklisted / Out-of-Selection.');
        setIsTransferring(false);
        return;
      }
      if (d1Enabled) {
        const res = await executeBulkTransferD1({
          clientIds: idsToTransfer,
          targets: [tgt],
          sourceLabel: `Change SalesMan (${transferNote.trim() || 'Transfer Panel'})`,
        });
        toast.success(`Transferred ${res.transferred} records to ${tgt.salesName}.`);
      } else {
        for (const cid of idsToTransfer) {
          await updateClient(cid, {
            assignedTo: tgt.assignedTo,
            salesName: tgt.salesName,
            salesRep: tgt.salesRep,
            lastTransferredAt: new Date().toISOString(),
            lastTransferredBy: currentUser?.name || currentUser?.email || 'Manager',
          });
        }
        await addAuditLog(
          'UPDATE',
          'CLIENT',
          'bulk_transfer',
          `Change SalesMan: ${idsToTransfer.length} records -> ${tgt.salesName}`,
          currentUser?.name || currentUser?.email || 'Manager'
        ).catch(() => {});
        toast.success(`Transferred ${idsToTransfer.length} records to ${tgt.salesName}.`);
      }

      onFilterTableByRep?.(tgt.assignedTo || tgt.salesName);
      onTransferComplete?.();
      setActionMode('none');
      setSelectedIds([]);
      setSelectedAllMatched(false);
      if (d1Enabled) {
        await runD1Query(criteria, currentPage, pageSize, debouncedTableSearch, true);
      }
    } catch (err: any) {
      toast.error(err?.message || 'Transfer failed.');
    } finally {
      setIsTransferring(false);
    }
  };

  // Execute Quota Rotation transfer
  const handleApplyRotation = async () => {
    if (selectedCount === 0) {
      toast.error('No rows selected.');
      return;
    }
    if (rotationCheckedKeys.length === 0) {
      toast.error('Select at least one Sales Person.');
      return;
    }
    if (remainingCount !== 0) {
      toast.error('Remaining must be 0 before you can apply rotation.');
      return;
    }

    const targetsWithQuota = rotationCheckedKeys
      .map((k) => {
        const count = Math.max(0, Math.floor(Number(rotationQuotas[k]) || 0));
        const tgt = resolveRepTarget(k);
        return { ...tgt, count };
      })
      .filter((t) => t.count > 0 && (t.assignedTo || t.salesName));

    if (targetsWithQuota.length === 0) {
      toast.error('Enter positive row counts for the selected reps.');
      return;
    }

    setIsTransferring(true);
    try {
      const rawIds = selectedIds.slice(0, 5000);
      let idsToRotate = rawIds;
      if (excludeRejectedOnTransfer) {
        const docLookup = new Map<string, any>();
        localUniverse.forEach((c) => c?.id && docLookup.set(c.id, c));
        (d1Result?.preview || []).forEach((c: any) => c?.id && docLookup.set(c.id, c));
        idsToRotate = rawIds.filter((cid) => {
          const doc = docLookup.get(cid);
          if (!doc) return true;
          return !isClientBlacklisted(doc) && doc.outOfSelection !== true;
        });
        const skipped = rawIds.length - idsToRotate.length;
        if (skipped > 0) {
          toast.info(`Skipped ${skipped} Blacklisted / Out-of-Selection record(s) from rotation.`);
        }
      }
      if (idsToRotate.length === 0) {
        toast.error('All selected records are Blacklisted / Out-of-Selection.');
        setIsTransferring(false);
        return;
      }
      if (d1Enabled) {
        const res = await executeBulkTransferD1({
          clientIds: idsToRotate,
          targets: targetsWithQuota,
          sourceLabel: 'Rotation Data Distribution',
        });
        toast.success(
          `Rotated ${res.transferred} records across ${targetsWithQuota.length} sales reps.`
        );
      } else {
        const assignments = buildRotationSliceTargets(idsToRotate, targetsWithQuota);
        for (const item of assignments) {
          await updateClient(item.clientId, {
            assignedTo: item.target.assignedTo,
            salesName: item.target.salesName,
            salesRep: item.target.salesRep,
            lastTransferredAt: new Date().toISOString(),
            lastTransferredBy: currentUser?.name || currentUser?.email || 'Manager',
          });
        }
        await addAuditLog(
          'UPDATE',
          'CLIENT',
          'bulk_rotation',
          `Rotation Data: ${assignments.length} records split across ${targetsWithQuota
            .map((t) => `${t.salesName} (${t.count})`)
            .join(', ')}`,
          currentUser?.name || currentUser?.email || 'Manager'
        ).catch(() => {});
        toast.success(
          `Rotated ${assignments.length} records across ${targetsWithQuota.length} sales reps.`
        );
      }

      onTransferComplete?.();
      setActionMode('none');
      setSelectedIds([]);
      setSelectedAllMatched(false);
      setRotationQuotas({});
      if (d1Enabled) {
        await runD1Query(criteria, currentPage, pageSize, debouncedTableSearch, true);
      }
    } catch (err: any) {
      toast.error(err?.message || 'Rotation failed.');
    } finally {
      setIsTransferring(false);
    }
  };

  // Pagination page numbers (compact sliding window like Screenshot 8: First Prev 1 2 3 4 5 ... N Next Last)
  const visiblePageNumbers = useMemo(() => {
    const pages: Array<number | 'ellipsis'> = [];
    if (totalPages <= 7) {
      for (let i = 1; i <= totalPages; i++) pages.push(i);
      return pages;
    }
    const start = Math.max(1, Math.min(currentPage - 2, totalPages - 4));
    const end = Math.min(totalPages, start + 4);
    for (let i = start; i <= end; i++) pages.push(i);
    if (end < totalPages - 1) pages.push('ellipsis');
    if (end < totalPages) pages.push(totalPages);
    return pages;
  }, [currentPage, totalPages]);

  const startRecord = totalMatched === 0 ? 0 : (currentPage - 1) * pageSize + 1;
  const endRecord = Math.min(totalMatched, currentPage * pageSize);

  return (
    <>
      <Button
        size="sm"
        variant="outline"
        onClick={() => onOpenChange(true)}
        className="h-9 gap-1.5 border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-300 hover:bg-amber-500/20"
      >
        <ArrowRightLeft className="h-3.5 w-3.5" />
        Transfer Leads
      </Button>

      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="!max-w-[96vw] w-[1440px] max-h-[94vh] flex flex-col p-0 overflow-hidden bg-background">
          <DialogHeader className="px-5 py-3.5 border-b border-border bg-muted/30 shrink-0">
            <div className="flex flex-wrap items-center justify-between gap-2 pr-6">
              <div>
                <DialogTitle className="flex items-center gap-2 text-base font-bold">
                  <ArrowRightLeft className="h-4 w-4 text-primary" />
                  Transfer Leads &amp; Members Portfolio
                </DialogTitle>
                <DialogDescription className="text-xs mt-0.5">
                  Multi-select any filters (click to toggle, Shift+Click for range) across full D1
                  history, then reassign via Change SalesMan, Rotation Data, or Black-List.
                </DialogDescription>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {canBlacklist && (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      disabled={d1Loading}
                      onClick={handleSweepOutOfSelection}
                      className="h-8 gap-1.5 text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white"
                      title="Scan all 25K+ leads & comments across every sales rep for Out of Selection without crashing the browser"
                    >
                      <Ban className="h-3.5 w-3.5" />
                      Sweep Out-of-Selection &rarr; Black-List
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={syncingRedgitsBlacklist}
                      onClick={handleSyncRedgitsBlacklist}
                      className="h-8 gap-1.5 text-xs border-red-500/40 bg-red-500/10 text-red-600 dark:text-red-300 hover:bg-red-500/20"
                    >
                      {syncingRedgitsBlacklist ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Ban className="h-3.5 w-3.5" />
                      )}
                      Sync RedGITS Black-List
                    </Button>
                  </>
                )}
                <Badge variant="outline" className="text-[11px]">
                  {d1Enabled ? 'Live Full D1 (32K+)' : `Local (${localUniverse.length})`}
                </Badge>
                <Button size="sm" variant="ghost" onClick={handleResetFilters} className="h-8 gap-1 text-xs">
                  <RotateCcw className="h-3.5 w-3.5" />
                  Reset
                </Button>
              </div>
            </div>
          </DialogHeader>

        <div className="flex-1 overflow-y-auto draggable-scrollbar p-5 space-y-5">
          {/* 1. RedGITS Filter Grid (3-column layout matching Screenshots 1 & 4) */}
          <div className="rounded-lg border border-border bg-card p-4 shadow-xs space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-x-5 gap-y-3.5 items-start">
              {/* Row 1 */}
              <div className="space-y-1">
                <label className="text-xs font-medium text-foreground">Auto Report</label>
                <select
                  value={criteria.autoReport}
                  onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
                    handleAutoReportChange(e.target.value as AutoReportPreset)
                  }
                  className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-ring"
                >
                  {AUTO_REPORT_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-foreground">Multi Members IDs</label>
                <Input
                  value={criteria.multiMemberIds}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                    setCriteria((p) => ({ ...p, multiMemberIds: e.target.value }))
                  }
                  placeholder="Comma or space separated IDs (e.g. 34610, 34609)"
                  className="h-9 text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-foreground">Stage / Call History</label>
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={criteria.stage}
                    onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
                      setCriteria((p) => ({ ...p, stage: e.target.value }))
                    }
                    className="h-9 w-full rounded-md border border-input bg-background px-2 text-xs focus:outline-none focus:ring-2 focus:ring-ring"
                  >
                    {STAGE_OPTIONS.map((s) => (
                      <option key={s} value={s}>
                        Stage: {s}
                      </option>
                    ))}
                  </select>
                  <select
                    value={criteria.callFilter}
                    onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
                      setCriteria((p) => ({
                        ...p,
                        callFilter: e.target.value as TransferFilterCriteria['callFilter'],
                      }))
                    }
                    className="h-9 w-full rounded-md border border-input bg-background px-2 text-xs focus:outline-none focus:ring-2 focus:ring-ring"
                  >
                    {CALL_HISTORY_OPTIONS.map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Row 2 */}
              <div className="space-y-1">
                <label className="text-xs font-medium text-foreground">Member ID</label>
                <Input
                  value={criteria.memberId}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                    setCriteria((p) => ({ ...p, memberId: e.target.value }))
                  }
                  placeholder="Member ID"
                  className="h-9 text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-foreground">From</label>
                <Input
                  value={criteria.idFrom}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                    setCriteria((p) => ({ ...p, idFrom: e.target.value }))
                  }
                  placeholder="from"
                  className="h-9 text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-foreground">To</label>
                <Input
                  value={criteria.idTo}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                    setCriteria((p) => ({ ...p, idTo: e.target.value }))
                  }
                  placeholder="to"
                  className="h-9 text-xs"
                />
              </div>

              {/* Row 3 */}
              <div className="space-y-1">
                <label className="text-xs font-medium text-foreground">Code</label>
                <Input
                  value={criteria.code}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                    setCriteria((p) => ({ ...p, code: e.target.value }))
                  }
                  placeholder="Code"
                  className="h-9 text-xs"
                />
              </div>
              <ScrollableMultiListbox
                label="Type"
                options={TYPE_OPTIONS}
                selected={criteria.types}
                onChange={(next) => setCriteria((p) => ({ ...p, types: next }))}
              />
              <ScrollableMultiListbox
                label="Gender"
                options={GENDER_OPTIONS}
                selected={criteria.genders}
                onChange={(next) => setCriteria((p) => ({ ...p, genders: next }))}
              />

              {/* Row 4 */}
              <ScrollableMultiListbox
                label="Sales Man"
                options={salesFilterOptions}
                selected={criteria.salesReps}
                onChange={(next) => setCriteria((p) => ({ ...p, salesReps: next }))}
              />
              <ScrollableMultiListbox
                label="Trainer"
                options={trainerOptions}
                selected={criteria.trainers}
                onChange={(next) => setCriteria((p) => ({ ...p, trainers: next }))}
              />
              <ScrollableMultiListbox
                label="Package"
                options={packageOptions}
                selected={criteria.packages}
                onChange={(next) => setCriteria((p) => ({ ...p, packages: next }))}
              />

              {/* Row 5 */}
              <div className="space-y-1">
                <label className="text-xs font-medium text-foreground">From Create Date</label>
                <Input
                  type="date"
                  value={criteria.createDateFrom}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                    setCriteria((p) => ({ ...p, createDateFrom: e.target.value }))
                  }
                  className="h-9 text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-foreground">To Create Date</label>
                <Input
                  type="date"
                  value={criteria.createDateTo}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                    setCriteria((p) => ({ ...p, createDateTo: e.target.value }))
                  }
                  className="h-9 text-xs"
                />
              </div>
              <div className="hidden md:block" />

              {/* Row 6 */}
              <div className="space-y-1">
                <label className="text-xs font-medium text-foreground">Lead From</label>
                <select
                  value={criteria.leadFrom}
                  onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
                    setCriteria((p) => ({ ...p, leadFrom: e.target.value }))
                  }
                  className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-ring"
                >
                  <option value="all">Select</option>
                  {leadFromOptions.map((src) => (
                    <option key={src} value={src}>
                      {src}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-foreground">Advertising</label>
                <select
                  value={criteria.advertising}
                  onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
                    setCriteria((p) => ({ ...p, advertising: e.target.value }))
                  }
                  className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-ring"
                >
                  <option value="all">Select</option>
                  {advertisingOptions.map((adv) => (
                    <option key={adv} value={adv}>
                      {adv}
                    </option>
                  ))}
                </select>
              </div>
              <ScrollableMultiListbox
                label="Package Category"
                options={PACKAGE_CATEGORY_OPTIONS}
                selected={criteria.packageCategories}
                onChange={(next) => setCriteria((p) => ({ ...p, packageCategories: next }))}
              />

              {/* Row 7 */}
              <div className="space-y-1">
                <label className="text-xs font-medium text-foreground">From Expire Date</label>
                <Input
                  type="date"
                  value={criteria.expireDateFrom}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                    setCriteria((p) => ({ ...p, expireDateFrom: e.target.value }))
                  }
                  className="h-9 text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-foreground">To Expire Date</label>
                <Input
                  type="date"
                  value={criteria.expireDateTo}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                    setCriteria((p) => ({ ...p, expireDateTo: e.target.value }))
                  }
                  className="h-9 text-xs"
                />
              </div>
              <div className="hidden md:block" />

              {/* Row 8 */}
              <div className="space-y-1">
                <label className="text-xs font-medium text-foreground">From BirthDate</label>
                <Input
                  type="date"
                  value={criteria.birthDateFrom}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                    setCriteria((p) => ({ ...p, birthDateFrom: e.target.value }))
                  }
                  className="h-9 text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-foreground">To BirthDate</label>
                <Input
                  type="date"
                  value={criteria.birthDateTo}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                    setCriteria((p) => ({ ...p, birthDateTo: e.target.value }))
                  }
                  className="h-9 text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-foreground">BirthDay Month</label>
                <select
                  value={criteria.birthDayMonth}
                  onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
                    setCriteria((p) => ({ ...p, birthDayMonth: e.target.value }))
                  }
                  className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-ring"
                >
                  {MONTH_OPTIONS.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </div>

              {/* Row 9 */}
              <ScrollableMultiListbox
                label="Ask For"
                options={ASK_FOR_OPTIONS}
                selected={criteria.askFor}
                onChange={(next) => setCriteria((p) => ({ ...p, askFor: next }))}
              />
              <div className="space-y-1">
                <label className="text-xs font-medium text-foreground">Nationality</label>
                <Input
                  value={criteria.nationality}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                    setCriteria((p) => ({ ...p, nationality: e.target.value }))
                  }
                  placeholder="Nationality (e.g. Egyptian)"
                  className="h-9 text-xs"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-foreground">
                  Comment / Note Contains (Server-Side D1 Search)
                </label>
                <Input
                  value={criteria.commentQuery}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                    setCriteria((p) => ({ ...p, commentQuery: e.target.value }))
                  }
                  placeholder="e.g. out of selection, harassment, no answer..."
                  className="h-9 text-xs"
                />
                <div className="flex flex-wrap gap-1">
                  {['out of selection', 'blacklist', 'not interested', 'harassment'].map((chip) => (
                    <button
                      key={chip}
                      type="button"
                      onClick={() => setCriteria((p) => ({ ...p, commentQuery: chip }))}
                      className={`px-2 py-0.5 rounded border text-[10px] font-semibold cursor-pointer ${
                        criteria.commentQuery.toLowerCase() === chip
                          ? 'bg-rose-500/20 border-rose-500/50 text-rose-300'
                          : 'bg-background border-border text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      {chip}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex items-end h-full pt-5">
                <Button
                  type="button"
                  onClick={handleRunSearch}
                  disabled={d1Loading}
                  className="h-10 px-6 bg-cyan-600 hover:bg-cyan-700 text-white font-semibold gap-2 shadow-xs"
                >
                  {d1Loading ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Search className="h-4 w-4" />
                  )}
                  Search
                </Button>
              </div>
            </div>
          </div>

          {/* 2. Action Panel: ROTATION DATA (Screenshot 2 exact workflow) or CHANGE SALESMAN */}
          {actionMode === 'rotation' && (
            <div className="rounded-xl border-2 border-cyan-500/40 bg-card p-5 shadow-md space-y-4">
              <div className="text-center space-y-1">
                <h3 className="text-base font-bold tracking-wide flex items-center justify-center gap-2">
                  <Users className="h-4 w-4 text-cyan-600" />
                  ROTATION DATA
                </h3>
                <p className="text-xs text-muted-foreground">
                  Choose who receives the selected rows. Change stays off until Remaining is 0.
                </p>
              </div>

              {/* Mode Bar */}
              <div className="rounded-lg border-2 border-cyan-500/60 bg-cyan-500/5 px-4 py-2.5 flex items-center gap-2.5">
                <span className="h-4 w-4 rounded-full border-4 border-cyan-600 bg-background" />
                <span className="text-xs font-semibold text-foreground">Sales Person</span>
              </div>

              {/* SELECTED / ASSIGNED / REMAINING live cards */}
              <div className="grid grid-cols-3 gap-3">
                <div className="rounded-lg bg-muted/60 border border-border px-4 py-3">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Selected
                  </div>
                  <div className="text-2xl font-bold text-foreground mt-0.5">{selectedCount}</div>
                </div>
                <div className="rounded-lg bg-muted/60 border border-border px-4 py-3">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Assigned
                  </div>
                  <div className="text-2xl font-bold text-foreground mt-0.5">{assignedTotal}</div>
                </div>
                <div
                  className={`rounded-lg border px-4 py-3 ${
                    remainingCount === 0
                      ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                      : 'bg-red-500/10 border-red-500/40 text-red-600 dark:text-red-400'
                  }`}
                >
                  <div className="text-[11px] font-semibold uppercase tracking-wider">
                    Remaining
                  </div>
                  <div className="text-2xl font-bold mt-0.5">{remainingCount}</div>
                </div>
              </div>

              {/* Names Search + 2-column Checkbox Grid */}
              <div className="space-y-2">
                <label className="text-xs font-semibold text-foreground">Names</label>
                <Input
                  value={rotationRepSearch}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                    setRotationRepSearch(e.target.value)
                  }
                  placeholder="Search names"
                  className="h-9 text-xs"
                />
                <div className="max-h-56 overflow-y-auto pr-1 grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                  {filteredRotationReps.map((rep) => {
                    const checked = rotationCheckedKeys.includes(rep.key);
                    return (
                      <button
                        key={rep.key}
                        type="button"
                        onClick={() => toggleRotationRep(rep.key)}
                        className={`flex items-center gap-2.5 rounded-lg border px-3 py-2 text-left text-xs transition-all ${
                          checked
                            ? 'border-cyan-500 bg-cyan-500/10 font-semibold text-foreground shadow-xs'
                            : 'border-border bg-background hover:bg-muted/60 text-foreground'
                        }`}
                      >
                        <span
                          className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                            checked
                              ? 'border-cyan-600 bg-cyan-600 text-white'
                              : 'border-muted-foreground/50 bg-background'
                          }`}
                        >
                          {checked && <Check className="h-3 w-3" />}
                        </span>
                        <span className="truncate">{rep.name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Rows for each person + Fill equally */}
              <div className="space-y-2 pt-1 border-t border-border">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-foreground">
                    Rows for each person
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={handleFillEqually}
                    disabled={rotationCheckedKeys.length === 0 || selectedCount === 0}
                    className="h-8 text-xs font-semibold"
                  >
                    Fill equally
                  </Button>
                </div>

                {rotationCheckedKeys.length === 0 ? (
                  <p className="text-xs text-muted-foreground py-2">
                    Select one or more Sales Persons above to assign exact row quotas.
                  </p>
                ) : (
                  <div className="divide-y divide-border rounded-lg border border-border bg-background">
                    {rotationCheckedKeys.map((k) => {
                      const rep = repOptions.find((r) => r.key === k);
                      const val = rotationQuotas[k] ?? '';
                      return (
                        <div
                          key={k}
                          className="flex items-center justify-between gap-3 px-3.5 py-2"
                        >
                          <span className="text-xs font-medium text-foreground">
                            {rep?.name || k}
                          </span>
                          <Input
                            type="number"
                            min={0}
                            max={selectedCount}
                            value={val === 0 ? '0' : val || ''}
                            onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                              const parsed = e.target.value === '' ? 0 : Math.max(0, Math.floor(Number(e.target.value) || 0));
                              setRotationQuotas((prev) => ({ ...prev, [k]: parsed }));
                            }}
                            placeholder="0"
                            className="h-8 w-28 text-center text-xs font-semibold"
                          />
                        </div>
                      );
                    })}
                  </div>
                )}

                {remainingCount !== 0 ? (
                  <div className="flex items-center gap-1.5 text-xs font-medium text-red-600 dark:text-red-400">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                    Enter a number for each person. Remaining must be 0 before you can change.
                  </div>
                ) : selectedCount > 0 && rotationCheckedKeys.length > 0 ? (
                  <div className="flex items-center gap-1.5 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                    All {selectedCount} selected rows accounted for. Ready to apply rotation.
                  </div>
                ) : null}

                <div className="flex items-center justify-between gap-2 pt-2 flex-wrap">
                  <label className="inline-flex items-center gap-2 text-xs text-muted-foreground cursor-pointer">
                    <input
                      type="checkbox"
                      checked={excludeRejectedOnTransfer}
                      onChange={(e) => setExcludeRejectedOnTransfer(e.target.checked)}
                      className="accent-cyan-500"
                    />
                    Auto-skip Blacklisted &amp; Out-of-Selection records during rotation
                  </label>
                  <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setActionMode('none')}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    disabled={
                      isTransferring ||
                      selectedCount === 0 ||
                      remainingCount !== 0 ||
                      rotationCheckedKeys.length === 0
                    }
                    onClick={handleApplyRotation}
                    className="bg-cyan-600 hover:bg-cyan-700 text-white font-semibold gap-1.5"
                  >
                    {isTransferring && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    Apply Rotation ({selectedCount})
                  </Button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {actionMode === 'change_salesman' && (
            <div className="rounded-xl border-2 border-emerald-500/40 bg-card p-5 shadow-md space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold flex items-center gap-2">
                    <UserCheck className="h-4 w-4 text-emerald-600" />
                    Change SalesMan ({selectedCount} Selected)
                  </h3>
                  <p className="text-xs text-muted-foreground">
                    Reassign all {selectedCount} checked rows to a single sales representative.
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setActionMode('none')}
                  className="text-xs"
                >
                  Close
                </Button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
                <div className="space-y-1">
                  <label className="text-xs font-medium">Search SalesMan</label>
                  <Input
                    value={singleRepSearch}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                      setSingleRepSearch(e.target.value)
                    }
                    placeholder="Filter rep name..."
                    className="h-9 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium">Target SalesMan</label>
                  <select
                    value={singleTargetKey}
                    onChange={(e: React.ChangeEvent<HTMLSelectElement>) =>
                      setSingleTargetKey(e.target.value)
                    }
                    className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-ring"
                  >
                    <option value="">-- Select Sales Person --</option>
                    {filteredSingleReps.map((rep) => (
                      <option key={rep.key} value={rep.key}>
                        {rep.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium">Reason / Note (Optional)</label>
                  <div className="flex gap-2">
                    <Input
                      value={transferNote}
                      onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                        setTransferNote(e.target.value)
                      }
                      placeholder="Audit note..."
                      className="h-9 text-xs"
                    />
                    <Button
                      type="button"
                      disabled={isTransferring || !singleTargetKey || selectedCount === 0}
                      onClick={handleApplySingleSalesMan}
                      className="h-9 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold shrink-0 gap-1.5"
                    >
                      {isTransferring && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                      Apply Change
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {canBlacklist && actionMode === 'blacklist' && (
            <div className="rounded-xl border-2 border-red-500/45 bg-card p-5 shadow-md space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold flex items-center gap-2 text-red-600 dark:text-red-400">
                    <Ban className="h-4 w-4" />
                    Blacklist / Reject Members ({selectedCount} Selected)
                  </h3>
                  <p className="text-xs text-muted-foreground">
                    Blacklisted members &amp; leads are moved to the <strong>Black-List</strong>{' '}
                    account, excluded from sales dialing queues, and blocked at front-desk check-in.
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setActionMode('none')}
                  className="text-xs"
                >
                  Close
                </Button>
              </div>
              <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-end">
                <div className="flex-1 space-y-1">
                  <label className="text-xs font-medium">Rejection / Blacklist Reason</label>
                  <Input
                    value={blacklistReasonInput}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                      setBlacklistReasonInput(e.target.value)
                    }
                    placeholder="e.g. Unpaid balance, behavior violation, rejected by management..."
                    className="h-9 text-xs"
                  />
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    size="sm"
                    disabled={isTransferring || selectedCount === 0}
                    onClick={() => handleApplyBlacklist(true)}
                    className="h-9 bg-red-600 hover:bg-red-700 text-white font-semibold gap-1.5"
                  >
                    {isTransferring && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    <Ban className="h-3.5 w-3.5" />
                    Confirm Blacklist ({selectedCount})
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={isTransferring || selectedCount === 0}
                    onClick={() => handleApplyBlacklist(false)}
                    className="h-9 text-xs font-semibold"
                  >
                    Remove from Blacklist ({selectedCount})
                  </Button>
                </div>
              </div>
            </div>
          )}

          {/* 3. ALL MEMBERS Paginated Table (Screenshot 3 parity) */}
          <div className="rounded-lg border border-border bg-card shadow-xs overflow-hidden">
            {/* Table Title + Action Buttons */}
            <div className="p-4 border-b border-border space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold tracking-wider uppercase text-foreground">
                    ALL MEMBERS
                  </span>
                  {hasSearched && (
                    <Badge variant="secondary" className="text-xs">
                      {totalMatched.toLocaleString()} matched
                      {d1Result?.capped ? ' (5,000 cap)' : ''}
                    </Badge>
                  )}
                  {selectedIds.length > 0 && (
                    <Badge className="bg-cyan-600 text-white text-xs">
                      {selectedIds.length.toLocaleString()} selected
                    </Badge>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => openActionMode('change_salesman')}
                    className="h-8 bg-cyan-500 hover:bg-cyan-600 text-white text-xs font-semibold"
                  >
                    Change SalesMan
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => openActionMode('rotation')}
                    className="h-8 bg-teal-500 hover:bg-teal-600 text-white text-xs font-semibold"
                  >
                    Rotation Data
                  </Button>
                  {canBlacklist && (
                    <>
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => openActionMode('blacklist')}
                        className="h-8 bg-red-600 hover:bg-red-700 text-white text-xs font-semibold gap-1"
                      >
                        <Ban className="h-3.5 w-3.5" />
                        Blacklist / Reject
                      </Button>
                      {hasSearched && totalMatched > 0 && !criteria.types.includes('blacklisted') && (
                        <Button
                          type="button"
                          size="sm"
                          onClick={handleOpenMoveAllToBlacklist}
                          className="h-8 bg-rose-700 hover:bg-rose-800 text-white text-xs font-bold gap-1"
                        >
                          <Ban className="h-3.5 w-3.5" />
                          Move ALL {totalMatched.toLocaleString()} &rarr; Black-List
                        </Button>
                      )}
                    </>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={handleExportCsv}
                    className="h-8 text-xs gap-1"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Export
                  </Button>
                </div>
              </div>

              {d1Enabled && d1Result?.repBreakdown && d1Result.repBreakdown.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-1 text-[11px]">
                  <span className="font-bold text-muted-foreground mr-1">By SalesMan:</span>
                  {d1Result.repBreakdown.slice(0, 10).map((rb) => (
                    <Badge key={rb.rep} variant="outline" className="text-[10px] font-semibold">
                      {rb.rep}: {rb.count}
                    </Badge>
                  ))}
                </div>
              )}

              {/* Master All checkbox + Select All Matched + Records per page + Pagination + Quick Search */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <div className="flex flex-wrap items-center gap-3">
                  <label className="inline-flex items-center gap-1.5 text-xs font-medium cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={allPageSelected}
                      onChange={toggleSelectAllOnPage}
                      disabled={pageRows.length === 0}
                      className="h-4 w-4 rounded border-input accent-cyan-600 cursor-pointer"
                    />
                    All
                  </label>

                  {totalMatched > pageRows.length && pageRows.length > 0 && (
                    <button
                      type="button"
                      onClick={toggleSelectAllMatched}
                      className="text-xs font-semibold text-cyan-600 hover:underline dark:text-cyan-400"
                    >
                      {selectedAllMatched
                        ? `Clear all ${allMatchedIds.length} matched`
                        : `Select all ${Math.min(totalMatched, 2000).toLocaleString()} matched`}
                    </button>
                  )}

                  <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <select
                      value={pageSize}
                      onChange={(e) => {
                        setPageSize(Number(e.target.value));
                        setPage(1);
                      }}
                      className="h-8 rounded-md border border-input bg-background px-2 text-xs text-foreground"
                    >
                      {PAGE_SIZE_OPTIONS.map((sz) => (
                        <option key={sz} value={sz}>
                          {sz}
                        </option>
                      ))}
                    </select>
                    <span>records</span>
                  </div>
                </div>

                {/* Pagination Bar */}
                {hasSearched && totalMatched > 0 && (
                  <div className="flex flex-wrap items-center gap-1">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={currentPage <= 1 || d1Loading}
                      onClick={() => setPage(1)}
                      className="h-8 px-2 text-xs"
                    >
                      <ChevronsLeft className="h-3.5 w-3.5 mr-0.5" />
                      First
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={currentPage <= 1 || d1Loading}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      className="h-8 px-2 text-xs"
                    >
                      <ChevronLeft className="h-3.5 w-3.5 mr-0.5" />
                      Prev
                    </Button>
                    {visiblePageNumbers.map((pn, i) =>
                      pn === 'ellipsis' ? (
                        <span key={`el-${i}`} className="px-1.5 text-xs text-muted-foreground">
                          ...
                        </span>
                      ) : (
                        <Button
                          key={pn}
                          type="button"
                          size="sm"
                          variant={pn === currentPage ? 'default' : 'outline'}
                          disabled={d1Loading}
                          onClick={() => setPage(pn)}
                          className={`h-8 min-w-8 px-2 text-xs ${
                            pn === currentPage ? 'bg-indigo-600 hover:bg-indigo-700 text-white' : ''
                          }`}
                        >
                          {pn}
                        </Button>
                      )
                    )}
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={currentPage >= totalPages || d1Loading}
                      onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                      className="h-8 px-2 text-xs"
                    >
                      Next
                      <ChevronRight className="h-3.5 w-3.5 ml-0.5" />
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={currentPage >= totalPages || d1Loading}
                      onClick={() => setPage(totalPages)}
                      className="h-8 px-2 text-xs"
                    >
                      Last
                      <ChevronsRight className="h-3.5 w-3.5 ml-0.5" />
                    </Button>
                  </div>
                )}

                {/* Quick Table Search */}
                <div className="flex items-center gap-1.5">
                  <span className="text-xs text-muted-foreground">Search:</span>
                  <Input
                    value={tableSearch}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                      setTableSearch(e.target.value);
                      setPage(1);
                    }}
                    placeholder="Name, ID, phone, comment..."
                    className="h-8 w-52 text-xs"
                  />
                </div>
              </div>
            </div>

            {/* Synced Top Horizontal Drag Scrollbar */}
            <div className="border-b border-border bg-muted/25 px-3 py-1 flex items-center gap-2">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground shrink-0">
                Drag Scroll ↔
              </span>
              <div
                ref={topScrollRef}
                onScroll={() => {
                  if (syncingScrollRef.current === 'table') {
                    syncingScrollRef.current = null;
                    return;
                  }
                  if (topScrollRef.current && tableScrollRef.current) {
                    syncingScrollRef.current = 'top';
                    tableScrollRef.current.scrollLeft = topScrollRef.current.scrollLeft;
                  }
                }}
                className="flex-1 overflow-x-scroll draggable-scrollbar"
                title="Drag horizontally to scroll table columns"
              >
                <div style={{ width: `${tableScrollWidth}px`, height: '1px' }} />
              </div>
            </div>

            {/* Data Table */}
            <div
              ref={tableScrollRef}
              onScroll={() => {
                if (syncingScrollRef.current === 'top') {
                  syncingScrollRef.current = null;
                  return;
                }
                if (topScrollRef.current && tableScrollRef.current) {
                  syncingScrollRef.current = 'table';
                  topScrollRef.current.scrollLeft = tableScrollRef.current.scrollLeft;
                }
              }}
              className="overflow-x-scroll draggable-scrollbar"
            >
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-border bg-muted/40 text-[11px] font-bold uppercase tracking-wider text-red-600 dark:text-red-400">
                    <th className="py-2.5 px-3 w-10 text-center">Select</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">Code</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">Member Name</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">Member ID</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">Member Package</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">Package Status</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">SalesMan</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">Trainer</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">Start Date</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">End Date</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">Date</th>
                    <th className="py-2.5 px-3 whitespace-nowrap min-w-[240px]">Last Comment</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">Source</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {!hasSearched ? (
                    <tr>
                      <td colSpan={13} className="py-10 text-center text-muted-foreground">
                        Select any filters above and click <strong>Search</strong> to query ALL
                        MEMBERS.
                      </td>
                    </tr>
                  ) : d1Loading && pageRows.length === 0 ? (
                    <tr>
                      <td colSpan={13} className="py-10 text-center text-muted-foreground">
                        <span className="inline-flex items-center gap-2">
                          <Loader2 className="h-4 w-4 animate-spin" /> Querying D1 database...
                        </span>
                      </td>
                    </tr>
                  ) : pageRows.length === 0 ? (
                    <tr>
                      <td colSpan={13} className="py-10 text-center text-muted-foreground">
                        No members or leads matched these filter criteria.
                      </td>
                    </tr>
                  ) : (
                    pageRows.map((row) => {
                      const rid = String(row.id || '');
                      const checked = selectedIds.includes(rid);
                      const lastComment = getClientLastComment(row);
                      const tooltipText = lastComment
                        ? [lastComment.text, lastComment.author, lastComment.date]
                            .filter(Boolean)
                            .join(' — ')
                        : '';
                      return (
                        <tr
                          key={rid}
                          onClick={() => toggleRowSelection(rid)}
                          className={`cursor-pointer transition-colors ${
                            checked ? 'bg-cyan-500/10' : 'hover:bg-muted/40'
                          }`}
                        >
                          <td
                            className="py-2 px-3 text-center"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleRowSelection(rid)}
                              className="h-4 w-4 rounded border-input accent-cyan-600 cursor-pointer"
                            />
                          </td>
                          <td className="py-2 px-3 whitespace-nowrap font-mono text-[11px] text-muted-foreground">
                            {getClientCode(row) || '—'}
                          </td>
                          <td className="py-2 px-3 whitespace-nowrap">
                            <div className="flex items-center gap-1.5">
                              <span className="font-medium text-sky-600 dark:text-sky-400">
                                {row.name || 'Unnamed'}
                              </span>
                              {isClientBlacklisted(row) && (
                                <span className="inline-flex items-center gap-0.5 rounded bg-red-600 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-white">
                                  Blacklisted
                                </span>
                              )}
                            </div>
                            {row.phone && (
                              <span className="block text-[10px] text-muted-foreground font-mono">
                                {row.phone}
                              </span>
                            )}
                          </td>
                          <td className="py-2 px-3 whitespace-nowrap font-mono text-[11px]">
                            {getClientMemberId(row) || '—'}
                          </td>
                          <td className="py-2 px-3 whitespace-nowrap max-w-[180px] truncate">
                            {getClientPackage(row) || '—'}
                          </td>
                          <td className="py-2 px-3 whitespace-nowrap">
                            {row.status ? (
                              <span
                                className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-semibold ${getStatusBadgeStyle(
                                  row.status
                                )}`}
                              >
                                {row.status}
                              </span>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td className="py-2 px-3 whitespace-nowrap">
                            {row.salesName || row.salesRep || 'Unassigned'}
                          </td>
                          <td className="py-2 px-3 whitespace-nowrap">
                            {getClientTrainer(row) || '—'}
                          </td>
                          <td className="py-2 px-3 whitespace-nowrap font-mono text-[11px]">
                            {formatDateCell(row.membershipStart || row.startDate) || '—'}
                          </td>
                          <td className="py-2 px-3 whitespace-nowrap font-mono text-[11px]">
                            {formatDateCell(row.membershipExpiry) || '—'}
                          </td>
                          <td className="py-2 px-3 whitespace-nowrap font-mono text-[11px] text-muted-foreground">
                            {formatDateTimeCell(row.createdAt) || '—'}
                          </td>
                          <td className="py-2 px-3 min-w-[240px] max-w-[280px]" title={tooltipText}>
                            {lastComment ? (
                              <div className="space-y-0.5">
                                <p className="line-clamp-2 text-xs text-foreground leading-snug">
                                  {lastComment.text}
                                </p>
                                {(lastComment.author || lastComment.date) && (
                                  <span className="block text-[10px] text-muted-foreground truncate">
                                    {[lastComment.author, lastComment.date].filter(Boolean).join(' · ')}
                                  </span>
                                )}
                              </div>
                            ) : (
                              <span className="text-[11px] italic text-muted-foreground/70">
                                No comment
                              </span>
                            )}
                          </td>
                          <td className="py-2 px-3 whitespace-nowrap">
                            {getClientSource(row) || '—'}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {hasSearched && totalMatched > 0 && (
              <div className="px-4 py-2.5 border-t border-border bg-muted/20 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                <span>
                  Showing {startRecord.toLocaleString()} to {endRecord.toLocaleString()} of{' '}
                  {totalMatched.toLocaleString()} records (Page {currentPage} of {totalPages})
                </span>
                <span>Tip: Hold Shift + Click inside filter listboxes to select a range.</span>
              </div>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
    </>
  );
}
