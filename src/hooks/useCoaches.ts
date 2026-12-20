import { useState, useEffect } from 'react';
import { collection, onSnapshot, addDoc, updateDoc, deleteDoc, doc, setDoc, query, where, getDocs, runTransaction } from 'firebase/firestore';
import { db, createFirebaseUser, getTenantId, auth } from '../firebase';
import { Coach, User } from '../types';
import { handleFirestoreError, OperationType } from '../utils/errorHandler';
import { cleanData } from '../utils';
import { addAuditLog } from '../services/auditService';
import { useAuth } from '../contexts/AuthContext';
import { isActualCoachRecord, normalizeCoachRecord } from '../utils/coachFilters';
import { findMatchingExistingCoachUser } from '../utils/coachDirectory';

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
    try {
      const nextId = await runTransaction(db, async (transaction) => {
        const counterDoc = await transaction.get(counterRef);
        let currentId = 0;
        if (counterDoc.exists()) {
          currentId = counterDoc.data().lastId || 0;
        }
        transaction.set(counterRef, { lastId: currentId + 1 }, { merge: true });
        return currentId + 1;
      });
      return `COACH-${String(nextId).padStart(3, '0')}`;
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
    try {
      const usersSnap = await getDocs(collection(db, 'users'));
      const existingUsers = usersSnap.docs.map(d => ({ ...d.data(), id: d.id } as User));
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

    const coachNum = params.coachId.split('-')[1] || '001';
    const firstName = (params.coachName || '').split(' ')[0]?.replace(/[^a-zA-Z0-9]/g, '') || 'coach';
    const tenantPrefix = getTenantId() || 'mitrixogymcrm';
    const cleanExplicitEmail = String(params.email || '').trim();
    const email =
      cleanExplicitEmail ||
      `${tenantPrefix}-coach-${firstName.toLowerCase()}-${coachNum}@mitrixogymcrm-coach.local`;
    const uid = await createFirebaseUser(email, '12345678');

    const newUser: User = {
      id: uid,
      name: params.coachName,
      email,
      role: params.isFitnessManager ? 'fitness_manager' : 'coach',
      coachId: params.coachId,
      mustChangePassword: true,
      phone: params.phone || '',
      isFitnessManager: params.isFitnessManager,
      jobTitle: params.isFitnessManager ? 'Fitness Manager' : 'Coach',
      department: 'Fitness',
    };

    await setDoc(doc(db, 'users', uid), newUser);
    return { uid, email, coachId: params.coachId };
  };

  const addCoach = async (coach: Omit<Coach, 'id'>) => {
    try {
      const docId = doc(collection(db, 'coaches')).id;
      const finalCoach: any = { ...coach };

      await setDoc(doc(db, 'coaches', docId), cleanData(finalCoach));

      if (coach.active) {
        try {
          const coachId = coach.coachId || await generateCoachId();
          const portal = await resolveOrCreateCoachPortalUser({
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
      const portal = await resolveOrCreateCoachPortalUser({
        coachName: coach.name,
        coachId,
        phone: coach.phone,
        email: coach.email,
        isFitnessManager,
      });

      const linkedUser: User = {
        id: portal.uid,
        name: coach.name,
        email: portal.email,
        role: isFitnessManager ? 'fitness_manager' : 'coach',
        coachId: portal.coachId,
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
