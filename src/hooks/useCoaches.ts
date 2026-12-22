import { useState, useEffect } from 'react';
import {
  collection,
  onSnapshot,
  updateDoc,
  deleteDoc,
  doc,
  setDoc,
  getDocs,
  runTransaction,
  deleteField,
} from 'firebase/firestore';
import { db, createFirebaseUser, getTenantId } from '../firebase';
import { Coach, User } from '../types';
import { handleFirestoreError, OperationType } from '../utils/errorHandler';
import { cleanData } from '../utils';
import { addAuditLog } from '../services/auditService';
import { useAuth } from '../contexts/AuthContext';
import { isActualCoachRecord, normalizeCoachRecord } from '../utils/coachFilters';
import {
  findMatchingExistingCoachUser,
  isSyntheticCoachPlaceholderEmail,
  mergeDistinctPhones,
} from '../utils/coachDirectory';
import { buildCanonicalCoachEmail, computeNextCoachId } from '../utils/coachProvisioning';

export const useCoaches = () => {
  const { currentUser, effectiveRole } = useAuth();
  const [coaches, setCoaches] = useState<Coach[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!currentUser) {
      setLoading(false);
      return;
    }
    const unsub = onSnapshot(
      collection(db, 'coaches'),
      (snapshot) => {
        setCoaches(
          snapshot.docs
            .map((d) => ({ ...d.data(), id: d.id } as Coach))
            .filter((c) => isActualCoachRecord(c))
            .map((c) => normalizeCoachRecord(c))
        );
        setLoading(false);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'coaches');
        setLoading(false);
      }
    );
    return () => unsub();
  }, [currentUser?.id, currentUser?.role, effectiveRole]);

  const generateCoachId = async (): Promise<string> => {
    const counterRef = doc(db, 'counters', 'coaches');
    const existingIds = coaches.map((c) => c.coachId);
    try {
      const nextCoachId = await runTransaction(db, async (transaction) => {
        const counterDoc = await transaction.get(counterRef);
        let currentId = 0;
        if (counterDoc.exists()) {
          currentId = counterDoc.data().lastId || 0;
        }
        const computed = computeNextCoachId(existingIds, currentId);
        const parsedNum = parseInt(computed.split('-')[1] || '1', 10) || currentId + 1;
        transaction.set(counterRef, { lastId: parsedNum }, { merge: true });
        return computed;
      });
      return nextCoachId;
    } catch (error) {
      console.error('Error generating coach ID:', error);
      throw new Error('Failed to generate coach ID. Please try again.');
    }
  };

  const resolveOrCreateCoachPortalUser = async (params: {
    coachName: string;
    coachId: string;
    coachDocId?: string;
    phone?: string;
    secondaryPhone?: string;
    email?: string;
    isFitnessManager: boolean;
  }): Promise<{
    uid: string;
    email: string;
    coachId: string;
    phone?: string;
    secondaryPhone?: string;
  }> => {
    let existingUsers: User[] = [];
    try {
      const usersSnap = await getDocs(collection(db, 'users'));
      existingUsers = usersSnap.docs.map((d) => ({ ...d.data(), id: d.id } as User));
      const matchedExisting = findMatchingExistingCoachUser(
        existingUsers,
        params.coachName,
        params.email,
        params.phone,
        params.secondaryPhone
      );
      if (matchedExisting) {
        const mergedPhones = mergeDistinctPhones(
          matchedExisting.phone,
          matchedExisting.secondaryPhone,
          params.phone,
          params.secondaryPhone
        );
        const validExistingCoachId =
          matchedExisting.coachId && /^COACH-\d+$/i.test(matchedExisting.coachId)
            ? matchedExisting.coachId.toUpperCase()
            : undefined;
        const resolvedExistingCoachId = validExistingCoachId || params.coachId;
        const nextIsFm = Boolean(params.isFitnessManager || matchedExisting.isFitnessManager || matchedExisting.role === 'fitness_manager');
        const userPatch: Partial<User> = {
          coachId: resolvedExistingCoachId,
          ...(params.coachDocId ? { coachDocId: params.coachDocId } : {}),
          ...(mergedPhones.phone ? { phone: mergedPhones.phone } : {}),
          ...(mergedPhones.secondaryPhone ? { secondaryPhone: mergedPhones.secondaryPhone } : {}),
          isFitnessManager: nextIsFm,
          role: nextIsFm
            ? 'fitness_manager'
            : matchedExisting.role === 'rep'
              ? 'coach'
              : matchedExisting.role || 'coach',
          department: matchedExisting.department || 'Fitness',
          status: 'working',
        };
        await updateDoc(doc(db, 'users', matchedExisting.id), cleanData(userPatch)).catch((err) =>
          console.warn('[useCoaches] Failed syncing matched user record:', err)
        );
        return {
          uid: matchedExisting.id,
          email: matchedExisting.email || params.email || '',
          coachId: resolvedExistingCoachId,
          phone: mergedPhones.phone,
          secondaryPhone: mergedPhones.secondaryPhone,
        };
      }
    } catch (lookupErr) {
      console.warn('[useCoaches] Existing user lookup before portal creation failed:', lookupErr);
    }

    const existingEmails = existingUsers.map((u) => u.email);
    const existingCoachIds = [...coaches.map((c) => c.coachId), ...existingUsers.map((u) => u.coachId)];
    const candidateClean = String(params.coachId || '').trim().toUpperCase();
    const collidesWithExisting =
      !candidateClean ||
      existingUsers.some((u) => String(u.coachId || '').trim().toUpperCase() === candidateClean);
    const resolvedCoachId = collidesWithExisting
      ? computeNextCoachId(existingCoachIds)
      : params.coachId;

    const tenantPrefix = getTenantId() || 'mitrixogymcrm';
    const isInzan = tenantPrefix.toLowerCase() === 'inzanathletics';
    const rawExplicitEmail = String(params.email || '').trim();
    const cleanExplicitEmail =
      rawExplicitEmail && !(isInzan && isSyntheticCoachPlaceholderEmail(rawExplicitEmail))
        ? rawExplicitEmail
        : '';
    const email =
      cleanExplicitEmail ||
      buildCanonicalCoachEmail(params.coachName, resolvedCoachId, tenantPrefix, existingEmails);
    const uid = await createFirebaseUser(email, '12345678');

    const phones = mergeDistinctPhones(params.phone, params.secondaryPhone);
    const newUser: User = {
      id: uid,
      name: params.coachName,
      email,
      role: params.isFitnessManager ? 'fitness_manager' : 'coach',
      coachId: resolvedCoachId,
      ...(params.coachDocId ? { coachDocId: params.coachDocId } : {}),
      status: 'working',
      mustChangePassword: true,
      phone: phones.phone || '',
      ...(phones.secondaryPhone ? { secondaryPhone: phones.secondaryPhone } : {}),
      isFitnessManager: params.isFitnessManager,
      jobTitle: params.isFitnessManager ? 'Fitness Manager' : 'Coach',
      department: 'Fitness',
    };

    await setDoc(doc(db, 'users', uid), cleanData(newUser));
    return {
      uid,
      email,
      coachId: resolvedCoachId,
      phone: phones.phone,
      secondaryPhone: phones.secondaryPhone,
    };
  };

  const addCoach = async (
    coach: Omit<Coach, 'id'>
  ): Promise<{ id: string; userId?: string; coachId?: string; email?: string } | void> => {
    try {
      const docId = doc(collection(db, 'coaches')).id;
      const phones = mergeDistinctPhones(coach.phone, coach.secondaryPhone);
      const finalCoach: any = {
        ...coach,
        ...(phones.phone ? { phone: phones.phone } : {}),
        ...(phones.secondaryPhone ? { secondaryPhone: phones.secondaryPhone } : {}),
      };

      await setDoc(doc(db, 'coaches', docId), cleanData(finalCoach));

      let portal:
        | { uid: string; email: string; coachId: string; phone?: string; secondaryPhone?: string }
        | undefined;
      if (coach.active) {
        try {
          const coachId = coach.coachId || (await generateCoachId());
          portal = await resolveOrCreateCoachPortalUser({
            coachName: coach.name,
            coachId,
            coachDocId: docId,
            phone: phones.phone,
            secondaryPhone: phones.secondaryPhone,
            email: coach.email,
            isFitnessManager: Boolean(coach.isFitnessManager),
          });
          await updateDoc(
            doc(db, 'coaches', docId),
            cleanData({
              userId: portal.uid,
              coachId: portal.coachId,
              email: portal.email,
              ...(portal.phone ? { phone: portal.phone } : {}),
              ...(portal.secondaryPhone ? { secondaryPhone: portal.secondaryPhone } : {}),
            })
          );
        } catch (authErr) {
          console.error('Auto coach portal account creation failed:', authErr);
        }
      }

      await addAuditLog('CREATE', 'COACH', docId, `Created coach: ${coach.name}`);
      return {
        id: docId,
        ...(portal ? { userId: portal.uid, coachId: portal.coachId, email: portal.email } : {}),
      };
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, 'coaches', true);
    }
  };

  const updateCoach = async (id: string, updates: Partial<Coach>) => {
    try {
      const existing = coaches.find((c) => c.id === id);
      const updateData: Record<string, any> = cleanData({ ...updates });
      if ('secondaryPhone' in updates && !String(updates.secondaryPhone || '').trim()) {
        updateData.secondaryPhone = deleteField();
      }

      const targetUserId = updates.userId || existing?.userId;
      const isNowActive =
        updates.active === true || (existing?.active === true && updates.active === undefined);
      const hasNoUser = !targetUserId;

      // Sync phone, secondaryPhone, email, name, active, or isFitnessManager bidirectionally to linked user
      if (
        targetUserId &&
        (updates.phone !== undefined ||
          updates.secondaryPhone !== undefined ||
          updates.email !== undefined ||
          updates.name !== undefined ||
          updates.active !== undefined ||
          updates.isFitnessManager !== undefined)
      ) {
        try {
          const userUpdates: Record<string, any> = {};
          if (updates.phone !== undefined) userUpdates.phone = updates.phone;
          if (updates.secondaryPhone !== undefined) {
            userUpdates.secondaryPhone = String(updates.secondaryPhone || '').trim()
              ? String(updates.secondaryPhone).trim()
              : deleteField();
          }
          if (updates.email !== undefined && !isSyntheticCoachPlaceholderEmail(updates.email)) {
            userUpdates.email = updates.email.trim();
          }
          if (updates.name !== undefined) userUpdates.name = updates.name;
          if (updates.active !== undefined) {
            userUpdates.status = updates.active ? 'working' : 'nonworking';
          }
          if (updates.isFitnessManager !== undefined) {
            userUpdates.isFitnessManager = updates.isFitnessManager;
            if (updates.isFitnessManager) {
              userUpdates.role = 'fitness_manager';
              userUpdates.jobTitle = 'Fitness Manager';
              userUpdates.department = 'Fitness';
            } else {
              userUpdates.role = 'coach';
              userUpdates.jobTitle = 'Coach';
            }
          }
          await updateDoc(doc(db, 'users', targetUserId), userUpdates);
        } catch (syncErr) {
          console.error('Failed to sync coach info to user account:', syncErr);
        }
      }

      if (existing) {
        await updateDoc(doc(db, 'coaches', id), updateData);
      } else {
        // Virtual coach surfaced from Staff Accounts — materialize real coaches doc on first edit
        await setDoc(
          doc(db, 'coaches', id),
          cleanData({
            id,
            active: updates.active ?? true,
            status: updates.active === false ? 'Inactive' : 'Active',
            department: 'Fitness',
            ...updates,
          }),
          { merge: true }
        );
      }

      if (isNowActive && hasNoUser) {
        try {
          const coachId = existing?.coachId || updates.coachId || (await generateCoachId());
          const coachName = updates.name || existing?.name || '';
          const portal = await resolveOrCreateCoachPortalUser({
            coachName,
            coachId,
            coachDocId: id,
            phone: updates.phone ?? existing?.phone,
            secondaryPhone: updates.secondaryPhone ?? existing?.secondaryPhone,
            email: updates.email ?? existing?.email,
            isFitnessManager:
              updates.isFitnessManager !== undefined
                ? updates.isFitnessManager
                : Boolean(existing?.isFitnessManager),
          });
          await updateDoc(
            doc(db, 'coaches', id),
            cleanData({
              userId: portal.uid,
              coachId: portal.coachId,
              email: portal.email,
              ...(portal.phone ? { phone: portal.phone } : {}),
              ...(portal.secondaryPhone ? { secondaryPhone: portal.secondaryPhone } : {}),
            })
          );
        } catch (authErr) {
          console.error('Auto coach portal account creation on update failed:', authErr);
        }
      }

      const coachName = existing?.name || updates.name || id;
      await addAuditLog('UPDATE', 'COACH', id, `Updated coach: ${coachName}`);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `coaches/${id}`, true);
    }
  };

  const createPortalAccountForCoach = async (
    coach: Coach
  ): Promise<{ success: boolean; user?: User; error?: string }> => {
    try {
      if (coach.userId) {
        return { success: false, error: 'Coach already has a portal account linked.' };
      }

      const coachId = coach.coachId || (await generateCoachId());
      const isFitnessManager = Boolean(coach.isFitnessManager);
      const isInzan = (getTenantId() || '').toLowerCase() === 'inzanathletics';
      const usableEmail =
        coach.email && !(isInzan && isSyntheticCoachPlaceholderEmail(coach.email))
          ? coach.email
          : undefined;
      const portal = await resolveOrCreateCoachPortalUser({
        coachName: coach.name,
        coachId,
        coachDocId: coach.id,
        phone: coach.phone,
        secondaryPhone: coach.secondaryPhone,
        email: usableEmail,
        isFitnessManager,
      });

      const linkedUser: User = {
        id: portal.uid,
        name: coach.name,
        email: portal.email,
        role: isFitnessManager ? 'fitness_manager' : 'coach',
        coachId: portal.coachId,
        coachDocId: coach.id,
        status: 'working',
        mustChangePassword: true,
        phone: portal.phone || coach.phone || '',
        ...(portal.secondaryPhone ? { secondaryPhone: portal.secondaryPhone } : {}),
        isFitnessManager,
        jobTitle: isFitnessManager ? 'Fitness Manager' : 'Coach',
        department: 'Fitness',
      };

      await updateDoc(
        doc(db, 'coaches', coach.id),
        cleanData({
          userId: portal.uid,
          coachId: portal.coachId,
          email: portal.email,
          ...(portal.phone ? { phone: portal.phone } : {}),
          ...(portal.secondaryPhone ? { secondaryPhone: portal.secondaryPhone } : {}),
        })
      );
      await addAuditLog(
        'CREATE',
        'COACH',
        portal.uid,
        `Linked coach portal account for ${coach.name} (${portal.coachId})`
      );

      return { success: true, user: linkedUser };
    } catch (err: any) {
      console.error('Error creating portal account for coach:', err);
      return { success: false, error: err?.message || String(err) };
    }
  };

  const deleteCoach = async (id: string) => {
    try {
      const coachName = coaches.find((c) => c.id === id)?.name || id;
      await deleteDoc(doc(db, 'coaches', id));
      await addAuditLog('DELETE', 'COACH', id, `Deleted coach: ${coachName}`);
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `coaches/${id}`, true);
    }
  };

  return { coaches, loading, addCoach, updateCoach, deleteCoach, createPortalAccountForCoach };
};
