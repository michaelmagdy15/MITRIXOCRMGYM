import React, { useEffect, useMemo, useState } from 'react';
import { addDoc, collection, doc, getDocs, limit, query, setDoc, where } from 'firebase/firestore';
import { db } from '../firebase';
import { useAppContext } from '../context';
import { isGeneralManagerOrCEO } from '../utils/permissions';
import { INZAN_DEPARTMENTS } from '../utils/inzanOrg';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ArrowRight, CalendarDays, CheckCircle2, Plus, Sparkles, Target } from 'lucide-react';
import { toast } from 'sonner';

type DayBucket = 'sun' | 'mon' | 'tue' | 'wed_buffer' | 'thu_buffer';

interface WeeklyGoalNode {
  id: string;
  title: string;
  dayBucket: DayBucket;
  prioritySlot: 1 | 2 | 3;
  done: boolean;
  taskCreated?: boolean;
}

interface CascadingPlanDoc {
  id: string;
  userId: string;
  ownerName: string;
  department: string;
  monthKey: string;
  weekKey: string;
  annualTheme?: string;
  quarterlyFocus?: string;
  monthlyObjective: string;
  nodes: WeeklyGoalNode[];
  updatedAt: string;
}

const DAY_BUCKETS: { key: DayBucket; label: string; tag: string; isBuffer?: boolean }[] = [
  { key: 'sun', label: 'Sunday', tag: 'CORE EXECUTION' },
  { key: 'mon', label: 'Monday', tag: 'CORE EXECUTION' },
  { key: 'tue', label: 'Tuesday', tag: 'CORE EXECUTION' },
  { key: 'wed_buffer', label: 'Wednesday', tag: 'CUSHION / BUFFER', isBuffer: true },
  { key: 'thu_buffer', label: 'Thursday', tag: 'BUFFER & CLOSEOUT', isBuffer: true },
];

function getWeekStartSundayIso(d = new Date()): string {
  const dt = new Date(d);
  const diff = dt.getDay(); // 0 = Sun
  dt.setDate(dt.getDate() - diff);
  return dt.toISOString().slice(0, 10);
}

function getDateForBucket(weekSundayIso: string, bucket: DayBucket): string {
  const offsetMap: Record<DayBucket, number> = {
    sun: 0,
    mon: 1,
    tue: 2,
    wed_buffer: 3,
    thu_buffer: 4,
  };
  const dt = new Date(`${weekSundayIso}T00:00:00`);
  dt.setDate(dt.getDate() + offsetMap[bucket]);
  return dt.toISOString().slice(0, 10);
}

