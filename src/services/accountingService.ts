import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { db } from '../firebase';
import { cleanData } from '../utils';
import { addAuditLog } from './auditService';
import {
  AccountingConfig,
  BankDepositBatch,
  CreditNote,
  DEFAULT_ACCOUNTING_CONFIG,
  GraceUnlockOverride,
  OperatingExpense,
  PayrollRun,
  StaffSalaryRecord,
} from '../types/accounting';
import { isDateInLockedPeriod } from '../utils/accountingEngine';

const OPEX_COLLECTION = 'accounting_expenses';
const BATCHES_COLLECTION = 'accounting_bank_batches';
const CREDIT_NOTES_COLLECTION = 'accounting_credit_notes';
const SALARIES_COLLECTION = 'accounting_staff_salaries';
const PAYROLL_RUNS_COLLECTION = 'accounting_payroll_runs';
const SETTINGS_COLLECTION = 'settings';
const ACCOUNTING_CONFIG_DOC_ID = 'accounting_config';

let cachedConfig: { value: AccountingConfig; expiresAt: number } | null = null;
const CONFIG_TTL_MS = 60_000;

export function getCachedAccountingLockDate(): string | null {
  return cachedConfig?.value?.lockedThroughDate || null;
}

export function invalidateAccountingConfigCache(): void {
  cachedConfig = null;
}

export async function fetchAccountingConfig(forceRefresh = false): Promise<AccountingConfig> {
  if (!forceRefresh && cachedConfig && Date.now() < cachedConfig.expiresAt) {
    return cachedConfig.value;
  }
  try {
    const snap = await getDoc(doc(db, SETTINGS_COLLECTION, ACCOUNTING_CONFIG_DOC_ID));
    const data = snap.exists() ? (snap.data() as Partial<AccountingConfig>) : {};
    const merged: AccountingConfig = {
      ...DEFAULT_ACCOUNTING_CONFIG,
      ...data,
      enableFullErpMode: data.enableFullErpMode === true,
      gracePeriodDays: typeof data.gracePeriodDays === 'number' ? data.gracePeriodDays : 2,
      graceUnlockOverrides: Array.isArray(data.graceUnlockOverrides) ? data.graceUnlockOverrides : [],
      bnplFeePercents: {
        ...DEFAULT_ACCOUNTING_CONFIG.bnplFeePercents,
        ...(data.bnplFeePercents || {}),
      },
      chartOfAccounts:
        Array.isArray(data.chartOfAccounts) && data.chartOfAccounts.length > 0
          ? data.chartOfAccounts
          : DEFAULT_ACCOUNTING_CONFIG.chartOfAccounts,
    };
    cachedConfig = { value: merged, expiresAt: Date.now() + CONFIG_TTL_MS };
    return merged;
  } catch (err) {
    console.warn('[accountingService] Failed to load accounting config:', err);
    return DEFAULT_ACCOUNTING_CONFIG;
  }
}

export async function saveAccountingConfig(
  updates: Partial<AccountingConfig>,
  actor: { id: string; name: string },
  auditSummary?: string
): Promise<AccountingConfig> {
  const current = await fetchAccountingConfig(true);
  const nextConfig: AccountingConfig = {
    ...current,
    ...updates,
    bnplFeePercents: {
      ...current.bnplFeePercents,
      ...(updates.bnplFeePercents || {}),
    },
    chartOfAccounts:
      updates.chartOfAccounts && updates.chartOfAccounts.length > 0
        ? updates.chartOfAccounts
        : current.chartOfAccounts,
    updatedAt: new Date().toISOString(),
  };

  await setDoc(doc(db, SETTINGS_COLLECTION, ACCOUNTING_CONFIG_DOC_ID), cleanData(nextConfig), { merge: true });
  cachedConfig = { value: nextConfig, expiresAt: Date.now() + CONFIG_TTL_MS };

  try {
    await addAuditLog(
      'UPDATE',
      'SETTINGS',
      ACCOUNTING_CONFIG_DOC_ID,
      auditSummary || `Updated accounting config (lock through: ${nextConfig.lockedThroughDate || 'Unlocked'})`,
      actor.name
    );
  } catch {}

  return nextConfig;
}

/**
 * Checks whether a target date is blocked by either an explicit `lockedThroughDate`
 * OR the month-end grace cutoff (`gracePeriodDays`, default 2 days after month-end),
 * unless the user is Finance/GM or has an active manager `graceUnlockOverrides` grant.
 */
