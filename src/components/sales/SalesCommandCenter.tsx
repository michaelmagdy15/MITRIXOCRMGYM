import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Phone,
  MessageCircle,
  Sparkles,
  CheckCircle2,
  Clock,
  ChevronDown,
  ChevronUp,
  Search,
  BarChart3,
  SkipForward,
  EyeOff,
  Calendar,
  UserCheck,
  TrendingUp,
  History,
  User,
  ExternalLink,
  XCircle,
  Ban,
  Zap,
  Flame,
  Trophy,
  AlertTriangle,
  Mic,
  MicOff,
  ShieldQuestion,
  Copy,
  Gem,
  Users,
  Columns3,
  CalendarClock,
  SlidersHorizontal,
  BookmarkPlus,
  Download,
  Loader2,
  UserPlus,
  X,
  LayoutGrid,
  LayoutList,
  RefreshCw,
  RotateCcw,
  Footprints,
  Activity,
  Building2,
  FileText,
  Tag,
  ArrowRightLeft,
  CalendarCheck2,
  Command,
  Layers,
  PanelRightOpen,
  MessageSquarePlus,
  MoreHorizontal,
  Lock,
  Trash2,
} from 'lucide-react';
import { collection, deleteDoc, doc, onSnapshot, setDoc } from 'firebase/firestore';
import { db } from '../../firebase';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  AreaChart,
  Area,
  CartesianGrid,
  Cell,
} from 'recharts';
import { toast } from 'sonner';
import { useAppData } from '../../context';
import type { Client, LeadStage } from '../../types';
import { isAssignableSalesUser } from '../../constants';
import {
  fetchClientsPageD1,
  fetchSalesHubSummaryD1,
  isD1AdapterActive,
  syncRedgitsLiveLeadsD1,
  type SalesHubSummaryD1,
} from '../../lib/d1FirestoreAdapter';
import { openClickToCallModal } from '../../services/clickToCallService';
import { safeFormatDate, toValidDate } from '../../utils/dateUtils';
import { resolveUserDisplay } from '../../utils/resolveUserDisplay';
import { downloadFile } from '../../utils/download';
import { getEffectivePaymentCollected } from '../../utils/pricing';
import { computeSalesAgenda } from '../../utils/salesAnalyticsEngine';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import {
  classifyLeadBuckets,
  computeSalesRepStats,
  getLatestLeadNote,
  isCalledToday,
  isConvertedLead,
  isExpiredMemberForSales,
  isOutOfSelectionLead,
  SALES_BUCKET_META,
  SalesBucketId,
} from '../../utils/salesPipelineBuckets';
import {
  buildSmartSalesWhatsAppUrl,
  computeCommissionEstimate,
  computeSalesLeaderboard,
  computeSalesRadar,
  OBJECTION_SCRIPTS,
  scoreLeadCloseProbability,
  SmartSalesTemplateId,
} from '../../utils/salesIntelligence';
import {
  computeSalesManualCompliance,
  evaluateLeadFollowUpExpiry,
  INZAN_CHANNEL_SCRIPTS,
  INZAN_CLOSING_CHECKLIST,
  INZAN_SALES_BENCHMARKS,
  INZAN_TOUR_ACTS,
  INZAN_TRAINING_ZONES,
} from '../../utils/salesManualEngine';
import { evaluateSlaPulse } from '../../utils/salesPolicyEngine';
import { DialerQueueSource, PowerDialerModal, QuickOutcomeConfig } from './PowerDialerModal';
import { SalesAnalyticsPanel } from './SalesAnalyticsPanel';
import { SalesMemberTrackerPanel } from './SalesMemberTrackerPanel';
import { SalesKanbanBoard, type KanbanMoveNoteOptions } from './SalesKanbanBoard';
import {
  buildKanbanMoveAuditEntry,
  buildKanbanMoveLogText,
  KANBAN_STAGE_LABELS,
  type KanbanTargetStage,
} from '../../utils/kanbanMoveLog';
import { SalesAgendaPanel } from './SalesAgendaPanel';
import { FiveTouchCadenceNodes } from './FiveTouchCadenceNodes';
import { LiveSlaPulseBar } from './LiveSlaPulseBar';
import { DiagnoseFirstDrawer } from './DiagnoseFirstDrawer';
import { FacilityTourModeModal } from './FacilityTourModeModal';
import { ShiftCockpitAndManagerPanel } from './ShiftCockpitAndManagerPanel';
import { SalesHubRateCardPanel } from './SalesHubRateCardPanel';
import { ConfirmDialog } from '../ConfirmDialog';
import { SalesHubInstantLookup } from './SalesHubInstantLookup';
import { SalesHubBlacklistPanel } from './SalesHubBlacklistPanel';
import { BlacklistQuickButton, BulkBlacklistButton } from '../BlacklistActionTools';
import { SourceWithReferrerLink } from '../SourceWithReferrerLink';
import { FrappeLeadWorkspaceDrawer } from './FrappeLeadWorkspaceDrawer';
import { SalesTasksAndNotesPanel } from './SalesTasksAndNotesPanel';
import { SalesTemplatesAndRulesPanel } from './SalesTemplatesAndRulesPanel';
import { SalesCommandPalette } from './SalesCommandPalette';
import { SalesCallLogsPanel } from './SalesCallLogsPanel';
import { SalesNotificationsPopover } from './SalesNotificationsPopover';
const EmbeddedCallCenter = React.lazy(() => import('../../CallCenter'));
import {
  DEFAULT_INZAN_ASSIGNMENT_RULES,
  DEFAULT_INZAN_MESSAGE_TEMPLATES,
  DEFAULT_PINNED_SALES_VIEWS,
  groupLeadsForView,
  type GroupByLeadField,
  type PinnedSalesViewPreset,
  type SalesAssignmentRule,
  type SalesMessageTemplate,
  type SalesPinnedNote,
  type SalesTask,
  type SalesTaskPriority,
  type SharedSalesCustomView,
} from '../../utils/frappeSalesSuite';
import { buildMemberProfileHref, handleSpaAnchorClick } from '../../utils/memberLink';
import { cairoCurrentMonthKey, cairoDayKey, formatCairoNoteDate, formatNoteMeta, monthBounds } from '../../utils/noteMeta';
import { isLitePerfActive } from '../../utils/lowSpecPerf';
import {
  canViewAllSalesRepNumbers,
  canViewFullGymAndTeamSalesRevenue,
  filterPaymentsToUser,
} from '../../utils/permissions';
import { useAppNavigation, type SalesHubSection } from '../../contexts/AppNavigationContext';
import { getSalesSubViewGroupForSection } from '../../utils/salesSidebarConfig';

const QuoteGenerator = React.lazy(() => import('../../QuoteGenerator'));
const CorporateAccountManager = React.lazy(() => import('../CorporateAccountManager'));

interface SalesCommandCenterProps {
  allLeads: Client[];
  onConvertLead: (lead: Client) => void;
  onOpenWhatsApp: (lead: Client) => void;
  onOpenMemberProfile: (clientId: string) => void;
  onOpenNewLead?: () => void;
  onOpenTransfer?: () => void;
  canTransfer?: boolean;
  canBlacklist?: boolean;
  sidebarControlled?: boolean;
}

interface LastWorkedState {
  id: string;
  name: string;
  phone: string;
  at: string;
  bucket: SalesBucketId;
}

interface SavedSegmentView {
  id: string;
  name: string;
  bucket: SalesBucketId;
  sourceFilter: string;
  branchFilter: string;
  scoreTierFilter: 'all' | 'hot' | 'warm' | 'cold';
  untouchedFilter: 'all' | '24h' | '3d' | '7d';
  notesFilter: 'all' | 'no_notes' | 'has_notes';
}

type RadarFilterMode = 'none' | 'cold' | 'overdue' | 'renewals';
type WorkspaceTab =
  | 'queue'
  | 'cockpit'
  | 'kanban'
  | 'agenda'
  | 'members'
  | 'blacklist'
  | 'quotes'
  | 'corporate'
  | 'rates'
  | 'analytics'
  | 'arena'
  | 'scripts'
  | 'tasks'
  | 'templates'
  | 'calls';

const BUCKET_COLORS: Record<SalesBucketId, string> = {
  fresh: '#10b981',
  walkin: '#3b82f6',
  rotated: '#f59e0b',
  assigned_by_manager: '#a855f7',
  following: '#06b6d4',
  no_answer: '#f43f5e',
  expired_members: '#f97316',
  out_of_selection: '#64748b',
  converted: '#22c55e',
};

function safeText(v: unknown, fallback = ''): string {
  if (typeof v === 'string') return v.trim() || fallback;
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  return fallback;
}

