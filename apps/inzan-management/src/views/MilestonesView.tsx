import React, { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Calendar, ChevronDown, ChevronUp, Eye, Plus, Target, Trash2 } from 'lucide-react';
import { INZAN_DEPARTMENTS, type InzanDepartment } from '@shared/inzanOrg';
import type { DocumentRecord, Milestone, MilestoneStatus, TaskItem } from '@shared/types';
import { useAuth } from '../context/AuthContext';
import { api } from '../lib/api';
import { GoogleEmbedModal } from '../components/GoogleEmbedModal';
import {
  Button,
  Card,
  DepartmentBadge,
  Input,
  Modal,
  QuadrantBadge,
  Select,
  Textarea,
  cn,
} from '../components/ui';

export function MilestonesView() {
  const { user, staff } = useAuth();
  const [department, setDepartment] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [milestones, setMilestones] = useState<Milestone[]>([]);
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [docs, setDocs] = useState<DocumentRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [formDept, setFormDept] = useState<InzanDepartment>(user?.department || 'Executive');
  const [ownerId, setOwnerId] = useState(user?.id || '');
  const [linkedDocId, setLinkedDocId] = useState('');
  const [targetDate, setTargetDate] = useState('');
  const [saving, setSaving] = useState(false);

  const [quickTaskMs, setQuickTaskMs] = useState<Milestone | null>(null);
  const [quickTaskTitle, setQuickTaskTitle] = useState('');
  const [quickTaskOwnerId, setQuickTaskOwnerId] = useState('');
  const [quickTaskQuadrant, setQuickTaskQuadrant] = useState<'Q1' | 'Q2' | 'Q3' | 'Q4'>('Q2');

  const [previewDoc, setPreviewDoc] = useState<{ title: string; url: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [msRes, taskRes, docRes] = await Promise.all([
        api.getMilestones({ department, status: statusFilter }),
        api.getTasks(),
        api.getDocuments(),
      ]);
      setMilestones(msRes.milestones);
      setTasks(taskRes.tasks);
      setDocs(docRes.documents);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed loading milestones');
    } finally {
      setLoading(false);
    }
  }, [department, statusFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (user && !ownerId) setOwnerId(user.id);
  }, [user, ownerId]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.createMilestone({
        title,
        description,
        department: formDept,
        ownerId: ownerId || user?.id,
        linkedDocumentId: linkedDocId || null,
        targetDate,
      });
      toast.success('Milestone created');
      setCreateOpen(false);
      setTitle('');
      setDescription('');
      setTargetDate('');
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not create milestone');
    } finally {
      setSaving(false);
    }
  };

  const handleStatusChange = async (id: string, status: MilestoneStatus) => {
    try {
      const res = await api.updateMilestone(id, { status });
      setMilestones((prev) => prev.map((m) => (m.id === id ? res.milestone : m)));
      toast.success(`Milestone marked ${status.replace('_', ' ')}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed updating milestone');
    }
  };

  const handleCreateLinkedTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickTaskMs || !quickTaskTitle.trim()) return;
    try {
      await api.createTask({
        title: quickTaskTitle,
        department: quickTaskMs.department,
        quadrant: quickTaskQuadrant,
        ownerId: quickTaskOwnerId || quickTaskMs.ownerId,
        milestoneId: quickTaskMs.id,
      });
      toast.success('Task linked to milestone');
      setQuickTaskMs(null);
      setQuickTaskTitle('');
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed adding task');
    }
  };

  const handleDelete = async (ms: Milestone) => {
    if (!window.confirm(`Delete milestone "${ms.title}"? Linked tasks will remain intact.`)) return;
    try {
      await api.deleteMilestone(ms.id);
      toast.success('Milestone removed');
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed deleting milestone');
    }
  };

  const statusBadge = (st: MilestoneStatus) => {
    switch (st) {
      case 'on_track':
        return 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border-emerald-500/30';
      case 'at_risk':
        return 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30';
      case 'delayed':
        return 'bg-red-500/15 text-red-600 dark:text-red-300 border-red-500/30';
      case 'completed':
        return 'bg-blue-500/15 text-blue-600 dark:text-blue-300 border-blue-500/30';
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg sm:text-xl font-bold tracking-tight">Plans & Milestone Tracker</h2>
          <p className="text-xs text-[var(--muted-foreground)] mt-0.5">
            Track strategic plans with live progress rolled up directly from linked Eisenhower tasks
          </p>
        </div>
        <Button onClick={() => setCreateOpen(true)} className="w-full sm:w-auto shrink-0">
          <Plus className="w-4 h-4" /> New Milestone
        </Button>
      </div>

      <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2.5 sm:gap-3">
        <div className="w-full sm:w-48">
          <Select value={department} onChange={(e) => setDepartment(e.target.value)}>
            <option value="all">All 7 Departments</option>
            {INZAN_DEPARTMENTS.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </Select>
        </div>
        <div className="w-full sm:w-44">
          <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="all">All Statuses</option>
            <option value="on_track">On Track</option>
            <option value="at_risk">At Risk</option>
            <option value="delayed">Delayed</option>
            <option value="completed">Completed</option>
          </Select>
        </div>
      </div>

      {loading ? (
        <Card className="p-8 text-center text-xs text-[var(--muted-foreground)]">Loading milestones...</Card>
      ) : milestones.length === 0 ? (
        <Card className="p-10 text-center space-y-2">
          <Target className="w-8 h-8 mx-auto text-[var(--muted-foreground)] opacity-60" />
          <p className="text-sm font-semibold">No milestones found</p>
          <p className="text-xs text-[var(--muted-foreground)]">
            Create a strategic plan milestone and link department tasks to track execution automatically.
          </p>
        </Card>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {milestones.map((ms) => {
            const linkedTasks = tasks.filter((t) => t.milestoneId === ms.id);
            const isExpanded = expandedId === ms.id;

            return (
              <Card key={ms.id} className="p-5 space-y-3.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <DepartmentBadge department={ms.department} />
                    <span className={cn('px-2 py-0.5 text-[11px] font-medium rounded-full border', statusBadge(ms.status))}>
                      {ms.status.replace('_', ' ')}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <Select
                      value={ms.status}
                      onChange={(e) => void handleStatusChange(ms.id, e.target.value as MilestoneStatus)}
                      className="h-9 sm:h-7 text-xs w-28 sm:w-32"
                    >
                      <option value="on_track">On Track</option>
                      <option value="at_risk">At Risk</option>
                      <option value="delayed">Delayed</option>
                      <option value="completed">Completed</option>
                    </Select>
                    <button
                      type="button"
                      onClick={() => void handleDelete(ms)}
                      className="p-1.5 rounded-md text-[var(--muted-foreground)] hover:text-red-500 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div>
                  <h3 className="text-base font-semibold">{ms.title}</h3>
                  {ms.description && (
                    <p className="text-xs text-[var(--muted-foreground)] mt-1">{ms.description}</p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium">{ms.computedProgress}% Complete</span>
                    <span className="text-[var(--muted-foreground)]">
                      {ms.completedTasks}/{ms.totalTasks} linked tasks · Target{' '}
                      <strong className="text-[var(--foreground)]">{ms.targetDate}</strong>
                    </span>
                  </div>
                  <div className="w-full h-2 rounded-full bg-[var(--secondary)] overflow-hidden">
                    <div
                      className="h-full bg-blue-500 rounded-full transition-all"
                      style={{ width: `${ms.computedProgress}%` }}
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--border)] text-xs">
                  <span className="text-[var(--muted-foreground)] flex items-center gap-1">
                    <Calendar className="w-3.5 h-3.5" /> Owner: {ms.ownerName}
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {ms.linkedDocumentUrl && (
                      <Button
                        variant="outline"
                        size="xs"
                        onClick={() =>
                          setPreviewDoc({
                            title: ms.linkedDocumentTitle || ms.title,
                            url: ms.linkedDocumentUrl!,
                          })
                        }
                      >
                        <Eye className="w-3.5 h-3.5" /> Plan Doc
                      </Button>
                    )}
                    <Button
                      variant="secondary"
                      size="xs"
                      onClick={() => {
                        setQuickTaskMs(ms);
                        setQuickTaskOwnerId(ms.ownerId);
                      }}
                    >
                      <Plus className="w-3.5 h-3.5" /> Add Task
                    </Button>
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() => setExpandedId(isExpanded ? null : ms.id)}
                    >
                      {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                      Tasks ({linkedTasks.length})
                    </Button>
                  </div>
                </div>

                {isExpanded && (
                  <div className="pt-2 space-y-1.5 border-t border-[var(--border)]">
                    {linkedTasks.length === 0 ? (
                      <p className="text-xs text-[var(--muted-foreground)]">No tasks linked yet.</p>
                    ) : (
                      linkedTasks.map((t) => (
                        <div
                          key={t.id}
                          className="flex items-center justify-between gap-2 p-2 rounded-lg bg-[var(--secondary)]/50 text-xs"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <QuadrantBadge quadrant={t.quadrant} />
                            <span className={cn('truncate', t.status === 'completed' && 'line-through text-[var(--muted-foreground)]')}>
                              {t.title}
                            </span>
                          </div>
                          <span className="text-[11px] text-[var(--muted-foreground)] shrink-0">
                            {t.ownerName} · {t.status.replace('_', ' ')}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}

      {/* New Milestone Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Create Strategic Plan Milestone"
        maxWidth="max-w-lg"
      >
        <form onSubmit={handleCreate} className="space-y-4">
          <div>
            <label className="block text-xs font-medium mb-1">Milestone Title *</label>
            <Input
              placeholder="e.g. Q1 Coach Certification & Assessment Rollout"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              required
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Objective & Definition of Success</label>
            <Textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">Department</label>
              <Select
                value={formDept}
                onChange={(e) => setFormDept(e.target.value as InzanDepartment)}
              >
                {INZAN_DEPARTMENTS.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Owner</label>
              <Select value={ownerId} onChange={(e) => setOwnerId(e.target.value)}>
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
              <label className="block text-xs font-medium mb-1">Target Date *</label>
              <Input
                type="date"
                value={targetDate}
                onChange={(e) => setTargetDate(e.target.value)}
                required
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Linked Plan / Doc</label>
              <Select value={linkedDocId} onChange={(e) => setLinkedDocId(e.target.value)}>
                <option value="">None</option>
                {docs.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.title}
                  </option>
                ))}
              </Select>
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? 'Creating...' : 'Create Milestone'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Quick Linked Task Modal */}
      <Modal
        open={Boolean(quickTaskMs)}
        onClose={() => setQuickTaskMs(null)}
        title={`Add Linked Task → ${quickTaskMs?.title || ''}`}
        maxWidth="max-w-md"
      >
        <form onSubmit={handleCreateLinkedTask} className="space-y-3.5">
          <div>
            <label className="block text-xs font-medium mb-1">Task Title *</label>
            <Input
              value={quickTaskTitle}
              onChange={(e) => setQuickTaskTitle(e.target.value)}
              placeholder="Deliverable supporting this milestone..."
              required
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">Quadrant</label>
              <Select
                value={quickTaskQuadrant}
                onChange={(e) => setQuickTaskQuadrant(e.target.value as 'Q1' | 'Q2' | 'Q3' | 'Q4')}
              >
                <option value="Q1">Q1 · Do First</option>
                <option value="Q2">Q2 · Schedule</option>
                <option value="Q3">Q3 · Delegate</option>
                <option value="Q4">Q4 · Backlog</option>
              </Select>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Owner</label>
              <Select
                value={quickTaskOwnerId}
                onChange={(e) => setQuickTaskOwnerId(e.target.value)}
              >
                {staff
                  .filter((s) => s.active)
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.fullName}
                    </option>
                  ))}
              </Select>
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setQuickTaskMs(null)}>
              Cancel
            </Button>
            <Button type="submit">Add Linked Task</Button>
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
