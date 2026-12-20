import { doc, getDoc } from 'firebase/firestore';
import { db } from '../firebase';
import type { Client } from '../types';

export type MemberCodePrefix = '' | 'Q' | 'O' | 'C' | 'P';

export const PREFIX_FLOORS: Record<'Q' | 'O' | 'C' | 'P', number> = {
  Q: 1934,
  O: 1492,
  C: 500,
  P: 100,
};

export function computePredictedMemberIdFromData(
  prefix: MemberCodePrefix,
  counterLastId: number | null,
  existingClients: Array<Pick<Client, 'memberId' | 'barcode'>>
): string {
  const normalizedPrefix = (prefix || '').toUpperCase() as MemberCodePrefix;

  if (!normalizedPrefix) {
    let maxNumeric = Math.max(counterLastId && Number.isFinite(counterLastId) ? Math.floor(counterLastId) : 111, 111);
    for (const c of existingClients) {
      const mid = String(c?.memberId || '').trim();
      if (/^\d{1,7}$/.test(mid)) {
        const n = Number(mid);
        if (Number.isFinite(n) && n > maxNumeric && n < 100_000) {
          maxNumeric = n;
        }
      }
    }
    const occupied = new Set(
      existingClients
        .map((c) => String(c?.memberId || '').trim())
        .filter((v) => /^\d+$/.test(v))
    );
    let candidate = maxNumeric + 1;
    while (occupied.has(String(candidate))) {
      candidate += 1;
    }
    return String(candidate);
  }

  const floor = PREFIX_FLOORS[normalizedPrefix] ?? 1000;
  let maxPrefixed = Math.max(
    counterLastId && Number.isFinite(counterLastId) ? Math.floor(counterLastId) : floor,
    floor
  );
  const pattern = new RegExp(`^${normalizedPrefix}-?(\\d+)$`, 'i');
  const occupiedNums = new Set<number>();

  for (const c of existingClients) {
    for (const rawCode of [c?.memberId, c?.barcode]) {
      const code = String(rawCode || '').trim().toUpperCase();
      const match = pattern.exec(code);
      if (match && match[1]) {
        const num = Number(match[1]);
        if (Number.isFinite(num)) {
          occupiedNums.add(num);
          if (num > maxPrefixed && num < 100_000) {
            maxPrefixed = num;
          }
        }
      }
    }
  }

  let nextNum = maxPrefixed + 1;
  while (occupiedNums.has(nextNum)) {
    nextNum += 1;
  }
  return `${normalizedPrefix}${nextNum}`;
}

export async function predictNextMemberId(
  prefix: MemberCodePrefix,
  existingClients: Client[]
): Promise<string> {
  const normalizedPrefix = (prefix || '').toUpperCase() as MemberCodePrefix;
  const counterDocId = normalizedPrefix ? `clients_${normalizedPrefix}` : 'clients';
  let counterLastId: number | null = null;
  try {
    const snap = await getDoc(doc(db, 'counters', counterDocId));
    if (snap.exists()) {
      const raw = Number(snap.data()?.['lastId']);
      if (Number.isFinite(raw)) {
        counterLastId = raw;
      }
    }
  } catch {
    // Offline or counter doc unavailable — fall back cleanly to client scan + floor
  }
  return computePredictedMemberIdFromData(normalizedPrefix, counterLastId, existingClients);
}
