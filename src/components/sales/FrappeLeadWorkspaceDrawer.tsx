import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Calendar,
  CheckCircle2,
  CreditCard,
  ExternalLink,
  Footprints,
  Mail,
  MessageCircle,
  Phone,
  Pin,
  PinOff,
  Plus,
  Send,
  Sparkles,
  StickyNote,
  Target,
  User as UserIcon,
} from 'lucide-react';
import { toast } from 'sonner';
import type {
  Attendance,
  Client,
  ClientStatus,
  CRMComment,
  InteractionLog,
  InteractionOutcome,
  InteractionType,
  LeadSource,
  Payment,
  User,
} from '../../types';
import { isAssignableSalesUser } from '../../constants';
import { safeFormatDate } from '../../utils/dateUtils';
import { getEffectivePaymentCollected } from '../../utils/pricing';
import { openClickToCallModal } from '../../services/clickToCallService';
import { buildMemberProfileHref, handleSpaAnchorClick } from '../../utils/memberLink';
import {
  buildTemplateVariablesFromLead,
  renderSalesTemplate,
  type SalesMessageTemplate,
  type SalesPinnedNote,
  type SalesTask,
  type SalesTaskPriority,
} from '../../utils/frappeSalesSuite';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

export interface FrappeLeadWorkspaceDrawerProps {
  lead: Client | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  currentUser: User | null;
  users: User[];
  canSeeAllSalesNumbers: boolean;
  canAssignLeads: boolean;
  payments: Payment[];
  attendances: Attendance[];
  tasks: SalesTask[];
  notes: SalesPinnedNote[];
  templates: SalesMessageTemplate[];
  onUpdateClient: (id: string, data: Partial<Client>) => Promise<void>;
  onAddInteraction: (clientId: string, interaction: Omit<InteractionLog, 'id' | 'author'>) => Promise<void>;
  onAddComment: (clientId: string, text: string, author?: string) => Promise<void>;
  onCreateTask: (input: {
    title: string;
    lead: Client;
    priority: SalesTaskPriority;
    dueAt: string;
    notes?: string;
  }) => Promise<void>;
  onToggleTaskDone: (task: SalesTask) => Promise<void>;
  onSaveNote: (input: { lead: Client; content: string; isPinned: boolean }) => Promise<void>;
  onTogglePinNote: (note: SalesPinnedNote) => Promise<void>;
  onOpenDiagnose: (lead: Client) => void;
  onOpenTour: (lead: Client) => void;
  onConvertLead: (lead: Client) => void;
  onOpenMemberProfile: (clientId: string) => void;
  onFetchClientDetails?: (clientId: string) => Promise<{ comments?: CRMComment[]; interactions?: InteractionLog[] } | void>;
  /** Composer tab to show when the drawer opens (e.g. 'note' from the row "Add note" quick action). */
  initialComposerMode?: 'call' | 'note' | 'task' | 'template';
}

type TimelineFilter = 'all' | 'calls' | 'notes' | 'tasks' | 'payments' | 'checkins';
type ComposerMode = 'call' | 'note' | 'task' | 'template';

interface UnifiedTimelineEntry {
  id: string;
  kind: Exclude<TimelineFilter, 'all'>;
  timestampMs: number;
  dateIso: string;
  title: string;
  body: string;
  author?: string;
  badge?: string;
  taskRef?: SalesTask;
  noteRef?: SalesPinnedNote;
}

const LEAD_STATUS_OPTIONS: ClientStatus[] = ['Lead', 'Active', 'Nearly Expired', 'Expired', 'Hold'];
const LEAD_SOURCE_OPTIONS: LeadSource[] = [
  'Walk-in',
  'Call in',
  'Instagram',
  'Facebook',
  'WhatsApp',
  'Website',
  'Google',
  'ADS',
  'Word Of Mouth',
  'TikTok',
  'Other',
];

function toWaDigits(phone?: string): string {
  const digits = String(phone || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('01') && digits.length === 11) return `2${digits}`;
  if (digits.startsWith('20')) return digits;
  return digits;
}

/**
 * Frappe CRM-inspired unified split workspace for any Lead or Member:
 * pinned notes, multi-source activity timeline, inline 4-mode composer, and inline-editable details sidebar.
 */
