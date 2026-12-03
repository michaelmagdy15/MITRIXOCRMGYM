import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import {
  CheckCircle2,
  Clock,
  ExternalLink,
  FolderOpen,
  AlertTriangle,
  Sparkles,
  BellRing,
  Plus,
  RefreshCw,
  ShieldAlert,
  Radio,
  Trash2,
} from 'lucide-react';
import { auth } from '../firebase';
import { useAppContext } from '../context';
import {
  QUADRANT_META,
  QUADRANT_ORDER,
  type Quadrant,
} from '../../apps/inzan-management/shared/eisenhower';
import { INZAN_DEPARTMENTS } from '../../apps/inzan-management/shared/inzanOrg';
import type { LiveActivityItem, PresenceRecord } from '../../apps/inzan-management/shared/presence';
import SemaryL1SupportConsole from './SemaryL1SupportConsole';

const OPS_API_BASE =
  (typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_INZAN_OPS_API_URL) ||
  'https://ops.inzanathletics.com';

interface OpsTask {
  id: string;
  title: string;
  description?: string;
  department: string;
  quadrant: Quadrant;
  status: string;
  ownerName?: string;
  deadlineAt?: string | null;
}

interface MonthlyCycleItem {
  id: string;
  cycleMonth: string;
  department: string;
  headName: string;
  headEmail: string;
  planDocUrl: string;
  reportDocUrl: string;
  planSubmittedAt: string | null;
  reportSubmittedAt: string | null;
  bullyPingsSent: number;
  lastBullyPingAt: string | null;
}

