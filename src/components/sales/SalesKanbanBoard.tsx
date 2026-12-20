import React, { useMemo, useState } from 'react';
import {
  Phone,
  MessageCircle,
  ArrowRight,
  Ban,
  Sparkles,
  Flame,
  Columns3,
  Footprints,
  PanelRightOpen,
  Pin,
  CalendarCheck2,
} from 'lucide-react';
import type { Client } from '../../types';
import type { SalesPinnedNote, SalesTask } from '../../utils/frappeSalesSuite';
import {
  getLatestLeadNote,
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
  | 'following'
  | 'trial'
  | 'no_answer'
  | 'converted'
  | 'out_of_selection';

interface SalesKanbanBoardProps {
  leads: Client[];
  avgDealSizeLe: number;
  repName: string;
  lang: 'ar' | 'en';
  busyLeadId: string | null;
  onAdvanceStage: (
    lead: Client,
    targetStage: 'Follow Up' | 'Trial' | 'No Answer' | 'Out of Selection'
  ) => Promise<void>;
  onConvertLead: (lead: Client) => void;
  onCallLead: (lead: Client) => void;
  onOpenWhatsApp: (lead: Client) => void;
  salesPolicy?: SalesPolicySettings;
  tasks?: SalesTask[];
  notes?: SalesPinnedNote[];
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
  onOpenCopilot,
  onOpenTour,
  onOpenWorkspace,
  onOpenMemberProfile,
}) => {
  const [columnLimits, setColumnLimits] = useState<Record<KanbanColumnId, number>>({
    fresh: 20,
    following: 20,
    trial: 20,
    no_answer: 20,
    converted: 20,
    out_of_selection: 20,
  });

  const assumedDealLe = avgDealSizeLe > 0 ? avgDealSizeLe : 6500;

  const grouped = useMemo(() => {
    const map: Record<KanbanColumnId, Client[]> = {
      fresh: [],
      following: [],
      trial: [],
      no_answer: [],
      converted: [],
      out_of_selection: [],
    };
    for (const lead of leads) {
      if (!lead || lead.isDeleted) continue;
      const col = classifyKanbanColumn(lead);
      map[col].push(lead);
    }
    return map;
  }, [leads]);

  const openPipelineTotalLe = useMemo(() => {
    const openCount =
      grouped.fresh.length +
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

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-6 gap-3 items-start">
        {COLUMNS.map((col) => {
          const items = grouped[col.id] || [];
          const limit = columnLimits[col.id] || 20;
          const visible = items.slice(0, limit);
          const isOpenCol = col.id !== 'converted' && col.id !== 'out_of_selection';
          const colEstimatedLe = isOpenCol ? Math.round(items.length * assumedDealLe) : 0;

          return (
            <div
              key={col.id}
              className={`rounded-xl border ${col.accentBorder} bg-muted/20 overflow-hidden flex flex-col min-h-[260px]`}
            >
              <div className={`h-1.5 w-full ${col.topStripClass}`} />
              <div className="p-2.5 space-y-2.5 flex-1">
              <div className="space-y-1 border-b border-border/60 pb-2">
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
                    : 'Disqualified'}
                </div>
              </div>

              <div className="space-y-2 max-h-[560px] overflow-y-auto pr-0.5">
                {visible.length === 0 ? (
                  <div className="py-8 text-center text-[11px] text-muted-foreground italic">
                    No leads in {col.title}
                  </div>
                ) : (
                  visible.map((lead) => {
                    const note = getLatestLeadNote(lead);
                    const score = scoreLeadCloseProbability(lead);
                    const isBusy = busyLeadId === lead.id;

                    return (
                      <Card key={lead.id} className="border-border/80 bg-background/90">
                        <CardContent className="p-2.5 space-y-2">
                          <div className="flex items-start justify-between gap-1.5">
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
                            const pinnedNote = notes.find((n) => n.leadId === lead.id && n.isPinned);
                            return (
                              <>
                                {openTaskCount > 0 && (
                                  <Badge
                                    variant="outline"
                                    className="text-[9px] px-1.5 py-0 border-sky-500/40 text-sky-400 inline-flex items-center gap-1"
                                  >
                                    <CalendarCheck2 className="h-2.5 w-2.5" />
                                    {openTaskCount} task{openTaskCount > 1 ? 's' : ''}
                                  </Badge>
                                )}
                                {pinnedNote && (
                                  <div className="rounded bg-amber-500/10 border border-amber-500/25 px-1.5 py-1 text-[10px] text-amber-200 flex items-start gap-1">
                                    <Pin className="h-2.5 w-2.5 shrink-0 mt-0.5 text-amber-400" />
                                    <span className="line-clamp-1">{pinnedNote.content}</span>
                                  </div>
                                )}
                              </>
                            );
                          })()}

                          {note?.text && (
                            <p
                              className="text-[10px] text-muted-foreground line-clamp-2 leading-snug"
                              dir={lang === 'ar' ? 'auto' : 'ltr'}
                            >
                              {note.text}
                            </p>
                          )}

                          <div className="flex flex-wrap items-center gap-1 pt-0.5">
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={isBusy}
                              onClick={() => onCallLead(lead)}
                              className="h-6 px-2 text-[10px] font-bold text-emerald-400 border-emerald-500/35"
                              title="Call Lead"
                            >
                              <Phone className="h-2.5 w-2.5 mr-1" /> Call
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={isBusy}
                              onClick={() => onOpenWhatsApp(lead)}
                              className="h-6 px-1.5 text-[10px] border-emerald-500/35 text-emerald-400"
                              title="WhatsApp"
                            >
                              <MessageCircle className="h-2.5 w-2.5" />
                            </Button>
                            {onOpenWorkspace && (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={isBusy}
                                onClick={() => onOpenWorkspace(lead)}
                                className="h-6 px-1.5 text-[10px] border-sky-500/40 text-sky-400"
                                title="All-in-One Workspace"
                              >
                                <PanelRightOpen className="h-2.5 w-2.5" />
                              </Button>
                            )}
                            {onOpenCopilot && (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={isBusy}
                                onClick={() => onOpenCopilot(lead)}
                                className="h-6 px-1.5 text-[10px] border-amber-500/40 text-amber-400"
                                title="Diagnose-First Copilot"
                              >
                                <Sparkles className="h-2.5 w-2.5" />
                              </Button>
                            )}
                            {onOpenTour && (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={isBusy}
                                onClick={() => onOpenTour(lead)}
                                className="h-6 px-1.5 text-[10px] border-purple-500/40 text-purple-400"
                                title="3-Act Facility Tour"
                              >
                                <Footprints className="h-2.5 w-2.5" />
                              </Button>
                            )}

                            {col.nextStage && (
                              <Button
                                type="button"
                                size="sm"
                                disabled={isBusy}
                                onClick={() => {
                                  if (col.nextStage === 'CONVERT') {
                                    onConvertLead(lead);
                                  } else if (col.nextStage) {
                                    void onAdvanceStage(lead, col.nextStage);
                                  }
                                }}
                                className="h-6 px-2 text-[10px] font-bold bg-primary/90 hover:bg-primary ml-auto"
                              >
                                {col.nextStage === 'CONVERT' ? (
                                  <>
                                    <Sparkles className="h-2.5 w-2.5 mr-1" />
                                    {col.nextLabel}
                                  </>
                                ) : (
                                  <>
                                    {col.nextLabel}
                                    <ArrowRight className="h-2.5 w-2.5 ml-1" />
                                  </>
                                )}
                              </Button>
                            )}

                            {isOpenCol && (
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                disabled={isBusy}
                                onClick={() => void onAdvanceStage(lead, 'Out of Selection')}
                                className="h-6 px-1.5 text-[10px] text-slate-400 hover:text-rose-400"
                                title="Mark Out of Selection"
                              >
                                <Ban className="h-2.5 w-2.5" />
                              </Button>
                            )}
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
                      [col.id]: (prev[col.id] || 20) + 20,
                    }))
                  }
                >
                  Show more ({items.length - limit} left)
                </Button>
              )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export default SalesKanbanBoard;
