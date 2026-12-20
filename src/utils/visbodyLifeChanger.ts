import {
  parseInBodyTextReport,
  type InBodyScanRecord,
  type ParsedInBodyFields,
} from './inbodyParser';

export type LifeChangerGoal = 'lean_cut' | 'recomp' | 'lean_bulk';

export interface LifeChangerMilestone {
  week: number;
  label: string;
  projectedWeightKg: number;
  projectedBodyFatPct: number;
  projectedMuscleKg: number;
  focus: string;
}

export interface LifeChangerRoadmap {
  goal: LifeChangerGoal;
  goalLabel: string;
  currentWeightKg: number;
  currentBodyFatPct: number;
  currentMuscleKg: number;
  targetWeightKg: number;
  targetBodyFatPct: number;
  targetMuscleKg: number;
  estimatedWeeks: number;
  weeklyFatDeltaKg: number;
  weeklyMuscleDeltaKg: number;
  milestones: LifeChangerMilestone[];
  recommendedPillars: string[];
}

function toPosNum(val: unknown): number | undefined {
  const n = typeof val === 'number' ? val : typeof val === 'string' ? parseFloat(val) : NaN;
  return Number.isFinite(n) && n > 0 ? Math.round(n * 10) / 10 : undefined;
}

/**
 * Parses either a Visbody API / JSON export object or raw text/OCR report.
 */
export function parseVisbodyPayload(raw: string): ParsedInBodyFields {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return {};

  if (trimmed.startsWith('{')) {
    try {
      const obj = JSON.parse(trimmed) as Record<string, any>;
      const data = obj?.data && typeof obj.data === 'object' ? obj.data : obj;
      const weight = toPosNum(data.weight ?? data.wt ?? data.weightKg);
      const bodyFat = toPosNum(data.pbf ?? data.bodyFat ?? data.body_fat_rate ?? data.bodyFatPct);
      const muscleMass = toPosNum(
        data.smm ?? data.muscleMass ?? data.skeletal_muscle_mass ?? data.muscleKg
      );
      const bodyFatMass = toPosNum(data.bfm ?? data.bodyFatMass ?? data.fat_mass);
      const bmi = toPosNum(data.bmi);
      const visceralFatLevel = toPosNum(data.vfl ?? data.visceralFat ?? data.visceral_fat);
      const bmr = toPosNum(data.bmr);
      const totalBodyWater = toPosNum(data.tbw ?? data.totalBodyWater);
      const inbodyScore = toPosNum(data.score ?? data.bodyScore ?? data.visbodyScore ?? data.inbodyScore);

      if (weight || bodyFat || muscleMass || inbodyScore) {
        return {
          weight,
          muscleMass,
          bodyFat,
          bodyFatMass,
          bmi,
          visceralFatLevel,
          bmr,
          totalBodyWater,
          inbodyScore,
        };
      }
    } catch {
      // fall through to text regex parser
    }
  }

  const base = parseInBodyTextReport(trimmed);

  if (base.inbodyScore === undefined) {
    const scoreMatch = trimmed.match(/(?:visbody\s*score|body\s*score)\s*[:=-]?\s*(\d{2,3})/i);
    if (scoreMatch && scoreMatch[1]) {
      const n = parseFloat(scoreMatch[1]);
      if (Number.isFinite(n) && n > 0) base.inbodyScore = n;
    }
  }

  return base;
}

const r1 = (n: number) => Math.round(n * 10) / 10;

/**
 * Generates an evidence-paced "The Life Changer" current-to-ideal physique transformation path.
 */
