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
