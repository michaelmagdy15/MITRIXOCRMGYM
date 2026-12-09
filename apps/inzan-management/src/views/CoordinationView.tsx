import React, { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import {
  ArrowRight,
  CalendarRange,
  CheckSquare,
  DollarSign,
  Eye,
  GitBranch,
  Megaphone,
  Plus,
  Trash2,
} from 'lucide-react';
import { INZAN_DEPARTMENTS, type InzanDepartment } from '@shared/inzanOrg';
import type { CoordinationItem, CoordinationStatus, CoordinationTrack } from '@shared/types';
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
  Select,
  Textarea,
  cn,
} from '../components/ui';

const TRACKS: Array<{
  id: CoordinationTrack;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  subtitle: string;
}> = [
  {
    id: 'workflow',
    label: 'Interdepartmental Workflows',
    icon: GitBranch,
    subtitle: 'Structured SLA handoffs between Sales, Experience, Fitness & Operations',
  },
  {
    id: 'social_media',
    label: 'Social Media',
    icon: Megaphone,
    subtitle: 'Reels, shoots, captions, Google Drive creative links & approval pipeline',
  },
  {
    id: 'bookings',
    label: 'Bookings & Events',
    icon: CalendarRange,
    subtitle: 'Zone reservations, drone shoots, community events & setup checklists',
  },
  {
    id: 'finance_ops',
    label: 'Finance & Ops Requests',
    icon: DollarSign,
    subtitle: 'Procurement quotes, equipment maintenance budgets & Finance/GM sign-off',
  },
];

