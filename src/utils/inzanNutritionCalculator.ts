export type InzanSex = 'm' | 'f';
export type InzanTrainingFreq = '1.2' | '1.375' | '1.55' | '1.725';
export type InzanTrainingType = 'res' | 'end' | 'mix';
export type InzanTrainingIntensity = 'low' | 'mod' | 'high';
export type InzanNutritionGoal = 'loss' | 'keep' | 'gain' | 'perf';

export interface InzanNutritionProfile {
  client: string;
  sex: InzanSex;
  age: number | string;
  ht: number | string;
  wt: number | string;
  freq: InzanTrainingFreq;
  type: InzanTrainingType;
  int: InzanTrainingIntensity;
  goal: InzanNutritionGoal;
}

export interface InzanMacroTarget {
  key: 'c' | 'p' | 'f';
  name: string;
  grams: number;
  kcal: number;
  percent: number;
  description: string;
}

export interface InzanNutritionResult {
  valid: boolean;
  bmr: number;
  activityFactor: number;
  tdee: number;
  kcal: number;
  rawKcal: number;
  floor: number;
  raisedToFloor: boolean;
  kcalNote: string;
  gPerKg: number;
  protein: number;
  fat: number;
  carb: number;
  macros: InzanMacroTarget[];
  waterLiters: number;
  preWorkoutRatio: string;
  trainingTypeLabel: string;
  workoutRatios: (2 | 3)[];
  steps: string[];
}

export type InzanServingIconKey = 'open' | 'fist' | 'palm' | 'spoon';

export interface InzanFoodGroupSpec {
  id: 'veg' | 'fruit' | 'pro' | 'fat' | 'grain';
  name: string;
  color: string;
  min: number;
  max: number;
  servingCue: string;
  icon: InzanServingIconKey;
  description: string;
  foods: string[];
}

export interface InzanPrincipleParagraphPart {
  text: string;
  bold?: boolean;
}

export interface InzanNutritionPrinciple {
  number: string;
  title: string;
  summary: string;
  paragraphs: InzanPrincipleParagraphPart[][];
}

export const DEFAULT_INZAN_NUTRITION_PROFILE: InzanNutritionProfile = {
  client: '',
  sex: 'm',
  age: 30,
  ht: 178,
  wt: 80,
  freq: '1.375',
  type: 'res',
  int: 'mod',
  goal: 'loss',
};

export const DEFAULT_MARKET_PICKS: string[] = [
  'Broccoli',
  'Spinach',
  'Blueberry',
  'Chicken breast',
  'Salmon',
  'Avocado',
  'Olive oil',
  'Steel cut oats',
];

export const INZAN_TRAINING_FREQ_OPTIONS: { value: InzanTrainingFreq; label: string; shortLabel: string }[] = [
  { value: '1.2', label: '0–1 sessions / week', shortLabel: '0–1' },
  { value: '1.375', label: '2–3 sessions / week', shortLabel: '2–3' },
  { value: '1.55', label: '4–5 sessions / week', shortLabel: '4–5' },
  { value: '1.725', label: '6+ sessions / week', shortLabel: '6+' },
];

export const INZAN_TRAINING_TYPE_MAP: Record<
  InzanTrainingType,
  { label: string; ratio: string; workoutRatios: (2 | 3)[] }
> = {
  res: { label: 'Resistance', ratio: '1 : 2', workoutRatios: [2] },
  end: { label: 'Endurance', ratio: '1 : 3', workoutRatios: [3] },
  mix: { label: 'Mixed', ratio: '1 : 2–3', workoutRatios: [2, 3] },
};

export const INZAN_GOAL_MAP: Record<
  InzanNutritionGoal,
  { factor: number; gPerKg: number; label: string; shortLabel: string }
> = {
  loss: {
    factor: 0.8,
    gPerKg: 2.0,
    label: 'Fat loss: about 20% below maintenance',
    shortLabel: 'Fat loss',
  },
  keep: {
    factor: 1.0,
    gPerKg: 1.6,
    label: 'Maintenance calories',
    shortLabel: 'Maintain',
  },
  gain: {
    factor: 1.2,
    gPerKg: 2.0,
    label: 'Muscle gain: about 20% above maintenance',
    shortLabel: 'Muscle gain',
  },
  perf: {
    factor: 1.0,
    gPerKg: 1.8,
    label: 'Performance: maintenance calories, carbs to fuel training',
    shortLabel: 'Performance',
  },
};

