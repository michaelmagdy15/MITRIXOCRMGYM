import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarCheck2,
  CheckCircle2,
  Clock,
  Phone,
  Pin,
  PinOff,
  Plus,
  Search,
  StickyNote,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import type { Client, User } from '../../types';
import { openClickToCallModal } from '../../services/clickToCallService';
import { safeFormatDate } from '../../utils/dateUtils';
import {
  classifyTaskTiming,
  type SalesPinnedNote,
  type SalesTask,
  type SalesTaskPriority,
} from '../../utils/frappeSalesSuite';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

export interface SalesTasksAndNotesPanelProps {
  tasks: SalesTask[];
  notes: SalesPinnedNote[];
  clients: Client[];
  currentUser: User | null;
  canSeeAllSalesNumbers: boolean;
  onCreateTask: (input: {
    title: string;
    lead: Client;
    priority: SalesTaskPriority;
    dueAt: string;
  }) => Promise<void>;
  onToggleTaskDone: (task: SalesTask) => Promise<void>;
  onDeleteTask: (taskId: string) => Promise<void>;
  onTogglePinNote: (note: SalesPinnedNote) => Promise<void>;
  onOpenLeadWorkspace: (lead: Client) => void;
}

type TaskBucketFilter = 'all_open' | 'overdue' | 'today' | 'upcoming' | 'done';

/**
 * Frappe CRM-inspired first-class Tasks queue & Pinned Notes hub for Sales Reps and Managers.
 */
