/**
 * Strike Gym Official Weekly Schedules
 * Source of truth for Maxim, Mivida, and Impact branches.
 * Strictly isolated for the Strike gym tenant.
 * Split into independent sessions for regular vs. pro tiers (15 spots each).
 */

import { toCanonicalTier, CanonicalTier, MemberCategory } from '../utils/memberCategories.js';

export interface StrikeScheduleSlot {
  dayOfWeek: 0 | 1 | 2 | 3 | 4 | 5 | 6; // 0 = Sunday, 1 = Monday, ..., 6 = Saturday
  dayName: 'SUN' | 'MON' | 'TUE' | 'WED' | 'THU' | 'FRI' | 'SAT';
  startTime: string; // "17:00", "18:00", "19:00", "20:00", "21:00"
  endTime: string;   // "18:00", "19:00", "20:00", "21:00", "22:00"
  timeDisplay: string; // "5:00 PM", "6:00 PM", etc.
  className: string;
  tier: MemberCategory;
  allowedTiers: string[];
  capacity: number;
  category: 'Kids' | 'Juniors' | 'Adults';
}

export interface StrikeBranchSchedule {
  branchId: 'maxim' | 'mivida' | 'impact';
  branchName: string;
  title: string;
  displayName: string;
  slots: StrikeScheduleSlot[];
}

function buildKidsProgramSlots(
  dayOfWeek: StrikeScheduleSlot['dayOfWeek'],
  dayName: StrikeScheduleSlot['dayName'],
  startTime: string,
  endTime: string,
  timeDisplay: string,
  branchSuffix = ''
): StrikeScheduleSlot[] {
  const sfx = branchSuffix ? ` (${branchSuffix})` : '';
  return [
    { dayOfWeek, dayName, startTime, endTime, timeDisplay, className: `Kids Welcome Boxing${sfx}`, tier: 'Kids Welcome', allowedTiers: ['Kids Welcome'], capacity: 15, category: 'Kids' },
    { dayOfWeek, dayName, startTime, endTime, timeDisplay, className: `Kids Boxing${sfx}`, tier: 'Kids Only', allowedTiers: ['Kids Only'], capacity: 15, category: 'Kids' },
    { dayOfWeek, dayName, startTime, endTime, timeDisplay, className: `Kids Pro Boxing${sfx}`, tier: 'Kids Pro', allowedTiers: ['Kids Pro'], capacity: 15, category: 'Kids' },
    { dayOfWeek, dayName, startTime, endTime, timeDisplay, className: `Kids Fighter Boxing${sfx}`, tier: 'Kids Fighter', allowedTiers: ['Kids Fighter'], capacity: 15, category: 'Kids' },
  ];
}

function buildJuniorsProgramSlots(
  dayOfWeek: StrikeScheduleSlot['dayOfWeek'],
  dayName: StrikeScheduleSlot['dayName'],
  startTime: string,
  endTime: string,
  timeDisplay: string,
  branchSuffix = ''
): StrikeScheduleSlot[] {
  const sfx = branchSuffix ? ` (${branchSuffix})` : '';
  return [
    { dayOfWeek, dayName, startTime, endTime, timeDisplay, className: `Junior Welcome Boxing${sfx}`, tier: 'Junior Welcome', allowedTiers: ['Junior Welcome'], capacity: 15, category: 'Juniors' },
    { dayOfWeek, dayName, startTime, endTime, timeDisplay, className: `Juniors Boxing${sfx}`, tier: 'Junior Only', allowedTiers: ['Junior Only'], capacity: 15, category: 'Juniors' },
    { dayOfWeek, dayName, startTime, endTime, timeDisplay, className: `Juniors Pro Boxing${sfx}`, tier: 'Junior Pro', allowedTiers: ['Junior Pro'], capacity: 15, category: 'Juniors' },
    { dayOfWeek, dayName, startTime, endTime, timeDisplay, className: `Junior Fighter Boxing${sfx}`, tier: 'Junior Fighter', allowedTiers: ['Junior Fighter'], capacity: 15, category: 'Juniors' },
  ];
}

