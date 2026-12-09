import React, { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import {
  CalendarClock,
  CheckCircle2,
  ClipboardList,
  ExternalLink,
  Eye,
  Plus,
  Sparkles,
  Users,
  Video,
} from 'lucide-react';
import type { Quadrant } from '@shared/eisenhower';
import { INZAN_DEPARTMENTS, type InzanDepartment } from '@shared/inzanOrg';
import type { AttendanceStatus, Meeting, MeetingActionItem, MeetingStatus } from '@shared/types';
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

export function MeetingsView() {
  const { user, staff, refreshSession } = useAuth();
  const [meetings, setMeetings] = useState<Meeting[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<'prep' | 'attendance' | 'minutes'>('prep');
  const [loading, setLoading] = useState(true);

  const [createOpen, setCreateOpen] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newDept, setNewDept] = useState<InzanDepartment>(user?.department || 'Executive');
  const [newScheduledAt, setNewScheduledAt] = useState('');
  const [newDuration, setNewDuration] = useState(45);
  const [newLocation, setNewLocation] = useState('INZAN Boardroom');
  const [newMeetUrl, setNewMeetUrl] = useState('');
  const [inviteeIds, setInviteeIds] = useState<string[]>([]);
  const [agendaText, setAgendaText] = useState('');
  const [prepDocTitle, setPrepDocTitle] = useState('');
  const [prepDocUrl, setPrepDocUrl] = useState('');
  const [saving, setSaving] = useState(false);

  // Minutes editor state
  const [minutesDraft, setMinutesDraft] = useState('');
  const [decisionsDraft, setDecisionsDraft] = useState('');
  const [newActionTitle, setNewActionTitle] = useState('');
  const [newActionAssignee, setNewActionAssignee] = useState('');
  const [newActionDept, setNewActionDept] = useState<InzanDepartment>('Operations');
  const [newActionQuadrant, setNewActionQuadrant] = useState<Quadrant>('Q2');

  const [previewDoc, setPreviewDoc] = useState<{ title: string; url: string } | null>(null);
  const detailRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getMeetings();
      setMeetings(res.meetings);
      setSelectedId((prev) => prev || res.meetings[0]?.id || null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed loading meetings');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const activeMeeting = meetings.find((m) => m.id === selectedId) || meetings[0] || null;

  useEffect(() => {
    if (activeMeeting) {
      setMinutesDraft(activeMeeting.minutesSummary);
      setDecisionsDraft(activeMeeting.decisions.join('\n'));
      setNewActionDept(activeMeeting.department);
      setNewActionAssignee(user?.id || activeMeeting.organizerId);
    }
  }, [activeMeeting, user]);

  const handleToggleDepartmentInvite = (dept: InzanDepartment) => {
    const deptIds = staff.filter((s) => s.active && s.department === dept).map((s) => s.id);
    const allIncluded = deptIds.every((id) => inviteeIds.includes(id));
    if (allIncluded) {
      setInviteeIds((prev) => prev.filter((id) => !deptIds.includes(id)));
    } else {
      setInviteeIds((prev) => Array.from(new Set([...prev, ...deptIds])));
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const agenda = agendaText
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .map((topic) => ({ topic, durationMin: 15 }));
      const prepDocs = prepDocUrl.trim()
        ? [{ title: prepDocTitle.trim() || 'Meeting Pre-Read', url: prepDocUrl.trim() }]
        : [];
      const res = await api.createMeeting({
        title: newTitle,
        department: newDept,
        scheduledAt: new Date(newScheduledAt).toISOString(),
        durationMinutes: newDuration,
        location: newLocation,
        meetUrl: newMeetUrl,
        inviteeIds,
        agenda,
        prepDocs,
      });
      toast.success('Meeting scheduled and invitations dispatched');
      setCreateOpen(false);
      setNewTitle('');
      setAgendaText('');
      setPrepDocTitle('');
      setPrepDocUrl('');
      setSelectedId(res.meeting.id);
      await Promise.all([load(), refreshSession()]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed scheduling meeting');
    } finally {
      setSaving(false);
    }
  };

  const handleRsvp = async (status: 'confirmed' | 'tentative' | 'declined') => {
    if (!activeMeeting) return;
    try {
      const res = await api.rsvpMeeting(activeMeeting.id, status);
      setMeetings((prev) => prev.map((m) => (m.id === activeMeeting.id ? res.meeting : m)));
      toast.success(`RSVP updated: ${status}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'RSVP failed');
    }
  };

  const handleAttendanceChange = async (staffId: string, attendanceStatus: AttendanceStatus) => {
    if (!activeMeeting) return;
    try {
      const res = await api.updateMeetingAttendance(activeMeeting.id, [
        { staffId, attendanceStatus },
      ]);
      setMeetings((prev) => prev.map((m) => (m.id === activeMeeting.id ? res.meeting : m)));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed updating attendance');
    }
  };

  const handleToggleAgendaDone = async (agendaId: string) => {
    if (!activeMeeting) return;
    const nextAgenda = activeMeeting.agenda.map((a) =>
      a.id === agendaId ? { ...a, done: !a.done } : a
    );
    try {
      const res = await api.updateMeeting(activeMeeting.id, { agenda: nextAgenda });
      setMeetings((prev) => prev.map((m) => (m.id === activeMeeting.id ? res.meeting : m)));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not update agenda');
    }
  };

  const handleSaveMinutes = async (nextStatus?: MeetingStatus) => {
    if (!activeMeeting) return;
    try {
      const res = await api.updateMeeting(activeMeeting.id, {
        minutesSummary: minutesDraft,
        decisions: decisionsDraft
          .split('\n')
          .map((d) => d.trim())
          .filter(Boolean),
        status: nextStatus || activeMeeting.status,
      });
      setMeetings((prev) => prev.map((m) => (m.id === activeMeeting.id ? res.meeting : m)));
      toast.success('Meeting minutes & decisions saved');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save minutes');
    }
  };

  const handleAddActionItem = async () => {
    if (!activeMeeting || !newActionTitle.trim()) return;
    const nextItems: MeetingActionItem[] = [
      ...activeMeeting.actionItems,
      {
        id: `ai-${Date.now()}`,
        title: newActionTitle.trim(),
        assigneeId: newActionAssignee || user?.id || activeMeeting.organizerId,
        department: newActionDept,
        deadlineAt: null,
        quadrant: newActionQuadrant,
        convertedTaskId: null,
      },
    ];
    try {
      const res = await api.updateMeeting(activeMeeting.id, { actionItems: nextItems });
      setMeetings((prev) => prev.map((m) => (m.id === activeMeeting.id ? res.meeting : m)));
      setNewActionTitle('');
      toast.success('Action item added to minutes');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not add action item');
    }
  };

  const handleConvertActionItems = async () => {
    if (!activeMeeting) return;
    try {
      const res = await api.spawnMeetingTasks(activeMeeting.id);
      setMeetings((prev) => prev.map((m) => (m.id === activeMeeting.id ? res.meeting : m)));
      toast.success(
        res.createdTaskIds.length > 0
          ? `Converted ${res.createdTaskIds.length} action item(s) into Eisenhower Tasks`
          : 'All action items were already converted to tasks'
      );
      await refreshSession();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Conversion failed');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg sm:text-xl font-bold tracking-tight">Meetings Governance OS</h2>
          <p className="text-xs text-[var(--muted-foreground)] mt-0.5">
            Schedule · Invitation · Preparation · Confirmation (RSVP) · Attendance · Minutes-to-Delegated-Tasks
          </p>
        </div>
        <Button onClick={() => setCreateOpen(true)} className="w-full sm:w-auto shrink-0">
          <Plus className="w-4 h-4" /> Schedule Meeting
        </Button>
      </div>

      {loading ? (
        <Card className="p-8 text-center text-xs text-[var(--muted-foreground)]">Loading meetings...</Card>
      ) : meetings.length === 0 ? (
        <Card className="p-10 text-center space-y-2">
          <CalendarClock className="w-8 h-8 mx-auto text-[var(--muted-foreground)] opacity-60" />
          <p className="text-sm font-semibold">No meetings scheduled</p>
        </Card>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left list */}
          <div className="lg:col-span-4 space-y-2.5">
            {meetings.map((mtg) => {
              const confirmed = mtg.participants.filter((p) => p.rsvpStatus === 'confirmed').length;
              const isSelected = activeMeeting?.id === mtg.id;
              return (
                <Card
                  key={mtg.id}
                  className={cn(
                    'p-4 cursor-pointer transition space-y-2',
                    isSelected ? 'border-[var(--ring)] bg-[var(--secondary)]/45' : 'hover:border-[var(--ring)]/50'
                  )}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedId(mtg.id);
                      if (window.innerWidth < 1024) {
                        setTimeout(() => {
                          detailRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                        }, 50);
                      }
                    }}
                    className="w-full text-left space-y-1.5 cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <DepartmentBadge department={mtg.department} />
                      <span className="text-[11px] uppercase font-semibold text-[var(--muted-foreground)]">
                        {mtg.status}
                      </span>
                    </div>
                    <h3 className="text-sm font-semibold">{mtg.title}</h3>
                    <p className="text-xs text-[var(--muted-foreground)]">
                      {new Date(mtg.scheduledAt).toLocaleString(undefined, {
                        weekday: 'short',
                        month: 'short',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}{' '}
                      · {mtg.durationMinutes}m
                    </p>
                    <p className="text-[11px] text-[var(--muted-foreground)]">
                      {confirmed}/{mtg.participants.length} confirmed · {mtg.actionItems.length} action items
                    </p>
                  </button>
                </Card>
              );
            })}
          </div>

          {/* Right detail workspace */}
          {activeMeeting && (
            <div ref={detailRef} className="lg:col-span-8 scroll-mt-16">
              <Card className="p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-[var(--border)]">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <DepartmentBadge department={activeMeeting.department} />
                    <span className="text-xs px-2 py-0.5 rounded-full bg-[var(--secondary)] capitalize">
                      {activeMeeting.status}
                    </span>
                  </div>
                  <h3 className="text-lg font-bold">{activeMeeting.title}</h3>
                  <p className="text-xs text-[var(--muted-foreground)]">
                    Organizer: {activeMeeting.organizerName} · {activeMeeting.location} ·{' '}
                    {new Date(activeMeeting.scheduledAt).toLocaleString()}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {activeMeeting.meetUrl && (
                    <a
                      href={activeMeeting.meetUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium rounded-lg border border-[var(--border)] hover:bg-[var(--secondary)]"
                    >
                      <Video className="w-3.5 h-3.5" /> Join Meet <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                  <Button size="xs" variant="secondary" onClick={() => void handleRsvp('confirmed')}>
                    Confirm RSVP
                  </Button>
                  <Button size="xs" variant="outline" onClick={() => void handleRsvp('tentative')}>
                    Tentative
                  </Button>
                  <Button size="xs" variant="ghost" onClick={() => void handleRsvp('declined')}>
                    Decline
                  </Button>
                </div>
              </div>

              {/* Detail Sub-tabs */}
              <div className="flex flex-nowrap sm:flex-wrap gap-1.5 overflow-x-auto no-scrollbar border-b border-[var(--border)] pb-3 -mx-1 px-1">
                {(
                  [
                    ['prep', '1. Preparation & Agenda'],
                    ['attendance', `2. Confirmations & Attendance (${activeMeeting.participants.length})`],
                    ['minutes', `3. Minutes & Action Tasks (${activeMeeting.actionItems.length})`],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setDetailTab(id)}
                    className={cn(
                      'px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer whitespace-nowrap shrink-0',
                      detailTab === id
                        ? 'bg-[var(--primary)] text-[var(--primary-foreground)]'
                        : 'bg-[var(--secondary)]/60 text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {detailTab === 'prep' && (
                <div className="space-y-4">
                  <div>
                    <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--muted-foreground)] mb-2">
                      Pre-Read Preparation Documents
                    </h4>
                    {activeMeeting.prepDocs.length === 0 ? (
                      <p className="text-xs text-[var(--muted-foreground)]">No pre-read documents attached.</p>
                    ) : (
                      <div className="space-y-2">
                        {activeMeeting.prepDocs.map((doc, idx) => (
                          <div
                            key={idx}
                            className="flex items-center justify-between gap-2 p-3 rounded-xl border border-[var(--border)]"
                          >
                            <span className="text-sm font-medium">{doc.title}</span>
                            <Button
                              variant="outline"
                              size="xs"
                              onClick={() => setPreviewDoc({ title: doc.title, url: doc.url })}
                            >
                              <Eye className="w-3.5 h-3.5" /> Open Pre-Read
                            </Button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div>
                    <h4 className="text-xs font-bold uppercase tracking-wider text-[var(--muted-foreground)] mb-2">
                      Structured Agenda
                    </h4>
                    {activeMeeting.agenda.length === 0 ? (
                      <p className="text-xs text-[var(--muted-foreground)]">No agenda items added.</p>
                    ) : (
                      <div className="space-y-1.5">
                        {activeMeeting.agenda.map((ag) => (
                          <label
                            key={ag.id}
                            className="flex items-center justify-between gap-3 p-2.5 rounded-xl border border-[var(--border)] cursor-pointer hover:bg-[var(--secondary)]/40"
                          >
                            <span className="flex items-center gap-2.5 text-sm">
                              <input
                                type="checkbox"
                                checked={ag.done}
                                onChange={() => void handleToggleAgendaDone(ag.id)}
                              />
                              <span className={ag.done ? 'line-through text-[var(--muted-foreground)]' : ''}>
                                {ag.topic}
                              </span>
                            </span>
                            <span className="text-xs text-[var(--muted-foreground)]">
                              {ag.ownerName} · {ag.durationMin}m
                            </span>
                          </label>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {detailTab === 'attendance' && (
                <div className="overflow-x-auto -mx-1 px-1">
                  <table className="w-full min-w-[500px] text-sm">
                    <thead>
                      <tr className="border-b border-[var(--border)] text-left text-xs text-[var(--muted-foreground)]">
                        <th className="pb-2">Invitee</th>
                        <th className="pb-2">Department</th>
                        <th className="pb-2">RSVP Confirmation</th>
                        <th className="pb-2">Attendance Roll-Call</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border)]">
                      {activeMeeting.participants.map((p) => (
                        <tr key={p.id}>
                          <td className="py-2.5">
                            <p className="font-medium text-sm">{p.staffName}</p>
                            <p className="text-[11px] text-[var(--muted-foreground)]">{p.jobTitle}</p>
                          </td>
                          <td className="py-2.5">
                            {p.department && <DepartmentBadge department={p.department} />}
                          </td>
                          <td className="py-2.5 text-xs capitalize font-medium">{p.rsvpStatus}</td>
                          <td className="py-2.5">
                            <Select
                              value={p.attendanceStatus}
                              onChange={(e) =>
                                void handleAttendanceChange(p.staffId, e.target.value as AttendanceStatus)
                              }
                              className="h-7 text-xs w-32"
                            >
                              <option value="pending">Pending</option>
                              <option value="present">Present</option>
                              <option value="late">Late</option>
                              <option value="absent">Absent</option>
                              <option value="excused">Excused</option>
                            </Select>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {detailTab === 'minutes' && (
                <div className="space-y-4">
                  <div>
                    <label className="block text-xs font-semibold mb-1">Meeting Minutes Summary</label>
                    <Textarea
                      rows={3}
                      placeholder="Key discussion highlights, blockers raised, SLA agreements..."
                      value={minutesDraft}
                      onChange={(e) => setMinutesDraft(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">Decisions Locked (one per line)</label>
                    <Textarea
                      rows={2}
                      placeholder="Every new member gets PT assessment invite within 24h..."
                      value={decisionsDraft}
                      onChange={(e) => setDecisionsDraft(e.target.value)}
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button size="sm" onClick={() => void handleSaveMinutes()}>
                      Save Minutes & Decisions
                    </Button>
                    {activeMeeting.status !== 'completed' && (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => void handleSaveMinutes('completed')}
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" /> Save & Mark Completed
                      </Button>
                    )}
                  </div>

                  <div className="pt-3 border-t border-[var(--border)] space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h4 className="text-xs font-bold uppercase tracking-wider flex items-center gap-1.5">
                        <ClipboardList className="w-3.5 h-3.5" /> Action Items → Delegated Tasks
                      </h4>
                      <Button
                        size="xs"
                        onClick={() => void handleConvertActionItems()}
                        disabled={activeMeeting.actionItems.every((a) => Boolean(a.convertedTaskId))}
                      >
                        <Sparkles className="w-3.5 h-3.5" /> Convert Action Items to Tasks
                      </Button>
                    </div>

                    <div className="space-y-2">
                      {activeMeeting.actionItems.map((ai) => (
                        <div
                          key={ai.id}
                          className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl border border-[var(--border)] text-xs"
                        >
                          <div className="flex items-center gap-2">
                            <QuadrantBadge quadrant={ai.quadrant} />
                            <span className="font-medium text-sm">{ai.title}</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <DepartmentBadge department={ai.department} />
                            <span className="text-[var(--muted-foreground)]">{ai.assigneeName || 'Assigned'}</span>
                            {ai.convertedTaskId ? (
                              <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-500 font-semibold">
                                Converted to Task
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-500">
                                Pending Spawn
                              </span>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                      <div className="sm:col-span-5">
                        <Input
                          placeholder="New action item from meeting..."
                          value={newActionTitle}
                          onChange={(e) => setNewActionTitle(e.target.value)}
                        />
                      </div>
                      <div className="sm:col-span-3">
                        <Select
                          value={newActionAssignee}
                          onChange={(e) => setNewActionAssignee(e.target.value)}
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
                      <div className="sm:col-span-2">
                        <Select
                          value={newActionQuadrant}
                          onChange={(e) => setNewActionQuadrant(e.target.value as Quadrant)}
                        >
                          <option value="Q1">Q1</option>
                          <option value="Q2">Q2</option>
                          <option value="Q3">Q3</option>
                          <option value="Q4">Q4</option>
                        </Select>
                      </div>
                      <div className="sm:col-span-2">
                        <Button
                          variant="secondary"
                          className="w-full"
                          onClick={() => void handleAddActionItem()}
                        >
                          Add Item
                        </Button>
                      </div>
                    </div>
                  </div>
                </div>
              )}
              </Card>
            </div>
          )}
        </div>
      )}

      {/* Schedule Meeting Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Schedule Corporate Meeting"
        subtitle="Send invitations, attach Google Docs pre-reads, and prepare structured agenda"
      >
        <form onSubmit={handleCreate} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">Meeting Title *</label>
              <Input
                placeholder="e.g. Monthly Sales & Marketing Campaign Sync"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                required
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Lead Department</label>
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
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">Date & Time *</label>
              <Input
                type="datetime-local"
                value={newScheduledAt}
                onChange={(e) => setNewScheduledAt(e.target.value)}
                required
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Duration (min)</label>
              <Input
                type="number"
                value={newDuration}
                onChange={(e) => setNewDuration(Number(e.target.value))}
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Location</label>
              <Input value={newLocation} onChange={(e) => setNewLocation(e.target.value)} />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium mb-1">Google Meet URL (Optional)</label>
            <Input
              placeholder="https://meet.google.com/..."
              value={newMeetUrl}
              onChange={(e) => setNewMeetUrl(e.target.value)}
            />
          </div>

          <div className="p-3 rounded-xl border border-[var(--border)] space-y-2.5">
            <p className="text-xs font-semibold flex items-center gap-1.5">
              <Users className="w-3.5 h-3.5" /> Invite Departments or Individual Staff
            </p>
            <div className="flex flex-wrap gap-1.5">
              {INZAN_DEPARTMENTS.map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => handleToggleDepartmentInvite(d)}
                  className="px-2 py-1 text-[11px] rounded-md border border-[var(--border)] hover:bg-[var(--secondary)] cursor-pointer"
                >
                  + {d} Dept
                </button>
              ))}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-36 overflow-y-auto pt-1">
              {staff
                .filter((s) => s.active)
                .map((s) => (
                  <label key={s.id} className="flex items-center gap-2 text-xs cursor-pointer">
                    <input
                      type="checkbox"
                      checked={inviteeIds.includes(s.id)}
                      onChange={() =>
                        setInviteeIds((prev) =>
                          prev.includes(s.id) ? prev.filter((id) => id !== s.id) : [...prev, s.id]
                        )
                      }
                    />
                    <span className="truncate">
                      {s.fullName} ({s.department})
                    </span>
                  </label>
                ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium mb-1">Agenda Topics (one per line)</label>
            <Textarea
              rows={2}
              placeholder="Review Q1 escalations&#10;Confirm next week social calendar"
              value={agendaText}
              onChange={(e) => setAgendaText(e.target.value)}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">Pre-Read Doc Title</label>
              <Input
                placeholder="e.g. Monthly Campaign Brief"
                value={prepDocTitle}
                onChange={(e) => setPrepDocTitle(e.target.value)}
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Pre-Read Google URL</label>
              <Input
                placeholder="https://docs.google.com/..."
                value={prepDocUrl}
                onChange={(e) => setPrepDocUrl(e.target.value)}
              />
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? 'Scheduling...' : 'Schedule & Send Invites'}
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
