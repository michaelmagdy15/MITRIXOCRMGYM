import React, { useMemo, useState } from 'react';
import { AlertTriangle, Bell, CalendarCheck2, Clock, X } from 'lucide-react';
import type { Client } from '../../types';
import {
  buildSalesNotifications,
  type SalesTask,
} from '../../utils/frappeSalesSuite';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

export interface SalesNotificationsPopoverProps {
  tasks: SalesTask[];
  leads: Client[];
  currentUserId?: string;
  canSeeAllSalesNumbers: boolean;
  onOpenLeadWorkspace: (lead: Client) => void;
  onJumpToTasksTab: () => void;
}

/**
 * Live SLA, Overdue Task & 45-Day At-Risk Lead Notification Bell in the Sales Hub header.
 */
export const SalesNotificationsPopover: React.FC<SalesNotificationsPopoverProps> = ({
  tasks,
  leads,
  currentUserId,
  canSeeAllSalesNumbers,
  onOpenLeadWorkspace,
  onJumpToTasksTab,
}) => {
  const [open, setOpen] = useState(false);

  const leadMap = useMemo(() => {
    const map = new Map<string, Client>();
    for (const l of leads) map.set(l.id, l);
    return map;
  }, [leads]);

  const notifications = useMemo(
    () =>
      buildSalesNotifications({
        tasks,
        leads,
        currentUserId,
        canSeeAllSalesNumbers,
      }),
    [tasks, leads, currentUserId, canSeeAllSalesNumbers]
  );

  const highCount = useMemo(
    () => notifications.filter((n) => n.severity === 'high').length,
    [notifications]
  );

  return (
    <div className="relative">
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={() => setOpen((v) => !v)}
        className="h-8 px-2.5 text-xs font-semibold gap-1.5 relative"
        title="Urgent Lead & Follow-Up Alerts"
      >
        <Bell className={`h-3.5 w-3.5 ${highCount > 0 ? 'text-rose-400' : 'text-amber-400'}`} />
        <span className="hidden sm:inline">Alerts</span>
        {notifications.length > 0 && (
          <Badge
            className={`px-1.5 py-0 text-[10px] font-mono ${
              highCount > 0
                ? 'bg-rose-500 text-white'
                : 'bg-amber-500/20 text-amber-300 border-amber-500/40'
            }`}
          >
            {notifications.length}
          </Badge>
        )}
      </Button>

      {open && (
        <div className="fixed inset-x-3 top-20 sm:absolute sm:inset-x-auto sm:right-0 sm:top-auto sm:mt-2 sm:w-96 z-50 rounded-xl border border-border bg-background/95 backdrop-blur-md shadow-2xl overflow-hidden">
          <div className="px-3.5 py-2.5 border-b border-border bg-muted/40 flex items-center justify-between">
            <div className="text-xs font-bold flex items-center gap-1.5">
              <Bell className="h-3.5 w-3.5 text-amber-400" />
              <span>Urgent Lead &amp; Task Alerts ({notifications.length})</span>
            </div>
            <div className="flex items-center gap-1">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-6 px-2 text-[10px]"
                onClick={() => {
                  onJumpToTasksTab();
                  setOpen(false);
                }}
              >
                View All Tasks
              </Button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="p-1 text-muted-foreground hover:text-foreground"
                aria-label="Close alerts"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <div className="max-h-80 overflow-y-auto divide-y divide-border/60">
            {notifications.length === 0 ? (
              <div className="p-6 text-center text-xs text-muted-foreground">
                All clear — no overdue tasks or 45d+ at-risk leads.
              </div>
            ) : (
              notifications.slice(0, 25).map((n) => {
                const targetLead = leadMap.get(n.leadId);
                return (
                  <button
                    key={n.id}
                    type="button"
                    onClick={() => {
                      if (targetLead) {
                        onOpenLeadWorkspace(targetLead);
                      } else {
                        onJumpToTasksTab();
                      }
                      setOpen(false);
                    }}
                    className="w-full text-left px-3.5 py-2.5 hover:bg-muted/50 transition-colors flex items-start gap-2.5"
                  >
                    {n.severity === 'high' ? (
                      <AlertTriangle className="h-4 w-4 text-rose-400 shrink-0 mt-0.5" />
                    ) : n.kind === 'today_task' ? (
                      <CalendarCheck2 className="h-4 w-4 text-sky-400 shrink-0 mt-0.5" />
                    ) : (
                      <Clock className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" />
                    )}
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="text-xs font-semibold text-foreground truncate">
                        {n.title}
                      </div>
                      <div className="text-[11px] text-muted-foreground truncate">
                        {n.subtitle}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
};
