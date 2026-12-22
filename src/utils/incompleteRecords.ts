/**
 * Item 10 — Computed Incomplete Record Status Flags
 *
 * Pure functions that compute per-record completeness strictly from the underlying
 * fields (never hand-set). Flags persist red in list rows and record headers until
 * the missing data is saved.
 */

import { evaluateMandatoryCrmFields } from './salesManualEngine';

export interface IncompleteFlagResult {
  complete: boolean;
  label: string;
  missingFields: string[];
  severity: 'ok' | 'warning' | 'error';
}

export function evaluateSessionIncomplete(
  session: {
    status?: string;
    date?: string;
    startTime?: string;
    workoutSummary?: unknown;
    workoutLogId?: string;
    notes?: string;
  },
  todayYmd = new Date().toISOString().slice(0, 10)
): IncompleteFlagResult {
  const status = String(session.status || '').trim().toLowerCase();
  const dateYmd = String(session.date || '').slice(0, 10);

  if (status === 'cancelled' || status === 'no show' || status === 'coach no show') {
    return { complete: true, label: 'Complete', missingFields: [], severity: 'ok' };
  }
  if (status === 'scheduled' && /^\d{4}-\d{2}-\d{2}$/.test(dateYmd) && dateYmd < todayYmd) {
    return {
      complete: false,
      label: 'Unlogged — Attendance Pending',
      missingFields: ['Session attendance status'],
      severity: 'error',
    };
  }
  if ((status === 'completed' || status === 'attended') && !session.workoutSummary && !session.workoutLogId) {
    return {
      complete: false,
      label: 'Workout Not Logged',
      missingFields: ['Workout exercises / log'],
      severity: 'error',
    };
  }
  return { complete: true, label: 'Complete', missingFields: [], severity: 'ok' };
}

export function evaluateLeadIncomplete(lead: Record<string, any>): IncompleteFlagResult {
  const res = evaluateMandatoryCrmFields(lead as any);
  if (res.complete) {
    return { complete: true, label: 'Complete', missingFields: [], severity: 'ok' };
  }
  return {
    complete: false,
    label: `Incomplete (${res.missingFields.length} missing)`,
    missingFields: res.missingFields,
    severity: 'error',
  };
}

export function evaluateClientIncomplete(client: Record<string, any>): IncompleteFlagResult {
  const missing: string[] = [];
  if (!String(client.phone || '').trim()) missing.push('Phone number');
  if (!String(client.photoUrl || client.avatarUrl || client.photo || '').trim()) missing.push('Verification photo');
  if (!String(client.gender || '').trim()) missing.push('Gender');
  if (!String(client.assignedTo || client.salesRep || client.salesName || '').trim()) missing.push('Assigned sales rep');
  if (missing.length === 0) {
    return { complete: true, label: 'Complete', missingFields: [], severity: 'ok' };
  }
  return {
    complete: false,
    label: `Incomplete (${missing.length} missing)`,
    missingFields: missing,
    severity: 'error',
  };
}

export function evaluatePaymentIncomplete(
  payment: Record<string, any>,
  options?: { isInzan?: boolean }
): IncompleteFlagResult {
  const missing: string[] = [];
  const pkg = String(payment.packageType || payment.packageName || '');
  const cat = String(payment.packageCategory || payment.package_category_type || '');
  const method = String(payment.method || '').toLowerCase();

  if (!String(payment.sales_rep_id || payment.salesRep || payment.salesName || '').trim()) {
    missing.push('Sales rep attribution');
  }
  if (method.includes('instapay') && !String(payment.instapayRef || payment.referenceNumber || '').trim()) {
    missing.push('InstaPay reference number');
  }
  if (options?.isInzan !== false) {
    const isSgf = /\b(sgf|mma|boxing|kick[\s-]?box|muay|muythai|bjj|jiu[\s-]?jitsu|wing\s*chun)\b/i.test(`${pkg} ${cat}`);
    if (isSgf) {
      const inst = String(payment.instructorName || payment.coachName || payment.instructor || '').trim();
      if (!inst || inst === '-' || inst === '—') {
        missing.push('SGF instructor');
      }
    }
  }
  const isPt = /\bpt\b|private\s*training|personal\s*training/i.test(`${pkg} ${cat}`);
  if (isPt && !String(payment.coachName || payment.coachId || payment.trainerId || '').trim()) {
    missing.push('Assigned PT coach');
  }
  if (missing.length === 0) {
    return { complete: true, label: 'Complete', missingFields: [], severity: 'ok' };
  }
  return {
    complete: false,
    label: `Incomplete (${missing.length} missing)`,
    missingFields: missing,
    severity: 'error',
  };
}
