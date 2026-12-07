import React, { useState, useMemo } from 'react';
import { useAppContext } from './context';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Calendar } from '@/components/ui/calendar';
import { Button } from '@/components/ui/button';
import { format, startOfMonth, endOfMonth, isWithinInterval } from 'date-fns';
import { safeFormatDate, safeIsSameDay, toValidDate, safeIsoDate } from './utils/dateUtils';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { PTPackageRecord, Branch } from './types';
import { resolveMemberPtPin, verifyMemberPtPin } from './utils/ptPinVerification';
import { toast } from 'sonner';
import { 
  MapPin, 
  Users as TrainerIcon, 
  Clock, 
  TrendingUp, 
  CheckCircle, 
  XCircle, 
  AlertCircle, 
  Calendar as CalendarIcon,
  ChevronRight,
  User,
  History,
  ShieldCheck,
  KeyRound
} from 'lucide-react';
import { isTenantInzan } from './utils/inzanOrg';

export default function PTPackages() {
  const { currentUser, users, clients, updateClient, ptPackageRecords, addPTPackageRecord, updatePTPackageRecord, coaches, branches, payments, packages, branding } = useAppContext();
  const isInzanTenant = isTenantInzan(branding?.companyName);
  const [selectedDate, setSelectedDate] = useState<Date | undefined>(new Date());
  const [isNewPackageOpen, setIsNewPackageOpen] = useState(false);
  const [newPackageClientId, setNewPackageClientId] = useState('');
  const [newPackageTrainerId, setNewPackageTrainerId] = useState('');
  const [newPackageBranch, setNewPackageBranch] = useState<Branch | ''>('');
  const [newPackageTime, setNewPackageTime] = useState('10:00');
  
  const [filterBranch, setFilterBranch] = useState<Branch | 'All'>('All');
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [historyClientId, setHistoryClientId] = useState('');

  // RedGITS v17.12 Parity: Trainer Commission Split (Sales % vs Executed Session %)
  const [salesCommissionPct, setSalesCommissionPct] = useState<number>(10);
  const [sessionExecutionPct, setSessionExecutionPct] = useState<number>(35);
  const [defaultSessionPrice, setDefaultSessionPrice] = useState<number>(350);

  // PT Session Member PIN verification toggle & modal state
  const [requireMemberPin, setRequireMemberPin] = useState<boolean>(() => {
    try {
      return localStorage.getItem('inzan_pt_require_pin') === 'true';
    } catch {
      return false;
    }
  });
  const [pendingPinRecord, setPendingPinRecord] = useState<PTPackageRecord | null>(null);
  const [ptPinInput, setPtPinInput] = useState('');
  const [ptPinError, setPtPinError] = useState('');

  const handleToggleRequirePin = (checked: boolean) => {
    setRequireMemberPin(checked);
    try {
      localStorage.setItem('inzan_pt_require_pin', checked ? 'true' : 'false');
    } catch {
      // ignore storage errors
    }
  };

  // Analytics
  const monthStats = useMemo(() => {
    const now = selectedDate || new Date();
    const start = startOfMonth(now);
    const end = endOfMonth(now);
    
    const monthPackages = ptPackageRecords.filter(s => {
      const d = toValidDate(s.date);
      if (!d) return false;
      return isWithinInterval(d, { start, end });
    });
    
    const attended = monthPackages.filter(s => s.status === 'Attended').length;
    const noShow = monthPackages.filter(s => s.status === 'No Show').length;
    const scheduled = monthPackages.filter(s => s.status === 'Scheduled').length;
    
    return {
      total: monthPackages.length,
      attended,
      noShow,
      scheduled,
      rate: monthPackages.length > 0 ? Math.round((attended / (attended + noShow || 1)) * 100) : 0
    };
  }, [ptPackageRecords, selectedDate]);

  // RedGITS Trainer Commission & PT Session Deduction Ledger (MTD for selectedDate month)
  const trainerCommissionRows = useMemo(() => {
    const baseDate = selectedDate || new Date();
    const start = startOfMonth(baseDate);
    const end = endOfMonth(baseDate);

    const mtdPayments = (payments || []).filter((p) => {
      if (p.status === 'refunded') return false;
      const d = toValidDate(p.date);
      if (!d || !isWithinInterval(d, { start, end })) return false;
      if (filterBranch !== 'All' && p.branch !== filterBranch) return false;
      return Boolean(p.coachName || p.package_category_type === 'PT');
    });

    const mtdRecords = ptPackageRecords.filter((r) => {
      const d = toValidDate(r.date);
      if (!d || !isWithinInterval(d, { start, end })) return false;
      if (filterBranch !== 'All' && r.branch !== filterBranch) return false;
      return r.status === 'Attended' || r.status === 'No Show';
    });

    const trainerMap = new Map<
      string,
      {
        trainerName: string;
        packagesSoldCount: number;
        packagesSoldRevenue: number;
        attendedSessions: number;
        noShowSessions: number;
        executedSessionValue: number;
      }
    >();

    const ensureTrainer = (name: string) => {
      const key = name.trim();
      if (!trainerMap.has(key)) {
        trainerMap.set(key, {
          trainerName: key,
          packagesSoldCount: 0,
          packagesSoldRevenue: 0,
          attendedSessions: 0,
          noShowSessions: 0,
          executedSessionValue: 0,
        });
      }
      return trainerMap.get(key)!;
    };

    coaches.filter((c) => c.active).forEach((c) => ensureTrainer(c.name));

    for (const p of mtdPayments) {
      const cName = p.coachName || 'Unassigned Trainer';
      const row = ensureTrainer(cName);
      row.packagesSoldCount += 1;
      row.packagesSoldRevenue += Number(p.amount_paid ?? p.amount) || 0;
    }

    for (const r of mtdRecords) {
      const trainerUser = users.find((u) => u.id === r.trainerId);
      const cName = trainerUser?.name || 'Unassigned Trainer';
      const row = ensureTrainer(cName);
      if (r.status === 'Attended') row.attendedSessions += 1;
      if (r.status === 'No Show') row.noShowSessions += 1;

      const client = clients.find((c) => c.id === r.clientId);
      const matchedPkg = packages.find((pkg) => pkg.name === client?.packageType);
      const unitSessionValue =
        matchedPkg && matchedPkg.sessions > 0
          ? Math.round(matchedPkg.price / matchedPkg.sessions)
          : defaultSessionPrice;
      row.executedSessionValue += unitSessionValue;
    }

    return Array.from(trainerMap.values())
      .map((row) => {
        const salesCommission = Math.round((row.packagesSoldRevenue * salesCommissionPct) / 100);
        const executionCommission = Math.round((row.executedSessionValue * sessionExecutionPct) / 100);
        return {
          ...row,
          salesCommission,
          executionCommission,
          totalCommission: salesCommission + executionCommission,
        };
      })
      .filter((r) => r.packagesSoldCount > 0 || r.attendedSessions > 0 || r.noShowSessions > 0)
      .sort((a, b) => b.totalCommission - a.totalCommission);
  }, [selectedDate, payments, ptPackageRecords, filterBranch, coaches, users, clients, packages, salesCommissionPct, sessionExecutionPct, defaultSessionPrice]);

  const handleAddPackageUsage = () => {
    if (newPackageClientId && selectedDate) {
      const [hours, minutes] = newPackageTime.split(':');
      const baseDate = toValidDate(selectedDate) || new Date();
      const packageDate = new Date(baseDate);
      packageDate.setHours(parseInt(hours || '0'), parseInt(minutes || '0'));

      addPTPackageRecord({
        clientId: newPackageClientId,
        trainerId: newPackageTrainerId || undefined,
        branch: newPackageBranch || undefined,
        date: safeIsoDate(packageDate, true),
        status: 'Scheduled',
      });
      setIsNewPackageOpen(false);
      setNewPackageClientId('');
      setNewPackageTrainerId('');
      setNewPackageBranch('');
    }
  };

  const applyStatusUpdate = (
    record: PTPackageRecord,
    status: PTPackageRecord['status'],
    extraUpdates?: Partial<PTPackageRecord>
  ) => {
    updatePTPackageRecord(record.id, { status, ...(extraUpdates || {}) });
    
    if (status === 'Attended' || status === 'No Show') {
      const client = clients.find(c => c.id === record.clientId);
      if (client) {
        let currentSessions = client.sessionsRemaining;
        if (currentSessions === 'no attend') {
          const match = client.packageType?.match(/(\d+)\s*S/i) || client.packageType?.match(/(\d+)\s*Session/i);
          currentSessions = match && match[1] ? parseInt(match[1], 10) : 0;
        }
        const updates: Record<string, any> = {};
        if (typeof currentSessions === 'number') {
          updates.sessionsRemaining = Math.max(0, currentSessions - 1);
        }
        if (typeof client.ptSessionsRemaining === 'number') {
          updates.ptSessionsRemaining = Math.max(0, client.ptSessionsRemaining - 1);
        }
        if (Object.keys(updates).length > 0) {
          updateClient(client.id, updates);
        }
      }
    }
  };

  const handleUpdateStatus = (record: PTPackageRecord, status: PTPackageRecord['status']) => {
    if (status === 'Attended' && requireMemberPin) {
      const client = clients.find((c) => c.id === record.clientId);
      const pinInfo = resolveMemberPtPin(client);
      if (pinInfo.source !== 'none') {
        setPendingPinRecord(record);
        setPtPinInput('');
        setPtPinError('');
        return;
      }
    }
    applyStatusUpdate(record, status);
  };

  const handleConfirmPinAttendance = (adminOverride = false) => {
    if (!pendingPinRecord) return;
    const client = clients.find((c) => c.id === pendingPinRecord.clientId);
    if (!adminOverride) {
      const res = verifyMemberPtPin(client, ptPinInput);
      if (!res.valid) {
        setPtPinError('Incorrect PIN. Ask the member for their 4-digit check-in PIN (or last 4 digits of phone).');
        return;
      }
    }
    applyStatusUpdate(pendingPinRecord, 'Attended', {
      pinVerified: !adminOverride,
      pinVerifiedAt: new Date().toISOString(),
    });
    toast.success(
      adminOverride
        ? `Session attended (Admin override) for ${client?.name || 'member'}.`
        : `PIN verified & session attended for ${client?.name || 'member'}.`
    );
    setPendingPinRecord(null);
    setPtPinInput('');
    setPtPinError('');
  };

  const packagesForSelectedDate = ptPackageRecords
    .filter(record => {
      const matchesDate = selectedDate && safeIsSameDay(record.date, selectedDate);
      const matchesBranch = filterBranch === 'All' || record.branch === filterBranch;
      return matchesDate && matchesBranch;
    })
    .sort((a, b) => (toValidDate(a.date)?.getTime() || 0) - (toValidDate(b.date)?.getTime() || 0));

  const historyPackages = ptPackageRecords
    .filter(s => s.clientId === historyClientId)
    .sort((a, b) => (toValidDate(b.date)?.getTime() || 0) - (toValidDate(a.date)?.getTime() || 0));

  const getStatusBadge = (status: PTPackageRecord['status']) => {
    switch (status) {
      case 'Attended': return <Badge className="bg-emerald-500/10 text-emerald-600 border-emerald-200">Attended</Badge>;
      case 'No Show': return <Badge className="bg-destructive/10 text-destructive border-destructive/20">No Show</Badge>;
      case 'Cancelled': return <Badge variant="outline" className="text-muted-foreground">Cancelled</Badge>;
      case 'Scheduled': return <Badge className="bg-blue-500/10 text-blue-600 border-blue-200">Scheduled</Badge>;
      default: return <Badge variant="secondary">{status}</Badge>;
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h2 className="text-2xl font-bold tracking-tight">PT Packages</h2>
          <p className="text-muted-foreground">Manage 1-on-1 member training and package records.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 px-3 py-1.5 rounded-lg border bg-card text-xs font-medium cursor-pointer select-none">
            <Checkbox
              checked={requireMemberPin}
              onCheckedChange={(v) => handleToggleRequirePin(Boolean(v))}
            />
            <KeyRound className="h-3.5 w-3.5 text-primary" />
            <span>Require Member PIN</span>
          </label>
          <Button variant="outline" size="sm" onClick={() => setIsHistoryOpen(true)}>
            <History className="mr-2 h-4 w-4" /> Client History
          </Button>
          <Button size="sm" onClick={() => setIsNewPackageOpen(true)}>
            <CalendarIcon className="mr-2 h-4 w-4" /> Log PT Usage
          </Button>
        </div>
      </div>

      {/* Analytics Summary */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <Card className="bg-primary/5 border-none">
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider">Packages Logged (MTD)</p>
                <p className="text-2xl font-bold">{monthStats.total}</p>
              </div>
              <CalendarIcon className="h-8 w-8 text-primary opacity-20" />
            </div>
          </CardContent>
        </Card>
        <Card className="bg-emerald-50 border-none">
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs font-medium text-emerald-600 uppercase tracking-wider">Attended</p>
                <p className="text-2xl font-bold text-emerald-700">{monthStats.attended}</p>
              </div>
              <CheckCircle className="h-8 w-8 text-emerald-600 opacity-20" />
            </div>
          </CardContent>
        </Card>
        <Card className="bg-amber-50 border-none">
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs font-medium text-amber-600 uppercase tracking-wider">Attendance Rate</p>
                <p className="text-2xl font-bold text-amber-700">{monthStats.rate}%</p>
              </div>
              <TrendingUp className="h-8 w-8 text-amber-600 opacity-20" />
            </div>
          </CardContent>
        </Card>
        <Card className="bg-destructive/5 border-none">
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs font-medium text-destructive uppercase tracking-wider">No Shows</p>
                <p className="text-2xl font-bold text-destructive">{monthStats.noShow}</p>
              </div>
              <AlertCircle className="h-8 w-8 text-destructive opacity-20" />
            </div>
          </CardContent>
        </Card>
      </div>

      {/* RedGITS v17.12 Parity: Trainer Commission & PT Session Deduction Split */}
      {isInzanTenant && (
        <Card className="border-primary/20 bg-primary/5">
          <CardHeader className="pb-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <CardTitle className="text-base font-bold flex items-center gap-2">
                <TrendingUp className="h-4 w-4 text-primary" />
                Trainer Commission & PT Session Deduction Split (RedGITS Parity)
              </CardTitle>
              <CardDescription className="text-xs">
                Separates PT Sales Commission (% on sold package revenue) from Per-Session Execution Commission (% earned as each session is attended)
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1.5 bg-background border rounded-lg px-2.5 py-1">
                <Label className="text-[10px] font-bold uppercase text-muted-foreground">Sales %</Label>
                <Input
                  type="number"
                  value={salesCommissionPct}
                  onChange={(e) => setSalesCommissionPct(Math.max(0, Number(e.target.value) || 0))}
                  className="h-6 w-14 text-xs font-mono font-bold px-1.5"
                />
              </div>
              <div className="flex items-center gap-1.5 bg-background border rounded-lg px-2.5 py-1">
                <Label className="text-[10px] font-bold uppercase text-muted-foreground">Session Exec %</Label>
                <Input
                  type="number"
                  value={sessionExecutionPct}
                  onChange={(e) => setSessionExecutionPct(Math.max(0, Number(e.target.value) || 0))}
                  className="h-6 w-14 text-xs font-mono font-bold px-1.5"
                />
              </div>
              <div className="flex items-center gap-1.5 bg-background border rounded-lg px-2.5 py-1">
                <Label className="text-[10px] font-bold uppercase text-muted-foreground">Default Session LE</Label>
                <Input
                  type="number"
                  value={defaultSessionPrice}
                  onChange={(e) => setDefaultSessionPrice(Math.max(0, Number(e.target.value) || 0))}
                  className="h-6 w-16 text-xs font-mono font-bold px-1.5"
                />
              </div>
            </div>
          </CardHeader>
          <CardContent>
            {trainerCommissionRows.length === 0 ? (
              <p className="text-xs text-muted-foreground italic">
                No PT sales or attended PT sessions recorded for {selectedDate ? format(selectedDate, 'MMMM yyyy') : 'this month'}.
              </p>
            ) : (
              <div className="overflow-x-auto rounded-xl border bg-background">
                <Table>
                  <TableHeader>
                    <TableRow className="bg-muted/40">
                      <TableHead className="text-xs">Trainer</TableHead>
                      <TableHead className="text-xs text-right">PT Sold (LE)</TableHead>
                      <TableHead className="text-xs text-right">Sales Comm ({salesCommissionPct}%)</TableHead>
                      <TableHead className="text-xs text-center">Attended / Deducted</TableHead>
                      <TableHead className="text-xs text-right">Exec Value (LE)</TableHead>
                      <TableHead className="text-xs text-right">Exec Comm ({sessionExecutionPct}%)</TableHead>
                      <TableHead className="text-xs text-right font-bold">Total Payout</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {trainerCommissionRows.map((row) => (
                      <TableRow key={row.trainerName}>
                        <TableCell className="font-bold text-xs">{row.trainerName}</TableCell>
                        <TableCell className="text-xs text-right font-mono">
                          {row.packagesSoldRevenue.toLocaleString()} LE ({row.packagesSoldCount})
                        </TableCell>
                        <TableCell className="text-xs text-right font-mono text-blue-600 font-semibold">
                          {row.salesCommission.toLocaleString()} LE
                        </TableCell>
                        <TableCell className="text-xs text-center">
                          <Badge variant="secondary" className="text-[10px] font-mono">
                            {row.attendedSessions} att / {row.noShowSessions} no-show
                          </Badge>
                        </TableCell>
                        <TableCell className="text-xs text-right font-mono">
                          {row.executedSessionValue.toLocaleString()} LE
                        </TableCell>
                        <TableCell className="text-xs text-right font-mono text-emerald-600 font-semibold">
                          {row.executionCommission.toLocaleString()} LE
                        </TableCell>
                        <TableCell className="text-xs text-right font-mono font-extrabold text-primary">
                          {row.totalCommission.toLocaleString()} LE
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      <div className="grid lg:grid-cols-[350px_1fr] gap-6">
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="text-sm font-bold">Select Date</CardTitle>
            </CardHeader>
            <CardContent>
              <Calendar
                mode="single"
                selected={selectedDate}
                onSelect={setSelectedDate}
                className="rounded-md border mx-auto"
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-sm font-bold flex items-center gap-2">
                <MapPin className="h-4 w-4" /> Branch Filter
              </CardTitle>
            </CardHeader>
            <CardContent>
              <Select value={filterBranch} onValueChange={(v) => v && setFilterBranch(v as any)}>
                <SelectTrigger>
                  <SelectValue placeholder="All Branches" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="All">All Branches</SelectItem>
                  {branches.map(b => (
                    <SelectItem key={b} value={b}>{b}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </CardContent>
          </Card>
        </div>

        <Card className="flex flex-col">
          <CardHeader className="border-b bg-muted/30">
            <div className="flex justify-between items-center">
              <div>
                <CardTitle>Daily Schedule</CardTitle>
                <CardDescription>{selectedDate ? format(selectedDate, 'EEEE, MMMM do, yyyy') : 'No date selected'}</CardDescription>
              </div>
              <Badge variant="outline" className="bg-background">{packagesForSelectedDate.length} Records</Badge>
            </div>
          </CardHeader>
          <CardContent className="p-0 flex-1">
            {packagesForSelectedDate.length === 0 ? (
              <div className="flex flex-col items-center justify-center h-[400px] text-muted-foreground opacity-50">
                <Clock className="h-12 w-12 mb-2" />
                <p>No package usage records for this date and branch.</p>
              </div>
            ) : (
              <div className="divide-y">
                {packagesForSelectedDate.map(record => {
                  const client = clients.find(c => c.id === record.clientId);
                  const trainer = users.find(u => u.id === record.trainerId);
                  return (
                    <div key={record.id} className="p-6 hover:bg-muted/20 transition-colors group">
                      <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
                        <div className="flex items-start gap-4">
                          <div className="bg-primary/10 p-3 rounded-xl flex flex-col items-center justify-center min-w-[70px]">
                            <span className="text-sm font-bold text-primary">{safeFormatDate(record.date, 'h:mm')}</span>
                            <span className="text-[10px] font-bold text-primary/70 uppercase">{safeFormatDate(record.date, 'a')}</span>
                          </div>
                          <div className="space-y-1">
                            <h4 className="font-bold text-lg">{client?.name || 'Unknown Client'}</h4>
                            <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
                              <span className="flex items-center gap-1"><TrainerIcon className="h-3 w-3" /> {trainer?.name || 'Unassigned'}</span>
                              <span className="flex items-center gap-1"><MapPin className="h-3 w-3" /> {record.branch || 'N/A'}</span>
                              <span>{getStatusBadge(record.status)}</span>
                              {record.pinVerified && (
                                <Badge variant="outline" className="text-[10px] bg-emerald-500/10 text-emerald-600 border-emerald-500/30 flex items-center gap-1">
                                  <ShieldCheck className="h-3 w-3" /> PIN Verified
                                </Badge>
                              )}
                            </div>
                          </div>
                        </div>
                        
                        {record.status === 'Scheduled' && (
                          <div className="flex gap-2">
                            <Button size="sm" className="bg-emerald-600 hover:bg-emerald-700 font-bold" onClick={() => handleUpdateStatus(record, 'Attended')}>
                              <CheckCircle className="mr-2 h-4 w-4" /> Attended
                            </Button>
                            <Button size="sm" variant="outline" className="text-destructive hover:bg-destructive/5 font-bold" onClick={() => handleUpdateStatus(record, 'No Show')}>
                              <XCircle className="mr-2 h-4 w-4" /> No Show
                            </Button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Schedule Dialog */}
      <Dialog open={isNewPackageOpen} onOpenChange={setIsNewPackageOpen}>
        <DialogContent className="w-[95vw] sm:max-w-xl md:max-w-2xl max-h-[90vh] overflow-y-auto rounded-3xl p-6 md:p-8">
          <DialogHeader>
            <DialogTitle>Log Package Usage</DialogTitle>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Date</Label>
                <div className="p-2 border rounded-md bg-muted/50 text-sm font-medium">
                  {selectedDate ? format(selectedDate, 'PPP') : 'Select date first'}
                </div>
              </div>
              <div className="space-y-2">
                <Label>Time</Label>
                <Input type="time" value={newPackageTime} onChange={(e) => setNewPackageTime(e.target.value)} />
              </div>
            </div>

            <div className="space-y-2">
              <Label>Client</Label>
              <Select value={newPackageClientId} onValueChange={v => v && setNewPackageClientId(v)}>
                <SelectTrigger>
                  <SelectValue placeholder="Select client" />
                </SelectTrigger>
                <SelectContent>
                  {clients.filter(c => c.status === 'Active').map(client => (
                    <SelectItem key={client.id} value={client.id}>
                      {client.name} ({client.sessionsRemaining} left)
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label>Trainer (Optional)</Label>
              <Select value={newPackageTrainerId} onValueChange={v => v && setNewPackageTrainerId(v)}>
                <SelectTrigger>
                  <SelectValue placeholder="Select trainer" />
                </SelectTrigger>
                <SelectContent>
                   {users.filter(u => (u.role === 'coach' || coaches.some(c => c.active && c.userId === u.id)) && u.status !== 'nonworking').map(user => (
                    <SelectItem key={user.id} value={user.id}>{user.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label>Branch</Label>
              <Select value={newPackageBranch} onValueChange={(v) => v && setNewPackageBranch(v as any)}>
                <SelectTrigger>
                  <SelectValue placeholder="Select branch" />
                </SelectTrigger>
                <SelectContent>
                  {branches.map(b => (
                    <SelectItem key={b} value={b}>{b}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <Button className="w-full mt-2" onClick={handleAddPackageUsage} disabled={!newPackageClientId || !selectedDate || !newPackageBranch}>
              Confirm Usage
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={isHistoryOpen} onOpenChange={setIsHistoryOpen}>
        <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Member Package History</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label>Select Member</Label>
              <Select value={historyClientId} onValueChange={v => v && setHistoryClientId(v)}>
                <SelectTrigger>
                  <SelectValue placeholder="Select member" />
                </SelectTrigger>
                <SelectContent>
                  {clients.map(client => (
                    <SelectItem key={client.id} value={client.id}>{client.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            
            {historyClientId && (
              <div className="border rounded-xl overflow-hidden shadow-sm">
                <Table>
                  <TableHeader>
                    <TableRow className="bg-muted/50">
                      <TableHead>Date & Time</TableHead>
                      <TableHead>Trainer</TableHead>
                      <TableHead>Branch</TableHead>
                      <TableHead>Status</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {historyPackages.length > 0 ? (
                      historyPackages.map(record => (
                        <TableRow key={record.id}>
                          <TableCell className="font-medium">
                            {safeFormatDate(record.date, 'MMM d, yyyy @ h:mm a')}
                          </TableCell>
                          <TableCell className="text-sm">
                            {users.find(u => u.id === record.trainerId)?.name || '-'}
                          </TableCell>
                          <TableCell className="text-xs font-bold opacity-70">
                            {record.branch}
                          </TableCell>
                          <TableCell>
                            {getStatusBadge(record.status)}
                          </TableCell>
                        </TableRow>
                      ))
                    ) : (
                      <TableRow>
                        <TableCell colSpan={4} className="text-center py-12 text-muted-foreground italic">
                          No package history found for this member.
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* PT Session Member PIN Verification Dialog */}
      <Dialog
        open={Boolean(pendingPinRecord)}
        onOpenChange={(open) => {
          if (!open) {
            setPendingPinRecord(null);
            setPtPinInput('');
            setPtPinError('');
          }
        }}
      >
        <DialogContent className="sm:max-w-md rounded-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <KeyRound className="h-5 w-5 text-primary" />
              Verify Member PIN for PT Session
            </DialogTitle>
          </DialogHeader>
          {(() => {
            const targetClient = pendingPinRecord ? clients.find((c) => c.id === pendingPinRecord.clientId) : null;
            const resolvedPin = resolveMemberPtPin(targetClient);
            const hintLabel =
              resolvedPin.source === 'custom_pin'
                ? 'Member custom check-in PIN'
                : resolvedPin.source === 'phone_last4'
                ? 'Last 4 digits of member phone number'
                : 'Last 4 digits of member ID';
            const canOverride = ['super_admin', 'crm_admin', 'manager', 'admin'].includes(currentUser?.role || '');
            return (
              <div className="space-y-4 py-2">
                <div className="rounded-xl bg-muted/50 p-3 text-xs space-y-1">
                  <div className="font-semibold text-foreground">
                    Member: {targetClient?.name || 'Unknown'} {targetClient?.memberId ? `(#${targetClient.memberId})` : ''}
                  </div>
                  <div className="text-muted-foreground">Accepted verification: {hintLabel}</div>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="pt-member-pin-input">Enter 4–6 Digit PIN</Label>
                  <Input
                    id="pt-member-pin-input"
                    type="password"
                    inputMode="numeric"
                    autoFocus
                    placeholder="••••"
                    maxLength={6}
                    value={ptPinInput}
                    onChange={(e) => {
                      setPtPinInput(e.target.value);
                      if (ptPinError) setPtPinError('');
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleConfirmPinAttendance(false);
                      }
                    }}
                    className="text-center text-xl tracking-[0.5em] font-mono h-12"
                  />
                  {ptPinError && <p className="text-xs font-medium text-destructive">{ptPinError}</p>}
                </div>
                <DialogFooter className="flex flex-col sm:flex-row gap-2 sm:justify-between">
                  {canOverride && (
                    <Button type="button" variant="outline" size="sm" onClick={() => handleConfirmPinAttendance(true)}>
                      Manager Override
                    </Button>
                  )}
                  <Button type="button" className="bg-emerald-600 hover:bg-emerald-700 font-bold" onClick={() => handleConfirmPinAttendance(false)}>
                    <CheckCircle className="mr-1.5 h-4 w-4" /> Verify &amp; Deduct Session
                  </Button>
                </DialogFooter>
              </div>
            );
          })()}
        </DialogContent>
      </Dialog>
    </div>
  );
}

