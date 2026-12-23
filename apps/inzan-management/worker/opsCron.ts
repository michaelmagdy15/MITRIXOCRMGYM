import {
  dayLabel,
  escLevel,
  escTarget,
  getRule,
  lateByText,
  spawnRuns,
  STEP_LABELS,
  watchAll,
  WHO,
  type OpsRoleName,
  type OpsState,
} from '../src/ops/opsPrototypeEngine';
import { sendEmailFreeTier } from './email';
import { nowIso, safeJsonParse, type Env } from './env';

function getCairoDateIso(date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Cairo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const y = parts.find((p) => p.type === 'year')?.value ?? '2026';
  const m = parts.find((p) => p.type === 'month')?.value ?? '12';
  const d = parts.find((p) => p.type === 'day')?.value ?? '23';
  return `${y}-${m}-${d}`;
}

export async function runOpsWorkspaceDailySweep(env: Env): Promise<{
  ok: boolean;
  todayIso: string;
  spawnedRuns: number;
  notesAdded: number;
  emailsSent: number;
}> {
  const todayIso = getCairoDateIso();
  const row = await env.DB.prepare(
    `SELECT state_json, version FROM ops_workspace_state WHERE id = 'main'`
  ).first<{ state_json: string; version: number }>();

  if (!row) {
    return { ok: true, todayIso, spawnedRuns: 0, notesAdded: 0, emailsSent: 0 };
  }

  const state = safeJsonParse<OpsState | null>(row.state_json, null);
  if (!state || !Array.isArray(state.auto) || !Array.isArray(state.runs)) {
    return { ok: true, todayIso, spawnedRuns: 0, notesAdded: 0, emailsSent: 0 };
  }

  let spawnedRuns = 0;
  let notesAdded = 0;
  let emailsSent = 0;

  const alreadySpawnedToday = state.runs.some((r) => r.d === todayIso);
  if (!alreadySpawnedToday) {
    const beforeCount = state.runs.length;
    spawnRuns(state, todayIso);
    spawnedRuns = Math.max(0, state.runs.length - beforeCount);

    const byOwner: Record<string, string[]> = {};
    state.runs
      .filter((x) => x.d === todayIso)
      .forEach((x) => {
        const ru = getRule(state, x);
        const line = ru.t + (ru.at ? ', by ' + ru.at : x.due > todayIso ? ', due ' + dayLabel(x.due) : '');
        (byOwner[ru.owner] ??= []).push(line);
      });

    for (const [owner, lines] of Object.entries(byOwner)) {
      if (!WHO.includes(owner as OpsRoleName)) continue;
      state.notes.unshift({
        to: owner as OpsRoleName,
        s: `Today: ${lines.length} automated task${lines.length > 1 ? 's' : ''}`,
        b: lines.join('\n'),
        d: todayIso,
        fresh: true,
      });
      notesAdded++;
    }
  }

  const existingNoteKeys = new Set(state.notes.map((n) => `${n.to}|${n.s}|${n.d}`));
  const watchItems = watchAll(state);
  for (const item of watchItems) {
    const lvl = escLevel(state, item, todayIso);
    if (lvl < 2) continue;
    const stepName = STEP_LABELS[lvl][0];
    const subject = `${stepName}: ${item.title}`;
    const targets = escTarget(item, lvl);
    for (const targetRole of targets) {
      const key = `${targetRole}|${subject}|${todayIso}`;
      if (existingNoteKeys.has(key)) continue;
      existingNoteKeys.add(key);

      const body = `${targetRole === item.who ? 'You are' : item.who + ' is'} ${lateByText(item, todayIso)}. It was due on ${dayLabel(item.due)}.`;
      state.notes.unshift({
        to: targetRole,
        s: subject,
        b: body,
        d: todayIso,
        fresh: true,
      });
      notesAdded++;

      const seatEmail = state.seatAssignments?.[targetRole]?.email;
      if (seatEmail && !seatEmail.endsWith('.local')) {
        const res = await sendEmailFreeTier(env, {
          to: seatEmail,
          subject: `[INZAN Ops] ${subject}`,
          text: `${body}\n\nOpen: https://ops.inzanathletics.com/#tasks`,
          html: `<p>${body}</p><p><a href="https://ops.inzanathletics.com/#tasks">Open INZAN Management OS</a></p>`,
        });
        if (res.status === 'sent') emailsSent++;
      }
    }
  }

  if (spawnedRuns > 0 || notesAdded > 0) {
    const nextVersion = (Number(row.version) || 0) + 1;
    await env.DB.prepare(
      `UPDATE ops_workspace_state
       SET state_json = ?, version = ?, updated_by = ?, updated_at = ?
       WHERE id = 'main'`
    )
      .bind(JSON.stringify(state), nextVersion, 'system-cron', nowIso())
      .run();
  }

  return { ok: true, todayIso, spawnedRuns, notesAdded, emailsSent };
}