export function buildLifeChangerRoadmap(
  scan: Pick<InBodyScanRecord, 'weight' | 'bodyFat' | 'muscleMass'>,
  goal: LifeChangerGoal
): LifeChangerRoadmap {
  const currentWeightKg = Math.max(35, r1(Number(scan.weight) || 75));
  const currentBodyFatPct = Math.max(
    6,
    Math.min(55, r1(Number(scan.bodyFat) || 22))
  );
  const currentMuscleKg = Math.max(
    12,
    r1(Number(scan.muscleMass) || currentWeightKg * 0.42)
  );

  let goalLabel = 'Body Recomposition';
  let targetBodyFatPct = currentBodyFatPct;
  let targetMuscleKg = currentMuscleKg;
  let targetWeightKg = currentWeightKg;
  let estimatedWeeks = 16;
  let recommendedPillars: string[] = [];

  if (goal === 'lean_cut') {
    goalLabel = 'Lean Athletic Cut';
    targetBodyFatPct = r1(Math.max(10, currentBodyFatPct - 6));
    const fatDropPct = Math.max(0.5, currentBodyFatPct - targetBodyFatPct);
    const estFatKgToLose = r1((currentWeightKg * fatDropPct) / 100);
    targetMuscleKg = r1(currentMuscleKg + 0.5);
    targetWeightKg = r1(Math.max(45, currentWeightKg - estFatKgToLose));
    estimatedWeeks = Math.max(8, Math.min(28, Math.ceil(estFatKgToLose / 0.45)));
    recommendedPillars = [
      'Moderate ~400 kcal daily deficit with high protein (1.8–2.2g/kg)',
      '3–4x Progressive Strength + 2x Zone-2 Conditioning sessions/wk',
      'Track Visbody scan every 4 weeks to protect skeletal muscle',
    ];
  } else if (goal === 'recomp') {
    goalLabel = 'Body Recomposition';
    targetBodyFatPct = r1(Math.max(10, currentBodyFatPct - 3.5));
    targetMuscleKg = r1(currentMuscleKg + 1.8);
    const fatLostKg = (currentWeightKg * Math.max(0.5, currentBodyFatPct - targetBodyFatPct)) / 100;
    targetWeightKg = r1(Math.max(45, currentWeightKg - fatLostKg + 1.8));
    estimatedWeeks = 16;
    recommendedPillars = [
      'Maintenance calories on training days; slight deficit on rest days',
      'Compound progressive overload across 4 strength bays weekly',
      'Post-session protein recovery + 8,000+ daily steps',
    ];
  } else {
    goalLabel = 'Lean Muscle Build';
    targetMuscleKg = r1(currentMuscleKg + 3.5);
    targetBodyFatPct = r1(Math.min(28, currentBodyFatPct + 1));
    targetWeightKg = r1(currentWeightKg + 4.2);
    estimatedWeeks = 20;
    recommendedPillars = [
      'Controlled +250–300 kcal lean surplus',
      'Hypertrophy progression tracking (1RM & volume PRs)',
      'Structured recovery & Cure Clinic mobility check-ins every 4 weeks',
    ];
  }

  const totalFatKgDelta = r1(
    (targetWeightKg * targetBodyFatPct) / 100 - (currentWeightKg * currentBodyFatPct) / 100
  );
  const totalMuscleDelta = r1(targetMuscleKg - currentMuscleKg);
  const weeklyFatDeltaKg = r1(totalFatKgDelta / estimatedWeeks);
  const weeklyMuscleDeltaKg = r1(totalMuscleDelta / estimatedWeeks);

  const ratios = [
    { ratio: 0, week: 0, label: 'Baseline Scan', focus: 'Establish movement quality & scan baseline' },
    {
      ratio: 0.25,
      week: Math.max(4, Math.round(estimatedWeeks * 0.25)),
      label: 'Phase 1 · Momentum',
      focus: 'Habit lock-in, workout adherence & initial metabolic shift',
    },
    {
      ratio: 0.65,
      week: Math.max(8, Math.round(estimatedWeeks * 0.65)),
      label: 'Phase 2 · Visible Shift',
      focus: 'Strength progression + measurable Visbody recomposition',
    },
    {
      ratio: 1,
      week: estimatedWeeks,
      label: 'Target Horizon',
      focus: 'Ideal physique checkpoint & maintenance handoff',
    },
  ];

  const milestones: LifeChangerMilestone[] = ratios.map((r) => ({
    week: r.week,
    label: r.label,
    projectedWeightKg: r1(currentWeightKg + (targetWeightKg - currentWeightKg) * r.ratio),
    projectedBodyFatPct: r1(currentBodyFatPct + (targetBodyFatPct - currentBodyFatPct) * r.ratio),
    projectedMuscleKg: r1(currentMuscleKg + (targetMuscleKg - currentMuscleKg) * r.ratio),
    focus: r.focus,
  }));

  return {
    goal,
    goalLabel,
    currentWeightKg,
    currentBodyFatPct,
    currentMuscleKg,
    targetWeightKg,
    targetBodyFatPct,
    targetMuscleKg,
    estimatedWeeks,
    weeklyFatDeltaKg,
    weeklyMuscleDeltaKg,
    milestones,
    recommendedPillars,
  };
}
