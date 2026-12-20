import React, { useMemo, useState } from 'react';
import type { Coach, Package, Payment, User } from '../../types';
import {
  buildSalesRepProductionRows,
  getOfficialPackagePrice,
  getPaymentDateYmd,
  getPaymentIssueYmd,
  isPaymentComplimentaryZero,
} from '../../utils/accountingWorkflow';
import { getEffectivePaymentCollected } from '../../utils/pricing';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Download, Users, Award } from 'lucide-react';

interface SalesCoachProductionTabProps {
  payments: Payment[];
  users: User[];
  coaches: Coach[];
  packages: Package[];
  branch: string;
  month: string;
}

const formatEgp = (amount: number) => `${Math.round(Number(amount || 0)).toLocaleString()} EGP`;

export function SalesCoachProductionTab({
  payments,
  users,
  coaches,
  packages,
  branch,
  month,
}: SalesCoachProductionTabProps) {
  const [periodType, setPeriodType] = useState<'month' | 'year'>('month');
  const [selectedYear, setSelectedYear] = useState(() => month.slice(0, 4));
  const [dateBasis, setDateBasis] = useState<'issue' | 'payment'>('issue');
  const [selectedRep, setSelectedRep] = useState<string>('ALL');
  const [selectedCoach, setSelectedCoach] = useState<string>('ALL');

  const periodValue = periodType === 'month' ? month : selectedYear;

  const repOptions = useMemo(() => {
    const names = new Set<string>();
    for (const u of users) {
      if (u.name) names.add(u.name);
    }
    for (const p of payments) {
      if (p.salesName) names.add(p.salesName);
    }
    return Array.from(names).sort((a, b) => a.localeCompare(b));
  }, [users, payments]);

  const coachOptions = useMemo(() => {
    const names = new Set<string>();
    for (const c of coaches) {
      if (c.name) names.add(c.name);
    }
    for (const p of payments) {
      const cn = (p.coachName || p.coach_name || '').trim();
      if (cn) names.add(cn);
    }
    return Array.from(names).sort((a, b) => a.localeCompare(b));
  }, [coaches, payments]);

  const report = useMemo(
    () =>
      buildSalesRepProductionRows(payments, users, packages, periodType, periodValue, dateBasis, {
        repNameOrId: selectedRep,
        coachName: selectedCoach,
        branch,
      }),
    [payments, users, packages, periodType, periodValue, dateBasis, selectedRep, selectedCoach, branch]
  );

  const handleExportWorkbook = async () => {
    const XLSX = await import('xlsx');
    const wb = XLSX.utils.book_new();

    const repSheetRows = report.salesRepRows.map((r) => ({
      'Sales Rep': r.repName,
      Contracts: r.contractCount,
      'PT Count': r.ptCount,
      'SGF / Outsider': r.sgfOrOutsiderCount,
      'Complimentary (0 LE)': r.complimentaryCount,
      Confirmed: r.confirmedCount,
      'Pending Confirm': r.pendingConfirmCount,
      'Cash (EGP)': r.cashCollected,
      'Credit Card (EGP)': r.cardCollected,
      'InstaPay (EGP)': r.instapayCollected,
      'Other (EGP)': r.otherCollected,
      'Total Collected (EGP)': r.totalCollected,
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(repSheetRows), 'Sales Rep Summary');

    const coachSheetRows = report.coachRows.map((c) => ({
      Coach: c.coachName,
      'Packages Sold': c.packageCount,
      'Confirmed Count': c.confirmedCount,
      'Total Collected (EGP)': c.totalCollected,
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(coachSheetRows), 'Coach Summary');

    const detailRows = report.contractRows.map((p) => ({
      'Issue Date': getPaymentIssueYmd(p),
      'Payment Date': getPaymentDateYmd(p),
      'Member ID': String(p.memberId || '').replace(/^#/, ''),
      'Member Name': p.client_name,
      Package: p.packageType,
      'Sales Rep': p.salesName || '',
      Coach: p.coachName || p.coach_name || '',
      'Official Price (EGP)': getOfficialPackagePrice(p, packages),
      'Collected (EGP)': isPaymentComplimentaryZero(p) ? 0 : getEffectivePaymentCollected(p),
      Method: p.method,
      'Accounting Confirmed': p.accountingConfirmed ? 'YES' : 'PENDING',
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(detailRows), 'Contract Details');

    const label = periodType === 'year' ? selectedYear : month;
    XLSX.writeFile(wb, `INZAN_Sales_Coach_Production_${label}.xlsx`);
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
            <div>
              <CardTitle className="text-base flex items-center gap-2">
                <Users className="w-4 h-4 text-primary" />
                Sales Rep & Coach Production Hub
              </CardTitle>
              <CardDescription>
                Export monthly or full-year rep & coach sales sheets in Excel (.xlsx) with tender splits and Issue Date tracking.
              </CardDescription>
            </div>
            <Button variant="outline" size="sm" onClick={handleExportWorkbook}>
              <Download className="w-3.5 h-3.5 mr-1.5" />
              Download Multi-Sheet Excel (.xlsx)
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-md border p-0.5 bg-muted/40 text-xs">
              <button
                type="button"
                onClick={() => setPeriodType('month')}
                className={`px-2.5 py-1 rounded ${periodType === 'month' ? 'bg-background shadow font-semibold' : 'text-muted-foreground'}`}
              >
                Monthly ({month})
              </button>
              <button
                type="button"
                onClick={() => setPeriodType('year')}
                className={`px-2.5 py-1 rounded ${periodType === 'year' ? 'bg-background shadow font-semibold' : 'text-muted-foreground'}`}
              >
                Full Year
              </button>
            </div>

            {periodType === 'year' && (
              <select
                value={selectedYear}
                onChange={(e) => setSelectedYear(e.target.value)}
                className="h-8 rounded-md border bg-background px-2.5 text-xs"
              >
                {[0, 1, 2].map((offset) => {
                  const yr = String(new Date().getFullYear() - offset);
                  return (
                    <option key={yr} value={yr}>
                      {yr}
                    </option>
                  );
                })}
              </select>
            )}

            <div className="inline-flex rounded-md border p-0.5 bg-muted/40 text-xs">
              <button
                type="button"
                onClick={() => setDateBasis('issue')}
                className={`px-2.5 py-1 rounded ${dateBasis === 'issue' ? 'bg-background shadow font-semibold' : 'text-muted-foreground'}`}
              >
                By Issue Date
              </button>
              <button
                type="button"
                onClick={() => setDateBasis('payment')}
                className={`px-2.5 py-1 rounded ${dateBasis === 'payment' ? 'bg-background shadow font-semibold' : 'text-muted-foreground'}`}
              >
                By Payment Date
              </button>
            </div>

            <select
              value={selectedRep}
              onChange={(e) => setSelectedRep(e.target.value)}
              className="h-8 rounded-md border bg-background px-2.5 text-xs"
            >
              <option value="ALL">All Sales Reps</option>
              {repOptions.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>

            <select
              value={selectedCoach}
              onChange={(e) => setSelectedCoach(e.target.value)}
              className="h-8 rounded-md border bg-background px-2.5 text-xs"
            >
              <option value="ALL">All Coaches</option>
              {coachOptions.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <Card className="bg-muted/30">
              <CardContent className="p-3">
                <p className="text-[11px] uppercase text-muted-foreground font-semibold">Total Production</p>
                <p className="text-lg font-bold mt-0.5">{formatEgp(report.totalCollected)}</p>
              </CardContent>
            </Card>
            <Card className="bg-muted/30">
              <CardContent className="p-3">
                <p className="text-[11px] uppercase text-muted-foreground font-semibold">Contracts Sold</p>
                <p className="text-lg font-bold mt-0.5">{report.totalContracts}</p>
              </CardContent>
            </Card>
            <Card className="bg-muted/30">
              <CardContent className="p-3">
                <p className="text-[11px] uppercase text-muted-foreground font-semibold">Complimentary (0 LE)</p>
                <p className="text-lg font-bold mt-0.5">{report.complimentaryCount}</p>
              </CardContent>
            </Card>
          </div>

          <div className="rounded-md border overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-muted/50 text-muted-foreground">
                <tr>
                  <th className="text-left p-2.5 font-semibold">Sales Rep</th>
                  <th className="text-right p-2.5 font-semibold">Contracts</th>
                  <th className="text-right p-2.5 font-semibold">PT</th>
                  <th className="text-right p-2.5 font-semibold">SGF / Q-O</th>
                  <th className="text-right p-2.5 font-semibold">Comp (0 LE)</th>
                  <th className="text-right p-2.5 font-semibold">Confirmed</th>
                  <th className="text-right p-2.5 font-semibold">Cash</th>
                  <th className="text-right p-2.5 font-semibold">Card</th>
                  <th className="text-right p-2.5 font-semibold">InstaPay</th>
                  <th className="text-right p-2.5 font-semibold">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {report.salesRepRows.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="p-5 text-center text-muted-foreground">
                      No sales rep activity for {periodValue}.
                    </td>
                  </tr>
                ) : (
                  report.salesRepRows.map((row) => (
                    <tr key={row.repKey} className="hover:bg-muted/30">
                      <td className="p-2.5 font-semibold">{row.repName}</td>
                      <td className="p-2.5 text-right">{row.contractCount}</td>
                      <td className="p-2.5 text-right">{row.ptCount}</td>
                      <td className="p-2.5 text-right">{row.sgfOrOutsiderCount}</td>
                      <td className="p-2.5 text-right">{row.complimentaryCount}</td>
                      <td className="p-2.5 text-right">
                        <Badge variant="outline" className="text-[10px]">
                          {row.confirmedCount}/{row.contractCount}
                        </Badge>
                      </td>
                      <td className="p-2.5 text-right">{formatEgp(row.cashCollected)}</td>
                      <td className="p-2.5 text-right">{formatEgp(row.cardCollected)}</td>
                      <td className="p-2.5 text-right">{formatEgp(row.instapayCollected)}</td>
                      <td className="p-2.5 text-right font-bold">{formatEgp(row.totalCollected)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <Card className="bg-muted/20">
            <CardHeader className="py-2.5 px-3">
              <CardTitle className="text-sm flex items-center gap-1.5">
                <Award className="w-4 h-4 text-primary" /> Coach Package Production
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-muted/50 text-muted-foreground">
                    <tr>
                      <th className="text-left p-2.5 font-semibold">Coach</th>
                      <th className="text-right p-2.5 font-semibold">Packages Sold</th>
                      <th className="text-right p-2.5 font-semibold">Accounting Confirmed</th>
                      <th className="text-right p-2.5 font-semibold">Total Value</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {report.coachRows.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="p-4 text-center text-muted-foreground">
                          No coach-attributed packages in {periodValue}.
                        </td>
                      </tr>
                    ) : (
                      report.coachRows.map((c) => (
                        <tr key={c.coachName} className="hover:bg-muted/30">
                          <td className="p-2.5 font-semibold">{c.coachName}</td>
                          <td className="p-2.5 text-right">{c.packageCount}</td>
                          <td className="p-2.5 text-right">
                            {c.confirmedCount}/{c.packageCount}
                          </td>
                          <td className="p-2.5 text-right font-bold">{formatEgp(c.totalCollected)}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        </CardContent>
      </Card>
    </div>
  );
}