export const STRIKE_SCHEDULES: Record<'maxim' | 'mivida' | 'impact', StrikeBranchSchedule> = {
  maxim: {
    branchId: 'maxim',
    branchName: 'Maxim Compound',
    title: 'STRIKE MAXIM SCHEDULE',
    displayName: 'Maxim Branch',
    slots: [
      // ── Sunday (0) ──
      ...buildKidsProgramSlots(0, 'SUN', '17:00', '18:00', '5:00 PM'),
      ...buildJuniorsProgramSlots(0, 'SUN', '18:00', '19:00', '6:00 PM'),
      { dayOfWeek: 0, dayName: 'SUN', startTime: '20:00', endTime: '21:00', timeDisplay: '8:00 PM', className: 'Adult Boxing & Conditioning', tier: 'Adults', allowedTiers: ['Adults'], capacity: 20, category: 'Adults' },
      { dayOfWeek: 0, dayName: 'SUN', startTime: '21:00', endTime: '22:00', timeDisplay: '9:00 PM', className: 'Adult Boxing & Conditioning', tier: 'Adults', allowedTiers: ['Adults'], capacity: 20, category: 'Adults' },

      // ── Monday (1) ──
      ...buildKidsProgramSlots(1, 'MON', '18:00', '19:00', '6:00 PM'),
      ...buildJuniorsProgramSlots(1, 'MON', '19:00', '20:00', '7:00 PM'),
      { dayOfWeek: 1, dayName: 'MON', startTime: '20:00', endTime: '21:00', timeDisplay: '8:00 PM', className: 'Adult Boxing & Conditioning', tier: 'Adults', allowedTiers: ['Adults'], capacity: 20, category: 'Adults' },
      { dayOfWeek: 1, dayName: 'MON', startTime: '21:00', endTime: '22:00', timeDisplay: '9:00 PM', className: 'Adult Boxing & Conditioning', tier: 'Adults', allowedTiers: ['Adults'], capacity: 20, category: 'Adults' },

      // ── Tuesday (2) ──
      ...buildKidsProgramSlots(2, 'TUE', '17:00', '18:00', '5:00 PM'),
      ...buildJuniorsProgramSlots(2, 'TUE', '18:00', '19:00', '6:00 PM'),
      { dayOfWeek: 2, dayName: 'TUE', startTime: '20:00', endTime: '21:00', timeDisplay: '8:00 PM', className: 'Adult Boxing & Conditioning', tier: 'Adults', allowedTiers: ['Adults'], capacity: 20, category: 'Adults' },
      { dayOfWeek: 2, dayName: 'TUE', startTime: '21:00', endTime: '22:00', timeDisplay: '9:00 PM', className: 'Adult Boxing & Conditioning', tier: 'Adults', allowedTiers: ['Adults'], capacity: 20, category: 'Adults' },

      // ── Wednesday (3) ──
      ...buildKidsProgramSlots(3, 'WED', '18:00', '19:00', '6:00 PM'),
      ...buildJuniorsProgramSlots(3, 'WED', '19:00', '20:00', '7:00 PM'),
      { dayOfWeek: 3, dayName: 'WED', startTime: '20:00', endTime: '21:00', timeDisplay: '8:00 PM', className: 'Adult Boxing & Conditioning', tier: 'Adults', allowedTiers: ['Adults'], capacity: 20, category: 'Adults' },
      { dayOfWeek: 3, dayName: 'WED', startTime: '21:00', endTime: '22:00', timeDisplay: '9:00 PM', className: 'Adult Boxing & Conditioning', tier: 'Adults', allowedTiers: ['Adults'], capacity: 20, category: 'Adults' },

      // ── Thursday (4) ──
      ...buildKidsProgramSlots(4, 'THU', '17:00', '18:00', '5:00 PM'),
      ...buildJuniorsProgramSlots(4, 'THU', '18:00', '19:00', '6:00 PM'),
      { dayOfWeek: 4, dayName: 'THU', startTime: '20:00', endTime: '21:00', timeDisplay: '8:00 PM', className: 'Adult Boxing & Conditioning', tier: 'Adults', allowedTiers: ['Adults'], capacity: 20, category: 'Adults' },
      { dayOfWeek: 4, dayName: 'THU', startTime: '21:00', endTime: '22:00', timeDisplay: '9:00 PM', className: 'Adult Boxing & Conditioning', tier: 'Adults', allowedTiers: ['Adults'], capacity: 20, category: 'Adults' },

      // Friday (5): OFF

      // ── Saturday (6) ──
      ...buildKidsProgramSlots(6, 'SAT', '18:00', '19:00', '6:00 PM'),
      ...buildJuniorsProgramSlots(6, 'SAT', '19:00', '20:00', '7:00 PM'),
      { dayOfWeek: 6, dayName: 'SAT', startTime: '20:00', endTime: '21:00', timeDisplay: '8:00 PM', className: 'Adult Boxing & Conditioning', tier: 'Adults', allowedTiers: ['Adults'], capacity: 20, category: 'Adults' },
      { dayOfWeek: 6, dayName: 'SAT', startTime: '21:00', endTime: '22:00', timeDisplay: '9:00 PM', className: 'Adult Boxing & Conditioning', tier: 'Adults', allowedTiers: ['Adults'], capacity: 20, category: 'Adults' }
    ]
  },

  impact: {
    branchId: 'impact',
    branchName: 'Impact by Strike',
    title: 'IMPACT BY STRIKE SCHEDULE',
    displayName: 'Impact by Strike',
    slots: [
      // ── Sunday (0) ──
      { dayOfWeek: 0, dayName: 'SUN', startTime: '19:00', endTime: '20:00', timeDisplay: '7:00 PM', className: 'Adult Boxing (Impact)', tier: 'Adults', allowedTiers: ['Adults'], capacity: 20, category: 'Adults' },
      { dayOfWeek: 0, dayName: 'SUN', startTime: '20:00', endTime: '21:00', timeDisplay: '8:00 PM', className: 'Adult Boxing (Impact)', tier: 'Adults', allowedTiers: ['Adults'], capacity: 20, category: 'Adults' },

      // ── Monday (1) ──
      { dayOfWeek: 1, dayName: 'MON', startTime: '20:00', endTime: '21:00', timeDisplay: '8:00 PM', className: 'Adult Boxing (Impact)', tier: 'Adults', allowedTiers: ['Adults'], capacity: 20, category: 'Adults' },
      { dayOfWeek: 1, dayName: 'MON', startTime: '21:00', endTime: '22:00', timeDisplay: '9:00 PM', className: 'Adult Boxing (Impact)', tier: 'Adults', allowedTiers: ['Adults'], capacity: 20, category: 'Adults' },

      // ── Tuesday (2) ──
      { dayOfWeek: 2, dayName: 'TUE', startTime: '19:00', endTime: '20:00', timeDisplay: '7:00 PM', className: 'Adult Boxing (Impact)', tier: 'Adults', allowedTiers: ['Adults'], capacity: 20, category: 'Adults' },
      { dayOfWeek: 2, dayName: 'TUE', startTime: '20:00', endTime: '21:00', timeDisplay: '8:00 PM', className: 'Adult Boxing (Impact)', tier: 'Adults', allowedTiers: ['Adults'], capacity: 20, category: 'Adults' },

      // ── Wednesday (3) ──
      { dayOfWeek: 3, dayName: 'WED', startTime: '20:00', endTime: '21:00', timeDisplay: '8:00 PM', className: 'Adult Boxing (Impact)', tier: 'Adults', allowedTiers: ['Adults'], capacity: 20, category: 'Adults' },
      { dayOfWeek: 3, dayName: 'WED', startTime: '21:00', endTime: '22:00', timeDisplay: '9:00 PM', className: 'Adult Boxing (Impact)', tier: 'Adults', allowedTiers: ['Adults'], capacity: 20, category: 'Adults' },

      // Thursday (4): OFF

      // ── Friday (5) ──
      { dayOfWeek: 5, dayName: 'FRI', startTime: '19:00', endTime: '20:00', timeDisplay: '7:00 PM', className: 'Adult Boxing (Impact)', tier: 'Adults', allowedTiers: ['Adults'], capacity: 20, category: 'Adults' },
      { dayOfWeek: 5, dayName: 'FRI', startTime: '20:00', endTime: '21:00', timeDisplay: '8:00 PM', className: 'Adult Boxing (Impact)', tier: 'Adults', allowedTiers: ['Adults'], capacity: 20, category: 'Adults' },

      // ── Saturday (6) ──
      { dayOfWeek: 6, dayName: 'SAT', startTime: '20:00', endTime: '21:00', timeDisplay: '8:00 PM', className: 'Adult Boxing (Impact)', tier: 'Adults', allowedTiers: ['Adults'], capacity: 20, category: 'Adults' },
      { dayOfWeek: 6, dayName: 'SAT', startTime: '21:00', endTime: '22:00', timeDisplay: '9:00 PM', className: 'Adult Boxing (Impact)', tier: 'Adults', allowedTiers: ['Adults'], capacity: 20, category: 'Adults' }
    ]
  },

  mivida: {
    branchId: 'mivida',
    branchName: 'Mivida Compound',
    title: 'STRIKE MIVIDA SCHEDULE',
    displayName: 'Mivida Branch',
    slots: [
      // ── Sunday (0) ──
      { dayOfWeek: 0, dayName: 'SUN', startTime: '20:00', endTime: '21:00', timeDisplay: '8:00 PM', className: 'Adult Boxing (Mivida)', tier: 'Adults', allowedTiers: ['Adults'], capacity: 20, category: 'Adults' },

      // ── Monday (1) ──
      ...buildKidsProgramSlots(1, 'MON', '17:00', '18:00', '5:00 PM', 'Mivida'),
      ...buildJuniorsProgramSlots(1, 'MON', '18:00', '19:00', '6:00 PM', 'Mivida'),
      { dayOfWeek: 1, dayName: 'MON', startTime: '20:00', endTime: '21:00', timeDisplay: '8:00 PM', className: 'Adult Boxing (Mivida)', tier: 'Adults', allowedTiers: ['Adults'], capacity: 20, category: 'Adults' },

      // ── Tuesday (2) ──
      { dayOfWeek: 2, dayName: 'TUE', startTime: '20:00', endTime: '21:00', timeDisplay: '8:00 PM', className: 'Adult Boxing (Mivida)', tier: 'Adults', allowedTiers: ['Adults'], capacity: 20, category: 'Adults' },

      // ── Wednesday (3) ──
      ...buildKidsProgramSlots(3, 'WED', '17:00', '18:00', '5:00 PM', 'Mivida'),
      ...buildJuniorsProgramSlots(3, 'WED', '18:00', '19:00', '6:00 PM', 'Mivida'),
      { dayOfWeek: 3, dayName: 'WED', startTime: '20:00', endTime: '21:00', timeDisplay: '8:00 PM', className: 'Adult Boxing (Mivida)', tier: 'Adults', allowedTiers: ['Adults'], capacity: 20, category: 'Adults' },

      // ── Saturday (6) ──
      ...buildKidsProgramSlots(6, 'SAT', '17:00', '18:00', '5:00 PM', 'Mivida'),
      ...buildJuniorsProgramSlots(6, 'SAT', '18:00', '19:00', '6:00 PM', 'Mivida')
    ]
  }
};

