import type { Client } from '../types';
import { normalizeEgyptPhone } from './phoneUtils';

export interface ReferralTargetResolution {
  targetClientId: string | null;
  matchedClient: Client | null;
}

/**
 * Resolves the target Lead or Member profile ID for a referral or guest invite row.
 * Matches by explicit client ID first, then lead code, then normalized phone number,
 * and falls back to the stored client ID if the local client list has not yet refreshed.
 */
export function resolveReferralTargetClient(
  entry: {
    leadClientId?: string | null;
    guestClientId?: string | null;
    leadCode?: string | null;
    phone?: string | null;
    guestPhone?: string | null;
  } | null | undefined,
  clients: Client[] | null | undefined
): ReferralTargetResolution {
  if (!entry) return { targetClientId: null, matchedClient: null };

  const storedClientId = String(entry.leadClientId || entry.guestClientId || '').trim();
  const list = Array.isArray(clients) ? clients : [];

  if (storedClientId) {
    const byId = list.find((c) => c.id === storedClientId) || null;
    if (byId) return { targetClientId: byId.id, matchedClient: byId };
  }

  const rawCode = String(entry.leadCode || '').trim().toLowerCase();
  if (rawCode) {
    const byCode = list.find(
      (c) => String(c.leadId || c.redgitsId || '').trim().toLowerCase() === rawCode
    ) || null;
    if (byCode) return { targetClientId: byCode.id, matchedClient: byCode };
  }

  const rawPhone = String(entry.phone || entry.guestPhone || '').trim();
  if (rawPhone && rawPhone !== '—') {
    const normTarget = normalizeEgyptPhone(rawPhone);
    const byPhone =
      list.find((c) => {
        if (!c.phone) return false;
        const cPhone = String(c.phone).trim();
        if (cPhone === rawPhone) return true;
        if (normTarget && normalizeEgyptPhone(cPhone) === normTarget) return true;
        return false;
      }) || null;
    if (byPhone) return { targetClientId: byPhone.id, matchedClient: byPhone };
  }

  return {
    targetClientId: storedClientId || null,
    matchedClient: null,
  };
}
