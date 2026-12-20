import type { Client, User } from '../types';

export type SalesTaskPriority = 'high' | 'medium' | 'low';
export type SalesTaskStatus = 'todo' | 'in_progress' | 'done';

export interface SalesTask {
  id: string;
  title: string;
  leadId: string;
  leadName: string;
  leadPhone?: string;
  assigneeId: string;
  assigneeName: string;
  priority: SalesTaskPriority;
  status: SalesTaskStatus;
  dueAt: string; // ISO string or YYYY-MM-DDTHH:mm
  notes?: string;
  createdBy: string;
  createdAt: string;
  completedAt?: string;
}

export interface SalesPinnedNote {
  id: string;
  leadId: string;
  leadName: string;
  content: string;
  isPinned: boolean;
  tags?: string[];
  authorId: string;
  authorName: string;
  createdAt: string;
  updatedAt: string;
}

export type SalesMessageChannel = 'whatsapp' | 'email';
export type SalesTemplateCategory =
  | 'cadence'
  | 'objection'
  | 'renewal'
  | 'tour'
  | 'corporate'
  | 'general';

export interface SalesMessageTemplate {
  id: string;
  name: string;
  channel: SalesMessageChannel;
  category: SalesTemplateCategory;
  lang: 'ar' | 'en';
  subject?: string;
  body: string;
  updatedAt?: string;
}

export type AssignmentRuleStrategy = 'round_robin' | 'least_loaded' | 'fixed_rep';

export interface SalesAssignmentRule {
  id: string;
  name: string;
  enabled: boolean;
  strategy: AssignmentRuleStrategy;
  matchSources: string[];
  matchCorporate: boolean;
  eligibleRepIds: string[];
  fixedRepId?: string;
  lastAssignedIndex: number;
  updatedAt?: string;
}

export interface PinnedSalesViewPreset {
  id: string;
  name: string;
  bucket:
    | 'fresh'
    | 'walkin'
    | 'rotated'
    | 'assigned_by_manager'
    | 'following'
    | 'no_answer'
    | 'expired_members'
    | 'out_of_selection'
    | 'converted';
  sourceFilter: string;
  branchFilter: string;
  scoreTierFilter: 'all' | 'hot' | 'warm' | 'cold';
  untouchedFilter: 'all' | '24h' | '3d' | '7d';
  notesFilter: 'all' | 'no_notes' | 'has_notes';
  pinned: boolean;
}

export interface TemplateVariableContext {
  first_name?: string;
  full_name?: string;
  goal?: string;
  zone?: string;
  expiry_date?: string;
  rep_name?: string;
  package?: string;
  branch?: string;
}

export const TEMPLATE_MERGE_VARIABLES: Array<{ token: string; label: string }> = [
  { token: '{{first_name}}', label: 'First Name' },
  { token: '{{full_name}}', label: 'Full Name' },
  { token: '{{goal}}', label: 'Fitness Goal' },
  { token: '{{zone}}', label: 'Zone' },
  { token: '{{expiry_date}}', label: 'Expiry Date' },
  { token: '{{rep_name}}', label: 'Sales Rep' },
  { token: '{{package}}', label: 'Package' },
  { token: '{{branch}}', label: 'Branch' },
];

