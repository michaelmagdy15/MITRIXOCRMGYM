export const BLACKLIST_REP_ID = 'redgits-rep-black-list';
export const BLACKLIST_REP_NAME = 'Black-List';

/**
 * Returns true if the assigned rep value corresponds to the RedGITS Black-List account
 * or internal blacklist rep identifier.
 */
export function isBlacklistRepValue(val?: unknown): boolean {
  const s = String(val ?? '').trim();
  if (!s) return false;
  const lower = s.toLowerCase();
  if (lower === BLACKLIST_REP_ID) return true;
  return /^black[\s_-]*list$/.test(lower);
}

/**
 * Returns true when a member or lead has been rejected/blacklisted directly in CRM
 * or belongs to the legacy RedGITS "Black-List" salesperson account.
 */
export function isClientBlacklisted(client: any): boolean {
  if (!client || typeof client !== 'object') return false;
  if (client.isBlacklisted === true) return true;
  if (String(client.status || '').trim().toLowerCase() === 'blacklisted') return true;
  return (
    isBlacklistRepValue(client.salesName) ||
    isBlacklistRepValue(client.salesRep) ||
    isBlacklistRepValue(client.assignedTo)
  );
}