export const FrappeLeadWorkspaceDrawer: React.FC<FrappeLeadWorkspaceDrawerProps> = ({
  lead,
  open,
  onOpenChange,
  currentUser,
  users,
  canSeeAllSalesNumbers,
  canAssignLeads,
  payments,
  attendances,
  tasks,
  notes,
  templates,
  onUpdateClient,
  onAddInteraction,
  onAddComment,
  onCreateTask,
  onToggleTaskDone,
  onSaveNote,
  onTogglePinNote,
  onOpenDiagnose,
  onOpenTour,
  onConvertLead,
  onOpenMemberProfile,
  onFetchClientDetails,
  initialComposerMode,
}) => {
  const [timelineFilter, setTimelineFilter] = useState<TimelineFilter>('all');
  const [composerMode, setComposerMode] = useState<ComposerMode>('call');
  const [saving, setSaving] = useState(false);

  // Call log state
  const [callType, setCallType] = useState<InteractionType>('Call');
  const [callOutcome, setCallOutcome] = useState<InteractionOutcome>('Interested');
  const [callNotes, setCallNotes] = useState('');
  const [callNextFollowUp, setCallNextFollowUp] = useState('');

  // Note state
  const [noteContent, setNoteContent] = useState('');
  const [notePinned, setNotePinned] = useState(true);

  // Task state
  const [taskTitle, setTaskTitle] = useState('');
  const [taskPriority, setTaskPriority] = useState<SalesTaskPriority>('high');
  const [taskDueAt, setTaskDueAt] = useState(() => {
    const d = new Date(Date.now() + 2 * 60 * 60 * 1000);
    return d.toISOString().slice(0, 16);
  });

  // Template composer state
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>(
    templates[0]?.id || ''
  );
  const [customEmail, setCustomEmail] = useState('');

  // Sidebar inline edit state
  const [goalDraft, setGoalDraft] = useState('');
  // Preserve fetched subcollection comments & interactions so the drawer never opens empty
  const [fetchedDetails, setFetchedDetails] = useState<{
    leadId: string;
    comments: CRMComment[];
    interactions: InteractionLog[];
  } | null>(null);

  useEffect(() => {
    if (!lead || !open) return;
    if (initialComposerMode) setComposerMode(initialComposerMode);
    setGoalDraft(String(lead.fitnessTarget || lead.interest || ''));
    setCustomEmail(String((lead as Client & { email?: string }).email || ''));
    if (templates.length > 0 && !selectedTemplateId) {
      setSelectedTemplateId(templates[0]!.id);
    }
    let cancelled = false;
    setFetchedDetails((prev) => (prev && prev.leadId === lead.id ? prev : null));
    if (onFetchClientDetails) {
      void onFetchClientDetails(lead.id)
        .then((res) => {
          if (cancelled || !res) return;
          setFetchedDetails({
            leadId: lead.id,
            comments: Array.isArray(res.comments) ? res.comments : [],
            interactions: Array.isArray(res.interactions) ? res.interactions : [],
          });
        })
        .catch(() => {});
    }
    return () => {
      cancelled = true;
    };
  }, [lead?.id, open, initialComposerMode]);

  const leadNotes = useMemo(
    () => notes.filter((n) => lead && n.leadId === lead.id),
    [notes, lead]
  );
  const pinnedNotes = useMemo(
    () => leadNotes.filter((n) => n.isPinned),
    [leadNotes]
  );
  const leadTasks = useMemo(
    () => tasks.filter((t) => lead && t.leadId === lead.id),
    [tasks, lead]
  );
  const assignableReps = useMemo(
    () =>
      users.filter(
        (u) =>
          isAssignableSalesUser(u) &&
          (canSeeAllSalesNumbers || u.id === currentUser?.id)
      ),
    [users, canSeeAllSalesNumbers, currentUser?.id]
  );

  const selectedTemplate = useMemo(
    () => templates.find((t) => t.id === selectedTemplateId) || templates[0] || null,
    [templates, selectedTemplateId]
  );

  const renderedTemplateBody = useMemo(() => {
    if (!selectedTemplate || !lead) return '';
    return renderSalesTemplate(
      selectedTemplate.body,
      buildTemplateVariablesFromLead(lead, currentUser?.name || 'INZAN Team')
    );
  }, [selectedTemplate, lead, currentUser?.name]);

  const renderedTemplateSubject = useMemo(() => {
    if (!selectedTemplate?.subject || !lead) return '';
    return renderSalesTemplate(
      selectedTemplate.subject,
      buildTemplateVariablesFromLead(lead, currentUser?.name || 'INZAN Team')
    );
  }, [selectedTemplate, lead, currentUser?.name]);

  const mergedInteractions = useMemo<InteractionLog[]>(() => {
    if (!lead) return [];
    const seen = new Set<string>();
    const out: InteractionLog[] = [];
    const extra = fetchedDetails?.leadId === lead.id ? fetchedDetails.interactions : [];
    for (const log of [...(lead.interactions || []), ...extra]) {
      const k = log.id || `${log.date}|${log.outcome}|${log.notes}`;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(log);
    }
    return out;
  }, [lead, fetchedDetails]);

  const mergedComments = useMemo<CRMComment[]>(() => {
    if (!lead) return [];
    const seen = new Set<string>();
    const out: CRMComment[] = [];
    const extra = fetchedDetails?.leadId === lead.id ? fetchedDetails.comments : [];
    for (const c of [...(lead.comments || []), ...extra]) {
      const k = c.id || `${c.date}|${c.text}`;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(c);
    }
    return out;
  }, [lead, fetchedDetails]);

  const timelineEntries = useMemo<UnifiedTimelineEntry[]>(() => {
    if (!lead) return [];
    const items: UnifiedTimelineEntry[] = [];

    for (const log of mergedInteractions) {
      const ts = Date.parse(log.date) || 0;
      items.push({
        id: `int-${log.id}`,
        kind: 'calls',
        timestampMs: ts,
        dateIso: log.date,
        title: `${log.type} · ${log.outcome}`,
        body: log.notes || 'Interaction logged',
        author: log.author,
        badge: log.nextFollowUp ? `Next: ${safeFormatDate(log.nextFollowUp, 'MMM d, HH:mm')}` : undefined,
      });
    }

    for (const c of mergedComments) {
      const ts = Date.parse(c.date) || 0;
      items.push({
        id: `cmt-${c.id}`,
        kind: 'notes',
        timestampMs: ts,
        dateIso: c.date,
        title: 'CRM Comment',
        body: c.text,
        author: c.author,
      });
    }

    // Fallback: surface summary lastCall note if subcollections returned nothing matching it
    const lc = (lead as any).lastCall;
    const lcText = String(lc?.text || (lead as any).lastCallText || '').trim();
    const lcDate = String(lc?.date || (lead as any).lastCallDate || (lead as any).lastContactDate || '');
    if (
      lcText &&
      !items.some((e) => e.body.trim() === lcText)
    ) {
      items.push({
        id: `lc-summary-${lead.id}`,
        kind: 'calls',
        timestampMs: Date.parse(lcDate) || 0,
        dateIso: lcDate,
        title: lc?.outcome ? `Latest Call · ${lc.outcome}` : 'Latest Note',
        body: lcText,
        author: lc?.author || (lead as any).lastCallBy || undefined,
      });
    }

    for (const n of leadNotes) {
      const ts = Date.parse(n.updatedAt || n.createdAt) || 0;
      items.push({
        id: `sn-${n.id}`,
        kind: 'notes',
        timestampMs: ts,
        dateIso: n.updatedAt || n.createdAt,
        title: n.isPinned ? 'Pinned Note' : 'Sales Note',
        body: n.content,
        author: n.authorName,
        badge: n.isPinned ? 'Pinned' : undefined,
        noteRef: n,
      });
    }

    for (const t of leadTasks) {
      const ts = Date.parse(t.createdAt || t.dueAt) || 0;
      items.push({
        id: `tsk-${t.id}`,
        kind: 'tasks',
        timestampMs: ts,
        dateIso: t.dueAt || t.createdAt,
        title: t.title,
        body: `Priority: ${t.priority.toUpperCase()} · Status: ${t.status === 'done' ? 'Completed' : 'Open'} · Due ${safeFormatDate(t.dueAt, 'MMM d, HH:mm')}`,
        author: t.assigneeName,
        badge: t.status === 'done' ? 'Done' : t.priority.toUpperCase(),
        taskRef: t,
      });
    }

    for (const p of payments) {
      if (p.clientId !== lead.id) continue;
      const ts = Date.parse(p.date) || 0;
      const collected = getEffectivePaymentCollected(p);
      items.push({
        id: `pay-${p.id}`,
        kind: 'payments',
        timestampMs: ts,
        dateIso: p.date,
        title: `Payment · ${collected.toLocaleString()} EGP (${p.method})`,
        body: [
          p.packageType || '',
          p.remainingBalance && p.remainingBalance > 0
            ? `Remaining: ${p.remainingBalance.toLocaleString()} EGP`
            : 'Paid in full',
        ]
          .filter(Boolean)
          .join(' · '),
        badge: p.status || 'paid',
      });
    }

    for (const a of attendances) {
      if (a.clientId !== lead.id) continue;
      const ts = Date.parse(a.date) || 0;
      items.push({
        id: `att-${a.id}`,
        kind: 'checkins',
        timestampMs: ts,
        dateIso: a.date,
        title: `Gym Check-in (${a.branch || 'Garden 8'})`,
        body: a.packageName ? `Package: ${a.packageName}` : 'Turnstile access recorded',
      });
    }

    return items
      .filter((entry) => timelineFilter === 'all' || entry.kind === timelineFilter)
      .sort((a, b) => b.timestampMs - a.timestampMs);
  }, [lead, mergedInteractions, mergedComments, leadNotes, leadTasks, payments, attendances, timelineFilter]);

  if (!lead) return null;

  const canRevealPhone =
    canSeeAllSalesNumbers ||
    !lead.assignedTo ||
    lead.assignedTo === currentUser?.id;

  const handleLogCallSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!callNotes.trim()) {
      toast.error('Please enter brief call or outcome notes');
      return;
    }
    setSaving(true);
    try {
      await onAddInteraction(lead.id, {
        date: new Date().toISOString(),
        type: callType,
        outcome: callOutcome,
        notes: callNotes.trim(),
        ...(callNextFollowUp ? { nextFollowUp: new Date(callNextFollowUp).toISOString() } : {}),
      });
      await onUpdateClient(lead.id, {
        lastCall: {
          text: callNotes.trim(),
          date: new Date().toISOString(),
          author: currentUser?.name || 'Sales Team',
          outcome: callOutcome,
          type: callType,
        },
        ...(callNextFollowUp ? { expectedVisitDate: new Date(callNextFollowUp).toISOString() } : {}),
      });
      setCallNotes('');
      toast.success('Activity logged to timeline');
    } catch {
      toast.error('Failed to log interaction');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveNoteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteContent.trim()) {
      toast.error('Write a note first');
      return;
    }
    setSaving(true);
    try {
      await onSaveNote({ lead, content: noteContent.trim(), isPinned: notePinned });
      await onAddComment(lead.id, noteContent.trim(), currentUser?.name);
      setNoteContent('');
      toast.success(notePinned ? 'Pinned note saved' : 'Note added');
    } catch {
      toast.error('Failed to save note');
    } finally {
      setSaving(false);
    }
  };

  const handleCreateTaskSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!taskTitle.trim()) {
      toast.error('Enter a task title');
      return;
    }
    setSaving(true);
    try {
      await onCreateTask({
        title: taskTitle.trim(),
        lead,
        priority: taskPriority,
        dueAt: new Date(taskDueAt || Date.now() + 3600_000).toISOString(),
      });
      setTaskTitle('');
      toast.success('Task scheduled');
    } catch {
      toast.error('Failed to create task');
    } finally {
      setSaving(false);
    }
  };

  const handleSendTemplate = async () => {
    if (!selectedTemplate) return;
    if (selectedTemplate.channel === 'whatsapp') {
      const digits = toWaDigits(lead.phone);
      if (!digits || !canRevealPhone) {
        toast.error('Valid member phone is required for WhatsApp');
        return;
      }
      window.open(
        `https://wa.me/${digits}?text=${encodeURIComponent(renderedTemplateBody)}`,
        '_blank',
        'noopener,noreferrer'
      );
    } else {
      const mailto = `mailto:${encodeURIComponent(customEmail)}?subject=${encodeURIComponent(
        renderedTemplateSubject
      )}&body=${encodeURIComponent(renderedTemplateBody)}`;
      window.open(mailto, '_blank');
    }

    setSaving(true);
    try {
      await onAddInteraction(lead.id, {
        date: new Date().toISOString(),
        type: selectedTemplate.channel === 'whatsapp' ? 'WhatsApp' : 'Email',
        outcome: 'Interested',
        notes: `[Template: ${selectedTemplate.name}] ${renderedTemplateBody.slice(0, 180)}`,
      });
      toast.success('Template launched & logged');
    } finally {
      setSaving(false);
    }
  };

  const profileHref = buildMemberProfileHref(lead.id);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-6xl w-[96vw] h-[90vh] max-h-[90vh] p-0 overflow-hidden flex flex-col bg-background border-border">
        <DialogHeader className="px-5 py-3.5 border-b border-border bg-muted/30 shrink-0">
          <div className="flex flex-wrap items-center justify-between gap-3 pr-8">
            <div className="flex items-center gap-3 min-w-0">
              <div className="h-10 w-10 rounded-full bg-primary/15 text-primary flex items-center justify-center font-bold text-sm shrink-0">
                {lead.name?.slice(0, 2).toUpperCase() || 'IN'}
              </div>
              <div className="min-w-0">
                <DialogTitle className="text-base font-bold flex items-center gap-2 truncate">
                  <span className="truncate">{lead.name}</span>
                  <Badge variant="outline" className="text-[10px] font-medium">
                    {lead.status}
                  </Badge>
                  {lead.memberId && (
                    <Badge variant="secondary" className="text-[10px] font-mono">
                      #{lead.memberId}
                    </Badge>
                  )}
                </DialogTitle>
                <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground mt-0.5">
                  <span className="font-mono">
                    {canRevealPhone ? lead.phone || 'No phone' : 'Phone restricted'}
                  </span>
                  <span>·</span>
                  <span>{lead.source || 'Other'}</span>
                  <span>·</span>
                  <span>{lead.branch || 'Garden 8'}</span>
                  {lead.membershipExpiry && (
                    <>
                      <span>·</span>
                      <span>Exp: {safeFormatDate(lead.membershipExpiry, 'MMM d, yyyy')}</span>
                    </>
                  )}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {canRevealPhone && lead.phone && (
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 gap-1.5 text-xs"
                  onClick={() =>
                    openClickToCallModal({
                      clientId: lead.id,
                      memberId: lead.memberId,
                      name: lead.name || 'Lead',
                      phone: lead.phone || '',
                      branch: lead.branch,
                      source: lead.source,
                      status: lead.status,
                    })
                  }
                >
                  <Phone className="h-3.5 w-3.5 text-emerald-400" />
                  Call
                </Button>
              )}
              <Button
                size="sm"
                variant="outline"
                className="h-8 gap-1.5 text-xs"
                onClick={() => onOpenDiagnose(lead)}
              >
                <Sparkles className="h-3.5 w-3.5 text-amber-400" />
                Diagnose
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-8 gap-1.5 text-xs"
                onClick={() => onOpenTour(lead)}
              >
                <Footprints className="h-3.5 w-3.5 text-sky-400" />
                3-Act Tour
              </Button>
              {lead.status === 'Lead' && (
                <Button
                  size="sm"
                  className="h-8 gap-1.5 text-xs bg-emerald-600 hover:bg-emerald-500 text-white"
                  onClick={() => onConvertLead(lead)}
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Convert
                </Button>
              )}
              <a
                href={profileHref}
                onClick={(e) => handleSpaAnchorClick(e, () => onOpenMemberProfile(lead.id))}
                className="inline-flex items-center gap-1 h-8 px-2.5 rounded-md border border-border text-xs hover:bg-muted transition-colors"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Profile
              </a>
            </div>
          </div>
        </DialogHeader>

        {/* Pinned Notes Strip */}
        {pinnedNotes.length > 0 && (
          <div className="px-5 py-2 bg-amber-500/10 border-b border-amber-500/25 flex flex-wrap items-center gap-2 shrink-0">
            <Pin className="h-3.5 w-3.5 text-amber-400 shrink-0" />
            {pinnedNotes.map((pn) => (
              <div
                key={pn.id}
                className="inline-flex items-center gap-1.5 bg-background/80 border border-amber-500/30 rounded-md px-2.5 py-1 text-xs"
              >
                <span className="text-foreground">{pn.content}</span>
                <button
                  type="button"
                  onClick={() => void onTogglePinNote(pn)}
                  className="text-muted-foreground hover:text-amber-400"
                  title="Unpin note"
                >
                  <PinOff className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Split Body: Left Unified Timeline + Composer | Right Inline Details */}
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 overflow-hidden">
          {/* Left Pane */}
          <div className="lg:col-span-8 flex flex-col min-h-0 border-r border-border">
            {/* Inline 4-Mode Composer */}
            <div className="p-4 border-b border-border bg-card/50 shrink-0 space-y-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: 'call', label: 'Log Call / Activity', icon: Phone },
                    { id: 'note', label: 'Add Pinned Note', icon: StickyNote },
                    { id: 'task', label: 'Schedule Task', icon: Calendar },
                    { id: 'template', label: 'Send Template', icon: MessageCircle },
                  ] as const
                ).map(({ id, label, icon: Icon }) => (
                  <Button
                    key={id}
                    type="button"
                    size="sm"
                    variant={composerMode === id ? 'default' : 'outline'}
                    className="h-7 text-xs gap-1.5"
                    onClick={() => setComposerMode(id)}
                  >
                    <Icon className="h-3 w-3" />
                    {label}
                  </Button>
                ))}
              </div>

              {composerMode === 'call' && (
                <form onSubmit={handleLogCallSubmit} className="space-y-2">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <Select
                      value={callType}
                      onValueChange={(v) => setCallType(v as InteractionType)}
                    >
                      <SelectTrigger className="h-8 text-xs">
                        <SelectValue placeholder="Channel" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="Call">Call</SelectItem>
                        <SelectItem value="WhatsApp">WhatsApp</SelectItem>
                        <SelectItem value="Visit">Walk-In / Visit</SelectItem>
                        <SelectItem value="Email">Email</SelectItem>
                      </SelectContent>
                    </Select>
                    <Select
                      value={callOutcome}
                      onValueChange={(v) => setCallOutcome(v as InteractionOutcome)}
                    >
                      <SelectTrigger className="h-8 text-xs">
                        <SelectValue placeholder="Outcome" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="Interested">Interested</SelectItem>
                        <SelectItem value="Scheduled Trial">Scheduled Trial / Tour</SelectItem>
                        <SelectItem value="Not Answered">Not Answered</SelectItem>
                        <SelectItem value="Not Interested">Not Interested</SelectItem>
                      <SelectItem value="Rejected">Rejected</SelectItem>
                        <SelectItem value="Other">Other</SelectItem>
                      </SelectContent>
                    </Select>
                    <Input
                      type="datetime-local"
                      value={callNextFollowUp}
                      onChange={(e) => setCallNextFollowUp(e.target.value)}
                      className="h-8 text-xs"
                      aria-label="Next follow-up"
                    />
                  </div>
                  <div className="flex gap-2">
                    <Input
                      value={callNotes}
                      onChange={(e) => setCallNotes(e.target.value)}
                      placeholder="Summary of call, objections raised, or next promise..."
                      className="h-8 text-xs"
                    />
                    <Button type="submit" size="sm" className="h-8 px-3 text-xs" disabled={saving}>
                      <Send className="h-3.5 w-3.5 mr-1" />
                      Log
                    </Button>
                  </div>
                </form>
              )}

              {composerMode === 'note' && (
                <form onSubmit={handleSaveNoteSubmit} className="space-y-2">
                  <div className="flex gap-2">
                    <Input
                      value={noteContent}
                      onChange={(e) => setNoteContent(e.target.value)}
                      placeholder="e.g., Shoulder rehab, prefers 7AM private coach, budget flexible..."
                      className="h-8 text-xs"
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant={notePinned ? 'secondary' : 'outline'}
                      className="h-8 px-2.5 text-xs gap-1"
                      onClick={() => setNotePinned((p) => !p)}
                    >
                      <Pin className="h-3 w-3" />
                      {notePinned ? 'Pin' : 'Normal'}
                    </Button>
                    <Button type="submit" size="sm" className="h-8 px-3 text-xs" disabled={saving}>
                      Save
                    </Button>
                  </div>
                </form>
              )}

              {composerMode === 'task' && (
                <form onSubmit={handleCreateTaskSubmit} className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                  <Input
                    value={taskTitle}
                    onChange={(e) => setTaskTitle(e.target.value)}
                    placeholder="Task title (e.g., Confirm 6PM Boxing Arena tour)..."
                    className="h-8 text-xs sm:col-span-5"
                  />
                  <Select
                    value={taskPriority}
                    onValueChange={(v) => setTaskPriority(v as SalesTaskPriority)}
                  >
                    <SelectTrigger className="h-8 text-xs sm:col-span-2">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="high">High</SelectItem>
                      <SelectItem value="medium">Medium</SelectItem>
                      <SelectItem value="low">Low</SelectItem>
                    </SelectContent>
                  </Select>
                  <Input
                    type="datetime-local"
                    value={taskDueAt}
                    onChange={(e) => setTaskDueAt(e.target.value)}
                    className="h-8 text-xs sm:col-span-3"
                  />
                  <Button type="submit" size="sm" className="h-8 text-xs sm:col-span-2" disabled={saving}>
                    <Plus className="h-3.5 w-3.5 mr-1" />
                    Add Task
                  </Button>
                </form>
              )}

              {composerMode === 'template' && (
                <div className="space-y-2">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <Select
                      value={selectedTemplate?.id || ''}
                      onValueChange={setSelectedTemplateId}
                    >
                      <SelectTrigger className="h-8 text-xs">
                        <SelectValue placeholder="Choose template" />
                      </SelectTrigger>
                      <SelectContent>
                        {templates.map((t) => (
                          <SelectItem key={t.id} value={t.id}>
                            [{t.channel.toUpperCase()} · {t.lang.toUpperCase()}] {t.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {selectedTemplate?.channel === 'email' && (
                      <Input
                        value={customEmail}
                        onChange={(e) => setCustomEmail(e.target.value)}
                        placeholder="Recipient email..."
                        className="h-8 text-xs"
                      />
                    )}
                  </div>
                  {selectedTemplate && (
                    <div className="rounded-md border border-border bg-muted/40 p-2.5 text-xs space-y-1.5">
                      {renderedTemplateSubject && (
                        <div className="font-semibold text-foreground">
                          Subject: {renderedTemplateSubject}
                        </div>
                      )}
                      <p className="whitespace-pre-wrap text-muted-foreground leading-relaxed">
                        {renderedTemplateBody}
                      </p>
                      <div className="flex justify-end pt-1">
                        <Button
                          type="button"
                          size="sm"
                          className="h-7 text-xs gap-1.5"
                          onClick={handleSendTemplate}
                          disabled={saving}
                        >
                          {selectedTemplate.channel === 'whatsapp' ? (
                            <MessageCircle className="h-3.5 w-3.5" />
                          ) : (
                            <Mail className="h-3.5 w-3.5" />
                          )}
                          Send & Auto-Log
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Timeline Filter Bar */}
            <div className="px-4 py-2 border-b border-border flex flex-wrap items-center gap-1.5 shrink-0">
              {(
                [
                  { id: 'all', label: 'All Activity' },
                  { id: 'calls', label: 'Calls & Logs' },
                  { id: 'notes', label: 'Notes' },
                  { id: 'tasks', label: 'Tasks' },
                  { id: 'payments', label: 'Payments' },
                  { id: 'checkins', label: 'Check-ins' },
                ] as const
              ).map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setTimelineFilter(pill.id)}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-medium transition-colors ${
                    timelineFilter === pill.id
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-muted text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {pill.label}
                </button>
              ))}
            </div>

            {/* Chronological Feed */}
            <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
              {timelineEntries.length === 0 ? (
                <div className="py-12 text-center text-xs text-muted-foreground">
                  No activity matching this filter yet.
                </div>
              ) : (
                timelineEntries.map((item) => (
                  <div
                    key={item.id}
                    className="rounded-lg border border-border bg-card p-3 text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 font-semibold text-foreground">
                        {item.kind === 'calls' && <Phone className="h-3.5 w-3.5 text-emerald-400" />}
                        {item.kind === 'notes' && <StickyNote className="h-3.5 w-3.5 text-amber-400" />}
                        {item.kind === 'tasks' && <Calendar className="h-3.5 w-3.5 text-sky-400" />}
                        {item.kind === 'payments' && <CreditCard className="h-3.5 w-3.5 text-violet-400" />}
                        {item.kind === 'checkins' && <Activity className="h-3.5 w-3.5 text-cyan-400" />}
                        <span>{item.title}</span>
                        {item.badge && (
                          <Badge variant="outline" className="text-[10px]">
                            {item.badge}
                          </Badge>
                        )}
                      </div>
                      <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
                        {item.author && <span>{item.author} ·</span>}
                        <span>{safeFormatDate(item.dateIso, 'MMM d, HH:mm')}</span>
                        {item.taskRef && (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="h-6 px-2 text-[10px]"
                            onClick={() => void onToggleTaskDone(item.taskRef!)}
                          >
                            {item.taskRef.status === 'done' ? 'Reopen' : 'Mark Done'}
                          </Button>
                        )}
                        {item.noteRef && (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="h-6 px-1.5 text-[10px]"
                            onClick={() => void onTogglePinNote(item.noteRef!)}
                          >
                            {item.noteRef.isPinned ? 'Unpin' : 'Pin'}
                          </Button>
                        )}
                      </div>
                    </div>
                    <p className="text-muted-foreground whitespace-pre-wrap leading-relaxed">
                      {item.body}
                    </p>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Right Pane: Inline-Editable Details & Gym Context */}
          <div className="lg:col-span-4 overflow-y-auto p-4 space-y-4 bg-muted/15">
            <div className="space-y-3">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                <UserIcon className="h-3.5 w-3.5" />
                Inline Record Details
              </div>

              <div className="space-y-1.5">
                <label className="text-[11px] text-muted-foreground">Pipeline Status</label>
                <Select
                  value={lead.status}
                  onValueChange={(v) => void onUpdateClient(lead.id, { status: v as ClientStatus })}
                >
                  <SelectTrigger className="h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {LEAD_STATUS_OPTIONS.map((s) => (
                      <SelectItem key={s} value={s}>
                        {s}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <label className="text-[11px] text-muted-foreground">Lead Source</label>
                <Select
                  value={lead.source || 'Other'}
                  onValueChange={(v) => void onUpdateClient(lead.id, { source: v as LeadSource })}
                >
                  <SelectTrigger className="h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {LEAD_SOURCE_OPTIONS.map((s) => (
                      <SelectItem key={s} value={s}>
                        {s}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {canAssignLeads && (
                <div className="space-y-1.5">
                  <label className="text-[11px] text-muted-foreground">Assigned Consultant</label>
                  <Select
                    value={lead.assignedTo || 'unassigned'}
                    onValueChange={(repId) => {
                      const chosen = assignableReps.find((r) => r.id === repId);
                      void onUpdateClient(lead.id, {
                        assignedTo: repId === 'unassigned' ? '' : repId,
                        salesName: chosen?.name || '',
                        assignedAt: new Date().toISOString(),
                      });
                    }}
                  >
                    <SelectTrigger className="h-8 text-xs">
                      <SelectValue placeholder="Unassigned" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="unassigned">Unassigned (Open Pool)</SelectItem>
                      {assignableReps.map((r) => (
                        <SelectItem key={r.id} value={r.id}>
                          {r.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}

              <div className="space-y-1.5">
                <label className="text-[11px] text-muted-foreground flex items-center gap-1">
                  <Target className="h-3 w-3" /> Primary Fitness Goal
                </label>
                <div className="flex gap-1.5">
                  <Input
                    value={goalDraft}
                    onChange={(e) => setGoalDraft(e.target.value)}
                    placeholder="e.g., Muscle Gain, Rehab, Boxing..."
                    className="h-8 text-xs"
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-8 px-2.5 text-xs"
                    onClick={() => {
                      void onUpdateClient(lead.id, {
                        fitnessTarget: goalDraft.trim() as Client['fitnessTarget'],
                      });
                      toast.success('Goal updated');
                    }}
                  >
                    Save
                  </Button>
                </div>
              </div>
            </div>

            <div className="rounded-lg border border-border bg-card p-3 space-y-2 text-xs">
              <div className="font-semibold text-foreground">Membership & Tasks Summary</div>
              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <div className="rounded bg-muted/50 p-2">
                  <div className="text-muted-foreground">Package</div>
                  <div className="font-semibold truncate">{lead.packageType || 'None'}</div>
                </div>
                <div className="rounded bg-muted/50 p-2">
                  <div className="text-muted-foreground">Open Tasks</div>
                  <div className="font-semibold">
                    {leadTasks.filter((t) => t.status !== 'done').length}
                  </div>
                </div>
                <div className="rounded bg-muted/50 p-2">
                  <div className="text-muted-foreground">Interactions</div>
                  <div className="font-semibold">{Math.max(mergedInteractions.length, (lead as any).lastCall?.text || (lead as any).lastCallText ? 1 : 0)}</div>
                </div>
                <div className="rounded bg-muted/50 p-2">
                  <div className="text-muted-foreground">Check-ins</div>
                  <div className="font-semibold">
                    {attendances.filter((a) => a.clientId === lead.id).length}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};
