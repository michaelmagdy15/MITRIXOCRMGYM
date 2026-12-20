import { describe, it, expect } from 'vitest';
import { mergeMemberTimelineEntries, parseTimelineTimestampMs } from './memberTimeline';

describe('memberTimeline', () => {
  it('parses YYYY-MM-DD, DD-MM-YYYY, and ISO timestamps cleanly', () => {
    expect(parseTimelineTimestampMs('2026-10-17 13:13:18')).toBeGreaterThan(
      parseTimelineTimestampMs('13-11-2025 16:08:57')
    );
    expect(parseTimelineTimestampMs('13-11-2025 16:08:57')).toBeGreaterThan(
      parseTimelineTimestampMs('2025-10-15 17:12:46')
    );
  });

  it('merges, deduplicates, and sorts #4487 Call Center + notes newest-first across all sources', () => {
    const timeline = mergeMemberTimelineEntries({
      inlineComments: [],
      subComments: [
        {
          id: 'rg-cc-c-new',
          text: "[+1 min] [Thinking] Nesma’s group will get the same renewal rates as last year\n\n=22,500",
          author: 'Ragaa Wael',
          date: '2026-10-17 13:13:18',
          source: 'RedGITS Call Center',
          callType: 'Answered',
          status: 'Thinking',
        },
        {
          id: 'redgits-callnote-27012-1',
          text: '[Call Center · Answered] 3awz ybda2 starrting date 1/11',
          author: 'Ramo',
          date: '2025-10-15 17:12:46',
        },
        {
          id: 'redgits-note-27012',
          text: 'Barcode changed from P62 to o1420 on 13-11-2025 16:08:57 by Simary',
          author: 'Marwan Emad',
          date: '2025-10-14 19:00:10',
        },
      ],
      interactions: [
        {
          id: 'redgits-call-27012-1',
          type: 'Call',
          outcome: 'Interested',
          notes: '3awz ybda2 starrting date 1/11 (Answered by Ramo)',
          date: '2025-10-15 17:12:46',
        },
      ],
      callCenterLogs: [
        {
          id: 'rg-cc-redgits-27012-0',
          comment: '3awz ybda2 starrting date 1/11',
          createdBy: 'Ramo',
          createdAt: '2025-10-15T12:00:00.000Z',
          callType: 'Follow Up',
        },
      ],
      legacyNotes: 'Barcode changed from P62 to o1420 on 13-11-2025 16:08:57 by Simary',
    });

    // Duplicate entries across subComments, interactions, callCenterLogs, and legacyNotes collapse cleanly
    // Note: redgits-note-27012 had 2025-10-14 while legacyNotes extracted 13-11-2025; distinct dates are preserved
    expect(timeline[0]?.author).toBe('Ragaa Wael');
    expect(timeline[0]?.callType).toBe('Answered');
    expect(timeline[0]?.status).toBe('Thinking');
    expect(timeline[0]?.text).toContain('22,500');

    const ramoEntries = timeline.filter((t) => t.text.includes('3awz ybda2 starrting date 1/11'));
    expect(ramoEntries).toHaveLength(1);
    expect(ramoEntries[0]?.author).toBe('Ramo');
    expect(ramoEntries[0]?.date).toBe('2025-10-15 17:12:46');
  });
});
