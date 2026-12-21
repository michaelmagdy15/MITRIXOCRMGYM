import type { Client } from '../types';
import type { SalesPinnedNote } from './frappeSalesSuite';

export type KanbanTargetStage =
  | 'New'
  | 'Call Back'
  | 'Follow Up'
  | 'Trial'
  | 'No Answer'
  | 'Out of Selection';

export interface KanbanMoveNoteOptions {
  note?: string;
  noteSkipped?: boolean;
  fromStageLabel?: string;
  followUpDate?: string;
}

export interface KanbanHistoryEntry {
  id: string;
  kind: 'note' | 'call' | 'move' | 'pinned';
  text: string;
  author?: string;
  dateIso?: string;
  ts: number;
  outcome?: string;
  isPinned?: boolean;
}

export const KANBAN_STAGE_LABELS: Record<KanbanTargetStage, string> = {
  New: 'Fresh / New',
  'Call Back': 'Call Back',
  'Follow Up': 'Following Up',
  Trial: 'Trial / Walk-In',
  'No Answer': 'No Answer',
  'Out of Selection': 'Out of Selection',
};

export const KANBAN_QUICK_NOTE_CHIPS: Record<KanbanTargetStage, string[]> = {
  New: [
    'Reopened lead',
    'Returned to fresh queue',
    'Needs fresh outreach',
  ],
  'Call Back': [
    'Requested call back later today',
    'Asked to call back tomorrow',
    'Busy right now — call back in the evening',
    'Will discuss & call back',
  ],
  'Follow Up': [
    'Interested — requested callback',
    'Sent packages on WhatsApp',
    'Checking schedule & will confirm',
    'Asked about pricing / installments',
  ],
  Trial: [
    'Booked free trial session',
    'Scheduled club tour / walk-in',
    'Confirmed trial time',
  ],
  'No Answer': [
    'Rang — no answer',
    'Phone switched off',
    'Line busy — retry later',
  ],
  'Out of Selection': [
    'Not interested',
    'Joined another gym',
    'Out of budget',
    'Wrong / invalid number',
  ],
};

export function buildKanbanMoveLogText(params: {
  fromStageLabel: string;
  toStageLabel: string;
  note?: string;
  noteSkipped?: boolean;
}): { text: string; note: string; noteSkipped: boolean } {
  const fromLabel = (params.fromStageLabel || 'Pipeline').trim() || 'Pipeline';
  const toLabel = (params.toStageLabel || 'Pipeline').trim() || 'Pipeline';
  const trimmedNote = (params.note || '').trim();
  const noteSkipped = Boolean(params.noteSkipped || !trimmedNote);

  const text = noteSkipped
    ? `[Kanban: ${fromLabel} → ${toLabel}] Moved without note (skipped)`
    : `[Kanban: ${fromLabel} → ${toLabel}] ${trimmedNote}`;

  return {
    text,
    note: noteSkipped ? '' : trimmedNote,
    noteSkipped,
  };
}

export interface KanbanMoveAuditEntry {
  action: 'kanban_stage_move';
  category: 'sales_pipeline';
  entityType: 'lead';
  entityId: string;
  entityName: string;
  memberId: string | null;
  fromStage: string;
  toStage: string;
  note: string | null;
  noteSkipped: boolean;
  summary: string;
  followUpDate: string | null;
  performedBy: string;
  performedByName: string;
  timestamp: string;
  createdAt: string;
}

export function buildKanbanMoveAuditEntry(params: {
  leadId: string;
  leadName?: string;
  memberId?: string | null;
  fromStageLabel: string;
  toStageLabel: string;
  note?: string;
  noteSkipped?: boolean;
  followUpDate?: string;
  performedBy: string;
  performedByName: string;
  nowIso: string;
}): KanbanMoveAuditEntry {
  const built = buildKanbanMoveLogText({
    fromStageLabel: params.fromStageLabel,
    toStageLabel: params.toStageLabel,
    note: params.note,
    noteSkipped: params.noteSkipped,
  });

  return {
    action: 'kanban_stage_move',
    category: 'sales_pipeline',
    entityType: 'lead',
    entityId: params.leadId,
    entityName: (params.leadName || '').trim() || 'Unnamed Lead',
    memberId: params.memberId ?? null,
    fromStage: (params.fromStageLabel || 'Pipeline').trim() || 'Pipeline',
    toStage: (params.toStageLabel || 'Pipeline').trim() || 'Pipeline',
    note: built.note || null,
    noteSkipped: built.noteSkipped,
    summary: built.text,
    followUpDate: (params.followUpDate || '').trim() || null,
    performedBy: params.performedBy,
    performedByName: (params.performedByName || '').trim() || 'Sales Rep',
    timestamp: params.nowIso,
    createdAt: params.nowIso,
  };
}