export const DEFAULT_INZAN_MESSAGE_TEMPLATES: SalesMessageTemplate[] = [
  {
    id: 'tpl-cadence-day0-ar',
    name: 'Touch 1 · ترحيب + تحديد الهدف (عربي)',
    channel: 'whatsapp',
    category: 'cadence',
    lang: 'ar',
    body: 'أهلاً يا {{first_name}}! معاك {{rep_name}} من INZAN Athletics ({{branch}}). شفت اهتمامك بـ {{goal}} — تحب نحدد معاد جولة سريعة في {{zone}} النهاردة أو بكرة وتشوف البرامج المناسبة ليك؟',
  },
  {
    id: 'tpl-cadence-day0-en',
    name: 'Touch 1 · Welcome & Goal Audit (EN)',
    channel: 'whatsapp',
    category: 'cadence',
    lang: 'en',
    body: 'Hey {{first_name}}, this is {{rep_name}} from INZAN Athletics ({{branch}}). Saw your inquiry about {{goal}}! Would you like to lock a quick tour of {{zone}} today or tomorrow so we match the right plan for you?',
  },
  {
    id: 'tpl-objection-price-ar',
    name: 'معالجة اعتراض السعر · القيمة (عربي)',
    channel: 'whatsapp',
    category: 'objection',
    lang: 'ar',
    body: 'فاهمك تماماً يا {{first_name}}. في INZAN باقة {{package}} شاملة التدريب، الاستشفاء، والتغذية مع متابعة حقيقية لهدف {{goal}} — وعندنا خطط تقسيط ومرونة تبدأ معاك بأقل عبء. تحب أشرحلك التفاصيل في 3 دقايق؟',
  },
  {
    id: 'tpl-objection-busy-en',
    name: 'Objection · Too Busy Schedule (EN)',
    channel: 'whatsapp',
    category: 'objection',
    lang: 'en',
    body: 'Totally get how packed your schedule is, {{first_name}}! Our 45-minute express blocks + open 6AM-12AM floor in {{branch}} are built for busy executives focused on {{goal}}. Want me to reserve a trial slot at your easiest hour?',
  },
  {
    id: 'tpl-renewal-vip-ar',
    name: 'تجديد اشتراك VIP قبل الانتهاء (عربي)',
    channel: 'whatsapp',
    category: 'renewal',
    lang: 'ar',
    body: 'كابتن {{first_name}}! اشتراكك ({{package}}) هيخلص يوم {{expiry_date}}. جهزنالك أولوية التجديد بدون فقدان الاستمرارية في {{zone}} + هدية تقييم أداء. تحب أثبتلك التجديد النهاردة؟',
  },
  {
    id: 'tpl-corporate-intro-email',
    name: 'Corporate Wellness Proposal Follow-up',
    channel: 'email',
    category: 'corporate',
    lang: 'en',
    subject: 'INZAN Athletics Corporate Wellness Partnership — {{branch}}',
    body: 'Hello {{full_name}},\n\nFollowing up from INZAN Athletics ({{branch}}) regarding our Corporate Wellness tiers tailored for your team\'s {{goal}} objectives across {{zone}}.\n\nLet us know your preferred time for a 15-minute walkthrough and custom headcount quote.\n\nBest regards,\n{{rep_name}}',
  },
];

export const DEFAULT_INZAN_ASSIGNMENT_RULES: SalesAssignmentRule[] = [
  {
    id: 'rule-round-robin-digital',
    name: 'Digital & Social Inbound (Round-Robin)',
    enabled: true,
    strategy: 'round_robin',
    matchSources: ['Social Media', 'Instagram', 'Facebook', 'Website', 'Ad Campaign', 'WhatsApp'],
    matchCorporate: false,
    eligibleRepIds: [],
    lastAssignedIndex: -1,
  },
  {
    id: 'rule-least-loaded-walkin',
    name: 'Walk-In & Referral Overflow (Least Loaded)',
    enabled: false,
    strategy: 'least_loaded',
    matchSources: ['Walk-in', 'Referral'],
    matchCorporate: false,
    eligibleRepIds: [],
    lastAssignedIndex: -1,
  },
];

export const DEFAULT_PINNED_SALES_VIEWS: PinnedSalesViewPreset[] = [
  {
    id: 'preset-hot-walkins',
    name: 'My Hot Walk-Ins',
    bucket: 'walkin',
    sourceFilter: 'all',
    branchFilter: 'all',
    scoreTierFilter: 'hot',
    untouchedFilter: 'all',
    notesFilter: 'all',
    pinned: true,
  },
  {
    id: 'preset-45d-at-risk',
    name: '45-Day At-Risk Leads',
    bucket: 'following',
    sourceFilter: 'all',
    branchFilter: 'all',
    scoreTierFilter: 'all',
    untouchedFilter: '7d',
    notesFilter: 'all',
    pinned: true,
  },
  {
    id: 'preset-expired-vips',
    name: 'Expired VIPs (Call Today)',
    bucket: 'expired_members',
    sourceFilter: 'all',
    branchFilter: 'all',
    scoreTierFilter: 'hot',
    untouchedFilter: 'all',
    notesFilter: 'all',
    pinned: true,
  },
  {
    id: 'preset-pending-pt',
    name: 'No-Answer Second Pass',
    bucket: 'no_answer',
    sourceFilter: 'all',
    branchFilter: 'all',
    scoreTierFilter: 'all',
    untouchedFilter: '24h',
    notesFilter: 'no_notes',
    pinned: true,
  },
];

