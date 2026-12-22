import {
  collection,
  doc,
  getDoc,
  updateDoc,
  setDoc,
  query,
  where,
  getDocs,
  writeBatch,
  deleteField,
  runTransaction,
} from 'firebase/firestore';
import { db, auth, createFirebaseUser } from '../firebase';
import { Coach, User, UserRole, InzanDepartment, InzanJobTitle, UiModePolicy } from '../types';
import { cleanData } from '../utils';
import { addAuditLog } from './auditService';
import { isD1AdapterActive } from '../lib/d1FirestoreAdapter';
import {
  buildArchiveUserPayload,
  evaluateStaffDeleteEligibility,
  type StaffHistoryCounts,
  type StaffHistorySummary,
} from '../utils/staffLifecycle';
import {
  computeNextStaffId,
  isExplicitCoachOrFitnessManagerRole,
  isRealPersonalEmail,
  isSyntheticCoachPlaceholderEmail,
  mergeDistinctPhones,
  phonesEqualNormalized,
} from '../utils/coachDirectory';
import { computeNextCoachId } from '../utils/coachProvisioning';
import { isSgfOnlyInstructor } from '../utils/sgfScope';

export type UserId = string;

function getInzanWorkerBaseUrl(): string {
  const envUrl =
    (import.meta as any).env?.VITE_INZAN_DB_URL ||
    (import.meta as any).env?.VITE_INZAN_D1_API_URL ||
    (isD1AdapterActive() ? 'https://db.inzanathletics.com' : '');
  return String(envUrl || '').replace(/\/+$/, '');
}

async function allocateNextCoachIdFromDb(
  existingCoachIds: Array<string | undefined | null>
): Promise<string> {
  const counterRef = doc(db, 'counters', 'coaches');
  try {
    return await runTransaction(db, async (transaction) => {
      const counterDoc = await transaction.get(counterRef);
      const currentId = counterDoc.exists() ? Number(counterDoc.data().lastId || 0) : 0;
      const computed = computeNextCoachId(existingCoachIds, currentId);
      const parsedNum = parseInt(computed.split('-')[1] || '1', 10) || currentId + 1;
      transaction.set(counterRef, { lastId: parsedNum }, { merge: true });
      return computed;
    });
  } catch {
    return computeNextCoachId(existingCoachIds);
  }
}

async function allocateNextStaffIdFromDb(
  existingStaffIds: Array<string | undefined | null>,
  reservedIds: Array<string | undefined | null> = []
): Promise<string> {
  const counterRef = doc(db, 'counters', 'staff');
  try {
    return await runTransaction(db, async (transaction) => {
      const counterDoc = await transaction.get(counterRef);
      const currentId = counterDoc.exists() ? Number(counterDoc.data().lastId || 0) : 0;
      const computed = computeNextStaffId(existingStaffIds, reservedIds, currentId);
      const parsedNum = parseInt(computed.split('-')[1] || '1', 10) || currentId + 1;
      transaction.set(counterRef, { lastId: parsedNum }, { merge: true });
      return computed;
    });
  } catch {
    return computeNextStaffId(existingStaffIds, reservedIds);
  }
}

/**
 * Ensures 1-to-1 bidirectional sync between `users/{uid}` and `coaches/{coachDocId}`:
 * - For `coach` / `fitness_manager` (non-SGF-only): finds matching `coaches` doc (by `userId`,
 *   `coachDocId`, `coachId`, email/`emailAliases`, normalized `phone`/`secondaryPhone`, or exact name)
 *   or creates one, stamps `COACH-XXX` + `coachDocId` back onto `users/{uid}`, and syncs phones/name/email/active/FM.
 * - For non-coach staff (`role !== 'client'`): ensures a sequential `STAFF-XXX` `staffId` is stamped if missing.
 */
