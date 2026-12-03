import assert from 'node:assert';
import {
  classifyPtSessionForPayout,
  computeCancellationNoticeHours,
  evaluateCoachPtPayouts,
  findUnscheduledExpiredPtPackages,
  INZAN_FITNESS_COMMISSION_LADDER,
} from './ptPayoutRules';

console.log('Running PT Payout & Unscheduled Expiry Rules tests...');

// 1. Official 7-level Commission Ladder check
(() => {
  assert.strictEqual(INZAN_FITNESS_COMMISSION_LADDER.length, 7);
  assert.strictEqual(INZAN_FITNESS_COMMISSION_LADDER[0]?.commissionPct, 20);
  assert.strictEqual(INZAN_FITNESS_COMMISSION_LADDER[6]?.commissionPct, 60);
  console.log('  ✓ Commission ladder matches 7 levels (20% to 60%)');
})();

// 2. Single-session classification across every status & 24h boundary
(() => {
  assert.deepStrictEqual(
    classifyPtSessionForPayout({ status: 'Attended' }).payoutEligible,
    true
  );
  assert.strictEqual(
    classifyPtSessionForPayout({ status: 'Completed' }).classification,
    'payable_attended'
  );
  assert.strictEqual(
    classifyPtSessionForPayout({ status: 'No Show' }).classification,
    'payable_noshow'
  );
  assert.strictEqual(
    classifyPtSessionForPayout({ status: 'No Show' }).payoutEligible,
    true
  );
  assert.strictEqual(
    classifyPtSessionForPayout({ status: 'Coach No Show' }).payoutEligible,
    false
  );
  assert.strictEqual(
    classifyPtSessionForPayout({ status: 'Scheduled' }).payoutEligible,
    false
  );
  assert.strictEqual(
    classifyPtSessionForPayout({ status: 'Rescheduled' }).payoutEligible,
    false
  );

  // Cancellation 18h before -> Paid (slot blocked)
  const late18 = classifyPtSessionForPayout({
    status: 'Cancelled',
    date: '2026-11-10',
    time: '14:00',
    cancelledAt: '2026-11-09T20:00:00',
  });
  assert.strictEqual(late18.classification, 'payable_late_cancel');
  assert.strictEqual(late18.payoutEligible, true);

  // Cancellation 23.9h before -> Paid
  const late239 = classifyPtSessionForPayout({
    status: 'Cancelled',
    date: '2026-11-10',
    time: '14:00',
    cancelledAt: '2026-11-09T14:06:00',
  });
  assert.strictEqual(late239.classification, 'payable_late_cancel');
  assert.strictEqual(late239.payoutEligible, true);

  // Cancellation exactly 24.0h before -> NOT paid
  const exact24 = classifyPtSessionForPayout({
    status: 'Cancelled',
    date: '2026-11-10',
    time: '14:00',
    cancelledAt: '2026-11-09T14:00:00',
  });
  assert.strictEqual(exact24.classification, 'non_payable_advance_cancel');
  assert.strictEqual(exact24.payoutEligible, false);

  // Cancellation 48h before -> NOT paid
  const adv48 = classifyPtSessionForPayout({
    status: 'Cancelled',
    date: '2026-11-10',
    time: '14:00',
    cancelledAt: '2026-11-08T14:00:00',
  });
  assert.strictEqual(adv48.classification, 'non_payable_advance_cancel');
  assert.strictEqual(adv48.payoutEligible, false);

  // Explicit forfeitedLateCancel flag override even without cancelledAt
  const flagOverride = classifyPtSessionForPayout({
    status: 'Cancelled',
    forfeitedLateCancel: true,
  });
  assert.strictEqual(flagOverride.classification, 'payable_late_cancel');
  assert.strictEqual(flagOverride.payoutEligible, true);

  assert.strictEqual(computeCancellationNoticeHours('invalid', '10:00', '2026-11-09T10:00:00'), null);
  console.log('  ✓ All session statuses & 24h cancellation boundaries verified');
})();