export function buildTemplateVariablesFromLead(
  lead: Client | null | undefined,
  repName?: string
): TemplateVariableContext {
  const fullName = String(lead?.name || 'Athlete').trim() || 'Athlete';
  const firstName = fullName.split(/\s+/)[0] || fullName;
  const zoneCandidate =
    (lead as (Client & { selectedZones?: string[]; preferredZones?: string[] }) | null)?.selectedZones?.[0] ||
    (lead as (Client & { preferredZones?: string[] }) | null)?.preferredZones?.[0] ||
    lead?.interest ||
    'Strength & Conditioning';

  return {
    first_name: firstName,
    full_name: fullName,
    goal: String(lead?.fitnessTarget || lead?.interest || 'Strength & Transformation'),
    zone: String(zoneCandidate),
    expiry_date: lead?.membershipExpiry ? String(lead.membershipExpiry).slice(0, 10) : 'Soon',
    rep_name: String(repName || 'INZAN Team').trim(),
    package: String(lead?.packageType || 'Full Performance Membership'),
    branch: String(lead?.branch || 'Garden 8'),
  };
}

export function renderSalesTemplate(
  templateBody: string,
  vars: TemplateVariableContext
): string {
  const replacements: Record<string, string> = {
    '{{first_name}}': vars.first_name || 'Athlete',
    '{{full_name}}': vars.full_name || 'Athlete',
    '{{goal}}': vars.goal || 'your fitness goals',
    '{{zone}}': vars.zone || 'our training zones',
    '{{expiry_date}}': vars.expiry_date || 'soon',
    '{{rep_name}}': vars.rep_name || 'INZAN Team',
    '{{package}}': vars.package || 'Membership',
    '{{branch}}': vars.branch || 'Garden 8',
  };

  let out = String(templateBody || '');
  for (const [token, val] of Object.entries(replacements)) {
    out = out.split(token).join(val);
  }
  return out;
}

export function matchesAssignmentRule(rule: SalesAssignmentRule, lead: Client): boolean {
  if (!rule.enabled) return false;
  const srcLower = String(lead.source || '').trim().toLowerCase();
  const catLower = String(lead.category || '').trim().toLowerCase();
  const isCorp =
    srcLower.includes('corp') ||
    catLower.includes('corp') ||
    srcLower.includes('b2b');
  if (rule.matchCorporate && isCorp) return true;
  if (rule.matchSources.length === 0) return !rule.matchCorporate;
  return rule.matchSources.some((s) => {
    const target = s.trim().toLowerCase();
    return Boolean(target) && (srcLower === target || srcLower.includes(target));
  });
}

export function pickNextAssignedRep(
  rule: SalesAssignmentRule,
  reps: User[],
  activeCountsByRep: Record<string, number>
): { rep: User | null; nextIndex: number } {
  const pool =
    rule.eligibleRepIds.length > 0
      ? reps.filter((r) => rule.eligibleRepIds.includes(r.id))
      : reps;

  if (rule.strategy === 'fixed_rep' && rule.fixedRepId) {
    const hit = reps.find((r) => r.id === rule.fixedRepId) || pool[0] || null;
    return { rep: hit, nextIndex: rule.lastAssignedIndex };
  }

  if (pool.length === 0) {
    return { rep: null, nextIndex: rule.lastAssignedIndex };
  }

  if (rule.strategy === 'least_loaded') {
    const sorted = [...pool].sort((a, b) => {
      const ca = activeCountsByRep[a.id] ?? 0;
      const cb = activeCountsByRep[b.id] ?? 0;
      if (ca !== cb) return ca - cb;
      return a.name.localeCompare(b.name);
    });
    const chosen = sorted[0] ?? null;
    const chosenIdx = chosen ? pool.findIndex((r) => r.id === chosen.id) : rule.lastAssignedIndex;
    return { rep: chosen, nextIndex: chosenIdx };
  }

  // Round-robin
  const nextIndex = (rule.lastAssignedIndex + 1 + pool.length) % pool.length;
  return { rep: pool[nextIndex] ?? null, nextIndex };
}

export function classifyTaskTiming(
  dueAt: string,
  status: SalesTaskStatus,
  nowMs = Date.now()
): 'done' | 'overdue' | 'today' | 'upcoming' {
  if (status === 'done') return 'done';
  const dueMs = Date.parse(dueAt);
  if (!Number.isFinite(dueMs)) return 'upcoming';

  const now = new Date(nowMs);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const endOfToday = startOfToday + 24 * 60 * 60 * 1000 - 1;

  if (dueMs < nowMs) return 'overdue';
  if (dueMs >= startOfToday && dueMs <= endOfToday) return 'today';
  return 'upcoming';
}

export type GroupByLeadField = 'salesRep' | 'source' | 'bucket' | 'status';

