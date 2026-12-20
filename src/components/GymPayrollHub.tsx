import React, { useState, useEffect, useMemo } from 'react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { db } from '../firebase';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { useAppContext } from '../context';
import { Coach } from '../types';
import { PayoutConfig } from '../types/payout';
import { getTenantId } from '../firebase';
import { canViewExecutivePayroll, getManagementTierForJobTitle } from '../utils/inzanOrg';
import { formatCurrencyAmount } from '../utils/pricing';
import { evaluateCoachPtPayouts } from '../utils/ptPayoutRules';
import { downloadFile } from '../utils/download';
import { toast } from 'sonner';
import {
  DollarSign,
  Download,
  Calendar,
  Users,
  Award,
  AlertTriangle,
} from 'lucide-react';

interface GymPayrollHubProps {
  coaches: Coach[];
  onManageCoach?: (coach: Coach) => void;
}

interface CoachPayrollRow {
  coachId: string;
  coachName: string;
  specialty?: string;
  ptSessionsCount: number;
  ptAttendedCount: number;
  ptForfeitedPayableCount: number;
  ptAdvanceCancelCount: number;
  ptUnscheduledExpiredCount: number;
  ptGymRetainedValue: number;
  classesCount: number;
  ptPayout: number;
  classPayout: number;
  totalPayout: number;
}

