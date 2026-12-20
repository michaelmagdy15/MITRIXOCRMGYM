import { addDoc, arrayUnion, collection, doc, updateDoc } from 'firebase/firestore';
import { db } from '../firebase';
import type { User } from '../types';
import { addAuditLog } from './auditService';
import { blacklistClientsD1, isD1AdapterActive } from '../lib/d1FirestoreAdapter';
import {
  BLACKLIST_RESTORE_REQUESTS_COLLECTION,
  canApproveBlacklistRestore,
  getRestoreRequestType,
  type BlacklistRestoreRequest,
  type BlacklistRestoreRequestType,
} from '../utils/blacklistRestore';

type Actor = { id: string; name: string };

const actorOf = (user: User | null | undefined): Actor => ({
  id: String(user?.id || (user as any)?.uid || ''),
  name: String(user?.name || user?.email || 'Staff'),
});

/** Fields cleared on the client when a restore is applied. */
function buildRestorePatch(client: any, actor: Actor, request: { id: string; type: string; reason: string; note?: string }, nowIso: string) {
  const prevRep = String(client?.salesName || client?.assignedTo || '');
  const wasBlackRep = /^black[\s_-]*list$/i.test(prevRep.trim()) || prevRep.toLowerCase() === 'redgits-rep-black-list';
  return {
    isBlacklisted: false,
    blacklisted: false,
    outOfSelection: false,
    blacklistedAt: null,
    blacklistedBy: null,
    blacklistedById: null,
    blacklistReason: null,
    blacklistedReason: '',
    pendingRestoreRequestId: null,
    restoredAt: nowIso,
    restoredBy: actor.name,
    ...(wasBlackRep ? { assignedTo: '', salesName: '', salesRep: '' } : {}),
    blacklistHistory: arrayUnion({
      blacklistedAt: client?.blacklistedAt ?? null,
      blacklistedBy: client?.blacklistedBy ?? null,
      blacklistedById: client?.blacklistedById ?? null,
      reason: client?.blacklistReason || client?.blacklistedReason || null,
      restoredAt: nowIso,
      restoredBy: actor,
      restoreRequestId: request.id,
      restoreType: request.type,
      restoreReason: request.reason,
      decisionNote: request.note || null,
    }),
  };
}

async function applyRestoreToClient(client: any, actor: Actor, request: { id: string; type: string; reason: string; note?: string }) {
  const nowIso = new Date().toISOString();
  if (isD1AdapterActive()) {
    await blacklistClientsD1({ clientIds: [client.id], blacklisted: false, reason: request.reason || 'Restore approved' });
  }
  await updateDoc(doc(db, 'clients', client.id), buildRestorePatch(client, actor, request, nowIso) as any);
}

/** Staff path: file a restore request (misclick within 15 min, otherwise standard with required reason). */
export async function requestBlacklistRestore(client: any, user: User | null, reason: string): Promise<string> {
  if (!client?.id) throw new Error('Missing client');
  if (client.pendingRestoreRequestId) throw new Error('A restore request is already pending for this client.');
  const type: BlacklistRestoreRequestType = getRestoreRequestType(client.blacklistedAt);
  const cleanReason = String(reason || '').trim();
  if (type === 'standard' && cleanReason.length < 3) throw new Error('A reason is required to request a restore.');
  const actor = actorOf(user);
  const nowIso = new Date().toISOString();
  const payload: Omit<BlacklistRestoreRequest, 'id'> = {
    clientId: client.id,
    clientName: String(client.name || ''),
    memberId: client.memberId || client.leadId || null,
    type,
    priority: type === 'misclick' ? 'high' : 'normal',
    reason: cleanReason || (type === 'misclick' ? 'Misclick undo' : ''),
    requestedBy: actor,
    requestedAt: nowIso,
    status: 'pending',
    decidedBy: null,
    decidedAt: null,
    decisionNote: null,
  };
  const ref = await addDoc(collection(db, BLACKLIST_RESTORE_REQUESTS_COLLECTION), payload);
  await updateDoc(doc(db, 'clients', client.id), { pendingRestoreRequestId: ref.id } as any);
  void addAuditLog(
    'UPDATE',
    'CLIENT',
    client.id,
    `Requested Black-List restore (${type}) for ${client.name || client.id}${cleanReason ? `: ${cleanReason}` : ''}`,
    actor.name,
    { reason: payload.reason }
  ).catch(() => {});
  return ref.id;
}

