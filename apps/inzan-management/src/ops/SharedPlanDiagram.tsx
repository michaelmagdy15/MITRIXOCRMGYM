import React from 'react';
import {
  dayLabel,
  deptOfStep,
  isStepReady,
  layoutPlan,
  PH,
  type OpsDept,
  type OpsPlan,
  type OpsRoleName,
} from './opsPrototypeEngine';

export type PlanSelection = { k?: number; d?: OpsDept; ed?: boolean } | null;

export function SharedPlanDiagram({
  plan,
  who,
  now,
  selection,
  onSelect,
}: {
  plan: OpsPlan;
  who: OpsRoleName;
  now: string;
  selection: PlanSelection;
  onSelect: (sel: PlanSelection) => void;
}) {
  if (!plan.steps.length) {
    return <p className="empty">Add a function to draw the diagram.</p>;
  }

  const { L, row, rows, start } = layoutPlan(plan);
  const x0 = plan.event ? 92 : 8;
  const LW = 176;
  const W = 154;
  const H = 70;
  const RH = 100;
  const top = 54;
  const cx = (l: number) => x0 + l * LW + LW / 2;
  const y = (r: number) => top + r * RH;
  const lane = (k: number) => L.indexOf(deptOfStep(plan.steps[k]));
  const width = x0 + L.length * LW + 8;
  const endY = y(rows) + 6;

  const makePath = (sl: number, sr: number, tl: number, tr: number, ty: number) => {
    const off = (sl - (L.length - 1) / 2) * 2.2;
    const sx = cx(sl);
    const sb = y(sr) + H;
    const tx = cx(tl);
    const b = ty - 13;
    if (tr === sr + 1) return `M${sx} ${sb}V${b}H${tx}V${ty - 2}`;
    const g = x0 + (tl > sl ? tl : tl + 1) * LW + off;
    return `M${sx} ${sb}V${sb + 9}H${g}V${b}H${tx}V${ty - 2}`;
  };

  const last = plan.steps
    .map((_, k) => k)
    .filter((k) => !plan.steps.some((s) => s.wait.includes(k)));

  const edges: Array<[number, number | 'end', string]> = [
    ...plan.steps.flatMap((s, k) =>
      s.wait.map((w) => [w, k, makePath(lane(w), row[w], lane(k), row[k], y(row[k]))] as [number, number, string])
    ),
    ...last.map((k) => [k, 'end', makePath(lane(k), row[k], lane(k), rows, endY)] as [number, 'end', string]),
  ];

  const litNodes = new Set<number>();
  const litEdges = new Set<string>();

  if (selection?.k !== undefined && plan.steps[selection.k]) {
    const k = selection.k;
    const nx = plan.steps.map((_, j) => j).filter((j) => plan.steps[j].wait.includes(k));
    const walkUp = (j: number) => {
      litNodes.add(j);
      plan.steps[j].wait.forEach((w) => {
        litEdges.add(`${w}-${j}`);
        if (!litNodes.has(w)) walkUp(w);
      });
    };
    walkUp(k);
    nx.forEach((j) => {
      litNodes.add(j);
      litEdges.add(`${k}-${j}`);
    });
    if (!nx.length) litEdges.add(`${k}-end`);
  } else if (selection?.d) {
    const d = selection.d;
    const own = plan.steps.map((_, j) => j).filter((j) => deptOfStep(plan.steps[j]) === d);
    own.forEach((j) => litNodes.add(j));
    plan.steps.forEach((s, j) =>
      s.wait.forEach((w) => {
        const a = deptOfStep(plan.steps[w]);
        const b = deptOfStep(s);
        if (b === d || a === d) {
          litEdges.add(`${w}-${j}`);
          litNodes.add(w);
          litNodes.add(j);
        }
      })
    );
    own.forEach((j) => {
      if (!plan.steps.some((s) => s.wait.includes(j))) litEdges.add(`${j}-end`);
    });
  }

  const hasSel = litNodes.size > 0;
  const dimEdges = edges.filter(([a, b]) => !litEdges.has(`${a}-${b}`));
  const hiEdges = edges.filter(([a, b]) => litEdges.has(`${a}-${b}`));

  return (
    <>
      <p className="fine pmh">Scroll sideways to see every department.</p>
      <div className="pmw" tabIndex={0} role="group" aria-label="Diagram of how the departments work together">
        <div className={`pm${hasSel ? ' sel' : ''}`} style={{ width, height: endY + 84 }}>
          <svg width={width} height={endY + 84} aria-hidden="true">
            <defs>
              <marker id="ar" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
                <path d="M0 0L8 4L0 8z" fill="#8f8f8f" />
              </marker>
              <marker id="arh" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
                <path d="M0 0L8 4L0 8z" fill="#f4f4f4" />
              </marker>
            </defs>
            {L.map((_, l) => (
              <path key={l} className="ln" d={`M${x0 + l * LW} 0V${endY - 24}`} />
            ))}
            {plan.event &&
              Object.entries(start)
                .filter(([k]) => +k > 0)
                .map(([k, r]) => <path key={k} className="ln" d={`M0 ${y(r) - 21}H${width}`} />)}
            {dimEdges.map(([a, b, d]) => (
              <path key={`${a}-${b}`} className="ed" d={d} />
            ))}
            {hiEdges.map(([a, b, d]) => (
              <path key={`${a}-${b}`} className="ed lit" d={d} />
            ))}
          </svg>

          {L.map((d, l) => (
            <button
              key={d}
              type="button"
              className="pd"
              aria-pressed={selection?.d === d}
              style={{ left: x0 + l * LW, width: LW }}
              onClick={() => onSelect(selection?.d === d ? null : { d })}
            >
              {d}
            </button>
          ))}

          {plan.event &&
            Object.entries(start).map(([k, r]) => (
              <span key={k} className="pph" style={{ top: y(r) }}>
                {PH[plan.event as 'Event' | 'Campaign'][+k]}
              </span>
            ))}

          {plan.steps.map((s, k) => {
            const st = s.done ? 'ok' : isStepReady(plan, s) ? 'on' : '';
            const isLit = litNodes.has(k);
            const sub = s.done
              ? '✓ Done'
              : dayLabel(s.due).slice(4) +
                (s.due < now
                  ? ' · Overdue'
                  : isStepReady(plan, s)
                    ? ` · ${s.o === who ? 'Your turn' : 'In hand'}`
                    : '');
            return (
              <button
                key={k}
                type="button"
                className={`pn ${st}${isLit ? ' lit' : ''}`}
                aria-pressed={selection?.k === k}
                style={{ left: cx(lane(k)) - W / 2, top: y(row[k]), width: W, height: H }}
                onClick={() => onSelect(selection?.k === k ? null : { k })}
              >
                <span>{s.w}</span>
                <small>{sub}</small>
              </button>
            );
          })}

          <div
            className={`pe${plan.steps.every((s) => s.done) ? ' ok' : ''}`}
            style={{ top: endY, left: x0, width: L.length * LW }}
          >
            <small>End result · {dayLabel(plan.date)}</small>
            {plan.goal || plan.title}
          </div>
        </div>
      </div>
      <p className="fine pmk">
        Lines run from the work that finishes first to the work that waits for it. A bright box can start now. Choose a box or a department to follow its links.
      </p>
    </>
  );
}