function parseEntryTimestamp(raw: unknown): { ts: number; iso?: string } {
  if (!raw) return { ts: 0 };
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return { ts: raw, iso: new Date(raw).toISOString() };
  }
  if (typeof raw === 'object' && raw !== null && typeof (raw as any).toDate === 'function') {
    const dt = (raw as any).toDate() as Date;
    const ms = dt.getTime();
    return Number.isFinite(ms) ? { ts: ms, iso: dt.toISOString() } : { ts: 0 };
  }
  const str = String(raw).trim();
  if (!str) return { ts: 0 };
  const ms = Date.parse(str);
  return Number.isFinite(ms) ? { ts: ms, iso: new Date(ms).toISOString() } : { ts: 0, iso: str };
}

export function formatKanbanHistoryTimestamp(dateIso?: string, now = new Date()): string {
  if (!dateIso) return '';
  const ms = Date.parse(dateIso);
  if (!Number.isFinite(ms)) return '';
  const dt = new Date(ms);
  const sameYear = dt.getFullYear() === now.getFullYear();
  try {
    if (sameYear) {
      return new Intl.DateTimeFormat('en-US', {
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      }).format(dt);
    }
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }).format(dt);
  } catch {
    return dateIso.slice(0, 10);
  }
}

export function collectLeadKanbanHistory(
  lead: Partial<Client>,
  salesNotes?: Array<Partial<SalesPinnedNote>>,
  cachedDetails?: { comments?: any[]; interactions?: any[] }
): KanbanHistoryEntry[] {
  const byNormText = new Map<string, KanbanHistoryEntry>();

  const upsert = (entry: KanbanHistoryEntry) => {
    const cleanText = entry.text.trim();
    if (!cleanText) return;
    const key = cleanText.toLowerCase();
    const existing = byNormText.get(key);
    if (!existing) {
      byNormText.set(key, { ...entry, text: cleanText });
      return;
    }
    const nextPinned = Boolean(existing.isPinned || entry.isPinned);
    const nextKind: KanbanHistoryEntry['kind'] =
      nextPinned
        ? 'pinned'
        : existing.kind === 'move' || entry.kind === 'move'
        ? 'move'
        : existing.kind === 'call' || entry.kind === 'call'
        ? 'call'
        : 'note';
    const pickNew = entry.ts > existing.ts || (!existing.author && Boolean(entry.author));
    byNormText.set(key, {
      id: pickNew ? entry.id : existing.id,
      kind: nextKind,
      text: cleanText,
      author: existing.author || entry.author,
      dateIso: entry.ts >= existing.ts ? (entry.dateIso || existing.dateIso) : (existing.dateIso || entry.dateIso),
      ts: Math.max(existing.ts, entry.ts),
      outcome: existing.outcome || entry.outcome,
      isPinned: nextPinned,
    });
  };

  const comments = [
    ...(Array.isArray(cachedDetails?.comments) ? cachedDetails!.comments : []),
    ...(Array.isArray(lead.comments) ? lead.comments : []),
  ];
  comments.forEach((c: any, idx: number) => {
    const text = String(c?.text || c?.content || '').trim();
    if (!text) return;
    const { ts, iso } = parseEntryTimestamp(c?.date || c?.createdAt);
    upsert({
      id: String(c?.id || `c-${idx}-${ts}`),
      kind: text.startsWith('[Kanban:') ? 'move' : 'note',
      text,
      author: String(c?.author || c?.authorName || c?.createdByName || '').trim() || undefined,
      dateIso: iso,
      ts,
    });
  });

  const interactions = [
    ...(Array.isArray(cachedDetails?.interactions) ? cachedDetails!.interactions : []),
    ...(Array.isArray(lead.interactions) ? lead.interactions : []),
  ];
  interactions.forEach((inter: any, idx: number) => {
    const outcome = String(inter?.outcome || '').trim() || undefined;
    const text = String(inter?.notes || inter?.text || outcome || '').trim();
    if (!text) return;
    const { ts, iso } = parseEntryTimestamp(inter?.date || inter?.createdAt);
    const kind: KanbanHistoryEntry['kind'] = text.startsWith('[Kanban:')
      ? 'move'
      : String(inter?.type || '').toLowerCase() === 'note'
      ? 'note'
      : 'call';
    upsert({
      id: String(inter?.id || `i-${idx}-${ts}`),
      kind,
      text,
      author: String(inter?.author || inter?.createdByName || inter?.repName || inter?.by || '').trim() || undefined,
      dateIso: iso,
      ts,
      outcome,
    });
  });

  if (Array.isArray(salesNotes)) {
    salesNotes
      .filter((n) => n && (!lead.id || n.leadId === lead.id))
      .forEach((n, idx) => {
        const text = String(n.content || '').trim();
        if (!text) return;
        const { ts, iso } = parseEntryTimestamp(n.updatedAt || n.createdAt);
        upsert({
          id: String(n.id || `sn-${idx}-${ts}`),
          kind: n.isPinned ? 'pinned' : 'note',
          text,
          author: String(n.authorName || '').trim() || undefined,
          dateIso: iso,
          ts,
          isPinned: Boolean(n.isPinned),
        });
      });
  }

  // Fallback inline fields only if not already present
  const lastNoteText = String((lead as any).lastNote || '').trim();
  if (lastNoteText) {
    const { ts, iso } = parseEntryTimestamp((lead as any).lastCalledAt || lead.lastContactDate || lead.lastCallDate);
    upsert({
      id: `inline-lastnote-${lead.id || 'x'}`,
      kind: lastNoteText.startsWith('[Kanban:') ? 'move' : 'note',
      text: lastNoteText,
      author: String(lead.lastCallBy || lead.salesName || '').trim() || undefined,
      dateIso: iso,
      ts,
    });
  }

  if (lead.lastCall?.text && String(lead.lastCall.text).trim()) {
    const text = String(lead.lastCall.text).trim();
    const { ts, iso } = parseEntryTimestamp(lead.lastCall.date);
    upsert({
      id: `inline-lastcall-${lead.id || 'x'}`,
      kind: text.startsWith('[Kanban:') ? 'move' : 'call',
      text,
      author: String(lead.lastCall.author || '').trim() || undefined,
      dateIso: iso,
      ts,
      outcome: String(lead.lastCall.outcome || '').trim() || undefined,
    });
  }

  if (lead.lastComment?.text && String(lead.lastComment.text).trim()) {
    const text = String(lead.lastComment.text).trim();
    const { ts, iso } = parseEntryTimestamp(lead.lastComment.date);
    upsert({
      id: `inline-lastcomment-${lead.id || 'x'}`,
      kind: text.startsWith('[Kanban:') ? 'move' : 'note',
      text,
      author: String(lead.lastComment.author || '').trim() || undefined,
      dateIso: iso,
      ts,
    });
  }

  if (String(lead.lastCallText || '').trim()) {
    const text = String(lead.lastCallText).trim();
    const { ts, iso } = parseEntryTimestamp(lead.lastCallDate);
    upsert({
      id: `inline-lastcalltext-${lead.id || 'x'}`,
      kind: text.startsWith('[Kanban:') ? 'move' : 'call',
      text,
      author: String(lead.lastCallBy || '').trim() || undefined,
      dateIso: iso,
      ts,
    });
  }

  return Array.from(byNormText.values()).sort((a, b) => {
    if (a.isPinned && !b.isPinned) return -1;
    if (!a.isPinned && b.isPinned) return 1;
    return b.ts - a.ts;
  });
}
