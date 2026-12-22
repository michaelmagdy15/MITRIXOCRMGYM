import {
  collection,
  doc,
  updateDoc,
  setDoc,
  query,
  where,
  getDocs,
  writeBatch,
  deleteField,
} from 'firebase/firestore';
import { db, auth, createFirebaseUser } from '../firebase';
import { User, UserRole, UserId, InzanDepartment, InzanJobTitle, UiModePolicy } from '../types';
import { cleanData } from '../utils';
import { addAuditLog } from './auditService';
import { isD1AdapterActive } from '../lib/d1FirestoreAdapter';
import {
  buildArchiveUserPayload,
  evaluateStaffDeleteEligibility,
  type StaffHistoryCounts,
  type StaffHistorySummary,
} from '../utils/staffLifecycle';

function getInzanWorkerBaseUrl(): string {
  const envUrl =
    (import.meta as any).env?.VITE_INZAN_DB_URL ||
    (import.meta as any).env?.VITE_INZAN_D1_API_URL ||
    (isD1AdapterActive() ? 'https://db.inzanathletics.com' : '');
  return String(envUrl || '').replace(/\/+$/, '');
}

export const updateUser = async (id: UserId, updates: Partial<User>, currentName?: string) => {
  await updateDoc(doc(db, 'users', id), cleanData(updates));
  const keys = Object.keys(updates);
  const isNotificationOnlyUpdate = keys.length > 0 && keys.every(k =>
    k === 'dismissedNotifications' ||
    k === 'dismissedNotificationHistory' ||
    k === 'readNotifications' ||
    k === 'notificationPreferences'
  );
  if (!isNotificationOnlyUpdate) {
    await addAuditLog('UPDATE', 'CLIENT', id as any, `Updated user permissions: ${currentName || id}`);
  }
};

export const getStaffHistorySummary = async (
  user: Partial<User> & { id: string }
): Promise<StaffHistorySummary> => {
  const baseUrl = getInzanWorkerBaseUrl();
  if (isD1AdapterActive() && baseUrl) {
    const token = await auth.currentUser?.getIdToken().catch(() => null);
    if (token) {
      const res = await fetch(`${baseUrl}/v1/staff/${encodeURIComponent(user.id)}/history`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        return (await res.json()) as StaffHistorySummary;
      }
    }
  }

  const targetId = user.id;
  const targetCoachId = user.coachId || '';
  const match = (v: unknown) =>
    typeof v === 'string' && (v === targetId || (targetCoachId && v === targetCoachId));

  const [attSnap, clsSnap, sessSnap, paySnap, auditSnap, taskSnap, clientAssignedSnap, clientCoachSnap] = await Promise.all([
    getDocs(collection(db, 'attendance')).catch(() => null),
    getDocs(collection(db, 'classSchedules')).catch(() => null),
    getDocs(collection(db, 'sessions')).catch(() => null),
    getDocs(collection(db, 'payments')).catch(() => null),
    getDocs(collection(db, 'auditLogs')).catch(() => null),
    getDocs(collection(db, 'tasks')).catch(() => null),
    getDocs(query(collection(db, 'clients'), where('assignedTo', '==', targetId))).catch(() => null),
    getDocs(query(collection(db, 'clients'), where('assignedCoachId', '==', targetCoachId || targetId))).catch(() => null),
  ]);

  const seenClientIds = new Set<string>();
  let assignedClients = 0;
  for (const snap of [clientAssignedSnap, clientCoachSnap]) {
    if (!snap) continue;
    for (const d of snap.docs) {
      if (!seenClientIds.has(d.id)) {
        seenClientIds.add(d.id);
        assignedClients += 1;
      }
    }
  }

  const counts: StaffHistoryCounts = {
    attendance: attSnap ? attSnap.docs.filter((d) => { const x = d.data(); return match(x.markedBy) || match(x.recordedBy) || match(x.staffId); }).length : 0,
    classSchedules: clsSnap ? clsSnap.docs.filter((d) => match(d.data().instructorId)).length : 0,
    sessions: sessSnap ? sessSnap.docs.filter((d) => { const x = d.data(); return match(x.coachId) || match(x.trainerId) || match(x.createdBy); }).length : 0,
    payments: paySnap ? paySnap.docs.filter((d) => { const x = d.data(); return match(x.recordedBy) || match(x.sales_rep_id) || match(x.createdBy); }).length : 0,
    notes: 0,
    auditLogs: auditSnap ? auditSnap.docs.filter((d) => match(d.data().userId)).length : 0,
    assignedClients,
    tasks: taskSnap ? taskSnap.docs.filter((d) => { const x = d.data(); return match(x.assignedTo) || match(x.createdBy) || match(x.delegatedBy); }).length : 0,
  };

  const eligibility = evaluateStaffDeleteEligibility(user, counts);
  const lastLogin = (user as any).lastLoginAt || user.lastSeen || null;
  return {
    userId: user.id,
    hasSignedIn: Boolean(lastLogin && String(lastLogin).trim().length > 0),
    lastSeen: lastLogin,
    counts,
    totalRecords: eligibility.totalRecords,
    canDelete: eligibility.canDelete,
    reasons: eligibility.reasons,
  };
};