export function isPeriodBlockedForStaff(
  paymentDateIso: string | undefined | null,
  config: AccountingConfig,
  options?: { userId?: string; branch?: string; isFinanceOrGm?: boolean; now?: Date }
): { blocked: boolean; reason?: string } {
  const now = options?.now || new Date();
  const targetYmd = String(paymentDateIso || now.toISOString()).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(targetYmd)) {
    return { blocked: false };
  }
  const targetYm = targetYmd.slice(0, 7);
  const currentYm = now.toISOString().slice(0, 7);

  const overrides = Array.isArray(config.graceUnlockOverrides) ? config.graceUnlockOverrides : [];
  const hasActiveOverride = overrides.some((ov) => {
    if (!ov || ov.month !== targetYm) return false;
    if (!ov.expiresAt || new Date(ov.expiresAt).getTime() <= now.getTime()) return false;
    if (ov.grantedToUserId && options?.userId && ov.grantedToUserId !== options.userId) return false;
    if (ov.branch && ov.branch !== 'ALL' && options?.branch && ov.branch !== options.branch) return false;
    return true;
  });

  if (hasActiveOverride) {
    return { blocked: false };
  }

  if (isDateInLockedPeriod(targetYmd, config.lockedThroughDate)) {
    return {
      blocked: true,
      reason: `Accounting period is locked through ${config.lockedThroughDate}. Ask the Financial Manager or GM for a Grace Unlock Override.`,
    };
  }

  if (options?.isFinanceOrGm) {
    return { blocked: false };
  }

  // Enforce month-end cutoff + grace days for non-Finance/non-GM staff
  if (targetYm < currentYm) {
    const [yrStr, moStr] = targetYm.split('-');
    const yr = Number(yrStr);
    const mo = Number(moStr);
    const graceDays = typeof config.gracePeriodDays === 'number' && config.gracePeriodDays >= 0 ? config.gracePeriodDays : 2;
    const monthEnd = new Date(Date.UTC(yr, mo, 0, 23, 59, 59));
    const graceDeadlineMs = monthEnd.getTime() + graceDays * 86_400_000;
    if (now.getTime() > graceDeadlineMs) {
      return {
        blocked: true,
        reason: `Month ${targetYm} closed after the ${graceDays}-day grace window. Request a Manager/GM Grace Unlock Override (2–3 days) in Accounting > Period Lock.`,
      };
    }
  }

  return { blocked: false };
}

export async function grantGraceUnlockOverride(
  override: Omit<GraceUnlockOverride, 'id' | 'createdAt'>,
  actor: { id: string; name: string }
): Promise<AccountingConfig> {
  const current = await fetchAccountingConfig(true);
  const nowMs = Date.now();
  const activeExisting = (current.graceUnlockOverrides || []).filter(
    (ov) => ov.expiresAt && new Date(ov.expiresAt).getTime() > nowMs
  );
  const created: GraceUnlockOverride = {
    ...override,
    id: `grace_${nowMs}_${Math.random().toString(36).slice(2, 6)}`,
    createdAt: new Date().toISOString(),
  };
  return saveAccountingConfig(
    { graceUnlockOverrides: [...activeExisting, created] },
    actor,
    `Granted Grace Unlock Override for ${created.month} until ${created.expiresAt.slice(0, 10)} (${created.reason})`
  );
}

// ─── OPERATING EXPENSES (OPEX) & VENDOR BILLS ─────────────────────────────────
export async function fetchOperatingExpenses(): Promise<OperatingExpense[]> {
  try {
    const snap = await getDocs(collection(db, OPEX_COLLECTION));
    const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as any) } as OperatingExpense));
    list.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    return list;
  } catch (err) {
    console.error('[accountingService] Failed to fetch OPEX:', err);
    return [];
  }
}

export async function createOperatingExpense(
  payload: Omit<OperatingExpense, 'id' | 'createdAt'>
): Promise<OperatingExpense> {
  const now = new Date().toISOString();
  const data = cleanData({ ...payload, createdAt: now, updatedAt: now });
  const ref = await addDoc(collection(db, OPEX_COLLECTION), data);
  try {
    await addAuditLog(
      'CREATE',
      'PAYMENT',
      ref.id,
      `OPEX ${payload.category}: ${payload.vendorName} — ${payload.grossInvoiceTotal} LE (${payload.paymentStatus})`,
      payload.recordedByName
    );
  } catch {}
  return { ...payload, id: ref.id, createdAt: now, updatedAt: now };
}

export async function updateOperatingExpense(
  id: string,
  updates: Partial<OperatingExpense>,
  actorName: string
): Promise<void> {
  const next = cleanData({ ...updates, updatedAt: new Date().toISOString() });
  await updateDoc(doc(db, OPEX_COLLECTION, id), next);
  try {
    await addAuditLog('UPDATE', 'PAYMENT', id, `Updated OPEX bill ${id}`, actorName);
  } catch {}
}

export async function deleteOperatingExpense(id: string, actorName: string): Promise<void> {
  await deleteDoc(doc(db, OPEX_COLLECTION, id));
  try {
    await addAuditLog('DELETE', 'PAYMENT', id, `Deleted OPEX bill ${id}`, actorName);
  } catch {}
}

// ─── BANK DEPOSITS & POS / INSTAPAY BATCHES ───────────────────────────────────
export async function fetchBankBatches(): Promise<BankDepositBatch[]> {
  try {
    const snap = await getDocs(collection(db, BATCHES_COLLECTION));
    const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as any) } as BankDepositBatch));
    list.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    return list;
  } catch (err) {
    console.error('[accountingService] Failed to fetch bank batches:', err);
    return [];
  }
}