export async function syncStaffUserAndCoachRecord(
  uid: string,
  userSnapshot?: Partial<User>
): Promise<{ coachId?: string; coachDocId?: string; staffId?: string }> {
  try {
    let mergedUser: User | null = null;
    const userDocSnap = await getDoc(doc(db, 'users', uid)).catch(() => null);
    if (userDocSnap && userDocSnap.exists()) {
      mergedUser = { ...(userDocSnap.data() as User), ...(userSnapshot || {}), id: uid };
    } else if (userSnapshot && userSnapshot.email) {
      mergedUser = { ...(userSnapshot as User), id: uid };
    }
    if (!mergedUser) return {};

    const roleLower = String(mergedUser.role || '').trim().toLowerCase();
    if (roleLower === 'client') return {};

    if (isSgfOnlyInstructor(mergedUser)) {
      return { coachId: mergedUser.coachId, staffId: mergedUser.staffId };
    }

    const isCoachOrFm = isExplicitCoachOrFitnessManagerRole(
      mergedUser.role,
      mergedUser.isFitnessManager
    );

    const [usersSnap, coachesSnap] = await Promise.all([
      getDocs(collection(db, 'users')).catch(() => null),
      isCoachOrFm ? getDocs(collection(db, 'coaches')).catch(() => null) : Promise.resolve(null),
    ]);

    const allUsers: User[] = usersSnap
      ? usersSnap.docs.map((d) => ({ ...(d.data() as User), id: d.id }))
      : [mergedUser];

    if (!isCoachOrFm) {
      // Non-coach staff: auto-assign sequential STAFF-XXX if missing
      if (!mergedUser.staffId) {
        const existingStaffIds = allUsers.map((u) => u.staffId);
        const reservedIds = allUsers.map((u) => u.coachId);
        const nextStaffId = await allocateNextStaffIdFromDb(existingStaffIds, reservedIds);
        await updateDoc(doc(db, 'users', uid), { staffId: nextStaffId });
        return { staffId: nextStaffId };
      }
      return { staffId: mergedUser.staffId };
    }

    const allCoaches: Coach[] = coachesSnap
      ? coachesSnap.docs.map((d) => ({ ...(d.data() as Coach), id: d.id }))
      : [];

    const userEmails = Array.from(
      new Set(
        [
          mergedUser.email,
          mergedUser.recoveryEmail,
          ...(Array.isArray(mergedUser.emailAliases) ? mergedUser.emailAliases : []),
        ]
          .map((e) => String(e || '').trim().toLowerCase())
          .filter((e) => Boolean(e) && !isSyntheticCoachPlaceholderEmail(e))
      )
    );
    const cleanName = String(mergedUser.name || '').trim().toLowerCase();
    const validUserCoachId =
      mergedUser.coachId && /^COACH-\d+$/i.test(mergedUser.coachId)
        ? mergedUser.coachId.toUpperCase()
        : undefined;

    const matchedCoach =
      allCoaches.find((c) => c.userId === uid) ||
      (mergedUser.coachDocId
        ? allCoaches.find((c) => c.id === mergedUser!.coachDocId)
        : undefined) ||
      (validUserCoachId
        ? allCoaches.find(
            (c) => String(c.coachId || '').trim().toUpperCase() === validUserCoachId
          )
        : undefined) ||
      (userEmails.length > 0
        ? allCoaches.find((c) => {
            if (isSgfOnlyInstructor(c)) return false;
            const cEmails = [
              c.email,
              ...(Array.isArray(c.emailAliases) ? c.emailAliases : []),
            ]
              .map((e) => String(e || '').trim().toLowerCase())
              .filter(Boolean);
            return userEmails.some((e) => cEmails.includes(e));
          })
        : undefined) ||
      (mergedUser.phone || mergedUser.secondaryPhone
        ? allCoaches.find(
            (c) =>
              !isSgfOnlyInstructor(c) &&
              (phonesEqualNormalized(c.phone, mergedUser!.phone) ||
                phonesEqualNormalized(c.phone, mergedUser!.secondaryPhone) ||
                phonesEqualNormalized(c.secondaryPhone, mergedUser!.phone) ||
                phonesEqualNormalized(c.secondaryPhone, mergedUser!.secondaryPhone))
          )
        : undefined) ||
      (cleanName
        ? allCoaches.find(
            (c) =>
              !isSgfOnlyInstructor(c) &&
              String(c.name || '').trim().toLowerCase() === cleanName
          )
        : undefined);

    const matchedCoachValidId =
      matchedCoach?.coachId && /^COACH-\d+$/i.test(matchedCoach.coachId)
        ? matchedCoach.coachId.toUpperCase()
        : undefined;

    const existingCoachIds = [
      ...allCoaches.map((c) => c.coachId),
      ...allUsers.map((u) => u.coachId),
    ];

    const resolvedCoachId =
      matchedCoachValidId ||
      validUserCoachId ||
      (await allocateNextCoachIdFromDb(existingCoachIds));

    const phones = mergeDistinctPhones(
      mergedUser.phone,
      mergedUser.secondaryPhone,
      matchedCoach?.phone,
      matchedCoach?.secondaryPhone
    );

    const aliases = Array.from(
      new Set(
        [
          ...(Array.isArray(mergedUser.emailAliases) ? mergedUser.emailAliases : []),
          ...(Array.isArray(matchedCoach?.emailAliases) ? matchedCoach!.emailAliases! : []),
          ...(matchedCoach?.email &&
          !isSyntheticCoachPlaceholderEmail(matchedCoach.email) &&
          matchedCoach.email.trim().toLowerCase() !== String(mergedUser.email || '').trim().toLowerCase()
            ? [matchedCoach.email.trim().toLowerCase()]
            : []),
        ].filter(Boolean)
      )
    );

    const isActive = mergedUser.status !== 'nonworking' && !mergedUser.archivedAt;
    const isFm = Boolean(mergedUser.isFitnessManager || mergedUser.role === 'fitness_manager');
    const cleanCoachEmail = !isSyntheticCoachPlaceholderEmail(mergedUser.email)
      ? mergedUser.email
      : matchedCoach?.email && !isSyntheticCoachPlaceholderEmail(matchedCoach.email)
        ? matchedCoach.email
        : mergedUser.email;

    let coachDocId = matchedCoach?.id;
    if (matchedCoach) {
      const coachPayload: Partial<Coach> & Record<string, any> = {
        userId: uid,
        coachId: resolvedCoachId,
        name: mergedUser.name || matchedCoach.name,
        email: cleanCoachEmail,
        ...(phones.phone ? { phone: phones.phone } : {}),
        ...(phones.secondaryPhone ? { secondaryPhone: phones.secondaryPhone } : {}),
        ...(aliases.length > 0 ? { emailAliases: aliases } : {}),
        ...(mergedUser.branch ? { branch: mergedUser.branch } : {}),
        isFitnessManager: isFm,
        active: isActive,
        status: isActive ? 'Active' : 'Inactive',
      };
      await updateDoc(doc(db, 'coaches', matchedCoach.id), cleanData(coachPayload));
    } else {
      coachDocId = doc(collection(db, 'coaches')).id;
      const newCoachDoc: Coach & Record<string, any> = {
        id: coachDocId,
        userId: uid,
        coachId: resolvedCoachId,
        name: mergedUser.name,
        email: cleanCoachEmail,
        ...(phones.phone ? { phone: phones.phone } : {}),
        ...(phones.secondaryPhone ? { secondaryPhone: phones.secondaryPhone } : {}),
        ...(aliases.length > 0 ? { emailAliases: aliases } : {}),
        ...(mergedUser.branch ? { branch: mergedUser.branch } : {}),
        isFitnessManager: isFm,
        department: 'Fitness',
        specialty: isFm ? 'Fitness Manager' : mergedUser.jobTitle || 'Coach',
        active: isActive,
        status: isActive ? 'Active' : 'Inactive',
      };
      await setDoc(doc(db, 'coaches', coachDocId), cleanData(newCoachDoc));
    }

    const userBackPatch: Partial<User> = {};
    if (mergedUser.coachId !== resolvedCoachId) userBackPatch.coachId = resolvedCoachId;
    if (coachDocId && mergedUser.coachDocId !== coachDocId) userBackPatch.coachDocId = coachDocId;
    if (phones.phone && !mergedUser.phone) userBackPatch.phone = phones.phone;
    if (phones.secondaryPhone && !mergedUser.secondaryPhone) {
      userBackPatch.secondaryPhone = phones.secondaryPhone;
    }
    if (aliases.length > (mergedUser.emailAliases?.length || 0)) {
      userBackPatch.emailAliases = aliases;
    }
    if (Object.keys(userBackPatch).length > 0) {
      await updateDoc(doc(db, 'users', uid), cleanData(userBackPatch));
    }

    return { coachId: resolvedCoachId, coachDocId };
  } catch (err) {
    console.warn('[userService] Bidirectional staff-coach sync warning:', err);
    return {};
  }
}

