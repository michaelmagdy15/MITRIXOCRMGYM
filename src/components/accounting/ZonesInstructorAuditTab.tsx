import React, { useMemo, useState } from 'react';
import type { Attendance, Client, Coach } from '../../types';
import { buildZonesInstructorAuditRows } from '../../utils/accountingWorkflow';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { ChevronDown, ChevronRight, Download, Dumbbell } from 'lucide-react';

interface ZonesInstructorAuditTabProps {
  classBookings: any[];
  attendances: Attendance[];
  clients: Client[];
  coaches: Coach[];
  month: string;
}

const formatEgp = (amount: number) => `${Math.round(Number(amount || 0)).toLocaleString()} EGP`;

export function ZonesInstructorAuditTab({
  classBookings,
  attendances,
  clients,
  coaches,
  month,
}: ZonesInstructorAuditTabProps) {
  const [instructorFilter, setInstructorFilter] = useState<string>('ALL');
  const [rateType, setRateType] = useState<'per_class' | 'per_paid_attendee'>('per_class');
  const [ratesByInstructor, setRatesByInstructor] = useState<Record<string, number>>({});
  const [expandedInstructor, setExpandedInstructor] = useState<string | null>(null);

  const summaryRows = useMemo(
    () => buildZonesInstructorAuditRows(classBookings, attendances, clients, coaches, month),
    [classBookings, attendances, clients, coaches, month]
  );

  const filteredRows = useMemo(
    () =>
      summaryRows.filter(
        (r) => instructorFilter === 'ALL' || r.instructorName === instructorFilter
      ),
    [summaryRows, instructorFilter]
  );

  const getPayout = (instructorName: string, classesDelivered: number, paidAttendees: number) => {
    const rate = Number(ratesByInstructor[instructorName] ?? 0);
    if (!Number.isFinite(rate) || rate <= 0) return 0;
    return rateType === 'per_class' ? classesDelivered * rate : paidAttendees * rate;
  };

  const handleExportExcel = async () => {
    const XLSX = await import('xlsx');
    const wb = XLSX.utils.book_new();

    const summaryExport = filteredRows.map((r) => ({
      Instructor: r.instructorName,
      Month: month,
      'Classes Delivered': r.classesDelivered,
      'Total Attendees': r.totalAttendees,
      'Paid Attendees': r.paidAttendees,
      'Free / Included Attendees': r.freeOrIncludedAttendees,
      'Rate Type': rateType === 'per_class' ? 'Per Class' : 'Per Paid Attendee',
      'Unit Rate (EGP)': Number(ratesByInstructor[r.instructorName] ?? 0),
      'Estimated Payout (EGP)': getPayout(r.instructorName, r.classesDelivered, r.paidAttendees),
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summaryExport), 'Instructor Summary');

    const sessionExport = filteredRows.flatMap((r) =>
      r.sessions.map((s) => ({
        Date: s.date,
        Instructor: s.instructorName,
        'Class / Zone': s.classTitle,
        Branch: s.zoneOrBranch,
        'Total Attendees': s.attendeeCount,
        'Paid Attendees': s.paidAttendeesCount,
        'Free / Included': s.freeOrIncludedCount,
        'Verified Attendee Names': s.attendeeSummary,
      }))
    );
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(sessionExport), 'Class-by-Class Audit');
    XLSX.writeFile(wb, `INZAN_External_Zones_Instructor_Audit_${month}.xlsx`);
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
            <div>
              <CardTitle className="text-base flex items-center gap-2">
                <Dumbbell className="w-4 h-4 text-primary" />
                External Zones & Group Class Instructor Audit
              </CardTitle>
              <CardDescription>
                Verified class attendance for {month}, separating Paid Zone/Class attendees from Free/Included annual benefits for instructor payout control.
              </CardDescription>
            </div>
            <Button variant="outline" size="sm" onClick={handleExportExcel}>
              <Download className="w-3.5 h-3.5 mr-1.5" />
              Export Audit (.xlsx)
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={instructorFilter}
              onChange={(e) => setInstructorFilter(e.target.value)}
              className="h-8 rounded-md border bg-background px-2.5 text-xs"
            >
              <option value="ALL">All Instructors</option>
              {summaryRows.map((r) => (
                <option key={r.instructorName} value={r.instructorName}>
                  {r.instructorName}
                </option>
              ))}
            </select>

            <div className="inline-flex rounded-md border p-0.5 bg-muted/40 text-xs">
              <button
                type="button"
                onClick={() => setRateType('per_class')}
                className={`px-2.5 py-1 rounded ${rateType === 'per_class' ? 'bg-background shadow font-semibold' : 'text-muted-foreground'}`}
              >
                Rate Per Class
              </button>
              <button
                type="button"
                onClick={() => setRateType('per_paid_attendee')}
                className={`px-2.5 py-1 rounded ${rateType === 'per_paid_attendee' ? 'bg-background shadow font-semibold' : 'text-muted-foreground'}`}
              >
                Rate Per Paid Attendee
              </button>
            </div>
          </div>

          <div className="rounded-md border overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-muted/50 text-muted-foreground">
                <tr>
                  <th className="text-left p-2.5 font-semibold">Instructor</th>
                  <th className="text-right p-2.5 font-semibold">Classes</th>
                  <th className="text-right p-2.5 font-semibold">Total Attendees</th>
                  <th className="text-right p-2.5 font-semibold">Paid</th>
                  <th className="text-right p-2.5 font-semibold">Free / Benefit</th>
                  <th className="text-right p-2.5 font-semibold">
                    {rateType === 'per_class' ? 'Rate / Class' : 'Rate / Paid Head'}
                  </th>
                  <th className="text-right p-2.5 font-semibold">Estimated Payout</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {filteredRows.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="p-6 text-center text-muted-foreground">
                      No verified class or external zone attendance records found for {month}.
                    </td>
                  </tr>
                ) : (
                  filteredRows.map((row) => {
                    const isExpanded = expandedInstructor === row.instructorName;
                    const payout = getPayout(row.instructorName, row.classesDelivered, row.paidAttendees);

                    return (
                      <React.Fragment key={row.instructorName}>
                        <tr className="hover:bg-muted/30">
                          <td className="p-2.5 font-semibold">
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedInstructor(isExpanded ? null : row.instructorName)
                              }
                              className="inline-flex items-center gap-1.5 hover:underline text-left"
                            >
                              {isExpanded ? (
                                <ChevronDown className="w-3.5 h-3.5" />
                              ) : (
                                <ChevronRight className="w-3.5 h-3.5" />
                              )}
                              {row.instructorName}
                            </button>
                          </td>
                          <td className="p-2.5 text-right">{row.classesDelivered}</td>
                          <td className="p-2.5 text-right">{row.totalAttendees}</td>
                          <td className="p-2.5 text-right font-semibold text-emerald-500">
                            {row.paidAttendees}
                          </td>
                          <td className="p-2.5 text-right text-muted-foreground">
                            {row.freeOrIncludedAttendees}
                          </td>
                          <td className="p-2.5 text-right">
                            <Input
                              type="number"
                              min={0}
                              value={ratesByInstructor[row.instructorName] ?? ''}
                              placeholder="0"
                              onChange={(e) =>
                                setRatesByInstructor((prev) => ({
                                  ...prev,
                                  [row.instructorName]: Number(e.target.value || 0),
                                }))
                              }
                              className="h-7 w-24 text-right text-xs ml-auto"
                            />
                          </td>
                          <td className="p-2.5 text-right font-bold">{formatEgp(payout)}</td>
                        </tr>
                        {isExpanded && (
                          <tr>
                            <td colSpan={7} className="bg-muted/20 p-3">
                              <div className="space-y-1.5">
                                {row.sessions.map((s) => (
                                  <div
                                    key={s.bookingId}
                                    className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 rounded border bg-background/80 p-2 text-[11px]"
                                  >
                                    <div>
                                      <span className="font-semibold">{s.date}</span> •{' '}
                                      <span className="font-medium">{s.classTitle}</span> ({s.zoneOrBranch})
                                      <div className="text-muted-foreground mt-0.5">{s.attendeeSummary}</div>
                                    </div>
                                    <div className="flex items-center gap-1.5 shrink-0">
                                      <Badge variant="outline" className="text-[10px] border-emerald-500/40 text-emerald-500">
                                        {s.paidAttendeesCount} Paid
                                      </Badge>
                                      <Badge variant="outline" className="text-[10px]">
                                        {s.freeOrIncludedCount} Free
                                      </Badge>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
