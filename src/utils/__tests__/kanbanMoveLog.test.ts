import { describe, expect, it } from 'vitest';
import {
  buildKanbanMoveAuditEntry,
  buildKanbanMoveLogText,
  KANBAN_QUICK_NOTE_CHIPS,
  KANBAN_STAGE_LABELS,
} from '../kanbanMoveLog';

describe('kanbanMoveLog', () => {
  it('formats a move with a written note', () => {
    const res = buildKanbanMoveLogText({
      fromStageLabel: 'Fresh / New',
      toStageLabel: 'Following Up',
      note: '  Interested in annual plan, call at 5pm  ',
      noteSkipped: false,
    });
    expect(res.noteSkipped).toBe(false);
    expect(res.note).toBe('Interested in annual plan, call at 5pm');
    expect(res.text).toBe('[Kanban: Fresh / New → Following Up] Interested in annual plan, call at 5pm');
  });

  it('always records a non-empty log when the user skips writing a note', () => {
    const res = buildKanbanMoveLogText({
      fromStageLabel: 'Following Up',
      toStageLabel: 'Trial / Walk-In',
      note: '',
      noteSkipped: true,
    });
    expect(res.noteSkipped).toBe(true);
    expect(res.note).toBe('');
    expect(res.text).toBe('[Kanban: Following Up → Trial / Walk-In] Moved without note (skipped)');
  });

  it('treats whitespace-only notes as skipped while preserving the move log', () => {
    const res = buildKanbanMoveLogText({
      fromStageLabel: 'No Answer',
      toStageLabel: 'Out of Selection',
      note: '   ',
    });
    expect(res.noteSkipped).toBe(true);
    expect(res.text).toContain('Moved without note (skipped)');
  });

  it('builds a permanent audit entry with actor metadata for both noted and skipped moves', () => {
    const skipped = buildKanbanMoveAuditEntry({
      leadId: 'lead-123',
      leadName: 'Omar Hassan',
      memberId: 'MEM-99',
      fromStageLabel: 'Fresh / New',
      toStageLabel: 'No Answer',
      note: '',
      noteSkipped: true,
      followUpDate: '2026-12-22',
      performedBy: 'user-7',
      performedByName: 'Adel Sales',
      nowIso: '2026-12-21T14:20:00.000Z',
    });
    expect(skipped).toEqual({
      action: 'kanban_stage_move',
      category: 'sales_pipeline',
      entityType: 'lead',
      entityId: 'lead-123',
      entityName: 'Omar Hassan',
      memberId: 'MEM-99',
      fromStage: 'Fresh / New',
      toStage: 'No Answer',
      note: null,
      noteSkipped: true,
      summary: '[Kanban: Fresh / New → No Answer] Moved without note (skipped)',
      followUpDate: '2026-12-22',
      performedBy: 'user-7',
      performedByName: 'Adel Sales',
      timestamp: '2026-12-21T14:20:00.000Z',
      createdAt: '2026-12-21T14:20:00.000Z',
    });

    const noted = buildKanbanMoveAuditEntry({
      leadId: 'lead-456',
      fromStageLabel: 'Following Up',
      toStageLabel: 'Trial / Walk-In',
      note: 'Booked Saturday 6pm',
      noteSkipped: false,
      performedBy: 'user-7',
      performedByName: 'Adel Sales',
      nowIso: '2026-12-21T14:25:00.000Z',
    });
    expect(noted.note).toBe('Booked Saturday 6pm');
    expect(noted.noteSkipped).toBe(false);
    expect(noted.entityName).toBe('Unnamed Lead');
    expect(noted.memberId).toBeNull();
  });

  it('provides labels and quick chips for all 5 non-converted stages', () => {
    const stages = ['New', 'Follow Up', 'Trial', 'No Answer', 'Out of Selection'] as const;
    for (const s of stages) {
      expect(KANBAN_STAGE_LABELS[s].length).toBeGreaterThan(0);
      expect(KANBAN_QUICK_NOTE_CHIPS[s].length).toBeGreaterThanOrEqual(3);
    }
  });
});
