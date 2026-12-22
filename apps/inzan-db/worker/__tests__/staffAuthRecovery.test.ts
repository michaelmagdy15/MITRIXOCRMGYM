import { beforeEach, describe, expect, it } from 'vitest';
import worker from '../index';
import {
  checkResetIpAllowed,
  decryptVaultRefreshToken,
  encryptVaultRefreshToken,
  hashRecoveryPinWorker,
  PRIVATE_AUTH_RECOVERY_COL,
  recordResetIpFailure,
  resetAllAuthRateLimitsForTests,
  resolveWorkerStaffAccount,
  verifyRecoveryPinWorker,
} from '../staffAuthRecovery';
import type { StoredDoc } from '../../shared/queryEngine';

describe('Worker staffAuthRecovery', () => {
  beforeEach(() => {
    resetAllAuthRateLimitsForTests();
  });

  const userDocs: StoredDoc[] = [
    {
      id: 'uid-coach-9',
      createdAt: 1000,
      updatedAt: 2000,
      data: {
        id: 'uid-coach-9',
        name: 'Ahmed Tarek',
        email: 'ahmedtarek@inzan.com',
        emailAliases: ['ahmed@inzan.com'],
        role: 'fitness_manager',
        isFitnessManager: true,
        coachId: 'COACH-009',
        phone: '01151714366',
        secondaryPhone: '01554368339',
        status: 'working',
        authActivated: true,
      },
    },
    {
      id: 'uid-coach-9-archived',
      createdAt: 500,
      updatedAt: 600,
      data: {
        id: 'uid-coach-9-archived',
        name: 'Ahmed',
        email: 'Ahmed@inzan.com',
        role: 'coach',
        coachId: 'COACH-009',
        phone: '01151714366',
        status: 'nonworking',
        archivedAt: '2026-12-22T00:00:00Z',
      },
    },
    {
      id: 'uid-staff-1',
      createdAt: 1000,
      updatedAt: 2000,
      data: {
        id: 'uid-staff-1',
        name: 'Sara Front Desk',
        email: 'sara.real@gmail.com',
        emailAliases: ['sara@inzan.com'],
        realEmailAttached: true,
        role: 'rep',
        staffId: 'STAFF-001',
        phone: '01011223344',
        status: 'working',
        authActivated: true,
      },
    },
  ];

  const coachDocs: StoredDoc[] = [
    {
      id: 'COACH-009',
      createdAt: 1000,
      updatedAt: 2000,
      data: {
        userId: 'uid-coach-9',
        name: 'Ahmed Tarek',
        email: 'ahmedtarek@inzan.com',
        coachId: 'COACH-009',
        phone: '01151714366',
        secondaryPhone: '01554368339',
        active: true,
      },
    },
  ];

  it('resolves COACH-009, 009, 9, primary/secondary phone, and emailAliases while skipping archived duplicate', () => {
    for (const q of [
      'COACH-009',
      '009',
      '9',
      '01151714366',
      '+201554368339',
      'Ahmed@inzan.com',
      'ahmedtarek@inzan.com',
    ]) {
      const res = resolveWorkerStaffAccount(q, userDocs, coachDocs);
      expect(res.matched).toBe(true);
      expect(res.account?.uid).toBe('uid-coach-9');
      expect(res.account?.email).toBe('ahmedtarek@inzan.com');
      expect(res.account?.maskedPhoneLast2).toBe('66');
    }
  });

  it('resolves STAFF-001 / S001 and @inzan.com alias to attached real Gmail', () => {
    for (const q of ['STAFF-001', 'STAFF001', 'S001', 'sara@inzan.com', '01011223344']) {
      const res = resolveWorkerStaffAccount(q, userDocs, coachDocs);
      expect(res.matched).toBe(true);
      expect(res.account?.uid).toBe('uid-staff-1');
      expect(res.account?.email).toBe('sara.real@gmail.com');
      expect(res.account?.hasRealEmail).toBe(true);
      expect(res.account?.loginCode).toBe('STAFF-001');
    }
  });

  it('hashes and verifies 6-digit PINs with salted PBKDF2-SHA256 in constant time', async () => {
    const hashed = await hashRecoveryPinWorker('482915');
    expect(hashed.pinHash).toBeTruthy();
    expect(hashed.pinSalt).toBeTruthy();
    expect(await verifyRecoveryPinWorker('482915', hashed.pinHash, hashed.pinSalt)).toBe(true);
    expect(await verifyRecoveryPinWorker('٤٨٢٩١٥', hashed.pinHash, hashed.pinSalt)).toBe(true);
    expect(await verifyRecoveryPinWorker('482916', hashed.pinHash, hashed.pinSalt)).toBe(false);
  });

  it('encrypts and decrypts vaulted refresh tokens with HKDF AES-256-GCM bound to uid', async () => {
    const secret = 'test-master-secret-32-chars-minimum!!';
    const cipher = await encryptVaultRefreshToken('refresh-tok-abc-123', secret, 'uid-coach-9');
    expect(cipher.startsWith('v1.')).toBe(true);
    const plain = await decryptVaultRefreshToken(cipher, secret, 'uid-coach-9');
    expect(plain).toBe('refresh-tok-abc-123');
    await expect(
      decryptVaultRefreshToken(cipher, secret, 'different-uid')
    ).rejects.toThrow();
  });

  it('enforces max 5 failed reset attempts per 15-minute window', () => {
    const ip = '198.51.100.42';
    const t0 = 1_700_000_000_000;
    for (let i = 0; i < 5; i++) {
      expect(checkResetIpAllowed(ip, t0).allowed).toBe(true);
      recordResetIpFailure(ip, t0);
    }
    const blocked = checkResetIpAllowed(ip, t0 + 1000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterMinutes).toBeGreaterThanOrEqual(14);
  });

  it('blocks direct client reads, writes, and queries to _private_auth_recovery even with admin secret', async () => {
    const fakeDb = {
      prepare: () => ({
        bind: () => ({
          first: async () => null,
          all: async () => ({ results: [] }),
        }),
        first: async () => ({ ok: 1 }),
        all: async () => ({ results: [] }),
      }),
      batch: async () => [],
    } as unknown as D1Database;

    const env = {
      DB: fakeDb,
      FIREBASE_PROJECT_ID: 'inzan-crm-spark-26',
      D1_ADMIN_SECRET: 'super-secret-admin-key',
      PRIMARY_BACKEND: 'd1',
    };

    const readRes = await worker.fetch(
      new Request(
        `https://db.inzanathletics.com/v1/doc?col=${PRIVATE_AUTH_RECOVERY_COL}&id=uid-coach-9`,
        {
          method: 'GET',
          headers: { 'X-Inzan-Admin-Key': 'super-secret-admin-key' },
        }
      ),
      env
    );
    expect(readRes.status).toBe(403);

    const writeRes = await worker.fetch(
      new Request('https://db.inzanathletics.com/v1/doc', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Inzan-Admin-Key': 'super-secret-admin-key',
        },
        body: JSON.stringify({
          col: PRIVATE_AUTH_RECOVERY_COL,
          id: 'uid-coach-9',
          data: { pinHash: 'forged' },
        }),
      }),
      env
    );
    expect(writeRes.status).toBe(403);

    const queryRes = await worker.fetch(
      new Request('https://db.inzanathletics.com/v1/query', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Inzan-Admin-Key': 'super-secret-admin-key',
        },
        body: JSON.stringify({ colPath: PRIVATE_AUTH_RECOVERY_COL }),
      }),
      env
    );
    expect(queryRes.status).toBe(403);
  });
});
