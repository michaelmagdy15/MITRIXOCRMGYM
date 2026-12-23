import type { StaffMember } from '../../shared/types';

export interface LiveD1DocSummary {
  id: string;
  title: string;
  category: string;
  department: string;
  externalUrl: string;
  sensitivity?: string;
  source?: 'drive' | 'd1';
}

export interface CrmStaffEntry {
  uid: string;
  name: string;
  email: string;
  role: string;
  jobTitle: string | null;
  department: string | null;
  staffId: string | null;
  coachId: string | null;
  phone: string | null;
}

export interface SeatAssignment {
  uid: string;
  name: string;
  email: string;
  staffId?: string | null;
  coachId?: string | null;
}

export const WHO = [
  'CEO',
  'General Manager',
  'Financial Manager',
  'Marketing Manager',
  'Fitness Manager',
  'Operations Manager',
  'Sales Manager',
  'Experience Manager',
  'Assistant Sales Manager',
  'Assistant Fitness Manager',
  'Head Coach',
  'Assistant Operations Manager',
  'Floor Manager 1',
  'Floor Manager 2',
] as const;

export type OpsRoleName = (typeof WHO)[number];

export const PRI = ['High', 'Normal', 'Low'] as const;
export type OpsPriority = (typeof PRI)[number];

export const KT = ['Task', 'Initiative', 'Project', 'Event', 'Campaign'] as const;
export type OpsTaskType = (typeof KT)[number];

export type OpsTaskStatus = 'To do' | 'In progress' | 'In review' | 'Awaiting approval' | 'Done';

export const DEPTS = [
  'Management',
  'Finance',
  'Marketing',
  'Sales',
  'Experience',
  'Operations',
  'Fitness',
] as const;
export type OpsDept = (typeof DEPTS)[number];

export const CATS = ['Commons', 'Manuals', 'SOPs', 'Plans', 'Reports'] as const;
export type OpsDocCat = (typeof CATS)[number];

export const TYP = ['Daily task', 'Checklist', 'Audit', 'Review', 'Update', 'Report'] as const;
export type OpsAutoType = (typeof TYP)[number];

export const FREQ = ['Every day', 'Every week', 'Every month'] as const;
export type OpsAutoFreq = (typeof FREQ)[number];

export const DOW = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
export const LEV = ['Upper', 'Middle', 'Lower'] as const;
export const START = ['January', 'February', 'March'] as const;
export const VIEW = ['Daily', 'Weekly', 'Monthly'] as const;
export type OpsRangeView = (typeof VIEW)[number];

export const VIEWS = ['dashboard', 'tasks', 'time', 'team', 'database', 'inbox'] as const;
export type OpsView = (typeof VIEWS)[number];

export const SH = ['day shift', 'evening shift', 'night shift'] as const;
export const CK = ['Member', 'Guest', 'Supplier', 'Partner', 'Manager'] as const;
export const STG = ['Schedule', 'Invitation', 'Preparation', 'Confirmation', 'Attendance', 'Minutes'] as const;
export const PCOL = ['CEO', 'General Manager', 'Financial Manager', 'Other middle management', 'Lower management'] as const;
export const KP = ['Event', 'Campaign', 'Monthly commission', 'Blank plan'] as const;
export type OpsPlanKind = (typeof KP)[number];

export const LANE = ['High', 'Normal', 'Low', 'Automated'] as const;
export type OpsEscLane = (typeof LANE)[number];

export const STEP_LABELS: Array<[string, string]> = [
  ['Reminder', 'Whoever holds it'],
  ['Due today', 'Whoever holds it'],
  ['Overdue', 'Whoever holds it, and whoever gave it'],
  ['Escalated', 'The manager of whoever holds it'],
  ['Final notice', 'CEO'],
];

export const TEAM: Record<OpsRoleName, [OpsDept, OpsRoleName | null]> = {
  CEO: ['Management', null],
  'General Manager': ['Management', 'CEO'],
  'Financial Manager': ['Finance', 'CEO'],
  'Marketing Manager': ['Marketing', 'General Manager'],
  'Fitness Manager': ['Fitness', 'General Manager'],
  'Operations Manager': ['Operations', 'General Manager'],
  'Sales Manager': ['Sales', 'General Manager'],
  'Experience Manager': ['Experience', 'General Manager'],
  'Assistant Sales Manager': ['Sales', 'Sales Manager'],
  'Assistant Fitness Manager': ['Fitness', 'Fitness Manager'],
  'Head Coach': ['Fitness', 'Fitness Manager'],
  'Assistant Operations Manager': ['Operations', 'Operations Manager'],
  'Floor Manager 1': ['Operations', 'Operations Manager'],
  'Floor Manager 2': ['Operations', 'Operations Manager'],
};

export const ROTA: Array<[OpsRoleName, OpsRoleName, OpsRoleName]> = [
  ['Floor Manager 1', 'Floor Manager 2', 'Operations Manager'],
  ['Floor Manager 1', 'Floor Manager 2', 'Assistant Operations Manager'],
  ['Floor Manager 1', 'Floor Manager 2', 'Operations Manager'],
  ['Floor Manager 1', 'Floor Manager 2', 'Assistant Operations Manager'],
  ['Floor Manager 1', 'Floor Manager 2', 'Operations Manager'],
  ['Head Coach', 'Assistant Sales Manager', 'Assistant Operations Manager'],
  ['General Manager', 'Assistant Fitness Manager', 'Operations Manager'],
];

export const APP_RULES: Array<[string, string, string, OpsRoleName, string, number?]> = [
  ['Everyday task', 'The owner', 'Whoever delegated it', 'General Manager', 'Proposed'],
  ['Monthly commission', 'Finance', 'Fitness and Experience', 'CEO', 'Confirmed', 1],
  ['Spending inside the budget', 'Department manager', 'Financial Manager', 'General Manager', 'Proposed'],
  ['Spending outside the budget', 'Department manager', 'Financial Manager', 'CEO', 'Proposed'],
  ['Hiring', 'Department manager', 'Hiring committee', 'CEO', 'Proposed'],
  ['Overtime', 'Employee, by form', 'Department manager', 'CEO', 'Work regulations'],
  ['Leave', 'Employee, 48 hours ahead', 'Department manager', 'General Manager', 'Proposed'],
  ['Discount or price exception', 'Sales', 'Financial Manager', 'General Manager', 'Proposed'],
  ['Campaign or public content', 'Marketing', 'Departments involved', 'General Manager', 'Proposed'],
  ['New or changed SOP', 'Department manager', 'Departments affected', 'General Manager', 'Proposed'],
  ['Loyalty points adjustment', 'Front desk', 'Experience Manager', 'General Manager', 'Proposed'],
];

export const KIND = APP_RULES.filter((r) => !r[5]).map((r) => r[0]);

export const PERM_ROWS: string[][] = [
  ['Management dashboard', 'Own work and team workload', 'Own work and team workload', 'Own work', 'Own work', 'Own work'],
  ['Tasks', 'See all', 'See all', 'Involved, and their team', 'Involved, and their team', 'Involved'],
  ['Create and delegate tasks', 'Yes', 'Yes', 'Yes', 'Yes', 'Own tasks only. Any department while on duty'],
  ['Automated tasks', 'See all', 'See all', 'Own, and those they set', 'Own, and those they set', 'Own, and those they set'],
  ['Create a schedule', 'Yes', 'Yes', 'Yes', 'Yes', 'For themselves'],
  ['Shared plans', 'See all', 'See all', 'Involved', 'Involved', 'Involved'],
  ['Start a shared plan', 'Yes', 'Yes', 'Yes', 'Yes', 'No'],
  ['Messages', 'Own conversations', 'Own conversations', 'Own conversations', 'Own conversations', 'Own conversations'],
  ['Discussion inside a task or plan', 'See all', 'See all', 'Involved', 'Involved', 'Involved'],
  ['Meetings', 'See all', 'See all', 'Invited', 'Invited', 'Invited'],
  ['Schedule a meeting', 'Yes', 'Yes', 'Yes', 'Yes', 'Yes'],
  ['Calls', 'See all', 'See all', 'Own, and their team', 'Own, and their team', 'Own'],
  ['Schedule a call', 'Yes', 'Yes', 'Yes', 'Yes', 'For themselves'],
  ['Performance reviews, write', 'GM and Finance', 'Department managers', 'Finance team', 'Own team', 'No'],
  ['Performance reviews, read', 'Those they write', 'Own, and those they write', 'Own, and those they write', 'Own, and those they write', 'Own'],
  ['Commission amounts', 'All', 'All', 'All', 'Own', 'Own'],
  ['Finance figures', 'All', 'All', 'All', 'No', 'No'],
  ['Documents', 'All', 'All', 'By access rule', 'By access rule', 'By access rule'],
  ['Add a document', 'Yes', 'Yes', 'Yes', 'Yes', 'No'],
  ['Change who is on duty', 'Yes', 'Yes', 'No', 'Operations Manager', 'No'],
  ['Change this matrix', 'Yes', 'Yes', 'No', 'No', 'No'],
];

export const ACC: Record<string, string> = {
  all: 'All management',
  middle: 'Upper and middle management',
  dept: 'Upper management and this department',
  manager: "Upper management and this department's manager",
  upper: 'Upper management only',
};

export const PH: Record<'Event' | 'Campaign', string[]> = {
  Event: ['Decide', 'Prepare', 'Get ready', 'On the day', 'After'],
  Campaign: ['Decide', 'Prepare', 'Get ready', 'Launch', 'After'],
};

export const CUT: Record<'Event' | 'Campaign', [number, number]> = {
  Event: [-6, -3],
  Campaign: [-12, -5],
};

export interface OpsChatMessage {
  p: OpsRoleName;
  t: string;
  d: string;
}

