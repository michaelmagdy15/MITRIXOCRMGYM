import { useState, useEffect, useCallback } from 'react';
import { auth, db } from '../firebase';
import { collection, onSnapshot, getDocs, doc, setDoc, writeBatch, query, limit } from 'firebase/firestore';
import { ImportBatch, Client, Payment, User } from '../types';
import { handleFirestoreError, OperationType } from '../utils/errorHandler';
import { cleanData } from '../utils';
import { addAuditLog } from '../services/auditService';
import { isD1AdapterActive } from '../lib/d1FirestoreAdapter';

export const useImportBatches = (
  currentUser: User | null,
  clients: Client[],
  payments: Payment[],
  enabled: boolean = true
) => {
  const [importBatches, setImportBatches] = useState<ImportBatch[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!enabled || !currentUser || currentUser.role === 'coach' || currentUser.role === 'client') {
      if (!currentUser || currentUser.role === 'coach' || currentUser.role === 'client') {
        setImportBatches([]);
      }
      setLoading(false);
      return;
    }
    const q = query(collection(db, 'importBatches'), limit(30));
    if (isD1AdapterActive()) {
      const roleLower = String(currentUser.role || '').toLowerCase();
      const canUseImportHistory = ['super_admin', 'crm_admin', 'admin', 'manager'].includes(roleLower);
      if (!canUseImportHistory) {
        setImportBatches([]);
        setLoading(false);
        return;
      }
      let cancelled = false;
      const timer = setTimeout(() => {
        getDocs(q)
          .then((snapshot) => {
            if (!cancelled) {
              setImportBatches(snapshot.docs.map(d => ({ ...d.data(), id: d.id } as ImportBatch)));
              setLoading(false);
            }
          })
          .catch((error) => {
            console.error('Failed to fetch import batches', error);
            if (!cancelled) setLoading(false);
          });
      }, 2500);
      return () => {
        cancelled = true;
        clearTimeout(timer);
      };
    }
    const unsub = onSnapshot(q, (snapshot) => {
      setImportBatches(snapshot.docs.map(d => ({ ...d.data(), id: d.id } as ImportBatch)));
      setLoading(false);
    }, (error) => {
      console.error('Failed to fetch import batches', error);
      handleFirestoreError(error, OperationType.LIST, 'importBatches');
      setLoading(false);
    });
    return () => unsub();
  }, [enabled, currentUser?.id, currentUser?.role]);

  const addImportBatch = async (batch: Omit<ImportBatch, 'id'>): Promise<string> => {
    try {
      const docRef = doc(collection(db, 'importBatches'));
      const clean = cleanData(batch);
      await setDoc(docRef, clean);
      if (isD1AdapterActive()) {
        setImportBatches((prev) => [{ ...clean, id: docRef.id } as ImportBatch, ...prev]);
      }
      return docRef.id;
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, 'importBatches');
      return '';
    }
  };

  const rollbackImport = async (batchId: string) => {
    try {
      const clientsToRollback = clients.filter(c => c.importBatchId === batchId);
      const paymentIds = payments
        .filter(p => clientsToRollback.some(c => c.id === p.clientId))
        .map(p => p.id);

      const batch = writeBatch(db);
      
      clientsToRollback.forEach(c => {
        batch.delete(doc(db, 'clients', c.id));
      });
      
      paymentIds.forEach(pid => {
        batch.delete(doc(db, 'payments', pid));
      });

      batch.update(doc(db, 'importBatches', batchId), { status: 'Rolled Back' });

      await batch.commit();
      if (isD1AdapterActive()) {
        setImportBatches((prev) =>
          prev.map((b) => (b.id === batchId ? { ...b, status: 'Rolled Back' as any } : b))
        );
      }

      await addAuditLog('DELETE', 'CLIENT', batchId, `Rolled back import batch, deleted ${clientsToRollback.length} records and ${paymentIds.length} payments`, currentUser?.name);
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `importBatches/${batchId}`);
    }
  };

  return { importBatches, loading, addImportBatch, rollbackImport };
};