export function GymPayrollHub({ coaches, onManageCoach }: GymPayrollHubProps) {
  const { defaultPayoutRates, currentUser, users } = useAppContext();
  const isInzan = getTenantId() === 'inzanathletics';
  const showExecutivePayroll = !isInzan || canViewExecutivePayroll(currentUser);
  const visibleCoaches = useMemo(() => {
    if (showExecutivePayroll) return coaches;
    return coaches.filter((c) => {
      const matched = users.find((u) => u.id === c.userId || u.name?.toLowerCase() === c.name?.toLowerCase());
      return getManagementTierForJobTitle(matched?.jobTitle) !== 'executive';
    });
  }, [coaches, showExecutivePayroll, users]);

  const [selectedMonth, setSelectedMonth] = useState<string>(() => {
    const today = new Date();
    return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
  });

  const [loading, setLoading] = useState(true);
  const [payrollRows, setPayrollRows] = useState<CoachPayrollRow[]>([]);

  const loadPayrollData = async () => {
    setLoading(true);
    try {
      const [year, month] = selectedMonth.split('-');
      const startDate = `${year}-${month}-01`;
      const lastDay = new Date(Number(year), Number(month), 0).getDate();
      const endDate = `${year}-${month}-${String(lastDay).padStart(2, '0')}`;

      // 1. Fetch all sessions, clients, classes, and per-coach payoutConfigs
      const [sessionsSnap, clientsSnap, classesSnap, payoutConfigsSnap] = await Promise.all([
        getDocs(collection(db, 'sessions')),
        getDocs(collection(db, 'clients')),
        getDocs(collection(db, 'classSchedules')),
        getDocs(collection(db, 'payoutConfigs')).catch(() => null),
      ]);

      const allSessions = sessionsSnap.docs.map((d) => ({ id: d.id, ...(d.data() as any) }));
      const allClients = clientsSnap.docs.map((d) => ({ id: d.id, ...(d.data() as any) }));
      const allClasses = classesSnap.docs
        .map((d) => d.data())
        .filter((c: any) => {
          const cDate = c.date || (c.startTime ? String(c.startTime).substring(0, 10) : '');
          return cDate >= startDate && cDate <= endDate;
        });

      const coachConfigMap = new Map<string, PayoutConfig>();
      if (payoutConfigsSnap) {
        for (const docSnap of payoutConfigsSnap.docs) {
          coachConfigMap.set(docSnap.id, docSnap.data() as PayoutConfig);
        }
      }

      // 2. Compute per-coach aggregates with 24h cancellation & unscheduled expiry rules
      const rows: CoachPayrollRow[] = visibleCoaches.map((coach) => {
        const cfg: PayoutConfig = {
          ...defaultPayoutRates,
          ...(coachConfigMap.get(coach.id) || {}),
        };
        const ptBreakdown = evaluateCoachPtPayouts({
          sessions: allSessions,
          clients: allClients,
          coachIdentifiers: {
            id: coach.id,
            customId: coach.coachId,
            name: coach.name,
          },
          periodStartYmd: startDate,
          periodEndYmd: endDate,
          ptRateType: cfg.ptFixedRate ? 'fixed' : cfg.ptPercentage ? 'percentage' : 'fixed',
          ptFixedRate: cfg.ptFixedRate ?? 150,
          ptPercentage: cfg.ptPercentage,
        });

        const coachClasses = allClasses.filter(
          (c: any) => c.instructorId === coach.id || c.coachName === coach.name || c.instructorName === coach.name
        );

        const classRate = cfg.freeClassRate || 200;
        const ptPayout = ptBreakdown.ptPayout;
        const classPayout = coachClasses.length * classRate;
        const totalPayout = ptPayout + classPayout;

        return {
          coachId: coach.id,
          coachName: coach.name,
          specialty: coach.specialties?.[0] || 'Fitness',
          ptSessionsCount: ptBreakdown.totalPayableSessions,
          ptAttendedCount: ptBreakdown.attendedCount,
          ptForfeitedPayableCount: ptBreakdown.noShowPayableCount + ptBreakdown.lateCancelPayableCount,
          ptAdvanceCancelCount: ptBreakdown.advanceCancelCount,
          ptUnscheduledExpiredCount: ptBreakdown.unscheduledExpiredSessions,
          ptGymRetainedValue: ptBreakdown.gymRetainedValue,
          classesCount: coachClasses.length,
          ptPayout,
          classPayout,
          totalPayout,
        };
      });

      // Sort descending by total payout
      rows.sort((a, b) => b.totalPayout - a.totalPayout);
      setPayrollRows(rows);
    } catch (err) {
      console.error('Failed to load payroll data:', err);
      toast.error('Failed to calculate payroll');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadPayrollData();
  }, [selectedMonth, visibleCoaches]);

  const summary = useMemo(() => {
    let totalPtSessions = 0;
    let totalClasses = 0;
    let totalPayroll = 0;
    let totalUnscheduledExpired = 0;
    let totalGymRetained = 0;

    for (const r of payrollRows) {
      totalPtSessions += r.ptSessionsCount;
      totalClasses += r.classesCount;
      totalPayroll += r.totalPayout;
      totalUnscheduledExpired += r.ptUnscheduledExpiredCount;
      totalGymRetained += r.ptGymRetainedValue;
    }

    return { totalPtSessions, totalClasses, totalPayroll, totalUnscheduledExpired, totalGymRetained };
  }, [payrollRows]);

  const handleExportCSV = () => {
    if (payrollRows.length === 0) {
      toast.error('No payroll data to export');
      return;
    }

    const headers = [
      'Coach Name',
      'Specialty',
      'Payable PT Total',
      'Attended PT',
      'Forfeited Paid (<24h / No-Show)',
      'Advance Cancel (>=24h)',
      'Unscheduled Expired (Gym Retained)',
      'Gym Retained Value (EGP)',
      'PT Payout (EGP)',
      'Classes Taught',
      'Class Payout (EGP)',
      'Total Payout (EGP)',
    ];
    const rows = payrollRows.map((r) => [
      `"${r.coachName}"`,
      `"${r.specialty || ''}"`,
      r.ptSessionsCount,
      r.ptAttendedCount,
      r.ptForfeitedPayableCount,
      r.ptAdvanceCancelCount,
      r.ptUnscheduledExpiredCount,
      r.ptGymRetainedValue.toFixed(2),
      r.ptPayout.toFixed(2),
      r.classesCount,
      r.classPayout.toFixed(2),
      r.totalPayout.toFixed(2),
    ]);

    const csvContent = [headers.join(','), ...rows.map((row) => row.join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    downloadFile(blob, `Coach_Payroll_${selectedMonth}.csv`);
    toast.success('Coach payroll sheet exported');
  };

  return (
    <div className="space-y-6">
      {/* Header & Controls */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl sm:text-2xl font-bold tracking-tight flex items-center gap-2">
            <DollarSign className="h-6 w-6 text-emerald-500" />
            Trainer Commission & Monthly Payroll Engine
          </h2>
          <p className="text-xs sm:text-sm text-muted-foreground">
            Automated session reconciliation, commission tiering, and monthly payroll liability across all coaches.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={handleExportCSV} className="rounded-xl">
            <Download className="h-4 w-4 mr-1.5" />
            Export Payroll Sheet
          </Button>
        </div>
      </div>

      {/* Month Filter */}
      <Card className="rounded-2xl border shadow-sm">
        <CardContent className="p-4 flex items-center gap-3">
          <Calendar className="h-4 w-4 text-muted-foreground" />
          <span className="text-xs font-semibold">Payroll Period:</span>
          <Input
            type="month"
            value={selectedMonth}
            onChange={(e) => setSelectedMonth(e.target.value)}
            className="w-44 h-9 text-xs rounded-xl"
          />
        </CardContent>
      </Card>

      {/* Summary KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="rounded-2xl border shadow-sm">
          <CardHeader className="pb-2">
            <CardTitle className="text-xs sm:text-sm font-medium text-muted-foreground flex items-center justify-between">
              <span>Total Payroll Liability</span>
              <DollarSign className="h-4 w-4 text-emerald-600" />
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl sm:text-3xl font-extrabold text-foreground">
              {formatCurrencyAmount(summary.totalPayroll)}
            </div>
            <p className="text-xs text-muted-foreground mt-1">
              For {payrollRows.length} active coach{payrollRows.length === 1 ? '' : 'es'}
            </p>
          </CardContent>
        </Card>

        <Card className="rounded-2xl border shadow-sm">
          <CardHeader className="pb-2">
            <CardTitle className="text-xs sm:text-sm font-medium text-muted-foreground flex items-center justify-between">
              <span>Payable PT Sessions</span>
              <Award className="h-4 w-4 text-primary" />
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl sm:text-3xl font-extrabold text-foreground">
              {summary.totalPtSessions}
            </div>
            <p className="text-xs text-muted-foreground mt-1">Attended + No-Show / &lt;24h forfeited</p>
          </CardContent>
        </Card>

        <Card className="rounded-2xl border shadow-sm">
          <CardHeader className="pb-2">
            <CardTitle className="text-xs sm:text-sm font-medium text-muted-foreground flex items-center justify-between">
              <span>Unscheduled Expired (Retained)</span>
              <AlertTriangle className="h-4 w-4 text-amber-500" />
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl sm:text-3xl font-extrabold text-foreground">
              {summary.totalUnscheduledExpired}
            </div>
            <p className="text-xs text-muted-foreground mt-1">
              0 EGP coach payout · {formatCurrencyAmount(summary.totalGymRetained)} gym retained
            </p>
          </CardContent>
        </Card>

        <Card className="rounded-2xl border shadow-sm">
          <CardHeader className="pb-2">
            <CardTitle className="text-xs sm:text-sm font-medium text-muted-foreground flex items-center justify-between">
              <span>Group Classes Taught</span>
              <Users className="h-4 w-4 text-blue-500" />
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl sm:text-3xl font-extrabold text-foreground">
              {summary.totalClasses}
            </div>
            <p className="text-xs text-muted-foreground mt-1">Conducted studio sessions</p>
          </CardContent>
        </Card>
      </div>

      {/* Mobile & Tablet Payroll Cards (< lg) */}
      <div className="lg:hidden space-y-3">
        {loading ? (
          <Card className="p-6 text-center text-xs text-muted-foreground">Calculating coach commissions and session logs...</Card>
        ) : payrollRows.length === 0 ? (
          <Card className="p-8 text-center text-xs text-muted-foreground">No coaches found.</Card>
        ) : (
          payrollRows.map((row) => {
            const coachObj = coaches.find((c) => c.id === row.coachId);
            return (
              <Card key={row.coachId} className="rounded-2xl border p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-bold text-sm text-foreground truncate">{row.coachName}</p>
                    <Badge variant="outline" className="text-[10px] mt-0.5">{row.specialty}</Badge>
                  </div>
                  <div className="text-right">
                    <p className="text-[10px] uppercase text-muted-foreground font-semibold">Total Due</p>
                    <p className="font-mono font-bold text-sm text-emerald-600 dark:text-emerald-400">
                      {formatCurrencyAmount(row.totalPayout)}
                    </p>
                  </div>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-border/60 text-xs">
                  <div>
                    <p className="text-[10px] text-muted-foreground">Payable PT</p>
                    <p className="font-mono font-semibold">{row.ptSessionsCount}</p>
                  </div>
                  <div>
                    <p className="text-[10px] text-muted-foreground">PT Payout</p>
                    <p className="font-mono font-semibold">{formatCurrencyAmount(row.ptPayout)}</p>
                  </div>
                  <div>
                    <p className="text-[10px] text-muted-foreground">Classes</p>
                    <p className="font-mono font-semibold">{row.classesCount}</p>
                  </div>
                  <div>
                    <p className="text-[10px] text-muted-foreground">Class Payout</p>
                    <p className="font-mono font-semibold">{formatCurrencyAmount(row.classPayout)}</p>
                  </div>
                </div>
                {onManageCoach && coachObj && (
                  <Button variant="outline" size="sm" onClick={() => onManageCoach(coachObj)} className="w-full h-9 text-xs font-semibold">
                    Inspect Details
                  </Button>
                )}
              </Card>
            );
          })
        )}
      </div>

      {/* Desktop Payroll Table (>= lg) */}
      <Card className="hidden lg:block rounded-2xl border shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <Table>
            <TableHeader className="bg-muted/50">
              <TableRow>
                <TableHead>Coach</TableHead>
                <TableHead>Specialty</TableHead>
                <TableHead className="text-center">Payable PT</TableHead>
                <TableHead className="text-center">Unscheduled Exp.</TableHead>
                <TableHead className="text-right">PT Payout</TableHead>
                <TableHead className="text-center">Classes</TableHead>
                <TableHead className="text-right">Class Payout</TableHead>
                <TableHead className="text-right font-bold">Total Due</TableHead>
                {onManageCoach && <TableHead className="text-center">Actions</TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow>
                  <TableCell colSpan={9} className="text-center py-8 text-muted-foreground">
                    Calculating coach commissions and session logs...
                  </TableCell>
                </TableRow>
              ) : payrollRows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={9} className="text-center py-12 text-muted-foreground">
                    No coaches found.
                  </TableCell>
                </TableRow>
              ) : (
                payrollRows.map((row) => {
                  const coachObj = coaches.find((c) => c.id === row.coachId);
                  return (
                    <TableRow key={row.coachId}>
                      <TableCell className="font-semibold text-xs text-foreground">
                        {row.coachName}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        <Badge variant="outline" className="text-[11px] rounded-md">
                          {row.specialty}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-center font-mono text-xs">
                        <div className="font-semibold">{row.ptSessionsCount}</div>
                        {row.ptForfeitedPayableCount > 0 && (
                          <div className="text-[10px] text-muted-foreground">
                            {row.ptAttendedCount} att · {row.ptForfeitedPayableCount} &lt;24h/NS
                          </div>
                        )}
                      </TableCell>
                      <TableCell className="text-center text-xs">
                        {row.ptUnscheduledExpiredCount > 0 ? (
                          <Badge variant="outline" className="text-[10px] border-amber-500/40 text-amber-600 dark:text-amber-400">
                            {row.ptUnscheduledExpiredCount} (0 EGP · Gym)
                          </Badge>
                        ) : (
                          <span className="text-muted-foreground font-mono">0</span>
                        )}
                      </TableCell>
                      <TableCell className="text-right font-mono text-xs">
                        {formatCurrencyAmount(row.ptPayout)}
                      </TableCell>
                      <TableCell className="text-center font-mono text-xs">
                        {row.classesCount}
                      </TableCell>
                      <TableCell className="text-right font-mono text-xs">
                        {formatCurrencyAmount(row.classPayout)}
                      </TableCell>
                      <TableCell className="text-right font-bold font-mono text-xs text-emerald-600 dark:text-emerald-400">
                        {formatCurrencyAmount(row.totalPayout)}
                      </TableCell>
                      {onManageCoach && coachObj && (
                        <TableCell className="text-center">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => onManageCoach(coachObj)}
                            className="h-8 text-xs font-medium rounded-lg"
                          >
                            Details
                          </Button>
                        </TableCell>
                      )}
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </div>
      </Card>
    </div>
  );
}
