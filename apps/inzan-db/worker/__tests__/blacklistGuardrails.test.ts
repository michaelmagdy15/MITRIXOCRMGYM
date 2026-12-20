import { describe, expect, it } from 'vitest';
import { isWorkerBlacklistApprover, validateClientBlacklistMutation } from '../blacklistGuardrails';

describe('blacklistGuardrails', () => {
  it('detects approvers', () => {
    expect(isWorkerBlacklistApprover({ role: 'super_admin' })).toBe(true);
    expect(isWorkerBlacklistApprover({ role: 'rep', isAdmin: true })).toBe(true);
    expect(isWorkerBlacklistApprover({ role: 'manager', permissionTemplateId: 'sys-ceo' })).toBe(true);
    expect(isWorkerBlacklistApprover({ role: 'manager', jobTitle: 'General Manager' })).toBe(true);
    expect(isWorkerBlacklistApprover({ role: 'sales_manager' })).toBe(false);
    expect(isWorkerBlacklistApprover(null)).toBe(false);
  });

  it('blocks un-blacklisting by non-approvers', () => {
    const r = validateClientBlacklistMutation({
      existingData: { isBlacklisted: true },
      nextData: { isBlacklisted: false, outOfSelection: false },
      isApprover: false,
    });
    expect(r.allowed).toBe(false);
    expect(r.status).toBe(403);
  });

  it('allows approvers, unrelated edits, and blacklisting', () => {
    expect(validateClientBlacklistMutation({ existingData: { isBlacklisted: true }, nextData: { isBlacklisted: false }, isApprover: true }).allowed).toBe(true);
    expect(validateClientBlacklistMutation({ existingData: { isBlacklisted: true }, nextData: { isBlacklisted: true, note: 'x' }, isApprover: false }).allowed).toBe(true);
    expect(validateClientBlacklistMutation({ existingData: { isBlacklisted: false }, nextData: { isBlacklisted: true }, isApprover: false }).allowed).toBe(true);
    expect(validateClientBlacklistMutation({ existingData: null, nextData: { name: 'a' }, isApprover: false }).allowed).toBe(true);
  });

  it('blocks deleting a blacklisted client by non-approvers', () => {
    expect(validateClientBlacklistMutation({ existingData: { outOfSelection: true }, nextData: null, isApprover: false }).allowed).toBe(false);
  });
});
