import React, { useMemo, useRef, useState } from 'react';
import {
  CalendarCheck2,
  GripVertical,
  ArrowRight,
  Ban,
  Columns3,
  Flame,
  Footprints,
  MessageCircle,
  PanelRightOpen,
  Phone,
  Pin,
  Sparkles,
  FileText,
  SkipForward,
  Loader2,
  X,
  History,
  ChevronDown,
  ChevronUp,
  Clock,
} from 'lucide-react';
import type { Client } from '../../types';
import type { SalesPinnedNote, SalesTask } from '../../utils/frappeSalesSuite';
import {
  collectLeadKanbanHistory,
  formatKanbanHistoryTimestamp,
  KANBAN_QUICK_NOTE_CHIPS,
  type KanbanMoveNoteOptions,
  type KanbanTargetStage,
} from '../../utils/kanbanMoveLog';
import {
  isConvertedLead,
  isOutOfSelectionLead,
} from '../../utils/salesPipelineBuckets';
import { scoreLeadCloseProbability } from '../../utils/salesIntelligence';
import type { SalesPolicySettings } from '../../utils/salesPolicyEngine';
import { buildMemberProfileHref, handleSpaAnchorClick } from '../../utils/memberLink';
import { FiveTouchCadenceNodes } from './FiveTouchCadenceNodes';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

export type KanbanColumnId =
  | 'fresh'
  | 'callback'
  | 'following'
  | 'trial'
  | 'no_answer'
  | 'converted'
  | 'out_of_selection';

export type { KanbanMoveNoteOptions, KanbanTargetStage };

interface SalesKanbanBoardProps {
  leads: Client[];
  avgDealSizeLe: number;
  repName: string;
  lang: 'ar' | 'en';
  busyLeadId: string | null;
  onAdvanceStage: (
    lead: Client,
    targetStage: KanbanTargetStage,
    options?: KanbanMoveNoteOptions
  ) => Promise<void>;
  onConvertLead: (lead: Client) => void;
  onCallLead: (lead: Client) => void;
  onOpenWhatsApp: (lead: Client) => void;
  salesPolicy?: SalesPolicySettings;
  tasks?: SalesTask[];
  notes?: SalesPinnedNote[];
  historyCache?: Record<string, { comments: any[]; interactions: any[]; loading: boolean }>;
  onLoadLeadHistory?: (leadId: string) => void;
  onOpenCopilot?: (lead: Client) => void;
  onOpenTour?: (lead: Client) => void;
  onOpenWorkspace?: (lead: Client) => void;
  onOpenMemberProfile?: (clientId: string) => void;
}

const COLUMNS: Array<{
  id: KanbanColumnId;
  title: string;
  stagePct: string;
  topStripClass: string;
  accentBorder: string;
  badgeClass: string;
  nextLabel?: string;
  nextStage?: 'Follow Up' | 'Trial' | 'CONVERT';
}> = [
  {
    id: 'fresh',
    title: 'Fresh / New',
    stagePct: '15%',
    topStripClass: 'bg-emerald-500',
    accentBorder: 'border-emerald-500/40',
    badgeClass: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30',
    nextLabel: 'Follow Up',
    nextStage: 'Follow Up',
  },
  {
    id: 'callback',
    title: 'Call Back',
    stagePct: '30%',
    topStripClass: 'bg-amber-500',
    accentBorder: 'border-amber-500/40',
    badgeClass: 'bg-amber-500/15 text-amber-400 border-amber-500/30',
    nextLabel: 'Follow Up',
    nextStage: 'Follow Up',
  },
  {
    id: 'following',
    title: 'Following Up',
    stagePct: '40%',
    topStripClass: 'bg-cyan-500',
    accentBorder: 'border-cyan-500/40',
    badgeClass: 'bg-cyan-500/15 text-cyan-400 border-cyan-500/30',
    nextLabel: 'Book Trial',
    nextStage: 'Trial',
  },
  {
    id: 'trial',
    title: 'Trial / Walk-In',
    stagePct: '70%',
    topStripClass: 'bg-purple-500',
    accentBorder: 'border-purple-500/40',
    badgeClass: 'bg-purple-500/15 text-purple-300 border-purple-500/30',
    nextLabel: 'Convert / Sell',
    nextStage: 'CONVERT',
  },
  {
    id: 'no_answer',
    title: 'No Answer',
    stagePct: '10%',
    topStripClass: 'bg-rose-500',
    accentBorder: 'border-rose-500/40',
    badgeClass: 'bg-rose-500/15 text-rose-400 border-rose-500/30',
    nextLabel: 'Follow Up',
    nextStage: 'Follow Up',
  },
  {
    id: 'converted',
    title: 'Converted',
    stagePct: '100%',
    topStripClass: 'bg-green-500',
    accentBorder: 'border-green-500/40',
    badgeClass: 'bg-green-500/15 text-green-400 border-green-500/30',
  },
  {
    id: 'out_of_selection',
    title: 'Out of Selection',
    stagePct: '0%',
    topStripClass: 'bg-slate-500',
    accentBorder: 'border-slate-500/40',
    badgeClass: 'bg-slate-500/15 text-slate-300 border-slate-500/30',
  },
];