export const INZAN_INTENSITY_ADJ: Record<InzanTrainingIntensity, { adj: number; label: string }> = {
  low: { adj: -0.05, label: 'low' },
  mod: { adj: 0, label: 'moderate' },
  high: { adj: 0.075, label: 'high' },
};

export const INZAN_NUTRITION_PRINCIPLES: InzanNutritionPrinciple[] = [
  {
    number: '01',
    title: 'NATURAL & WHOLE FOOD',
    summary: 'Build your diet on produce and lean protein.',
    paragraphs: [
      [
        {
          text: 'The majority of your diet should be composed of natural, organic produce (non-starchy vegetables and fresh fruits) and lean animal protein.',
        },
      ],
      [
        {
          text: 'Variety of colour and family is key when it comes to produce, to ensure you get all your weekly micronutrient, phytochemical and essential macronutrient requirements. Eliminate processed foods, additives and preservatives.',
        },
      ],
    ],
  },
  {
    number: '02',
    title: 'NUTRIENT TIMING',
    summary: 'Save high-GL fruit and vegetables for around workouts.',
    paragraphs: [
      [{ text: 'High glycemic load (GL) fruits and vegetables should be consumed around your workouts.' }],
      [
        { text: 'Pre-workout snacks should have a ' },
        { text: '1:2', bold: true },
        { text: ' protein-to-carb ratio for resistance training and a ' },
        { text: '1:3', bold: true },
        { text: ' ratio for endurance training.' },
      ],
      [
        {
          text: 'Post-workout meals for resistance training should contain glucose and protein to replenish glycogen stores and the free amino acid pool. For endurance training, focus on water, glucose, electrolytes and protein.',
        },
      ],
    ],
  },
  {
    number: '03',
    title: 'NUTRIENT & ENERGY DENSITY',
    summary: 'Choose nutrient-dense foods; a caloric deficit drives weight loss.',
    paragraphs: [
      [
        {
          text: 'Choose nutrient-dense foods and reduce your consumption of energy-dense foods, the ones high in calories. Focus on eating foods that are good for you and you will naturally eat less of the ones that are not.',
        },
      ],
      [{ text: 'Look for foods rich in vitamins, minerals, antioxidants, fibre and essential nutrients.' }],
      [
        { text: 'To achieve weight loss, the most important factor is a ' },
        { text: 'caloric deficit', bold: true },
        { text: ': burning more calories than you consume.' },
      ],
    ],
  },
  {
    number: '04',
    title: 'PORTION CONTROL',
    summary: 'Start with portions about 20% smaller (or bigger, to gain).',
    paragraphs: [
      [
        { text: 'For weight loss, before changing how, when and what you eat, keep your eating patterns but with roughly ' },
        { text: '20% smaller portions', bold: true },
        { text: ' for a week. Then transition to better food choices at the reduced portion sizes.' },
      ],
      [{ text: 'For weight gain, do the same with 20% bigger portions instead.' }],
      [
        {
          text: 'On a 2,000 calorie diet, a 20% reduction amounts to 400 calories, which on its own will contribute to weight loss.',
        },
      ],
    ],
  },
  {
    number: '05',
    title: 'FATS & GRAINS',
    summary: 'Natural fats; grains under 10% of daily calories.',
    paragraphs: [
      [
        {
          text: 'The fat in your diet should come from natural sources such as seafood, nuts and avocados (in moderation). Eliminate trans fat and choose poly- and monounsaturated fatty acids over saturated fat.',
        },
      ],
      [
        { text: 'Grains should be ' },
        { text: 'less than 10%', bold: true },
        { text: ' of your daily caloric intake, and should be natural, unprocessed, unrefined whole grains.' },
      ],
    ],
  },
  {
    number: '06',
    title: 'WATER & PROTEIN',
    summary: '3–4 litres of water and 120–150 g of protein a day.',
    paragraphs: [
      [
        { text: 'Most people under-consume both. Based on your sex, age, body mass, body composition and training frequency and intensity, target ' },
        { text: '3–4 litres', bold: true },
        { text: ' of water and ' },
        { text: '120–150 grams', bold: true },
        { text: ' of protein daily. These amounts will change as your body composition and mass change.' },
      ],
      [{ text: 'A good rule of thumb is to consume both with every meal. Increase protein intake during weeks 2 and 3.' }],
    ],
  },
  {
    number: '07',
    title: 'MEAL FREQUENCY & TIMING',
    summary: 'Eat when you are hungry; skip meals when you are not.',
    paragraphs: [
      [
        {
          text: 'Breakfast is not the most important meal of the day, and you don’t have to eat every 2–3 hours. No concrete evidence supports such claims. The thermic effect of food is the same regardless of when it is consumed.',
        },
      ],
      [
        {
          text: 'Eat when you’re hungry and skip meals when you’re not, as long as skipping meals will not lead to overconsumption of the wrong food choices.',
        },
      ],
    ],
  },
  {
    number: '08',
    title: 'HAND-SIZED SERVINGS',
    summary: 'Measure every serving with your hand.',
    paragraphs: [
      [
        {
          text: 'Vegetables: an open fist, 3–5 a day. Fruit: a closed fist, 2–3 a day. Protein: your palm, 3–5 a day. Fat: a teaspoon, 3–4 a day. Grains: a closed fist, 1–2 a day.',
        },
      ],
      [{ text: 'Track today’s servings below and see the full food lists in the food guide.' }],
    ],
  },
];

