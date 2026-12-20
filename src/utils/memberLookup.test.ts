import { describe, expect, it } from 'vitest';
import { resolveExactSearchClient, resolveClientForCheckIn } from './memberLookup';

describe('resolveExactSearchClient', () => {
  const micheal821 = {
    id: 'redgits-4119',
    name: 'Micheal Magdy',
    memberId: '821',
    redgitsId: '4119',
    leadId: '4119',
    barcode: 'O904',
    secondaryBarcodes: ['O904', '821', '4119'],
    status: 'Active',
  };

  const legacy821 = {
    id: 'redgits-821',
    name: 'Mohamed Abo Talib',
    memberId: '514',
    redgitsId: '821',
    leadId: '821',
    barcode: '514',
    secondaryBarcodes: ['514', '821'],
    status: 'Expired',
  };

  const omar5120 = {
    id: 'redgits-30434',
    name: 'Omar Gareb',
    memberId: '5120',
    redgitsId: '30434',
    barcode: '5120',
    status: 'Active',
  };

  const q1821 = {
    id: 'redgits-29901',
    name: 'Sofian Ahmed',
    memberId: 'Q1821',
    redgitsId: '29901',
    status: 'Active',
  };

  const pureLead = {
    id: 'redgits-77123',
    name: 'Sarah Lead',
    leadId: '77123',
    redgitsId: '77123',
    status: 'Lead',
  };

  it('opens exact primary memberId #821 directly even when another expired record has redgitsId/leadId 821', () => {
    const clients = [legacy821, micheal821, omar5120, q1821];
    expect(resolveExactSearchClient(clients, '821')?.id).toBe('redgits-4119');
    expect(resolveExactSearchClient(clients, '#821')?.id).toBe('redgits-4119');
  });

  it('resolves Arabic numerals and prefixed IDs cleanly', () => {
    const clients = [legacy821, micheal821, omar5120, q1821];
    expect(resolveExactSearchClient(clients, '٥١٢٠')?.id).toBe('redgits-30434');
    expect(resolveExactSearchClient(clients, 'q1821')?.id).toBe('redgits-29901');
  });

  it('prefers unique Active member when duplicate records share the same primary memberId', () => {
    const expiredDup = { ...omar5120, id: 'dup-expired', status: 'Expired' };
    const mergedDup = { ...omar5120, id: 'dup-merged', status: 'Merged', mergedInto: 'redgits-30434' };
    expect(resolveExactSearchClient([expiredDup, mergedDup, omar5120], '5120')?.id).toBe('redgits-30434');
  });

  it('resolves pure lead by leadId/redgitsId when no member has that memberId', () => {
    const clients = [legacy821, micheal821, pureLead];
    expect(resolveExactSearchClient(clients, '77123')?.id).toBe('redgits-77123');
  });

  it('returns null for partial name queries that do not match an ID', () => {
    const clients = [legacy821, micheal821, omar5120];
    expect(resolveExactSearchClient(clients, 'mohamed')).toBeNull();
  });

  it('also keeps check-in priority intact on 821 collision', () => {
    const clients = [legacy821, micheal821];
    expect(resolveClientForCheckIn(clients, '821')?.client.id).toBe('redgits-4119');
  });
});