// 3. Fady's exact scenario: 12-session pack (6 Attended, 1 No Show, 1 Late Cancel <24h, 1 Advance Cancel >=24h, 3 Unscheduled Expired)
(() => {
  const coach = { id: 'coach_ahmed', name: 'Coach Ahmed' };
  const sessions = [
    ...Array.from({ length: 6 }, (_, i) => ({
      id: `att_${i}`,
      coachId: 'coach_ahmed',
      clientId: 'client_1',
      date: `2026-11-0${i + 1}`,
      time: '12:00',
      status: 'Attended',
    })),
    {
      id: 'ns_1',
      coachId: 'coach_ahmed',
      clientId: 'client_1',
      date: '2026-11-10',
      time: '12:00',
      status: 'No Show',
    },
    {
      id: 'lc_1',
      coachId: 'coach_ahmed',
      clientId: 'client_1',
      date: '2026-11-12',
      time: '18:00',
      status: 'Cancelled',
      cancelledAt: '2026-11-12T08:00:00', // 10h before -> paid
    },
    {
      id: 'ac_1',
      coachId: 'coach_ahmed',
      clientId: 'client_1',
      date: '2026-11-15',
      time: '18:00',
      status: 'Cancelled',
      cancelledAt: '2026-11-14T06:00:00', // 36h before -> NOT paid
    },
  ];

  const clients = [
    {
      id: 'client_1',
      name: 'Member Karim',
      assignedCoachId: 'coach_ahmed',
      packages: [
        {
          id: 'pkg_pt_12',
          packageName: '12 PT Sessions Pack',
          isPT: true,
          sessionsTotal: 12,
          sessionsRemaining: 3, // 3 never scheduled before expiry
          price: 12000, // 1000 EGP / session
          endDate: '2026-11-28',
          status: 'Expired',
        },
        // Non-PT gym membership must be ignored
        {
          id: 'pkg_gym',
          packageName: 'Monthly Gym Access',
          isPT: false,
          type: 'membership',
          sessionsTotal: 'unlimited',
          sessionsRemaining: 0,
          endDate: '2026-11-28',
          status: 'Expired',
        },
        // Package expiring outside November must be ignored
        {
          id: 'pkg_pt_prev',
          packageName: 'Old 8 PT Pack',
          isPT: true,
          sessionsTotal: 8,
          sessionsRemaining: 2,
          price: 8000,
          endDate: '2026-10-31',
          status: 'Expired',
        },
      ],
    },
  ];

  const result = evaluateCoachPtPayouts({
    sessions,
    clients,
    coachIdentifiers: coach,
    periodStartYmd: '2026-11-01',
    periodEndYmd: '2026-11-30',
    ptFixedRate: 300,
    referenceDate: new Date('2026-11-30T12:00:00Z'),
  });

  assert.strictEqual(result.attendedCount, 6);
  assert.strictEqual(result.noShowPayableCount, 1);
  assert.strictEqual(result.lateCancelPayableCount, 1);
  assert.strictEqual(result.totalPayableSessions, 8); // 6 + 1 + 1
  assert.strictEqual(result.advanceCancelCount, 1);
  assert.strictEqual(result.unscheduledExpiredSessions, 3);
  assert.strictEqual(result.gymRetainedValue, 3000); // 3 * 1000 EGP retained 100% by gym
  assert.strictEqual(result.ptPayout, 2400); // 8 * 300 EGP (0 EGP for unscheduled expired & advance cancel)
  console.log('  ✓ Fady scenario passed: 8 payable (2400 EGP), 3 unscheduled expired (3000 EGP Gym retained, 0 EGP coach)');
})();

// 4. Unlimited PT package & percentage payout mode check
(() => {
  const details = findUnscheduledExpiredPtPackages(
    [
      {
        id: 'c_unlim',
        name: 'VIP',
        assignedCoachId: 'c1',
        packages: [
          {
            id: 'p_u',
            packageName: 'Unlimited PT',
            isPT: true,
            sessionsTotal: 'unlimited',
            sessionsRemaining: 'unlimited',
            endDate: '2026-11-15',
            status: 'Expired',
          },
        ],
      },
    ],
    { id: 'c1' },
    '2026-11-01',
    '2026-11-30',
    500,
    new Date('2026-11-20T12:00:00Z')
  );
  assert.strictEqual(details.length, 0);

  const pctRes = evaluateCoachPtPayouts({
    sessions: [
      { id: 's1', coachId: 'c1', date: '2026-11-05', status: 'Attended', price: 1000 },
      { id: 's2', coachId: 'c1', date: '2026-11-06', status: 'No Show', price: 1000 },
    ],
    coachIdentifiers: { id: 'c1' },
    periodStartYmd: '2026-11-01',
    periodEndYmd: '2026-11-30',
    ptRateType: 'percentage',
    ptPercentage: 35,
  });
  assert.strictEqual(pctRes.totalPayableSessions, 2);
  assert.strictEqual(pctRes.ptPayout, 700);
  console.log('  ✓ Unlimited PT ignored & percentage payout mode verified');
})();

console.log('All PT Payout & Unscheduled Expiry tests passed! ✅');
