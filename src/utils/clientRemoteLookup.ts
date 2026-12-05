import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import { db } from '../firebase';
import { Client } from '../types';
import { convertArabicNumerals } from './phoneUtils';

/**
 * Fetches exact Member ID / Lead ID / Barcode matches directly from D1 when a staff member
 * searches for an ID (e.g. "821") that might belong to an Expired/unloaded member not yet in memory.
 */
export async function lookupExactClientById(rawQuery: string): Promise<Client[]> {
  const normalized = convertArabicNumerals(rawQuery || '').trim();
  const cleanId = normalized.replace(/^#/, '').trim();
  if (!cleanId || cleanId.length < 1) return [];

  // Skip remote exact-ID lookup for obvious full mobile numbers starting with 01 / +20 unless short code
  const isEgyptMobilePrefix = /^(\+?201|01)\d{6,}$/.test(cleanId.replace(/\s|-/g, ''));
  const clientsRef = collection(db, 'clients');

  const queries: Promise<any>[] = [];

  if (isEgyptMobilePrefix) {
    queries.push(getDocs(query(clientsRef, where('phone', '==', cleanId), limit(5))).catch(() => null));
  } else {
    const upperCode = /^[a-z]\d+$/i.test(cleanId) ? cleanId.toUpperCase() : cleanId;
    queries.push(getDocs(query(clientsRef, where('memberId', '==', upperCode), limit(5))).catch(() => null));
    if (upperCode !== cleanId) {
      queries.push(getDocs(query(clientsRef, where('memberId', '==', cleanId), limit(5))).catch(() => null));
    }
    if (/^\d+$/.test(cleanId)) {
      const asNum = Number(cleanId);
      if (Number.isFinite(asNum)) {
        queries.push(getDocs(query(clientsRef, where('memberId', '==', asNum), limit(5))).catch(() => null));
      }
    }
    queries.push(getDocs(query(clientsRef, where('leadId', '==', cleanId), limit(5))).catch(() => null));
    queries.push(getDocs(query(clientsRef, where('barcode', '==', cleanId), limit(5))).catch(() => null));
  }

  const snaps = await Promise.all(queries);
  const byId = new Map<string, Client>();

  for (const snap of snaps) {
    if (!snap || !Array.isArray(snap.docs)) continue;
    for (const d of snap.docs) {
      const data = typeof d.data === 'function' ? d.data() : d.data;
      if (!data) continue;
      if (data.isDeleted || data.mergedInto || String(data.status || '').toLowerCase() === 'merged') {
        continue;
      }
      if (!byId.has(d.id)) {
        byId.set(d.id, { ...(data as Client), id: d.id });
      }
    }
  }

  return Array.from(byId.values());
}
