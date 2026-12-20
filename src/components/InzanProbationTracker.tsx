import React, { useEffect, useState } from 'react';
import { addDoc, collection, doc, getDocs, limit, query, updateDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { useAppContext } from '../context';
import { INZAN_DEPARTMENTS } from '../utils/inzanOrg';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { AlertTriangle, CheckCircle2, Plus, UserCheck } from 'lucide-react';
import { toast } from 'sonner';

interface ProbationCheckpoint {
  week: number; // 1..12
  phase: 'Month 1 · Shadowing' | 'Month 2 · Ramp' | 'Month 3 · Ownership';
  score: number; // 1..5
  note: string;
  reviewedAt: string;
}

export interface ProbationRecord {
  id: string;
  employeeId?: string;
  employeeName: string;
  department: string;
  jobTitle: string;
  managerName: string;
  startDate: string;
  probationMonths?: 1 | 2 | 3;
  currentMonth: 1 | 2 | 3;
  averageScore: number;
  qualificationStatus: 'on_track' | 'needs_coaching' | 'red_flag';
  checkpoints: ProbationCheckpoint[];
}

function evaluateProbationStatus(checkpoints: ProbationCheckpoint[]): {
  avg: number;
  status: 'on_track' | 'needs_coaching' | 'red_flag';
} {
  if (checkpoints.length === 0) return { avg: 3.5, status: 'on_track' };
  const sum = checkpoints.reduce((s, c) => s + Number(c.score || 0), 0);
  const avg = Math.round((sum / checkpoints.length) * 10) / 10;
  if (avg < 2.8) return { avg, status: 'red_flag' };
  if (avg < 3.6) return { avg, status: 'needs_coaching' };
  return { avg, status: 'on_track' };
}

export default function InzanProbationTracker() {
  const { currentUser, users, clients, payments, ptPackageRecords, tasks } = useAppContext();
  const [records, setRecords] = useState<ProbationRecord[]>([]);
  const [loading, setLoading] = useState(true);

  const [addOpen, setAddOpen] = useState(false);
  const [empName, setEmpName] = useState('');
  const [empDept, setEmpDept] = useState('Sales');
  const [empTitle, setEmpTitle] = useState('Client Relationship Manager');
  const [empStart, setEmpStart] = useState(() => new Date().toISOString().slice(0, 10));
  const [empMonths, setEmpMonths] = useState<'1' | '2' | '3'>('3');

  const [reviewRecord, setReviewRecord] = useState<ProbationRecord | null>(null);
  const [reviewWeek, setReviewWeek] = useState('1');
  const [reviewScore, setReviewScore] = useState('4');
  const [reviewNote, setReviewNote] = useState('');

  useEffect(() => {
    let cancelled = false;
    getDocs(query(collection(db, 'inzan_probation_records'), limit(100)))
      .then((snap) => {
        if (cancelled) return;
        setRecords(snap.docs.map((d) => ({ id: d.id, ...(d.data() as any) } as ProbationRecord)));
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleAddHire = async () => {
    if (!empName.trim()) return;
    const matchedUser = users.find(
      (u) => String(u.name || '').trim().toLowerCase() === empName.trim().toLowerCase()
    );
    const months = (Number(empMonths) || 3) as 1 | 2 | 3;
    try {
      const payload: Omit<ProbationRecord, 'id'> = {
        ...(matchedUser?.id ? { employeeId: matchedUser.id } : {}),
        employeeName: empName.trim(),
        department: empDept,
        jobTitle: empTitle.trim() || 'Team Member',
        managerName: currentUser?.name || 'Manager',
        startDate: empStart,
        probationMonths: months,
        currentMonth: 1,
        averageScore: 3.5,
        qualificationStatus: 'on_track',
        checkpoints: [],
      };
      const ref = await addDoc(collection(db, 'inzan_probation_records'), payload);
      setRecords((prev) => [{ id: ref.id, ...payload }, ...prev]);
      setEmpName('');
      setAddOpen(false);
      toast.success(`New hire added to ${months}-Month Probation Tracker.`);
    } catch {
      toast.error('Failed to add probation record.');
    }
  };

  const computeLiveEmployeeKpis = (rec: ProbationRecord) => {
    const matchedUser = users.find(
      (u) =>
        (rec.employeeId && u.id === rec.employeeId) ||
        String(u.name || '').trim().toLowerCase() === rec.employeeName.trim().toLowerCase()
    );
    const uid = matchedUser?.id || rec.employeeId || '';
    const nameLower = rec.employeeName.trim().toLowerCase();
    const startIso = rec.startDate || '2026-01-01';

    const tasksDone = tasks.filter(
      (tk) =>
        ((uid && tk.assignedTo === uid) || String((tk as any).assignedToName || '').toLowerCase() === nameLower) &&
        tk.status === 'Completed' &&
        String((tk as any).completedAt || tk.dueDate || '9999').slice(0, 10) >= startIso
    ).length;

    const assignedLeads = clients.filter((c) => {
      const rep = String(c.salesName || c.assignedTo || '').trim().toLowerCase();
      return (uid && c.assignedTo === uid) || (nameLower && rep === nameLower);
    });
    const conversions = assignedLeads.filter((c) => c.status !== 'Lead').length;
    const revenueCollected = payments.reduce((sum, p) => {
      if ((p as any).deleted_at || (p.status && p.status !== 'paid')) return sum;
      if (String(p.date || '').slice(0, 10) < startIso) return sum;
      const rep = String(p.salesName || (p as any).salesRepName || '').trim().toLowerCase();
      if ((uid && p.sales_rep_id === uid) || (nameLower && rep === nameLower)) {
        return sum + (Number(p.amount_paid ?? p.amount) || 0);
      }
      return sum;
    }, 0);

    const sessionsDone = ptPackageRecords.filter((s) => {
      const tr = String((s as any).trainerName || '').trim().toLowerCase();
      return (
        ((uid && s.trainerId === uid) || (nameLower && tr === nameLower)) &&
        (s.status === 'Attended' || String(s.status) === 'Completed') &&
        String(s.date || '').slice(0, 10) >= startIso
      );
    }).length;

    const week1Cp = (rec.checkpoints || []).find((c) => c.week === 1);
    const week1Signal = week1Cp
      ? week1Cp.score >= 4
        ? 'Week-1 Strong Fit'
        : week1Cp.score >= 3
          ? 'Week-1 Coaching'
          : 'Week-1 Cut Alert'
      : tasksDone > 0 || conversions > 0 || sessionsDone > 0
        ? 'Week-1 Active Signal'
        : 'Week-1 Pending';

    return { tasksDone, leadsCount: assignedLeads.length, conversions, revenueCollected, sessionsDone, week1Signal };
  };

  const handleLogWeeklyReview = async () => {
    if (!reviewRecord) return;
    const wk = Math.max(1, Math.min(12, Number(reviewWeek) || 1));
    const sc = Math.max(1, Math.min(5, Number(reviewScore) || 3));
    const phase: ProbationCheckpoint['phase'] =
      wk <= 4 ? 'Month 1 · Shadowing' : wk <= 8 ? 'Month 2 · Ramp' : 'Month 3 · Ownership';
    const nextMonth: 1 | 2 | 3 = wk <= 4 ? 1 : wk <= 8 ? 2 : 3;

    const existing = Array.isArray(reviewRecord.checkpoints) ? reviewRecord.checkpoints : [];
    const updatedCheckpoints = [
      ...existing.filter((c) => c.week !== wk),
      { week: wk, phase, score: sc, note: reviewNote.trim(), reviewedAt: new Date().toISOString() },
    ].sort((a, b) => a.week - b.week);

    const { avg, status } = evaluateProbationStatus(updatedCheckpoints);
    try {
      await updateDoc(doc(db, 'inzan_probation_records', reviewRecord.id), {
        checkpoints: updatedCheckpoints,
        currentMonth: nextMonth,
        averageScore: avg,
        qualificationStatus: status,
      });
      setRecords((prev) =>
        prev.map((r) =>
          r.id === reviewRecord.id
            ? {
                ...r,
                checkpoints: updatedCheckpoints,
                currentMonth: nextMonth,
                averageScore: avg,
                qualificationStatus: status,
              }
            : r
        )
      );
      setReviewRecord(null);
      setReviewNote('');
      toast.success(
        status === 'red_flag'
          ? `Week ${wk} logged — Red Flag escalated to Executive Dashboard.`
          : `Week ${wk} checkpoint logged [Avg ${avg}/5].`
      );
    } catch {
      toast.error('Could not save weekly checkpoint.');
    }
  };

  return (
    <div className="space-y-4">
      <Card className="border-border bg-card">
        <CardHeader className="pb-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <p className="inzan-eyebrow text-muted-foreground">[ MONTHS 1–3 QUALIFICATION · WEEKS 1–12 ]</p>
              <CardTitle className="text-base font-bold flex items-center gap-2 mt-1">
                <UserCheck className="h-4 w-4" />
                Employee Probation &amp; Ramp Tracker
              </CardTitle>
              <CardDescription className="text-xs">
                Track Month 1 [Shadowing], Month 2 [Ramp Targets], and Month 3 [Full Ownership] week-by-week so underperformers surface early.
              </CardDescription>
            </div>
            <Button size="sm" onClick={() => setAddOpen(true)} className="h-9 gap-1.5 text-xs font-semibold shrink-0">
              <Plus className="h-3.5 w-3.5" /> Add New Hire
            </Button>
          </div>
        </CardHeader>

        <CardContent>
          {loading ? (
            <p className="text-xs text-muted-foreground py-6 text-center">Loading probation records...</p>
          ) : records.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border p-8 text-center space-y-2">
              <p className="text-sm font-semibold">No new hires currently in probation tracking</p>
              <p className="text-xs text-muted-foreground">
                Add any new hire during Months 1–3 to track weekly checkpoints and feed automated Executive Red Flags.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {records.map((rec) => {
                const totalMonths = rec.probationMonths || 3;
                const totalWeeks = totalMonths * 4;
                const kpis = computeLiveEmployeeKpis(rec);
                return (
                <div key={rec.id} className="rounded-xl border border-border bg-muted/15 p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-bold text-sm text-foreground">{rec.employeeName}</p>
                      <p className="text-xs text-muted-foreground">
                        {rec.department} · {rec.jobTitle} · Started {rec.startDate} ({totalMonths}M Track)
                      </p>
                    </div>
                    <Badge
                      variant="outline"
                      className={`text-[10px] uppercase tracking-wider ${
                        rec.qualificationStatus === 'red_flag'
                          ? 'border-rose-500/40 text-rose-400 bg-rose-500/10'
                          : rec.qualificationStatus === 'needs_coaching'
                            ? 'border-amber-500/40 text-amber-400 bg-amber-500/10'
                            : 'border-emerald-500/40 text-emerald-400 bg-emerald-500/10'
                      }`}
                    >
                      {rec.qualificationStatus === 'red_flag' ? (
                        <AlertTriangle className="h-2.5 w-2.5 mr-1" />
                      ) : (
                        <CheckCircle2 className="h-2.5 w-2.5 mr-1" />
                      )}
                      {rec.qualificationStatus.replace('_', ' ')} · {rec.averageScore}/5
                    </Badge>
                  </div>

                  {/* Week-1 Early Fit Signal + Live Auto-Aggregated CRM KPIs */}
                  <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                    <Badge variant="secondary" className="font-semibold">
                      [{kpis.week1Signal}]
                    </Badge>
                    {rec.department === 'Sales' && (
                      <span className="px-2 py-0.5 rounded-md bg-background border border-border font-mono">
                        Leads: {kpis.leadsCount} · Closed: {kpis.conversions} · {Math.round(kpis.revenueCollected).toLocaleString()} EGP
                      </span>
                    )}
                    {rec.department === 'Fitness' && (
                      <span className="px-2 py-0.5 rounded-md bg-background border border-border font-mono">
                        Sessions Delivered: {kpis.sessionsDone}
                      </span>
                    )}
                    <span className="px-2 py-0.5 rounded-md bg-background border border-border font-mono">
                      Tasks Closed: {kpis.tasksDone}
                    </span>
                  </div>

                  {/* Week 1..totalWeeks mini progress bar */}
                  <div className="grid gap-1" style={{ gridTemplateColumns: `repeat(${totalWeeks}, minmax(0, 1fr))` }}>
                    {Array.from({ length: totalWeeks }, (_, idx) => idx + 1).map((wk) => {
                      const cp = (rec.checkpoints || []).find((c) => c.week === wk);
                      const bg = !cp
                        ? 'bg-muted/40'
                        : cp.score >= 4
                          ? 'bg-emerald-500'
                          : cp.score >= 3
                            ? 'bg-amber-500'
                            : 'bg-rose-500';
                      return (
                        <div
                          key={wk}
                          title={cp ? `Week ${wk}: ${cp.score}/5 — ${cp.note || 'Reviewed'}` : `Week ${wk}: Pending`}
                          className={`h-2 rounded-sm ${bg}`}
                        />
                      );
                    })}
                  </div>

                  <div className="flex items-center justify-between text-xs pt-1">
                    <span className="text-muted-foreground">
                      Month {Math.min(rec.currentMonth, totalMonths)}/{totalMonths} · {rec.checkpoints?.length || 0}/{totalWeeks} weeks logged
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 text-xs"
                      onClick={() => {
                        setReviewRecord(rec);
                        setReviewWeek(String(Math.min(totalWeeks, (rec.checkpoints?.length || 0) + 1)));
                        setReviewScore('4');
                      }}
                    >
                      Log Weekly Score
                    </Button>
                  </div>
                </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Add Probation Hire Dialog */}
      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent className="sm:max-w-md border-border bg-card">
          <DialogHeader><DialogTitle>Add New Hire to Probation</DialogTitle></DialogHeader>
          <div className="space-y-3 py-2">
            <div className="space-y-1">
              <Label className="text-xs font-semibold">Employee Name *</Label>
              <Input value={empName} onChange={(e) => setEmpName(e.target.value)} placeholder="Full name or pick from team..." list="probation-users" />
              <datalist id="probation-users">
                {users.filter((u) => u.role !== 'client').map((u) => (
                  <option key={u.id} value={u.name} />
                ))}
              </datalist>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs font-semibold">Department</Label>
                <Select value={empDept} onValueChange={setEmpDept}>
                  <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {INZAN_DEPARTMENTS.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-semibold">Start Date</Label>
                <Input type="date" value={empStart} onChange={(e) => setEmpStart(e.target.value)} className="h-9 text-xs" />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs font-semibold">Role / Job Title</Label>
                <Input value={empTitle} onChange={(e) => setEmpTitle(e.target.value)} className="h-9 text-xs" />
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-semibold">Probation Duration</Label>
                <Select value={empMonths} onValueChange={(v) => setEmpMonths(v as '1' | '2' | '3')}>
                  <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="1">1 Month (4 Weeks)</SelectItem>
                    <SelectItem value="2">2 Months (8 Weeks)</SelectItem>
                    <SelectItem value="3">3 Months (12 Weeks)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAddOpen(false)}>Cancel</Button>
            <Button onClick={handleAddHire} disabled={!empName.trim()}>Start Probation Tracking</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Log Weekly Checkpoint Dialog */}
      <Dialog open={reviewRecord !== null} onOpenChange={(o) => !o && setReviewRecord(null)}>
        <DialogContent className="sm:max-w-md border-border bg-card">
          <DialogHeader>
            <DialogTitle>Log Probation Checkpoint — {reviewRecord?.employeeName}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs font-semibold">Week [1–12]</Label>
                <Select value={reviewWeek} onValueChange={setReviewWeek}>
                  <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {Array.from({ length: 12 }, (_, i) => String(i + 1)).map((w) => (
                      <SelectItem key={w} value={w}>
                        Week {w} [{Number(w) <= 4 ? 'M1 Shadow' : Number(w) <= 8 ? 'M2 Ramp' : 'M3 Own'}]
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-semibold">Qualification Score [1–5]</Label>
                <Select value={reviewScore} onValueChange={setReviewScore}>
                  <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="5">5 — Exceeding Standards</SelectItem>
                    <SelectItem value="4">4 — On Track</SelectItem>
                    <SelectItem value="3">3 — Needs Coaching</SelectItem>
                    <SelectItem value="2">2 — Below Standard [Red Flag]</SelectItem>
                    <SelectItem value="1">1 — Critical Miss [Red Flag]</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-1">
              <Label className="text-xs font-semibold">Manager Coaching / KPI Evidence</Label>
              <Input value={reviewNote} onChange={(e) => setReviewNote(e.target.value)} placeholder="KPI observation, shadowing feedback, action needed..." />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setReviewRecord(null)}>Cancel</Button>
            <Button onClick={handleLogWeeklyReview}>Save Checkpoint</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
