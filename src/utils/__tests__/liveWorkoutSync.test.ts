import { describe, expect, it } from 'vitest';
import {
  buildAthleteQuickBrief,
  computeSmartWodDisplay,
  formatTimerClock,
  getLiveWorkoutDocId,
  stepReps,
  stepWeightKg,
  TRANSFER_ACCOUNT_PRESET,
} from '../liveWorkoutSync';
import { buildWhatsAppPackageContractMessage } from '../whatsappTemplates';

describe('liveWorkoutSync utilities', () => {
  it('builds deterministic live workout doc IDs and clamps calculator steps', () => {
    expect(getLiveWorkoutDocId('abc123')).toBe('live_abc123');
    expect(stepWeightKg(60, 2.5)).toBe(62.5);
    expect(stepWeightKg(2.5, -5)).toBe(0);
    expect(stepWeightKg(20.1, 0.4)).toBe(20.5);
    expect(stepReps(8, 1)).toBe(9);
    expect(stepReps(1, -5)).toBe(1);
    expect(formatTimerClock(75)).toBe('01:15');
  });

  it('computes SmartWOD timer states accurately across all 5 modes', () => {
    // EMOM: 60s x 10 rounds
    expect(computeSmartWodDisplay('emom', { workSec: 60, totalRounds: 10 }, 0)).toMatchObject({
      phase: 'WORK',
      displaySeconds: 60,
      currentRound: 1,
      totalRounds: 10,
    });
    expect(computeSmartWodDisplay('emom', { workSec: 60, totalRounds: 10 }, 65)).toMatchObject({
      phase: 'WORK',
      displaySeconds: 55,
      currentRound: 2,
    });
    expect(computeSmartWodDisplay('emom', { workSec: 60, totalRounds: 10 }, 600)).toMatchObject({
      phase: 'DONE',
      displaySeconds: 0,
      currentRound: 10,
    });

    // AMRAP: 12 min
    expect(computeSmartWodDisplay('amrap', { durationMin: 12 }, 120)).toMatchObject({
      phase: 'WORK',
      displaySeconds: 600,
    });
    expect(computeSmartWodDisplay('amrap', { durationMin: 12 }, 720)).toMatchObject({
      phase: 'DONE',
      displaySeconds: 0,
    });

    // Tabata: 20s work / 10s rest x 8 rounds
    expect(computeSmartWodDisplay('tabata', { workSec: 20, restSec: 10, totalRounds: 8 }, 5)).toMatchObject({
      phase: 'WORK',
      displaySeconds: 15,
      currentRound: 1,
    });
    expect(computeSmartWodDisplay('tabata', { workSec: 20, restSec: 10, totalRounds: 8 }, 22)).toMatchObject({
      phase: 'REST',
      displaySeconds: 8,
      currentRound: 1,
    });
    expect(computeSmartWodDisplay('tabata', { workSec: 20, restSec: 10, totalRounds: 8 }, 240)).toMatchObject({
      phase: 'DONE',
      displaySeconds: 0,
      currentRound: 8,
    });

    // For Time counts up
    expect(computeSmartWodDisplay('for_time', { durationMin: 20 }, 135)).toMatchObject({
      phase: 'WORK',
      displaySeconds: 135,
    });

    // Rest counts down
    expect(computeSmartWodDisplay('rest', { restSec: 90 }, 30)).toMatchObject({
      phase: 'REST',
      displaySeconds: 60,
    });
    expect(computeSmartWodDisplay('rest', { restSec: 90 }, 95)).toMatchObject({
      phase: 'DONE',
      displaySeconds: 0,
    });
  });

  it('extracts latest InBody scan, latest workout weights/reps, and active PT balance', () => {
    const brief = buildAthleteQuickBrief(
      {
        sessionsRemaining: 6,
        membershipExpiry: '2027-02-01',
        lastWorkoutAt: '2026-12-20T14:00:00Z',
        inbodyScans: [
          { date: '2026-11-01', weightKg: 82, muscleMassKg: 35, bodyFatPct: 21, score: 74 },
          { date: '2026-12-15', weightKg: 79.5, muscleMassKg: 36.2, bodyFatPct: 18.4, score: 81 },
        ],
        packages: [
          { packageName: '12 Sessions PT - C.Beezo', status: 'Active', sessionsRemaining: 8, endDate: '2027-01-15' },
        ],
      },
      [
        {
          date: '2026-12-10T10:00:00Z',
          coachName: 'Moaz',
          durationMinutes: 50,
          totalVolumeKg: 2100,
          exercises: [{ name: 'Bench Press', sets: [{ weightKg: 55, reps: 8 }] }],
        },
        {
          date: '2026-12-19T12:00:00Z',
          coachName: 'Beezo',
          durationMinutes: 60,
          totalVolumeKg: 3400,
          exercises: [
            {
              name: 'Barbell Full Squat',
              sets: [
                { weightKg: 80, reps: 6 },
                { weightKg: 90, reps: 5 },
              ],
            },
          ],
        },
      ]
    );

    expect(brief.latestInBody).toEqual({
      weightKg: 79.5,
      muscleMassKg: 36.2,
      bodyFatPct: 18.4,
      score: 81,
      date: '2026-12-15',
    });
    expect(brief.latestWorkout?.coachName).toBe('Beezo');
    expect(brief.latestWorkout?.exercises[0]).toEqual({
      name: 'Barbell Full Squat',
      bestWeightKg: 90,
      bestReps: 5,
      setsCount: 2,
    });
    expect(brief.ptSummary).toEqual({
      sessionsRemaining: 8,
      packageName: '12 Sessions PT - C.Beezo',
      expiryDate: '2027-01-15',
      lastVisitDate: '2026-12-20',
    });
  });

  it('locks down TRANSFER_ACCOUNT_PRESET to RedGITS trasnfer Sales Management permissions only', () => {
    expect(TRANSFER_ACCOUNT_PRESET.email).toBe('transfer@inzan.com');
    expect(TRANSFER_ACCOUNT_PRESET.excludeFromSalesLeaderboard).toBe(true);
    expect(TRANSFER_ACCOUNT_PRESET.customPermissions['leads.transfer']).toBe(true);
    expect(TRANSFER_ACCOUNT_PRESET.customPermissions['members.reassign_sales_rep']).toBe(true);
    expect(TRANSFER_ACCOUNT_PRESET.customPermissions['members.manage_packages']).toBe(true);
    expect(TRANSFER_ACCOUNT_PRESET.customPermissions['members.freeze']).toBe(true);
    expect(TRANSFER_ACCOUNT_PRESET.customPermissions['tasks.assign']).toBe(true);
    expect(TRANSFER_ACCOUNT_PRESET.customPermissions['reports.view_audit_logs']).toBe(true);
    // Destructive admin/financial deletes stay strictly disabled
    expect(TRANSFER_ACCOUNT_PRESET.customPermissions['payments.delete']).toBe(false);
    expect(TRANSFER_ACCOUNT_PRESET.customPermissions['members.delete']).toBe(false);
    expect(TRANSFER_ACCOUNT_PRESET.customPermissions['settings.manage_users']).toBe(false);
    expect(TRANSFER_ACCOUNT_PRESET.customPermissions['finance.lock_period']).toBe(false);
  });

  it('builds bilingual English + Arabic WhatsApp package contract & policy message', () => {
    const msg = buildWhatsAppPackageContractMessage({
      clubName: 'INZAN Athletics',
      memberName: 'Omar Hassan',
      packageName: '12 Sessions PT',
      totalSessions: 12,
      coachName: 'Beezo',
      startDate: '2026-12-21',
      expiryDate: '2027-01-20',
      amountPaid: 8280,
      remainingBalance: 1000,
    });

    expect(msg).toContain('INZAN Athletics');
    expect(msg).toContain('Omar Hassan');
    expect(msg).toContain('12 Sessions PT');
    expect(msg).toContain('Beezo');
    expect(msg).toContain('*2027-01-20*');
    expect(msg).toContain('24 hours');
    expect(msg).toContain('سياسة الإلغاء والحضور');
    expect(msg).toContain('No-Show');
    expect(msg).toContain('1,000 LE');
  });
});
