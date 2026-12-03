import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { collection, doc, updateDoc, onSnapshot, setDoc, query, where, getDocs, getDoc } from 'firebase/firestore';
import { db, getTenantId } from '../firebase';
import { Payment, Client, User } from '../types';
import { handleFirestoreError, OperationType } from '../utils/errorHandler';
import { cleanData } from '../utils';
import { addAuditLog } from '../services/auditService';
import { useAuth } from '../contexts/AuthContext';
import { resolvePaymentCategory } from '../utils/paymentCategories';
import { isPaymentEditableByStaff } from '../utils/permissions';
import { isTenantInzan } from '../utils/inzanOrg';
import { buildSyncedPaymentAmountUpdates } from '../utils/pricing';
import { removeDeletedPaymentPackageAndSyncClient } from '../utils/inzanNote2Helpers';

interface UsePaymentsOptions {
  currentUser: User | null;
  clients: Client[];
  canDeletePayments: boolean;
}

export const usePayments = ({ currentUser, clients, canDeletePayments }: UsePaymentsOptions) => {
  const [recentPayments, setRecentPayments] = useState<Payment[]>([]);
  const [historicalPayments, setHistoricalPayments] = useState<Payment[]>([]);
  const [loading, setLoading] = useState(true);
  const [historicalPaymentsLoaded, setHistoricalPaymentsLoaded] = useState(false);
  const [loadingHistoricalPayments, setLoadingHistoricalPayments] = useState(false);
  const historicalLoadPromiseRef = useRef<Promise<void> | null>(null);
  const { effectiveRole } = useAuth();
  const currentUserRef = useRef(currentUser);
  const clientsRef = useRef(clients);
  const canDeletePaymentsRef = useRef(canDeletePayments);
  currentUserRef.current = currentUser;
  clientsRef.current = clients;
  canDeletePaymentsRef.current = canDeletePayments;

  const recentWindowStartIso = useMemo(() => {
    const days = isTenantInzan() ? 30 : 90;
    return new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  }, []);

  useEffect(() => {
    if (!currentUser || effectiveRole === 'coach' || effectiveRole === 'client') {
      setRecentPayments([]);
      setHistoricalPayments([]);
      setHistoricalPaymentsLoaded(false);
      setLoading(false);
      return;
    }

    // Scope real-time listener (30d for Inzan Spark quota safety, 90d otherwise);
    // older payments are loaded only when requested via fetchHistoricalPayments().
    const recentPaymentsQuery = query(
      collection(db, 'payments'),
      where('date', '>=', recentWindowStartIso)
    );

    const unsub = onSnapshot(recentPaymentsQuery, (snapshot) => {
      // Filter out soft-deleted payments (where deleted_at is not null), unless status is refunded
      setRecentPayments(snapshot.docs
        .map(d => ({ ...d.data(), id: d.id } as Payment))
        .filter(p => !p.deleted_at || p.status === 'refunded')
      );
      setLoading(false);
    }, (error) => {
      handleFirestoreError(error, OperationType.LIST, 'payments');
      setLoading(false);
    });
    return () => unsub();
  }, [currentUser?.id, currentUser?.role, effectiveRole, recentWindowStartIso]);

  const fetchHistoricalPayments = useCallback(async () => {
    if (!currentUser || effectiveRole === 'coach' || effectiveRole === 'client') return;
    if (historicalPaymentsLoaded) return;
    if (historicalLoadPromiseRef.current) return historicalLoadPromiseRef.current;

    setLoadingHistoricalPayments(true);
    const loadPromise = (async () => {
      try {
        const olderQuery = query(
          collection(db, 'payments'),
          where('date', '<', recentWindowStartIso)
        );
        const snap = await getDocs(olderQuery);
        let docsList = snap.docs
          .map(d => ({ ...d.data(), id: d.id } as Payment))
          .filter(p => !p.deleted_at || p.status === 'refunded');

        // Fallback check only for small/non-Inzan tenants missing indexed `date` field
        if (!isTenantInzan() && docsList.length === 0 && recentPayments.length === 0) {
          const allSnap = await getDocs(collection(db, 'payments'));
          docsList = allSnap.docs
            .map(d => ({ ...d.data(), id: d.id } as Payment))
            .filter(p => !p.deleted_at || p.status === 'refunded');
        }

        setHistoricalPayments(docsList);
        setHistoricalPaymentsLoaded(true);
      } catch (error) {
        console.error('[usePayments] Failed to fetch historical payments:', error);
      } finally {
        setLoadingHistoricalPayments(false);
        historicalLoadPromiseRef.current = null;
      }
    })();

    historicalLoadPromiseRef.current = loadPromise;
    return loadPromise;
  }, [currentUser, effectiveRole, historicalPaymentsLoaded, recentWindowStartIso, recentPayments.length]);

  const payments = useMemo(() => {
    if (historicalPayments.length === 0) return recentPayments;
    const byId = new Map<string, Payment>();
    for (const p of historicalPayments) {
      if (p?.id) byId.set(p.id, p);
    }
    for (const p of recentPayments) {
      if (p?.id) byId.set(p.id, p);
    }
    return Array.from(byId.values());
  }, [recentPayments, historicalPayments]);



  const paymentsRef = useRef(payments);
  paymentsRef.current = payments;

  const addPayment = useCallback(async (payment: Omit<Payment, 'id' | 'client_name' | 'amount_paid' | 'created_at' | 'package_category_type' | 'deleted_at'>) => {
    const user = currentUserRef.current;
    if (!user) return;
    try {
      const client = clientsRef.current.find(c => c.id === payment.clientId);
      const clientName = client?.name || payment.clientId;

      const paymentData = {
        ...payment,
        client_name: clientName,
        amount_paid: payment.amount,
        sales_rep_id: payment.sales_rep_id || '',
        created_at: new Date().toISOString(),
        package_category_type: resolvePaymentCategory(payment.packageType),
        deleted_at: null
      };

      const docRef = doc(collection(db, 'payments'));
      const docId = docRef.id;

      await setDoc(docRef, cleanData(paymentData), { merge: true });
      await addAuditLog('CREATE', 'PAYMENT', docId, `Recorded payment of ${payment.amount} LE for ${clientName}`, user?.name);
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, 'payments');
    }
  }, []);

  const deletePayment = useCallback(async (id: string) => {
    if (!canDeletePaymentsRef.current) {
      throw new Error('Unauthorized: You do not have permission to delete payments.');
    }
    try {
      let payment: any = paymentsRef.current.find(p => p.id === id);
      if (!payment) {
        const paySnap = await getDoc(doc(db, 'payments', id)).catch(() => null);
        if (paySnap?.exists?.()) {
          payment = { ...paySnap.data(), id: paySnap.id };
        }
      }
      const clientId = String(payment?.clientId || '').trim();
      const isGuestPayment = !clientId || ['WALK-IN-GUEST', 'GUEST', 'GUEST-LEAD'].includes(clientId);
      const clientName = payment
        ? (clientsRef.current.find(c => c.id === clientId)?.name || payment.clientName || clientId)
        : id;
      const amount = payment?.amount || 'unknown';
      const nowIso = new Date().toISOString();

      await updateDoc(doc(db, 'payments', id), { deleted_at: nowIso });

      if (payment?.linkedEntitlementId) {
        await updateDoc(doc(db, 'entitlements', String(payment.linkedEntitlementId)), {
          status: 'revoked',
          revokedAt: nowIso,
        }).catch(() => {});
      }

      let removedPkgNote = '';
      if (!isGuestPayment && payment) {
        const clientSnap = await getDoc(doc(db, 'clients', clientId)).catch(() => null);
        const authoritativeClient = clientSnap?.exists?.()
          ? { ...clientSnap.data(), id: clientSnap.id }
          : clientsRef.current.find(c => c.id === clientId);
        if (authoritativeClient) {
          const { changed, removedPackageNames, clientUpdates } = removeDeletedPaymentPackageAndSyncClient(
            authoritativeClient,
            { ...payment, id }
          );
          if (changed && Object.keys(clientUpdates).length > 0) {
            await updateDoc(doc(db, 'clients', clientId), cleanData(clientUpdates));
            if (removedPackageNames.length > 0) {
              removedPkgNote = ` and removed linked package (${removedPackageNames.join(', ')}) from member`;
            }
          }
        }
      }

      await addAuditLog(
        'DELETE',
        'PAYMENT',
        id,
        `Deleted payment of ${amount} LE for ${clientName}${removedPkgNote}`,
        currentUserRef.current?.name
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `payments/${id}`);
    }
  }, []);

  const updatePayment = useCallback(async (id: string, updates: Partial<Payment>) => {
    const user = currentUserRef.current;
    if (!user) return;
    try {
      const payment = paymentsRef.current.find(p => p.id === id);
      const isInzan = isTenantInzan() || getTenantId().toLowerCase().includes('inzan');
      if (payment && isInzan) {
        const editCheck = isPaymentEditableByStaff(payment, user, canDeletePaymentsRef.current);
        if (!editCheck.canEdit) {
          throw new Error(editCheck.reason || 'Unauthorized to modify this payment.');
        }
      }
      const clientName = payment
        ? (clientsRef.current.find(c => c.id === payment.clientId)?.name || payment.clientId)
        : id;

      const syncedUpdates: Partial<Payment> =
        updates.amount !== undefined && updates.amount_paid === undefined && payment
          ? { ...updates, ...buildSyncedPaymentAmountUpdates(payment, updates.amount) }
          : updates;

      await updateDoc(doc(db, 'payments', id), cleanData(syncedUpdates));
      await addAuditLog('UPDATE', 'PAYMENT', id, `Updated payment for ${clientName}`, user?.name);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `payments/${id}`);
    }
  }, []);

  return {
    payments,
    loading,
    historicalPaymentsLoaded,
    loadingHistoricalPayments,
    fetchHistoricalPayments,
    addPayment,
    deletePayment,
    updatePayment
  };
};
