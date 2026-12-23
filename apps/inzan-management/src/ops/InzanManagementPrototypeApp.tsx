import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { api } from '../lib/api';
import { InzanLogoSvg } from './InzanLogoSvg';
import { OpsDialogHost, type OpenDialog } from './OpsDialogs';
import {
  addDays,
  aheadRules,
  APP_RULES,
  autoMapCrmStaffToSeats,
  canDelegate,
  CATS,
  cloneState,
  createProductionOpsState,
  dayLabel,
  dt,
  dutyOf,
  escLevel,
  everyLabel,
  formatSeatPerson,
  fromTask,
  gap,
  getPeriod,
  getRule,
  getTodayIsoLocal,
  helps,
  holdsPeriod,
  inPeriod,
  isBoss,
  isLateTask,
  isStepReady,
  LANE,
  lanesOfPlan,
  lateByText,
  LEV,
  lev,
  mergeLiveDriveDocs,
  nextOn,
  onDuty,
  openRun,
  PCOL,
  PERM_ROWS,
  PRI,
  rateScore,
  resolveRoleForSignedInUser,
  seesDoc,
  seesTask,
  SH,
  STEP_LABELS,
  stuckText,
  TEAM,
  turnOf,
  TYP,
  up,
  VIEW,
  VIEWS,
  watchAll,
  WHO,
  type CrmStaffEntry,
  type OpsAutoRun,
  type OpsDoc,
  type OpsEscLane,
  type OpsNote,
  type OpsPlan,
  type OpsRangeView,
  type OpsRoleName,
  type OpsState,
  type OpsTask,
  type OpsView,
  docAccessLabel,
} from './opsPrototypeEngine';

const SUB = {
  tasks: ['Timely', 'Automated', 'Coordination'] as const,
  time: ['Calendar', 'Meetings', 'Calls', 'Tasks'] as const,
  team: ['People', 'On duty', 'Reviews', 'Matrix'] as const,
  inbox: ['Notifications', 'Messages'] as const,
};

type MatrixTab = 'Permissions' | 'Delegation' | 'Approval' | 'Escalation';
const URG_RE = /^(Escalated|Final notice|Overdue)/;

function parseHashView(): OpsView {
  const raw = window.location.hash.slice(1).toLowerCase();
  if (raw === 'meetings') return 'time';
  if ((VIEWS as readonly string[]).includes(raw)) return raw as OpsView;
  return 'dashboard';
}

