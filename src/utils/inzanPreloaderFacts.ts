export interface InzanPreloaderFact {
  tag: string;
  title: string;
  text: string;
}

export const INZAN_PRELOADER_MIN_HOLD_MS = 5500;
export const INZAN_PRELOADER_DECK_KEY = 'inzan_preloader_deck_v1';

/**
 * 36 hyphen-free Brandbook & fitness science insights shown on INZAN launch.
 */
export const INZAN_PRELOADER_FACTS: readonly InzanPreloaderFact[] = [
  { tag: 'PHILOSOPHY', title: 'TO EACH THEIR OWN.', text: 'What we do is fitness, but we are not defining it. To each their own.' },
  { tag: 'THE SPACE', title: 'TWELVE ZONES.', text: 'Three thousand square meters and twelve zones built for beginners and elite athletes alike.' },
  { tag: 'RECOVERY', title: 'REST BUILDS STRENGTH.', text: 'Muscles rebuild during rest. Recovery is where strength actually happens.' },
  { tag: 'CONSISTENCY', title: 'DISCIPLINE WINS.', text: 'Long term discipline always outperforms short term intensity.' },
  { tag: 'PRECISION', title: 'EVERY REP COUNTS.', text: 'Every movement, program, and coaching cue has a purpose.' },
  { tag: 'WELLNESS', title: 'INTENTIONAL RECOVERY.', text: 'Train consistently. Recover intentionally.' },
  { tag: 'MINDSET', title: 'BUILT IN THE MIND.', text: 'Consistency is built in the mind as much as on the floor.' },
  { tag: 'LONGEVITY', title: 'STRENGTH FOR DECADES.', text: 'Regular strength training protects your joints, bones, and metabolism for decades.' },
  { tag: 'STANDARDS', title: 'CAPPED CLASSES.', text: 'We cap class sizes so every athlete receives real coaching attention.' },
  { tag: 'COACHING', title: 'BUILT AROUND YOU.', text: 'Every program starts with understanding the person in front of us.' },
  { tag: 'NUTRITION', title: 'FUEL NOT DIETS.', text: 'Good nutrition supports training and recovery without diet culture.' },
  { tag: 'HYDRATION', title: 'STAY HYDRATED.', text: 'Even mild dehydration can noticeably reduce strength, focus, and endurance.' },
  { tag: 'SLEEP', title: 'REPAIR OVERNIGHT.', text: 'Deep sleep releases the majority of the hormones responsible for tissue repair.' },
  { tag: 'MOBILITY', title: 'PREPARE YOUR JOINTS.', text: 'Five minutes of joint preparation before lifting improves range and control.' },
  { tag: 'STRENGTH', title: 'STEADY PROGRESSION.', text: 'Small, steady increases in load build far stronger bodies than sudden spikes.' },
  { tag: 'BREATHING', title: 'CONTROLLED BREATH.', text: 'Controlled nasal breathing between sets lowers your heart rate faster.' },
  { tag: 'PROTEIN', title: 'EVEN SYNTHESIS.', text: 'Spreading protein intake evenly across meals supports steady muscle synthesis.' },
  { tag: 'CONDITIONING', title: 'AEROBIC ENGINE.', text: 'Low intensity aerobic work builds the engine that powers faster recovery.' },
  { tag: 'FORM', title: 'CLEAN TECHNIQUE.', text: 'Clean technique under lighter load beats heavy weight with poor control.' },
  { tag: 'WARMUP', title: 'WARM BEFORE LOAD.', text: 'Raising muscle temperature before training improves power output and coordination.' },
  { tag: 'BALANCE', title: 'EQUAL SIDES.', text: 'Training both sides independently helps reveal and correct hidden strength gaps.' },
  { tag: 'REST', title: 'EARN YOUR RECOVERY.', text: 'Rest days are part of the program, not a break from progress.' },
  { tag: 'TEMPO', title: 'OWN THE DESCENT.', text: 'Slowing down the lowering phase of a lift increases tendon resilience.' },
  { tag: 'POSTURE', title: 'STRONG CENTER.', text: 'Core stability transfers force safely from the ground through every movement.' },
  { tag: 'ENERGY', title: 'FUEL THE WORK.', text: 'Carbohydrates remain the primary fuel source for explosive athletic effort.' },
  { tag: 'GRIP', title: 'BUILT TO LAST.', text: 'Grip strength is one of the strongest predictors of healthy aging.' },
  { tag: 'FOCUS', title: 'INTENTIONAL HOURS.', text: 'One intentional session beats three distracted hours on the floor.' },
  { tag: 'WALKING', title: 'KEEP MOVING.', text: 'Daily walking improves blood flow and helps clear soreness after heavy days.' },
  { tag: 'BONE HEALTH', title: 'DENSE AND RESILIENT.', text: 'Loaded movement signals your bones to stay dense and resilient over time.' },
  { tag: 'PATIENCE', title: 'RESPECT THE TIMELINE.', text: 'Tendons and ligaments adapt more slowly than muscles. Respect the timeline.' },
  { tag: 'METHOD', title: 'ONE SYSTEM.', text: 'Assessment, nutrition counseling, and mind management work best as one system.' },
  { tag: 'HEART HEALTH', title: 'EFFICIENT ENGINE.', text: 'A lower resting heart rate is a classic sign of an efficient cardiovascular system.' },
  { tag: 'REHAB', title: 'MOVE PAIN FREE.', text: 'Pain free movement is the foundation of sustainable athletic performance.' },
  { tag: 'COMMUNITY', title: 'RESPECT THE SPACE.', text: 'Respect for your coaches, your space, and your fellow members sets the standard.' },
  { tag: 'PROGRESS', title: 'TRACK EVERY LIFT.', text: 'Tracking your lifts turns guesswork into measurable progress.' },
  { tag: 'INZAN', title: 'INZAN ATHLETICS.', text: 'Focused.' },
];

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function shuffleInzanDeck(length: number, rng: () => number = Math.random): number[] {
  const order = Array.from({ length }, (_, idx) => idx);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = order[i];
    order[i] = order[j];
    order[j] = tmp;
  }
  return order;
}

/**
 * Picks the next non-repeating INZAN preloader fact using a persisted Fisher-Yates deck.
 */
export function pickNextInzanPreloaderFact(
  storage?: StorageLike | null,
  rng: () => number = Math.random,
): { fact: InzanPreloaderFact; index: number; position: number; total: number } {
  const total = INZAN_PRELOADER_FACTS.length;
  let order: number[] = [];
  let pos = 0;

  if (storage) {
    try {
      const raw = storage.getItem(INZAN_PRELOADER_DECK_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (
          Array.isArray(parsed?.order) &&
          parsed.order.length === total &&
          typeof parsed.pos === 'number'
        ) {
          order = parsed.order;
          pos = parsed.pos;
        }
      }
    } catch {
      order = [];
      pos = 0;
    }
  }

  if (order.length !== total || pos >= total || pos < 0) {
    order = shuffleInzanDeck(total, rng);
    pos = 0;
  }

  const factIndex = order[pos] ?? 0;
  const nextPos = pos + 1;

  if (storage) {
    try {
      storage.setItem(INZAN_PRELOADER_DECK_KEY, JSON.stringify({ order, pos: nextPos }));
    } catch {
      // Ignore storage quota / private-browsing failures
    }
  }

  return {
    fact: INZAN_PRELOADER_FACTS[factIndex]!,
    index: factIndex,
    position: nextPos,
    total,
  };
}
