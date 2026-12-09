import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { CheckCircle2, Eye, RotateCcw, Stamp, XCircle } from 'lucide-react';
import type { ApprovalRequest } from '@shared/types';
import { useAuth } from '../context/AuthContext';
import { api } from '../lib/api';
import { GoogleEmbedModal } from '../components/GoogleEmbedModal';
import {
  Button,
  Card,
  DepartmentBadge,
  Modal,
  Textarea,
  cn,
} from '../components/ui';

export function ApprovalsView() {
  const { user, refreshSession } = useAuth();
  const [scope, setScope] = useState<'assigned' | 'submitted' | 'all'>('assigned');
  const [statusFilter, setStatusFilter] = useState<'pending' | 'all'>('pending');
  const [approvals, setApprovals] = useState<ApprovalRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeDecision, setActiveDecision] = useState<{
    approval: ApprovalRequest;
    decision: 'approved' | 'changes_requested' | 'rejected';
  } | null>(null);
  const [decisionNote, setDecisionNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [previewDoc, setPreviewDoc] = useState<{ title: string; url: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getApprovals({ scope, status: statusFilter });
      setApprovals(res.approvals);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed loading approvals');
    } finally {
      setLoading(false);
    }
  }, [scope, statusFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleConfirmDecision = async () => {
    if (!activeDecision) return;
    setSubmitting(true);
    try {
      await api.decideApproval(activeDecision.approval.id, {
        decision: activeDecision.decision,
        decisionNote: decisionNote.trim() || 'Approved by management.',
      });
      toast.success(`Marked "${activeDecision.approval.entityTitle}" as ${activeDecision.decision.replace('_', ' ')}`);
      setActiveDecision(null);
      setDecisionNote('');
      await Promise.all([load(), refreshSession()]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Decision failed');
    } finally {
      setSubmitting(false);
    }
  };

  const badgeForStatus = (status: ApprovalRequest['status']) => {
    switch (status) {
      case 'pending':
        return 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30';
      case 'approved':
        return 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border-emerald-500/30';
      case 'changes_requested':
        return 'bg-orange-500/15 text-orange-600 dark:text-orange-300 border-orange-500/30';
      case 'rejected':
        return 'bg-red-500/15 text-red-600 dark:text-red-300 border-red-500/30';
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg sm:text-xl font-bold tracking-tight">Simple Corporate Approval Pipeline</h2>
          <p className="text-xs text-[var(--muted-foreground)] mt-0.5">
            One-click sign-off across Google Docs, Plans, Reports, Tasks, and Interdepartmental Requests with full SLA audit trail
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 max-w-full">
          <div className="flex rounded-lg border border-[var(--border)] bg-[var(--card)] p-0.5 text-xs overflow-x-auto no-scrollbar max-w-full">
            {(
              [
                ['assigned', 'Needs My Approval'],
                ['submitted', 'My Submissions'],
                ['all', 'All Team'],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => setScope(val)}
                className={cn(
                  'px-3 py-1.5 rounded-md font-medium transition cursor-pointer whitespace-nowrap shrink-0',
                  scope === val
                    ? 'bg-[var(--primary)] text-[var(--primary-foreground)]'
                    : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                )}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex rounded-lg border border-[var(--border)] bg-[var(--card)] p-0.5 text-xs">
            {(
              [
                ['pending', 'Pending'],
                ['all', 'History'],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => setStatusFilter(val)}
                className={cn(
                  'px-2.5 py-1.5 rounded-md font-medium transition cursor-pointer whitespace-nowrap',
                  statusFilter === val
                    ? 'bg-[var(--secondary)] text-[var(--foreground)]'
                    : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {loading ? (
        <Card className="p-8 text-center text-xs text-[var(--muted-foreground)]">
          Loading approval requests...
        </Card>
      ) : approvals.length === 0 ? (
        <Card className="p-10 text-center space-y-2">
          <Stamp className="w-8 h-8 mx-auto text-[var(--muted-foreground)] opacity-60" />
          <p className="text-sm font-semibold">No approval items in this view</p>
          <p className="text-xs text-[var(--muted-foreground)]">
            Submit any Google Doc, Plan, Report, Task, or Coordination Request for sign-off to track it here.
          </p>
        </Card>
      ) : (
        <div className="space-y-3">
          {approvals.map((apr) => {
            const canDecide =
              apr.status === 'pending' &&
              (apr.approverId === user?.id || user?.roleLevel === 'executive');
            const isOverSla =
              apr.status === 'pending' && apr.slaDueAt && Date.parse(apr.slaDueAt) < Date.now();

            return (
              <Card key={apr.id} className="p-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="space-y-1.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-[var(--secondary)]">
                      {apr.entityType}
                    </span>
                    <DepartmentBadge department={apr.department} />
                    <span className={cn('px-2 py-0.5 text-[11px] font-medium rounded-full border', badgeForStatus(apr.status))}>
                      {apr.status.replace('_', ' ')}
                    </span>
                    {isOverSla && (
                      <span className="px-2 py-0.5 text-[11px] font-semibold rounded-full bg-red-500/15 text-red-500 border border-red-500/30">
                        SLA Overdue
                      </span>
                    )}
                  </div>

                  <h3 className="text-base font-semibold">{apr.entityTitle}</h3>
                  <p className="text-xs text-[var(--muted-foreground)]">
                    Requested by <span className="font-medium text-[var(--foreground)]">{apr.requesterName}</span> → Assigned Approver:{' '}
                    <span className="font-medium text-[var(--foreground)]">{apr.approverName}</span>
                  </p>
                  {apr.submissionNote && (
                    <p className="text-xs text-[var(--muted-foreground)] bg-[var(--secondary)]/50 px-3 py-2 rounded-lg border border-[var(--border)]">
                      “{apr.submissionNote}”
                    </p>
                  )}
                  {apr.decisionNote && (
                    <p className="text-xs text-emerald-600 dark:text-emerald-300">
                      Decision note: {apr.decisionNote}
                    </p>
                  )}
                </div>

                <div className="grid grid-cols-2 sm:flex flex-wrap items-center gap-2 w-full md:w-auto shrink-0">
                  {apr.externalUrl && (
                    <Button
                      variant="outline"
                      size="sm"
                      className="w-full sm:w-auto"
                      onClick={() => setPreviewDoc({ title: apr.entityTitle, url: apr.externalUrl! })}
                    >
                      <Eye className="w-3.5 h-3.5" /> Preview Doc
                    </Button>
                  )}
                  {canDecide && (
                    <>
                      <Button
                        size="sm"
                        className="w-full sm:w-auto"
                        onClick={() => {
                          setDecisionNote('');
                          setActiveDecision({ approval: apr, decision: 'approved' });
                        }}
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" /> Approve
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        className="w-full sm:w-auto"
                        onClick={() => {
                          setDecisionNote('');
                          setActiveDecision({ approval: apr, decision: 'changes_requested' });
                        }}
                      >
                        <RotateCcw className="w-3.5 h-3.5" /> Changes
                      </Button>
                      <Button
                        variant="danger"
                        size="sm"
                        className="w-full sm:w-auto"
                        onClick={() => {
                          setDecisionNote('');
                          setActiveDecision({ approval: apr, decision: 'rejected' });
                        }}
                      >
                        <XCircle className="w-3.5 h-3.5" /> Reject
                      </Button>
                    </>
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <Modal
        open={Boolean(activeDecision)}
        onClose={() => setActiveDecision(null)}
        title={
          activeDecision
            ? `${activeDecision.decision === 'approved' ? 'Approve' : activeDecision.decision === 'changes_requested' ? 'Request Changes' : 'Reject'}: ${activeDecision.approval.entityTitle}`
            : ''
        }
        maxWidth="max-w-lg"
      >
        {activeDecision && (
          <div className="space-y-4">
            <p className="text-xs text-[var(--muted-foreground)]">
              Requester: {activeDecision.approval.requesterName} · Department: {activeDecision.approval.department}
            </p>
            <div>
              <label className="block text-xs font-medium mb-1">
                Decision Note {activeDecision.decision === 'approved' ? '(Optional)' : '(Required)'}
              </label>
              <Textarea
                rows={3}
                placeholder={
                  activeDecision.decision === 'approved'
                    ? 'Looks great — approved for rollout.'
                    : 'Explain exactly what needs updating before approval...'
                }
                value={decisionNote}
                onChange={(e) => setDecisionNote(e.target.value)}
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setActiveDecision(null)}>
                Cancel
              </Button>
              <Button
                variant={activeDecision.decision === 'rejected' ? 'danger' : 'primary'}
                disabled={submitting}
                onClick={() => void handleConfirmDecision()}
              >
                {submitting ? 'Saving...' : 'Confirm Decision'}
              </Button>
            </div>
          </div>
        )}
      </Modal>

      <GoogleEmbedModal
        open={Boolean(previewDoc)}
        onClose={() => setPreviewDoc(null)}
        title={previewDoc?.title || ''}
        url={previewDoc?.url || null}
      />
    </div>
  );
}