export interface OpsTask {
  title: string;
  done: string;
  owner: OpsRoleName;
  rev: OpsRoleName[];
  pri: OpsPriority;
  due: string;
  appr: boolean;
  st: OpsTaskStatus;
  at: number;
  log: string[];
  type?: OpsTaskType;
  kind?: string;
  why?: string;
  given?: string;
  start?: string;
  cost?: string;
  help?: OpsRoleName[];
  plan?: string;
  docs?: string[];
  steps?: Array<[string, OpsRoleName, boolean, string]>;
  chat?: OpsChatMessage[];
}

export interface OpsMeeting {
  title: string;
  date: string;
  time: string;
  place: string;
  host: OpsRoleName;
  inv: Record<string, 'Invited' | 'Confirmed' | 'Declined'>;
  agenda: string[];
  prep: Array<[string, OpsRoleName, boolean]>;
  att: Record<string, boolean>;
  min: string;
  sent: boolean;
  chat?: OpsChatMessage[];
}

export interface OpsNote {
  to: OpsRoleName;
  s: string;
  b: string;
  d: string;
  fresh: boolean;
}

export interface OpsPlanStep {
  o: OpsRoleName;
  w: string;
  dept?: OpsDept;
  due: string;
  wait: number[];
  diff?: number;
  done: boolean;
}

export interface OpsPlan {
  title: string;
  lead: OpsRoleName;
  date: string;
  goal?: string;
  event?: '' | 'Event' | 'Campaign';
  steps: OpsPlanStep[];
  log: string[];
  chat?: OpsChatMessage[];
}

export interface OpsReview {
  p: OpsRoleName;
  m: string;
  st: 'Not started' | 'Draft' | 'Shared' | 'Read';
  score: string;
  good: string;
  next: string;
}

export interface OpsDoc {
  t: string;
  c: OpsDocCat;
  d: string;
  u: string;
  only: 'all' | 'middle' | 'dept' | 'manager' | 'upper';
  source?: 'prototype' | 'd1';
}

export interface OpsAutoRule {
  t: string;
  type: OpsAutoType;
  owner: string;
  freq: OpsAutoFreq;
  when: number;
  at: string;
  within: number;
  items: string[];
  basis: string;
  by: OpsRoleName;
  on: boolean;
  duty?: number[] | null;
  heads?: Record<string, string>;
}

export interface OpsAutoRun {
  r: number;
  d: string;
  due: string;
  done: boolean[];
  st: 'Open' | 'Done' | 'Missed';
  note: string;
  sh?: number;
  o?: OpsRoleName;
  chat?: OpsChatMessage[];
}

export interface OpsThread {
  name: string;
  who: OpsRoleName[];
  log: OpsChatMessage[];
  seen: Record<string, number>;
}

export interface OpsCall {
  who: string;
  kind: (typeof CK)[number];
  why: string;
  o: OpsRoleName;
  by: OpsRoleName;
  date: string;
  time: string;
  task: string;
  st: 'Scheduled' | 'No answer' | 'Done';
  out: string;
  tel: string;
  follow: string[];
}

export interface OpsState {
  tasks: OpsTask[];
  meets: OpsMeeting[];
  notes: OpsNote[];
  plans: OpsPlan[];
  reviews: OpsReview[];
  docs: OpsDoc[];
  del: Record<string, Record<string, boolean>>;
  app: Record<string, OpsRoleName>;
  auto: OpsAutoRule[];
  duty: Record<string, OpsRoleName>;
  runs: OpsAutoRun[];
  esc: Record<OpsEscLane, Array<number | null>>;
  threads: OpsThread[];
  calls: OpsCall[];
  seatAssignments?: Partial<Record<OpsRoleName, SeatAssignment>>;
}

export interface OpsWatchItem {
  o: OpsTask | OpsAutoRun | OpsPlanStep;
  title: string;
  due: string;
  who: OpsRoleName;
  by: string;
  lane: OpsEscLane;
  log?: string[];
}

export interface PlanDraftItem {
  id: string;
  dept: OpsDept;
  w: string;
  o: OpsRoleName;
  n: number;
  q: string[];
  diff?: string;
  on: boolean;
  open?: boolean;
}

export interface PlanDraft {
  k: OpsPlanKind;
  date: string;
  ds: OpsDept[];
  it: PlanDraftItem[];
  c: number;
}

export function getTodayIsoLocal(): string {
  const d = new Date();
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()]
    .map((n) => String(n).padStart(2, '0'))
    .join('-');
}