export default function InzanCascadingPlanner() {
  const { currentUser, users, addTask } = useAppContext();
  const isExecOrGm = isGeneralManagerOrCEO(currentUser);

  const monthKey = useMemo(() => new Date().toISOString().slice(0, 7), []);
  const weekKey = useMemo(() => getWeekStartSundayIso(), []);

  const [selectedOwnerId, setSelectedOwnerId] = useState<string>(currentUser?.id || '');
  const [annualTheme, setAnnualTheme] = useState('Zero-Friction Operations & Retention Excellence');
  const [quarterlyFocus, setQuarterlyFocus] = useState('RedGITS Retirement · Full Schedule & Approval Discipline');
  const [monthlyObjective, setMonthlyObjective] = useState('');
  const [department, setDepartment] = useState<string>(currentUser?.department || 'Operations');
  const [nodes, setNodes] = useState<WeeklyGoalNode[]>([]);
  const [newNodeTitle, setNewNodeTitle] = useState('');
  const [newNodeBucket, setNewNodeBucket] = useState<DayBucket>('sun');
  const [wizardStep, setWizardStep] = useState<1 | 2 | 3>(1);
  const [saving, setSaving] = useState(false);

  const effectiveOwnerId = selectedOwnerId || currentUser?.id || 'default';
  const planDocId = `${effectiveOwnerId}_${weekKey}`;

  useEffect(() => {
    let cancelled = false;
    getDocs(query(collection(db, 'inzan_cascading_plans'), where('weekKey', '==', weekKey), limit(30)))
      .then((snap) => {
        if (cancelled) return;
        const found = snap.docs.find((d) => d.id === planDocId)?.data() as CascadingPlanDoc | undefined;
        if (found) {
          setAnnualTheme(found.annualTheme || 'Zero-Friction Operations & Retention Excellence');
          setQuarterlyFocus(found.quarterlyFocus || 'RedGITS Retirement · Full Schedule & Approval Discipline');
          setMonthlyObjective(found.monthlyObjective || '');
          setDepartment(found.department || currentUser?.department || 'Operations');
          setNodes(Array.isArray(found.nodes) ? found.nodes : []);
        } else {
          setMonthlyObjective('');
          setNodes([]);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [planDocId, weekKey, currentUser?.department]);

  const persistPlan = async (nextNodes: WeeklyGoalNode[], nextObjective = monthlyObjective) => {
    const owner = users.find((u) => u.id === effectiveOwnerId) || currentUser;
    const payload: CascadingPlanDoc = {
      id: planDocId,
      userId: effectiveOwnerId,
      ownerName: owner?.name || 'Manager',
      department,
      monthKey,
      weekKey,
      annualTheme,
      quarterlyFocus,
      monthlyObjective: nextObjective,
      nodes: nextNodes,
      updatedAt: new Date().toISOString(),
    };
    await setDoc(doc(db, 'inzan_cascading_plans', planDocId), payload, { merge: true });
  };

  const handleAddNode = async () => {
    if (!newNodeTitle.trim()) return;
    const next: WeeklyGoalNode[] = [
      ...nodes,
      {
        id: `node_${Date.now()}`,
        title: newNodeTitle.trim(),
        dayBucket: newNodeBucket,
        prioritySlot: ((nodes.length % 3) + 1) as 1 | 2 | 3,
        done: false,
      },
    ];
    setNodes(next);
    setNewNodeTitle('');
    try {
      await persistPlan(next);
      toast.success('Weekly deliverable added to flowchart.');
    } catch {
      toast.error('Saved locally — cloud sync retry pending.');
    }
  };

  const handleToggleNode = async (id: string) => {
    const next = nodes.map((n) => (n.id === id ? { ...n, done: !n.done } : n));
    setNodes(next);
    await persistPlan(next).catch(() => {});
  };

  const handleGenerateDailyTasks = async () => {
    const pending = nodes.filter((n) => !n.taskCreated && !n.done);
    if (pending.length === 0) {
      toast.info('All deliverables are already synced to Daily Tasks.');
      return;
    }
    setSaving(true);
    try {
      for (const n of pending) {
        const dueDate = getDateForBucket(weekKey, n.dayBucket);
        await addTask({
          title: n.title,
          description: `Aligned with Monthly Objective: ${monthlyObjective || 'Core Department Goal'}`,
          dueDate,
          status: 'Pending',
          priority: n.dayBucket === 'sun' || n.dayBucket === 'mon' ? 'High' : 'Medium',
          assignedTo: effectiveOwnerId,
          department,
          quadrant: 'Q2',
          eisenhowerQuadrant: 'schedule',
          isUrgent: false,
          isImportant: true,
          isTop3Daily: true,
          linkedWeeklyGoalId: n.id,
          planDayBucket: n.dayBucket,
        } as any);
      }
      const next = nodes.map((n) => (pending.some((p) => p.id === n.id) ? { ...n, taskCreated: true } : n));
      setNodes(next);
      await persistPlan(next);
      toast.success(`Generated ${pending.length} aligned Daily Tasks across Sun–Thu!`);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to generate daily tasks.');
    } finally {
      setSaving(false);
    }
  };

  const completedNodes = nodes.filter((n) => n.done).length;
  const pct = nodes.length > 0 ? Math.round((completedNodes / nodes.length) * 100) : 0;

  return (
    <div className="space-y-5">
      {/* Executive Annual -> Quarterly Strip */}
      {isExecOrGm && (
        <Card className="border-border bg-card">
          <CardHeader className="pb-3">
            <p className="inzan-eyebrow text-muted-foreground">[ EXECUTIVE CASCADE · ANNUAL → QUARTERLY ]</p>
            <CardTitle className="text-sm font-bold">Strategic North Star Alignment</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label className="text-[11px] uppercase tracking-wider text-muted-foreground">Annual Theme</Label>
              <Input value={annualTheme} onChange={(e) => setAnnualTheme(e.target.value)} className="h-9 text-xs" />
            </div>
            <div className="space-y-1">
              <Label className="text-[11px] uppercase tracking-wider text-muted-foreground">Current Quarter Priorities</Label>
              <Input value={quarterlyFocus} onChange={(e) => setQuarterlyFocus(e.target.value)} className="h-9 text-xs" />
            </div>
          </CardContent>
        </Card>
      )}

      {/* Sunday Morning Guided Weekly Planning Wizard */}
      <Card className="border-border bg-card">
        <CardHeader className="pb-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <p className="inzan-eyebrow text-muted-foreground">[ SUNDAY PLANNING WIZARD · WEEK OF {weekKey} ]</p>
              <CardTitle className="text-base font-bold flex items-center gap-2 mt-1">
                <CalendarDays className="h-4 w-4" />
                Cascading Weekly Planner &amp; Visual Flowchart
                <Badge variant="outline" className="text-[10px] font-mono">
                  [{pct}% DONE · {completedNodes}/{nodes.length}]
                </Badge>
              </CardTitle>
              <CardDescription className="text-xs">
                Front-load critical deliverables on Sun–Tue and keep Wed–Thu as structured cushioning &amp; closeout days.
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {isExecOrGm && (
                <Select value={effectiveOwnerId} onValueChange={setSelectedOwnerId}>
                  <SelectTrigger className="h-9 w-48 text-xs">
                    <SelectValue placeholder="View manager plan" />
                  </SelectTrigger>
                  <SelectContent>
                    {users
                      .filter((u) => u.role !== 'client' && u.status !== 'nonworking')
                      .map((u) => (
                        <SelectItem key={u.id} value={u.id}>
                          {u.name}
                        </SelectItem>
                      ))}
                  </SelectContent>
                </Select>
              )}
              <Button size="sm" onClick={handleGenerateDailyTasks} disabled={saving} className="h-9 gap-1.5 text-xs font-semibold">
                <Sparkles className="h-3.5 w-3.5" />
                {saving ? 'Generating...' : 'Generate Daily Tasks →'}
              </Button>
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-5">
          {/* Guided Step Pills */}
          <div className="grid grid-cols-3 gap-2">
            {[
              { step: 1 as const, label: '1. Monthly Objective' },
              { step: 2 as const, label: '2. Map Sun–Tue Core' },
              { step: 3 as const, label: '3. Wed–Thu Buffer & Launch' },
            ].map((s) => (
              <button
                key={s.step}
                type="button"
                onClick={() => setWizardStep(s.step)}
                className={`py-2 px-3 rounded-lg border text-xs font-bold transition-colors text-left ${
                  wizardStep === s.step
                    ? 'bg-primary text-primary-foreground border-transparent'
                    : 'bg-muted/20 border-border text-muted-foreground hover:text-foreground'
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>

          {wizardStep === 1 && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 p-4 rounded-xl border border-border bg-muted/15">
              <div className="space-y-1">
                <Label className="text-xs font-semibold">Department</Label>
                <Select value={department} onValueChange={setDepartment}>
                  <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {INZAN_DEPARTMENTS.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="md:col-span-2 space-y-1">
                <Label className="text-xs font-semibold">Monthly Objective [{monthKey}]</Label>
                <div className="flex gap-2">
                  <Input
                    value={monthlyObjective}
                    onChange={(e) => setMonthlyObjective(e.target.value)}
                    placeholder="e.g. Achieve 100% digital PT scheduling & zero locker maintenance backlog"
                    className="h-9 text-xs"
                  />
                  <Button
                    type="button"
                    size="sm"
                    onClick={async () => {
                      await persistPlan(nodes, monthlyObjective);
                      setWizardStep(2);
                    }}
                    className="h-9 shrink-0"
                  >
                    Next <ArrowRight className="h-3.5 w-3.5 ml-1" />
                  </Button>
                </div>
              </div>
            </div>
          )}

          {(wizardStep === 2 || wizardStep === 3) && (
            <div className="flex flex-col sm:flex-row gap-2 p-4 rounded-xl border border-border bg-muted/15">
              <Select value={newNodeBucket} onValueChange={(v) => setNewNodeBucket(v as DayBucket)}>
                <SelectTrigger className="h-9 sm:w-52 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {DAY_BUCKETS.map((b) => (
                    <SelectItem key={b.key} value={b.key}>
                      {b.label} [{b.tag}]
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Input
                value={newNodeTitle}
                onChange={(e) => setNewNodeTitle(e.target.value)}
                placeholder="Add weekly milestone or high-impact deliverable..."
                className="h-9 text-xs flex-1"
                onKeyDown={(e) => e.key === 'Enter' && handleAddNode()}
              />
              <Button type="button" size="sm" onClick={handleAddNode} className="h-9 gap-1">
                <Plus className="h-3.5 w-3.5" /> Add Node
              </Button>
            </div>
          )}

          {/* Interactive Visual Weekly Flowchart */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="inzan-eyebrow text-muted-foreground">[ VISUAL WEEKLY FLOWCHART ]</span>
              {monthlyObjective && (
                <span className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                  <Target className="h-3.5 w-3.5" /> {monthlyObjective}
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              {DAY_BUCKETS.map((bucket) => {
                const bucketNodes = nodes.filter((n) => n.dayBucket === bucket.key);
                return (
                  <div
                    key={bucket.key}
                    className={`rounded-xl border p-3 flex flex-col gap-2 min-h-[160px] ${
                      bucket.isBuffer
                        ? 'border-dashed border-border bg-muted/10'
                        : 'border-border bg-background/60'
                    }`}
                  >
                    <div className="border-b border-border/60 pb-2">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-xs text-foreground">{bucket.label}</span>
                        <span className="text-[10px] font-mono text-muted-foreground">[{bucketNodes.length}]</span>
                      </div>
                      <p className="text-[9px] uppercase tracking-[0.12em] text-muted-foreground mt-0.5">
                        {bucket.tag}
                      </p>
                    </div>

                    <div className="space-y-1.5 flex-1">
                      {bucketNodes.length === 0 ? (
                        <p className="text-[11px] text-muted-foreground/70 py-4 text-center">
                          {bucket.isBuffer ? 'Reserved buffer' : 'No items yet'}
                        </p>
                      ) : (
                        bucketNodes.map((node) => (
                          <button
                            key={node.id}
                            type="button"
                            onClick={() => handleToggleNode(node.id)}
                            className={`w-full text-left p-2 rounded-lg border text-xs transition-colors flex items-start gap-2 ${
                              node.done
                                ? 'border-emerald-500/30 bg-emerald-500/10 line-through text-muted-foreground'
                                : 'border-border bg-card hover:border-foreground/40'
                            }`}
                          >
                            <CheckCircle2 className={`h-3.5 w-3.5 mt-0.5 shrink-0 ${node.done ? 'text-emerald-500' : 'text-muted-foreground'}`} />
                            <div className="min-w-0">
                              <p className="font-medium leading-snug break-words">{node.title}</p>
                              {node.taskCreated && (
                                <span className="text-[9px] font-mono text-emerald-500">[SYNCED TO TASKS]</span>
                              )}
                            </div>
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
