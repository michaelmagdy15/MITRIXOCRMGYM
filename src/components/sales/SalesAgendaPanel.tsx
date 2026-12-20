import React, { useMemo, useState } from 'react';
import {
  CalendarClock,
  Phone,
  MessageCircle,
  Sparkles,
  ExternalLink,
  AlertTriangle,
  Clock,
  Calendar,
} from 'lucide-react';
import { toast } from 'sonner';
import type { Client, User } from '../../types';
import { openClickToCallModal } from '../../services/clickToCallService';
import {
  computeSalesAgenda,
  SalesAgendaItem,
} from '../../utils/salesAnalyticsEngine';
import {
  buildSmartSalesWhatsAppUrl,
  SmartSalesTemplateId,
} from '../../utils/salesIntelligence';
import { safeFormatDate } from '../../utils/dateUtils';
import { buildMemberProfileHref, handleSpaAnchorClick } from '../../utils/memberLink';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

interface SalesAgendaPanelProps {
  scopedLeads: Client[];
  allClients: Client[];
  repUser?: User | null;
  repName: string;
  lang: 'ar' | 'en';
  onRescheduleLead: (lead: Client, addDays: number) => Promise<void>;
  onConvertLead: (lead: Client) => void;
  onOpenMemberProfile: (clientId: string) => void;
}

type AgendaKindFilter = 'all' | 'callback' | 'trial' | 'renewal';

const KIND_META: Record<
  SalesAgendaItem['kind'],
  { label: string; badgeClass: string; waTemplate: SmartSalesTemplateId }
> = {
  callback: {
    label: 'Callback',
    badgeClass: 'bg-sky-500/15 text-sky-400 border-sky-500/35',
    waTemplate: 'follow_up_offer',
  },
  trial: {
    label: 'Trial / Tour',
    badgeClass: 'bg-purple-500/15 text-purple-300 border-purple-500/35',
    waTemplate: 'trial_reminder',
  },
  renewal: {
    label: 'Renewal',
    badgeClass: 'bg-amber-500/15 text-amber-400 border-amber-500/35',
    waTemplate: 'renewal_vip',
  },
};

