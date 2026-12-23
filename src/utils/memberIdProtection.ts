/**
 * Guards against overwriting existing member IDs or creating blank portal accounts
 * during client updates (e.g., when a client is outside the in-memory slice or a Lead
 * has an unrelated field edited).
 */

export type MemberIdUpdateAction =
  | 'keep'
  | 'set_letter'
  | 'restore_legacy'
  | 'allocate_new'
  | 'clear_lead';

export interface MemberIdUpdateDecision {
  action: MemberIdUpdateAction;
  value?: string;
  prefix?: string;
  shouldCreatePortal: boolean;
}

const RAW_OBJECT_PLACEHOLDERS = new Set(['null', 'undefined', '{}', '[object object]', 'nan']);

function sanitizeCodeToken(raw: unknown): string {
  if (raw === null || raw === undefined || typeof raw === 'object') return '';
  const cleaned = String(raw).replace(/^#/, '').trim();
  if (!cleaned) return '';
  if (RAW_OBJECT_PLACEHOLDERS.has(cleaned.toLowerCase())) return '';
  if (cleaned.toLowerCase().includes('[object object]')) return '';
  return cleaned;
}

/**
 * Extracts a genuine numeric Member ID (1-5 digits, < 100000) stored in `memberId`,
 * `barcode`, or `secondaryBarcodes` that is strictly distinct from the record's
 * internal RedGITS / Lead ID.
 */
export function extractLegacyNumericMemberId(clientData: Record<string, any> | null | undefined): string {
  if (!clientData) return '';
  const leadId = sanitizeCodeToken(clientData.leadId);
  const redgitsId = sanitizeCodeToken(clientData.redgitsId);
  const docIdDigits = sanitizeCodeToken(clientData.id).replace(/^redgits-/i, '');

  const excluded = new Set<string>(
    [leadId, redgitsId, /^\d+$/.test(docIdDigits) ? docIdDigits : ''].filter(Boolean)
  );

  const candidates: unknown[] = [
    clientData.memberId,
    clientData.barcode,
    ...(Array.isArray(clientData.secondaryBarcodes) ? clientData.secondaryBarcodes : []),
  ];

  for (const raw of candidates) {
    const token = sanitizeCodeToken(raw);
    if (!token) continue;
    if (!/^\d{1,5}$/.test(token)) continue;
    const num = Number.parseInt(token, 10);
    if (!Number.isFinite(num) || num <= 0 || num >= 100000) continue;
    if (excluded.has(token)) continue;
    return token;
  }
  return '';
}

function isValidLetterMemberCode(token: string): boolean {
  return /^[QCPO]\d+$/i.test(token);
}

function isValidRealMemberId(token: string, clientData: Record<string, any>): boolean {
  if (!token) return false;
  if (isValidLetterMemberCode(token)) return true;
  if (!/^\d{1,5}$/.test(token)) return false;
  const num = Number.parseInt(token, 10);
  if (!Number.isFinite(num) || num <= 0 || num >= 100000) return false;
  const leadId = sanitizeCodeToken(clientData.leadId);
  const redgitsId = sanitizeCodeToken(clientData.redgitsId);
  if (leadId && token === leadId) return false;
  if (redgitsId && token === redgitsId) return false;
  return true;
}

export function resolveUpdateClientMemberIdDecision(params: {
  existing: Record<string, any> | null | undefined;
  updateData: Record<string, any>;
  existingLetterCode?: string;
}): MemberIdUpdateDecision {
  const { existing, updateData } = params;
  const existingLetterCode = sanitizeCodeToken(params.existingLetterCode).toUpperCase();

  // CRITICAL GUARD #1: Never assume Active, allocate an ID, or create a portal account
  // when the authoritative existing client record could not be loaded.
  if (!existing) {
    return { action: 'keep', shouldCreatePortal: false };
  }

  const nextEffectiveStatus = String(updateData.status ?? existing.status ?? 'Active').trim();
  const prevStatus = String(existing.status ?? '').trim();
  const nextTypeOfClient = String(updateData.typeOfClient ?? existing.typeOfClient ?? '').trim().toLowerCase();
  const hasAnyPackages = Array.isArray(updateData.packages)
    ? updateData.packages.length > 0
    : Array.isArray(existing.packages) && existing.packages.length > 0;
  const isGuestWithoutPackages = nextTypeOfClient === 'guest' && !hasAnyPackages;
  const isLeadOrGuest = nextEffectiveStatus === 'Lead' || isGuestWithoutPackages;

  const explicitUpdateMemberId = sanitizeCodeToken(updateData.memberId);
  const existingMemberId = sanitizeCodeToken(existing.memberId);
  const existingLeadId = sanitizeCodeToken(existing.leadId || existing.redgitsId);
  const legacyNumericId = extractLegacyNumericMemberId(existing);

  const hasPortalAlready = Boolean(
    sanitizeCodeToken(existing.portalUserId) || sanitizeCodeToken(updateData.portalUserId)
  );
  const resolvedName = String(updateData.name ?? existing.name ?? '').trim();
  const canCreatePortalWithName = !hasPortalAlready && !isLeadOrGuest && resolvedName.length > 0;

  // Still a Lead or Guest without membership — never allocate a memberId or portal account.
  if (isLeadOrGuest) {
    return { action: 'keep', shouldCreatePortal: false };
  }

  // Caller explicitly supplied a new valid memberId.
  if (explicitUpdateMemberId) {
    return {
      action: 'keep',
      value: explicitUpdateMemberId,
      shouldCreatePortal: canCreatePortalWithName && isValidRealMemberId(explicitUpdateMemberId, existing),
    };
  }

  // Existing record already has a distinct real member ID (numeric or Q/C/P/O prefixed).
  const hasDistinctValidMemberId =
    Boolean(existingMemberId) &&
    (!existingLeadId || existingMemberId !== existingLeadId) &&
    isValidRealMemberId(existingMemberId, existing);

  if (hasDistinctValidMemberId) {
    // If existing is transitioning from Lead but already had a letter code, honor letter code if needed.
    if (prevStatus === 'Lead' && existingLetterCode && !isValidLetterMemberCode(existingMemberId)) {
      return {
        action: 'set_letter',
        value: existingLetterCode,
        prefix: existingLetterCode[0]!,
        shouldCreatePortal: canCreatePortalWithName,
      };
    }
    return {
      action: 'keep',
      value: existingMemberId,
      shouldCreatePortal: canCreatePortalWithName,
    };
  }

  // Existing memberId is empty or mirrors lead/redgitsId — check letter code first.
  if (existingLetterCode) {
    return {
      action: 'set_letter',
      value: existingLetterCode,
      prefix: existingLetterCode[0]!,
      shouldCreatePortal: canCreatePortalWithName,
    };
  }

  // Check if a real legacy numeric Member ID exists in barcode / secondaryBarcodes.
  if (legacyNumericId) {
    return {
      action: 'restore_legacy',
      value: legacyNumericId,
      shouldCreatePortal: canCreatePortalWithName,
    };
  }

  // CRITICAL GUARD #3: Only allocate a brand-new sequential ID when explicitly converting
  // a Lead to a non-Lead status, OR when a non-Lead record truly has no ID AND is being
  // activated / has packages.
  const isExplicitLeadConversion =
    prevStatus === 'Lead' && Boolean(updateData.status) && nextEffectiveStatus !== 'Lead';
  const isActiveNonLeadWithoutAnyId =
    prevStatus !== 'Lead' &&
    !existingMemberId &&
    (hasAnyPackages || Boolean(updateData.status && updateData.status !== 'Lead'));

  if (isExplicitLeadConversion || isActiveNonLeadWithoutAnyId) {
    return {
      action: 'allocate_new',
      shouldCreatePortal: canCreatePortalWithName,
    };
  }

  return {
    action: 'keep',
    shouldCreatePortal: false,
  };
}