export const updateUser = async (id: UserId, updates: Partial<User>, currentName?: string) => {
  const keys = Object.keys(updates);
  const isNotificationOnlyUpdate =
    keys.length > 0 &&
    keys.every(
      (k) =>
        k === 'dismissedNotifications' ||
        k === 'dismissedNotificationHistory' ||
        k === 'readNotifications' ||
        k === 'notificationPreferences' ||
        k === 'lastSeen'
    );

  const enrichedUpdates: Partial<User> = { ...updates };
  if (enrichedUpdates.email && isRealPersonalEmail(enrichedUpdates.email)) {
    enrichedUpdates.realEmailAttached = true;
    if (!enrichedUpdates.recoveryEmail) {
      enrichedUpdates.recoveryEmail = enrichedUpdates.email.trim().toLowerCase();
    }
  }
  if (enrichedUpdates.recoveryEmail && isRealPersonalEmail(enrichedUpdates.recoveryEmail)) {
    enrichedUpdates.realEmailAttached = true;
  }

  // If primary email is changing away from an @inzan.com address, preserve old email in emailAliases
  if (!isNotificationOnlyUpdate && enrichedUpdates.email) {
    const prevSnap = await getDoc(doc(db, 'users', id)).catch(() => null);
    if (prevSnap && prevSnap.exists()) {
      const prevData = prevSnap.data() as User;
      const prevEmail = String(prevData.email || '').trim().toLowerCase();
      const nextEmail = String(enrichedUpdates.email || '').trim().toLowerCase();
      if (prevEmail && nextEmail && prevEmail !== nextEmail) {
        const mergedAliases = Array.from(
          new Set([
            ...(Array.isArray(prevData.emailAliases) ? prevData.emailAliases : []),
            ...(Array.isArray(enrichedUpdates.emailAliases) ? enrichedUpdates.emailAliases : []),
            prevEmail,
          ])
        ).filter((e) => e !== nextEmail);
        enrichedUpdates.emailAliases = mergedAliases;
      }
    }
  }

  const payloadToWrite: Record<string, any> = cleanData(enrichedUpdates);
  if ('secondaryPhone' in updates && !String(updates.secondaryPhone || '').trim()) {
    payloadToWrite.secondaryPhone = deleteField();
  }
  if ('recoveryEmail' in updates && !String(updates.recoveryEmail || '').trim()) {
    payloadToWrite.recoveryEmail = deleteField();
  }

  await updateDoc(doc(db, 'users', id), payloadToWrite);

  if (!isNotificationOnlyUpdate) {
    const shouldSyncCoachOrStaff = keys.some((k) =>
      [
        'role',
        'name',
        'email',
        'phone',
        'secondaryPhone',
        'status',
        'isFitnessManager',
        'coachId',
        'staffId',
        'emailAliases',
        'recoveryEmail',
        'branch',
        'department',
        'jobTitle',
      ].includes(k)
    );
    if (shouldSyncCoachOrStaff) {
      await syncStaffUserAndCoachRecord(id, enrichedUpdates);
    }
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

  const [attSnap, clsSnap, sessSnap, paySnap, auditSnap, taskSnap, clientAssignedSnap, clientCoachSnap] =
    await Promise.all([
      getDocs(collection(db, 'attendance')).catch(() => null),
      getDocs(collection(db, 'classSchedules')).catch(() => null),
      getDocs(collection(db, 'sessions')).catch(() => null),
      getDocs(collection(db, 'payments')).catch(() => null),
      getDocs(collection(db, 'auditLogs')).catch(() => null),
      getDocs(collection(db, 'tasks')).catch(() => null),
      getDocs(query(collection(db, 'clients'), where('assignedTo', '==', targetId))).catch(() => null),
      getDocs(
        query(collection(db, 'clients'), where('assignedCoachId', '==', targetCoachId || targetId))
      ).catch(() => null),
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
    attendance: attSnap
      ? attSnap.docs.filter((d) => {
          const x = d.data();
          return match(x.markedBy) || match(x.recordedBy) || match(x.staffId);
        }).length
      : 0,
    classSchedules: clsSnap ? clsSnap.docs.filter((d) => match(d.data().instructorId)).length : 0,
    sessions: sessSnap
      ? sessSnap.docs.filter((d) => {
          const x = d.data();
          return match(x.coachId) || match(x.trainerId) || match(x.createdBy);
        }).length
      : 0,
    payments: paySnap
      ? paySnap.docs.filter((d) => {
          const x = d.data();
          return match(x.recordedBy) || match(x.sales_rep_id) || match(x.createdBy);
        }).length
      : 0,
    notes: 0,
    auditLogs: auditSnap ? auditSnap.docs.filter((d) => match(d.data().userId)).length : 0,
    assignedClients,
    tasks: taskSnap
      ? taskSnap.docs.filter((d) => {
          const x = d.data();
          return match(x.assignedTo) || match(x.createdBy) || match(x.delegatedBy);
        }).length
      : 0,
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
  // Sync archive status (`active: false`) to any linked `coaches` documents
  const linkedCoaches = await getDocs(
    query(collection(db, 'coaches'), where('userId', '==', id))
  ).catch(() => null);
  if (linkedCoaches && !linkedCoaches.empty) {
    await Promise.all(
      linkedCoaches.docs.map((d) =>
        updateDoc(d.ref, { active: false, status: 'Inactive' }).catch(() => null)
      )
    );
  }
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
  // Sync restore (`active: true`) to any linked `coaches` documents
  const linkedCoaches = await getDocs(
    query(collection(db, 'coaches'), where('userId', '==', id))
  ).catch(() => null);
  if (linkedCoaches && !linkedCoaches.empty) {
    await Promise.all(
      linkedCoaches.docs.map((d) =>
        updateDoc(d.ref, { active: true, status: 'Active' }).catch(() => null)
      )
    );
  }
  await syncStaffUserAndCoachRecord(id, { status: 'working' });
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
  staffId?: string;
  secondaryPhone?: string;
  recoveryEmail?: string;
  emailAliases?: string[];
  realEmailAttached?: boolean;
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
  const cleanEmail = email.trim().toLowerCase();
  const q = query(collection(db, 'users'), where('email', '==', cleanEmail));
  const querySnapshot = await getDocs(q);

  if (!querySnapshot.empty) {
    throw new Error('A user with this email already exists or is already invited.');
  }

  const name = (displayName || '').trim() || cleanEmail.split('@')[0] || cleanEmail;
  const isCoachOrFm = isExplicitCoachOrFitnessManagerRole(role, options?.isFitnessManager);

  let assignedStaffId = options?.staffId;
  if (!isCoachOrFm && role !== 'client' && !assignedStaffId) {
    const allUsersSnap = await getDocs(collection(db, 'users')).catch(() => null);
    const allUsers = allUsersSnap
      ? allUsersSnap.docs.map((d) => ({ ...(d.data() as User), id: d.id }))
      : [];
    assignedStaffId = await allocateNextStaffIdFromDb(
      allUsers.map((u) => u.staffId),
      allUsers.map((u) => u.coachId)
    );
  }

  // Create a real Firebase Auth account with default password so the user can log in immediately.
  const uid = await createFirebaseUser(cleanEmail, '12345678');

  const cleanRecoveryEmail = options?.recoveryEmail?.trim().toLowerCase();
  const hasRealEmail =
    options?.realEmailAttached !== undefined
      ? options.realEmailAttached
      : isRealPersonalEmail(cleanEmail) || isRealPersonalEmail(cleanRecoveryEmail);

  const phones = mergeDistinctPhones(phone, options?.secondaryPhone);

  const newUser: User = {
    id: uid,
    name,
    email: cleanEmail,
    role,
    status: options?.status || 'working',
    ...(phones.phone ? { phone: phones.phone } : {}),
    ...(phones.secondaryPhone ? { secondaryPhone: phones.secondaryPhone } : {}),
    ...(cleanRecoveryEmail ? { recoveryEmail: cleanRecoveryEmail } : {}),
    ...(options?.emailAliases && options.emailAliases.length > 0
      ? { emailAliases: options.emailAliases }
      : {}),
    ...(hasRealEmail ? { realEmailAttached: true } : {}),
    ...(permissionTemplateId ? { permissionTemplateId } : {}),
    ...(options?.branch ? { branch: options.branch } : {}),
    ...(options?.salesTarget !== undefined ? { salesTarget: options.salesTarget } : {}),
    ...(options?.department ? { department: options.department } : {}),
    ...(options?.jobTitle ? { jobTitle: options.jobTitle } : {}),
    ...(options?.trainerType ? { trainerType: options.trainerType } : {}),
    ...(options?.customPermissions ? { customPermissions: options.customPermissions } : {}),
    ...(options?.can_delete_payments !== undefined ? { can_delete_payments: options.can_delete_payments } : {}),
    ...(options?.can_view_global_dashboard !== undefined
      ? { can_view_global_dashboard: options.can_view_global_dashboard }
      : {}),
    ...(options?.can_access_settings_and_history !== undefined
      ? { can_access_settings_and_history: options.can_access_settings_and_history }
      : {}),
    ...(options?.can_delete_records !== undefined ? { can_delete_records: options.can_delete_records } : {}),
    ...(options?.can_assign_leads !== undefined ? { can_assign_leads: options.can_assign_leads } : {}),
    ...(options?.can_transfer_leads !== undefined ? { can_transfer_leads: options.can_transfer_leads } : {}),
    ...(options?.can_blacklist_members !== undefined
      ? { can_blacklist_members: options.can_blacklist_members }
      : {}),
    ...(options?.excludeFromSalesLeaderboard !== undefined
      ? { excludeFromSalesLeaderboard: options.excludeFromSalesLeaderboard }
      : {}),
    ...(options?.managedBy ? { managedBy: options.managedBy } : {}),
    ...(options?.isFitnessManager !== undefined
      ? { isFitnessManager: options.isFitnessManager }
      : role === 'fitness_manager'
        ? { isFitnessManager: true }
        : {}),
    ...(options?.coachId ? { coachId: options.coachId } : {}),
    ...(assignedStaffId ? { staffId: assignedStaffId } : {}),
    uiModePolicy: options?.uiModePolicy || 'simple_only',
  };

  await setDoc(doc(db, 'users', uid), cleanData(newUser));

  if (isCoachOrFm) {
    await syncStaffUserAndCoachRecord(uid, newUser);
  }

  await addAuditLog(
    'CREATE',
    'CLIENT',
    uid as any,
    `Invited user: ${cleanEmail} as ${role}${phones.phone ? ` (${phones.phone})` : ''}${assignedStaffId ? ` [${assignedStaffId}]` : ''}${permissionTemplateId ? ` with template ${permissionTemplateId}` : ''}`
  );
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
    throw new Error('No authorization token found. You must be signed in.');
  }

  const response = await fetch('/api/tenant/activate-user', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ pendingDocId, email, role, name }),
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
