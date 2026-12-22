/**
 * Resolves a stored value that could be either a Firebase UID or a plain name string
 * to a human-readable display name.
 *
 * Firebase UIDs are base62, typically 28 chars. If the value matches a user by id,
 * return that user's name. Otherwise treat the value as already being a name and
 * return it as-is (covers legacy records that stored names directly).
 */
import { formatHistoricalUserLabel, isArchivedStaff } from './staffLifecycle';

type UserLike = { id: string; name?: string; email?: string; status?: string; archivedAt?: string };

const userMapCache = new WeakMap< ReadonlyArray<UserLike>, Map<string, UserLike>>();

function getUserLookupMap(users: ReadonlyArray<UserLike>): Map<string, UserLike> {
  let map = userMapCache.get(users);
  if (!map) {
    map = new Map<string, UserLike>();
    for (const u of users) {
      if (u && u.id) map.set(u.id, u);
    }
    userMapCache.set(users, map);
  }
  return map;
}

export function resolveUserDisplay(
  value: string | undefined | null,
  users: Array<{ id: string; name?: string; email?: string; status?: string; archivedAt?: string }> = [],
  fallback = ''
): string {
  if (!value) return fallback;
  if (!Array.isArray(users) || users.length === 0) return value;
  const user = getUserLookupMap(users).get(value);
  if (user) {
    const base = user.name || user.email || fallback;
    if (!base) return fallback;
    return isArchivedStaff(user) ? `${base} (Archived)` : base;
  }
  return formatHistoricalUserLabel(value, users, fallback) || value; // already a plain name string
}
