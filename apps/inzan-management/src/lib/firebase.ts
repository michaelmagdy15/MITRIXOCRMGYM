import { initializeApp } from 'firebase/app';
import {
  getAuth,
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
  type User,
} from 'firebase/auth';

// Reuses Inzan Athletics existing Firebase Auth identity pool (zero Firestore usage)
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

export async function signInWithInzanEmail(email: string, password: string): Promise<User> {
  const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
  return cred.user;
}

export async function signOutInzan(): Promise<void> {
  await signOut(auth);
}

export function subscribeAuthUser(callback: (user: User | null) => void): () => void {
  return onAuthStateChanged(auth, callback);
}
