import { useState, useEffect } from 'react';
import { collection, onSnapshot, addDoc, updateDoc, deleteDoc, doc, setDoc, query, where, getDocs, runTransaction } from 'firebase/firestore';
import { db, createFirebaseUser, getTenantId, auth } from '../firebase';
import { Coach, User } from '../types';
import { handleFirestoreError, OperationType } from '../utils/errorHandler';
import { cleanData } from '../utils';
import { addAuditLog } from '../services/auditService';
import { useAuth } from '../contexts/AuthContext';
import { isActualCoachRecord, normalizeCoachRecord } from '../utils/coachFilters';
import { findMatchingExistingCoachUser, isSyntheticCoachPlaceholderEmail } from '../utils/coachDirectory';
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
    const unsub = onSnapshot(collection(db, 'coaches'), (snapshot) => {
      setCoaches(
        snapshot.docs
          .map(doc => ({ ...doc.data(), id: doc.id } as Coach))
          .filter(c => isActualCoachRecord(c))
          .map(c => normalizeCoachRecord(c))
      );
      setLoading(false);
    }, (error) => {
      handleFirestoreError(error, OperationType.LIST, 'coaches');
      setLoading(false);
    });
    return () => unsub();
  }, [currentUser?.id, currentUser?.role, effectiveRole]);

  const generateCoachId = async (): Promise<string> => {
    const counterRef = doc(db, 'counters', 'coaches');
    const existingIds = coaches.map(c => c.coachId);
    try {
      const nextCoachId = await runTransaction(db, async (transaction) => {
        const counterDoc = await transaction.get(counterRef);
        let currentId = 0;
        if (counterDoc.exists()) {
          currentId = counterDoc.data().lastId || 0;
        }
        const computed = computeNextCoachId(existingIds, currentId);
        const parsedNum = parseInt(computed.split('-')[1] || '1', 10) || (currentId + 1);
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
    phone?: string;
    email?: string;
    isFitnessManager: boolean;
  }): Promise<{ uid: string; email: string; coachId: string }> => {
    let existingUsers: User[] = [];
    try {
      const usersSnap = await getDocs(collection(db, 'users'));
      existingUsers = usersSnap.docs.map(d => ({ ...d.data(), id: d.id } as User));
      const matchedExisting = findMatchingExistingCoachUser(existingUsers, params.coachName, params.email);
      if (matchedExisting) {
        return {
          uid: matchedExisting.id,
          email: matchedExisting.email || params.email || '',
          coachId: matchedExisting.coachId || params.coachId,
        };
      }
    } catch (lookupErr) {
      console.warn('[useCoaches] Existing user lookup before portal creation failed:', lookupErr);
    }

    const existingEmails = existingUsers.map(u => u.email);
    const existingCoachIds = [...coaches.map(c => c.coachId), ...existingUsers.map(u => u.coachId)];
    const candidateClean = String(params.coachId || '').trim().toUpperCase();
    const collidesWithExisting =
      !candidateClean ||
      existingUsers.some(u => String(u.coachId || '').trim().toUpperCase() === candidateClean);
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

    const newUser: User = {
      id: uid,
      name: params.coachName,
      email,
      role: params.isFitnessManager ? 'fitness_manager' : 'coach',
      coachId: resolvedCoachId,
      status: 'working',
      mustChangePassword: true,
      phone: params.phone || '',
      isFitnessManager: params.isFitnessManager,
      jobTitle: params.isFitnessManager ? 'Fitness Manager' : 'Coach',
      department: 'Fitness',
    };

    await setDoc(doc(db, 'users', uid), newUser);
    return { uid, email, coachId: resolvedCoachId };
  };

  const addCoach = async (coach: Omit<Coach, 'id'>): Promise<{ id: string; userId?: string; coachId?: string; email?: string } | void> => {
    try {
      const docId = doc(collection(db, 'coaches')).id;
      const finalCoach: any = { ...coach };

      await setDoc(doc(db, 'coaches', docId), cleanData(finalCoach));

      let portal: { uid: string; email: string; coachId: string } | undefined;
      if (coach.active) {
        try {
          const coachId = coach.coachId || await generateCoachId();
          portal = await resolveOrCreateCoachPortalUser({
            coachName: coach.name,
            coachId,
            phone: coach.phone,
            email: coach.email,
            isFitnessManager: Boolean(coach.isFitnessManager),
          });
          await updateDoc(doc(db, 'coaches', docId), { userId: portal.uid, coachId: portal.coachId, email: portal.email });
        } catch (authErr) {
          console.error("Auto coach portal account creation failed:", authErr);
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
      const existing = coaches.find(c => c.id === id);
      const updateData = { ...updates };
      const isNowActive = updates.active === true || (existing?.active === true && updates.active === undefined);
      const hasNoUser = !existing?.userId && !updates.userId;

      // Sync phone, name, or active status changes to linked user if user already exists
      if (existing?.userId && (updates.phone !== undefined || updates.name !== undefined || updates.active !== undefined || updates.isFitnessManager !== undefined)) {
        try {
          const userUpdates: Partial<User> = {};
          if (updates.phone !== undefined) userUpdates.phone = updates.phone;
          if (updates.name !== undefined) userUpdates.name = updates.name;
          if (updates.active !== undefined) userUpdates.status = updates.active ? 'working' : 'nonworking';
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
          await updateDoc(doc(db, 'users', existing.userId), cleanData(userUpdates));
        } catch (syncErr) {
          console.error("Failed to sync coach info to user account:", syncErr);
        }
      }

      await updateDoc(doc(db, 'coaches', id), cleanData(updateData));

      if (isNowActive && hasNoUser) {
        try {
          const coachId = existing?.coachId || await generateCoachId();
          const coachName = updates.name || existing?.name || '';
          const portal = await resolveOrCreateCoachPortalUser({
            coachName,
            coachId,
            phone: updates.phone || existing?.phone,
            email: updates.email || existing?.email,
            isFitnessManager: updates.isFitnessManager !== undefined ? updates.isFitnessManager : Boolean(existing?.isFitnessManager),
          });
          await updateDoc(doc(db, 'coaches', id), { userId: portal.uid, coachId: portal.coachId, email: portal.email });
        } catch (authErr) {
          console.error("Auto coach portal account creation on update failed:", authErr);
        }
      }

      const coachName = coaches.find(c => c.id === id)?.name || id;
      await addAuditLog('UPDATE', 'COACH', id, `Updated coach: ${coachName}`);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `coaches/${id}`, true);
    }
  };

  const createPortalAccountForCoach = async (coach: Coach): Promise<{ success: boolean; user?: User; error?: string }> => {
    try {
      if (coach.userId) {
        return { success: false, error: 'Coach already has a portal account linked.' };
      }

      const coachId = coach.coachId || await generateCoachId();
      const isFitnessManager = Boolean(coach.isFitnessManager);
      const isInzan = (getTenantId() || '').toLowerCase() === 'inzanathletics';
      const usableEmail =
        coach.email && !(isInzan && isSyntheticCoachPlaceholderEmail(coach.email))
          ? coach.email
          : undefined;
      const portal = await resolveOrCreateCoachPortalUser({
        coachName: coach.name,
        coachId,
        phone: coach.phone,
        email: usableEmail,
        isFitnessManager,
      });

      const linkedUser: User = {
        id: portal.uid,
        name: coach.name,
        email: portal.email,
        role: isFitnessManager ? 'fitness_manager' : 'coach',
        coachId: portal.coachId,
        status: 'working',
        mustChangePassword: true,
        phone: coach.phone || '',
        isFitnessManager,
        jobTitle: isFitnessManager ? 'Fitness Manager' : 'Coach',
        department: 'Fitness',
      };

      await updateDoc(doc(db, 'coaches', coach.id), { userId: portal.uid, coachId: portal.coachId, email: portal.email });
      await addAuditLog('CREATE', 'COACH', portal.uid, `Linked coach portal account for ${coach.name} (${portal.coachId})`);

      return { success: true, user: linkedUser };
    } catch (err: any) {
      console.error("Error creating portal account for coach:", err);
      return { success: false, error: err?.message || String(err) };
    }
  };

  const deleteCoach = async (id: string) => {
    try {
      const coachName = coaches.find(c => c.id === id)?.name || id;
      await deleteDoc(doc(db, 'coaches', id));
      await addAuditLog('DELETE', 'COACH', id, `Deleted coach: ${coachName}`);
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `coaches/${id}`, true);
    }
  };

  return { coaches, loading, addCoach, updateCoach, deleteCoach, createPortalAccountForCoach };
};
