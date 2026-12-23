import React, { useEffect, useState } from 'react';
import {
  ACC,
  addDays,
  APP_RULES,
  approver,
  buildPlanFromDraft,
  canDelegate,
  CATS,
  CK,
  createPlanDraft,
  dayLabel,
  deptOfStep,
  DEPTS,
  DOW,
  draftLeadsTo,
  escLevel,
  escTarget,
  everyLabel,
  FREQ,
  fromRun,
  fromTask,
  FULL_TEMPLATES,
  gap,
  getDraftLive,
  getDraftWaits,
  getRule,
  headOf,
  isBoss,
  isLateTask,
  isMod,
  isStepReady,
  isTiedPlan,
  KIND,
  KP,
  KT,
  lateByText,
  LEV,
  lev,
  nextOn,
  onDuty,
  openRun,
  PRI,
  rateScore,
  seesDoc,
  seesTask,
  SH,
  STEP_LABELS,
  STG,
  TEAM,
  turnOf,
  TYP,
  WHO,
  type OpsAutoFreq,
  type OpsAutoType,
  type OpsChatMessage,
  type OpsDept,
  type OpsDoc,
  type OpsDocCat,
  type OpsPlan,
  type OpsPlanKind,
  type OpsPriority,
  type OpsRoleName,
  type OpsState,
  type OpsTask,
  type OpsTaskType,
  type OpsWatchItem,
  type PlanDraft,
} from './opsPrototypeEngine';
import { SharedPlanDiagram, type PlanSelection } from './SharedPlanDiagram';

export type OpenDialog =
  | { kind: 't'; i: number }
  | { kind: 'nt'; from?: number; call?: number; owner?: OpsRoleName; title?: string }
  | { kind: 'ru'; i: number }
  | { kind: 'au'; i: number }
  | { kind: 'nau' }
  | { kind: 'pl'; i: number }
  | { kind: 'np'; taskIndex?: number }
  | { kind: 'm'; i: number }
  | { kind: 'nm' }
  | { kind: 'ca'; i: number }
  | { kind: 'nc'; task?: string }
  | { kind: 'pe'; i: number }
  | { kind: 'rv'; i: number }
  | { kind: 'th'; i: number }
  | { kind: 'nth' }
  | { kind: 'nd' }
  | null;

interface OpsDialogHostProps {
  open: OpenDialog;
  D: OpsState;
  who: OpsRoleName;
  now: string;
  toastText: string | null;
  onClose: () => void;
  onOpen: (next: OpenDialog) => void;
  onMutate: (fn: (draft: OpsState) => void, message?: string) => void;
  onToast: (msg: string) => void;
  tell: (draft: OpsState, to: OpsRoleName, s: string, b: string) => void;
}

const kindOf = (t: OpsTask) => (t.type && t.type !== 'Task' ? t.type : t.rev.length ? 'Delegated task' : 'Own task');
const byOf = (t: OpsTask) => t.rev[t.rev.length - 1] || t.owner;
const stepsLeft = (t: OpsTask) => (t.steps || []).filter((x) => !x[2]).length;
const stepsProg = (t: OpsTask) => `${(t.steps || []).length - stepsLeft(t)} of ${(t.steps || []).length} steps`;
const stepWord = (p: OpsPlan, s: OpsPlan['steps'][number], who: OpsRoleName, now: string) =>
  s.done ? 'Done' : s.due < now ? 'Overdue' : isStepReady(p, s) ? (s.o === who ? 'Your turn' : 'In hand') : 'Waiting';

function runStateLabel(x: OpsState['runs'][number], now: string): string {
  const n = x.done.filter((v) => !v).length;
  if (x.st === 'Done') return n ? `Done, ${n} point${n > 1 ? 's' : ''} open` : 'Done';
  if (x.st === 'Missed') return 'Missed';
  if (x.due < now) return 'Overdue';
  if (x.done.some(Boolean)) return `${x.done.filter(Boolean).length} of ${x.done.length}`;
  return 'To do';
}

function EscalationLadder({ D, item, now }: { D: OpsState; item: OpsWatchItem; now: string }) {
  const offsets = D.esc[item.lane];
  const lvl = escLevel(D, item, now);
  return (
    <>
      <h3 className="sp">Notices</h3>
      <ol className="lad">
        {STEP_LABELS.map(([n], i) =>
          offsets[i] === null ? null : (
            <li key={n} className={i <= lvl ? 'ok' : ''}>
              <b>{n}</b>
              <span>{escTarget(item, i).join(' and ')}</span>
              <small>{i <= lvl ? 'Sent' : dayLabel(addDays(item.due, offsets[i]!))}</small>
            </li>
          )
        )}
      </ol>
      <p className="fine">They stop when the work is done.</p>
    </>
  );
}

function DiscussionBlock({
  chat,
  who,
  now,
  onSend,
}: {
  chat?: OpsChatMessage[];
  who: OpsRoleName;
  now: string;
  onSend: (text: string) => void;
}) {
  const [val, setVal] = useState('');
  return (
    <>
      <h3 className="sp">Discussion</h3>
      {chat && chat.length ? (
        chat.map((x, idx) => (
          <div key={idx} className={`say${x.p === who ? ' me' : ''}`}>
            <small>
              {x.p === who ? 'You' : x.p} · {x.d === now ? 'Today' : dayLabel(x.d)}
            </small>
            <p className="pre">{x.t}</p>
          </div>
        ))
      ) : (
        <p className="fine">Nothing written yet.</p>
      )}
      <form
        id="tkf"
        onSubmit={(e) => {
          e.preventDefault();
          const trimmed = val.trim();
          if (!trimmed) return;
          onSend(trimmed);
          setVal('');
        }}
      >
        <label htmlFor="c3">
          Write to everyone involved
          <textarea id="c3" rows={2} required value={val} onChange={(e) => setVal(e.target.value)} />
        </label>
        <button className="btn ghost" type="submit">
          Send
        </button>
      </form>
    </>
  );
}

