import React, { useState, useEffect } from 'react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { db } from '../firebase';
import { collection, query, where, getDocs, doc, getDoc } from 'firebase/firestore';
import { PayoutRecord } from '../types/payout';
import { Loader2, DollarSign, Calendar, Clock, CheckCircle, Users, ShieldCheck, AlertTriangle } from 'lucide-react';
import { format } from 'date-fns';
import { useAppContext } from '../context';
import { COACH_POSITION_MIN_ATHLETES, CoachPositionTier, evaluateCoachMinAthleteKpi } from '../utils/inzanCoachRules';

export default function CoachEarnings() {
  const { currentUser } = useAppContext();
  const [loading, setLoading] = useState(true);
  const [records, setRecords] = useState<PayoutRecord[]>([]);
  const [activeAthleteCount, setActiveAthleteCount] = useState<number>(0);
  const [kpiPolicy, setKpiPolicy] = useState<{ lowSeasonExempt: boolean; lowSeasonLabel?: string; penaltyStepPercent: number }>({
    lowSeasonExempt: false,
    lowSeasonLabel: 'Summer Low Season',
    penaltyStepPercent: 5,
  });

  useEffect(() => {
    fetchEarnings();
  }, [currentUser?.id]);

  const fetchEarnings = async () => {
    if (!currentUser) return;
    setLoading(true);
    try {
      const [snap, clientsSnap, policySnap] = await Promise.all([
        getDocs(query(collection(db, 'payoutRecords'), where('coachId', '==', currentUser.id))),
        getDocs(query(collection(db, 'clients'), where('assignedCoachId', '==', currentUser.id))),
        getDoc(doc(db, 'settings', 'coach_kpi_policy')).catch(() => null),
      ]);

      const data = snap.docs.map(d => d.data() as PayoutRecord);
      data.sort((a, b) => b.period.localeCompare(a.period));
      setRecords(data);

      const coachId = currentUser.id;
      const coachCustomId = currentUser.coachId || currentUser.customId || '';
      const coachNameLower = String(currentUser.name || '').trim().toLowerCase();
      const myActive = clientsSnap.docs.filter((d) => {
        const c = d.data() as any;
        const st = String(c.status || '').toLowerCase();
        if (st === 'expired' || st === 'lead' || st === 'merged' || c.isDeleted) return false;
        return (
          c.assignedCoachId === coachId ||
          c.assignedTo === coachId ||
          (coachCustomId && (c.assignedCoachId === coachCustomId || c.assignedCoachCustomId === coachCustomId)) ||
          (coachNameLower && String(c.assignedCoachName || c.trainerName || '').trim().toLowerCase() === coachNameLower)
        );
      }).length;
      setActiveAthleteCount(myActive);

      if (policySnap && policySnap.exists()) {
        const pData = policySnap.data() as any;
        setKpiPolicy({
          lowSeasonExempt: Boolean(pData.lowSeasonExempt),
          lowSeasonLabel: pData.lowSeasonLabel || 'Summer Low Season',
          penaltyStepPercent: Number(pData.penaltyStepPercent ?? 5),
        });
      }
    } catch (err) {
      console.error('Error fetching earnings:', err);
    } finally {
      setLoading(false);
    }
  };

  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'paid':
        return <Badge className="bg-zinc-900 text-white dark:bg-white dark:text-zinc-900 border border-zinc-700 dark:border-zinc-300 font-bold"><CheckCircle className="w-3 h-3 mr-1" /> Paid</Badge>;
      case 'approved':
        return <Badge className="bg-zinc-200 text-zinc-800 dark:bg-zinc-800 dark:text-zinc-200 border border-zinc-400 dark:border-zinc-700 font-medium"><Clock className="w-3 h-3 mr-1" /> Processing</Badge>;
      case 'draft':
      default:
        return <Badge variant="outline" className="text-zinc-500 border-zinc-300 dark:border-zinc-700">Draft</Badge>;
    }
  };

  const titleStr = String(currentUser?.jobTitle || currentUser?.trainerType || '');
  const positionKey: CoachPositionTier = titleStr.toLowerCase().includes('part')
    ? 'Part-Time Trainer'
    : titleStr.toLowerCase().includes('senior')
    ? 'Senior Trainer'
    : titleStr.toLowerCase().includes('head') || titleStr.toLowerCase().includes('zone')
    ? 'Zone Head'
    : titleStr.toLowerCase().includes('junior')
    ? 'Junior Trainer'
    : 'Full-Time Trainer';
  const minTarget = Number(currentUser?.minAthletesTarget ?? COACH_POSITION_MIN_ATHLETES[positionKey]);
  const baseCommission = Number((currentUser as any)?.commissionPct ?? 15);
  const kpiEval = evaluateCoachMinAthleteKpi({
    minAthletes: minTarget,
    activeAthletesCount: activeAthleteCount,
    consecutiveLowMonths: Number(currentUser?.kpiConsecutiveLowMonths || 0),
    baseCommissionPct: baseCommission,
    penaltyStepPct: kpiPolicy.penaltyStepPercent,
    isLowSeason: kpiPolicy.lowSeasonExempt,
  });

  if (loading) {
    return <div className="flex justify-center p-8"><Loader2 className="w-8 h-8 animate-spin" /></div>;
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold tracking-tight">My Earnings &amp; KPI Tier</h2>
        <p className="text-muted-foreground text-sm">
          Private view of your monthly payouts, active athlete count, and commission tier.
        </p>
        <p className="text-xs text-muted-foreground mt-1.5 bg-muted/40 border rounded-lg px-3 py-1.5">
          <strong>[ PAYOUT RULE ]</strong> Only PT sessions logged on your Schedule count toward payroll — Attended sessions, client No-Shows, and late cancellations [&lt;24h] count as paid. Unscheduled sessions, cancellations &ge;24h ahead, and expired unbooked sessions are excluded.
        </p>
      </div>

      {/* Personal Athlete KPI & Commission Card (Strict Privacy — only this coach) */}
      <Card className="border border-primary/25 bg-gradient-to-br from-primary/5 via-card to-background">
        <CardContent className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-extrabold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                <Users className="h-3.5 w-3.5 text-primary" /> Athlete KPI Status ({positionKey})
              </span>
              {kpiPolicy.lowSeasonExempt ? (
                <Badge className="bg-cyan-500/15 text-cyan-600 dark:text-cyan-400 border border-cyan-500/30 text-[10px] font-bold">
                  <ShieldCheck className="h-3 w-3 mr-1" /> {kpiPolicy.lowSeasonLabel || 'Low-Season Exempt'}
                </Badge>
              ) : kpiEval.penaltyAppliedPct > 0 ? (
                <Badge className="bg-rose-500/15 text-rose-600 border border-rose-500/30 text-[10px] font-bold">
                  <AlertTriangle className="h-3 w-3 mr-1" /> {kpiEval.label} ({kpiEval.penaltyAppliedPct}% Step-Down)
                </Badge>
              ) : kpiEval.status === 'month1_grace' || kpiEval.status === 'month2_warning' ? (
                <Badge className="bg-amber-500/15 text-amber-600 border border-amber-500/30 text-[10px] font-bold">
                  {kpiEval.label}
                </Badge>
              ) : (
                <Badge className="bg-emerald-500/15 text-emerald-600 border border-emerald-500/30 text-[10px] font-bold">
                  {kpiEval.label}
                </Badge>
              )}
            </div>
            <p className="text-sm font-bold text-foreground">
              {activeAthleteCount} Active Athlete{activeAthleteCount === 1 ? '' : 's'} / {minTarget} Min Target
            </p>
            <p className="text-xs text-muted-foreground">{kpiEval.message}</p>
          </div>
          <div className="text-left sm:text-right shrink-0 border-t sm:border-t-0 pt-3 sm:pt-0">
            <p className="text-[11px] uppercase font-bold text-muted-foreground">Effective Commission</p>
            <p className="text-2xl font-black text-primary">{kpiEval.effectiveCommissionPct}%</p>
            {kpiEval.penaltyAppliedPct > 0 && (
              <p className="text-[10px] text-rose-500">Base {baseCommission}% &minus; {kpiEval.penaltyAppliedPct}%</p>
            )}
          </div>
        </CardContent>
      </Card>

      {records.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center p-12 text-center">
            <DollarSign className="w-12 h-12 text-muted-foreground mb-4 opacity-20" />
            <h3 className="text-lg font-medium text-foreground">No earnings history yet</h3>
            <p className="text-muted-foreground">Your monthly payouts will appear here once generated.</p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {records.map((record) => {
            const [year, month] = record.period.split('-');
            const displayDate = format(new Date(Number(year), Number(month) - 1), 'MMMM yyyy');

            return (
              <Card key={record.id} className="overflow-hidden">
                <CardHeader className="bg-muted/50 pb-4">
                  <div className="flex justify-between items-start">
                    <div>
                      <CardTitle className="text-lg flex items-center gap-2">
                        <Calendar className="w-4 h-4 text-primary" />
                        {displayDate}
                      </CardTitle>
                      <CardDescription>
                        {record.ptSessions} PT &bull; {record.freeClasses + record.paidClasses} Classes
                      </CardDescription>
                    </div>
                    {getStatusBadge(record.status)}
                  </div>
                </CardHeader>
                <CardContent className="pt-6">
                  <div className="space-y-4">
                    <div className="flex justify-between items-end">
                      <span className="text-sm text-muted-foreground">Total Earnings</span>
                      <span className="text-3xl font-bold text-primary">
                        {record.totalPayout.toFixed(2)}
                      </span>
                    </div>

                    <div className="space-y-2 text-sm border-t pt-4">
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Personal Training</span>
                        <span className="font-medium">{record.ptPayout.toFixed(2)}</span>
                      </div>
                      {(record.ptAttendedSessions !== undefined ||
                        record.ptNoShowPayableSessions !== undefined ||
                        record.ptLateCancelPayableSessions !== undefined) && (
                        <div className="text-xs text-muted-foreground flex justify-between pl-2">
                          <span>Attended / No-Show + &lt;24h Paid</span>
                          <span>
                            {record.ptAttendedSessions ?? record.ptSessions} /{' '}
                            {(record.ptNoShowPayableSessions ?? 0) + (record.ptLateCancelPayableSessions ?? 0)}
                          </span>
                        </div>
                      )}
                      {(record.ptUnscheduledExpiredSessions ?? 0) > 0 && (
                        <div className="text-xs text-amber-600 dark:text-amber-400 flex justify-between pl-2">
                          <span>Unscheduled Expired (Gym Retained)</span>
                          <span>{record.ptUnscheduledExpiredSessions} (0 EGP)</span>
                        </div>
                      )}
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Classes</span>
                        <span className="font-medium">{(record.freeClassPayout + record.paidClassPayout).toFixed(2)}</span>
                      </div>
                    </div>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