export const SalesTasksAndNotesPanel: React.FC<SalesTasksAndNotesPanelProps> = ({
  tasks,
  notes,
  clients,
  currentUser,
  canSeeAllSalesNumbers,
  onCreateTask,
  onToggleTaskDone,
  onDeleteTask,
  onTogglePinNote,
  onOpenLeadWorkspace,
}) => {
  const [subTab, setSubTab] = useState<'tasks' | 'notes'>('tasks');
  const [scope, setScope] = useState<'mine' | 'team'>('mine');
  const [filter, setFilter] = useState<TaskBucketFilter>('all_open');
  const [leadSearch, setLeadSearch] = useState('');
  const [selectedLeadId, setSelectedLeadId] = useState('');
  const [newTitle, setNewTitle] = useState('');
  const [newPriority, setNewPriority] = useState<SalesTaskPriority>('high');
  const [newDueAt, setNewDueAt] = useState(() =>
    new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString().slice(0, 16)
  );
  const [creating, setCreating] = useState(false);

  const clientById = useMemo(() => {
    const map = new Map<string, Client>();
    for (const c of clients) map.set(c.id, c);
    return map;
  }, [clients]);

  const matchingLeads = useMemo(() => {
    const q = leadSearch.trim().toLowerCase();
    if (!q) return clients.slice(0, 15);
    return clients
      .filter(
        (c) =>
          c.name?.toLowerCase().includes(q) ||
          c.phone?.includes(q) ||
          c.memberId?.toLowerCase().includes(q)
      )
      .slice(0, 20);
  }, [clients, leadSearch]);

  const scopedTasks = useMemo(() => {
    const effectiveScope = canSeeAllSalesNumbers ? scope : 'mine';
    return tasks.filter((t) =>
      effectiveScope === 'team' ? true : !currentUser?.id || t.assigneeId === currentUser.id
    );
  }, [tasks, scope, canSeeAllSalesNumbers, currentUser?.id]);

  const counts = useMemo(() => {
    let overdue = 0;
    let today = 0;
    let upcoming = 0;
    let done = 0;
    const now = Date.now();
    for (const t of scopedTasks) {
      const bucket = classifyTaskTiming(t.dueAt, t.status, now);
      if (bucket === 'done') done += 1;
      else if (bucket === 'overdue') overdue += 1;
      else if (bucket === 'today') today += 1;
      else upcoming += 1;
    }
    return { overdue, today, upcoming, done, open: overdue + today + upcoming };
  }, [scopedTasks]);

  const visibleTasks = useMemo(() => {
    const now = Date.now();
    return scopedTasks
      .filter((t) => {
        const b = classifyTaskTiming(t.dueAt, t.status, now);
        if (filter === 'all_open') return b !== 'done';
        return b === filter;
      })
      .sort((a, b) => Date.parse(a.dueAt) - Date.parse(b.dueAt));
  }, [scopedTasks, filter]);

  const visibleNotes = useMemo(() => {
    const effectiveScope = canSeeAllSalesNumbers ? scope : 'mine';
    return notes
      .filter((n) =>
        effectiveScope === 'team' ? true : !currentUser?.id || n.authorId === currentUser.id
      )
      .sort((a, b) => {
        if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
        return Date.parse(b.updatedAt || b.createdAt) - Date.parse(a.updatedAt || a.createdAt);
      });
  }, [notes, scope, canSeeAllSalesNumbers, currentUser?.id]);

  const handleQuickCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetLead = clientById.get(selectedLeadId) || matchingLeads[0];
    if (!targetLead) {
      toast.error('Select a lead or member first');
      return;
    }
    if (!newTitle.trim()) {
      toast.error('Enter a task title');
      return;
    }
    setCreating(true);
    try {
      await onCreateTask({
        title: newTitle.trim(),
        lead: targetLead,
        priority: newPriority,
        dueAt: new Date(newDueAt || Date.now() + 3600_000).toISOString(),
      });
      setNewTitle('');
      toast.success(`Task added for ${targetLead.name}`);
    } catch {
      toast.error('Could not save task');
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant={subTab === 'tasks' ? 'default' : 'outline'}
            className="h-8 text-xs gap-1.5"
            onClick={() => setSubTab('tasks')}
          >
            <CalendarCheck2 className="h-3.5 w-3.5" />
            My Action Tasks ({counts.open})
          </Button>
          <Button
            size="sm"
            variant={subTab === 'notes' ? 'default' : 'outline'}
            className="h-8 text-xs gap-1.5"
            onClick={() => setSubTab('notes')}
          >
            <StickyNote className="h-3.5 w-3.5" />
            Pinned Notes ({visibleNotes.filter((n) => n.isPinned).length})
          </Button>
        </div>

        {canSeeAllSalesNumbers && (
          <div className="flex items-center gap-1.5">
            <Button
              size="sm"
              variant={scope === 'mine' ? 'secondary' : 'outline'}
              className="h-8 text-xs"
              onClick={() => setScope('mine')}
            >
              My Queue
            </Button>
            <Button
              size="sm"
              variant={scope === 'team' ? 'secondary' : 'outline'}
              className="h-8 text-xs"
              onClick={() => setScope('team')}
            >
              Full Team Queue
            </Button>
          </div>
        )}
      </div>

      {subTab === 'tasks' ? (
        <>
          {/* Quick Task Creator */}
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm flex items-center gap-2">
                <Plus className="h-4 w-4 text-primary" />
                Quick Follow-Up Task
              </CardTitle>
              <CardDescription className="text-xs">
                Attach structured follow-ups, tour confirmations, or debt reminders directly to any prospect.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleQuickCreate} className="grid grid-cols-1 md:grid-cols-12 gap-2">
                <div className="md:col-span-3 relative">
                  <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 top-2.5" />
                  <Input
                    value={leadSearch}
                    onChange={(e) => setLeadSearch(e.target.value)}
                    placeholder="Find lead / member..."
                    className="h-8 text-xs pl-8"
                  />
                </div>
                <div className="md:col-span-3">
                  <Select
                    value={selectedLeadId || matchingLeads[0]?.id || ''}
                    onValueChange={setSelectedLeadId}
                  >
                    <SelectTrigger className="h-8 text-xs">
                      <SelectValue placeholder="Choose person" />
                    </SelectTrigger>
                    <SelectContent>
                      {matchingLeads.map((c) => (
                        <SelectItem key={c.id} value={c.id}>
                          {c.name} {c.memberId ? `(#${c.memberId})` : ''}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <Input
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="Task title..."
                  className="h-8 text-xs md:col-span-3"
                />
                <Select
                  value={newPriority}
                  onValueChange={(v) => setNewPriority(v as SalesTaskPriority)}
                >
                  <SelectTrigger className="h-8 text-xs md:col-span-1">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="high">High</SelectItem>
                    <SelectItem value="medium">Med</SelectItem>
                    <SelectItem value="low">Low</SelectItem>
                  </SelectContent>
                </Select>
                <div className="md:col-span-2 flex gap-1.5">
                  <Input
                    type="datetime-local"
                    value={newDueAt}
                    onChange={(e) => setNewDueAt(e.target.value)}
                    className="h-8 text-xs flex-1"
                  />
                  <Button type="submit" size="sm" className="h-8 px-3 text-xs" disabled={creating}>
                    Add
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>

          {/* Timing Filter Pills */}
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'all_open', label: `All Open (${counts.open})` },
                { id: 'overdue', label: `Overdue (${counts.overdue})` },
                { id: 'today', label: `Due Today (${counts.today})` },
                { id: 'upcoming', label: `Upcoming (${counts.upcoming})` },
                { id: 'done', label: `Completed (${counts.done})` },
              ] as const
            ).map((f) => (
              <Button
                key={f.id}
                size="sm"
                variant={filter === f.id ? 'default' : 'outline'}
                className="h-7 text-xs"
                onClick={() => setFilter(f.id)}
              >
                {f.label}
              </Button>
            ))}
          </div>

          <div className="space-y-2">
            {visibleTasks.length === 0 ? (
              <Card>
                <CardContent className="py-10 text-center text-xs text-muted-foreground">
                  No tasks in this view.
                </CardContent>
              </Card>
            ) : (
              visibleTasks.map((task) => {
                const timing = classifyTaskTiming(task.dueAt, task.status);
                const lead = clientById.get(task.leadId);
                return (
                  <Card
                    key={task.id}
                    className={
                      timing === 'overdue' ? 'border-rose-500/40 bg-rose-500/5' : undefined
                    }
                  >
                    <CardContent className="p-3 flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-start gap-3 min-w-0">
                        <button
                          type="button"
                          onClick={() => void onToggleTaskDone(task)}
                          className={`mt-0.5 h-5 w-5 rounded-full border flex items-center justify-center transition-colors ${
                            task.status === 'done'
                              ? 'bg-emerald-500 border-emerald-500 text-white'
                              : 'border-muted-foreground/40 hover:border-primary'
                          }`}
                          title={task.status === 'done' ? 'Reopen task' : 'Complete task'}
                        >
                          {task.status === 'done' && <CheckCircle2 className="h-3.5 w-3.5" />}
                        </button>
                        <div className="min-w-0 space-y-0.5">
                          <div
                            className={`text-sm font-semibold ${
                              task.status === 'done' ? 'line-through text-muted-foreground' : ''
                            }`}
                          >
                            {task.title}
                          </div>
                          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                            <button
                              type="button"
                              className="font-medium text-primary hover:underline"
                              onClick={() => {
                                if (lead) onOpenLeadWorkspace(lead);
                              }}
                            >
                              {task.leadName}
                            </button>
                            <span>·</span>
                            <span className="inline-flex items-center gap-1">
                              {timing === 'overdue' ? (
                                <AlertTriangle className="h-3 w-3 text-rose-400" />
                              ) : (
                                <Clock className="h-3 w-3" />
                              )}
                              {safeFormatDate(task.dueAt, 'MMM d, HH:mm')}
                            </span>
                            {canSeeAllSalesNumbers && task.assigneeName && (
                              <>
                                <span>·</span>
                                <span>Assignee: {task.assigneeName}</span>
                              </>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <Badge
                          variant={task.priority === 'high' ? 'destructive' : 'outline'}
                          className="text-[10px] uppercase"
                        >
                          {task.priority}
                        </Badge>
                        {task.leadPhone && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 px-2 text-xs gap-1"
                            onClick={() =>
                              openClickToCallModal({
                                clientId: lead?.id || task.leadId,
                                memberId: lead?.memberId,
                                name: task.leadName || 'Lead',
                                phone: task.leadPhone || '',
                                branch: lead?.branch,
                                source: lead?.source,
                                status: lead?.status,
                              })
                            }
                          >
                            <Phone className="h-3 w-3 text-emerald-400" />
                            Call
                          </Button>
                        )}
                        {lead && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 px-2.5 text-xs"
                            onClick={() => onOpenLeadWorkspace(lead)}
                          >
                            Workspace
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2 text-muted-foreground hover:text-destructive"
                          onClick={() => void onDeleteTask(task.id)}
                          title="Delete task"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </CardContent>
                  </Card>
                );
              })
            )}
          </div>
        </>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {visibleNotes.length === 0 ? (
            <Card className="md:col-span-2">
              <CardContent className="py-10 text-center text-xs text-muted-foreground">
                No notes saved yet. Open any lead’s Workspace drawer to add pinned highlights.
              </CardContent>
            </Card>
          ) : (
            visibleNotes.map((note) => {
              const lead = clientById.get(note.leadId);
              return (
                <Card
                  key={note.id}
                  className={note.isPinned ? 'border-amber-500/40 bg-amber-500/5' : undefined}
                >
                  <CardContent className="p-3.5 space-y-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        className="font-semibold text-sm text-primary hover:underline text-left"
                        onClick={() => {
                          if (lead) onOpenLeadWorkspace(lead);
                        }}
                      >
                        {note.leadName}
                      </button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-xs gap-1"
                        onClick={() => void onTogglePinNote(note)}
                      >
                        {note.isPinned ? (
                          <>
                            <PinOff className="h-3.5 w-3.5 text-amber-400" /> Unpin
                          </>
                        ) : (
                          <>
                            <Pin className="h-3.5 w-3.5" /> Pin
                          </>
                        )}
                      </Button>
                    </div>
                    <p className="text-foreground whitespace-pre-wrap leading-relaxed">
                      {note.content}
                    </p>
                    <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                      <span>{note.authorName}</span>
                      <span>{safeFormatDate(note.updatedAt || note.createdAt, 'MMM d, HH:mm')}</span>
                    </div>
                  </CardContent>
                </Card>
              );
            })
          )}
        </div>
      )}
    </div>
  );
};