export const archiveUser = async (
  id: UserId,
  actor: { id?: string; name?: string; email?: string },
  userName?: string,
  reason?: string
) => {
  const payload = buildArchiveUserPayload(actor, reason);
  await updateDoc(doc(db, 'users', id), cleanData(payload));
  await addAuditLog(
    'UPDATE',
    'CLIENT',
    id as any,
    `Archived staff account (history preserved): ${userName || id}${reason ? ` — ${reason}` : ''}`
  );
};

export const restoreUser = async (id: UserId, userName?: string) => {
  await updateDoc(doc(db, 'users', id), {
    status: 'working',
    archivedAt: deleteField(),
    archivedBy: deleteField(),
    archivedByName: deleteField(),
    archivedReason: deleteField(),
    excludeFromSalesLeaderboard: false,
  });
  await addAuditLog('UPDATE', 'CLIENT', id as any, `Restored archived staff account: ${userName || id}`);
};

export const deleteUser = async (id: UserId, userName?: string, userObj?: Partial<User>) => {
  const baseUrl = getInzanWorkerBaseUrl();
  if (isD1AdapterActive() && baseUrl) {
    const token = await auth.currentUser?.getIdToken().catch(() => null);
    if (token) {
      const res = await fetch(`${baseUrl}/v1/staff/${encodeURIComponent(id)}/delete`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || `Cannot delete user (HTTP ${res.status}). Archive instead.`);
      }
      await addAuditLog('DELETE', 'CLIENT', id as any, `Deleted empty staff account (0 history): ${userName || id}`);
      return;
    }
  }

  // Firestore fallback: verify zero history first, then clean up orphans in a batch
  const summary = await getStaffHistorySummary({ id, ...(userObj || {}) });
  if (!summary.canDelete) {
    throw new Error(
      `Cannot delete account with history (${summary.reasons.join(', ')}). Archive it instead.`
    );
  }
  const batch = writeBatch(db);
  batch.delete(doc(db, 'users', id));
  const [targetsSnap, coachesSnap] = await Promise.all([
    getDocs(query(collection(db, 'userTargets'), where('userId', '==', id))).catch(() => null),
    getDocs(query(collection(db, 'coaches'), where('userId', '==', id))).catch(() => null),
  ]);
  targetsSnap?.docs.forEach((d) => batch.delete(d.ref));
  coachesSnap?.docs.forEach((d) => batch.delete(d.ref));
  await batch.commit();
  await addAuditLog('DELETE', 'CLIENT', id as any, `Deleted empty user account (0 history): ${userName || id}`);
};

export interface InviteUserOptions {
  branch?: string;
  salesTarget?: number;
  status?: 'working' | 'nonworking';
  department?: InzanDepartment;
  jobTitle?: InzanJobTitle;
  trainerType?: 'Full-Time' | 'Part-Time';
  customPermissions?: Record<string, boolean>;
  can_delete_payments?: boolean;
  can_view_global_dashboard?: boolean;
  can_access_settings_and_history?: boolean;
  can_delete_records?: boolean;
  can_assign_leads?: boolean;
  can_transfer_leads?: boolean;
  can_blacklist_members?: boolean;
  excludeFromSalesLeaderboard?: boolean;
  managedBy?: string;
  isFitnessManager?: boolean;
  coachId?: string;
  uiModePolicy?: UiModePolicy;
}

