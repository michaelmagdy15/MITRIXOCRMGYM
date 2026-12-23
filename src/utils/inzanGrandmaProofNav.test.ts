import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildSalesSidebarGroups, getSalesSubViewGroupForSection } from './salesSidebarConfig';
import { computeMemberDashboardMetrics } from '../components/member/InzanMemberDashboardTab';
import type { Attendance, Client } from '../types';

describe('INZAN Grandma-Proof Sales Sidebar & Member Dashboard', () => {
  it('consolidates Sales Rep sidebar to exactly 5 core Sales Desk items with no duplicates or manager tools', () => {
    const groups = buildSalesSidebarGroups(false);
    const desk = groups.find((g) => g.id === 'desk');
    const manager = groups.find((g) => g.id === 'manager');
    assert.ok(desk);
    assert.equal(desk.items.length, 5);
    assert.deepEqual(
      desk.items.map((i) => i.label),
      ['My Day', 'Leads Board', 'Members & Renewals', 'Prices, Quotes & Scripts', 'My Target & Commission']
    );
    assert.equal(manager, undefined);
    const allIds = groups.flatMap((g) => g.items.map((i) => i.id));
    assert.equal(allIds.includes('tab-clients'), false);
    assert.equal(getSalesSubViewGroupForSection('agenda')?.id, 'daily');
    assert.equal(getSalesSubViewGroupForSection('quotes')?.id, 'closing');
    assert.equal(getSalesSubViewGroupForSection('cockpit')?.id, 'numbers');
  });

  it('adds 3 Manager Tools for Sales Managers while keeping the 5 core Sales Desk items', () => {
    const groups = buildSalesSidebarGroups(true);
    const desk = groups.find((g) => g.id === 'desk');
    const manager = groups.find((g) => g.id === 'manager');
    assert.equal(desk?.items.length, 5);
    assert.ok(manager);
    assert.deepEqual(
      manager.items.map((i) => i.section),
      ['corporate', 'templates', 'blacklist']
    );
  });

  it('computes accurate RedGITS-style member dashboard metrics', () => {
    const now = new Date('2026-12-23T12:00:00.000Z');
    const client = {
      id: 'redgits-33128',
      memberId: '5503',
      name: 'Osama Darwish',
      phone: '01012345678',
      status: 'Active',
      branch: 'Garden 8',
      createdAt: '2026-10-01T10:00:00.000Z',
      totalVisitsCount: 35,
      freePtSessionsTotal: 3,
      freePtSessionsUsed: 1,
      invitationsTotal: 12,
      invitationsUsed: 2,
      freezeAllowanceDays: 60,
      freezeDaysUsed: 10,
      packages: [
        {
          id: 'p1',
          packageName: 'Basic Membership',
          status: 'Active',
          startDate: '2026-10-01',
          endDate: '2027-10-01',
          sessionsRemaining: 282,
        },
        {
          id: 'p2',
          packageName: '12 Sessions PT',
          hierarchy: 'Secondary',
          status: 'Active',
          totalSessions: 12,
          sessionsRemaining: 8,
        },
      ],
    } as unknown as Client;

    const attendances = [
      { id: 'a1', clientId: 'redgits-33128', date: '2026-12-23', timestamp: '2026-12-23T10:00:00Z' },
      { id: 'a2', clientId: 'redgits-33128', date: '2026-12-10', timestamp: '2026-12-10T10:00:00Z' },
      { id: 'a3', clientId: 'redgits-33128', date: '2026-11-28', timestamp: '2026-11-28T10:00:00Z' },
    ] as unknown as Attendance[];

    const metrics = computeMemberDashboardMetrics({
      client,
      attendances,
      isSecondaryPackageItem: (pkg) => pkg?.hierarchy === 'Secondary' || /pt/i.test(String(pkg?.packageName || '')),
      getDaysRemainingToRenew: () => 282,
      resolvePackageBenefits: () => ({
        invTotal: 12,
        invUsed: 2,
        freezeTotal: 60,
        freezeUsed: 10,
        freePtTotal: 3,
        freePtUsed: 1,
      }),
      mergedTimeline: [{ text: 'Member asked for evening coach', author: 'Abdelrahman', date: '2026-12-22' }],
      now,
    });

    assert.equal(metrics.membershipStatus, 'Active');
    assert.equal(metrics.daysLeft, 282);
    assert.equal(metrics.checkInsThisMonth, 2);
    assert.equal(metrics.totalVisits, 35);
    assert.equal(metrics.checkedInToday, true);
    assert.equal(metrics.paidPtRemaining, 8);
    assert.equal(metrics.paidPtTotal, 12);
    assert.equal(metrics.freePtRemaining, 2);
    assert.equal(metrics.invitesRemaining, 10);
    assert.equal(metrics.freezeDaysRemaining, 50);
    assert.equal(metrics.latestNote?.text, 'Member asked for evening coach');
    assert.equal(metrics.totalNotesCount, 1);
  });
});
