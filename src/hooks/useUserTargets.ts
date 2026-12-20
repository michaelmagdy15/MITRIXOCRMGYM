import { useState, useEffect, useCallback } from 'react';
import { UserSalesTarget, User } from '../types';
import { db, auth } from '../firebase';
import { collection, onSnapshot, getDocs, doc, setDoc, query, where } from 'firebase/firestore';
import { addAuditLog } from '../services/auditService';
import { cleanData } from '../utils';
import { isD1AdapterActive } from '../lib/d1FirestoreAdapter';

export const useUserTargets = (currentUser: User | null, enabled: boolean = true) => {
  const [userTargets, setUserTargets] = useState<UserSalesTarget[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!enabled || !currentUser || currentUser.role === 'client' || currentUser.role === 'coach') {
      setLoading(false);
      return;
    }
    const isManager =
      ['super_admin', 'crm_admin', 'sales_manager', 'manager', 'admin'].includes(currentUser.role || '') ||
      currentUser.can_view_global_dashboard === true ||
      Boolean(currentUser.customPermissions?.['dashboard.view_global']);
    const targetsQuery = isManager
      ? collection(db, 'userTargets')
      : query(collection(db, 'userTargets'), where('userId', '==', currentUser.id));

    if (isD1AdapterActive()) {
      let cancelled = false;
      const timer = setTimeout(() => {
        getDocs(targetsQuery)
          .then((snapshot) => {
            if (!cancelled) {
              setUserTargets(snapshot.docs.map(d => ({ ...d.data(), id: d.id } as UserSalesTarget)));
              setLoading(false);
            }
          })
          .catch((error) => {
            console.error('[Targets] Failed to fetch targets:', error);
            if (!cancelled) setLoading(false);
          });
      }, 2000);
      return () => {
        cancelled = true;
        clearTimeout(timer);
      };
    }

    const unsub = onSnapshot(targetsQuery, (snapshot) => {
      setUserTargets(snapshot.docs.map(d => ({ ...d.data(), id: d.id } as UserSalesTarget)));
      setLoading(false);
    }, (error) => {
      console.error('[Targets] Failed to fetch targets:', error);
      setLoading(false);
    });
    return () => unsub();
  }, [enabled, currentUser?.id, currentUser?.role, currentUser?.can_view_global_dashboard]);

  const updateUserTarget = async (userId: string, month: string, targetAmount: number, ptTarget?: number, classesTarget?: number, membershipsTarget?: number) => {
    if (!currentUser) return;
    try {
      const targetId = `${userId}_${month}`;
      const targetData: UserSalesTarget = {
        id: targetId,
        userId,
        sales_rep_id: userId,
        month,
        month_year: month,
        targetAmount,
        ...(ptTarget !== undefined && { ptTarget }),
        ...(classesTarget !== undefined && { classesTarget }),
        ...(membershipsTarget !== undefined && { membershipsTarget }),
        setBy: currentUser.id,
        createdAt: new Date().toISOString()
      };
      await setDoc(doc(db, 'userTargets', targetId), cleanData(targetData));
      setUserTargets((prev) => {
        const next = prev.filter((t) => t.id !== targetId);
        return [targetData, ...next];
      });
      await addAuditLog('UPDATE', 'TARGET', targetId, `Updated target for user ${userId} for ${month}: ${targetAmount} LE`, currentUser?.name);
    } catch (error) {
      console.error('Failed to update target', error);
      throw error;
    }
  };

  return { userTargets, loading, updateUserTarget };
};