export async function approveBlacklistRestore(request: BlacklistRestoreRequest, client: any, user: User | null, note = '') {
  if (!canApproveBlacklistRestore(user)) throw new Error('Only General Manager / CEO can approve restores.');
  const actor = actorOf(user);
  await applyRestoreToClient(client || { id: request.clientId }, actor, { id: request.id, type: request.type, reason: request.reason, note });
  await updateDoc(doc(db, BLACKLIST_RESTORE_REQUESTS_COLLECTION, request.id), {
    status: 'approved',
    decidedBy: actor,
    decidedAt: new Date().toISOString(),
    decisionNote: note.trim() || null,
  } as any);
  void addAuditLog('APPROVE', 'CLIENT', request.clientId, `Approved Black-List restore (${request.type}) for ${request.clientName}`, actor.name, {
    reason: note.trim() || request.reason || 'Approved',
  }).catch(() => {});
}

export async function rejectBlacklistRestore(request: BlacklistRestoreRequest, user: User | null, note = '') {
  if (!canApproveBlacklistRestore(user)) throw new Error('Only General Manager / CEO can reject restores.');
  const actor = actorOf(user);
  await updateDoc(doc(db, BLACKLIST_RESTORE_REQUESTS_COLLECTION, request.id), {
    status: 'rejected',
    decidedBy: actor,
    decidedAt: new Date().toISOString(),
    decisionNote: note.trim() || null,
  } as any);
  await updateDoc(doc(db, 'clients', request.clientId), { pendingRestoreRequestId: null } as any);
  void addAuditLog('REJECT', 'CLIENT', request.clientId, `Rejected Black-List restore (${request.type}) for ${request.clientName}`, actor.name, {
    reason: note.trim() || 'Rejected',
  }).catch(() => {});
}

/** Approver path: restore immediately; auto-records an approved request for the audit trail. */
export async function directRestoreFromBlacklist(client: any, user: User | null, note = ''): Promise<string> {
  if (!canApproveBlacklistRestore(user)) throw new Error('Only General Manager / CEO can restore directly.');
  const actor = actorOf(user);
  const nowIso = new Date().toISOString();
  const type = getRestoreRequestType(client?.blacklistedAt);
  const reason = note.trim() || 'Direct restore by approver';
  const ref = await addDoc(collection(db, BLACKLIST_RESTORE_REQUESTS_COLLECTION), {
    clientId: client.id,
    clientName: String(client.name || ''),
    memberId: client.memberId || client.leadId || null,
    type,
    priority: type === 'misclick' ? 'high' : 'normal',
    reason,
    requestedBy: actor,
    requestedAt: nowIso,
    status: 'approved',
    decidedBy: actor,
    decidedAt: nowIso,
    decisionNote: reason,
    direct: true,
  });
  await applyRestoreToClient(client, actor, { id: ref.id, type, reason, note });
  if (client.pendingRestoreRequestId && client.pendingRestoreRequestId !== ref.id) {
    await updateDoc(doc(db, BLACKLIST_RESTORE_REQUESTS_COLLECTION, client.pendingRestoreRequestId), {
      status: 'approved',
      decidedBy: actor,
      decidedAt: nowIso,
      decisionNote: `Superseded by direct restore ${ref.id}`,
    } as any).catch(() => {});
  }
  void addAuditLog('APPROVE', 'CLIENT', client.id, `Directly restored ${client.name || client.id} from Black-List`, actor.name, { reason }).catch(() => {});
  return ref.id;
}
