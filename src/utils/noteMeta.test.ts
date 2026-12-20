import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  cairoCurrentMonthKey,
  cairoDayKey,
  cairoDaysAgo,
  cairoRelativeHint,
  formatCairoNoteDate,
  formatNoteMeta,
  monthBounds,
  resolveNoteAuthor,
} from './noteMeta';
import { isOutOfSelectionLead } from './salesPipelineBuckets';
import { INTERACTION_OUTCOMES } from '../types';

// 2026-12-20 08:00 Cairo (UTC+2) == 06:00Z
const NOW = new Date('2026-12-20T06:00:00Z');

test('Cairo day boundary: 23:30Z on the 19th is already the 20th in Cairo', () => {
  assert.equal(cairoDayKey('2026-12-19T23:30:00Z'), '2026-12-20');
  assert.equal(cairoDayKey('2026-12-19T21:59:00Z'), '2026-12-19');
});

test('a note from yesterday (Cairo) never reads Today, even if same UTC day', () => {
  // 2026-12-20 01:00Z = 03:00 Cairo on the 20th; note at 2026-12-19T21:00Z = 23:00 Cairo on the 19th
  const now = new Date('2026-12-20T01:00:00Z');
  assert.equal(cairoDaysAgo('2026-12-19T21:00:00Z', now), 1);
  assert.equal(cairoRelativeHint('2026-12-19T21:00:00Z', now), 'Yesterday');
  // And the reverse: same UTC calendar day but different Cairo day
  const lateNow = new Date('2026-12-20T22:30:00Z'); // 00:30 Cairo on the 21st
  assert.equal(cairoRelativeHint('2026-12-20T10:00:00Z', lateNow), 'Yesterday');
});

test('absolute date label', () => {
  assert.equal(formatCairoNoteDate('2026-12-20T06:00:00Z', NOW), '20 Dec');
  assert.equal(formatCairoNoteDate('2026-12-20', NOW), '20 Dec');
  assert.equal(formatCairoNoteDate('2025-10-03T10:00:00Z', NOW), '3 Oct 2025');
  assert.equal(formatCairoNoteDate('', NOW), '');
  assert.equal(formatCairoNoteDate('not a date', NOW), '');
});

test('author resolution + one-line meta', () => {
  assert.equal(resolveNoteAuthor('Samir'), 'Samir');
  assert.equal(resolveNoteAuthor('Sales Rep'), '');
  assert.equal(resolveNoteAuthor(undefined), '');
  assert.equal(formatNoteMeta({ date: '2026-12-20T06:00:00Z', author: 'Samir' }, NOW).line, '20 Dec · Samir');
  const legacy = formatNoteMeta({ date: '2026-12-19T10:00:00Z' }, NOW);
  assert.equal(legacy.line, '19 Dec · —');
  assert.equal(legacy.relative, 'Yesterday');
  assert.equal(formatNoteMeta({}, NOW).line, '— · —');
});

test('Not Interested is a distinct outcome and buckets with lost leads', () => {
  assert.ok(INTERACTION_OUTCOMES.includes('Not Interested'));
  assert.ok(INTERACTION_OUTCOMES.includes('Rejected'));
  assert.equal(new Set(INTERACTION_OUTCOMES).size, INTERACTION_OUTCOMES.length);
  const lead = { id: 'x', interactions: [{ id: 'i', date: '2026-12-20T06:00:00Z', outcome: 'Not Interested', type: 'Call', notes: '' }] } as any;
  assert.equal(isOutOfSelectionLead(lead), true);
  const legacy = { id: 'y', interactions: [{ id: 'i', date: '2026-12-20T06:00:00Z', outcome: 'Rejected', type: 'Call', notes: '' }] } as any;
  assert.equal(isOutOfSelectionLead(legacy), true);
});

test('Cairo month key and month bounds', () => {
  assert.equal(cairoCurrentMonthKey(new Date('2026-11-30T23:00:00Z')), '2026-12');
  assert.deepEqual(monthBounds('2026-12'), { from: '2026-12-01', to: '2026-12-31', label: 'December 2026' });
  assert.deepEqual(monthBounds('2024-02'), { from: '2024-02-01', to: '2024-02-29', label: 'February 2024' });
  assert.equal(monthBounds('bad'), null);
});