export const INZAN_FOOD_GROUPS: InzanFoodGroupSpec[] = [
  {
    id: 'veg',
    name: 'VEGETABLES',
    color: '#cfcfcf',
    min: 3,
    max: 5,
    servingCue: 'an open fist',
    icon: 'open',
    description:
      'Non-starchy, low glycemic load, fresh, organic produce. A weekly variety of colour and family is key. Preferably eaten raw. Blend instead of juicing so you don’t lose the fibre.',
    foods: [
      'Asparagus',
      'Artichoke',
      'Baby spinach',
      'Bell peppers',
      'Broccoli',
      'Carrot',
      'Celery',
      'Cucumber',
      'Eggplant',
      'Kale',
      'Mushroom',
      'Olive',
      'Potato',
      'Spinach',
      'Sweet potato',
      'Tomato',
      'Zucchini',
    ],
  },
  {
    id: 'fruit',
    name: 'FRUITS',
    color: '#7c7c7c',
    min: 2,
    max: 3,
    servingCue: 'a closed fist',
    icon: 'fist',
    description:
      'Low glycemic load, fresh, organic produce. Variety of colour and family is key. Eat fruit instead of drinking it, to increase the thermic effect and moderate the insulin response. If needed, blend instead of juicing so you keep the fibre.',
    foods: [
      'Apple',
      'Banana',
      'Blackberry',
      'Blueberry',
      'Cantaloupe',
      'Cherry',
      'Cherry tomato',
      'Guava',
      'Orange',
      'Peach',
      'Pear',
      'Pineapple',
      'Plum',
      'Raspberry',
      'Strawberry',
      'Watermelon',
    ],
  },
  {
    id: 'pro',
    name: 'PROTEIN',
    color: '#a3a3a3',
    min: 3,
    max: 5,
    servingCue: 'your palm',
    icon: 'palm',
    description:
      'Lean, organic, free-range, high-quality animal protein. Daily intake should be 1.5–2 grams per kilogram of body weight, based on basal metabolic rate, age, body mass, body composition, and training type, intensity and frequency.',
    foods: [
      'Basa',
      'Chicken breast',
      'Egg whites',
      'Turkey breast',
      'Tilapia',
      'Shrimp',
      'Salmon',
      'Tuna',
      'Seeds',
      'Nuts',
    ],
  },
  {
    id: 'fat',
    name: 'FAT',
    color: '#e6e6e6',
    min: 3,
    max: 4,
    servingCue: 'a teaspoon',
    icon: 'spoon',
    description:
      'Get fat from natural sources such as seafood and nuts. Choose poly- and monounsaturated fats over saturated fat. Eliminate trans fat.',
    foods: ['Avocado', 'Canola oil', 'Coconut oil', 'Flaxseed oil', 'Olive oil', 'Safflower oil', 'Seafood', 'Nuts'],
  },
  {
    id: 'grain',
    name: 'GRAINS',
    color: '#b8b8b8',
    min: 1,
    max: 2,
    servingCue: 'a closed fist',
    icon: 'fist',
    description:
      'Choose whole grains over refined ones, brown bread instead of white for instance. Experiment with gluten sensitivity, but keep in mind that most people digest and metabolise it very well.',
    foods: ['Whole grain bread', 'Whole grain pasta', 'Brown rice', 'Steel cut oats'],
  },
];