export function OpsDialogHost({
  open,
  D,
  who,
  now,
  toastText,
  onClose,
  onOpen,
  onMutate,
  onToast,
  tell,
}: OpsDialogHostProps) {
  const dialogRef = React.useRef<HTMLDialogElement | null>(null);
  const bodyRef = React.useRef<HTMLDivElement | null>(null);

  // Per-modal ephemeral form state
  const [returnWhy, setReturnWhy] = useState('');
  const [delegateTo, setDelegateTo] = useState<OpsRoleName>('General Manager');
  const [diffText, setDiffText] = useState('');
  const [planView, setPlanView] = useState<'Diagram' | 'List'>('Diagram');
  const [planSel, setPlanSel] = useState<PlanSelection>(null);
  const [addFnTitle, setAddFnTitle] = useState('');
  const [addFnDept, setAddFnDept] = useState<OpsDept>('Operations');
  const [addFnOwner, setAddFnOwner] = useState<OpsRoleName>('General Manager');
  const [addFnDue, setAddFnDue] = useState(now);
  const [addFnWaits, setAddFnWaits] = useState<number[]>([]);
  const [runNote, setRunNote] = useState('');
  const [handoverTo, setHandoverTo] = useState<OpsRoleName>('General Manager');
  const [callOut, setCallOut] = useState('');
  const [callMoveDate, setCallMoveDate] = useState(now);
  const [callMoveTime, setCallMoveTime] = useState('10:00');
  const [meetMin, setMeetMin] = useState('');
  const [revScore, setRevScore] = useState('');
  const [revGood, setRevGood] = useState('');
  const [revNext, setRevNext] = useState('');
  const [msgText, setMsgText] = useState('');
  const [newMsgTo, setNewMsgTo] = useState<OpsRoleName[]>([]);
  const [newMsgGroup, setNewMsgGroup] = useState('');
  const [newMsgBody, setNewMsgBody] = useState('');
  const [docTitle, setDocTitle] = useState('');
  const [docUrl, setDocUrl] = useState('');
  const [docCat, setDocCat] = useState<OpsDocCat>('Commons');
  const [docDept, setDocDept] = useState<string>(TEAM[who][0]);
  const [docOnly, setDocOnly] = useState<OpsDoc['only']>('all');

  // New Task state
  const [ntTitle, setNtTitle] = useState('');
  const [ntDone, setNtDone] = useState('');
  const [ntOwner, setNtOwner] = useState<OpsRoleName>(who);
  const [ntPri, setNtPri] = useState<OpsPriority>('Normal');
  const [ntType, setNtType] = useState<OpsTaskType>('Task');
  const [ntDue, setNtDue] = useState(now);
  const [ntAppr, setNtAppr] = useState(false);
  const [ntKind, setNtKind] = useState(KIND[0]);
  const [ntWhy, setNtWhy] = useState('');
  const [ntSteps, setNtSteps] = useState('');
  const [ntStart, setNtStart] = useState('');
  const [ntCost, setNtCost] = useState('');
  const [ntPlan, setNtPlan] = useState('None');
  const [ntDoc, setNtDoc] = useState('None');
  const [ntHelp, setNtHelp] = useState<OpsRoleName[]>([]);
  const [ntEvDepts, setNtEvDepts] = useState<OpsDept[]>([]);

  // New Rule state
  const [nrTitle, setNrTitle] = useState('');
  const [nrType, setNrType] = useState<OpsAutoType>('Daily task');
  const [nrOwner, setNrOwner] = useState<OpsRoleName>(who);
  const [nrFreq, setNrFreq] = useState<OpsAutoFreq>('Every day');
  const [nrDow, setNrDow] = useState(0);
  const [nrDom, setNrDom] = useState(1);
  const [nrWithin, setNrWithin] = useState(1);
  const [nrItems, setNrItems] = useState('');

  // New Meeting state
  const [nmTitle, setNmTitle] = useState('');
  const [nmDate, setNmDate] = useState(now);
  const [nmTime, setNmTime] = useState('10:00');
  const [nmPlace, setNmPlace] = useState('');
  const [nmInv, setNmInv] = useState<OpsRoleName[]>([]);
  const [nmAgenda, setNmAgenda] = useState('');
  const [nmPrep, setNmPrep] = useState('');
  const [nmPrepBy, setNmPrepBy] = useState<OpsRoleName>(who);

  // New Call state
  const [ncWho, setNcWho] = useState('');
  const [ncKind, setNcKind] = useState<(typeof CK)[number]>('Member');
  const [ncTel, setNcTel] = useState('');
  const [ncCaller, setNcCaller] = useState<OpsRoleName>(who);
  const [ncDate, setNcDate] = useState(now);
  const [ncTime, setNcTime] = useState('10:00');
  const [ncWhy, setNcWhy] = useState('');
  const [ncTask, setNcTask] = useState('None');

  // New Plan state
  const [npTitle, setNpTitle] = useState('');
  const [npLead, setNpLead] = useState<OpsRoleName>(lev(who) < 2 ? who : 'General Manager');
  const [npGoal, setNpGoal] = useState('');
  const [npDraft, setNpDraft] = useState<PlanDraft>(() => createPlanDraft('Event', addDays(now, 14)));
  const [npAddFn, setNpAddFn] = useState<Record<string, string>>({});

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open) {
      if (!dlg.open) dlg.showModal();
      if (bodyRef.current) bodyRef.current.scrollTop = 0;
    } else if (dlg.open) {
      dlg.close();
    }
  }, [open]);

  // Reset form state whenever dialog target changes
  useEffect(() => {
    if (!open) return;
    setReturnWhy('');
    setDiffText('');
    setMsgText('');
    if (open.kind === 't') {
      const t = D.tasks[open.i];
      const eligible = WHO.filter((p) => canDelegate(D, who, p, now) && !t.rev.includes(p));
      if (eligible[0]) setDelegateTo(eligible[0]);
    }
    if (open.kind === 'pl') {
      setPlanSel(null);
      setPlanView('Diagram');
      setAddFnTitle('');
      setAddFnDue(now);
      setAddFnWaits([]);
    }
    if (open.kind === 'ru') {
      setRunNote(D.runs[open.i]?.note || '');
    }
    if (open.kind === 'au') {
      const r = D.auto[open.i];
      const eligible = WHO.filter((p) => !r.duty && p !== r.owner && (canDelegate(D, who, p, now) || p === who));
      if (eligible[0]) setHandoverTo(eligible[0]);
    }
    if (open.kind === 'ca') {
      const c = D.calls[open.i];
      setCallOut('');
      setCallMoveDate(c.date < now ? now : c.date);
      setCallMoveTime(c.time);
    }
    if (open.kind === 'm') {
      setMeetMin(D.meets[open.i]?.min || '');
    }
    if (open.kind === 'rv') {
      const r = D.reviews[open.i];
      setRevScore(r?.score || '');
      setRevGood(r?.good || '');
      setRevNext(r?.next || '');
    }
    if (open.kind === 'nt') {
      const o0 = open.owner && canDelegate(D, who, open.owner, now) ? open.owner : who;
      setNtTitle(open.title || '');
      setNtDone('');
      setNtOwner(o0);
      setNtPri('Normal');
      setNtType('Task');
      setNtDue(addDays(now, 2));
      setNtAppr(false);
      setNtKind(KIND[0]);
      setNtWhy('');
      setNtSteps('');
      setNtStart('');
      setNtCost('');
      setNtPlan('None');
      setNtDoc('None');
      setNtHelp([]);
      setNtEvDepts([]);
    }
    if (open.kind === 'nau') {
      setNrTitle('');
      setNrType('Daily task');
      setNrOwner(who);
      setNrFreq('Every day');
      setNrDow(0);
      setNrDom(1);
      setNrWithin(1);
      setNrItems('');
    }
    if (open.kind === 'nm') {
      setNmTitle('');
      setNmDate(addDays(now, 1));
      setNmTime('10:00');
      setNmPlace('');
      setNmInv([]);
      setNmAgenda('');
      setNmPrep('');
      setNmPrepBy(who);
    }
    if (open.kind === 'nc') {
      setNcWho('');
      setNcKind('Member');
      setNcTel('');
      setNcCaller(who);
      setNcDate(now);
      setNcTime('10:00');
      setNcWhy('');
      setNcTask(open.task || 'None');
    }
    if (open.kind === 'nd') {
      setDocTitle('');
      setDocUrl('');
      setDocCat('Commons');
      setDocDept(TEAM[who][0]);
      setDocOnly('all');
    }
    if (open.kind === 'nth') {
      setNewMsgTo([]);
      setNewMsgGroup('');
      setNewMsgBody('');
    }
    if (open.kind === 'np') {
      const src = open.taskIndex !== undefined ? D.tasks[open.taskIndex] : undefined;
      const k: OpsPlanKind = src?.type === 'Event' || src?.type === 'Campaign' ? src.type : 'Event';
      const d = createPlanDraft(k, src?.due || addDays(now, 14));
      setNpDraft(d);
      setNpTitle(src?.title || '');
      setNpGoal(src?.done || '');
      setNpLead(src && lev(src.owner) < 2 ? src.owner : lev(who) < 2 ? who : 'General Manager');
      setNpAddFn({});
    }
  }, [open?.kind, open && 'i' in open ? open.i : -1]);

  if (!open) {
    return (
      <dialog ref={dialogRef} id="dlg" aria-labelledby="dt">
        <div className="dh">
          <h2 id="dt" />
          <button className="btn ghost" type="button" onClick={onClose}>
            Close
          </button>
        </div>
        <div id="db" ref={bodyRef} />
      </dialog>
    );
  }

  const isWide = open.kind === 'pl';
  let title = '';
  let content: React.ReactNode = null;

  const advanceTask = (draft: OpsState, t: OpsTask): string => {
    do t.at--;
    while (t.at >= 0 && t.rev[t.at] === t.owner);
    if (t.at >= 0) {
      t.st = 'In review';
      tell(draft, t.rev[t.at], 'Review: ' + t.title, `${t.owner} sent it for your review.`);
      return `Notified ${t.rev[t.at]}`;
    }
    const appRole = approver(draft, t);
    if (t.appr && t.st !== 'Awaiting approval' && t.owner !== 'CEO' && t.rev[0] !== appRole) {
      t.st = 'Awaiting approval';
      tell(draft, appRole, 'Approve: ' + t.title, `${t.owner} needs your approval.`);
      return `Notified ${appRole}`;
    }
    t.st = 'Done';
    tell(draft, t.owner, 'Done: ' + t.title, 'It was accepted.');
    return 'Task done';
  };

  const tellReadySteps = (draft: OpsState, p: OpsPlan, was: boolean[]): OpsRoleName[] => {
    const to: OpsRoleName[] = [];
    p.steps.forEach((x, k) => {
      if (isStepReady(p, x) && !was[k]) {
        to.push(x.o);
        tell(draft, x.o, 'Your turn: ' + p.title, `${x.w}, due ${dayLabel(x.due)}.`);
      }
    });
    return [...new Set(to)].filter((o) => o !== who);
  };

  const sendItemChat = (kind: 't' | 'pl' | 'm' | 'ru', idx: number, text: string) => {
    onMutate((draft) => {
      let item: { chat?: OpsChatMessage[] };
      let itemTitle = '';
      let recipients: string[] = [];
      if (kind === 't') {
        const t = draft.tasks[idx];
        item = t;
        itemTitle = t.title;
        recipients = [t.owner, ...t.rev, turnOf(draft, t) || '', ...(t.help || [])];
      } else if (kind === 'pl') {
        const p = draft.plans[idx];
        item = p;
        itemTitle = p.title;
        recipients = [p.lead, ...p.steps.map((s) => s.o)];
      } else if (kind === 'm') {
        const m = draft.meets[idx];
        item = m;
        itemTitle = m.title;
        recipients = [m.host, ...Object.keys(m.inv)];
      } else {
        const r = draft.runs[idx];
        const ru = getRule(draft, r);
        item = r;
        itemTitle = ru.t;
        recipients = [ru.owner, ru.by];
      }
      (item.chat ??= []).push({ p: who, t: text, d: now });
      const unique = [...new Set(recipients)].filter(
        (p) => p && p !== who && WHO.includes(p as OpsRoleName)
      ) as OpsRoleName[];
      unique.forEach((p) => tell(draft, p, 'Comment: ' + itemTitle, `${who}: ${text}`));
      onToast(
        unique.length
          ? `Sent. Notified ${unique.length > 2 ? `${unique.length} people` : unique.join(' and ')}`
          : 'Added'
      );
    });
  };

  if (open.kind === 't' && D.tasks[open.i]) {
    const t = D.tasks[open.i];
    const tTurn = turnOf(D, t);
    const isMe = tTurn === who;
    const isOwn = t.owner === who && (t.st === 'To do' || t.st === 'In progress');
    const appRole = approver(D, t);
    const path = [
      'To do',
      'In progress',
      ...(t.rev.length ? ['In review'] : []),
      ...(t.appr && t.rev[0] !== appRole && t.owner !== 'CEO' ? ['Awaiting approval'] : []),
      'Done',
    ];
    const plIdx = D.plans.findIndex((p) => p.title === t.plan);
    const eligibleDelegate = WHO.filter((p) => canDelegate(D, who, p, now) && !t.rev.includes(p));
    const relatedCalls = D.calls.filter(
      (c) =>
        (isBoss(who) || c.o === who || c.by === who || TEAM[c.o][1] === who) &&
        (c.task === t.title || c.follow.includes(t.title))
    );

    title = t.title;
    content = (
      <>
        <div className="path">
          {path.map((p) => (
            <span key={p} className={p === t.st ? 'on' : ''} aria-current={p === t.st ? 'step' : undefined}>
              {p}
            </span>
          ))}
        </div>

        <dl className="kv2 four">
          <dt>Owner</dt>
          <dd>{t.owner}</dd>
          <dt>Assigned by</dt>
          <dd>{byOf(t) === t.owner ? 'Self' : byOf(t)}</dd>
          <dt>Priority</dt>
          <dd>{t.pri}</dd>
          <dt>Deadline</dt>
          <dd>
            {dayLabel(t.due)}
            {t.st === 'Done'
              ? ''
              : isLateTask(t, now)
                ? ' · overdue'
                : t.due === now
                  ? ' · today'
                  : ` · ${gap(now, t.due)} day${gap(now, t.due) === 1 ? '' : 's'} left`}
          </dd>
        </dl>

        {isOwn && (
          <>
            <div className="acts2">
              {t.st === 'To do' ? (
                <button
                  className="btn"
                  type="button"
                  onClick={() =>
                    onMutate((draft) => {
                      const task = draft.tasks[open.i];
                      task.st = 'In progress';
                      task.log.push(`${who} started`);
                    }, 'Started')
                  }
                >
                  Start
                </button>
              ) : (
                <button
                  className="btn"
                  type="button"
                  onClick={() => {
                    const left = stepsLeft(t);
                    if (left > 0) {
                      onToast(`${left} step${left === 1 ? ' is' : 's are'} still open. Finish ${left === 1 ? 'it' : 'them'} first.`);
                      return;
                    }
                    onMutate((draft) => {
                      const task = draft.tasks[open.i];
                      task.log.push(
                        who +
                          (task.rev.length
                            ? ' sent it for review'
                            : task.appr
                              ? ' sent it for approval'
                              : ' completed it')
                      );
                      task.at = task.rev.length;
                      task.st = 'In review';
                      const msg = advanceTask(draft, task);
                      onToast(msg);
                    });
                  }}
                >
                  {t.rev.length ? 'Send for review' : t.appr ? 'Send for approval' : 'Mark done'}
                </button>
              )}
            </div>
            {eligibleDelegate.length > 0 && (
              <>
                <div className="inline">
                  <label htmlFor="to">
                    Delegate to
                    <select
                      id="to"
                      value={eligibleDelegate.includes(delegateTo) ? delegateTo : eligibleDelegate[0]}
                      onChange={(e) => setDelegateTo(e.target.value as OpsRoleName)}
                    >
                      {eligibleDelegate.map((p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    className="btn ghost"
                    type="button"
                    onClick={() => {
                      const target = eligibleDelegate.includes(delegateTo) ? delegateTo : eligibleDelegate[0];
                      onMutate((draft) => {
                        const task = draft.tasks[open.i];
                        task.rev.push(who);
                        task.owner = target;
                        task.st = 'To do';
                        task.log.push(`${who} delegated it to ${target}`);
                        tell(draft, target, 'New task: ' + task.title, `${who} delegated it to you, due ${dayLabel(task.due)}.`);
                      }, `Delegated. Notified ${target}`);
                    }}
                  >
                    Delegate
                  </button>
                </div>
                <p className="fine">You then review the work before it goes back to whoever gave it to you.</p>
              </>
            )}
          </>
        )}

        {!isOwn && isMe && (
          <>
            <div className="acts2">
              <button
                className="btn"
                type="button"
                onClick={() =>
                  onMutate((draft) => {
                    const task = draft.tasks[open.i];
                    if (task.st === 'In review') {
                      task.log.push(`${who} accepted it`);
                      onToast(advanceTask(draft, task));
                    } else {
                      task.log.push(`${who} approved it`);
                      task.st = 'Done';
                      task.at = -1;
                      tell(draft, task.owner, 'Approved: ' + task.title, `${who} approved it.`);
                      onToast('Approved. Notified ' + task.owner);
                    }
                  })
                }
              >
                {t.st === 'In review' ? 'Accept' : 'Approve'}
              </button>
            </div>
            <div className="inline">
              <label htmlFor="why">
                What needs to change
                <input id="why" value={returnWhy} onChange={(e) => setReturnWhy(e.target.value)} />
              </label>
              <button
                className="btn ghost"
                type="button"
                onClick={() => {
                  const why = returnWhy.trim();
                  if (!why) {
                    onToast('Say what needs to change first.');
                    return;
                  }
                  onMutate((draft) => {
                    const task = draft.tasks[open.i];
                    task.log.push(`${who} returned it: ${why}`);
                    task.st = 'In progress';
                    task.at = -1;
                    tell(draft, task.owner, 'Returned: ' + task.title, why);
                  }, 'Returned. Notified ' + t.owner);
                  setReturnWhy('');
                }}
              >
                Return
              </button>
            </div>
          </>
        )}

        {!isOwn && !isMe && t.st !== 'Done' && (
          <p className="open">
            Waiting for <b>{tTurn}</b>.{' '}
            {t.owner === who || t.rev.includes(who) || isBoss(who)
              ? 'You will be notified when it moves to you.'
              : ''}
          </p>
        )}

        <h3 className="sp">Brief</h3>
        <dl className="kv2">
          {t.why && (
            <>
              <dt>Why</dt>
              <dd>{t.why}</dd>
            </>
          )}
          <dt>Done means</dt>
          <dd>{t.done || 'Not described'}</dd>
          <dt>Type</dt>
          <dd>{kindOf(t)}</dd>
          <dt>Department</dt>
          <dd>{TEAM[t.owner][0]}</dd>
          {t.help?.length ? (
            <>
              <dt>Helping</dt>
              <dd>{t.help.join(', ')}</dd>
            </>
          ) : null}
          {t.given && (
            <>
              <dt>Assigned on</dt>
              <dd>{dayLabel(t.given)}</dd>
            </>
          )}
          {t.start && (
            <>
              <dt>Start</dt>
              <dd>{dayLabel(t.start)}</dd>
            </>
          )}
          {t.plan && (
            <>
              <dt>Part of</dt>
              <dd>
                {plIdx >= 0 ? (
                  <button className="row" type="button" onClick={() => onOpen({ kind: 'pl', i: plIdx })}>
                    {t.plan}
                  </button>
                ) : (
                  t.plan
                )}
              </dd>
            </>
          )}
          {t.cost && (
            <>
              <dt>Budget</dt>
              <dd>EGP {(+t.cost).toLocaleString('en-US')}</dd>
            </>
          )}
          <dt>Reviewed by</dt>
          <dd>{[...t.rev].reverse().join(', then ') || 'No review, the owner created it'}</dd>
          <dt>Approval</dt>
          <dd>
            {!t.appr
              ? 'Not needed'
              : t.rev[0] === appRole
                ? 'With the review'
                : `${appRole}${t.kind ? ' · ' + t.kind : ''}`}
          </dd>
        </dl>

        {t.steps?.length ? (
          <>
            <h3 className="sp">Steps</h3>
            <p className="fine">{stepsProg(t)} done</p>
            <div className="prog">
              <i style={{ width: `${100 - (stepsLeft(t) / t.steps.length) * 100}%` }} />
            </div>
            {t.steps.map(([w, p, ok, due], k) => {
              const editable = (t.st === 'To do' || t.st === 'In progress') && (p === who || t.owner === who);
              return (
                <label className="chk" key={k}>
                  <input
                    type="checkbox"
                    checked={ok}
                    disabled={!editable}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      onMutate((draft) => {
                        const task = draft.tasks[open.i];
                        const stp = task.steps![k];
                        stp[2] = checked;
                        task.log.push(`${who} ${checked ? 'finished' : 'reopened'} a step: ${stp[0]}`);
                        if (checked && who !== task.owner) {
                          tell(draft, task.owner, 'Step finished: ' + task.title, `${who}: ${stp[0]}`);
                        }
                        if (task.st === 'To do') task.st = 'In progress';
                      });
                    }}
                  />
                  <span>
                    {w}
                    <small>
                      {p}
                      {due ? ` · ${dayLabel(due)}` : ''}
                      {!ok && due && due < now ? ' · overdue' : ''}
                    </small>
                  </span>
                </label>
              );
            })}
          </>
        ) : null}

        {t.docs?.length ? (
          <>
            <h3 className="sp">Documents</h3>
            <ul className="acts">
              {t.docs.map((name) => {
                const found = D.docs.find((y) => y.t === name);
                return (
                  <li key={name}>
                    {found && seesDoc(who, found) ? (
                      <a href={found.u} target="_blank" rel="noopener noreferrer">
                        {name}
                      </a>
                    ) : found ? (
                      'A document you cannot open'
                    ) : (
                      name
                    )}
                  </li>
                );
              })}
            </ul>
          </>
        ) : null}

        {t.st !== 'Done' && t.due && <EscalationLadder D={D} item={fromTask(D, t)} now={now} />}

        {(relatedCalls.length > 0 || t.st !== 'Done') && (
          <>
            <h3 className="sp">Calls</h3>
            {relatedCalls.map((c) => {
              const ci = D.calls.indexOf(c);
              return (
                <div className="own" key={ci}>
                  <b>
                    {dayLabel(c.date)}, {c.time}
                  </b>
                  <div>
                    <button className="row" type="button" onClick={() => onOpen({ kind: 'ca', i: ci })}>
                      {c.who}
                    </button>
                    <br />
                    {c.o} · {c.st !== 'Done' && c.date < now && c.st === 'Scheduled' ? 'Overdue' : c.st}
                  </div>
                </div>
              );
            })}
            {t.st !== 'Done' && (
              <div className="acts2">
                <button className="btn ghost" type="button" onClick={() => onOpen({ kind: 'nc', task: t.title })}>
                  Schedule a call
                </button>
              </div>
            )}
          </>
        )}

        <DiscussionBlock chat={t.chat} who={who} now={now} onSend={(text) => sendItemChat('t', open.i, text)} />

        <h3 className="sp">History</h3>
        <ul className="acts">
          {t.log.map((x, idx) => (
            <li key={idx}>{x}</li>
          ))}
        </ul>
      </>
    );
  } else if (open.kind === 'nt') {
    const canPickEv = Boolean((ntType === 'Event' || ntType === 'Campaign') && lev(who) < 2);
    title = open.from !== undefined ? 'Follow-up task' : 'New task';
    content = (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!ntTitle.trim() || !ntDue) return;
          const self = ntOwner === who;
          let createdIdx = -1;
          onMutate((draft) => {
            const newTask: OpsTask = {
              title: ntTitle.trim(),
              done: ntDone.trim(),
              owner: ntOwner,
              rev: self ? [] : [who],
              pri: ntPri,
              due: ntDue,
              appr: ntAppr,
              st: 'To do',
              at: -1,
              type: ntType,
              kind: ntKind,
              why: ntWhy.trim() || undefined,
              given: now,
              start: ntStart || undefined,
              cost: ntCost || undefined,
              plan: ntPlan === 'None' ? undefined : ntPlan,
              docs: ntDoc === 'None' ? undefined : [ntDoc],
              steps: ntSteps
                .split('\n')
                .map((x) => x.trim())
                .filter(Boolean)
                .map((x) => [x, ntOwner, false, ''] as [string, OpsRoleName, boolean, string]),
              help: ntHelp.filter((p) => p !== ntOwner),
              log: [
                self
                  ? `${who} created it`
                  : `${who} delegated it to ${ntOwner}${draft.del[who]?.[ntOwner] ? '' : ', as Manager on Duty'}`,
              ],
            };
            draft.tasks.push(newTask);
            createdIdx = draft.tasks.length - 1;
            newTask.help?.forEach((p) =>
              tell(draft, p, 'You are helping: ' + newTask.title, `${ntOwner} owns it, due ${dayLabel(ntDue)}.`)
            );
            if (!self) {
              tell(draft, ntOwner, 'New task: ' + newTask.title, `${who} delegated it to you, due ${dayLabel(ntDue)}.`);
            }
            if (open.from !== undefined && draft.meets[open.from]) {
              const m = draft.meets[open.from];
              m.min += `${m.min ? '\n' : ''}Task: ${newTask.title}, ${ntOwner}, due ${dayLabel(ntDue)}`;
            }
            if (open.call !== undefined && draft.calls[open.call]) {
              draft.calls[open.call].follow.push(newTask.title);
              newTask.log.push('From the call with ' + draft.calls[open.call].who);
            }
          }, self ? 'Task created' : 'Task created. Notified ' + ntOwner);
          if (open.from !== undefined) onOpen({ kind: 'm', i: open.from });
          else if (open.call !== undefined) onOpen({ kind: 'ca', i: open.call });
          else if (canPickEv && ntEvDepts.length > 0 && createdIdx >= 0) onOpen({ kind: 'np', taskIndex: createdIdx });
          else onClose();
        }}
      >
        <label htmlFor="n1">
          Task
          <input id="n1" required maxLength={160} value={ntTitle} onChange={(e) => setNtTitle(e.target.value)} />
        </label>
        <label htmlFor="n2">
          What does done look like?
          <textarea id="n2" rows={2} value={ntDone} onChange={(e) => setNtDone(e.target.value)} />
        </label>
        <p className="fine">Assigned by: {who}</p>
        <div className="two2">
          <label htmlFor="n3">
            Owner
            <select id="n3" value={ntOwner} onChange={(e) => setNtOwner(e.target.value as OpsRoleName)}>
              {[who, ...WHO.filter((p) => canDelegate(D, who, p, now))].map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </label>
          <label htmlFor="n4">
            Priority
            <select id="n4" value={ntPri} onChange={(e) => setNtPri(e.target.value as OpsPriority)}>
              {PRI.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </label>
          <label htmlFor="n8">
            Type
            <select id="n8" value={ntType} onChange={(e) => setNtType(e.target.value as OpsTaskType)}>
              {KT.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </label>
          <label htmlFor="n5">
            Deadline
            <input id="n5" type="date" required value={ntDue} onChange={(e) => setNtDue(e.target.value)} />
          </label>
          <label className="chk" htmlFor="n6">
            <input id="n6" type="checkbox" checked={ntAppr} onChange={(e) => setNtAppr(e.target.checked)} />
            Needs approval
          </label>
        </div>

        {canPickEv && (
          <fieldset>
            <legend>Departments that work on this {ntType.toLowerCase()}</legend>
            <div className="dpt">
              {DEPTS.map((d) => (
                <label className="chk" key={d}>
                  <input
                    type="checkbox"
                    checked={ntEvDepts.includes(d)}
                    onChange={(e) =>
                      setNtEvDepts((prev) => (e.target.checked ? [...prev, d] : prev.filter((x) => x !== d)))
                    }
                  />
                  <span>{d}</span>
                </label>
              ))}
            </div>
            <p className="fine">
              Choose departments and the shared plan opens next, with the functions of each one. Choose none to keep it as a single task.
            </p>
          </fieldset>
        )}

        <label htmlFor="n7">
          Kind of decision, if it needs approval
          <select id="n7" value={ntKind} onChange={(e) => setNtKind(e.target.value)}>
            {KIND.map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </select>
        </label>

        <details className="more2">
          <summary>More details</summary>
          <label htmlFor="n9">
            Why it matters
            <textarea id="n9" rows={2} value={ntWhy} onChange={(e) => setNtWhy(e.target.value)} />
          </label>
          <label htmlFor="n10">
            Steps, one on each line
            <textarea id="n10" rows={3} value={ntSteps} onChange={(e) => setNtSteps(e.target.value)} />
          </label>
          <div className="two2">
            <label htmlFor="n11">
              Start
              <input id="n11" type="date" value={ntStart} onChange={(e) => setNtStart(e.target.value)} />
            </label>
            <label htmlFor="n12">
              Budget in EGP
              <input id="n12" type="number" min={0} value={ntCost} onChange={(e) => setNtCost(e.target.value)} />
            </label>
            <label htmlFor="n13">
              Part of a shared plan
              <select id="n13" value={ntPlan} onChange={(e) => setNtPlan(e.target.value)}>
                <option value="None">None</option>
                {D.plans.map((p) => (
                  <option key={p.title} value={p.title}>
                    {p.title}
                  </option>
                ))}
              </select>
            </label>
            <label htmlFor="n14">
              Document
              <select id="n14" value={ntDoc} onChange={(e) => setNtDoc(e.target.value)}>
                <option value="None">None</option>
                {D.docs.filter((d) => seesDoc(who, d)).map((d) => (
                  <option key={d.t} value={d.t}>
                    {d.t}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <fieldset>
            <legend>Helping</legend>
            {WHO.filter((p) => canDelegate(D, who, p, now)).length ? (
              WHO.filter((p) => canDelegate(D, who, p, now)).map((p) => (
                <label className="chk" key={p}>
                  <input
                    type="checkbox"
                    checked={ntHelp.includes(p)}
                    onChange={(e) =>
                      setNtHelp((prev) => (e.target.checked ? [...prev, p] : prev.filter((x) => x !== p)))
                    }
                  />
                  <span>{p}</span>
                </label>
              ))
            ) : (
              <p className="fine">You cannot assign other people.</p>
            )}
          </fieldset>
        </details>

        <p className="fine">
          If someone else is the owner, you review the work.{' '}
          {isMod(D, who, now)
            ? 'You are Manager on Duty, so you can give tasks to every department until the shift ends.'
            : 'The matrix in Team decides who can own it and who approves it.'}
        </p>
        <div className="acts2">
          <button className="btn" type="submit">
            Create task
          </button>
        </div>
      </form>
    );
  } else if (open.kind === 'ru' && D.runs[open.i]) {
    const x = D.runs[open.i];
    const r = getRule(D, x);
    const me = r.owner === who && openRun(x);
    const openCount = r.items.filter((_, k) => !x.done[k]).length;
    const ownerRole = (WHO.includes(r.owner as OpsRoleName) ? r.owner : 'Operations Manager') as OpsRoleName;
    const mgr = TEAM[ownerRole]?.[1] || 'CEO';

    title = r.t;
    content = (
      <>
        <dl className="kv2">
          <dt>Type</dt>
          <dd>{r.type}</dd>
          <dt>Owner</dt>
          <dd>{r.owner}</dd>
          <dt>Due</dt>
          <dd>{(r.at ? `${x.due === now ? 'Today' : dayLabel(x.due)}, by ${r.at}` : x.due === now ? 'Today' : dayLabel(x.due))}</dd>
          <dt>Repeats</dt>
          <dd>{everyLabel(r)}</dd>
          <dt>Status</dt>
          <dd>{runStateLabel(x, now)}</dd>
        </dl>

        {r.items.map((itemText, k) => (
          <React.Fragment key={k}>
            {r.heads?.[String(k)] && <h3 className="sp">{r.heads[String(k)]}</h3>}
            <label className="chk">
              <input
                type="checkbox"
                checked={Boolean(x.done[k])}
                disabled={!me}
                onChange={(e) => {
                  const checked = e.target.checked;
                  onMutate((draft) => {
                    draft.runs[open.i].done[k] = checked;
                    draft.runs[open.i].note = runNote;
                  });
                }}
              />
              <span>{itemText}</span>
            </label>
          </React.Fragment>
        ))}

        {me ? (
          <>
            <label htmlFor="rn" className="sp">
              {x.sh !== undefined && x.sh < 2 ? 'Handover to the next shift, needed' : 'Note, needed'} if a point stays open
              <textarea id="rn" rows={2} value={runNote} onChange={(e) => setRunNote(e.target.value)} />
            </label>
            <div className="acts2">
              <button
                className="btn"
                type="button"
                onClick={() => {
                  const note = runNote.trim();
                  if (openCount > 0 && !note) {
                    onToast('Tick every point, or write why one stays open.');
                    return;
                  }
                  onMutate((draft) => {
                    const run = draft.runs[open.i];
                    const ruleObj = getRule(draft, run);
                    run.note = note;
                    run.st = 'Done';
                    if (run.sh !== undefined) {
                      run.o = who;
                      if (run.sh < 2) {
                        const nextMod = onDuty(draft, run.d, run.sh + 1);
                        tell(
                          draft,
                          nextMod,
                          (run.sh ? 'Night shift: ' : 'You are on duty: ') + dayLabel(run.d),
                          `${who} finished the ${SH[run.sh]}. The ${SH[run.sh + 1]} is yours.${note ? ' Handover: ' + note : ''}`
                        );
                      }
                    }
                    if (openCount > 0) {
                      tell(draft, mgr, `Open point: ${ruleObj.t}`, note);
                    }
                  }, openCount > 0 ? `Finished. Notified ${mgr} about the open point` : 'Finished');
                }}
              >
                Finish
              </button>
            </div>
          </>
        ) : (
          x.note && <p className="open sp">{x.note}</p>
        )}

        {x.st !== 'Open' && openCount > 0 && (r.owner === who || isBoss(who)) && (
          <div className="acts2 sp">
            <button
              className="btn"
              type="button"
              onClick={() => {
                const firstOpen = x.done.indexOf(false);
                onOpen({ kind: 'nt', title: `${r.items[firstOpen]} [${r.t}, ${dayLabel(x.d)}]` });
              }}
            >
              Make a task for the open point
            </button>
          </div>
        )}

        {openRun(x) &&
          (r.freq === 'Every day' ? (
            <p className="fine sp">
              If it is not finished today it is recorded as missed, and {[...new Set([r.by, mgr])].join(' and ')}{' '}
              {r.by === mgr ? 'is' : 'are'} notified.
            </p>
          ) : (
            <EscalationLadder D={D} item={fromRun(D, x)} now={now} />
          ))}

        <DiscussionBlock chat={x.chat} who={who} now={now} onSend={(text) => sendItemChat('ru', open.i, text)} />
      </>
    );
  } else if (open.kind === 'au' && D.auto[open.i]) {
    const r = D.auto[open.i];
    const h = D.runs.filter((x) => x.r === open.i && !openRun(x));
    const dCount = h.filter((x) => x.st === 'Done').length;
    const to = WHO.filter((p) => !r.duty && p !== r.owner && (canDelegate(D, who, p, now) || p === who));

    title = r.t;
    content = (
      <>
        <dl className="kv2">
          <dt>Type</dt>
          <dd>{r.type}</dd>
          <dt>Owner</dt>
          <dd>{r.owner}</dd>
          <dt>Set by</dt>
          <dd>{r.by}</dd>
          <dt>Repeats</dt>
          <dd>{everyLabel(r)}</dd>
          <dt>Time to do it</dt>
          <dd>{+r.within ? `${r.within} day${r.within > 1 ? 's' : ''} after it appears` : 'The same day'}</dd>
          <dt>Next</dt>
          <dd>{r.on ? dayLabel(nextOn(r, now) || undefined) : 'Paused'}</dd>
          <dt>Record</dt>
          <dd>{h.length ? `${dCount} of ${h.length} finished` : 'No finished rounds yet'}</dd>
          <dt>Basis</dt>
          <dd>{r.basis}</dd>
        </dl>
        <h3 className="sp">Points</h3>
        <ul className="acts">
          {r.items.map((item, idx) => (
            <li key={idx}>{item}</li>
          ))}
        </ul>
        {(isBoss(who) || r.by === who) && (
          <>
            <div className="acts2 sp">
              <button
                className="btn ghost"
                type="button"
                onClick={() =>
                  onMutate((draft) => {
                    draft.auto[open.i].on = !draft.auto[open.i].on;
                    onToast(draft.auto[open.i].on ? 'Schedule resumed' : 'Schedule paused');
                  })
                }
              >
                {r.on ? 'Pause' : 'Resume'}
              </button>
            </div>
            {to.length > 0 && (
              <div className="inline">
                <label htmlFor="gt2">
                  Hand over to
                  <select
                    id="gt2"
                    value={to.includes(handoverTo) ? handoverTo : to[0]}
                    onChange={(e) => setHandoverTo(e.target.value as OpsRoleName)}
                  >
                    {to.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  className="btn ghost"
                  type="button"
                  onClick={() => {
                    const target = to.includes(handoverTo) ? handoverTo : to[0];
                    onMutate((draft) => {
                      const rule = draft.auto[open.i];
                      const was = rule.owner;
                      rule.owner = target;
                      if (target !== who) {
                        tell(draft, target, 'Yours from today: ' + rule.t, `${who} handed it over from ${was}. ${everyLabel(rule)}.`);
                      }
                    }, target === who ? 'It is yours now' : 'Handed over. Notified ' + target);
                  }}
                >
                  Hand over
                </button>
              </div>
            )}
          </>
        )}
      </>
    );
  } else if (open.kind === 'nau') {
    title = 'New schedule';
    content = (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const items = nrItems.split('\n').map((x) => x.trim()).filter(Boolean);
          if (!nrTitle.trim() || !items.length) return;
          onMutate((draft) => {
            const rule = {
              t: nrTitle.trim(),
              type: nrType,
              owner: nrOwner,
              freq: nrFreq,
              when: nrFreq === 'Every week' ? nrDow : nrFreq === 'Every month' ? nrDom || 1 : 0,
              at: '',
              within: nrFreq === 'Every day' ? 0 : nrWithin || 0,
              items,
              basis: 'Added by ' + who,
              by: who,
              on: true,
            };
            draft.auto.push(rule);
            const first = nextOn(rule, now);
            if (rule.owner !== who) {
              tell(draft, rule.owner as OpsRoleName, 'New schedule: ' + rule.t, `${who} set it up. ${everyLabel(rule)}, starting ${dayLabel(first || undefined)}.`);
            }
            onToast(`Schedule created. First one on ${dayLabel(first || undefined)}`);
          });
          onClose();
        }}
      >
        <label htmlFor="u1">
          Task
          <input id="u1" required maxLength={100} value={nrTitle} onChange={(e) => setNrTitle(e.target.value)} />
        </label>
        <div className="two2">
          <label htmlFor="u2">
            Type
            <select id="u2" value={nrType} onChange={(e) => setNrType(e.target.value as OpsAutoType)}>
              {TYP.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </label>
          <label htmlFor="u3">
            Owner
            <select id="u3" value={nrOwner} onChange={(e) => setNrOwner(e.target.value as OpsRoleName)}>
              {[who, ...WHO.filter((p) => canDelegate(D, who, p, now))].map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </label>
          <label htmlFor="u4">
            Repeats
            <select id="u4" value={nrFreq} onChange={(e) => setNrFreq(e.target.value as OpsAutoFreq)}>
              {FREQ.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
          </label>
          {nrFreq === 'Every week' && (
            <label htmlFor="u5">
              Day of the week
              <select id="u5" value={nrDow} onChange={(e) => setNrDow(+e.target.value)}>
                {DOW.map((d, i) => (
                  <option key={d} value={i}>
                    {d}
                  </option>
                ))}
              </select>
            </label>
          )}
          {nrFreq === 'Every month' && (
            <label htmlFor="u6">
              Day of the month
              <input id="u6" type="number" min={1} max={31} value={nrDom} onChange={(e) => setNrDom(+e.target.value)} />
            </label>
          )}
          {nrFreq !== 'Every day' && (
            <label htmlFor="u7">
              Days allowed to do it
              <input id="u7" type="number" min={0} max={14} value={nrWithin} onChange={(e) => setNrWithin(+e.target.value)} />
            </label>
          )}
        </div>
        <label htmlFor="u8">
          Points to check, one on each line
          <textarea id="u8" rows={4} required value={nrItems} onChange={(e) => setNrItems(e.target.value)} />
        </label>
        <div className="acts2">
          <button className="btn" type="submit">
            Create schedule
          </button>
        </div>
      </form>
    );
  } else if (open.kind === 'pl' && D.plans[open.i]) {
    const p = D.plans[open.i];
    const doneCount = p.steps.filter((x) => x.done).length;
    const isLead = p.lead === who || isBoss(who);
    const early = p.steps.filter((s) => !s.done && s.wait.some((w) => p.steps[w]?.due > s.due));
    const lanes = DEPTS.filter((d) => p.steps.some((s) => deptOfStep(s) === d));

    const renderStepActs = (k: number) => {
      const x = p.steps[k];
      if (!isStepReady(p, x) || x.o !== who) return null;
      return (
        <>
          <div className="acts2">
            <button
              className="btn"
              type="button"
              onClick={() =>
                onMutate((draft) => {
                  const plan = draft.plans[open.i];
                  const was = plan.steps.map((y) => isStepReady(plan, y));
                  plan.steps[k].done = true;
                  plan.log.push(`${who} finished: ${plan.steps[k].w}`);
                  const to = tellReadySteps(draft, plan, was);
                  onToast(to.length ? 'Notified ' + to.join(' and ') : plan.steps.every((y) => y.done) ? 'Plan finished' : 'Done');
                })
              }
            >
              {x.o === 'CEO' ? 'Approve' : x.diff !== undefined && !/^Approve/.test(x.w) ? 'Accept' : 'Mark done'}
            </button>
          </div>
          {x.diff !== undefined && (
            <div className="inline">
              <label htmlFor="df">
                What does not match
                <input id="df" value={diffText} onChange={(e) => setDiffText(e.target.value)} />
              </label>
              <button
                className="btn ghost"
                type="button"
                onClick={() => {
                  const n = diffText.trim();
                  if (!n) {
                    onToast('Say what does not match first.');
                    return;
                  }
                  onMutate((draft) => {
                    const plan = draft.plans[open.i];
                    const diffIdx = plan.steps[k].diff!;
                    plan.steps.forEach((y, idx) => {
                      if (idx >= diffIdx) y.done = false;
                    });
                    plan.log.push(`${who} raised a difference: ${n}`);
                    const o = plan.steps[diffIdx].o;
                    tell(draft, o, 'Difference: ' + plan.title, n);
                    onToast('Notified ' + o);
                  });
                  setDiffText('');
                }}
              >
                Raise a difference
              </button>
            </div>
          )}
        </>
      );
    };

    const renderMapInfo = () => {
      if (planSel?.k !== undefined && p.steps[planSel.k]) {
        const k = planSel.k;
        const s = p.steps[k];
        const nx = p.steps.map((_, j) => j).filter((j) => p.steps[j].wait.includes(k));
        return (
          <div id="pmi" aria-live="polite">
            <h3>{s.w}</h3>
            <dl className="kv2">
              <dt>Department</dt>
              <dd>{deptOfStep(s)}</dd>
              <dt>Owner</dt>
              <dd>{s.o}</dd>
              <dt>Deadline</dt>
              <dd>{dayLabel(s.due)}</dd>
              <dt>Status</dt>
              <dd>{stepWord(p, s, who, now)}</dd>
            </dl>
            {renderStepActs(k)}
            <div className="two2">
              <div>
                <h4>Waits for</h4>
                {s.wait.length ? (
                  <ul className="acts">
                    {s.wait.map((w) => (
                      <li key={w}>
                        <b>{deptOfStep(p.steps[w])}</b>: {p.steps[w].w}
                        {p.steps[w].done ? ' ✓' : ''}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="fine">Nothing. It can start now.</p>
                )}
              </div>
              <div>
                <h4>Hands over to</h4>
                {nx.length ? (
                  <ul className="acts">
                    {nx.map((j) => (
                      <li key={j}>
                        <b>{deptOfStep(p.steps[j])}</b>: {p.steps[j].w}
                        {p.steps[j].done ? ' ✓' : ''}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="fine">The end result.</p>
                )}
              </div>
            </div>
            {isLead && !s.done && (
              <details className="more2" id="edt" open={Boolean(planSel.ed)}>
                <summary>Change the owner, deadline or links</summary>
                <div className="two2">
                  <label htmlFor="eo">
                    Owner
                    <select
                      id="eo"
                      value={s.o}
                      onChange={(e) => {
                        const nextO = e.target.value as OpsRoleName;
                        onMutate((draft) => {
                          const plan = draft.plans[open.i];
                          const step = plan.steps[k];
                          const was = plan.steps.map((y) => isStepReady(plan, y));
                          if (nextO !== step.o) {
                            tell(draft, nextO, 'Yours in the plan: ' + plan.title, `${step.w}, due ${dayLabel(step.due)}.`);
                            step.o = nextO;
                            plan.log.push(`${who} gave “${step.w}” to ${nextO}`);
                            tellReadySteps(draft, plan, was);
                          }
                        }, 'Owner changed. Notified ' + nextO);
                      }}
                    >
                      {WHO.map((role) => (
                        <option key={role} value={role}>
                          {role}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label htmlFor="ed">
                    Deadline
                    <input
                      id="ed"
                      type="date"
                      value={s.due}
                      onChange={(e) => {
                        const nextDue = e.target.value;
                        if (!nextDue) return;
                        onMutate((draft) => {
                          const plan = draft.plans[open.i];
                          const step = plan.steps[k];
                          step.due = nextDue;
                          plan.log.push(`${who} moved “${step.w}” to ${dayLabel(nextDue)}`);
                        }, 'Deadline changed');
                      }}
                    />
                  </label>
                </div>
                <fieldset className="lk">
                  <legend>Waits for, choose as many as you need</legend>
                  {p.steps
                    .map((x, j) => ({ x, j }))
                    .filter(({ j }) => j !== k)
                    .map(({ x, j }) => {
                      const blocked = isTiedPlan(p, k, j);
                      return (
                        <label className="chk" key={j}>
                          <input
                            type="checkbox"
                            checked={s.wait.includes(j)}
                            disabled={blocked}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              onMutate((draft) => {
                                const plan = draft.plans[open.i];
                                const step = plan.steps[k];
                                const was = plan.steps.map((y) => isStepReady(plan, y));
                                step.wait = checked ? [...step.wait, j] : step.wait.filter((w) => w !== j);
                                plan.log.push(
                                  `${who} ${checked ? 'linked' : 'unlinked'} “${step.w}” ${checked ? 'to' : 'from'} “${plan.steps[j].w}”`
                                );
                                tellReadySteps(draft, plan, was);
                              }, checked ? 'Link added' : 'Link removed');
                            }}
                          />
                          <span>
                            {x.w}
                            <small>
                              {deptOfStep(x)}
                              {blocked ? ' · already waits for this one' : ''}
                            </small>
                          </span>
                        </label>
                      );
                    })}
                </fieldset>
              </details>
            )}
          </div>
        );
      }

      if (planSel?.d) {
        const d = planSel.d;
        const own = p.steps.map((_, j) => j).filter((j) => deptOfStep(p.steps[j]) === d);
        const inn: Record<string, Set<number>> = {};
        const out: Record<string, Set<number>> = {};
        p.steps.forEach((s, j) =>
          s.wait.forEach((w) => {
            const a = deptOfStep(p.steps[w]);
            const b = deptOfStep(s);
            if (b === d && a !== d) (inn[a] ??= new Set()).add(w);
            if (a === d && b !== d) (out[b] ??= new Set()).add(j);
          })
        );
        const renderLinkList = (o: Record<string, Set<number>>, none: string) =>
          Object.keys(o).length ? (
            <ul className="acts">
              {Object.entries(o).map(([dept, idxs]) => (
                <li key={dept}>
                  <b>{dept}</b>: {[...idxs].map((j) => p.steps[j].w).join('; ')}
                </li>
              ))}
            </ul>
          ) : (
            <p className="fine">{none}</p>
          );
        return (
          <div id="pmi" aria-live="polite">
            <h3>{d}</h3>
            <h4>Its functions</h4>
            <ul className="acts">
              {own.map((j) => (
                <li key={j}>
                  {p.steps[j].w}, {p.steps[j].o}, {dayLabel(p.steps[j].due)}
                  {p.steps[j].done ? ' ✓' : ''}
                </li>
              ))}
            </ul>
            <div className="two2">
              <div>
                <h4>Needs from others</h4>
                {renderLinkList(inn, 'Nothing from other departments.')}
              </div>
              <div>
                <h4>Others waiting for it</h4>
                {renderLinkList(out, 'No other department waits for it.')}
              </div>
            </div>
          </div>
        );
      }

      return (
        <div id="pmi" aria-live="polite">
          <p className="fine" style={{ margin: 0 }}>
            Nothing chosen. The whole plan is shown.
          </p>
        </div>
      );
    };

    title = p.title;
    content = (
      <>
        <dl className="kv2 four">
          <dt>Lead</dt>
          <dd>{p.lead}</dd>
          <dt>Date</dt>
          <dd>{dayLabel(p.date)}</dd>
          <dt>Progress</dt>
          <dd>
            {doneCount} of {p.steps.length} functions
          </dd>
          <dt>Departments</dt>
          <dd>{lanes.length}</dd>
        </dl>

        {early.length > 0 && (
          <p className="open">
            Check the dates: {early.map((s) => `“${s.w}”`).join(', ')} {early.length > 1 ? 'are' : 'is'} due before the
            work {early.length > 1 ? 'they wait' : 'it waits'} for.
          </p>
        )}

        <div className="chips" role="group" aria-label="Show the plan as" style={{ marginBottom: 14 }}>
          {(['Diagram', 'List'] as const).map((k) => (
            <button
              key={k}
              type="button"
              className="chip"
              aria-pressed={planView === k}
              onClick={() => setPlanView(k)}
            >
              {k}
            </button>
          ))}
        </div>

        {planView === 'Diagram' ? (
          <>
            <SharedPlanDiagram plan={p} who={who} now={now} selection={planSel} onSelect={setPlanSel} />
            {renderMapInfo()}
          </>
        ) : (
          <ol className="steps2">
            {p.steps.length ? (
              p.steps.map((x, k) => {
                const r = isStepReady(p, x);
                return (
                  <li key={k} className={x.done ? 'ok' : r ? 'on' : ''}>
                    <div>
                      <b>{x.w}</b>
                      <small>
                        {deptOfStep(x)} · {x.o} · {dayLabel(x.due)}
                      </small>
                      <small>
                        {r || x.done
                          ? stepWord(p, x, who, now)
                          : 'Waits for ' + x.wait.filter((w) => !p.steps[w].done).map((w) => w + 1).join(' and ')}
                      </small>
                      {renderStepActs(k)}
                    </div>
                  </li>
                );
              })
            ) : (
              <li>
                <div>No functions yet.</div>
              </li>
            )}
          </ol>
        )}

        {isLead && (
          <details className="more2">
            <summary>Add a function</summary>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!addFnTitle.trim() || !addFnDue) return;
                onMutate((draft) => {
                  const plan = draft.plans[open.i];
                  const was = plan.steps.map((y) => isStepReady(plan, y));
                  plan.steps.push({
                    o: addFnOwner,
                    w: addFnTitle.trim(),
                    dept: addFnDept,
                    due: addFnDue,
                    wait: addFnWaits,
                    done: false,
                  });
                  plan.log.push(`${who} added “${addFnTitle.trim()}”`);
                  const to = tellReadySteps(draft, plan, was);
                  setPlanSel({ k: plan.steps.length - 1 });
                  onToast(to.length ? 'Function added. Notified ' + to.join(' and ') : 'Function added');
                });
                setAddFnTitle('');
                setAddFnWaits([]);
              }}
            >
              <label htmlFor="s1">
                What needs to happen
                <input id="s1" required value={addFnTitle} onChange={(e) => setAddFnTitle(e.target.value)} />
              </label>
              <div className="two2">
                <label htmlFor="s4">
                  Department
                  <select id="s4" value={addFnDept} onChange={(e) => setAddFnDept(e.target.value as OpsDept)}>
                    {DEPTS.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </label>
                <label htmlFor="s2">
                  Owner
                  <select id="s2" value={addFnOwner} onChange={(e) => setAddFnOwner(e.target.value as OpsRoleName)}>
                    {WHO.map((role) => (
                      <option key={role} value={role}>
                        {role}
                      </option>
                    ))}
                  </select>
                </label>
                <label htmlFor="s3">
                  Deadline
                  <input id="s3" type="date" required value={addFnDue} onChange={(e) => setAddFnDue(e.target.value)} />
                </label>
              </div>
              <fieldset className="lk">
                <legend>Waits for, choose as many as you need</legend>
                {p.steps.length ? (
                  p.steps.map((x, j) => (
                    <label className="chk" key={j}>
                      <input
                        type="checkbox"
                        checked={addFnWaits.includes(j)}
                        onChange={(e) =>
                          setAddFnWaits((prev) => (e.target.checked ? [...prev, j] : prev.filter((w) => w !== j)))
                        }
                      />
                      <span>
                        {x.w}
                        <small>{deptOfStep(x)}</small>
                      </span>
                    </label>
                  ))
                ) : (
                  <p className="fine">There is nothing to wait for yet.</p>
                )}
              </fieldset>
              <button className="btn" type="submit">
                Add the function
              </button>
            </form>
          </details>
        )}

        <DiscussionBlock chat={p.chat} who={who} now={now} onSend={(text) => sendItemChat('pl', open.i, text)} />

        {p.log.length > 0 && (
          <>
            <h3 className="sp">History</h3>
            <ul className="acts">
              {p.log.map((x, idx) => (
                <li key={idx}>{x}</li>
              ))}
            </ul>
          </>
        )}
      </>
    );
  } else if (open.kind === 'np') {
    const live = getDraftLive(npDraft);
    const dueAt = (n: number) => {
      const d = addDays(npDraft.date || now, n);
      return d < now ? now : d;
    };
    title = 'New shared plan';
    content = (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!npTitle.trim() || !npDraft.date) return;
          if (!npDraft.ds.length || (npDraft.k !== 'Blank plan' && !live.length)) {
            onToast('Choose at least one department and one function.');
            return;
          }
          let newIndex = 0;
          onMutate((draft) => {
            const p = buildPlanFromDraft(npDraft, npTitle.trim(), npLead, npGoal.trim(), now);
            if (open.taskIndex !== undefined && draft.tasks[open.taskIndex]) {
              draft.tasks[open.taskIndex].plan = p.title;
            }
            draft.plans.push(p);
            newIndex = draft.plans.length - 1;
            const readyOwners = tellReadySteps(draft, p, []);
            const rest = [...new Set([p.lead, ...p.steps.map((s) => s.o)])].filter((o) => o !== who);
            rest
              .filter((o) => !readyOwners.includes(o))
              .forEach((o) => tell(draft, o, 'Shared plan: ' + p.title, `${who} added you. It is for ${dayLabel(p.date)}.`));
            onToast(`Plan created${rest.length ? `. Notified ${rest.length} ${rest.length > 1 ? 'people' : 'person'}` : ''}`);
          });
          setPlanView('Diagram');
          onOpen({ kind: 'pl', i: newIndex });
        }}
      >
        <label htmlFor="q1">
          Name
          <input id="q1" required maxLength={160} value={npTitle} onChange={(e) => setNpTitle(e.target.value)} />
        </label>
        <div className="two2">
          <label htmlFor="q2">
            Start from
            <select
              id="q2"
              value={npDraft.k}
              onChange={(e) => setNpDraft(createPlanDraft(e.target.value as OpsPlanKind, npDraft.date))}
            >
              {KP.map((k) => (
                <option key={k} value={k}>
                  {k}
                </option>
              ))}
            </select>
          </label>
          <label htmlFor="q3">
            Event, payment or finish date
            <input
              id="q3"
              type="date"
              required
              value={npDraft.date}
              onChange={(e) => setNpDraft((prev) => ({ ...prev, date: e.target.value }))}
            />
          </label>
        </div>
        <label htmlFor="q5">
          Lead
          <select id="q5" value={npLead} onChange={(e) => setNpLead(e.target.value as OpsRoleName)}>
            {WHO.filter((p) => lev(p) < 2).map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </label>
        <label htmlFor="q4">
          End result, what everyone is working towards
          <textarea id="q4" rows={2} value={npGoal} onChange={(e) => setNpGoal(e.target.value)} />
        </label>

        <fieldset>
          <legend>Departments that take part</legend>
          <div className="dpt">
            {DEPTS.map((d) => (
              <label className="chk" key={d}>
                <input
                  type="checkbox"
                  checked={npDraft.ds.includes(d)}
                  onChange={(e) =>
                    setNpDraft((prev) => ({
                      ...prev,
                      ds: e.target.checked ? [...prev.ds, d] : prev.ds.filter((x) => x !== d),
                    }))
                  }
                />
                <span>{d}</span>
              </label>
            ))}
          </div>
        </fieldset>

        {npDraft.ds.length ? (
          <>
            <h3 className="sp">Functions</h3>
            <p className="fine">
              Untick what this plan does not need. Open the links to choose what each function waits for, in any department.
            </p>
          </>
        ) : (
          <p className="fine">Choose at least one department.</p>
        )}

        {DEPTS.filter((d) => npDraft.ds.includes(d)).map((d) => {
          const items = npDraft.it.filter((x) => x.dept === d);
          return (
            <div className="fd" key={d}>
              <h4>{d}</h4>
              {items.map((x) => {
                const w = getDraftWaits(npDraft, x);
                return (
                  <div className="fn" key={x.id}>
                    <label className="chk">
                      <input
                        type="checkbox"
                        checked={x.on}
                        onChange={(e) =>
                          setNpDraft((prev) => ({
                            ...prev,
                            it: prev.it.map((it) => (it.id === x.id ? { ...it, on: e.target.checked } : it)),
                          }))
                        }
                      />
                      <span>
                        {x.w}
                        <small>
                          {x.o}
                          {npDraft.date ? ' · ' + dayLabel(dueAt(x.n)) : ''}
                          {x.on
                            ? ` · ${w.length ? 'waits for ' + [...new Set(w.map((i) => npDraft.it.find((y) => y.id === i)?.dept))].join(', ') : 'can start straight away'}`
                            : ''}
                        </small>
                      </span>
                    </label>
                    {x.on && (
                      <button
                        type="button"
                        className="row"
                        aria-expanded={Boolean(x.open)}
                        onClick={() =>
                          setNpDraft((prev) => ({
                            ...prev,
                            it: prev.it.map((it) => (it.id === x.id ? { ...it, open: !it.open } : it)),
                          }))
                        }
                      >
                        {x.open ? 'Close' : 'Links'}
                      </button>
                    )}
                    {x.on && x.open && (
                      <div className="lkb">
                        <label>
                          Owner
                          <select
                            value={x.o}
                            onChange={(e) =>
                              setNpDraft((prev) => ({
                                ...prev,
                                it: prev.it.map((it) =>
                                  it.id === x.id ? { ...it, o: e.target.value as OpsRoleName } : it
                                ),
                              }))
                            }
                          >
                            {WHO.map((role) => (
                              <option key={role} value={role}>
                                {role}
                              </option>
                            ))}
                          </select>
                        </label>
                        <fieldset className="lk">
                          <legend>Waits for, choose as many as you need</legend>
                          {live
                            .filter((y) => y.id !== x.id)
                            .map((y) => {
                              const blocked = draftLeadsTo(npDraft, x.id, y.id);
                              return (
                                <label className="chk" key={y.id}>
                                  <input
                                    type="checkbox"
                                    checked={w.includes(y.id)}
                                    disabled={blocked}
                                    onChange={(e) => {
                                      const nextSet = new Set(w);
                                      if (e.target.checked) nextSet.add(y.id);
                                      else nextSet.delete(y.id);
                                      setNpDraft((prev) => ({
                                        ...prev,
                                        it: prev.it.map((it) =>
                                          it.id === x.id ? { ...it, q: [...nextSet] } : it
                                        ),
                                      }));
                                    }}
                                  />
                                  <span>
                                    {y.w}
                                    <small>
                                      {y.dept}
                                      {blocked ? ' · already waits for this one' : ''}
                                    </small>
                                  </span>
                                </label>
                              );
                            })}
                        </fieldset>
                      </div>
                    )}
                  </div>
                );
              })}
              <div className="inline">
                <label>
                  Add a function for {d}
                  <input
                    maxLength={100}
                    value={npAddFn[d] || ''}
                    onChange={(e) => setNpAddFn((prev) => ({ ...prev, [d]: e.target.value }))}
                  />
                </label>
                <button
                  type="button"
                  className="btn ghost"
                  onClick={() => {
                    const txt = (npAddFn[d] || '').trim();
                    if (!txt) {
                      onToast('Write the function first.');
                      return;
                    }
                    setNpDraft((prev) => ({
                      ...prev,
                      c: prev.c + 1,
                      it: [
                        ...prev.it,
                        {
                          id: 'n' + prev.c,
                          dept: d,
                          w: txt,
                          o: headOf(d) || 'General Manager',
                          n: FULL_TEMPLATES[prev.k] ? -2 : 0,
                          q: [],
                          on: true,
                          open: true,
                        },
                      ],
                    }));
                    setNpAddFn((prev) => ({ ...prev, [d]: '' }));
                  }}
                >
                  Add
                </button>
              </div>
            </div>
          );
        })}

        <div className="acts2" style={{ marginTop: 18 }}>
          <button className="btn" type="submit">
            Create the plan and its diagram
          </button>
        </div>
      </form>
    );
  } else if (open.kind === 'm' && D.meets[open.i]) {
    const m = D.meets[open.i];
    const host = m.host === who;
    const held = m.date <= now;
    const vals = Object.values(m.inv);
    const stg = m.sent
      ? 6
      : m.date < now || Object.keys(m.att).length
        ? Object.keys(m.att).length
          ? 5
          : 4
        : vals.every((x) => x !== 'Invited')
          ? 3
          : 2;

    title = m.title;
    content = (
      <>
        <div className="path">
          {STG.map((p, k) => (
            <span key={p} className={k < stg ? 'ok' : k === stg ? 'on' : ''}>
              {p}
            </span>
          ))}
        </div>
        <dl className="kv2">
          <dt>When</dt>
          <dd>
            {dayLabel(m.date)}, {m.time}
          </dd>
          <dt>Where</dt>
          <dd>{m.place || 'Not set'}</dd>
          <dt>Host</dt>
          <dd>{m.host}</dd>
        </dl>

        {m.inv[who] === 'Invited' && !held && (
          <div className="acts2">
            <button
              className="btn"
              type="button"
              onClick={() =>
                onMutate((draft) => {
                  draft.meets[open.i].inv[who] = 'Confirmed';
                  tell(draft, m.host, `Confirmed: ${m.title}`, `${who} replied to your invitation.`);
                }, `Confirmed. Notified ${m.host}`)
              }
            >
              Confirm
            </button>
            <button
              className="btn ghost"
              type="button"
              onClick={() =>
                onMutate((draft) => {
                  draft.meets[open.i].inv[who] = 'Declined';
                  tell(draft, m.host, `Declined: ${m.title}`, `${who} replied to your invitation.`);
                }, `Declined. Notified ${m.host}`)
              }
            >
              Decline
            </button>
          </div>
        )}

        <h3 className="sp">Agenda</h3>
        <ol className="acts">{m.agenda.length ? m.agenda.map((a, i) => <li key={i}>{a}</li>) : <li>Not set</li>}</ol>

        <h3 className="sp">Preparation</h3>
        {m.prep.length ? (
          m.prep.map((p, k) => (
            <label className="chk" key={k}>
              <input
                type="checkbox"
                checked={p[2]}
                disabled={!(p[1] === who || host)}
                onChange={(e) => {
                  const checked = e.target.checked;
                  onMutate((draft) => {
                    draft.meets[open.i].prep[k][2] = checked;
                  });
                }}
              />
              <span>
                {p[0]}
                <small>{p[1]}</small>
              </span>
            </label>
          ))
        ) : (
          <p className="fine">Nothing to prepare.</p>
        )}

        <h3 className="sp">{held ? 'Attendance' : 'Replies'}</h3>
        {Object.entries(m.inv).map(([p, r]) =>
          held ? (
            <label className="chk" key={p}>
              <input
                type="checkbox"
                checked={Boolean(m.att[p])}
                disabled={!(host && !m.sent)}
                onChange={(e) => {
                  const checked = e.target.checked;
                  onMutate((draft) => {
                    if (checked) draft.meets[open.i].att[p] = true;
                    else delete draft.meets[open.i].att[p];
                  });
                }}
              />
              <span>
                {p}
                <small>{r}</small>
              </span>
            </label>
          ) : (
            <div className="own" key={p}>
              <b>{p}</b>
              <div>{r}</div>
            </div>
          )
        )}

        <h3 className="sp">Minutes</h3>
        {m.sent || !host ? (
          <p className="pre">{m.min || <span className="fine">Not written yet.</span>}</p>
        ) : held ? (
          <>
            <label htmlFor="mn">
              Decisions and notes
              <textarea id="mn" rows={4} value={meetMin} onChange={(e) => setMeetMin(e.target.value)} />
            </label>
            <div className="acts2">
              <button
                className="btn"
                type="button"
                onClick={() => {
                  if (!meetMin.trim()) {
                    onToast('Write the minutes first.');
                    return;
                  }
                  onMutate((draft) => {
                    const mt = draft.meets[open.i];
                    mt.min = meetMin.trim();
                    mt.sent = true;
                    Object.keys(mt.inv).forEach((p) =>
                      tell(draft, p as OpsRoleName, 'Minutes: ' + mt.title, mt.min)
                    );
                  }, 'Minutes sent to everyone invited');
                }}
              >
                Send minutes
              </button>
              <button
                className="btn ghost"
                type="button"
                onClick={() => onOpen({ kind: 'nt', from: open.i })}
              >
                Add a follow-up task
              </button>
            </div>
          </>
        ) : (
          <p className="fine">Opens on the day of the meeting.</p>
        )}

        <DiscussionBlock chat={m.chat} who={who} now={now} onSend={(text) => sendItemChat('m', open.i, text)} />
      </>
    );
  } else if (open.kind === 'nm') {
    title = 'Schedule a meeting';
    content = (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!nmTitle.trim() || !nmDate) return;
          if (!nmInv.length) {
            onToast('Invite at least one person.');
            return;
          }
          onMutate((draft) => {
            draft.meets.push({
              title: nmTitle.trim(),
              date: nmDate,
              time: nmTime,
              place: nmPlace.trim(),
              host: who,
              inv: Object.fromEntries(nmInv.map((p) => [p, 'Invited'])),
              agenda: nmAgenda.split('\n').map((x) => x.trim()).filter(Boolean),
              prep: nmPrep.trim() ? [[nmPrep.trim(), nmPrepBy, false]] : [],
              att: {},
              min: '',
              sent: false,
            });
            nmInv.forEach((p) =>
              tell(draft, p, 'Invitation: ' + nmTitle.trim(), `${who} invites you on ${dayLabel(nmDate)} at ${nmTime}.`)
            );
          }, `Invitations sent to ${nmInv.length} ${nmInv.length > 1 ? 'people' : 'person'}`);
          onClose();
        }}
      >
        <label htmlFor="m1">
          Meeting
          <input id="m1" required maxLength={100} value={nmTitle} onChange={(e) => setNmTitle(e.target.value)} />
        </label>
        <div className="two2">
          <label htmlFor="m2">
            Date
            <input id="m2" type="date" required value={nmDate} onChange={(e) => setNmDate(e.target.value)} />
          </label>
          <label htmlFor="m3">
            Time
            <input id="m3" type="time" required value={nmTime} onChange={(e) => setNmTime(e.target.value)} />
          </label>
        </div>
        <label htmlFor="m4">
          Place
          <input id="m4" value={nmPlace} onChange={(e) => setNmPlace(e.target.value)} />
        </label>
        <fieldset>
          <legend>Invite</legend>
          {WHO.filter((p) => p !== who).map((p) => (
            <label className="chk" key={p}>
              <input
                type="checkbox"
                checked={nmInv.includes(p)}
                onChange={(e) =>
                  setNmInv((prev) => (e.target.checked ? [...prev, p] : prev.filter((x) => x !== p)))
                }
              />
              <span>{p}</span>
            </label>
          ))}
        </fieldset>
        <label htmlFor="m5">
          Agenda, one topic a line
          <textarea id="m5" rows={3} value={nmAgenda} onChange={(e) => setNmAgenda(e.target.value)} />
        </label>
        <div className="two2">
          <label htmlFor="m6">
            To prepare
            <input id="m6" value={nmPrep} onChange={(e) => setNmPrep(e.target.value)} />
          </label>
          <label htmlFor="m7">
            Prepared by
            <select id="m7" value={nmPrepBy} onChange={(e) => setNmPrepBy(e.target.value as OpsRoleName)}>
              {WHO.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="acts2">
          <button className="btn" type="submit">
            Send invitations
          </button>
        </div>
      </form>
    );
  } else if (open.kind === 'ca' && D.calls[open.i]) {
    const c = D.calls[open.i];
    const me = c.o === who;
    const isOpen = c.st !== 'Done';
    const isLate = isOpen && c.date < now;
    const tIdx = D.tasks.reduce((k, t, i) => (t.title === c.task ? i : k), -1);

    title = c.who;
    content = (
      <>
        <dl className="kv2">
          <dt>Why</dt>
          <dd>{c.why || 'Not described'}</dd>
          <dt>Who</dt>
          <dd>{c.kind}</dd>
          {c.tel && (
            <>
              <dt>Phone</dt>
              <dd>
                <a href={`tel:${c.tel.replace(/[^+\d]/g, '')}`}>{c.tel}</a>
              </dd>
            </>
          )}
          <dt>Caller</dt>
          <dd>{c.o}</dd>
          <dt>Assigned by</dt>
          <dd>{c.by === c.o ? 'Self' : c.by}</dd>
          <dt>When</dt>
          <dd>
            {dayLabel(c.date)}, {c.time}
          </dd>
          <dt>Status</dt>
          <dd>{isLate && c.st === 'Scheduled' ? 'Overdue' : c.st}</dd>
          <dt>About</dt>
          <dd>
            {tIdx >= 0 ? (
              <button className="row" type="button" onClick={() => onOpen({ kind: 't', i: tIdx })}>
                {c.task}
              </button>
            ) : (
              c.task || 'No task'
            )}
          </dd>
        </dl>

        {isOpen && me ? (
          <>
            <label htmlFor="co">
              What came of it
              <textarea id="co" rows={3} value={callOut} onChange={(e) => setCallOut(e.target.value)} />
            </label>
            <div className="acts2">
              <button
                className="btn"
                type="button"
                onClick={() => {
                  if (!callOut.trim()) {
                    onToast('Write what came of it first.');
                    return;
                  }
                  onMutate((draft) => {
                    const call = draft.calls[open.i];
                    call.out = callOut.trim();
                    call.st = 'Done';
                    const k = draft.tasks.reduce((acc, t, idx) => (t.title === call.task ? idx : acc), -1);
                    if (k >= 0) draft.tasks[k].log.push(`${who} called ${call.who}: ${call.out}`);
                    if (call.by !== who) tell(draft, call.by, 'Call: ' + call.who, `${who}: ${call.out}`);
                  }, c.by !== who ? 'Saved. Notified ' + c.by : 'Call saved');
                }}
              >
                Save the call
              </button>
              <button
                className="btn ghost"
                type="button"
                onClick={() =>
                  onMutate((draft) => {
                    draft.calls[open.i].st = 'No answer';
                  }, 'Saved as no answer. Move it to try again.')
                }
              >
                No answer
              </button>
            </div>
            <div className="two2 sp">
              <label htmlFor="cd">
                Move to
                <input id="cd" type="date" value={callMoveDate} onChange={(e) => setCallMoveDate(e.target.value)} />
              </label>
              <label htmlFor="ct">
                Time
                <input id="ct" type="time" value={callMoveTime} onChange={(e) => setCallMoveTime(e.target.value)} />
              </label>
            </div>
            <button
              className="btn ghost"
              type="button"
              onClick={() => {
                if (!callMoveDate || !callMoveTime) {
                  onToast('Choose a date and a time.');
                  return;
                }
                onMutate((draft) => {
                  draft.calls[open.i].date = callMoveDate;
                  draft.calls[open.i].time = callMoveTime;
                  draft.calls[open.i].st = 'Scheduled';
                }, `Call moved to ${dayLabel(callMoveDate)}, ${callMoveTime}`);
              }}
            >
              Move the call
            </button>
          </>
        ) : isOpen ? (
          <p className="open">
            Waiting for <b>{c.o}</b>.
          </p>
        ) : (
          <>
            <h3 className="sp">What came of it</h3>
            <p className="pre">{c.out}</p>
          </>
        )}

        <h3 className="sp">Follow-up tasks</h3>
        {c.follow.length ? (
          c.follow.map((n) => {
            const idx = D.tasks.reduce((acc, t, i) => (t.title === n ? i : acc), -1);
            return (
              <div className="own" key={n}>
                <b>{idx >= 0 ? D.tasks[idx].st : ''}</b>
                <div>
                  {idx >= 0 ? (
                    <button className="row" type="button" onClick={() => onOpen({ kind: 't', i: idx })}>
                      {n}
                    </button>
                  ) : (
                    n
                  )}
                </div>
              </div>
            );
          })
        ) : (
          <p className="fine">None yet.</p>
        )}
        {(c.o === who || c.by === who) && (
          <div className="acts2">
            <button
              className="btn ghost"
              type="button"
              onClick={() => onOpen({ kind: 'nt', title: 'Follow up: ' + c.who, call: open.i })}
            >
              Add a follow-up task
            </button>
          </div>
        )}
      </>
    );
  } else if (open.kind === 'nc') {
    const taskOpts = [...new Set(D.tasks.filter((t) => t.st !== 'Done' && seesTask(D, who, t)).map((t) => t.title))];
    title = 'Schedule a call';
    content = (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!ncWho.trim() || !ncWhy.trim()) return;
          let nextIdx = 0;
          onMutate((draft) => {
            draft.calls.push({
              who: ncWho.trim(),
              kind: ncKind,
              why: ncWhy.trim(),
              o: ncCaller,
              by: who,
              date: ncDate,
              time: ncTime,
              task: ncTask === 'None' ? '' : ncTask,
              st: 'Scheduled',
              out: '',
              tel: ncTel.trim(),
              follow: [],
            });
            nextIdx = draft.calls.length - 1;
            if (ncCaller !== who) {
              tell(draft, ncCaller, 'Call: ' + ncWho.trim(), `${who} asks you to call on ${dayLabel(ncDate)} at ${ncTime}.`);
            }
          }, ncCaller !== who ? 'Call scheduled. Notified ' + ncCaller : 'Call scheduled');
          onOpen({ kind: 'ca', i: nextIdx });
        }}
      >
        <div className="two2">
          <label htmlFor="k1">
            Who to call
            <input id="k1" required maxLength={100} value={ncWho} onChange={(e) => setNcWho(e.target.value)} />
          </label>
          <label htmlFor="k2">
            They are a
            <select id="k2" value={ncKind} onChange={(e) => setNcKind(e.target.value as (typeof CK)[number])}>
              {CK.map((k) => (
                <option key={k} value={k}>
                  {k}
                </option>
              ))}
            </select>
          </label>
          <label htmlFor="k3">
            Phone, if you have it
            <input id="k3" type="tel" maxLength={30} value={ncTel} onChange={(e) => setNcTel(e.target.value)} />
          </label>
          <label htmlFor="k4">
            Caller
            <select id="k4" value={ncCaller} onChange={(e) => setNcCaller(e.target.value as OpsRoleName)}>
              {[who, ...WHO.filter((p) => canDelegate(D, who, p, now))].map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </label>
          <label htmlFor="k5">
            Date
            <input id="k5" type="date" required value={ncDate} onChange={(e) => setNcDate(e.target.value)} />
          </label>
          <label htmlFor="k6">
            Time
            <input id="k6" type="time" required value={ncTime} onChange={(e) => setNcTime(e.target.value)} />
          </label>
        </div>
        <label htmlFor="k7">
          Why
          <textarea id="k7" rows={2} required value={ncWhy} onChange={(e) => setNcWhy(e.target.value)} />
        </label>
        <label htmlFor="k8">
          About a task
          <select id="k8" value={ncTask} onChange={(e) => setNcTask(e.target.value)}>
            <option value="None">None</option>
            {taskOpts.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </label>
        <div className="acts2">
          <button className="btn" type="submit">
            Schedule the call
          </button>
        </div>
      </form>
    );
  } else if (open.kind === 'pe') {
    const p = WHO[open.i];
    const ts = D.tasks.filter((t) => t.st !== 'Done' && t.owner === p && seesTask(D, who, t));
    const rv = D.reviews.findIndex((r) => r.p === p && (r.p === who || TEAM[r.p][1] === who));

    title = p;
    content = (
      <>
        <dl className="kv2">
          <dt>Level</dt>
          <dd>{LEV[lev(p)]} management</dd>
          <dt>Department</dt>
          <dd>{TEAM[p][0]}</dd>
          <dt>Reports to</dt>
          <dd>{TEAM[p][1] || '—'}</dd>
        </dl>
        <div className="acts2">
          {canDelegate(D, who, p, now) && (
            <button className="btn" type="button" onClick={() => onOpen({ kind: 'nt', owner: p })}>
              Give a task
            </button>
          )}
          {p !== who && (
            <button
              className="btn ghost"
              type="button"
              onClick={() => {
                let idx = D.threads.findIndex(
                  (t) => !t.name && t.who.length === 2 && t.who.includes(p) && t.who.includes(who)
                );
                if (idx < 0) {
                  onMutate((draft) => {
                    draft.threads.push({ name: '', who: [who, p], log: [], seen: {} });
                  });
                  idx = D.threads.length;
                }
                onOpen({ kind: 'th', i: idx });
              }}
            >
              Message
            </button>
          )}
          {rv >= 0 && (
            <button className="btn ghost" type="button" onClick={() => onOpen({ kind: 'rv', i: rv })}>
              Performance review
            </button>
          )}
        </div>
        <h3 className="sp">Tasks you can see</h3>
        {ts.length ? (
          ts.map((t) => (
            <div className="own" key={t.title}>
              <b>
                {t.st}
                {isLateTask(t, now) ? ' · overdue' : ''}
              </b>
              <div>
                <button className="row" type="button" onClick={() => onOpen({ kind: 't', i: D.tasks.indexOf(t) })}>
                  {t.title}
                </button>
              </div>
            </div>
          ))
        ) : (
          <p className="fine">None.</p>
        )}
      </>
    );
  } else if (open.kind === 'rv' && D.reviews[open.i]) {
    const r = D.reviews[open.i];
    const isEv = TEAM[r.p][1] === who;
    const isOpenEdit = isEv && (r.st === 'Not started' || r.st === 'Draft');
    title = `${r.p}, ${r.m}`;
    content = isOpenEdit ? (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const submitter = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
          const isShare = submitter?.value !== 'draft';
          if (isShare && (revScore === '' || !revGood.trim() || !revNext.trim())) {
            onToast('Fill in the score and both notes before sharing.');
            return;
          }
          onMutate((draft) => {
            const rv = draft.reviews[open.i];
            rv.score = revScore;
            rv.good = revGood.trim();
            rv.next = revNext.trim();
            rv.st = isShare ? 'Shared' : 'Draft';
            if (isShare) {
              tell(draft, rv.p, 'Your performance review: ' + rv.m, `${who} shared it with you. Open the app to read it.`);
            }
          }, isShare ? 'Notified ' + r.p : 'Draft saved, only you can see it');
        }}
      >
        <label htmlFor="r1">
          Score, 0 to 100
          <input
            id="r1"
            type="number"
            min={0}
            max={100}
            inputMode="numeric"
            value={revScore}
            onChange={(e) => setRevScore(e.target.value)}
          />
        </label>
        <p className="fine">In the full KPI sync this comes from the department&apos;s KPI score.</p>
        <label htmlFor="r2">
          What went well
          <textarea id="r2" rows={3} value={revGood} onChange={(e) => setRevGood(e.target.value)} />
        </label>
        <label htmlFor="r3">
          What to work on next
          <textarea id="r3" rows={3} value={revNext} onChange={(e) => setRevNext(e.target.value)} />
        </label>
        <div className="acts2">
          <button className="btn" type="submit" value="share">
            Share with {r.p}
          </button>
          <button className="btn ghost" type="submit" value="draft" formNoValidate>
            Save draft
          </button>
        </div>
        <p className="fine">A draft is visible only to you.</p>
      </form>
    ) : r.st === 'Not started' || r.st === 'Draft' ? (
      <p>{TEAM[r.p][1]} has not shared this review yet. You will be notified.</p>
    ) : (
      <>
        <dl className="kv2">
          <dt>Score</dt>
          <dd>{rateScore(r.score)}</dd>
          <dt>Went well</dt>
          <dd className="pre">{r.good || '—'}</dd>
          <dt>Next</dt>
          <dd className="pre">{r.next || '—'}</dd>
          <dt>Status</dt>
          <dd>{r.st}</dd>
        </dl>
        {r.p === who && r.st === 'Shared' && (
          <div className="acts2">
            <button
              className="btn"
              type="button"
              onClick={() =>
                onMutate((draft) => {
                  const rv = draft.reviews[open.i];
                  rv.st = 'Read';
                  const mgr = TEAM[rv.p][1];
                  if (mgr) tell(draft, mgr, 'Review read: ' + rv.p, `${rv.p} has read the review.`);
                }, 'Notified ' + TEAM[r.p][1])
              }
            >
              I have read it
            </button>
          </div>
        )}
      </>
    );
  } else if (open.kind === 'th' && D.threads[open.i]) {
    const t = D.threads[open.i];
    title = t.name || t.who.filter((p) => p !== who).join(', ');
    content = (
      <>
        <p className="fine">{t.who.length > 2 ? t.who.join(', ') : 'Only the two of you can read this.'}</p>
        {t.log.map((x, idx) => (
          <div key={idx} className={`say${x.p === who ? ' me' : ''}`}>
            <small>
              {x.p === who ? 'You' : x.p} · {x.d === now ? 'Today' : dayLabel(x.d)}
            </small>
            <p className="pre">{x.t}</p>
          </div>
        ))}
        <form
          id="thf"
          onSubmit={(e) => {
            e.preventDefault();
            if (!msgText.trim()) return;
            onMutate((draft) => {
              const th = draft.threads[open.i];
              th.log.push({ p: who, t: msgText.trim(), d: now });
              th.seen[who] = th.log.length;
            }, 'Sent');
            setMsgText('');
          }}
        >
          <label htmlFor="c1">
            Message
            <textarea id="c1" rows={2} required value={msgText} onChange={(e) => setMsgText(e.target.value)} />
          </label>
          <button className="btn" type="submit">
            Send
          </button>
        </form>
      </>
    );
  } else if (open.kind === 'nth') {
    title = 'New message';
    content = (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!newMsgTo.length) {
            onToast('Choose at least one person.');
            return;
          }
          if (!newMsgBody.trim()) return;
          let targetIdx = 0;
          onMutate((draft) => {
            if (newMsgTo.length === 1) {
              const found = draft.threads.findIndex(
                (t) => !t.name && t.who.length === 2 && t.who.includes(newMsgTo[0]) && t.who.includes(who)
              );
              if (found >= 0) targetIdx = found;
              else {
                draft.threads.push({ name: '', who: [who, newMsgTo[0]], log: [], seen: {} });
                targetIdx = draft.threads.length - 1;
              }
            } else {
              draft.threads.push({
                name: newMsgGroup.trim() || [who, ...newMsgTo].join(', '),
                who: [who, ...newMsgTo],
                log: [],
                seen: {},
              });
              targetIdx = draft.threads.length - 1;
            }
            draft.threads[targetIdx].log.push({ p: who, t: newMsgBody.trim(), d: now });
            draft.threads[targetIdx].seen[who] = draft.threads[targetIdx].log.length;
          }, 'Sent');
          onOpen({ kind: 'th', i: targetIdx });
        }}
      >
        <fieldset>
          <legend>To</legend>
          {WHO.filter((p) => p !== who).map((p) => (
            <label className="chk" key={p}>
              <input
                type="checkbox"
                checked={newMsgTo.includes(p)}
                onChange={(e) =>
                  setNewMsgTo((prev) => (e.target.checked ? [...prev, p] : prev.filter((x) => x !== p)))
                }
              />
              <span>{p}</span>
            </label>
          ))}
        </fieldset>
        <label htmlFor="c2">
          Group name, if there is more than one person
          <input id="c2" maxLength={60} value={newMsgGroup} onChange={(e) => setNewMsgGroup(e.target.value)} />
        </label>
        <label htmlFor="c1">
          Message
          <textarea id="c1" rows={3} required value={newMsgBody} onChange={(e) => setNewMsgBody(e.target.value)} />
        </label>
        <button className="btn" type="submit">
          Send
        </button>
      </form>
    );
  } else if (open.kind === 'nd') {
    const deptChoices = ['All', ...new Set(Object.values(TEAM).map((x) => x[0]))];
    title = 'Add a document';
    content = (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!docTitle.trim() || !/^https:\/\//.test(docUrl.trim())) {
            onToast('Enter a title and a valid https:// link.');
            return;
          }
          onMutate((draft) => {
            draft.docs.push({
              t: docTitle.trim(),
              u: docUrl.trim(),
              c: docCat,
              d: docDept,
              only: docDept === 'All' && (docOnly === 'dept' || docOnly === 'manager') ? 'all' : docOnly,
            });
          }, 'Document added');
          onClose();
        }}
      >
        <label htmlFor="d1">
          Title
          <input id="d1" required maxLength={120} value={docTitle} onChange={(e) => setDocTitle(e.target.value)} />
        </label>
        <label htmlFor="d2">
          Link
          <input
            id="d2"
            type="url"
            placeholder="https://"
            pattern="https://.+"
            required
            value={docUrl}
            onChange={(e) => setDocUrl(e.target.value)}
          />
        </label>
        <div className="two2">
          <label htmlFor="d3">
            Type
            <select id="d3" value={docCat} onChange={(e) => setDocCat(e.target.value as OpsDocCat)}>
              {CATS.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
          <label htmlFor="d4">
            Department
            <select id="d4" value={docDept} onChange={(e) => setDocDept(e.target.value)}>
              {deptChoices.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label htmlFor="d5">
          Who can open it
          <select id="d5" value={docOnly} onChange={(e) => setDocOnly(e.target.value as OpsDoc['only'])}>
            {Object.entries(ACC).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <div className="acts2">
          <button className="btn" type="submit">
            Add document
          </button>
        </div>
      </form>
    );
  }

  return (
    <dialog
      ref={dialogRef}
      id="dlg"
      className={isWide ? 'wide' : undefined}
      aria-labelledby="dt"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current) onClose();
      }}
    >
      <div className="dh">
        <h2 id="dt">{title}</h2>
        <button className="btn ghost" id="dx" type="button" onClick={onClose}>
          Close
        </button>
      </div>
      <div id="db" ref={bodyRef}>
        {content}
      </div>
      {toastText && (
        <p id="toast" className="toast-in-dialog" role="status">
          {toastText}
        </p>
      )}
    </dialog>
  );
}