export function dt(s: string): Date {
  return new Date(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
}

export function iso(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function addDays(s: string, n: number): string {
  return iso(new Date(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10) + n));
}

export function gap(a: string, b: string): number {
  return Math.round((dt(b).getTime() - dt(a).getTime()) / 864e5);
}

export function dayLabel(s?: string): string {
  if (!s) return 'No date';
  return dt(s).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
}

export function lastDom(d: string): number {
  return new Date(+d.slice(0, 4), +d.slice(5, 7), 0).getDate();
}

export function lev(p: string): 0 | 1 | 2 {
  if (p === 'CEO' || p === 'General Manager') return 0;
  return WHO.indexOf(p as OpsRoleName) < 8 ? 1 : 2;
}

export function headOf(d: string): OpsRoleName | undefined {
  return WHO.find((p) => lev(p) === 1 && TEAM[p][0] === d);
}

export function up(a: string, b: string): boolean {
  return lev(b) < lev(a) || b === 'CEO';
}

export function mapStaffMemberToOpsRole(user: StaffMember | null): OpsRoleName {
  if (!user) return 'CEO';
  const title = (user.jobTitle || '').toLowerCase();
  const dept = (user.department || '').toLowerCase();
  const email = (user.email || '').toLowerCase();

  if (
    user.roleLevel === 'executive' &&
    (title.includes('ceo') || title.includes('chairman') || email.includes('michael') || email.includes('ceo'))
  ) {
    return 'CEO';
  }
  if (title.includes('general manager') || title.includes('gm')) return 'General Manager';
  if (title.includes('ceo') || title.includes('chairman') || title.includes('owner')) return 'CEO';
  if (title.includes('assistant sales')) return 'Assistant Sales Manager';
  if (title.includes('assistant fitness')) return 'Assistant Fitness Manager';
  if (title.includes('assistant operations') || title.includes('assistant ops')) return 'Assistant Operations Manager';
  if (title.includes('head coach')) return 'Head Coach';
  if (title.includes('floor manager 2')) return 'Floor Manager 2';
  if (title.includes('floor manager')) return 'Floor Manager 1';
  if (title.includes('financ') || dept.includes('financ')) return 'Financial Manager';
  if (title.includes('market') || dept.includes('market')) return 'Marketing Manager';
  if (title.includes('fitness') || dept.includes('fitness')) return 'Fitness Manager';
  if (title.includes('operat') || dept.includes('operat')) return 'Operations Manager';
  if (title.includes('sales') || dept.includes('sales')) return 'Sales Manager';
  if (title.includes('experience') || dept.includes('experience') || dept.includes('reception')) {
    return 'Experience Manager';
  }
  return user.roleLevel === 'executive' ? 'CEO' : 'General Manager';
}

export const TPL: Record<
  Exclude<OpsPlanKind, 'Event' | 'Campaign'>,
  { lead: OpsRoleName | null; when: string; steps: Array<[OpsRoleName, string, number, number[], number?]> }
> = {
  'Monthly commission': {
    lead: 'Financial Manager',
    when: 'Payment date',
    steps: [
      ['Fitness Manager', 'Confirm sessions delivered by each trainer', -9, []],
      ['Experience Manager', 'Confirm the bookings and sales it handled', -9, []],
      ['Financial Manager', 'Check both against payments and calculate', -6, [0, 1]],
      ['Fitness Manager', 'Accept the calculation', -4, [2], 2],
      ['Experience Manager', 'Accept the calculation', -4, [2], 2],
      ['CEO', 'Give final approval', -2, [3, 4], 2],
      ['Financial Manager', 'Pay and close the month', 0, [5]],
    ],
  },
  'Blank plan': { lead: null, when: 'Finish by', steps: [] },
};

const EV_ROWS: Array<[string, OpsDept, string, OpsRoleName, number, string]> = [
  ['m1', 'Management', 'Set the theme, the guest number and the end result', 'General Manager', -7, ''],
  ['f1', 'Finance', 'Draft the budget and the ticket price', 'Financial Manager', -7, 'm1'],
  ['m2', 'Management', 'Approve the budget and the ticket price', 'CEO', -6, 'f1'],
  ['x1', 'Experience', 'Open registration and build the guest list', 'Experience Manager', -5, 'm2'],
  ['k1', 'Marketing', 'Publish the pre-event posts', 'Marketing Manager', -5, 'x1'],
  ['k2', 'Marketing', 'Confirm sponsors and what each one receives', 'Marketing Manager', -4, 'm2'],
  ['s1', 'Sales', 'Invite prospects and corporate guests', 'Sales Manager', -4, 'x1'],
  ['o1', 'Operations', 'Plan logistics, suppliers and the layout', 'Operations Manager', -5, 'm2'],
  ['c1', 'Fitness', 'Choose the activities and the coaches', 'Fitness Manager', -4, 'm2'],
  ['x2', 'Experience', 'Plan the guest journey and place the ushers', 'Experience Manager', -3, 'x1 o1'],
  ['o2', 'Operations', 'Set up the space, sound, lighting and sponsor displays', 'Operations Manager', -1, 'o1 k2 c1'],
  ['o3', 'Operations', 'Set up access control at the entrance', 'Operations Manager', -1, 'x1'],
  ['f2', 'Finance', 'Match ticket and sponsor payments to the guest list', 'Financial Manager', -1, 'x1 k2'],
  ['c2', 'Fitness', 'Brief and rehearse the coaches in the space', 'Fitness Manager', -1, 'c1 o2'],
  ['m3', 'Management', 'Walk the event through and confirm it is ready', 'General Manager', -1, 'o2 o3 x2 c2'],
  ['x3', 'Experience', 'Welcome, check in and host every guest', 'Experience Manager', 0, 'm3 f2'],
  ['c3', 'Fitness', 'Lead the activities', 'Fitness Manager', 0, 'm3'],
  ['k3', 'Marketing', 'Cover the event live', 'Marketing Manager', 0, 'm3 k1'],
  ['o4', 'Operations', 'Pack down and deep clean', 'Operations Manager', 1, 'x3 c3'],
  ['k4', 'Marketing', 'Publish the recap and thank members, guests and sponsors', 'Marketing Manager', 2, 'k3 c3'],
  ['x4', 'Experience', 'Ask for feedback and follow up every guest', 'Experience Manager', 3, 'x3'],
  ['s2', 'Sales', 'Follow up guests who asked about membership', 'Sales Manager', 3, 'x3'],
  ['f3', 'Finance', 'Close the accounts and report the result', 'Financial Manager', 5, 'f2 o4'],
];

const CV_ROWS: Array<[string, OpsDept, string, OpsRoleName, number, string]> = [
  ['m1', 'Management', 'Set the goal, the audience and the end result', 'General Manager', -14, ''],
  ['f1', 'Finance', 'Draft the budget and the price of the offer', 'Financial Manager', -13, 'm1'],
  ['m2', 'Management', 'Approve the budget and the offer', 'CEO', -12, 'f1'],
  ['k1', 'Marketing', 'Write the message and the content plan', 'Marketing Manager', -9, 'm2'],
  ['c1', 'Fitness', 'Choose the sessions and coaches to feature', 'Fitness Manager', -8, 'm2'],
  ['s1', 'Sales', 'Prepare the offer, the scripts and the follow-up', 'Sales Manager', -6, 'm2 k1'],
  ['k2', 'Marketing', 'Produce the posts and visuals', 'Marketing Manager', -5, 'k1 c1'],
  ['x1', 'Experience', 'Prepare reception to answer questions', 'Experience Manager', -3, 'k1 s1'],
  ['o1', 'Operations', 'Place the signs and displays in the club', 'Operations Manager', -2, 'k2'],
  ['m3', 'Management', 'Check everything and approve the launch', 'General Manager', -1, 'k2 o1 s1 x1'],
  ['k3', 'Marketing', 'Launch the campaign', 'Marketing Manager', 0, 'm3'],
  ['s2', 'Sales', 'Answer and follow up every lead', 'Sales Manager', 3, 'k3'],
  ['x2', 'Experience', 'Welcome everyone who visits because of it', 'Experience Manager', 3, 'k3'],
  ['k4', 'Marketing', 'Review the results and adjust the posts', 'Marketing Manager', 7, 'k3'],
  ['f2', 'Finance', 'Report the cost and the income', 'Financial Manager', 28, 's2 k4'],
  ['m4', 'Management', 'Decide what to keep for the next one', 'General Manager', 30, 'f2 x2'],
];

export const FULL_TEMPLATES: Partial<Record<OpsPlanKind, typeof EV_ROWS>> = {
  Event: EV_ROWS,
  Campaign: CV_ROWS,
};

export function createPlanDraft(k: OpsPlanKind, date: string): PlanDraft {
  const full = FULL_TEMPLATES[k];
  const it: PlanDraftItem[] = full
    ? full.map(([id, dept, w, o, n, q]) => ({
        id,
        dept,
        w,
        o,
        n,
        q: q ? q.split(' ') : [],
        on: true,
      }))
    : TPL[k as Exclude<OpsPlanKind, 'Event' | 'Campaign'>].steps.map(([o, w, n, q, diff], i) => ({
        id: 't' + i,
        dept: TEAM[o][0],
        w,
        o,
        n,
        q: q.map((x) => 't' + x),
        diff: diff === undefined ? undefined : 't' + diff,
        on: true,
      }));
  const ds =
    k === 'Event'
      ? DEPTS.filter((d) => d !== 'Sales')
      : DEPTS.filter((d) => it.some((x) => x.dept === d));
  return { k, date, ds, it, c: 0 };
}

export function getDraftLive(draft: PlanDraft): PlanDraftItem[] {
  return draft.it.filter((x) => x.on && draft.ds.includes(x.dept));
}

export function getDraftWaits(draft: PlanDraft, x: PlanDraftItem): string[] {
  const on = new Set(getDraftLive(draft).map((y) => y.id));
  const out = new Set<string>();
  const seen = new Set<string>();
  const byId = (id: string) => draft.it.find((y) => y.id === id);
  const go = (id: string) => {
    if (seen.has(id)) return;
    seen.add(id);
    if (on.has(id)) out.add(id);
    else byId(id)?.q.forEach(go);
  };
  x.q.forEach(go);
  return [...out];
}

export function draftLeadsTo(
  draft: PlanDraft,
  a: string,
  b: string,
  seen: Set<string> = new Set()
): boolean {
  if (a === b) return true;
  if (seen.has(b)) return false;
  seen.add(b);
  const target = draft.it.find((y) => y.id === b);
  return Boolean(target?.q.some((q) => draftLeadsTo(draft, a, q, seen)));
}

export function buildPlanFromDraft(
  draft: PlanDraft,
  title: string,
  lead: OpsRoleName,
  goal: string,
  floorIso: string
): OpsPlan {
  const a = [...getDraftLive(draft)].sort((x, y) => x.n - y.n);
  const ix = (id: string) => a.findIndex((x) => x.id === id);
  const dueAt = (n: number) => {
    const d = addDays(draft.date || floorIso, n);
    return d < floorIso ? floorIso : d;
  };
  return {
    title,
    lead,
    date: draft.date,
    goal,
    event: FULL_TEMPLATES[draft.k] ? (draft.k as 'Event' | 'Campaign') : '',
    steps: a.map((x) => ({
      o: x.o,
      w: x.w,
      dept: x.dept,
      due: dueAt(x.n),
      wait: getDraftWaits(draft, x).map(ix).filter((idx) => idx >= 0),
      diff: x.diff && ix(x.diff) >= 0 ? ix(x.diff) : x.id === 'm2' && ix('f1') >= 0 ? ix('f1') : undefined,
      done: false,
    })),
    log: [],
  };
}

function makeTask(
  title: string,
  done: string,
  owner: OpsRoleName,
  rev: OpsRoleName[],
  pri: OpsPriority,
  due: string,
  appr: boolean,
  st: OpsTaskStatus,
  log: string[],
  extra: Partial<OpsTask> = {}
): OpsTask {
  return {
    title,
    done,
    owner,
    rev,
    pri,
    due,
    appr,
    st,
    at: st === 'In review' ? rev.length - 1 : -1,
    log,
    ...extra,
  };
}

function makeAuto(
  t: string,
  type: OpsAutoType,
  owner: string,
  freq: OpsAutoFreq,
  when: number,
  at: string,
  within: number,
  items: string[],
  basis: string,
  by: OpsRoleName = 'General Manager'
): OpsAutoRule {
  return { t, type, owner, freq, when, at, within, items, basis, by, on: true };
}

export function onDuty(D: OpsState, d: string, s: number): OpsRoleName {
  return D.duty[d + '|' + s] || ROTA[dt(d).getDay()][s];
}

export function openRun(x: OpsAutoRun): boolean {
  return x.st === 'Open';
}

export function shiftNow(D: OpsState, now: string): number {
  const s = [0, 1].find((sh) => D.runs.some((x) => x.d === now && x.sh === sh && openRun(x)));
  return s ?? 2;
}

export function isMod(D: OpsState, p: OpsRoleName, now: string): boolean {
  const sh = shiftNow(D, now);
  return sh < 2 && onDuty(D, now, sh) === p;
}

export function dutyOf(D: OpsState, p: OpsRoleName, now: string): string[] {
  const sh = shiftNow(D, now);
  return [0, 1, 2]
    .filter((s) => s >= sh && onDuty(D, now, s) === p)
    .map((s) =>
      s === 2
        ? 'leads the night shift'
        : s === sh
          ? `Manager on Duty now, ${SH[s]}`
          : `Manager on Duty later, ${SH[s]}`
    );
}

export function dutyRule(r: OpsAutoRule, d: string, s: number, D: OpsState, o?: OpsRoleName): OpsAutoRule {
  return {
    ...r,
    duty: null,
    owner: o || onDuty(D, d, s),
    t: s === 2 ? r.t : `${r.t}, ${SH[s]}`,
  };
}

export function getRule(D: OpsState, x: OpsAutoRun): OpsAutoRule {
  const base = D.auto[x.r];
  return x.sh === undefined ? base : dutyRule(base, x.d, x.sh, D, x.o);
}

export function occurs(r: OpsAutoRule, d: string): boolean {
  return (
    r.on &&
    (r.freq === 'Every day' ||
      (r.freq === 'Every week'
        ? dt(d).getDay() === +r.when
        : +d.slice(8, 10) === Math.min(+r.when, lastDom(d))))
  );
}

export function everyLabel(r: OpsAutoRule): string {
  return r.freq === 'Every day'
    ? 'Every day' + (r.at ? ', by ' + r.at : '')
    : r.freq === 'Every week'
      ? 'Every ' + DOW[r.when]
      : `Day ${r.when} of the month`;
}

export function nextOn(r: OpsAutoRule, now: string): string | null {
  if (!r.on) return null;
  for (let i = 1; i < 63; i++) {
    const candidate = addDays(now, i);
    if (occurs(r, candidate)) return candidate;
  }
  return null;
}

export function spawnRuns(D: OpsState, d: string): void {
  D.auto.forEach((r, i) => {
    if (!occurs(r, d)) return;
    D.runs.filter((x) => x.r === i && openRun(x)).forEach((x) => {
      x.st = 'Missed';
    });
    (r.duty && r.duty.length ? r.duty : [undefined]).forEach((sh) => {
      const x: OpsAutoRun = {
        r: i,
        d,
        due: addDays(d, +r.within),
        done: r.items.map(() => false),
        st: 'Open',
        note: '',
      };
      if (sh !== undefined) x.sh = sh;
      if (sh === 2) x.due = addDays(d, 1);
      D.runs.push(x);
    });
  });
}

export function approver(D: OpsState, t: OpsTask): OpsRoleName {
  const a = D.app[t.kind || KIND[0]] || 'General Manager';
  const inv = [t.owner, ...t.rev];
  if ((a === 'General Manager' && inv.includes('Financial Manager')) || (inv.includes(a) && a !== 'CEO')) {
    return 'CEO';
  }
  return a;
}

export function canDelegate(D: OpsState, a: OpsRoleName, b: OpsRoleName, now: string): boolean {
  return Boolean(D.del[a]?.[b] && !up(a, b)) || (a !== b && lev(b) > 0 && isMod(D, a, now));
}

export function turnOf(D: OpsState, t: OpsTask): OpsRoleName | null {
  if (t.st === 'Done') return null;
  if (t.st === 'In review') return t.rev[t.at] ?? null;
  if (t.st === 'Awaiting approval') return approver(D, t);
  return t.owner;
}

export function isBoss(who: OpsRoleName): boolean {
  return who === 'CEO' || who === 'General Manager';
}

export function helps(t: OpsTask, p: OpsRoleName): boolean {
  return Boolean(t.help?.includes(p));
}

export function seesTask(D: OpsState, who: OpsRoleName, t: OpsTask): boolean {
  return (
    isBoss(who) ||
    TEAM[t.owner][1] === who ||
    t.owner === who ||
    t.rev.includes(who) ||
    turnOf(D, t) === who ||
    helps(t, who)
  );
}

export function isLateTask(t: OpsTask, now: string): boolean {
  return t.st !== 'Done' && Boolean(t.due) && t.due < now;
}

export function escLevel(D: OpsState, x: OpsWatchItem, d: string): number {
  const laneOffsets = D.esc[x.lane];
  const g = gap(x.due, d);
  let l = -1;
  laneOffsets.forEach((n, i) => {
    if (n !== null && g >= n) l = i;
  });
  return l;
}

export function escTarget(x: OpsWatchItem, i: number): OpsRoleName[] {
  const m = TEAM[x.who]?.[1] || 'CEO';
  if (i < 2) return [x.who];
  if (i === 2) return [...new Set([x.who, (x.by && x.by !== x.who ? (x.by as OpsRoleName) : m)])];
  if (i === 3) return [m];
  return ['CEO'];
}

export function fromTask(D: OpsState, t: OpsTask): OpsWatchItem {
  return {
    o: t,
    title: t.title,
    due: t.due,
    who: turnOf(D, t) || t.owner,
    by: t.rev[t.rev.length - 1] || t.owner,
    lane: t.pri,
  };
}

export function fromRun(D: OpsState, r: OpsAutoRun): OpsWatchItem {
  const ru = getRule(D, r);
  return {
    o: r,
    title: ru.t,
    due: r.due,
    who: (WHO.includes(ru.owner as OpsRoleName) ? ru.owner : 'Operations Manager') as OpsRoleName,
    by: ru.by,
    lane: 'Automated',
  };
}

export function isStepReady(p: OpsPlan, x: OpsPlanStep): boolean {
  return !x.done && x.wait.every((k) => p.steps[k]?.done);
}

export function fromStep(p: OpsPlan, s: OpsPlanStep): OpsWatchItem {
  return {
    o: s,
    title: `${p.title}: ${s.w}`,
    due: s.due,
    who: s.o,
    by: p.lead,
    lane: 'Normal',
    log: p.log,
  };
}

export function watchAll(D: OpsState): OpsWatchItem[] {
  return [
    ...D.tasks.filter((t) => t.st !== 'Done').map((t) => fromTask(D, t)),
    ...D.runs.filter((r) => openRun(r) && getRule(D, r).freq !== 'Every day').map((r) => fromRun(D, r)),
    ...D.plans.flatMap((p) => p.steps.filter((s) => isStepReady(p, s)).map((s) => fromStep(p, s))),
  ].filter((x) => Boolean(x.due));
}

export function lateByText(x: { due: string }, now: string): string {
  const n = gap(x.due, now);
  return `${n} day${n === 1 ? '' : 's'} late`;
}

export function stuckText(D: OpsState, x: OpsWatchItem, now: string): string {
  const l = escLevel(D, x, now);
  return l > 2 ? `${STEP_LABELS[l][0].toLowerCase()} to ${escTarget(x, l).join(' and ')}` : '';
}

export function deptOfStep(s: OpsPlanStep): OpsDept {
  return s.dept || TEAM[s.o][0];
}

export function lanesOfPlan(p: OpsPlan): OpsDept[] {
  return DEPTS.filter((d) => p.steps.some((s) => deptOfStep(s) === d));
}

export function layoutPlan(p: OpsPlan) {
  const L = lanesOfPlan(p);
  const ph = (s: OpsPlanStep) => {
    if (!p.event) return 0;
    const n = gap(p.date, s.due);
    return n <= CUT[p.event][0] ? 0 : n <= CUT[p.event][1] ? 1 : n < 0 ? 2 : n === 0 ? 3 : 4;
  };
  const depth = (k: number, seen: number[] = []): number =>
    seen.includes(k)
      ? 0
      : Math.max(0, ...p.steps[k].wait.map((w) => 1 + depth(w, [...seen, k])));
  const ord = p.steps
    .map((s, k) => ({ k, ph: ph(s), d: depth(k) }))
    .sort((a, b) => a.ph - b.ph || a.d - b.d || a.k - b.k);
  const row: number[] = [];
  const used = new Set<string>();
  const start: Record<number, number> = {};
  let max = -1;
  let cur = -1;
  let base = 0;
  ord.forEach((x) => {
    if (x.ph !== cur) {
      cur = x.ph;
      base = max + 1;
      start[cur] = base;
    }
    const l = L.indexOf(deptOfStep(p.steps[x.k]));
    let r = Math.max(base, ...p.steps[x.k].wait.map((w) => (row[w] ?? -1) + 1));
    while (used.has(l + '|' + r)) r++;
    used.add(l + '|' + r);
    row[x.k] = r;
    max = Math.max(max, r);
  });
  return { L, row, rows: max + 1, start };
}

export function isTiedPlan(p: OpsPlan, a: number, b: number): boolean {
  return p.steps[b].wait.some((w) => w === a || isTiedPlan(p, a, w));
}

export function getPeriod(dayIso: string, range: OpsRangeView) {
  if (range === 'Daily') {
    return { from: dayIso, to: dayIso, label: dayIso === getTodayIsoLocal() ? 'Today, ' + dayLabel(dayIso).slice(4) : dayLabel(dayIso) };
  }
  if (range === 'Weekly') {
    const f = addDays(dayIso, -dt(dayIso).getDay());
    const t = addDays(f, 6);
    return { from: f, to: t, label: `${dayLabel(f).slice(4)} to ${dayLabel(t).slice(4)}` };
  }
  return {
    from: dayIso.slice(0, 8) + '01',
    to: dayIso.slice(0, 8) + String(lastDom(dayIso)).padStart(2, '0'),
    label: dt(dayIso).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }),
  };
}

