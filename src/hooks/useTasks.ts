import { useState, useEffect, useMemo, useCallback } from 'react';
import { db, auth } from '../firebase';
import { collection, onSnapshot, doc, addDoc, updateDoc, deleteDoc, setDoc, query, where } from 'firebase/firestore';
import { Task } from '../types';
import { handleFirestoreError, OperationType } from '../utils/errorHandler';
import { cleanData } from '../utils';
import { addAuditLog } from '../services/auditService';
import { useAuth } from '../contexts/AuthContext';
import { isD1AdapterActive } from '../lib/d1FirestoreAdapter';

export const useTasks = (enabled: boolean = true) => {
  const { currentUser, effectiveRole } = useAuth();
  const [tasks, setTasks] = useState<Task[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!enabled || !currentUser || effectiveRole === 'client' || effectiveRole === 'coach') {
      if (!currentUser || effectiveRole === 'client' || effectiveRole === 'coach') setTasks([]);
      setLoading(false);
      return;
    }

    const isManagerRole =
      effectiveRole === 'manager' ||
      effectiveRole === 'admin' ||
      effectiveRole === 'crm_admin' ||
      effectiveRole === 'super_admin' ||
      currentUser?.role === 'manager' ||
      currentUser?.role === 'admin' ||
      currentUser?.role === 'crm_admin' ||
      currentUser?.role === 'super_admin';

    const tasksQuery = isManagerRole
      ? collection(db, 'tasks')
      : query(collection(db, 'tasks'), where('assignedTo', '==', currentUser.id));

    let unsub: (() => void) | null = null;
    const delayMs = isD1AdapterActive() ? 1500 : 0;
    const timer = setTimeout(() => {
      unsub = onSnapshot(tasksQuery, (snapshot) => {
        setTasks(snapshot.docs.map(d => ({ ...d.data(), id: d.id } as Task)));
        setLoading(false);
      }, (error) => {
        console.error('Failed to fetch tasks', error);
        handleFirestoreError(error, OperationType.LIST, 'tasks');
        setLoading(false);
      });
    }, delayMs);

    return () => {
      clearTimeout(timer);
      unsub?.();
    };
  }, [enabled, currentUser?.id, currentUser?.role, effectiveRole]);

  const visibleTasks = useMemo(() => {
    if (!currentUser) return [];
    if (effectiveRole === 'manager' || effectiveRole === 'admin') return tasks;
    return tasks.filter(t => t.assignedTo === currentUser.id || t.createdBy === currentUser.id);
  }, [tasks, currentUser, effectiveRole]);

  const addTask = async (task: Omit<Task, 'id' | 'createdAt' | 'createdBy'>) => {
    if (!currentUser) return;
    try {
      const newTask = {
        ...task,
        createdBy: currentUser.id,
        createdAt: new Date().toISOString(),
      };
      
      const docRef = doc(collection(db, 'tasks'));
      const docId = docRef.id;
      await setDoc(docRef, cleanData(newTask));
      await addAuditLog('CREATE', 'CLIENT', docId, `Created task: ${task.title}`, currentUser?.name);
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, 'tasks');
    }
  };

  const updateTask = async (id: string, updates: Partial<Task>) => {
    try {
      await updateDoc(doc(db, 'tasks', id), cleanData(updates));
      const taskName = tasks.find(t => t.id === id)?.title || id;
      await addAuditLog('UPDATE', 'CLIENT', id, `Updated task: ${taskName}`, currentUser?.name);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `tasks/${id}`);
    }
  };

  const deleteTask = async (id: string) => {
    try {
      await deleteDoc(doc(db, 'tasks', id));
      const taskName = tasks.find(t => t.id === id)?.title || id;
      await addAuditLog('DELETE', 'CLIENT', id, `Deleted task: ${taskName}`, currentUser?.name);
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `tasks/${id}`);
    }
  };

  return { tasks: visibleTasks, allTasks: tasks, loading, addTask, updateTask, deleteTask };
};
