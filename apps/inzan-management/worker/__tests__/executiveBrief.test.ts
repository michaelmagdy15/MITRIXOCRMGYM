import { describe, expect, it } from 'vitest';
import { buildExecutiveBrief } from '../executiveBrief';
import { computeMasterCrmMetrics } from '../../shared/masterAnalytics';
import type { MasterDashboardPayload } from '../../shared/types';

describe('executiveBrief', () => {
  it('formats crisp WhatsApp markdown and obsidian HTML executive morning brief', () => {
    const metrics = computeMasterCrmMetrics({
      monthKey: '2026-12',
      todayIso: '2026-12-09',
      payments: [
        {
          id: 'p1',
          data: {
            amount_paid: 25000,
            date: '2026-12-09',
            status: 'paid',
            type: 'new',
            packageName: 'Annual Membership',
          },
        },
      ],
      clients: [
        { id: 'c1', data: { status: 'Active', startDate: '2024-01-01', expiryDate: '2026-12-11', name: 'Ali', phone: '01001234567' } },
      ],
      attendance: [
        { id: 'a1', data: { date: '2026-12-09T17:00:00.000Z', clientId: 'c1' } },
      ],
      classSchedules: [],
      coaches: [],
      lockers: [
        { id: 'l1', data: { number: 'A12', groupName: 'Men', status: 'Maintenance', isOnline: false } },
      ],
      pointsWallets: [{ id: 'c1', data: { memberId: 'c1', balance: 2100, totalEarned: 2100 } }],
    });

    const payload: MasterDashboardPayload = {
      monthKey: '2026-12',
      todayIso: '2026-12-09',
      monthElapsedPct: 30,
      crmConnected: true,
      targets: {
        monthKey: '2026-12',
        totalRevenueTarget: 100000,
        salesRevenueTarget: 60000,
        fitnessRevenueTarget: 40000,
        acquisitionsTarget: 10,
        renewalsTarget: 10,
        activeMembersTarget: 50,
        monthlyCheckinsTarget: 200,
        dailyCheckinsTarget: 20,
      },
      ...metrics,
      workflows: {
        weeklyPlansCount: 2,
        weeklyPlanAvgProgressPct: 50,
        openTasksCount: 4,
        q1TasksCount: 1,
        overdueTasksCount: 1,
        openRequestsCount: 2,
        pendingApprovalsCount: 3,
        openCasesTotal: 2,
        casesByType: { complaints: 1, concerns: 0, refunds: 1 },
        avgCaseResolutionHours: 4,
        openIncidentsCount: 1,
        criticalIncidentsCount: 1,
        latestIncidents: [],
        latestCases: [],
        todayChecklistCompletionPct: 75,
        todayChecklistCompletedCount: 3,
        todayChecklistTotalCount: 4,
      },
      driveStatus: {
        rootFolderId: 'root',
        mode: 'seeded_catalog',
        lastSyncedAt: null,
        itemCount: 218,
        lastError: null,
        serviceAccountConfigured: false,
      },
    };

    const brief = buildExecutiveBrief(payload, [
      { department: 'Sales', updatedThisMonth: true, planFileName: 'Dec Plan.docx' },
      { department: 'Fitness', updatedThisMonth: false, planFileName: null },
    ]);

    expect(brief.subject).toContain('25,000 EGP');
    expect(brief.markdownText).toContain('Total MTD Revenue: *25,000 EGP*');
    expect(brief.markdownText).toContain('Retention & PT Radar:');
    expect(brief.markdownText).toContain('Billing & Discount Integrity:');
    expect(brief.markdownText).toContain('Pending Monthly Drive Plans: Fitness');
    expect(brief.htmlText).toContain('[ INZAN MORNING EXECUTIVE BRIEF ]');
    expect(brief.htmlText).toContain('1 flagged');
  });
});