export const inviteUser = async (
  email: string,
  role: UserRole,
  displayName?: string,
  phone?: string,
  permissionTemplateId?: string,
  options?: InviteUserOptions
) => {
  // Check for existing user or invite
  const q = query(collection(db, 'users'), where('email', '==', email));
  const querySnapshot = await getDocs(q);

  if (!querySnapshot.empty) {
    throw new Error('A user with this email already exists or is already invited.');
  }

  const name = (displayName || '').trim() || email.split('@')[0] || email;

  // Create a real Firebase Auth account with a default password so the user can log in immediately.
  // They should change this via Settings after first login.
  const uid = await createFirebaseUser(email, '12345678');

  const newUser: User = {
    id: uid,
    name,
    email,
    role,
    status: options?.status || 'working',
    ...(phone ? { phone: phone.trim() } : {}),
    ...(permissionTemplateId ? { permissionTemplateId } : {}),
    ...(options?.branch ? { branch: options.branch } : {}),
    ...(options?.salesTarget !== undefined ? { salesTarget: options.salesTarget } : {}),
    ...(options?.department ? { department: options.department } : {}),
    ...(options?.jobTitle ? { jobTitle: options.jobTitle } : {}),
    ...(options?.trainerType ? { trainerType: options.trainerType } : {}),
    ...(options?.customPermissions ? { customPermissions: options.customPermissions } : {}),
    ...(options?.can_delete_payments !== undefined ? { can_delete_payments: options.can_delete_payments } : {}),
    ...(options?.can_view_global_dashboard !== undefined ? { can_view_global_dashboard: options.can_view_global_dashboard } : {}),
    ...(options?.can_access_settings_and_history !== undefined ? { can_access_settings_and_history: options.can_access_settings_and_history } : {}),
    ...(options?.can_delete_records !== undefined ? { can_delete_records: options.can_delete_records } : {}),
    ...(options?.can_assign_leads !== undefined ? { can_assign_leads: options.can_assign_leads } : {}),
    ...(options?.can_transfer_leads !== undefined ? { can_transfer_leads: options.can_transfer_leads } : {}),
    ...(options?.can_blacklist_members !== undefined ? { can_blacklist_members: options.can_blacklist_members } : {}),
    ...(options?.excludeFromSalesLeaderboard !== undefined ? { excludeFromSalesLeaderboard: options.excludeFromSalesLeaderboard } : {}),
    ...(options?.managedBy ? { managedBy: options.managedBy } : {}),
    ...(options?.isFitnessManager !== undefined ? { isFitnessManager: options.isFitnessManager } : (role === 'fitness_manager' ? { isFitnessManager: true } : {})),
    ...(options?.coachId ? { coachId: options.coachId } : {}),
    uiModePolicy: options?.uiModePolicy || 'simple_only'
  };

  await setDoc(doc(db, 'users', uid), cleanData(newUser));
  await addAuditLog('CREATE', 'CLIENT', uid as any, `Invited user: ${email} as ${role}${phone ? ` (${phone})` : ''}${permissionTemplateId ? ` with template ${permissionTemplateId}` : ''}`);
  return uid as UserId;
};

/**
 * Activates a "Pending Invite" user who has a Firestore doc but no Firebase Auth account.
 * Creates the Auth account with default password 12345678 and re-keys the Firestore doc
 * under the new Auth UID (preserving role, name, email).
 */
export const activatePendingUser = async (
  pendingDocId: string,
  email: string,
  role: UserRole,
  name: string
): Promise<UserId> => {
  const token = await auth.currentUser?.getIdToken();
  if (!token) {
    throw new Error("No authorization token found. You must be signed in.");
  }

  const response = await fetch('/api/tenant/activate-user', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${token}`
    },
    body: JSON.stringify({ pendingDocId, email, role, name })
  });

  if (!response.ok) {
    const errData = await response.json().catch(() => ({}));
    throw new Error(errData.error || `Server returned ${response.status}`);
  }

  const data = await response.json();
  const uid = data.uid as UserId;

  await addAuditLog('UPDATE', 'CLIENT', uid as any, `Activated pending user account: ${email}`);
  return uid;
};
