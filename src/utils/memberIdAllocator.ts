import type { Firestore } from 'firebase-admin/firestore';

export const DEFAULT_MIN_MEMBER_ID = 112;

/**
 * Pure helper that finds the next available sequential numeric member ID strictly greater than `startAfter`
 * and at least `minStart`, skipping any string ID present in `occupied`.
 */
export function pickNextAvailableNumericId(
  startAfter: number,
  occupied: Set<string>,
  minStart: number = DEFAULT_MIN_MEMBER_ID
): number {
  let candidate = Math.max(Math.floor(Number.isFinite(startAfter) ? startAfter : 0) + 1, minStart);
  while (occupied.has(String(candidate))) {
    candidate += 1;
  }
  return candidate;
}

/**
 * Computes the contiguous high-water numeric Member ID from a collection of IDs,
 * ignoring isolated high outlier IDs / clusters (e.g. mistakenly entered 4-5 digit lead/phone numbers
 * such as 6317, 7962, 8895 after contiguous range 112..5717) so a single outlier never jumps the sequence.
 */
export function computeContiguousMaxMemberId(
  memberIds: Array<string | number | null | undefined>,
  maxGap: number = 100,
  minClusterSize: number = 5
): number {
  const unique = new Set<number>();
  for (const raw of memberIds) {
    if (raw === null || raw === undefined) continue;
    const trimmed = String(raw).trim();
    if (!/^\d+$/.test(trimmed)) continue;
    const n = Number.parseInt(trimmed, 10);
    if (Number.isFinite(n) && n > 0 && n < 100000) {
      unique.add(n);
    }
  }

  const sorted = Array.from(unique).sort((a, b) => a - b);
  if (sorted.length === 0) return 0;

  let highWater = sorted[0]!;
  for (let i = 1; i < sorted.length; i++) {
    const id = sorted[i]!;
    if (id - highWater <= maxGap) {
      highWater = id;
      continue;
    }

    // Large gap detected: only jump highWater if a genuine contiguous cluster starts at `id`.
    const clusterCeiling = id + maxGap * 2;
    let clusterCount = 0;
    for (let j = i; j < sorted.length && sorted[j]! <= clusterCeiling; j++) {
      clusterCount++;
      if (clusterCount >= minClusterSize) break;
    }
    if (clusterCount >= minClusterSize) {
      highWater = id;
    }
  }

  return highWater;
}

/**
 * Allocates the next sequential numeric member ID in a tenant's Firestore `counters/clients` document,
 * probing `clients.memberId` in batches of 10 so legacy/imported IDs (such as RedGITS imports) are skipped
 * cleanly without generating duplicate member IDs.
 */
export async function allocateNextSequentialMemberId(
  db: Firestore,
  minStart: number = DEFAULT_MIN_MEMBER_ID
): Promise<string> {
  const counterRef = db.collection('counters').doc('clients');
  const counterSnap = await counterRef.get();
  const baseLastId = counterSnap.exists ? Number(counterSnap.data()?.lastId || 0) : 0;
  let cursor = Math.max(Number.isFinite(baseLastId) ? Math.floor(baseLastId) : 0, minStart - 1);

  let chosen = cursor + 1;
  const maxBatches = 50; // Up to 500 IDs probe safety cap
  for (let b = 0; b < maxBatches; b++) {
    const batch = Array.from({ length: 10 }, (_, idx) => String(cursor + 1 + idx));
    const snap = await db
      .collection('clients')
      .where('memberId', 'in', batch)
      .select('memberId')
      .get();
    const occupied = new Set<string>(
      snap.docs.map((d) => String(d.data()?.memberId || '').trim()).filter(Boolean)
    );
    const nextCandidate = pickNextAvailableNumericId(cursor, occupied, minStart);
    if (nextCandidate <= cursor + 10) {
      chosen = nextCandidate;
      break;
    }
    cursor += 10;
    chosen = cursor + 1;
  }

  const finalId = await db.runTransaction(async (transaction) => {
    const txDoc = await transaction.get(counterRef);
    const txLast = txDoc.exists ? Number(txDoc.data()?.lastId || 0) : 0;
    let candidate = Math.max(chosen, (Number.isFinite(txLast) ? Math.floor(txLast) : 0) + 1);

    // If a concurrent request bumped lastId past our probed `chosen`, verify candidate is still unoccupied
    if (txLast >= chosen) {
      for (let guard = 0; guard < 20; guard++) {
        const collision = await db
          .collection('clients')
          .where('memberId', '==', String(candidate))
          .limit(1)
          .get();
        if (collision.empty) break;
        candidate += 1;
      }
    }

    transaction.set(
      counterRef,
      { lastId: candidate, updatedAt: new Date().toISOString() },
      { merge: true }
    );
    return candidate;
  });

  return String(finalId);
}
