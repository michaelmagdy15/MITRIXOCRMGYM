import React, { useEffect, useMemo, useState } from 'react';
import { addDoc, collection, doc, getDoc, getDocs, limit, orderBy, query, setDoc, updateDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { useAppContext } from '../context';
import type {
  ApprovalChainTemplate,
  ApprovalRequest,
  ApprovalRequestType,
  ApprovalStage,
} from '../types/approval';
import { getScopedManagementHubCapabilities } from '../utils/inzanOrg';
import {
  createPinFallbackSignature,
  isPlatformBiometricAvailable,
  verifyBiometricApproval,
} from '../utils/biometricApproval';
import { executeApprovalSideEffects } from '../services/approvalService';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
  AlertTriangle,
  CheckCircle2,
  Fingerprint,
  Lock,
  Monitor,
  Plus,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';

const DEFAULT_APPROVAL_TEMPLATES: ApprovalChainTemplate[] = [
  {
    type: 'refund',
    label: 'Membership / Package Refund',
    description: 'Sequential verification of retention effort, 72-hour policy, and deductions.',
    requireExecutiveFinal: true,
    stages: [
      { order: 1, roleLabel: 'Department Manager', department: 'Sales', verificationPrompt: 'Verify retention attempt was logged with member.', enabled: true },
      { order: 2, roleLabel: 'Finance Manager', department: 'Finance', verificationPrompt: 'Verify 72-hour refund window policy & session deductions.', enabled: true },
      { order: 3, roleLabel: 'General Manager', department: 'Executive', verificationPrompt: 'Operational sign-off.', enabled: true },
      { order: 4, roleLabel: 'Executive', department: 'Executive', verificationPrompt: 'Final owner approval.', enabled: true },
    ],
  },
  {
    type: 'discount',
    label: 'Special Membership Discount',
    description: 'Non-standard discount requests outside published tier pricing.',
    requireExecutiveFinal: true,
    stages: [
      { order: 1, roleLabel: 'Sales Manager', department: 'Sales', verificationPrompt: 'Confirm corporate or strategic rationale.', enabled: true },
      { order: 2, roleLabel: 'Finance Manager', department: 'Finance', verificationPrompt: 'Verify net margin compliance.', enabled: true },
      { order: 3, roleLabel: 'General Manager', department: 'Executive', verificationPrompt: 'GM sign-off.', enabled: true },
      { order: 4, roleLabel: 'Executive', department: 'Executive', verificationPrompt: 'Executive clearance.', enabled: true },
    ],
  },
  {
    type: 'complimentary_membership',
    label: 'Complimentary / VIP Membership',
    description: 'Zero-fee or VIP goodwill memberships.',
    requireExecutiveFinal: true,
    stages: [
      { order: 1, roleLabel: 'General Manager', department: 'Executive', verificationPrompt: 'Confirm VIP justification and duration cap.', enabled: true },
      { order: 2, roleLabel: 'Executive', department: 'Executive', verificationPrompt: 'Final owner biometric authorization.', enabled: true },
    ],
  },
  {
    type: 'staff_leave',
    label: 'Staff Leave / Vacation',
    description: 'Checks shift coverage alongside HR / Accounting bias audit.',
    requireExecutiveFinal: false,
    stages: [
      { order: 1, roleLabel: 'Direct Manager', department: 'Operations', verificationPrompt: 'Verify floor coverage, shift load, and overtime balance.', enabled: true },
      { order: 2, roleLabel: 'Accounting / HR', department: 'Finance', verificationPrompt: 'Cross-department audit & check for potential manager favoritism.', enabled: true },
      { order: 3, roleLabel: 'General Manager', department: 'Executive', verificationPrompt: 'Final GM leave sign-off.', enabled: true },
    ],
  },
  {
    type: 'medical_request',
    label: 'Medical Freeze / Exception Request',
    description: 'Medical documentation verification for membership holds or exceptions.',
    requireExecutiveFinal: false,
    stages: [
      { order: 1, roleLabel: 'Direct Manager', department: 'Experience', verificationPrompt: 'Inspect medical report / clinic note.', enabled: true },
      { order: 2, roleLabel: 'General Manager', department: 'Executive', verificationPrompt: 'Approve freeze/extension exception.', enabled: true },
    ],
  },
];

export interface InzanMultiStageApprovalsProps {
  compactMorningView?: boolean;
  onOpenFullQueue?: () => void;
}

export default function InzanMultiStageApprovals({
  compactMorningView = false,
  onOpenFullQueue,
}: InzanMultiStageApprovalsProps = {}) {
  const { currentUser } = useAppContext();
  const caps = useMemo(() => getScopedManagementHubCapabilities(currentUser as any), [currentUser]);

  const [viewTab, setViewTab] = useState<'queue' | 'matrix'>('queue');
  const [templates, setTemplates] = useState<ApprovalChainTemplate[]>(DEFAULT_APPROVAL_TEMPLATES);
  const [requests, setRequests] = useState<ApprovalRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [biometricSupported, setBiometricSupported] = useState(false);
  const [deductionMap, setDeductionMap] = useState<Record<string, string>>({});

  // New Approval Request Modal
  const [newOpen, setNewOpen] = useState(false);
  const [newType, setNewType] = useState<ApprovalRequestType>('refund');
  const [newReason, setNewReason] = useState('');
  const [newAmount, setNewAmount] = useState('');
  const [newSubject, setNewSubject] = useState('');

  // Signing / Bias / Fallback PIN Dialog
  const [signingReq, setSigningReq] = useState<ApprovalRequest | null>(null);
  const [stageNote, setStageNote] = useState('');
  const [flagBias, setFlagBias] = useState(false);
  const [biasNote, setBiasNote] = useState('');
  const [pinFallbackOpen, setPinFallbackOpen] = useState(false);
  const [typedName, setTypedName] = useState(currentUser?.name || '');
  const [pinCode, setPinCode] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    isPlatformBiometricAvailable().then(setBiometricSupported).catch(() => {});
  }, []);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      getDoc(doc(db, 'settings', 'inzan_approval_matrix')).catch(() => null),
      getDocs(query(collection(db, 'approvalRequests'), orderBy('createdAt', 'desc'), limit(80))).catch(() =>
        getDocs(query(collection(db, 'approvalRequests'), limit(80))).catch(() => null)
      ),
    ])
      .then(([mSnap, rSnap]) => {
        if (cancelled) return;
        if (mSnap?.exists() && Array.isArray((mSnap.data() as any)?.templates)) {
          setTemplates((mSnap.data() as any).templates);
        }
        if (rSnap) {
          setRequests(rSnap.docs.map((d) => ({ id: d.id, ...(d.data() as any) } as ApprovalRequest)));
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const buildStagesFromTemplate = (type: ApprovalRequestType): ApprovalStage[] => {
    const tpl = templates.find((t) => t.type === type) || DEFAULT_APPROVAL_TEMPLATES[0]!;
    const active = tpl.stages.filter((s) => s.enabled && (tpl.requireExecutiveFinal || s.roleLabel !== 'Executive'));
    return active.map((s, idx) => ({
      order: idx + 1,
      roleLabel: s.roleLabel,
      department: s.department,
      verificationPrompt: s.verificationPrompt,
      status: 'pending',
    }));
  };

  const handleSubmitNewRequest = async () => {
    if (!newSubject.trim() || !newReason.trim()) {
      toast.error('Please enter a subject and justification.');
      return;
    }
    const stages = buildStagesFromTemplate(newType);
    const payload: Omit<ApprovalRequest, 'id'> = {
      type: newType,
      status: 'pending',
      requesterId: currentUser?.id || 'staff',
      requesterName: currentUser?.name || currentUser?.email || 'Team',
      requesterRole: currentUser?.jobTitle || currentUser?.role || 'rep',
      targetEntityId: newSubject.trim(),
      targetEntityType: newType === 'staff_leave' ? 'user' : 'client',
      details: {
        subject: newSubject.trim(),
        amount: newAmount.trim() || undefined,
      },
      reason: newReason.trim(),
      approverRole: stages[0]?.roleLabel || 'manager',
      stages,
      currentStageIndex: 0,
      branch: currentUser?.branch || 'Main Club',
      createdAt: new Date().toISOString(),
    };
    try {
      const ref = await addDoc(collection(db, 'approvalRequests'), payload);
      setRequests((prev) => [{ id: ref.id, ...payload }, ...prev]);
      setNewOpen(false);
      setNewReason('');
      setNewAmount('');
      setNewSubject('');
      toast.success(`Submitted multi-stage ${newType.replace(/_/g, ' ')} request [${stages.length} stages].`);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to submit approval request.');
    }
  };

  const commitStageSignOff = async (
    req: ApprovalRequest,
    decision: 'approved' | 'rejected',
    authMethod: 'webauthn_biometric' | 'pin_signature',
    signatureHash: string,
    signedAt: string
  ) => {
    const stages: ApprovalStage[] =
      Array.isArray(req.stages) && req.stages.length > 0
        ? [...req.stages]
        : buildStagesFromTemplate(req.type);
    const idx = Math.min(req.currentStageIndex || 0, stages.length - 1);
    const updatedStage: ApprovalStage = {
      ...stages[idx]!,
      status: decision,
      signedById: currentUser?.id,
      signedByName: currentUser?.name || currentUser?.email || 'Approver',
      signedAt,
      authMethod,
      signatureHash,
      note: stageNote.trim() || undefined,
      biasFlagged: flagBias || undefined,
      biasNote: flagBias ? biasNote.trim() || 'Potential manager favoritism flagged during HR/Accounting audit.' : undefined,
    };
    stages[idx] = updatedStage;

    const isLastStage = idx >= stages.length - 1;
    const nextStatus = decision === 'rejected' ? 'rejected' : isLastStage ? 'approved' : 'pending';
    const nextIdx = decision === 'rejected' || isLastStage ? idx : idx + 1;

    const rawDeduction = Number(deductionMap[req.id] || 0);
    const origAmt = Number((req.details as any)?.originalAmount ?? (req.details as any)?.amount ?? 0);
    const hasFinanceDeduction =
      req.type === 'refund' &&
      rawDeduction > 0 &&
      origAmt > 0 &&
      stages[idx]?.roleLabel?.toLowerCase().includes('finance');
    const netRefundAfterDeduction = hasFinanceDeduction ? Math.max(0, origAmt - rawDeduction) : undefined;
    const nextDetails = hasFinanceDeduction
      ? {
          ...(req.details || {}),
          deductionAmount: rawDeduction,
          amount: netRefundAfterDeduction,
        }
      : req.details;

    const updates: Partial<ApprovalRequest> = {
      stages,
      currentStageIndex: nextIdx,
      status: nextStatus,
      ...(hasFinanceDeduction ? { details: nextDetails } : {}),
      ...(flagBias ? { biasFlagged: true, biasNote: updatedStage.biasNote } : {}),
      ...(nextStatus === 'approved' ? { approvedBy: currentUser?.name || 'Approved', approvedAt: signedAt } : {}),
      ...(nextStatus === 'rejected' ? { rejectionReason: stageNote.trim() || 'Rejected at stage review' } : {}),
    };

    await updateDoc(doc(db, 'approvalRequests', req.id), updates as any);
    if (nextStatus === 'approved') {
      await executeApprovalSideEffects(
        { ...req, ...updates, details: nextDetails } as ApprovalRequest,
        currentUser?.name || currentUser?.email || 'Approver'
      ).catch((err) => console.warn('[InzanMultiStageApprovals] Side effect warning:', err));
    }
    setRequests((prev) => prev.map((r) => (r.id === req.id ? { ...r, ...updates } : r)));
    setSigningReq(null);
    setPinFallbackOpen(false);
    setStageNote('');
    setFlagBias(false);
    setBiasNote('');
    setPinCode('');
    toast.success(
      decision === 'rejected'
        ? 'Request rejected and audit log sealed.'
        : nextStatus === 'approved'
          ? `Final sign-off complete [${authMethod === 'webauthn_biometric' ? 'Touch ID / Face ID' : 'Signed'}].`
          : `Stage ${idx + 1} signed — routed to ${stages[nextIdx]?.roleLabel}.`
    );
  };

  const handleBiometricOrPinApprove = async (req: ApprovalRequest) => {
    setBusyId(req.id);
    const stageIdx = req.currentStageIndex || 0;
    try {
      const res = await verifyBiometricApproval({
        userId: currentUser?.id || 'approver',
        userName: currentUser?.name || 'Approver',
        requestId: req.id,
        stageOrder: stageIdx + 1,
      });
      await commitStageSignOff(req, 'approved', res.authMethod, res.signatureHash, res.signedAt);
    } catch (err: any) {
      if (String(err?.message || '').includes('BIOMETRIC_UNAVAILABLE')) {
        setSigningReq(req);
        setTypedName(currentUser?.name || '');
        setPinFallbackOpen(true);
      } else {
        toast.error(err?.message || 'Biometric verification did not complete.');
      }
    } finally {
      setBusyId(null);
    }
  };

  const handlePinFallbackSubmit = async () => {
    if (!signingReq) return;
    setBusyId(signingReq.id);
    try {
      const res = await createPinFallbackSignature({
        userId: currentUser?.id || 'approver',
        typedName,
        pin: pinCode,
        requestId: signingReq.id,
        stageOrder: (signingReq.currentStageIndex || 0) + 1,
      });
      await commitStageSignOff(signingReq, 'approved', res.authMethod, res.signatureHash, res.signedAt);
    } catch (err: any) {
      toast.error(err?.message || 'Invalid signature confirmation.');
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveMatrix = async (nextTemplates: ApprovalChainTemplate[]) => {
    setTemplates(nextTemplates);
    try {
      await setDoc(
        doc(db, 'settings', 'inzan_approval_matrix'),
        { templates: nextTemplates, updatedAt: new Date().toISOString(), updatedBy: currentUser?.email || 'Admin' },
        { merge: true }
      );
      toast.success('Approval Matrix saved.');
    } catch {
      toast.error('Failed to save Approval Matrix.');
    }
  };

  const pendingReqs = requests.filter((r) => r.status === 'pending');
  const displayedReqs = compactMorningView ? pendingReqs.slice(0, 5) : requests;

  if (compactMorningView) {
    return (
      <Card className="border-amber-500/30 bg-card">
        <CardHeader className="pb-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <p className="inzan-eyebrow text-amber-500">[ MORNING EXECUTIVE SIGN-OFF · BIOMETRIC ]</p>
              <CardTitle className="text-base font-bold flex items-center gap-2 mt-1">
                <Fingerprint className="h-4 w-4 text-amber-500" />
                Morning Biometric Approvals Queue
                <Badge variant="outline" className="text-[10px] font-mono">
                  [{pendingReqs.length} PENDING]
                </Badge>
              </CardTitle>
              <CardDescription className="text-xs">
                Sequential multi-stage approvals awaiting verification with per-action Touch / Face ID or PIN signature.
              </CardDescription>
            </div>
            {onOpenFullQueue && (
              <Button size="sm" variant="outline" className="h-9 text-xs shrink-0" onClick={onOpenFullQueue}>
                Full Approvals Matrix →
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          {loading ? (
            <p className="text-xs text-muted-foreground py-4 text-center">Loading morning queue...</p>
          ) : displayedReqs.length === 0 ? (
            <div className="rounded-xl border border-dashed p-5 text-center text-xs text-muted-foreground">
              Zero pending biometric approvals — queue is clean.
            </div>
          ) : (
            displayedReqs.map((req) => {
              const stages = Array.isArray(req.stages) && req.stages.length > 0 ? req.stages : buildStagesFromTemplate(req.type);
              const idx = Math.min(req.currentStageIndex || 0, stages.length - 1);
              const currentStage = stages[idx];
              return (
                <div key={req.id} className="rounded-xl border border-border bg-muted/20 p-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <Badge variant="outline" className="text-[10px] uppercase">[{req.type.replace(/_/g, ' ')}]</Badge>
                      <span className="font-bold text-xs sm:text-sm truncate">{(req.details as any)?.subject || req.targetEntityId}</span>
                      {(req.details as any)?.amount !== undefined && (
                        <Badge variant="secondary" className="text-[10px] font-mono">{(req.details as any).amount} LE</Badge>
                      )}
                      {req.type === 'refund' && (req.details as any)?.within72HoursPolicy !== undefined && (
                        <Badge
                          variant="outline"
                          className={`text-[10px] ${
                            (req.details as any).within72HoursPolicy
                              ? 'border-emerald-500/40 text-emerald-500'
                              : 'border-rose-500/40 text-rose-400'
                          }`}
                        >
                          {(req.details as any).within72HoursPolicy
                            ? `<= 72h (${(req.details as any).hoursSincePayment}h)`
                            : `> 72h (${(req.details as any).hoursSincePayment}h)`}
                        </Badge>
                      )}
                    </div>
                    <p className="text-[11px] text-muted-foreground">
                      Stage {idx + 1}/{stages.length}: <strong>{currentStage?.roleLabel}</strong> — {currentStage?.verificationPrompt} · By {req.requesterName}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-9 text-xs text-rose-400 border-rose-500/30"
                      disabled={busyId === req.id}
                      onClick={() => {
                        const note = window.prompt('Reason for rejecting this stage?') || 'Rejected';
                        setStageNote(note);
                        commitStageSignOff(req, 'rejected', 'pin_signature', `rej_${Date.now()}`, new Date().toISOString());
                      }}
                    >
                      Reject
                    </Button>
                    <Button
                      size="sm"
                      className="h-9 text-xs gap-1.5 font-semibold"
                      disabled={busyId === req.id}
                      onClick={() => handleBiometricOrPinApprove(req)}
                    >
                      <Fingerprint className="h-4 w-4" />
                      {biometricSupported ? 'Touch / Face ID' : 'Sign & Approve'}
                    </Button>
                  </div>
                </div>
              );
            })
          )}
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-border bg-card p-4">
        <div>
          <p className="inzan-eyebrow text-muted-foreground">[ MULTI-STAGE GOVERNANCE · ZERO PAPER CHAINS ]</p>
          <h2 className="inzan-display text-lg sm:text-xl text-foreground mt-1">
            DIGITAL APPROVALS {biometricSupported ? '· BIOMETRIC READY' : ''}
          </h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            Every stage enforces an explicit check &amp; per-action signature ({pendingReqs.length} awaiting sign-off).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant={viewTab === 'queue' ? 'default' : 'outline'} onClick={() => setViewTab('queue')} className="h-9 text-xs">
            Morning Queue [{pendingReqs.length}]
          </Button>
          {caps.canConfigureApprovals && (
            <Button size="sm" variant={viewTab === 'matrix' ? 'default' : 'outline'} onClick={() => setViewTab('matrix')} className="h-9 text-xs gap-1.5">
              <Monitor className="h-3.5 w-3.5" /> Approval Matrix
            </Button>
          )}
          <Button size="sm" onClick={() => setNewOpen(true)} className="h-9 text-xs gap-1.5">
            <Plus className="h-3.5 w-3.5" /> Submit Request
          </Button>
        </div>
      </div>

      {/* QUEUE VIEW */}
      {viewTab === 'queue' && (
        <div className="space-y-3">
          {loading ? (
            <Card><CardContent className="py-8 text-center text-xs text-muted-foreground">Loading approval chains...</CardContent></Card>
          ) : requests.length === 0 ? (
            <Card>
              <CardContent className="py-10 text-center space-y-2">
                <ShieldCheck className="h-8 w-8 mx-auto text-muted-foreground opacity-40" />
                <p className="text-sm font-semibold">Morning approval queue is clear</p>
                <p className="text-xs text-muted-foreground">
                  Submit a Refund, Discount, Complimentary Membership, Staff Leave, or Medical Request to route through the configured stages.
                </p>
              </CardContent>
            </Card>
          ) : (
            requests.map((req) => {
              const stages = Array.isArray(req.stages) && req.stages.length > 0 ? req.stages : buildStagesFromTemplate(req.type);
              const idx = Math.min(req.currentStageIndex || 0, stages.length - 1);
              const currentStage = stages[idx];
              return (
                <Card key={req.id} className="border-border bg-card">
                  <CardHeader className="pb-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <Badge variant="outline" className="text-[10px] uppercase tracking-wider">
                            [{req.type.replace(/_/g, ' ')}]
                          </Badge>
                          <span className="font-bold text-sm text-foreground">
                            {(req.details as any)?.subject || req.targetEntityId}
                          </span>
                          {(req.details as any)?.amount && (
                            <Badge variant="secondary" className="text-[10px] font-mono">
                              {(req.details as any).amount} LE
                            </Badge>
                          )}
                          {req.biasFlagged && (
                            <Badge variant="destructive" className="text-[10px] gap-1">
                              <AlertTriangle className="h-2.5 w-2.5" /> Favoritism Flagged
                            </Badge>
                          )}
                        </div>
                        <p className="text-xs text-muted-foreground">
                          Requested by <strong>{req.requesterName}</strong> · {req.reason}
                        </p>
                      </div>
                      <Badge
                        variant="outline"
                        className={`w-fit text-[10px] uppercase ${
                          req.status === 'approved'
                            ? 'border-emerald-500/40 text-emerald-400'
                            : req.status === 'rejected'
                              ? 'border-rose-500/40 text-rose-400'
                              : 'border-amber-500/40 text-amber-400'
                        }`}
                      >
                        [{req.status}]
                      </Badge>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    {/* Sequential Stage Stepper */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                      {stages.map((st, sIdx) => {
                        const isCurrent = req.status === 'pending' && sIdx === idx;
                        return (
                          <div
                            key={sIdx}
                            className={`rounded-lg border p-2.5 text-xs ${
                              st.status === 'approved'
                                ? 'border-emerald-500/35 bg-emerald-500/10'
                                : st.status === 'rejected'
                                  ? 'border-rose-500/35 bg-rose-500/10'
                                  : isCurrent
                                    ? 'border-foreground/50 bg-muted/30'
                                    : 'border-border bg-background/40 opacity-65'
                            }`}
                          >
                            <div className="flex items-center justify-between font-bold">
                              <span>{st.order}. {st.roleLabel}</span>
                              {st.status === 'approved' && <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />}
                              {st.status === 'rejected' && <XCircle className="h-3.5 w-3.5 text-rose-500" />}
                            </div>
                            <p className="text-[11px] text-muted-foreground mt-0.5">{st.verificationPrompt}</p>
                            {st.signedByName && (
                              <p className="text-[10px] font-mono text-emerald-400 mt-1 truncate">
                                Signed by {st.signedByName} [{st.authMethod === 'webauthn_biometric' ? 'Touch/Face ID' : 'PIN'}]
                              </p>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    {req.status === 'pending' && currentStage && (
                      <div className="rounded-xl border border-border bg-muted/20 p-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                        <div className="space-y-1">
                          <p className="text-xs font-bold text-foreground">
                            Current Stage Verification [{currentStage.roleLabel}]: {currentStage.verificationPrompt}
                          </p>
                          <div className="flex flex-wrap items-center gap-3 pt-1">
                            {req.type === 'refund' && (req.details as any)?.within72HoursPolicy !== undefined && (
                              <Badge
                                variant="outline"
                                className={`text-[10px] ${
                                  (req.details as any).within72HoursPolicy
                                    ? 'border-emerald-500/40 text-emerald-500 bg-emerald-500/10'
                                    : 'border-rose-500/40 text-rose-400 bg-rose-500/10'
                                }`}
                              >
                                {(req.details as any).within72HoursPolicy
                                  ? `Within 72h Window (${(req.details as any).hoursSincePayment}h elapsed)`
                                  : `Outside 72h Policy (${(req.details as any).hoursSincePayment}h elapsed)`}
                              </Badge>
                            )}
                            {req.type === 'refund' && currentStage.roleLabel.toLowerCase().includes('finance') && (
                              <div className="flex items-center gap-2 rounded-lg border border-border bg-card px-2.5 py-1 text-[11px]">
                                <span className="text-muted-foreground font-semibold">Deduction (LE):</span>
                                <Input
                                  type="number"
                                  min="0"
                                  value={deductionMap[req.id] ?? '0'}
                                  onChange={(e) => setDeductionMap((prev) => ({ ...prev, [req.id]: e.target.value }))}
                                  className="h-6 w-20 text-xs font-mono px-1.5"
                                />
                                <span className="font-bold text-emerald-500 tabular-nums">
                                  Net: {Math.max(0, Number((req.details as any)?.originalAmount ?? (req.details as any)?.amount ?? 0) - Number(deductionMap[req.id] || 0)).toLocaleString()} LE
                                </span>
                              </div>
                            )}
                            <label className="inline-flex items-center gap-1.5 text-[11px] text-amber-400 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={signingReq?.id === req.id ? flagBias : false}
                                onChange={(e) => {
                                  setSigningReq(req);
                                  setFlagBias(e.target.checked);
                                }}
                              />
                              <span>Flag Potential Manager Bias / Favoritism [HR Audit]</span>
                            </label>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-9 text-xs text-rose-400 border-rose-500/30"
                            disabled={busyId === req.id}
                            onClick={() => {
                              const note = window.prompt('Reason for rejecting this stage?') || 'Rejected';
                              setStageNote(note);
                              commitStageSignOff(req, 'rejected', 'pin_signature', `rej_${Date.now()}`, new Date().toISOString());
                            }}
                          >
                            Reject
                          </Button>
                          <Button
                            size="sm"
                            className="h-9 text-xs gap-1.5 font-semibold"
                            disabled={busyId === req.id}
                            onClick={() => handleBiometricOrPinApprove(req)}
                          >
                            <Fingerprint className="h-4 w-4" />
                            {biometricSupported ? 'Approve with Touch / Face ID' : 'Sign & Approve Stage'}
                          </Button>
                        </div>
                      </div>
                    )}
                  </CardContent>
                </Card>
              );
            })
          )}
        </div>
      )}

      {/* DESKTOP-ONLY CONFIGURABLE APPROVAL MATRIX */}
      {viewTab === 'matrix' && caps.canConfigureApprovals && (
        <>
          <Card className="md:hidden border-border bg-card">
            <CardContent className="py-10 text-center space-y-2">
              <Lock className="h-7 w-7 mx-auto text-muted-foreground" />
              <p className="inzan-eyebrow text-foreground">[ DESKTOP ONLY ]</p>
              <p className="text-xs text-muted-foreground">
                Approval Matrix governance rules can only be modified on Desktop by Executive Admins or GM.
              </p>
            </CardContent>
          </Card>

          <div className="hidden md:block space-y-4">
            <Card className="border-border bg-card">
              <CardHeader>
                <p className="inzan-eyebrow text-muted-foreground">[ DESKTOP GOVERNANCE MATRIX ]</p>
                <CardTitle className="text-base font-bold">Configurable Multi-Stage Chains</CardTitle>
                <CardDescription className="text-xs">
                  Toggle stages per request type or turn off Executive final sign-off as branch GMs earn trust. Ready to expand with Khaled&apos;s form list.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {templates.map((tpl, tIdx) => (
                  <div key={tpl.type} className="rounded-xl border border-border p-4 space-y-3 bg-muted/15">
                    <div className="flex items-center justify-between gap-4">
                      <div>
                        <p className="font-bold text-sm text-foreground">{tpl.label}</p>
                        <p className="text-xs text-muted-foreground">{tpl.description}</p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <Label className="text-xs">Require Executive Final</Label>
                        <Switch
                          checked={tpl.requireExecutiveFinal}
                          onCheckedChange={(checked) => {
                            const next = [...templates];
                            next[tIdx] = { ...tpl, requireExecutiveFinal: checked };
                            handleSaveMatrix(next);
                          }}
                        />
                      </div>
                    </div>
                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
                      {tpl.stages.map((st, sIdx) => (
                        <div key={sIdx} className="rounded-lg border border-border bg-card p-2.5 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-xs font-semibold truncate">{st.order}. {st.roleLabel}</p>
                            <p className="text-[10px] text-muted-foreground truncate">{st.department}</p>
                          </div>
                          <Switch
                            checked={st.enabled}
                            onCheckedChange={(checked) => {
                              const next = [...templates];
                              const nextStages = [...tpl.stages];
                              nextStages[sIdx] = { ...st, enabled: checked };
                              next[tIdx] = { ...tpl, stages: nextStages };
                              handleSaveMatrix(next);
                            }}
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>
          </div>
        </>
      )}

      {/* Submit New Approval Request Modal */}
      <Dialog open={newOpen} onOpenChange={setNewOpen}>
        <DialogContent className="sm:max-w-md border-border bg-card">
          <DialogHeader>
            <DialogTitle>Submit Digital Approval Request</DialogTitle>
            <DialogDescription className="text-xs">
              Routes sequentially through your club&apos;s configured approval stages.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div className="space-y-1">
              <Label className="text-xs font-semibold">Request Category</Label>
              <Select value={newType} onValueChange={(v) => setNewType(v as ApprovalRequestType)}>
                <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {templates.map((t) => (
                    <SelectItem key={t.type} value={t.type}>{t.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs font-semibold">Member / Staff Name &amp; ID *</Label>
              <Input value={newSubject} onChange={(e) => setNewSubject(e.target.value)} placeholder="e.g. Client #4119 - Annual Refund" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs font-semibold">Amount [LE, if applicable]</Label>
              <Input value={newAmount} onChange={(e) => setNewAmount(e.target.value)} placeholder="e.g. 4500" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs font-semibold">Justification / Retention Summary *</Label>
              <Textarea rows={2} value={newReason} onChange={(e) => setNewReason(e.target.value)} placeholder="Explain circumstances & policy verification..." />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setNewOpen(false)}>Cancel</Button>
            <Button onClick={handleSubmitNewRequest}>Route for Approval</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Per-Action PIN + Typed Name Fallback Dialog (when device lacks WebAuthn biometrics) */}
      <Dialog open={pinFallbackOpen} onOpenChange={setPinFallbackOpen}>
        <DialogContent className="sm:max-w-md border-border bg-card">
          <DialogHeader>
            <DialogTitle>Per-Action Digital Signature</DialogTitle>
            <DialogDescription className="text-xs">
              Confirm your identity explicitly for this stage sign-off [never uses a static pre-uploaded stamp].
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div className="space-y-1">
              <Label className="text-xs font-semibold">Full Name Signature *</Label>
              <Input value={typedName} onChange={(e) => setTypedName(e.target.value)} placeholder="Type your full name" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs font-semibold">Confirmation PIN [4+ digits] *</Label>
              <Input type="password" inputMode="numeric" value={pinCode} onChange={(e) => setPinCode(e.target.value)} placeholder="••••" />
            </div>
            {flagBias && (
              <div className="space-y-1">
                <Label className="text-xs font-semibold text-amber-400">Favoritism / Bias Audit Note</Label>
                <Input value={biasNote} onChange={(e) => setBiasNote(e.target.value)} placeholder="Describe why this approval raised a bias flag..." />
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPinFallbackOpen(false)}>Cancel</Button>
            <Button onClick={handlePinFallbackSubmit} disabled={busyId !== null}>
              Seal Signature &amp; Approve
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
