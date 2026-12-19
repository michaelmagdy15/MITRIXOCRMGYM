import { describe, expect, it } from 'vitest';
import {
  buildClientSearchSql,
  buildFtsMatchQuery,
  buildPaymentsPageSql,
  extractClientFtsFields,
  getMemberCodeVariantsWorker,
  normalizeClientSearchQuery,
  normalizeEgyptPhoneWorker,
  projectSlimClientDoc,
  scoreClientDocMatch,
} from '../clientSearch';
import type { StoredDoc } from '../../shared/queryEngine';

function makeClient(id: string, data: Record<string, unknown>): StoredDoc {
  return { id, data, createdAt: 1000, updatedAt: 2000 };
}

describe('worker clientSearch', () => {
  it('normalizes Arabic numerals and splits multi-word queries', () => {
    const parsed = normalizeClientSearchQuery('٠١٠١٢٣٤٥٦٧٨');
    expect(parsed.digitsOnly).toBe('01012345678');
    expect(parsed.coreDigits).toBe('1012345678');
    expect(parsed.isNumericLike).toBe(true);

    const sql = buildClientSearchSql(parsed);
    expect(sql.whereClause).toContain("col_path = ?");
    expect(sql.binds).toContain('%1012345678%');
  });

  it('builds token AND clauses for multi-word names', () => {
    const parsed = normalizeClientSearchQuery('  Ahmed   Tarek ');
    const sql = buildClientSearchSql(parsed);
    expect(sql.binds).toEqual(['clients', '%ahmed%', '%ahmed%', '%tarek%', '%tarek%']);
  });

  it('scores ID-only scope strictly on ID fields and ignores name/phone', () => {
    const doc = makeClient('doc-1', {
      name: 'Ahmed Tarek',
      phone: '01012345678',
      memberId: '32319',
    });
    expect(scoreClientDocMatch(doc, normalizeClientSearchQuery('Ahmed'), 'id')).toBe(0);
    expect(scoreClientDocMatch(doc, normalizeClientSearchQuery('01012345678'), 'id')).toBe(0);
    expect(scoreClientDocMatch(doc, normalizeClientSearchQuery('32319'), 'id')).toBeGreaterThanOrEqual(900);
  });

  it('matches non-adjacent middle names, normalized phones, and prevents JSON-key false positives', () => {
    const doc = makeClient('m1', {
      name: 'Ahmed Mohamed Tarek',
      phone: '01012345678',
      normalized_phone: '+201012345678',
      email: 'ahmed@example.com',
      status: 'Active',
    });

    expect(scoreClientDocMatch(doc, normalizeClientSearchQuery('ahmed tarek'), 'all')).toBeGreaterThan(400);
    expect(scoreClientDocMatch(doc, normalizeClientSearchQuery('010 1234 5678'), 'all')).toBeGreaterThan(600);
    expect(scoreClientDocMatch(doc, normalizeClientSearchQuery('phone'), 'all')).toBe(0);
  });

  it('extracts normalized FTS fields with Egyptian phone variants and builds safe FTS5 queries', () => {
    const fts = extractClientFtsFields('doc-99', {
      name: 'Mariam Khaled',
      phone: '01098765432',
      memberId: 'INZ-32319',
      barcode: '32319',
      packages: [{ name: '6 Months Membership' }],
    });
    expect(fts.phone).toContain('01098765432');
    expect(fts.phone).toContain('1098765432');
    expect(fts.identifiers).toContain('inz-32319');
    expect(fts.packagesText).toContain('6 months membership');

    const qAll = buildFtsMatchQuery(normalizeClientSearchQuery('Mariam "NOT"* OR'), 'all');
    expect(qAll).toBe('"mariam"* "not"* "or"*');

    const qId = buildFtsMatchQuery(normalizeClientSearchQuery('32319'), 'id');
    expect(qId).toBe('{member_id identifiers}:"32319"*');
  });

  it('ranks primary memberId (Lama 4705) strictly above legacy redgitsId/secondaryBarcodes collision (Sayed)', () => {
    const sayed = makeClient('redgits-4705', {
      name: 'Sayed el salamony',
      memberId: 'O451',
      barcode: 'O451',
      cardId: '4705',
      redgitsId: '4705',
      secondaryBarcodes: ['O451', '4705'],
      status: 'Active',
    });
    const lama = makeClient('redgits-5575', {
      name: 'Lama Tourky',
      memberId: '4705',
      barcode: 'Q1469',
      cardId: '5575',
      redgitsId: '5575',
      secondaryBarcodes: ['4705', '5575', 'Q1469'],
      status: 'Active',
    });

    const parsed = normalizeClientSearchQuery('4705');
    expect(scoreClientDocMatch(lama, parsed, 'id')).toBeGreaterThan(scoreClientDocMatch(sayed, parsed, 'id'));
    expect(scoreClientDocMatch(lama, parsed, 'all')).toBeGreaterThan(scoreClientDocMatch(sayed, parsed, 'all'));
  });

  it('strips heavy historical arrays and preserves freezeCount in slim projections', () => {
    const heavy = makeClient('c-heavy', {
      name: 'Omar Sherif',
      memberId: '821',
      status: 'Active',
      freezeHistory: [{ start: '2026-01-01', days: 7 }, { start: '2026-02-01', days: 5 }],
      comments: [{ text: 'old note' }],
      interactions: [{ notes: 'call' }],
      documents: [{ url: 'https://example.com/id.jpg' }],
      legacyNotes: 'large blob',
      rawRedgits: { dump: true },
      pendingPhotoURL: `data:image/jpeg;base64,${'A'.repeat(3000)}`,
    });

    const slim = projectSlimClientDoc(heavy);
    expect(slim.data.name).toBe('Omar Sherif');
    expect(slim.data.memberId).toBe('821');
    expect(slim.data.freezeCount).toBe(2);
    expect(slim.data.pendingPhotoURL).toBe('__INLINE_PENDING_PHOTO__');
    expect(slim.data.freezeHistory).toBeUndefined();
    expect(slim.data.comments).toBeUndefined();
    expect(slim.data.interactions).toBeUndefined();
    expect(slim.data.documents).toBeUndefined();
    expect(slim.data.legacyNotes).toBeUndefined();
    expect(slim.data.rawRedgits).toBeUndefined();
  });

  it('builds safe SQL clauses for server-paginated payments and normalizes member phone/code variants', () => {
    const sql = buildPaymentsPageSql({
      dateFrom: '2026-01-01',
      dateTo: '2026-12-31',
      branch: 'Maxim Compound',
      method: 'Instapay',
      status: 'paid',
      q: '821',
    });
    expect(sql.whereClause).toContain("col_path = 'payments'");
    expect(sql.whereClause).toContain("json_extract(data, '$.branch') = ?");
    expect(sql.binds).toEqual([
      '2026-01-01',
      '2026-12-31',
      'Maxim Compound',
      '%instapay%',
      'paid',
      '%821%',
    ]);

    expect(normalizeEgyptPhoneWorker('01012345678')).toBe('+201012345678');
    expect(normalizeEgyptPhoneWorker('+20 101 234 5678')).toBe('+201012345678');
    expect(getMemberCodeVariantsWorker('INZ-821')).toEqual(['INZ-821', '821']);
    expect(getMemberCodeVariantsWorker('Q1935')).toContain('INZ-Q1935');
  });
});
