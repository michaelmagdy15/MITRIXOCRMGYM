export type GuestGender = 'male' | 'female';
export type GuestWorkoutGoal = 'strength' | 'conditioning' | 'mobility' | 'fat_loss';
export type GuestWorkoutLocation = 'home' | 'travel_hotel';

export interface GuestWorkoutInput {
  gender: GuestGender;
  goal: GuestWorkoutGoal;
  durationMin: 20 | 30 | 45;
  location: GuestWorkoutLocation;
}

export interface GuestWorkoutExercise {
  name: string;
  setsReps: string;
  rest: string;
  cue: string;
}

export interface GuestWorkoutBlock {
  blockCode: string;
  title: string;
  durationLabel: string;
  exercises: GuestWorkoutExercise[];
}

export interface GuestWorkoutPlan {
  headline: string;
  subtitle: string;
  blocks: GuestWorkoutBlock[];
  coachingNote: string;
}

/**
 * Pure algorithmic home / travel workout generator for INZAN Guest & Non-Member retention.
 * Structured around INZAN Brand Book voice: calm, precise, intentional, no hype language.
 */
export function generateInzanGuestWorkout(input: GuestWorkoutInput): GuestWorkoutPlan {
  const { gender, goal, durationMin, location } = input;
  const setsCount = durationMin === 20 ? 3 : durationMin === 30 ? 4 : 5;
  const isTravel = location === 'travel_hotel';

  const warmup: GuestWorkoutExercise[] = [
    {
      name: 'Thoracic Open-Book Rotation',
      setsReps: '2 × 8 per side',
      rest: '30s',
      cue: 'Move smoothly through end-range without forcing the shoulder.',
    },
    {
      name: 'World’s Greatest Stretch',
      setsReps: '2 × 5 per side',
      rest: '30s',
      cue: 'Square the hips before rotating toward the lead knee.',
    },
    {
      name: isTravel ? 'Hotel Doorway Scapular Slide' : 'Prone Y-T-W Activation',
      setsReps: '2 × 10 slow',
      rest: '30s',
      cue: 'Keep ribs stacked down over the pelvis.',
    },
  ];

  const mainByGoal: Record<GuestWorkoutGoal, GuestWorkoutExercise[]> = {
    strength: [
      {
        name: gender === 'female' ? 'Single-Leg Glute Bridge Hold + Tempo March' : 'Tempo Bulgarian Split Squat',
        setsReps: `${setsCount} × 10 per side [3-1-1 tempo]`,
        rest: '60s',
        cue: 'Control the 3-second lowering phase; drive through full foot.',
      },
      {
        name: isTravel ? 'Elevated Hand Tempo Push-Up' : 'Deficit Push-Up',
        setsReps: `${setsCount} × ${gender === 'female' ? '8–12' : '12–16'} controlled`,
        rest: '60s',
        cue: 'Elbows at 45°; maintain a straight torso line from ear to heel.',
      },
      {
        name: 'Inverted Towel / Backpack Row [or Prone Floor Pull]',
        setsReps: `${setsCount} × 12 with 2s pause`,
        rest: '45s',
        cue: 'Initiate every repetition by setting the shoulder blades back and down.',
      },
    ],
    conditioning: [
      {
        name: 'Alternating Reverse Lunge to Knee Drive',
        setsReps: `${setsCount} × 40s work`,
        rest: '20s',
        cue: 'Crisp posture, light foot contact, rhythmic nasal breathing.',
      },
      {
        name: 'Slow Mountain Climber into Plank Hold',
        setsReps: `${setsCount} × 40s work`,
        rest: '20s',
        cue: 'Keep hips quiet; avoid bouncing at the lower back.',
      },
      {
        name: isTravel ? 'Shadow-Box Footwork & Lateral Shuffle' : 'Skater Bound with Stick Landing',
        setsReps: `${setsCount} × 40s work`,
        rest: '20s',
        cue: 'Absorb softly into each hip before redirecting.',
      },
    ],
    mobility: [
      {
        name: '90/90 Hip Switch Flow',
        setsReps: `${setsCount} × 8 transitions`,
        rest: '30s',
        cue: 'Stay tall through the spine as knees sweep smoothly across.',
      },
      {
        name: 'Deep Squat Pry + Thoracic Reach',
        setsReps: `${setsCount} × 6 per side`,
        rest: '45s',
        cue: 'Heels rooted flat; push knee outward with opposite elbow.',
      },
      {
        name: 'Jefferson Bodyweight Curl [Slow Segmental Roll]',
        setsReps: `${setsCount} × 5 slow`,
        rest: '30s',
        cue: 'Articulate one vertebra at a time with relaxed neck.',
      },
    ],
    fat_loss: [
      {
        name: 'Squat to Calf Raise Complex',
        setsReps: `${setsCount} × 15 controlled`,
        rest: '30s',
        cue: 'Full depth squat followed by clean balance at the top.',
      },
      {
        name: 'Walkout Inchworm + Shoulder Tap',
        setsReps: `${setsCount} × 10 reps`,
        rest: '30s',
        cue: 'Brace midsection tightly before lifting either hand.',
      },
      {
        name: 'Step-Back Burpee [No Jump / Controlled]',
        setsReps: `${setsCount} × 10–12 reps`,
        rest: '45s',
        cue: 'Clean mechanics over speed; finish tall on every rep.',
      },
    ],
  };

  const finisher: GuestWorkoutExercise[] = [
    {
      name: goal === 'mobility' ? 'Box Breathing Floor Recovery' : 'Hollow Body / Dead-Bug Hold',
      setsReps: `${durationMin === 45 ? 4 : 3} × 30s`,
      rest: '30s',
      cue: 'Lower back stays gently pressed into the floor throughout.',
    },
    {
      name: 'Side Plank Isometric Hold',
      setsReps: '2 × 30s per side',
      rest: '20s',
      cue: 'Stack ribs directly above hips; quiet steady breath.',
    },
  ];

  const cooldown: GuestWorkoutExercise[] = [
    {
      name: '90-Second Parasympathetic Down-Regulation',
      setsReps: '1 × 90s [4s inhale · 6s exhale]',
      rest: '—',
      cue: 'Lower heart rate deliberately before stepping off the mat.',
    },
  ];

  return {
    headline: `${goal.replace('_', ' ').toUpperCase()} · ${durationMin} MIN`,
    subtitle: `${isTravel ? 'Travel / Hotel Suite' : 'Home Space'} Protocol · Zero Equipment Required`,
    blocks: [
      { blockCode: '01', title: 'PREPARATION & MOBILITY', durationLabel: '4 MIN', exercises: warmup },
      { blockCode: '02', title: 'PRIMARY BLOCK', durationLabel: `${durationMin - 10} MIN`, exercises: mainByGoal[goal] },
      { blockCode: '03', title: 'CORE & CONTROL', durationLabel: '4 MIN', exercises: finisher },
      { blockCode: '04', title: 'RECOVERY', durationLabel: '2 MIN', exercises: cooldown },
    ],
    coachingNote:
      'Train consistently. Recover intentionally. Consistency is built in the mind as much as on the floor.',
  };
}
