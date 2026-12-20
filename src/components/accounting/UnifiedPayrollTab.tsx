import React, { useMemo, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Award, Download, FileSpreadsheet, Save, TrendingUp, Users } from 'lucide-react';
import { toast } from 'sonner';
import { useAppContext } from '../../context';
import type { PayrollRun, PayrollRunLine, StaffSalaryRecord } from '../../types/accounting';
import { savePayrollRun, saveStaffSalary } from '../../services/accountingService';
import { round2 } from '../../utils/accountingEngine';
import { downloadCSV } from '../../utils/download';
import { GymPayrollHub } from '../GymPayrollHub';
import CommissionReport from '../CommissionReport';

interface UnifiedPayrollTabProps {
  month: string;
  branch: string;
  staffSalaries: StaffSalaryRecord[];
  payrollRuns: PayrollRun[];
  canApprovePayroll: boolean;
  onRefresh: () => Promise<void>;
}

export function UnifiedPayrollTab({
  month,
  branch,
  staffSalaries,
  payrollRuns,
  canApprovePayroll,
  onRefresh,
}: UnifiedPayrollTabProps) {
  const { users, coaches, currentUser } = useAppContext();
  const [subMode, setSubMode] = useState<'unified' | 'coaches' | 'commissions'>('unified');
  const [savingUserId, setSavingUserId] = useState<string | null>(null);
  const [savingRun, setSavingRun] = useState(false);

  const salaryMap = useMemo(() => {
    const m = new Map<string, StaffSalaryRecord>();
    for (const s of staffSalaries) m.set(s.userId, s);
    return m;
  }, [staffSalaries]);

  const activeStaff = useMemo(() => {
    return (users || []).filter((u) => {
      if (!u || u.role === 'client' || u.status === 'nonworking') return false;
      if (branch !== 'ALL' && u.branch && u.branch !== branch) return false;
      return true;
    });
  }, [users, branch]);

  const [draftEdits, setDraftEdits] = useState<Record<string, Partial<StaffSalaryRecord>>>({});
  const [bonusByUserId, setBonusByUserId] = useState<Record<string, { pt: number; commission: number }>>({});

  const payrollLines: PayrollRunLine[] = useMemo(() => {
    return activeStaff.map((u) => {
      const saved = salaryMap.get(u.id);
      const edit = draftEdits[u.id] || {};
      const baseSalary = Number(edit.baseSalary ?? saved?.baseSalary ?? (u as any).salary ?? 0) || 0;
      const allowances = Number(edit.allowances ?? saved?.allowances ?? 0) || 0;
      const bonus = bonusByUserId[u.id] || { pt: 0, commission: 0 };
      const coachPtPayout = Number(bonus.pt) || 0;
      const salesCommission = Number(bonus.commission) || 0;
      const socialInsuranceDeduction = Number(edit.socialInsuranceDeduction ?? saved?.socialInsuranceDeduction ?? 0) || 0;
      const incomeTaxDeduction = Number(edit.incomeTaxDeduction ?? saved?.incomeTaxDeduction ?? 0) || 0;
      const otherDeductions = Number(edit.otherDeductions ?? saved?.otherDeductions ?? 0) || 0;

      const grossEarnings = round2(baseSalary + allowances + coachPtPayout + salesCommission);
      const totalDed = round2(socialInsuranceDeduction + incomeTaxDeduction + otherDeductions);
      const netPayable = round2(Math.max(0, grossEarnings - totalDed));

      return {
        userId: u.id,
        staffName: u.name || u.email,
        department: u.department,
        jobTitle: u.jobTitle || u.role,
        branch: u.branch,
        baseSalary,
        allowances,
        coachPtPayout,
        salesCommission,
        grossEarnings,
        socialInsuranceDeduction,
        incomeTaxDeduction,
        otherDeductions,
        netPayable,
      };
    });
  }, [activeStaff, salaryMap, draftEdits, bonusByUserId]);

  const totals = useMemo(() => {
    const gross = round2(payrollLines.reduce((s, l) => s + l.grossEarnings, 0));
    const ded = round2(
      payrollLines.reduce((s, l) => s + l.socialInsuranceDeduction + l.incomeTaxDeduction + l.otherDeductions, 0)
    );
    const net = round2(payrollLines.reduce((s, l) => s + l.netPayable, 0));
    return { gross, ded, net };
  }, [payrollLines]);

  const updateDraftField = (userId: string, field: keyof StaffSalaryRecord, val: string) => {
    const num = Math.max(0, Number(val) || 0);
    setDraftEdits((prev) => ({
      ...prev,
      [userId]: { ...prev[userId], [field]: num },
    }));
  };

  const handleSaveSalaryRow = async (line: PayrollRunLine) => {
    if (!currentUser) return;
    setSavingUserId(line.userId);
    try {
      await saveStaffSalary(
        {
          userId: line.userId,
          staffName: line.staffName,
          jobTitle: line.jobTitle,
          department: line.department,
          branch: line.branch,
          baseSalary: line.baseSalary,
          allowances: line.allowances,
          socialInsuranceDeduction: line.socialInsuranceDeduction,
          incomeTaxDeduction: line.incomeTaxDeduction,
          otherDeductions: line.otherDeductions,
        },
        currentUser.name || currentUser.email
      );
      toast.success(`Saved salary structure for ${line.staffName}`);
      await onRefresh();
    } catch (err: any) {
      toast.error(err?.message || 'Failed to save salary');
    } finally {
      setSavingUserId(null);
    }
  };

  const handleSavePayrollRun = async (status: PayrollRun['status']) => {
    if (!currentUser) return;
    setSavingRun(true);
    try {
      await savePayrollRun({
        month,
        branch,
        status,
        lines: payrollLines,
        totalGross: totals.gross,
        totalDeductions: totals.ded,
        totalNetPayable: totals.net,
        preparedBy: currentUser.id,
        preparedByName: currentUser.name || currentUser.email,
        ...(status === 'Approved' || status === 'Paid'
          ? { approvedBy: currentUser.id, approvedByName: currentUser.name || currentUser.email }
          : {}),
        ...(status === 'Paid' ? { paidAt: new Date().toISOString() } : {}),
      });
      toast.success(`Payroll run (${month}) saved as ${status}`);
      await onRefresh();
    } catch (err: any) {
      toast.error(err?.message || 'Failed to save payroll run');
    } finally {
      setSavingRun(false);
    }
  };

  const handleExportCsv = () => {
    const header = ['Staff', 'Job Title', 'Base Salary', 'Allowances', 'PT / Comm', 'Gross', 'Social Ins.', 'Income Tax', 'Other Ded.', 'Net Payable'];
    const rows = payrollLines.map((l) => [
      l.staffName,
      l.jobTitle || '',
      l.baseSalary.toFixed(2),
      l.allowances.toFixed(2),
      (l.coachPtPayout + l.salesCommission).toFixed(2),
      l.grossEarnings.toFixed(2),
      l.socialInsuranceDeduction.toFixed(2),
      l.incomeTaxDeduction.toFixed(2),
      l.otherDeductions.toFixed(2),
      l.netPayable.toFixed(2),
    ]);
    const csv = `\uFEFF${[header, ...rows].map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n')}`;
    downloadCSV(csv, `payroll_run_${month}.csv`);
  };

  const handleExportXlsx = async () => {
    const XLSX = await import('xlsx');
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(
      payrollLines.map((l) => ({
        Staff_Name: l.staffName,
        Title: l.jobTitle || '',
        Branch: l.branch || 'ALL',
        Base_Salary: l.baseSalary,
        Allowances: l.allowances,
        PT_Payout: l.coachPtPayout,
        Sales_Commission: l.salesCommission,
        Gross_Earnings: l.grossEarnings,
        Social_Insurance: l.socialInsuranceDeduction,
        Income_Tax: l.incomeTaxDeduction,
        Other_Deductions: l.otherDeductions,
        Net_Payable_LE: l.netPayable,
      }))
    );
    XLSX.utils.book_append_sheet(wb, ws, `Payroll ${month}`);
    XLSX.writeFile(wb, `INZAN_Payroll_${month}.xlsx`);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant={subMode === 'unified' ? 'default' : 'outline'}
            size="sm"
            onClick={() => setSubMode('unified')}
          >
            <Users className="h-3.5 w-3.5 mr-1.5" /> Monthly Staff Payroll Sheet
          </Button>
          <Button
            type="button"
            variant={subMode === 'coaches' ? 'default' : 'outline'}
            size="sm"
            onClick={() => setSubMode('coaches')}
          >
            <Award className="h-3.5 w-3.5 mr-1.5" /> Coach PT Payouts
          </Button>
          <Button
            type="button"
            variant={subMode === 'commissions' ? 'default' : 'outline'}
            size="sm"
            onClick={() => setSubMode('commissions')}
          >
            <TrendingUp className="h-3.5 w-3.5 mr-1.5" /> Sales Rep Commissions
          </Button>
        </div>

        {subMode === 'unified' && (
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" onClick={handleExportCsv}>
              <Download className="h-3.5 w-3.5 mr-1" /> CSV
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={handleExportXlsx}>
              <FileSpreadsheet className="h-3.5 w-3.5 mr-1" /> Excel
            </Button>
          </div>
        )}
      </div>

      {subMode === 'coaches' ? (
        <GymPayrollHub coaches={coaches} />
      ) : subMode === 'commissions' ? (
        <CommissionReport />
      ) : (
        <div className="space-y-4">
          <Card className="border-border/70">
            <CardHeader className="pb-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle className="text-sm font-bold">Unified Monthly Payroll Run — {month}</CardTitle>
                  <CardDescription className="text-xs">
                    Gross {totals.gross.toLocaleString()} LE · Deductions {totals.ded.toLocaleString()} LE · Net Payable {totals.net.toLocaleString()} LE
                  </CardDescription>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" size="sm" variant="outline" disabled={savingRun} onClick={() => handleSavePayrollRun('Draft')}>
                    Save Draft
                  </Button>
                  {canApprovePayroll && (
                    <Button type="button" size="sm" disabled={savingRun} onClick={() => handleSavePayrollRun('Paid')}>
                      Finalize &amp; Mark Paid
                    </Button>
                  )}
                </div>
              </div>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Staff</TableHead>
                    <TableHead className="text-right">Base Salary</TableHead>
                    <TableHead className="text-right">Allowances</TableHead>
                    <TableHead className="text-right">PT / Comm</TableHead>
                    <TableHead className="text-right">Social Ins.</TableHead>
                    <TableHead className="text-right">Tax &amp; Ded.</TableHead>
                    <TableHead className="text-right">Net Pay</TableHead>
                    <TableHead className="text-right">Save Base</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {payrollLines.map((l) => (
                    <TableRow key={l.userId}>
                      <TableCell className="text-xs">
                        <div className="font-semibold">{l.staffName}</div>
                        <div className="text-[10px] text-muted-foreground">{l.jobTitle}</div>
                      </TableCell>
                      <TableCell className="text-right">
                        <Input
                          type="number"
                          value={l.baseSalary}
                          onChange={(e) => updateDraftField(l.userId, 'baseSalary', e.target.value)}
                          className="h-7 w-24 text-right text-xs font-mono ml-auto"
                        />
                      </TableCell>
                      <TableCell className="text-right">
                        <Input
                          type="number"
                          value={l.allowances}
                          onChange={(e) => updateDraftField(l.userId, 'allowances', e.target.value)}
                          className="h-7 w-20 text-right text-xs font-mono ml-auto"
                        />
                      </TableCell>
                      <TableCell className="text-right">
                        <Input
                          type="number"
                          value={l.coachPtPayout + l.salesCommission}
                          onChange={(e) =>
                            setBonusByUserId((prev) => ({
                              ...prev,
                              [l.userId]: { pt: Math.max(0, Number(e.target.value) || 0), commission: 0 },
                            }))
                          }
                          className="h-7 w-20 text-right text-xs font-mono ml-auto"
                        />
                      </TableCell>
                      <TableCell className="text-right">
                        <Input
                          type="number"
                          value={l.socialInsuranceDeduction}
                          onChange={(e) => updateDraftField(l.userId, 'socialInsuranceDeduction', e.target.value)}
                          className="h-7 w-20 text-right text-xs font-mono ml-auto"
                        />
                      </TableCell>
                      <TableCell className="text-right">
                        <Input
                          type="number"
                          value={l.incomeTaxDeduction + l.otherDeductions}
                          onChange={(e) => updateDraftField(l.userId, 'incomeTaxDeduction', e.target.value)}
                          className="h-7 w-20 text-right text-xs font-mono ml-auto"
                        />
                      </TableCell>
                      <TableCell className="text-xs font-mono font-bold text-right text-emerald-600 dark:text-emerald-400">
                        {l.netPayable.toLocaleString()} LE
                      </TableCell>
                      <TableCell className="text-right">
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          disabled={savingUserId === l.userId}
                          onClick={() => handleSaveSalaryRow(l)}
                          title="Save default salary structure for staff"
                          className="h-7 w-7"
                        >
                          <Save className="h-3.5 w-3.5" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          {payrollRuns.length > 0 && (
            <Card className="border-border/70">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-bold">Saved Monthly Payroll Archive</CardTitle>
              </CardHeader>
              <CardContent className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Month</TableHead>
                      <TableHead>Branch</TableHead>
                      <TableHead>Staff Count</TableHead>
                      <TableHead className="text-right">Total Gross</TableHead>
                      <TableHead className="text-right">Net Payable</TableHead>
                      <TableHead>Status</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {payrollRuns.map((run) => (
                      <TableRow key={run.id}>
                        <TableCell className="text-xs font-mono font-bold">{run.month}</TableCell>
                        <TableCell className="text-xs">{run.branch}</TableCell>
                        <TableCell className="text-xs">{run.lines?.length || 0}</TableCell>
                        <TableCell className="text-xs font-mono text-right">{run.totalGross.toLocaleString()}</TableCell>
                        <TableCell className="text-xs font-mono font-bold text-right">{run.totalNetPayable.toLocaleString()} LE</TableCell>
                        <TableCell>
                          <Badge variant={run.status === 'Paid' ? 'default' : 'secondary'} className="text-[10px]">
                            {run.status}
                          </Badge>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          )}
        </div>
      )}
    </div>
  );
}