const fmtInt = (n: number) => Math.round(n).toLocaleString('en-US');

/**
 * Pure Mifflin-St Jeor, macro, water, and workout fueling calculator matching the
 * INZAN Nutrition Guidelines handbook specification.
 */
export function calculateInzanNutritionTargets(profile: InzanNutritionProfile): InzanNutritionResult {
  const typeInfo = INZAN_TRAINING_TYPE_MAP[profile.type] || INZAN_TRAINING_TYPE_MAP.res;
  const age = Number(profile.age);
  const ht = Number(profile.ht);
  const wt = Number(profile.wt);

  const valid =
    Number.isFinite(age) &&
    Number.isFinite(ht) &&
    Number.isFinite(wt) &&
    age >= 14 &&
    age <= 90 &&
    ht >= 120 &&
    ht <= 230 &&
    wt >= 35 &&
    wt <= 250;

  if (!valid) {
    return {
      valid: false,
      bmr: 0,
      activityFactor: 0,
      tdee: 0,
      kcal: 0,
      rawKcal: 0,
      floor: profile.sex === 'm' ? 1500 : 1200,
      raisedToFloor: false,
      kcalNote: 'Enter age, height and weight to see your targets.',
      gPerKg: 0,
      protein: 0,
      fat: 0,
      carb: 0,
      macros: [],
      waterLiters: 0,
      preWorkoutRatio: typeInfo.ratio,
      trainingTypeLabel: typeInfo.label,
      workoutRatios: typeInfo.workoutRatios,
      steps: [],
    };
  }

  const bmr = 10 * wt + 6.25 * ht - 5 * age + (profile.sex === 'm' ? 5 : -161);
  const intSpec = INZAN_INTENSITY_ADJ[profile.int] || INZAN_INTENSITY_ADJ.mod;
  const freqNum = Number(profile.freq) || 1.375;
  const activityFactor = freqNum + intSpec.adj;
  const tdee = bmr * activityFactor;
  const goalSpec = INZAN_GOAL_MAP[profile.goal] || INZAN_GOAL_MAP.keep;
  const floor = profile.sex === 'm' ? 1500 : 1200;
  const rawKcal = tdee * goalSpec.factor;
  const kcal = Math.max(floor, Math.round(rawKcal / 25) * 25);
  const raisedToFloor = rawKcal < floor;

  const gPerKg = Math.min(2, goalSpec.gPerKg + (profile.int === 'high' && goalSpec.gPerKg < 2 ? 0.1 : 0));
  const protein = Math.round(wt * gPerKg);
  const fat = Math.round((kcal * 0.2) / 9);
  const carb = Math.max(0, Math.round((kcal - protein * 4 - fat * 9) / 4));

  const rawMacros = [
    { key: 'c' as const, name: 'Carbohydrate', grams: carb, kcal: carb * 4, description: 'Mostly vegetables and fruit' },
    {
      key: 'p' as const,
      name: 'Protein',
      grams: protein,
      kcal: protein * 4,
      description: `${gPerKg.toFixed(1)} g per kg of body weight`,
    },
    { key: 'f' as const, name: 'Fat', grams: fat, kcal: fat * 9, description: 'Seafood, nuts, avocado, olive oil' },
  ];

  const totalMacroKcal = rawMacros.reduce((sum, item) => sum + item.kcal, 0) || 1;
  const macros: InzanMacroTarget[] = rawMacros.map((item) => ({
    ...item,
    percent: Math.round((item.kcal / totalMacroKcal) * 100),
  }));

  const waterLiters = Math.min(
    4,
    Math.max(3, Math.round((wt * 0.035 + (freqNum >= 1.55 ? 0.5 : 0.25)) * 4) / 4)
  );

  const freqLabel = INZAN_TRAINING_FREQ_OPTIONS.find((f) => f.value === profile.freq)?.shortLabel || '';

  const steps = [
    `Resting energy (Mifflin-St Jeor equation): ${fmtInt(bmr)} kcal`,
    `× activity factor ${Number(activityFactor.toFixed(3))} for ${freqLabel} sessions a week at ${intSpec.label} intensity = ${fmtInt(tdee)} kcal maintenance`,
    `× ${goalSpec.factor} for your goal, rounded to 25 = ${fmtInt(kcal)} kcal`,
    `Protein ${gPerKg.toFixed(1)} g × ${wt} kg = ${protein} g (guideline 1.5–2 g per kg)`,
    `Fat: 20% of calories ÷ 9 = ${fat} g`,
    `Carbohydrate: the remaining calories ÷ 4 = ${carb} g`,
  ];

  return {
    valid: true,
    bmr,
    activityFactor,
    tdee,
    kcal,
    rawKcal,
    floor,
    raisedToFloor,
    kcalNote: goalSpec.label + (raisedToFloor ? ' (raised to a safe minimum)' : ''),
    gPerKg,
    protein,
    fat,
    carb,
    macros,
    waterLiters,
    preWorkoutRatio: typeInfo.ratio,
    trainingTypeLabel: typeInfo.label,
    workoutRatios: typeInfo.workoutRatios,
    steps,
  };
}