export function InzanManagementPrototypeApp() {
  const { user, authMode, logout } = useAuth();
  const NOW = useMemo(() => getTodayIsoLocal(), []);
  const [state, setState] = useState<OpsState | null>(null);
  const [crmStaff, setCrmStaff] = useState<CrmStaffEntry[]>([]);
  const defaultRole = useMemo(
    () => resolveRoleForSignedInUser(user, state?.seatAssignments),
    [user, state?.seatAssignments]
  );
  const isRealExecutive = useMemo(
    () => Boolean(authMode?.devMode || user?.roleLevel === 'executive'),
    [authMode?.devMode, user?.roleLevel]
  );
  const canSwitchRole = isRealExecutive;

  const [saveStatus, setSaveStatus] = useState<'idle' | 'loading' | 'saving' | 'saved' | 'error'>('loading');
  const [who, setWho] = useState<OpsRoleName>(defaultRole);
  const [view, setView] = useState<OpsView>(parseHashView);
  const [sub, setSub] = useState({
    tasks: 'Timely' as (typeof SUB.tasks)[number],
    time: 'Calendar' as (typeof SUB.time)[number],
    team: 'People' as (typeof SUB.team)[number],
    inbox: 'Notifications' as (typeof SUB.inbox)[number],
  });
  const [range, setRange] = useState<OpsRangeView>('Weekly');
  const [dayIso, setDayIso] = useState<string>(NOW);
  const [autoTypeFilter, setAutoTypeFilter] = useState<string>('All');
  const [matrixTab, setMatrixTab] = useState<MatrixTab>('Permissions');
  const [docCat, setDocCat] = useState<string>('All');
  const [docQuery, setDocQuery] = useState<string>('');
  const [openDlg, setOpenDlg] = useState<OpenDialog>(null);
  const [toastText, setToastText] = useState<string | null>(null);

  const toastTimerRef = useRef<number | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const versionRef = useRef<number>(0);
  const savingInFlightRef = useRef<boolean>(false);
  const openDlgRef = useRef<OpenDialog>(null);
  openDlgRef.current = openDlg;

  const showToast = useCallback((msg: string) => {
    setToastText(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastText(null), 3500);
  }, []);

  useEffect(() => {
    setWho(defaultRole);
  }, [defaultRole]);

  // Hash routing sync
  useEffect(() => {
    const onHash = () => {
      const next = parseHashView();
      setView(next);
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const navigate = useCallback((target: OpsView) => {
    setView(target);
    window.location.hash = target;
    window.scrollTo(0, 0);
  }, []);

  // Load persistent production workspace state from Cloudflare D1 (zero mocks!)
  useEffect(() => {
    let active = true;
    async function load(silent = false) {
      if (!silent) setSaveStatus('loading');
      try {
        const res = await api.getOpsWorkspaceState();
        if (!active) return;
        setCrmStaff(res.crmStaff || []);
        if (silent && (savingInFlightRef.current || openDlgRef.current !== null)) return;
        if (silent && res.version <= versionRef.current) return;

        versionRef.current = res.version || 0;
        const incomingDocs = res.driveDocs || res.liveDocs || [];
        if (res.seeded && res.state) {
          const loaded = res.state as unknown as OpsState;
          const mergedDocs = mergeLiveDriveDocs(loaded.docs || [], incomingDocs);
          const nextSeats =
            loaded.seatAssignments && Object.keys(loaded.seatAssignments).length > 0
              ? loaded.seatAssignments
              : autoMapCrmStaffToSeats(res.crmStaff || []);
          setState({ ...loaded, docs: mergedDocs, seatAssignments: nextSeats });
          setSaveStatus('saved');
        } else if (!silent) {
          const initial = createProductionOpsState(NOW, incomingDocs, res.crmStaff || []);
          setState(initial);
          setSaveStatus('saving');
          try {
            const saved = await api.saveOpsWorkspaceState(initial, 0);
            versionRef.current = saved.version;
            if (active) setSaveStatus('saved');
          } catch {
            if (active) setSaveStatus('error');
          }
        }
      } catch (err) {
        console.error('[OpsOS] Failed loading D1 state:', err);
        if (!active || silent) return;
        setState(createProductionOpsState(NOW, [], []));
        setSaveStatus('error');
      }
    }
    void load(false);

    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load(true);
    }, 45_000);
    const onFocus = () => void load(true);
    window.addEventListener('focus', onFocus);

    return () => {
      active = false;
      window.clearInterval(intervalId);
      window.removeEventListener('focus', onFocus);
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, [NOW]);

  const queuePersist = useCallback(
    (nextState: OpsState) => {
      setSaveStatus('saving');
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = window.setTimeout(() => {
        savingInFlightRef.current = true;
        api
          .saveOpsWorkspaceState(nextState, versionRef.current)
          .then((res) => {
            if (res.conflict && res.state) {
              versionRef.current = res.version;
              setState(res.state as unknown as OpsState);
              setSaveStatus('saved');
              showToast('Updated with latest changes from another manager.');
            } else {
              versionRef.current = res.version;
              setSaveStatus('saved');
            }
          })
          .catch(() => {
            setSaveStatus('error');
          })
          .finally(() => {
            savingInFlightRef.current = false;
          });
      }, 350);
    },
    [showToast]
  );

  const tell = useCallback(
    (draft: OpsState, to: OpsRoleName, s: string, b: string) => {
      if (to !== who) {
        draft.notes.unshift({ to, s, b, d: NOW, fresh: true });
      }
    },
    [who, NOW]
  );

  const mutate = useCallback(
    (fn: (draft: OpsState) => void, message?: string) => {
      setState((prev) => {
        if (!prev) return prev;
        const draft = cloneState(prev);
        fn(draft);
        queuePersist(draft);
        return draft;
      });
      if (message) showToast(message);
    },
    [queuePersist, showToast]
  );

  const period = useMemo(() => getPeriod(dayIso, range), [dayIso, range]);

  const shiftPeriod = (dir: -1 | 1) => {
    const P = getPeriod(dayIso, range);
    const nextDay = range === 'Daily' ? addDays(dayIso, dir) : dir < 0 ? addDays(P.from, -1) : addDays(P.to, 1);
    const nextP = getPeriod(nextDay, range);
    setDayIso(holdsPeriod(nextP, NOW) ? NOW : nextP.from);
  };

  if (!state) {
    return (
      <div className="ops-auth-shell">
        <div style={{ textAlign: 'center' }}>
          <p className="kicker" style={{ fontFamily: 'Michroma, sans-serif', letterSpacing: '0.16em', fontSize: 11 }}>
            INZAN ATHLETICS
          </p>
          <p className="fine" style={{ margin: 0 }}>Loading Management OS…</p>
        </div>
      </div>
    );
  }

  const D = state;
  const boss = isBoss(who);
  const myInbox = D.notes.filter((n) => n.to === who);
  const myThreads = D.threads.filter((t) => t.log.length > 0 && t.who.includes(who));
  const unreadThreads = (t: OpsState['threads'][number]) => t.log.length - (t.seen[who] || 0);
  const unreadCount =
    myInbox.filter((n) => n.fresh).length + myThreads.reduce((acc, t) => acc + Math.max(0, unreadThreads(t)), 0);

  const myDuties = dutyOf(D, who, NOW);
  const fullDateLabel = dt(NOW).toLocaleDateString('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

  const personLoad = (p: OpsRoleName) =>
    D.tasks.filter((t) => t.st !== 'Done' && turnOf(D, t) === p && seesTask(D, who, t)).length +
    D.plans
      .filter((q) => boss || q.lead === who || q.steps.some((x) => x.o === who))
      .flatMap((q) => q.steps.filter((x) => x.o === p && isStepReady(q, x))).length +
    D.runs.filter((x) => openRun(x) && getRule(D, x).owner === p).length;

  const personOverdue = (p: OpsRoleName) =>
    D.tasks.filter((t) => isLateTask(t, NOW) && t.owner === p && seesTask(D, who, t)).length +
    D.plans
      .filter((q) => boss || q.lead === who || q.steps.some((x) => x.o === who))
      .flatMap((q) => q.steps)
      .filter((x) => x.o === p && !x.done && x.due < NOW).length +
    D.runs.filter((x) => openRun(x) && getRule(D, x).owner === p && x.due < NOW).length;

  const partLabels = (t: OpsTask) => {
    const out: string[] = [];
    if (turnOf(D, t) === who) out.push('Needs me');
    if (t.owner === who) out.push('Mine');
    if (t.rev.includes(who)) out.push('Delegated by me');
    if (helps(t, who)) out.push('Helping');
    return out;
  };

  const renderPart = (t: OpsTask) => {
    const parts = partLabels(t);
    if (!parts.length) return '—';
    return parts.map((k, idx) => (
      <React.Fragment key={k}>
        {idx > 0 && <br />}
        {k === 'Needs me' ? <span className="hi">{k}</span> : k}
      </React.Fragment>
    ));
  };

  const taskByOf = (t: OpsTask) => t.rev[t.rev.length - 1] || t.owner;
  const seesMeeting = (m: OpsState['meets'][number]) => boss || m.host === who || Boolean(m.inv[who]);
  const inMeeting = (m: OpsState['meets'][number]) => m.host === who || Boolean(m.inv[who]);
  const seesPlan = (p: OpsState['plans'][number]) => boss || p.lead === who || p.steps.some((x) => x.o === who);
  const seesCall = (c: OpsState['calls'][number]) => boss || c.o === who || c.by === who || TEAM[c.o][1] === who;
  const seesAuto = (r: { duty?: number[] | null; owner: string; by: string }) =>
    boss || Boolean(r.duty) || r.owner === who || r.by === who;

  const runStateLabel = (x: OpsAutoRun) => {
    const n = x.done.filter((v) => !v).length;
    if (x.st === 'Done') return n ? `Done, ${n} point${n > 1 ? 's' : ''} open` : 'Done';
    if (x.st === 'Missed') return 'Missed';
    if (x.due < NOW) return 'Overdue';
    if (x.done.some(Boolean)) return `${x.done.filter(Boolean).length} of ${x.done.length}`;
    return 'To do';
  };

  const dueText = (x: OpsAutoRun) => {
    const r = getRule(D, x);
    const dStr = x.due === NOW ? 'Today' : dayLabel(x.due);
    return r.at ? `${dStr}, by ${r.at}` : dStr;
  };

  // --- Notification deep link resolver ---
  const openNotification = (n: OpsNote, idx: number) => {
    mutate((draft) => {
      draft.notes[idx].fresh = false;
    });
    const s = n.s;
    const r = s.slice(s.indexOf(': ') + 2);
    const lastIdx = <T,>(arr: T[], pred: (x: T) => boolean) => arr.reduce((k, x, i) => (pred(x) ? i : k), -1);

    if (/^(Today|Missed|You are on duty|Night shift|Duty changed)/.test(s)) {
      setSub((prev) => ({ ...prev, tasks: 'Automated' }));
      navigate('tasks');
      return;
    }
    if (s.startsWith('Your performance review')) {
      const i = D.reviews.findIndex((x) => x.p === n.to);
      if (i >= 0) setOpenDlg({ kind: 'rv', i });
      return;
    }
    if (s.startsWith('Review read')) {
      const i = D.reviews.findIndex((x) => x.p === r);
      if (i >= 0) setOpenDlg({ kind: 'rv', i });
      return;
    }
    if (s.startsWith('Call: ')) {
      const i = lastIdx(D.calls, (c) => c.who === r);
      if (i >= 0) setOpenDlg({ kind: 'ca', i });
      return;
    }
    if (/^(Invitation|Minutes|Confirmed|Declined)/.test(s)) {
      const i = lastIdx(D.meets, (m) => m.title === r);
      if (i >= 0) setOpenDlg({ kind: 'm', i });
      return;
    }
    if (/^(New schedule|Yours from today)/.test(s)) {
      const i = lastIdx(D.auto, (x) => x.t === r);
      if (i >= 0) setOpenDlg({ kind: 'au', i });
      return;
    }
    const ti = lastIdx(D.tasks, (t) => t.title === r);
    if (ti >= 0) {
      setOpenDlg({ kind: 't', i: ti });
      return;
    }
    const pi = lastIdx(D.plans, (p) => p.title === r || r.startsWith(p.title + ': '));
    if (pi >= 0) {
      setOpenDlg({ kind: 'pl', i: pi });
      return;
    }
    const ri = lastIdx(D.runs, (x) => getRule(D, x).t === r);
    if (ri >= 0) {
      setOpenDlg({ kind: 'ru', i: ri });
      return;
    }
    const mi = lastIdx(D.meets, (m) => m.title === r);
    if (mi >= 0) {
      setOpenDlg({ kind: 'm', i: mi });
      return;
    }
    showToast('The work this is about is no longer here.');
  };

  // --- DASHBOARD DATA ---
  type NeedRow = { due: string; title: string; sub: string; kind: 'ru' | 't' | 'pl' | 'ca' | 'm' | 'rv'; idx: number };
  const allNeeds: NeedRow[] = [
    ...D.runs
      .map((x, i) => ({ x, i, r: getRule(D, x) }))
      .filter(({ x, r }) => openRun(x) && r.owner === who)
      .map(({ x, i, r }) => ({
        due: x.due,
        title: r.t,
        sub: r.type + (r.at ? ', by ' + r.at : ''),
        kind: 'ru' as const,
        idx: i,
      })),
    ...D.tasks
      .map((t, i) => ({ t, i }))
      .filter(({ t }) => turnOf(D, t) === who)
      .map(({ t, i }) => ({
        due: t.due,
        title: t.title,
        sub:
          t.st === 'In review'
            ? 'Review it'
            : t.st === 'Awaiting approval'
              ? 'Approve it'
              : t.st === 'To do'
                ? 'Start it'
                : 'Finish it',
        kind: 't' as const,
        idx: i,
      })),
    ...D.plans.flatMap((p, i) =>
      p.steps
        .filter((x) => x.o === who && isStepReady(p, x))
        .map((x) => ({
          due: x.due,
          title: `${p.title}: ${x.w}`,
          sub: 'Shared plan step',
          kind: 'pl' as const,
          idx: i,
        }))
    ),
    ...D.calls
      .map((c, i) => ({ c, i }))
      .filter(({ c }) => c.o === who && c.st !== 'Done')
      .map(({ c, i }) => ({
        due: c.date,
        title: c.who,
        sub: 'Call, ' + c.time,
        kind: 'ca' as const,
        idx: i,
      })),
    ...D.meets
      .map((m, i) => ({ m, i }))
      .filter(({ m }) => m.inv[who] === 'Invited' && m.date >= NOW)
      .map(({ m, i }) => ({
        due: m.date,
        title: m.title,
        sub: 'Reply to the invitation',
        kind: 'm' as const,
        idx: i,
      })),
    ...D.reviews
      .map((r, i) => ({ r, i }))
      .filter(({ r }) => r.p === who && r.st === 'Shared')
      .map(({ r, i }) => ({
        due: '',
        title: 'Your performance review, ' + r.m,
        sub: 'Read it',
        kind: 'rv' as const,
        idx: i,
      })),
  ].sort((a, b) => (a.due || '9').localeCompare(b.due || '9'));

  const periodNeeds = allNeeds.filter((x) => inPeriod(period, x.due, x.kind !== 'm', NOW));
  const laterNeedsCount = allNeeds.filter((x) => x.due > period.to).length;
  const outTasks = D.tasks.filter((t) => t.rev.includes(who) && t.st !== 'Done' && turnOf(D, t) !== who);
  const wkMeets = D.meets
    .filter((m) => inMeeting(m) && m.inv[who] !== 'Declined' && holdsPeriod(period, m.date))
    .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  const upcomingAuto = aheadRules(D, period, range, NOW, (r) => r.owner === who);
  const watchItems = watchAll(D);
  const lateTeam = boss
    ? watchItems.filter((x) => x.who !== who && x.due < NOW).sort((a, b) => a.due.localeCompare(b.due))
    : [];
  const teamWorkload = boss
    ? WHO.filter((p) => p !== who && personLoad(p) > 0).sort(
        (a, b) => personOverdue(b) - personOverdue(a) || personLoad(b) - personLoad(a)
      )
    : [];

  // --- TASKS: TIMELY ---
  const visTasks = D.tasks.filter((t) => seesTask(D, who, t));
  const taskRows = visTasks
    .filter((t) => inPeriod(period, t.due, t.st !== 'Done', NOW))
    .sort(
      (a, b) =>
        Number(a.st === 'Done') - Number(b.st === 'Done') ||
        Number(turnOf(D, b) === who) - Number(turnOf(D, a) === who) ||
        PRI.indexOf(a.pri) - PRI.indexOf(b.pri) ||
        a.due.localeCompare(b.due)
    );
  const laterTasksCount = visTasks.filter((t) => t.st !== 'Done' && t.due > period.to).length;

  // --- TASKS: AUTOMATED ---
  const okAuto = (r: { duty?: number[] | null; owner: string; by: string; type: string }) =>
    seesAuto(r) && (autoTypeFilter === 'All' || r.type === autoTypeFilter);
  const autoRuns = D.runs
    .filter((x) => {
      const r = getRule(D, x);
      return (
        okAuto(r) &&
        (inPeriod(period, x.due, openRun(x), NOW) || holdsPeriod(period, x.d)) &&
        (range === 'Daily' || r.freq !== 'Every day' || x.d === NOW)
      );
    })
    .sort((x, y) => Number(openRun(y)) - Number(openRun(x)) || x.due.localeCompare(y.due));
  const autoAhead = aheadRules(D, period, range, NOW, okAuto);
  const autoRules = D.auto.filter(okAuto);

  // --- TASKS: COORDINATION ---
  const visPlans = D.plans.filter(seesPlan).sort((a, b) => a.date.localeCompare(b.date));

  // --- TIME: CALENDAR ---
  const calStart = range === 'Monthly' ? addDays(period.from, -dt(period.from).getDay()) : period.from;
  const calEnd = range === 'Monthly' ? addDays(period.to, 6 - dt(period.to).getDay()) : period.to;
  const calDays = Array.from({ length: gap(calStart, calEnd) + 1 }, (_, i) => addDays(calStart, i));
  const calEvents = [
    ...D.meets
      .map((m, i) => ({ m, i }))
      .filter(({ m }) => inMeeting(m) && m.inv[who] !== 'Declined')
      .map(({ m, i }) => ({ d: m.date, sub: m.time, title: m.title, kind: 'm' as const, idx: i })),
    ...D.calls
      .map((c, i) => ({ c, i }))
      .filter(({ c }) => c.o === who && c.st !== 'Done')
      .map(({ c, i }) => ({ d: c.date, sub: `${c.time}, call`, title: c.who, kind: 'ca' as const, idx: i })),
    ...D.tasks
      .map((t, i) => ({ t, i }))
      .filter(({ t }) => t.st !== 'Done' && (t.owner === who || turnOf(D, t) === who))
      .map(({ t, i }) => ({ d: t.due, sub: 'Deadline', title: t.title, kind: 't' as const, idx: i })),
    ...D.plans.flatMap((p, i) =>
      p.steps
        .filter((x) => x.o === who && !x.done)
        .map((x) => ({ d: x.due, sub: 'Shared plan', title: `${p.title}: ${x.w}`, kind: 'pl' as const, idx: i }))
    ),
    ...D.runs
      .map((x, i) => ({ x, i, r: getRule(D, x) }))
      .filter(({ x, r }) => openRun(x) && r.owner === who && (range === 'Daily' || r.freq !== 'Every day'))
      .map(({ i, r, x }) => ({
        d: x.due,
        sub: r.type + (r.at ? ', by ' + r.at : ''),
        title: r.t,
        kind: 'ru' as const,
        idx: i,
      })),
    ...aheadRules(D, period, range, NOW, (r) => r.owner === who).map((u) => ({
      d: u.d,
      sub: `${u.r.type}, appears`,
      title: u.r.t,
      kind: 'au' as const,
      idx: u.i,
    })),
  ].sort((a, b) => a.sub.localeCompare(b.sub));

  // --- TIME: MEETINGS ---
  const visMeets = D.meets
    .filter((m) => seesMeeting(m) && holdsPeriod(period, m.date))
    .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  const upcomingMeets = visMeets.filter((m) => m.date >= NOW);
  const heldMeets = visMeets.filter((m) => m.date < NOW);

  // --- TIME: CALLS ---
  const visCalls = D.calls
    .filter((c) => seesCall(c) && inPeriod(period, c.date, c.st !== 'Done', NOW))
    .sort(
      (a, b) =>
        Number(b.st !== 'Done') - Number(a.st !== 'Done') || (a.date + a.time).localeCompare(b.date + b.time)
    );
  const laterCallsCount = D.calls.filter((c) => seesCall(c) && c.st !== 'Done' && c.date > period.to).length;

  // --- TIME: MY TASKS ---
  const allMine = [
    ...D.tasks
      .map((t, i) => ({ t, i, parts: partLabels(t) }))
      .filter(({ t, parts }) => parts.length > 0 && t.st !== 'Done')
      .map(({ t, i, parts }) => ({
        kind: 't' as const,
        idx: i,
        title: t.title,
        due: t.due,
        section: 'Timely' as const,
        when: dayLabel(t.due),
        part: parts,
      })),
    ...D.runs
      .map((x, i) => ({ x, i, r: getRule(D, x) }))
      .filter(({ x, r }) => openRun(x) && r.owner === who)
      .map(({ x, i, r }) => ({
        kind: 'ru' as const,
        idx: i,
        title: r.t,
        due: x.due,
        section: 'Automated' as const,
        when: dueText(x),
        part: ['Mine'],
      })),
    ...D.plans.flatMap((p, i) =>
      p.steps
        .filter((x) => x.o === who && !x.done)
        .map((x) => ({
          kind: 'pl' as const,
          idx: i,
          title: `${p.title}: ${x.w}`,
          due: x.due,
          section: 'Coordination' as const,
          when: dayLabel(x.due),
          part: [isStepReady(p, x) ? 'Needs me' : 'Waits for another step'],
        }))
    ),
  ];
  const mineRows = [
    ...allMine.filter((x) => inPeriod(period, x.due, true, NOW)),
    ...aheadRules(D, period, range, NOW, (r) => r.owner === who).map((u) => ({
      kind: 'au' as const,
      idx: u.i,
      title: u.r.t,
      due: u.d,
      section: 'Automated' as const,
      when: 'Appears ' + dayLabel(u.d),
      part: ['Mine'],
    })),
  ].sort((a, b) => a.due.localeCompare(b.due));
  const laterMineCount = allMine.filter((x) => x.due > period.to).length;

  // --- TEAM ---
  const visReviews = D.reviews.filter((r) => r.p === who || TEAM[r.p][1] === who);
  const canEditDuty = boss || who === 'Operations Manager';

  // --- DATABASE ---
  const ql = docQuery.toLowerCase();
  const visDocs = D.docs
    .filter(
      (d) =>
        seesDoc(who, d) &&
        (docCat === 'All' || d.c === docCat) &&
        (d.t + ' ' + d.d + ' ' + d.c).toLowerCase().includes(ql)
    )
    .sort((x, y) => CATS.indexOf(x.c) - CATS.indexOf(y.c) || x.t.localeCompare(y.t));

  // --- INBOX ---
  const freshNotes = myInbox
    .map((n) => ({ n, idx: D.notes.indexOf(n) }))
    .filter(({ n }) => n.fresh)
    .sort((x, y) => Number(URG_RE.test(y.n.s)) - Number(URG_RE.test(x.n.s)));
  const earlierNotes = myInbox.map((n) => ({ n, idx: D.notes.indexOf(n) })).filter(({ n }) => !n.fresh);
  const sortedThreads = [...myThreads].sort(
    (x, y) => Number(unreadThreads(y) > 0) - Number(unreadThreads(x) > 0)
  );

  const showPeriodBar = view === 'dashboard' || view === 'time' || (view === 'tasks' && sub.tasks !== 'Coordination');

  return (
    <div className="ops-proto">
      <header>
        <div className="wrap">
          <a
            className="logo"
            href="#dashboard"
            aria-label="Inzan Athletics, open the management dashboard"
            aria-current={view === 'dashboard' ? 'page' : undefined}
            onClick={(e) => {
              e.preventDefault();
              navigate('dashboard');
            }}
          >
            <InzanLogoSvg className="full" />
            <span className="emb" aria-hidden="true" />
          </a>
          <nav className="scroll" id="nav">
            {(['tasks', 'time', 'team', 'database'] as const).map((navKey) => (
              <a
                key={navKey}
                href={`#${navKey}`}
                className={view === navKey ? 'on' : undefined}
                onClick={(e) => {
                  e.preventDefault();
                  navigate(navKey);
                }}
              >
                {navKey}
              </a>
            ))}
          </nav>
        </div>
      </header>

      <main id="top">
        <div className="wrap top">
          <div className="head" style={{ margin: 0 }}>
            <div>
              <div className="kicker">
                INZAN Management OS · {fullDateLabel}
                {myDuties.map((x) => ` · you: ${x}`).join('')}
              </div>
              <h1 id="vt">{view === 'dashboard' ? 'Management dashboard' : view}</h1>
              <div className="ops-auth-bar">
                <span>
                  Signed in as <span className="hi">{user?.fullName || who}</span>
                  {user?.jobTitle ? ` (${user.jobTitle})` : ''}
                </span>
                <span className={`ops-save-pill${saveStatus === 'saving' ? ' saving' : ''}`}>
                  {saveStatus === 'saving'
                    ? 'Saving…'
                    : saveStatus === 'error'
                      ? 'Local session'
                      : 'Saved'}
                </span>
                <button
                  type="button"
                  className="linkbtn"
                  onClick={() => void logout()}
                >
                  Sign out
                </button>
              </div>
            </div>

            <div className="inline as3">
              {canSwitchRole && (
                <label className="as2" htmlFor="who">
                  View as
                  <select id="who" value={who} onChange={(e) => setWho(e.target.value as OpsRoleName)}>
                    {WHO.map((role) => (
                      <option key={role} value={role}>
                        {role}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <button
                className="btn ghost"
                id="mailB"
                type="button"
                aria-label={`Inbox, ${unreadCount} new`}
                onClick={() => navigate('inbox')}
              >
                Inbox{unreadCount ? ` [${unreadCount}]` : ''}
              </button>
            </div>
          </div>
        </div>

        {showPeriodBar && (
          <div className="wrap" id="bar">
            <div className="seg" id="vs" role="group" aria-label="View">
              {VIEW.map((v) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={range === v}
                  onClick={() => {
                    const nextP = getPeriod(dayIso, v);
                    setRange(v);
                    setDayIso(holdsPeriod(nextP, NOW) ? NOW : nextP.from);
                  }}
                >
                  {v}
                </button>
              ))}
            </div>
            <div className="mv">
              {!holdsPeriod(period, NOW) && (
                <button className="btn ghost" id="wk0" type="button" onClick={() => setDayIso(NOW)}>
                  Today
                </button>
              )}
              <div className="seg">
                <button type="button" id="wkP" onClick={() => shiftPeriod(-1)}>
                  Earlier
                </button>
                <button type="button" id="wkN" onClick={() => shiftPeriod(1)}>
                  Later
                </button>
              </div>
              <h2 id="wkT" aria-live="polite">
                {period.label}
              </h2>
            </div>
          </div>
        )}

        {/* DASHBOARD */}
        {view === 'dashboard' && (
          <section id="v-dashboard" style={{ border: 0 }}>
            <div className="wrap">
              <div className="stats" id="stats">
                <div className="stat">
                  <div className="sv">{periodNeeds.length}</div>
                  <div className="sl">Need you</div>
                  <div className="sn">In this period</div>
                </div>
                <div className="stat">
                  <div className="sv">
                    {boss
                      ? watchItems.filter((x) => x.due < NOW).length
                      : periodNeeds.filter((x) => x.kind !== 'm' && x.due && x.due < NOW).length}
                  </div>
                  <div className="sl">Overdue</div>
                  <div className="sn">{boss ? 'Across the team' : 'Waiting for you, past the deadline'}</div>
                </div>
                <div className="stat">
                  <div className="sv">{outTasks.length}</div>
                  <div className="sl">With others</div>
                  <div className="sn">Delegated by you</div>
                </div>
                <div className="stat">
                  <div className="sv">{wkMeets.length}</div>
                  <div className="sl">Meetings</div>
                  <div className="sn">{period.label}</div>
                </div>
              </div>

              <div id="dash">
                {/* Needs you */}
                <div className="dbox">
                  <div className="dbh">
                    <h2>Needs you</h2>
                    <a
                      href="#tasks"
                      onClick={(e) => {
                        e.preventDefault();
                        const hasOnlyAuto =
                          periodNeeds.some((x) => x.kind === 'ru') && !periodNeeds.some((x) => x.kind === 't');
                        setSub((prev) => ({ ...prev, tasks: hasOnlyAuto ? 'Automated' : 'Timely' }));
                        navigate('tasks');
                      }}
                    >
                      All tasks
                    </a>
                  </div>
                  {periodNeeds.length ? (
                    <ul className="dl">
                      {periodNeeds.map((x, idx) => {
                        const isQuickDone = x.kind === 'ru' && D.runs[x.idx].done.length === 1;
                        return (
                          <li key={idx}>
                            <button
                              className="row"
                              type="button"
                              onClick={() => setOpenDlg({ kind: x.kind, i: x.idx })}
                            >
                              {x.title}
                            </button>
                            <small>
                              {x.sub}
                              {x.due ? ' · ' + dayLabel(x.due) : ''}
                            </small>
                            {isQuickDone ? (
                              <button
                                className="btn ghost st2"
                                type="button"
                                aria-label={`Done: ${x.title}`}
                                onClick={() =>
                                  mutate((draft) => {
                                    const run = draft.runs[x.idx];
                                    run.done.fill(true);
                                    run.st = 'Done';
                                  }, `${x.title}: done`)
                                }
                              >
                                Done
                              </button>
                            ) : (
                              x.kind !== 'm' &&
                              x.due &&
                              x.due < NOW && <span className="st late">Overdue</span>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <p className="fine">Nothing is waiting for you in this period.</p>
                  )}
                  {laterNeedsCount > 0 && <p className="fine more">{laterNeedsCount} more due later.</p>}
                </div>

                {/* Calendar */}
                <div className="dbox">
                  <div className="dbh">
                    <h2>Calendar</h2>
                    <a
                      href="#time"
                      onClick={(e) => {
                        e.preventDefault();
                        navigate('time');
                      }}
                    >
                      Open the calendar
                    </a>
                  </div>
                  {wkMeets.length || upcomingAuto.length ? (
                    <ul className="dl">
                      {wkMeets.map((m) => (
                        <li key={'m-' + m.title}>
                          <button
                            className="row"
                            type="button"
                            onClick={() => setOpenDlg({ kind: 'm', i: D.meets.indexOf(m) })}
                          >
                            {m.title}
                          </button>
                          <small>
                            {dayLabel(m.date)}, {m.time} · {m.host === who ? 'you host' : 'hosted by ' + m.host}
                          </small>
                        </li>
                      ))}
                      {upcomingAuto.map((u, idx) => (
                        <li key={'a-' + idx}>
                          <button className="row" type="button" onClick={() => setOpenDlg({ kind: 'au', i: u.i })}>
                            {u.r.t}
                          </button>
                          <small>
                            {u.r.type}, appears {dayLabel(u.d)}
                          </small>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="fine">Nothing on the calendar in this period.</p>
                  )}
                </div>

                {/* Late in the team (boss only) */}
                {boss && (
                  <div className="dbox">
                    <div className="dbh">
                      <h2>Late in the team</h2>
                      <a
                        href="#tasks"
                        onClick={(e) => {
                          e.preventDefault();
                          setSub((prev) => ({ ...prev, tasks: 'Timely' }));
                          navigate('tasks');
                        }}
                      >
                        All tasks
                      </a>
                    </div>
                    {lateTeam.length ? (
                      <ul className="dl">
                        {lateTeam.map((x, idx) => {
                          const pIdx = D.plans.findIndex((p) => p.steps.includes(x.o as OpsPlan['steps'][number]));
                          const tIdx = D.tasks.indexOf(x.o as OpsTask);
                          const rIdx = D.runs.indexOf(x.o as OpsAutoRun);
                          const stepName = STEP_LABELS[escLevel(D, x, NOW)]?.[0] || 'Overdue';
                          return (
                            <li key={idx}>
                              <button
                                className="row"
                                type="button"
                                onClick={() => {
                                  if (pIdx >= 0) setOpenDlg({ kind: 'pl', i: pIdx });
                                  else if (tIdx >= 0) setOpenDlg({ kind: 't', i: tIdx });
                                  else if (rIdx >= 0) setOpenDlg({ kind: 'ru', i: rIdx });
                                }}
                              >
                                {x.title}
                              </button>
                              <small>
                                {x.who} · {lateByText(x, NOW)}
                              </small>
                              <span className="st late">{stepName}</span>
                            </li>
                          );
                        })}
                      </ul>
                    ) : (
                      <p className="fine">Nothing is late.</p>
                    )}
                  </div>
                )}

                {/* With others */}
                {(!boss || outTasks.length > 0) && (
                  <div className="dbox">
                    <div className="dbh">
                      <h2>With others</h2>
                      <a
                        href="#tasks"
                        onClick={(e) => {
                          e.preventDefault();
                          setSub((prev) => ({ ...prev, tasks: 'Timely' }));
                          navigate('tasks');
                        }}
                      >
                        All tasks
                      </a>
                    </div>
                    {outTasks.length ? (
                      <ul className="dl">
                        {outTasks.map((t) => (
                          <li key={t.title}>
                            <button
                              className="row"
                              type="button"
                              onClick={() => setOpenDlg({ kind: 't', i: D.tasks.indexOf(t) })}
                            >
                              {t.title}
                            </button>
                            <small>
                              Waiting for {turnOf(D, t)} · {dayLabel(t.due)}
                            </small>
                            {isLateTask(t, NOW) && <span className="st late">Overdue</span>}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="fine">You have not delegated anything that is still open.</p>
                    )}
                  </div>
                )}

                {/* Team workload (boss) or Shared plans (others) */}
                {boss ? (
                  <div className="dbox">
                    <div className="dbh">
                      <h2>Team workload</h2>
                      <a
                        href="#team"
                        onClick={(e) => {
                          e.preventDefault();
                          navigate('team');
                        }}
                      >
                        Open the team
                      </a>
                    </div>
                    {teamWorkload.length ? (
                      <ul className="dl">
                        {teamWorkload.map((p) => {
                          const ov = personOverdue(p);
                          return (
                            <li key={p}>
                              <button
                                className="row"
                                type="button"
                                onClick={() => setOpenDlg({ kind: 'pe', i: WHO.indexOf(p) })}
                              >
                                {p}
                              </button>
                              <small>{personLoad(p)} open</small>
                              {ov > 0 && <span className="st late">{ov} overdue</span>}
                            </li>
                          );
                        })}
                      </ul>
                    ) : (
                      <p className="fine">Nobody has open work.</p>
                    )}
                  </div>
                ) : (
                  <div className="dbox">
                    <div className="dbh">
                      <h2>Shared plans</h2>
                      <a
                        href="#tasks"
                        onClick={(e) => {
                          e.preventDefault();
                          setSub((prev) => ({ ...prev, tasks: 'Coordination' }));
                          navigate('tasks');
                        }}
                      >
                        All plans
                      </a>
                    </div>
                    {(() => {
                      const openPlans = D.plans.filter(
                        (p) => seesPlan(p) && !(p.steps.length && p.steps.every((x) => x.done))
                      );
                      return openPlans.length ? (
                        <ul className="dl">
                          {openPlans.map((p) => (
                            <li key={p.title}>
                              <button
                                className="row"
                                type="button"
                                onClick={() => setOpenDlg({ kind: 'pl', i: D.plans.indexOf(p) })}
                              >
                                {p.title}
                              </button>
                              <small>
                                {p.steps.filter((x) => x.done).length} of {p.steps.length} steps · {dayLabel(p.date)}
                              </small>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="fine">You are not part of an open shared plan.</p>
                      );
                    })()}
                  </div>
                )}
              </div>
            </div>
          </section>
        )}

        {/* TASKS */}
        {view === 'tasks' && (
          <section id="v-tasks" style={{ border: 0 }}>
            <div className="wrap">
              <div className="head">
                <div className="chips tabs" role="group" aria-label="Tasks section">
                  {SUB.tasks.map((tab) => (
                    <button
                      key={tab}
                      type="button"
                      className="chip"
                      aria-pressed={sub.tasks === tab}
                      onClick={() => setSub((prev) => ({ ...prev, tasks: tab }))}
                    >
                      {tab}
                    </button>
                  ))}
                </div>
              </div>

              {sub.tasks === 'Timely' && (
                <div>
                  <div className="head">
                    <p className="fine" style={{ margin: 0 }}>
                      Delegated tasks, initiatives, projects, events and campaigns. Each has a deadline, and the notices go higher the later it gets.
                    </p>
                    <button className="btn" type="button" onClick={() => setOpenDlg({ kind: 'nt' })}>
                      New task
                    </button>
                  </div>
                  <div id="tlist">
                    {taskRows.length ? (
                      <table className="stack">
                        <thead>
                          <tr>
                            <th>Task</th>
                            <th>My part</th>
                            <th>Owner</th>
                            <th>Priority</th>
                            <th>Deadline</th>
                            <th>Assigned by</th>
                            <th>Status</th>
                          </tr>
                        </thead>
                        <tbody>
                          {taskRows.map((t) => {
                            const tIdx = D.tasks.indexOf(t);
                            const tTurn = turnOf(D, t);
                            const wi = fromTask(D, t);
                            const stxt = stuckText(D, wi, NOW);
                            return (
                              <tr key={tIdx}>
                                <td>
                                  <button className="row" type="button" onClick={() => setOpenDlg({ kind: 't', i: tIdx })}>
                                    {t.title}
                                  </button>
                                  <small className="blk">
                                    {t.type && t.type !== 'Task' ? t.type : t.rev.length ? 'Delegated task' : 'Own task'}
                                    {t.steps?.length ? ` · ${t.steps.filter((s) => s[2]).length} of ${t.steps.length} steps` : ''}
                                  </small>
                                </td>
                                <td data-l="My part">{renderPart(t)}</td>
                                <td data-l="Owner">{t.owner}</td>
                                <td data-l="Priority">{t.pri}</td>
                                <td data-l="Deadline">
                                  {dayLabel(t.due)}
                                  {isLateTask(t, NOW) && (
                                    <small className="hi blk">
                                      {lateByText(wi, NOW)}
                                      {stxt ? `, ${stxt}` : ''}
                                    </small>
                                  )}
                                </td>
                                <td data-l="Assigned by">{taskByOf(t) === t.owner ? 'Self' : taskByOf(t)}</td>
                                <td data-l="Status">
                                  <span className={`st${isLateTask(t, NOW) ? ' late' : ''}`}>{t.st}</span>
                                  {tTurn && tTurn !== t.owner && (
                                    <small className="blk">With {tTurn === who ? 'you' : tTurn}</small>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    ) : (
                      <p className="empty">No tasks in this period.</p>
                    )}
                    {laterTasksCount > 0 && <p className="fine more">{laterTasksCount} more due later.</p>}
                  </div>
                </div>
              )}

              {sub.tasks === 'Automated' && (
                <div>
                  <p className="fine">The app creates these on a schedule, daily work included. Each one has points to tick.</p>
                  <div className="head">
                    <div className="chips" role="group" aria-label="Type">
                      {['All', ...TYP].map((k) => (
                        <button
                          key={k}
                          type="button"
                          className="chip"
                          aria-pressed={autoTypeFilter === k}
                          onClick={() => setAutoTypeFilter(k)}
                        >
                          {k}
                        </button>
                      ))}
                    </div>
                    <button className="btn" type="button" onClick={() => setOpenDlg({ kind: 'nau' })}>
                      New schedule
                    </button>
                  </div>
                  {autoRuns.length || autoAhead.length ? (
                    <>
                      <table className="stack">
                        <thead>
                          <tr>
                            <th>Task</th>
                            <th>Type</th>
                            <th>Owner</th>
                            <th>Due</th>
                            <th>Status</th>
                          </tr>
                        </thead>
                        <tbody>
                          {autoRuns.map((x) => {
                            const r = getRule(D, x);
                            const idx = D.runs.indexOf(x);
                            return (
                              <tr key={'r-' + idx}>
                                <td>
                                  <button className="row" type="button" onClick={() => setOpenDlg({ kind: 'ru', i: idx })}>
                                    {r.t}
                                  </button>
                                </td>
                                <td data-l="Type">{r.type}</td>
                                <td data-l="Owner">{r.owner}</td>
                                <td data-l="Due">{dueText(x)}</td>
                                <td data-l="Status">
                                  <span className={`st${(openRun(x) && x.due < NOW) || x.st === 'Missed' ? ' late' : ''}`}>
                                    {runStateLabel(x)}
                                  </span>
                                </td>
                              </tr>
                            );
                          })}
                          {autoAhead.map((u, idx) => (
                            <tr key={'u-' + idx}>
                              <td>
                                <button className="row" type="button" onClick={() => setOpenDlg({ kind: 'au', i: u.i })}>
                                  {u.r.t}
                                </button>
                              </td>
                              <td data-l="Type">{u.r.type}</td>
                              <td data-l="Owner">{u.r.owner}</td>
                              <td data-l="Due">Appears {dayLabel(u.d)}</td>
                              <td data-l="Status" className="dim">
                                Not yet
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      {range !== 'Daily' && (
                        <p className="fine more">
                          Work that repeats every day is listed for today only. The daily view shows it for any day.
                        </p>
                      )}
                    </>
                  ) : (
                    <p className="empty">Nothing from the schedule in this period.</p>
                  )}

                  <h3 className="sp" style={{ marginTop: 44 }}>
                    Schedules
                  </h3>
                  {autoRules.length ? (
                    <table className="stack">
                      <thead>
                        <tr>
                          <th>Schedule</th>
                          <th>Type</th>
                          <th>Owner</th>
                          <th>Repeats</th>
                          <th>Next</th>
                          <th>Basis</th>
                        </tr>
                      </thead>
                      <tbody>
                        {autoRules.map((r) => {
                          const idx = D.auto.indexOf(r);
                          const nxt = nextOn(r, NOW);
                          return (
                            <tr key={idx}>
                              <td>
                                <button className="row" type="button" onClick={() => setOpenDlg({ kind: 'au', i: idx })}>
                                  {r.t}
                                </button>
                              </td>
                              <td data-l="Type">{r.type}</td>
                              <td data-l="Owner">{r.owner}</td>
                              <td data-l="Repeats">{everyLabel(r)}</td>
                              <td data-l="Next">{r.on ? dayLabel(nxt || undefined) : 'Paused'}</td>
                              <td data-l="Basis">{r.basis}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  ) : (
                    <p className="empty">No schedules here yet.</p>
                  )}
                </div>
              )}

              {sub.tasks === 'Coordination' && (
                <div>
                  <div className="head">
                    <p className="fine" style={{ margin: 0 }}>
                      Work that several departments finish together. Each step starts when the one before it is done.
                    </p>
                    {lev(who) < 2 && (
                      <button className="btn" type="button" onClick={() => setOpenDlg({ kind: 'np' })}>
                        New shared plan
                      </button>
                    )}
                  </div>
                  {visPlans.length ? (
                    <table className="stack">
                      <thead>
                        <tr>
                          <th>Plan</th>
                          <th>Departments</th>
                          <th>Lead</th>
                          <th>Date</th>
                          <th>Progress</th>
                          <th>Waiting for</th>
                        </tr>
                      </thead>
                      <tbody>
                        {visPlans.map((p) => {
                          const idx = D.plans.indexOf(p);
                          const doneC = p.steps.filter((x) => x.done).length;
                          const waiting = [...new Set(p.steps.filter((x) => isStepReady(p, x)).map((x) => x.o))];
                          return (
                            <tr key={idx}>
                              <td>
                                <button className="row" type="button" onClick={() => setOpenDlg({ kind: 'pl', i: idx })}>
                                  {p.title}
                                </button>
                              </td>
                              <td data-l="Departments">{lanesOfPlan(p).join(', ') || '—'}</td>
                              <td data-l="Lead">{p.lead}</td>
                              <td data-l="Date">{dayLabel(p.date)}</td>
                              <td data-l="Progress">
                                {doneC} of {p.steps.length}
                                <div className="prog">
                                  <i style={{ width: `${p.steps.length ? (doneC / p.steps.length) * 100 : 0}%` }} />
                                </div>
                              </td>
                              <td data-l="Waiting for">
                                {waiting.length
                                  ? waiting.map((o, k) => (
                                      <React.Fragment key={o}>
                                        {k > 0 && ', '}
                                        {o === who ? <span className="hi">You</span> : o}
                                      </React.Fragment>
                                    ))
                                  : p.steps.length
                                    ? 'Finished'
                                    : 'Add the first function'}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  ) : (
                    <p className="empty">You are not part of a shared plan yet.</p>
                  )}
                </div>
              )}
            </div>
          </section>
        )}

        {/* TIME */}
        {view === 'time' && (
          <section id="v-time" style={{ border: 0 }}>
            <div className="wrap">
              <div className="head">
                <div className="chips tabs" role="group" aria-label="Time section">
                  {SUB.time.map((tab) => (
                    <button
                      key={tab}
                      type="button"
                      className="chip"
                      aria-pressed={sub.time === tab}
                      onClick={() => setSub((prev) => ({ ...prev, time: tab }))}
                    >
                      {tab}
                    </button>
                  ))}
                </div>
                <button
                  className="btn"
                  type="button"
                  onClick={() =>
                    setOpenDlg(
                      sub.time === 'Calls'
                        ? { kind: 'nc' }
                        : sub.time === 'Tasks'
                          ? { kind: 'nt' }
                          : { kind: 'nm' }
                    )
                  }
                >
                  {sub.time === 'Calls'
                    ? 'Schedule a call'
                    : sub.time === 'Tasks'
                      ? 'New task'
                      : 'Schedule a meeting'}
                </button>
              </div>

              {sub.time === 'Calendar' && (
                <div id="week" className={range.toLowerCase()}>
                  {calDays.map((d) => {
                    const evs = calEvents.filter((e) => e.d === d);
                    return (
                      <div
                        key={d}
                        className={`dayc${d === NOW ? ' now' : ''}${evs.length ? '' : ' none'}${holdsPeriod(period, d) ? '' : ' out'}`}
                      >
                        <h3>
                          {dayLabel(d)}
                          {d === NOW && <small>Today</small>}
                        </h3>
                        {evs.length ? (
                          evs.map((e, idx) => (
                            <button
                              key={idx}
                              type="button"
                              className={`ev${e.kind === 'm' ? ' meet' : ''}`}
                              onClick={() => setOpenDlg({ kind: e.kind, i: e.idx })}
                            >
                              <small>{e.sub}</small>
                              {e.title}
                            </button>
                          ))
                        ) : range !== 'Monthly' ? (
                          <span className="fine">Free</span>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              )}

              {sub.time === 'Meetings' && (
                <div>
                  {[
                    ['Coming up', upcomingMeets] as const,
                    ['Held', heldMeets] as const,
                  ].map(([heading, arr]) =>
                    arr.length ? (
                      <React.Fragment key={heading}>
                        <h3 className="sp">{heading}</h3>
                        <table className="stack">
                          <thead>
                            <tr>
                              <th>Meeting</th>
                              <th>When</th>
                              <th>Host</th>
                              <th>Replies</th>
                              <th>Your part</th>
                            </tr>
                          </thead>
                          <tbody>
                            {arr.map((m) => {
                              const idx = D.meets.indexOf(m);
                              const vals = Object.values(m.inv);
                              const minePrep = m.prep.filter((p) => p[1] === who && !p[2]).length;
                              return (
                                <tr key={idx}>
                                  <td>
                                    <button className="row" type="button" onClick={() => setOpenDlg({ kind: 'm', i: idx })}>
                                      {m.title}
                                    </button>
                                  </td>
                                  <td data-l="When">
                                    {dayLabel(m.date)}, {m.time}
                                  </td>
                                  <td data-l="Host">{m.host}</td>
                                  <td data-l="Replies">
                                    {vals.filter((x) => x === 'Confirmed').length} of {vals.length} confirmed
                                  </td>
                                  <td data-l="Your part">
                                    {m.host === who ? (
                                      m.sent ? (
                                        'Minutes sent'
                                      ) : m.date < NOW ? (
                                        <span className="hi">Write the minutes</span>
                                      ) : (
                                        'You host'
                                      )
                                    ) : m.inv[who] === 'Invited' ? (
                                      <span className="hi">Reply to the invitation</span>
                                    ) : minePrep && m.date >= NOW ? (
                                      <span className="hi">
                                        Prepare {minePrep} item{minePrep > 1 ? 's' : ''}
                                      </span>
                                    ) : (
                                      m.inv[who] || '—'
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </React.Fragment>
                    ) : null
                  )}
                  {!upcomingMeets.length && !heldMeets.length && (
                    <p className="empty">No meetings in this period.</p>
                  )}
                </div>
              )}

              {sub.time === 'Calls' && (
                <div id="clist">
                  <p className="fine">Who to call, why, and what came of it. A call can belong to a task or lead to one.</p>
                  {visCalls.length ? (
                    <table className="stack">
                      <thead>
                        <tr>
                          <th>Call</th>
                          <th>When</th>
                          <th>Caller</th>
                          <th>Task</th>
                          <th>Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {visCalls.map((c) => {
                          const idx = D.calls.indexOf(c);
                          const tTitle = c.task || c.follow[0] || '';
                          const tIdx = tTitle ? D.tasks.reduce((k, t, i) => (t.title === tTitle ? i : k), -1) : -1;
                          const isLate = c.st !== 'Done' && c.date < NOW;
                          return (
                            <tr key={idx}>
                              <td>
                                <button className="row" type="button" onClick={() => setOpenDlg({ kind: 'ca', i: idx })}>
                                  {c.who}
                                </button>
                                <small className="blk">
                                  {c.kind} · {c.why}
                                </small>
                              </td>
                              <td data-l="When">
                                {dayLabel(c.date)}, {c.time}
                              </td>
                              <td data-l="Caller">{c.o === who ? <span className="hi">You</span> : c.o}</td>
                              <td data-l="Task">
                                {tIdx >= 0 ? (
                                  <button className="row" type="button" onClick={() => setOpenDlg({ kind: 't', i: tIdx })}>
                                    {tTitle}
                                  </button>
                                ) : (
                                  '—'
                                )}
                              </td>
                              <td data-l="Status">
                                <span className={`st${isLate ? ' late' : ''}`}>
                                  {isLate && c.st === 'Scheduled' ? 'Overdue' : c.st}
                                </span>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  ) : (
                    <p className="empty">No calls in this period.</p>
                  )}
                  {laterCallsCount > 0 && <p className="fine more">{laterCallsCount} more due later.</p>}
                </div>
              )}

              {sub.time === 'Tasks' && (
                <div id="mylist">
                  <div className="head">
                    <p className="fine" style={{ margin: 0 }}>
                      Your work by date, from the Tasks section. A change in one shows in the other.
                    </p>
                    <button
                      className="btn ghost"
                      type="button"
                      onClick={() => {
                        setSub((prev) => ({ ...prev, tasks: 'Timely' }));
                        navigate('tasks');
                      }}
                    >
                      Open Tasks
                    </button>
                  </div>
                  {mineRows.length ? (
                    <table className="stack">
                      <thead>
                        <tr>
                          <th>Task</th>
                          <th>Date</th>
                          <th>My part</th>
                          <th>In Tasks</th>
                        </tr>
                      </thead>
                      <tbody>
                        {mineRows.map((x, idx) => (
                          <tr key={idx}>
                            <td>
                              <button
                                className="row"
                                type="button"
                                onClick={() => setOpenDlg({ kind: x.kind, i: x.idx })}
                              >
                                {x.title}
                              </button>
                            </td>
                            <td data-l="Date">
                              {x.when}
                              {x.due < NOW && <small className="hi blk">Overdue</small>}
                            </td>
                            <td data-l="My part">
                              {x.part.map((p, k) => (
                                <React.Fragment key={p}>
                                  {k > 0 && <br />}
                                  {p === 'Needs me' ? <span className="hi">{p}</span> : p}
                                </React.Fragment>
                              ))}
                            </td>
                            <td data-l="In Tasks">
                              <button
                                className="row"
                                type="button"
                                onClick={() => {
                                  setSub((prev) => ({ ...prev, tasks: x.section }));
                                  navigate('tasks');
                                }}
                              >
                                {x.section}
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  ) : (
                    <p className="empty">No tasks for you in this period.</p>
                  )}
                  {laterMineCount > 0 && <p className="fine more">{laterMineCount} more due later.</p>}
                </div>
              )}
            </div>
          </section>
        )}

        {/* TEAM */}
        {view === 'team' && (
          <section id="v-team" style={{ border: 0 }}>
            <div className="wrap">
              <div className="head">
                <div className="chips tabs" role="group" aria-label="Team section">
                  {SUB.team.map((tab) => (
                    <button
                      key={tab}
                      type="button"
                      className="chip"
                      aria-pressed={sub.team === tab}
                      onClick={() => setSub((prev) => ({ ...prev, team: tab }))}
                    >
                      {tab}
                    </button>
                  ))}
                </div>
              </div>

              {sub.team === 'People' && (
                <div>
                  <table className="stack">
                    <thead>
                      <tr>
                        <th>Role</th>
                        <th>Assigned staff member</th>
                        <th>Level</th>
                        <th>Department</th>
                        <th>Reports to</th>
                        <th>Open now</th>
                        <th>Overdue</th>
                      </tr>
                    </thead>
                    <tbody>
                      {WHO.map((p, i) => {
                        const seatInfo = formatSeatPerson(p, D.seatAssignments);
                        const currentUid = D.seatAssignments?.[p]?.uid || '';
                        return (
                          <tr key={p}>
                            <td>
                              <button className="row" type="button" onClick={() => setOpenDlg({ kind: 'pe', i })}>
                                {p}
                                {p === who ? ' [you]' : ''}
                              </button>
                              {dutyOf(D, p, NOW).map((txt) => (
                                <small className="blk hi" key={txt}>
                                  {txt[0].toUpperCase() + txt.slice(1)}
                                </small>
                              ))}
                            </td>
                            <td data-l="Staff">
                              {isRealExecutive && crmStaff.length > 0 ? (
                                <select
                                  aria-label={`Assign staff member to ${p}`}
                                  style={{ margin: 0, minWidth: 190, fontSize: 13 }}
                                  value={currentUid}
                                  onChange={(e) => {
                                    const pickedUid = e.target.value;
                                    const found = crmStaff.find((s) => s.uid === pickedUid) || null;
                                    mutate((draft) => {
                                      const nextSeats = { ...(draft.seatAssignments || {}) };
                                      if (!found) {
                                        delete nextSeats[p];
                                      } else {
                                        nextSeats[p] = {
                                          uid: found.uid,
                                          name: found.name,
                                          email: found.email,
                                          staffId: found.staffId,
                                          coachId: found.coachId,
                                        };
                                      }
                                      draft.seatAssignments = nextSeats;
                                    }, found ? `Assigned ${found.name} to ${p}` : `Cleared ${p} seat`);
                                  }}
                                >
                                  <option value="">— Unassigned —</option>
                                  {crmStaff.map((s) => (
                                    <option key={s.uid} value={s.uid}>
                                      {s.name}
                                      {s.coachId ? ` (${s.coachId})` : s.staffId ? ` (${s.staffId})` : ''}
                                    </option>
                                  ))}
                                </select>
                              ) : seatInfo.personName ? (
                                <>
                                  <span className="hi">{seatInfo.personName}</span>
                                  {seatInfo.email && <small className="blk dim">{seatInfo.email}</small>}
                                </>
                              ) : (
                                <span className="dim">Unassigned</span>
                              )}
                            </td>
                            <td data-l="Level">{LEV[lev(p)]}</td>
                            <td data-l="Department">{TEAM[p][0]}</td>
                            <td data-l="Reports to">{TEAM[p][1] || '—'}</td>
                            <td data-l="Open now">{personLoad(p)}</td>
                            <td data-l="Overdue">{personOverdue(p) || '—'}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  <p className="fine" style={{ marginTop: 14 }}>
                    {boss ? '' : 'Counts include only the work you can see. '}Live staff synced from inzan-crm-db ({crmStaff.length} active staff/coaches). Executives can assign any active staff member to a seat directly above. Manager on Duty switches on for whoever is on shift: the person on duty can give tasks to every department for that shift.
                  </p>
                </div>
              )}

              {sub.team === 'On duty' && (
                <div id="duty">
                  <p className="fine">
                    Anyone in management can be Manager on Duty for the day or evening shift. They get the checklist and can give tasks to any department until they finish it; then the role moves to the next shift. The night shift is for deep cleaning, led by the Operations Manager or the Assistant Operations Manager.{' '}
                    {canEditDuty
                      ? 'Changing a name moves the role and notifies both people.'
                      : 'Upper management and the Operations Manager can change it.'}
                  </p>
                  <table className="stack">
                    <thead>
                      <tr>
                        <th>Date</th>
                        <th>Day shift</th>
                        <th>Evening shift</th>
                        <th>Night shift, Operations</th>
                      </tr>
                    </thead>
                    <tbody>
                      {Array.from({ length: 7 }, (_, k) => addDays(NOW, k)).map((d, k) => (
                        <tr key={d}>
                          <td>
                            {dayLabel(d)}
                            {k === 0 && <small className="blk hi">Today</small>}
                          </td>
                          {SH.map((shiftName, s) => {
                            const run = D.runs.find((x) => x.d === d && x.sh === s);
                            const done = run && !openRun(run);
                            const options: readonly OpsRoleName[] =
                              s === 2 ? ['Operations Manager', 'Assistant Operations Manager'] : WHO;
                            const val = onDuty(D, d, s);
                            return (
                              <td key={shiftName} data-l={shiftName}>
                                {canEditDuty && !done ? (
                                  <select
                                    value={val}
                                    aria-label={`${dayLabel(d)}, ${shiftName}`}
                                    onChange={(e) => {
                                      const nextP = e.target.value as OpsRoleName;
                                      const prevP = val;
                                      mutate((draft) => {
                                        draft.duty[`${d}|${s}`] = nextP;
                                        tell(
                                          draft,
                                          nextP,
                                          `You are on duty: ${dayLabel(d)}`,
                                          `The ${shiftName} is yours. ${who} changed it.`
                                        );
                                        tell(
                                          draft,
                                          prevP,
                                          `Duty changed: ${dayLabel(d)}`,
                                          `The ${shiftName} moved to ${nextP}. ${who} changed it.`
                                        );
                                      }, `${dayLabel(d)}, ${shiftName}: ${nextP} is on duty`);
                                    }}
                                  >
                                    {options.map((p) => (
                                      <option key={p} value={p}>
                                        {p}
                                      </option>
                                    ))}
                                  </select>
                                ) : run && done ? (
                                  <>
                                    {getRule(D, run).owner}
                                    <small className="blk">Checklist finished</small>
                                  </>
                                ) : (
                                  val
                                )}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {sub.team === 'Reviews' && (
                <div>
                  {visReviews.length ? (
                    <>
                      <table className="stack">
                        <thead>
                          <tr>
                            <th>Person</th>
                            <th>Period</th>
                            <th>Evaluated by</th>
                            <th>Status</th>
                            <th>Score</th>
                          </tr>
                        </thead>
                        <tbody>
                          {visReviews.map((x) => {
                            const idx = D.reviews.indexOf(x);
                            const isMine = x.p === who;
                            return (
                              <tr key={idx}>
                                <td>
                                  <button className="row" type="button" onClick={() => setOpenDlg({ kind: 'rv', i: idx })}>
                                    {x.p}
                                  </button>
                                </td>
                                <td data-l="Period">{x.m}</td>
                                <td data-l="Evaluated by">{TEAM[x.p][1]}</td>
                                <td data-l="Status">
                                  <span className="st">
                                    {isMine && (x.st === 'Draft' || x.st === 'Not started') ? 'Not shared yet' : x.st}
                                  </span>
                                </td>
                                <td data-l="Score">{isMine && x.st === 'Draft' ? '—' : rateScore(x.score)}</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                      <p className="fine" style={{ marginTop: 14 }}>
                        You see your own review and those of the people you evaluate.
                      </p>
                    </>
                  ) : (
                    <p className="empty">No reviews to show.</p>
                  )}
                </div>
              )}

              {sub.team === 'Matrix' && (
                <div>
                  <div className="chips" role="group" aria-label="Matrix" style={{ marginBottom: 16 }}>
                    {(['Permissions', 'Delegation', 'Approval', 'Escalation'] as MatrixTab[]).map((tab) => (
                      <button
                        key={tab}
                        type="button"
                        className="chip"
                        aria-pressed={matrixTab === tab}
                        onClick={() => setMatrixTab(tab)}
                      >
                        {tab}
                      </button>
                    ))}
                  </div>

                  <div id="mx" className={matrixTab.toLowerCase()}>
                    {matrixTab === 'Permissions' && (
                      <>
                        <p className="fine">What each role can see and do.</p>
                        <div className="scroll">
                          <table className="mxt">
                            <thead>
                              <tr>
                                <th scope="col">Function</th>
                                {PCOL.map((c) => (
                                  <th key={c} scope="col">
                                    {c}
                                  </th>
                                ))}
                              </tr>
                            </thead>
                            <tbody>
                              {PERM_ROWS.map((r) => (
                                <tr key={r[0]}>
                                  <th scope="row">{r[0]}</th>
                                  {r.slice(1).map((cell, i) => (
                                    <td key={i}>{cell === 'No' ? <span className="dim">No</span> : cell}</td>
                                  ))}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </>
                    )}

                    {matrixTab === 'Delegation' && (
                      <>
                        <p className="fine">
                          Who can give a task to whom. Read across: the person on the left delegates to the people ticked. Nobody can delegate up, so those boxes are closed. Lower management takes work from its own manager and from upper management. The one exception is the Manager on Duty, who can give tasks to every department during the shift, but never to upper management. Scroll right to see everyone.
                          {boss ? '' : ' Only the General Manager and the CEO can change it.'}
                        </p>
                        <div className="scroll">
                          <table className="mxt grid">
                            <thead>
                              <tr>
                                <th scope="col">From</th>
                                {WHO.map((p) => (
                                  <th key={p} scope="col">
                                    {p}
                                  </th>
                                ))}
                              </tr>
                            </thead>
                            <tbody>
                              {WHO.map((a) => (
                                <tr key={a}>
                                  <th scope="row">{a}</th>
                                  {WHO.map((b) => (
                                    <td key={b}>
                                      {a === b || up(a, b) ? (
                                        <span className="dim">—</span>
                                      ) : (
                                        <label className="tick">
                                          <input
                                            type="checkbox"
                                            aria-label={`${a} to ${b}`}
                                            checked={Boolean(D.del[a]?.[b])}
                                            disabled={!boss}
                                            onChange={(e) => {
                                              const checked = e.target.checked;
                                              mutate((draft) => {
                                                draft.del[a][b] = checked;
                                              }, `${a} ${checked ? 'can now' : 'can no longer'} delegate to ${b}`);
                                            }}
                                          />
                                        </label>
                                      )}
                                    </td>
                                  ))}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </>
                    )}

                    {matrixTab === 'Approval' && (
                      <>
                        <p className="fine">
                          Who has the final word on each decision. Nobody approves their own work: it moves up to the CEO. Finance work also goes to the CEO.
                          {boss ? '' : ' Only the General Manager and the CEO can change it.'}
                        </p>
                        <div className="scroll">
                          <table className="mxt">
                            <thead>
                              <tr>
                                <th scope="col">Decision</th>
                                <th scope="col">Prepared by</th>
                                <th scope="col">Reviewed by</th>
                                <th scope="col">Final approval</th>
                                <th scope="col">Basis</th>
                              </tr>
                            </thead>
                            <tbody>
                              {APP_RULES.map(([k, prep, rev, , basis, locked]) => (
                                <tr key={k}>
                                  <th scope="row">{k}</th>
                                  <td>{prep}</td>
                                  <td>{rev}</td>
                                  <td>
                                    {locked || !boss ? (
                                      D.app[k]
                                    ) : (
                                      <select
                                        aria-label={`Final approval: ${k}`}
                                        value={D.app[k]}
                                        onChange={(e) => {
                                          const nextVal = e.target.value as OpsRoleName;
                                          mutate((draft) => {
                                            draft.app[k] = nextVal;
                                          }, `${k}: final approval by ${nextVal}`);
                                        }}
                                      >
                                        {WHO.slice(0, 3).map((p) => (
                                          <option key={p} value={p}>
                                            {p}
                                          </option>
                                        ))}
                                      </select>
                                    )}
                                  </td>
                                  <td>{basis}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </>
                    )}

                    {matrixTab === 'Escalation' && (
                      <>
                        <p className="fine">
                          Who is notified as a deadline comes and goes, in days from the deadline. Minus means before it. A shared plan step follows Normal. An automated daily task is recorded as missed the next day.
                          {boss ? '' : ' Only the General Manager and the CEO can change it.'}
                        </p>
                        <div className="scroll">
                          <table className="mxt">
                            <thead>
                              <tr>
                                <th scope="col">Notice</th>
                                <th scope="col">Goes to</th>
                                {LANE.map((l) => (
                                  <th key={l} scope="col">
                                    {l === 'Automated' ? 'Automated' : `${l} priority`}
                                  </th>
                                ))}
                              </tr>
                            </thead>
                            <tbody>
                              {STEP_LABELS.map(([name, targetDesc], i) => (
                                <tr key={name}>
                                  <th scope="row">{name}</th>
                                  <td>{targetDesc}</td>
                                  {LANE.map((l: OpsEscLane) => (
                                    <td key={l}>
                                      {D.esc[l][i] === null ? (
                                        <span className="dim">When it appears</span>
                                      ) : boss ? (
                                        <input
                                          type="number"
                                          className="num"
                                          min={-14}
                                          max={30}
                                          value={D.esc[l][i] as number}
                                          aria-label={`${name}, ${l}`}
                                          onChange={(e) => {
                                            const n = Math.round(+e.target.value);
                                            const arr = D.esc[l];
                                            const lo =
                                              arr
                                                .slice(0, i)
                                                .filter((x): x is number => x !== null)
                                                .pop() ?? -14;
                                            const hi = arr[i + 1] ?? 30;
                                            if (!(n >= lo && n <= hi)) {
                                              showToast(`Choose a number from ${lo} to ${hi}, so the notices stay in order.`);
                                              return;
                                            }
                                            mutate((draft) => {
                                              draft.esc[l][i] = n;
                                            }, `${name}: ${n} day${Math.abs(n) === 1 ? '' : 's'} from the deadline`);
                                          }}
                                        />
                                      ) : (
                                        D.esc[l][i]
                                      )}
                                    </td>
                                  ))}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </>
                    )}
                  </div>
                </div>
              )}
            </div>
          </section>
        )}

        {/* DATABASE */}
        {view === 'database' && (
          <section id="v-database" style={{ border: 0 }}>
            <div className="wrap">
              <div className="head">
                <label htmlFor="dq" className="find">
                  Find a document
                  <input
                    id="dq"
                    type="search"
                    value={docQuery}
                    onChange={(e) => setDocQuery(e.target.value)}
                  />
                </label>
                {lev(who) < 2 && (
                  <button className="btn" type="button" onClick={() => setOpenDlg({ kind: 'nd' })}>
                    Add a document
                  </button>
                )}
              </div>

              <div className="chips" role="group" aria-label="Type" style={{ marginBottom: 20 }}>
                {['All', ...CATS].map((c) => (
                  <button
                    key={c}
                    type="button"
                    className="chip"
                    aria-pressed={docCat === c}
                    onClick={() => setDocCat(c)}
                  >
                    {c}
                  </button>
                ))}
              </div>

              {visDocs.length ? (
                <table className="stack">
                  <thead>
                    <tr>
                      <th>Document</th>
                      <th>Type</th>
                      <th>Department</th>
                      <th>Who can open it</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visDocs.map((d: OpsDoc, idx) => (
                      <tr key={d.u + idx}>
                        <td>
                          <a className="row" href={d.u} target="_blank" rel="noopener noreferrer">
                            {d.t}
                          </a>
                        </td>
                        <td data-l="Type">{d.c}</td>
                        <td data-l="Department">{d.d}</td>
                        <td data-l="Who can open it">{docAccessLabel(d)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p className="empty">No documents match.</p>
              )}
            </div>
          </section>
        )}

        {/* INBOX */}
        {view === 'inbox' && (
          <section id="v-inbox" style={{ border: 0 }}>
            <div className="wrap">
              <div className="head">
                <div className="chips tabs" role="group" aria-label="Inbox section">
                  {SUB.inbox.map((tab) => (
                    <button
                      key={tab}
                      type="button"
                      className="chip"
                      aria-pressed={sub.inbox === tab}
                      onClick={() => setSub((prev) => ({ ...prev, inbox: tab }))}
                    >
                      {tab}
                    </button>
                  ))}
                </div>
              </div>

              {sub.inbox === 'Notifications' && (
                <div>
                  <div className="head">
                    <p className="fine" style={{ margin: 0 }}>
                      Everything that concerns you. Opening one takes you to the work it is about.
                    </p>
                    {freshNotes.length > 0 && (
                      <button
                        className="btn ghost"
                        type="button"
                        onClick={() =>
                          mutate((draft) => {
                            draft.notes.filter((n) => n.to === who).forEach((n) => {
                              n.fresh = false;
                            });
                          }, 'Marked all as read')
                        }
                      >
                        Mark all as read
                      </button>
                    )}
                  </div>

                  {freshNotes.length > 0 && (
                    <>
                      <h3 className="sp">New</h3>
                      <ul className="dl wide">
                        {freshNotes.map(({ n, idx }) => (
                          <li key={idx} className="new">
                            <button className="row" type="button" onClick={() => openNotification(n, idx)}>
                              {n.s}
                            </button>
                            <small className="pre">{n.b}</small>
                            {URG_RE.test(n.s) ? (
                              <span className="st late">{n.s.split(':')[0]}</span>
                            ) : (
                              <span className="fine">{n.d === NOW ? 'Today' : dayLabel(n.d)}</span>
                            )}
                          </li>
                        ))}
                      </ul>
                    </>
                  )}

                  {earlierNotes.length > 0 && (
                    <>
                      <h3 className="sp">Earlier</h3>
                      <ul className="dl wide">
                        {earlierNotes.map(({ n, idx }) => (
                          <li key={idx}>
                            <button className="row" type="button" onClick={() => openNotification(n, idx)}>
                              {n.s}
                            </button>
                            <small className="pre">{n.b}</small>
                            {URG_RE.test(n.s) ? (
                              <span className="st">{n.s.split(':')[0]}</span>
                            ) : (
                              <span className="fine">{n.d === NOW ? 'Today' : dayLabel(n.d)}</span>
                            )}
                          </li>
                        ))}
                      </ul>
                    </>
                  )}

                  {!freshNotes.length && !earlierNotes.length && (
                    <p className="empty">No notifications yet.</p>
                  )}
                </div>
              )}

              {sub.inbox === 'Messages' && (
                <div>
                  <div className="head">
                    <p className="fine" style={{ margin: 0 }}>
                      Conversations between managers. Only the people in one can read it.
                    </p>
                    <button className="btn" type="button" onClick={() => setOpenDlg({ kind: 'nth' })}>
                      New message
                    </button>
                  </div>
                  {sortedThreads.length ? (
                    <ul className="dl wide">
                      {sortedThreads.map((t) => {
                        const idx = D.threads.indexOf(t);
                        const last = t.log[t.log.length - 1];
                        const count = unreadThreads(t);
                        const tName = t.name || t.who.filter((p) => p !== who).join(', ');
                        return (
                          <li key={idx} className={count > 0 ? 'new' : undefined}>
                            <button
                              className="row"
                              type="button"
                              onClick={() => {
                                mutate((draft) => {
                                  draft.threads[idx].seen[who] = draft.threads[idx].log.length;
                                });
                                setOpenDlg({ kind: 'th', i: idx });
                              }}
                            >
                              {tName}
                            </button>
                            <small>
                              {last.p === who ? 'You' : last.p}: {last.t}
                            </small>
                            {count > 0 ? (
                              <span className="st late">{count} new</span>
                            ) : (
                              <span className="fine">{last.d === NOW ? 'Today' : dayLabel(last.d)}</span>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <p className="empty">No conversations yet.</p>
                  )}
                </div>
              )}
            </div>
          </section>
        )}
      </main>

      <OpsDialogHost
        open={openDlg}
        D={D}
        who={who}
        now={NOW}
        toastText={toastText}
        onClose={() => setOpenDlg(null)}
        onOpen={(next) => setOpenDlg(next)}
        onMutate={mutate}
        onToast={showToast}
        tell={tell}
      />

      {toastText && !openDlg && (
        <p id="toast" role="status">
          {toastText}
        </p>
      )}
    </div>
  );
}