function classifyKanbanColumn(lead: Client): KanbanColumnId {
  if (isConvertedLead(lead)) return 'converted';
  if (isOutOfSelectionLead(lead)) return 'out_of_selection';

  const stageLow = String(lead.stage || '').trim().toLowerCase();
  const catLow = String(lead.category || '').trim().toLowerCase();
  const srcLow = String(lead.source || lead.comeFromType || '').trim().toLowerCase();
  const lastOutcome = Array.isArray(lead.interactions) && lead.interactions.length > 0
    ? String(lead.interactions[lead.interactions.length - 1]?.outcome || '').toLowerCase()
    : String(lead.lastCall?.outcome || '').toLowerCase();

  if (
    ['trial', 'trial/visit', 'proposal', 'qualified', 'booked'].includes(stageLow) ||
    srcLow === 'walk-in' ||
    srcLow === 'walk in' ||
    (lead as any).isWalkIn === true ||
    lastOutcome === 'scheduled trial'
  ) {
    return 'trial';
  }

  if (
    /no.?answer|not.?answered|\bna\b/.test(stageLow) ||
    /no.?answer|not.?answered/.test(catLow) ||
    /no.?answer|not.?answered/.test(lastOutcome)
  ) {
    return 'no_answer';
  }

  if (
    /call.?back/.test(stageLow) ||
    /call.?back/.test(catLow) ||
    /call.?back/.test(lastOutcome)
  ) {
    return 'callback';
  }

  if (
    ['contacted', 'follow up', 'follow-up', 'interested', 'negotiation'].includes(stageLow) ||
    lastOutcome === 'interested'
  ) {
    return 'following';
  }

  return 'fresh';
}

