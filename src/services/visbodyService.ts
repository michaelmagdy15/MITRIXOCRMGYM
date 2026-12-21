import { addDoc, collection, doc, getDocs, query, updateDoc, where } from 'firebase/firestore';
import { db } from '../firebase';
import {
  fetchVisbodyScanLinksD1,
  fetchVisbodyStatusD1,
  fetchVisbodyUnmatchedD1,
  linkVisbodyScanD1,
  saveVisbodyConfigD1,
  syncVisbodyScansD1,
  unlinkVisbodyScanD1,
  type VisbodyStatusResponse,
  type VisbodySyncResponse,
  type VisbodyUnmatchedResponse,
} from '../lib/d1FirestoreAdapter';
import {
  buildClientLatestInBodySummary,
  type InBodyScanRecord,
} from '../utils/inbodyParser';

export type { VisbodyStatusResponse, VisbodySyncResponse, VisbodyUnmatchedResponse };

export const getVisbodyStatus = fetchVisbodyStatusD1;
export const saveVisbodyConfig = saveVisbodyConfigD1;
export const fetchUnmatchedVisbodyScans = fetchVisbodyUnmatchedD1;
export const linkVisbodyScanToClient = linkVisbodyScanD1;
export const unlinkVisbodyScan = unlinkVisbodyScanD1;
export const fetchVisbodyScanLinks = fetchVisbodyScanLinksD1;

export async function triggerVisbodySync(opts?: {
  forceRefresh?: boolean;
  limit?: number;
  onProgress?: (msg: string, res: VisbodySyncResponse) => void;
}): Promise<VisbodySyncResponse> {
  const maxPages = 6;
  let lastRes: VisbodySyncResponse | null = null;
  let totalNewlySynced = 0;
  let totalUpdated = 0;

  for (let i = 0; i < maxPages; i++) {
    const res = await syncVisbodyScansD1({
      forceRefresh: i === 0 ? opts?.forceRefresh : false,
      limit: opts?.limit ?? 20,
    });
    totalNewlySynced += res.newlySynced || 0;
    totalUpdated += res.updated || 0;
    lastRes = {
      ...res,
      newlySynced: totalNewlySynced,
      updated: totalUpdated,
    };
    opts?.onProgress?.(
      res.hasMore
        ? `Synced ${totalNewlySynced + totalUpdated} scans (${res.remainingToFetch} remaining)...`
        : `Sync complete — ${res.storedVisbodyScans} scans stored (${res.linkedCount} linked).`,
      lastRes
    );
    if (!res.hasMore) break;
  }

  return lastRes!;
}

export async function fetchMemberBodyRecords(clientId: string): Promise<InBodyScanRecord[]> {
  if (!clientId) return [];
  const snap = await getDocs(
    query(collection(db, 'bodyRecords'), where('memberId', '==', clientId))
  );
  return snap.docs
    .map((d) => ({ id: d.id, ...(d.data() as Record<string, any>) } as InBodyScanRecord))
    .filter((r) => r.linkStatus !== 'unmatched')
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
}

export async function fetchAllBodyRecords(): Promise<InBodyScanRecord[]> {
  const snap = await getDocs(collection(db, 'bodyRecords'));
  return snap.docs
    .map((d) => ({ id: d.id, ...(d.data() as Record<string, any>) } as InBodyScanRecord))
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
}

/**
 * Persists a manual, nutrition, or coach body composition record AND keeps the
 * client's denormalized `latestInBody` summary 100% synced across CRM, Coach, Nutrition & App.
 */
export async function saveManualInBodyScan(
  clientId: string,
  payload: Omit<InBodyScanRecord, 'id' | 'memberId'> & { date?: string },
  recordedBy?: string
): Promise<string> {
  if (!clientId) throw new Error('clientId is required');
  const weight = Number(payload.weight);
  if (!Number.isFinite(weight) || weight <= 0) {
    throw new Error('A valid positive weight (kg) is required.');
  }

  const cleanRecord: Record<string, unknown> = {
    memberId: clientId,
    date: payload.date || new Date().toISOString(),
    weight,
    source: payload.source || 'manual',
    linkStatus: 'linked',
    recordedBy: recordedBy || payload.recordedBy || 'CRM Staff',
  };
  for (const [k, v] of Object.entries(payload)) {
    if (k === 'date' || k === 'weight' || k === 'source' || k === 'recordedBy') continue;
    if (v !== undefined && v !== null && v !== '') {
      cleanRecord[k] = v;
    }
  }

  const ref = await addDoc(collection(db, 'bodyRecords'), cleanRecord);

  // Recompute client.latestInBody best-effort so lists/badges update immediately
  try {
    const allForClient = await fetchMemberBodyRecords(clientId);
    const summary = buildClientLatestInBodySummary(allForClient);
    if (summary) {
      await updateDoc(doc(db, 'clients', clientId), { latestInBody: summary });
    }
  } catch (err) {
    console.warn('[visbodyService] Non-fatal latestInBody update warning:', err);
  }

  return ref.id;
}