export const SalesCommandCenter: React.FC<SalesCommandCenterProps> = React.memo(({
  allLeads,
  onConvertLead,
  onOpenWhatsApp,
  onOpenMemberProfile,
  onOpenNewLead,
  onOpenTransfer,
  canTransfer = false,
  canBlacklist = false,
  sidebarControlled = false,
}) => {
  const {
    currentUser,
    previewRole,
    users,
    clients,
    allClients,
    payments,
    attendances,
    userTargets,
    salesTarget,
    updateUserTarget,
    expiredLoaded,
    loadingExpired,
    fetchExpiredMembers,
    historicalPaymentsLoaded,
    loadingHistoricalPayments,
    fetchHistoricalPayments,
    canAssignLeads,
    canDeleteRecords,
    deleteMultipleClients,
    updateClient,
    addComment,
    addInteraction,
    fetchClientDetails,
    packages,
    salesPolicy,
    updateSalesPolicy,
    canAccessSettings,
  } = useAppData();

  const { salesHubSection, setSalesHubSection } = useAppNavigation();
  const litePerf = isLitePerfActive();
  const canSeeAllSalesNumbers =
    previewRole === 'rep'
      ? false
      : previewRole === 'sales_manager'
      ? true
      : canViewAllSalesRepNumbers(currentUser);
  const isManagerView = canSeeAllSalesNumbers;
  const canSeeFullGymRevenue = canViewFullGymAndTeamSalesRevenue(currentUser, previewRole);

  const [workspaceTab, setWorkspaceTab] = useState<WorkspaceTab>(
    () => (salesHubSection as WorkspaceTab) || 'queue'
  );
  const [callsSubView, setCallsSubView] = useState<'center' | 'logs'>('center');
  useEffect(() => {
    if (salesHubSection && salesHubSection !== workspaceTab) {
      setWorkspaceTab(salesHubSection as WorkspaceTab);
    }
  }, [salesHubSection]);
  const selectWorkspaceTab = (tab: WorkspaceTab) => {
    setWorkspaceTab(tab);
    setSalesHubSection(tab as SalesHubSection);
  };
  const [previewRepId, setPreviewRepId] = useState<string>('');
  const [repFilter, setRepFilter] = useState<string>(() =>
    canSeeAllSalesNumbers ? 'all' : currentUser?.id || 'me'
  );
  const effectiveRepUser = useMemo(
    () =>
      previewRole === 'rep' && previewRepId
        ? users.find((u) => u.id === previewRepId) || currentUser
        : currentUser,
    [previewRole, previewRepId, users, currentUser]
  );
  const effectiveRepId = effectiveRepUser?.id;

  useEffect(() => {
    if (previewRole === 'rep') {
      const target = previewRepId || currentUser?.id || 'me';
      if (repFilter !== target) setRepFilter(target);
      return;
    }
    const expectedSelf = currentUser?.id || 'me';
    if (!canSeeAllSalesNumbers && repFilter !== expectedSelf) {
      setRepFilter(expectedSelf);
    }
  }, [canSeeAllSalesNumbers, currentUser?.id, repFilter, previewRole, previewRepId]);
  const [activeBucket, setActiveBucket] = useState<SalesBucketId>('fresh');
  const activeRepUser = useMemo(() => {
    if (repFilter === 'all') return isManagerView ? null : currentUser;
    if (repFilter === 'me') return currentUser;
    return users.find((u) => u.id === repFilter) || null;
  }, [repFilter, isManagerView, currentUser, users]);
  const [radarMode, setRadarMode] = useState<RadarFilterMode>('none');
  const [monthFilter, setMonthFilter] = useState<string>(() => cairoCurrentMonthKey());
  const [fromDateFilter, setFromDateFilter] = useState<string>('');
  const [toDateFilter, setToDateFilter] = useState<string>('');
  const [sortMode, setSortMode] = useState<'hot' | 'newest'>('hot');
  const [searchQuery, setSearchQuery] = useState('');
  const [hideCalledToday, setHideCalledToday] = useState(false);
  const [showCharts, setShowCharts] = useState(() => !litePerf);
  const [visibleLimit, setVisibleLimit] = useState(() => (litePerf ? 15 : 30));
  const [waLang, setWaLang] = useState<'ar' | 'en'>('ar');
  const [dialerOpen, setDialerOpen] = useState(false);

  const hydrationRequestedRef = useRef({ payments: false, expired: false });

  useEffect(() => {
    // Only pull multi-year historical payments or 6,500 expired client records when opening sub-views that require them;
    // the default Queue view already uses live 30d payments + paginated /v1/clients/page D1 feeds without freezing tab switches.
    const needsPaymentsNow =
      workspaceTab === 'analytics' ||
      workspaceTab === 'arena' ||
      workspaceTab === 'cockpit';
    const needsExpiredNow =
      workspaceTab === 'members' ||
      activeBucket === 'expired_members' ||
      dialerOpen;

    if (
      needsPaymentsNow &&
      !hydrationRequestedRef.current.payments &&
      !historicalPaymentsLoaded &&
      !loadingHistoricalPayments
    ) {
      hydrationRequestedRef.current.payments = true;
      void fetchHistoricalPayments();
    }
    if (
      needsExpiredNow &&
      !hydrationRequestedRef.current.expired &&
      !expiredLoaded &&
      !loadingExpired
    ) {
      hydrationRequestedRef.current.expired = true;
      void fetchExpiredMembers();
    }
  }, [
    litePerf,
    workspaceTab,
    activeBucket,
    dialerOpen,
    historicalPaymentsLoaded,
    loadingHistoricalPayments,
    fetchHistoricalPayments,
    expiredLoaded,
    loadingExpired,
    fetchExpiredMembers,
  ]);
  const [dialerInitialSource, setDialerInitialSource] = useState<DialerQueueSource>('current');
  const [copilotLead, setCopilotLead] = useState<Client | null>(null);
  const [tourLead, setTourLead] = useState<Client | null>(null);
  const [sharkTankOnly, setSharkTankOnly] = useState(false);
  const [winBackVaultOnly, setWinBackVaultOnly] = useState(false);
  const [warning45dOnly, setWarning45dOnly] = useState(false);
  const [queueViewMode, setQueueViewMode] = useState<'cards' | 'table' | 'group_by'>(() =>
    typeof window !== 'undefined' && window.innerWidth >= 768 ? 'table' : 'cards'
  );
  const [complianceExpanded, setComplianceExpanded] = useState(false);
  const [showAlertsAndTools, setShowAlertsAndTools] = useState(false);
  const [showMoreBuckets, setShowMoreBuckets] = useState(false);
  const [showDisplayOptions, setShowDisplayOptions] = useState(false);
  const [moreToolsOpen, setMoreToolsOpen] = useState(false);
  const [groupByField, setGroupByField] = useState<GroupByLeadField>('source');
  const [workspaceLead, setWorkspaceLead] = useState<Client | null>(null);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [selectedLeadIds, setSelectedLeadIds] = useState<string[]>([]);
  const [dialerCustomQueue, setDialerCustomQueue] = useState<Client[] | null>(null);
  const [salesTasks, setSalesTasks] = useState<SalesTask[]>([]);
  const [salesNotes, setSalesNotes] = useState<SalesPinnedNote[]>([]);
  const [customTemplates, setCustomTemplates] = useState<SalesMessageTemplate[]>([]);
  const [customRules, setCustomRules] = useState<SalesAssignmentRule[]>([]);
  const [sharedTeamViews, setSharedTeamViews] = useState<SharedSalesCustomView[]>([]);
  const [shareNewViewWithTeam, setShareNewViewWithTeam] = useState(false);
  const [d1FreshLeads, setD1FreshLeads] = useState<Client[]>([]);
  const [d1RecentExpired, setD1RecentExpired] = useState<Client[]>([]);
  const [liveRedgitsLeads, setLiveRedgitsLeads] = useState<Client[]>([]);
  const [liveRedgitsExpired, setLiveRedgitsExpired] = useState<Client[]>([]);
  const [syncingRedgits, setSyncingRedgits] = useState(false);
  const [lastRedgitsSyncAt, setLastRedgitsSyncAt] = useState<string | null>(null);
  const [lastRedgitsSyncSummary, setLastRedgitsSyncSummary] = useState<string | null>(null);
  const [loadingD1SalesFeed, setLoadingD1SalesFeed] = useState(false);
  const [hubSummary, setHubSummary] = useState<SalesHubSummaryD1 | null>(null);

  const loadD1SalesFeeds = async (signal?: AbortSignal, bucketOverride?: SalesBucketId) => {
    if (!isD1AdapterActive()) return;
    const targetBucket = bucketOverride || activeBucket;
    setLoadingD1SalesFeed(true);
    try {
      const feedPageSize = litePerf ? 60 : 100;
      const bucketStatus =
        targetBucket === 'expired_members'
          ? 'expired'
          : targetBucket === 'converted'
            ? 'active'
            : 'leads';
      const repFilterName =
        activeRepUser && (activeRepUser.name || activeRepUser.id)
          ? activeRepUser.name || activeRepUser.id
          : undefined;

      const [bucketPage, leadsP1, expP1] = await Promise.all([
        fetchClientsPageD1<Client>(
          {
            status: bucketStatus,
            bucket: targetBucket,
            salesRep: repFilterName,
            ...(monthFilter ? { month: monthFilter } : {}),
            ...(fromDateFilter ? { dateFrom: fromDateFilter } : {}),
            ...(toDateFilter ? { dateTo: toDateFilter } : {}),
            page: 1,
            pageSize: feedPageSize,
          } as any,
          signal
        ).catch(() => null),
        targetBucket === 'fresh'
          ? Promise.resolve(null)
          : fetchClientsPageD1<Client>(
              { status: 'leads', bucket: 'fresh', salesRep: repFilterName, page: 1, pageSize: litePerf ? 40 : 60 },
              signal
            ).catch(() => null),
        targetBucket === 'expired_members'
          ? Promise.resolve(null)
          : fetchClientsPageD1<Client>(
              { status: 'expired', bucket: 'expired_members', salesRep: repFilterName, page: 1, pageSize: litePerf ? 40 : 60 },
              signal
            ).catch(() => null),
      ]);
      if (signal?.aborted) return;

      const bucketDocs = (bucketPage?.docs || []).filter(
        (d) => d?.id && !(d as any).isDeleted && !(d as any).mergedInto
      );
      const freshDocs = (leadsP1?.docs || []).filter(
        (d) => d?.id && !(d as any).isDeleted && !(d as any).mergedInto
      );
      const expDocs = (expP1?.docs || []).filter(
        (d) => d?.id && !(d as any).isDeleted && !(d as any).mergedInto
      );

      if (targetBucket === 'expired_members') {
        if (bucketDocs.length > 0) {
          setD1RecentExpired((prev) => {
            const byId = new Map<string, Client>();
            for (const item of bucketDocs) byId.set(item.id, item);
            for (const item of prev) if (!byId.has(item.id)) byId.set(item.id, item);
            return Array.from(byId.values());
          });
        }
        if (freshDocs.length > 0) {
          setD1FreshLeads((prev) => {
            const byId = new Map<string, Client>();
            for (const item of freshDocs) byId.set(item.id, item);
            for (const item of prev) if (!byId.has(item.id)) byId.set(item.id, item);
            return Array.from(byId.values());
          });
        }
      } else {
        const combined = [...bucketDocs, ...freshDocs];
        if (combined.length > 0) {
          setD1FreshLeads((prev) => {
            const byId = new Map<string, Client>();
            for (const item of combined) byId.set(item.id, item);
            for (const item of prev) if (!byId.has(item.id)) byId.set(item.id, item);
            return Array.from(byId.values());
          });
        }
        if (expDocs.length > 0) {
          setD1RecentExpired((prev) => {
            const byId = new Map<string, Client>();
            for (const item of expDocs) byId.set(item.id, item);
            for (const item of prev) if (!byId.has(item.id)) byId.set(item.id, item);
            return Array.from(byId.values());
          });
        }
      }
    } finally {
      if (!signal?.aborted) setLoadingD1SalesFeed(false);
    }
  };

  useEffect(() => {
    if (!isD1AdapterActive()) return;
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    void loadD1SalesFeeds(ctrl?.signal, activeBucket);
    void fetchSalesHubSummaryD1(
      activeRepUser
        ? { repId: activeRepUser.id, repName: activeRepUser.name }
        : undefined,
      ctrl?.signal
    ).then((summaryRes) => {
      if (!ctrl?.signal?.aborted && summaryRes) {
        setHubSummary(summaryRes);
        if (summaryRes.lastRedgitsSyncAt) {
          setLastRedgitsSyncAt((prev) => prev || summaryRes.lastRedgitsSyncAt);
        }
      }
    });
    return () => ctrl?.abort();
  }, [activeBucket, activeRepUser?.id, activeRepUser?.name]);

  const handleSyncLiveRedgits = async () => {
    if (syncingRedgits) return;
    if (!window.confirm('Sync the latest leads and expired members from RedGITS now? Existing CRM edits will not be overwritten.')) {
      return;
    }
    setSyncingRedgits(true);
    try {
      const res = await syncRedgitsLiveLeadsD1<Client>();
      const newLeads = Array.isArray(res.syncedLeads) ? res.syncedLeads.filter((d) => d?.id) : [];
      const newExp = Array.isArray(res.syncedExpired) ? res.syncedExpired.filter((d) => d?.id) : [];
      if (newLeads.length > 0) {
        setLiveRedgitsLeads((prev) => {
          const map = new Map<string, Client>();
          for (const item of newLeads) map.set(item.id, item);
          for (const item of prev) if (!map.has(item.id)) map.set(item.id, item);
          return Array.from(map.values());
        });
      }
      if (newExp.length > 0) {
        setLiveRedgitsExpired((prev) => {
          const map = new Map<string, Client>();
          for (const item of newExp) map.set(item.id, item);
          for (const item of prev) if (!map.has(item.id)) map.set(item.id, item);
          return Array.from(map.values());
        });
      }
      setLastRedgitsSyncAt(res.lastSyncAt || new Date().toISOString());
      await Promise.all([
        loadD1SalesFeeds(undefined, activeBucket),
        fetchSalesHubSummaryD1({
          ...(activeRepUser ? { repId: activeRepUser.id, repName: activeRepUser.name } : {}),
          bypassCache: true,
        }).then((s) => {
          if (s) setHubSummary(s);
        }),
      ]);
      const addedLeads = res.added?.leads ?? newLeads.length;
      const addedClients = res.added?.clients ?? 0;
      const updatedClients = res.updated?.clients ?? 0;
      const summary = `+${addedLeads} leads · +${addedClients} members · ${updatedClients} updated`;
      setLastRedgitsSyncSummary(summary);
      toast.success(
        `Live RedGITS synced: +${addedLeads} leads, +${addedClients} members, ${updatedClients} updated (${Math.round((res.durationMs || 0) / 1000)}s).`
      );
    } catch (err: any) {
      toast.error(err?.message || 'Live RedGITS sync failed.');
    } finally {
      setSyncingRedgits(false);
    }
  };

  // Smart Multi-Filter Segment Builder + Saved Views + Bulk Actions
  const [showSegmentFilters, setShowSegmentFilters] = useState(false);
  const [sourceFilter, setSourceFilter] = useState<string>('all');
  const [branchFilter, setBranchFilter] = useState<string>('all');
  const [scoreTierFilter, setScoreTierFilter] = useState<'all' | 'hot' | 'warm' | 'cold'>('all');
  const [untouchedFilter, setUntouchedFilter] = useState<'all' | '24h' | '3d' | '7d'>('all');
  const [notesFilter, setNotesFilter] = useState<'all' | 'no_notes' | 'has_notes'>('all');
  const [bulkReassignRepId, setBulkReassignRepId] = useState<string>('');
  const [bulkStageValue, setBulkStageValue] = useState<string>('');
  const [isBulkDeleteDialogOpen, setIsBulkDeleteDialogOpen] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);

  const savedViewsStorageKey = `inzan_sales_saved_views_${currentUser?.id || 'default'}`;
  const [savedViews, setSavedViews] = useState<SavedSegmentView[]>(() => {
    try {
      const raw = localStorage.getItem(savedViewsStorageKey);
      return raw ? (JSON.parse(raw) as SavedSegmentView[]) : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(savedViewsStorageKey, JSON.stringify(savedViews));
    } catch {
      // ignore storage errors
    }
  }, [savedViewsStorageKey, savedViews]);

  // Global Ctrl+K / Cmd+K shortcut for Frappe-style Sales Command Palette
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Real-time listeners for Sales Tasks, Pinned Notes, Message Templates, and Auto-Assignment Rules
  useEffect(() => {
    const unsubs: Array<() => void> = [];
    try {
      unsubs.push(
        onSnapshot(
          collection(db, 'salesTasks'),
          (snap) => {
            setSalesTasks(snap.docs.map((d) => ({ ...(d.data() as SalesTask), id: d.id })));
          },
          () => {}
        )
      );
      unsubs.push(
        onSnapshot(
          collection(db, 'salesNotes'),
          (snap) => {
            setSalesNotes(snap.docs.map((d) => ({ ...(d.data() as SalesPinnedNote), id: d.id })));
          },
          () => {}
        )
      );
      unsubs.push(
        onSnapshot(
          collection(db, 'salesMessageTemplates'),
          (snap) => {
            setCustomTemplates(
              snap.docs.map((d) => ({ ...(d.data() as SalesMessageTemplate), id: d.id }))
            );
          },
          () => {}
        )
      );
      unsubs.push(
        onSnapshot(
          collection(db, 'salesAssignmentRules'),
          (snap) => {
            setCustomRules(
              snap.docs.map((d) => ({ ...(d.data() as SalesAssignmentRule), id: d.id }))
            );
          },
          () => {}
        )
      );
      unsubs.push(
        onSnapshot(
          collection(db, 'salesCustomViews'),
          (snap) => {
            setSharedTeamViews(
              snap.docs.map((d) => ({ ...(d.data() as SharedSalesCustomView), id: d.id }))
            );
          },
          () => {}
        )
      );
    } catch {
      // ignore if offline
    }
    return () => {
      for (const unsub of unsubs) unsub();
    };
  }, []);

  const allTemplates = useMemo<SalesMessageTemplate[]>(() => {
    const byId = new Map<string, SalesMessageTemplate>();
    for (const t of DEFAULT_INZAN_MESSAGE_TEMPLATES) byId.set(t.id, t);
    for (const c of customTemplates) byId.set(c.id, c);
    return Array.from(byId.values());
  }, [customTemplates]);

  const allRules = useMemo<SalesAssignmentRule[]>(() => {
    const byId = new Map<string, SalesAssignmentRule>();
    for (const r of DEFAULT_INZAN_ASSIGNMENT_RULES) byId.set(r.id, r);
    for (const c of customRules) byId.set(c.id, c);
    return Array.from(byId.values());
  }, [customRules]);

  // Personal Commission Settings (persisted per user in localStorage)
  const commStorageKey = `inzan_sales_comm_prefs_${currentUser?.id || 'default'}`;
  const [monthlyTargetInput, setMonthlyTargetInput] = useState<number>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(commStorageKey) || '{}');
      return Number(saved.target) || 250000;
    } catch {
      return 250000;
    }
  });
  const [baseCommRateInput, setBaseCommRateInput] = useState<number>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(commStorageKey) || '{}');
      return Number(saved.rate) || 3;
    } catch {
      return 3;
    }
  });

  // Inline note/follow-up drafts + Voice dictation + expandable history
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});
  const [followUpDrafts, setFollowUpDrafts] = useState<Record<string, string>>({});
  const [busyLeadId, setBusyLeadId] = useState<string | null>(null);
  const [dictatingLeadId, setDictatingLeadId] = useState<string | null>(null);
  const recognitionRef = useRef<any>(null);
  const [expandedHistoryId, setExpandedHistoryId] = useState<string | null>(null);
  const [historyCache, setHistoryCache] = useState<
    Record<string, { comments: any[]; interactions: any[]; loading: boolean }>
  >({});

  const lastWorkedStorageKey = `inzan_sales_last_worked_${currentUser?.id || 'default'}`;
  const [lastWorked, setLastWorked] = useState<LastWorkedState | null>(() => {
    try {
      const raw = localStorage.getItem(lastWorkedStorageKey);
      return raw ? (JSON.parse(raw) as LastWorkedState) : null;
    } catch {
      return null;
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(
        commStorageKey,
        JSON.stringify({ target: monthlyTargetInput, rate: baseCommRateInput })
      );
    } catch {
      // ignore storage errors
    }
  }, [commStorageKey, monthlyTargetInput, baseCommRateInput]);

  const salesReps = useMemo(
    () => users.filter((u) => isAssignableSalesUser(u) && u.status !== 'nonworking'),
    [users]
  );

  const managerIdsOrNames = useMemo(() => {
    const set = new Set<string>();
    for (const u of users) {
      if (['manager', 'admin', 'super_admin', 'crm_admin'].includes(u.role)) {
        if (u.id) set.add(u.id);
        if (u.name) set.add(u.name.trim().toLowerCase());
      }
    }
    return set;
  }, [users]);

  const clientPool = allClients && allClients.length > 0 ? allClients : clients;

  const unifiedExpiredPool = useMemo(() => {
    const byId = new Map<string, Client>();
    for (const c of [...liveRedgitsExpired, ...d1RecentExpired, ...clientPool]) {
      if (c?.id && !c.isDeleted && !(c as any).mergedInto && isExpiredMemberForSales(c)) {
        if (!byId.has(c.id)) byId.set(c.id, c);
      }
    }
    return Array.from(byId.values()).sort((a, b) =>
      String(b.membershipExpiry || b.updatedAt || '').localeCompare(
        String(a.membershipExpiry || a.updatedAt || '')
      )
    );
  }, [liveRedgitsExpired, d1RecentExpired, clientPool]);

  const unifiedPipelinePool = useMemo(() => {
    const byId = new Map<string, Client>();
    for (const l of [...liveRedgitsLeads, ...d1FreshLeads, ...allLeads]) {
      if (l?.id && !l.isDeleted && !(l as any).mergedInto) {
        if (!byId.has(l.id)) byId.set(l.id, l);
      }
    }
    for (const exp of unifiedExpiredPool) {
      if (!byId.has(exp.id)) byId.set(exp.id, exp);
    }
    for (const c of clientPool) {
      if (c?.id && !c.isDeleted && !(c as any).mergedInto && isConvertedLead(c) && !byId.has(c.id)) {
        byId.set(c.id, c);
      }
    }
    const allItems = Array.from(byId.values());

    if (!activeRepUser) return allItems;
    const repId = activeRepUser.id;
    const repNameLower = String(activeRepUser.name || '').trim().toLowerCase();

    return allItems.filter((item) => {
      if (item.assignedTo === repId || item.salesRep === repId) return true;
      if (repNameLower) {
        if (String(item.salesName || '').trim().toLowerCase() === repNameLower) return true;
        if (String(item.salesRep || '').trim().toLowerCase() === repNameLower) return true;
        if (String(item.assignedTo || '').trim().toLowerCase() === repNameLower) return true;
      }
      return false;
    });
  }, [liveRedgitsLeads, d1FreshLeads, allLeads, unifiedExpiredPool, clientPool, activeRepUser]);

  const scopedRevenuePayments = useMemo(
    () => (canSeeFullGymRevenue ? payments : filterPaymentsToUser(payments, currentUser)),
    [canSeeFullGymRevenue, payments, currentUser]
  );

  const stats = useMemo(
    () =>
      computeSalesRepStats(
        unifiedPipelinePool,
        scopedRevenuePayments,
        activeRepUser,
        managerIdsOrNames
      ),
    [unifiedPipelinePool, scopedRevenuePayments, activeRepUser, managerIdsOrNames]
  );

  const personalRevenueStats = useMemo(
    () =>
      canSeeFullGymRevenue
        ? stats
        : computeSalesRepStats(
            unifiedPipelinePool,
            scopedRevenuePayments,
            currentUser,
            managerIdsOrNames
          ),
    [canSeeFullGymRevenue, stats, unifiedPipelinePool, scopedRevenuePayments, currentUser, managerIdsOrNames]
  );

  const radar = useMemo(
    () => computeSalesRadar(unifiedPipelinePool, clientPool, activeRepUser),
    [unifiedPipelinePool, clientPool, activeRepUser]
  );

  const leaderboard = useMemo(
    () => computeSalesLeaderboard(allLeads, clientPool, scopedRevenuePayments, users),
    [allLeads, clientPool, scopedRevenuePayments, users]
  );

  const commissionStats = useMemo(
    () =>
      computeCommissionEstimate(
        personalRevenueStats.revenueThisMonth,
        monthlyTargetInput,
        baseCommRateInput
      ),
    [personalRevenueStats.revenueThisMonth, monthlyTargetInput, baseCommRateInput]
  );

  const manualCompliance = useMemo(
    () =>
      computeSalesManualCompliance(
        unifiedPipelinePool,
        clientPool,
        activeRepUser,
        new Date(),
        salesPolicy
      ),
    [unifiedPipelinePool, clientPool, activeRepUser, salesPolicy]
  );

  const uniqueSources = useMemo(() => {
    const set = new Set<string>();
    for (const l of unifiedPipelinePool) {
      const s = String(l.source || l.comeFromType || '').trim();
      if (s) set.add(s);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [unifiedPipelinePool]);

  const uniqueBranches = useMemo(() => {
    const set = new Set<string>();
    for (const l of unifiedPipelinePool) {
      const b = String(l.branch || '').trim();
      if (b) set.add(b);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [unifiedPipelinePool]);

  const agendaSummary = useMemo(
    () => computeSalesAgenda(unifiedPipelinePool, clientPool, activeRepUser),
    [unifiedPipelinePool, clientPool, activeRepUser]
  );

  const avgDealLeForKanban = useMemo(() => {
    const valid = (scopedRevenuePayments || []).filter(
      (p) => p && !p.deleted_at && p.status !== 'refunded' && p.status !== 'failed'
    );
    if (valid.length === 0) return 6500;
    const sum = valid.reduce((acc, p) => acc + getEffectivePaymentCollected(p), 0);
    return Math.round(sum / valid.length) || 6500;
  }, [scopedRevenuePayments]);

  const activeSegmentFilterCount =
    (sourceFilter !== 'all' ? 1 : 0) +
    (branchFilter !== 'all' ? 1 : 0) +
    (scoreTierFilter !== 'all' ? 1 : 0) +
    (untouchedFilter !== 'all' ? 1 : 0) +
    (notesFilter !== 'all' ? 1 : 0) +
    (fromDateFilter || toDateFilter ? 1 : 0);

  const bucketedLeads = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const nowMs = Date.now();
    let baseList: Client[] = [];

    if (warning45dOnly) {
      baseList = unifiedPipelinePool.filter(
        (l) => evaluateLeadFollowUpExpiry(l, new Date(nowMs), salesPolicy).isWarningDue
      );
    } else if (winBackVaultOnly) {
      baseList = unifiedPipelinePool.filter((l) =>
        evaluateLeadFollowUpExpiry(l, new Date(nowMs), salesPolicy).isOwnershipExpired
      );
    } else if (sharkTankOnly) {
      baseList = unifiedPipelinePool.filter(
        (l) => evaluateSlaPulse(l, salesPolicy, new Date(nowMs)).claimState === 'shark_tank_pool'
      );
    } else if (radarMode === 'cold') {
      baseList = radar.hotGoingCold;
    } else if (radarMode === 'overdue') {
      baseList = radar.overdueFollowUps;
    } else {
      baseList = unifiedPipelinePool.filter((lead) => {
        const buckets = classifyLeadBuckets(
          lead,
          activeRepUser?.name || currentUser?.name || currentUser?.id,
          managerIdsOrNames
        );
        return buckets.includes(activeBucket);
      });
    }

    const filtered = baseList.filter((lead) => {
      if (
        hideCalledToday &&
        isCalledToday(lead) &&
        activeBucket !== 'converted' &&
        activeBucket !== 'out_of_selection'
      ) {
        return false;
      }
      if (sourceFilter !== 'all') {
        const src = String(lead.source || lead.comeFromType || '').trim().toLowerCase();
        if (src !== sourceFilter.toLowerCase()) return false;
      }
      if (branchFilter !== 'all') {
        if (String(lead.branch || '').trim() !== branchFilter) return false;
      }
      if (scoreTierFilter !== 'all') {
        if (scoreLeadCloseProbability(lead).tier !== scoreTierFilter) return false;
      }
      if (untouchedFilter !== 'all') {
        const hasAnyContact =
          isCalledToday(lead) ||
          Boolean(toValidDate(lead.lastContactDate || (lead as any).lastCalledAt)) ||
          (Array.isArray(lead.interactions) && lead.interactions.length > 0);
        if (hasAnyContact) return false;
        const createdMs = toValidDate(lead.createdAt)?.getTime();
        if (!createdMs) return false;
        const ageMs = nowMs - createdMs;
        const minMs =
          untouchedFilter === '24h'
            ? 86_400_000
            : untouchedFilter === '3d'
            ? 3 * 86_400_000
            : 7 * 86_400_000;
        if (ageMs < minMs) return false;
      }
      if (notesFilter !== 'all') {
        const hasNote = Boolean(getLatestLeadNote(lead));
        if (notesFilter === 'has_notes' && !hasNote) return false;
        if (notesFilter === 'no_notes' && hasNote) return false;
      }
      if (monthFilter || fromDateFilter || toDateFilter) {
        const regDay = cairoDayKey(lead.createdAt || (lead as any).created_at || (lead as any).joinDate);
        if (!regDay) return false;
        if (monthFilter && !regDay.startsWith(monthFilter)) return false;
        if (fromDateFilter && regDay < fromDateFilter) return false;
        if (toDateFilter && regDay > toDateFilter) return false;
      }
      if (q) {
        const hay = `${lead.name || ''} ${lead.phone || ''} ${lead.source || ''} ${lead.leadId || ''} ${lead.memberId || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    return filtered.sort((a, b) => {
      const aCalled = isCalledToday(a) ? 1 : 0;
      const bCalled = isCalledToday(b) ? 1 : 0;
      if (aCalled !== bCalled) return aCalled - bCalled;

      if (sortMode === 'hot') {
        const scoreDiff = scoreLeadCloseProbability(b).score - scoreLeadCloseProbability(a).score;
        if (scoreDiff !== 0) return scoreDiff;
      }

      const aTs =
        toValidDate(a.transferredAt || a.assignedAt || a.createdAt)?.getTime() || 0;
      const bTs =
        toValidDate(b.transferredAt || b.assignedAt || b.createdAt)?.getTime() || 0;
      return bTs - aTs;
    });
  }, [
    unifiedPipelinePool,
    radarMode,
    radar.hotGoingCold,
    radar.overdueFollowUps,
    activeBucket,
    hideCalledToday,
    sourceFilter,
    branchFilter,
    scoreTierFilter,
    untouchedFilter,
    notesFilter,
    monthFilter,
    fromDateFilter,
    toDateFilter,
    searchQuery,
    sortMode,
    activeRepUser,
    currentUser,
    managerIdsOrNames,
    winBackVaultOnly,
    sharkTankOnly,
    salesPolicy,
  ]);

  useEffect(() => {
    setVisibleLimit(30);
  }, [
    activeBucket,
    radarMode,
    repFilter,
    searchQuery,
    hideCalledToday,
    sourceFilter,
    branchFilter,
    scoreTierFilter,
    untouchedFilter,
    notesFilter,
    fromDateFilter,
    toDateFilter,
  ]);

  const effectiveBucketCounts = useMemo<Record<SalesBucketId, number>>(() => {
    const useServerCounts =
      Boolean(hubSummary?.bucketCounts) &&
      activeSegmentFilterCount === 0 &&
      !searchQuery.trim() &&
      !hideCalledToday;
    if (useServerCounts && hubSummary?.bucketCounts) {
      return hubSummary.bucketCounts;
    }
    return stats.bucketCounts;
  }, [hubSummary, stats.bucketCounts, activeSegmentFilterCount, searchQuery, hideCalledToday]);

  const effectiveCallsToday = useMemo(
    () => (hubSummary ? Math.max(stats.callsToday, hubSummary.callsToday) : stats.callsToday),
    [stats.callsToday, hubSummary]
  );

  const effectiveFollowUpsDue = useMemo(
    () => (hubSummary ? Math.max(stats.followUpsDueToday, hubSummary.followUpsDueToday) : stats.followUpsDueToday),
    [stats.followUpsDueToday, hubSummary]
  );

  const bucketChartData = useMemo(
    () =>
      SALES_BUCKET_META.map((m) => ({
        id: m.id,
        name: m.shortLabel,
        count: effectiveBucketCounts[m.id] || 0,
        color: BUCKET_COLORS[m.id],
      })),
    [effectiveBucketCounts]
  );

  const recordLastWorked = (lead: Client) => {
    const payload: LastWorkedState = {
      id: lead.id,
      name: lead.name || 'Lead',
      phone: lead.phone || '',
      at: new Date().toISOString(),
      bucket: activeBucket,
    };
    setLastWorked(payload);
    try {
      localStorage.setItem(lastWorkedStorageKey, JSON.stringify(payload));
    } catch {
      // ignore storage errors
    }
  };

  const ensureLeadHistoryLoaded = async (leadId: string) => {
    if (historyCache[leadId]) return;
    setHistoryCache((prev) => ({
      ...prev,
      [leadId]: { comments: [], interactions: [], loading: true },
    }));
    try {
      const details = await fetchClientDetails(leadId);
      setHistoryCache((prev) => ({
        ...prev,
        [leadId]: {
          comments: details.comments || [],
          interactions: details.interactions || [],
          loading: false,
        },
      }));
    } catch {
      setHistoryCache((prev) => ({
        ...prev,
        [leadId]: { comments: [], interactions: [], loading: false },
      }));
    }
  };

  const handleToggleHistory = async (leadId: string) => {
    if (expandedHistoryId === leadId) {
      setExpandedHistoryId(null);
      return;
    }
    setExpandedHistoryId(leadId);
    await ensureLeadHistoryLoaded(leadId);
  };

  const handleQuickOutcome = async (
    lead: Client,
    config: QuickOutcomeConfig,
    overrideNote?: string,
    overrideFollowUp?: string
  ) => {
    setBusyLeadId(lead.id);
    try {
      const now = new Date();
      const nowIso = now.toISOString();
      const draftNote = (overrideNote ?? noteDrafts[lead.id] ?? '').trim();
      const finalNote = draftNote || config.defaultNote;
      const pickedFollowUp = (overrideFollowUp ?? followUpDrafts[lead.id] ?? '').trim();

      let nextFollowUp = pickedFollowUp;
      if (!nextFollowUp && typeof config.followUpDays === 'number') {
        const dt = new Date(now.getTime() + config.followUpDays * 24 * 60 * 60 * 1000);
        nextFollowUp = dt.toISOString().slice(0, 10);
      }

      await addInteraction(lead.id, {
        type: 'Call',
        outcome: config.outcome,
        notes: finalNote,
        date: nowIso,
        ...(config.objectionsRaised ? { objectionsRaised: config.objectionsRaised } : {}),
      });

      if (draftNote) {
        await addComment(lead.id, draftNote);
      }

      const mergedObjs = config.objectionsRaised?.length
        ? Array.from(new Set([...(lead.objectionsRaised || []), ...config.objectionsRaised]))
        : undefined;

      await updateClient(lead.id, {
        stage: config.stage,
        ...(config.category ? { category: config.category } : {}),
        ...(config.interest ? { interest: config.interest } : {}),
        ...(mergedObjs ? { objectionsRaised: mergedObjs } : {}),
        ...(typeof config.outOfSelection === 'boolean'
          ? { outOfSelection: config.outOfSelection }
          : { outOfSelection: false }),
        ...(nextFollowUp ? { nextFollowUpDate: nextFollowUp, nextReminderDate: nextFollowUp } : {}),
        claimedBy: null,
        claimExpiresAt: null,
        lastCalledAt: nowIso,
        lastContactDate: nowIso,
        lastCallDate: nowIso,
        lastCallText: finalNote,
        lastCallBy: currentUser?.name || currentUser?.id || 'Sales Rep',
        lastNote: finalNote,
        lastCall: {
          text: finalNote,
          date: nowIso,
          author: currentUser?.name || 'Sales Rep',
          outcome: config.outcome,
          type: 'Call',
        },
      } as any);

      setNoteDrafts((prev) => {
        const next = { ...prev };
        delete next[lead.id];
        return next;
      });
      setFollowUpDrafts((prev) => {
        const next = { ...prev };
        delete next[lead.id];
        return next;
      });
      recordLastWorked(lead);
      toast.success(`Logged "${config.defaultNote}" for ${lead.name}`);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to log outcome.');
    } finally {
      setBusyLeadId(null);
    }
  };

  const handleLogWhatsAppTemplate = async (lead: Client, templateLabel: string) => {
    try {
      const nowIso = new Date().toISOString();
      await addInteraction(lead.id, {
        type: 'WhatsApp',
        outcome: 'Interested',
        notes: `Sent smart WhatsApp (${templateLabel})`,
        date: nowIso,
      });
      await updateClient(lead.id, {
        lastContactDate: nowIso,
        lastNote: `WhatsApp sent (${templateLabel})`,
      } as any);
      recordLastWorked(lead);
    } catch {
      // non-fatal
    }
  };

  const handleSendQuickWhatsApp = (lead: Client, templateId: SmartSalesTemplateId) => {
    const url = buildSmartSalesWhatsAppUrl(
      lead,
      templateId,
      waLang,
      currentUser?.name || 'INZAN Team'
    );
    if (!url) {
      onOpenWhatsApp(lead);
      return;
    }
    window.open(url, '_blank', 'noopener,noreferrer');
    void handleLogWhatsAppTemplate(lead, `${templateId} · ${waLang.toUpperCase()}`);
    toast.success(`Opened ${waLang.toUpperCase()} WhatsApp for ${lead.name}`);
  };

  const handleSaveStandaloneNote = async (lead: Client) => {
    const text = (noteDrafts[lead.id] || '').trim();
    const followDate = (followUpDrafts[lead.id] || '').trim();
    if (!text && !followDate) {
      toast.error('Type a note or pick a follow-up date first.');
      return;
    }
    setBusyLeadId(lead.id);
    try {
      const nowIso = new Date().toISOString();
      if (text) {
        await addComment(lead.id, text);
      }
      await updateClient(lead.id, {
        ...(text
          ? {
              lastNote: text,
              lastContactDate: nowIso,
              lastComment: { text, date: nowIso, author: currentUser?.name || 'Sales' },
            }
          : {}),
        ...(followDate ? { nextFollowUpDate: followDate, nextReminderDate: followDate } : {}),
      } as any);
      setNoteDrafts((prev) => {
        const next = { ...prev };
        delete next[lead.id];
        return next;
      });
      toast.success(`Saved note for ${lead.name}`);
    } catch (err: any) {
      toast.error(err?.message || 'Could not save note.');
    } finally {
      setBusyLeadId(null);
    }
  };

  const handleToggleVoiceDictation = (leadId: string) => {
    const SpeechRec =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRec) {
      toast.error('Voice dictation works in Chrome / Edge desktop & Android.');
      return;
    }

    if (dictatingLeadId === leadId && recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // ignore
      }
      setDictatingLeadId(null);
      return;
    }

    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // ignore
      }
    }

    try {
      const rec = new SpeechRec();
      rec.lang = waLang === 'ar' ? 'ar-EG' : 'en-US';
      rec.continuous = false;
      rec.interimResults = false;
      rec.onresult = (ev: any) => {
        const transcript = String(ev?.results?.[0]?.[0]?.transcript || '').trim();
        if (transcript) {
          setNoteDrafts((prev) => ({
            ...prev,
            [leadId]: prev[leadId] ? `${prev[leadId]} ${transcript}` : transcript,
          }));
        }
      };
      rec.onerror = () => setDictatingLeadId(null);
      rec.onend = () => setDictatingLeadId(null);
      recognitionRef.current = rec;
      setDictatingLeadId(leadId);
      rec.start();
    } catch {
      setDictatingLeadId(null);
      toast.error('Microphone access failed.');
    }
  };

  const handleKanbanStageMove = async (
    lead: Client,
    targetStage: KanbanTargetStage,
    options?: KanbanMoveNoteOptions
  ) => {
    const nowIso = new Date().toISOString();
    const fromStageLabel = options?.fromStageLabel || String(lead.stage || 'Pipeline');
    const toStageLabel = KANBAN_STAGE_LABELS[targetStage] || targetStage;
    const repName = currentUser?.name || currentUser?.email || 'Sales Rep';
    const builtLog = buildKanbanMoveLogText({
      fromStageLabel,
      toStageLabel,
      note: options?.note,
      noteSkipped: options?.noteSkipped,
    });
    const auditEntry = buildKanbanMoveAuditEntry({
      leadId: lead.id,
      leadName: lead.name,
      memberId: lead.memberId || null,
      fromStageLabel,
      toStageLabel,
      note: options?.note,
      noteSkipped: options?.noteSkipped,
      followUpDate: options?.followUpDate,
      performedBy: currentUser?.id || '',
      performedByName: repName,
      nowIso,
    });

    const recordAuditLog = async () => {
      try {
        await setDoc(doc(db, 'auditLogs', `kanban-move-${lead.id}-${Date.now()}`), auditEntry);
      } catch (auditErr) {
        console.warn('Could not write kanban_stage_move audit log:', auditErr);
      }
    };

    const appendHistoryCacheEntry = (outcome: string, type: 'Note' | 'Call') => {
      setHistoryCache((prev) => {
        const existing = prev[lead.id];
        if (!existing) return prev;
        return {
          ...prev,
          [lead.id]: {
            ...existing,
            comments: [
              {
                id: `local-c-${Date.now()}`,
                text: builtLog.text,
                author: repName,
                date: nowIso,
              },
              ...(existing.comments || []),
            ],
            interactions: [
              {
                id: `local-i-${Date.now()}`,
                type,
                outcome,
                notes: builtLog.text,
                author: repName,
                date: nowIso,
              },
              ...(existing.interactions || []),
            ],
          },
        };
      });
    };

    if (targetStage === 'New') {
      try {
        await addInteraction(lead.id, {
          type: 'Note',
          outcome: 'Reopened',
          notes: builtLog.text,
          date: nowIso,
        });
        await addComment(lead.id, builtLog.text);
        await updateClient(lead.id, {
          stage: 'New',
          status: 'Lead',
          outOfSelection: false,
          ...(options?.followUpDate
            ? { nextFollowUpDate: options.followUpDate, nextReminderDate: options.followUpDate }
            : {}),
          lastContactDate: nowIso,
          lastCallDate: nowIso,
          lastCallText: builtLog.text,
          lastCallBy: repName,
          lastNote: builtLog.text,
        } as any);
        appendHistoryCacheEntry('Reopened', 'Note');
        await recordAuditLog();
        toast.success(
          builtLog.noteSkipped
            ? `Moved ${lead.name || 'lead'} to Fresh / New (log recorded, note skipped)`
            : `Moved ${lead.name || 'lead'} to Fresh / New with note logged`
        );
      } catch (err: any) {
        toast.error(err?.message || 'Could not move lead to Fresh / New.');
        throw err;
      }
      return;
    }

    if (targetStage === 'Call Back') {
      await handleQuickOutcome(
        lead,
        {
          stage: 'Call Back',
          category: 'Call Back',
          outcome: 'Call Back',
          defaultNote: 'Scheduled Call Back (Kanban)',
          followUpDays: 1,
        },
        builtLog.text,
        options?.followUpDate
      );
      appendHistoryCacheEntry('Call Back', 'Call');
    } else if (targetStage === 'Follow Up') {
      await handleQuickOutcome(
        lead,
        {
          stage: 'Follow Up',
          outcome: 'Interested',
          defaultNote: 'Moved to Follow Up (Kanban)',
          followUpDays: 1,
        },
        builtLog.text,
        options?.followUpDate
      );
      appendHistoryCacheEntry('Interested', 'Call');
    } else if (targetStage === 'Trial') {
      await handleQuickOutcome(
        lead,
        {
          stage: 'Trial',
          outcome: 'Scheduled Trial',
          defaultNote: 'Moved to Trial / Walk-In (Kanban)',
          followUpDays: 1,
        },
        builtLog.text,
        options?.followUpDate
      );
      appendHistoryCacheEntry('Scheduled Trial', 'Call');
    } else if (targetStage === 'No Answer') {
      await handleQuickOutcome(
        lead,
        {
          stage: 'Contacted',
          category: 'No answer',
          outcome: 'Not Answered',
          defaultNote: 'No Answer (Kanban)',
        },
        builtLog.text,
        options?.followUpDate
      );
      appendHistoryCacheEntry('Not Answered', 'Call');
    } else {
      await handleQuickOutcome(
        lead,
        {
          stage: 'Lost',
          interest: 'Not Interested',
          outcome: 'Rejected',
          outOfSelection: true,
          defaultNote: 'Archived / DNC (Kanban)',
        },
        builtLog.text,
        options?.followUpDate
      );
      appendHistoryCacheEntry('Rejected', 'Call');
    }

    await recordAuditLog();
  };

  const handleRescheduleLead = async (lead: Client, addDays: number) => {
    const dt = new Date(Date.now() + addDays * 86_400_000);
    const isoDate = dt.toISOString().slice(0, 10);
    try {
      await updateClient(lead.id, {
        nextFollowUpDate: isoDate,
        nextReminderDate: isoDate,
        lastNote: `Rescheduled follow-up (+${addDays}d -> ${isoDate})`,
      } as any);
      await addComment(lead.id, `Rescheduled follow-up to ${isoDate}`);
      toast.success(`Rescheduled ${lead.name} to ${isoDate}`);
    } catch (err: any) {
      toast.error(err?.message || 'Could not reschedule follow-up.');
    }
  };

  const handleSaveSegmentView = () => {
    const name = window.prompt('Save current filter view as:');
    if (!name || !name.trim()) return;
    const trimmedName = name.trim().slice(0, 32);
    if (canSeeAllSalesNumbers && shareNewViewWithTeam) {
      const sharedId = `shared-sv-${Date.now()}`;
      const sharedDoc: SharedSalesCustomView = {
        id: sharedId,
        name: trimmedName,
        bucket: activeBucket,
        sourceFilter,
        branchFilter,
        scoreTierFilter,
        untouchedFilter,
        notesFilter,
        pinned: true,
        shared: true,
        createdBy: currentUser?.id || '',
        createdByName: currentUser?.name || 'Sales Manager',
        createdAt: new Date().toISOString(),
      };
      void setDoc(doc(db, 'salesCustomViews', sharedId), sharedDoc);
      toast.success(`Shared team view "${trimmedName}" published`);
      return;
    }
    const view: SavedSegmentView = {
      id: `sv-${Date.now()}`,
      name: trimmedName,
      bucket: activeBucket,
      sourceFilter,
      branchFilter,
      scoreTierFilter,
      untouchedFilter,
      notesFilter,
    };
    setSavedViews((prev) => [view, ...prev].slice(0, 10));
    toast.success(`Saved view "${view.name}"`);
  };

  const handleApplySavedView = (view: SavedSegmentView) => {
    setRadarMode('none');
    setActiveBucket(view.bucket);
    setSourceFilter(view.sourceFilter);
    setBranchFilter(view.branchFilter);
    setScoreTierFilter(view.scoreTierFilter);
    setUntouchedFilter(view.untouchedFilter);
    setNotesFilter(view.notesFilter);
    toast.info(`Loaded view "${view.name}"`);
  };

  const handleExportSegmentCsv = () => {
    const rows = [
      [
        'Name',
        'Phone',
        'Source',
        'Branch',
        'Stage',
        'Close Score %',
        'Assigned Rep',
        'Latest Note',
        'Next Follow-Up',
      ],
      ...bucketedLeads.map((l) => [
        l.name || '',
        l.phone || '',
        l.source || l.comeFromType || '',
        l.branch || '',
        l.stage || '',
        `${scoreLeadCloseProbability(l).score}%`,
        l.salesName || l.salesRep || l.assignedTo || '',
        getLatestLeadNote(l)?.text || '',
        String((l as any).nextFollowUpDate || l.nextReminderDate || ''),
      ]),
    ];
    const csv = rows
      .map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(','))
      .join('\n');
    downloadFile(
      new Blob([csv], { type: 'text/csv;charset=utf-8' }),
      `INZAN_Sales_Segment_${activeBucket}_${new Date().toISOString().slice(0, 10)}.csv`
    );
  };

  const handleBulkOutOfSelection = async () => {
    const targets = bucketedLeads
      .filter((l) => (!isConvertedLead(l) || isExpiredMemberForSales(l)) && !isOutOfSelectionLead(l))
      .slice(0, 50);
    if (targets.length === 0) {
      toast.info('No open leads in this filtered segment to disqualify.');
      return;
    }
    const ok = window.confirm(
      `Move ${targets.length} open lead(s) in this filtered segment to "Archived / DNC"?`
    );
    if (!ok) return;

    setBulkBusy(true);
    let updated = 0;
    try {
      const nowIso = new Date().toISOString();
      for (const lead of targets) {
        await updateClient(lead.id, {
          stage: 'Lost',
          interest: 'Not Interested',
          outOfSelection: true,
          lastNote: 'Bulk marked Archived / DNC',
          lastContactDate: nowIso,
        } as any);
        updated += 1;
      }
      toast.success(`Moved ${updated} lead(s) to Archived / DNC.`);
    } catch (err: any) {
      toast.error(err?.message || `Partially updated ${updated} leads before error.`);
    } finally {
      setBulkBusy(false);
    }
  };

  const handleBulkReassign = async () => {
    if (!bulkReassignRepId) {
      toast.error('Pick a sales rep first to reassign.');
      return;
    }
    const targetRep = salesReps.find((r) => r.id === bulkReassignRepId);
    if (!targetRep) return;

    const targets = bucketedLeads.filter((l) => !isConvertedLead(l) || isExpiredMemberForSales(l)).slice(0, 50);
    if (targets.length === 0) {
      toast.info('No open leads in this filtered segment to reassign.');
      return;
    }
    const ok = window.confirm(
      `Reassign ${targets.length} open lead(s) in this segment to ${targetRep.name || targetRep.email}?`
    );
    if (!ok) return;

    setBulkBusy(true);
    let updated = 0;
    try {
      const nowIso = new Date().toISOString();
      for (const lead of targets) {
        await updateClient(lead.id, {
          assignedTo: targetRep.id,
          salesRep: targetRep.id,
          salesName: targetRep.name || targetRep.email,
          assignedAt: nowIso,
          assignedBy: currentUser?.name || 'Manager',
        } as any);
        updated += 1;
      }
      toast.success(`Reassigned ${updated} lead(s) to ${targetRep.name || targetRep.email}.`);
    } catch (err: any) {
      toast.error(err?.message || `Reassigned ${updated} leads before error.`);
    } finally {
      setBulkBusy(false);
    }
  };

  const handleCreateSalesTask = async (input: {
    title: string;
    lead: Client;
    priority: SalesTaskPriority;
    dueAt: string;
    notes?: string;
  }) => {
    const taskId = `task-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const nowIso = new Date().toISOString();
    const taskDoc: SalesTask = {
      id: taskId,
      title: input.title,
      leadId: input.lead.id,
      leadName: input.lead.name || 'Lead',
      leadPhone: input.lead.phone || '',
      assigneeId: input.lead.assignedTo || currentUser?.id || '',
      assigneeName:
        input.lead.salesName ||
        input.lead.salesRep ||
        currentUser?.name ||
        'Sales Team',
      priority: input.priority,
      status: 'todo',
      dueAt: input.dueAt,
      ...(input.notes ? { notes: input.notes } : {}),
      createdBy: currentUser?.id || '',
      createdAt: nowIso,
    };
    await setDoc(doc(db, 'salesTasks', taskId), taskDoc);
  };

  const handleToggleTaskDone = async (task: SalesTask) => {
    const nextStatus = task.status === 'done' ? 'todo' : 'done';
    await setDoc(
      doc(db, 'salesTasks', task.id),
      {
        ...task,
        status: nextStatus,
        completedAt: nextStatus === 'done' ? new Date().toISOString() : '',
      },
      { merge: true }
    );
  };

  const handleDeleteSalesTask = async (taskId: string) => {
    await deleteDoc(doc(db, 'salesTasks', taskId));
  };

  const handleSavePinnedNote = async (input: {
    lead: Client;
    content: string;
    isPinned: boolean;
  }) => {
    const noteId = `note-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const nowIso = new Date().toISOString();
    const noteDoc: SalesPinnedNote = {
      id: noteId,
      leadId: input.lead.id,
      leadName: input.lead.name || 'Lead',
      content: input.content,
      isPinned: input.isPinned,
      authorId: currentUser?.id || '',
      authorName: currentUser?.name || 'Sales Team',
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    await setDoc(doc(db, 'salesNotes', noteId), noteDoc);
  };

  const handleTogglePinNote = async (note: SalesPinnedNote) => {
    await setDoc(
      doc(db, 'salesNotes', note.id),
      { ...note, isPinned: !note.isPinned, updatedAt: new Date().toISOString() },
      { merge: true }
    );
  };

  const handleSaveMessageTemplate = async (tpl: SalesMessageTemplate) => {
    await setDoc(doc(db, 'salesMessageTemplates', tpl.id), tpl);
  };

  const handleDeleteMessageTemplate = async (id: string) => {
    await deleteDoc(doc(db, 'salesMessageTemplates', id));
  };

  const handleSaveAssignmentRule = async (rule: SalesAssignmentRule) => {
    await setDoc(doc(db, 'salesAssignmentRules', rule.id), rule);
  };

  const handleDeleteAssignmentRule = async (id: string) => {
    await deleteDoc(doc(db, 'salesAssignmentRules', id));
  };

  const toggleSelectLead = (leadId: string) => {
    setSelectedLeadIds((prev) =>
      prev.includes(leadId) ? prev.filter((id) => id !== leadId) : [...prev, leadId]
    );
  };

  const selectedLeadsList = useMemo(
    () => unifiedPipelinePool.filter((l) => selectedLeadIds.includes(l.id)),
    [unifiedPipelinePool, selectedLeadIds]
  );

  const handleApplyPinnedPreset = (preset: PinnedSalesViewPreset) => {
    setWorkspaceTab('queue');
    setRadarMode('none');
    setActiveBucket(preset.bucket);
    setSourceFilter(preset.sourceFilter);
    setBranchFilter(preset.branchFilter);
    setScoreTierFilter(preset.scoreTierFilter);
    setUntouchedFilter(preset.untouchedFilter);
    setNotesFilter(preset.notesFilter);
    toast.success(`Applied view: ${preset.name}`);
  };

  const handleLaunchSelectedDialer = () => {
    if (selectedLeadsList.length === 0) return;
    setDialerCustomQueue(selectedLeadsList);
    setDialerInitialSource('current');
    setDialerOpen(true);
  };

  const handleBulkCreateFollowUpTasks = async () => {
    if (selectedLeadsList.length === 0) return;
    setBulkBusy(true);
    try {
      const dueIso = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
      for (const lead of selectedLeadsList.slice(0, 50)) {
        await handleCreateSalesTask({
          title: `Follow up with ${lead.name || 'Prospect'}`,
          lead,
          priority: 'high',
          dueAt: dueIso,
        });
      }
      toast.success(`Created ${Math.min(selectedLeadsList.length, 50)} follow-up task(s)`);
      setSelectedLeadIds([]);
    } catch {
      toast.error('Failed creating tasks');
    } finally {
      setBulkBusy(false);
    }
  };

  const jumpToNextUncalled = () => {
    const firstUncalled = bucketedLeads.find((l) => !isCalledToday(l));
    if (!firstUncalled) {
      toast.info('All leads in this slot have already been called today.');
      return;
    }
    const el = document.getElementById(`sales-lead-card-${firstUncalled.id}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    void handleToggleHistory(firstUncalled.id);
  };

  const callsPct = Math.min(100, Math.round((effectiveCallsToday / stats.dailyCallTarget) * 100));

  const dialerQueues = useMemo<Record<DialerQueueSource, Client[]>>(() => {
    const repActor = activeRepUser?.name || currentUser?.name || currentUser?.id;
    const current = bucketedLeads.filter((l) => !isConvertedLead(l) || isExpiredMemberForSales(l));
    const fresh: Client[] = [];
    const followUps: Client[] = [];
    const allActiveLeads: Client[] = [];

    for (const item of unifiedPipelinePool) {
      if (!item || item.isDeleted || isOutOfSelectionLead(item)) continue;
      if (isExpiredMemberForSales(item)) continue;
      if (isConvertedLead(item)) continue;
      allActiveLeads.push(item);
      const b = classifyLeadBuckets(item, repActor, managerIdsOrNames);
      if (b.includes('fresh')) fresh.push(item);
      if (b.includes('following') || b.includes('no_answer')) followUps.push(item);
    }

    // Expired members: rep-scoped expired first, then general club expired so reps always have win-back targets
    const repExpired = unifiedPipelinePool.filter((l) => isExpiredMemberForSales(l));
    const expMap = new Map<string, Client>();
    for (const item of repExpired) expMap.set(item.id, item);
    for (const item of unifiedExpiredPool) if (!expMap.has(item.id)) expMap.set(item.id, item);
    const expired = Array.from(expMap.values());

    const expiring = radar.renewalsDue14d;

    // Mixed Blitz: interleaves Fresh Leads (or All Leads) + Recently Expired Members 1:1
    const leadSource = fresh.length > 0 ? fresh : allActiveLeads;
    const mixedBlitz: Client[] = [];
    const seen = new Set<string>();
    const maxLen = Math.max(leadSource.length, expired.length);
    for (let i = 0; i < maxLen && mixedBlitz.length < 160; i++) {
      const l = leadSource[i];
      if (l?.id && !seen.has(l.id)) {
        seen.add(l.id);
        mixedBlitz.push(l);
      }
      const e = expired[i];
      if (e?.id && !seen.has(e.id)) {
        seen.add(e.id);
        mixedBlitz.push(e);
      }
    }

    return {
      current,
      fresh,
      all_leads: allActiveLeads,
      follow_ups: followUps,
      expired,
      expiring,
      mixed_blitz: mixedBlitz,
    };
  }, [
    bucketedLeads,
    unifiedPipelinePool,
    unifiedExpiredPool,
    radar.renewalsDue14d,
    activeRepUser?.name,
    currentUser?.name,
    currentUser?.id,
    managerIdsOrNames,
  ]);

  const totalAnyDialerQueue =
    dialerQueues.current.length +
    dialerQueues.all_leads.length +
    dialerQueues.expired.length +
    dialerQueues.expiring.length;

  return (
    <div className="space-y-4 pb-24 md:pb-0">
      {/* Power Dialer Zen Cockpit */}
      <PowerDialerModal
        open={dialerOpen}
        onOpenChange={(o) => {
          setDialerOpen(o);
          if (!o) setDialerCustomQueue(null);
        }}
        queue={dialerCustomQueue ?? dialerQueues.current}
        queues={dialerQueues}
        initialSource={dialerInitialSource}
        onSyncLiveRedgits={isD1AdapterActive() ? handleSyncLiveRedgits : undefined}
        syncingRedgits={syncingRedgits}
        repName={currentUser?.name || 'INZAN Team'}
        onLogOutcome={handleQuickOutcome}
        onLogWhatsApp={handleLogWhatsAppTemplate}
        onConvertLead={onConvertLead}
      />

      <FrappeLeadWorkspaceDrawer
        lead={
          workspaceLead
            ? unifiedPipelinePool.find((l) => l.id === workspaceLead.id) || workspaceLead
            : null
        }
        open={Boolean(workspaceLead)}
        onOpenChange={(o) => {
          if (!o) setWorkspaceLead(null);
        }}
        currentUser={currentUser}
        users={users}
        canSeeAllSalesNumbers={canSeeAllSalesNumbers}
        canAssignLeads={canAssignLeads}
        payments={payments}
        attendances={attendances || []}
        tasks={salesTasks}
        notes={salesNotes}
        templates={allTemplates}
        onUpdateClient={updateClient}
        onAddInteraction={addInteraction}
        onAddComment={addComment}
        onCreateTask={handleCreateSalesTask}
        onToggleTaskDone={handleToggleTaskDone}
        onSaveNote={handleSavePinnedNote}
        onTogglePinNote={handleTogglePinNote}
        onOpenDiagnose={(l) => setCopilotLead(l)}
        onOpenTour={(l) => setTourLead(l)}
        onConvertLead={onConvertLead}
        onOpenMemberProfile={onOpenMemberProfile}
        onFetchClientDetails={fetchClientDetails}
        onNextLead={
          workspaceLead && bucketedLeads.length > 1
            ? () => {
                const idx = bucketedLeads.findIndex((l) => l.id === workspaceLead.id);
                const next = bucketedLeads[(idx + 1) % bucketedLeads.length];
                if (next) setWorkspaceLead(next);
              }
            : undefined
        }
        nextLeadName={
          workspaceLead && bucketedLeads.length > 1
            ? bucketedLeads[
                (bucketedLeads.findIndex((l) => l.id === workspaceLead.id) + 1) %
                  bucketedLeads.length
              ]?.name
            : undefined
        }
      />

      <SalesCommandPalette
        open={commandPaletteOpen}
        onOpenChange={setCommandPaletteOpen}
        clients={unifiedPipelinePool}
        tabs={[
          { id: 'queue', label: 'Call Queue' },
          { id: 'calls', label: 'Call Logs' },
          { id: 'tasks', label: 'Action Tasks & Notes' },
          { id: 'templates', label: 'Templates & Auto-Assign' },
          { id: 'kanban', label: 'Kanban Board' },
          { id: 'cockpit', label: 'Daily Summary & Policy' },
          { id: 'agenda', label: 'Follow-Up Agenda' },
          { id: 'analytics', label: 'Deep Analytics & ROI' },
          { id: 'members', label: 'My Members & Renewals' },
          { id: 'corporate', label: 'Corporate B2B' },
          { id: 'rates', label: 'Packages & Rates' },
          { id: 'quotes', label: 'Quotes' },
          { id: 'blacklist', label: 'Blacklist' },
        ]}
        pinnedViews={DEFAULT_PINNED_SALES_VIEWS}
        canRevealPhone={(l) =>
          canSeeAllSalesNumbers || !l.assignedTo || l.assignedTo === currentUser?.id
        }
        onSelectLead={(l) => setWorkspaceLead(l)}
        onJumpToTab={(tabId) => selectWorkspaceTab(tabId as WorkspaceTab)}
        onApplyPinnedView={handleApplyPinnedPreset}
        onLaunchPowerDialer={() => setDialerOpen(true)}
      />

      {/* Diagnose-First Copilot Drawer & Tablet 3-Act Facility Tour Modal */}
      <DiagnoseFirstDrawer
        lead={copilotLead}
        open={Boolean(copilotLead)}
        onOpenChange={(o) => {
          if (!o) setCopilotLead(null);
        }}
        packages={packages}
        policy={salesPolicy}
        currentUser={currentUser}
        updateClient={updateClient}
        addInteraction={addInteraction}
        addComment={addComment}
        onLaunchTourMode={(l) => setTourLead(l)}
      />

      <FacilityTourModeModal
        lead={tourLead}
        open={Boolean(tourLead)}
        onOpenChange={(o) => {
          if (!o) setTourLead(null);
        }}
        packages={packages}
        policy={salesPolicy}
        currentUser={currentUser}
        updateClient={updateClient}
        onConvertLead={onConvertLead}
      />

      {previewRole === 'rep' && (
        <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-200 flex flex-wrap items-center justify-between gap-2">
          <span>
            Previewing as Sales Rep (<strong>{effectiveRepUser?.name || currentUser?.name || 'You'}</strong>): strict isolation is active, so counts only show leads assigned to this rep.
          </span>
          <label className="inline-flex items-center gap-1.5 shrink-0">
            <span className="text-[11px] font-semibold text-amber-300">Preview rep:</span>
            <select
              value={previewRepId}
              onChange={(e) => setPreviewRepId(e.target.value)}
              className="h-7 rounded-lg border border-amber-500/40 bg-background/90 px-2 text-[11px] font-semibold text-foreground outline-none"
            >
              <option value="">My Account ({currentUser?.name || 'Owner'})</option>
              {users.filter(isAssignableSalesUser).map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name || u.email || u.id}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}

      {/* Top 4 Blocky Brandbook KPI Cards (Member Profile Gold Standard) */}
      <div data-tour="sales-kpis" className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-2xl border border-border/80 bg-card p-4 sm:p-5 flex flex-col justify-between gap-2 min-h-[112px]">
          <div className="flex items-center justify-between gap-2">
            <span className="inzan-eyebrow text-muted-foreground">[ CALLS TODAY ]</span>
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-500 shrink-0" />
          </div>
          <div className="inzan-kpi-value text-foreground tabular-nums">
            {loadingD1SalesFeed ? (
              <span className="inline-block h-7 w-16 rounded bg-muted animate-pulse align-middle" />
            ) : (
              <>
                {effectiveCallsToday}{' '}
                <span className="text-sm font-sans font-bold text-muted-foreground">
                  / {stats.dailyCallTarget}
                </span>
              </>
            )}
          </div>
          <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
            <div className="h-full bg-foreground transition-all" style={{ width: `${callsPct}%` }} />
          </div>
        </div>

        <div className="rounded-2xl border border-border/80 bg-card p-4 sm:p-5 flex flex-col justify-between gap-2 min-h-[112px]">
          <div className="flex items-center justify-between gap-2">
            <span className="inzan-eyebrow text-muted-foreground">[ FOLLOW-UPS DUE ]</span>
            <span className={`h-2.5 w-2.5 rounded-full shrink-0 ${effectiveFollowUpsDue > 0 ? 'bg-amber-500' : 'bg-muted-foreground/40'}`} />
          </div>
          <div className="inzan-kpi-value text-foreground tabular-nums">
            {loadingD1SalesFeed ? (
              <span className="inline-block h-7 w-12 rounded bg-muted animate-pulse align-middle" />
            ) : (
              effectiveFollowUpsDue
            )}
          </div>
          <p className="text-xs text-muted-foreground">Due today or overdue</p>
        </div>

        <div className="rounded-2xl border border-border/80 bg-card p-4 sm:p-5 flex flex-col justify-between gap-2 min-h-[112px]">
          <div className="flex items-center justify-between gap-2">
            <span className="inzan-eyebrow text-muted-foreground">[ NEW LEADS ]</span>
            <Users className="h-4 w-4 text-muted-foreground shrink-0" />
          </div>
          <div className="inzan-kpi-value text-foreground tabular-nums">
            {loadingD1SalesFeed ? (
              <span className="inline-block h-7 w-14 rounded bg-muted animate-pulse align-middle" />
            ) : (
              effectiveBucketCounts.fresh.toLocaleString()
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            {effectiveBucketCounts.out_of_selection.toLocaleString()} archived
          </p>
        </div>

        <div className="rounded-2xl border border-border/80 bg-card p-4 sm:p-5 flex flex-col justify-between gap-2 min-h-[112px]">
          <div className="flex items-center justify-between gap-2">
            <span className="inzan-eyebrow text-muted-foreground">[ JOINED · COMMISSION ]</span>
            <Trophy className="h-4 w-4 text-muted-foreground shrink-0" />
          </div>
          <div className="inzan-kpi-value text-foreground tabular-nums">
            {loadingD1SalesFeed ? (
              <span className="inline-block h-7 w-20 rounded bg-muted animate-pulse align-middle" />
            ) : (
              <>
                {stats.conversionsThisMonth}{' '}
                <span className="text-sm font-sans font-bold text-muted-foreground">
                  ({stats.conversionRatePct}%)
                </span>
              </>
            )}
          </div>
          <p className="text-xs text-muted-foreground truncate">
            Est. {commissionStats.projectedPayoutLe.toLocaleString()} LE ({commissionStats.effectiveRatePct}% ex-VAT)
          </p>
        </div>
      </div>

      {/* Workspace Mode Switcher (Hidden when controlled by left sidebar; Frappe-clean 5 tabs + More for Owners/GMs) */}
      <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-2">
        {sidebarControlled ? (
          (() => {
            const subGroup = getSalesSubViewGroupForSection(workspaceTab as SalesHubSection);
            if (subGroup) {
              return (
                <div className="flex items-center gap-1 rounded-xl border border-border bg-muted/50 p-1 overflow-x-auto max-w-full">
                  {subGroup.tabs.map((tab) => {
                    const active = workspaceTab === tab.section;
                    const taskCount =
                      tab.section === 'tasks'
                        ? salesTasks.filter((t) => t.status !== 'done' && (canSeeAllSalesNumbers || t.assigneeId === effectiveRepId)).length
                        : null;
                    return (
                      <button
                        key={tab.section}
                        type="button"
                        onClick={() => {
                          selectWorkspaceTab(tab.section as WorkspaceTab);
                          setMoreToolsOpen(false);
                        }}
                        className={`px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                          active
                            ? 'bg-primary text-primary-foreground shadow-xs'
                            : 'text-muted-foreground hover:text-foreground'
                        }`}
                      >
                        {tab.label}
                        {tab.section === 'queue' ? ` (${bucketedLeads.length})` : ''}
                        {taskCount !== null ? ` (${taskCount})` : ''}
                      </button>
                    );
                  })}
                </div>
              );
            }
            return (
              <div className="flex items-center gap-2 text-xs font-bold text-foreground">
                <span className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-muted/40 px-2.5 py-1.5">
                  {workspaceTab === 'kanban' && <><Columns3 className="h-3.5 w-3.5" /> Leads Board</>}
                  {workspaceTab === 'members' && <><Users className="h-3.5 w-3.5" /> Members &amp; Renewals</>}
                  {workspaceTab === 'corporate' && <><Building2 className="h-3.5 w-3.5" /> Corporate B2B</>}
                  {workspaceTab === 'templates' && <><MessageSquarePlus className="h-3.5 w-3.5" /> Templates &amp; Rules</>}
                  {workspaceTab === 'blacklist' && <><Ban className="h-3.5 w-3.5 text-rose-500" /> Blacklist</>}
                </span>
              </div>
            );
          })()
        ) : (
        <div className="relative flex flex-wrap items-center rounded-2xl border border-border/80 bg-muted/40 p-1.5 gap-1 max-w-full [&>button]:shrink-0 [&>button]:whitespace-nowrap">
          <button
            type="button"
            onClick={() => { selectWorkspaceTab('queue'); setMoreToolsOpen(false); }}
            className={`h-11 px-4 rounded-xl text-sm font-bold flex items-center gap-2 cursor-pointer transition-colors ${
              workspaceTab === 'queue'
                ? 'bg-foreground text-background shadow-xs'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            <Phone className="h-4 w-4" />
            Call Queue ({bucketedLeads.length})
          </button>
          <button
            type="button"
            onClick={() => { selectWorkspaceTab('calls'); setCallsSubView('center'); setMoreToolsOpen(false); }}
            className={`h-11 px-4 rounded-xl text-sm font-bold flex items-center gap-2 cursor-pointer transition-colors ${
              workspaceTab === 'calls'
                ? 'bg-foreground text-background shadow-xs'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            <Phone className="h-4 w-4" />
            Call Center
          </button>
          <button
            type="button"
            onClick={() => { selectWorkspaceTab('kanban'); setMoreToolsOpen(false); }}
            className={`h-11 px-4 rounded-xl text-sm font-bold flex items-center gap-2 cursor-pointer transition-colors ${
              workspaceTab === 'kanban'
                ? 'bg-foreground text-background shadow-xs'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            <Columns3 className="h-4 w-4" />
            Leads Board
          </button>
          <button
            type="button"
            onClick={() => { selectWorkspaceTab('tasks'); setMoreToolsOpen(false); }}
            className={`h-11 px-4 rounded-xl text-sm font-bold flex items-center gap-2 cursor-pointer transition-colors ${
              workspaceTab === 'tasks'
                ? 'bg-foreground text-background shadow-xs'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            <CalendarCheck2 className="h-4 w-4" />
            Tasks ({salesTasks.filter((t) => t.status !== 'done' && (canSeeAllSalesNumbers || t.assigneeId === effectiveRepId)).length})
          </button>
          <button
            type="button"
            onClick={() => { selectWorkspaceTab('rates'); setMoreToolsOpen(false); }}
            className={`h-11 px-4 rounded-xl text-sm font-bold flex items-center gap-2 cursor-pointer transition-colors ${
              workspaceTab === 'rates'
                ? 'bg-foreground text-background shadow-xs'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            <Tag className="h-4 w-4" />
            Prices &amp; Quotes
          </button>
          <DropdownMenu open={moreToolsOpen} onOpenChange={setMoreToolsOpen}>
            <DropdownMenuTrigger
              render={
                <button
                  type="button"
                  className={`h-11 px-4 rounded-xl text-sm font-bold flex items-center gap-1.5 cursor-pointer transition-colors ${
                    !['queue', 'calls', 'kanban', 'tasks', 'rates'].includes(workspaceTab)
                      ? 'bg-foreground text-background shadow-xs'
                      : moreToolsOpen
                      ? 'bg-muted text-foreground'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                />
              }
            >
              <MoreHorizontal className="h-4 w-4" />
              <span>More</span>
              <ChevronDown className={`h-3.5 w-3.5 transition-transform ${moreToolsOpen ? 'rotate-180' : ''}`} />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-64 p-1.5 rounded-2xl z-50">
              {(
                [
                  { id: 'agenda', label: `Follow-Up Agenda${agendaSummary.overdue.length + agendaSummary.today.length > 0 ? ` (${agendaSummary.overdue.length + agendaSummary.today.length})` : ''}`, icon: CalendarClock },
                  { id: 'members', label: 'My Members & Renewals', icon: Users },
                  { id: 'cockpit', label: 'Daily Summary & Policy', icon: Activity },
                  { id: 'rates', label: 'Packages & Rates', icon: Tag },
                  { id: 'quotes', label: 'Quotes', icon: FileText },
                  { id: 'corporate', label: 'Corporate B2B', icon: Building2 },
                  { id: 'arena', label: canSeeAllSalesNumbers ? 'Team Arena & Commission' : 'My Performance & Commission', icon: Trophy },
                  { id: 'scripts', label: 'Objection Playbook (AR/EN)', icon: ShieldQuestion },
                  { id: 'templates', label: 'Templates & Auto-Assign', icon: MessageSquarePlus },
                  { id: 'blacklist', label: 'Blacklist', icon: Ban },
                ] as const
              ).map((opt) => {
                const Icon = opt.icon;
                const isSelected = workspaceTab === opt.id;
                return (
                  <DropdownMenuItem
                    key={opt.id}
                    onClick={() => {
                      selectWorkspaceTab(opt.id as WorkspaceTab);
                      setMoreToolsOpen(false);
                    }}
                    className={`flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-bold cursor-pointer ${
                      isSelected ? 'bg-foreground text-background focus:bg-foreground focus:text-background' : ''
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span className="truncate">{opt.label}</span>
                  </DropdownMenuItem>
                );
              })}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          {loadingHistoricalPayments || loadingExpired ? (
            <Badge variant="outline" className="h-9 px-2.5 text-[11px] border-amber-500/40 text-amber-400 gap-1.5">
              <Loader2 className="h-3 w-3 animate-spin" />
              Syncing...
            </Badge>
          ) : (
            historicalPaymentsLoaded &&
            expiredLoaded && (
              <Badge variant="outline" className="h-9 px-2.5 text-[11px] border-emerald-500/40 text-emerald-400 gap-1 hidden xl:inline-flex">
                <CheckCircle2 className="h-3 w-3" />
                Ready
              </Badge>
            )
          )}
          {(() => {
            const alertGroups =
              (manualCompliance.slaBreachedLeads.length > 0 ? 1 : 0) +
              (manualCompliance.warning45dLeads.length > 0 ? 1 : 0) +
              (radar.hotGoingCold.length > 0 ? 1 : 0) +
              (radar.overdueFollowUps.length > 0 ? 1 : 0) +
              (radar.renewalsDue14d.length > 0 ? 1 : 0);
            return (
              <Button
                type="button"
                size="sm"
                data-tour="alerts-tools-btn"
                variant={showAlertsAndTools ? 'secondary' : 'outline'}
                onClick={() => setShowAlertsAndTools((v) => !v)}
                className="h-10 px-3.5 text-xs font-bold gap-1.5"
                aria-expanded={showAlertsAndTools}
              >
                <AlertTriangle className={`h-3.5 w-3.5 ${alertGroups > 0 ? 'text-amber-400' : 'text-muted-foreground'}`} />
                <span>Alerts &amp; Tools</span>
                {alertGroups > 0 && (
                  <Badge className="bg-amber-500/20 text-amber-300 border-amber-500/40 text-[10px] px-1.5 py-0">
                    {alertGroups}
                  </Badge>
                )}
                <ChevronDown className={`h-3.5 w-3.5 transition-transform ${showAlertsAndTools ? 'rotate-180' : ''}`} />
              </Button>
            );
          })()}
          <Button
            type="button"
            size="sm"
            data-tour="start-calling-btn"
            onClick={() => {
              setDialerInitialSource(
                activeBucket === 'expired_members'
                  ? 'expired'
                  : dialerQueues.current.length > 0
                  ? 'current'
                  : dialerQueues.expired.length > 0
                  ? 'expired'
                  : 'mixed_blitz'
              );
              setDialerOpen(true);
            }}
            disabled={totalAnyDialerQueue === 0}
            className="h-11 px-5 rounded-2xl bg-foreground text-background hover:opacity-90 font-extrabold text-sm gap-2 shadow-xs"
          >
            <Zap className="h-4 w-4" />
            Start Calling ({dialerQueues.current.length > 0 ? dialerQueues.current.length : dialerQueues.expired.length})
          </Button>
        </div>
      </div>

      {/* Active Special Filter Indicator (always visible if set so queue never looks mysteriously empty) */}
      {(sharkTankOnly || warning45dOnly || winBackVaultOnly || radarMode !== 'none') && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2 text-xs">
          <div className="flex flex-wrap items-center gap-1.5 text-amber-200 font-semibold">
            <span>Showing filtered list:</span>
            {sharkTankOnly && <Badge className="bg-rose-500/20 text-rose-300 border-rose-500/40 text-[10px]">Waiting for Claim</Badge>}
            {warning45dOnly && <Badge className="bg-amber-500/25 text-amber-200 border-amber-500/40 text-[10px]">45+ Days No Note</Badge>}
            {winBackVaultOnly && <Badge className="bg-rose-500/20 text-rose-300 border-rose-500/40 text-[10px]">Cold Leads (60d+)</Badge>}
            {radarMode === 'cold' && <Badge className="bg-rose-500/20 text-rose-300 border-rose-500/40 text-[10px]">Hot Leads Waiting &gt;24h</Badge>}
            {radarMode === 'overdue' && <Badge className="bg-amber-500/25 text-amber-200 border-amber-500/40 text-[10px]">Overdue Follow-Ups</Badge>}
            {radarMode === 'renewals' && <Badge className="bg-sky-500/20 text-sky-300 border-sky-500/40 text-[10px]">Expiring Soon (14d)</Badge>}
          </div>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 px-2.5 text-[11px] font-bold text-foreground"
            onClick={() => {
              setSharkTankOnly(false);
              setWarning45dOnly(false);
              setWinBackVaultOnly(false);
              setRadarMode('none');
            }}
          >
            Show All Leads
          </Button>
        </div>
      )}

      {/* Collapsible Alerts & Tools Drawer (keeps 100% of features accessible with zero clutter by default) */}
      {showAlertsAndTools && (
        <div className="rounded-2xl border border-border bg-card/60 p-3 space-y-3">
          {(!sidebarControlled || canSeeAllSalesNumbers) && (
            <div className="flex flex-col lg:flex-row lg:items-center gap-2">
              <div className="flex-1 min-w-0">
                <SalesHubInstantLookup
                  localPool={clientPool}
                  users={users}
                  currentUser={currentUser}
                  canSeeAllSalesNumbers={canSeeAllSalesNumbers}
                  onOpenCopilot={(l) => setCopilotLead(l)}
                  onOpenTour={(l) => setTourLead(l)}
                  onOpenProfile={onOpenMemberProfile}
                  onOpenNewLead={onOpenNewLead}
                />
              </div>
              <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setCommandPaletteOpen(true)}
                  className="h-9 text-xs font-semibold gap-1.5 border-border"
                  title="Press Ctrl+K / Cmd+K anywhere in Sales Hub"
                >
                  <Command className="h-3.5 w-3.5 text-primary" />
                  <span>Quick Jump</span>
                  <kbd className="hidden sm:inline px-1.5 py-0.5 text-[10px] rounded bg-muted text-muted-foreground font-mono">
                    Ctrl+K
                  </kbd>
                </Button>
                <SalesNotificationsPopover
                  tasks={salesTasks}
                  leads={unifiedPipelinePool}
                  currentUserId={currentUser?.id}
                  canSeeAllSalesNumbers={canSeeAllSalesNumbers}
                  onOpenLeadWorkspace={(lead) => setWorkspaceLead(lead)}
                  onJumpToTasksTab={() => selectWorkspaceTab('tasks')}
                />
                {!sidebarControlled && canTransfer && onOpenTransfer && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={onOpenTransfer}
                    className="h-9 text-xs font-bold border-rose-500/40 text-rose-400 gap-1.5"
                  >
                    <ArrowRightLeft className="h-3.5 w-3.5" /> Transfer &amp; Sweep
                  </Button>
                )}
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setWaLang((l) => (l === 'ar' ? 'en' : 'ar'))}
              className="h-9 text-xs font-bold"
            >
              {waLang === 'ar' ? '🇪🇬 Templates: عربي' : '🇬🇧 Templates: EN'}
            </Button>
            {isD1AdapterActive() && (
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={syncingRedgits || loadingD1SalesFeed}
                  onClick={() => void handleSyncLiveRedgits()}
                  className="h-9 px-3 text-xs font-bold border-emerald-500/40 text-emerald-400 hover:bg-emerald-500/10 gap-1.5"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${syncingRedgits ? 'animate-spin' : ''}`} />
                  {syncingRedgits ? 'Syncing RedGITS...' : 'Live RedGITS'}
                </Button>
                {(lastRedgitsSyncAt || lastRedgitsSyncSummary) && (
                  <span className="text-[11px] text-muted-foreground">
                    {lastRedgitsSyncAt ? `Last: ${safeFormatDate(lastRedgitsSyncAt, 'MMM d, HH:mm')}` : ''}
                    {lastRedgitsSyncSummary ? ` · ${lastRedgitsSyncSummary}` : ''}
                  </span>
                )}
              </div>
            )}
          </div>

          <LiveSlaPulseBar
            leads={unifiedPipelinePool}
            policy={salesPolicy}
            currentUser={currentUser}
            canSeeAllSalesNumbers={canSeeAllSalesNumbers}
            onClaimLead={async (lead) => {
              const now = new Date();
              const expIso = new Date(now.getTime() + salesPolicy.ownershipClaimTimeoutMinutes * 60_000).toISOString();
              await updateClient(lead.id, {
                assignedTo: currentUser?.id || lead.assignedTo || '',
                salesName: currentUser?.name || lead.salesName || '',
                salesRep: currentUser?.name || lead.salesRep || '',
                claimedBy: currentUser?.id || '',
                claimedByName: currentUser?.name || 'Sales Rep',
                claimedAt: now.toISOString(),
                claimExpiresAt: expIso,
              });
              setCopilotLead(lead);
            }}
            onInspectLead={(lead) => setCopilotLead(lead)}
            sharkTankFilterActive={sharkTankOnly}
            onToggleSharkTankFilter={() => {
              setSharkTankOnly((v) => !v);
              setWinBackVaultOnly(false);
              setWorkspaceTab('queue');
            }}
          />

          {(!sidebarControlled || canSeeAllSalesNumbers) && (
            <div className="rounded-xl border border-border/80 bg-muted/25 px-3 sm:px-3.5 py-2 text-xs space-y-2">
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setComplianceExpanded((v) => !v)}
                  className="flex flex-wrap items-center gap-2 text-left cursor-pointer hover:opacity-90"
                >
                  <Badge variant="outline" className="text-[10px] font-bold uppercase tracking-wider border-amber-500/40 text-amber-400 bg-amber-500/10">
                    Daily Standards
                  </Badge>
                  <span className="text-[11px] text-muted-foreground">
                    Overdue New Leads (15m+):{' '}
                    <strong className={manualCompliance.slaBreachedLeads.length > 0 ? 'text-rose-400' : 'text-emerald-400'}>
                      {manualCompliance.slaBreachedLeads.length}
                    </strong>
                    {' · '}CRM Info: <strong>{manualCompliance.crmAccuracyPct}%</strong>
                    {' · '}Tours (7d): <strong>{manualCompliance.weeklyToursBooked}/{manualCompliance.weeklyToursTarget}+</strong>
                    {' · '}Cold 60d+: <strong>{manualCompliance.expiredInactiveLeads.length}</strong>
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setComplianceExpanded((v) => !v)}
                  className="text-[11px] font-semibold text-muted-foreground hover:text-foreground inline-flex items-center gap-1 shrink-0 cursor-pointer"
                >
                  <span>{complianceExpanded ? 'Hide Details' : 'Details'}</span>
                  {complianceExpanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                </button>
              </div>
              {complianceExpanded && (
                <div className="pt-1.5 border-t border-border/60 flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-2">
                  <div className="flex flex-nowrap sm:flex-wrap items-center gap-2 overflow-x-auto max-w-full no-scrollbar [&>*]:shrink-0">
                    <span className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold ${manualCompliance.slaBreachedLeads.length > 0 ? 'bg-red-500/15 text-red-400 border border-red-500/30' : 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'}`}>
                      Overdue New Leads (15m+): {manualCompliance.slaBreachedLeads.length}
                    </span>
                    <span className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold ${manualCompliance.crmAccuracyPct < 100 ? 'bg-amber-500/15 text-amber-400 border border-amber-500/30' : 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'}`}>
                      CRM Accuracy: {manualCompliance.crmAccuracyPct}% / 100%
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold bg-sky-500/15 text-sky-400 border border-sky-500/30">
                      5-Touch Overdue: {manualCompliance.overdueTouchLeads.length}
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold bg-purple-500/15 text-purple-400 border border-purple-500/30">
                      Tours (7d): {manualCompliance.weeklyToursBooked}/{manualCompliance.weeklyToursTarget}+
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold bg-emerald-500/10 text-emerald-400 border border-emerald-500/30">
                      30d New Member Checks: {manualCompliance.firstMonthRetentionChecks.length}
                    </span>
                    <span className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold ${manualCompliance.expiredInactiveLeads.length > 0 ? 'bg-red-500/15 text-red-400 border border-red-500/30' : 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/30'}`}>
                      Expired Follow-Up (60d+): {manualCompliance.expiredInactiveLeads.length}
                    </span>
                    <span className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold ${manualCompliance.referralInviteReminders.length > 0 ? 'bg-amber-500/15 text-amber-400 border border-amber-500/30' : 'bg-muted/60 text-muted-foreground border border-border'}`}>
                      Ref/Invite Reminders (60d+): {manualCompliance.referralInviteReminders.length}
                    </span>
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    Conversion Goal: <strong>{INZAN_SALES_BENCHMARKS.conversionRateTargetPct}%</strong> · Contacts:{' '}
                    <strong>{INZAN_SALES_BENCHMARKS.dailyContactsTarget}+/day</strong> · Lead Expiry:{' '}
                    <strong>{INZAN_SALES_BENCHMARKS.leadExpiryDays}d</strong> (Referrals &amp; Invitations stay yours)
                  </div>
                </div>
              )}
            </div>
          )}

          {manualCompliance.warning45dLeads.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2.5 p-3 rounded-xl border border-amber-500/50 bg-amber-500/12 text-xs shadow-sm">
              <div className="flex items-center gap-2 min-w-0">
                <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0 animate-pulse" />
                <div className="min-w-0">
                  <span className="font-extrabold text-amber-300">
                    {manualCompliance.warning45dLeads.length} Lead(s) without a note for {salesPolicy.leadWarningDays}+ days
                  </span>{' '}
                  <span className="text-muted-foreground">
                    Add a quick follow-up before Day {salesPolicy.leadExpiryDays} to keep them assigned to you.
                  </span>
                </div>
              </div>
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  setWorkspaceTab('queue');
                  setWinBackVaultOnly(false);
                  setSharkTankOnly(false);
                  setWarning45dOnly((v) => !v);
                }}
                className={`h-8 px-3 text-xs font-extrabold ${
                  warning45dOnly
                    ? 'bg-amber-400 text-black hover:bg-amber-300'
                    : 'bg-amber-500/25 border border-amber-500/50 text-amber-200 hover:bg-amber-500/35'
                }`}
              >
                {warning45dOnly
                  ? 'Showing 45d+ Leads (Reset)'
                  : `Review ${manualCompliance.warning45dLeads.length} Lead(s)`}
              </Button>
            </div>
          )}

          {(radar.hotGoingCold.length > 0 ||
            radar.overdueFollowUps.length > 0 ||
            radar.renewalsDue14d.length > 0 ||
            dialerQueues.expired.length > 0) && (
            <div className="flex flex-nowrap sm:flex-wrap items-center gap-2 p-2.5 rounded-xl border border-amber-500/30 bg-amber-500/5 text-xs overflow-x-auto max-w-full no-scrollbar [&>*]:shrink-0">
              <span className="font-black uppercase tracking-wider text-[10px] text-amber-400 flex items-center gap-1 mr-1">
                <AlertTriangle className="h-3.5 w-3.5" /> Needs Attention Today:
              </span>

              {radar.hotGoingCold.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setWorkspaceTab('queue');
                    setRadarMode((m) => (m === 'cold' ? 'none' : 'cold'));
                  }}
                  className={`px-2.5 py-1 rounded-full border text-[11px] font-bold cursor-pointer transition ${
                    radarMode === 'cold'
                      ? 'bg-rose-500 text-white border-rose-500'
                      : 'bg-rose-500/15 border-rose-500/40 text-rose-400 hover:bg-rose-500/25'
                  }`}
                >
                  {radar.hotGoingCold.length} Hot Leads Waiting (&gt;24h)
                </button>
              )}

              {radar.overdueFollowUps.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setWorkspaceTab('queue');
                    setRadarMode((m) => (m === 'overdue' ? 'none' : 'overdue'));
                  }}
                  className={`px-2.5 py-1 rounded-full border text-[11px] font-bold cursor-pointer transition ${
                    radarMode === 'overdue'
                      ? 'bg-amber-500 text-black border-amber-500'
                      : 'bg-amber-500/15 border-amber-500/40 text-amber-400 hover:bg-amber-500/25'
                  }`}
                >
                  {radar.overdueFollowUps.length} Overdue Follow-Ups
                </button>
              )}

              {radar.renewalsDue14d.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setRadarMode('none');
                    setWorkspaceTab('members');
                  }}
                  className="px-2.5 py-1 rounded-full border text-[11px] font-bold cursor-pointer transition bg-sky-500/15 border-sky-500/40 text-sky-400 hover:bg-sky-500/25"
                >
                  {radar.renewalsDue14d.length} Expiring Soon (14d)
                </button>
              )}

              {dialerQueues.expired.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setWorkspaceTab('queue');
                      setRadarMode('none');
                      setActiveBucket('expired_members');
                    }}
                    className={`px-2.5 py-1 rounded-full border text-[11px] font-bold cursor-pointer transition ${
                      workspaceTab === 'queue' && activeBucket === 'expired_members'
                        ? 'bg-orange-500 text-white border-orange-500'
                        : 'bg-orange-500/15 border-orange-500/40 text-orange-400 hover:bg-orange-500/25'
                    }`}
                  >
                    {dialerQueues.expired.length} Expired Members
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setDialerInitialSource('expired');
                      setDialerOpen(true);
                    }}
                    className="px-2.5 py-1 rounded-full border text-[11px] font-bold cursor-pointer transition bg-orange-600 text-white border-orange-500 hover:bg-orange-700"
                  >
                    Call Expired
                  </button>
                </>
              )}

              {radarMode !== 'none' && (
                <button
                  type="button"
                  onClick={() => setRadarMode('none')}
                  className="ml-auto text-[11px] text-muted-foreground hover:text-foreground underline cursor-pointer"
                >
                  Clear Filter
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {workspaceTab === 'kanban' && (
        <div data-tour="kanban-board">
        <SalesKanbanBoard
          leads={unifiedPipelinePool}
          avgDealSizeLe={avgDealLeForKanban}
          repName={currentUser?.name || 'INZAN Team'}
          lang={waLang}
          busyLeadId={busyLeadId}
          salesPolicy={salesPolicy}
          tasks={salesTasks}
          notes={salesNotes}
          historyCache={historyCache}
          onLoadLeadHistory={ensureLeadHistoryLoaded}
          onOpenWorkspace={(lead) => setWorkspaceLead(lead)}
          onOpenMemberProfile={onOpenMemberProfile}
          onOpenCopilot={(lead) => setCopilotLead(lead)}
          onOpenTour={(lead) => setTourLead(lead)}
          onAdvanceStage={handleKanbanStageMove}
          onConvertLead={(lead) => {
            recordLastWorked(lead);
            onConvertLead(lead);
          }}
          onCallLead={(lead) => {
            recordLastWorked(lead);
            openClickToCallModal({
              clientId: lead.id,
              memberId: lead.memberId,
              name: lead.name || 'Lead',
              phone: lead.phone || '',
              branch: lead.branch,
              source: lead.source,
              status: lead.status,
            });
          }}
          onOpenWhatsApp={onOpenWhatsApp}
        />
        </div>
      )}

      {workspaceTab === 'calls' && (
        <div data-tour="sales-calls-panel" className="space-y-4">
          <div className="inline-flex items-center gap-1 rounded-2xl border border-border/80 bg-muted/40 p-1.5">
            <button
              type="button"
              onClick={() => setCallsSubView('center')}
              className={`h-11 px-5 rounded-xl text-sm font-bold cursor-pointer transition-colors ${
                callsSubView === 'center'
                  ? 'bg-foreground text-background shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              Call Center
            </button>
            <button
              type="button"
              onClick={() => setCallsSubView('logs')}
              className={`h-11 px-5 rounded-xl text-sm font-bold cursor-pointer transition-colors ${
                callsSubView === 'logs'
                  ? 'bg-foreground text-background shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              Raw Call Logs
            </button>
          </div>
          {callsSubView === 'center' ? (
            <React.Suspense
              fallback={
                <div className="rounded-2xl border border-border/80 bg-card p-10 text-center text-sm font-semibold text-muted-foreground">
                  Loading Call Center...
                </div>
              }
            >
              <EmbeddedCallCenter />
            </React.Suspense>
          ) : (
            <SalesCallLogsPanel
              leads={unifiedPipelinePool}
              users={users}
              currentUser={currentUser}
              canSeeAllSalesNumbers={canSeeAllSalesNumbers}
              onOpenLeadWorkspace={(lead) => setWorkspaceLead(lead)}
            />
          )}
        </div>
      )}

      {workspaceTab === 'agenda' && (
        <SalesAgendaPanel
          scopedLeads={unifiedPipelinePool}
          allClients={clientPool}
          repUser={activeRepUser}
          repName={currentUser?.name || 'INZAN Team'}
          lang={waLang}
          onRescheduleLead={handleRescheduleLead}
          onConvertLead={(lead) => {
            recordLastWorked(lead);
            onConvertLead(lead);
          }}
          onOpenMemberProfile={onOpenMemberProfile}
        />
      )}

      {workspaceTab === 'tasks' && (
        <div data-tour="sales-tasks-panel">
        <SalesTasksAndNotesPanel
          tasks={salesTasks}
          notes={salesNotes}
          clients={unifiedPipelinePool}
          currentUser={currentUser}
          canSeeAllSalesNumbers={canSeeAllSalesNumbers}
          onCreateTask={handleCreateSalesTask}
          onToggleTaskDone={handleToggleTaskDone}
          onDeleteTask={handleDeleteSalesTask}
          onTogglePinNote={handleTogglePinNote}
          onOpenLeadWorkspace={(lead) => setWorkspaceLead(lead)}
        />
        </div>
      )}

      {workspaceTab === 'templates' && (
        <SalesTemplatesAndRulesPanel
          templates={allTemplates}
          rules={allRules}
          clients={unifiedPipelinePool}
          users={users}
          currentUser={currentUser}
          canManageRules={canAssignLeads}
          onSaveTemplate={handleSaveMessageTemplate}
          onDeleteTemplate={handleDeleteMessageTemplate}
          onSaveRule={handleSaveAssignmentRule}
          onDeleteRule={handleDeleteAssignmentRule}
          onUpdateClient={updateClient}
        />
      )}

      {workspaceTab === 'analytics' && (
        <SalesAnalyticsPanel
          scopedLeads={unifiedPipelinePool}
          allClients={clientPool}
          payments={scopedRevenuePayments}
          repUser={canSeeFullGymRevenue ? activeRepUser : currentUser}
          currentUser={currentUser}
          canViewFullRevenue={canSeeFullGymRevenue}
          monthlyTargetLe={monthlyTargetInput}
          allLeads={allLeads}
          users={users}
          userTargets={userTargets}
          salesTarget={salesTarget}
          isManagerView={isManagerView}
          onUpdateUserTarget={updateUserTarget}
          onInspectRep={(id) => {
            setRepFilter(id);
            selectWorkspaceTab('analytics');
          }}
        />
      )}

      {workspaceTab === 'cockpit' && (
        <ShiftCockpitAndManagerPanel
          scopedLeads={unifiedPipelinePool}
          allClients={clientPool}
          users={users}
          payments={scopedRevenuePayments}
          userTargets={userTargets}
          currentUser={currentUser}
          activeRepUser={canSeeFullGymRevenue ? activeRepUser : currentUser}
          callsToday={stats.callsToday}
          conversionPct={stats.conversionRatePct}
          collectedThisMonthLe={personalRevenueStats.revenueThisMonth}
          monthlyTargetLe={monthlyTargetInput}
          isManagerView={isManagerView}
          canViewFullRevenue={canSeeFullGymRevenue}
          canEditPolicy={Boolean(isManagerView || canAccessSettings || canAssignLeads)}
          policy={salesPolicy}
          onUpdatePolicy={updateSalesPolicy}
          onOpenCopilot={(lead) => setCopilotLead(lead)}
        />
      )}

      {workspaceTab === 'members' && (
        <SalesMemberTrackerPanel
          allClients={canSeeAllSalesNumbers ? clientPool : unifiedPipelinePool}
          payments={scopedRevenuePayments}
          attendances={attendances || []}
          repUser={canSeeAllSalesNumbers ? activeRepUser : currentUser}
          repName={currentUser?.name || 'INZAN Team'}
          lang={waLang}
          salesPolicy={salesPolicy}
          onOpenMemberProfile={onOpenMemberProfile}
          onLaunchDialer={(src) => {
            setDialerInitialSource(src);
            setDialerOpen(true);
          }}
        />
      )}

      {workspaceTab === 'blacklist' && (
        <SalesHubBlacklistPanel
          clients={canSeeAllSalesNumbers ? clientPool : unifiedPipelinePool}
          currentUser={currentUser}
          canBlacklist={canBlacklist}
          updateClient={updateClient}
          onOpenMemberProfile={onOpenMemberProfile}
        />
      )}

      {workspaceTab === 'rates' && (
        <SalesHubRateCardPanel packages={packages} policy={salesPolicy} />
      )}

      {workspaceTab === 'quotes' && (
        <React.Suspense
          fallback={
            <div className="py-14 flex items-center justify-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading Quote Generator...
            </div>
          }
        >
          <QuoteGenerator />
        </React.Suspense>
      )}

      {workspaceTab === 'corporate' && (
        <React.Suspense
          fallback={
            <div className="py-14 flex items-center justify-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading Corporate B2B Deals...
            </div>
          }
        >
          <CorporateAccountManager />
        </React.Suspense>
      )}

      {workspaceTab === 'arena' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Team Arena Leaderboard (Full Team for Sales Manager only; personal performance for Sales Reps) */}
          <Card className="lg:col-span-7">
            <CardHeader className="pb-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="text-base flex items-center gap-2">
                  <Trophy className="h-4 w-4 text-amber-400" />
                  {canSeeAllSalesNumbers
                    ? 'Live Sales Team Arena (This Month)'
                    : 'My Monthly Performance'}
                </CardTitle>
                {!canSeeAllSalesNumbers && (
                  <Badge variant="outline" className="text-[10px] border-amber-500/40 text-amber-400">
                    Private View · Sales Manager Only
                  </Badge>
                )}
              </div>
              <CardDescription className="text-xs">
                {!canSeeFullGymRevenue
                  ? 'Revenue figures for other reps and gym totals are private (Owner & General Manager only) — only your own revenue is shown'
                  : 'Real-time ranking by closed revenue, conversions, and today’s call volume'}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-2.5">
              {(() => {
                const myId = effectiveRepId;
                const myNameLow = String(effectiveRepUser?.name || '').trim().toLowerCase();
                const visibleArenaEntries = canSeeAllSalesNumbers
                  ? leaderboard
                  : leaderboard.filter(
                      (entry) =>
                        (myId && entry.repId === myId) ||
                        (myNameLow && String(entry.repName || '').trim().toLowerCase() === myNameLow)
                    );
                if (visibleArenaEntries.length === 0) {
                  return (
                    <div className="text-xs text-muted-foreground py-6 text-center">
                      {canSeeAllSalesNumbers
                        ? 'No sales reps found.'
                        : 'No monthly performance recorded yet for your account.'}
                    </div>
                  );
                }
                return visibleArenaEntries.map((entry) => {
                  const medal =
                    entry.rank === 1
                      ? '🥇'
                      : entry.rank === 2
                      ? '🥈'
                      : entry.rank === 3
                      ? '🥉'
                      : `#${entry.rank}`;
                  const isMe =
                    (myId && entry.repId === myId) ||
                    (myNameLow && String(entry.repName || '').trim().toLowerCase() === myNameLow);
                  return (
                    <div
                      key={entry.repId}
                      className={`rounded-xl border p-3 flex flex-wrap items-center justify-between gap-3 ${
                        isMe ? 'border-emerald-500/50 bg-emerald-500/10' : 'border-border bg-muted/20'
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        <span className="text-lg font-black w-7 text-center">{canSeeAllSalesNumbers ? medal : '★'}</span>
                        <div>
                          <div className="text-sm font-bold flex items-center gap-1.5">
                            {entry.repName}
                            {isMe && (
                              <Badge className="bg-emerald-500/20 text-emerald-400 text-[10px]">
                                You
                              </Badge>
                            )}
                          </div>
                          <div className="text-[11px] text-muted-foreground">
                            {entry.callsToday} calls today · {entry.activeLeadsCount} active leads
                          </div>
                        </div>
                      </div>
                      <div className="text-right">
                        {canSeeFullGymRevenue || isMe ? (
                          <div className="text-sm font-black text-amber-400 tabular-nums">
                            {Math.round(entry.revenueThisMonth).toLocaleString()} LE
                          </div>
                        ) : (
                          <div className="text-[11px] font-semibold text-muted-foreground inline-flex items-center gap-1">
                            <Lock className="h-3 w-3" /> Owner / GM Only
                          </div>
                        )}
                        <div className="text-[11px] text-emerald-400 font-semibold">
                          {entry.conversionsThisMonth} closed this month
                        </div>
                      </div>
                    </div>
                  );
                });
              })()}
            </CardContent>
          </Card>

          {/* Commission & Bonus Accelerator Calculator */}
          <Card className="lg:col-span-5 border-amber-500/30">
            <CardHeader className="pb-3">
              <CardTitle className="text-base flex items-center gap-2">
                <Gem className="h-4 w-4 text-emerald-400" />
                Live Commission &amp; Bonus Tracker (Official Ex-14% VAT)
              </CardTitle>
              <CardDescription className="text-xs">
                &lt;80%: 0% · 80–99%: 5% · 100–119%: 5.5% · 120–149%: 6% (+Q-Bonus) · 150–199%: 6.5% · 200%+: 7%
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                    Monthly Target (LE)
                  </label>
                  <Input
                    type="number"
                    value={monthlyTargetInput}
                    onChange={(e) => setMonthlyTargetInput(Math.max(1000, Number(e.target.value) || 0))}
                    className="h-9 font-mono text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                    Net Ex-14% VAT Pool
                  </label>
                  <div className="h-9 rounded-md border border-border bg-muted/40 px-3 flex items-center justify-between text-xs font-mono">
                    <span className="font-bold text-foreground">
                      {commissionStats.netRevenueExVatLe.toLocaleString()} LE
                    </span>
                    <span className="text-[10px] text-muted-foreground">
                      -{commissionStats.vatDeductedLe.toLocaleString()} VAT
                    </span>
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-border bg-muted/30 p-3.5 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-muted-foreground">Current Tier:</span>
                  <div className="flex items-center gap-1.5">
                    {commissionStats.quarterlyBonusEligible && (
                      <Badge className="bg-emerald-500/20 text-emerald-400 border-emerald-500/40 text-[10px] font-bold">
                        Quarterly Bonus 120%+
                      </Badge>
                    )}
                    <Badge className="bg-amber-500/20 text-amber-400 border-amber-500/40 font-bold">
                      {commissionStats.tierLabel}
                    </Badge>
                  </div>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-xs text-muted-foreground">Projected Payout ({commissionStats.effectiveRatePct}% of ex-VAT):</span>
                  <span className="text-2xl font-black text-emerald-400 tabular-nums">
                    {commissionStats.projectedPayoutLe.toLocaleString()} LE
                  </span>
                </div>
                <div className="h-2 w-full rounded-full bg-muted overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-amber-500 to-emerald-500"
                    style={{ width: `${Math.min(100, commissionStats.achievementPct)}%` }}
                  />
                </div>
                <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                  <span>{commissionStats.achievementPct}% of target achieved</span>
                  {commissionStats.nextTierLabel ? (
                    <span className="text-amber-400 font-semibold">
                      +{commissionStats.gapToNextTierLe.toLocaleString()} LE to {commissionStats.nextTierLabel}
                    </span>
                  ) : (
                    <span className="text-emerald-400 font-bold">Top 200%+ Accelerator Unlocked!</span>
                  )}
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {workspaceTab === 'scripts' && (
        <div className="space-y-5">
          {/* Mandatory 100% CTA + Value Positioning */}
          <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div>
              <span className="font-bold text-amber-400 uppercase tracking-wider">
                100% CTA Rule · Never Quote Price Before Auditing Goals
              </span>
              <p className="text-foreground font-medium mt-0.5">
                &ldquo;{INZAN_SALES_BENCHMARKS.mandatoryCta}&rdquo;
              </p>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                void navigator.clipboard.writeText(INZAN_SALES_BENCHMARKS.mandatoryCta);
                toast.success('Copied mandatory CTA');
              }}
              className="h-7 text-[11px]"
            >
              <Copy className="h-3 w-3 mr-1" /> Copy CTA
            </Button>
          </div>

          {/* 6 Official Objection Scripts (Appendix B) */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {OBJECTION_SCRIPTS.map((script) => {
              const title = waLang === 'ar' ? script.titleAr : script.titleEn;
              const rebuttal = waLang === 'ar' ? script.rebuttalAr : script.rebuttalEn;
              const waText = (waLang === 'ar' ? script.whatsappAr : script.whatsappEn).replace(
                '{{name}}',
                String(lastWorked?.name || 'Champion').split(/\s+/)[0] || 'Champion'
              );

              return (
                <Card key={script.id}>
                  <CardHeader className="pb-2">
                    <CardTitle className="text-sm font-bold text-amber-400">{title}</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    <p
                      className={`text-xs leading-relaxed ${
                        waLang === 'ar' ? 'text-right' : 'text-left'
                      }`}
                      dir={waLang === 'ar' ? 'rtl' : 'ltr'}
                    >
                      {rebuttal}
                    </p>
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 text-[11px]"
                        onClick={() => {
                          void navigator.clipboard.writeText(rebuttal);
                          toast.success('Copied talk track');
                        }}
                      >
                        <Copy className="h-3 w-3 mr-1" /> Copy Script
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 text-[11px] text-emerald-400 border-emerald-500/40"
                        onClick={() => {
                          if (!lastWorked?.phone) {
                            void navigator.clipboard.writeText(waText);
                            toast.success('Copied WhatsApp message (no recent lead phone)');
                            return;
                          }
                          const digits = String(lastWorked.phone).replace(/\D/g, '');
                          const cleanPhone = digits.startsWith('0') ? `20${digits.slice(1)}` : digits;
                          window.open(
                            `https://wa.me/${cleanPhone}?text=${encodeURIComponent(waText)}`,
                            '_blank',
                            'noopener,noreferrer'
                          );
                        }}
                      >
                        <MessageCircle className="h-3 w-3 mr-1" />
                        {lastWorked ? `WhatsApp ${lastWorked.name}` : 'Copy WhatsApp'}
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>

          {/* 6 Channel Scripts (Section 11 / Appendix A) */}
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-bold">
                Channel Scripts (Appendix A · Audit → Value → CTA)
              </CardTitle>
            </CardHeader>
            <CardContent className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {INZAN_CHANNEL_SCRIPTS.map((ch) => (
                <div key={ch.id} className="rounded-lg border border-border bg-muted/20 p-3 space-y-1.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-primary">{ch.scenario}</span>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-6 px-1.5 text-[10px]"
                      onClick={() => {
                        void navigator.clipboard.writeText(`${ch.openingLine} ${ch.cta}`);
                        toast.success(`Copied ${ch.scenario} script`);
                      }}
                    >
                      <Copy className="h-3 w-3" />
                    </Button>
                  </div>
                  <p className="font-medium text-foreground">&ldquo;{ch.openingLine}&rdquo;</p>
                  <p className="text-[11px] text-muted-foreground">{ch.framework}</p>
                  <div className="text-[11px] font-semibold text-amber-400">CTA: {ch.cta}</div>
                </div>
              ))}
            </CardContent>
          </Card>

          {/* 11 Training Zones + 3-Act Facility Tour + Before/After Closing Checklist */}
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-bold">
                Facility Tour (3,000 m² · {INZAN_TRAINING_ZONES.length} Training Zones) &amp; Closing Checklists
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4 text-xs">
              <div className="flex flex-wrap gap-1.5">
                {INZAN_TRAINING_ZONES.map((z) => (
                  <Badge key={z} variant="secondary" className="text-[11px]">
                    {z}
                  </Badge>
                ))}
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {INZAN_TOUR_ACTS.map((act) => (
                  <div key={act.act} className="rounded-lg border border-border bg-muted/20 p-3 space-y-1">
                    <div className="font-bold text-foreground">{act.act}</div>
                    <p className="text-[11px] text-muted-foreground">{act.summary}</p>
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="rounded-lg border border-border p-3 space-y-1">
                  <div className="font-bold text-amber-400 uppercase text-[11px]">Before Closing Checklist</div>
                  <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-muted-foreground">
                    {INZAN_CLOSING_CHECKLIST.beforeClose.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </div>
                <div className="rounded-lg border border-border p-3 space-y-1">
                  <div className="font-bold text-emerald-400 uppercase text-[11px]">After Closing Protocol</div>
                  <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-muted-foreground">
                    {INZAN_CLOSING_CHECKLIST.afterClose.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {workspaceTab === 'queue' && (
        <>
          {/* Calm Controls Bar: Search, Rep, Filters, Next Uncalled, Display & Sort */}
          <Card className="border-border/80">
            <CardContent className="p-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[220px]">
                  <div className="relative flex-1 min-w-[200px] max-w-md">
                    <Search className="h-4 w-4 absolute left-3 top-3 text-muted-foreground" />
                    <Input
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Find a lead by name or phone..."
                      className="h-10 pl-9 text-sm"
                    />
                  </div>

                  {isManagerView && (
                    <Select value={repFilter} onValueChange={(v) => setRepFilter(v || 'all')}>
                      <SelectTrigger className="h-10 w-[180px] text-xs font-semibold">
                        <SelectValue placeholder="Filter by Rep" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">All Sales Reps</SelectItem>
                        {currentUser?.id && <SelectItem value={currentUser.id}>My Portfolio</SelectItem>}
                        {salesReps
                          .filter((u) => u.id !== currentUser?.id)
                          .map((rep) => (
                            <SelectItem key={rep.id} value={rep.id}>
                              {rep.name || rep.email}
                            </SelectItem>
                          ))}
                      </SelectContent>
                    </Select>
                  )}

                  <button
                    type="button"
                    data-tour="queue-filters-btn"
                    onClick={() => setShowSegmentFilters((v) => !v)}
                    className={`h-10 px-3.5 rounded-lg border text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                      showSegmentFilters || activeSegmentFilterCount > 0
                        ? 'border-sky-500 bg-sky-500/15 text-sky-400'
                        : 'border-border bg-background text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5" />
                    Filters
                    {activeSegmentFilterCount > 0 && (
                      <Badge className="bg-sky-500 text-white text-[10px] px-1.5 py-0 ml-0.5">
                        {activeSegmentFilterCount}
                      </Badge>
                    )}
                  </button>

                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={jumpToNextUncalled}
                    className="h-10 text-xs font-bold border-amber-500/40 text-amber-400 hover:bg-amber-500/10"
                  >
                    <SkipForward className="h-3.5 w-3.5 mr-1.5" />
                    Next Uncalled
                  </Button>
                </div>

                <Button
                  type="button"
                  size="sm"
                  variant={showDisplayOptions ? 'secondary' : 'outline'}
                  onClick={() => setShowDisplayOptions((v) => !v)}
                  className="h-10 px-3 text-xs font-bold gap-1.5 shrink-0"
                  aria-expanded={showDisplayOptions}
                >
                  <span>Display &amp; Sort</span>
                  {(hideCalledToday || Boolean(monthFilter) || showCharts || warning45dOnly || winBackVaultOnly) && (
                    <span className="h-2 w-2 rounded-full bg-emerald-400" aria-hidden="true" />
                  )}
                  <ChevronDown className={`h-3.5 w-3.5 transition-transform ${showDisplayOptions ? 'rotate-180' : ''}`} />
                </Button>
              </div>

              {showDisplayOptions && (
                <div className="pt-2.5 border-t border-border/60 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setSortMode((s) => (s === 'hot' ? 'newest' : 'hot'))}
                      className="h-9 px-3 rounded-lg border border-border bg-background text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer hover:border-amber-500/40"
                    >
                      <Flame className={`h-3.5 w-3.5 ${sortMode === 'hot' ? 'text-rose-400' : 'text-muted-foreground'}`} />
                      Sort: {sortMode === 'hot' ? 'Best Leads First' : 'Newest First'}
                    </button>

                    <button
                      type="button"
                      onClick={() => setHideCalledToday((v) => !v)}
                      className={`h-9 px-3 rounded-lg border text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                        hideCalledToday
                          ? 'border-emerald-500 bg-emerald-500/15 text-emerald-400'
                          : 'border-border bg-background text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      <EyeOff className="h-3.5 w-3.5" />
                      {hideCalledToday ? 'Hiding Called Today' : 'Hide Called Today'}
                    </button>

                    {(manualCompliance.warning45dLeads.length > 0 || warning45dOnly) && (
                      <button
                        type="button"
                        onClick={() => {
                          setWarning45dOnly((v) => !v);
                          setWinBackVaultOnly(false);
                          setSharkTankOnly(false);
                        }}
                        className={`h-9 px-3 rounded-lg border text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                          warning45dOnly
                            ? 'border-amber-500 bg-amber-500/20 text-amber-300'
                            : 'border-border bg-background text-muted-foreground hover:text-foreground'
                        }`}
                        title={`Leads with no note for ${salesPolicy.leadWarningDays}+ days`}
                      >
                        45d+ No Note ({manualCompliance.warning45dLeads.length})
                      </button>
                    )}

                    {(manualCompliance.expiredInactiveLeads.length > 0 || winBackVaultOnly) && (
                      <button
                        type="button"
                        onClick={() => {
                          setWinBackVaultOnly((v) => !v);
                          setWarning45dOnly(false);
                          setSharkTankOnly(false);
                        }}
                        className={`h-9 px-3 rounded-lg border text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                          winBackVaultOnly
                            ? 'border-rose-500 bg-rose-500/15 text-rose-400'
                            : 'border-border bg-background text-muted-foreground hover:text-foreground'
                        }`}
                      >
                        Cold Leads ({manualCompliance.expiredInactiveLeads.length})
                      </button>
                    )}

                    {winBackVaultOnly && bucketedLeads.length > 0 && (
                      <Button
                        type="button"
                        size="sm"
                        onClick={async () => {
                          const nowIso = new Date().toISOString();
                          const batch = bucketedLeads.slice(0, 25);
                          await Promise.all(
                            batch.map((l) =>
                              updateClient(l.id, {
                                stage: 'Follow Up',
                                lastContactDate: nowIso,
                                outOfSelection: false,
                              } as any)
                            )
                          );
                          toast.success(`Reactivated ${batch.length} Cold Lead(s) & reset 60d clock.`);
                          setWinBackVaultOnly(false);
                        }}
                        className="h-9 text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white"
                      >
                        Reactivate ({Math.min(25, bucketedLeads.length)})
                      </Button>
                    )}

                    {lastWorked && (
                      <div className="text-[11px] bg-muted/60 border border-border rounded-lg px-2.5 py-1.5 flex items-center gap-1.5">
                        <Clock className="h-3 w-3 text-amber-400 shrink-0" />
                        <span className="text-muted-foreground">Last worked:</span>
                        <strong className="text-foreground">{lastWorked.name}</strong>
                        <span className="text-muted-foreground">
                          ({safeFormatDate(lastWorked.at, 'h:mm a')})
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="inline-flex rounded-lg border bg-muted/50 p-0.5">
                      <button
                        type="button"
                        onClick={() => setQueueViewMode('cards')}
                        className={`h-8 px-2.5 rounded-md text-xs font-bold inline-flex items-center gap-1 cursor-pointer ${
                          queueViewMode === 'cards'
                            ? 'bg-background text-foreground shadow-xs'
                            : 'text-muted-foreground hover:text-foreground'
                        }`}
                      >
                        <LayoutGrid className="h-3.5 w-3.5" /> Cards
                      </button>
                      <button
                        type="button"
                        onClick={() => setQueueViewMode('table')}
                        className={`h-8 px-2.5 rounded-md text-xs font-bold inline-flex items-center gap-1 cursor-pointer ${
                          queueViewMode === 'table'
                            ? 'bg-background text-foreground shadow-xs'
                            : 'text-muted-foreground hover:text-foreground'
                        }`}
                      >
                        <LayoutList className="h-3.5 w-3.5 text-sky-400" /> Table
                      </button>
                      <button
                        type="button"
                        onClick={() => setQueueViewMode('group_by')}
                        className={`h-8 px-2.5 rounded-md text-xs font-bold inline-flex items-center gap-1 cursor-pointer ${
                          queueViewMode === 'group_by'
                            ? 'bg-background text-foreground shadow-xs'
                            : 'text-muted-foreground hover:text-foreground'
                        }`}
                      >
                        <Layers className="h-3.5 w-3.5 text-amber-400" /> Group By
                      </button>
                    </div>
                    {queueViewMode === 'group_by' && (
                      <Select
                        value={groupByField}
                        onValueChange={(v) => setGroupByField(v as GroupByLeadField)}
                      >
                        <SelectTrigger className="h-9 w-[130px] text-xs">
                          <SelectValue placeholder="Group by" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="source">By Source</SelectItem>
                          <SelectItem value="salesRep">By Sales Rep</SelectItem>
                          <SelectItem value="bucket">By Bucket</SelectItem>
                          <SelectItem value="status">By Status</SelectItem>
                        </SelectContent>
                      </Select>
                    )}
                    <div className="flex items-center gap-1.5">
                      <Input
                        type="month"
                        value={monthFilter}
                        onChange={(e) => {
                          setMonthFilter(e.target.value);
                          setFromDateFilter('');
                          setToDateFilter('');
                        }}
                        aria-label="Filter leads by registration month"
                        className="h-9 w-[145px] text-xs"
                      />
                      {monthFilter && (
                        <>
                          <Badge variant="secondary" className="text-[10px] whitespace-nowrap">
                            {monthBounds(monthFilter)?.label || monthFilter} · {bucketedLeads.length}
                          </Badge>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => setMonthFilter('')}
                            className="h-9 px-2 text-xs"
                          >
                            Clear
                          </Button>
                        </>
                      )}
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => setShowCharts((v) => !v)}
                      className="h-9 text-xs"
                    >
                      <BarChart3 className="h-3.5 w-3.5 mr-1" />
                      {showCharts ? 'Hide Charts' : 'Show Charts'}
                    </Button>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Collapsible Smart Multi-Filter Segment Builder & Saved Views */}
          {(showSegmentFilters || savedViews.length > 0 || activeSegmentFilterCount > 0) && (
            <Card className="border-sky-500/30 bg-sky-500/[0.03]">
              <CardContent className="p-3 space-y-3">
                {showSegmentFilters && (
                  <div className="grid grid-cols-2 md:grid-cols-5 gap-2">
                    <div className="space-y-1">
                      <label className="text-[10px] font-bold uppercase text-muted-foreground">
                        Source
                      </label>
                      <Select value={sourceFilter} onValueChange={setSourceFilter}>
                        <SelectTrigger className="h-8 text-xs">
                          <SelectValue placeholder="All Sources" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">All Sources</SelectItem>
                          {uniqueSources.map((src) => (
                            <SelectItem key={src} value={src}>
                              {src}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="space-y-1">
                      <label className="text-[10px] font-bold uppercase text-muted-foreground">
                        Branch
                      </label>
                      <Select value={branchFilter} onValueChange={setBranchFilter}>
                        <SelectTrigger className="h-8 text-xs">
                          <SelectValue placeholder="All Branches" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">All Branches</SelectItem>
                          {uniqueBranches.map((br) => (
                            <SelectItem key={br} value={br}>
                              {br}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="space-y-1">
                      <label className="text-[10px] font-bold uppercase text-muted-foreground">
                        Close Score Tier
                      </label>
                      <Select
                        value={scoreTierFilter}
                        onValueChange={(v) => setScoreTierFilter((v as any) || 'all')}
                      >
                        <SelectTrigger className="h-8 text-xs">
                          <SelectValue placeholder="All Scores" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">All Scores</SelectItem>
                          <SelectItem value="hot">Hot (≥70%)</SelectItem>
                          <SelectItem value="warm">Warm (45–69%)</SelectItem>
                          <SelectItem value="cold">Cold (&lt;45%)</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="space-y-1">
                      <label className="text-[10px] font-bold uppercase text-muted-foreground">
                        Untouched Age
                      </label>
                      <Select
                        value={untouchedFilter}
                        onValueChange={(v) => setUntouchedFilter((v as any) || 'all')}
                      >
                        <SelectTrigger className="h-8 text-xs">
                          <SelectValue placeholder="Any Age" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">Any Contact Status</SelectItem>
                          <SelectItem value="24h">Untouched &gt; 24h</SelectItem>
                          <SelectItem value="3d">Untouched &gt; 3 Days</SelectItem>
                          <SelectItem value="7d">Untouched &gt; 7 Days</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="space-y-1">
                      <label className="text-[10px] font-bold uppercase text-muted-foreground">
                        Notes Status
                      </label>
                      <Select
                        value={notesFilter}
                        onValueChange={(v) => setNotesFilter((v as any) || 'all')}
                      >
                        <SelectTrigger className="h-8 text-xs">
                          <SelectValue placeholder="All Leads" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">All Leads</SelectItem>
                          <SelectItem value="no_notes">No Notes Yet</SelectItem>
                          <SelectItem value="has_notes">Has Notes</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                )}

                {showSegmentFilters && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-[165px_165px_1fr] gap-2 items-end pt-1 border-t border-border/50">
                    <div className="space-y-1">
                      <label className="text-[10px] font-bold uppercase text-muted-foreground">
                        From Date
                      </label>
                      <Input
                        type="date"
                        value={fromDateFilter}
                        onChange={(e) => {
                          setMonthFilter('');
                          setFromDateFilter(e.target.value);
                        }}
                        aria-label="Filter leads from date"
                        className="h-9 md:h-8 text-xs"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[10px] font-bold uppercase text-muted-foreground">
                        To Date
                      </label>
                      <Input
                        type="date"
                        value={toDateFilter}
                        onChange={(e) => {
                          setMonthFilter('');
                          setToDateFilter(e.target.value);
                        }}
                        aria-label="Filter leads to date"
                        className="h-9 md:h-8 text-xs"
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-9 md:h-8 text-[11px] font-semibold"
                        onClick={() => {
                          const today = cairoDayKey(Date.now());
                          setMonthFilter('');
                          setFromDateFilter(today);
                          setToDateFilter(today);
                        }}
                      >
                        Today
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-9 md:h-8 text-[11px] font-semibold"
                        onClick={() => {
                          setMonthFilter('');
                          setFromDateFilter(cairoDayKey(Date.now() - 6 * 86_400_000));
                          setToDateFilter(cairoDayKey(Date.now()));
                        }}
                      >
                        Last 7d
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-9 md:h-8 text-[11px] font-semibold"
                        onClick={() => {
                          setMonthFilter('');
                          setFromDateFilter(cairoDayKey(Date.now() - 29 * 86_400_000));
                          setToDateFilter(cairoDayKey(Date.now()));
                        }}
                      >
                        Last 30d
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-9 md:h-8 text-[11px] font-semibold"
                        onClick={() => {
                          const bounds = monthBounds(cairoCurrentMonthKey());
                          if (!bounds) return;
                          setMonthFilter('');
                          setFromDateFilter(bounds.from);
                          setToDateFilter(bounds.to);
                        }}
                      >
                        This Month
                      </Button>
                      {(fromDateFilter || toDateFilter) && (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-9 md:h-8 text-[11px] text-rose-400"
                          onClick={() => {
                            setFromDateFilter('');
                            setToDateFilter('');
                          }}
                        >
                          Clear Dates
                        </Button>
                      )}
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {showSegmentFilters && (
                      <div className="inline-flex items-center gap-2">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={handleSaveSegmentView}
                          className="h-7 text-[11px] font-bold border-sky-500/40 text-sky-400"
                        >
                          <BookmarkPlus className="h-3 w-3 mr-1" /> Save View
                        </Button>
                        {canSeeAllSalesNumbers && (
                          <label className="inline-flex items-center gap-1 text-[11px] text-muted-foreground cursor-pointer">
                            <input
                              type="checkbox"
                              checked={shareNewViewWithTeam}
                              onChange={(e) => setShareNewViewWithTeam(e.target.checked)}
                            />
                            Share with Team
                          </label>
                        )}
                      </div>
                    )}
                    {activeSegmentFilterCount > 0 && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setSourceFilter('all');
                          setBranchFilter('all');
                          setScoreTierFilter('all');
                          setUntouchedFilter('all');
                          setNotesFilter('all');
                          setMonthFilter('');
                          setFromDateFilter('');
                          setToDateFilter('');
                        }}
                        className="h-7 text-[11px] text-rose-400"
                      >
                        Reset Filters
                      </Button>
                    )}
                    {DEFAULT_PINNED_SALES_VIEWS.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => handleApplyPinnedPreset(preset)}
                        className="inline-flex items-center rounded-full border border-amber-500/35 bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-amber-300 hover:bg-amber-500/20 cursor-pointer"
                      >
                        ★ {preset.name}
                      </button>
                    ))}
                    {sharedTeamViews.map((sv) => (
                      <div
                        key={sv.id}
                        className="inline-flex items-center rounded-full border border-emerald-500/35 bg-emerald-500/10 pl-2.5 pr-1 py-0.5 text-[11px] gap-1"
                      >
                        <button
                          type="button"
                          onClick={() => handleApplySavedView(sv)}
                          className="font-semibold text-emerald-300 hover:text-emerald-200 cursor-pointer"
                        >
                          Team · {sv.name}
                        </button>
                        {canSeeAllSalesNumbers && (
                          <button
                            type="button"
                            onClick={() => void deleteDoc(doc(db, 'salesCustomViews', sv.id))}
                            className="text-muted-foreground hover:text-rose-400 p-0.5 cursor-pointer"
                            title="Delete shared team view"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    ))}
                    {savedViews.map((sv) => (
                      <div
                        key={sv.id}
                        className="inline-flex items-center rounded-full border border-border bg-background/80 pl-2.5 pr-1 py-0.5 text-[11px] gap-1"
                      >
                        <button
                          type="button"
                          onClick={() => handleApplySavedView(sv)}
                          className="font-semibold hover:text-emerald-400 cursor-pointer"
                        >
                          {sv.name}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setSavedViews((prev) => prev.filter((item) => item.id !== sv.id))
                          }
                          className="text-muted-foreground hover:text-rose-400 p-0.5 cursor-pointer"
                          title="Remove saved view"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              </CardContent>
            </Card>
          )}

          {/* Bulk Segment Actions Strip — always visible so filtered count shows even at 0 */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-muted/25 px-3 py-2 text-xs">
            <div className="flex flex-wrap items-center gap-2 font-bold">
              <span>Queue Matching:</span>
              <Badge variant="outline" className="font-mono text-xs">
                {loadingD1SalesFeed ? 'Loading…' : `${bucketedLeads.length} lead${bucketedLeads.length === 1 ? '' : 's'}`}
              </Badge>
              <div className="flex items-center gap-1 ml-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 px-2 text-[11px]"
                  onClick={() => {
                    const base = monthFilter || cairoCurrentMonthKey();
                    const [y, m] = base.split('-').map(Number);
                    const dt = new Date(Date.UTC(y || 2026, (m || 1) - 2, 1));
                    setMonthFilter(`${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`);
                  }}
                >
                  ‹ Prev
                </Button>
                <Input
                  type="month"
                  value={monthFilter}
                  onChange={(e) => setMonthFilter(e.target.value)}
                  className="h-7 w-[136px] text-[11px] font-mono"
                  aria-label="Jump to lead month"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 px-2 text-[11px]"
                  onClick={() => {
                    const base = monthFilter || cairoCurrentMonthKey();
                    const [y, m] = base.split('-').map(Number);
                    const dt = new Date(Date.UTC(y || 2026, m || 1, 1));
                    setMonthFilter(`${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`);
                  }}
                >
                  Next ›
                </Button>
                {monthFilter ? (
                  <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-[11px]" onClick={() => setMonthFilter('')}>
                    All
                  </Button>
                ) : (
                  <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-[11px]" onClick={() => setMonthFilter(cairoCurrentMonthKey())}>
                    This Month
                  </Button>
                )}
              </div>
            </div>

            {bucketedLeads.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={handleExportSegmentCsv}
                  className="h-7 text-[11px]"
                >
                  <Download className="h-3 w-3 mr-1" /> Export CSV
                </Button>

                {activeBucket !== 'converted' && activeBucket !== 'out_of_selection' && (
                  <>
                    <BulkBlacklistButton
                      selectedIds={bucketedLeads.slice(0, 50).map((l) => l.id)}
                      selectedClients={bucketedLeads.slice(0, 50)}
                      className="h-7 text-[11px]"
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={bulkBusy}
                      onClick={() => void handleBulkOutOfSelection()}
                      className="h-7 text-[11px] border-slate-500/40 text-slate-300 hover:text-rose-400"
                    >
                      <Ban className="h-3 w-3 mr-1" /> Bulk Archive / DNC
                    </Button>
                  </>
                )}

                {canAssignLeads && salesReps.length > 0 && (
                  <div className="inline-flex items-center gap-1">
                    <Select value={bulkReassignRepId} onValueChange={setBulkReassignRepId}>
                      <SelectTrigger className="h-7 w-[140px] text-[11px]">
                        <SelectValue placeholder="Assign to Rep..." />
                      </SelectTrigger>
                      <SelectContent>
                        {salesReps.map((r) => (
                          <SelectItem key={r.id} value={r.id}>
                            {r.name || r.email}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={bulkBusy || !bulkReassignRepId}
                      onClick={() => void handleBulkReassign()}
                      className="h-7 text-[11px] border-purple-500/40 text-purple-300"
                    >
                      <UserPlus className="h-3 w-3 mr-1" /> Reassign
                    </Button>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Collapsible Interactive Charts */}
          {showCharts && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <Card>
                <CardHeader className="py-3 px-4">
                  <CardTitle className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                    Lead Slots Breakdown (Click a bar to open slot)
                  </CardTitle>
                </CardHeader>
                <CardContent className="h-48 px-2 pb-3">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={bucketChartData}>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                      <XAxis dataKey="name" tick={{ fontSize: 10 }} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11 }} width={32} />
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
                      <Bar
                        dataKey="count"
                        radius={[6, 6, 0, 0]}
                        cursor="pointer"
                        isAnimationActive={!litePerf}
                        onClick={(barData: any) => {
                          if (barData?.id) {
                            setRadarMode('none');
                            setActiveBucket(barData.id as SalesBucketId);
                          }
                        }}
                      >
                        {bucketChartData.map((entry) => (
                          <Cell key={entry.id} fill={entry.color} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="py-3 px-4">
                  <CardTitle className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                    7-Day Call Velocity &amp; Conversions
                  </CardTitle>
                </CardHeader>
                <CardContent className="h-48 px-2 pb-3">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={stats.last7DaysTrend}>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                      <XAxis dataKey="day" tick={{ fontSize: 11 }} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11 }} width={32} />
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
                      <Area
                        type="monotone"
                        dataKey="calls"
                        name="Calls"
                        stroke="#10b981"
                        fill="#10b981"
                        fillOpacity={0.2}
                        strokeWidth={2}
                        isAnimationActive={!litePerf}
                      />
                      <Area
                        type="monotone"
                        dataKey="conversions"
                        name="Conversions"
                        stroke="#f59e0b"
                        fill="#f59e0b"
                        fillOpacity={0.25}
                        strokeWidth={2}
                        isAnimationActive={!litePerf}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </CardContent>
              </Card>
            </div>
          )}

          {/* Calm 5 Primary Stage Tabs + More Lists Menu */}
          {(() => {
            const PRIMARY_BUCKETS: Array<{ id: SalesBucketId; label: string }> = [
              { id: 'fresh', label: 'New' },
              { id: 'following', label: 'Follow Up' },
              { id: 'no_answer', label: 'No Answer' },
              { id: 'expired_members', label: 'Expired Members' },
              { id: 'converted', label: 'Joined' },
            ];
            const EXTRA_BUCKETS: Array<{ id: SalesBucketId; label: string }> = [
              { id: 'walkin', label: 'Walk-Ins' },
              { id: 'rotated', label: 'Rotated' },
              { id: 'assigned_by_manager', label: 'Assigned by Manager' },
              { id: 'out_of_selection', label: 'Not Interested / Archived' },
            ];
            const activeExtra = EXTRA_BUCKETS.find((b) => radarMode === 'none' && activeBucket === b.id);
            return (
              <div data-tour="stage-tabs" className="relative flex flex-nowrap sm:flex-wrap overflow-x-auto pb-1 sm:pb-0 gap-2 no-scrollbar items-center">
                {PRIMARY_BUCKETS.map((bucket) => {
                  const isActive = radarMode === 'none' && activeBucket === bucket.id;
                  const count = effectiveBucketCounts[bucket.id] || 0;
                  return (
                    <button
                      key={bucket.id}
                      type="button"
                      onClick={() => {
                        setRadarMode('none');
                        setActiveBucket(bucket.id);
                        setShowMoreBuckets(false);
                      }}
                      className={`shrink-0 whitespace-nowrap px-3.5 py-2.5 min-h-[42px] rounded-xl border text-xs sm:text-sm font-bold flex items-center gap-2 transition-all cursor-pointer ${
                        isActive
                          ? 'bg-primary text-primary-foreground border-transparent shadow-sm'
                          : 'bg-card border-border text-muted-foreground hover:text-foreground hover:border-primary/40'
                      }`}
                    >
                      <span>{bucket.label}</span>
                      <Badge
                        variant="secondary"
                        className={`text-[10px] font-mono px-1.5 py-0 ${
                          isActive ? 'bg-black/20 text-white' : ''
                        }`}
                      >
                        {count.toLocaleString()}
                      </Badge>
                    </button>
                  );
                })}
                <DropdownMenu open={showMoreBuckets} onOpenChange={setShowMoreBuckets}>
                  <DropdownMenuTrigger
                    render={
                      <button
                        type="button"
                        className={`shrink-0 whitespace-nowrap px-3.5 py-2.5 min-h-[42px] rounded-xl border text-xs sm:text-sm font-bold flex items-center gap-1.5 transition-all cursor-pointer ${
                          activeExtra
                            ? 'bg-primary text-primary-foreground border-transparent shadow-sm'
                            : 'bg-card border-border text-muted-foreground hover:text-foreground hover:border-primary/40'
                        }`}
                      />
                    }
                  >
                    <span>{activeExtra ? activeExtra.label : 'More Lists'}</span>
                    {activeExtra && (
                      <Badge variant="secondary" className="text-[10px] font-mono px-1.5 py-0 bg-black/20 text-white">
                        {(effectiveBucketCounts[activeExtra.id] || 0).toLocaleString()}
                      </Badge>
                    )}
                    <ChevronDown className="h-3.5 w-3.5" />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" className="min-w-[230px]">
                    {EXTRA_BUCKETS.map((b) => {
                      const cnt = effectiveBucketCounts[b.id] || 0;
                      const isSel = radarMode === 'none' && activeBucket === b.id;
                      return (
                        <DropdownMenuItem
                          key={b.id}
                          onClick={() => {
                            setRadarMode('none');
                            setActiveBucket(b.id);
                            setShowMoreBuckets(false);
                          }}
                          className={`flex items-center justify-between gap-3 ${isSel ? 'font-bold text-primary' : ''}`}
                        >
                          <span>{b.label}</span>
                          <Badge variant="secondary" className="text-[10px] font-mono px-1.5 py-0">
                            {cnt.toLocaleString()}
                          </Badge>
                        </DropdownMenuItem>
                      );
                    })}
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            );
          })()}

          {/* 14-Day Expiring Renewals Rescue View */}
          {radarMode === 'renewals' ? (
            <div className="space-y-3">
              {radar.renewalsDue14d.map((member) => (
                <Card key={member.id} className="border-sky-500/35 bg-sky-500/[0.04]">
                  <CardContent className="p-4 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <a
                          href={buildMemberProfileHref(member.id)}
                          onClick={(e) => handleSpaAnchorClick(e, () => onOpenMemberProfile(member.id))}
                          title="Open member profile (Ctrl+Click for new tab)"
                          className="font-extrabold text-base text-foreground hover:underline no-underline"
                        >
                          {safeText(member.name, 'Member')}
                        </a>
                        <a
                          href={buildMemberProfileHref(member.id)}
                          onClick={(e) => handleSpaAnchorClick(e, () => onOpenMemberProfile(member.id))}
                          className="no-underline"
                        >
                          <Badge variant="outline" className="font-mono text-[10px] hover:border-primary">
                            #{safeText(member.memberId) || safeText(member.barcode) || member.id}
                          </Badge>
                        </a>
                        <a
                          href={buildMemberProfileHref(member.id)}
                          onClick={(e) => handleSpaAnchorClick(e, () => onOpenMemberProfile(member.id))}
                          title="View membership & expiry details"
                          className="no-underline"
                        >
                          <Badge className="bg-sky-500/15 text-sky-400 border-sky-500/30 text-[10px] hover:bg-sky-500/25 cursor-pointer">
                            Expires {safeFormatDate(member.membershipExpiry, 'MMM d, yyyy')}
                          </Badge>
                        </a>
                      </div>
                      <div className="text-xs text-muted-foreground mt-1">
                        {safeText(member.phone, 'No phone')} · {safeText(member.packageType, 'Membership')}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        className="h-8 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold"
                        onClick={() =>
                          openClickToCallModal({
                            clientId: member.id,
                            memberId: member.memberId,
                            name: member.name || 'Member',
                            phone: member.phone || '',
                            branch: member.branch,
                            packageType: member.packageType,
                            status: member.status,
                          })
                        }
                      >
                        <Phone className="h-3.5 w-3.5 mr-1" /> Call to Renew
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-8 text-xs text-emerald-400 border-emerald-500/40"
                        onClick={() => handleSendQuickWhatsApp(member, 'renewal_vip')}
                      >
                        <MessageCircle className="h-3.5 w-3.5 mr-1" /> Renewal VIP WhatsApp
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-8 text-xs"
                        onClick={() => onOpenMemberProfile(member.id)}
                      >
                        <ExternalLink className="h-3.5 w-3.5 mr-1" /> Profile
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          ) : queueViewMode === 'group_by' ? (
            /* Frappe-Style Grouped Pipeline View */
            <div className="space-y-3">
              {groupLeadsForView(bucketedLeads.slice(0, Math.max(visibleLimit, 90)), {
                groupBy: groupByField,
                resolveRepName: (id, fallback) =>
                  resolveUserDisplay(id, users, fallback || 'Unassigned'),
                resolveBucketLabel: (l) => {
                  const s = safeText(l.status, 'Lead');
                  if (isExpiredMemberForSales(l)) return 'Expired Members';
                  if (isOutOfSelectionLead(l)) return 'Archived / DNC';
                  const firstBucket = classifyLeadBuckets(l)[0] || 'fresh';
                  return SALES_BUCKET_META.find((m) => m.id === firstBucket)?.label || s;
                },
                maskRepNames: !canSeeAllSalesNumbers,
              }).map((grp) => (
                <Card key={grp.key}>
                  <CardHeader className="py-2.5 px-4 bg-muted/30 border-b border-border flex flex-row items-center justify-between">
                    <div className="text-xs font-bold flex items-center gap-2">
                      <Layers className="h-3.5 w-3.5 text-amber-400" />
                      <span>{grp.label}</span>
                      <Badge variant="outline" className="font-mono text-[10px]">
                        {grp.items.length}
                      </Badge>
                    </div>
                  </CardHeader>
                  <CardContent className="p-2 divide-y divide-border/60">
                    {grp.items.slice(0, 25).map((lead) => (
                      <div
                        key={lead.id}
                        className="py-2 px-2 flex flex-wrap items-center justify-between gap-2 text-xs hover:bg-muted/30 rounded"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <input
                            type="checkbox"
                            checked={selectedLeadIds.includes(lead.id)}
                            onChange={() => toggleSelectLead(lead.id)}
                            aria-label={`Select ${lead.name}`}
                          />
                          <button
                            type="button"
                            onClick={() => setWorkspaceLead(lead)}
                            className="font-bold text-foreground hover:text-primary hover:underline text-left truncate"
                          >
                            {lead.name || 'Unnamed Lead'}
                          </button>
                          <span className="font-mono text-muted-foreground text-[11px]">
                            {lead.phone || 'No phone'}
                          </span>
                          <Badge variant="outline" className="text-[10px]">
                            {lead.status}
                          </Badge>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-7 px-2 text-[10px] gap-1"
                            onClick={() => setWorkspaceLead(lead)}
                          >
                            <PanelRightOpen className="h-3 w-3 text-sky-400" /> Workspace
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            className="h-7 px-2 bg-emerald-600 hover:bg-emerald-700 text-white text-[10px]"
                            onClick={() => {
                              recordLastWorked(lead);
                              openClickToCallModal({
                                clientId: lead.id,
                                memberId: lead.memberId,
                                name: lead.name || 'Lead',
                                phone: lead.phone || '',
                                branch: lead.branch,
                                source: lead.source,
                                status: lead.status,
                              });
                            }}
                          >
                            <Phone className="h-3 w-3" />
                          </Button>
                        </div>
                      </div>
                    ))}
                  </CardContent>
                </Card>
              ))}
            </div>
          ) : queueViewMode === 'table' ? (
            /* Zoho Deals-Style Compact Table View with Due Flag Ribbons */
            <Card>
              <CardContent className="p-0">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-9 sticky left-0 z-20 bg-card">
                        <input
                          type="checkbox"
                          checked={
                            bucketedLeads.length > 0 &&
                            bucketedLeads.slice(0, visibleLimit).every((l) => selectedLeadIds.includes(l.id))
                          }
                          onChange={(e) => {
                            const sliceIds = bucketedLeads.slice(0, visibleLimit).map((l) => l.id);
                            setSelectedLeadIds(e.target.checked ? sliceIds : []);
                          }}
                          aria-label="Select visible rows"
                        />
                      </TableHead>
                      <TableHead className="text-xs sticky left-9 z-20 bg-card shadow-[2px_0_4px_-2px_rgba(0,0,0,0.3)] min-w-[180px]">Lead / Phone</TableHead>
                      <TableHead className="text-xs text-center">Status</TableHead>
                      <TableHead className="text-xs">Stage</TableHead>
                      <TableHead className="hidden xl:table-cell text-xs">Source</TableHead>
                      <TableHead className="hidden lg:table-cell text-xs">Sales Rep</TableHead>
                      <TableHead className="text-xs max-w-[260px]">Latest Note</TableHead>
                      <TableHead className="sticky right-0 z-20 bg-card shadow-[-2px_0_4px_-2px_rgba(0,0,0,0.3)] text-xs text-right w-14">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {bucketedLeads.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={8} className="text-center text-xs text-muted-foreground py-10">
                          {unifiedPipelinePool.length === 0
                            ? 'No leads are assigned to you yet. Ask your Sales Manager to assign leads to your queue.'
                            : 'No leads match this slot right now.'}
                        </TableCell>
                      </TableRow>
                    ) : (
                      bucketedLeads.slice(0, visibleLimit).map((lead) => {
                        const closeScore = scoreLeadCloseProbability(lead);
                        const latestNote = getLatestLeadNote(lead);
                        const rawRepLabel = lead.assignedTo
                          ? resolveUserDisplay(lead.assignedTo, users, lead.salesName || lead.salesRep || '')
                          : lead.salesName || lead.salesRep || 'Unassigned';
                        const repLabel = /^redgits-rep-/i.test(rawRepLabel)
                          ? rawRepLabel
                              .replace(/^redgits-rep-/i, '')
                              .replace(/[-_]+/g, ' ')
                              .replace(/\b\w/g, (ch) => ch.toUpperCase())
                          : rawRepLabel;
                        const cleanedNoteText = latestNote?.text
                          ? String(latestNote.text).replace(/^(\[[^\]]*\]\s*)+/, '').trim() || String(latestNote.text)
                          : '';
                        const isConverted = isConvertedLead(lead) && !isExpiredMemberForSales(lead);
                        const isExpiredMember = isExpiredMemberForSales(lead);
                        const isBusy = busyLeadId === lead.id;

                        return (
                          <TableRow key={lead.id}>
                            <TableCell className="w-9 sticky left-0 z-10 bg-card">
                              <input
                                type="checkbox"
                                checked={selectedLeadIds.includes(lead.id)}
                                onChange={() => toggleSelectLead(lead.id)}
                                aria-label={`Select ${lead.name}`}
                              />
                            </TableCell>
                            <TableCell className="text-xs sticky left-9 z-10 bg-card shadow-[2px_0_4px_-2px_rgba(0,0,0,0.3)] min-w-[180px]">
                              <a
                                href={buildMemberProfileHref(lead.id)}
                                onClick={(e) => {
                                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.button === 1) return;
                                  e.preventDefault();
                                  e.stopPropagation();
                                  setWorkspaceLead(lead);
                                }}
                                title="Open lead workspace (Ctrl+Click for full profile in new tab)"
                                className="text-sm font-bold text-foreground hover:underline no-underline block"
                              >
                                {lead.name || 'Unnamed Lead'}
                              </a>
                              {(() => {
                                const missing: string[] = [];
                                if (!String(lead.phone || '').trim()) missing.push('Phone');
                                if (!String(lead.source || '').trim()) missing.push('Source');
                                if (!String(lead.assignedTo || '').trim()) missing.push('Sales Rep');
                                if (missing.length === 0) return null;
                                return (
                                  <span
                                    title={`Incomplete: ${missing.join(', ')}`}
                                    className="inline-flex items-center mt-0.5 rounded-full border border-rose-500/40 bg-rose-500/10 px-1.5 py-0 text-[9px] font-bold text-rose-500"
                                  >
                                    Incomplete ({missing.join(', ')})
                                  </span>
                                );
                              })()}
                              <div className="text-xs font-mono text-muted-foreground">
                                {lead.phone || 'No phone'}
                                {(() => {
                                  const reg = formatCairoNoteDate(lead.createdAt || (lead as any).created_at);
                                  return reg ? <span className="ml-1.5 font-sans text-[10px] text-muted-foreground/80">· Reg {reg}</span> : null;
                                })()}
                              </div>
                              <div className="lg:hidden text-[10px] text-muted-foreground/90 mt-0.5 truncate">
                                Rep: {repLabel}
                              </div>
                            </TableCell>
                            <TableCell className="text-center">
                              {isExpiredMember ? (
                                <Badge className="bg-orange-500/15 text-orange-400 border-orange-500/35 text-[10px]">
                                  Expired
                                </Badge>
                              ) : isConverted ? (
                                <Badge className="bg-green-500/15 text-green-400 border-green-500/35 text-[10px]">
                                  Joined
                                </Badge>
                              ) : (
                                <Badge
                                  title={`Close score: ${closeScore.score}%`}
                                  className={`text-[10px] font-semibold ${
                                    closeScore.tier === 'hot'
                                      ? 'bg-rose-500/15 text-rose-400 border-rose-500/35'
                                      : closeScore.tier === 'warm'
                                      ? 'bg-amber-500/15 text-amber-400 border-amber-500/35'
                                      : 'bg-slate-500/15 text-slate-400 border-slate-500/35'
                                  }`}
                                >
                                  {closeScore.tier === 'hot'
                                    ? 'Hot Lead'
                                    : closeScore.tier === 'warm'
                                    ? 'Warm'
                                    : 'New'}
                                </Badge>
                              )}
                            </TableCell>
                            <TableCell className="text-xs">
                              <Badge variant="outline" className="text-[10px]">
                                {lead.stage || 'New'}
                              </Badge>
                            </TableCell>
                            <TableCell className="hidden xl:table-cell text-xs text-muted-foreground">
                              <SourceWithReferrerLink client={lead} sourceOverride={lead.source || undefined} compact />
                            </TableCell>
                            <TableCell className="hidden lg:table-cell text-xs font-medium">{repLabel}</TableCell>
                            <TableCell className="text-[11px] text-muted-foreground max-w-[260px]">
                              <div className="truncate" title={latestNote?.text || undefined}>
                                {cleanedNoteText || 'No notes yet'}
                              </div>
                              {(() => {
                                const meta = formatNoteMeta({ date: latestNote?.date, author: latestNote?.author });
                                return (
                                  <div className="text-[10px] text-muted-foreground/80 truncate" title={meta.title}>
                                    {meta.line}
                                  </div>
                                );
                              })()}
                            </TableCell>
                            <TableCell className="sticky right-0 z-10 bg-card shadow-[-2px_0_4px_-2px_rgba(0,0,0,0.3)] text-right w-14">
                              {(() => {
                                const waHref = lead.phone
                                  ? buildSmartSalesWhatsAppUrl(
                                      lead,
                                      isExpiredMember ? 'renewal_vip' : 'follow_up_offer',
                                      waLang,
                                      currentUser?.name || 'INZAN Team'
                                    )
                                  : null;
                                const waDisabledReason = !lead.phone
                                  ? 'No phone number on record'
                                  : 'Phone number cannot be formatted for WhatsApp';
                                return (
                                  <DropdownMenu>
                                    <DropdownMenuTrigger
                                      render={
                                        <Button
                                          type="button"
                                          size="sm"
                                          variant="ghost"
                                          className="h-9 w-9 min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 md:h-8 md:w-8 p-0"
                                          aria-label={`Actions for ${lead.name || 'lead'}`}
                                          title="Quick actions"
                                          onClick={(e) => e.stopPropagation()}
                                        />
                                      }
                                    >
                                      <MoreHorizontal className="h-4 w-4" />
                                    </DropdownMenuTrigger>
                                    <DropdownMenuContent align="end" className="min-w-[190px]">
                                      <DropdownMenuItem
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          setWorkspaceLead(lead);
                                        }}
                                      >
                                        <PanelRightOpen className="h-3.5 w-3.5 text-sky-400" />
                                        Add note / Workspace
                                      </DropdownMenuItem>
                                      <DropdownMenuItem
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          recordLastWorked(lead);
                                          openClickToCallModal({
                                            clientId: lead.id,
                                            memberId: lead.memberId,
                                            name: lead.name || 'Lead',
                                            phone: lead.phone || '',
                                            branch: lead.branch,
                                            source: lead.source,
                                            status: lead.status,
                                          });
                                        }}
                                      >
                                        <Phone className="h-3.5 w-3.5 text-emerald-400" />
                                        Call {lead.phone || ''}
                                      </DropdownMenuItem>
                                      {waHref ? (
                                        <DropdownMenuItem
                                          render={
                                            <a
                                              href={waHref}
                                              target="_blank"
                                              rel="noopener noreferrer"
                                              className="no-underline"
                                              onClick={(e) => {
                                                e.stopPropagation();
                                                recordLastWorked(lead);
                                              }}
                                            />
                                          }
                                        >
                                          <MessageCircle className="h-3.5 w-3.5 text-emerald-400" />
                                          WhatsApp
                                        </DropdownMenuItem>
                                      ) : (
                                        <DropdownMenuItem disabled title={waDisabledReason}>
                                          <MessageCircle className="h-3.5 w-3.5 text-muted-foreground" />
                                          WhatsApp ({waDisabledReason})
                                        </DropdownMenuItem>
                                      )}
                                      <DropdownMenuItem
                                        render={
                                          <a
                                            href={buildMemberProfileHref(lead.id)}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="no-underline"
                                            onClick={(e) => e.stopPropagation()}
                                          />
                                        }
                                      >
                                        <ExternalLink className="h-3.5 w-3.5 text-muted-foreground" />
                                        Open Profile (new tab)
                                      </DropdownMenuItem>
                                      {isExpiredMember && (
                                        <>
                                          <DropdownMenuSeparator />
                                          <DropdownMenuItem
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              recordLastWorked(lead);
                                              onConvertLead(lead);
                                            }}
                                          >
                                            <RotateCcw className="h-3.5 w-3.5 text-orange-400" />
                                            Renew{lead.membershipExpiry ? ` (${safeFormatDate(lead.membershipExpiry, 'MMM d, yy')})` : ''}
                                          </DropdownMenuItem>
                                        </>
                                      )}
                                      {!isConverted && !isExpiredMember && (
                                        <>
                                          <DropdownMenuSeparator />
                                          <DropdownMenuItem
                                            disabled={isBusy}
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              recordLastWorked(lead);
                                              onConvertLead(lead);
                                            }}
                                          >
                                            <Sparkles className="h-3.5 w-3.5 text-primary" />
                                            Convert
                                          </DropdownMenuItem>
                                          <DropdownMenuItem
                                            disabled={isBusy}
                                            className="text-rose-400 focus:text-rose-400"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              void handleQuickOutcome(lead, {
                                                stage: 'Lost',
                                                interest: 'Not Interested',
                                                outcome: 'Not Interested',
                                                outOfSelection: true,
                                                defaultNote: 'Archived / DNC',
                                              });
                                            }}
                                          >
                                            <Ban className="h-3.5 w-3.5" />
                                            Archive / DNC
                                          </DropdownMenuItem>
                                        </>
                                      )}
                                    </DropdownMenuContent>
                                  </DropdownMenu>
                                );
                              })()}
                            </TableCell>
                          </TableRow>
                        );
                      })
                    )}
                  </TableBody>
                </Table>
                {bucketedLeads.length > visibleLimit && (
                  <div className="flex justify-center p-3 border-t border-border">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setVisibleLimit((v) => v + 30)}
                    >
                      Show More ({bucketedLeads.length - visibleLimit} remaining)
                    </Button>
                  </div>
                )}
              </CardContent>
            </Card>
          ) : (
            /* Zero-Tab-Switching Lead Cards */
            <div className="space-y-3">
              {bucketedLeads.length === 0 ? (
                <Card>
                  <CardContent className="p-10 text-center text-sm text-muted-foreground">
                    {unifiedPipelinePool.length === 0
                      ? 'No leads are assigned to you yet. Ask your Sales Manager to assign leads to your queue.'
                      : 'No leads match this slot right now.'}
                    {unifiedPipelinePool.length > 0 && hideCalledToday &&
                      ' Try disabling "Hide Called Today" to view already-called leads.'}
                  </CardContent>
                </Card>
              ) : (
                bucketedLeads.slice(0, visibleLimit).map((lead) => {
                  const calledToday = isCalledToday(lead);
                  const latestNote = getLatestLeadNote(lead);
                  const closeScore = scoreLeadCloseProbability(lead);
                  const repLabel = lead.assignedTo
                    ? resolveUserDisplay(lead.assignedTo, users, lead.salesName || lead.salesRep || '')
                    : lead.salesName || lead.salesRep || 'Unassigned';
                  const followUpDate = (lead as any).nextFollowUpDate || lead.nextReminderDate || '';
                  const isBusy = busyLeadId === lead.id;
                  const isExpanded = expandedHistoryId === lead.id;
                  const cachedDetails = historyCache[lead.id];
                  const isConverted = isConvertedLead(lead) && !isExpiredMemberForSales(lead);
                  const isExpiredMember = isExpiredMemberForSales(lead);
                  const followUpExpiry = !isConverted
                    ? evaluateLeadFollowUpExpiry(lead, new Date(), salesPolicy)
                    : null;
                  const isDictating = dictatingLeadId === lead.id;

                  return (
                    <Card
                      key={lead.id}
                      id={`sales-lead-card-${lead.id}`}
                      className={`sales-card-perf border transition-all ${
                        calledToday
                          ? 'border-emerald-500/35 bg-emerald-500/[0.03]'
                          : 'border-border'
                      }`}
                    >
                      <CardContent className="p-4 space-y-3">
                        {/* Card Header Row */}
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                          <div className="space-y-1 min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <input
                                type="checkbox"
                                checked={selectedLeadIds.includes(lead.id)}
                                onChange={() => toggleSelectLead(lead.id)}
                                aria-label={`Select ${lead.name}`}
                                className="h-4 w-4 accent-primary cursor-pointer"
                              />
                              <a
                                href={buildMemberProfileHref(lead.id)}
                                onClick={(e) => handleSpaAnchorClick(e, () => onOpenMemberProfile(lead.id))}
                                title="Open profile (Ctrl+Click for new tab)"
                                className="text-base font-extrabold tracking-tight text-foreground hover:underline no-underline"
                              >
                                {lead.name || 'Unnamed Lead'}
                              </a>
                              {(() => {
                                const missing: string[] = [];
                                if (!String(lead.phone || '').trim()) missing.push('Phone');
                                if (!String(lead.source || '').trim()) missing.push('Source');
                                if (!String(lead.assignedTo || '').trim()) missing.push('Sales Rep');
                                if (missing.length === 0) return null;
                                return (
                                  <span
                                    title={`Incomplete: ${missing.join(', ')}`}
                                    className="inline-flex items-center mt-0.5 rounded-full border border-rose-500/40 bg-rose-500/10 px-1.5 py-0 text-[9px] font-bold text-rose-500"
                                  >
                                    Incomplete ({missing.join(', ')})
                                  </span>
                                );
                              })()}
                              <a
                                href={buildMemberProfileHref(lead.id)}
                                onClick={(e) => handleSpaAnchorClick(e, () => onOpenMemberProfile(lead.id))}
                                className="no-underline"
                              >
                                <Badge variant="outline" className="text-[10px] font-mono hover:border-primary">
                                  {safeText(lead.memberId)
                                    ? `#${safeText(lead.memberId)}`
                                    : safeText(lead.leadId)
                                    ? `L-${safeText(lead.leadId)}`
                                    : 'Lead'}
                                </Badge>
                              </a>
                              {isExpiredMember && (
                                <a
                                  href={buildMemberProfileHref(lead.id)}
                                  onClick={(e) => handleSpaAnchorClick(e, () => onOpenMemberProfile(lead.id))}
                                  title="Open expired member profile (Ctrl+Click for new tab)"
                                  className="no-underline"
                                >
                                  <Badge className="bg-orange-500/15 text-orange-400 border-orange-500/35 text-[10px] font-bold gap-1 hover:bg-orange-500/25 cursor-pointer">
                                    <RotateCcw className="h-3 w-3" />
                                    Expired{lead.membershipExpiry ? ` ${safeFormatDate(lead.membershipExpiry, 'MMM d, yy')}` : ''}
                                  </Badge>
                                </a>
                              )}
                              {!isConverted && !isExpiredMember && (
                                <Badge
                                  title={closeScore.reasons.join(' · ')}
                                  className={`text-[10px] font-bold ${
                                    closeScore.tier === 'hot'
                                      ? 'bg-rose-500/15 text-rose-400 border-rose-500/35'
                                      : closeScore.tier === 'warm'
                                      ? 'bg-amber-500/15 text-amber-400 border-amber-500/35'
                                      : 'bg-slate-500/15 text-slate-400 border-slate-500/35'
                                  }`}
                                >
                                  {closeScore.tier === 'hot'
                                    ? 'Hot Lead'
                                    : closeScore.tier === 'warm'
                                    ? 'Warm'
                                    : 'New'}
                                </Badge>
                              )}
                              {safeText(lead.source) && (
                                <SourceWithReferrerLink client={lead} sourceOverride={safeText(lead.source)} compact />
                              )}
                              <BlacklistQuickButton client={lead} compact />
                              {safeText(lead.stage) && (
                                <Badge variant="outline" className="text-[10px]">
                                  {safeText(lead.stage)}
                                </Badge>
                              )}
                              {safeText((lead as any).assignedBy) && safeText((lead as any).assignedBy) !== 'System' && (
                                <Badge className="bg-purple-500/15 text-purple-300 border-purple-500/30 text-[10px]">
                                  Assigned by {safeText((lead as any).assignedBy)}
                                </Badge>
                              )}
                              {calledToday ? (
                                <Badge className="bg-emerald-500/15 text-emerald-400 border-emerald-500/30 text-[10px]">
                                  Called Today
                                </Badge>
                              ) : (
                                <Badge className="bg-amber-500/15 text-amber-400 border-amber-500/30 text-[10px]">
                                  Not Called Today
                                </Badge>
                              )}
                              {followUpExpiry?.isWarningDue && (
                                <Badge
                                  title={`You haven't added a comment on this record for ${followUpExpiry.daysSinceLastComment} days! Add a comment within ${followUpExpiry.daysRemaining} days or it will be automatically unassigned.`}
                                  className="bg-amber-500/20 text-amber-300 border-amber-500/50 text-[10px] font-bold animate-pulse"
                                >
                                  ⚠️ 1.5m No Comment ({followUpExpiry.daysSinceLastComment}d · {followUpExpiry.daysRemaining}d to Unassign)
                                </Badge>
                              )}
                              {followUpExpiry?.isOwnershipExpired && (
                                <Badge
                                  title="No comment logged in over 60 days — automatically unassigned / eligible for redistribution"
                                  className="bg-red-500/15 text-red-400 border-red-500/35 text-[10px] font-bold"
                                >
                                  Auto-Unassign Due ({followUpExpiry.daysSinceLastComment}d · Reassignable)
                                </Badge>
                              )}
                              {!lead.assignedTo && Boolean((lead as any).autoUnassignedAt) && (
                                <Badge
                                  title={`Auto-unassigned due to 2+ months with no comment${(lead as any).previousSalesName ? ` (prev: ${(lead as any).previousSalesName})` : ''}`}
                                  className="bg-rose-500/15 text-rose-300 border-rose-500/35 text-[10px] font-bold"
                                >
                                  Auto-Unassigned{(lead as any).previousSalesName ? ` · Prev: ${(lead as any).previousSalesName}` : ''}
                                </Badge>
                              )}
                              {followUpExpiry?.isReminderDue && (
                                <Badge
                                  title="Referral/Invitation lead >60 days without a comment — ownership stays yours, follow-up reminder only"
                                  className="bg-amber-500/15 text-amber-300 border-amber-500/40 text-[10px] font-bold"
                                >
                                  Ref/Invite Reminder ({followUpExpiry.daysSinceLastComment}d · Stays Yours)
                                </Badge>
                              )}
                              {followUpExpiry?.status === 'active' && followUpExpiry.daysRemaining <= 14 && (
                                <Badge
                                  variant="outline"
                                  title="Logging any comment (including No Answer or Not Interested) resets the 60-day clock"
                                  className="border-amber-500/40 text-amber-400 text-[10px] font-semibold"
                                >
                                  60d Clock: {followUpExpiry.daysRemaining}d left
                                </Badge>
                              )}
                            </div>

                            <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                              <span className="font-mono font-semibold text-foreground">
                                {safeText(lead.phone, 'No phone')}
                              </span>
                              <span className="inline-flex items-center gap-1">
                                <UserCheck className="h-3 w-3" /> {repLabel}
                              </span>
                              {lead.createdAt && (
                                <span>Created: {safeFormatDate(lead.createdAt, 'MMM d, yyyy')}</span>
                              )}
                              {followUpDate && (
                                <span className="text-amber-400 font-semibold inline-flex items-center gap-1">
                                  <Calendar className="h-3 w-3" />
                                  Follow-up: {safeFormatDate(followUpDate, 'MMM d')}
                                </span>
                              )}
                            </div>

                            {!isConverted && !isExpiredMember && (
                              <div className="pt-1">
                                <FiveTouchCadenceNodes lead={lead} policy={salesPolicy} />
                              </div>
                            )}
                          </div>

                          {/* Direct Dial / WhatsApp / Copilot / Tour / Profile */}
                          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="h-8 px-2.5 text-xs font-bold border-sky-500/40 text-sky-400 hover:bg-sky-500/10"
                              onClick={() => setWorkspaceLead(lead)}
                            >
                              <PanelRightOpen className="h-3.5 w-3.5 mr-1" /> Workspace
                            </Button>
                            {!isConverted && !isExpiredMember && (
                              <>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  className="h-8 px-2.5 text-xs font-bold border-amber-500/40 text-amber-400 hover:bg-amber-500/10"
                                  onClick={() => setCopilotLead(lead)}
                                >
                                  <Sparkles className="h-3.5 w-3.5 mr-1" /> Copilot
                                </Button>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  className="h-8 px-2.5 text-xs font-bold border-purple-500/40 text-purple-400 hover:bg-purple-500/10"
                                  onClick={() => setTourLead(lead)}
                                >
                                  <Footprints className="h-3.5 w-3.5 mr-1" /> 3-Act Tour
                                </Button>
                              </>
                            )}
                            <Button
                              type="button"
                              size="sm"
                              className="h-8 px-3 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs gap-1.5"
                              onClick={() => {
                                recordLastWorked(lead);
                                openClickToCallModal({
                                  clientId: lead.id,
                                  memberId: lead.memberId,
                                  name: lead.name || 'Lead',
                                  phone: lead.phone || '',
                                  branch: lead.branch,
                                  source: lead.source,
                                  status: lead.status,
                                });
                              }}
                            >
                              <Phone className="h-3.5 w-3.5" /> Call
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="h-8 px-2.5 text-xs font-semibold text-emerald-500 border-emerald-500/40 hover:bg-emerald-500/10"
                              onClick={() => onOpenWhatsApp(lead)}
                            >
                              <MessageCircle className="h-3.5 w-3.5 mr-1" /> WhatsApp
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="h-8 px-2.5 text-xs"
                              onClick={() => handleToggleHistory(lead.id)}
                            >
                              <History className="h-3.5 w-3.5 mr-1" />
                              History
                              {isExpanded ? (
                                <ChevronUp className="h-3.5 w-3.5 ml-1" />
                              ) : (
                                <ChevronDown className="h-3.5 w-3.5 ml-1" />
                              )}
                            </Button>
                            {isConverted && (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="h-8 px-2.5 text-xs"
                                onClick={() => onOpenMemberProfile(lead.id)}
                              >
                                <ExternalLink className="h-3.5 w-3.5 mr-1" /> Member Profile
                              </Button>
                            )}
                          </div>
                        </div>

                        {/* Latest Note / Comment Shown Directly On Card */}
                        <div className="rounded-xl border border-border/70 bg-muted/30 px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2">
                          <div className="min-w-0">
                            <span className="font-bold uppercase tracking-wider text-[10px] text-amber-400 mr-2">
                              Latest Note:
                            </span>
                            {latestNote ? (
                              <span className="text-foreground/90">
                                {safeText(latestNote.text)}
                                {(() => {
                                  const meta = formatNoteMeta({ date: latestNote.date, author: latestNote.author });
                                  return (
                                    <span className="block text-[10px] text-muted-foreground mt-0.5 truncate" title={meta.title}>
                                      {meta.line}
                                    </span>
                                  );
                                })()}
                              </span>
                            ) : (
                              <span className="text-muted-foreground italic">
                                No call notes logged yet.
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Inline 1-Click Quick-Log Row + Voice Dictation + Smart WhatsApp Chips */}
                        {!isConverted && (
                          <div className="space-y-2 pt-0.5">
                            <div className="flex flex-col sm:flex-row gap-2">
                              <Input
                                value={noteDrafts[lead.id] || ''}
                                onChange={(e) =>
                                  setNoteDrafts((prev) => ({ ...prev, [lead.id]: e.target.value }))
                                }
                                placeholder="Type quick call note directly here..."
                                className="h-8 text-xs flex-1"
                              />
                              <div className="flex items-center gap-1.5 sm:contents">
                                <Button
                                  type="button"
                                  size="sm"
                                  variant={isDictating ? 'destructive' : 'outline'}
                                  onClick={() => handleToggleVoiceDictation(lead.id)}
                                  className="h-8 px-2.5 text-xs font-bold shrink-0"
                                  title={`Dictate note (${waLang.toUpperCase()})`}
                                >
                                  {isDictating ? (
                                    <>
                                      <MicOff className="h-3.5 w-3.5 mr-1 animate-pulse" /> Stop
                                    </>
                                  ) : (
                                    <>
                                      <Mic className="h-3.5 w-3.5 mr-1 text-emerald-400" /> Voice
                                    </>
                                  )}
                                </Button>
                                <Input
                                  type="date"
                                  value={followUpDrafts[lead.id] || ''}
                                  onChange={(e) =>
                                    setFollowUpDrafts((prev) => ({
                                      ...prev,
                                      [lead.id]: e.target.value,
                                    }))
                                  }
                                  className="h-8 text-xs flex-1 min-w-0 sm:w-40 sm:flex-none"
                                  title="Next follow-up date"
                                />
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  disabled={isBusy}
                                  onClick={() => handleSaveStandaloneNote(lead)}
                                  className="h-8 px-2.5 text-xs font-semibold shrink-0"
                                >
                                  Save Note
                                </Button>
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5">
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={isBusy}
                                className="h-7 px-2.5 text-[11px] font-bold border-sky-500/40 text-sky-400 hover:bg-sky-500/10"
                                onClick={() =>
                                  handleQuickOutcome(lead, {
                                    stage: 'Follow Up',
                                    outcome: 'Interested',
                                    defaultNote: 'Answered — Follow Up scheduled',
                                    followUpDays: 1,
                                  })
                                }
                              >
                                Answered → Follow Up
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={isBusy}
                                className="h-7 px-2.5 text-[11px] font-bold border-rose-500/40 text-rose-400 hover:bg-rose-500/10"
                                onClick={() =>
                                  handleQuickOutcome(lead, {
                                    stage: 'Contacted',
                                    category: 'No answer',
                                    outcome: 'Not Answered',
                                    defaultNote: 'No Answer',
                                  })
                                }
                              >
                                No Answer
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={isBusy}
                                className="h-7 px-2.5 text-[11px] font-bold border-amber-500/40 text-amber-400 hover:bg-amber-500/10"
                                onClick={() =>
                                  handleQuickOutcome(lead, {
                                    stage: 'Follow Up',
                                    outcome: 'Interested',
                                    defaultNote: 'Callback Tomorrow',
                                    followUpDays: 1,
                                  })
                                }
                              >
                                Callback Tomorrow
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={isBusy}
                                className="h-7 px-2.5 text-[11px] font-bold border-purple-500/40 text-purple-400 hover:bg-purple-500/10"
                                onClick={() =>
                                  handleQuickOutcome(lead, {
                                    stage: 'Trial',
                                    outcome: 'Scheduled Trial',
                                    defaultNote: 'Walk-In / Trial Booked',
                                    followUpDays: 1,
                                  })
                                }
                              >
                                Book Trial / Visit
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                disabled={isBusy}
                                className="h-7 px-3 text-[11px] font-extrabold bg-emerald-600 hover:bg-emerald-700 text-white"
                                onClick={() => {
                                  recordLastWorked(lead);
                                  onConvertLead(lead);
                                }}
                              >
                                <Sparkles className="h-3 w-3 mr-1" /> Convert / Sell
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={isBusy}
                                className="h-7 px-2.5 text-[11px] font-bold border-slate-500/40 text-slate-300 hover:bg-slate-500/15"
                                onClick={() =>
                                  handleQuickOutcome(lead, {
                                    stage: 'Lost',
                                    interest: 'Not Interested',
                                    outcome: 'Rejected',
                                    outOfSelection: true,
                                    defaultNote: 'Archived / DNC',
                                  })
                                }
                              >
                                <Ban className="h-3 w-3 mr-1" /> Archive / DNC
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                disabled={isBusy}
                                className="h-7 px-2 text-[11px] text-muted-foreground hover:text-rose-400"
                                onClick={() =>
                                  handleQuickOutcome(lead, {
                                    stage: 'Lost',
                                    interest: 'Not Interested',
                                    outcome: 'Rejected',
                                    defaultNote: 'Not Interested',
                                  })
                                }
                              >
                                <XCircle className="h-3 w-3 mr-1" /> Not Interested
                              </Button>
                            </div>

                            {/* 1-Click Smart WhatsApp Templates */}
                            <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[10px]">
                              <span className="uppercase tracking-wider font-bold text-muted-foreground">
                                Smart WA ({waLang.toUpperCase()}):
                              </span>
                              <button
                                type="button"
                                onClick={() => handleSendQuickWhatsApp(lead, 'missed_call')}
                                className="px-2 py-0.5 rounded-md border border-emerald-500/30 bg-emerald-500/5 text-emerald-400 hover:bg-emerald-500/15 font-semibold cursor-pointer"
                              >
                                Missed Call
                              </button>
                              <button
                                type="button"
                                onClick={() => handleSendQuickWhatsApp(lead, 'vip_tour')}
                                className="px-2 py-0.5 rounded-md border border-emerald-500/30 bg-emerald-500/5 text-emerald-400 hover:bg-emerald-500/15 font-semibold cursor-pointer"
                              >
                                VIP Tour Invite
                              </button>
                              <button
                                type="button"
                                onClick={() => handleSendQuickWhatsApp(lead, 'follow_up_offer')}
                                className="px-2 py-0.5 rounded-md border border-emerald-500/30 bg-emerald-500/5 text-emerald-400 hover:bg-emerald-500/15 font-semibold cursor-pointer"
                              >
                                Follow-Up Offer
                              </button>
                            </div>
                          </div>
                        )}

                        {/* Inline Expandable Full History Drawer */}
                        {isExpanded && (
                          <div className="rounded-xl border border-border bg-background/70 p-3 space-y-2 text-xs">
                            <div className="font-bold uppercase tracking-wider text-[10px] text-muted-foreground">
                              Full Call &amp; Comment History
                            </div>
                            {cachedDetails?.loading ? (
                              <div className="text-muted-foreground py-2">Loading history...</div>
                            ) : (
                              <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
                                {[
                                  ...(cachedDetails?.interactions || lead.interactions || []).map(
                                    (i: any) => ({
                                      kind: 'interaction',
                                      date: i.date,
                                      author: i.author || i.outcome || 'Call',
                                      text: `[${i.type || 'Call'} · ${i.outcome || ''}] ${i.notes || ''}`.trim(),
                                    })
                                  ),
                                  ...(cachedDetails?.comments || lead.comments || []).map((c: any) => ({
                                    kind: 'comment',
                                    date: c.date,
                                    author: c.author || 'Staff',
                                    text: c.text || '',
                                  })),
                                ]
                                  .sort(
                                    (a, b) =>
                                      (toValidDate(b.date)?.getTime() || 0) -
                                      (toValidDate(a.date)?.getTime() || 0)
                                  )
                                  .slice(0, 15)
                                  .map((entry, idx) => (
                                    <div
                                      key={idx}
                                      className="rounded-lg bg-muted/40 px-2.5 py-1.5 flex items-start justify-between gap-2"
                                    >
                                      <div className="min-w-0">
                                        <span className="font-semibold text-foreground inline-flex items-center gap-1 mr-1.5">
                                          <User className="h-3 w-3" /> {entry.author}:
                                        </span>
                                        <span className="text-foreground/90">{entry.text}</span>
                                      </div>
                                      <span className="text-[10px] text-muted-foreground shrink-0">
                                        {safeFormatDate(entry.date, 'MMM d, h:mm a')}
                                      </span>
                                    </div>
                                  ))}
                                {(cachedDetails?.interactions?.length || 0) === 0 &&
                                  (cachedDetails?.comments?.length || 0) === 0 &&
                                  !lead.interactions?.length &&
                                  !lead.comments?.length && (
                                    <div className="text-muted-foreground italic">
                                      No additional history records found.
                                    </div>
                                  )}
                              </div>
                            )}
                          </div>
                        )}
                      </CardContent>
                    </Card>
                  );
                })
              )}

              {bucketedLeads.length > visibleLimit && (
                <div className="flex justify-center pt-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setVisibleLimit((v) => v + 30)}
                  >
                    Show More ({bucketedLeads.length - visibleLimit} remaining)
                  </Button>
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* Floating Multi-Select Bulk Action Bar */}
      {selectedLeadIds.length > 0 && (
        <div className="fixed bottom-20 md:bottom-4 left-1/2 -translate-x-1/2 z-50 max-w-[calc(100vw-1rem)] flex flex-wrap items-center gap-2 rounded-2xl border border-primary/40 bg-background/95 backdrop-blur-md shadow-2xl px-4 py-2.5 text-xs">
          <Badge className="bg-primary text-primary-foreground font-mono">
            {selectedLeadIds.length} Selected
          </Badge>
          <Button
            type="button"
            size="sm"
            className="h-8 text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white gap-1"
            onClick={handleLaunchSelectedDialer}
          >
            <Phone className="h-3.5 w-3.5" /> Queue in PowerDialer
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-8 text-xs gap-1"
            disabled={bulkBusy}
            onClick={() => void handleBulkCreateFollowUpTasks()}
          >
            <CalendarCheck2 className="h-3.5 w-3.5 text-sky-400" /> Bulk Create Task
          </Button>
          <div className="inline-flex items-center gap-1">
            <Select value={bulkStageValue} onValueChange={setBulkStageValue}>
              <SelectTrigger className="h-8 w-[135px] text-xs" aria-label="Bulk update stage">
                <SelectValue placeholder="Update Stage..." />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="New">New</SelectItem>
                <SelectItem value="Trial">Int. &amp; Trial</SelectItem>
                <SelectItem value="Follow Up">Follow Up</SelectItem>
                <SelectItem value="Lost">Lost</SelectItem>
              </SelectContent>
            </Select>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={bulkBusy || !bulkStageValue}
              onClick={async () => {
                if (!bulkStageValue || selectedLeadIds.length === 0) return;
                setBulkBusy(true);
                try {
                  for (const id of selectedLeadIds) {
                    await updateClient(id, { stage: bulkStageValue as LeadStage });
                  }
                  const stageLabel = bulkStageValue === 'Trial' ? 'Int. & Trial' : bulkStageValue;
                  toast.success(`Updated stage to ${stageLabel} for ${selectedLeadIds.length} lead(s).`);
                  setBulkStageValue('');
                  setSelectedLeadIds([]);
                } catch (err: any) {
                  toast.error(err?.message || 'Failed to update stage for selected leads.');
                } finally {
                  setBulkBusy(false);
                }
              }}
              className="h-8 text-xs border-sky-500/40 text-sky-300"
            >
              Apply Stage
            </Button>
          </div>
          {canAssignLeads && (
            <div className="inline-flex items-center gap-1">
              <Select value={bulkReassignRepId} onValueChange={setBulkReassignRepId}>
                <SelectTrigger className="h-8 w-[155px] text-xs" aria-label="Assign or transfer selected leads">
                  <SelectValue placeholder="Assign / Transfer..." />
                </SelectTrigger>
                <SelectContent className="max-h-72">
                  <SelectItem value="unassigned">Unassigned</SelectItem>
                  {salesReps.map((r) => (
                    <SelectItem key={r.id} value={r.id}>
                      {r.name || r.email}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={bulkBusy || !bulkReassignRepId}
                onClick={async () => {
                  if (!bulkReassignRepId || selectedLeadIds.length === 0) return;
                  const isRep = currentUser?.role === 'rep';
                  const isUnassigned = bulkReassignRepId === 'unassigned';
                  const targetRep = isUnassigned ? null : salesReps.find((r) => r.id === bulkReassignRepId);
                  if (!isUnassigned && !targetRep) return;
                  setBulkBusy(true);
                  let updated = 0;
                  try {
                    const nowIso = new Date().toISOString();
                    for (const id of selectedLeadIds) {
                      const existing = selectedLeadsList.find((l) => l.id === id) || clients.find((c) => c.id === id);
                      if (isRep && existing?.assignedTo) continue;
                      if (isUnassigned) {
                        await updateClient(id, {
                          assignedTo: '',
                          salesRep: undefined,
                          salesName: undefined,
                          assignedAt: undefined,
                          transferredAt: undefined,
                          assignedBy: currentUser?.name || currentUser?.id || 'Manager',
                        } as any);
                      } else if (targetRep) {
                        const repDisplay = targetRep.name || targetRep.email;
                        await updateClient(id, {
                          assignedTo: targetRep.id,
                          salesRep: repDisplay,
                          salesName: repDisplay,
                          assignedAt: nowIso,
                          transferredAt: nowIso,
                          assignedBy: currentUser?.name || currentUser?.id || 'Manager',
                        } as any);
                      }
                      updated += 1;
                    }
                    toast.success(
                      isUnassigned
                        ? `Unassigned ${updated} lead(s).`
                        : `Assigned ${updated} lead(s) to ${targetRep?.name || targetRep?.email}.`
                    );
                    setBulkReassignRepId('');
                    setSelectedLeadIds([]);
                  } catch (err: any) {
                    toast.error(err?.message || `Updated ${updated} lead(s) before error.`);
                  } finally {
                    setBulkBusy(false);
                  }
                }}
                className="h-8 text-xs border-purple-500/40 text-purple-300"
              >
                <UserPlus className="h-3.5 w-3.5 mr-1" /> Assign / Transfer
              </Button>
            </div>
          )}
          {canDeleteRecords && (
            <Button
              type="button"
              size="sm"
              variant="destructive"
              disabled={bulkBusy}
              onClick={() => setIsBulkDeleteDialogOpen(true)}
              className="h-8 text-xs"
            >
              <Trash2 className="h-3.5 w-3.5 mr-1" /> Delete Selected
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-8 text-xs text-muted-foreground"
            onClick={() => setSelectedLeadIds([])}
          >
            Clear
          </Button>
        </div>
      )}
      <ConfirmDialog
        isOpen={isBulkDeleteDialogOpen}
        onOpenChange={setIsBulkDeleteDialogOpen}
        title="Delete Multiple Leads"
        description={`Are you sure you want to delete ${selectedLeadIds.length} selected lead(s)? This action cannot be undone.`}
        variant="destructive"
        confirmText="Delete All Selected"
        onConfirm={async () => {
          setBulkBusy(true);
          try {
            const count = selectedLeadIds.length;
            await deleteMultipleClients(selectedLeadIds);
            toast.success(`Deleted ${count} lead(s).`);
            setSelectedLeadIds([]);
          } catch (err: any) {
            toast.error(err?.message || 'Failed to delete selected leads.');
          } finally {
            setBulkBusy(false);
          }
        }}
      />
      {/* Sticky mobile bottom tab bar (320px–767px) with safe-area padding & 44px+ tap targets */}
      <nav
        aria-label="Sales Hub mobile navigation"
        className="md:hidden fixed bottom-0 inset-x-0 z-30 border-t border-border bg-card/95 backdrop-blur-xl pb-[env(safe-area-inset-bottom,0px)]"
      >
        <div className="grid grid-cols-4 gap-0.5 px-1 py-1">
          <button
            type="button"
            onClick={() => selectWorkspaceTab('queue')}
            className={`min-h-[44px] flex flex-col items-center justify-center rounded-lg text-[10px] font-bold transition-colors ${
              workspaceTab === 'queue' ? 'bg-primary/15 text-primary' : 'text-muted-foreground'
            }`}
          >
            <LayoutList className="h-4 w-4 mb-0.5" />
            Queue
          </button>
          <button
            type="button"
            onClick={() => {
              setDialerInitialSource('current');
              setDialerOpen(true);
            }}
            className="min-h-[44px] flex flex-col items-center justify-center rounded-lg text-[10px] font-bold text-emerald-400"
          >
            <Zap className="h-4 w-4 mb-0.5" />
            Dialer
          </button>
          <button
            type="button"
            onClick={() => selectWorkspaceTab('members')}
            className={`min-h-[44px] flex flex-col items-center justify-center rounded-lg text-[10px] font-bold transition-colors ${
              workspaceTab === 'members' ? 'bg-primary/15 text-primary' : 'text-muted-foreground'
            }`}
          >
            <Users className="h-4 w-4 mb-0.5" />
            Members
          </button>
          <button
            type="button"
            onClick={() => setMoreToolsOpen(true)}
            className="min-h-[44px] flex flex-col items-center justify-center rounded-lg text-[10px] font-bold text-muted-foreground"
          >
            <MoreHorizontal className="h-4 w-4 mb-0.5" />
            More
          </button>
        </div>
      </nav>
    </div>
  );
});

export default SalesCommandCenter;