export const SalesKanbanBoard: React.FC<SalesKanbanBoardProps> = ({
  leads,
  avgDealSizeLe,
  lang,
  busyLeadId,
  onAdvanceStage,
  onConvertLead,
  onCallLead,
  onOpenWhatsApp,
  salesPolicy,
  tasks = [],
  notes = [],
  historyCache,
  onLoadLeadHistory,
  onOpenCopilot,
  onOpenTour,
  onOpenWorkspace,
  onOpenMemberProfile,
}) => {
  const [columnLimits, setColumnLimits] = useState<Record<KanbanColumnId, number>>({
    fresh: 20,
    callback: 20,
    following: 20,
    trial: 20,
    no_answer: 20,
    converted: 20,
    out_of_selection: 20,
  });
  const [expandedHistoryLeadIds, setExpandedHistoryLeadIds] = useState<Record<string, boolean>>({});
  const [draggingLeadId, setDraggingLeadId] = useState<string | null>(null);
  const [draggingFromCol, setDraggingFromCol] = useState<KanbanColumnId | null>(null);
  const [dragOverCol, setDragOverCol] = useState<KanbanColumnId | null>(null);
  const [optimisticCols, setOptimisticCols] = useState<Record<string, KanbanColumnId>>({});
  const [justDroppedId, setJustDroppedId] = useState<string | null>(null);
  const [pendingMove, setPendingMove] = useState<{
    lead: Client;
    sourceColId: KanbanColumnId;
    sourceColTitle: string;
    targetColId: KanbanColumnId;
    targetColTitle: string;
    targetStage: KanbanTargetStage;
  } | null>(null);
  const [moveNoteDraft, setMoveNoteDraft] = useState('');
  const [moveFollowUpDraft, setMoveFollowUpDraft] = useState('');
  const [moveSubmitting, setMoveSubmitting] = useState(false);
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const dropHighlightTimerRef = useRef<number | null>(null);
  const noteTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  const assumedDealLe = avgDealSizeLe > 0 ? avgDealSizeLe : 6500;

  const grouped = useMemo(() => {
    const map: Record<KanbanColumnId, Client[]> = {
      fresh: [],
      callback: [],
      following: [],
      trial: [],
      no_answer: [],
      converted: [],
      out_of_selection: [],
    };
    const pinnedTop: Array<{ col: KanbanColumnId; lead: Client }> = [];
    for (const lead of leads) {
      if (!lead || lead.isDeleted) continue;
      const optCol = optimisticCols[lead.id];
      if (optCol) {
        pinnedTop.push({ col: optCol, lead });
      } else {
        const col = classifyKanbanColumn(lead);
        map[col].push(lead);
      }
    }
    for (const { col, lead } of pinnedTop) {
      map[col].unshift(lead);
    }
    return map;
  }, [leads, optimisticCols]);

  const mapColumnToTargetStage = (
    colId: KanbanColumnId
  ): KanbanTargetStage | null => {
    if (colId === 'fresh') return 'New';
    if (colId === 'callback') return 'Call Back';
    if (colId === 'following') return 'Follow Up';
    if (colId === 'trial') return 'Trial';
    if (colId === 'no_answer') return 'No Answer';
    if (colId === 'out_of_selection') return 'Out of Selection';
    return null;
  };

  const resetDragState = () => {
    setDraggingLeadId(null);
    setDraggingFromCol(null);
    setDragOverCol(null);
  };

  const handleScrollerAutoScroll = (clientX: number) => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const rect = scroller.getBoundingClientRect();
    const edge = 80;
    if (clientX < rect.left + edge) {
      const intensity = Math.max(4, Math.round(((rect.left + edge - clientX) / edge) * 18));
      scroller.scrollLeft -= intensity;
    } else if (clientX > rect.right - edge) {
      const intensity = Math.max(4, Math.round(((clientX - (rect.right - edge)) / edge) * 18));
      scroller.scrollLeft += intensity;
    }
  };

  const mapTargetStageToColumn = (stage: KanbanTargetStage): KanbanColumnId => {
    if (stage === 'New') return 'fresh';
    if (stage === 'Call Back') return 'callback';
    if (stage === 'Follow Up') return 'following';
    if (stage === 'Trial') return 'trial';
    if (stage === 'No Answer') return 'no_answer';
    return 'out_of_selection';
  };

  const getColumnTitle = (colId: KanbanColumnId): string => {
    return COLUMNS.find((c) => c.id === colId)?.title || colId;
  };

  const clearOptimisticCol = (leadId: string) => {
    setOptimisticCols((prev) => {
      if (!(leadId in prev)) return prev;
      const next = { ...prev };
      delete next[leadId];
      return next;
    });
  };

  const requestStageMove = (
    lead: Client,
    sourceColId: KanbanColumnId,
    targetColId: KanbanColumnId
  ) => {
    if (sourceColId === targetColId) return;
    if (targetColId === 'converted') {
      onConvertLead(lead);
      return;
    }
    const targetStage = mapColumnToTargetStage(targetColId);
    if (!targetStage) return;

    setOptimisticCols((prev) => ({ ...prev, [lead.id]: targetColId }));
    setJustDroppedId(lead.id);
    if (dropHighlightTimerRef.current) {
      window.clearTimeout(dropHighlightTimerRef.current);
    }
    dropHighlightTimerRef.current = window.setTimeout(() => {
      setJustDroppedId((curr) => (curr === lead.id ? null : curr));
    }, 900);

    const tomorrowIso = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    setMoveNoteDraft('');
    setMoveFollowUpDraft(
      targetStage === 'Call Back' || targetStage === 'Follow Up' || targetStage === 'Trial'
        ? tomorrowIso
        : ''
    );
    setPendingMove({
      lead,
      sourceColId,
      sourceColTitle: getColumnTitle(sourceColId),
      targetColId,
      targetColTitle: getColumnTitle(targetColId),
      targetStage,
    });
    window.setTimeout(() => {
      noteTextareaRef.current?.focus();
    }, 60);
  };

  const cancelPendingMove = () => {
    if (moveSubmitting) return;
    if (pendingMove) {
      clearOptimisticCol(pendingMove.lead.id);
    }
    setPendingMove(null);
    setMoveNoteDraft('');
    setMoveFollowUpDraft('');
  };

  const confirmPendingMove = async (skipNote: boolean) => {
    if (!pendingMove || moveSubmitting) return;
    const trimmed = moveNoteDraft.trim();
    if (!skipNote && !trimmed) return;

    const current = pendingMove;
    setMoveSubmitting(true);
    try {
      await onAdvanceStage(current.lead, current.targetStage, {
        note: skipNote ? '' : trimmed,
        noteSkipped: skipNote,
        fromStageLabel: current.sourceColTitle,
        followUpDate: moveFollowUpDraft || undefined,
      });
      setPendingMove(null);
      setMoveNoteDraft('');
      setMoveFollowUpDraft('');
    } finally {
      setMoveSubmitting(false);
      clearOptimisticCol(current.lead.id);
    }
  };

  const handleColumnDrop = async (e: React.DragEvent<HTMLDivElement>, targetColId: KanbanColumnId) => {
    e.preventDefault();
    const leadId = e.dataTransfer.getData('text/plain') || draggingLeadId;
    const sourceCol = draggingFromCol;
    resetDragState();
    if (!leadId) return;

    const lead = leads.find((l) => l.id === leadId);
    if (!lead) return;

    const effectiveSource = sourceCol || optimisticCols[lead.id] || classifyKanbanColumn(lead);
    if (effectiveSource === targetColId) return;

    requestStageMove(lead, effectiveSource, targetColId);
  };

  const openPipelineTotalLe = useMemo(() => {
    const openCount =
      grouped.fresh.length +
      grouped.callback.length +
      grouped.following.length +
      grouped.trial.length +
      grouped.no_answer.length;
    return Math.round(openCount * assumedDealLe);
  }, [grouped, assumedDealLe]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-muted/30 px-3.5 py-2.5 text-xs">
        <div className="flex items-center gap-2 font-bold">
          <Columns3 className="h-4 w-4 text-emerald-400" />
          <span>Interactive Pipeline Kanban Board</span>
          <Badge variant="outline" className="font-mono text-[10px]">
            {leads.length.toLocaleString()} total records
          </Badge>
          <span className="hidden md:inline text-[11px] font-normal text-muted-foreground">
            · Drag cards across stages to snap them in
          </span>
        </div>
        <div className="flex items-center gap-3 text-muted-foreground">
          <span>
            Est. Open Pipeline Value:{' '}
            <strong className="text-amber-400 font-mono">
              {openPipelineTotalLe.toLocaleString()} LE
            </strong>
          </span>
          <span className="hidden sm:inline text-[11px]">
            (Avg deal: {assumedDealLe.toLocaleString()} LE)
          </span>
        </div>
      </div>

      {/* Single horizontal scroller across all 6 stages with sticky headers (no double scroll) */}
      <div
        ref={scrollerRef}
        onDragOver={(e) => {
          if (draggingLeadId) {
            e.preventDefault();
            handleScrollerAutoScroll(e.clientX);
          }
        }}
        className="flex gap-3 overflow-x-auto pb-3 items-start snap-x snap-mandatory"
      >
        {COLUMNS.map((col) => {
          const items = grouped[col.id] || [];
          const limit = columnLimits[col.id] || 10;
          const visible = items.slice(0, limit);
          const isOpenCol = col.id !== 'converted' && col.id !== 'out_of_selection';
          const colEstimatedLe = isOpenCol ? Math.round(items.length * assumedDealLe) : 0;
          const isDropTarget = Boolean(
            draggingLeadId && draggingFromCol !== col.id && dragOverCol === col.id
          );

          return (
            <div
              key={col.id}
              onDragOver={(e) => {
                if (!draggingLeadId) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
                if (draggingFromCol !== col.id && dragOverCol !== col.id) {
                  setDragOverCol(col.id);
                }
                handleScrollerAutoScroll(e.clientX);
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                  setDragOverCol((curr) => (curr === col.id ? null : curr));
                }
              }}
              onDrop={(e) => void handleColumnDrop(e, col.id)}
              className={`w-[280px] sm:w-[300px] shrink-0 snap-start rounded-xl border ${col.accentBorder} bg-muted/20 flex flex-col min-h-[220px] transition-all duration-150 ${
                isDropTarget ? 'ring-2 ring-primary/70 bg-primary/[0.06] scale-[1.01] shadow-lg' : ''
              }`}
            >
              <div className={`h-1.5 w-full rounded-t-xl ${col.topStripClass}`} />
              <div className="p-2.5 space-y-2.5 flex-1">
              <div className="sticky top-0 z-10 -mx-2.5 px-2.5 pt-0.5 pb-2 bg-card/95 backdrop-blur-sm space-y-1 border-b border-border/60">
                <div className="flex items-center justify-between gap-1">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-xs font-extrabold tracking-tight truncate">{col.title}</span>
                    <Badge variant="outline" className="text-[9px] font-mono px-1 py-0 text-muted-foreground">
                      {col.stagePct}
                    </Badge>
                  </div>
                  <Badge className={`text-[10px] font-mono ${col.badgeClass}`}>
                    {items.length}
                  </Badge>
                </div>
                <div className="text-[10px] font-mono text-muted-foreground">
                  {isOpenCol
                    ? `~${colEstimatedLe.toLocaleString()} LE est.`
                    : col.id === 'converted'
                    ? 'Closed Won'
                    : 'Archived / DNC'}
                </div>
              </div>

              <div className="space-y-2 pr-0.5">
                {isDropTarget && (
                  <div className="rounded-lg border-2 border-dashed border-primary/70 bg-primary/10 px-2.5 py-3 text-center text-[11px] font-bold text-primary transition-all">
                    {col.id === 'converted'
                      ? 'Drop to open Convert / Sell'
                      : `Drop to snap into ${col.title}`}
                  </div>
                )}
                {visible.length === 0 && !isDropTarget ? (
                  <div className="py-8 text-center text-[11px] text-muted-foreground italic">
                    No leads in {col.title}
                  </div>
                ) : (
                  visible.map((lead) => {
                    const score = scoreLeadCloseProbability(lead);
                    const isBusy = busyLeadId === lead.id;
                    const isDraggable = !isBusy && col.id !== 'converted';
                    const isDragging = draggingLeadId === lead.id;
                    const isJustDropped = justDroppedId === lead.id;
                    const cachedEntry = historyCache?.[lead.id];
                    const leadSalesNotes = notes.filter((n) => n.leadId === lead.id);
                    const historyItems = collectLeadKanbanHistory(lead, leadSalesNotes, cachedEntry);
                    const isHistoryExpanded = Boolean(expandedHistoryLeadIds[lead.id]);
                    const visibleHistory = isHistoryExpanded ? historyItems : historyItems.slice(0, 2);
                    const followUpDateStr = String(
                      (lead as any).nextFollowUpDate || (lead as any).nextReminderDate || ''
                    ).trim();

                    return (
                      <Card
                        key={lead.id}
                        draggable={isDraggable}
                        onDragStart={(e) => {
                          if (!isDraggable) return;
                          const target = e.target as HTMLElement | null;
                          if (target?.closest('button, select, option, input')) {
                            e.preventDefault();
                            return;
                          }
                          e.dataTransfer.effectAllowed = 'move';
                          e.dataTransfer.setData('text/plain', lead.id);
                          setDraggingLeadId(lead.id);
                          setDraggingFromCol(col.id);
                        }}
                        onDragEnd={resetDragState}
                        className={`border-border/80 bg-background/90 transition-all duration-200 ${
                          isDraggable ? 'cursor-grab active:cursor-grabbing' : ''
                        } ${isDragging ? 'opacity-50 scale-[0.98] ring-2 ring-primary/50' : ''} ${
                          isJustDropped ? 'ring-2 ring-emerald-400/70' : ''
                        }`}
                      >
                        <CardContent className="p-2.5 space-y-2">
                          <div className="flex items-start justify-between gap-1.5">
                            <div className="flex items-start gap-1 min-w-0">
                              {isDraggable && (
                                <GripVertical
                                  className="h-3.5 w-3.5 mt-0.5 shrink-0 text-muted-foreground/60"
                                  aria-hidden="true"
                                />
                              )}
                              <div className="min-w-0">
                              {onOpenWorkspace || onOpenMemberProfile ? (
                                <a
                                  href={buildMemberProfileHref(lead.id)}
                                  onClick={(e) => {
                                    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button === 1) return;
                                    e.preventDefault();
                                    e.stopPropagation();
                                    if (onOpenWorkspace) onOpenWorkspace(lead);
                                    else onOpenMemberProfile?.(lead.id);
                                  }}
                                  className="text-xs font-bold truncate text-foreground hover:underline no-underline block"
                                  title={`${lead.name || 'Unnamed Lead'} — open workspace (Ctrl+Click for full profile)`}
                                >
                                  {lead.name || 'Unnamed Lead'}
                                </a>
                              ) : (
                                <div className="text-xs font-bold truncate" title={lead.name}>
                                  {lead.name || 'Unnamed Lead'}
                                </div>
                              )}
                              <div className="text-[10px] font-mono text-muted-foreground">
                                {lead.phone || 'No phone'}
                              </div>
                              </div>
                            </div>
                            {col.id !== 'converted' && (
                              <Badge
                                variant="outline"
                                className={`text-[9px] font-mono shrink-0 px-1.5 py-0 ${
                                  score.tier === 'hot'
                                    ? 'border-rose-500/40 text-rose-400'
                                    : score.tier === 'warm'
                                    ? 'border-amber-500/40 text-amber-400'
                                    : 'border-slate-500/40 text-slate-400'
                                }`}
                              >
                                <Flame className="h-2.5 w-2.5 mr-0.5" />
                                {score.score}%
                              </Badge>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-1">
                            {lead.source && (
                              <Badge variant="secondary" className="text-[9px] px-1.5 py-0">
                                {lead.source}
                              </Badge>
                            )}
                            {lead.stage && (
                              <Badge variant="outline" className="text-[9px] px-1.5 py-0">
                                {lead.stage}
                              </Badge>
                            )}
                          </div>

                          <FiveTouchCadenceNodes lead={lead} policy={salesPolicy} compact />

                          {(() => {
                            const openTaskCount = tasks.filter(
                              (t) => t.leadId === lead.id && t.status !== 'done'
                            ).length;
                            return (
                              <div className="flex flex-wrap items-center gap-1">
                                {followUpDateStr && (
                                  <Badge
                                    variant="outline"
                                    className="text-[9px] px-1.5 py-0 border-amber-500/40 text-amber-300 inline-flex items-center gap-1 font-mono"
                                  >
                                    <Clock className="h-2.5 w-2.5" />
                                    {col.id === 'callback' ? 'Call back' : 'Follow-up'}: {followUpDateStr.slice(0, 10)}
                                  </Badge>
                                )}
                                {openTaskCount > 0 && (
                                  <Badge
                                    variant="outline"
                                    className="text-[9px] px-1.5 py-0 border-sky-500/40 text-sky-400 inline-flex items-center gap-1"
                                  >
                                    <CalendarCheck2 className="h-2.5 w-2.5" />
                                    {openTaskCount} task{openTaskCount > 1 ? 's' : ''}
                                  </Badge>
                                )}
                              </div>
                            );
                          })()}

                          {/* Inline Notes & Latest History of Notes / Logs */}
                          <div className="rounded-lg border border-border/60 bg-muted/25 p-2 space-y-1.5">
                            <div className="flex items-center justify-between gap-1.5">
                              <span className="inline-flex items-center gap-1 text-[9px] font-bold uppercase tracking-wider text-muted-foreground">
                                <History className="h-2.5 w-2.5" />
                                Notes &amp; Logs{historyItems.length > 0 ? ` (${historyItems.length})` : ''}
                              </span>
                              <button
                                type="button"
                                onMouseDown={(e) => e.stopPropagation()}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  const nextExpanded = !isHistoryExpanded;
                                  setExpandedHistoryLeadIds((prev) => ({
                                    ...prev,
                                    [lead.id]: nextExpanded,
                                  }));
                                  if (nextExpanded) {
                                    onLoadLeadHistory?.(lead.id);
                                  }
                                }}
                                className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[9px] font-semibold text-emerald-400 hover:bg-emerald-500/10 transition-colors"
                              >
                                {isHistoryExpanded ? (
                                  <>
                                    Hide <ChevronUp className="h-2.5 w-2.5" />
                                  </>
                                ) : (
                                  <>
                                    {historyItems.length > 2 ? `View all (${historyItems.length})` : 'History'}{' '}
                                    <ChevronDown className="h-2.5 w-2.5" />
                                  </>
                                )}
                              </button>
                            </div>

                            {isHistoryExpanded && cachedEntry?.loading && (
                              <div className="flex items-center gap-1.5 py-1 text-[10px] text-muted-foreground">
                                <Loader2 className="h-3 w-3 animate-spin" />
                                Loading full history…
                              </div>
                            )}

                            {visibleHistory.length === 0 && !cachedEntry?.loading ? (
                              <p className="text-[10px] italic text-muted-foreground">
                                No notes or logs recorded yet.
                              </p>
                            ) : (
                              <div className={isHistoryExpanded ? 'space-y-1.5 max-h-48 overflow-y-auto pr-0.5' : 'space-y-1.5'}>
                                {visibleHistory.map((item) => {
                                  const tsLabel = formatKanbanHistoryTimestamp(item.dateIso);
                                  const kindClass =
                                    item.kind === 'pinned'
                                      ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                                      : item.kind === 'move'
                                      ? 'border-purple-500/40 bg-purple-500/15 text-purple-300'
                                      : item.kind === 'call'
                                      ? 'border-cyan-500/40 bg-cyan-500/15 text-cyan-300'
                                      : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300';
                                  const kindLabel =
                                    item.kind === 'pinned'
                                      ? 'Pinned'
                                      : item.kind === 'move'
                                      ? 'Move'
                                      : item.kind === 'call'
                                      ? 'Call'
                                      : 'Note';
                                  return (
                                    <div
                                      key={item.id}
                                      className="rounded border border-border/50 bg-background/70 px-1.5 py-1 space-y-0.5"
                                    >
                                      <div className="flex flex-wrap items-center justify-between gap-1">
                                        <span className={`inline-flex items-center gap-0.5 rounded border px-1 py-0 text-[8px] font-bold uppercase ${kindClass}`}>
                                          {item.kind === 'pinned' && <Pin className="h-2 w-2" />}
                                          {kindLabel}
                                        </span>
                                        {(tsLabel || item.author) && (
                                          <span className="text-[8px] text-muted-foreground font-mono truncate max-w-[165px]">
                                            {tsLabel}
                                            {tsLabel && item.author ? ' · ' : ''}
                                            {item.author ? `by ${item.author}` : ''}
                                          </span>
                                        )}
                                      </div>
                                      <p
                                        className={`text-[10px] leading-snug text-foreground/90 break-words ${
                                          isHistoryExpanded ? '' : 'line-clamp-2'
                                        }`}
                                        dir={lang === 'ar' ? 'auto' : 'auto'}
                                      >
                                        {item.text}
                                      </p>
                                      {isHistoryExpanded && item.outcome && (
                                        <div className="text-[8px] text-muted-foreground">
                                          Outcome: <span className="font-semibold text-foreground/80">{item.outcome}</span>
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>

                          <div className="flex items-center justify-between gap-1.5 pt-1 border-t border-border/40">
                            <div className="flex items-center gap-1">
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={isBusy}
                                onClick={() => onCallLead(lead)}
                                className="h-7 px-2 text-[10px] font-bold text-emerald-400 border-emerald-500/35"
                                title="Call Lead"
                                aria-label={`Call ${lead.name || 'lead'}`}
                              >
                                <Phone className="h-3 w-3" />
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={isBusy}
                                onClick={() => onOpenWhatsApp(lead)}
                                className="h-7 px-2 text-[10px] border-emerald-500/35 text-emerald-400"
                                title="WhatsApp"
                                aria-label={`WhatsApp ${lead.name || 'lead'}`}
                              >
                                <MessageCircle className="h-3 w-3" />
                              </Button>
                            </div>
                            <select
                              aria-label={`Move ${lead.name || 'lead'} to stage`}
                              disabled={isBusy}
                              value=""
                              onMouseDown={(e) => e.stopPropagation()}
                              onChange={(e) => {
                                const val = e.target.value as KanbanTargetStage | 'CONVERT' | '';
                                if (!val) return;
                                if (val === 'CONVERT') {
                                  onConvertLead(lead);
                                } else {
                                  requestStageMove(lead, col.id, mapTargetStageToColumn(val));
                                }
                              }}
                              className="block h-7 max-w-[130px] rounded-md border border-border bg-background px-1.5 text-[10px] font-semibold text-foreground"
                            >
                              <option value="">Move to…</option>
                              <option value="New">Fresh / New</option>
                              <option value="Call Back">Call Back</option>
                              <option value="Follow Up">Follow Up</option>
                              <option value="Trial">Trial / Tour</option>
                              <option value="No Answer">No Answer</option>
                              <option value="CONVERT">Convert / Sell</option>
                              <option value="Out of Selection">Archive / DNC</option>
                            </select>
                          </div>
                        </CardContent>
                      </Card>
                    );
                  })
                )}
              </div>

              {items.length > limit && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="w-full h-7 text-[11px]"
                  onClick={() =>
                    setColumnLimits((prev) => ({
                      ...prev,
                      [col.id]: (prev[col.id] || 10) + 15,
                    }))
                  }
                >
                  Show {Math.min(15, items.length - limit)} more ({items.length - limit} left)
                </Button>
              )}
              </div>
            </div>
          );
        })}
      </div>

      {pendingMove && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-sm p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="kanban-move-note-title"
          onClick={cancelPendingMove}
        >
          <div
            className="w-full sm:max-w-lg max-h-[90dvh] flex flex-col rounded-t-2xl sm:rounded-2xl border border-border bg-card text-foreground shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-start justify-between gap-3 px-4 py-3.5 border-b border-border/70 bg-muted/30 shrink-0">
              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-2">
                  <FileText className="h-4 w-4 text-emerald-400 shrink-0" />
                  <h3 id="kanban-move-note-title" className="text-sm font-extrabold tracking-tight truncate">
                    Log Note for Stage Move
                  </h3>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <span className="font-bold truncate max-w-[180px]">
                    {pendingMove.lead.name || 'Unnamed Lead'}
                  </span>
                  {pendingMove.lead.phone && (
                    <span className="font-mono text-[11px] text-muted-foreground">
                      · {pendingMove.lead.phone}
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[11px]">
                  <Badge variant="outline" className="text-[10px] font-semibold">
                    {pendingMove.sourceColTitle}
                  </Badge>
                  <ArrowRight className="h-3 w-3 text-muted-foreground shrink-0" />
                  <Badge className="text-[10px] font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-500/35">
                    {pendingMove.targetColTitle}
                  </Badge>
                </div>
              </div>
              <button
                type="button"
                onClick={cancelPendingMove}
                disabled={moveSubmitting}
                aria-label="Cancel move"
                className="h-9 w-9 shrink-0 rounded-lg flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted/60 transition-colors"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Scrollable Body */}
            <div className="flex-1 overflow-y-auto px-4 py-3.5 space-y-3">
              <div className="space-y-1.5">
                <div className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider">
                  Quick Notes
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {KANBAN_QUICK_NOTE_CHIPS[pendingMove.targetStage].map((chip) => {
                    const active = moveNoteDraft.trim() === chip;
                    return (
                      <button
                        key={chip}
                        type="button"
                        disabled={moveSubmitting}
                        onClick={() => setMoveNoteDraft(chip)}
                        className={`rounded-full border px-2.5 py-1.5 text-[11px] font-medium transition-colors min-h-[34px] ${
                          active
                            ? 'border-emerald-500 bg-emerald-500/20 text-emerald-300'
                            : 'border-border bg-background hover:bg-muted/60 text-foreground'
                        }`}
                      >
                        {chip}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="kanban-move-note-textarea" className="text-xs font-bold block">
                  Note (recorded in lead history & audit log)
                </label>
                <textarea
                  ref={noteTextareaRef}
                  id="kanban-move-note-textarea"
                  dir="auto"
                  rows={3}
                  value={moveNoteDraft}
                  disabled={moveSubmitting}
                  onChange={(e) => setMoveNoteDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && moveNoteDraft.trim()) {
                      e.preventDefault();
                      void confirmPendingMove(false);
                    } else if (e.key === 'Escape') {
                      e.preventDefault();
                      cancelPendingMove();
                    }
                  }}
                  placeholder="Write what happened or why this lead is moving..."
                  className="w-full rounded-xl border border-border bg-background px-3 py-2.5 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-emerald-500/50 resize-none"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                <label htmlFor="kanban-move-followup" className="text-xs font-semibold text-muted-foreground">
                  Next follow-up date (optional)
                </label>
                <input
                  id="kanban-move-followup"
                  type="date"
                  value={moveFollowUpDraft}
                  disabled={moveSubmitting}
                  onChange={(e) => setMoveFollowUpDraft(e.target.value)}
                  className="h-10 rounded-lg border border-border bg-background px-2.5 text-xs text-foreground [color-scheme:dark]"
                />
              </div>

              <p className="text-[11px] text-muted-foreground rounded-lg border border-border/60 bg-muted/25 px-3 py-2">
                Skipping the note still moves the lead and saves a full timestamped record and audit log under your name.
              </p>
            </div>

            {/* Pinned Footer */}
            <div className="shrink-0 border-t border-border/70 bg-muted/20 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2">
              <Button
                type="button"
                variant="ghost"
                disabled={moveSubmitting}
                onClick={cancelPendingMove}
                className="min-h-[44px] text-xs font-semibold"
              >
                Cancel
              </Button>
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={moveSubmitting}
                  onClick={() => void confirmPendingMove(true)}
                  className="min-h-[44px] text-xs font-bold border-amber-500/40 text-amber-300 hover:bg-amber-500/10"
                >
                  <SkipForward className="h-3.5 w-3.5 mr-1.5" />
                  Skip &amp; Move
                </Button>
                <Button
                  type="button"
                  disabled={moveSubmitting || moveNoteDraft.trim().length === 0}
                  onClick={() => void confirmPendingMove(false)}
                  className="min-h-[44px] text-xs font-bold bg-emerald-500 text-black hover:bg-emerald-400"
                >
                  {moveSubmitting ? (
                    <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                  ) : (
                    <FileText className="h-3.5 w-3.5 mr-1.5" />
                  )}
                  Save Note &amp; Move
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default SalesKanbanBoard;
