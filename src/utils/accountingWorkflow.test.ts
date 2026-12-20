import { describe, it, expect } from 'vitest';
import type { Client, Payment, Package, User } from '../types';
import {
  buildPtSessionControlRows,
  buildSalesRepProductionRows,
  buildZonesInstructorAuditRows,
  canAccountingConfirmPayment,
  getPaymentIssueYmd,
} from './accountingWorkflow';
import { isPeriodBlockedForStaff } from '../services/accountingService';
import { DEFAULT_ACCOUNTING_CONFIG } from '../types/accounting';

describe('accountingWorkflow & grace rules', () => {
  it('blocks accounting confirmation when a discounted payment still awaits GM approval', () => {
    const pendingPay: Partial<Payment> = {
      amount: 3000,
      originalAmount: 6000,
      discountValue: 50,
      discountApprovalStatus: 'pending_gm',
    };
    expect(canAccountingConfirmPayment(pendingPay).allowed).toBe(false);

    const approvedPay: Partial<Payment> = {
      ...pendingPay,
      discountApprovalStatus: 'approved',
    };
    expect(canAccountingConfirmPayment(approvedPay).allowed).toBe(true);

    const fullPricePay: Partial<Payment> = {
      amount: 6000,
      originalAmount: 6000,
    };
    expect(canAccountingConfirmPayment(fullPricePay).allowed).toBe(true);
  });

  it('aggregates sales rep & coach production by issueDate separating 0 LE complimentary', () => {
    const users: User[] = [
      { id: 'u1', name: 'Michael Sales', role: 'rep', email: 'm@inzan.com' },
      { id: 'u2', name: 'Amr Rep', role: 'rep', email: 'a@inzan.com' },
    ];
    const payments: Payment[] = [
      {
        id: 'p1',
        clientId: 'c1',
        client_name: 'Member 1',
        amount: 6000,
        amount_paid: 6000,
        date: '2026-11-30',
        issueDate: '2026-12-03T10:00:00.000Z',
        method: 'Cash',
        packageType: '1 Month Membership',
        package_category_type: 'Membership',
        sales_rep_id: 'u1',
        salesName: 'Michael Sales',
        created_at: '2026-12-03T10:00:00.000Z',
        accountingConfirmed: true,
      },
      {
        id: 'p2',
        clientId: 'c2',
        client_name: 'Member 2',
        amount: 0,
        amount_paid: 0,
        isComplimentary: true,
        date: '2026-12-04',
        issueDate: '2026-12-04T12:00:00.000Z',
        method: 'Cash',
        packageType: 'Family Complimentary Pass',
        package_category_type: 'Other',
        sales_rep_id: 'u1',
        salesName: 'Michael Sales',
        created_at: '2026-12-04T12:00:00.000Z',
        discountApprovalStatus: 'approved',
        accountingConfirmed: false,
      },
      {
        id: 'p3',
        clientId: 'c3',
        client_name: 'Member 3',
        amount: 7200,
        amount_paid: 7200,
        date: '2026-12-05',
        issueDate: '2026-12-05T15:00:00.000Z',
        method: 'Instapay',
        packageType: '8 Sessions - PT 1 on 1',
        package_category_type: 'PT',
        coachName: 'Kogy',
        sales_rep_id: 'u2',
        salesName: 'Amr Rep',
        created_at: '2026-12-05T15:00:00.000Z',
      },
    ];

    expect(getPaymentIssueYmd(payments[0])).toBe('2026-12-03');
    const decReport = buildSalesRepProductionRows(payments, users, [] as Package[], 'month', '2026-12', 'issue');
    expect(decReport.totalCollected).toBe(13200);
    expect(decReport.complimentaryCount).toBe(1);
    expect(decReport.salesRepRows.find((r) => r.repKey === 'u1')?.cashCollected).toBe(6000);
    expect(decReport.coachRows[0]?.coachName).toBe('Kogy');
    expect(decReport.coachRows[0]?.totalCollected).toBe(7200);

    // By payment date, p1 falls in 2026-11 instead of 2026-12
    const decByPayDate = buildSalesRepProductionRows(payments, users, [] as Package[], 'month', '2026-12', 'payment');
    expect(decByPayDate.totalCollected).toBe(7200);
  });

  it('tracks PT sessions used/remaining & external zone instructor paid vs free attendees', () => {
    const clients: Client[] = [
      {
        id: 'c1',
        name: 'Dina',
        phone: '0101',
        status: 'Active',
        memberId: '5010',
        packages: [
          {
            id: 'cp1',
            packageName: '12 Sessions - PT 1 on 1',
            startDate: '2026-12-01',
            endDate: '2027-01-30',
            sessionsTotal: 12,
            sessionsRemaining: 5,
            coachName: 'Kogy',
            status: 'Active',
          },
          {
            id: 'cp2',
            packageName: '8 Sessions Group Class',
            startDate: '2026-12-01',
            endDate: '2026-12-31',
            sessionsTotal: 8,
            sessionsRemaining: 4,
            status: 'Active',
          },
        ],
      },
      {
        id: 'c2',
        name: 'Tarek',
        phone: '0102',
        status: 'Active',
        memberId: '5011',
        packages: [
          {
            id: 'cp3',
            packageName: 'Premium Annual Membership',
            startDate: '2026-01-01',
            endDate: '2026-12-31',
            status: 'Active',
          },
        ],
      },
    ];

    const ptRows = buildPtSessionControlRows(clients, [], new Date('2026-12-14T12:00:00Z'));
    expect(ptRows.length).toBe(2);
    expect(ptRows[0]?.sessionsUsed).toBe(7);

    const zones = buildZonesInstructorAuditRows(
      [
        {
          id: 'b1',
          classId: 'cls1',
          className: 'SGF Kickboxing',
          coachName: 'Ezzat Heidar',
          classStartTime: '2026-12-10T18:00:00Z',
          status: 'Attended',
          clientId: 'c1',
          clientName: 'Dina',
        },
        {
          id: 'b2',
          classId: 'cls1',
          className: 'SGF Kickboxing',
          coachName: 'Ezzat Heidar',
          classStartTime: '2026-12-10T18:00:00Z',
          status: 'Attended',
          clientId: 'c2',
          clientName: 'Tarek',
          isIncludedBenefit: true,
        },
      ],
      [],
      clients,
      [],
      '2026-12'
    );
    expect(zones[0]?.classesDelivered).toBe(1);
    expect(zones[0]?.totalAttendees).toBe(2);
    expect(zones[0]?.paidAttendees).toBe(1);
    expect(zones[0]?.freeOrIncludedAttendees).toBe(1);
  });

  it('enforces month-end 2-day grace cutoff unless GM override is active', () => {
    const cfg = { ...DEFAULT_ACCOUNTING_CONFIG, gracePeriodDays: 2 };
    // On Dec 2, Nov 30 is STILL within the 2-day grace window
    expect(
      isPeriodBlockedForStaff('2026-11-30', cfg, {
        userId: 'rep1',
        now: new Date('2026-12-02T20:00:00Z'),
      }).blocked
    ).toBe(false);

    // On Dec 4, Nov 30 is blocked for regular staff
    expect(
      isPeriodBlockedForStaff('2026-11-30', cfg, {
        userId: 'rep1',
        now: new Date('2026-12-04T10:00:00Z'),
      }).blocked
    ).toBe(true);

    // With active manager grace unlock override, rep1 is allowed
    const withOverride = {
      ...cfg,
      graceUnlockOverrides: [
        {
          id: 'ov1',
          month: '2026-11',
          grantedToUserId: 'rep1',
          expiresAt: '2026-12-06T23:59:59Z',
          grantedBy: 'gm1',
          reason: 'Missed contract entry',
          createdAt: '2026-12-04T09:00:00Z',
        },
      ],
    };
    expect(
      isPeriodBlockedForStaff('2026-11-30', withOverride, {
        userId: 'rep1',
        now: new Date('2026-12-04T10:00:00Z'),
      }).blocked
    ).toBe(false);
  });
});
