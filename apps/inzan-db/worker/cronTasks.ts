import type { StoredDoc } from '../shared/queryEngine';

export interface CronSweepResult {
  changedDocs: Array<{
    id: string;
    data: Record<string, unknown>;
    createdAt: number;
  }>;
  expiredCount: number;
  resumedCount: number;
}

export interface StaleLeadAutoUnassignPolicy {
  autoUnassignEnabled?: boolean;
  operationStartDate?: string;
  leadWarningDays?: number;
  leadExpiryDays?: number;
  autoUnassignSources?: string[];
  exemptReferralsFromAutoUnassign?: boolean;
}

export interface StaleLeadSweepNotification {
  id: string;
  data: Record<string, unknown>;
}

export interface StaleLeadSweepResult {
  enabled: boolean;
  graceActive: boolean;
  operationStartDate: string;
  leadWarningDays: number;
  leadExpiryDays: number;
  evaluatedAssignedCount: number;
  warningCount: number;
  newWarningsQueued: number;
  unassignedCount: number;
  changedClientDocs: Array<{
    id: string;
    data: Record<string, unknown>;
    createdAt: number;
  }>;
  notifications: StaleLeadSweepNotification[];
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function normalizeIsoDate(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().slice(0, 10);
  return ISO_DATE_RE.test(trimmed) ? trimmed : null;
}

export function getCairoTodayIso(nowMs: number = Date.now()): string {
  // Africa/Cairo is UTC+2 (UTC+3 DST part of year; Intl formats Cairo reliably when available)
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Cairo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date(nowMs));
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {
    // Fallback to UTC+2 offset
  }
  return new Date(nowMs + 2 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/**
 * Pure sweep function that checks client packages and top-level expiry/freeze dates
 * and returns only the documents that actually changed state.
 */
export function sweepExpiredAndFrozenClients(
  docs: StoredDoc[],
  todayIso: string
): CronSweepResult {
  const changedDocs: CronSweepResult['changedDocs'] = [];
  let expiredCount = 0;
  let resumedCount = 0;

  for (const doc of docs) {
    const data = doc.data || {};
    // Merged duplicate records do not maintain independent live lifecycle state
    if (data.mergedInto) continue;

    let docModified = false;
    let docResumed = false;
    let docExpired = false;

    const nextData: Record<string, unknown> = { ...data };

    if (Array.isArray(data.packages) && data.packages.length > 0) {
      let hasActivePkg = false;
      let hasFrozenPkg = false;
      const nextPackages = data.packages.map((rawPkg) => {
        if (!rawPkg || typeof rawPkg !== 'object') return rawPkg;
        const pkg = rawPkg as Record<string, unknown>;
        const pkgStatus = String(pkg.status || '').trim();
        const isFrozenPkg = pkgStatus === 'Frozen' || pkg.isFrozen === true;
        const freezeEnd = normalizeIsoDate(pkg.freezeEndDate);
        const endIso = normalizeIsoDate(pkg.endDate ?? pkg.expiryDate);

        if (isFrozenPkg && freezeEnd && freezeEnd <= todayIso) {
          docModified = true;
          docResumed = true;
          const resumedStatus = endIso && endIso < todayIso ? 'Expired' : 'Active';
          if (resumedStatus === 'Active') {
            hasActivePkg = true;
          } else {
            docExpired = true;
          }
          return {
            ...pkg,
            status: resumedStatus,
            isFrozen: false,
            autoResumedAt: todayIso,
          };
        }

        if (pkgStatus === 'Active' && endIso && endIso < todayIso) {
          docModified = true;
          docExpired = true;
          return {
            ...pkg,
            status: 'Expired',
          };
        }

        if (pkgStatus === 'Active') hasActivePkg = true;
        if (isFrozenPkg) hasFrozenPkg = true;
        return pkg;
      });

      if (docModified) {
        nextData.packages = nextPackages;
      }

      const topStatus = String(data.status || '').trim();
      const topExpiry = normalizeIsoDate(data.expiryDate ?? data.endDate);
      const topFreezeEnd = normalizeIsoDate(data.freezeEndDate);

      if (docResumed && topStatus === 'Frozen') {
        nextData.status = hasActivePkg ? 'Active' : hasFrozenPkg ? 'Frozen' : 'Expired';
        nextData.isFrozen = false;
        docModified = true;
      } else if (
        topStatus === 'Frozen' &&
        topFreezeEnd &&
        topFreezeEnd <= todayIso &&
        !hasFrozenPkg
      ) {
        nextData.status = hasActivePkg || !topExpiry || topExpiry >= todayIso ? 'Active' : 'Expired';
        nextData.isFrozen = false;
        docModified = true;
        docResumed = true;
      } else if (
        topStatus === 'Active' &&
        !hasActivePkg &&
        !hasFrozenPkg &&
        (!topExpiry || topExpiry < todayIso)
      ) {
        nextData.status = 'Expired';
        docModified = true;
        docExpired = true;
      }
    } else {
      const topStatus = String(data.status || '').trim();
      const topExpiry = normalizeIsoDate(data.expiryDate ?? data.endDate);
      const topFreezeEnd = normalizeIsoDate(data.freezeEndDate);

      if ((topStatus === 'Frozen' || data.isFrozen === true) && topFreezeEnd && topFreezeEnd <= todayIso) {
        nextData.status = topExpiry && topExpiry < todayIso ? 'Expired' : 'Active';
        nextData.isFrozen = false;
        docModified = true;
        docResumed = true;
      } else if (topStatus === 'Active' && topExpiry && topExpiry < todayIso) {
        nextData.status = 'Expired';
        docModified = true;
        docExpired = true;
      }
    }

    if (docModified) {
      if (docExpired && nextData.status === 'Expired') expiredCount += 1;
      if (docResumed) resumedCount += 1;
      changedDocs.push({
        id: doc.id,
        data: nextData,
        createdAt: typeof doc.createdAt === 'number' ? doc.createdAt : Date.now(),
      });
    }
  }

  return { changedDocs, expiredCount, resumedCount };
}

function parseTimestampMs(raw: unknown): number | null {
  if (!raw) return null;
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return raw < 10_000_000_000 ? raw * 1000 : raw;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const parsed = Date.parse(ISO_DATE_RE.test(trimmed) ? `${trimmed}T00:00:00.000Z` : trimmed);
    return Number.isNaN(parsed) ? null : parsed;
  }
  if (typeof raw === 'object') {
    const obj = raw as { seconds?: unknown; _seconds?: unknown };
    const sec = typeof obj.seconds === 'number' ? obj.seconds : typeof obj._seconds === 'number' ? obj._seconds : null;
    if (sec !== null && Number.isFinite(sec)) return sec * 1000;
  }
  return null;
}

function isProtectedActiveOrBlacklistedRecord(data: Record<string, unknown>, todayIso: string): boolean {
  if (data.isDeleted === true || Boolean(data.mergedInto)) return true;
  if (data.isBlacklisted === true || data.blacklisted === true || data.outOfSelection === true) return true;

  const statusLower = String(data.status || '').trim().toLowerCase();
  if (
    statusLower === 'active' ||
    statusLower === 'hold' ||
    statusLower === 'frozen' ||
    statusLower === 'nearly expired' ||
    statusLower === 'nearly_expired' ||
    statusLower === 'merged' ||
    statusLower === 'blacklisted' ||
    data.isFrozen === true
  ) {
    return true;
  }

  const repFields = [data.assignedTo, data.salesName, data.salesRep]
    .map((v) => String(v || '').trim().toLowerCase())
    .filter(Boolean);
  if (repFields.some((r) => r === 'redgits-rep-black-list' || r === 'black-list' || r === 'blacklist')) {
    return true;
  }

  if (Array.isArray(data.packages) && data.packages.length > 0) {
    for (const rawPkg of data.packages) {
      if (!rawPkg || typeof rawPkg !== 'object') continue;
      const pkg = rawPkg as Record<string, unknown>;
      const ps = String(pkg.status || '').trim().toLowerCase();
      if (ps === 'frozen' || pkg.isFrozen === true) return true;
      const endIso = normalizeIsoDate(pkg.endDate ?? pkg.expiryDate);
      if (ps === 'active' && (!endIso || endIso >= todayIso)) return true;
    }
  }

  const topExpiry = normalizeIsoDate(data.expiryDate ?? data.endDate ?? data.expirationDate);
  if (topExpiry && topExpiry >= todayIso && statusLower !== 'lead') {
    return true;
  }

  return false;
}

function isReferralOrInviteRecord(data: Record<string, unknown>): boolean {
  if (Boolean(data.referredByClientId) || Boolean(data.guestOf)) return true;
  const fields = [
    data.source,
    data.comeFromType,
    data.advertisingSource,
    data.typeOfClient,
    data.category,
  ]
    .map((v) => String(v || '').trim().toLowerCase())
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

function matchesConfiguredSources(data: Record<string, unknown>, allowedSources: string[]): boolean {
  const normalized = allowedSources.map((s) => String(s || '').trim().toLowerCase()).filter(Boolean);
  if (normalized.length === 0 || normalized.includes('all')) return true;

  const statusLower = String(data.status || '').trim().toLowerCase();
  if (statusLower === 'expired' && normalized.some((s) => s.includes('expired'))) {
    return true;
  }

  const candidates = [
    data.source,
    data.comeFromType,
    data.advertisingSource,
    data.category,
    data.typeOfClient,
  ]
    .map((v) => String(v || '').trim().toLowerCase())
    .filter(Boolean);

  if (candidates.length === 0) {
    return normalized.includes('other') || normalized.includes('unassigned');
  }
  return normalized.some((allowed) =>
    candidates.some((cand) => cand === allowed || cand.includes(allowed) || allowed.includes(cand))
  );
}

function resolveLatestCommentOrAssignmentMs(data: Record<string, unknown>, fallbackCreatedAtMs: number): number {
  const lastComment = data.lastComment as Record<string, unknown> | undefined;
  const lastCommentSummary = data.lastCommentSummary as Record<string, unknown> | undefined;
  const lastCall = data.lastCall as Record<string, unknown> | undefined;

  const candidates: unknown[] = [
    lastComment?.createdAt,
    lastComment?.date,
    lastComment?.timestamp,
    data.lastCommentDate,
    lastCommentSummary?.date,
    lastCall?.date,
    data.lastCallDate,
    data.lastContactDate,
    data.lastCalledAt,
    data.assignedAt,
    data.transferredAt,
  ];

  if (Array.isArray(data.comments)) {
    for (const c of data.comments) {
      if (c && typeof c === 'object') {
        const rec = c as Record<string, unknown>;
        candidates.push(rec.createdAt ?? rec.date ?? rec.timestamp);
      }
    }
  }
  if (Array.isArray(data.interactions)) {
    for (const it of data.interactions) {
      if (it && typeof it === 'object') {
        const rec = it as Record<string, unknown>;
        candidates.push(rec.date ?? rec.createdAt ?? rec.timestamp);
      }
    }
  }

  let bestMs = -Infinity;
  for (const raw of candidates) {
    const ms = parseTimestampMs(raw);
    if (ms !== null && ms > bestMs) bestMs = ms;
  }
  if (Number.isFinite(bestMs) && bestMs > 0) return bestMs;

  const createdMs = parseTimestampMs(data.createdAt);
  return createdMs ?? fallbackCreatedAtMs;
}

/**
 * Evaluates and enforces the 1.5-month (45-day) no-comment warning alarm and 2-month (60-day)
 * automatic lead unassignment rule, anchored safely to `max(lastCommentOrAssignment, operationStartDate)`
 * and strictly excluding Active / Hold / Frozen / Nearly Expired members.
 */
export function sweepStaleLeadAssignments(
  docs: StoredDoc[],
  userDocs: StoredDoc[],
  rawPolicy: StaleLeadAutoUnassignPolicy | null | undefined,
  todayIso: string,
  nowMs: number = Date.now()
): StaleLeadSweepResult {
  const enabled = rawPolicy?.autoUnassignEnabled !== false;
  const operationStartDate =
    normalizeIsoDate(rawPolicy?.operationStartDate) || '2027-01-01';
  const leadExpiryDays = Math.max(7, Math.round(Number(rawPolicy?.leadExpiryDays) || 60));
  const leadWarningDays = Math.max(
    1,
    Math.min(leadExpiryDays - 1, Math.round(Number(rawPolicy?.leadWarningDays) || 45))
  );
  const allowedSources =
    Array.isArray(rawPolicy?.autoUnassignSources) && rawPolicy.autoUnassignSources.length > 0
      ? rawPolicy.autoUnassignSources
      : ['ALL'];
  const exemptReferrals = rawPolicy?.exemptReferralsFromAutoUnassign !== false;

  const graceActive = todayIso < operationStartDate;
  if (!enabled || graceActive) {
    return {
      enabled,
      graceActive,
      operationStartDate,
      leadWarningDays,
      leadExpiryDays,
      evaluatedAssignedCount: 0,
      warningCount: 0,
      newWarningsQueued: 0,
      unassignedCount: 0,
      changedClientDocs: [],
      notifications: [],
    };
  }

  const userById = new Map<string, { uid: string; name: string }>();
  const userByNameLower = new Map<string, { uid: string; name: string }>();
  const managerUids: string[] = [];

  for (const u of userDocs) {
    const ud = u.data || {};
    if (ud.disabled === true || String(ud.status || '').toLowerCase() === 'inactive') continue;
    const name = String(ud.name || ud.displayName || ud.email || u.id).trim();
    const info = { uid: u.id, name };
    userById.set(u.id, info);
    if (name) userByNameLower.set(name.toLowerCase(), info);
    const emailLower = String(ud.email || '').trim().toLowerCase();
    if (emailLower) userByNameLower.set(emailLower, info);

    const roleLower = String(ud.role || '').trim().toLowerCase();
    if (
      roleLower === 'manager' ||
      roleLower === 'sales_manager' ||
      roleLower === 'admin' ||
      roleLower === 'crm_admin' ||
      roleLower === 'super_admin'
    ) {
      managerUids.push(u.id);
    }
  }

  const opStartMs = Date.parse(`${operationStartDate}T00:00:00.000Z`);
  const nowIso = new Date(nowMs).toISOString();

  let evaluatedAssignedCount = 0;
  let warningCount = 0;
  let newWarningsQueued = 0;
  let unassignedCount = 0;
  const changedClientDocs: StaleLeadSweepResult['changedClientDocs'] = [];
  const notifications: StaleLeadSweepNotification[] = [];

  for (const doc of docs) {
    const data = doc.data || {};
    if (isProtectedActiveOrBlacklistedRecord(data, todayIso)) continue;

    const assignedTo = String(data.assignedTo || '').trim();
    const salesName = String(data.salesName || '').trim();
    const salesRep = String(data.salesRep || '').trim();
    const ownerRaw = assignedTo || salesRep || salesName;
    if (!ownerRaw || ownerRaw.toLowerCase() === 'unassigned') continue;

    if (!matchesConfiguredSources(data, allowedSources)) continue;
    evaluatedAssignedCount += 1;

    const createdAtMs = typeof doc.createdAt === 'number' && doc.createdAt > 0 ? doc.createdAt : nowMs;
    const rawAnchorMs = resolveLatestCommentOrAssignmentMs(data, createdAtMs);
    const effectiveAnchorMs = !Number.isNaN(opStartMs) && opStartMs > rawAnchorMs ? opStartMs : rawAnchorMs;
    const daysSilent = Math.max(0, Math.floor((nowMs - effectiveAnchorMs) / 86_400_000));

    const matchedRep =
      userById.get(assignedTo) ||
      userById.get(salesRep) ||
      userByNameLower.get(salesName.toLowerCase()) ||
      userByNameLower.get(ownerRaw.toLowerCase()) ||
      null;
    const prevOwnerLabel = matchedRep?.name || salesName || ownerRaw;
    const clientName = String(data.name || data.fullName || doc.id).trim();

    if (daysSilent >= leadExpiryDays) {
      if (exemptReferrals && isReferralOrInviteRecord(data)) {
        continue;
      }
      unassignedCount += 1;
      const nextData: Record<string, unknown> = {
        ...data,
        assignedTo: '',
        salesName: '',
        salesRep: '',
        claimedBy: null,
        claimExpiresAt: null,
        previousAssignedTo: prevOwnerLabel,
        previousSalesName: prevOwnerLabel,
        previousAssignedUid: matchedRep?.uid || '',
        autoUnassignedAt: nowIso,
        autoUnassignReason: `Auto-unassigned after ${daysSilent} days without comment`,
        autoUnassignedDaysSilent: daysSilent,
        updatedAt: nowIso,
      };
      changedClientDocs.push({
        id: doc.id,
        data: nextData,
        createdAt: createdAtMs,
      });

      if (matchedRep?.uid) {
        notifications.push({
          id: `unassign60d_${doc.id}_${todayIso}`,
          data: {
            type: 'lead_auto_unassigned_60d',
            title: `Lead Unassigned (${leadExpiryDays}d No Comment): ${clientName}`,
            body: `${clientName} had no comment logged for ${daysSilent} days and has been returned to the Unassigned Pool.`,
            userId: matchedRep.uid,
            recipientUid: matchedRep.uid,
            recipientId: matchedRep.uid,
            clientDocId: doc.id,
            clientName,
            read: false,
            createdAt: nowIso,
          },
        });
      }
      continue;
    }

    if (daysSilent >= leadWarningDays) {
      warningCount += 1;
      const anchorDay = new Date(effectiveAnchorMs).toISOString().slice(0, 10);
      if (String(data.noCommentWarningAnchor || '') !== anchorDay) {
        newWarningsQueued += 1;
        const daysLeft = Math.max(1, leadExpiryDays - daysSilent);
        const nextData: Record<string, unknown> = {
          ...data,
          noCommentWarningAnchor: anchorDay,
          noCommentWarningAt: nowIso,
        };
        changedClientDocs.push({
          id: doc.id,
          data: nextData,
          createdAt: createdAtMs,
        });

        if (matchedRep?.uid) {
          notifications.push({
            id: `warn45d_${doc.id}_${anchorDay}`,
            data: {
              type: 'lead_no_comment_warning_45d',
              title: `⚠️ 1.5-Month No-Comment Alert (${daysLeft}d left): ${clientName}`,
              body: `You haven't added a comment on ${clientName} for ${daysSilent} days. Log a follow-up comment within ${daysLeft} days before automatic unassignment.`,
              userId: matchedRep.uid,
              recipientUid: matchedRep.uid,
              recipientId: matchedRep.uid,
              clientDocId: doc.id,
              clientName,
              daysSilent,
              daysRemaining: daysLeft,
              read: false,
              createdAt: nowIso,
            },
          });
        }
      }
    }
  }

  if (unassignedCount > 0 && managerUids.length > 0) {
    for (const mgrUid of managerUids) {
      notifications.push({
        id: `mgr_unassign_summary_${mgrUid}_${todayIso}`,
        data: {
          type: 'manager_auto_unassign_summary',
          title: `🔄 ${unassignedCount} Stale Lead${unassignedCount === 1 ? '' : 's'} Returned to Distribution Pool`,
          body: `${unassignedCount} non-active record${unassignedCount === 1 ? '' : 's'} crossed ${leadExpiryDays} days without a comment and are now unassigned and ready to redistribute.`,
          userId: mgrUid,
          recipientUid: mgrUid,
          recipientId: mgrUid,
          unassignedCount,
          read: false,
          createdAt: nowIso,
        },
      });
    }
  }

  return {
    enabled,
    graceActive,
    operationStartDate,
    leadWarningDays,
    leadExpiryDays,
    evaluatedAssignedCount,
    warningCount,
    newWarningsQueued,
    unassignedCount,
    changedClientDocs,
    notifications,
  };
}