export default function InzanOpsEmbeddedView() {
  const { currentUser, users, tasks: crmTasks, addTask, updateTask, deleteTask } = useAppContext();
  const [subTab, setSubTab] = useState<'priority' | 'monthly' | 'blockers' | 'support'>('priority');
  const [tasks, setTasks] = useState<OpsTask[]>([]);
  const [cycles, setCycles] = useState<MonthlyCycleItem[]>([]);
  const [cycleMonth, setCycleMonth] = useState<string>('');
  const [activeStaff, setActiveStaff] = useState<PresenceRecord[]>([]);
  const [liveActivity, setLiveActivity] = useState<LiveActivityItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [apiError, setApiError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const staffUsers = useMemo(() => users.filter((u) => u.role !== 'client'), [users]);

  // Eisenhower Task Creator
  const [taskTitle, setTaskTitle] = useState('');
  const [taskDept, setTaskDept] = useState<string>('Operations');
  const [taskAssigneeId, setTaskAssigneeId] = useState<string>('');
  const [taskDueDate, setTaskDueDate] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [isUrgent, setIsUrgent] = useState<boolean>(true);
  const [isImportant, setIsImportant] = useState<boolean>(true);
  const [creatingTask, setCreatingTask] = useState(false);

  // Quick Monthly Submission Form
  const [submitDept, setSubmitDept] = useState<string>('Operations');
  const [submitKind, setSubmitKind] = useState<'plan' | 'report' | 'both'>('both');
  const [submitDocUrl, setSubmitDocUrl] = useState('');
  const [submittingMonthly, setSubmittingMonthly] = useState(false);

  const computedQuadrant: Quadrant = useMemo(() => {
    if (isUrgent && isImportant) return 'Q1';
    if (!isUrgent && isImportant) return 'Q2';
    if (isUrgent && !isImportant) return 'Q3';
    return 'Q4';
  }, [isUrgent, isImportant]);

  const opsFetch = useCallback(async <T,>(path: string, init?: RequestInit): Promise<T> => {
    const token = await auth.currentUser?.getIdToken().catch(() => undefined);
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    };
    const res = await fetch(`${OPS_API_BASE}${path}`, {
      ...init,
      headers: { ...headers, ...(init?.headers as Record<string, string> | undefined) },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `Ops OS returned ${res.status}`);
    }
    return data as T;
  }, []);

  const loadData = useCallback(async () => {
    setLoading(true);
    setApiError(null);
    try {
      const [tasksRes, cyclesRes, presenceRes] = await Promise.all([
        opsFetch<{ tasks: OpsTask[] }>('/api/tasks'),
        opsFetch<{ cycleMonth: string; items: MonthlyCycleItem[] }>('/api/monthly-cycles').catch(() => ({
          cycleMonth: new Date().toISOString().slice(0, 7),
          items: [],
        })),
        opsFetch<{ activeStaff: PresenceRecord[]; recentActivity: LiveActivityItem[] }>(
          '/api/presence/live'
        ).catch(() => ({
          activeStaff: [],
          recentActivity: [],
        })),
      ]);
      setTasks(tasksRes.tasks || []);
      setCycles(cyclesRes.items || []);
      setCycleMonth(cyclesRes.cycleMonth || new Date().toISOString().slice(0, 7));
      setActiveStaff(presenceRes.activeStaff || []);
      setLiveActivity(presenceRes.recentActivity || []);
    } catch (err: any) {
      setApiError(err.message || 'Unable to connect to Ops Management API right now.');
    } finally {
      setLoading(false);
    }
  }, [opsFetch]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    const labelMap: Record<typeof subTab, string> = {
      priority: '1. Tasks & Smart Priority',
      monthly: '2. Monthly Plans & Drive',
      blockers: '3. CEO Overview & Blockers',
      support: '4. On-Site L1 Support',
    };
    opsFetch('/api/presence/heartbeat', {
      method: 'POST',
      body: JSON.stringify({
        activeView: `embedded_${subTab}`,
        entityTitle: labelMap[subTab],
        logOpen: true,
      }),
    }).catch(() => {});

    if (subTab !== 'blockers') return;
    const interval = window.setInterval(() => {
      opsFetch<{ activeStaff: PresenceRecord[]; recentActivity: LiveActivityItem[] }>(
        '/api/presence/live'
      )
        .then((res) => {
          setActiveStaff(res.activeStaff || []);
          setLiveActivity(res.recentActivity || []);
        })
        .catch(() => {});
    }, 25_000);
    return () => window.clearInterval(interval);
  }, [subTab, opsFetch]);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((prev) => (prev === msg ? null : prev)), 4000);
  };

  const handleCreateScoredTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!taskTitle.trim()) return;
    setCreatingTask(true);
    try {
      const effectiveAssigneeId = taskAssigneeId || currentUser?.id || staffUsers[0]?.id || '';
      const assignee = staffUsers.find((u) => u.id === effectiveAssigneeId);
      const priority =
        computedQuadrant === 'Q1'
          ? 'High'
          : computedQuadrant === 'Q2' || computedQuadrant === 'Q3'
            ? 'Medium'
            : 'Low';
      const titleText = taskTitle.trim();
      await addTask({
        title: titleText,
        description: `${taskDept} • ${QUADRANT_META[computedQuadrant].label}`,
        dueDate: taskDueDate || new Date().toISOString().slice(0, 10),
        status: 'Pending',
        priority,
        assignedTo: effectiveAssigneeId,
        department: taskDept,
        quadrant: computedQuadrant,
        isUrgent,
        isImportant,
      });

      // Best-effort sync to external Ops worker without failing local CRM persistence
      opsFetch('/api/tasks', {
        method: 'POST',
        body: JSON.stringify({
          title: titleText,
          description: `${taskDept} • Assigned to ${assignee?.name || assignee?.email || 'Staff'}`,
          department: taskDept,
          isUrgent,
          isImportant,
          quadrant: computedQuadrant,
          ownerName: assignee?.name || assignee?.email,
          deadlineAt: taskDueDate || null,
        }),
      }).catch(() => {});

      setTaskTitle('');
      showToast(`Added "${titleText}" to ${QUADRANT_META[computedQuadrant].label}`);
    } catch (err: any) {
      showToast(err.message || 'Could not save task');
    } finally {
      setCreatingTask(false);
    }
  };

  const handleSubmitMonthly = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmittingMonthly(true);
    try {
      await opsFetch('/api/monthly-cycles/submit', {
        method: 'POST',
        body: JSON.stringify({
          cycleMonth: cycleMonth || undefined,
          department: submitDept,
          kind: submitKind,
          docUrl: submitDocUrl.trim() || undefined,
        }),
      });
      setSubmitDocUrl('');
      showToast(`Marked ${submitDept} (${submitKind}) submitted for ${cycleMonth}`);
      await loadData();
    } catch (err: any) {
      showToast(err.message || 'Could not submit monthly plan/report');
    } finally {
      setSubmittingMonthly(false);
    }
  };

  const handleTriggerBully = async () => {
    try {
      const res = await opsFetch<{ pingsSent: number; cycleMonth: string }>('/api/monthly-cycles/trigger-bully', {
        method: 'POST',
        body: JSON.stringify({ force: false }),
      });
      showToast(`Checked ${res.cycleMonth}: ${res.pingsSent} department head reminder(s) dispatched`);
      await loadData();
    } catch (err: any) {
      showToast(err.message || 'Could not trigger reminders');
    }
  };

  const mergedTasks = useMemo(() => {
    const resolveCrmQuadrant = (t: (typeof crmTasks)[number]): Quadrant => {
      if (t.quadrant && ['Q1', 'Q2', 'Q3', 'Q4'].includes(t.quadrant)) return t.quadrant;
      if (typeof t.isUrgent === 'boolean' && typeof t.isImportant === 'boolean') {
        if (t.isUrgent && t.isImportant) return 'Q1';
        if (!t.isUrgent && t.isImportant) return 'Q2';
        if (t.isUrgent && !t.isImportant) return 'Q3';
        return 'Q4';
      }
      if (t.priority === 'High') return 'Q1';
      if (t.priority === 'Medium') return 'Q2';
      return 'Q4';
    };

    const crmMapped: (OpsTask & { source: 'crm' })[] = crmTasks.map((t) => {
      const assignee = users.find((u) => u.id === t.assignedTo);
      return {
        id: t.id,
        title: t.title,
        description: t.description,
        department: t.department || assignee?.department || 'Operations',
        quadrant: resolveCrmQuadrant(t),
        status: t.status === 'Completed' ? 'completed' : t.status === 'In Progress' ? 'in_progress' : 'open',
        ownerName: assignee?.name || assignee?.email || 'Assigned',
        deadlineAt: t.dueDate || null,
        source: 'crm',
      };
    });

    const crmKeys = new Set(crmMapped.map((t) => `${t.title.trim().toLowerCase()}::${t.quadrant}`));
    const opsMapped: (OpsTask & { source: 'ops' })[] = tasks
      .filter((t) => !crmKeys.has(`${t.title.trim().toLowerCase()}::${t.quadrant}`))
      .map((t) => ({ ...t, source: 'ops' }));

    return [...crmMapped, ...opsMapped];
  }, [crmTasks, tasks, users]);

  const blockedTasks = useMemo(() => mergedTasks.filter((t) => t.status === 'blocked'), [mergedTasks]);
  const openTasks = useMemo(() => mergedTasks.filter((t) => t.status !== 'completed'), [mergedTasks]);
  const completedCount = mergedTasks.length - openTasks.length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-extrabold tracking-tight flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-emerald-500" />
            Inzan Management OS (Embedded Workspace)
          </h2>
          <p className="text-xs text-muted-foreground">
            7 Departments · 26 Roles · Smart Priority Matrix · 1st-of-Month Plan &amp; Report Tracker
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={loadData} disabled={loading}>
            <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => window.open('https://ops.inzanathletics.com', '_blank', 'noopener,noreferrer')}
          >
            <ExternalLink className="h-3.5 w-3.5 mr-1.5" />
            Full Ops Portal
          </Button>
        </div>
      </div>

      {toast && (
        <div className="p-3 rounded-xl border border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300 text-xs font-bold flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{toast}</span>
        </div>
      )}

      {apiError && (
        <div className="p-3.5 rounded-xl border border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>
              Ops API sync note: {apiError}. (Deploy latest Ops worker or open full portal to manage records directly.)
            </span>
          </div>
          <Button
            size="sm"
            variant="outline"
            onClick={() => window.open('https://ops.inzanathletics.com', '_blank', 'noopener,noreferrer')}
          >
            Open ops.inzanathletics.com
          </Button>
        </div>
      )}

      {/* 3 Embedded Main-App Ops Tabs */}
      <div className="flex gap-1 bg-muted/60 rounded-xl p-1 border border-border/60 overflow-x-auto no-scrollbar">
        {(
          [
            { id: 'priority', label: `1. Tasks & Smart Priority (${openTasks.length})` },
            { id: 'monthly', label: `2. Monthly Plans & Drive (${cycles.length || 7} Depts)` },
            { id: 'blockers', label: `3. CEO Overview & Blockers (${blockedTasks.length})` },
            { id: 'support', label: '4. On-Site L1 Support (Semary)' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            data-pill="true"
            onClick={() => setSubTab(tab.id)}
            className={`flex-[1_0_auto] whitespace-nowrap px-3 py-2 rounded-lg text-xs font-bold transition-all ${
              subTab === tab.id ? 'bg-card shadow-sm text-foreground' : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* TAB 1: EISENHOWER TASK CREATOR & 4-QUADRANT BOARD */}
      {subTab === 'priority' && (
        <div className="grid gap-6 lg:grid-cols-12">
          <Card className="lg:col-span-5">
            <CardHeader>
              <CardTitle className="text-sm font-bold flex items-center gap-2">
                <Plus className="h-4 w-4 text-emerald-500" /> Priority Task Creator
              </CardTitle>
              <CardDescription className="text-[11px]">
                Pick the staff assignee, due date, and check Urgent / Important to place into the matrix and CRM Tasks.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleCreateScoredTask} className="space-y-3">
                <div className="space-y-1">
                  <Label className="text-xs">Task Title</Label>
                  <Input
                    value={taskTitle}
                    onChange={(e) => setTaskTitle(e.target.value)}
                    placeholder="e.g. Follow up Visbody API credentials with distributor"
                    required
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <Label className="text-xs">Department</Label>
                    <select
                      value={taskDept}
                      onChange={(e) => setTaskDept(e.target.value)}
                      className="w-full h-9 rounded-md border bg-background px-2 text-xs"
                    >
                      {INZAN_DEPARTMENTS.map((d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Assign To</Label>
                    <select
                      value={taskAssigneeId || currentUser?.id || staffUsers[0]?.id || ''}
                      onChange={(e) => setTaskAssigneeId(e.target.value)}
                      className="w-full h-9 rounded-md border bg-background px-2 text-xs"
                    >
                      {staffUsers.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name || u.email || 'Staff'}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="space-y-1">
                  <Label className="text-xs">Due Date</Label>
                  <Input
                    type="date"
                    value={taskDueDate}
                    onChange={(e) => setTaskDueDate(e.target.value)}
                    className="h-9 text-xs"
                    required
                  />
                </div>

                <div className="grid grid-cols-2 gap-2 pt-1">
                  <label className="flex items-center gap-2 rounded-lg border p-2.5 text-xs cursor-pointer hover:bg-muted/40">
                    <input
                      type="checkbox"
                      checked={isUrgent}
                      onChange={(e) => setIsUrgent(e.target.checked)}
                      className="h-4 w-4 accent-rose-600"
                    />
                    <div>
                      <span className="font-semibold block">Urgent</span>
                      <span className="text-[10px] text-muted-foreground">Time-sensitive</span>
                    </div>
                  </label>
                  <label className="flex items-center gap-2 rounded-lg border p-2.5 text-xs cursor-pointer hover:bg-muted/40">
                    <input
                      type="checkbox"
                      checked={isImportant}
                      onChange={(e) => setIsImportant(e.target.checked)}
                      className="h-4 w-4 accent-emerald-600"
                    />
                    <div>
                      <span className="font-semibold block">Important</span>
                      <span className="text-[10px] text-muted-foreground">High club impact</span>
                    </div>
                  </label>
                </div>

                <div className="p-2.5 rounded-xl border bg-muted/30 flex items-center justify-between text-xs">
                  <div>
                    <span className="text-[10px] uppercase tracking-wider text-muted-foreground block">
                      Target Quadrant
                    </span>
                    <strong className="text-foreground">{QUADRANT_META[computedQuadrant].label}</strong>
                  </div>
                  <Badge variant="outline" className="text-[10px]">
                    {computedQuadrant} • {QUADRANT_META[computedQuadrant].actionWord}
                  </Badge>
                </div>

                <Button type="submit" className="w-full" disabled={creatingTask || !taskTitle.trim()}>
                  {creatingTask ? 'Saving Task...' : 'Create Task'}
                </Button>
              </form>
            </CardContent>
          </Card>

          <div className="lg:col-span-7 grid sm:grid-cols-2 gap-3">
            {QUADRANT_ORDER.map((q) => {
              const meta = QUADRANT_META[q];
              const qTasks = openTasks.filter((t) => t.quadrant === q);
              return (
                <Card key={q} className="border">
                  <CardHeader className="pb-2">
                    <div className="flex items-center justify-between">
                      <CardTitle className="text-xs font-extrabold uppercase tracking-wide">{meta.label}</CardTitle>
                      <Badge variant="secondary" className="text-[10px]">
                        {qTasks.length}
                      </Badge>
                    </div>
                    <CardDescription className="text-[10px]">{meta.subtitle}</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-2 max-h-72 overflow-y-auto">
                    {qTasks.length === 0 ? (
                      <p className="text-[11px] text-muted-foreground italic">No open tasks in {meta.actionWord}.</p>
                    ) : (
                      qTasks.map((t) => (
                        <div key={`${t.source}-${t.id}`} className="p-2 rounded-lg border bg-muted/20 text-xs space-y-1">
                          <div className="flex items-start justify-between gap-2">
                            <div className="font-bold text-foreground line-clamp-2">{t.title}</div>
                            {t.source === 'crm' && (
                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  title="Mark completed"
                                  onClick={() => {
                                    void updateTask(t.id, { status: 'Completed' });
                                  }}
                                  className="text-emerald-600 hover:text-emerald-500 p-0.5"
                                >
                                  <CheckCircle2 className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  title="Delete task"
                                  onClick={() => {
                                    void deleteTask(t.id);
                                  }}
                                  className="text-muted-foreground hover:text-destructive p-0.5"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            )}
                          </div>
                          <div className="text-[10px] text-muted-foreground flex items-center justify-between gap-2">
                            <span>{t.department}</span>
                            <span className="truncate">
                              {t.ownerName || 'Assigned'}
                              {t.deadlineAt ? ` • ${String(t.deadlineAt).slice(0, 10)}` : ''}
                            </span>
                          </div>
                        </div>
                      ))
                    )}
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 2: MONTHLY PLANS, BULLY ENGINE & GOOGLE DRIVE */}
      {subTab === 'monthly' && (
        <div className="grid gap-6 lg:grid-cols-12">
          <Card className="lg:col-span-7">
            <CardHeader>
              <div className="flex items-center justify-between gap-2">
                <div>
                  <CardTitle className="text-sm font-bold flex items-center gap-2">
                    <BellRing className="h-4 w-4 text-amber-500" />
                    Monthly Plan &amp; Report Tracker ({cycleMonth || 'Current Month'})
                  </CardTitle>
                  <CardDescription className="text-[11px]">
                    Automatically reminds department heads every 3 hours starting the 1st of the month until both Plan &amp; Report are submitted.
                  </CardDescription>
                </div>
                <Button size="sm" variant="outline" onClick={handleTriggerBully}>
                  Send 3h Reminders Now
                </Button>
              </div>
            </CardHeader>
            <CardContent className="space-y-2">
              {cycles.length === 0 ? (
                <p className="text-xs text-muted-foreground py-6 text-center italic">
                  Run D1 migration 0003 and deploy worker to populate live monthly department rows.
                </p>
              ) : (
                cycles.map((c) => {
                  const doneBoth = Boolean(c.planSubmittedAt && c.reportSubmittedAt);
                  return (
                    <div
                      key={c.id}
                      className={`p-3 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs ${
                        doneBoth ? 'bg-emerald-500/5 border-emerald-500/30' : 'bg-muted/20'
                      }`}
                    >
                      <div>
                        <div className="font-bold flex items-center gap-2">
                          <span>{c.department}</span>
                          <Badge variant="outline" className="text-[10px]">
                            {c.headName}
                          </Badge>
                        </div>
                        <div className="text-[10px] text-muted-foreground mt-0.5">
                          Plan: {c.planSubmittedAt ? 'Submitted' : 'Missing'} · Report:{' '}
                          {c.reportSubmittedAt ? 'Submitted' : 'Missing'} · Pings sent: {c.bullyPingsSent}
                        </div>
                      </div>
                      <Badge
                        className={
                          doneBoth
                            ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-300 border-emerald-500/30'
                            : 'bg-amber-500/20 text-amber-700 dark:text-amber-300 border-amber-500/30'
                        }
                      >
                        {doneBoth ? 'Complete' : 'Waiting Submission'}
                      </Badge>
                    </div>
                  );
                })
              )}
            </CardContent>
          </Card>

          <div className="lg:col-span-5 space-y-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-sm font-bold flex items-center gap-2">
                  <FolderOpen className="h-4 w-4 text-blue-500" /> Submit Department Plan / Report
                </CardTitle>
              </CardHeader>
              <CardContent>
                <form onSubmit={handleSubmitMonthly} className="space-y-3">
                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <Label className="text-xs">Department</Label>
                      <select
                        value={submitDept}
                        onChange={(e) => setSubmitDept(e.target.value)}
                        className="w-full h-9 rounded-md border bg-background px-2 text-xs"
                      >
                        {INZAN_DEPARTMENTS.map((d) => (
                          <option key={d} value={d}>
                            {d}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">Submission Type</Label>
                      <select
                        value={submitKind}
                        onChange={(e) => setSubmitKind(e.target.value as 'plan' | 'report' | 'both')}
                        className="w-full h-9 rounded-md border bg-background px-2 text-xs"
                      >
                        <option value="both">Both Plan &amp; Report</option>
                        <option value="plan">Monthly Plan Only</option>
                        <option value="report">Prior Month Report Only</option>
                      </select>
                    </div>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Google Drive / Doc Link (optional)</Label>
                    <Input
                      value={submitDocUrl}
                      onChange={(e) => setSubmitDocUrl(e.target.value)}
                      placeholder="https://drive.google.com/..."
                    />
                  </div>
                  <Button type="submit" className="w-full" disabled={submittingMonthly}>
                    {submittingMonthly ? 'Saving...' : 'Mark Submitted'}
                  </Button>
                </form>
              </CardContent>
            </Card>

            <Card className="border bg-muted/20">
              <CardContent className="p-4 flex items-center justify-between gap-3 text-xs">
                <div>
                  <div className="font-bold">Official Google Drive Sync</div>
                  <div className="text-[11px] text-muted-foreground">
                    Live club folders replace sample placeholder sheets across Management Tabs.
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => window.open('https://drive.google.com', '_blank', 'noopener,noreferrer')}
                >
                  Open Drive
                </Button>
              </CardContent>
            </Card>
          </div>
        </div>
      )}

      {/* TAB 3: CEO OVERVIEW & TECH BLOCKERS */}
      {subTab === 'blockers' && (
        <div className="space-y-4">
          <div className="grid sm:grid-cols-3 gap-4">
            <Card>
              <CardContent className="p-4">
                <div className="text-xs text-muted-foreground">Open Department Tasks</div>
                <div className="text-2xl font-black mt-1">{openTasks.length}</div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <div className="text-xs text-muted-foreground">Completed Tasks</div>
                <div className="text-2xl font-black text-emerald-500 mt-1">{completedCount}</div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <div className="text-xs text-muted-foreground">Blocked Items Needing Attention</div>
                <div className="text-2xl font-black text-rose-500 mt-1">{blockedTasks.length}</div>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="text-sm font-bold flex items-center gap-2">
                <ShieldAlert className="h-4 w-4 text-rose-500" /> Tech &amp; Operational Blockers
              </CardTitle>
              <CardDescription className="text-[11px]">
                Hardware, Wi-Fi, app approvals, or cross-department dependencies currently marked Blocked.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-2">
              {blockedTasks.length === 0 ? (
                <div className="p-6 text-center text-xs text-muted-foreground flex flex-col items-center gap-2">
                  <Clock className="h-5 w-5 text-emerald-500" />
                  <span>Zero tasks are currently marked Blocked.</span>
                </div>
              ) : (
                blockedTasks.map((b) => (
                  <div key={b.id} className="p-3 rounded-xl border border-rose-500/30 bg-rose-500/5 text-xs flex items-center justify-between">
                    <div>
                      <div className="font-bold text-foreground">{b.title}</div>
                      <div className="text-[10px] text-muted-foreground">
                        {b.department} · Owner: {b.ownerName || 'Assigned'}
                      </div>
                    </div>
                    <Badge variant="destructive" className="text-[10px]">
                      Blocked
                    </Badge>
                  </div>
                ))
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <div className="flex items-center justify-between gap-2">
                <CardTitle className="text-sm font-bold flex items-center gap-2">
                  <span className="relative flex h-2.5 w-2.5">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                    <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-500" />
                  </span>
                  <Radio className="h-4 w-4 text-emerald-500" /> Live Staff Online &amp; Activity Feed (Google Sheets Effect)
                </CardTitle>
                <Badge variant="outline" className="text-[10px]">
                  {activeStaff.length} Online
                </Badge>
              </div>
              <CardDescription className="text-[11px]">
                Real-time visibility into who currently has Ops workspaces open and recent edits across all 7 departments.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex flex-wrap gap-2">
                {activeStaff.length === 0 ? (
                  <p className="text-xs text-muted-foreground">No active Ops sessions detected in the last 5 minutes.</p>
                ) : (
                  activeStaff.map((st) => (
                    <div
                      key={st.staffId}
                      className="flex items-center gap-2 px-3 py-1.5 rounded-full border border-emerald-500/35 bg-emerald-500/10 text-xs"
                    >
                      <span className="h-2 w-2 rounded-full bg-emerald-500" />
                      <span className="font-bold">{st.fullName}</span>
                      <span className="text-muted-foreground">
                        · {st.department} ({st.entityTitle || st.activeView})
                      </span>
                    </div>
                  ))
                )}
              </div>

              {liveActivity.length > 0 && (
                <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
                  {liveActivity.slice(0, 10).map((item) => (
                    <div
                      key={item.id}
                      className="p-2.5 rounded-xl border bg-muted/20 text-xs flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0 truncate">
                        <span className="font-bold">{item.actorName}</span>{' '}
                        <span className="text-muted-foreground">
                          {item.action.replace(/_/g, ' ')}{' '}
                          {String(item.details?.entityTitle || item.entityType)}
                        </span>
                      </div>
                      <span className="text-[10px] text-muted-foreground shrink-0">
                        {new Date(item.createdAt).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* TAB 4: SEMARY L1 GUARDED SUPPORT CONSOLE */}
      {subTab === 'support' && <SemaryL1SupportConsole />}
    </div>
  );
}