/**
 * Formats the checked market list items grouped by the five nutrition categories.
 */
export function formatMarketListText(picks: Iterable<string>, clientName?: string): string {
  const pickedSet = new Set(picks);
  const who = String(clientName || '').trim();
  const header = who ? `Market list for ${who}\n\n` : 'Market list\n\n';
  const body = INZAN_FOOD_GROUPS.map((group) => {
    const items = group.foods.filter((food) => pickedSet.has(food));
    if (items.length === 0) return '';
    const heading = group.name[0] + group.name.slice(1).toLowerCase();
    return `${heading}\n${items.map((item) => `- ${item}`).join('\n')}`;
  })
    .filter(Boolean)
    .join('\n\n');

  return header + body;
}

/**
 * Derives optional profile overrides from an existing CRM/Member Client record and latest body metrics.
 */
export function buildProfileOverridesFromClient(
  client?: {
    name?: string;
    gender?: string;
    dateOfBirth?: string;
    age?: number;
  } | null,
  latestMetrics?: { weight?: number; height?: number } | null
): Partial<InzanNutritionProfile> {
  const overrides: Partial<InzanNutritionProfile> = {};
  if (!client && !latestMetrics) return overrides;

  if (client?.name?.trim()) {
    overrides.client = client.name.trim();
  }

  const genderStr = String(client?.gender || '').trim().toLowerCase();
  if (genderStr === 'female' || genderStr === 'f') {
    overrides.sex = 'f';
  } else if (genderStr === 'male' || genderStr === 'm') {
    overrides.sex = 'm';
  }

  let computedAge: number | undefined;
  if (typeof client?.age === 'number' && Number.isFinite(client.age)) {
    computedAge = Math.round(client.age);
  } else if (client?.dateOfBirth) {
    const dob = new Date(client.dateOfBirth);
    if (!Number.isNaN(dob.getTime())) {
      const now = new Date();
      let age = now.getFullYear() - dob.getFullYear();
      const monthDiff = now.getMonth() - dob.getMonth();
      if (monthDiff < 0 || (monthDiff === 0 && now.getDate() < dob.getDate())) {
        age -= 1;
      }
      computedAge = age;
    }
  }
  if (computedAge !== undefined && computedAge >= 14 && computedAge <= 90) {
    overrides.age = computedAge;
  }

  if (
    latestMetrics?.height !== undefined &&
    Number.isFinite(latestMetrics.height) &&
    latestMetrics.height >= 120 &&
    latestMetrics.height <= 230
  ) {
    overrides.ht = Math.round(latestMetrics.height);
  }

  if (
    latestMetrics?.weight !== undefined &&
    Number.isFinite(latestMetrics.weight) &&
    latestMetrics.weight >= 35 &&
    latestMetrics.weight <= 250
  ) {
    overrides.wt = Math.round(latestMetrics.weight * 2) / 2;
  }

  return overrides;
}
