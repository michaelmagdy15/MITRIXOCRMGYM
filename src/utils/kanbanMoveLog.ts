export type KanbanTargetStage =
  | 'New'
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

export const KANBAN_STAGE_LABELS: Record<KanbanTargetStage, string> = {
  New: 'Fresh / New',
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
