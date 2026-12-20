export interface WorkoutSectionGroup {
  index: number;
  title: string;
  exercises: any[];
}

export interface GuardedWorkoutView {
  sections: WorkoutSectionGroup[];
  visibleSections: WorkoutSectionGroup[];
  lockedSections: WorkoutSectionGroup[];
  unlockedCount: number;
  totalSections: number;
  isFullyUnlocked: boolean;
}

const DEFAULT_BLOCK_TITLES = [
  'Section 1: Warm-Up & Primer',
  'Section 2: Main Block',
  'Section 3: Strength / Accessory',
  'Section 4: Conditioning / Finisher',
];

/**
 * Splits a workout's exercises into progressive sections for Workout Guard.
 * If exercises specify `.section` or `.blockName`, groups by that label while preserving order.
 */
export function groupWorkoutSections(exercises: any[]): WorkoutSectionGroup[] {
  if (!Array.isArray(exercises) || exercises.length === 0) {
    return [];
  }

  const hasExplicitSections = exercises.some(
    (ex) => typeof ex?.section === 'string' && ex.section.trim() !== '' ||
      typeof ex?.blockName === 'string' && ex.blockName.trim() !== ''
  );

  if (hasExplicitSections) {
    const groups = new Map<string, any[]>();
    for (const ex of exercises) {
      const label =
        (typeof ex?.section === 'string' && ex.section.trim()) ||
        (typeof ex?.blockName === 'string' && ex.blockName.trim()) ||
        'Main Workout';
      const list = groups.get(label) || [];
      list.push(ex);
      groups.set(label, list);
    }
    return Array.from(groups.entries()).map(([title, items], idx) => ({
      index: idx,
      title,
      exercises: items,
    }));
  }

  const chunkSize = exercises.length <= 3 ? 1 : 2;
  const sections: WorkoutSectionGroup[] = [];
  for (let i = 0; i < exercises.length; i += chunkSize) {
    const secIdx = sections.length;
    const title =
      exercises.length <= 3
        ? `Section ${secIdx + 1}`
        : DEFAULT_BLOCK_TITLES[secIdx] || `Section ${secIdx + 1}`;
    sections.push({
      index: secIdx,
      title,
      exercises: exercises.slice(i, i + chunkSize),
    });
  }
  return sections;
}

/**
 * Enforces strict section-by-section hiding when Workout Guard is enabled.
 */
export function getGuardedWorkoutSections(
  exercises: any[],
  unlockedCount: number,
  guardEnabled: boolean
): GuardedWorkoutView {
  const sections = groupWorkoutSections(exercises);
  const totalSections = sections.length;

  if (totalSections === 0) {
    return {
      sections: [],
      visibleSections: [],
      lockedSections: [],
      unlockedCount: 0,
      totalSections: 0,
      isFullyUnlocked: true,
    };
  }

  if (!guardEnabled) {
    return {
      sections,
      visibleSections: sections,
      lockedSections: [],
      unlockedCount: totalSections,
      totalSections,
      isFullyUnlocked: true,
    };
  }

  const requested = Number.isFinite(unlockedCount) ? Math.floor(unlockedCount) : 1;
  const clamped = Math.min(Math.max(1, requested), totalSections);
  const visibleSections = sections.slice(0, clamped);
  const lockedSections = sections.slice(clamped);

  return {
    sections,
    visibleSections,
    lockedSections,
    unlockedCount: clamped,
    totalSections,
    isFullyUnlocked: lockedSections.length === 0,
  };
}

export async function enableNativeScreenPrivacy(): Promise<void> {
  try {
    const plugin = (window as any)?.Capacitor?.Plugins?.PrivacyScreen;
    if (plugin && typeof plugin.enable === 'function') {
      await plugin.enable();
    }
  } catch {
    // Safe no-op on web or when plugin is unavailable
  }
}

export async function disableNativeScreenPrivacy(): Promise<void> {
  try {
    const plugin = (window as any)?.Capacitor?.Plugins?.PrivacyScreen;
    if (plugin && typeof plugin.disable === 'function') {
      await plugin.disable();
    }
  } catch {
    // Safe no-op on web or when plugin is unavailable
  }
}