export function holdsPeriod(P: { from: string; to: string }, d: string): boolean {
  return d >= P.from && d <= P.to;
}

export function inPeriod(P: { from: string; to: string }, d: string, open: boolean, now: string): boolean {
  return d ? holdsPeriod(P, d) || (open && d < now && holdsPeriod(P, now)) : holdsPeriod(P, now);
}

export function aheadRules(
  D: OpsState,
  P: { from: string; to: string },
  range: OpsRangeView,
  now: string,
  ok: (r: OpsAutoRule) => boolean
): Array<{ r: OpsAutoRule; i: number; d: string }> {
  const out: Array<{ r: OpsAutoRule; i: number; d: string }> = [];
  for (let d = P.from > now ? P.from : addDays(now, 1); d <= P.to; d = addDays(d, 1)) {
    D.auto.forEach((a, i) => {
      const expanded = a.duty && a.duty.length ? a.duty.map((s) => dutyRule(a, d, s, D)) : [a];
      expanded.forEach((r) => {
        if (ok(r) && (range === 'Daily' || r.freq !== 'Every day') && occurs(r, d)) {
          out.push({ r, i, d });
        }
      });
    });
  }
  return out;
}

export function seesDoc(who: OpsRoleName, d: OpsDoc): boolean {
  if (isBoss(who)) return true;
  const map: Record<string, boolean> = {
    middle: lev(who) < 2,
    dept: TEAM[who][0] === d.d,
    manager: headOf(d.d) === who,
    upper: false,
  };
  return map[d.only] ?? true;
}

export function docAccessLabel(d: OpsDoc): string {
  if (d.only === 'dept') return `${d.d} department, upper management`;
  if (d.only === 'manager') return `${headOf(d.d) ? headOf(d.d) + ', u' : 'U'}pper management`;
  return ACC[d.only] || ACC.all;
}

export function rateScore(s: string): string {
  if (s === '') return '—';
  const n = +s;
  const band =
    n >= 90 ? 'Outstanding' : n >= 75 ? 'Strong' : n >= 60 ? 'Meets' : n >= 40 ? 'Needs improvement' : 'Critical';
  return `${n} · ${band}`;
}

