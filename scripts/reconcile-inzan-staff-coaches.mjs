#!/usr/bin/env node
/**
 * Safe, Reversible INZAN Athletics Staff <-> Coach Reconciliation & STAFF-XXX Backfill Script
 *
 * Default mode: DRY-RUN (zero writes — prints exact diff & verification table).
 * Apply mode:   node scripts/reconcile-inzan-staff-coaches.mjs --apply
 *               (writes a timestamped rollback backup snapshot before applying any mutation,
 *                NEVER hard-deletes any record — redundant duplicate user docs are archived
 *                with status: 'nonworking', archivedAt, archivedReason).
 *
 * Actions performed (100% INZAN Athletics ONLY):
 * 1. Reconciles Ahmed Tarek (COACH-009):
 *    - Canonical user `qwyzE5PwPdfIY3i0HMrzYZqfwt72` + coach `csihyCMkxqvtq9nehf36`:
 *      * name: "Ahmed Tarek"
 *      * email: "ahmedtarek@inzan.com" (Firebase Auth UID email synced to ahmedtarek@inzan.com!)
 *      * emailAliases: ["ahmed@inzan.com", ...]
 *      * coachId: "COACH-009", role: "fitness_manager", isFitnessManager: true
 *      * phone: "01151714366", secondaryPhone: "01554368339"
 *    - Preserves & normalizes all 6 assigned members (`COACH-009`, `Ahmed Tarek`, `ahmedtarek@inzan.com`).
 *    - Archives (NEVER deletes!) duplicate synthetic user doc(s) (e.g. `WZsiqoexL6RJfQLXiJCMLjKm8ce2`)
 *      and preserves any `coachSchedules` under `qwyzE5PwPdfIY3i0HMrzYZqfwt72`.
 * 2. Links Ahmed Saleh (COACH-004):
 *    - Updates `coaches/Qz7EhJUkDUKpRr2deJD7` -> `email: "ahmedsaleh@inzan.com"`, `userId: "6Q4ZRjZLhXRcKiAjUGycvyMdLZu1"`, `coachId: "COACH-004"`.
 *    - Syncs Firebase Auth UID `6Q4ZRjZLhXRcKiAjUGycvyMdLZu1` email -> `ahmedsaleh@inzan.com` (keeping `.local` in `emailAliases`).
 *    - Syncs any other active INZAN `@inzan.com` coach whose Firebase Auth email was still `.local`.
 * 3. Backfills deterministic sequential `STAFF-001`, `STAFF-002`, ... onto all active non-coach
 *    INZAN staff users who do not have a `coachId` or `staffId` yet, and updates `counters/staff`.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import admin from 'firebase-admin';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WORKTREE_ROOT = path.resolve(__dirname, '..');
const MAIN_REPO_ROOT = 'C:\\Users\\Mi5a\\MitrixoGYMCRMPlatform';

const INZAN_DB_URL = (process.env.INZAN_DB_URL || 'https://db.inzanathletics.com').replace(/\/+$/, '');
const INZAN_FIREBASE_PROJECT_ID = 'inzan-crm-spark-26';
const INZAN_FIREBASE_API_KEY =
  process.env.VITE_INZAN_FIREBASE_API_KEY || 'AIzaSyDP91b3aJ9GtZoLGmKbMNAnQHC6EANjCbs';

const shouldApply = process.argv.includes('--apply');

function resolveServiceAccountPath() {
  const candidates = [
    process.env.INZAN_FIREBASE_SA_PATH,
    path.join(WORKTREE_ROOT, 'backups', 'rescue_20261117', 'inzan-spark-sa.json'),
    path.join(MAIN_REPO_ROOT, 'backups', 'rescue_20261117', 'inzan-spark-sa.json'),
  ].filter(Boolean);

  for (const p of candidates) {
    if (p && fs.existsSync(p)) return p;
  }
  return null;
}

function normalizePhoneCore(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  let clean = digits;
  if (clean.startsWith('20')) clean = clean.slice(2);
  clean = clean.replace(/^0+/, '');
  return clean.length >= 8 ? clean : '';
}

function mergeDistinctPhones(...candidates) {
  const seen = new Set();
  const list = [];
  for (const raw of candidates) {
    const trimmed = String(raw || '').trim();
    if (!trimmed) continue;
    const core = normalizePhoneCore(trimmed) || trimmed;
    if (seen.has(core)) continue;
    seen.add(core);
    list.push(trimmed);
  }
  return { phone: list[0], secondaryPhone: list[1], all: list };
}

function isSyntheticLocalEmail(email) {
  const clean = String(email || '').trim().toLowerCase();
  return (
    clean.endsWith('@mitrixogymcrm-coach.local') ||
    clean.includes('@mitrixogymcrm-coach.') ||
    clean.endsWith('.local')
  );
}

function isCoachOrFmUser(u) {
  const r = String(u?.role || '').trim().toLowerCase();
  return r === 'coach' || r === 'fitness_manager' || Boolean(u?.isFitnessManager);
}

function computeSequentialStaffIds(staffUsers, allUsers) {
  const reservedNums = new Set();
  let maxExistingStaffNum = 0;

  for (const u of allUsers) {
    for (const raw of [u.data?.staffId, u.data?.coachId]) {
      const m = String(raw || '').trim().match(/^STAFF-(\d+)$/i);
      if (m?.[1]) {
        const n = parseInt(m[1], 10);
        if (Number.isFinite(n) && n > 0) reservedNums.add(n);
      }
    }
    const sm = String(u.data?.staffId || '').trim().match(/^STAFF-(\d+)$/i);
    if (sm?.[1]) {
      const n = parseInt(sm[1], 10);
      if (Number.isFinite(n) && n > maxExistingStaffNum) maxExistingStaffNum = n;
    }
  }

  const sortedTargets = [...staffUsers].sort((a, b) => {
    const ca = String(a.data?.createdAt || '');
    const cb = String(b.data?.createdAt || '');
    if (ca && cb && ca !== cb) return ca.localeCompare(cb);
    const ea = String(a.data?.email || a.data?.name || a.id).toLowerCase();
    const eb = String(b.data?.email || b.data?.name || b.id).toLowerCase();
    return ea.localeCompare(eb);
  });

  let nextNum = 1;
  const assignments = [];
  for (const target of sortedTargets) {
    while (reservedNums.has(nextNum)) {
      nextNum += 1;
    }
    const staffId = `STAFF-${String(nextNum).padStart(3, '0')}`;
    reservedNums.add(nextNum);
    if (nextNum > maxExistingStaffNum) maxExistingStaffNum = nextNum;
    assignments.push({ user: target, staffId });
    nextNum += 1;
  }

  return { assignments, lastCounter: maxExistingStaffNum };
}

async function createWorkerClient(authApp) {
  const adminKey = String(process.env.INZAN_D1_ADMIN_KEY || process.env.D1_ADMIN_SECRET || '').trim();
  let bearerToken = '';

  if (!adminKey && authApp) {
    const customToken = await authApp.auth().createCustomToken('mKL0ZxZzh3NQTMMrgsR0cIcsNFk1');
    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=${INZAN_FIREBASE_API_KEY}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: customToken, returnSecureToken: true }),
      }
    );
    if (!res.ok) {
      throw new Error(`Firebase custom token exchange failed (${res.status}): ${await res.text()}`);
    }
    const json = await res.json();
    bearerToken = json.idToken;
  }

  const baseHeaders = {
    'Content-Type': 'application/json',
    Origin: 'https://admin.inzanathletics.com',
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) INZAN-StaffCoachReconciler/1.0',
    'X-Tenant-Id': 'inzanathletics',
    ...(adminKey ? { 'X-Inzan-Admin-Key': adminKey } : {}),
    ...(bearerToken ? { Authorization: `Bearer ${bearerToken}` } : {}),
  };

  async function queryCollection(col, filters = undefined) {
    const body = {
      col,
      colPath: col,
      ...(filters && filters.length > 0 ? { filters } : {}),
    };
    const res = await fetch(`${INZAN_DB_URL}/v1/query`, {
      method: 'POST',
      headers: baseHeaders,
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      throw new Error(`Query ${col} failed (${res.status}): ${await res.text()}`);
    }
    const json = await res.json();
    return json.docs || [];
  }

  async function applyBatch(ops) {
    const chunkSize = 50;
    for (let i = 0; i < ops.length; i += chunkSize) {
      const chunk = ops.slice(i, i + chunkSize);
      const res = await fetch(`${INZAN_DB_URL}/v1/batch`, {
        method: 'POST',
        headers: baseHeaders,
        body: JSON.stringify({ ops: chunk }),
      });
      if (!res.ok) {
        throw new Error(`Batch write failed (${res.status}): ${await res.text()}`);
      }
    }
  }

  return { queryCollection, applyBatch };
}

async function main() {
  console.log(
    `\n=== INZAN Athletics Staff <-> Coach Reconciliation (${shouldApply ? 'APPLY MODE' : 'DRY-RUN MODE'}) ===`
  );
  console.log(`Target Worker: ${INZAN_DB_URL} (Tenant: inzanathletics / ${INZAN_FIREBASE_PROJECT_ID})`);

  const saPath = resolveServiceAccountPath();
  let authApp = null;
  if (saPath) {
    const sa = JSON.parse(fs.readFileSync(saPath, 'utf8'));
    if (sa.project_id !== INZAN_FIREBASE_PROJECT_ID) {
      throw new Error(
        `Safety abort: Service account project_id "${sa.project_id}" !== "${INZAN_FIREBASE_PROJECT_ID}"`
      );
    }
    authApp = admin.initializeApp({ credential: admin.credential.cert(sa) }, 'inzan-reconciler');
    console.log(`Firebase Admin initialized for ${sa.project_id}`);
  } else {
    console.warn('Warning: No local inzan-spark-sa.json found; relying on INZAN_D1_ADMIN_KEY (Auth email sync skipped).');
  }

  const worker = await createWorkerClient(authApp);
  const [usersDocs, coachesDocs, schedulesDocs, countersDocs] = await Promise.all([
    worker.queryCollection('users'),
    worker.queryCollection('coaches'),
    worker.queryCollection('coachSchedules'),
    worker.queryCollection('counters'),
  ]);

  console.log(
    `Loaded live collections -> users: ${usersDocs.length}, coaches: ${coachesDocs.length}, coachSchedules: ${schedulesDocs.length}`
  );

  const nowIso = new Date().toISOString();
  const batchOps = [];
  const firebaseAuthUpdates = [];
  const backupSnapshot = {
    generatedAt: nowIso,
    tenant: 'inzanathletics',
    touchedDocsBefore: [],
    firebaseAuthBefore: [],
  };

  const recordTouch = (col, docObj) => {
    if (!docObj) return;
    if (!backupSnapshot.touchedDocsBefore.some((x) => x.col === col && x.id === docObj.id)) {
      backupSnapshot.touchedDocsBefore.push({
        col,
        id: docObj.id,
        data: structuredClone(docObj.data || {}),
      });
    }
  };

  // -------------------------------------------------------------------------
  // 1. Reconcile Ahmed Tarek (COACH-009)
  // -------------------------------------------------------------------------
  const coach009Doc =
    coachesDocs.find((c) => c.id === 'csihyCMkxqvtq9nehf36') ||
    coachesDocs.find((c) => String(c.data?.coachId || '').toUpperCase() === 'COACH-009');

  if (!coach009Doc) {
    throw new Error('Could not locate COACH-009 document in INZAN coaches collection!');
  }

  // Canonical user is the linked userId on COACH-009 (`qwyzE5PwPdfIY3i0HMrzYZqfwt72`) or ahmedtarek@inzan.com
  const ahmedCanonicalUser =
    (coach009Doc.data?.userId
      ? usersDocs.find((u) => u.id === coach009Doc.data.userId)
      : null) ||
    usersDocs.find(
      (u) => String(u.data?.email || '').trim().toLowerCase() === 'ahmedtarek@inzan.com'
    ) ||
    usersDocs.find(
      (u) => String(u.data?.email || '').trim().toLowerCase() === 'ahmed@inzan.com'
    );

  if (!ahmedCanonicalUser) {
    throw new Error('Could not locate canonical users document for Ahmed Tarek (COACH-009)!');
  }

  // Find any duplicate user docs for Ahmed Tarek / Ahmed@inzan.com / ahmed-009.local (excluding canonical)
  const ahmedDuplicateUsers = usersDocs.filter((u) => {
    if (u.id === ahmedCanonicalUser.id) return false;
    const em = String(u.data?.email || '').trim().toLowerCase();
    const nm = String(u.data?.name || '').trim().toLowerCase();
    const phCore = normalizePhoneCore(u.data?.phone);
    if (
      em === 'ahmedtarek@inzan.com' ||
      em === 'ahmed@inzan.com' ||
      em === 'inzanathletics-coach-ahmed-009@mitrixogymcrm-coach.local' ||
      em === 'inzanathletics-coach-ahmed-010@mitrixogymcrm-coach.local'
    ) {
      return true;
    }
    if (
      (nm === 'ahmed tarek' || nm === 'ahmed') &&
      (phCore === '1151714366' || phCore === '1554368339') &&
      (u.data?.role !== 'client' || isSyntheticLocalEmail(em))
    ) {
      return true;
    }
    return false;
  });

  const ahmedPhones = mergeDistinctPhones(
    '01151714366',
    '01554368339',
    ahmedCanonicalUser.data?.phone,
    ahmedCanonicalUser.data?.secondaryPhone,
    coach009Doc.data?.phone,
    coach009Doc.data?.secondaryPhone,
    ...ahmedDuplicateUsers.map((d) => d.data?.phone)
  );

  const ahmedAliases = Array.from(
    new Set(
      [
        'ahmed@inzan.com',
        'inzanathletics-coach-ahmed-010@mitrixogymcrm-coach.local',
        ...(Array.isArray(ahmedCanonicalUser.data?.emailAliases)
          ? ahmedCanonicalUser.data.emailAliases
          : []),
        ...ahmedDuplicateUsers.map((d) => String(d.data?.email || '').trim().toLowerCase()),
      ].filter((e) => e && e !== 'ahmedtarek@inzan.com')
    )
  );

  recordTouch('users', ahmedCanonicalUser);
  recordTouch('coaches', coach009Doc);

  batchOps.push({
    type: 'merge',
    col: 'users',
    id: ahmedCanonicalUser.id,
    data: {
      id: ahmedCanonicalUser.id,
      name: 'Ahmed Tarek',
      email: 'ahmedtarek@inzan.com',
      emailAliases: ahmedAliases,
      phone: ahmedPhones.phone || '01151714366',
      secondaryPhone: ahmedPhones.secondaryPhone || '01554368339',
      coachId: 'COACH-009',
      customId: 'COACH-009',
      coachDocId: coach009Doc.id,
      role: 'fitness_manager',
      isFitnessManager: true,
      permissionTemplateId: ahmedCanonicalUser.data?.permissionTemplateId || 'sys-fitness-manager',
      department: 'Fitness',
      jobTitle: 'Fitness Manager',
      status: 'working',
      updatedAt: nowIso,
    },
  });

  batchOps.push({
    type: 'merge',
    col: 'coaches',
    id: coach009Doc.id,
    data: {
      id: coach009Doc.id,
      userId: ahmedCanonicalUser.id,
      coachId: 'COACH-009',
      customId: 'COACH-009',
      name: 'Ahmed Tarek',
      email: 'ahmedtarek@inzan.com',
      emailAliases: ahmedAliases,
      phone: ahmedPhones.phone || '01151714366',
      secondaryPhone: ahmedPhones.secondaryPhone || '01554368339',
      isFitnessManager: true,
      department: 'Fitness',
      specialty: coach009Doc.data?.specialty || 'Fitness Manager & Head S&C Coach',
      active: true,
      status: 'Active',
      updatedAt: nowIso,
    },
  });

  // Archive (NEVER delete!) any duplicate Ahmed Tarek user docs & preserve any coachSchedules
  const ahmedAllUserIds = new Set([
    ahmedCanonicalUser.id,
    ...ahmedDuplicateUsers.map((u) => u.id),
  ]);

  const canonicalSched = schedulesDocs.find((s) => s.id === ahmedCanonicalUser.id);
  for (const dup of ahmedDuplicateUsers) {
    if (dup.data?.status === 'nonworking' && dup.data?.archivedAt) continue;
    recordTouch('users', dup);
    batchOps.push({
      type: 'merge',
      col: 'users',
      id: dup.id,
      data: {
        status: 'nonworking',
        archivedAt: nowIso,
        archivedBy: 'system-reconciler',
        archivedByName: 'INZAN Staff-Coach Reconciler',
        archivedReason: `Merged into canonical COACH-009 ahmedtarek@inzan.com (${ahmedCanonicalUser.id})`,
        mergedIntoUserId: ahmedCanonicalUser.id,
        excludeFromSalesLeaderboard: true,
        updatedAt: nowIso,
      },
    });

    const dupSched = schedulesDocs.find((s) => s.id === dup.id);
    if (dupSched && !canonicalSched) {
      batchOps.push({
        type: 'merge',
        col: 'coachSchedules',
        id: ahmedCanonicalUser.id,
        data: {
          ...(dupSched.data || {}),
          coachId: ahmedCanonicalUser.id,
          updatedAt: nowIso,
        },
      });
    }
  }

  // Query targeted clients assigned to Ahmed / Ahmed Tarek / COACH-009 / COACH-010 (avoids 33k full-table scan)
  const candidateCoachIds = Array.from(
    new Set([...ahmedAllUserIds, coach009Doc.id, 'COACH-009', 'COACH-010'])
  );
  const [byAssignedCoachId, byAssignedCoachDocId, byAssignedCoachName] = await Promise.all([
    worker.queryCollection('clients', [
      { kind: 'where', field: 'assignedCoachId', op: 'in', value: candidateCoachIds },
    ]),
    worker.queryCollection('clients', [
      { kind: 'where', field: 'assignedCoachDocId', op: '==', value: coach009Doc.id },
    ]),
    worker.queryCollection('clients', [
      { kind: 'where', field: 'assignedCoachName', op: 'in', value: ['Ahmed', 'Ahmed Tarek'] },
    ]),
  ]);
  const clientDedupMap = new Map();
  for (const cl of [...byAssignedCoachId, ...byAssignedCoachDocId, ...byAssignedCoachName]) {
    if (cl?.id) clientDedupMap.set(cl.id, cl);
  }
  const clientsDocs = Array.from(clientDedupMap.values());

  // Ensure all assigned members of Ahmed / Ahmed Tarek / COACH-009 / COACH-010 point cleanly to COACH-009 & canonical UID
  const ahmedAssignedClients = clientsDocs.filter((cl) => {
    const d = cl.data || {};
    const ids = [
      d.assignedCoachId,
      d.assignedCoachDocId,
      d.assignedCoachCustomId,
      d.staffAssignments?.coach?.uid,
      d.staffAssignments?.coach?.staffId,
      d.staffAssignments?.coach?.docId,
    ]
      .filter(Boolean)
      .map((v) => String(v).trim());
    if (
      ids.some(
        (id) =>
          ahmedAllUserIds.has(id) ||
          id === coach009Doc.id ||
          id.toUpperCase() === 'COACH-009'
      )
    ) {
      return true;
    }
    const nm = String(d.assignedCoachName || d.staffAssignments?.coach?.name || '')
      .trim()
      .toLowerCase();
    return nm === 'ahmed tarek' || (nm === 'ahmed' && ids.includes('COACH-010'));
  });

  let ahmedClientsPatched = 0;
  for (const cl of ahmedAssignedClients) {
    const d = cl.data || {};
    const needsClientPatch =
      d.assignedCoachId !== ahmedCanonicalUser.id ||
      d.assignedCoachDocId !== coach009Doc.id ||
      d.assignedCoachCustomId !== 'COACH-009' ||
      d.assignedCoachName !== 'Ahmed Tarek' ||
      d.assignedCoachEmail !== 'ahmedtarek@inzan.com';

    if (needsClientPatch) {
      recordTouch('clients', cl);
      ahmedClientsPatched += 1;
      batchOps.push({
        type: 'merge',
        col: 'clients',
        id: cl.id,
        data: {
          assignedCoachId: ahmedCanonicalUser.id,
          assignedCoachDocId: coach009Doc.id,
          assignedCoachCustomId: 'COACH-009',
          assignedCoachName: 'Ahmed Tarek',
          assignedCoachEmail: 'ahmedtarek@inzan.com',
          staffAssignments: {
            ...(d.staffAssignments || {}),
            coach: {
              ...(d.staffAssignments?.coach || {}),
              uid: ahmedCanonicalUser.id,
              staffId: ahmedCanonicalUser.id,
              docId: coach009Doc.id,
              customId: 'COACH-009',
              name: 'Ahmed Tarek',
              staffName: 'Ahmed Tarek',
              email: 'ahmedtarek@inzan.com',
            },
          },
          updatedAt: nowIso,
        },
      });
    }
  }

  console.log('\n[1] Ahmed Tarek (COACH-009) Reconciliation Plan:');
  console.log(`    Canonical User UID : ${ahmedCanonicalUser.id}`);
  console.log(`    Canonical Coach Doc: ${coach009Doc.id} (COACH-009)`);
  console.log(`    Primary Email      : ahmedtarek@inzan.com`);
  console.log(`    Email Aliases      : ${JSON.stringify(ahmedAliases)}`);
  console.log(`    Phones             : primary=${ahmedPhones.phone}, secondary=${ahmedPhones.secondaryPhone}`);
  console.log(`    Role / FM          : fitness_manager (isFitnessManager: true)`);
  console.log(`    Assigned Members   : ${ahmedAssignedClients.length} total (${ahmedClientsPatched} need COACH-009 metadata sync)`);
  console.log(
    `    Duplicates Archived: ${ahmedDuplicateUsers.length} (${ahmedDuplicateUsers.map((u) => `${u.id} <${u.data?.email}>`).join(', ') || 'none'})`
  );

  // -------------------------------------------------------------------------
  // 2. Reconcile Ahmed Saleh (COACH-004)
  // -------------------------------------------------------------------------
  const salehCoachDoc =
    coachesDocs.find((c) => c.id === 'Qz7EhJUkDUKpRr2deJD7') ||
    coachesDocs.find((c) => String(c.data?.coachId || '').toUpperCase() === 'COACH-004');
  const salehUserDoc =
    usersDocs.find(
      (u) => String(u.data?.email || '').trim().toLowerCase() === 'ahmedsaleh@inzan.com'
    ) ||
    (salehCoachDoc?.data?.userId
      ? usersDocs.find((u) => u.id === salehCoachDoc.data.userId)
      : null);

  if (salehCoachDoc && salehUserDoc) {
    const salehPhones = mergeDistinctPhones(
      salehUserDoc.data?.phone,
      salehUserDoc.data?.secondaryPhone,
      salehCoachDoc.data?.phone,
      salehCoachDoc.data?.secondaryPhone
    );
    const salehAliases = Array.from(
      new Set(
        [
          ...(Array.isArray(salehUserDoc.data?.emailAliases)
            ? salehUserDoc.data.emailAliases
            : []),
          isSyntheticLocalEmail(salehCoachDoc.data?.email)
            ? String(salehCoachDoc.data.email).trim().toLowerCase()
            : '',
        ].filter((e) => e && e !== 'ahmedsaleh@inzan.com')
      )
    );

    recordTouch('users', salehUserDoc);
    recordTouch('coaches', salehCoachDoc);

    batchOps.push({
      type: 'merge',
      col: 'users',
      id: salehUserDoc.id,
      data: {
        id: salehUserDoc.id,
        name: 'Ahmed Saleh',
        email: 'ahmedsaleh@inzan.com',
        ...(salehAliases.length > 0 ? { emailAliases: salehAliases } : {}),
        ...(salehPhones.phone ? { phone: salehPhones.phone } : {}),
        ...(salehPhones.secondaryPhone ? { secondaryPhone: salehPhones.secondaryPhone } : {}),
        coachId: 'COACH-004',
        coachDocId: salehCoachDoc.id,
        role: 'coach',
        department: salehUserDoc.data?.department || 'Fitness',
        status: 'working',
        updatedAt: nowIso,
      },
    });

    batchOps.push({
      type: 'merge',
      col: 'coaches',
      id: salehCoachDoc.id,
      data: {
        id: salehCoachDoc.id,
        userId: salehUserDoc.id,
        coachId: 'COACH-004',
        name: 'Ahmed Saleh',
        email: 'ahmedsaleh@inzan.com',
        ...(salehPhones.phone ? { phone: salehPhones.phone } : {}),
        ...(salehPhones.secondaryPhone ? { secondaryPhone: salehPhones.secondaryPhone } : {}),
        active: true,
        status: 'Active',
        updatedAt: nowIso,
      },
    });

    console.log('\n[2] Ahmed Saleh (COACH-004) Reconciliation Plan:');
    console.log(`    Canonical User UID : ${salehUserDoc.id}`);
    console.log(`    Canonical Coach Doc: ${salehCoachDoc.id} (COACH-004)`);
    console.log(`    Primary Email      : ahmedsaleh@inzan.com (replaces ${salehCoachDoc.data?.email})`);
  }

  // -------------------------------------------------------------------------
  // 3. Firebase Auth Email Alignment for Canonical INZAN Coaches
  // -------------------------------------------------------------------------
  if (authApp) {
    const authSyncCandidates = [
      { uid: ahmedCanonicalUser.id, targetEmail: 'ahmedtarek@inzan.com', displayName: 'Ahmed Tarek' },
      ...(salehUserDoc
        ? [{ uid: salehUserDoc.id, targetEmail: 'ahmedsaleh@inzan.com', displayName: 'Ahmed Saleh' }]
        : []),
    ];

    // Also inspect all other active working @inzan.com coach/staff users so none have a stale .local Auth email!
    for (const u of usersDocs) {
      if (authSyncCandidates.some((c) => c.uid === u.id)) continue;
      if (u.data?.status === 'nonworking' || u.data?.archivedAt) continue;
      if (String(u.data?.role || '').toLowerCase() === 'client') continue;
      const em = String(u.data?.email || '').trim().toLowerCase();
      if (!em.endsWith('@inzan.com')) continue;
      if (u.id.startsWith('redgits-')) continue;
      authSyncCandidates.push({
        uid: u.id,
        targetEmail: em,
        displayName: String(u.data?.name || '').trim() || undefined,
      });
    }

    for (const cand of authSyncCandidates) {
      try {
        const authUser = await authApp.auth().getUser(cand.uid);
        const currentAuthEmail = String(authUser.email || '').trim().toLowerCase();
        if (currentAuthEmail !== cand.targetEmail) {
          // Verify targetEmail is not already owned by another Firebase Auth UID
          let collisionUid = null;
          try {
            const existingByEmail = await authApp.auth().getUserByEmail(cand.targetEmail);
            if (existingByEmail.uid !== cand.uid) {
              collisionUid = existingByEmail.uid;
            }
          } catch {
            // Good: targetEmail is free in Firebase Auth
          }

          if (collisionUid) {
            console.warn(
              `    [Auth Skip] Cannot move ${cand.uid} (${currentAuthEmail}) -> ${cand.targetEmail}: already owned by UID ${collisionUid}`
            );
          } else {
            backupSnapshot.firebaseAuthBefore.push({
              uid: authUser.uid,
              email: authUser.email,
              displayName: authUser.displayName,
            });
            firebaseAuthUpdates.push({
              uid: cand.uid,
              fromEmail: authUser.email,
              toEmail: cand.targetEmail,
              displayName: cand.displayName || authUser.displayName,
            });
          }
        }
      } catch {
        // Non-Firebase-Auth legacy doc ID
      }
    }

    console.log(`\n[3] Firebase Auth Email Syncs Queued: ${firebaseAuthUpdates.length}`);
    for (const item of firebaseAuthUpdates) {
      console.log(`    UID ${item.uid}: ${item.fromEmail} -> ${item.toEmail} (${item.displayName || ''})`);
    }
  }

  // -------------------------------------------------------------------------
  // 4. Deterministic STAFF-001, STAFF-002, ... Backfill for Non-Coach Staff
  // -------------------------------------------------------------------------
  const archivedThisRun = new Set(ahmedDuplicateUsers.map((u) => u.id));
  const staffNeedingIds = usersDocs.filter((u) => {
    if (archivedThisRun.has(u.id)) return false;
    const d = u.data || {};
    if (!d.email && !d.name) return false;
    const role = String(d.role || '').trim().toLowerCase();
    if (!role || role === 'client') return false;
    if (d.status === 'nonworking' || d.archivedAt) return false;
    if (isCoachOrFmUser(d)) return false;
    if (d.coachId || d.staffId) return false;
    return true;
  });

  const { assignments: staffAssignments, lastCounter: staffCounterMax } = computeSequentialStaffIds(
    staffNeedingIds,
    usersDocs
  );

  for (const { user, staffId } of staffAssignments) {
    recordTouch('users', user);
    batchOps.push({
      type: 'merge',
      col: 'users',
      id: user.id,
      data: {
        staffId,
        updatedAt: nowIso,
      },
    });
  }

  const currentStaffCounter = Number(
    countersDocs.find((c) => c.id === 'staff')?.data?.lastId || 0
  );
  if (staffCounterMax > currentStaffCounter) {
    const existingCounterDoc = countersDocs.find((c) => c.id === 'staff');
    if (existingCounterDoc) recordTouch('counters', existingCounterDoc);
    batchOps.push({
      type: 'merge',
      col: 'counters',
      id: 'staff',
      data: {
        lastId: staffCounterMax,
        updatedAt: nowIso,
      },
    });
  }

  console.log(`\n[4] Non-Coach Staff STAFF-XXX Backfill Queued: ${staffAssignments.length}`);
  for (const { user, staffId } of staffAssignments) {
    console.log(
      `    ${staffId} -> ${user.data?.name || '(no name)'} <${user.data?.email || ''}> [${user.data?.role}]`
    );
  }

  console.log(`\n=== TOTAL OPERATIONS QUEUED: ${batchOps.length} DB ops + ${firebaseAuthUpdates.length} Firebase Auth updates (0 deletes!) ===`);

  if (!shouldApply) {
    console.log('\nDRY-RUN COMPLETE. No live changes were written. Re-run with --apply to execute.');
    if (authApp) await authApp.delete();
    return;
  }

  // Write reversible backup snapshot before mutating anything
  const backupDir = path.join(WORKTREE_ROOT, '.tmp');
  fs.mkdirSync(backupDir, { recursive: true });
  const backupFile = path.join(
    backupDir,
    `inzan-staff-coach-reconcile-backup-${nowIso.replace(/[:.]/g, '-')}.json`
  );
  fs.writeFileSync(backupFile, JSON.stringify(backupSnapshot, null, 2), 'utf8');
  console.log(`\nSaved reversible pre-apply backup snapshot to: ${backupFile}`);

  // 1. Apply Firebase Auth email updates first so login matches canonical email immediately
  if (authApp && firebaseAuthUpdates.length > 0) {
    for (const upd of firebaseAuthUpdates) {
      await authApp.auth().updateUser(upd.uid, {
        email: upd.toEmail,
        ...(upd.displayName ? { displayName: upd.displayName } : {}),
      });
      console.log(`  [Auth Applied] ${upd.uid} -> ${upd.toEmail}`);
    }
  }

  // 2. Apply DB batch mutations through INZAN Worker (Supabase primary + D1 secondary)
  if (batchOps.length > 0) {
    await worker.applyBatch(batchOps);
    console.log(`  [DB Applied] ${batchOps.length} merge operations committed via ${INZAN_DB_URL}/v1/batch`);
  }

  console.log('\n✅ INZAN Staff <-> Coach Reconciliation & STAFF-XXX Backfill applied cleanly (0 records deleted).');
  if (authApp) await authApp.delete();
}

main().catch((err) => {
  console.error('\n❌ Reconciliation failed:', err);
  process.exit(1);
});
