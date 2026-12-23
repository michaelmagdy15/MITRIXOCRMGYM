import { describe, expect, it } from 'vitest';
import {
  extractLegacyNumericMemberId,
  resolveUpdateClientMemberIdDecision,
} from './memberIdProtection';

describe('extractLegacyNumericMemberId', () => {
  it('extracts Andrew Atef legacy ID 5440 while ignoring redgitsId 31917 and Q1859', () => {
    const id = extractLegacyNumericMemberId({
      id: 'redgits-31917',
      redgitsId: '31917',
      memberId: '',
      barcode: 'Q1859',
      secondaryBarcodes: ['5440', '31917', 'Q1859'],
    });
    expect(id).toBe('5440');
  });

  it('ignores leadId/redgitsId and returns empty when only lead code exists', () => {
    const id = extractLegacyNumericMemberId({
      id: 'redgits-34767',
      redgitsId: '34767',
      leadId: '34767',
      memberId: '',
      barcode: '34767',
      secondaryBarcodes: ['34767'],
    });
    expect(id).toBe('');
  });

  it('extracts barcode numeric ID when distinct from redgitsId', () => {
    const id = extractLegacyNumericMemberId({
      id: 'redgits-27810',
      redgitsId: '27810',
      memberId: '',
      barcode: '4647',
      secondaryBarcodes: ['4647', '27810'],
    });
    expect(id).toBe('4647');
  });
});

describe('resolveUpdateClientMemberIdDecision', () => {
  it('NEVER allocates a new ID or creates a portal account when existing doc is missing', () => {
    const decision = resolveUpdateClientMemberIdDecision({
      existing: undefined,
      updateData: { packages: [{ id: '1' }] },
      existingLetterCode: '',
    });
    expect(decision).toEqual({ action: 'keep', shouldCreatePortal: false });
  });

  it('keeps an existing valid numeric memberId without allocating a new one', () => {
    const decision = resolveUpdateClientMemberIdDecision({
      existing: {
        id: 'redgits-31917',
        name: 'Andrew Atef',
        status: 'Expired',
        memberId: '5440',
        barcode: 'Q1859',
        redgitsId: '31917',
        secondaryBarcodes: ['5440', '31917', 'Q1859'],
      },
      updateData: { status: 'Active' },
      existingLetterCode: 'Q1859',
    });
    expect(decision.action).toBe('keep');
    expect(decision.value).toBe('5440');
    expect(decision.shouldCreatePortal).toBe(true);
  });

  it('restores legacy numeric ID from secondaryBarcodes when memberId is blank and no letter code', () => {
    const decision = resolveUpdateClientMemberIdDecision({
      existing: {
        id: 'redgits-27810',
        name: 'Yousef Ashmawy',
        status: 'Active',
        memberId: '',
        barcode: '4647',
        redgitsId: '27810',
        secondaryBarcodes: ['4647', '27810'],
      },
      updateData: { phone: '01020500272' },
    });
    expect(decision.action).toBe('restore_legacy');
    expect(decision.value).toBe('4647');
    expect(decision.shouldCreatePortal).toBe(true);
  });

  it('never allocates an ID or portal for a Lead on unrelated profile edits', () => {
    const decision = resolveUpdateClientMemberIdDecision({
      existing: {
        id: 'redgits-34767',
        name: 'Lina Mohamed',
        status: 'Lead',
        memberId: '',
        barcode: '34767',
        redgitsId: '34767',
      },
      updateData: { salesName: 'Sherif' },
    });
    expect(decision).toEqual({ action: 'keep', shouldCreatePortal: false });
  });

  it('allocates a new ID only on explicit Lead conversion with no existing ID/code', () => {
    const decision = resolveUpdateClientMemberIdDecision({
      existing: {
        id: 'redgits-34767',
        name: 'Lina Mohamed',
        status: 'Lead',
        memberId: '',
        barcode: '34767',
        redgitsId: '34767',
      },
      updateData: { status: 'Active' },
    });
    expect(decision).toEqual({ action: 'allocate_new', shouldCreatePortal: true });
  });

  it('refuses to create a portal account when client name is empty', () => {
    const decision = resolveUpdateClientMemberIdDecision({
      existing: {
        id: 'redgits-99999',
        name: '',
        status: 'Active',
        memberId: '5999',
      },
      updateData: { phone: '01000000000' },
    });
    expect(decision.action).toBe('keep');
    expect(decision.shouldCreatePortal).toBe(false);
  });

  it('sets letter code when existing is a Lead converting with a Q/O/C/P code', () => {
    const decision = resolveUpdateClientMemberIdDecision({
      existing: {
        id: 'redgits-24178',
        name: 'Mohamed Eissa',
        status: 'Lead',
        memberId: '',
        barcode: 'O1046',
      },
      updateData: { status: 'Active' },
      existingLetterCode: 'O1046',
    });
    expect(decision).toEqual({
      action: 'set_letter',
      value: 'O1046',
      prefix: 'O',
      shouldCreatePortal: true,
    });
  });

  it('never sets shouldCreatePortal when portalUserId already exists', () => {
    const decision = resolveUpdateClientMemberIdDecision({
      existing: {
        id: 'redgits-34748',
        name: 'mahmoud sabry',
        status: 'Active',
        memberId: '5760',
        portalUserId: 'uid-123',
      },
      updateData: { notes: 'hello' },
    });
    expect(decision.action).toBe('keep');
    expect(decision.shouldCreatePortal).toBe(false);
  });
});