export function mergeLiveD1Docs(docs: OpsDoc[], liveDocs: LiveD1DocSummary[] = []): OpsDoc[] {
  if (!liveDocs.length) return docs;
  const existingUrls = new Set(docs.map((d) => d.u));
  const catMap: Record<string, OpsDocCat> = {
    commons: 'Commons',
    manuals: 'Manuals',
    systems_processes: 'SOPs',
    plans: 'Plans',
    reports: 'Reports',
    reviews: 'Reports',
  };
  const deptMap: Record<string, string> = {
    management: 'Management',
    finance: 'Finance',
    marketing: 'Marketing',
    sales: 'Sales',
    experience: 'Experience',
    operations: 'Operations',
    fitness: 'Fitness',
    all: 'All',
  };
  const extras: OpsDoc[] = [];
  for (const ld of liveDocs) {
    if (!ld.externalUrl || existingUrls.has(ld.externalUrl)) continue;
    existingUrls.add(ld.externalUrl);
    extras.push({
      t: ld.title,
      c: catMap[(ld.category || '').toLowerCase()] || 'Commons',
      d: deptMap[(ld.department || '').toLowerCase()] || 'All',
      u: ld.externalUrl,
      only: 'all',
      source: 'd1',
    });
  }
  return extras.length ? [...docs, ...extras] : docs;
}

function mapDriveCategory(rawCategory: string): OpsDocCat {
  const lower = (rawCategory || '').toLowerCase();
  if (lower.includes('manual') || lower.includes('handbook') || lower.includes('brand')) return 'Manuals';
  if (lower.includes('sop') || lower.includes('system') || lower.includes('process') || lower.includes('checklist')) return 'SOPs';
  if (lower.includes('plan') || lower.includes('strategy') || lower.includes('roadmap') || lower.includes('target')) return 'Plans';
  if (lower.includes('report') || lower.includes('review') || lower.includes('audit') || lower.includes('kpi') || lower.includes('finance')) return 'Reports';
  return 'Commons';
}

function mapDriveAccess(rawSensitivity?: string): OpsDoc['only'] {
  const lower = (rawSensitivity || '').toLowerCase();
  if (lower === 'executive' || lower === 'restricted' || lower === 'confidential') return 'upper';
  if (lower === 'manager') return 'manager';
  if (lower === 'department') return 'dept';
  return 'all';
}

function mapDriveDept(rawDept: string): string {
  const lower = (rawDept || '').toLowerCase();
  if (lower.includes('financ')) return 'Finance';
  if (lower.includes('market')) return 'Marketing';
  if (lower.includes('sales')) return 'Sales';
  if (lower.includes('experien') || lower.includes('reception')) return 'Experience';
  if (lower.includes('operat') || lower.includes('facilit') || lower.includes('maint')) return 'Operations';
  if (lower.includes('fitness') || lower.includes('coach') || lower.includes('sgf')) return 'Fitness';
  if (lower.includes('exec') || lower.includes('manag') || lower.includes('admin') || lower.includes('legal')) return 'Management';
  return 'All';
}

