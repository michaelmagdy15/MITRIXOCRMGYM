import { initializeApp, deleteApp } from 'firebase/app';
import {
  getAuth,
  initializeAuth,
  indexedDBLocalPersistence,
  browserLocalPersistence,
  browserCookiePersistence,
  signOut,
  signInWithEmailAndPassword,
  signInWithCustomToken,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  fetchSignInMethodsForEmail,
} from 'firebase/auth';
import { initializeFirestore, persistentLocalCache, persistentMultipleTabManager } from 'firebase/firestore';
import { getStorage } from 'firebase/storage';
import firebaseConfig from '../firebase-applet-config.json';
import { isStandaloneMode, getStandaloneTenantId } from './config/environment';
import { strikeDedicatedFirebaseConfig } from './config/strikeDedicatedConfig';
import { inzanFirebaseConfig } from './config/inzanFirebaseConfig';

// Support dynamic tenant configurations loaded based on subdomain or query param
const getActiveConfig = () => {
  const dynamicConfig = typeof window !== 'undefined' ? (window as any).__FIREBASE_CONFIG__ : undefined;
  if (isStandaloneMode()) {
    if (dynamicConfig?.tenantId === inzanFirebaseConfig.tenantId || (typeof window !== 'undefined' && window.location.hostname.toLowerCase().includes('inzan'))) {
      throw new Error('Inzan cannot use the Strike standalone deployment. Check the tenant hosting configuration.');
    }
    return {
      ...strikeDedicatedFirebaseConfig,
      ...(dynamicConfig || {}),
      tenantId: getStandaloneTenantId(),
    };
  }

  // Explicit query parameter override (e.g. ?tenant=inzan on localhost)
  try {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      let t = (params.get('tenant') || '').toLowerCase();
      const host = window.location.hostname.toLowerCase();
      if (host === 'localhost' || host === '127.0.0.1' || host.startsWith('192.168.')) {
        if (t) {
          try { sessionStorage.setItem('__dev_tenant__', t); } catch {}
        } else {
          try { t = (sessionStorage.getItem('__dev_tenant__') || '').toLowerCase(); } catch {}
        }
      }
      if (t === 'inzan' || t === 'inzanathletics') {
        return inzanFirebaseConfig;
      }
      if (t === 'strike' || t === 'strikeboxing') {
        return {
          ...(dynamicConfig || firebaseConfig),
          tenantId: 'strike'
        };
      }
    }
  } catch {}

  if (dynamicConfig && dynamicConfig.tenantId) {
    if (dynamicConfig.tenantId === inzanFirebaseConfig.tenantId) {
      return inzanFirebaseConfig;
    }
    return dynamicConfig;
  }

  // Fallback for standalone Vite dev, direct localhost testing, or incomplete server injection
  try {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      let t = (params.get('tenant') || '').toLowerCase();
      const host = window.location.hostname.toLowerCase();
      if (host === 'localhost' || host === '127.0.0.1') {
        if (t) {
          try { sessionStorage.setItem('__dev_tenant__', t); } catch {}
        } else {
          try { t = (sessionStorage.getItem('__dev_tenant__') || '').toLowerCase(); } catch {}
        }
      }

      // Check if accessing via dedicated Strike domain or project hosting
      if (
        host.includes('strike-production-f5242') ||
        host.includes('strikeboxing-eg.pro') ||
        host.includes('strike-egy.com')
      ) {
        return {
          ...strikeDedicatedFirebaseConfig,
          ...(dynamicConfig || {}),
          tenantId: 'strike'
        };
      }

      if (t === 'inzan' || t === 'inzanathletics' || host.includes('inzanathletics') || host.includes('inzan')) {
        return inzanFirebaseConfig;
      }
      if (t === 'strike' || t === 'strikeboxing' || host.includes('strike')) {
        return {
          ...(dynamicConfig || firebaseConfig),
          tenantId: 'strike'
        };
      }
    }
  } catch {}

  return dynamicConfig || firebaseConfig;
};

export const activeConfig = getActiveConfig();

/**
 * Extracts the tenant identifier from the current subdomain, query param, or config.
 * Used to namespace member emails and prevent Auth collisions between gyms.
 * Examples: "strike" from strike.mitrixo.com, "inzanathletics" from admin.inzanathletics.com
 * Falls back to "default" if no subdomain or on localhost.
 */
export const getTenantId = (): string => {
  // 0. Standalone deployment mode
  if (isStandaloneMode()) {
    return getStandaloneTenantId();
  }

  // 1. Explicit query parameter override (e.g. ?tenant=inzan or ?tenant=strike)
  try {
    if (typeof window !== 'undefined' && window.location?.search) {
      const params = new URLSearchParams(window.location.search);
      const t = (params.get('tenant') || '').toLowerCase();
      if (t === 'inzan' || t === 'inzanathletics') return 'inzanathletics';
      if (t === 'strike' || t === 'strikeboxing') return 'strike';
      if (t) return t;
    }
  } catch {}

  // 2. Server-injected tenantId in activeConfig
  const configTenantId = (activeConfig as any).tenantId;
  if (configTenantId) return configTenantId;

  // 3. Extract from domain / hostname
  try {
    if (typeof window !== 'undefined' && window.location) {
      const hostname = window.location.hostname.toLowerCase();
      
      // Direct domain matching first to avoid misidentifying generic subdomains (e.g. admin.inzanathletics.com)
      if (hostname.includes('inzanathletics') || hostname.includes('inzan')) return 'inzanathletics';
      if (hostname.includes('strike-egy') || hostname.includes('strikeboxing') || hostname.startsWith('strike.')) return 'strike';

      const parts = hostname.split('.');
      // e.g. "strike.mitrixo.com" → parts = ["strike", "mitrixo", "com"]
      // e.g. "inzanathletics.localhost" → parts = ["inzanathletics", "localhost"]
      if (parts.length >= 3 && parts[0] !== 'www' && parts[0] !== 'admin' && parts[0] !== 'app' && parts[0] !== 'portal') {
        const sub = parts[0]!;
        if (sub === 'inzan' || sub === 'inzanathletics') return 'inzanathletics';
        if (sub === 'strike') return 'strike';
        return sub;
      }
      if (parts.length === 2 && (parts[1] === 'localhost' || parts[1] === 'local')) {
        const sub = parts[0]!;
        if (sub === 'inzan' || sub === 'inzanathletics') return 'inzanathletics';
        if (sub === 'strike') return 'strike';
        return sub;
      }

      // 4. Custom domains: check the config's databaseId for a hint
      const dbId = (activeConfig as any).firestoreDatabaseId;
      if (dbId && dbId !== '(default)') {
        return dbId.replace(/^db-/, '');
      }
    }
  } catch {
    // SSR or non-browser environment
  }
  return 'default';
};

