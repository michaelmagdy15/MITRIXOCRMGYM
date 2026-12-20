import type { ExerciseCatalogItem } from '../data/exerciseLibraryData';
import type { GymFloorStation } from '../data/inzanGymFloorPlan';

/**
 * Bidirectional Floor Plan Matcher:
 * 1) Station -> Exercises doable on that station
 * 2) Exercise -> Stations on the 2D floor plan where the exercise is performed
 */

export function scoreExerciseForStation(
  station: GymFloorStation,
  ex: Pick<ExerciseCatalogItem, 'name' | 'category' | 'equipment'>
): number {
  const nameLower = String(ex.name || '').toLowerCase();
  const cat = ex.category;
  const equip = ex.equipment;

  let score = 0;

  for (const kw of station.keywords) {
    if (kw && nameLower.includes(kw.toLowerCase())) {
      score += 5;
    }
  }

  if (station.equipmentTags.includes(equip)) {
    score += 3;
  }

  if (station.categoryTags.includes(cat)) {
    score += 2;
  }

  return score;
}

export function findExercisesForStation(
  station: GymFloorStation,
  catalog: ExerciseCatalogItem[],
  limitCount = 60
): ExerciseCatalogItem[] {
  if (!Array.isArray(catalog) || catalog.length === 0) return [];
  if (station.zone === 'club_hub') return [];

  const scored: { item: ExerciseCatalogItem; score: number }[] = [];

  for (const ex of catalog) {
    const score = scoreExerciseForStation(station, ex);
    const matchesKeyword = station.keywords.some((kw) =>
      String(ex.name || '').toLowerCase().includes(kw.toLowerCase())
    );
    const matchesEquipAndCat =
      station.equipmentTags.includes(ex.equipment) &&
      (station.categoryTags.length === 0 || station.categoryTags.includes(ex.category));

    if (matchesKeyword || matchesEquipAndCat || (station.equipmentTags.length === 0 && score > 0)) {
      scored.push({ item: ex, score });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.item.name.localeCompare(b.item.name));
  return scored.slice(0, limitCount).map((entry) => entry.item);
}

export function findStationsForExercise(
  exercise: Pick<ExerciseCatalogItem, 'name' | 'category' | 'equipment'>,
  stations: GymFloorStation[]
): GymFloorStation[] {
  if (!Array.isArray(stations) || stations.length === 0) return [];

  const trainingStations = stations.filter((st) => st.zone !== 'club_hub');
  const pool = trainingStations.length > 0 ? trainingStations : stations;

  const ranked = pool
    .map((station) => ({
      station,
      score: scoreExerciseForStation(station, exercise),
    }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score);

  if (ranked.length > 0) {
    const topScore = ranked[0]?.score ?? 0;
    return ranked
      .filter((entry) => entry.score >= Math.max(3, topScore - 3))
      .slice(0, 3)
      .map((entry) => entry.station);
  }

  // Fallback to first matching equipment or category station so an exercise always finds a bay
  const fallback =
    pool.find((st) => st.equipmentTags.includes(exercise.equipment)) ||
    pool.find((st) => st.categoryTags.includes(exercise.category)) ||
    pool[0];

  return fallback ? [fallback] : [];
}
