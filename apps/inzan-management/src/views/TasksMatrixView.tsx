import React, { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import {
  CheckSquare,
  Eye,
  Forward,
  LayoutGrid,
  List,
  Plus,
  Search,
  Send,
  ShieldCheck,
  SquareKanban,
  Trash2,
} from 'lucide-react';
import { QUADRANT_META, QUADRANT_ORDER, type Quadrant } from '@shared/eisenhower';
import { INZAN_DEPARTMENTS, type InzanDepartment } from '@shared/inzanOrg';
import type { Milestone, TaskItem, TaskStatus } from '@shared/types';
import { useAuth } from '../context/AuthContext';
import { api } from '../lib/api';
import { GoogleEmbedModal } from '../components/GoogleEmbedModal';
import {
  ApprovalBadge,
  Button,
  Card,
  DepartmentBadge,
  Input,
  Modal,
  QuadrantBadge,
  Select,
  SlaBadge,
  Textarea,
  cn,
} from '../components/ui';

type ViewMode = 'matrix' | 'kanban' | 'table';
type ScopeFilter = 'all' | 'mine' | 'delegated_by_me' | 'needs_approval';

export function TasksMatrixView({
  externalCreateTrigger,
}: {
  externalCreateTrigger: number;
}) {
  const { user, staff, refreshSession } = useAuth();
  const [viewMode, setViewMode] = useState<ViewMode>('matrix');
  const [scope, setScope] = useState<ScopeFilter>('all');
  const [department, setDepartment] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('active');
  const [search, setSearch] = useState('');

  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [milestones, setMilestones] = useState<Milestone[]>([]);
  const [loading, setLoading] = useState(true);

  const [selectedTask, setSelectedTask] = useState<TaskItem | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [previewDoc, setPreviewDoc] = useState<{ title: string; url: string } | null>(null);

  // Create form state
  const [newTitle, setNewTitle] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newDept, setNewDept] = useState<InzanDepartment>(user?.department || 'Operations');
  const [newUrgent, setNewUrgent] = useState(true);
  const [newImportant, setNewImportant] = useState(true);
  const [newOwnerId, setNewOwnerId] = useState(user?.id || '');
  const [newDelegationNote, setNewDelegationNote] = useState('');
  const [newDeadline, setNewDeadline] = useState('');
  const [newMilestoneId, setNewMilestoneId] = useState('');
  const [newDocUrl, setNewDocUrl] = useState('');
  const [newRequiresApproval, setNewRequiresApproval] = useState(false);
  const [newApproverId, setNewApproverId] = useState('');
  const [creating, setCreating] = useState(false);

  // Detail drawer actions state
  const [delegateOwnerId, setDelegateOwnerId] = useState('');
  const [delegateNote, setDelegateNote] = useState('');
  const [newChecklistText, setNewChecklistText] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [tasksRes, msRes] = await Promise.all([
        api.getTasks({
          department,
          q: search.trim() || undefined,
        }),
        api.getMilestones(),
      ]);
      setTasks(tasksRes.tasks);
      setMilestones(msRes.milestones);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed loading tasks');
    } finally {
      setLoading(false);
    }
  }, [department, search]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (externalCreateTrigger > 0) {
      setCreateOpen(true);
    }
  }, [externalCreateTrigger]);

  useEffect(() => {
    if (user && !newOwnerId) setNewOwnerId(user.id);
  }, [user, newOwnerId]);

  const filteredTasks = tasks.filter((t) => {
    if (statusFilter === 'active' && t.status === 'completed') return false;
    if (statusFilter === 'completed' && t.status !== 'completed') return false;
    if (scope === 'mine' && t.ownerId !== user?.id) return false;
    if (scope === 'delegated_by_me' && t.delegatedById !== user?.id) return false;
    if (scope === 'needs_approval' && t.approvalStatus !== 'pending' && !t.requiresApproval) return false;
    return true;
  });

  const handleMoveQuadrant = async (taskId: string, quadrant: Quadrant) => {
    try {
      const res = await api.updateTask(taskId, { quadrant });
      setTasks((prev) => prev.map((t) => (t.id === taskId ? res.task : t)));
      if (selectedTask?.id === taskId) setSelectedTask(res.task);
      toast.success(`Moved task to ${QUADRANT_META[quadrant].label}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not update quadrant');
    }
  };

  const handleUpdateStatus = async (taskId: string, status: TaskStatus) => {
    try {
      const res = await api.updateTask(taskId, { status });
      setTasks((prev) => prev.map((t) => (t.id === taskId ? res.task : t)));
      if (selectedTask?.id === taskId) setSelectedTask(res.task);
      toast.success(`Status updated to ${status.replace('_', ' ')}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Status update blocked');
    }
  };

  const handleToggleChecklistItem = async (task: TaskItem, itemId: string) => {
    const nextChecklist = task.checklist.map((c) =>
      c.id === itemId ? { ...c, done: !c.done } : c
    );
    try {
      const res = await api.updateTask(task.id, { checklist: nextChecklist });
      setTasks((prev) => prev.map((t) => (t.id === task.id ? res.task : t)));
      setSelectedTask(res.task);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed updating checklist');
    }
  };

  const handleAddChecklistItem = async (task: TaskItem) => {
    if (!newChecklistText.trim()) return;
    const nextChecklist = [
      ...task.checklist,
      { id: `chk-${Date.now()}`, text: newChecklistText.trim(), done: false },
    ];
    try {
      const res = await api.updateTask(task.id, { checklist: nextChecklist });
      setTasks((prev) => prev.map((t) => (t.id === task.id ? res.task : t)));
      setSelectedTask(res.task);
      setNewChecklistText('');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed adding subtask');
    }
  };

  const handleDelegate = async (taskId: string) => {
    if (!delegateOwnerId) {
      toast.error('Select a staff member to delegate to');
      return;
    }
    try {
      const res = await api.delegateTask(taskId, {
        ownerId: delegateOwnerId,
        delegationNote: delegateNote,
      });
      setTasks((prev) => prev.map((t) => (t.id === taskId ? res.task : t)));
      setSelectedTask(res.task);
      setDelegateNote('');
      toast.success('Task delegated and notification sent');
      await refreshSession();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Delegation failed');
    }
  };

  const handleRespondDelegation = async (
    taskId: string,
    response: 'accepted' | 'clarification_needed'
  ) => {
    try {
      const res = await api.respondDelegation(taskId, { response });
      setTasks((prev) => prev.map((t) => (t.id === taskId ? res.task : t)));
      setSelectedTask(res.task);
      toast.success(response === 'accepted' ? 'Delegation accepted' : 'Clarification sent to delegator');
      await refreshSession();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Action failed');
    }
  };

  const handleSubmitTaskApproval = async (task: TaskItem) => {
    try {
      const res = await api.submitTaskApproval(task.id, {
        approverId: task.approverId || undefined,
      });
      setTasks((prev) => prev.map((t) => (t.id === task.id ? res.task : t)));
      setSelectedTask(res.task);
      toast.success('Task submitted for completion approval');
      await refreshSession();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not submit for approval');
    }
  };

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    try {
      await api.createTask({
        title: newTitle,
        description: newDesc,
        department: newDept,
        isUrgent: newUrgent,
        isImportant: newImportant,
        ownerId: newOwnerId || user?.id,
        delegationNote: newDelegationNote,
        deadlineAt: newDeadline ? new Date(newDeadline).toISOString() : null,
        milestoneId: newMilestoneId || null,
        linkedDocUrl: newDocUrl.trim() || null,
        requiresApproval: newRequiresApproval,
        approverId: newRequiresApproval ? newApproverId || null : null,
      });
      toast.success('Priority task created');
      setCreateOpen(false);
      setNewTitle('');
      setNewDesc('');
      setNewDelegationNote('');
      setNewDeadline('');
      setNewDocUrl('');
      await Promise.all([load(), refreshSession()]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed creating task');
    } finally {
      setCreating(false);
    }
  };

  const handleDeleteTask = async (taskId: string) => {
    if (!window.confirm('Delete this task permanently?')) return;
    try {
      await api.deleteTask(taskId);
      setTasks((prev) => prev.filter((t) => t.id !== taskId));
      setSelectedTask(null);
      toast.success('Task deleted');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed deleting task');
    }
  };

  const renderTaskCard = (task: TaskItem) => (
    <div
      key={task.id}
      onClick={() => {
        setSelectedTask(task);
        setDelegateOwnerId(task.ownerId);
      }}
      className="p-3 rounded-xl border border-[var(--border)] bg-[var(--card)] hover:border-[var(--ring)]/60 transition cursor-pointer space-y-2 shadow-2xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <DepartmentBadge department={task.department} />
          {task.delegationStatus === 'pending_acceptance' && (
            <span className="px-2 py-0.5 text-[10px] font-semibold rounded-full bg-amber-500/15 text-amber-500 border border-amber-500/30">
              Pending Accept
            </span>
          )}
          {task.requiresApproval && <ApprovalBadge status={task.approvalStatus} />}
        </div>
        <span className="text-[11px] font-medium capitalize text-[var(--muted-foreground)]">
          {task.status.replace('_', ' ')}
        </span>
      </div>

      <p className="text-sm font-semibold leading-snug">{task.title}</p>

      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--muted-foreground)]">
        <span>
          Owner: <strong className="text-[var(--foreground)]">{task.ownerName}</strong>
          {task.delegatedByName ? ` (by ${task.delegatedByName})` : ''}
        </span>
        <span>{task.progress}%</span>
      </div>

      <div className="w-full h-1 rounded-full bg-[var(--secondary)] overflow-hidden">
        <div className="h-full bg-[var(--primary)] rounded-full" style={{ width: `${task.progress}%` }} />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1" onClick={(e) => e.stopPropagation()}>
        <SlaBadge
          deadlineAt={task.deadlineAt}
          status={task.status}
          escalatedLevel={task.escalatedLevel}
        />
        <div className="flex items-center gap-1 ml-auto">
          {QUADRANT_ORDER.filter((q) => q !== task.quadrant).map((q) => (
            <button
              key={q}
              type="button"
              onClick={() => void handleMoveQuadrant(task.id, q)}
              className="px-2 py-1 text-[11px] rounded-md border border-[var(--border)] hover:bg-[var(--secondary)] text-[var(--muted-foreground)] cursor-pointer"
              title={`Move to ${QUADRANT_META[q].label}`}
            >
              {q}
            </button>
          ))}
        </div>
      </div>
    </div>
  );

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg sm:text-xl font-bold tracking-tight">Task Matrix & Eisenhower Execution OS</h2>
          <p className="text-xs text-[var(--muted-foreground)] mt-0.5">
            Priority · Ownership · Deadline · Delegation · Review · Approval · Execution · Automated Escalation
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 max-w-full">
          <div className="flex rounded-lg border border-[var(--border)] bg-[var(--card)] p-0.5 text-xs overflow-x-auto no-scrollbar max-w-full">
            <button
              type="button"
              onClick={() => setViewMode('matrix')}
              className={cn(
                'inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md font-medium cursor-pointer whitespace-nowrap shrink-0',
                viewMode === 'matrix'
                  ? 'bg-[var(--primary)] text-[var(--primary-foreground)]'
                  : 'text-[var(--muted-foreground)]'
              )}
            >
              <LayoutGrid className="w-3.5 h-3.5" /> Eisenhower 2×2
            </button>
            <button
              type="button"
              onClick={() => setViewMode('kanban')}
              className={cn(
                'inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md font-medium cursor-pointer whitespace-nowrap shrink-0',
                viewMode === 'kanban'
                  ? 'bg-[var(--primary)] text-[var(--primary-foreground)]'
                  : 'text-[var(--muted-foreground)]'
              )}
            >
              <SquareKanban className="w-3.5 h-3.5" /> Pipeline
            </button>
            <button
              type="button"
              onClick={() => setViewMode('table')}
              className={cn(
                'inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md font-medium cursor-pointer whitespace-nowrap shrink-0',
                viewMode === 'table'
                  ? 'bg-[var(--primary)] text-[var(--primary-foreground)]'
                  : 'text-[var(--muted-foreground)]'
              )}
            >
              <List className="w-3.5 h-3.5" /> Table
            </button>
          </div>

          <Button onClick={() => setCreateOpen(true)} className="w-full sm:w-auto">
            <Plus className="w-4 h-4" /> New Task
          </Button>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2.5">
        <div className="flex rounded-lg border border-[var(--border)] bg-[var(--card)] p-0.5 text-xs overflow-x-auto no-scrollbar max-w-full">
          {(
            [
              ['all', 'All Team'],
              ['mine', 'Owned by Me'],
              ['delegated_by_me', 'Delegated by Me'],
              ['needs_approval', 'Approval Gated'],
            ] as const
          ).map(([val, label]) => (
            <button
              key={val}
              type="button"
              onClick={() => setScope(val)}
              className={cn(
                'px-2.5 py-1.5 rounded-md font-medium cursor-pointer whitespace-nowrap shrink-0',
                scope === val
                  ? 'bg-[var(--secondary)] text-[var(--foreground)]'
                  : 'text-[var(--muted-foreground)]'
              )}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-2 sm:flex gap-2">
          <div className="w-full sm:w-44">
            <Select value={department} onChange={(e) => setDepartment(e.target.value)}>
              <option value="all">All Departments</option>
              {INZAN_DEPARTMENTS.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </Select>
          </div>

          <div className="w-full sm:w-36">
            <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="active">Active Only</option>
              <option value="completed">Completed</option>
              <option value="all">All Statuses</option>
            </Select>
          </div>
        </div>

        <div className="relative flex-1 w-full sm:max-w-xs">
          <Search className="w-4 h-4 absolute left-3 top-3.5 sm:top-2.5 text-[var(--muted-foreground)]" />
          <Input
            className="pl-9"
            placeholder="Search tasks or owners..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </div>

      {loading ? (
        <Card className="p-8 text-center text-xs text-[var(--muted-foreground)]">Loading tasks...</Card>
      ) : viewMode === 'matrix' ? (
        /* 2x2 Eisenhower Matrix */
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {QUADRANT_ORDER.map((q) => {
            const meta = QUADRANT_META[q];
            const qTasks = filteredTasks.filter((t) => t.quadrant === q);
            return (
              <Card key={q} className={cn('overflow-hidden flex flex-col border', meta.borderClass)}>
                <div className={cn('px-4 py-3 border-b border-[var(--border)] flex items-start justify-between gap-2', meta.headerBgClass)}>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: meta.dotColor }} />
                      <h3 className="text-sm font-bold">{meta.label}</h3>
                      <span className="text-[11px] font-medium text-[var(--muted-foreground)]">
                        ({meta.subtitle})
                      </span>
                    </div>
                    <p className="text-[11px] text-[var(--muted-foreground)] mt-0.5">{meta.corporateRule}</p>
                  </div>
                  <span className="px-2 py-0.5 text-xs font-bold rounded-full bg-[var(--card)] border border-[var(--border)]">
                    {qTasks.length}
                  </span>
                </div>

                <div className="p-3 space-y-2.5 lg:min-h-[220px] lg:max-h-[460px] lg:overflow-y-auto">
                  {qTasks.length === 0 ? (
                    <div className="h-40 flex items-center justify-center text-xs text-[var(--muted-foreground)] border border-dashed border-[var(--border)] rounded-xl">
                      No tasks in {meta.label}
                    </div>
                  ) : (
                    qTasks.map(renderTaskCard)
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      ) : viewMode === 'kanban' ? (
        /* Execution Pipeline Kanban */
        <div className="grid grid-cols-1 md:grid-cols-3 xl:grid-cols-5 gap-3.5">
          {(['backlog', 'in_progress', 'in_review', 'blocked', 'completed'] as TaskStatus[]).map((st) => {
            const colTasks = filteredTasks.filter((t) => t.status === st);
            return (
              <Card key={st} className="p-3 space-y-2.5">
                <div className="flex items-center justify-between pb-2 border-b border-[var(--border)]">
                  <span className="text-xs font-bold uppercase tracking-wider">{st.replace('_', ' ')}</span>
                  <span className="text-xs text-[var(--muted-foreground)]">{colTasks.length}</span>
                </div>
                <div className="space-y-2 max-h-[60vh] overflow-y-auto">
                  {colTasks.map(renderTaskCard)}
                </div>
              </Card>
            );
          })}
        </div>
      ) : (
        /* Corporate Table View */
        <Card className="p-3.5 sm:p-4 overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead>
              <tr className="border-b border-[var(--border)] text-left text-xs text-[var(--muted-foreground)]">
                <th className="pb-2.5 font-medium">Quadrant</th>
                <th className="pb-2.5 font-medium">Task</th>
                <th className="pb-2.5 font-medium">Department</th>
                <th className="pb-2.5 font-medium">Owner</th>
                <th className="pb-2.5 font-medium">Status</th>
                <th className="pb-2.5 font-medium">SLA / Deadline</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {filteredTasks.map((t) => (
                <tr
                  key={t.id}
                  onClick={() => {
                    setSelectedTask(t);
                    setDelegateOwnerId(t.ownerId);
                  }}
                  className="hover:bg-[var(--secondary)]/40 cursor-pointer"
                >
                  <td className="py-2.5 pr-3">
                    <QuadrantBadge quadrant={t.quadrant} />
                  </td>
                  <td className="py-2.5 pr-3 font-medium">{t.title}</td>
                  <td className="py-2.5 pr-3">
                    <DepartmentBadge department={t.department} />
                  </td>
                  <td className="py-2.5 pr-3 text-xs">{t.ownerName}</td>
                  <td className="py-2.5 pr-3 text-xs capitalize">{t.status.replace('_', ' ')}</td>
                  <td className="py-2.5">
                    <SlaBadge deadlineAt={t.deadlineAt} status={t.status} escalatedLevel={t.escalatedLevel} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {/* Task Detail Modal (Full Lifecycle: Priority, Ownership, Delegation, Review, Approval, Execution) */}
      <Modal
        open={Boolean(selectedTask)}
        onClose={() => setSelectedTask(null)}
        title={selectedTask?.title || ''}
        subtitle={
          selectedTask
            ? `${selectedTask.department} · Owner: ${selectedTask.ownerName}${selectedTask.milestoneTitle ? ` · Milestone: ${selectedTask.milestoneTitle}` : ''}`
            : ''
        }
        maxWidth="max-w-3xl"
      >
        {selectedTask && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center gap-2">
              <QuadrantBadge quadrant={selectedTask.quadrant} />
              <DepartmentBadge department={selectedTask.department} />
              <SlaBadge
                deadlineAt={selectedTask.deadlineAt}
                status={selectedTask.status}
                escalatedLevel={selectedTask.escalatedLevel}
              />
              {selectedTask.requiresApproval && <ApprovalBadge status={selectedTask.approvalStatus} />}
            </div>

            {selectedTask.description && (
              <p className="text-sm text-[var(--muted-foreground)] leading-relaxed">
                {selectedTask.description}
              </p>
            )}

            {/* Status & Quadrant Controls */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 rounded-xl bg-[var(--secondary)]/45 border border-[var(--border)]">
              <div>
                <label className="block text-[11px] font-semibold uppercase text-[var(--muted-foreground)] mb-1">
                  Execution Status
                </label>
                <Select
                  value={selectedTask.status}
                  onChange={(e) => void handleUpdateStatus(selectedTask.id, e.target.value as TaskStatus)}
                >
                  <option value="backlog">Backlog</option>
                  <option value="in_progress">In Progress</option>
                  <option value="in_review">In Review</option>
                  <option value="blocked">Blocked</option>
                  <option value="completed">Completed</option>
                </Select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold uppercase text-[var(--muted-foreground)] mb-1">
                  Eisenhower Quadrant
                </label>
                <Select
                  value={selectedTask.quadrant}
                  onChange={(e) => void handleMoveQuadrant(selectedTask.id, e.target.value as Quadrant)}
                >
                  {QUADRANT_ORDER.map((q) => (
                    <option key={q} value={q}>
                      {QUADRANT_META[q].label} ({QUADRANT_META[q].subtitle})
                    </option>
                  ))}
                </Select>
              </div>
            </div>

            {/* Delegation Section */}
            <div className="p-3.5 rounded-xl border border-[var(--border)] space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-bold uppercase tracking-wider flex items-center gap-1.5">
                  <Forward className="w-3.5 h-3.5" /> Ownership & Delegation
                </h4>
                <span className="text-[11px] text-[var(--muted-foreground)]">
                  Delegation status: <strong>{selectedTask.delegationStatus.replace('_', ' ')}</strong>
                </span>
              </div>

              {selectedTask.delegationNote && (
                <p className="text-xs bg-[var(--secondary)]/60 p-2.5 rounded-lg">
                  Brief from {selectedTask.delegatedByName || 'Manager'}: “{selectedTask.delegationNote}”
                </p>
              )}

              {selectedTask.delegationStatus === 'pending_acceptance' &&
                selectedTask.ownerId === user?.id && (
                  <div className="flex items-center gap-2">
                    <Button
                      size="sm"
                      onClick={() => void handleRespondDelegation(selectedTask.id, 'accepted')}
                    >
                      Accept Ownership & Start
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() =>
                        void handleRespondDelegation(selectedTask.id, 'clarification_needed')
                      }
                    >
                      Request Clarification
                    </Button>
                  </div>
                )}

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                <div className="sm:col-span-5">
                  <Select
                    value={delegateOwnerId}
                    onChange={(e) => setDelegateOwnerId(e.target.value)}
                  >
                    {staff
                      .filter((s) => s.active)
                      .map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.fullName} ({s.jobTitle})
                        </option>
                      ))}
                  </Select>
                </div>
                <div className="sm:col-span-5">
                  <Input
                    placeholder="Delegation brief / expectations..."
                    value={delegateNote}
                    onChange={(e) => setDelegateNote(e.target.value)}
                  />
                </div>
                <div className="sm:col-span-2">
                  <Button
                    variant="secondary"
                    className="w-full"
                    onClick={() => void handleDelegate(selectedTask.id)}
                  >
                    Delegate
                  </Button>
                </div>
              </div>
            </div>

            {/* Checklist / Subtasks */}
            <div className="p-3.5 rounded-xl border border-[var(--border)] space-y-2.5">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-bold uppercase tracking-wider flex items-center gap-1.5">
                  <CheckSquare className="w-3.5 h-3.5" /> Execution Checklist ({selectedTask.progress}%)
                </h4>
              </div>
              <div className="space-y-1.5">
                {selectedTask.checklist.map((item) => (
                  <label
                    key={item.id}
                    className="flex items-center gap-2.5 text-sm p-2 rounded-lg hover:bg-[var(--secondary)]/50 cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={item.done}
                      onChange={() => void handleToggleChecklistItem(selectedTask, item.id)}
                    />
                    <span className={item.done ? 'line-through text-[var(--muted-foreground)]' : ''}>
                      {item.text}
                    </span>
                  </label>
                ))}
              </div>
              <div className="flex gap-2">
                <Input
                  placeholder="Add execution step..."
                  value={newChecklistText}
                  onChange={(e) => setNewChecklistText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleAddChecklistItem(selectedTask);
                    }
                  }}
                />
                <Button variant="secondary" onClick={() => void handleAddChecklistItem(selectedTask)}>
                  Add Step
                </Button>
              </div>
            </div>

            {/* Linked Google Doc & Approval Gate */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[var(--border)]">
              <div className="flex items-center gap-2">
                {selectedTask.linkedDocUrl && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      setPreviewDoc({ title: selectedTask.title, url: selectedTask.linkedDocUrl! })
                    }
                  >
                    <Eye className="w-3.5 h-3.5" /> Preview Linked Doc
                  </Button>
                )}
                {selectedTask.approvalStatus !== 'pending' &&
                  selectedTask.approvalStatus !== 'approved' && (
                    <Button size="sm" onClick={() => void handleSubmitTaskApproval(selectedTask)}>
                      <Send className="w-3.5 h-3.5" /> Submit for Manager Approval
                    </Button>
                  )}
                {selectedTask.approvalStatus === 'approved' && (
                  <span className="inline-flex items-center gap-1 text-xs text-emerald-500 font-medium">
                    <ShieldCheck className="w-4 h-4" /> Completion Sign-off Approved
                  </span>
                )}
              </div>

              <Button
                variant="ghost"
                size="sm"
                className="text-red-500 hover:text-red-500"
                onClick={() => void handleDeleteTask(selectedTask.id)}
              >
                <Trash2 className="w-3.5 h-3.5" /> Delete Task
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Create Task Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Create Priority Task (Eisenhower Matrix)"
        subtitle="Classify Urgency vs Importance to automatically place work into Q1–Q4 and trigger notifications"
      >
        <form onSubmit={handleCreateTask} className="space-y-4">
          <div>
            <label className="block text-xs font-medium mb-1">Task Title *</label>
            <Input
              placeholder="e.g. Audit Saturday PT Schedule & Zone Capacity"
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              required
            />
          </div>

          <div>
            <label className="block text-xs font-medium mb-1">Description / Expected Deliverable</label>
            <Textarea
              rows={2}
              placeholder="Clear definition of done..."
              value={newDesc}
              onChange={(e) => setNewDesc(e.target.value)}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 rounded-xl bg-[var(--secondary)]/50 border border-[var(--border)]">
            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={newUrgent}
                onChange={(e) => setNewUrgent(e.target.checked)}
                className="mt-0.5"
              />
              <div>
                <p className="text-xs font-semibold">Urgent (Time-Sensitive)</p>
                <p className="text-[11px] text-[var(--muted-foreground)]">Needs immediate attention or tight SLA</p>
              </div>
            </label>
            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={newImportant}
                onChange={(e) => setNewImportant(e.target.checked)}
                className="mt-0.5"
              />
              <div>
                <p className="text-xs font-semibold">Important (High Impact)</p>
                <p className="text-[11px] text-[var(--muted-foreground)]">Drives revenue, safety, SOPs, or milestones</p>
              </div>
            </label>
            <div className="sm:col-span-2 flex items-center justify-between pt-2 border-t border-[var(--border)]">
              <span className="text-xs text-[var(--muted-foreground)]">Computed Eisenhower Quadrant:</span>
              <QuadrantBadge
                quadrant={
                  newUrgent && newImportant
                    ? 'Q1'
                    : !newUrgent && newImportant
                      ? 'Q2'
                      : newUrgent && !newImportant
                        ? 'Q3'
                        : 'Q4'
                }
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">Department</label>
              <Select
                value={newDept}
                onChange={(e) => setNewDept(e.target.value as InzanDepartment)}
              >
                {INZAN_DEPARTMENTS.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Assign / Delegate Owner</label>
              <Select value={newOwnerId} onChange={(e) => setNewOwnerId(e.target.value)}>
                {staff
                  .filter((s) => s.active)
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.fullName} ({s.jobTitle})
                    </option>
                  ))}
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">Deadline (SLA Escalation Anchor)</label>
              <Input
                type="datetime-local"
                value={newDeadline}
                onChange={(e) => setNewDeadline(e.target.value)}
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Link to Milestone</label>
              <Select value={newMilestoneId} onChange={(e) => setNewMilestoneId(e.target.value)}>
                <option value="">No milestone</option>
                {milestones.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.title} ({m.department})
                  </option>
                ))}
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">Delegation Note (if delegating)</label>
              <Input
                placeholder="Expectations / handoff brief"
                value={newDelegationNote}
                onChange={(e) => setNewDelegationNote(e.target.value)}
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Linked Google Doc / Form URL</label>
              <Input
                placeholder="https://docs.google.com/..."
                value={newDocUrl}
                onChange={(e) => setNewDocUrl(e.target.value)}
              />
            </div>
          </div>

          <div className="p-3 rounded-xl border border-[var(--border)] flex flex-wrap items-center justify-between gap-3">
            <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
              <input
                type="checkbox"
                checked={newRequiresApproval}
                onChange={(e) => setNewRequiresApproval(e.target.checked)}
              />
              Require manager approval before marking Completed
            </label>
            {newRequiresApproval && (
              <div className="w-60">
                <Select value={newApproverId} onChange={(e) => setNewApproverId(e.target.value)}>
                  <option value="">Auto-select supervisor</option>
                  {staff
                    .filter((s) => s.active)
                    .map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.fullName} ({s.jobTitle})
                      </option>
                    ))}
                </Select>
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={creating}>
              {creating ? 'Creating...' : 'Create Task'}
            </Button>
          </div>
        </form>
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
