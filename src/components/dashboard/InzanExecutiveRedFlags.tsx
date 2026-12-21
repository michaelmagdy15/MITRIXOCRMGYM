import React, { useEffect, useMemo, useState } from 'react';
import { collection, getDocs, limit, query } from 'firebase/firestore';
import { db } from '../../firebase';
import { useAppContext } from '../../context';
import { useSettings } from '../../contexts/SettingsContext';
import { computeInzanRedFlags, type InzanRedFlag } from '../../utils/inzanRedFlags';
import { isGeneralManagerOrCEO } from '../../utils/permissions';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { AlertTriangle, ArrowRight, CheckCircle2, Send, ShieldAlert } from 'lucide-react';
import { toast } from 'sonner';

interface InzanExecutiveRedFlagsProps {
  onNavigateTab: (tab: string) => void;
  lockers?: any[];
}

export function InzanExecutiveRedFlags({ onNavigateTab, lockers }: InzanExecutiveRedFlagsProps) {
  const { currentUser, users, tasks, addTask } = useAppContext();
  const { features } = useSettings();
  const isEnabled = features?.executiveRedFlags === true;
  const isExecOrGm = isGeneralManagerOrCEO(currentUser);

  const [fetchedLockers, setFetchedLockers] = useState<any[]>([]);
  const [approvalsList, setApprovalsList] = useState<any[]>([]);
  const [probationList, setProbationList] = useState<any[]>([]);

  // 1-Tap Delegate Modal
  const [delegateOpen, setDelegateOpen] = useState(false);
  const [delegateTitle, setDelegateTitle] = useState('');
  const [delegateDesc, setDelegateDesc] = useState('');
  const [delegateAssignee, setDelegateAssignee] = useState('');
  const [delegateDueDate, setDelegateDueDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [isUrgent, setIsUrgent] = useState(true);
  const [isImportant, setIsImportant] = useState(true);
  const [pinTop3, setPinTop3] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!isExecOrGm || !isEnabled) return;
    let cancelled = false;
    Promise.all([
      lockers ? Promise.resolve(null) : getDocs(query(collection(db, 'lockers'), limit(200))).catch(() => null),
      getDocs(query(collection(db, 'approvalRequests'), limit(100))).catch(() => null),
      getDocs(query(collection(db, 'inzan_probation_records'), limit(100))).catch(() => null),
    ]).then(([lSnap, aSnap, pSnap]) => {
      if (cancelled) return;
      if (lSnap) setFetchedLockers(lSnap.docs.map((d) => ({ id: d.id, ...(d.data() as any) })));
      if (aSnap) setApprovalsList(aSnap.docs.map((d) => ({ id: d.id, ...(d.data() as any) })));
      if (pSnap) setProbationList(pSnap.docs.map((d) => ({ id: d.id, ...(d.data() as any) })));
    });
    return () => {
      cancelled = true;
    };
  }, [isExecOrGm, isEnabled, lockers]);

  const redFlags = useMemo(
    () =>
      computeInzanRedFlags({
        lockers: lockers ?? fetchedLockers,
        approvals: approvalsList,
        probationRecords: probationList,
        tasks,
      }),
    [lockers, fetchedLockers, approvalsList, probationList, tasks]
  );

  const staffTargets = useMemo(
    () =>
      users
        .filter((u) => u.role !== 'client' && u.status !== 'nonworking')
        .sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''))),
    [users]
  );

  if (!isExecOrGm || !isEnabled) return null;

  const computedQuadrant: 'Q1' | 'Q2' | 'Q3' | 'Q4' =
    isUrgent && isImportant
      ? 'Q1'
      : !isUrgent && isImportant
        ? 'Q2'
        : isUrgent && !isImportant
          ? 'Q3'
          : 'Q4';

  const quadrantLabel =
    computedQuadrant === 'Q1'
      ? '[ Q1 · DO NOW ]'
      : computedQuadrant === 'Q2'
        ? '[ Q2 · SCHEDULE ]'
        : computedQuadrant === 'Q3'
          ? '[ Q3 · DELEGATE ]'
          : '[ Q4 · ELIMINATE ]';

  const openDelegateForFlag = (flag?: InzanRedFlag) => {
    if (flag) {
      setDelegateTitle(flag.title);
      setDelegateDesc(flag.detail);
      setIsUrgent(flag.severity === 'critical');
      setIsImportant(true);
      const roleMatch = staffTargets.find((u) =>
        String(u.jobTitle || u.name || '')
          .toLowerCase()
          .includes(flag.suggestedOwnerRole.toLowerCase())
      );
      setDelegateAssignee(roleMatch?.id || staffTargets[0]?.id || '');
    } else {
      setDelegateTitle('');
      setDelegateDesc('');
      setIsUrgent(false);
      setIsImportant(true);
      setDelegateAssignee(staffTargets[0]?.id || '');
    }
    setPinTop3(true);
    setDelegateOpen(true);
  };

  const handleConfirmDelegate = async () => {
    if (!delegateTitle.trim() || !delegateAssignee) {
      toast.error('Please enter a clear deliverable and choose an owner.');
      return;
    }
    setSubmitting(true);
    try {
      const targetUser = staffTargets.find((u) => u.id === delegateAssignee);
      const priority = computedQuadrant === 'Q1' ? 'High' : computedQuadrant === 'Q2' ? 'Medium' : 'Low';
      await addTask({
        title: delegateTitle.trim(),
        description: delegateDesc.trim() || undefined,
        dueDate: delegateDueDate,
        status: 'Pending',
        priority,
        assignedTo: delegateAssignee,
        department: targetUser?.department || 'Operations',
        quadrant: computedQuadrant,
        eisenhowerQuadrant:
          computedQuadrant === 'Q1'
            ? 'do_now'
            : computedQuadrant === 'Q2'
              ? 'schedule'
              : computedQuadrant === 'Q3'
                ? 'delegate'
                : 'eliminate',
        isUrgent,
        isImportant,
        isTop3Daily: pinTop3,
        delegatedBy: currentUser?.id,
        delegatedByName: currentUser?.name || 'Executive',
        delegationStatus: 'assigned',
      } as any);
      toast.success(`Delegated to ${targetUser?.name || 'Owner'} [${quadrantLabel}]`);
      setDelegateOpen(false);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to delegate task.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <Card className="border-border bg-card">
        <CardHeader className="pb-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <p className="inzan-eyebrow text-muted-foreground">[ EXECUTIVE OVERSIGHT · LIVE RED FLAGS ]</p>
              <CardTitle className="text-base font-bold flex items-center gap-2 mt-1">
                <ShieldAlert className="h-4 w-4 text-rose-500" />
                Red Flag Engine &amp; 1-Tap Delegation
                <Badge variant="outline" className="text-[10px] font-mono">
                  [{redFlags.length} ACTIVE]
                </Badge>
              </CardTitle>
              <CardDescription className="text-xs">
                Automated exception monitoring across Smart Lockers, Approval Bias, Stalled Queues, and Probation Tracking.
              </CardDescription>
            </div>
            <Button
              type="button"
              size="sm"
              className="h-9 gap-1.5 font-semibold shrink-0"
              onClick={() => openDelegateForFlag()}
            >
              <Send className="h-3.5 w-3.5" />+ Delegate Action
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {redFlags.length === 0 ? (
            <div className="rounded-lg border border-border bg-muted/20 p-3 flex items-center gap-2.5 text-xs text-muted-foreground">
              <CheckCircle2 className="h-4 w-4 text-emerald-500 shrink-0" />
              <span>Zero critical operational or governance red flags detected right now.</span>
            </div>
          ) : (
            <div className="space-y-2">
              {redFlags.slice(0, 6).map((flag) => (
                <div
                  key={flag.id}
                  className="rounded-lg border border-border bg-muted/15 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <Badge
                        variant="outline"
                        className={`text-[10px] uppercase tracking-wider ${
                          flag.severity === 'critical'
                            ? 'border-rose-500/40 text-rose-400 bg-rose-500/10'
                            : 'border-amber-500/40 text-amber-400 bg-amber-500/10'
                        }`}
                      >
                        <AlertTriangle className="h-2.5 w-2.5 mr-1" />
                        {flag.severity} · {flag.category}
                      </Badge>
                      <span className="font-bold text-xs sm:text-sm text-foreground">{flag.title}</span>
                    </div>
                    <p className="text-xs text-muted-foreground">{flag.detail}</p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-8 text-xs font-semibold"
                      onClick={() => onNavigateTab(flag.sourceTab)}
                    >
                      Inspect <ArrowRight className="h-3 w-3 ml-1" />
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      className="h-8 text-xs font-semibold gap-1"
                      onClick={() => openDelegateForFlag(flag)}
                    >
                      <Send className="h-3 w-3" /> Delegate
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog open={delegateOpen} onOpenChange={setDelegateOpen}>
        <DialogContent className="sm:max-w-md border-border bg-card">
          <DialogHeader>
            <DialogTitle className="flex items-center justify-between">
              <span>1-Tap Executive Delegation</span>
              <Badge variant="outline" className="text-[10px] font-mono">
                {quadrantLabel}
              </Badge>
            </DialogTitle>
            <DialogDescription className="text-xs">
              Assign ownership with automatic Eisenhower classification and feedback loop tracking.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-1">
            <div className="space-y-1">
              <Label className="text-xs font-semibold">Deliverable / Action Title *</Label>
              <Input
                value={delegateTitle}
                onChange={(e) => setDelegateTitle(e.target.value)}
                placeholder="e.g. Issue VIP Comp Membership or Fix Locker #24"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs font-semibold">Context / Instructions</Label>
              <Textarea
                rows={2}
                value={delegateDesc}
                onChange={(e) => setDelegateDesc(e.target.value)}
                placeholder="Expected outcome & verification criteria..."
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs font-semibold">Assign To *</Label>
                <Select value={delegateAssignee} onValueChange={setDelegateAssignee}>
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue placeholder="Choose owner..." />
                  </SelectTrigger>
                  <SelectContent>
                    {staffTargets.map((u) => (
                      <SelectItem key={u.id} value={u.id}>
                        {u.name} {u.jobTitle ? `· ${u.jobTitle}` : ''}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-semibold">Target Due Date</Label>
                <Input
                  type="date"
                  value={delegateDueDate}
                  onChange={(e) => setDelegateDueDate(e.target.value)}
                  className="h-9 text-xs"
                />
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2 pt-1">
              <div className="rounded-lg border border-border p-2.5 flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold">Urgent</span>
                <Switch checked={isUrgent} onCheckedChange={setIsUrgent} />
              </div>
              <div className="rounded-lg border border-border p-2.5 flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold">Important</span>
                <Switch checked={isImportant} onCheckedChange={setIsImportant} />
              </div>
              <div className="rounded-lg border border-border p-2.5 flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold">Top 3 Pin</span>
                <Switch checked={pinTop3} onCheckedChange={setPinTop3} />
              </div>
            </div>
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setDelegateOpen(false)}>Cancel</Button>
            <Button onClick={handleConfirmDelegate} disabled={submitting || !delegateTitle.trim() || !delegateAssignee}>
              {submitting ? 'Delegating...' : 'Send & Track'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
