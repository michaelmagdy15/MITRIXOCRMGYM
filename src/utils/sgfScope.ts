import type { Client, Coach, Package, Payment, User } from '../types';
import type { ClassSchedule } from '../types/class';
import { toValidDate } from './dateUtils';
import { getEffectivePaymentCollected } from './pricing';
import { resolvePaymentBranch } from './branchUtils';
import { isWrongEntryPackage } from './memberLifecycle';

export type SgfDateRange = 'today' | 'week' | 'month' | 'quarter' | 'year' | 'all';

const SGF_POSITIVE_REGEX =
  /\b(sgf|mma|kick[\s-]?boxing|boxing|jiu[\s-]?jitsu|bjj|muay\s*thai|muy\s*thai|muythai|wing\s*chun|grappling|wrestling|fighter|combat|martial\s*arts?)\b/i;

const SGF_EXCLUSION_REGEX =
  /\b(physio|physiotherapy|cure\s*clinic|chiro|nutrition|diet|inbody|visbody|kitchen|smoothie|shake|coffee|pt\s*only|personal\s*training|pilates|ballet|gymnastics?|calisthenics|flexibility|afro\s*danc(?:e|ing)|peachy|inversion|jump\s*rope|jumprope|jumprobe|yoga|spinning|zumba|bootcamp|crossfit|hyrox|hiit|functional|mobility|stretch)\b/i;

export function isSgfAcademyPackageName(name?: string, category?: string): boolean {
  const catLower = String(category || '').trim().toLowerCase();
  if (catLower === 'sgf' || catLower === 'sgf academy' || catLower === 'mma' || catLower.includes('sgf')) {
    return true;
  }
  const combined = `${name || ''} ${category || ''}`.trim();
  if (!combined) return false;
  if (SGF_EXCLUSION_REGEX.test(combined) && !/\bsgf\b/i.test(combined)) {
    return false;
  }
  return SGF_POSITIVE_REGEX.test(combined);
}

export function isSgfOnlyInstructor(person: Partial<User & Coach> | null | undefined): boolean {
  if (!person) return false;
  if (person.academyScope === 'sgf' || person.isSgfInstructor === true) return true;
  const dept = String(person.department || '').trim().toLowerCase();
  if (dept === 'sgf academy' || dept === 'sgf') return true;
  const title = String((person as any).jobTitle || '').trim();
  const specialty = String((person as any).specialty || '').trim();
  return /\bsgf\b/i.test(title) || /\bsgf\b/i.test(specialty);
}

export function isSgfClassSchedule(cls: Partial<ClassSchedule> | null | undefined): boolean {
  if (!cls) return false;
  if (cls.academyScope === 'sgf') return true;
  if (cls.academyScope && cls.academyScope !== 'sgf') return false;
  return isSgfAcademyPackageName(cls.name, cls.category);
}

/**
 * Normalizes an SGF program/class title into a canonical program key so single-class
 * entitlement matching works reliably across package names and class titles.
 * e.g. "SGF - MMA Advanced (8 Sessions)" -> "mma_advanced"
 *      "Muay Thai Adults" -> "muay_thai"
 */