export function groupLeadsForView<T extends Client>(
  leads: T[],
  options: {
    groupBy: GroupByLeadField;
    resolveRepName: (repId?: string, fallbackName?: string) => string;
    resolveBucketLabel: (lead: T) => string;
    maskRepNames?: boolean;
  }
): Array<{ key: string; label: string; items: T[] }> {
  const map = new Map<string, { label: string; items: T[] }>();
  for (const lead of leads) {
    let key = 'other';
    let label = 'Other';
    if (options.groupBy === 'salesRep') {
      if (options.maskRepNames) {
        key = 'my_pipeline';
        label = 'My Assigned Pipeline';
      } else {
        const rep = options.resolveRepName(lead.assignedTo, lead.salesName || lead.salesRep);
        key = rep.toLowerCase() || 'unassigned';
        label = rep || 'Unassigned';
      }
    } else if (options.groupBy === 'source') {
      const src = String(lead.source || 'Other').trim() || 'Other';
      key = src.toLowerCase();
      label = src;
    } else if (options.groupBy === 'bucket') {
      label = options.resolveBucketLabel(lead);
      key = label.toLowerCase();
    } else {
      const st = String(lead.status || 'Lead').trim() || 'Lead';
      key = st.toLowerCase();
      label = st;
    }

    let grp = map.get(key);
    if (!grp) {
      grp = { label, items: [] };
      map.set(key, grp);
    }
    grp.items.push(lead);
  }

  return Array.from(map.entries())
    .map(([key, val]) => ({ key, label: val.label, items: val.items }))
    .sort((a, b) => b.items.length - a.items.length);
}

export interface SharedSalesCustomView {
  id: string;
  name: string;
  bucket: PinnedSalesViewPreset['bucket'];
  sourceFilter: string;
  branchFilter: string;
  scoreTierFilter: 'all' | 'hot' | 'warm' | 'cold';
  untouchedFilter: 'all' | '24h' | '3d' | '7d';
  notesFilter: 'all' | 'no_notes' | 'has_notes';
  pinned?: boolean;
  shared?: boolean;
  createdBy: string;
  createdByName: string;
  createdAt: string;
}

export interface UnifiedCallLogRow {
  id: string;
  leadId: string;
  leadName: string;
  leadPhone: string;
  leadStatus: string;
  leadSource: string;
  channel: string;
  outcome: string;
  notes: string;
  author: string;
  dateIso: string;
  timestampMs: number;
  nextFollowUp?: string;
}

export interface CallLogMetricsSummary {
  totalCalls: number;
  answeredCount: number;
  answerRatePct: number;
  trialsScheduled: number;
  interestedCount: number;
}

export function extractUnifiedCallLogs(
  leads: Client[],
  options: {
    canSeeAllSalesNumbers: boolean;
    currentUserId?: string;
    currentUserName?: string;
  }
): UnifiedCallLogRow[] {
  const rows: UnifiedCallLogRow[] = [];
  const seenKeys = new Set<string>();
  const myId = options.currentUserId || '';
  const myNameLower = String(options.currentUserName || '').trim().toLowerCase();

  for (const lead of leads) {
    if (!lead || lead.isDeleted) continue;
    const isMine =
      options.canSeeAllSalesNumbers ||
      !lead.assignedTo ||
      (myId && lead.assignedTo === myId) ||
      (myNameLower &&
        String(lead.salesName || lead.salesRep || '')
          .trim()
          .toLowerCase() === myNameLower);
    if (!isMine) continue;

    const interactions = Array.isArray(lead.interactions) ? lead.interactions : [];
    for (const log of interactions) {
      if (!log || !log.date) continue;
      const ts = Date.parse(log.date) || 0;
      const dedupeKey = `${lead.id}::${log.date}::${log.type || ''}::${log.notes || ''}`;
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);

      rows.push({
        id: log.id || dedupeKey,
        leadId: lead.id,
        leadName: lead.name || 'Lead',
        leadPhone: lead.phone || '',
        leadStatus: lead.status || 'Lead',
        leadSource: lead.source || 'Other',
        channel: log.type || 'Call',
        outcome: log.outcome || 'Other',
        notes: log.notes || '',
        author: log.author || lead.salesName || 'Sales Team',
        dateIso: log.date,
        timestampMs: ts,
        nextFollowUp: log.nextFollowUp,
      });
    }

    if (lead.lastCall && lead.lastCall.date) {
      const lc = lead.lastCall;
      const ts = Date.parse(lc.date) || 0;
      const dedupeKey = `${lead.id}::${lc.date}::${lc.type || 'Call'}::${lc.text || ''}`;
      if (!seenKeys.has(dedupeKey)) {
        seenKeys.add(dedupeKey);
        rows.push({
          id: `lastcall-${lead.id}-${ts}`,
          leadId: lead.id,
          leadName: lead.name || 'Lead',
          leadPhone: lead.phone || '',
          leadStatus: lead.status || 'Lead',
          leadSource: lead.source || 'Other',
          channel: lc.type || 'Call',
          outcome: lc.outcome || 'Other',
          notes: lc.text || '',
          author: lc.author || lead.salesName || 'Sales Team',
          dateIso: lc.date,
          timestampMs: ts,
        });
      }
    }
  }

  return rows.sort((a, b) => b.timestampMs - a.timestampMs);
}

