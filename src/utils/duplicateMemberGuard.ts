import { normalizeEgyptPhone } from './phoneUtils';
import type { Client } from '../types';

export type DuplicateMatchReason =
  | 'Exact Phone'
  | 'Exact National ID'
  | 'Exact Email'
  | 'Similar Name';

export interface DuplicateCandidateInput {
  phone?: string;
  nationalId?: string;
  email?: string;
  name?: string;
  excludeClientId?: string;
}

export interface DuplicateMemberMatch<T extends Partial<Client> & { id: string } = Partial<Client> & { id: string }> {
  client: T;
  reason: DuplicateMatchReason;
  matchedValue: string;
  score: number;
}

function normDigits(v?: string | null): string {
  return String(v || '').replace(/\D/g, '');
}

function normText(v?: string | null): string {
  return String(v || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

export function findPotentialDuplicateMembers<T extends Partial<Client> & { id: string }>(
  input: DuplicateCandidateInput,
  pool: T[],
  limit = 5
): DuplicateMemberMatch<T>[] {
  const normInputPhone = normalizeEgyptPhone(input.phone || '');
  const rawPhoneDigits = normDigits(input.phone);
  const tailDigits = rawPhoneDigits.length >= 7 ? rawPhoneDigits.slice(-7) : '';
  const inputNatId = String(input.nationalId || '').replace(/[\s-]/g, '').trim();
  const inputEmail = normText(input.email);
  const inputName = normText(input.name);
  const inputNameTokens = inputName.split(' ').filter((w) => w.length >= 2);

  if (!normInputPhone && !tailDigits && inputNatId.length < 8 && !inputEmail.includes('@') && inputNameTokens.length < 2) {
    return [];
  }

  const out: DuplicateMemberMatch<T>[] = [];
  const seen = new Set<string>();

  for (const c of pool) {
    if (!c || !c.id || c.id === input.excludeClientId || (c as any).mergedInto) continue;
    if (seen.has(c.id)) continue;

    let bestReason: DuplicateMatchReason | null = null;
    let bestValue = '';
    let bestScore = 0;

    // 1. Exact Phone / Normalized Phone
    if (normInputPhone || tailDigits) {
      const cNorm = normalizeEgyptPhone((c as any).normalized_phone || c.phone || '');
      const cDigits = normDigits(c.phone || (c as any).normalized_phone);
      if (normInputPhone && cNorm && normInputPhone === cNorm) {
        bestReason = 'Exact Phone';
        bestValue = c.phone || cNorm;
        bestScore = 1000;
      } else if (tailDigits && cDigits.length >= 7 && cDigits.slice(-7) === tailDigits) {
        bestReason = 'Exact Phone';
        bestValue = c.phone || tailDigits;
        bestScore = 750;
      }
    }

    // 2. Exact National ID
    if (inputNatId.length >= 8) {
      const cNatId = String((c as any).nationalId || '').replace(/[\s-]/g, '').trim();
      if (cNatId && cNatId === inputNatId) {
        if (980 > bestScore) {
          bestReason = 'Exact National ID';
          bestValue = cNatId;
          bestScore = 980;
        }
      }
    }

    // 3. Exact Email
    if (inputEmail && inputEmail.includes('@')) {
      const cEmail = normText(c.email);
      if (cEmail && cEmail === inputEmail) {
        if (900 > bestScore) {
          bestReason = 'Exact Email';
          bestValue = cEmail;
          bestScore = 900;
        }
      }
    }

    // 4. Similar Full Name (at least 2 overlapping tokens)
    if (inputNameTokens.length >= 2 && bestScore === 0) {
      const cName = normText(c.name);
      if (cName) {
        if (cName === inputName) {
          bestReason = 'Similar Name';
          bestValue = String(c.name || '');
          bestScore = 650;
        } else {
          const cTokens = cName.split(' ').filter((w) => w.length >= 2);
          if (cTokens.length >= 2 && inputNameTokens.every((t) => cTokens.includes(t))) {
            bestReason = 'Similar Name';
            bestValue = String(c.name || '');
            bestScore = 500;
          }
        }
      }
    }

    if (bestReason && bestScore > 0) {
      seen.add(c.id);
      out.push({ client: c, reason: bestReason, matchedValue: bestValue, score: bestScore });
    }
  }

  return out.sort((a, b) => b.score - a.score).slice(0, limit);
}
