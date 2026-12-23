import { initializeApp } from 'firebase/app';
import {
  getAuth,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
  type User,
} from 'firebase/auth';

// Reuses Inzan Athletics existing Firebase Auth identity pool (same login as admin.inzanathletics.com)
const inzanFirebaseAuthConfig = {
  projectId: 'inzan-crm-spark-26',
  appId: '1:466686493225:web:8ac6a2ec3a8a3544f69238',
  apiKey: 'AIzaSyDP91b3aJ9GtZoLGmKbMNAnQHC6EANjCbs',
  authDomain: 'inzan-crm-spark-26.firebaseapp.com',
  storageBucket: 'inzan-crm-spark-26.firebasestorage.app',
  messagingSenderId: '466686493225',
};

const app = initializeApp(inzanFirebaseAuthConfig, 'inzan-management-auth');
export const auth = getAuth(app);

export interface ResolvedStaffLogin {
  ok: boolean;
  email: string;
  maskedEmail?: string;
  fallbackEmails?: string[];
  loginCode?: string;
  hasRealEmail?: boolean;
  isInternalEmail?: boolean;
}

const INZAN_DB_RESOLVE_URL = 'https://db.inzanathletics.com/api/staff/resolve-identifier';

export async function resolveInzanStaffIdentifier(identifier: string): Promise<ResolvedStaffLogin | null> {
  const cleaned = identifier.trim();
  if (!cleaned) return null;
  try {
    const res = await fetch(INZAN_DB_RESOLVE_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: cleaned }),
    });
    if (!res.ok) return null;
    const data = (await res.json().catch(() => null)) as ResolvedStaffLogin | null;
    if (!data || !data.ok || !data.email) return null;
    return data;
  } catch {
    return null;
  }
}

export async function signInWithInzanEmail(identifier: string, password: string): Promise<User> {
  const raw = identifier.trim();
  const candidates: string[] = [];

  const resolved = await resolveInzanStaffIdentifier(raw);
  if (resolved?.email) {
    candidates.push(resolved.email.trim().toLowerCase());
    if (Array.isArray(resolved.fallbackEmails)) {
      for (const fb of resolved.fallbackEmails) {
        const lower = String(fb || '').trim().toLowerCase();
        if (lower && !candidates.includes(lower)) candidates.push(lower);
      }
    }
  }

  if (raw.includes('@')) {
    const lower = raw.toLowerCase();
    if (!candidates.includes(lower)) candidates.push(lower);
  }

  if (candidates.length === 0) {
    throw new Error('Could not find an active INZAN staff account matching that email, phone number, Staff ID, or Coach ID.');
  }

  let lastError: unknown = null;
  for (const email of candidates) {
    try {
      const cred = await signInWithEmailAndPassword(auth, email, password);
      return cred.user;
    } catch (err) {
      lastError = err;
      const code = (err as { code?: string })?.code || '';
      if (code !== 'auth/invalid-credential' && code !== 'auth/user-not-found') {
        throw err;
      }
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error('Invalid credentials. Please check your password and try again.');
}

export async function sendInzanPasswordReset(email: string): Promise<void> {
  await sendPasswordResetEmail(auth, email.trim().toLowerCase());
}

export async function signOutInzan(): Promise<void> {
  await signOut(auth);
}

export function subscribeAuthUser(callback: (user: User | null) => void): () => void {
  return onAuthStateChanged(auth, callback);
}
