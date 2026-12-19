export interface WorkerTransferFilterCriteria {
  autoReport?: string;
  multiMemberIds?: string;
  memberId?: string;
  idFrom?: string;
  idTo?: string;
  code?: string;
  types?: string[];
  genders?: string[];
  salesReps?: string[];
  trainers?: string[];
  packages?: string[];
  createDateFrom?: string;
  createDateTo?: string;
  leadFrom?: string;
  advertising?: string;
  packageCategories?: string[];
  expireDateFrom?: string;
  expireDateTo?: string;
  birthDateFrom?: string;
  birthDateTo?: string;
  birthDayMonth?: string;
  askFor?: string[];
  nationality?: string;
  stage?: string;
  callFilter?: 'all' | 'has_call' | 'no_call';
  commentQuery?: string;
}

export function parseWorkerMultiMemberIds(raw?: string): string[] {
  return Array.from(
    new Set(
      String(raw || '')
        .split(/[\s,;|\n\r]+/)
        .map((s) => s.trim().replace(/^#/, ''))
        .filter(Boolean)
    )
  );
}

function extractNumericId(raw: unknown): number | null {
  const s = String(raw ?? '').trim().replace(/^#/, '');
  if (!s) return null;
  if (/^\d+$/.test(s)) return Number(s);
  const digits = s.replace(/\D/g, '');
  return digits ? Number(digits) : null;
}

function normalizeYmd(raw: unknown): string {
  if (!raw) return '';
  const str = String(raw).trim();
  const iso = str.match(/^(\d{4}-\d{2}-\d{2})/);
  if (iso?.[1]) return iso[1];
  const ms = Date.parse(str);
  if (Number.isNaN(ms)) return '';
  return new Date(ms).toISOString().slice(0, 10);
}

function extractBirthMonth(raw: unknown): string {
  if (!raw) return '';
  const ymd = normalizeYmd(raw);
  if (ymd.length >= 7) return ymd.slice(5, 7);
  const slash = String(raw).trim().match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{2,4})/);
  if (slash?.[1]) return slash[1].padStart(2, '0');
  return '';
}

function isBlacklistRepStr(val: unknown): boolean {
  const s = String(val ?? '').trim().toLowerCase();
  if (!s) return false;
  return s === 'redgits-rep-black-list' || /^black[\s_-]*list$/.test(s);
}

function isWorkerDocBlacklisted(client: Record<string, unknown>, statusLower: string): boolean {
  if (client.isBlacklisted === true || statusLower === 'blacklisted') return true;
  return (
    isBlacklistRepStr(client.salesName) ||
    isBlacklistRepStr(client.salesRep) ||
    isBlacklistRepStr(client.assignedTo)
  );
}

function toValidWorkerMs(raw: unknown): number | null {
  if (!raw) return null;
  if (typeof raw === 'object' && raw !== null && typeof (raw as { seconds?: number }).seconds === 'number') {
    const ms = (raw as { seconds: number }).seconds * 1000;
    return Number.isFinite(ms) && ms > 0 ? ms : null;
  }
  const str = String(raw).trim();
  if (!str) return null;
  const parsed = Date.parse(str);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function isWorkerReferralOrInvitationLead(client: Record<string, unknown>): boolean {
  if (client.referredByClientId || client.guestOf) return true;
  const fields = [
    client.source,
    client.comeFromType,
    client.advertisingSource,
    client.typeOfClient,
    client.category,
  ]
    .map((v) => String(v ?? '').trim().toLowerCase())
    .filter(Boolean);

  return fields.some(
    (s) =>
      s.includes('referral') ||
      s.includes('word of mouth') ||
      s.includes('wordofmouth') ||
      s.includes('word-of-mouth') ||
      s.includes('invit') ||
      s.includes('guest pass') ||
      s.includes('guest_pass')
  );
}

function isWorkerLeadFollowUpOwnershipExpired(
  client: Record<string, unknown>,
  statusLower: string,
  nowMs = Date.now()
): boolean {
  if (statusLower !== 'lead') return false;
  if (isWorkerDocBlacklisted(client, statusLower)) return false;
  if (isWorkerReferralOrInvitationLead(client)) return false;

  const lc = client.lastComment as Record<string, unknown> | undefined;
  const lcs = client.lastCommentSummary as Record<string, unknown> | undefined;
  const lcall = client.lastCall as Record<string, unknown> | undefined;
  const rawCandidates: unknown[] = [
    lc?.createdAt,
    lc?.date,
    lc?.timestamp,
    client.lastCommentDate,
    lcs?.date,
    lcall?.date,
    client.lastCallDate,
    client.lastContactDate,
    client.lastCalledAt,
  ];

  if (Array.isArray(client.comments)) {
    for (const c of client.comments) {
      if (c && typeof c === 'object') {
        const cr = c as Record<string, unknown>;
        rawCandidates.push(cr.createdAt || cr.date || cr.timestamp);
      }
    }
  }
  if (Array.isArray(client.interactions)) {
    for (const i of client.interactions) {
      if (i && typeof i === 'object') {
        const ir = i as Record<string, unknown>;
        rawCandidates.push(ir.date || ir.createdAt || ir.timestamp);
      }
    }
  }

  let anchorMs = -Infinity;
  for (const raw of rawCandidates) {
    const ms = toValidWorkerMs(raw);
    if (ms !== null && ms > anchorMs) {
      anchorMs = ms;
    }
  }
  if (!Number.isFinite(anchorMs) || anchorMs <= 0) {
    anchorMs = toValidWorkerMs(client.createdAt) ?? -Infinity;
  }
  if (!Number.isFinite(anchorMs) || anchorMs <= 0) return false;

  const daysSince = Math.max(0, Math.floor((nowMs - anchorMs) / 86_400_000));
  return daysSince > 60;
}

function isWorkerOutOfSelectionText(raw: unknown): boolean {
  const s = String(raw ?? '');
  if (!s.trim()) return false;
  return /out[\s_-]*of[\s_-]*select|outofselection|\boos\b|بلاك\s*ليست/i.test(s);
}

function workerDocMatchesCommentKeyword(
  client: Record<string, unknown>,
  keyword: string,
  subcollectionMatchedIds?: Set<string>
): boolean {
  const docId = String(client.id || '');
  if (docId && subcollectionMatchedIds?.has(docId)) {
    return true;
  }
  const needle = String(keyword || '').trim().toLowerCase();
  if (!needle) return true;

  const lc = client.lastComment as Record<string, unknown> | undefined;
  const lcs = client.lastCommentSummary as Record<string, unknown> | undefined;
  const lcall = client.lastCall as Record<string, unknown> | undefined;
  const commentsArr = Array.isArray(client.comments) ? (client.comments as Array<Record<string, unknown>>) : [];
  const interactionsArr = Array.isArray(client.interactions) ? (client.interactions as Array<Record<string, unknown>>) : [];

  const hay = [
    lc?.text,
    lcs?.text,
    lcall?.text,
    client.lastCallText,
    client.lastNote,
    client.notes,
    client.legacyNotes,
    client.frontDeskNote,
    client.stage,
    client.category,
    client.blacklistReason,
    ...commentsArr.map((c) => `${c?.text ?? ''} ${c?.comment ?? ''}`),
    ...interactionsArr.map((i) => `${i?.notes ?? ''} ${i?.outcome ?? ''}`),
  ]
    .map((v) => String(v ?? '').toLowerCase())
    .join(' | ');

  if (isWorkerOutOfSelectionText(needle)) {
    return client.outOfSelection === true || isWorkerOutOfSelectionText(hay);
  }
  return hay.includes(needle);
}

export function docMatchesWorkerTransferCriteria(
  client: Record<string, unknown>,
  criteria: WorkerTransferFilterCriteria,
  repAliasLookup?: Record<string, string[]>,
  subcollectionMatchedIds?: Set<string>
): boolean {
  if (!client || client.isDeleted || client.mergedInto) return false;
  const statusLower = String(client.status || '').trim().toLowerCase();
  if (statusLower === 'merged') return false;

  const multiIds = parseWorkerMultiMemberIds(criteria.multiMemberIds);
  if (multiIds.length > 0) {
    const sec = Array.isArray(client.secondaryBarcodes) ? client.secondaryBarcodes : [];
    const tokens = [
      client.id,
      client.memberId,
      client.leadId,
      client.redgitsId,
      client.barcode,
      client.cardId,
      client.legacyMemberId,
      ...sec,
    ]
      .map((v) => String(v || '').trim().replace(/^#/, '').toLowerCase())
      .filter(Boolean);
    if (!multiIds.some((tok) => tokens.includes(tok.toLowerCase()))) return false;
  }

  const memberIdFilter = String(criteria.memberId || '').trim().replace(/^#/, '').toLowerCase();
  if (memberIdFilter) {
    const haystack = [client.memberId, client.leadId, client.redgitsId, client.id, client.cardId]
      .map((v) => String(v || '').trim().toLowerCase())
      .join(' ');
    if (!haystack.includes(memberIdFilter)) return false;
  }

  const fromNum = extractNumericId(criteria.idFrom);
  const toNum = extractNumericId(criteria.idTo);
  if (fromNum !== null || toNum !== null) {
    const nums = [client.memberId, client.leadId, client.redgitsId, client.cardId]
      .map(extractNumericId)
      .filter((n): n is number => n !== null);
    if (nums.length === 0) return false;
    if (!nums.some((n) => (fromNum === null || n >= fromNum) && (toNum === null || n <= toNum))) {
      return false;
    }
  }

  const codeFilter = String(criteria.code || '').trim().toLowerCase();
  if (codeFilter) {
    const sec = Array.isArray(client.secondaryBarcodes) ? client.secondaryBarcodes : [];
    const codeTokens = [
      client.barcode,
      client.memberId,
      client.memberCodePrefix ? `${client.memberCodePrefix}${client.memberId || ''}` : '',
      client.accountNumber,
      ...sec,
    ]
      .map((v) => String(v || '').trim().toLowerCase())
      .filter(Boolean);
    if (!codeTokens.some((t) => t.includes(codeFilter))) return false;
  }

  const types = (criteria.types || []).map((t) => String(t).toLowerCase()).filter(Boolean);
  if (types.length > 0 && !types.includes('all')) {
    const isNearly =
      statusLower === 'nearly expired' || statusLower === 'nearly_expired' || client.isNearlyExpired === true;
    const isBlacklisted = isWorkerDocBlacklisted(client, statusLower);
    const okType = types.some((t) => {
      if (t === 'blacklisted') return isBlacklisted;
      if (t === 'out_of_selection_unblacklisted') {
        return (
          !isBlacklisted &&
          (client.outOfSelection === true ||
            workerDocMatchesCommentKeyword(client, 'out of selection', subcollectionMatchedIds))
        );
      }
      if (t === 'expired_followup_60d') return isWorkerLeadFollowUpOwnershipExpired(client, statusLower);
      if (t === 'active') return statusLower === 'active' || isNearly;
      if (t === 'expired') return statusLower === 'expired';
      if (t === 'lead') return statusLower === 'lead';
      if (t === 'hold') return statusLower === 'hold' || statusLower === 'frozen';
      if (t === 'nearly_expired') return isNearly;
      return statusLower === t;
    });
    if (!okType) return false;
  }

  const genders = (criteria.genders || []).map((g) => String(g).trim().toLowerCase()).filter(Boolean);
  if (genders.length > 0 && !genders.includes('all')) {
    if (!genders.includes(String(client.gender || '').trim().toLowerCase())) return false;
  }

  const salesReps = (criteria.salesReps || []).map((s) => String(s).trim()).filter(Boolean);
  if (salesReps.length > 0 && !salesReps.includes('all')) {
    const repVals = [client.assignedTo, client.salesName, client.salesRep]
      .map((v) => String(v || '').trim().toLowerCase())
      .filter((v) => v && v !== 'unassigned' && v !== 'none');
    const isUnassigned = repVals.length === 0;
    const matchedRep = salesReps.some((target) => {
      const tLower = target.toLowerCase();
      if (tLower === 'unassigned') return isUnassigned;
      if (isBlacklistRepStr(target)) return isWorkerDocBlacklisted(client, statusLower);
      if (repVals.includes(tLower)) return true;
      const aliases = repAliasLookup?.[target] || repAliasLookup?.[tLower] || [];
      return aliases.some((a) => repVals.includes(String(a).toLowerCase()));
    });
    if (!matchedRep) return false;
  }

  const trainers = (criteria.trainers || []).map((t) => String(t).trim().toLowerCase()).filter(Boolean);
  if (trainers.length > 0 && !trainers.includes('all')) {
    const pkgs = Array.isArray(client.packages) ? (client.packages as Array<Record<string, unknown>>) : [];
    const cTrainers = [
      client.trainerName,
      client.coachName,
      client.coachId,
      client.ptCoachId,
      ...pkgs.map((p) => p?.coachName || p?.trainerName || p?.coachId),
    ]
      .map((v) => String(v || '').trim().toLowerCase())
      .filter(Boolean);
    if (!trainers.some((tr) => cTrainers.some((ct) => ct === tr || ct.includes(tr)))) return false;
  }

  const packages = (criteria.packages || []).map((p) => String(p).trim().toLowerCase()).filter(Boolean);
  if (packages.length > 0 && !packages.includes('all')) {
    const pkgs = Array.isArray(client.packages) ? (client.packages as Array<Record<string, unknown>>) : [];
    const cPkgs = [
      client.packageType,
      client.primaryPackageName,
      client.secondaryPackageName,
      ...pkgs.map((p) => p?.packageName || p?.name),
    ]
      .map((v) => String(v || '').trim().toLowerCase())
      .filter(Boolean);
    if (!packages.some((pf) => cPkgs.some((cp) => cp === pf || cp.includes(pf)))) return false;
  }

  const pkgCats = (criteria.packageCategories || []).map((c) => String(c).trim().toLowerCase()).filter(Boolean);
  if (pkgCats.length > 0 && !pkgCats.includes('all')) {
    const pkgs = Array.isArray(client.packages) ? (client.packages as Array<Record<string, unknown>>) : [];
    const cCats = [
      client.memberCategory,
      client.category,
      client.packageCategory,
      ...pkgs.map((p) => p?.packageCategory || p?.category),
    ]
      .map((v) => String(v || '').trim().toLowerCase())
      .filter(Boolean);
    if (!pkgCats.some((cf) => cCats.some((cc) => cc === cf || cc.includes(cf)))) return false;
  }

  if (criteria.createDateFrom || criteria.createDateTo) {
    const createdYmd = normalizeYmd(client.createdAt);
    if (!createdYmd) return false;
    if (criteria.createDateFrom && createdYmd < criteria.createDateFrom) return false;
    if (criteria.createDateTo && createdYmd > criteria.createDateTo) return false;
  }

  if (criteria.expireDateFrom || criteria.expireDateTo) {
    const expYmd = normalizeYmd(client.membershipExpiry);
    if (!expYmd) return false;
    if (criteria.expireDateFrom && expYmd < criteria.expireDateFrom) return false;
    if (criteria.expireDateTo && expYmd > criteria.expireDateTo) return false;
  }

  const dobRaw = client.dateOfBirth || client.dob || client.birthDate;
  if (criteria.birthDateFrom || criteria.birthDateTo) {
    const dobYmd = normalizeYmd(dobRaw);
    if (!dobYmd) return false;
    if (criteria.birthDateFrom && dobYmd < criteria.birthDateFrom) return false;
    if (criteria.birthDateTo && dobYmd > criteria.birthDateTo) return false;
  }
  const birthMonth = String(criteria.birthDayMonth || '').trim();
  if (birthMonth && birthMonth !== 'all') {
    if (extractBirthMonth(dobRaw) !== birthMonth.padStart(2, '0')) return false;
  }

  const leadFromFilter = String(criteria.leadFrom || '').trim().toLowerCase();
  if (leadFromFilter && leadFromFilter !== 'all' && leadFromFilter !== 'select') {
    const cLeadFrom = [client.comeFromType, client.typeOfClient, client.source]
      .map((v) => String(v || '').trim().toLowerCase())
      .filter(Boolean);
    if (!cLeadFrom.some((v) => v === leadFromFilter || v.includes(leadFromFilter))) return false;
  }

  const advFilter = String(criteria.advertising || '').trim().toLowerCase();
  if (advFilter && advFilter !== 'all' && advFilter !== 'select') {
    const cAdv = [client.advertisingSource, client.source, client.comeFromType]
      .map((v) => String(v || '').trim().toLowerCase())
      .filter(Boolean);
    if (!cAdv.some((v) => v === advFilter || v.includes(advFilter))) return false;
  }

  const askForList = (criteria.askFor || []).map((a) => String(a).trim().toLowerCase()).filter(Boolean);
  if (askForList.length > 0 && !askForList.includes('all')) {
    const lc = client.lastCall as Record<string, unknown> | undefined;
    const askHay = [
      client.askFor,
      client.interest,
      client.packageType,
      client.notes,
      client.frontDeskNote,
      client.lastCallText,
      lc?.text,
    ]
      .map((v) => String(v || '').toLowerCase())
      .join(' ');
    if (!askForList.some((af) => askHay.includes(af))) return false;
  }

  const natFilter = String(criteria.nationality || '').trim().toLowerCase();
  if (natFilter) {
    const cNat = String(client.nationality || client.country || '').trim().toLowerCase();
    if (!cNat.includes(natFilter)) return false;
  }

  const stageFilter = String(criteria.stage || '').trim();
  if (stageFilter && stageFilter !== 'All') {
    if (String(client.stage || 'New') !== stageFilter) return false;
  }

  if (criteria.callFilter && criteria.callFilter !== 'all') {
    const lc = client.lastCall as Record<string, unknown> | undefined;
    const lcm = client.lastComment as Record<string, unknown> | undefined;
    const hasCall =
      Boolean(lc?.text) ||
      Boolean(String(client.lastCallText || '').trim()) ||
      Boolean(lcm?.text) ||
      Boolean(String(client.lastContactDate || client.lastCalledAt || '').trim()) ||
      (Array.isArray(client.comments) && client.comments.length > 0) ||
      (Array.isArray(client.interactions) && client.interactions.length > 0);
    if (criteria.callFilter === 'has_call' && !hasCall) return false;
    if (criteria.callFilter === 'no_call' && hasCall) return false;
  }

  const commentQuery = String(criteria.commentQuery || '').trim();
  if (commentQuery && !types.includes('out_of_selection_unblacklisted')) {
    if (!workerDocMatchesCommentKeyword(client, commentQuery, subcollectionMatchedIds)) return false;
  }

  return true;
}
