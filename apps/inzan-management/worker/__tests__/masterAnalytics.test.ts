import { describe, expect, it } from 'vitest';
import {
  buildDrilldownPayload,
  classifyPaymentStream,
  computeAttendanceDropAlerts,
  computeBillingIntegrity,
  computeMasterCrmMetrics,
  computePtUtilisationAlerts,
  computeWinBackList,
} from '../../shared/masterAnalytics';

describe('masterAnalytics', () => {
  it('classifies sales vs fitness payments with exact MTD total invariance', () => {
    expect(classifyPaymentStream({ packageName: '6 Months Membership', type: 'new' }).stream).toBe('sales');
    expect(classifyPaymentStream({ packageName: '16 Sessions - Group PT from 3 to 5 Persons', coachName: 'Ali' }).stream).toBe('fitness');
    expect(classifyPaymentStream({ packageName: 'Pilates Studio Pack', category: 'Classes' }).bucketKey).toBe('classes');
    expect(classifyPaymentStream({ packageName: 'Nutrition Consultation 4 Weeks' }).bucketKey).toBe('wellness');
  });

  it('aggregates financials, acquisitions, renewals, check-ins, lockers, fitness, and loyalty KPIs', () => {
    const res = computeMasterCrmMetrics({
      monthKey: '2026-12',
      todayIso: '2026-12-09',
      payments: [
        {
          id: 'p1',
          data: {
            amount_paid: 20000,
            date: '2026-12-03',
            status: 'paid',
            type: 'new',
            packageName: '6 Months Membership',
            salesName: 'Abdelrahman Simary',
            clientId: 'c1',
          },
        },
        {
          id: 'p2',
          data: {
            amount: 8000,
            date: '2026-12-05',
            status: 'paid',
            type: 'renew',
            isRenewal: true,
            packageName: '12 Months Membership',
            salesName: 'Abdelrahman Simary',
            clientId: 'c2',
          },
        },
        {
          id: 'p3',
          data: {
            amount: 7650,
            date: '2026-12-07',
            status: 'paid',
            packageName: '16 Sessions - Group PT from 3 to 5 Persons',
            coachName: 'Ahmed Tarek',
            clientId: 'c1',
          },
        },
        {
          id: 'p4-prev',
          data: {
            amount: 10000,
            date: '2026-11-15',
            status: 'paid',
            packageName: '3 Months Membership',
          },
        },
        {
          id: 'p5-refund',
          data: {
            amount: 5000,
            date: '2026-12-04',
            status: 'refunded',
            packageName: '6 Months Membership',
          },
        },
      ],
      clients: [
        {
          id: 'c1',
          data: {
            status: 'Active',
            startDate: '2023-01-10',
            expiryDate: '2026-12-12',
            memberId: '101',
            createdAt: '2026-12-03',
            referredBy: 'c2',
          },
        },
        {
          id: 'c2',
          data: {
            status: 'Active',
            startDate: '2024-06-01',
            expiryDate: '2027-06-01',
            memberId: '102',
          },
        },
        {
          id: 'c3-dup',
          data: {
            status: 'Active',
            mergedInto: 'c1',
          },
        },
      ],
      attendance: [
        { id: 'a1', data: { date: '2026-12-09T16:15:00.000Z', clientId: 'c1', packageName: '6 Months Membership' } },
        { id: 'a2', data: { date: '2026-12-09T16:45:00.000Z', clientId: 'c2', packageName: '6 Months Membership' } },
        { id: 'a3', data: { date: '2026-12-02T08:00:00.000Z', clientId: 'c1', packageName: 'Pilates Class' } },
      ],
      classSchedules: [
        {
          id: 'cs1',
          data: {
            date: '2026-12-08',
            coachName: 'Sarah Maghawry',
            category: 'Gymnastics',
            capacity: 15,
            checkedIn: ['c1', 'c2', 'c3'],
          },
        },
      ],
      coaches: [
        { id: 'ch1', data: { name: 'Ahmed Tarek', active: true } },
        { id: 'ch2', data: { name: 'Old Coach', active: false } },
      ],
      lockers: [
        { id: 'l1', data: { number: 'M1', status: 'Occupied', assignedTo: 'c1', groupName: 'Men' } },
        { id: 'l2', data: { number: 'M2', status: 'Maintenance', hardwareStatus: 'maintenance', groupName: 'Men' } },
        { id: 'l3', data: { number: 'W1', status: 'Available', groupName: 'Women' } },
      ],
      pointsWallets: [
        { id: 'c1', data: { memberId: '101', totalEarned: 3500, balance: 3200 } },
        { id: 'c2', data: { memberId: '102', totalEarned: 2100, balance: 2100 } },
      ],
    });

    expect(res.financials.salesMtdRevenue).toBe(28000);
    expect(res.financials.fitnessMtdRevenue).toBe(7650);
    expect(res.financials.totalMtdRevenue).toBe(35650);
    expect(res.financials.previousMonthRevenue).toBe(10000);

    expect(res.memberships.activeMembers).toBe(2);
    expect(res.memberships.expiringIn7Days).toBe(1);
    expect(res.memberships.acquisitionsCount).toBe(1);
    expect(res.memberships.renewalsCount).toBe(1);

    expect(res.checkIns.dailyCount).toBe(2);
    expect(res.checkIns.monthlyCount).toBe(3);
    expect(res.checkIns.peakHourLabel).toBe('6 PM'); // 16:00 UTC + 2h Cairo = 18:00 (6 PM)

    expect(res.fitnessPerformance.activeTrainers).toBe(1);
    expect(res.fitnessPerformance.ptClients).toBe(1);
    expect(res.fitnessPerformance.ptSessions).toBe(16);
    expect(res.fitnessPerformance.classSessions).toBe(1);
    expect(res.fitnessPerformance.classAttendance).toBe(3);

    expect(res.lockers.total).toBe(3);
    expect(res.lockers.assigned).toBe(1);
    expect(res.lockers.issuesCount).toBe(1);

    expect(res.loyalty.tiers.resident).toBe(1); // 3+ yr + 3500 pts
    expect(res.loyalty.tiers.resilient).toBe(1); // 2+ yr + 2100 pts
    expect(res.historicalTrends).toHaveLength(6);
    expect(res.historicalTrends[4]!.totalRevenue).toBe(10000);
    expect(res.historicalTrends[5]!.totalRevenue).toBe(35650);
    expect(res.loyalty.radar.length).toBeGreaterThanOrEqual(1);
    expect(res.leaderboards.sales[0]!.name).toBe('Abdelrahman Simary');
    expect(res.leaderboards.sales[0]!.secondaryMetric).toBe(50);
    expect(res.leaderboards.sales[0]!.subtitle).toContain('2 deals MTD · 1 ren (50%)');
    expect(res.leaderboards.fitness[0]!.name).toBe('Ahmed Tarek');
  });

  it('builds drilldown payloads for expiring_7d, sales_slice, and lockers_issues', () => {
    const input = {
      monthKey: '2026-12',
      todayIso: '2026-12-09',
      payments: [
        { id: 'p1', data: { amount_paid: 20000, date: '2026-12-03', status: 'paid', type: 'new', packageName: '6 Months Membership', clientName: 'Hassan' } },
      ],
      clients: [
        { id: 'c1', data: { name: 'Hassan', phone: '01009998877', status: 'Active', expiryDate: '2026-12-11', packageName: '6 Months Membership' } },
      ],
      attendance: [],
      classSchedules: [],
      coaches: [],
      lockers: [
        { id: 'l2', data: { number: 'M2', status: 'Maintenance', hardwareStatus: 'fault', groupName: 'Men' } },
      ],
      pointsWallets: [],
    };
    const exp = buildDrilldownPayload(input, 'expiring_7d');
    expect(exp.totalCount).toBe(1);
    expect(exp.rows[0]!.name).toBe('Hassan');
    expect(String(exp.rows[0]!.whatsappUrl)).toContain('https://wa.me/201009998877');

    const sales = buildDrilldownPayload(input, 'sales_slice', 'memberships');
    expect(sales.totalCount).toBe(1);
    expect(sales.totalAmountEgp).toBe(20000);

    const lockerIssues = buildDrilldownPayload(input, 'lockers_issues');
    expect(lockerIssues.totalCount).toBe(1);
    expect(lockerIssues.rows[0]!.lockerNumber).toBe('M2');
  });

  it('detects high_discount, upgrade_full_charge, and unapproved_refund anomalies and builds drilldown', () => {
    const payments = [
      {
        id: 'p-disc',
        data: {
          amount_paid: 6000,
          originalAmount: 10000,
          discountReason: '',
          date: '2026-12-06',
          status: 'paid',
          clientName: 'Sara',
          packageName: '6 Months Membership',
          salesName: 'Nour',
        },
      },
      {
        id: 'p-upg',
        data: {
          amount_paid: 20000,
          originalAmount: 20000,
          previousPaidAmount: 8000,
          type: 'upgrade',
          isUpgradePayment: true,
          date: '2026-12-07',
          status: 'paid',
          clientName: 'Omar',
          packageName: '12 Months Membership',
          salesName: 'Nour',
        },
      },
      {
        id: 'p-ref-unapproved',
        data: {
          amount_paid: 5000,
          date: '2026-12-08',
          status: 'refunded',
          clientId: 'm-99',
          clientName: 'Kareem',
          packageName: '3 Months Membership',
        },
      },
      {
        id: 'p-ref-approved',
        data: {
          amount_paid: 4000,
          date: '2026-12-08',
          status: 'refunded',
          clientId: 'm-100',
          clientName: 'Laila',
          packageName: '3 Months Membership',
        },
      },
    ];
    const openCases = [
      { caseType: 'refund', status: 'resolved', memberId: 'm-100', memberName: 'Laila', amountEgp: 4000 },
    ];

    const integrity = computeBillingIntegrity(payments, '2026-12', openCases);
    expect(integrity.totalFlagged).toBe(3);
    expect(integrity.highDiscountCount).toBe(1);
    expect(integrity.upgradeFullChargeCount).toBe(1);
    expect(integrity.unapprovedRefundCount).toBe(1);
    expect(integrity.items.map((i) => i.type).sort()).toEqual([
      'high_discount',
      'unapproved_refund',
      'upgrade_full_charge',
    ]);

    const dd = buildDrilldownPayload(
      {
        monthKey: '2026-12',
        todayIso: '2026-12-09',
        payments,
        clients: [],
        attendance: [],
        classSchedules: [],
        coaches: [],
        lockers: [],
        pointsWallets: [],
        openCases,
      },
      'billing_anomalies'
    );
    expect(dd.totalCount).toBe(3);
    expect(dd.rows).toHaveLength(3);
  });

  it('computes Win-Back (30-90d), Attendance-Drop (50%+ / 3w), PT Utilisation alerts, and drilldowns', () => {
    const todayIso = '2026-12-10';
    const clients = [
      {
        id: 'wb-eligible',
        data: {
          name: 'Tarek Expired',
          phone: '01001112233',
          status: 'Expired',
          membershipExpiry: '2026-10-25', // 46d ago
          startDate: '2025-01-01',
          primaryPackageName: '6 Months Membership',
          memberId: {},
        },
      },
      {
        id: 'wb-renewed',
        data: {
          name: 'Nadia Renewed',
          phone: '01004445566',
          status: 'Expired',
          membershipExpiry: '2026-10-20',
          memberId: '502',
        },
      },
      {
        id: 'wb-too-recent',
        data: {
          name: 'Recent Exp',
          status: 'Expired',
          membershipExpiry: '2026-12-01', // 9d ago
        },
      },
      {
        id: 'drop-member',
        data: {
          name: 'Youssef Drop',
          phone: '01007778899',
          status: 'Active',
          membershipExpiry: '2027-02-01',
          coachName: 'Ahmed Tarek',
          packageName: '12 Months Membership',
          memberId: '601',
        },
      },
      {
        id: 'pt-stalled',
        data: {
          name: 'Salma PT',
          phone: '01009990011',
          status: 'Active',
          membershipExpiry: '2026-12-20', // 10d left
          packages: [
            {
              id: 'pkg-pt-1',
              packageName: '16 Sessions PT',
              category: 'Personal Training',
              status: 'Active',
              trainerName: 'Ahmed Tarek',
              totalSessions: 16,
              sessionsUsed: 6,
              sessionsRemaining: 10,
              startDate: '2026-11-01',
              endDate: '2026-12-18', // 8d left
            },
            {
              id: 'pkg-class-ignored',
              packageName: '8 Sessions Group Class',
              category: 'Classes',
              status: 'Active',
              totalSessions: 8,
              sessionsUsed: 0,
              sessionsRemaining: 8,
            },
          ],
        },
      },
    ];

    const attendance = [
      // Win-back last visit
      { id: 'a-wb', data: { clientId: 'wb-eligible', date: '2026-10-22T12:00:00Z' } },
      // Drop member: 4 unique days in prior 21d (Nov 10, 12, 14, 16) + duplicate same-day check-in; 1 visit in recent 21d (Dec 02) -> 75% drop
      { id: 'a-d1', data: { clientId: 'drop-member', date: '2026-11-10T10:00:00Z' } },
      { id: 'a-d2', data: { clientId: 'drop-member', date: '2026-11-12T10:00:00Z' } },
      { id: 'a-d2-dup', data: { clientId: 'drop-member', date: '2026-11-12T10:05:00Z' } },
      { id: 'a-d3', data: { clientId: 'drop-member', date: '2026-11-14T10:00:00Z' } },
      { id: 'a-d4', data: { clientId: 'drop-member', date: '2026-11-16T10:00:00Z' } },
      { id: 'a-d5', data: { clientId: 'drop-member', date: '2026-12-02T10:00:00Z' } },
      // PT stalled member last PT session 20d ago
      { id: 'a-pt', data: { clientId: 'pt-stalled', packageName: '16 Sessions PT', sessionDate: '2026-11-20' } },
    ];

    const payments = [
      { id: 'pay-ren', data: { clientId: 'wb-renewed', date: '2026-11-05', amount_paid: 9000, status: 'paid' } },
    ];
    const pointsWallets = [{ id: 'wb-eligible', data: { totalEarned: 1500, balance: 1200 } }];

    const winBack = computeWinBackList(clients, attendance, payments, pointsWallets, todayIso);
    expect(winBack).toHaveLength(1);
    expect(winBack[0]!.name).toBe('Tarek Expired');
    expect(winBack[0]!.daysSinceExpiry).toBe(46);
    expect(winBack[0]!.lastVisitDate).toBe('2026-10-22');
    expect(winBack[0]!.loyaltyTier).toBe('regular');
    expect(winBack[0]!.whatsappUrl).toContain('https://wa.me/201001112233');

    const drops = computeAttendanceDropAlerts(clients, attendance, todayIso);
    expect(drops).toHaveLength(1);
    expect(drops[0]!.name).toBe('Youssef Drop');
    expect(drops[0]!.priorVisits).toBe(4);
    expect(drops[0]!.recentVisits).toBe(1);
    expect(drops[0]!.dropPct).toBe(75);

    const ptAlerts = computePtUtilisationAlerts(clients, attendance, todayIso);
    expect(ptAlerts).toHaveLength(1);
    expect(ptAlerts[0]!.name).toBe('Salma PT');
    expect(ptAlerts[0]!.alertKind).toBe('both');
    expect(ptAlerts[0]!.sessionsRemaining).toBe(10);

    const input = {
      monthKey: '2026-12',
      todayIso,
      payments,
      clients,
      attendance,
      classSchedules: [],
      coaches: [],
      lockers: [],
      pointsWallets,
    };
    expect(buildDrilldownPayload(input, 'win_back').totalCount).toBe(1);
    expect(buildDrilldownPayload(input, 'attendance_drop').totalCount).toBe(1);
    expect(buildDrilldownPayload(input, 'pt_utilisation').totalCount).toBe(1);
  });
});
