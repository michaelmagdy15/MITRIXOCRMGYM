import React, { createContext, useContext, useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { User, UserId, UserRole, isSuperAdmin, isAdmin, BrandingSettings, PendingAccount, PasswordResetRequest, Client, Coach } from '../types';
import { auth, db, signInWithEmail, signInWithCustomAuthToken, logOut, createFirebaseUser, sendPasswordReset, getMemberEmail, getTenantId } from '../firebase';
import { onAuthStateChanged, updatePassword as fbUpdatePassword, EmailAuthProvider, reauthenticateWithCredential } from 'firebase/auth';
import {
  isMobileDevice,
  saveMobileAuthSession,
  getSavedMobileAuthSession,
  clearMobileAuthSession,
} from '../utils/nativeBridge';
import {
  doc,
  getDoc,
  setDoc,
  updateDoc,
  onSnapshot,
  collection,
  query,
  where,
  getDocs,
  deleteDoc,
  writeBatch,
  addDoc,
  orderBy,
  runTransaction,
  limit,
} from 'firebase/firestore';
import * as userService from '../services/userService';
import { activatePendingUser as activatePendingUserService } from '../services/userService';
import { getMemberCodeSearchVariants } from '../constants';
import { normalizeEgyptPhone, getEgyptPhoneVariants } from '../utils/phoneUtils';
import StaffRecoveryPinSetup from '../components/StaffRecoveryPinSetup';
import {
  extractRecordEmails,
  isInternalNonInboxEmail,
  isInzanWorkerAuthEnabled,
  resolveStaffLoginCandidate,
  resolveStaffLoginViaWorker,
  syncStaffRecoverySessionViaWorker,
  type StaffCandidateRecord,
} from '../utils/staffAuthResolution';

interface AuthContextType {
  currentUser: User | null;
  users: User[];
  allUsers: User[];
  pendingAccounts: PendingAccount[];
  passwordResetRequests: PasswordResetRequest[];
  loginWithEmail: (email: string, password: string) => Promise<void>;
  loginWithCoachId: (coachId: string, password: string) => Promise<void>;
  loginWithMemberId: (memberId: string, password: string, selectedMemberId?: string) => Promise<any>;
  logout: () => Promise<void>;
  updateUser: (id: UserId, updates: Partial<User>) => Promise<void>;
  refreshUserData: () => Promise<void>;
  updateBranding: (updates: Partial<BrandingSettings>) => Promise<void>;
  deleteUser: (id: UserId) => Promise<void>;
  archiveUser: (id: UserId, reason?: string) => Promise<void>;
  restoreUser: (id: UserId) => Promise<void>;
  getStaffHistorySummary: (user: Partial<User> & { id: string }) => Promise<import('../utils/staffLifecycle').StaffHistorySummary>;
  inviteUser: (email: string, role: UserRole, displayName?: string, phone?: string, permissionTemplateId?: string, options?: userService.InviteUserOptions) => Promise<void>;
  activatePendingUser: (pendingDocId: string, email: string, role: UserRole, name: string) => Promise<void>;
  createCoachAccount: (name: string, email: string, branch?: string) => Promise<{ uid: string; coachId: string }>;
  createClientAccount: (clientId: string, memberId: string, clientName: string, phone?: string) => Promise<{ uid: string }>;
  resetClientPortalPassword: (clientId: string, memberId: string, clientName: string, portalUserId?: string, phone?: string) => Promise<{ uid: string }>;
  submitSignUpRequest: (name: string, email: string, role: UserRole, message?: string) => Promise<void>;
  registerFreeUser: (email: string, password: string, profileData: any) => Promise<string>;
  activateFromPending: (clientId: string, updates?: Partial<Client>) => Promise<void>;
  approveSignUpRequest: (id: string, pending: PendingAccount) => Promise<void>;
  denySignUpRequest: (id: string) => Promise<void>;
  submitPasswordResetRequest: (email: string, name?: string) => Promise<void>;
  submitMemberPasswordResetRequest: (memberId: string, phone: string) => Promise<void>;
  approvePasswordResetRequest: (id: string, email: string) => Promise<void>;
  denyPasswordResetRequest: (id: string) => Promise<void>;
  isAuthReady: boolean;
  isSuperUser: boolean;
  effectiveRole: UserRole | undefined;
  previewRole: UserRole | null;
  setPreviewRole: (role: UserRole | null) => void;
  authError: string | null;
  setAuthError: (error: string | null) => void;
  changeMyPassword: (currentPassword: string, newPassword: string) => Promise<void>;
  completeForcedPasswordChange: (newPassword: string) => Promise<void>;
  updateMyProfile: (updates: { photoURL?: string; name?: string }) => Promise<void>;
  runExistingUsersMigration: () => Promise<{ membersMigrated: number; coachesMigrated: number; errors: string[] }>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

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

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [users, setUsers] = useState<User[]>([]);
  const [allUsers, setAllUsers] = useState<User[]>([]);
  const [pendingAccounts, setPendingAccounts] = useState<PendingAccount[]>([]);
  const [passwordResetRequests, setPasswordResetRequests] = useState<PasswordResetRequest[]>([]);
  const [isAuthReady, setIsAuthReady] = useState(false);
  const [previewRole, setPreviewRoleState] = useState<UserRole | null>(() => {
    try {
      const saved = sessionStorage.getItem('mitrixo_preview_role_v1');
      return saved ? (saved as UserRole) : null;
    } catch {
      return null;
    }
  });
  const setPreviewRole = (role: UserRole | null) => {
    setPreviewRoleState(role);
    try {
      if (role) {
        sessionStorage.setItem('mitrixo_preview_role_v1', role);
      } else {
        sessionStorage.removeItem('mitrixo_preview_role_v1');
      }
    } catch {
      // Ignore storage errors
    }
  };
  const [authError, setAuthError] = useState<string | null>(null);
  const mobileRestoreAttemptedRef = useRef(false);
  const signupInProgressRef = useRef(false);

  const issueMobileDeviceToken = async (fbUser: { getIdToken: () => Promise<string>; email: string | null }) => {
    if (!isMobileDevice()) return;
    try {
      const existing = getSavedMobileAuthSession();
      if (existing?.token && existing.email === (fbUser.email || existing.email)) {
        return;
      }
      const idToken = await fbUser.getIdToken();
      const res = await fetch('/api/auth/mobile-token', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
      });
      if (res.ok) {
        const data = await res.json();
        if (data?.mobileToken) {
          saveMobileAuthSession({
            token: data.mobileToken,
            email: fbUser.email || existing?.email,
            tenantId: getTenantId(),
          });
        }
      }
    } catch (err) {
      console.warn('[Auth] Mobile session token issue skipped:', err);
    }
  };

  const effectiveRole = useMemo<UserRole | undefined>(() => {
    if (
      currentUser &&
      (currentUser.role === 'crm_admin' || currentUser.role === 'super_admin') &&
      previewRole
    ) {
      return previewRole;
    }
    return currentUser?.role;
  }, [currentUser, previewRole]);

  const isSuperUser = useMemo(() => {
    return isSuperAdmin(currentUser?.role);
  }, [currentUser]);

  useEffect(() => {
    let active = true;

    // Staff login may need a Firestore profile read plus role/coach hydration.
    // Three seconds caused slow first loads to render before auth was complete.
    const safetyTimeout = setTimeout(() => {
      if (active && !isAuthReady) {
        console.warn('Auth state safety timeout triggered');
        setIsAuthReady(true);
      }
    }, 10000);

    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      if (firebaseUser) {
        if (signupInProgressRef.current) {
          return;
        }
        const userId = firebaseUser.uid as UserId;
        const userDocRef = doc(db, 'users', userId);
        try {
          const userDoc = await getDoc(userDocRef);
          let userData: User | null = null;

          if (userDoc.exists()) {
            userData = userDoc.data() as User;
            userData.id = userId;
            if (
              userData.status === 'nonworking' ||
              String((userData as any).status || '').toLowerCase() === 'archived' ||
              String((userData as any).status || '') === 'Deleted' ||
              Boolean(userData.archivedAt) ||
              (userData as any).accountDeleted === true
            ) {
              setCurrentUser(null);
              setAuthError('This account has been archived or deactivated. Contact an administrator to restore access.');
              await logOut();
              clearTimeout(safetyTimeout);
              setIsAuthReady(true);
              return;
            }
            const OWNER_EMAILS = [
              'magd.gallab@gmail.com',
              'admin@mitrixogymcrm.eg',
              'mitrixogymcrm.egyptt@gmail.com',
              'shadyyoussef305@gmail.com',
            ];
            if (firebaseUser.email === "michaelmitry13@gmail.com" && userData.role !== 'crm_admin') {
              userData.role = 'crm_admin';
              try { await updateDoc(userDocRef, { role: 'crm_admin' }); } catch { /* will be set next admin login */ }
            } else if (OWNER_EMAILS.includes(firebaseUser.email || '') && userData.role !== 'super_admin') {
              userData.role = 'super_admin';
              try { await updateDoc(userDocRef, { role: 'super_admin' }); } catch { /* will be set next admin login */ }
            }
            if (firebaseUser.email && userData.role !== 'client') {
              try {
                const staleQ = query(collection(db, 'users'), where('email', '==', firebaseUser.email));
                const staleSnap = await getDocs(staleQ);
                const staleInvites = staleSnap.docs.filter(d => d.id !== userId);
                if (staleInvites.length > 0) {
                  const batch = writeBatch(db);
                  staleInvites.forEach(d => batch.delete(d.ref));
                  await batch.commit();
                }
              } catch (staleErr) {
                console.warn("Stale email cleanup skipped:", staleErr);
              }
            }
            if (firebaseUser.phoneNumber && !userData.phone) {
              userData.phone = firebaseUser.phoneNumber;
              try { await updateDoc(userDocRef, { phone: firebaseUser.phoneNumber }); } catch { /* ignore */ }
            }

            const emailLowerAuth = (firebaseUser.email || '').toLowerCase().trim();
            const DEDICATED_KITCHEN_EMAILS = ['kitchen@inzanathletics.com'];
            const isDedicatedKitchenAuth = DEDICATED_KITCHEN_EMAILS.includes(emailLowerAuth);

            // Promote verified real email on staff profile if user completed Firebase VERIFY_AND_CHANGE_EMAIL
            if (
              userData.role !== 'client' &&
              emailLowerAuth &&
              !isInternalNonInboxEmail(emailLowerAuth) &&
              userData.email &&
              userData.email.trim().toLowerCase() !== emailLowerAuth
            ) {
              const prevStoredEmail = userData.email.trim().toLowerCase();
              const existingAliases = Array.isArray((userData as any).emailAliases)
                ? ((userData as any).emailAliases as string[]).map((a) => String(a).trim().toLowerCase())
                : [];
              const mergedAliases = Array.from(
                new Set(
                  [...existingAliases, prevStoredEmail].filter(
                    (a) => a && a.includes('@') && a !== emailLowerAuth
                  )
                )
              );
              const promotePatch: Record<string, any> = {
                email: emailLowerAuth,
                recoveryEmail: emailLowerAuth,
                emailAliases: mergedAliases,
                realEmailAttached: true,
              };
              userData = { ...userData, ...promotePatch };
              try {
                await updateDoc(userDocRef, promotePatch);
              } catch {
                // ignore if non-writable
              }
            }

            // Guard dedicated Earth's Kitchen admin account against any stale/corrupted role
            if (isDedicatedKitchenAuth) {
              if (userData.role !== 'kitchen') {
                userData = {
                  ...userData,
                  role: 'kitchen',
                  name: "Earth's Kitchen Admin",
                  department: 'Kitchen',
                  jobTitle: "Earth's Kitchen Admin",
                  isFitnessManager: false,
                };
              }
            } else if (!userData.role || userData.name === 'Member' || userData.name === 'New User' || (!userData.coachId && (userData.role === 'coach' || userData.role === 'fitness_manager'))) {
              // Self-heal coach / fitness_manager users if role, name, or coachId was missing on users/{uid}
              if (userData.role !== 'kitchen') {
                try {
                  const coachSnapByUid = await getDocs(query(collection(db, 'coaches'), where('userId', '==', userId), limit(1)));
                  let matchedCoachDoc: any = !coachSnapByUid.empty ? coachSnapByUid.docs[0] : null;
                  if (!matchedCoachDoc && firebaseUser.email) {
                    const coachSnapByEmail = await getDocs(query(collection(db, 'coaches'), where('email', '==', emailLowerAuth), limit(1)));
                    if (!coachSnapByEmail.empty) matchedCoachDoc = coachSnapByEmail.docs[0];
                  }
                  if (matchedCoachDoc) {
                    const cData = matchedCoachDoc.data();
                    const coachUidMatch = Boolean(cData.userId && String(cData.userId) === userId);
                    const coachEmailMatch = Boolean(emailLowerAuth && cData.email && String(cData.email).toLowerCase().trim() === emailLowerAuth);
                    if (coachUidMatch || coachEmailMatch) {
                      const isFM = Boolean(cData.isFitnessManager || userData.isFitnessManager || userData.role === 'fitness_manager');
                      const nextRole: UserRole = isFM ? 'fitness_manager' : (userData.role && userData.role !== 'client' ? userData.role : 'coach');
                      const nextName = (cData.name && cData.name !== 'Member' && cData.name !== 'New User') ? cData.name : (userData.name || 'Coach');
                      const nextCoachId = cData.coachId || userData.coachId;
                      const healUpdates: Record<string, any> = {
                        role: nextRole,
                        isFitnessManager: isFM,
                        name: nextName,
                        ...(nextCoachId ? { coachId: nextCoachId } : {}),
                        ...(firebaseUser.email && !userData.email ? { email: emailLowerAuth } : {}),
                      };
                      userData = { ...userData, ...healUpdates };
                      try { await updateDoc(userDocRef, healUpdates); } catch { /* ignore */ }
                    }
                  }
                } catch (coachHealErr) {
                  console.warn('Could not self-heal coach profile on login:', coachHealErr);
                }
              }
            }

            // Auto-link client record if missing clientRecordId
            if (userData.role === 'client' && !userData.clientRecordId) {
              try {
                const userPhone = firebaseUser.phoneNumber || userData.phone || '';
                const cleanPhone = userPhone.replace(/\D/g, '').slice(-9);
                let matchedDoc: any = null;

                // 1. Check if any client doc has portalUserId matching this user
                const portalSnap = await getDocs(query(collection(db, 'clients'), where('portalUserId', '==', userId), limit(1)));
                if (!portalSnap.empty) {
                  matchedDoc = portalSnap.docs[0];
                }

                // 2. If not matched, query by email
                if (!matchedDoc && userData?.email) {
                  const emailLower = userData.email.toLowerCase();
                  const emailSnap = await getDocs(query(collection(db, 'clients'), where('email', '==', emailLower), limit(1)));
                  if (!emailSnap.empty) {
                    matchedDoc = emailSnap.docs[0];
                  } else {
                    const rawEmailSnap = await getDocs(query(collection(db, 'clients'), where('email', '==', userData.email), limit(1)));
                    if (!rawEmailSnap.empty) {
                      matchedDoc = rawEmailSnap.docs[0];
                    }
                  }
                }

                // 3. If not matched, query by phone
                if (!matchedDoc && userPhone) {
                  const phoneSnap = await getDocs(query(collection(db, 'clients'), where('phone', '==', userPhone), limit(1)));
                  if (!phoneSnap.empty) {
                    matchedDoc = phoneSnap.docs[0];
                  } else if (cleanPhone) {
                    const cleanPhoneSnap = await getDocs(query(collection(db, 'clients'), where('phone', '==', cleanPhone), limit(1)));
                    if (!cleanPhoneSnap.empty) {
                      matchedDoc = cleanPhoneSnap.docs[0];
                    }
                  }
                }

                if (matchedDoc) {
                  const cData = matchedDoc.data();
                  userData.clientRecordId = cData.memberId || matchedDoc.id;
                  userData.clientDocId = matchedDoc.id;
                  if (!userData.name || userData.name === 'New User') {
                    userData.name = cData.name || 'Member';
                  }
                  await updateDoc(userDocRef, {
                    clientRecordId: userData.clientRecordId,
                    clientDocId: userData.clientDocId,
                    name: userData.name,
                    phone: userPhone || userData.phone || ''
                  });
                  if (!cData.portalUserId || cData.portalUserId !== userId) {
                    await updateDoc(doc(db, 'clients', matchedDoc.id), { portalUserId: userId });
                  }
                }
              } catch (e) {
                console.warn("Could not auto-link client record by phone/email:", e);
              }
            }

            if (userData.role === 'client' && (userData.clientDocId || userData.clientRecordId)) {
              try {
                let matchedDoc: any = null;
                if (userData.clientDocId) {
                  const directSnap = await getDoc(doc(db, 'clients', userData.clientDocId));
                  if (directSnap.exists()) matchedDoc = directSnap;
                }
                if (!matchedDoc && userData.clientRecordId) {
                  const codeVariants = getMemberCodeSearchVariants(String(userData.clientRecordId));
                  if (codeVariants.length > 0) {
                    const clientSnap = await getDocs(query(collection(db, 'clients'), where('memberId', 'in', codeVariants), limit(1)));
                    if (!clientSnap.empty && clientSnap.docs[0]) {
                      matchedDoc = clientSnap.docs[0];
                    } else {
                      const barcodeSnap = await getDocs(query(collection(db, 'clients'), where('barcode', 'in', codeVariants), limit(1)));
                      if (!barcodeSnap.empty && barcodeSnap.docs[0]) matchedDoc = barcodeSnap.docs[0];
                    }
                  }
                }
                if (matchedDoc) {
                  const clientDocId = matchedDoc.id;
                  const clientData = matchedDoc.data();

                  // Migrate clientDocId on user doc if missing
                  if (!userData.clientDocId) {
                    userData.clientDocId = clientDocId;
                    await updateDoc(userDocRef, { clientDocId });
                  }

                  // Ensure portalUserId is set on the client doc for security rules
                  if (!clientData.portalUserId || clientData.portalUserId !== userId) {
                    await updateDoc(doc(db, 'clients', clientDocId), { portalUserId: userId });
                  }
                }
              } catch (e) {
                console.error("Error migrating user clientDocId/portalUserId:", e);
              }
            }
            // Keep auth custom claims (role, tenantId) in sync only when missing or mismatched
            const expectedTenantId = getTenantId();
            firebaseUser
              .getIdTokenResult()
              .then((tokenResult) => {
                if (
                  tokenResult.claims?.role === userData!.role &&
                  tokenResult.claims?.tenantId === expectedTenantId
                ) {
                  return null;
                }
                return fetch('/api/auth/sync-claims', {
                  method: 'POST',
                  headers: { Authorization: `Bearer ${tokenResult.token}` },
                });
              })
              .then((r) => (r && r.ok ? r.json() : null))
              .then((d) => (d?.refreshed ? firebaseUser.getIdToken(true) : undefined))
              .catch((err) => console.warn('[Auth] Claim sync failed:', err));

            setCurrentUser(userData);
            setAuthError(null);

            if (
              userData.role !== 'client' &&
              Boolean((userData as any).recoveryPinSet) &&
              firebaseUser.refreshToken &&
              isInzanWorkerAuthEnabled()
            ) {
              firebaseUser
                .getIdToken()
                .then((tok) => syncStaffRecoverySessionViaWorker(tok, firebaseUser.refreshToken))
                .catch(() => {});
            }
          } else {
            const OWNER_EMAILS_NEW = [
              'magd.gallab@gmail.com',
              'admin@mitrixogymcrm.eg',
              'mitrixogymcrm.egyptt@gmail.com',
              'shadyyoussef305@gmail.com',
            ];
            let role: UserRole = 'client';
            let initialName = firebaseUser.displayName || 'New User';
            let clientRecordId: string | undefined = undefined;
            let clientDocId: string | undefined = undefined;
            let coachId: string | undefined = undefined;
            let matchedExistingData: Record<string, any> = {};

            const DEDICATED_KITCHEN_EMAILS_NEW = ['kitchen@inzanathletics.com'];
            const firebaseEmailLower = (firebaseUser.email || '').toLowerCase().trim();

            if (firebaseUser.email === "michaelmitry13@gmail.com") {
              role = 'crm_admin';
            } else if (OWNER_EMAILS_NEW.includes(firebaseUser.email || '')) {
              role = 'super_admin';
            } else if (DEDICATED_KITCHEN_EMAILS_NEW.includes(firebaseEmailLower)) {
              role = 'kitchen';
              initialName = "Earth's Kitchen Admin";
              matchedExistingData = {
                ...matchedExistingData,
                department: 'Kitchen',
                jobTitle: "Earth's Kitchen Admin",
                status: 'working',
                isFitnessManager: false,
              };
            } else if (firebaseUser.email) {
              const emailLower = firebaseUser.email.toLowerCase();
              const emailsToSearch = [...new Set([firebaseUser.email, emailLower])];
              try {
                const q = query(collection(db, 'users'), where('email', 'in', emailsToSearch));
                const querySnapshot = await getDocs(q);
                if (!querySnapshot.empty) {
                  const foundData = querySnapshot.docs[0]!.data();
                  matchedExistingData = { ...foundData };
                  role = foundData['role'] as UserRole;
                  if (foundData['name']) initialName = foundData['name'];
                  if (foundData['coachId']) coachId = foundData['coachId'];
                  if (foundData['clientRecordId']) clientRecordId = foundData['clientRecordId'];
                  const batch = writeBatch(db);
                  querySnapshot.docs.forEach(d => batch.delete(d.ref));
                  await batch.commit();
                } else {
                  try {
                    const allUsersSnap = await getDocs(collection(db, 'users'));
                    const match = allUsersSnap.docs.find((d) => {
                      const recEmails = extractRecordEmails(d.data() as StaffCandidateRecord);
                      return (
                        recEmails.primaryEmail === emailLower ||
                        recEmails.aliases.includes(emailLower)
                      );
                    });
                    if (match) {
                      const foundData = match.data();
                      matchedExistingData = { ...foundData };
                      role = foundData['role'] as UserRole;
                      if (foundData['name']) initialName = foundData['name'];
                      if (foundData['coachId']) coachId = foundData['coachId'];
                      if (foundData['clientRecordId']) clientRecordId = foundData['clientRecordId'];
                      const batch = writeBatch(db);
                      allUsersSnap.docs
                        .filter((d) => (d.data().email || '').toLowerCase() === emailLower)
                        .forEach((d) => batch.delete(d.ref));
                      await batch.commit();
                    }
                  } catch (allUsersErr) {
                    console.warn("Could not fetch all users snap for fallback matching:", allUsersErr);
                  }
                }
              } catch (qErr) {
                console.warn("Error querying users collection:", qErr);
              }
            }

            // Coach / Fitness Manager lookup in coaches collection when userDoc does not exist yet
            if (role === 'client' && !DEDICATED_KITCHEN_EMAILS_NEW.includes(firebaseEmailLower)) {
              try {
                let matchedCoachDoc: any = null;
                const coachSnapByUid = await getDocs(query(collection(db, 'coaches'), where('userId', '==', userId), limit(1)));
                if (!coachSnapByUid.empty) {
                  matchedCoachDoc = coachSnapByUid.docs[0];
                } else if (firebaseEmailLower) {
                  const coachSnapByEmail = await getDocs(query(collection(db, 'coaches'), where('email', '==', firebaseEmailLower), limit(1)));
                  if (!coachSnapByEmail.empty) {
                    matchedCoachDoc = coachSnapByEmail.docs[0];
                  }
                }
                if (matchedCoachDoc) {
                  const cData = matchedCoachDoc.data();
                  const coachUidMatch = Boolean(cData.userId && String(cData.userId) === userId);
                  const coachEmailMatch = Boolean(firebaseEmailLower && cData.email && String(cData.email).toLowerCase().trim() === firebaseEmailLower);
                  if (coachUidMatch || coachEmailMatch) {
                    const isFM = Boolean(cData.isFitnessManager);
                    role = isFM ? 'fitness_manager' : 'coach';
                    if (cData.name) initialName = cData.name;
                    if (cData.coachId) coachId = cData.coachId;
                    matchedExistingData = {
                      ...matchedExistingData,
                      isFitnessManager: isFM,
                      jobTitle: isFM ? 'Fitness Manager' : 'Coach',
                      department: 'Fitness',
                      ...(cData.phone ? { phone: cData.phone } : {}),
                      ...(cData.branch ? { branch: cData.branch } : {}),
                    };
                    if (cData.userId !== userId) {
                      try { await updateDoc(doc(db, 'coaches', matchedCoachDoc.id), { userId }); } catch {}
                    }
                  }
                }
              } catch (cLookupErr) {
                console.warn("Could not check coaches collection during user creation:", cLookupErr);
              }
            }

            // Phone match lookup in users and clients
            if (firebaseUser.phoneNumber) {
              const phoneDigits = firebaseUser.phoneNumber.replace(/\D/g, '').slice(-9);
              try {
                const allUsersSnap = await getDocs(collection(db, 'users'));
                const phoneMatch = allUsersSnap.docs.find(d => {
                  const uPhone = String(d.data().phone || '').replace(/\D/g, '').slice(-9);
                  return uPhone && uPhone === phoneDigits;
                });
                if (phoneMatch) {
                  const pData = phoneMatch.data();
                  matchedExistingData = { ...matchedExistingData, ...pData };
                  role = (pData.role as UserRole) || role;
                  if (pData.name) initialName = pData.name;
                  if (pData.coachId) coachId = pData.coachId;
                  if (pData.clientRecordId) clientRecordId = pData.clientRecordId;
                  const batch = writeBatch(db);
                  allUsersSnap.docs.filter(d => {
                    const uPhone = String(d.data().phone || '').replace(/\D/g, '').slice(-9);
                    return uPhone && uPhone === phoneDigits && d.id !== userId;
                  }).forEach(d => batch.delete(d.ref));
                  await batch.commit();
                }

                // If still client, check clients collection using indexed phone queries (never scan full collection)
                if (role === 'client' && !clientRecordId) {
                  let clientMatch: any = null;
                  const normPhone = normalizeEgyptPhone(firebaseUser.phoneNumber);
                  if (normPhone) {
                    const normSnap = await getDocs(query(collection(db, 'clients'), where('normalized_phone', '==', normPhone), limit(1)));
                    if (!normSnap.empty) clientMatch = normSnap.docs[0];
                  }
                  if (!clientMatch) {
                    const variants = getEgyptPhoneVariants(firebaseUser.phoneNumber).slice(0, 10);
                    if (variants.length > 0) {
                      const varSnap = await getDocs(query(collection(db, 'clients'), where('phone', 'in', variants), limit(1)));
                      if (!varSnap.empty) clientMatch = varSnap.docs[0];
                    }
                  }
                  if (clientMatch) {
                    const cData = clientMatch.data();
                    clientRecordId = cData.memberId || clientMatch.id;
                    clientDocId = clientMatch.id;
                    if (cData.name) initialName = cData.name;
                    await updateDoc(doc(db, 'clients', clientMatch.id), { portalUserId: userId });
                  }
                }
              } catch (phoneErr) {
                console.warn("Could not check phone match during user creation:", phoneErr);
              }
            }

            // Member synthetic email resolution fallback: member-{id}@{tenant}...
            if (!clientRecordId && firebaseUser.email) {
              const memberEmailMatch = firebaseUser.email.match(/^member-([a-z0-9_-]+)@/i);
              if (memberEmailMatch && memberEmailMatch[1]) {
                const extractedMemberId = memberEmailMatch[1];
                clientRecordId = extractedMemberId;
                try {
                  const idVariants = getMemberCodeSearchVariants(extractedMemberId);
                  let matchedClient: any = null;
                  if (idVariants.length > 0) {
                    const midSnap = await getDocs(query(collection(db, 'clients'), where('memberId', 'in', idVariants), limit(1)));
                    if (!midSnap.empty) {
                      matchedClient = midSnap.docs[0];
                    } else {
                      const bcSnap = await getDocs(query(collection(db, 'clients'), where('barcode', 'in', idVariants), limit(1)));
                      if (!bcSnap.empty) matchedClient = bcSnap.docs[0];
                    }
                  }
                  if (matchedClient) {
                    clientDocId = matchedClient.id;
                    clientRecordId = matchedClient.data().memberId || extractedMemberId;
                    if (matchedClient.data().name) initialName = matchedClient.data().name;
                    await updateDoc(doc(db, 'clients', matchedClient.id), { portalUserId: userId });
                  }
                } catch (cErr) {
                  console.warn("Could not match member client doc:", cErr);
                }
              }
            }

            const newUser: User = {
              ...(matchedExistingData as Partial<User>),
              id: userId,
              name: initialName,
              email: firebaseUser.email || matchedExistingData.email || '',
              phone: firebaseUser.phoneNumber || matchedExistingData.phone || '',
              role: role,
              isPending: false,
              authActivated: true,
            };
            if (clientRecordId) newUser.clientRecordId = clientRecordId;
            if (clientDocId) newUser.clientDocId = clientDocId;
            if (coachId) newUser.coachId = coachId;

            await setDoc(userDocRef, newUser, { merge: true });
            setCurrentUser(newUser);
            setAuthError(null);
          }

          // Ensure a persistent device session token is stored only on mobile/PWA/native devices
          if (isMobileDevice()) {
            issueMobileDeviceToken(firebaseUser);
          }
        } catch (error: any) {
          console.error("Error fetching user doc:", error);
          setAuthError(`[Firestore Auth Error] ${error.code || 'UNKNOWN'}: ${error.message || String(error)}`);
          // If we fail to load or update the user document, we shouldn't consider the user fully logged in
          setCurrentUser(null);
        }
      } else {
        // If Firebase Auth storage was cleared on a mobile WebView/PWA, automatically restore from saved device session
        if (!mobileRestoreAttemptedRef.current && isMobileDevice()) {
          mobileRestoreAttemptedRef.current = true;
          const savedSession = getSavedMobileAuthSession();
          if (savedSession) {
            try {
              // 1. Try server-issued mobile session token exchange first
              if (savedSession.token) {
                const res = await fetch('/api/auth/mobile-restore', {
                  method: 'POST',
                  headers: {
                    'Content-Type': 'application/json',
                    'x-tenant-id': getTenantId(),
                  },
                  body: JSON.stringify({ mobileToken: savedSession.token }),
                });
                if (res.ok) {
                  const data = await res.json();
                  if (data?.customToken) {
                    await signInWithCustomAuthToken(data.customToken);
                    return; // onAuthStateChanged will immediately fire with the restored user
                  }
                } else if (res.status === 401 || res.status === 403) {
                  clearMobileAuthSession();
                }
              }

              // 2. Fallback: re-authenticate silently if email & password were saved in native device storage
              if (savedSession.email && savedSession.password) {
                await signInWithEmail(savedSession.email, savedSession.password);
                return; // onAuthStateChanged will immediately fire with the restored user
              }
            } catch (restoreErr) {
              console.warn('[Auth] Silent mobile session restore failed:', restoreErr);
            }
          }
        }
        setCurrentUser(null);
        setAuthError(null);
      }
      clearTimeout(safetyTimeout);
      setIsAuthReady(true);
    });
    return () => {
      active = false;
      clearTimeout(safetyTimeout);
      unsubscribe();
    };
  }, []);

  // Presence heartbeat (throttled to 5 min and only while tab is visible to reduce write/read churn)
  useEffect(() => {
    if (!currentUser?.id) return;
    const updatePresence = async () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      try {
        await updateDoc(doc(db, 'users', currentUser.id), { lastSeen: new Date().toISOString() });
      } catch { /* silent */ }
    };
    updatePresence();
    const interval = setInterval(updatePresence, 5 * 60 * 1000);
    return () => clearInterval(interval);
  }, [currentUser?.id]);

  // Users listener
  useEffect(() => {
    if (!currentUser?.id || currentUser.role === 'client') return;

    // Do not subscribe to these CRM listeners when running in Platform Super Admin mode
    const isSuperAdminMode = window.location.hostname.startsWith('superadmin.') || 
                             window.location.pathname === '/superadmin';
    if (isSuperAdminMode) return;

    const staffRoles = ['crm_admin', 'super_admin', 'admin', 'owner', 'manager', 'sales_manager', 'fitness_manager', 'studio_manager', 'sgf_owner', 'front_desk', 'reception', 'frontdesk', 'staff', 'rep', 'sales', 'coach', 'instructor', 'trainer', 'nutritionist', 'kitchen', 'support', 'ops'];
    const usersQuery = query(collection(db, 'users'), where('role', 'in', staffRoles));
    let lastUsersSig = '';

    const unsubscribe = onSnapshot(usersQuery, (snapshot) => {
      const allFetched = snapshot.docs.map(docSnap => {
        const raw = docSnap.data();
        const hasStoredId = 'id' in raw && raw.id !== undefined && raw.id !== null && raw.id !== '';
        const isRedgitsUnactivated =
          (docSnap.id.startsWith('redgits-') || raw.sourceSystem === 'RedGITS_v17.12') &&
          !raw.authActivated &&
          !raw.lastSeen &&
          raw.isPending !== false;
        const isPending = raw.isPending === true || !hasStoredId || isRedgitsUnactivated;
        return {
          ...(raw as User),
          id: (raw.id || docSnap.id) as UserId,
          isPending,
          _hasStoredId: hasStoredId && !isRedgitsUnactivated,
        };
      });
      const staffUsers = allFetched.filter(u => 
        ['crm_admin', 'super_admin', 'admin', 'manager', 'fitness_manager', 'rep', 'coach', 'trainer'].includes(u.role)
      );

      // Avoid re-rendering the entire CRM when only notification state or sub-minute presence changes
      const nextSig = staffUsers
        .map(u => {
          const seenBucket = u.lastSeen ? Math.floor((Date.parse(u.lastSeen) || 0) / (5 * 60 * 1000)) : 0;
          return `${u.id}:${u.name}:${u.email}:${u.role}:${u.status || ''}:${(u as any).archivedAt || ''}:${u.branch || ''}:${((u as any).allowedBranches || []).join(',')}:${u.department || ''}:${(u as any).managedBy || ''}:${(u as any).assignedCoachId || ''}:${(u as any).lastLoginAt || ''}:${u.isPending}:${u._hasStoredId}:${(u as any).showInRotator ?? ''}:${u.permissionTemplateId || ''}:${JSON.stringify((u as any).permissions || {})}:${seenBucket}`;
        })
        .sort()
        .join('|');

      if (nextSig === lastUsersSig) return;
      lastUsersSig = nextSig;

      const allUsersData = staffUsers.map(d => {
        const { _hasStoredId, ...user } = d;
        return { user: user as User, hasStoredId: Boolean(_hasStoredId) };
      });
      const emailMap = new Map<string, { user: User; hasStoredId: boolean }>();
      allUsersData.forEach(({ user, hasStoredId }) => {
        const rawEmail = (user.email || '').trim().toLowerCase();
        const emailKey = rawEmail || `id:${user.id}`;
        const existing = emailMap.get(emailKey);
        if (!existing || (hasStoredId && !existing.hasStoredId)) {
          emailMap.set(emailKey, { user, hasStoredId });
        }
      });
      setAllUsers(allUsersData.map(e => e.user));
      setUsers(Array.from(emailMap.values()).map(e => e.user));
    }, (error) => {
      console.error('Error in users onSnapshot:', error);
    });

    return () => unsubscribe();
  }, [currentUser?.id, currentUser?.role]);

  // Pending accounts + password reset requests listeners (admin/manager only)
  useEffect(() => {
    if (!currentUser) return;
    const role = currentUser.role;
    if (role !== 'manager' && role !== 'admin' && role !== 'super_admin' && role !== 'crm_admin') return;

    // Do not subscribe to these CRM listeners when running in Platform Super Admin mode
    const isSuperAdminMode = window.location.hostname.startsWith('superadmin.') || 
                             window.location.pathname === '/superadmin';
    if (isSuperAdminMode) return;

    const unsubPending = onSnapshot(
      query(collection(db, 'pendingAccounts'), where('status', '==', 'pending')),
      (snap) => {
        const list = snap.docs.map(d => ({ ...d.data(), id: d.id } as PendingAccount));
        list.sort((a, b) => (b.requestedAt || '').localeCompare(a.requestedAt || ''));
        setPendingAccounts(list);
      },
      (err) => console.error('Firestore Error (pendingAccounts listener):', err.code, err.message)
    );

    const unsubResets = onSnapshot(
      query(collection(db, 'passwordResetRequests'), where('status', '==', 'pending')),
      (snap) => {
        const list = snap.docs.map(d => ({ ...d.data(), id: d.id } as PasswordResetRequest));
        list.sort((a, b) => (b.requestedAt || '').localeCompare(a.requestedAt || ''));
        setPasswordResetRequests(list);
      },
      (err) => console.error('Firestore Error (passwordResetRequests listener):', err.code, err.message)
    );

    return () => { unsubPending(); unsubResets(); };
  }, [currentUser?.id, currentUser?.role]);

  const logout = async () => {
    setPreviewRole(null);
    clearMobileAuthSession();
    await logOut();
  };
  const refreshUserData = async () => {
    const user = auth.currentUser;
    if (!user) return;
    try {
      const userDocRef = doc(db, 'users', user.uid);
      const userDoc = await getDoc(userDocRef);
      if (userDoc.exists()) {
        const userData = userDoc.data() as User;
        userData.id = user.uid as UserId;
        setCurrentUser(userData);
      }
    } catch (err) {
      console.warn("Could not refresh user data:", err);
    }
  };
  const updateBranding = async (_updates: Partial<BrandingSettings>) => {};

  const loginWithEmailFn = async (email: string, password: string) => {
    await signInWithEmail(email, password);
    if (isMobileDevice()) {
      saveMobileAuthSession({
        email: email.trim().toLowerCase(),
        password,
        tenantId: getTenantId(),
      });
    }
  };

  const loginWithCoachId = async (coachIdOrName: string, password: string) => {
    const term = coachIdOrName.trim();
    const tenantId = getTenantId();
    const triedEmails = new Set<string>();
    let sawAuthCredentialFailure = false;

    // Fast-path: If the user entered an email directly, try client-side signInWithEmail first
    if (term.includes('@')) {
      const directLower = term.toLowerCase();
      triedEmails.add(directLower);
      try {
        await signInWithEmail(directLower, password);
        if (isMobileDevice()) {
          saveMobileAuthSession({
            email: directLower,
            coachId: term,
            password,
            tenantId,
          });
        }
        return;
      } catch (err: any) {
        if (err?.code === 'auth/user-disabled') {
          throw err;
        }
        if (err?.code === 'auth/wrong-password' || err?.code === 'auth/invalid-credential') {
          sawAuthCredentialFailure = true;
          // Fall through: term might be an emailAliases entry (e.g. ahmed@inzan.com -> ahmedtarek@inzan.com or real Gmail)
        }
      }
    }

    let candidateEmails: string[] = [];

    // 1. On INZAN (Cloudflare Pages + Worker): resolve via https://db.inzanathletics.com/api/staff/resolve-identifier
    if (isInzanWorkerAuthEnabled()) {
      try {
        const workerRes = await resolveStaffLoginViaWorker(term);
        if (workerRes.archived) {
          throw new Error(
            workerRes.error ||
              'This staff account has been archived. Contact an administrator to restore access.'
          );
        }
        if (workerRes.ok && workerRes.email) {
          candidateEmails.push(workerRes.email.trim().toLowerCase());
          if (Array.isArray(workerRes.fallbackEmails)) {
            for (const alias of workerRes.fallbackEmails) {
              const cleanAlias = String(alias || '').trim().toLowerCase();
              if (cleanAlias && cleanAlias.includes('@')) {
                candidateEmails.push(cleanAlias);
              }
            }
          }
        }
      } catch (workerErr: any) {
        if (workerErr?.message && String(workerErr.message).toLowerCase().includes('archived')) {
          throw workerErr;
        }
      }
    }

    // 2. Non-Worker backend API fallback (/api/coach/resolve-email when hosted behind Express server)
    if (candidateEmails.length === 0 && !isInzanWorkerAuthEnabled()) {
      try {
        const res = await fetch(`/api/coach/resolve-email?tenant=${tenantId}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-tenant-id': tenantId,
          },
          body: JSON.stringify({ term, tenantId, password }),
        });
        const contentType = res.headers.get('content-type') || '';
        if (res.ok && contentType.includes('application/json')) {
          const data = await res.json();
          if (data?.email) candidateEmails.push(String(data.email).trim().toLowerCase());
        } else if (
          res.status !== 404 &&
          res.status !== 405 &&
          contentType.includes('application/json')
        ) {
          const errData = await res.json().catch(() => ({}));
          if (errData?.error) throw new Error(errData.error);
        }
      } catch (apiErr: any) {
        if (apiErr?.message && !String(apiErr.message).toLowerCase().includes('fetch')) {
          // Ignore network/404 static errors and try Firestore coaches/users lookup below
        }
      }
    }

    // 3. Direct Firestore / D1 collection fallback (checks primary email, emailAliases, STAFF-XXX, COACH-XXX, primary & secondary phone)
    if (candidateEmails.length === 0) {
      const [coachesSnap, usersSnap] = await Promise.all([
        getDocs(collection(db, 'coaches')).catch(() => null),
        getDocs(collection(db, 'users')).catch(() => null),
      ]);
      const coachRecords: StaffCandidateRecord[] = coachesSnap
        ? coachesSnap.docs.map((d) => ({ ...(d.data() as any), id: d.id }))
        : [];
      const userRecords: StaffCandidateRecord[] = usersSnap
        ? usersSnap.docs.map((d) => ({ ...(d.data() as any), id: d.id }))
        : [];

      const localResolved = resolveStaffLoginCandidate(term, {
        users: userRecords,
        coaches: coachRecords,
      });
      if (localResolved.archivedMatchOnly) {
        throw new Error(
          'This staff account has been archived. Contact an administrator to restore access.'
        );
      }
      if (localResolved.matched && localResolved.candidate) {
        candidateEmails.push(localResolved.candidate.email);
        candidateEmails.push(...localResolved.candidate.fallbackEmails);
      }
    }

    const uniqueEmailsToTry = Array.from(new Set(candidateEmails)).filter(
      (e) => e && !triedEmails.has(e)
    );

    if (uniqueEmailsToTry.length === 0) {
      if (sawAuthCredentialFailure) {
        throw new Error('Incorrect password. Please check and try again.');
      }
      throw new Error(
        'Phone number, Staff/Coach ID, or Email not found. Please check and try again.'
      );
    }

    let lastAuthErr: any = null;
    for (const targetEmail of uniqueEmailsToTry) {
      triedEmails.add(targetEmail);
      try {
        await signInWithEmail(targetEmail, password);
        if (isMobileDevice()) {
          saveMobileAuthSession({
            email: targetEmail,
            coachId: term,
            password,
            tenantId,
          });
        }
        return;
      } catch (authErr: any) {
        lastAuthErr = authErr;
        if (authErr?.code === 'auth/too-many-requests' || authErr?.code === 'auth/user-disabled') {
          throw authErr;
        }
      }
    }

    if (
      sawAuthCredentialFailure ||
      lastAuthErr?.code === 'auth/wrong-password' ||
      lastAuthErr?.code === 'auth/invalid-credential'
    ) {
      throw new Error('Incorrect password. Please check and try again.');
    }
    if (lastAuthErr) {
      throw lastAuthErr;
    }
    throw new Error('Incorrect password. Please check and try again.');
  };

  const loginWithMemberId = async (memberId: string, password: string, selectedMemberId?: string): Promise<{ success?: boolean; requiresProfileSelection?: boolean; profiles?: any[]; parentPhone?: string }> => {
    const term = memberId.trim();
    const cleanId = term.toLowerCase().replace(/^mem-/, '');
    const tenantId = getTenantId();

    let wrongPasswordEncountered = false;

    const isPhoneNumber = /^(\+?20|0)?1[0125][0-9]{8}$/.test(cleanId) || (cleanId.length >= 10 && /^\d+$/.test(cleanId));

    // Only try deterministic email patterns if it's NOT a phone number and no specific child profile is requested
    if (!selectedMemberId && !isPhoneNumber) {
      const candidateEmails = [
        getMemberEmail(cleanId),
        `member-${cleanId}@${tenantId}-member.local`,
        `member-${cleanId}@${tenantId}.mitrixo-member.local`,
        `member-${cleanId}@strike-member.local`,
        `member-${cleanId}@strike.mitrixo-member.local`,
      ];
      const uniqueCandidates = [...new Set(candidateEmails)];

      for (const email of uniqueCandidates) {
        try {
          await signInWithEmail(email, password);
          if (isMobileDevice()) {
            saveMobileAuthSession({
              email,
              memberId: term,
              password,
              tenantId,
            });
          }
          return { success: true };
        } catch (err: any) {
          if (err?.code === 'auth/wrong-password') {
            wrongPasswordEncountered = true;
          }
        }
      }
    }

    // Fall through to server-side resolve-email with multi-profile family support
    try {
      const res = await fetch(`/api/member/resolve-email?tenant=${tenantId}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-tenant-id': tenantId
        },
        body: JSON.stringify({ memberId: term, tenantId, password, selectedMemberId })
      });

      if (res.ok) {
        const data = await res.json();

        // Multi-child profile selection needed
        if (data.requiresProfileSelection && Array.isArray(data.profiles)) {
          return {
            requiresProfileSelection: true,
            profiles: data.profiles,
            parentPhone: data.parentPhone
          };
        }

        if (data.email) {
          try {
            await signInWithEmail(data.email, password);
            if (isMobileDevice()) {
              saveMobileAuthSession({
                email: data.email,
                memberId: selectedMemberId || term,
                password,
                tenantId,
              });
            }
            return { success: true };
          } catch (serverAuthErr: any) {
            if (serverAuthErr?.code === 'auth/wrong-password' || serverAuthErr?.code === 'auth/invalid-credential') {
              throw new Error('Incorrect password. Please check and try again.');
            }
          }
        }
      }
    } catch (resolveErr: any) {
      if (resolveErr.message && resolveErr.message.includes('Incorrect password')) {
        throw resolveErr;
      }
    }

    if (wrongPasswordEncountered) {
      throw new Error('Incorrect password. Please check and try again.');
    }

    throw new Error('Member ID or phone not found. Please check your details or contact the front desk.');
  };

  const createCoachAccount = async (name: string, email: string, branch?: string) => {
    const coachId = await generateCoachId();
    const uid = await createFirebaseUser(email, '12345678');
    const newUser: User = {
      id: uid,
      name,
      email,
      role: 'coach',
      coachId,
    };
    if (branch) newUser.branch = branch;
    await setDoc(doc(db, 'users', uid), newUser);
    return { uid, coachId };
  };

  const createClientAccount = useCallback(async (clientId: string, memberId: string, clientName: string, phone?: string) => {
    const cleanMemberId = String(memberId || clientId).replace(/^#/, '').trim();
    const email = getMemberEmail(cleanMemberId);
    const uid = await createFirebaseUser(email, '12345678');
    const newUser: User = {
      id: uid,
      name: clientName,
      email,
      role: 'client',
      clientRecordId: cleanMemberId,
      clientDocId: clientId,
      ...(phone ? { phone } : {}),
      mustChangePassword: true,
    };
    await setDoc(doc(db, 'users', uid), newUser, { merge: true });
    // Update the client record to flag portal access
    await updateDoc(doc(db, 'clients', clientId), { portalUserId: uid });
    return { uid };
  }, []);

  const resetClientPortalPassword = async (
    clientId: string,
    memberId: string,
    clientName: string,
    portalUserId?: string,
    phone?: string
  ): Promise<{ uid: string }> => {
    const cleanMemberId = String(memberId || clientId).replace(/^#/, '').trim();
    const email = getMemberEmail(cleanMemberId);
    const currentUid = auth.currentUser?.uid;
    const safeTargetUserId = portalUserId && portalUserId !== currentUid ? portalUserId : undefined;
    const token = await auth.currentUser?.getIdToken();

    if (token) {
      try {
        const res = await fetch('/api/tenant/reset-user-password', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            targetUserId: safeTargetUserId,
            email,
            name: clientName,
            clientId,
            memberId: cleanMemberId,
            phone,
          }),
        });
        if (res.ok) {
          const data = await res.json().catch(() => ({}));
          const resolvedUid = data?.uid || safeTargetUserId;
          if (resolvedUid && resolvedUid !== currentUid) {
            await setDoc(
              doc(db, 'users', resolvedUid),
              {
                id: resolvedUid,
                name: clientName,
                email,
                role: 'client',
                clientRecordId: cleanMemberId,
                clientDocId: clientId,
                ...(phone ? { phone } : {}),
                mustChangePassword: true,
              },
              { merge: true }
            );
            await updateDoc(doc(db, 'clients', clientId), { portalUserId: resolvedUid });
            return { uid: resolvedUid };
          }
        }
      } catch (err) {
        console.warn('[Auth] Server reset-user-password fallback:', err);
      }
    }

    // Fallback: create or recover the member portal account with default password '12345678'
    return createClientAccount(clientId, cleanMemberId, clientName, phone);
  };

  const submitSignUpRequest = async (name: string, email: string, role: UserRole, message?: string) => {
    // These reads require auth — unauthenticated callers (login page) won't have
    // permission, so we wrap them and skip the guard rather than blocking the request.
    try {
      const q = query(collection(db, 'users'), where('email', '==', email));
      const snap = await getDocs(q);
      if (!snap.empty) throw new Error('An account with this email already exists.');
    } catch (err: any) {
      if (err?.message?.includes('already exists')) throw err; // re-throw our own error
      // else: permission denied for unauthenticated user — skip and proceed
    }
    try {
      const pendingQ = query(collection(db, 'pendingAccounts'), where('email', '==', email), where('status', '==', 'pending'));
      const pendingSnap = await getDocs(pendingQ);
      if (!pendingSnap.empty) throw new Error('A pending request for this email already exists.');
    } catch (err: any) {
      if (err?.message?.includes('already exists')) throw err; // re-throw our own error
      // else: permission denied — skip and proceed
    }
    await addDoc(collection(db, 'pendingAccounts'), {
      name,
      email,
      role,
      message: message || '',
      requestedAt: new Date().toISOString(),
      status: 'pending',
    });
  };

  const approveSignUpRequest = async (id: string, pending: PendingAccount) => {
    const uid = await createFirebaseUser(pending.email, '12345678');
    const newUser: User = {
      id: uid,
      name: pending.name,
      email: pending.email,
      role: pending.role,
    };
    if (pending.role === 'coach') {
      const coachId = await generateCoachId();
      newUser.coachId = coachId;
    }
    await setDoc(doc(db, 'users', uid), newUser);
    await deleteDoc(doc(db, 'pendingAccounts', id));
  };

  const denySignUpRequest = async (id: string) => {
    await updateDoc(doc(db, 'pendingAccounts', id), { status: 'denied' });
    await deleteDoc(doc(db, 'pendingAccounts', id));
  };

  const submitPasswordResetRequest = async (email: string, name?: string) => {
    // Rate-limit: block duplicate pending requests for the same email.
    // Wrapped in try/catch because unauthenticated callers (login page) lack
    // read permission on this collection — in that case we skip the guard and
    // just allow the write through.
    try {
      const existingQ = query(
        collection(db, 'passwordResetRequests'),
        where('email', '==', email),
        where('status', '==', 'pending')
      );
      const existingSnap = await getDocs(existingQ);
      if (!existingSnap.empty) {
        throw new Error('A password reset request for this email is already pending admin approval. Please wait for it to be processed.');
      }
    } catch (err: any) {
      // Re-throw our own duplicate error; swallow Firestore permission errors
      if (err?.message?.includes('pending admin approval')) throw err;
    }
    await addDoc(collection(db, 'passwordResetRequests'), {
      email,
      name: name || '',
      requestedAt: new Date().toISOString(),
      status: 'pending',
    });
  };
  const submitMemberPasswordResetRequest = async (memberId: string, phone: string) => {
    // Server-side flow: resolves the account, verifies the phone number,
    // rate-limits duplicate pending requests, and creates the request doc.
    const res = await fetch('/api/member/request-password-reset', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ memberId: memberId.trim(), phone: phone.trim() })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || 'Failed to submit password reset request. Please try again.');
    }
  };

  const approvePasswordResetRequest = async (id: string, email: string) => {
    const emailClean = email.trim().toLowerCase();
    let targetUserDoc: any = null;
    try {
      const qExact = query(collection(db, 'users'), where('email', '==', email.trim()));
      const snapExact = await getDocs(qExact);
      if (!snapExact.empty) {
        targetUserDoc = snapExact.docs[0];
      } else {
        const allUsersSnap = await getDocs(collection(db, 'users'));
        targetUserDoc =
          allUsersSnap.docs.find((d) => String(d.data()?.email || '').trim().toLowerCase() === emailClean) ||
          null;
      }
    } catch {
      // continue to fallback
    }

    let serverResetSucceeded = false;
    if (targetUserDoc && auth.currentUser) {
      try {
        const token = await auth.currentUser.getIdToken();
        const res = await fetch('/api/tenant/reset-user-password', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ targetUserId: targetUserDoc.id }),
        });
        if (res.ok) {
          serverResetSucceeded = true;
        }
      } catch (err) {
        console.warn('[Auth] Admin password reset endpoint unavailable, falling back to email:', err);
      }
    }

    if (!serverResetSucceeded) {
      const isSyntheticEmail = emailClean.endsWith('.local') || emailClean.endsWith('@inzan.com');
      if (isSyntheticEmail) {
        throw new Error(
          'This account uses an internal/fake email address, so a reset link cannot be emailed. Use the Admin "Force Reset (12345678)" button when the backend reset API is online.'
        );
      }
      await sendPasswordReset(email.trim());
    }

    // Mark mustChangePassword so the force-change dialog appears on next login
    if (targetUserDoc) {
      try {
        await updateDoc(targetUserDoc.ref, { mustChangePassword: true });
      } catch { /* silent */ }
    }

    await deleteDoc(doc(db, 'passwordResetRequests', id));
  };

  const denyPasswordResetRequest = async (id: string) => {
    await deleteDoc(doc(db, 'passwordResetRequests', id));
  };

  const updateUser = async (id: UserId, updates: Partial<User>) => {
    const currentName = users.find(u => u.id === id)?.name;
    await userService.updateUser(id, updates, currentName);
    if (currentUser && id === currentUser.id) {
      setCurrentUser(prev => prev ? { ...prev, ...updates } : prev);
    }
  };

  const archiveUser = async (id: UserId, reason?: string) => {
    const canManageStaff =
      isSuperUser ||
      currentUser?.role === 'admin' ||
      currentUser?.role === 'crm_admin' ||
      currentUser?.role === 'super_admin' ||
      /general\s*manager|ceo|owner/i.test(String((currentUser as any)?.jobTitle || ''));
    if (!canManageStaff) {
      throw new Error('Unauthorized');
    }
    const target = users.find(u => u.id === id);
    if (target && isSuperAdmin(target.role)) throw new Error('Cannot archive a super user account.');
    await userService.archiveUser(
      id,
      { id: currentUser?.id, name: currentUser?.name, email: currentUser?.email },
      target?.name,
      reason
    );
  };

  const restoreUser = async (id: UserId) => {
    const canManageStaff =
      isSuperUser ||
      currentUser?.role === 'admin' ||
      currentUser?.role === 'crm_admin' ||
      currentUser?.role === 'super_admin' ||
      /general\s*manager|ceo|owner/i.test(String((currentUser as any)?.jobTitle || ''));
    if (!canManageStaff) {
      throw new Error('Unauthorized');
    }
    const target = users.find(u => u.id === id);
    await userService.restoreUser(id, target?.name);
  };

  const getStaffHistorySummary = async (user: Partial<User> & { id: string }) => {
    return userService.getStaffHistorySummary(user);
  };

  const deleteUser = async (id: UserId) => {
    const canDeleteStaff =
      isSuperUser ||
      currentUser?.role === 'admin' ||
      currentUser?.role === 'crm_admin' ||
      currentUser?.role === 'super_admin' ||
      /general\s*manager|ceo|owner/i.test(String((currentUser as any)?.jobTitle || ''));
    if (!canDeleteStaff) throw new Error("Unauthorized");
    const user = users.find(u => u.id === id);
    if (user && isSuperAdmin(user.role)) throw new Error("Cannot delete a super user account.");
    await userService.deleteUser(id, user?.name, user);
  };

  const inviteUser = async (email: string, role: UserRole, displayName?: string, phone?: string, permissionTemplateId?: string, options?: userService.InviteUserOptions) => {
    await userService.inviteUser(email, role, displayName, phone, permissionTemplateId, options);
  };

  const activatePendingUser = async (pendingDocId: string, email: string, role: UserRole, name: string) => {
    await activatePendingUserService(pendingDocId, email, role, name);
  };

  /**
   * Allows the currently signed-in user to change their own password.
   * Requires re-authentication first (Firebase security requirement).
   */
  const changeMyPassword = async (currentPassword: string, newPassword: string) => {
    const user = auth.currentUser;
    if (!user || !user.email) throw new Error('No authenticated user found.');
    // Re-authenticate before changing password (Firebase requires this)
    const credential = EmailAuthProvider.credential(user.email, currentPassword);
    await reauthenticateWithCredential(user, credential);
    await fbUpdatePassword(user, newPassword);
    if (Boolean((currentUser as any)?.recoveryPinSet) && user.refreshToken && isInzanWorkerAuthEnabled()) {
      user
        .getIdToken(true)
        .then((tok) => syncStaffRecoverySessionViaWorker(tok, user.refreshToken))
        .catch(() => {});
    }
    if (isMobileDevice()) {
      saveMobileAuthSession({
        email: user.email,
        password: newPassword,
        tenantId: getTenantId(),
      });
    }
  };

  /** Called from the ForcePasswordChangeDialog — tries reauth with default pwd then updates */
  const completeForcedPasswordChange = async (newPassword: string) => {
    const user = auth.currentUser;
    if (!user || !user.email) throw new Error('No authenticated user found.');
    // Try default password first; if user already changed it via email link this will fail gracefully
    try {
      const cred = EmailAuthProvider.credential(user.email, '12345678');
      await reauthenticateWithCredential(user, cred);
    } catch {
      // User may have already signed in via a reset link — current session is fresh enough
    }
    await fbUpdatePassword(user, newPassword);
    if (isMobileDevice()) {
      saveMobileAuthSession({
        email: user.email,
        password: newPassword,
        tenantId: getTenantId(),
      });
    }
    // Force token refresh so Firestore gets the new token before we write
    const refreshedTok = await user.getIdToken(true);
    if (Boolean((currentUser as any)?.recoveryPinSet) && user.refreshToken && isInzanWorkerAuthEnabled()) {
      syncStaffRecoverySessionViaWorker(refreshedTok, user.refreshToken).catch(() => {});
    }
    try {
      await updateDoc(doc(db, 'users', user.uid), {
        mustChangePassword: false,
        updatedAt: new Date().toISOString()
      });
    } catch (dbErr: any) {
      console.warn('[Auth] Direct updateDoc failed, trying setDoc merge:', dbErr);
      try {
        await setDoc(doc(db, 'users', user.uid), {
          mustChangePassword: false,
          updatedAt: new Date().toISOString()
        }, { merge: true });
      } catch (dbErr2) {
        console.warn('[Auth] setDoc merge also failed:', dbErr2);
      }
    }
    setCurrentUser(prev => prev ? { ...prev, mustChangePassword: false } : prev);
  };

  /** Update current user's own profile (name / avatar) */
  const updateMyProfile = async (updates: { photoURL?: string; name?: string }) => {
    const user = auth.currentUser;
    if (!user) throw new Error('No authenticated user.');
    await updateDoc(doc(db, 'users', user.uid), updates);
    setCurrentUser(prev => prev ? { ...prev, ...updates } : prev);
  };

  const runExistingUsersMigration = async (): Promise<{ membersMigrated: number; coachesMigrated: number; errors: string[] }> => {
    let membersMigrated = 0;
    let coachesMigrated = 0;
    const errors: string[] = [];

    try {
      const [usersSnap, clientsSnap, coachesSnap] = await Promise.all([
        getDocs(collection(db, 'users')),
        getDocs(query(collection(db, 'clients'), where('status', 'in', ['Active', 'Nearly Expired', 'Hold']))),
        getDocs(collection(db, 'coaches'))
      ]);

      const usersList = usersSnap.docs.map(d => d.data() as User);
      const activeMembers = clientsSnap.docs
        .map(d => ({ ...d.data(), id: d.id } as Client))
        .filter(c => c.memberId && c.status === 'Active');

      for (const client of activeMembers) {
        const hasAccount = usersList.some(u => u.clientRecordId === client.memberId);
        if (!hasAccount) {
          try {
            await createClientAccount(client.id, client.memberId!, client.name, client.phone);
            membersMigrated++;
          } catch (err: any) {
            errors.push(`Member ${client.name} (${client.memberId}): ${err.message || String(err)}`);
          }
        }
      }

      const coachesList = coachesSnap.docs
        .map(d => ({ ...d.data(), id: d.id } as Coach))
        .filter(c => c.active);

      for (const coach of coachesList) {
        const hasAccount = usersList.some(u => u.role === 'coach' && (u.name?.toLowerCase() === coach.name.toLowerCase() || u.coachId === coach.id));
        if (!hasAccount) {
          try {
            const tenantPrefix = getTenantId() || 'mitrixogymcrm';
            const email = `${tenantPrefix}-coach-${coach.name.toLowerCase().replace(/[^a-z0-9]/g, '')}@mitrixogymcrm-coach.local`;
            const uid = await createFirebaseUser(email, '12345678');
            const newUser: User = {
              id: uid,
              name: coach.name,
              email,
              role: 'coach',
              coachId: coach.id.startsWith('COACH-') ? coach.id : await generateCoachId(),
              mustChangePassword: true
            };
            await setDoc(doc(db, 'users', uid), newUser);
            await updateDoc(doc(db, 'coaches', coach.id), { userId: uid });
            coachesMigrated++;
          } catch (err: any) {
            errors.push(`Coach ${coach.name}: ${err.message || String(err)}`);
          }
        }
      }
    } catch (err: any) {
      errors.push(`Migration failed: ${err.message || String(err)}`);
    }

    return { membersMigrated, coachesMigrated, errors };
  };

  const registerFreeUser = async (
    email: string,
    password: string,
    profileData: {
      name: string;
      phone: string;
      age?: string;
      gender?: string;
      height?: number;
      weight?: number;
      activityLevel?: string;
      workoutTimes?: string[];
      fitnessTarget?: string;
    }
  ) => {
    // 1. Create firebase user auth
    // Wait, createFirebaseUser sets a password and creates the user, but we'll use standard createUserWithEmailAndPassword here if we can,
    // or just the same flow as createClientAccount but capturing password.
    // Let's implement it inside the hook directly.
    signupInProgressRef.current = true;
    try {
      const { createUserWithEmailAndPassword, updateProfile } = await import('firebase/auth');
      const userCred = await createUserWithEmailAndPassword(auth, email, password);
      await updateProfile(userCred.user, { displayName: profileData.name });

      const uid = userCred.user.uid;
      let idToken = '';
      try {
        idToken = await userCred.user.getIdToken();
      } catch (tokErr) {
        console.warn('[SignUp] Could not fetch initial ID token:', tokErr);
      }

      // 2. Allocate the next subsequent available plain-numeric Member ID (e.g. 5640)
      //    Prefer server Admin SDK allocator (scans occupied IDs across RedGITS/imports);
      //    fall back cleanly to tenant counters/clients transaction if gateway is offline.
      let newMemberId = '';
      if (idToken) {
        try {
          const allocRes = await fetch('/api/auth/allocate-member-id', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${idToken}`,
            },
            signal: typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal ? AbortSignal.timeout(6000) : undefined,
          });
          if (allocRes.ok) {
            const allocData = await allocRes.json();
            if (allocData?.ok && allocData?.memberId) {
              newMemberId = String(allocData.memberId).trim();
            }
          }
        } catch (allocErr) {
          console.warn('[SignUp] Server sequential member ID allocator unavailable, using counters/clients:', allocErr);
        }
      }

      if (!newMemberId) {
        try {
          const counterRef = doc(db, 'counters', 'clients');
          const nextId = await runTransaction(db, async (transaction) => {
            const counterDoc = await transaction.get(counterRef);
            const rawLast = counterDoc.exists() ? Number(counterDoc.data()?.lastId || 0) : 0;
            const next = Math.max(Number.isFinite(rawLast) ? Math.floor(rawLast) : 0, 111) + 1;
            transaction.set(
              counterRef,
              { lastId: next, updatedAt: new Date().toISOString() },
              { merge: true }
            );
            return next;
          });
          newMemberId = String(nextId);
        } catch (err) {
          console.error('Error generating member ID:', err);
          newMemberId = String(Math.floor(100000 + Math.random() * 900000));
        }
      }

      // 3. Create Client record (use schema-valid 'Lead' status so self-signup passes Firestore rules)
      const normalizedPhone = normalizeEgyptPhone(profileData.phone || '') || String(profileData.phone || '').trim();
      const cleanEmail = email.trim().toLowerCase();
      const clientRef = doc(collection(db, 'clients'));
      const { getStoredAcquisitionAttribution, mapAttributionToLeadSource } = await import('../services/liveTelemetryService');
      const attr = getStoredAcquisitionAttribution();
      const newClient = {
        id: clientRef.id,
        name: profileData.name.trim(),
        phone: normalizedPhone,
        normalized_phone: normalizeEgyptPhone(profileData.phone || ''),
        email: cleanEmail,
        authEmail: cleanEmail,
        status: 'Lead',
        source: mapAttributionToLeadSource(attr),
        acquisitionAttribution: attr || null,
        onboardingPending: true,
        stage: 'New',
        memberId: newMemberId,
        portalUserId: uid,
        points: 100, // Welcome points
        aiTokens: 50, // Welcome tokens for AI chat
        gender: profileData.gender || 'Prefer not to say',
        height: profileData.height || 0,
        weight: profileData.weight || 0,
        activityLevel: profileData.activityLevel || 'Moderately Active',
        workoutTimes: profileData.workoutTimes || [],
        fitnessTarget: profileData.fitnessTarget || 'Improve Lifestyle',
        dateOfBirth: profileData.age || '', // Storing age here for now
        referralCode: `REF-${Math.random().toString(36).substring(2, 8).toUpperCase()}`,
        registeredAt: new Date().toISOString(),
        createdAt: new Date().toISOString()
      };
      await setDoc(clientRef, newClient, { merge: true });

      // 4. Create User record before triggering email or transitioning auth state
      const newUser: User = {
        id: uid,
        name: profileData.name.trim(),
        email: cleanEmail,
        phone: normalizedPhone,
        role: 'client',
        clientRecordId: newMemberId,
        clientDocId: clientRef.id,
        isPending: false,
        authActivated: true,
      };
      await setDoc(doc(db, 'users', uid), newUser, { merge: true });

      // 5. Branded welcome + verification email via Brevo free tier
      try {
        const tokenForMail = idToken || (await userCred.user.getIdToken());
        await fetch('/api/auth/send-welcome-email', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${tokenForMail}`,
          },
          body: JSON.stringify({
            memberId: newMemberId,
            name: profileData.name.trim(),
            email: cleanEmail,
          }),
          signal: typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal ? AbortSignal.timeout(6000) : undefined,
        });
      } catch (mailErr) {
        console.warn('[SignUp] Welcome email request failed:', mailErr);
      }

      setCurrentUser(newUser);
      setAuthError(null);
      setIsAuthReady(true);
      return clientRef.id;
    } finally {
      signupInProgressRef.current = false;
    }
  };

  const activateFromPending = async (clientId: string, updates: Partial<Client> = {}) => {
    if (!clientId) throw new Error('Missing client id.');
    const cleanUpdates: Record<string, any> = {};
    for (const [k, v] of Object.entries(updates || {})) {
      if (v !== undefined) {
        cleanUpdates[k] = v;
      }
    }
    await updateDoc(doc(db, 'clients', clientId), {
      ...cleanUpdates,
      status: 'Active',
      onboardingPending: false,
      stage: 'Converted',
      activatedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    await addDoc(collection(db, 'auditLogs'), {
      action: 'UPDATE',
      entityType: 'CLIENT',
      entityId: clientId,
      details: 'Activated pending onboarding member',
      timestamp: new Date().toISOString(),
      userId: currentUser?.id || 'system',
      userName: currentUser?.name || currentUser?.email || 'System',
    });
  };

  const memoizedCurrentUser = useMemo(() => {
    if (!currentUser) return null;
    // IMPORTANT: Keep the REAL role on currentUser so admin checks (preview dropdown)
    // always work. Use effectiveRole for nav/permissions through the context.
    return { ...currentUser };
  }, [currentUser, effectiveRole]);

  const value = useMemo(() => ({
    currentUser: memoizedCurrentUser,
    users,
    allUsers,
    pendingAccounts,
    passwordResetRequests,
    loginWithEmail: loginWithEmailFn,
    loginWithCoachId,
    loginWithMemberId,
    logout,
    updateUser,
    refreshUserData,
    updateBranding,
    deleteUser,
    archiveUser,
    restoreUser,
    getStaffHistorySummary,
    inviteUser,
    createCoachAccount,
    createClientAccount,
    resetClientPortalPassword,
    activatePendingUser,
    submitSignUpRequest,
    registerFreeUser,
    activateFromPending,
    approveSignUpRequest,
    denySignUpRequest,
    submitPasswordResetRequest,
    submitMemberPasswordResetRequest,
    approvePasswordResetRequest,
    denyPasswordResetRequest,
    isAuthReady,
    isSuperUser,
    effectiveRole,
    previewRole,
    setPreviewRole,
    authError,
    setAuthError,
    changeMyPassword,
    completeForcedPasswordChange,
    updateMyProfile,
    runExistingUsersMigration,
  }), [memoizedCurrentUser, users, pendingAccounts, passwordResetRequests, isAuthReady, isSuperUser, effectiveRole, previewRole, authError]);

  return (
    <AuthContext.Provider value={value}>
      {children}
      <StaffRecoveryPinSetup mode="first-login-modal" />
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within an AuthProvider');
  return context;
};