export function normalizeSgfProgramKey(label?: string | null): string {
  const raw = String(label || '').trim().toLowerCase();
  if (!raw) return '';
  if (/\bmma\b/.test(raw) && /\badvanced\b/.test(raw)) return 'mma_advanced';
  if (/\bmma\b/.test(raw) && /\b(beginner|basics|foundation|intro)\b/.test(raw)) return 'mma_beginners';
  if (/\bmma\b/.test(raw) && /\bkid/.test(raw)) return 'mma_kids';
  if (/\bmma\b/.test(raw)) return 'mma';
  if (/\bmuay\s*thai\b/.test(raw)) return 'muay_thai';
  if (/\bkick\s*boxing\b|\bkickboxing\b/.test(raw)) return 'kickboxing';
  if (/\bbjj\b|\bjiu[\s-]?jitsu\b/.test(raw)) return 'bjj';
  if (/\bboxing\b/.test(raw)) return 'boxing';
  if (/\bcalisthenics\b/.test(raw)) return 'calisthenics';
  if (/\bgymnastics?\b/.test(raw)) return 'gymnastics';
  if (/\bballet\b/.test(raw)) return 'ballet';
  if (/\bpilates\b/.test(raw)) return 'pilates';
  if (/\bflexibility\b/.test(raw)) return 'flexibility';
  if (/\bbeginner/.test(raw)) return 'beginners';
  return raw
    .replace(/\bsgf\b|\bacademy\b|\bclass(es)?\b|\badults?\b|\bmonthly\b|\bpackage\b|\b\d+\s*sessions?\b/gi, ' ')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

export function isSgfAcademyPayment(payment: Payment, packages: Package[] = []): boolean {
  if (
    !payment ||
    payment.deleted_at ||
    (payment as any).excludeFromTotals === true ||
    (payment as any).isDuplicate === true ||
    payment.status === 'refunded' ||
    payment.status === 'failed'
  ) {
    return false;
  }
  const pkgName = String(payment.packageType || '').trim();
  const rawCat = String((payment as any).packageCategory || '').trim();
  if (isSgfAcademyPackageName(pkgName, rawCat)) {
    return true;
  }
  const matchedPkg = packages.find(
    (p) => p.name.trim().toLowerCase() === pkgName.toLowerCase()
  );
  if (matchedPkg && isSgfAcademyPackageName(matchedPkg.name, matchedPkg.category || matchedPkg.tier)) {
    return true;
  }
  return false;
}

export function isSgfAcademyClient(client: Client, packages: Package[] = []): boolean {
  if (!client || client.isDeleted) return false;
  const memberId = String(client.memberId || '').trim().toUpperCase();
  const barcode = String(client.barcode || '').trim().toUpperCase();
  const prefix = String(client.memberCodePrefix || '').trim().toUpperCase();

  if (prefix === 'Q' || /^Q\d+/i.test(memberId) || /^Q\d+/i.test(barcode)) {
    return true;
  }
  if (
    Array.isArray(client.secondaryBarcodes) &&
    client.secondaryBarcodes.some((bc) => /^Q\d+/i.test(String(bc || '').trim()))
  ) {
    return true;
  }
  if (client.packageType && isSgfAcademyPackageName(client.packageType)) {
    return true;
  }
  if (Array.isArray(client.packages)) {
    for (const cp of client.packages) {
      if (isWrongEntryPackage(cp)) continue;
      if (isSgfAcademyPackageName(cp?.packageName, cp?.packageCategory || cp?.category)) {
        return true;
      }
      const catalogMatch = packages.find(
        (p) => p.name.trim().toLowerCase() === String(cp?.packageName || '').trim().toLowerCase()
      );
      if (catalogMatch && isSgfAcademyPackageName(catalogMatch.name, catalogMatch.category)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Returns true if the client is strictly an SGF Academy member/outsider (no active regular INZAN gym membership).
 * Used to isolate SGF-only clients inside the Member App so they only see SGF classes, paid date & expiry.
 */
export function isSgfOnlyClient(client: Client | null | undefined, packages: Package[] = [], now = new Date()): boolean {
  if (!client || !isSgfAcademyClient(client, packages)) return false;
  const validPkgs = (client.packages || []).filter((p) => !isWrongEntryPackage(p));
  const hasActiveNonSgfGymMembership = validPkgs.some((cp) => {
    const st = String(cp.status || '').trim().toLowerCase();
    if (st !== 'active' && st !== 'hold' && st !== 'frozen') return false;
    if (cp.endDate && new Date(cp.endDate) < now) return false;
    if (isSgfAcademyPackageName(cp.packageName, cp.packageCategory || cp.category)) return false;
    const isGymMembership =
      String(cp.hierarchyType || cp.hierarchy || '').toLowerCase() === 'primary' ||
      /membership|annual|month|gym\b/i.test(String(cp.packageName || ''));
    return isGymMembership;
  });
  return !hasActiveNonSgfGymMembership;
}

export interface ClientSgfEnrollment {
  programKey: string;
  programName: string;
  paidDate: string | null;
  amountPaid: number;
  expiryDate: string | null;
  sessionsRemaining: number | 'unlimited' | null;
  instructorName: string | null;
  isActive: boolean;
}

export function getClientSgfEnrollments(
  client: Client | null | undefined,
  payments: Payment[] = [],
  packages: Package[] = [],
  now = new Date()
): ClientSgfEnrollment[] {
  if (!client) return [];
  const results: ClientSgfEnrollment[] = [];
  const clientPayments = (payments || []).filter(
    (p) => p && !p.deleted_at && p.clientId === client.id && isSgfAcademyPayment(p, packages)
  );
  clientPayments.sort(
    (a, b) =>
      (toValidDate(b.date || b.created_at)?.getTime() || 0) -
      (toValidDate(a.date || a.created_at)?.getTime() || 0)
  );

  const validPkgs = (client.packages || []).filter((cp) => !isWrongEntryPackage(cp));
  for (const cp of validPkgs) {
    if (!isSgfAcademyPackageName(cp.packageName, cp.packageCategory || cp.category)) continue;
    const key = normalizeSgfProgramKey(cp.packageName);
    const stLower = String(cp.status || '').trim().toLowerCase();
    const endDt = cp.endDate ? toValidDate(cp.endDate) : null;
    const notExpired = !endDt || endDt.getTime() >= now.setHours(0, 0, 0, 0);
    const matchedPay = clientPayments.find(
      (p) => normalizeSgfProgramKey(p.packageType) === key
    ) || clientPayments[0];
    results.push({
      programKey: key,
      programName: cp.packageName,
      paidDate: matchedPay?.date || matchedPay?.created_at || cp.createdAt || cp.startDate || null,
      amountPaid: matchedPay ? getEffectivePaymentCollected(matchedPay) : Number(cp.price || 0),
      expiryDate: cp.endDate || client.membershipExpiry || null,
      sessionsRemaining: cp.sessionsRemaining ?? null,
      instructorName: cp.trainerName || cp.salesRepName || null,
      isActive: (stLower === 'active' || stLower === 'hold' || stLower === 'frozen') && notExpired,
    });
  }

  if (results.length === 0 && client.packageType && isSgfAcademyPackageName(client.packageType)) {
    const key = normalizeSgfProgramKey(client.packageType);
    const endDt = client.membershipExpiry ? toValidDate(client.membershipExpiry) : null;
    const matchedPay = clientPayments[0];
    results.push({
      programKey: key,
      programName: client.packageType,
      paidDate: matchedPay?.date || matchedPay?.created_at || client.startDate || client.createdAt || null,
      amountPaid: matchedPay ? getEffectivePaymentCollected(matchedPay) : 0,
      expiryDate: client.membershipExpiry || null,
      sessionsRemaining: client.sessionsRemaining ?? null,
      instructorName: client.assignedCoachName || null,
      isActive:
        String(client.status || '').toLowerCase() === 'active' &&
        (!endDt || endDt.getTime() >= now.setHours(0, 0, 0, 0)),
    });
  }

  return results;
}

/**
 * Enforces strict single-class entitlement for SGF Academy members.
 * e.g., a client who paid for "MMA Advanced" can ONLY book/attend "MMA Advanced" — NOT Muay Thai or Beginners.
 */
export function canClientBookSgfClass(
  client: Client | null | undefined,
  gymClass: Partial<ClassSchedule> | null | undefined,
  packages: Package[] = [],
  now = new Date()
): {
  allowed: boolean;
  reason?: string;
  matchedProgram?: string;
  allowedPrograms: string[];
} {
  if (!gymClass || !isSgfClassSchedule(gymClass)) {
    return { allowed: true, allowedPrograms: [] };
  }
  if (!client) {
    return { allowed: false, reason: 'Please sign in to book SGF classes.', allowedPrograms: [] };
  }
  if (!isSgfAcademyClient(client, packages)) {
    return {
      allowed: false,
      reason: 'This class requires an active SGF Academy enrollment for this specific program.',
      allowedPrograms: [],
    };
  }

  const enrollments = getClientSgfEnrollments(client, [], packages, new Date(now.getTime()));
  const activeEnrollments = enrollments.filter((e) => e.isActive);
  const allowedPrograms = Array.from(new Set(activeEnrollments.map((e) => e.programName)));

  if (activeEnrollments.length === 0) {
    return {
      allowed: false,
      reason: 'Your SGF Academy package has expired or is inactive. Please renew at reception.',
      allowedPrograms: [],
    };
  }

  const classKey =
    gymClass.sgfProgramKey ||
    normalizeSgfProgramKey(gymClass.name || gymClass.category || '');
  const matched = activeEnrollments.find(
    (e) => e.programKey && classKey && e.programKey === classKey
  );

  if (!matched) {
    return {
      allowed: false,
      reason: `Your SGF payment only covers ${allowedPrograms.join(', ')}. You cannot book "${gymClass.name}".`,
      allowedPrograms,
    };
  }

  return {
    allowed: true,
    matchedProgram: matched.programName,
    allowedPrograms,
  };
}

function getLocalDayKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export interface SgfInstructorAthleteRow {
  clientId: string;
  name: string;
  memberId: string;
  program: string;
  paidDate: string;
  expiryDate: string;
  status: string;
}

export interface SgfInstructorBreakdown {
  instructorId: string;
  instructorName: string;
  email: string;
  isWorking: boolean;
  revenue: number;
  paymentCount: number;
  activeAthletes: number;
  athletes: SgfInstructorAthleteRow[];
}

export interface SgfOwnerMetrics {
  totalRevenue: number;
  todayRevenue: number;
  monthRevenue: number;
  transactionCount: number;
  memberRateRevenue: number;
  outsiderQRevenue: number;
  activeSgfMembers: number;
  expiredSgfMembers: number;
  byPaymentMethod: Array<{ method: string; amount: number; count: number }>;
  byPackage: Array<{ packageName: string; amount: number; count: number }>;
  byBranch: Array<{ branch: string; amount: number; count: number }>;
  byInstructor: SgfInstructorBreakdown[];
  monthlyTrend: Array<{ month: string; label: string; amount: number; count: number }>;
  scopedPayments: Payment[];
  scopedClients: Client[];
}

export function computeSgfOwnerMetrics(
  payments: Payment[],
  clients: Client[],
  packages: Package[],
  dateRange: SgfDateRange = 'month',
  now = new Date(),
  instructors: Array<Partial<User & Coach>> = []
): SgfOwnerMetrics {
  const todayKey = getLocalDayKey(now);
  const monthPrefix = todayKey.slice(0, 7);
  const yearPrefix = todayKey.slice(0, 4);
  const weekCutoffMs = now.getTime() - 7 * 86_400_000;
  const quarterStart = new Date(now.getFullYear(), Math.floor(now.getMonth() / 3) * 3, 1);

  const clientById = new Map<string, Client>();
  for (const c of clients) {
    if (c?.id) clientById.set(c.id, c);
  }

  let totalRevenue = 0;
  let todayRevenue = 0;
  let monthRevenue = 0;
  let memberRateRevenue = 0;
  let outsiderQRevenue = 0;

  const methodMap = new Map<string, { method: string; amount: number; count: number }>();
  const packageMap = new Map<string, { packageName: string; amount: number; count: number }>();
  const branchMap = new Map<string, { branch: string; amount: number; count: number }>();
  const monthMap = new Map<string, { month: string; label: string; amount: number; count: number }>();
  const instructorMap = new Map<string, SgfInstructorBreakdown>();

  for (const inst of instructors) {
    if (!inst?.id) continue;
    if (!isSgfOnlyInstructor(inst)) continue;
    const isWorking =
      String((inst as any).status || 'working').toLowerCase() !== 'nonworking' &&
      (inst as any).active !== false &&
      !(inst as any).archivedAt;
    instructorMap.set(String(inst.id), {
      instructorId: String(inst.id),
      instructorName: String(inst.name || inst.email || 'SGF Instructor'),
      email: String(inst.email || ''),
      isWorking,
      revenue: 0,
      paymentCount: 0,
      activeAthletes: 0,
      athletes: [],
    });
  }

  const resolveInstructorBucket = (id?: string, name?: string): SgfInstructorBreakdown => {
    const cleanId = String(id || '').trim();
    const cleanName = String(name || '').trim();
    if (cleanId && instructorMap.has(cleanId)) return instructorMap.get(cleanId)!;
    if (cleanName) {
      for (const entry of instructorMap.values()) {
        if (entry.instructorName.toLowerCase() === cleanName.toLowerCase()) return entry;
      }
    }
    const poolKey = 'unassigned';
    if (!instructorMap.has(poolKey)) {
      instructorMap.set(poolKey, {
        instructorId: poolKey,
        instructorName: 'Unassigned / SGF Academy Pool',
        email: '',
        isWorking: true,
        revenue: 0,
        paymentCount: 0,
        activeAthletes: 0,
        athletes: [],
      });
    }
    return instructorMap.get(poolKey)!;
  };

  for (let offset = 11; offset >= 0; offset -= 1) {
    const dt = new Date(now.getFullYear(), now.getMonth() - offset, 1);
    const key = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
    const label = dt.toLocaleDateString('en-US', { month: 'short', year: '2-digit' });
    monthMap.set(key, { month: key, label, amount: 0, count: 0 });
  }

  const scopedPayments: Payment[] = [];

  for (const p of payments) {
    if (!isSgfAcademyPayment(p, packages)) continue;
    const dt = toValidDate(p.date || p.created_at);
    const collected = getEffectivePaymentCollected(p);
    const dayKey = dt ? getLocalDayKey(dt) : '';

    if (dayKey === todayKey) todayRevenue += collected;
    if (dayKey.startsWith(monthPrefix)) monthRevenue += collected;
    if (dayKey) {
      const mEntry = monthMap.get(dayKey.slice(0, 7));
      if (mEntry) {
        mEntry.amount += collected;
        mEntry.count += 1;
      }
    }

    let inSelectedRange = dateRange === 'all';
    if (dateRange === 'today') {
      inSelectedRange = dayKey === todayKey;
    } else if (dateRange === 'week' && dt) {
      inSelectedRange = dt.getTime() >= weekCutoffMs;
    } else if (dateRange === 'month') {
      inSelectedRange = dayKey.startsWith(monthPrefix);
    } else if (dateRange === 'quarter' && dt) {
      inSelectedRange = dt.getTime() >= quarterStart.getTime();
    } else if (dateRange === 'year') {
      inSelectedRange = dayKey.startsWith(yearPrefix);
    }

    if (!inSelectedRange) continue;

    scopedPayments.push(p);
    totalRevenue += collected;

    const client = clientById.get(p.clientId);
    const isOutsiderQ =
      String(client?.memberCodePrefix || '').toUpperCase() === 'Q' ||
      /^Q\d+/i.test(String(client?.memberId || '')) ||
      String(p.packageType || '').toLowerCase().includes('outsider');

    if (isOutsiderQ) outsiderQRevenue += collected;
    else memberRateRevenue += collected;

    const methodKey = p.method || 'Cash';
    const methodEntry = methodMap.get(methodKey) || { method: methodKey, amount: 0, count: 0 };
    methodEntry.amount += collected;
    methodEntry.count += 1;
    methodMap.set(methodKey, methodEntry);

    const pkgKey = p.packageType || 'SGF Program';
    const pkgEntry = packageMap.get(pkgKey) || { packageName: pkgKey, amount: 0, count: 0 };
    pkgEntry.amount += collected;
    pkgEntry.count += 1;
    packageMap.set(pkgKey, pkgEntry);

    const branchKey = resolvePaymentBranch(p, client);
    const brEntry = branchMap.get(branchKey) || { branch: branchKey, amount: 0, count: 0 };
    brEntry.amount += collected;
    brEntry.count += 1;
    branchMap.set(branchKey, brEntry);

    const instBucket = resolveInstructorBucket(
      (p as any).instructorId || (p as any).coachId || (p as any).trainerId || client?.assignedCoachId,
      (p as any).instructorName || (p as any).coachName || (p as any).trainerName || client?.assignedCoachName
    );
    instBucket.revenue += collected;
    instBucket.paymentCount += 1;
  }

  scopedPayments.sort(
    (a, b) =>
      (toValidDate(b.date || b.created_at)?.getTime() || 0) -
      (toValidDate(a.date || a.created_at)?.getTime() || 0)
  );

  const scopedClients = clients.filter((c) => isSgfAcademyClient(c, packages));
  const activeSgfMembers = scopedClients.filter(
    (c) => c.status === 'Active' || c.status === 'Nearly Expired'
  ).length;
  const expiredSgfMembers = scopedClients.filter((c) => c.status === 'Expired').length;

  for (const c of scopedClients) {
    const enrolls = getClientSgfEnrollments(c, payments, packages, new Date(now.getTime()));
    const latestEnroll = enrolls[0];
    const bucket = resolveInstructorBucket(
      c.assignedCoachId,
      c.assignedCoachName || latestEnroll?.instructorName || undefined
    );
    const isAct = c.status === 'Active' || c.status === 'Nearly Expired' || Boolean(latestEnroll?.isActive);
    if (isAct) bucket.activeAthletes += 1;
    bucket.athletes.push({
      clientId: c.id,
      name: c.name || 'Athlete',
      memberId: c.memberId || '',
      program: latestEnroll?.programName || c.packageType || 'SGF Program',
      paidDate: latestEnroll?.paidDate || c.startDate || '',
      expiryDate: latestEnroll?.expiryDate || c.membershipExpiry || '',
      status: c.status || (latestEnroll?.isActive ? 'Active' : 'Expired'),
    });
  }

  return {
    totalRevenue,
    todayRevenue,
    monthRevenue,
    transactionCount: scopedPayments.length,
    memberRateRevenue,
    outsiderQRevenue,
    activeSgfMembers,
    expiredSgfMembers,
    byPaymentMethod: Array.from(methodMap.values()).sort((a, b) => b.amount - a.amount),
    byPackage: Array.from(packageMap.values()).sort((a, b) => b.amount - a.amount),
    byBranch: Array.from(branchMap.values()).sort((a, b) => b.amount - a.amount),
    byInstructor: Array.from(instructorMap.values()).sort((a, b) => b.revenue - a.revenue),
    monthlyTrend: Array.from(monthMap.values()),
    scopedPayments,
    scopedClients,
  };
}
