export const PRESENCE_ACTIVE_WINDOW_MINUTES = 5;

export interface PresenceRecord {
  staffId: string;
  fullName: string;
  department: string;
  jobTitle: string;
  activeView: string;
  entityTitle: string;
  lastSeenAt: string;
}

export interface LiveActivityItem {
  id: string;
  entityType: string;
  entityId: string;
  actorName: string;
  action: string;
  details: Record<string, unknown>;
  createdAt: string;
}

export function isPresenceActive(
  lastSeenAt: string,
  nowMs = Date.now(),
  windowMinutes = PRESENCE_ACTIVE_WINDOW_MINUTES
): boolean {
  if (!lastSeenAt || typeof lastSeenAt !== 'string') return false;
  const parsed = Date.parse(lastSeenAt);
  if (!Number.isFinite(parsed)) return false;
  const ageMs = nowMs - parsed;
  if (ageMs < -60_000) return false;
  return ageMs <= windowMinutes * 60_000;
}

export function sanitizePresenceInput(input: {
  activeView?: unknown;
  entityTitle?: unknown;
  logOpen?: unknown;
}): {
  activeView: string;
  entityTitle: string;
  logOpen: boolean;
} {
  const rawView = typeof input?.activeView === 'string' ? input.activeView.trim() : '';
  const activeView = (rawView || 'dashboard').slice(0, 80);
  const rawTitle = typeof input?.entityTitle === 'string' ? input.entityTitle.trim() : '';
  const entityTitle = rawTitle.slice(0, 140);
  const logOpen = input?.logOpen === true;
  return { activeView, entityTitle, logOpen };
}
