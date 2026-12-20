import type { User } from '../types';
import { isGeneralManagerOrCEO } from './permissions';

/** Window (ms) after blacklisting during which a restore counts as a misclick undo. */
export const BLACKLIST_MISCLICK_WINDOW_MS = 15 * 60 * 1000;

export const BLACKLIST_RESTORE_REQUESTS_COLLECTION = 'blacklistRestoreRequests';

export type BlacklistRestoreRequestType = 'misclick' | 'standard';
export type BlacklistRestoreRequestStatus = 'pending' | 'approved' | 'rejected';

export interface BlacklistRestoreRequest {
  id: string;
  clientId: string;
  clientName: string;
  memberId?: string | null;
  type: BlacklistRestoreRequestType;
  priority: 'high' | 'normal';
  reason: string;
  requestedBy: { id: string; name: string };
  requestedAt: string;
  status: BlacklistRestoreRequestStatus;
  decidedBy?: { id: string; name: string } | null;
  decidedAt?: string | null;
  decisionNote?: string | null;
  direct?: boolean;
}

const APPROVER_ROLES = new Set(['super_admin', 'admin', 'crm_admin', 'owner']);

/**
 * Single source of truth for who may approve (or directly perform) a Black-List restore.
 * To restrict later (e.g. to Mr. Fadi / Mr. Khalid), add an email allow-list here and
 * mirror it in apps/inzan-db/worker/blacklistGuardrails.ts#isWorkerBlacklistApprover.
 */
export function canApproveBlacklistRestore(user: User | null | undefined): boolean {
  if (!user) return false;
  if (APPROVER_ROLES.has(String(user.role || '').trim().toLowerCase())) return true;
  return isGeneralManagerOrCEO(user);
}

function toMs(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.getTime() : null;
  if (typeof value === 'object' && value && typeof (value as any).toMillis === 'function') {
    const n = Number((value as any).toMillis());
    return Number.isFinite(n) ? n : null;
  }
  const n = Date.parse(String(value));
  return Number.isFinite(n) ? n : null;
}

/** True when `blacklistedAt` is known and no more than 15 minutes ago (inclusive). */
export function isWithinMisclickWindow(blacklistedAt: unknown, nowMs: number = Date.now()): boolean {
  const at = toMs(blacklistedAt);
  if (at === null) return false;
  const elapsed = nowMs - at;
  return elapsed >= -60_000 && elapsed <= BLACKLIST_MISCLICK_WINDOW_MS;
}

export function getRestoreRequestType(blacklistedAt: unknown, nowMs: number = Date.now()): BlacklistRestoreRequestType {
  return isWithinMisclickWindow(blacklistedAt, nowMs) ? 'misclick' : 'standard';
}

/** Misclick (high priority) first, then oldest request first. */
export function sortRestoreRequests<T extends Pick<BlacklistRestoreRequest, 'type' | 'requestedAt'>>(rows: T[]): T[] {
  return [...rows].sort((a, b) => {
    const pa = a.type === 'misclick' ? 0 : 1;
    const pb = b.type === 'misclick' ? 0 : 1;
    if (pa !== pb) return pa - pb;
    return (toMs(a.requestedAt) ?? 0) - (toMs(b.requestedAt) ?? 0);
  });
}