export function CoordinationView() {
  const { user, staff, refreshSession } = useAuth();
  const [track, setTrack] = useState<CoordinationTrack>('workflow');
  const [department, setDepartment] = useState('all');
  const [items, setItems] = useState<CoordinationItem[]>([]);
  const [loading, setLoading] = useState(true);

  const [createOpen, setCreateOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [sourceDept, setSourceDept] = useState<InzanDepartment>(user?.department || 'Marketing');
  const [targetDept, setTargetDept] = useState<InzanDepartment>('Operations');
  const [ownerId, setOwnerId] = useState('');
  const [approverId, setApproverId] = useState('');
  const [priority, setPriority] = useState<'low' | 'medium' | 'high' | 'urgent'>('high');
  const [dueAt, setDueAt] = useState('');
  const [linkedDocUrl, setLinkedDocUrl] = useState('');

  // Track-specific metadata
  const [platform, setPlatform] = useState('Instagram Reels / TikTok');
  const [publishDate, setPublishDate] = useState('');
  const [spaceZone, setSpaceZone] = useState('Main Turf & Recovery Zone');
  const [eventWindow, setEventWindow] = useState('');
  const [budgetEgp, setBudgetEgp] = useState('');
  const [vendor, setVendor] = useState('');
  const [saving, setSaving] = useState(false);

  const [previewDoc, setPreviewDoc] = useState<{ title: string; url: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getCoordination({ track, department });
      setItems(res.items);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed loading coordination items');
    } finally {
      setLoading(false);
    }
  }, [track, department]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const metadata: Record<string, string | number | boolean | null> = {};
      if (track === 'social_media') {
        metadata.platform = platform;
        metadata.publishDate = publishDate;
      } else if (track === 'bookings') {
        metadata.spaceZone = spaceZone;
        metadata.eventWindow = eventWindow;
      } else if (track === 'finance_ops') {
        metadata.budgetEgp = budgetEgp ? Number(budgetEgp) : null;
        metadata.vendor = vendor;
      }

      await api.createCoordination({
        track,
        title,
        description,
        sourceDepartment: sourceDept,
        targetDepartment: targetDept,
        ownerId: ownerId || null,
        approverId: approverId || null,
        priority,
        dueAt: dueAt ? new Date(dueAt).toISOString() : null,
        metadata,
        linkedDocUrl: linkedDocUrl.trim() || null,
      });
      toast.success('Coordination request created');
      setCreateOpen(false);
      setTitle('');
      setDescription('');
      setLinkedDocUrl('');
      await Promise.all([load(), refreshSession()]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed creating item');
    } finally {
      setSaving(false);
    }
  };

  const handleStatusChange = async (id: string, status: CoordinationStatus) => {
    try {
      const res = await api.updateCoordination(id, { status });
      setItems((prev) => prev.map((i) => (i.id === id ? res.item : i)));
      toast.success(`Status updated to ${status.replace('_', ' ')}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not update status');
    }
  };

  const handleSpawnTask = async (item: CoordinationItem) => {
    try {
      const res = await api.createTaskFromCoordination(item.id, {
        ownerId: item.ownerId || undefined,
      });
      setItems((prev) => prev.map((i) => (i.id === item.id ? res.item : i)));
      toast.success('Executable task created in Eisenhower Matrix');
      await refreshSession();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not create linked task');
    }
  };

  const handleDelete = async (id: string) => {
    if (!window.confirm('Delete this coordination record?')) return;
    try {
      await api.deleteCoordination(id);
      toast.success('Removed');
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Delete failed');
    }
  };

  const currentTrackMeta = TRACKS.find((t) => t.id === track)!;

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg sm:text-xl font-bold tracking-tight">Cross-Department Coordination Hub</h2>
          <p className="text-xs text-[var(--muted-foreground)] mt-0.5">
            {currentTrackMeta.subtitle}
          </p>
        </div>
        <Button onClick={() => setCreateOpen(true)} className="w-full sm:w-auto shrink-0">
          <Plus className="w-4 h-4" /> New {currentTrackMeta.label.split(' ')[0]} Item
        </Button>
      </div>

      {/* 4 Track Tabs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-2.5">
        {TRACKS.map((t) => {
          const Icon = t.icon;
          const active = track === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTrack(t.id)}
              className={cn(
                'p-3 sm:p-3.5 rounded-xl border text-left transition cursor-pointer flex items-center gap-2 sm:gap-3',
                active
                  ? 'bg-[var(--primary)] text-[var(--primary-foreground)] border-transparent shadow-sm'
                  : 'bg-[var(--card)] border-[var(--border)] hover:bg-[var(--secondary)]/50'
              )}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="text-xs font-semibold leading-tight">{t.label}</span>
            </button>
          );
        })}
      </div>

      <div className="flex items-center gap-3">
        <div className="w-full sm:w-52">
          <Select value={department} onChange={(e) => setDepartment(e.target.value)}>
            <option value="all">All 7 Departments</option>
            {INZAN_DEPARTMENTS.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </Select>
        </div>
      </div>

      {loading ? (
        <Card className="p-8 text-center text-xs text-[var(--muted-foreground)]">Loading coordination items...</Card>
      ) : items.length === 0 ? (
        <Card className="p-10 text-center space-y-2">
          <GitBranch className="w-8 h-8 mx-auto text-[var(--muted-foreground)] opacity-60" />
          <p className="text-sm font-semibold">No items in {currentTrackMeta.label}</p>
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {items.map((item) => (
            <Card key={item.id} className="p-4 space-y-3 flex flex-col justify-between">
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs">
                    <DepartmentBadge department={item.sourceDepartment} />
                    <ArrowRight className="w-3.5 h-3.5 text-[var(--muted-foreground)]" />
                    <DepartmentBadge department={item.targetDepartment} />
                  </div>
                  <Select
                    value={item.status}
                    onChange={(e) => void handleStatusChange(item.id, e.target.value as CoordinationStatus)}
                    className="h-7 text-xs w-36"
                  >
                    <option value="requested">Requested</option>
                    <option value="in_progress">In Progress</option>
                    <option value="needs_approval">Needs Approval</option>
                    <option value="approved">Approved</option>
                    <option value="scheduled">Scheduled</option>
                    <option value="completed">Completed</option>
                    <option value="rejected">Rejected</option>
                  </Select>
                </div>

                <h3 className="text-base font-semibold">{item.title}</h3>
                {item.description && (
                  <p className="text-xs text-[var(--muted-foreground)]">{item.description}</p>
                )}

                {Object.keys(item.metadata).length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 p-2.5 rounded-lg bg-[var(--secondary)]/55 text-xs">
                    {Object.entries(item.metadata).map(([k, v]) =>
                      v !== null && v !== '' ? (
                        <div key={k}>
                          <span className="text-[10px] uppercase text-[var(--muted-foreground)] block">
                            {k.replace(/([A-Z])/g, ' $1')}
                          </span>
                          <span className="font-medium">{String(v)}</span>
                        </div>
                      ) : null
                    )}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  <ApprovalBadge status={item.approvalStatus} />
                  <span className="text-[11px] text-[var(--muted-foreground)]">
                    Priority: <strong className="uppercase">{item.priority}</strong>
                  </span>
                  {item.ownerName && (
                    <span className="text-[11px] text-[var(--muted-foreground)]">
                      Owner: <strong className="text-[var(--foreground)]">{item.ownerName}</strong>
                    </span>
                  )}
                </div>
              </div>

              <div className="pt-3 border-t border-[var(--border)] flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  {item.linkedDocUrl && (
                    <Button
                      variant="outline"
                      size="xs"
                      onClick={() => setPreviewDoc({ title: item.title, url: item.linkedDocUrl! })}
                    >
                      <Eye className="w-3.5 h-3.5" /> Brief / Assets
                    </Button>
                  )}
                  {!item.linkedTaskId ? (
                    <Button size="xs" variant="secondary" onClick={() => void handleSpawnTask(item)}>
                      <CheckSquare className="w-3.5 h-3.5" /> Spawn Task
                    </Button>
                  ) : (
                    <span className="text-[11px] font-medium text-emerald-500">Task Linked</span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => void handleDelete(item.id)}
                  className="p-1.5 rounded-md text-[var(--muted-foreground)] hover:text-red-500 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </Card>
          ))}
        </div>
      )}

      {/* Create Coordination Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title={`Create ${currentTrackMeta.label} Request`}
      >
        <form onSubmit={handleCreate} className="space-y-4">
          <div>
            <label className="block text-xs font-medium mb-1">Title *</label>
            <Input value={title} onChange={(e) => setTitle(e.target.value)} required />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Details / Handoff Requirements</label>
            <Textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">Source Department</label>
              <Select
                value={sourceDept}
                onChange={(e) => setSourceDept(e.target.value as InzanDepartment)}
              >
                {INZAN_DEPARTMENTS.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Target Department</label>
              <Select
                value={targetDept}
                onChange={(e) => setTargetDept(e.target.value as InzanDepartment)}
              >
                {INZAN_DEPARTMENTS.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </Select>
            </div>
          </div>

          {track === 'social_media' && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium mb-1">Platform / Format</label>
                <Input value={platform} onChange={(e) => setPlatform(e.target.value)} />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Target Publish Window</label>
                <Input
                  placeholder="e.g. Friday 18:00 Cairo"
                  value={publishDate}
                  onChange={(e) => setPublishDate(e.target.value)}
                />
              </div>
            </div>
          )}

          {track === 'bookings' && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium mb-1">Space / Zone</label>
                <Input value={spaceZone} onChange={(e) => setSpaceZone(e.target.value)} />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Event Window</label>
                <Input
                  placeholder="e.g. Saturday 06:00-08:00 AM"
                  value={eventWindow}
                  onChange={(e) => setEventWindow(e.target.value)}
                />
              </div>
            </div>
          )}

          {track === 'finance_ops' && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium mb-1">Estimated Budget (EGP)</label>
                <Input
                  type="number"
                  placeholder="25000"
                  value={budgetEgp}
                  onChange={(e) => setBudgetEgp(e.target.value)}
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Vendor / Supplier</label>
                <Input value={vendor} onChange={(e) => setVendor(e.target.value)} />
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">Target Owner</label>
              <Select value={ownerId} onChange={(e) => setOwnerId(e.target.value)}>
                <option value="">Auto-pick dept lead</option>
                {staff
                  .filter((s) => s.active)
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.fullName}
                    </option>
                  ))}
              </Select>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Require Approval From</label>
              <Select value={approverId} onChange={(e) => setApproverId(e.target.value)}>
                <option value="">No sign-off needed</option>
                {staff
                  .filter((s) => s.active)
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.fullName} ({s.jobTitle})
                    </option>
                  ))}
              </Select>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Priority</label>
              <Select
                value={priority}
                onChange={(e) => setPriority(e.target.value as 'low' | 'medium' | 'high' | 'urgent')}
              >
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
                <option value="urgent">Urgent</option>
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">Due Date</label>
              <Input type="datetime-local" value={dueAt} onChange={(e) => setDueAt(e.target.value)} />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Google Drive / Doc Brief URL</label>
              <Input
                placeholder="https://drive.google.com/..."
                value={linkedDocUrl}
                onChange={(e) => setLinkedDocUrl(e.target.value)}
              />
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? 'Submitting...' : 'Create Request'}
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