/**
 * Generates a tenant-namespaced email for member portal accounts.
 * Format: member-{memberId}@{tenantId}.mitrixo-member.local
 * This prevents Firebase Auth collisions when multiple gyms have
 * members with the same sequential ID (e.g., both have member 112).
 */
export const getMemberEmail = (memberId: string): string => {
  const tenantId = getTenantId();
  return `member-${memberId.toLowerCase()}@${tenantId}.mitrixo-member.local`;
};

const app = initializeApp(activeConfig);

const initPersistentAuth = () => {
  if (typeof window !== 'undefined') {
    try {
      return initializeAuth(app, {
        persistence: [
          browserLocalPersistence,
          indexedDBLocalPersistence,
          browserCookiePersistence,
        ],
      });
    } catch {
      return getAuth(app);
    }
  }
  return getAuth(app);
};

export const auth = initPersistentAuth();

export const db = initializeFirestore(app, {
  localCache: (typeof window !== 'undefined' && typeof indexedDB !== 'undefined')
    ? persistentLocalCache({
        tabManager: persistentMultipleTabManager(),
      })
    : undefined,
}, (activeConfig as any).firestoreDatabaseId);

export const storage = getStorage(app);

export const signInWithEmail = async (email: string, password: string) => {
  return signInWithEmailAndPassword(auth, email, password);
};

export const signInWithCustomAuthToken = async (customToken: string) => {
  return signInWithCustomToken(auth, customToken);
};

export const sendPasswordReset = async (email: string) => {
  return sendPasswordResetEmail(auth, email);
};

/**
 * Creates a Firebase Auth user without disrupting the current admin session.
 * Uses a temporary secondary app instance that gets deleted after creation.
 */
export const createFirebaseUser = async (email: string, password: string): Promise<string> => {
  const token = await auth.currentUser?.getIdToken();
  if (!token) {
    throw new Error("No authorization token found. You must be signed in.");
  }

  // On Cloudflare D1 deployments, /api/tenant/create-auth-user proxies to Render and can hang 30-60s on cold starts.
  // Skip the proxy in D1 mode and use the direct (~350ms) secondary Firebase Auth app immediately.
  const isD1Backend = import.meta.env.VITE_DB_BACKEND === 'd1';

  if (!isD1Backend) {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutId = controller ? setTimeout(() => controller.abort(), 3500) : null;
    try {
      const response = await fetch('/api/tenant/create-auth-user', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ email, password }),
        ...(controller ? { signal: controller.signal } : {})
      });

      if (response.ok) {
        const data = await response.json();
        if (data?.uid) return data.uid;
      } else if (response.status !== 403 && response.status !== 404) {
        const errData = await response.json().catch(() => ({}));
        throw new Error(errData.error || `Server returned ${response.status}`);
      }
    } catch (apiErr: any) {
      // Fall through to temporary secondary Firebase Auth app when server returns 403 or times out
      if (apiErr?.message && !/403|404|Failed to fetch|NetworkError|abort/i.test(apiErr.message)) {
        // still try client-side fallback below
      }
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
    }
  }

  // Fallback: create or recover user via isolated secondary Firebase App instance (does not affect current staff session)
  const tempApp = initializeApp(activeConfig as any, `temp-create-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
  const tempAuth = getAuth(tempApp);
  try {
    const cred = await createUserWithEmailAndPassword(tempAuth, email, password);
    return cred.user.uid;
  } catch (createErr: any) {
    if (createErr?.code === 'auth/email-already-in-use') {
      const cred = await signInWithEmailAndPassword(tempAuth, email, password);
      return cred.user.uid;
    }
    throw createErr;
  } finally {
    await deleteApp(tempApp).catch(() => {});
  }
};

/**
 * Retrieves the UID of an existing Firebase Auth account by signing in with the
 * known default password. Used when `createFirebaseUser` fails with
 * `auth/email-already-in-use` to recover the pre-existing UID so Firestore
 * documents can be migrated to it.
 */
export const getExistingUserUID = async (email: string, password: string): Promise<string> => {
  const tempApp = initializeApp(activeConfig as any, `temp-lookup-${Date.now()}`);
  const tempAuth = getAuth(tempApp);
  try {
    const cred = await signInWithEmailAndPassword(tempAuth, email, password);
    return cred.user.uid;
  } finally {
    await deleteApp(tempApp);
  }
};

/**
 * Checks what sign-in methods are registered for an email address.
 * Useful for diagnosing why an account already exists.
 */
export const checkSignInMethods = async (email: string): Promise<string[]> => {
  return fetchSignInMethodsForEmail(auth, email);
};

export const logOut = async () => {
  try {
    await signOut(auth);
  } catch (error) {
    console.error("Error signing out", error);
    throw error;
  }
};
