import { describe, expect, it } from 'vitest';
import {
  buildDrilldownPayload,
  classifyPaymentStream,
  computeMasterCrmMetrics,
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
});