export function mergeLiveDriveDocs(existingDocs: OpsDoc[], liveDocs: LiveD1DocSummary[] = []): OpsDoc[] {
  if (!liveDocs.length) return existingDocs;
  const seenUrls = new Set(existingDocs.map((d) => d.u));
  const extras: OpsDoc[] = [];
  for (const ld of liveDocs) {
    if (!ld.externalUrl || !/^https:\/\//.test(ld.externalUrl)) continue;
    if (seenUrls.has(ld.externalUrl)) continue;
    seenUrls.add(ld.externalUrl);
    extras.push({
      t: ld.title.replace(/\.pdf$/i, '').replace(/\.docx?$/i, '').trim() || ld.title,
      c: mapDriveCategory(`${ld.category} ${ld.title}`),
      d: mapDriveDept(ld.department),
      u: ld.externalUrl,
      only: mapDriveAccess(ld.sensitivity),
      source: 'd1',
    });
  }
  return extras.length ? [...existingDocs, ...extras] : existingDocs;
}

export function autoMapCrmStaffToSeats(crmStaff: CrmStaffEntry[]): Partial<Record<OpsRoleName, SeatAssignment>> {
  const seats: Partial<Record<OpsRoleName, SeatAssignment>> = {};
  const toSeat = (s: CrmStaffEntry): SeatAssignment => ({
    uid: s.uid,
    name: s.name.replace(/\bMicheal Magdy\b/gi, 'Michael Magdy'),
    email: s.email.toLowerCase(),
    staffId: s.staffId,
    coachId: s.coachId,
  });

  // Prefer non-legacy Firebase UID accounts over redgits-rep-* placeholders when titles collide
  const sorted = [...crmStaff].sort((a, b) => {
    const aLegacy = a.uid.startsWith('redgits-') ? 1 : 0;
    const bLegacy = b.uid.startsWith('redgits-') ? 1 : 0;
    return aLegacy - bLegacy;
  });

  const used = new Set<string>();
  const assign = (role: OpsRoleName, pred: (s: CrmStaffEntry) => boolean) => {
    if (seats[role]) return;
    const match = sorted.find((s) => !used.has(s.uid) && pred(s));
    if (match) {
      seats[role] = toSeat(match);
      used.add(match.uid);
    }
  };

  assign('CEO', (s) => (s.jobTitle || '').toLowerCase() === 'ceo' || s.email.toLowerCase() === 'fady@inzanathletics.com');
  assign('General Manager', (s) => s.email.toLowerCase() === 'khaled@inzan.com' || (s.jobTitle || '').toLowerCase() === 'general manager');
  assign('Financial Manager', (s) => (s.jobTitle || '').toLowerCase().includes('financial manager'));
  assign('Fitness Manager', (s) => (s.jobTitle || '').toLowerCase().includes('fitness manager') || s.role === 'fitness_manager');
  assign('Marketing Manager', (s) => (s.jobTitle || '').toLowerCase().includes('marketing manager'));
  assign('Operations Manager', (s) => (s.jobTitle || '').toLowerCase().includes('operations manager'));
  assign('Experience Manager', (s) => (s.jobTitle || '').toLowerCase().includes('experience manager'));
  assign('Assistant Sales Manager', (s) => (s.jobTitle || '').toLowerCase().includes('assistant sales manager'));
  assign('Sales Manager', (s) => (s.jobTitle || '').toLowerCase() === 'sales manager' && s.email.toLowerCase() !== 'transfer@inzan.com');
  assign('Assistant Fitness Manager', (s) => (s.jobTitle || '').toLowerCase().includes('assistant fitness manager'));
  assign('Head Coach', (s) => (s.jobTitle || '').toLowerCase().includes('head coach'));
  assign('Assistant Operations Manager', (s) => (s.jobTitle || '').toLowerCase().includes('assistant operations manager'));
  assign('Floor Manager 1', (s) => (s.jobTitle || '').toLowerCase().includes('floor manager i') || (s.jobTitle || '').toLowerCase().includes('floor manager 1'));
  assign('Floor Manager 2', (s) => (s.jobTitle || '').toLowerCase().includes('floor manager ii') || (s.jobTitle || '').toLowerCase().includes('floor manager 2'));

  return seats;
}

export function resolveRoleForSignedInUser(
  user: StaffMember | null,
  seatAssignments?: Partial<Record<OpsRoleName, SeatAssignment>>
): OpsRoleName {
  if (user && seatAssignments) {
    const uEmail = (user.email || '').trim().toLowerCase();
    for (const role of WHO) {
      const seat = seatAssignments[role];
      if (!seat) continue;
      if (seat.email.toLowerCase() === uEmail || (user.firebaseUid && seat.uid === user.firebaseUid)) {
        return role;
      }
    }
  }
  return mapStaffMemberToOpsRole(user);
}

export function formatSeatPerson(
  role: OpsRoleName,
  seatAssignments?: Partial<Record<OpsRoleName, SeatAssignment>>
): { display: string; personName: string | null; email: string | null } {
  const seat = seatAssignments?.[role];
  if (!seat) {
    return { display: role, personName: null, email: null };
  }
  return {
    display: `${seat.name} (${role})`,
    personName: seat.name,
    email: seat.email,
  };
}

/**
 * Builds a clean, zero-mock production state backed by real Google Drive documents,
 * real active INZAN CRM staff seat assignments, the 24 real INZAN Handbook schedules,
 * and today's live automated runs.
 */
export function createProductionOpsState(
  now: string = getTodayIsoLocal(),
  driveDocs: LiveD1DocSummary[] = [],
  crmStaff: CrmStaffEntry[] = []
): OpsState {
  const currentMonthLabel = dt(now).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
  const del: Record<string, Record<string, boolean>> = Object.fromEntries(
    WHO.map((a) => [
      a,
      Object.fromEntries(
        WHO.map((b) => [
          b,
          a !== b &&
            b !== 'CEO' &&
            (b !== 'General Manager' || a === 'CEO') &&
            lev(a) < 2 &&
            (lev(b) < 2 || lev(a) === 0 || TEAM[b][1] === a),
        ])
      ),
    ])
  );
  const app = Object.fromEntries(APP_RULES.map((r) => [r[0], r[3]])) as Record<string, OpsRoleName>;
  const auto: OpsAutoRule[] = [
    makeAuto('Opening checklist', 'Checklist', 'Operations Manager', 'Every day', 0, '06:55', 0, ['Panels and AC on', 'IT and sound working', 'Club clean', 'Team in uniform', 'Stock in place', 'Music on, doors open'], 'Handbook'),
    makeAuto('Manager on duty checklist', 'Checklist', 'Whoever is on duty', 'Every day', 0, 'end of shift', 0, ['Review previous handover', 'Check staff attendance', "Review the day's schedule", 'Review VIP visits, tours and events', 'Inspect reception', 'Inspect gym floor', 'Inspect locker rooms', 'Inspect premium facilities', 'Check equipment and cleanliness', 'Check temperature, air and music', 'Check safety and emergency readiness', 'Review maintenance issues', 'Regular floor walks', 'Check reception and locker rooms', 'Check housekeeping', 'Check staff standards', 'Interact with members', 'Identify unhappy clients', 'Monitor equipment and safety', 'Support sales and tours', 'Follow up on maintenance', 'Address staff issues', 'Document incidents', 'Monitor peak periods', 'Final facility inspection', 'Confirm open maintenance issues', 'Review incidents and complaints', 'Review staff issues', 'Review VIP follow-ups', 'Review commercial opportunities', 'Complete MOD report', 'Conduct formal handover', 'Confirm urgent issues have owners', 'Confirm facility meets closing standard'], 'Handbook'),
    makeAuto('Closing checklist', 'Checklist', 'Operations Manager', 'Every day', 0, 'midnight', 0, ['Music and AC off', 'Club locked, night shift let in'], 'Handbook'),
    makeAuto('Night deep cleaning', 'Checklist', 'Whoever leads the night shift', 'Every day', 0, 'opening', 0, ['Floors and equipment cleaned', 'Locker rooms and wet areas cleaned', 'Damage and faults written down', 'Club ready to open'], 'Proposed', 'Operations Manager'),
    makeAuto('Daily numbers on the master dashboard', 'Update', 'Financial Manager', 'Every day', 0, '', 0, ['Revenue entered', 'Costs entered'], 'Handbook', 'CEO'),
    makeAuto('Cardio inspection and deep clean', 'Audit', 'Operations Manager', 'Every week', 1, '', 1, ['Every cardio machine inspected', 'Faulty machines marked out of use', 'Deep clean finished'], 'Handbook'),
    makeAuto('Equipment, HVAC and supplies audit', 'Audit', 'Operations Manager', 'Every month', 20, '', 3, ['Strength equipment checked', 'HVAC serviced', 'Supplies restocked'], 'Handbook'),
    makeAuto('Session and class attendance review', 'Review', 'Fitness Manager', 'Every week', 1, '', 1, ['Session completion against 97%', 'Class attendance against 75%', 'Actions noted'], 'Proposed'),
    makeAuto('Complaints review', 'Review', 'Experience Manager', 'Every week', 0, '', 1, ['Every complaint has an owner', 'Resolved within 24 hours, or explained', 'Members followed up'], 'Proposed'),
    makeAuto('Content schedule update', 'Update', 'Marketing Manager', 'Every week', 1, '', 1, ['Last week checked', 'This week confirmed'], 'Proposed'),
    makeAuto('Weekly lead report', 'Report', 'Sales Manager', 'Every week', 0, '', 0, ['Leads by source', 'Tours and show rate', 'New memberships'], 'Proposed'),
    makeAuto('Performance reviews', 'Review', 'General Manager', 'Every month', 12, '', 5, ['Reviews written', 'Reviews shared'], 'Proposed', 'CEO'),
    makeAuto('Mid-month check of department plans', 'Review', 'General Manager', 'Every month', 15, '', 2, ['KPI results entered', 'Departments behind target have an action'], 'Handbook', 'CEO'),
    makeAuto('Monthly report', 'Report', 'Financial Manager', 'Every month', 5, '', 0, ['Month closed', 'Result against budget', 'Corrective actions'], 'Handbook', 'CEO'),
    makeAuto('Walk the club and speak with members', 'Daily task', 'General Manager', 'Every day', 0, '', 0, ['Visible on the floor today'], 'Handbook', 'CEO'),
    makeAuto('Follow up failed payments', 'Daily task', 'Financial Manager', 'Every day', 0, '', 0, ['Every failed payment contacted, 10 or fewer open each month'], 'Handbook', 'CEO'),
    makeAuto('Reply to comments and messages', 'Daily task', 'Marketing Manager', 'Every day', 0, '', 0, ['Nothing left open overnight'], 'Proposed'),
    makeAuto('Watch sessions and correct coaching', 'Daily task', 'Fitness Manager', 'Every day', 0, '', 0, ['Sessions watched, coaches corrected'], 'Proposed'),
    makeAuto('Check locker rooms and floors', 'Daily task', 'Operations Manager', 'Every day', 0, '', 0, ['Clean at every check'], 'Handbook'),
    makeAuto('Follow up every open lead', 'Daily task', 'Sales Manager', 'Every day', 0, '', 0, ['Every follow-up due today is done'], 'Handbook'),
    makeAuto('Answer member questions', 'Daily task', 'Experience Manager', 'Every day', 0, '', 0, ['Answered within 15 minutes'], 'Handbook'),
    makeAuto('Schedule change requests', 'Review', 'General Manager', 'Every week', 4, '', 1, ['Every request answered', 'Asked for one week ahead'], 'Proposed', 'CEO'),
    makeAuto('Payments due', 'Update', 'Financial Manager', 'Every week', 4, '', 1, ['Collection against 98%', 'Unpaid members contacted'], 'Proposed', 'CEO'),
    makeAuto('Coach certifications', 'Audit', 'Fitness Manager', 'Every month', 1, '', 5, ['Every coach certified', 'Renewals due next month booked'], 'Proposed'),
  ];
  auto[1].duty = [0, 1];
  auto[1].heads = { '0': 'Start of shift', '12': 'During shift', '24': 'End of shift' };
  const nightClean = auto.find((r) => r.t === 'Night deep cleaning');
  if (nightClean) nightClean.duty = [2];

  const state: OpsState = {
    tasks: [],
    meets: [],
    notes: [],
    plans: [],
    reviews: WHO.filter((p) => TEAM[p][1]).map((p) => ({
      p,
      m: currentMonthLabel,
      st: 'Not started',
      score: '',
      good: '',
      next: '',
    })),
    docs: mergeLiveDriveDocs([], driveDocs),
    del,
    app,
    auto,
    duty: {},
    runs: [],
    esc: {
      High: [-3, 0, 1, 2, 3],
      Normal: [-2, 0, 1, 3, 7],
      Low: [-1, 0, 2, 5, 10],
      Automated: [null, 0, 1, 2, 7],
    },
    threads: [],
    calls: [],
    seatAssignments: autoMapCrmStaffToSeats(crmStaff),
  };

  spawnRuns(state, now);

  const byOwner: Record<string, OpsAutoRun[]> = {};
  state.runs
    .filter((x) => x.d === now)
    .forEach((x) => {
      const o = getRule(state, x).owner;
      (byOwner[o] ??= []).push(x);
    });
  for (const [p, arr] of Object.entries(byOwner)) {
    if (!WHO.includes(p as OpsRoleName)) continue;
    state.notes.unshift({
      to: p as OpsRoleName,
      s: `Today: ${arr.length} automated task${arr.length > 1 ? 's' : ''}`,
      b: arr
        .map((x) => {
          const r = getRule(state, x);
          return r.t + (r.at ? ', by ' + r.at : x.due > now ? ', due ' + dayLabel(x.due) : '');
        })
        .join('\n'),
      d: now,
      fresh: true,
    });
  }

  return state;
}

export function createInitialOpsState(now: string = getTodayIsoLocal(), liveDocs: LiveD1DocSummary[] = []): OpsState {
  const L = 'https://claude.ai/artifact/';
  const rawDocs: Array<[string, number, string, string, OpsDoc['only']?]> = [
    ['Complaint handling SOP', 2, 'Experience', 'RRNEtMeCErWX1mbR3t9oSS'],
    ['Referral process', 2, 'Sales', '7HNgPjhYuCQ4aMHvVerua8'],
    ['Brandbook', 1, 'Marketing', 'EZ74jZYPA6HTu7vK3vyNwu', 'manager'],
    ['Nutrition guidelines', 0, 'Fitness', 'Vkdyed4Kd1SrF9QsMJms44'],
    ['Loyalty program rules', 0, 'Management', '2dg1mbc8ppqbDCaT9K2PWb'],
    ['Management Handbook', 1, 'Management', 'QRW3YxabntPyXNymKAxyE1'],
    ['Department manuals', 1, 'All', 'TUnkHvgsGxqp1qUajUw2WQ'],
    ['Operations manual', 1, 'Operations', 'AMQ9vPbunikXDDhn45Vv26'],
    ['Sales manual', 1, 'Sales', 'KmA15s4SqeiUfevcwTHnWF'],
    ['Fitness manual', 1, 'Fitness', '7UP3LLFNn14gPZFn5D3cQr'],
    ['Experience manual', 1, 'Experience', '46WytpYGhefEUUnd9R7TYq'],
    ['Marketing manual', 1, 'Marketing', 'BnCSssmBMA2GrGjVqQWRBW'],
    ['Q1 2027 marketing plan', 3, 'Marketing', '4PrMjJFxn7U9QB1pi428o8'],
    ['Q1 2027 experience plan', 3, 'Experience', 'B9sBMJ41ieErSukpKFSqDg'],
    ['Loyalty action plan', 3, 'Management', '8qmNT73hy43joQgVdPNx7R'],
    ['The Inzan Apps', 3, 'Management', 'V4aN6nXZuiZhj9Z2QuAFAC'],
    ['Management dashboard', 4, 'Management', 'WacP8eWYGVsxThPDQzhqFZ'],
  ];

  const del: Record<string, Record<string, boolean>> = Object.fromEntries(
    WHO.map((a) => [
      a,
      Object.fromEntries(
        WHO.map((b) => [
          b,
          a !== b &&
            b !== 'CEO' &&
            (b !== 'General Manager' || a === 'CEO') &&
            lev(a) < 2 &&
            (lev(b) < 2 || lev(a) === 0 || TEAM[b][1] === a),
        ])
      ),
    ])
  );

  const app = Object.fromEntries(APP_RULES.map((r) => [r[0], r[3]])) as Record<string, OpsRoleName>;

  const auto: OpsAutoRule[] = [
    makeAuto('Opening checklist', 'Checklist', 'Operations Manager', 'Every day', 0, '06:55', 0, ['Panels and AC on', 'IT and sound working', 'Club clean', 'Team in uniform', 'Stock in place', 'Music on, doors open'], 'Handbook'),
    makeAuto('Manager on duty checklist', 'Checklist', 'Whoever is on duty', 'Every day', 0, 'end of shift', 0, ['Review previous handover', 'Check staff attendance', "Review the day's schedule", 'Review VIP visits, tours and events', 'Inspect reception', 'Inspect gym floor', 'Inspect locker rooms', 'Inspect premium facilities', 'Check equipment and cleanliness', 'Check temperature, air and music', 'Check safety and emergency readiness', 'Review maintenance issues', 'Regular floor walks', 'Check reception and locker rooms', 'Check housekeeping', 'Check staff standards', 'Interact with members', 'Identify unhappy clients', 'Monitor equipment and safety', 'Support sales and tours', 'Follow up on maintenance', 'Address staff issues', 'Document incidents', 'Monitor peak periods', 'Final facility inspection', 'Confirm open maintenance issues', 'Review incidents and complaints', 'Review staff issues', 'Review VIP follow-ups', 'Review commercial opportunities', 'Complete MOD report', 'Conduct formal handover', 'Confirm urgent issues have owners', 'Confirm facility meets closing standard'], 'Handbook'),
    makeAuto('Closing checklist', 'Checklist', 'Operations Manager', 'Every day', 0, 'midnight', 0, ['Music and AC off', 'Club locked, night shift let in'], 'Handbook'),
    makeAuto('Night deep cleaning', 'Checklist', 'Whoever leads the night shift', 'Every day', 0, 'opening', 0, ['Floors and equipment cleaned', 'Locker rooms and wet areas cleaned', 'Damage and faults written down', 'Club ready to open'], 'Proposed', 'Operations Manager'),
    makeAuto('Daily numbers on the master dashboard', 'Update', 'Financial Manager', 'Every day', 0, '', 0, ['Revenue entered', 'Costs entered'], 'Handbook', 'CEO'),
    makeAuto('Cardio inspection and deep clean', 'Audit', 'Operations Manager', 'Every week', 1, '', 1, ['Every cardio machine inspected', 'Faulty machines marked out of use', 'Deep clean finished'], 'Handbook'),
    makeAuto('Equipment, HVAC and supplies audit', 'Audit', 'Operations Manager', 'Every month', 20, '', 3, ['Strength equipment checked', 'HVAC serviced', 'Supplies restocked'], 'Handbook'),
    makeAuto('Session and class attendance review', 'Review', 'Fitness Manager', 'Every week', 1, '', 1, ['Session completion against 97%', 'Class attendance against 75%', 'Actions noted'], 'Proposed'),
    makeAuto('Complaints review', 'Review', 'Experience Manager', 'Every week', 0, '', 1, ['Every complaint has an owner', 'Resolved within 24 hours, or explained', 'Members followed up'], 'Proposed'),
    makeAuto('Content schedule update', 'Update', 'Marketing Manager', 'Every week', 1, '', 1, ['Last week checked', 'This week confirmed'], 'Proposed'),
    makeAuto('Weekly lead report', 'Report', 'Sales Manager', 'Every week', 0, '', 0, ['Leads by source', 'Tours and show rate', 'New memberships'], 'Proposed'),
    makeAuto('Performance reviews', 'Review', 'General Manager', 'Every month', 12, '', 5, ['Reviews written', 'Reviews shared'], 'Proposed', 'CEO'),
    makeAuto('Mid-month check of department plans', 'Review', 'General Manager', 'Every month', 15, '', 2, ['KPI results entered', 'Departments behind target have an action'], 'Handbook', 'CEO'),
    makeAuto('Monthly report', 'Report', 'Financial Manager', 'Every month', 5, '', 0, ['Month closed', 'Result against budget', 'Corrective actions'], 'Handbook', 'CEO'),
    makeAuto('Walk the club and speak with members', 'Daily task', 'General Manager', 'Every day', 0, '', 0, ['Visible on the floor today'], 'Handbook', 'CEO'),
    makeAuto('Follow up failed payments', 'Daily task', 'Financial Manager', 'Every day', 0, '', 0, ['Every failed payment contacted, 10 or fewer open each month'], 'Handbook', 'CEO'),
    makeAuto('Reply to comments and messages', 'Daily task', 'Marketing Manager', 'Every day', 0, '', 0, ['Nothing left open overnight'], 'Proposed'),
    makeAuto('Watch sessions and correct coaching', 'Daily task', 'Fitness Manager', 'Every day', 0, '', 0, ['Sessions watched, coaches corrected'], 'Proposed'),
    makeAuto('Check locker rooms and floors', 'Daily task', 'Operations Manager', 'Every day', 0, '', 0, ['Clean at every check'], 'Handbook'),
    makeAuto('Follow up every open lead', 'Daily task', 'Sales Manager', 'Every day', 0, '', 0, ['Every follow-up due today is done'], 'Handbook'),
    makeAuto('Answer member questions', 'Daily task', 'Experience Manager', 'Every day', 0, '', 0, ['Answered within 15 minutes'], 'Handbook'),
    makeAuto('Schedule change requests', 'Review', 'General Manager', 'Every week', 4, '', 1, ['Every request answered', 'Asked for one week ahead'], 'Proposed', 'CEO'),
    makeAuto('Payments due', 'Update', 'Financial Manager', 'Every week', 4, '', 1, ['Collection against 98%', 'Unpaid members contacted'], 'Proposed', 'CEO'),
    makeAuto('Coach certifications', 'Audit', 'Fitness Manager', 'Every month', 1, '', 5, ['Every coach certified', 'Renewals due next month booked'], 'Proposed'),
  ];
  auto[1].duty = [0, 1];
  auto[1].heads = { '0': 'Start of shift', '12': 'During shift', '24': 'End of shift' };
  const nightClean = auto.find((r) => r.t === 'Night deep cleaning');
  if (nightClean) nightClean.duty = [2];

  const makeTplPlan = (
    title: string,
    k: Exclude<OpsPlanKind, 'Event' | 'Campaign'>,
    date: string,
    doneCount = 0
  ): OpsPlan => ({
    title,
    lead: TPL[k].lead || 'General Manager',
    date,
    steps: TPL[k].steps.map(([o, w, n, wait, diff], i) => ({
      o,
      w,
      due: addDays(date, n),
      wait,
      diff,
      done: i < doneCount,
    })),
    log: [],
  });

  const openFloor: OpsPlan = {
    title: 'Open Floor Day',
    lead: 'Marketing Manager',
    date: '2027-01-29',
    steps: [
      { o: 'Marketing Manager', w: 'Set the date, theme and guest target', due: addDays('2027-01-29', -21), wait: [], done: true },
      { o: 'Fitness Manager', w: 'Choose the sessions and coaches', due: addDays('2027-01-29', -16), wait: [0], done: false },
      { o: 'Operations Manager', w: 'Prepare zones, equipment and staffing', due: addDays('2027-01-29', -9), wait: [1], done: false },
      { o: 'Marketing Manager', w: 'Announce it and take sign-ups', due: addDays('2027-01-29', -8), wait: [1, 2], done: false },
      { o: 'Experience Manager', w: 'Host members and guests on the day', due: '2027-01-29', wait: [3], done: false },
      { o: 'Marketing Manager', w: 'Review what worked, guests and bookings', due: addDays('2027-01-29', 3), wait: [4], done: false },
    ],
    log: ['Marketing Manager finished: Set the date, theme and guest target'],
  };

  const novComm = makeTplPlan('November commission', 'Monthly commission', '2026-12-30', 0);
  novComm.steps[1].done = true;
  novComm.log.push('Experience Manager finished: Confirm the bookings and sales it handled');

  const nypDraft = createPlanDraft('Event', '2026-12-30');
  const nypPlan = buildPlanFromDraft(
    nypDraft,
    'New Year party',
    'General Manager',
    'Members and guests close the year together, and every guest leaves with a reason to come back.',
    '2026-12-23'
  );

  const state: OpsState = {
    tasks: [
      makeTask('Confirm sessions delivered in November', 'A list of sessions by trainer, checked against bookings', 'Fitness Manager', ['Financial Manager'], 'High', '2026-12-21', false, 'In progress', ['Financial Manager delegated it to Fitness Manager', 'Fitness Manager started']),
      makeTask('Set the Ramadan opening hours', 'Hours for each day, agreed with Fitness and Experience', 'Operations Manager', ['General Manager'], 'High', '2027-01-07', true, 'In review', ['General Manager delegated it to Operations Manager', 'Operations Manager started', 'Operations Manager sent it for review'], {
        type: 'Project',
        chat: [{ p: 'Operations Manager', t: 'Hours follow last year, with a later close on weekends.', d: '2026-12-22' }],
      }),
      makeTask('Order the invitations for the New Year party', 'Quote and final artwork attached', 'Marketing Manager', [], 'Normal', '2026-12-25', true, 'Awaiting approval', ['Marketing Manager created it', 'Marketing Manager sent it for approval']),
      makeTask('Calculate the November commission', 'Both confirmations checked against payments', 'Financial Manager', ['General Manager'], 'High', '2026-12-24', true, 'To do', ['General Manager delegated it to Financial Manager']),
      makeTask('Choose coaches and sessions for Open Floor Day', 'One coach and one session for each zone', 'Fitness Manager', ['Marketing Manager'], 'High', '2027-01-18', false, 'In review', ['Marketing Manager delegated it to Fitness Manager', 'Fitness Manager started', 'Fitness Manager sent it for review']),
      makeTask('Prepare the zones for Open Floor Day', 'Equipment, signs and staffing by zone', 'Operations Manager', ['Marketing Manager'], 'Normal', '2027-01-25', false, 'In progress', ['Marketing Manager delegated it to Operations Manager', 'Operations Manager started']),
      makeTask('Finish the manager-on-duty rota for January', 'Every shift has a named manager', 'General Manager', [], 'Normal', '2026-12-29', false, 'To do', ['General Manager created it']),
      makeTask('Close the guest list for the New Year party', 'Each guest has a host and a phone number', 'Sales Manager', ['Marketing Manager'], 'Normal', '2026-12-28', false, 'To do', ['Marketing Manager delegated it to Sales Manager']),
      makeTask('Publish the December timetable', 'Live in the web app and at the desk', 'Fitness Manager', ['General Manager'], 'Normal', '2026-12-15', false, 'Done', ['General Manager delegated it to Fitness Manager', 'Fitness Manager started', 'Fitness Manager sent it for review', 'General Manager accepted it']),
      makeTask('Try a welcome call in the first week', 'Ten new members called, with what they said', 'Experience Manager', [], 'Low', '2027-01-05', false, 'In progress', ['Experience Manager created it', 'Experience Manager started'], { type: 'Initiative' }),
      makeTask(
        'Prepare the guest journey for the New Year party',
        'Every guest is met by name, hosted through the club and offered a next step before leaving',
        'Experience Manager',
        ['CEO'],
        'High',
        '2026-12-28',
        false,
        'In progress',
        [
          'CEO assigned it to Experience Manager',
          'Experience Manager started',
          'Experience Manager finished a step: Map the journey from arrival to goodbye',
          'Experience Manager finished a step: Write the host guide',
        ],
        {
          type: 'Project',
          why: 'For many guests this is their first hour at Inzan. It should feel like a visit, not a tour.',
          given: '2026-12-20',
          start: '2026-12-21',
          help: ['Operations Manager', 'Sales Manager'],
          plan: 'New Year party',
          docs: ['Experience manual', 'Q1 2027 experience plan'],
          steps: [
            ['Map the journey from arrival to goodbye', 'Experience Manager', true, '2026-12-21'],
            ['Write the host guide', 'Experience Manager', true, '2026-12-22'],
            ['Confirm the welcome area and refreshments', 'Operations Manager', false, '2026-12-24'],
            ['Match every guest with a host', 'Sales Manager', false, '2026-12-26'],
            ['Walk the route with all hosts', 'Experience Manager', false, '2026-12-28'],
          ],
          chat: [
            {
              p: 'Experience Manager',
              t: 'The journey is mapped. I need the refreshments confirmed by Thursday to finish the host guide.',
              d: '2026-12-22',
            },
          ],
        }
      ),
    ],
    meets: [
      {
        title: 'Managers weekly',
        date: addDays(now, 1),
        time: '10:00',
        place: 'Meeting room',
        host: 'General Manager',
        inv: {
          'Financial Manager': 'Confirmed',
          'Marketing Manager': 'Confirmed',
          'Fitness Manager': 'Invited',
          'Operations Manager': 'Confirmed',
          'Sales Manager': 'Declined',
          'Experience Manager': 'Invited',
        },
        agenda: ['November results', 'Ramadan opening hours', 'New Year party'],
        prep: [
          ['November numbers by department', 'Financial Manager', true],
          ['Draft opening hours', 'Operations Manager', false],
        ],
        att: {},
        min: '',
        sent: false,
      },
      {
        title: 'New Year party planning',
        date: addDays(now, 1),
        time: '12:00',
        place: 'Studio',
        host: 'Marketing Manager',
        inv: {
          'Fitness Manager': 'Confirmed',
          'Operations Manager': 'Invited',
          'Experience Manager': 'Invited',
        },
        agenda: ['Sessions and coaches', 'Zones and staffing', 'Hosting guests'],
        prep: [['Coach and session list', 'Fitness Manager', false]],
        att: {},
        min: '',
        sent: false,
      },
      {
        title: 'Marketing and Sales check-in',
        date: addDays(now, -1),
        time: '11:00',
        place: 'Lounge',
        host: 'Marketing Manager',
        inv: { 'Sales Manager': 'Confirmed', 'General Manager': 'Confirmed' },
        agenda: ['Leads by source', 'Assessments booked', "This week's posts"],
        prep: [['Leads by source', 'Sales Manager', true]],
        att: { 'Sales Manager': true, 'General Manager': true },
        min: '',
        sent: false,
      },
    ],
    notes: [
      { to: 'General Manager', s: 'Review: Set the Ramadan opening hours', b: 'Operations Manager sent it for your review.', d: now, fresh: true },
      { to: 'General Manager', s: 'Approve: Order the invitations for the New Year party', b: 'Marketing Manager needs your approval.', d: now, fresh: true },
      { to: 'Marketing Manager', s: 'Review: Choose coaches and sessions for Open Floor Day', b: 'Fitness Manager sent it for your review.', d: now, fresh: true },
    ],
    plans: [openFloor, novComm, nypPlan],
    reviews: WHO.filter((p) => TEAM[p][1]).map((p) =>
      p === 'Marketing Manager'
        ? {
            p,
            m: 'November 2026',
            st: 'Shared',
            score: '78',
            good: 'Campaigns ran on schedule.',
            next: 'Record the source of every lead.',
          }
        : { p, m: 'November 2026', st: 'Not started', score: '', good: '', next: '' }
    ),
    docs: mergeLiveD1Docs(
      rawDocs.map(([t, c, d, u, only = 'all']) => ({
        t,
        c: CATS[c],
        d,
        u: L + u,
        only,
        source: 'prototype',
      })),
      liveDocs
    ),
    del,
    app,
    auto,
    duty: {},
    runs: [],
    esc: {
      High: [-3, 0, 1, 2, 3],
      Normal: [-2, 0, 1, 3, 7],
      Low: [-1, 0, 2, 5, 10],
      Automated: [null, 0, 1, 2, 7],
    },
    threads: [
      {
        name: 'Upper and middle management',
        who: WHO.filter((p) => lev(p) < 2),
        log: [
          { p: 'General Manager', t: 'Ramadan opening hours are ready for review. Please read them before the managers weekly.', d: addDays(now, -1) },
          { p: 'Operations Manager', t: 'Floor staffing is updated to match.', d: now },
        ],
        seen: { 'Operations Manager': 2 },
      },
      {
        name: '',
        who: ['CEO', 'General Manager'],
        log: [{ p: 'General Manager', t: 'Fitness is behind on the November sessions. I am speaking with them today.', d: now }],
        seen: { 'General Manager': 1 },
      },
      {
        name: '',
        who: ['Marketing Manager', 'Fitness Manager'],
        log: [{ p: 'Marketing Manager', t: 'Which coaches are confirmed for Open Floor Day?', d: now }],
        seen: { 'Marketing Manager': 1 },
      },
    ],
    calls: [
      { who: 'Refreshments supplier', kind: 'Supplier', why: 'Confirm the menu, delivery time and price for the New Year party', o: 'Operations Manager', by: 'Experience Manager', date: addDays(now, 1), time: '11:00', task: 'Prepare the guest journey for the New Year party', st: 'Scheduled', out: '', tel: '', follow: [] },
      { who: 'Corporate visit guest', kind: 'Guest', why: 'Confirm the number of guests and who hosts them', o: 'Sales Manager', by: 'Sales Manager', date: now, time: '16:00', task: 'Close the guest list for the New Year party', st: 'Scheduled', out: '', tel: '', follow: [] },
      { who: 'New Year party partner', kind: 'Partner', why: 'Agree what they bring on the day', o: 'CEO', by: 'CEO', date: addDays(now, 3), time: '12:30', task: 'Prepare the guest journey for the New Year party', st: 'Scheduled', out: '', tel: '', follow: [] },
      { who: 'Renewal due member', kind: 'Member', why: 'Ask how training is going before the renewal', o: 'Experience Manager', by: 'General Manager', date: addDays(now, -1), time: '17:00', task: '', st: 'No answer', out: '', tel: '', follow: [] },
      { who: 'Print supplier', kind: 'Supplier', why: 'Ask for the final quote for the invitations', o: 'Marketing Manager', by: 'Marketing Manager', date: addDays(now, -1), time: '13:00', task: 'Order the invitations for the New Year party', st: 'Done', out: 'Quote received and attached to the task. Delivery takes two days.', tel: '', follow: [] },
    ],
  };

  [-3, -2, -1].forEach((offset) => {
    const d = addDays(now, offset);
    spawnRuns(state, d);
    state.runs
      .filter((x) => x.d === d)
      .forEach((x) => {
        const title = getRule(state, x).t;
        if (!['Weekly lead report', 'Complaints review'].includes(title)) {
          x.st = 'Done';
          x.done.fill(true);
          if (x.sh !== undefined) x.o = onDuty(state, x.d, x.sh);
        }
      });
  });
  spawnRuns(state, now);
  const openingRun = state.runs.find((x) => x.d === now && getRule(state, x).t === 'Opening checklist');
  if (openingRun) {
    openingRun.st = 'Done';
    openingRun.done.fill(true);
  }

  // Morning automated digest + escalation notices
  const byOwner: Record<string, OpsAutoRun[]> = {};
  state.runs
    .filter((x) => x.d === now)
    .forEach((x) => {
      const o = getRule(state, x).owner;
      (byOwner[o] ??= []).push(x);
    });
  for (const [p, arr] of Object.entries(byOwner)) {
    if (!WHO.includes(p as OpsRoleName)) continue;
    state.notes.unshift({
      to: p as OpsRoleName,
      s: `Today: ${arr.length} automated task${arr.length > 1 ? 's' : ''}`,
      b: arr
        .map((x) => {
          const r = getRule(state, x);
          return r.t + (r.at ? ', by ' + r.at : x.due > now ? ', due ' + dayLabel(x.due) : '');
        })
        .join('\n'),
      d: now,
      fresh: true,
    });
  }

  watchAll(state).forEach((x) => {
    const l = escLevel(state, x, now);
    if (l < 2) return;
    escTarget(x, l).forEach((p) => {
      state.notes.unshift({
        to: p,
        s: `${STEP_LABELS[l][0]}: ${x.title}`,
        b: `${p === x.who ? 'You are' : x.who + ' is'} ${lateByText(x, now)}. It was due on ${dayLabel(x.due)}.`,
        d: now,
        fresh: true,
      });
    });
  });

  return state;
}

export function cloneState<T>(val: T): T {
  return JSON.parse(JSON.stringify(val)) as T;
}
