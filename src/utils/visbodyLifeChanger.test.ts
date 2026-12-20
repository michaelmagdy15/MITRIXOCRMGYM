import assert from 'node:assert/strict';
import { buildLifeChangerRoadmap, parseVisbodyPayload } from './visbodyLifeChanger';

// 1. JSON Visbody payload parsing
{
  const jsonParsed = parseVisbodyPayload(
    JSON.stringify({
      data: {
        weight: 84.2,
        pbf: 22.6,
        smm: 36.4,
        bmr: 1820,
        visbodyScore: 78,
      },
    })
  );
  assert.equal(jsonParsed.weight, 84.2);
  assert.equal(jsonParsed.bodyFat, 22.6);
  assert.equal(jsonParsed.muscleMass, 36.4);
  assert.equal(jsonParsed.bmr, 1820);
  assert.equal(jsonParsed.inbodyScore, 78);
}

// 2. Text report fallback parsing
{
  const textParsed = parseVisbodyPayload(
    'Weight: 79.5 kg\nSkeletal Muscle Mass: 35.1 kg\nPercent Body Fat: 19.4%\nVisbody Score: 82'
  );
  assert.equal(textParsed.weight, 79.5);
  assert.equal(textParsed.muscleMass, 35.1);
  assert.equal(textParsed.bodyFat, 19.4);
  assert.equal(textParsed.inbodyScore, 82);
}

// 3. Life Changer Roadmap across all 3 goals
for (const goal of ['lean_cut', 'recomp', 'lean_bulk'] as const) {
  const roadmap = buildLifeChangerRoadmap(
    { weight: 86, bodyFat: 24, muscleMass: 35 },
    goal
  );
  assert.equal(roadmap.goal, goal);
  assert.equal(roadmap.milestones.length, 4);
  assert.equal(roadmap.milestones[0].week, 0);
  assert.ok(roadmap.estimatedWeeks >= 8);
  assert.ok(roadmap.milestones[3].week === roadmap.estimatedWeeks);
  assert.ok(roadmap.recommendedPillars.length >= 3);
}

// 4. Safe floor clamp on low body fat lean_cut
{
  const lowBf = buildLifeChangerRoadmap({ weight: 70, bodyFat: 11, muscleMass: 33 }, 'lean_cut');
  assert.ok(lowBf.targetBodyFatPct >= 10, 'Expected safe >=10% body fat floor');
}

console.log('visbodyLifeChanger.test.ts: all 4 test suites passed!');
