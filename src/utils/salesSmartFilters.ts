import { cairoCurrentMonthKey, cairoDayKey, monthBounds } from './noteMeta';
import { toValidDate } from './dateUtils';
import { getLatestLeadNote } from './salesPipelineBuckets';
import { scoreLeadCloseProbability } from './salesIntelligence';
import type { Client } from '../types';

export type ScoreTierFilterValue = 'all' | 'hot' | 'warm' | 'cold';
export type UntouchedFilterValue = 'all' | '24h' | '3d' | '7d';
export type NotesFilterValue = 'all' | 'no_notes' | 'has_notes';

export interface SalesSmartFilterState {
  source: string;
  branch: string;
  scoreTier: ScoreTierFilterValue;
  untouched: UntouchedFilterValue;
  notes: NotesFilterValue;
  status: string;
  fromDate: string;
  toDate: string;
  expiryMonth: string;
  expiryFrom: string;
  expiryTo: string;
}

export const EMPTY_SALES_SMART_FILTERS: SalesSmartFilterState = {
  source: 'all',
  branch: 'all',
  scoreTier: 'all',
  untouched: 'all',
  notes: 'all',
  status: 'all',
  fromDate: '',
  toDate: '',
  expiryMonth: '',
  expiryFrom: '',
  expiryTo: '',
};

export function countActiveSmartFilters(state: Partial<SalesSmartFilterState>): number {
  let n = 0;
  if (state.source && state.source !== 'all') n++;
  if (state.branch && state.branch !== 'all') n++;
  if (state.scoreTier && state.scoreTier !== 'all') n++;
  if (state.untouched && state.untouched !== 'all') n++;
  if (state.notes && state.notes !== 'all') n++;
  if (state.status && state.status !== 'all') n++;
  if (state.fromDate || state.toDate) n++;
  if (state.expiryMonth || state.expiryFrom || state.expiryTo) n++;
  return n;
}

export function hasActiveExpiryFilter(state: Partial<SalesSmartFilterState>): boolean {
  return Boolean(state.expiryMonth || state.expiryFrom || state.expiryTo);
}

/**
 * Generates month options (`YYYY-MM` + label like `Jan 2027`) for quick expiration jumping.
 * Covers `pastMonths` before the current Cairo month through `futureMonths` ahead.
 */
export function buildExpiryMonthOptions(
  anchorMonthKey?: string,
  pastMonths = 1,
  futureMonths = 12
): Array<{ value: string; label: string; from: string; to: string }> {
  const baseKey = anchorMonthKey && /^\d{4}-\d{2}$/.test(anchorMonthKey)
    ? anchorMonthKey
    : cairoCurrentMonthKey();
  const [yStr, mStr] = baseKey.split('-');
  const baseYear = parseInt(yStr || '2026', 10);
  const baseMonthIdx = parseInt(mStr || '12', 10) - 1;
  const labels = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  const out: Array<{ value: string; label: string; from: string; to: string }> = [];
  for (let offset = -pastMonths; offset <= futureMonths; offset++) {
    const dt = new Date(Date.UTC(baseYear, baseMonthIdx + offset, 1));
    const y = dt.getUTCFullYear();
    const m = dt.getUTCMonth() + 1;
    const key = `${y}-${String(m).padStart(2, '0')}`;
    const bounds = monthBounds(key);
    out.push({
      value: key,
      label: `${labels[dt.getUTCMonth()]} ${y}`,
      from: bounds?.from || `${key}-01`,
      to: bounds?.to || `${key}-28`,
    });
  }
  return out;
}

export function resolveClientExpiryIso(client: Partial<Client> | null | undefined): string {
  if (!client) return '';
  const direct =
    client.membershipExpiry ||
    (client as any).membershipEndDate ||
    (client as any).expiryDate ||
    '';
  if (typeof direct === 'string' && direct.trim()) {
    return cairoDayKey(direct) || direct.trim().slice(0, 10);
  }
  const d = toValidDate(direct);
  return d ? cairoDayKey(d) : '';
}

export function resolveClientRecordDateIso(client: Partial<Client> | null | undefined): string {
  if (!client) return '';
  const raw =
    client.createdAt ||
    (client as any).created_at ||
    (client as any).joinDate ||
    client.startDate ||
    '';
  return cairoDayKey(raw);
}

export function matchesSalesSmartFilters(
  client: Client,
  filters: SalesSmartFilterState,
  nowMs = Date.now()
): boolean {
  if (filters.source && filters.source !== 'all') {
    const src = String(client.source || (client as any).comeFromType || '').trim().toLowerCase();
    if (src !== filters.source.trim().toLowerCase()) return false;
  }

  if (filters.branch && filters.branch !== 'all') {
    if (String(client.branch || '').trim().toLowerCase() !== filters.branch.trim().toLowerCase()) {
      return false;
    }
  }

  if (filters.status && filters.status !== 'all') {
    const st = String(client.status || '').trim().toLowerCase();
    if (st !== filters.status.trim().toLowerCase()) return false;
  }

  if (filters.scoreTier && filters.scoreTier !== 'all') {
    if (scoreLeadCloseProbability(client).tier !== filters.scoreTier) return false;
  }

  if (filters.untouched && filters.untouched !== 'all') {
    const lastContact = toValidDate(client.lastContactDate || (client as any).lastCalledAt);
    const hasInteractions = Array.isArray(client.interactions) && client.interactions.length > 0;
    if (lastContact || hasInteractions) return false;
    const createdMs = toValidDate(client.createdAt || (client as any).created_at)?.getTime();
    if (!createdMs) return false;
    const minMs =
      filters.untouched === '24h'
        ? 86_400_000
        : filters.untouched === '3d'
        ? 3 * 86_400_000
        : 7 * 86_400_000;
    if (nowMs - createdMs < minMs) return false;
  }

  if (filters.notes && filters.notes !== 'all') {
    const hasNote = Boolean(getLatestLeadNote(client));
    if (filters.notes === 'has_notes' && !hasNote) return false;
    if (filters.notes === 'no_notes' && hasNote) return false;
  }

  if (filters.fromDate || filters.toDate) {
    const regDay = resolveClientRecordDateIso(client);
    if (!regDay) return false;
    if (filters.fromDate && regDay < filters.fromDate) return false;
    if (filters.toDate && regDay > filters.toDate) return false;
  }

  if (filters.expiryMonth || filters.expiryFrom || filters.expiryTo) {
    const expDay = resolveClientExpiryIso(client);
    if (!expDay) return false;
    if (filters.expiryMonth && !expDay.startsWith(filters.expiryMonth)) return false;
    if (filters.expiryFrom && expDay < filters.expiryFrom) return false;
    if (filters.expiryTo && expDay > filters.expiryTo) return false;
  }

  return true;
}

export function extractUniqueSourcesAndBranches(clients: Client[]): {
  sources: string[];
  branches: string[];
  statuses: string[];
} {
  const srcSet = new Set<string>();
  const brSet = new Set<string>();
  const stSet = new Set<string>();
  for (const c of clients || []) {
    const s = String(c?.source || (c as any)?.comeFromType || '').trim();
    if (s) srcSet.add(s);
    const b = String(c?.branch || '').trim();
    if (b) brSet.add(b);
    const st = String(c?.status || '').trim();
    if (st) stSet.add(st);
  }
  return {
    sources: Array.from(srcSet).sort((a, b) => a.localeCompare(b)),
    branches: Array.from(brSet).sort((a, b) => a.localeCompare(b)),
    statuses: Array.from(stSet).sort((a, b) => a.localeCompare(b)),
  };
}