export function computeCallLogMetrics(rows: UnifiedCallLogRow[]): CallLogMetricsSummary {
  const totalCalls = rows.length;
  let answeredCount = 0;
  let trialsScheduled = 0;
  let interestedCount = 0;

  for (const r of rows) {
    const outLower = String(r.outcome || '').toLowerCase();
    if (!outLower.includes('not answer') && !outLower.includes('no answer')) {
      answeredCount += 1;
    }
    if (outLower.includes('trial') || outLower.includes('tour')) {
      trialsScheduled += 1;
    }
    if (outLower.includes('interest')) {
      interestedCount += 1;
    }
  }

  const answerRatePct = totalCalls > 0 ? Math.round((answeredCount / totalCalls) * 100) : 0;
  return {
    totalCalls,
    answeredCount,
    answerRatePct,
    trialsScheduled,
    interestedCount,
  };
}

export interface SalesHubNotification {
  id: string;
  kind: 'overdue_task' | 'today_task' | 'stale_lead';
  severity: 'high' | 'medium';
  title: string;
  subtitle: string;
  leadId: string;
  dueIso: string;
}

export function buildSalesNotifications(options: {
  tasks: SalesTask[];
  leads: Client[];
  currentUserId?: string;
  canSeeAllSalesNumbers: boolean;
  nowMs?: number;
}): SalesHubNotification[] {
  const nowMs = options.nowMs ?? Date.now();
  const notifs: SalesHubNotification[] = [];

  for (const t of options.tasks) {
    if (!t || t.status === 'done') continue;
    if (
      !options.canSeeAllSalesNumbers &&
      options.currentUserId &&
      t.assigneeId !== options.currentUserId
    ) {
      continue;
    }
    const timing = classifyTaskTiming(t.dueAt, t.status, nowMs);
    if (timing === 'overdue') {
      notifs.push({
        id: `notif-task-${t.id}`,
        kind: 'overdue_task',
        severity: 'high',
        title: `Overdue Task: ${t.title}`,
        subtitle: `${t.leadName}${t.assigneeName ? ` · ${t.assigneeName}` : ''}`,
        leadId: t.leadId,
        dueIso: t.dueAt,
      });
    } else if (timing === 'today') {
      notifs.push({
        id: `notif-task-${t.id}`,
        kind: 'today_task',
        severity: 'medium',
        title: `Due Today: ${t.title}`,
        subtitle: `${t.leadName}${t.assigneeName ? ` · ${t.assigneeName}` : ''}`,
        leadId: t.leadId,
        dueIso: t.dueAt,
      });
    }
  }

  const fortyFiveDaysMs = 45 * 24 * 60 * 60 * 1000;
  for (const l of options.leads) {
    if (!l || l.isDeleted || l.status !== 'Lead' || !l.assignedTo) continue;
    if (
      !options.canSeeAllSalesNumbers &&
      options.currentUserId &&
      l.assignedTo !== options.currentUserId
    ) {
      continue;
    }
    const lastTouchStr =
      l.lastCall?.date || l.comments?.[l.comments.length - 1]?.date || l.assignedAt || l.createdAt;
    const lastTouchMs = lastTouchStr ? Date.parse(String(lastTouchStr)) : NaN;
    if (!Number.isFinite(lastTouchMs)) continue;
    const ageMs = nowMs - lastTouchMs;
    if (ageMs >= fortyFiveDaysMs) {
      const daysAgo = Math.floor(ageMs / (24 * 60 * 60 * 1000));
      notifs.push({
        id: `notif-stale-${l.id}`,
        kind: 'stale_lead',
        severity: 'high',
        title: `45d+ At-Risk Lead: ${l.name || 'Prospect'}`,
        subtitle: `${daysAgo}d untouched — comment soon to avoid auto-unassign`,
        leadId: l.id,
        dueIso: String(lastTouchStr),
      });
    }
  }

  return notifs.sort((a, b) => {
    if (a.severity !== b.severity) return a.severity === 'high' ? -1 : 1;
    return (Date.parse(b.dueIso) || 0) - (Date.parse(a.dueIso) || 0);
  });
}
