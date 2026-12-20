export type InzanRedFlagSeverity = 'critical' | 'warning';
export type InzanRedFlagCategory = 'facility' | 'governance' | 'approvals' | 'probation';

export interface InzanRedFlag {
  id: string;
  severity: InzanRedFlagSeverity;
  category: InzanRedFlagCategory;
  title: string;
  detail: string;
  suggestedOwnerRole: string;
  sourceTab: string;
}

export interface RedFlagEvaluationInput {
  lockers?: any[];
  approvals?: any[];
  probationRecords?: any[];
  tasks?: any[];
  now?: Date;
}

function getAgeDays(rawDate: unknown, nowMs: number): number | null {
  if (!rawDate) return null;
  const ms = new Date(String(rawDate)).getTime();
  if (!Number.isFinite(ms)) return null;
  return (nowMs - ms) / 86_400_000;
}

/**
 * Automated Executive Red Flag Engine.
 * Surfaces operational lags (lockers out of order 1-2+ weeks), HR/Finance bias flags,
 * stalled approval bottlenecks (>48h), and probation underperformance alerts.
 */
export function computeInzanRedFlags({
  lockers = [],
  approvals = [],
  probationRecords = [],
  now = new Date(),
}: RedFlagEvaluationInput): InzanRedFlag[] {
  const nowMs = now.getTime();
  const flags: InzanRedFlag[] = [];

  // 1. Facility lag: Lockers out of order >= 7 days (warning) or >= 14 days (critical)
  for (const l of lockers) {
    const status = String(l.status || '').toLowerCase();
    const isBroken = status === 'maintenance' || status === 'out_of_order' || status === 'faulty' || l.issueReported === true;
    if (!isBroken) continue;
    const since = l.maintenanceSince || l.issueReportedAt || l.updatedAt || l.createdAt;
    const days = getAgeDays(since, nowMs);
    if (days !== null && days >= 7) {
      const wholeDays = Math.floor(days);
      flags.push({
        id: `rf-locker-${l.id || l.lockerNumber || wholeDays}`,
        severity: wholeDays >= 14 ? 'critical' : 'warning',
        category: 'facility',
        title: `Locker #${l.lockerNumber || l.number || l.id} out of order for ${wholeDays} days`,
        detail: l.issueNote || l.maintenanceReason || 'Smart locker unresolved past SLA threshold.',
        suggestedOwnerRole: 'Operations Manager',
        sourceTab: 'lockers',
      });
    }
  }

  // 2. Governance / Manager Bias & Stalled Approvals
  for (const req of approvals) {
    const st = String(req.status || 'pending').toLowerCase();
    const stages: any[] = Array.isArray(req.stages) ? req.stages : [];
    const biasStage = stages.find((s) => s.biasFlagged === true);
    if (biasStage || req.biasFlagged === true) {
      flags.push({
        id: `rf-bias-${req.id}`,
        severity: 'critical',
        category: 'governance',
        title: `Potential Manager Favoritism Flagged [${req.type || 'approval'}]`,
        detail:
          biasStage?.biasNote ||
          req.biasNote ||
          `Flagged by ${biasStage?.signedByName || 'HR / Accounting'} on ${req.requesterName || 'request'}.`,
        suggestedOwnerRole: 'General Manager',
        sourceTab: 'pending-approvals',
      });
    }

    if (st === 'pending') {
      const ageDays = getAgeDays(req.createdAt, nowMs);
      if (ageDays !== null && ageDays >= 2) {
        const hours = Math.round(ageDays * 24);
        flags.push({
          id: `rf-approval-${req.id}`,
          severity: hours >= 72 ? 'critical' : 'warning',
          category: 'approvals',
          title: `Approval stalled ${hours}h [${req.type || 'request'}]`,
          detail: `Requested by ${req.requesterName || 'Staff'} — waiting on ${stages[req.currentStageIndex || 0]?.roleLabel || req.approverRole || 'Approver'}.`,
          suggestedOwnerRole: 'General Manager',
          sourceTab: 'pending-approvals',
        });
      }
    }
  }

  // 3. Probation Alerts (New hires 1-3 months with Red Flag / low rating)
  for (const rec of probationRecords) {
    const qStatus = String(rec.qualificationStatus || '').toLowerCase();
    const avgScore = Number(rec.averageScore ?? 5);
    if (qStatus === 'red_flag' || qStatus === 'at_risk' || avgScore < 2.8) {
      flags.push({
        id: `rf-probation-${rec.id}`,
        severity: qStatus === 'red_flag' || avgScore < 2.3 ? 'critical' : 'warning',
        category: 'probation',
        title: `Probation Alert: ${rec.employeeName || 'New Hire'} [${rec.department || 'Team'}]`,
        detail: `Avg KPI score ${avgScore.toFixed(1)}/5 during Month ${rec.currentMonth || 1} probation review.`,
        suggestedOwnerRole: rec.managerName || 'Direct Manager',
        sourceTab: 'inzan-ops',
      });
    }
  }

  return flags.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'critical' ? -1 : 1));
}
