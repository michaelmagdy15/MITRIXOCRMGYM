import type { GuardrailDecision } from './financialGuardrails';

const APPROVER_ROLES = new Set(['super_admin', 'admin', 'crm_admin', 'owner']);
const APPROVER_TEMPLATES = new Set(['sys-owner', 'sys-ceo', 'sys-general-manager', 'sys-super-admin']);

export interface BlacklistApproverProfile {
  role?: string | null;
  isAdmin?: boolean | null;
  permissionTemplateId?: string | null;
  jobTitle?: string | null;
}

/**
 * Server-side mirror of src/utils/blacklistRestore.ts#canApproveBlacklistRestore.
 * Keep both in sync (e.g. when restricting to specific emails).
 */
export function isWorkerBlacklistApprover(p: BlacklistApproverProfile | null | undefined): boolean {
  if (!p) return false;
  if (p.isAdmin) return true;
  if (APPROVER_ROLES.has(String(p.role || '').trim().toLowerCase())) return true;
  if (APPROVER_TEMPLATES.has(String(p.permissionTemplateId || '').trim().toLowerCase())) return true;
  const title = String(p.jobTitle || '').trim().toLowerCase();
  return title === 'ceo' || title === 'gm' || title.includes('general manager') || title.includes('chief executive');
}

function isBlacklistedDoc(d: Record<string, unknown> | null | undefined): boolean {
  return Boolean(d && (d.isBlacklisted === true || d.outOfSelection === true));
}

/**
 * Rejects un-blacklisting a client (isBlacklisted/outOfSelection true -> false)
 * unless the actor is a blacklist-restore approver. Non-approvers must file a
 * `blacklistRestoreRequests` doc which an approver then applies.
 */
export function validateClientBlacklistMutation(input: {
  existingData: Record<string, unknown> | null;
  nextData: Record<string, unknown> | null;
  isApprover: boolean;
}): GuardrailDecision {
  const { existingData, nextData, isApprover } = input;
  if (isApprover || !isBlacklistedDoc(existingData)) return { allowed: true, status: 200 };
  if (nextData && isBlacklistedDoc(nextData)) return { allowed: true, status: 200 };
  return {
    allowed: false,
    status: 403,
    reason: 'Restoring a blacklisted client requires an approved restore request (General Manager / CEO).',
  };
}
