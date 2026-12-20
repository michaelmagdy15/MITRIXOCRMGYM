import assert from 'node:assert/strict';
import { FULL_EXERCISE_CATALOG } from '../data/exerciseLibraryData';
import { DEFAULT_INZAN_FLOOR_STATIONS } from '../data/inzanGymFloorPlan';
import { findExercisesForStation, findStationsForExercise } from './floorPlanMatcher';

// 1. Station -> Exercises: Cable Crossover Tower returns Cable exercises
{
  const cableStation = DEFAULT_INZAN_FLOOR_STATIONS.find((s) => s.id === 'st_cable_crossover')!;
  const exercises = findExercisesForStation(cableStation, FULL_EXERCISE_CATALOG);
  assert.ok(exercises.length > 0, 'Expected Cable Crossover Tower to match exercises');
  assert.ok(
    exercises.some((ex) => ex.equipment === 'Cable' || ex.name.toLowerCase().includes('cable')),
    'Expected Cable exercises in Cable Crossover results'
  );
}

// 2. Station -> Exercises: Calisthenics Rig returns Calisthenics / Bands & Rings exercises
{
  const rig = DEFAULT_INZAN_FLOOR_STATIONS.find((s) => s.id === 'st_calisthenics_rig')!;
  const exercises = findExercisesForStation(rig, FULL_EXERCISE_CATALOG);
  assert.ok(exercises.length > 0, 'Expected Calisthenics Rig to match exercises');
  assert.ok(
    exercises.some((ex) => ex.category === 'Calisthenics' || ex.equipment === 'Bands & Rings'),
    'Expected Calisthenics or Bands & Rings exercises'
  );
}

// 3. Exercise -> Stations: Back Squat & Bench Press highlight Power Racks / Dumbbell Arena
{
  const squatMatches = findStationsForExercise(
    { name: 'Barbell Back Squat', category: 'Legs', equipment: 'Barbell' },
    DEFAULT_INZAN_FLOOR_STATIONS
  );
  assert.ok(squatMatches.length > 0);
  assert.equal(squatMatches[0].id, 'st_power_racks');

  const benchMatches = findStationsForExercise(
    { name: 'Barbell Bench Press', category: 'Chest', equipment: 'Barbell' },
    DEFAULT_INZAN_FLOOR_STATIONS
  );
  assert.ok(benchMatches.length > 0);
  assert.equal(benchMatches[0].id, 'st_power_racks');
}

// 4. Exercise -> Stations: Leg Press locates Leg Press & Hack Squat bay
{
  const legPressMatches = findStationsForExercise(
    { name: '45 Degree Leg Press', category: 'Legs', equipment: 'Machine' },
    DEFAULT_INZAN_FLOOR_STATIONS
  );
  assert.ok(legPressMatches.length > 0);
  assert.equal(legPressMatches[0].id, 'st_leg_press_hack');
}

// 5. Any unknown/arbitrary exercise gracefully resolves to a valid training station
{
  const arbitraryMatches = findStationsForExercise(
    { name: 'Custom Flow Drill', category: 'Conditioning', equipment: 'Bodyweight' },
    DEFAULT_INZAN_FLOOR_STATIONS
  );
  assert.ok(arbitraryMatches.length > 0);
}

console.log('floorPlanMatcher.test.ts: all 5 bidirectional map tests passed!');