/**
 * Generates concrete class schedule objects for a given date range (e.g. next 60 days).
 * Deterministically generates independent sessions with dedicated 15-capacity pools.
 */
export function generateStrikeClassesForDateRange(
  startDate: Date,
  daysCount: number = 45,
  targetBranch?: 'maxim' | 'mivida' | 'impact'
): Array<any> {
  const generated: any[] = [];
  const branchKeys: Array<'maxim' | 'mivida' | 'impact'> = targetBranch 
    ? [targetBranch] 
    : ['maxim', 'mivida', 'impact'];

  for (let d = 0; d < daysCount; d++) {
    const current = new Date(startDate.getTime());
    current.setDate(current.getDate() + d);
    const dayOfWeek = current.getDay() as 0 | 1 | 2 | 3 | 4 | 5 | 6;
    const year = current.getFullYear();
    const month = String(current.getMonth() + 1).padStart(2, '0');
    const day = String(current.getDate()).padStart(2, '0');
    const dateStr = `${year}-${month}-${day}`;

    for (const key of branchKeys) {
      const branchSchedule = STRIKE_SCHEDULES[key];
      const matchingSlots = branchSchedule.slots.filter(s => s.dayOfWeek === dayOfWeek);

      for (const slot of matchingSlots) {
        const startIso = `${dateStr}T${slot.startTime}:00`;
        const endIso = `${dateStr}T${slot.endTime}:00`;
        const canonicalTiers: CanonicalTier[] = slot.allowedTiers.map(toCanonicalTier);
        // Deterministic ID includes tier slug (preserving legacy 'junioradvanced' ID for JUNIORS_PRO)
        const tierSlug = (slot.tier || '').toLowerCase().replace(/[^a-z0-9]/g, '');
        const idTierSlug = canonicalTiers[0] === 'JUNIORS_PRO' ? 'junioradvanced' : tierSlug;
        const id = `strike_${key}_${dateStr}_${slot.startTime.replace(':', '')}_${idTierSlug}`;

        generated.push({
          id,
          name: slot.className,
          title: slot.className,
          className: slot.className,
          branch: branchSchedule.branchName,
          branch_id: key === 'impact' ? 'impact' : key === 'mivida' ? 'strike_mivida' : 'strike_maxim',
          branchId: key === 'impact' ? 'impact' : key === 'mivida' ? 'strike_mivida' : 'strike_maxim',
          date: dateStr,
          time: `${slot.timeDisplay} - ${slot.endTime.startsWith('22') ? '10:00 PM' : slot.endTime.startsWith('21') ? '9:00 PM' : slot.endTime.startsWith('20') ? '8:00 PM' : slot.endTime.startsWith('19') ? '7:00 PM' : '6:00 PM'}`,
          startTime: startIso,
          endTime: endIso,
          tier: slot.tier,
          allowedTiers: slot.allowedTiers,
          allowed_tiers: canonicalTiers,
          category: slot.category,
          type: 'Class',
          status: 'active',
          capacity: slot.capacity,
          bookedSpots: 0,
          cutoffMinutes: 60,
          attendees: [],
          waitlist: [],
          coachName: 'Strike Team',
          instructorName: 'Strike Team',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        });
      }
    }
  }

  return generated;
}