export const SalesAgendaPanel: React.FC<SalesAgendaPanelProps> = ({
  scopedLeads,
  allClients,
  repUser,
  repName,
  lang,
  onRescheduleLead,
  onConvertLead,
  onOpenMemberProfile,
}) => {
  const [kindFilter, setKindFilter] = useState<AgendaKindFilter>('all');
  const [busyId, setBusyId] = useState<string | null>(null);

  const agenda = useMemo(
    () => computeSalesAgenda(scopedLeads, allClients, repUser),
    [scopedLeads, allClients, repUser]
  );

  const filterList = (items: SalesAgendaItem[]) =>
    kindFilter === 'all' ? items : items.filter((it) => it.kind === kindFilter);

  const sections: Array<{
    id: string;
    title: string;
    subtitle: string;
    headerClass: string;
    items: SalesAgendaItem[];
    icon: React.ReactNode;
  }> = [
    {
      id: 'overdue',
      title: 'Overdue Action Items',
      subtitle: 'Missed callbacks, trials, or expiring members requiring immediate follow-up',
      headerClass: 'border-rose-500/40 bg-rose-500/10 text-rose-400',
      items: filterList(agenda.overdue),
      icon: <AlertTriangle className="h-4 w-4 text-rose-400" />,
    },
    {
      id: 'today',
      title: 'Due Today',
      subtitle: 'Scheduled for today',
      headerClass: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-400',
      items: filterList(agenda.today),
      icon: <Clock className="h-4 w-4 text-emerald-400" />,
    },
    {
      id: 'tomorrow',
      title: 'Tomorrow',
      subtitle: 'Prep calls and confirmations 24h ahead',
      headerClass: 'border-amber-500/40 bg-amber-500/10 text-amber-400',
      items: filterList(agenda.tomorrow),
      icon: <Calendar className="h-4 w-4 text-amber-400" />,
    },
    {
      id: 'upcoming5d',
      title: 'Next 2–6 Days',
      subtitle: 'Upcoming pipeline commitments & renewals',
      headerClass: 'border-sky-500/40 bg-sky-500/10 text-sky-400',
      items: filterList(agenda.upcoming5d),
      icon: <CalendarClock className="h-4 w-4 text-sky-400" />,
    },
  ];

  const handleOpenWa = (item: SalesAgendaItem) => {
    const meta = KIND_META[item.kind];
    const url = buildSmartSalesWhatsAppUrl(item.client, meta.waTemplate, lang, repName);
    if (!url) {
      toast.error('No valid Egyptian phone number found for WhatsApp.');
      return;
    }
    window.open(url, '_blank', 'noopener,noreferrer');
    toast.success(`Opened WhatsApp for ${item.title}`);
  };

  const handleReschedule = async (item: SalesAgendaItem, days: number) => {
    setBusyId(item.id);
    try {
      await onRescheduleLead(item.client, days);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* Agenda Summary & Filter Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-muted/30 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <CalendarClock className="h-4 w-4 text-emerald-400" />
          <span className="text-xs font-extrabold">7-Day Sales Follow-Up Agenda</span>
          <Badge variant="outline" className="font-mono text-[10px]">
            {agenda.totalCount} scheduled items
          </Badge>
          {agenda.overdue.length > 0 && (
            <Badge className="bg-rose-500/20 text-rose-400 border-rose-500/40 text-[10px]">
              {agenda.overdue.length} overdue
            </Badge>
          )}
        </div>

        <div className="inline-flex flex-wrap rounded-xl border bg-background/80 p-1 gap-1">
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'callback', label: 'Callbacks' },
              { id: 'trial', label: 'Trials / Tours' },
              { id: 'renewal', label: 'Expiring Renewals' },
            ] as const
          ).map((pill) => (
            <button
              key={pill.id}
              type="button"
              onClick={() => setKindFilter(pill.id)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition ${
                kindFilter === pill.id
                  ? 'bg-emerald-600 text-white'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              {pill.label}
            </button>
          ))}
        </div>
      </div>

      {/* Sections */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {sections.map((section) => (
          <Card key={section.id} className="overflow-hidden">
            <div className={`px-4 py-2.5 border-b flex items-center justify-between ${section.headerClass}`}>
              <div className="flex items-center gap-2">
                {section.icon}
                <div>
                  <div className="text-xs font-extrabold">{section.title}</div>
                  <div className="text-[10px] opacity-80">{section.subtitle}</div>
                </div>
              </div>
              <Badge variant="secondary" className="font-mono text-xs">
                {section.items.length}
              </Badge>
            </div>

            <CardContent className="p-3 space-y-2 max-h-[420px] overflow-y-auto">
              {section.items.length === 0 ? (
                <div className="py-8 text-center text-xs text-muted-foreground italic">
                  Clear — nothing scheduled in this window.
                </div>
              ) : (
                section.items.map((item) => {
                  const meta = KIND_META[item.kind];
                  const isBusy = busyId === item.id;
                  return (
                    <div
                      key={item.id}
                      className="rounded-xl border border-border bg-muted/20 p-2.5 space-y-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                          <a
                            href={buildMemberProfileHref(item.client.id)}
                            onClick={(e) => handleSpaAnchorClick(e, () => onOpenMemberProfile(item.client.id))}
                            title="Open profile (Ctrl+Click for new tab)"
                            className="text-xs font-extrabold truncate text-foreground hover:underline no-underline"
                          >
                            {item.title}
                          </a>
                          <Badge className={`text-[10px] ${meta.badgeClass}`}>
                            {meta.label}
                          </Badge>
                          <a
                            href={buildMemberProfileHref(item.client.id)}
                            onClick={(e) => handleSpaAnchorClick(e, () => onOpenMemberProfile(item.client.id))}
                            title="Open profile (Ctrl+Click for new tab)"
                            className="no-underline"
                          >
                            <Badge variant="outline" className="text-[10px] font-mono hover:border-primary cursor-pointer">
                              {item.dueLabel} · {safeFormatDate(item.dueDateIso, 'MMM d')}
                            </Badge>
                          </a>
                        </div>
                        <span className="text-[11px] font-mono text-muted-foreground">
                          {item.client.phone || 'No phone'}
                        </span>
                      </div>

                      <div className="text-[11px] text-muted-foreground line-clamp-1">
                        {item.subtitle}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <Button
                          type="button"
                          size="sm"
                          className="h-7 px-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold"
                          onClick={() =>
                            openClickToCallModal({
                              clientId: item.client.id,
                              memberId: item.client.memberId,
                              name: item.title,
                              phone: item.client.phone || '',
                              branch: item.client.branch,
                              packageType: item.client.packageType,
                              source: item.client.source,
                              status: item.client.status,
                            })
                          }
                        >
                          <Phone className="h-3 w-3 mr-1" /> Call
                        </Button>

                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-7 px-2 text-[11px] text-emerald-400 border-emerald-500/35"
                          onClick={() => handleOpenWa(item)}
                        >
                          <MessageCircle className="h-3 w-3 mr-1" /> WA
                        </Button>

                        {item.kind !== 'renewal' && (
                          <>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={isBusy}
                              onClick={() => void handleReschedule(item, 1)}
                              className="h-7 px-2 text-[10px] font-mono"
                            >
                              +1d
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={isBusy}
                              onClick={() => void handleReschedule(item, 3)}
                              className="h-7 px-2 text-[10px] font-mono"
                            >
                              +3d
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={isBusy}
                              onClick={() => void handleReschedule(item, 7)}
                              className="h-7 px-2 text-[10px] font-mono"
                            >
                              +7d
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              className="h-7 px-2.5 text-[11px] font-bold bg-primary ml-auto"
                              onClick={() => onConvertLead(item.client)}
                            >
                              <Sparkles className="h-3 w-3 mr-1" /> Convert
                            </Button>
                          </>
                        )}

                        {item.kind === 'renewal' && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-7 px-2.5 text-[11px] ml-auto"
                            onClick={() => onOpenMemberProfile(item.client.id)}
                          >
                            <ExternalLink className="h-3 w-3 mr-1" /> Open Profile
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
};

export default SalesAgendaPanel;
