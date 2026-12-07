import { describe, expect, it } from 'vitest';
import {
  buildClientSearchSql,
  buildFtsMatchQuery,
  extractClientFtsFields,
  normalizeClientSearchQuery,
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
});