export async function createBankBatch(
  payload: Omit<BankDepositBatch, 'id' | 'createdAt'>
): Promise<BankDepositBatch> {
  const now = new Date().toISOString();
  const data = cleanData({ ...payload, createdAt: now });
  const ref = await addDoc(collection(db, BATCHES_COLLECTION), data);
  try {
    await addAuditLog(
      'CREATE',
      'PAYMENT',
      ref.id,
      `Bank batch (${payload.batchType}): net ${payload.netBankAmount} LE (ref ${payload.slipOrTerminalRef})`,
      payload.reconciledByName
    );
  } catch {}
  return { ...payload, id: ref.id, createdAt: now };
}

export async function deleteBankBatch(id: string, actorName: string): Promise<void> {
  await deleteDoc(doc(db, BATCHES_COLLECTION, id));
  try {
    await addAuditLog('DELETE', 'PAYMENT', id, `Removed bank settlement batch ${id}`, actorName);
  } catch {}
}

// ─── CREDIT NOTES (MAKER-CHECKER REFUNDS) ─────────────────────────────────────
export async function fetchCreditNotes(): Promise<CreditNote[]> {
  try {
    const snap = await getDocs(collection(db, CREDIT_NOTES_COLLECTION));
    const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as any) } as CreditNote));
    list.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
    return list;
  } catch (err) {
    console.error('[accountingService] Failed to fetch credit notes:', err);
    return [];
  }
}

export async function createCreditNote(
  payload: Omit<CreditNote, 'id' | 'creditNoteNumber' | 'createdAt'>,
  existingCount: number
): Promise<CreditNote> {
  const now = new Date().toISOString();
  const year = (payload.date || now).slice(0, 4);
  const creditNoteNumber = `CN-${year}-${String(existingCount + 1).padStart(4, '0')}`;
  const data = cleanData({ ...payload, creditNoteNumber, createdAt: now });
  const ref = await addDoc(collection(db, CREDIT_NOTES_COLLECTION), data);
  try {
    await addAuditLog(
      'CREATE',
      'PAYMENT',
      ref.id,
      `Requested Credit Note ${creditNoteNumber} (${payload.grossCreditAmount} LE) for ${payload.clientName}`,
      payload.requestedByName
    );
  } catch {}
  return { ...payload, id: ref.id, creditNoteNumber, createdAt: now };
}

export async function updateCreditNoteStatus(
  id: string,
  updates: Partial<CreditNote>,
  actorName: string
): Promise<void> {
  await updateDoc(doc(db, CREDIT_NOTES_COLLECTION, id), cleanData(updates));
  try {
    await addAuditLog(
      'UPDATE',
      'PAYMENT',
      id,
      `Updated Credit Note status -> ${updates.status || 'Updated'}`,
      actorName
    );
  } catch {}
}

// ─── UNIFIED STAFF SALARIES & PAYROLL RUNS ────────────────────────────────────
export async function fetchStaffSalaries(): Promise<StaffSalaryRecord[]> {
  try {
    const snap = await getDocs(collection(db, SALARIES_COLLECTION));
    return snap.docs.map((d) => ({ userId: d.id, ...(d.data() as any) } as StaffSalaryRecord));
  } catch (err) {
    console.error('[accountingService] Failed to fetch staff salaries:', err);
    return [];
  }
}

export async function saveStaffSalary(
  record: Omit<StaffSalaryRecord, 'updatedAt'>,
  actorName: string
): Promise<StaffSalaryRecord> {
  const updatedAt = new Date().toISOString();
  const full: StaffSalaryRecord = { ...record, updatedAt, updatedBy: actorName };
  await setDoc(doc(db, SALARIES_COLLECTION, record.userId), cleanData(full), { merge: true });
  return full;
}

export async function fetchPayrollRuns(): Promise<PayrollRun[]> {
  try {
    const snap = await getDocs(collection(db, PAYROLL_RUNS_COLLECTION));
    const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as any) } as PayrollRun));
    list.sort((a, b) => (b.month || '').localeCompare(a.month || ''));
    return list;
  } catch (err) {
    console.error('[accountingService] Failed to fetch payroll runs:', err);
    return [];
  }
}

export async function savePayrollRun(
  run: Omit<PayrollRun, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }
): Promise<PayrollRun> {
  const now = new Date().toISOString();
  const docId = run.id || `${run.month}_${(run.branch || 'ALL').replace(/[^a-zA-Z0-9_-]/g, '_')}`;
  const existing = run.id ? null : await getDoc(doc(db, PAYROLL_RUNS_COLLECTION, docId)).catch(() => null);
  const createdAt = existing?.exists?.() ? (existing.data() as any)?.createdAt || now : now;
  const full: PayrollRun = { ...run, id: docId, createdAt, updatedAt: now };
  await setDoc(doc(db, PAYROLL_RUNS_COLLECTION, docId), cleanData(full), { merge: true });
  try {
    await addAuditLog(
      'UPDATE',
      'PAYMENT',
      docId,
      `Saved payroll run ${run.month} (${run.status}) — net ${run.totalNetPayable} LE`,
      run.approvedByName || run.preparedByName
    );
  } catch {}
  return full;
}
