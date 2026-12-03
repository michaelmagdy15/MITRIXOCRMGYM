import React, { useState, useEffect } from 'react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription, CardFooter } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { db } from '../firebase';
import { collection, query, where, getDocs, doc, setDoc, getDoc, updateDoc } from 'firebase/firestore';
import { useAppContext } from '../context';
import { PayoutConfig, PayoutRecord } from '../types/payout';
import { ClassSchedule } from '../types/class';
import { Session } from '../types';
import { evaluateCoachPtPayouts, UnscheduledExpiredPackageDetail } from '../utils/ptPayoutRules';
import { formatCurrencyAmount } from '../utils/pricing';
import { Loader2, DollarSign, FileText, CheckCircle, Users, AlertTriangle } from 'lucide-react';
import { addAuditLog } from '../services/auditService';

interface PayoutCalculatorProps {
  coachId: string;
  coachName: string;
  onClose?: () => void;
}

export default function PayoutCalculator({ coachId, coachName, onClose }: PayoutCalculatorProps) {
  const { defaultPayoutRates, currentUser, coaches } = useAppContext();
  
  // Month selection (default to previous month)
  const today = new Date();
  const lastMonth = new Date(today.getFullYear(), today.getMonth() - 1, 1);
  const [period, setPeriod] = useState(`${lastMonth.getFullYear()}-${String(lastMonth.getMonth() + 1).padStart(2, '0')}`);
  
  const [loading, setLoading] = useState(false);
  const [record, setRecord] = useState<PayoutRecord | null>(null);
  
  // Real-time calculation if no saved record exists
  const [calculated, setCalculated] = useState<Partial<PayoutRecord> | null>(null);
  const [unscheduledDetails, setUnscheduledDetails] = useState<UnscheduledExpiredPackageDetail[]>([]);
  const [activeConfig, setActiveConfig] = useState<PayoutConfig>(defaultPayoutRates);

  useEffect(() => {
    fetchData();
  }, [coachId, period]);

  const fetchData = async () => {
    if (!coachId) return;
    setLoading(true);
    try {
      // 1. Fetch coach-specific payout config if it exists
      const configDoc = await getDoc(doc(db, 'payoutConfigs', coachId));
      const config: PayoutConfig = configDoc.exists() 
        ? { ...defaultPayoutRates, ...configDoc.data() } 
        : defaultPayoutRates;
      
      setActiveConfig(config);

      // 2. Fetch existing payout record for this period
      const recordId = `${coachId}_${period}`;
      const recordDoc = await getDoc(doc(db, 'payoutRecords', recordId));
      
      if (recordDoc.exists()) {
        setRecord(recordDoc.data() as PayoutRecord);
        setCalculated(null);
      } else {
        setRecord(null);
        await calculateDraft(config);
      }
    } catch (err) {
      console.error("Error fetching payout data:", err);
    } finally {
      setLoading(false);
    }
  };

  const calculateDraft = async (config: PayoutConfig) => {
    // Generate start and end date strings for the period
    const [year, month] = period.split('-');
    const startDate = `${year}-${month}-01`;
    const lastDay = new Date(Number(year), Number(month), 0).getDate();
    const endDate = `${year}-${month}-${String(lastDay).padStart(2, '0')}`;

    const matchedCoach = coaches.find((c) => c.id === coachId || c.coachId === coachId);

    // Fetch all sessions, clients (for expired unscheduled PT packages), and completed classes
    const [sessionsSnap, clientsSnap, classesSnap] = await Promise.all([
      getDocs(collection(db, 'sessions')),
      getDocs(collection(db, 'clients')),
      getDocs(
        query(
          collection(db, 'classSchedules'),
          where('instructorId', '==', coachId),
          where('status', '==', 'completed')
        )
      ),
    ]);

    const allSessions = sessionsSnap.docs.map((d) => ({ id: d.id, ...(d.data() as any) }));
    const allClients = clientsSnap.docs.map((d) => ({ id: d.id, ...(d.data() as any) }));
    const classes = classesSnap.docs
      .map((d) => d.data() as ClassSchedule)
      .filter((c) => c.startTime.startsWith(period));

    const ptBreakdown = evaluateCoachPtPayouts({
      sessions: allSessions,
      clients: allClients,
      coachIdentifiers: {
        id: coachId,
        customId: matchedCoach?.coachId,
        name: coachName || matchedCoach?.name,
      },
      periodStartYmd: startDate,
      periodEndYmd: endDate,
      ptRateType: config.ptFixedRate ? 'fixed' : config.ptPercentage ? 'percentage' : 'fixed',
      ptFixedRate: config.ptFixedRate,
      ptPercentage: config.ptPercentage,
    });

    setUnscheduledDetails(ptBreakdown.unscheduledExpiredDetails);

    const ptSessionsCount = ptBreakdown.totalPayableSessions;
    const ptPayout = ptBreakdown.ptPayout;

    // Calculate Classes
    const freeClasses = classes.filter(c => !c.price || c.price === 0);
    const paidClasses = classes.filter(c => c.price && c.price > 0);

    const freeClassPayout = freeClasses.length * (config.freeClassRate || 0);

    let paidClassRevenue = 0;
    let paidClassPayout = 0;

    paidClasses.forEach(c => {
      const attendeesCount = (c.checkedIn || []).length;
      const revenue = (c.price || 0) * attendeesCount;
      paidClassRevenue += revenue;
      
      if (config.paidClassFixedRate) {
        paidClassPayout += attendeesCount * config.paidClassFixedRate;
      } else if (config.paidClassPercentage) {
        paidClassPayout += revenue * (config.paidClassPercentage / 100);
      }
    });

    setCalculated({
      coachId,
      coachName,
      period,
      ptSessions: ptSessionsCount,
      ptRevenue: ptBreakdown.ptRevenue,
      ptPayout,
      ptAttendedSessions: ptBreakdown.attendedCount,
      ptNoShowPayableSessions: ptBreakdown.noShowPayableCount,
      ptLateCancelPayableSessions: ptBreakdown.lateCancelPayableCount,
      ptAdvanceCancelledSessions: ptBreakdown.advanceCancelCount,
      ptCoachNoShowSessions: ptBreakdown.coachNoShowCount,
      ptUnscheduledExpiredSessions: ptBreakdown.unscheduledExpiredSessions,
      ptGymRetainedValue: ptBreakdown.gymRetainedValue,
      freeClasses: freeClasses.length,
      freeClassPayout,
      paidClasses: paidClasses.length,
      paidClassRevenue,
      paidClassPayout,
      totalPayout: ptPayout + freeClassPayout + paidClassPayout,
      status: 'draft',
      generatedAt: new Date().toISOString()
    });
  };

  const handleSaveDraft = async () => {
    if (!calculated) return;
    
    setLoading(true);
    try {
      const recordId = `${coachId}_${period}`;
      const newRecord: PayoutRecord = {
        ...calculated,
        id: recordId,
      } as PayoutRecord;
      
      await setDoc(doc(db, 'payoutRecords', recordId), newRecord);
      await addAuditLog('CREATE', 'PAYOUT', recordId, `Generated draft payout for ${coachName} (${period})`);
      setRecord(newRecord);
      setCalculated(null);
    } catch (err) {
      console.error(err);
      alert('Failed to save draft');
    } finally {
      setLoading(false);
    }
  };

  const handleApprove = async () => {
    if (!record) return;
    
    setLoading(true);
    try {
      await updateDoc(doc(db, 'payoutRecords', record.id), {
        status: 'approved',
        approvedBy: currentUser?.id,
        approvedAt: new Date().toISOString()
      });
      await addAuditLog('UPDATE', 'PAYOUT', record.id, `Approved payout for ${coachName} (${period})`);
      fetchData();
    } catch (err) {
      console.error(err);
      alert('Failed to approve');
    } finally {
      setLoading(false);
    }
  };

  const handleMarkPaid = async () => {
    if (!record) return;
    
    setLoading(true);
    try {
      await updateDoc(doc(db, 'payoutRecords', record.id), {
        status: 'paid'
      });
      await addAuditLog('UPDATE', 'PAYOUT', record.id, `Marked payout as paid for ${coachName} (${period})`);
      fetchData();
    } catch (err) {
      console.error(err);
      alert('Failed to mark paid');
    } finally {
      setLoading(false);
    }
  };

  // Generate last 12 months for selector
  const months = [];
  for (let i = 0; i < 12; i++) {
    const d = new Date(today.getFullYear(), today.getMonth() - i, 1);
    const value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const label = d.toLocaleDateString('default', { month: 'long', year: 'numeric' });
    months.push({ value, label });
  }

  const displayData = record || calculated;

  return (
    <Card className="w-full">
      <CardHeader>
        <div className="flex items-center justify-between">
          <div>
            <CardTitle>Payout Calculator</CardTitle>
            <CardDescription>Calculate and approve payouts for {coachName}</CardDescription>
          </div>
          <Select value={period} onValueChange={(val) => setPeriod(val || '')}>
            <SelectTrigger className="w-[200px]">
              <SelectValue placeholder="Select Period" />
            </SelectTrigger>
            <SelectContent>
              {months.map(m => (
                <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </CardHeader>
      <CardContent>
        {loading ? (
          <div className="flex items-center justify-center p-8">
            <Loader2 className="w-6 h-6 animate-spin" />
          </div>
        ) : displayData ? (
          <div className="space-y-6">
            <div className="flex items-center justify-between bg-muted p-4 rounded-lg">
              <div>
                <p className="text-sm text-muted-foreground">Status</p>
                <div className="flex items-center gap-2">
                  <Badge variant={
                    displayData.status === 'paid' ? 'default' : 
                    displayData.status === 'approved' ? 'secondary' : 'outline'
                  }>
                    {(displayData.status || 'draft').toUpperCase()}
                  </Badge>
                  {displayData.status === 'draft' && !record && (
                    <span className="text-xs text-muted-foreground italic">Unsaved Preview</span>
                  )}
                </div>
              </div>
              <div className="space-y-1 text-right">
                <p className="text-sm text-muted-foreground">Total Payout</p>
                <p className="text-3xl font-bold text-green-600 dark:text-green-400">
                  {(displayData.totalPayout ?? 0).toFixed(2)}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {/* PT Sessions */}
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-md flex items-center gap-2"><FileText className="w-4 h-4"/> PT Sessions</CardTitle>
                </CardHeader>
                <CardContent className="space-y-1.5 text-sm">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Payable Total:</span>
                    <span className="font-bold">{displayData.ptSessions ?? 0}</span>
                  </div>
                  {(displayData.ptAttendedSessions !== undefined ||
                    displayData.ptNoShowPayableSessions !== undefined ||
                    displayData.ptLateCancelPayableSessions !== undefined) && (
                    <>
                      <div className="flex justify-between text-xs text-muted-foreground pl-2">
                        <span>Attended / Completed:</span>
                        <span>{displayData.ptAttendedSessions ?? displayData.ptSessions ?? 0}</span>
                      </div>
                      <div className="flex justify-between text-xs text-muted-foreground pl-2">
                        <span>No-Show (Paid — Slot Blocked):</span>
                        <span>{displayData.ptNoShowPayableSessions ?? 0}</span>
                      </div>
                      <div className="flex justify-between text-xs text-muted-foreground pl-2">
                        <span>Late Cancel &lt;24h (Paid):</span>
                        <span>{displayData.ptLateCancelPayableSessions ?? 0}</span>
                      </div>
                      <div className="flex justify-between text-xs text-muted-foreground pl-2">
                        <span>Advance Cancel &ge;24h / Coach NS:</span>
                        <span>{(displayData.ptAdvanceCancelledSessions ?? 0)} / {(displayData.ptCoachNoShowSessions ?? 0)}</span>
                      </div>
                    </>
                  )}
                  <div className="flex justify-between pt-1 border-t">
                    <span className="text-muted-foreground">Coach PT Payout:</span>
                    <span className="font-semibold text-green-600">{(displayData.ptPayout ?? 0).toFixed(2)}</span>
                  </div>
                  {(displayData.ptUnscheduledExpiredSessions ?? 0) > 0 && (
                    <div className="mt-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2 text-xs space-y-1">
                      <div className="flex items-center justify-between font-semibold text-amber-700 dark:text-amber-300">
                        <span className="flex items-center gap-1"><AlertTriangle className="w-3.5 h-3.5" /> Unscheduled Expired:</span>
                        <span>{displayData.ptUnscheduledExpiredSessions} (0 EGP Coach)</span>
                      </div>
                      <div className="flex justify-between text-[11px] text-muted-foreground">
                        <span>100% Gym-Retained Value:</span>
                        <span className="font-semibold">{formatCurrencyAmount(displayData.ptGymRetainedValue ?? 0)}</span>
                      </div>
                      {unscheduledDetails.length > 0 && (
                        <div className="pt-1 border-t border-amber-500/20 space-y-0.5 text-[11px]">
                          {unscheduledDetails.map((d) => (
                            <div key={`${d.clientId}_${d.packageId}`} className="flex justify-between gap-2">
                              <span className="truncate">{d.clientName} ({d.sessionsRemaining} rem · exp {d.endDate})</span>
                              <span className="shrink-0 font-mono">{formatCurrencyAmount(d.gymRetainedValue)}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </CardContent>
              </Card>

              {/* Free Classes */}
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-md flex items-center gap-2"><Users className="w-4 h-4"/> Free Classes</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="flex justify-between mb-1">
                    <span className="text-muted-foreground">Taught:</span>
                    <span className="font-medium">{displayData.freeClasses ?? 0}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Payout:</span>
                    <span className="font-medium text-green-600">{(displayData.freeClassPayout ?? 0).toFixed(2)}</span>
                  </div>
                </CardContent>
              </Card>

              {/* Paid Classes */}
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-md flex items-center gap-2"><DollarSign className="w-4 h-4"/> Paid Classes</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="flex justify-between mb-1">
                    <span className="text-muted-foreground">Taught:</span>
                    <span className="font-medium">{displayData.paidClasses ?? 0}</span>
                  </div>
                  <div className="flex justify-between mb-1">
                    <span className="text-muted-foreground">Revenue:</span>
                    <span className="font-medium">{(displayData.paidClassRevenue ?? 0).toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Payout:</span>
                    <span className="font-medium text-green-600">{(displayData.paidClassPayout ?? 0).toFixed(2)}</span>
                  </div>
                </CardContent>
              </Card>
            </div>
          </div>
        ) : (
          <div className="text-center p-8 text-muted-foreground">No data found for this period.</div>
        )}
      </CardContent>
      
      <CardFooter className="flex justify-end gap-2 border-t pt-4">
        {onClose && <Button variant="outline" onClick={onClose}>Close</Button>}
        
        {!record && calculated && (
          <Button onClick={handleSaveDraft} disabled={loading}>Save Draft</Button>
        )}
        
        {record && record.status === 'draft' && (
          <Button onClick={handleApprove} disabled={loading} className="bg-amber-600 hover:bg-amber-700 text-white">
            <CheckCircle className="w-4 h-4 mr-2" /> Approve Payout
          </Button>
        )}
        
        {record && record.status === 'approved' && (
          <Button onClick={handleMarkPaid} disabled={loading} className="bg-green-600 hover:bg-green-700 text-white">
            <DollarSign className="w-4 h-4 mr-2" /> Mark as Paid
          </Button>
        )}
      </CardFooter>
    </Card>
  );
}
