import React, { useState, useEffect, useMemo } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import {
  AlertTriangle,
  BellRing,
  CheckCircle2,
  ClipboardCheck,
  Download,
  Lock,
  Plus,
  Send,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { addDoc, collection, doc, getDocs, setDoc } from 'firebase/firestore';
import { auth, db } from '../firebase';
import { useAppContext } from '../context';
import { cleanData } from '../utils';
import { downloadFile } from '../utils/download';
import { formatCurrencyAmount } from '../utils/pricing';
import { isGeneralManagerOrCEO } from '../utils/permissions';
import {
  computeBudgetTotals,
  computeKpiAchievementPct,
  computePlanCompletionScore,
  createEmptyMonthlyPlan,
  InzanMonthlyPlanDoc,
  MONTHLY_PLAN_DEPARTMENTS,
  MonthlyPlanDepartment,
  MonthlyPlanStatus,
  resolveUserMonthlyDepartment,
} from '../utils/inzanMonthlyPlanSchema';

const WIZARD_STEPS = [
  { id: 1, title: 'Overview & Focus' },
  { id: 2, title: 'Top 3 Goals' },
  { id: 3, title: 'KPI Targets & Progress' },
  { id: 4, title: 'Action Plan' },
  { id: 5, title: 'Budget & Risks' },
] as const;

const OPS_API_BASE =
  (typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_INZAN_OPS_API_URL) ||
  'https://ops.inzanathletics.com';

interface InzanMonthlyPlanWizardProps {
  onPlansUpdated?: () => void;
}

export default function InzanMonthlyPlanWizard({ onPlansUpdated }: InzanMonthlyPlanWizardProps) {
  const { currentUser, users, addTask } = useAppContext();

  const [cycleMonth, setCycleMonth] = useState<string>(() => new Date().toISOString().slice(0, 7));
  const defaultDept = useMemo(() => resolveUserMonthlyDepartment(currentUser), [currentUser]);
  const [selectedDept, setSelectedDept] = useState<MonthlyPlanDepartment>(defaultDept);
  const [activeStep, setActiveStep] = useState<number>(1);
  const [plansByDept, setPlansByDept] = useState<Record<string, InzanMonthlyPlanDoc>>({});
  const [draftPlan, setDraftPlan] = useState<InzanMonthlyPlanDoc>(() =>
    createEmptyMonthlyPlan(defaultDept, new Date().toISOString().slice(0, 7), currentUser?.name || '', currentUser?.email || '')
  );
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [remindingDept, setRemindingDept] = useState<string | null>(null);

  const isExecutiveOrAdmin = useMemo(() => {
    const r = String(currentUser?.role || '').toLowerCase();
    return (
      r === 'super_admin' ||
      r === 'admin' ||
      r === 'crm_admin' ||
      isGeneralManagerOrCEO(currentUser)
    );
  }, [currentUser]);

  const loadPlansForMonth = async () => {
    setLoading(true);
    try {
      const snap = await getDocs(collection(db, 'inzanMonthlyPlans'));
      const map: Record<string, InzanMonthlyPlanDoc> = {};
      for (const docSnap of snap.docs) {
        const data = docSnap.data() as InzanMonthlyPlanDoc;
        if (data.cycleMonth === cycleMonth) {
          map[data.department] = { ...data, id: docSnap.id };
        }
      }
      setPlansByDept(map);
    } catch (err) {
      console.error('[MonthlyPlanWizard] Error loading plans:', err);
      toast.error('Failed loading monthly plans');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadPlansForMonth();
  }, [cycleMonth]);

  // Sync active editor whenever month or department switches
  useEffect(() => {
    const existing = plansByDept[selectedDept];
    if (existing) {
      setDraftPlan(existing);
    } else {
      setDraftPlan(
        createEmptyMonthlyPlan(
          selectedDept,
          cycleMonth,
          selectedDept === defaultDept ? currentUser?.name || '' : '',
          selectedDept === defaultDept ? currentUser?.email || '' : ''
        )
      );
    }
  }, [selectedDept, cycleMonth, plansByDept]);

  const completion = useMemo(() => computePlanCompletionScore(draftPlan), [draftPlan]);
  const budgetTotals = useMemo(() => computeBudgetTotals(draftPlan.budget), [draftPlan.budget]);

  const persistPlan = async (targetStatus: MonthlyPlanStatus) => {
    setSaving(true);
    try {
      const nowIso = new Date().toISOString();
      const docId = `${cycleMonth}_${selectedDept}`;
      const payload: InzanMonthlyPlanDoc = {
        ...draftPlan,
        id: docId,
        cycleMonth,
        department: selectedDept,
        status: targetStatus,
        updatedAt: nowIso,
        updatedBy: currentUser?.name || currentUser?.email || 'Manager',
        submittedAt:
          targetStatus !== 'draft'
            ? draftPlan.submittedAt || nowIso
            : draftPlan.submittedAt,
        closedAt: targetStatus === 'closed' ? nowIso : draftPlan.closedAt,
      };

      await setDoc(doc(db, 'inzanMonthlyPlans', docId), cleanData(payload));

      // Best-effort sync with external Ops API monthly cycle tracker
      try {
        const token = await auth.currentUser?.getIdToken().catch(() => undefined);
        if (token) {
          await fetch(`${OPS_API_BASE}/api/monthly-cycles/submit`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              cycleMonth,
              department: selectedDept === 'Management' ? 'Executive' : selectedDept,
              kind: targetStatus === 'closed' ? 'both' : 'plan',
            }),
          }).catch(() => {});
        }
      } catch {}

      setPlansByDept((prev) => ({ ...prev, [selectedDept]: payload }));
      setDraftPlan(payload);
      onPlansUpdated?.();

      const labelMap: Record<MonthlyPlanStatus, string> = {
        draft: 'Draft saved',
        submitted: 'Monthly Plan submitted',
        mid_month_checked: 'Mid-month KPI check-in saved',
        closed: 'Month closed as Final Report',
      };
      toast.success(`${selectedDept} (${cycleMonth}): ${labelMap[targetStatus]}`);
    } catch (err: any) {
      toast.error(err?.message || 'Could not save monthly plan');
    } finally {
      setSaving(false);
    }
  };

  const handleSendFollowUpReminder = async (dept: MonthlyPlanDepartment) => {
    setRemindingDept(dept);
    try {
      const nowIso = new Date().toISOString();
      const docId = `${cycleMonth}_${dept}`;
      const existing = plansByDept[dept] || createEmptyMonthlyPlan(dept, cycleMonth, '', '');
      const nextCount = (existing.reminderCount || 0) + 1;
      const updated: InzanMonthlyPlanDoc = {
        ...existing,
        id: docId,
        reminderCount: nextCount,
        lastReminderAt: nowIso,
        updatedAt: nowIso,
      };
      await setDoc(doc(db, 'inzanMonthlyPlans', docId), cleanData(updated));

      // Find department manager(s) in CRM users & write in-app notifications
      const matchingManagers = users.filter((u) => {
        if (u.role === 'client') return false;
        const resolved = resolveUserMonthlyDepartment(u);
        return resolved === dept;
      });
      await Promise.all(
        matchingManagers.slice(0, 5).map((u) =>
          addDoc(collection(db, 'notifications'), {
            recipientId: u.id,
            recipientUid: u.id,
            title: `${dept} Monthly Plan Due (${cycleMonth})`,
            message: `Reminder #${nextCount}: Please complete and submit your ${dept} Monthly Plan inside Management OS.`,
            type: 'monthly_plan_reminder',
            read: false,
            createdAt: nowIso,
          }).catch(() => null)
        )
      );

      setPlansByDept((prev) => ({ ...prev, [dept]: updated }));
      toast.success(`Follow-up reminder sent to ${dept} (${matchingManagers.length} staff notified)`);
    } catch (err: any) {
      toast.error(err?.message || 'Failed sending reminder');
    } finally {
      setRemindingDept(null);
    }
  };

  const handleSyncActionToCrmTask = async (actionIdx: number) => {
    const item = draftPlan.actionPlan[actionIdx];
    if (!item || !item.task.trim()) {
      toast.error('Enter a task description before syncing');
      return;
    }
    try {
      await addTask({
        title: item.task.trim(),
        description: `[${selectedDept} Monthly Plan · ${cycleMonth} · Goal #${item.goalIndex}] ${item.notes || ''}`.trim(),
        dueDate: item.dueDate || `${cycleMonth}-28`,
        status: item.status === 'Done' ? 'Completed' : item.status === 'In Progress' ? 'In Progress' : 'Pending',
        priority: 'High',
        assignedTo: currentUser?.id || '',
        department: selectedDept,
      });
      toast.success(`Synced "${item.task.trim()}" to CRM Tasks`);
    } catch (err: any) {
      toast.error(err?.message || 'Failed syncing task');
    }
  };

  const handleExportCsv = () => {
    const lines: string[][] = [
      [`${draftPlan.department}: Monthly Plan`],
      ['Month', draftPlan.cycleMonth],
      ['Department manager', draftPlan.managerName],
      ['Prepared on', draftPlan.preparedOn],
      ['Focus this month', draftPlan.focusThisMonth],
      ['Status', draftPlan.status],
      [],
      ['Top 3 Goals'],
      ['#', 'Goal', 'How we measure it', 'Target', 'Owner', 'Status'],
      ...draftPlan.goals.map((g) => [String(g.index), g.goal, g.measurement, g.target, g.owner, g.status]),
      [],
      ['KPI Targets'],
      ['KPI', 'Last month', 'Target', 'Mid-month', 'Final', '% of target'],
      ...draftPlan.kpis.map((k) => {
        const pct = computeKpiAchievementPct(k, true);
        return [k.label, k.lastMonth, k.target, k.midMonth, k.finalValue, pct !== null ? `${pct}%` : ''];
      }),
      [],
      ['Budget (EGP)'],
      ['Line', 'Budget', 'Actual', 'Difference', 'Notes'],
      ...draftPlan.budget.map((b) => [
        b.line,
        String(b.budget || 0),
        String(b.actual || 0),
        String((b.budget || 0) - (b.actual || 0)),
        b.notes,
      ]),
      ['Total', String(budgetTotals.totalBudget), String(budgetTotals.totalActual), String(budgetTotals.totalDifference), ''],
      [],
      ['Risks and support needed'],
      ['Risk or blocker', 'Impact on goals', 'Plan to handle it', 'Help needed from'],
      ...draftPlan.risks.map((r) => [r.risk, r.impact, r.mitigation, r.helpNeededFrom]),
    ];

    const csv = lines
      .map((row) => row.map((cell) => `"${String(cell ?? '').replace(/"/g, '""')}"`).join(','))
      .join('\n');
    downloadFile(new Blob([csv], { type: 'text/csv;charset=utf-8;' }), `${selectedDept}_Monthly_Plan_${cycleMonth}.csv`);
    toast.success(`Exported ${selectedDept}_Monthly_Plan_${cycleMonth}.csv`);
  };

  const statusBadge = (status?: MonthlyPlanStatus | 'missing') => {
    switch (status) {
      case 'closed':
        return <Badge className="bg-emerald-500/20 text-emerald-600 dark:text-emerald-300 border-emerald-500/40 text-[10px]">Closed</Badge>;
      case 'mid_month_checked':
        return <Badge className="bg-blue-500/20 text-blue-600 dark:text-blue-300 border-blue-500/40 text-[10px]">Mid-Month</Badge>;
      case 'submitted':
        return <Badge className="bg-teal-500/20 text-teal-600 dark:text-teal-300 border-teal-500/40 text-[10px]">Submitted</Badge>;
      case 'draft':
        return <Badge className="bg-amber-500/20 text-amber-700 dark:text-amber-300 border-amber-500/40 text-[10px]">Draft</Badge>;
      default:
        return <Badge variant="outline" className="text-[10px] text-rose-500 border-rose-500/40">Missing</Badge>;
    }
  };

  return (
    <div className="space-y-5">
      {/* Header Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className="text-lg font-extrabold tracking-tight flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-emerald-500" />
            Interactive Monthly Plan &amp; Report Wizard ({cycleMonth})
          </h3>
          <p className="text-xs text-muted-foreground">
            Replaces static monthly Excel files. Auto-prompts managers on the 1st of each month until submitted and closed.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Input
            type="month"
            value={cycleMonth}
            onChange={(e) => setCycleMonth(e.target.value)}
            className="w-40 h-9 text-xs rounded-xl"
          />
          <Button variant="outline" size="sm" onClick={handleExportCsv} className="rounded-xl">
            <Download className="h-3.5 w-3.5 mr-1.5" /> CSV
          </Button>
        </div>
      </div>

      {/* 7-Department Live Completion Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
        {MONTHLY_PLAN_DEPARTMENTS.map((dept) => {
          const p = plansByDept[dept];
          const isSelected = dept === selectedDept;
          const isLockedForUser = !isExecutiveOrAdmin && dept !== defaultDept;
          return (
            <div
              key={dept}
              onClick={() => {
                if (isLockedForUser) {
                  toast.info(`Role-scoped to your department (${defaultDept}). Managers/CEO can view all 7.`);
                  return;
                }
                setSelectedDept(dept);
              }}
              className={`rounded-xl border p-2.5 text-xs transition-all cursor-pointer flex flex-col justify-between gap-1.5 ${
                isSelected
                  ? 'border-emerald-500 bg-emerald-500/10 shadow-xs'
                  : isLockedForUser
                  ? 'opacity-60 bg-muted/20 cursor-not-allowed'
                  : 'bg-card hover:bg-muted/30'
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="font-bold truncate">{dept}</span>
                {isLockedForUser && <Lock className="h-3 w-3 text-muted-foreground shrink-0" />}
              </div>
              <div className="flex items-center justify-between gap-1">
                {statusBadge(p?.status || 'missing')}
                {(p?.reminderCount || 0) > 0 && (
                  <span className="text-[10px] text-amber-600 dark:text-amber-400 font-mono">
                    {p?.reminderCount}×🔔
                  </span>
                )}
              </div>
              {isExecutiveOrAdmin && (!p || p.status === 'draft') && (
                <button
                  type="button"
                  disabled={remindingDept === dept}
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleSendFollowUpReminder(dept);
                  }}
                  className="mt-0.5 text-[10px] font-semibold text-amber-600 dark:text-amber-400 hover:underline flex items-center gap-1"
                >
                  <BellRing className="h-3 w-3" />
                  {remindingDept === dept ? 'Sending...' : 'Nudge Manager'}
                </button>
              )}
            </div>
          );
        })}
      </div>

      {/* Selected Department Wizard Card */}
      <Card>
        <CardHeader className="pb-3 border-b">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <CardTitle className="text-base font-extrabold">
                  {selectedDept} Department · {cycleMonth}
                </CardTitle>
                {statusBadge(draftPlan.status)}
                <Badge variant="outline" className="text-[10px]">
                  {completion.pct}% Complete
                </Badge>
              </div>
              <CardDescription className="text-xs">
                {completion.missingItems.length > 0
                  ? `Still needed to submit: ${completion.missingItems.join(' · ')}`
                  : 'All required sections ready for submission or final close.'}
              </CardDescription>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={saving || loading}
                onClick={() => void persistPlan('draft')}
              >
                Save Draft
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={saving || loading || !completion.isReadyToSubmit}
                onClick={() => void persistPlan('submitted')}
                className="bg-emerald-600 hover:bg-emerald-500 text-white"
              >
                <Send className="h-3.5 w-3.5 mr-1" /> Submit Plan
              </Button>
              {draftPlan.status !== 'draft' && (
                <>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={saving || loading}
                    onClick={() => void persistPlan('mid_month_checked')}
                  >
                    Mid-Month Check
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    disabled={saving || loading}
                    onClick={() => void persistPlan('closed')}
                    className="bg-zinc-900 text-white dark:bg-white dark:text-zinc-900"
                  >
                    <ClipboardCheck className="h-3.5 w-3.5 mr-1" /> Close Month
                  </Button>
                </>
              )}
            </div>
          </div>

          {/* 5 Step Wizard Pills */}
          <div className="flex gap-1.5 overflow-x-auto pt-3 no-scrollbar">
            {WIZARD_STEPS.map((st) => (
              <button
                key={st.id}
                type="button"
                data-pill="true"
                onClick={() => setActiveStep(st.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap transition-all ${
                  activeStep === st.id
                    ? 'bg-primary text-primary-foreground shadow-xs'
                    : 'bg-muted/60 text-muted-foreground hover:text-foreground'
                }`}
              >
                {st.id}. {st.title}
              </button>
            ))}
          </div>
        </CardHeader>

        <CardContent className="pt-5 space-y-5">
          {/* STEP 1: OVERVIEW & FOCUS */}
          {activeStep === 1 && (
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label className="text-xs">Department Manager Name</Label>
                <Input
                  value={draftPlan.managerName}
                  onChange={(e) => setDraftPlan((p) => ({ ...p, managerName: e.target.value }))}
                  placeholder="Full name of responsible department manager"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Prepared On</Label>
                <Input
                  type="date"
                  value={draftPlan.preparedOn}
                  onChange={(e) => setDraftPlan((p) => ({ ...p, preparedOn: e.target.value }))}
                />
              </div>
              <div className="sm:col-span-2 space-y-1.5">
                <Label className="text-xs">Main Focus This Month (One Clear Theme)</Label>
                <textarea
                  rows={3}
                  value={draftPlan.focusThisMonth}
                  onChange={(e) => setDraftPlan((p) => ({ ...p, focusThisMonth: e.target.value }))}
                  placeholder={`What is the #1 operational or revenue priority for ${selectedDept} in ${cycleMonth}?`}
                  className="w-full rounded-xl border bg-background p-3 text-xs"
                />
              </div>
            </div>
          )}

          {/* STEP 2: TOP 3 GOALS */}
          {activeStep === 2 && (
            <div className="space-y-3">
              {draftPlan.goals.map((g, idx) => (
                <div key={g.index} className="rounded-xl border p-3.5 space-y-3 bg-muted/15">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-extrabold uppercase tracking-wider text-primary">
                      Goal #{g.index}
                    </span>
                    <select
                      value={g.status}
                      onChange={(e) => {
                        const next = [...draftPlan.goals];
                        next[idx] = { ...g, status: e.target.value as any };
                        setDraftPlan((p) => ({ ...p, goals: next }));
                      }}
                      className="h-8 rounded-lg border bg-background px-2 text-xs"
                    >
                      <option value="Not Started">Not Started</option>
                      <option value="On Track">On Track</option>
                      <option value="At Risk">At Risk</option>
                      <option value="Completed">Completed</option>
                    </select>
                  </div>
                  <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                    <div className="sm:col-span-2">
                      <Label className="text-[11px] text-muted-foreground">Goal Objective</Label>
                      <Input
                        value={g.goal}
                        onChange={(e) => {
                          const next = [...draftPlan.goals];
                          next[idx] = { ...g, goal: e.target.value };
                          setDraftPlan((p) => ({ ...p, goals: next }));
                        }}
                        placeholder="e.g. Increase PT package renewals by 20%"
                        className="h-9 text-xs mt-1"
                      />
                    </div>
                    <div>
                      <Label className="text-[11px] text-muted-foreground">How We Measure It</Label>
                      <Input
                        value={g.measurement}
                        onChange={(e) => {
                          const next = [...draftPlan.goals];
                          next[idx] = { ...g, measurement: e.target.value };
                          setDraftPlan((p) => ({ ...p, goals: next }));
                        }}
                        placeholder="CRM report / KPI"
                        className="h-9 text-xs mt-1"
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <Label className="text-[11px] text-muted-foreground">Target</Label>
                        <Input
                          value={g.target}
                          onChange={(e) => {
                            const next = [...draftPlan.goals];
                            next[idx] = { ...g, target: e.target.value };
                            setDraftPlan((p) => ({ ...p, goals: next }));
                          }}
                          placeholder="e.g. 25"
                          className="h-9 text-xs mt-1"
                        />
                      </div>
                      <div>
                        <Label className="text-[11px] text-muted-foreground">Owner</Label>
                        <Input
                          value={g.owner}
                          onChange={(e) => {
                            const next = [...draftPlan.goals];
                            next[idx] = { ...g, owner: e.target.value };
                            setDraftPlan((p) => ({ ...p, goals: next }));
                          }}
                          placeholder="Owner"
                          className="h-9 text-xs mt-1"
                        />
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* STEP 3: KPI TARGETS & TRACKING */}
          {activeStep === 3 && (
            <div className="overflow-x-auto rounded-xl border">
              <table className="w-full text-xs">
                <thead className="bg-muted/60">
                  <tr>
                    <th className="text-left p-2.5 font-bold">KPI ({selectedDept})</th>
                    <th className="text-left p-2.5 font-bold w-28">Last Month</th>
                    <th className="text-left p-2.5 font-bold w-28">Target</th>
                    <th className="text-left p-2.5 font-bold w-28">Mid-Month</th>
                    <th className="text-left p-2.5 font-bold w-28">Final</th>
                    <th className="text-right p-2.5 font-bold w-24">% of Target</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {draftPlan.kpis.map((kpi, idx) => {
                    const pct = computeKpiAchievementPct(kpi, true);
                    return (
                      <tr key={kpi.key}>
                        <td className="p-2.5 font-semibold">
                          <div>{kpi.label}</div>
                          {kpi.lowerIsBetter && (
                            <span className="text-[10px] text-muted-foreground">Lower is better</span>
                          )}
                        </td>
                        {(['lastMonth', 'target', 'midMonth', 'finalValue'] as const).map((field) => (
                          <td key={field} className="p-2">
                            <Input
                              value={kpi[field]}
                              onChange={(e) => {
                                const next = [...draftPlan.kpis];
                                next[idx] = { ...kpi, [field]: e.target.value };
                                setDraftPlan((p) => ({ ...p, kpis: next }));
                              }}
                              placeholder={kpi.unit}
                              className="h-8 text-xs font-mono"
                            />
                          </td>
                        ))}
                        <td className="p-2.5 text-right font-mono font-bold">
                          {pct === null ? (
                            <span className="text-muted-foreground">—</span>
                          ) : (
                            <Badge
                              className={
                                pct >= 90
                                  ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-300 border-emerald-500/30'
                                  : pct >= 70
                                  ? 'bg-amber-500/20 text-amber-600 dark:text-amber-300 border-amber-500/30'
                                  : 'bg-rose-500/20 text-rose-600 dark:text-rose-300 border-rose-500/30'
                              }
                            >
                              {pct}%
                            </Badge>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* STEP 4: ACTION PLAN */}
          {activeStep === 4 && (
            <div className="space-y-3">
              {draftPlan.actionPlan.map((act, idx) => (
                <div key={act.id} className="rounded-xl border p-3 space-y-2 bg-muted/15">
                  <div className="grid gap-2 sm:grid-cols-12 items-end">
                    <div className="sm:col-span-4">
                      <Label className="text-[10px] text-muted-foreground">Action Task</Label>
                      <Input
                        value={act.task}
                        onChange={(e) => {
                          const next = [...draftPlan.actionPlan];
                          next[idx] = { ...act, task: e.target.value };
                          setDraftPlan((p) => ({ ...p, actionPlan: next }));
                        }}
                        placeholder="Concrete deliverable..."
                        className="h-8 text-xs mt-0.5"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <Label className="text-[10px] text-muted-foreground">Goal #</Label>
                      <select
                        value={act.goalIndex}
                        onChange={(e) => {
                          const next = [...draftPlan.actionPlan];
                          next[idx] = { ...act, goalIndex: Number(e.target.value) as 1 | 2 | 3 };
                          setDraftPlan((p) => ({ ...p, actionPlan: next }));
                        }}
                        className="w-full h-8 rounded-md border bg-background px-2 text-xs mt-0.5"
                      >
                        <option value={1}>Goal #1</option>
                        <option value={2}>Goal #2</option>
                        <option value={3}>Goal #3</option>
                      </select>
                    </div>
                    <div className="sm:col-span-2">
                      <Label className="text-[10px] text-muted-foreground">Due Date</Label>
                      <Input
                        type="date"
                        value={act.dueDate}
                        onChange={(e) => {
                          const next = [...draftPlan.actionPlan];
                          next[idx] = { ...act, dueDate: e.target.value };
                          setDraftPlan((p) => ({ ...p, actionPlan: next }));
                        }}
                        className="h-8 text-xs mt-0.5"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <Label className="text-[10px] text-muted-foreground">Status</Label>
                      <select
                        value={act.status}
                        onChange={(e) => {
                          const next = [...draftPlan.actionPlan];
                          next[idx] = { ...act, status: e.target.value as any };
                          setDraftPlan((p) => ({ ...p, actionPlan: next }));
                        }}
                        className="w-full h-8 rounded-md border bg-background px-2 text-xs mt-0.5"
                      >
                        <option value="Pending">Pending</option>
                        <option value="In Progress">In Progress</option>
                        <option value="Done">Done</option>
                        <option value="Blocked">Blocked</option>
                      </select>
                    </div>
                    <div className="sm:col-span-2 flex items-center gap-1">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-8 text-[10px] flex-1"
                        onClick={() => void handleSyncActionToCrmTask(idx)}
                      >
                        <CheckCircle2 className="h-3 w-3 mr-1" /> CRM Task
                      </Button>
                      {draftPlan.actionPlan.length > 1 && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-8 px-2 text-muted-foreground hover:text-destructive"
                          onClick={() =>
                            setDraftPlan((p) => ({
                              ...p,
                              actionPlan: p.actionPlan.filter((_, i) => i !== idx),
                            }))
                          }
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
              ))}
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  setDraftPlan((p) => ({
                    ...p,
                    actionPlan: [
                      ...p.actionPlan,
                      {
                        id: `act_${Date.now()}`,
                        task: '',
                        goalIndex: 1,
                        owner: p.managerName || '',
                        dueDate: '',
                        status: 'Pending',
                        notes: '',
                      },
                    ],
                  }))
                }
              >
                <Plus className="h-3.5 w-3.5 mr-1" /> Add Action Row
              </Button>
            </div>
          )}

          {/* STEP 5: BUDGET & RISKS */}
          {activeStep === 5 && (
            <div className="space-y-6">
              <div>
                <h4 className="text-xs font-extrabold uppercase tracking-wider text-muted-foreground mb-2">
                  Department Budget (EGP)
                </h4>
                <div className="overflow-x-auto rounded-xl border">
                  <table className="w-full text-xs">
                    <thead className="bg-muted/60">
                      <tr>
                        <th className="text-left p-2.5 font-bold">Budget Line</th>
                        <th className="text-left p-2.5 font-bold w-32">Budget (EGP)</th>
                        <th className="text-left p-2.5 font-bold w-32">Actual (EGP)</th>
                        <th className="text-right p-2.5 font-bold w-32">Difference</th>
                        <th className="text-left p-2.5 font-bold">Notes</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {draftPlan.budget.map((b, idx) => {
                        const diff = (b.budget || 0) - (b.actual || 0);
                        return (
                          <tr key={b.key}>
                            <td className="p-2.5 font-semibold">{b.line}</td>
                            <td className="p-2">
                              <Input
                                type="number"
                                value={b.budget}
                                onChange={(e) => {
                                  const next = [...draftPlan.budget];
                                  next[idx] = { ...b, budget: Number(e.target.value) || 0 };
                                  setDraftPlan((p) => ({ ...p, budget: next }));
                                }}
                                className="h-8 text-xs font-mono"
                              />
                            </td>
                            <td className="p-2">
                              <Input
                                type="number"
                                value={b.actual}
                                onChange={(e) => {
                                  const next = [...draftPlan.budget];
                                  next[idx] = { ...b, actual: Number(e.target.value) || 0 };
                                  setDraftPlan((p) => ({ ...p, budget: next }));
                                }}
                                className="h-8 text-xs font-mono"
                              />
                            </td>
                            <td className={`p-2.5 text-right font-mono font-bold ${diff < 0 ? 'text-rose-500' : 'text-emerald-600 dark:text-emerald-400'}`}>
                              {formatCurrencyAmount(diff)}
                            </td>
                            <td className="p-2">
                              <Input
                                value={b.notes}
                                onChange={(e) => {
                                  const next = [...draftPlan.budget];
                                  next[idx] = { ...b, notes: e.target.value };
                                  setDraftPlan((p) => ({ ...p, budget: next }));
                                }}
                                placeholder="Notes..."
                                className="h-8 text-xs"
                              />
                            </td>
                          </tr>
                        );
                      })}
                      <tr className="bg-muted/40 font-bold">
                        <td className="p-2.5">Total</td>
                        <td className="p-2.5 font-mono">{formatCurrencyAmount(budgetTotals.totalBudget)}</td>
                        <td className="p-2.5 font-mono">{formatCurrencyAmount(budgetTotals.totalActual)}</td>
                        <td className={`p-2.5 text-right font-mono ${budgetTotals.totalDifference < 0 ? 'text-rose-500' : 'text-emerald-600 dark:text-emerald-400'}`}>
                          {formatCurrencyAmount(budgetTotals.totalDifference)}
                        </td>
                        <td className="p-2.5 text-[11px] text-muted-foreground">
                          {budgetTotals.variancePct !== null ? `${budgetTotals.variancePct > 0 ? '+' : ''}${budgetTotals.variancePct}% vs budget` : ''}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-extrabold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                    <AlertTriangle className="h-3.5 w-3.5 text-amber-500" /> Risks &amp; Support Needed
                  </h4>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      setDraftPlan((p) => ({
                        ...p,
                        risks: [
                          ...p.risks,
                          {
                            id: `risk_${Date.now()}`,
                            risk: '',
                            impact: '',
                            mitigation: '',
                            helpNeededFrom: 'CEO / GM',
                          },
                        ],
                      }))
                    }
                  >
                    <Plus className="h-3.5 w-3.5 mr-1" /> Add Risk
                  </Button>
                </div>
                {draftPlan.risks.map((r, idx) => (
                  <div key={r.id} className="grid gap-2 sm:grid-cols-4 rounded-xl border p-3 bg-muted/15">
                    <Input
                      value={r.risk}
                      onChange={(e) => {
                        const next = [...draftPlan.risks];
                        next[idx] = { ...r, risk: e.target.value };
                        setDraftPlan((p) => ({ ...p, risks: next }));
                      }}
                      placeholder="Risk or blocker..."
                      className="h-8 text-xs"
                    />
                    <Input
                      value={r.impact}
                      onChange={(e) => {
                        const next = [...draftPlan.risks];
                        next[idx] = { ...r, impact: e.target.value };
                        setDraftPlan((p) => ({ ...p, risks: next }));
                      }}
                      placeholder="Impact on goals..."
                      className="h-8 text-xs"
                    />
                    <Input
                      value={r.mitigation}
                      onChange={(e) => {
                        const next = [...draftPlan.risks];
                        next[idx] = { ...r, mitigation: e.target.value };
                        setDraftPlan((p) => ({ ...p, risks: next }));
                      }}
                      placeholder="Plan to handle it..."
                      className="h-8 text-xs"
                    />
                    <div className="flex items-center gap-1">
                      <Input
                        value={r.helpNeededFrom}
                        onChange={(e) => {
                          const next = [...draftPlan.risks];
                          next[idx] = { ...r, helpNeededFrom: e.target.value };
                          setDraftPlan((p) => ({ ...p, risks: next }));
                        }}
                        placeholder="Help needed from..."
                        className="h-8 text-xs"
                      />
                      {draftPlan.risks.length > 1 && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-8 px-2"
                          onClick={() =>
                            setDraftPlan((p) => ({
                              ...p,
                              risks: p.risks.filter((_, i) => i !== idx),
                            }))
                          }
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Footer Wizard Step Navigation */}
          <div className="flex items-center justify-between pt-3 border-t">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={activeStep <= 1}
              onClick={() => setActiveStep((s) => Math.max(1, s - 1))}
            >
              Previous Step
            </Button>
            <div className="text-[11px] text-muted-foreground">
              Step {activeStep} of {WIZARD_STEPS.length}
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={activeStep >= WIZARD_STEPS.length}
              onClick={() => setActiveStep((s) => Math.min(WIZARD_STEPS.length, s + 1))}
            >
              Next Step
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
