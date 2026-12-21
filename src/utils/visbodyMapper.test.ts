import assert from 'node:assert/strict';
import {
  mapVisbodyDataItemsToScanRecord,
  matchVisbodyScanToClient,
  type VisbodyScanMeta,
  type MatchableClientLite,
} from './visbodyMapper';
import { buildClientLatestInBodySummary, buildWhatsAppInBodyReportUrl, computeInBodyTransformation } from './inbodyParser';

const sampleMeta: VisbodyScanMeta = {
  id: 2479261,
  scan_id: 'N8C0012603080320-88298e81-d96c-47d1-a1c1-85370a21e44a',
  scan_time: '2026-12-20T06:37:21.000Z',
  user_id: 989280,
  student_id: 1055236,
  store_id: 2187,
  device: {
    sn: 'N8C0012603080320',
    product_name: 'Visbody-M60',
    product_model: 'VR-EXP',
  },
  student: {
    id: 1055236,
    name: 'Yassin Yasser',
    email: 'yassin.rashad.280@gmail.com',
    mobile: '+20 100 555 8899',
    height: 174,
  },
};

const sampleItems = {
  body_weight: {
    value: '82.19',
    unit: 'kg',
    extra: {
      status_info: { description: 'Over' },
      ideal: '65.77',
      adjustment: '-16.42',
    },
  },
  body_fat_percentage: { value: '22.40', unit: '%', extra: { status_info: { description: 'Over' } } },
  skeletal_muscle: { value: '36.24', unit: 'kg', extra: { status_info: { description: 'Over' } } },
  basal_metabolic_rate: { value: '1748.20', unit: 'kcal/d', extra: { status_info: { description: 'Over' } } },
  body_composition_score: { value: 79 },
  posture_assessment_score: { value: 73 },
  visceral_fat_grade: { value: '7.00', extra: { status_info: { description: 'Normal' } } },
  metabolic_age: { value: '22' },
  waist_hip_ratio: { value: '0.87', extra: { status_info: { description: 'Normal' } } },
  segmental_muscle_mass: {
    value: { trunk: '27.37', right_arm: '3.66', left_arm: '3.59', right_leg: '8.78', left_leg: '8.77' },
  },
  segmental_fat_mass: {
    value: { trunk: '10.91', right_arm: '0.98', left_arm: '1.01', right_leg: '2.49', left_leg: '2.34' },
  },
  chest_circumference: { value: '120.14' },
  waist_circumference: { value: '116.84' },
  hip_circumference: { value: '114.81' },
  upper_arm_circumference_left: { value: '49.53' },
  upper_arm_circumference_right: { value: '49.78' },
};

// 1. Mapping test
const mapped = mapVisbodyDataItemsToScanRecord(sampleMeta, sampleItems);
assert.equal(mapped.id, 'visbody_2479261');
assert.equal(mapped.source, 'visbody');
assert.equal(mapped.weight, 82.19);
assert.equal(mapped.bodyFat, 22.4);
assert.equal(mapped.muscleMass, 36.24);
assert.equal(mapped.bmr, 1748);
assert.equal(mapped.inbodyScore, 79);
assert.equal(mapped.postureScore, 73);
assert.equal(mapped.visceralFatLevel, 7);
assert.equal(mapped.metabolicAge, 22);
assert.equal(mapped.waistHipRatio, 0.87);
assert.equal(mapped.idealWeight, 65.77);
assert.equal(mapped.weightAdjustment, -16.42);
assert.equal(mapped.segmentalMuscle?.trunk, 27.37);
assert.equal(mapped.segmentalMuscle?.leftArm, 3.59);
assert.equal(mapped.segmentalMuscle?.rightArm, 3.66);
assert.equal(mapped.segmentalFat?.leftLeg, 2.34);
assert.equal(mapped.chest, 120.14);
assert.equal(mapped.waist, 116.84);
assert.equal(mapped.hips, 114.81);
assert.equal(mapped.arms, 49.7);
assert.equal(mapped.statusBadges?.weight, 'Over');
assert.equal(mapped.statusBadges?.visceralFat, 'Normal');
assert.equal(mapped.linkStatus, 'unmatched');

// 2. Matching priority tests
const clients: MatchableClientLite[] = [
  { id: 'c_exact', name: 'Other Person', visbodyUserId: 989280, status: 'Active' },
  { id: 'c_phone', name: 'Phone Match', phone: '01005558899', status: 'Active' },
  { id: 'c_email', name: 'Email Match', email: 'YASSIN.RASHAD.280@gmail.com', status: 'Active' },
  { id: 'c_name', name: 'Yassin Yasser', status: 'Active' },
];

const rExact = matchVisbodyScanToClient(sampleMeta, clients);
assert.equal(rExact.matchedClient?.id, 'c_exact');
assert.equal(rExact.confidence, 'exact_link');

const rPhone = matchVisbodyScanToClient(sampleMeta, clients.filter((c) => c.id !== 'c_exact'));
assert.equal(rPhone.matchedClient?.id, 'c_phone');
assert.equal(rPhone.confidence, 'phone');

const rEmail = matchVisbodyScanToClient(sampleMeta, clients.filter((c) => c.id !== 'c_exact' && c.id !== 'c_phone'));
assert.equal(rEmail.matchedClient?.id, 'c_email');
assert.equal(rEmail.confidence, 'email');

const rName = matchVisbodyScanToClient(sampleMeta, [clients[3]!]);
assert.equal(rName.matchedClient?.id, 'c_name');
assert.equal(rName.confidence, 'name');

// 3. Ambiguous name safeguard
const dupClients: MatchableClientLite[] = [
  { id: 'd1', name: 'Yassin Yasser', status: 'Active' },
  { id: 'd2', name: 'Yassin Yasser', status: 'Expired' },
];
const rDup = matchVisbodyScanToClient(
  { ...sampleMeta, user_id: 1, student_id: 2, student: { name: 'Yassin Yasser' } },
  dupClients
);
assert.equal(rDup.matchedClient, null);
assert.equal(rDup.confidence, 'none');
assert.equal(rDup.suggestedClients.length, 2);

// 4. Denormalized summary & WhatsApp report
const older = { ...mapped, id: 'visbody_100', date: '2026-11-20T06:00:00.000Z', weight: 85.0, bodyFat: 24.5, muscleMass: 35.8, inbodyScore: 74 };
const summary = buildClientLatestInBodySummary([older, mapped]);
assert.ok(summary);
assert.equal(summary.scanId, 'visbody_2479261');
assert.equal(summary.scanCount, 2);
assert.equal(summary.weight, 82.19);
assert.equal(summary.postureScore, 73);
assert.equal(summary.metabolicAge, 22);

const wa = buildWhatsAppInBodyReportUrl({
  clientName: 'Yassin Yasser',
  clientPhone: '01005558899',
  summary: computeInBodyTransformation([older, mapped]),
  clubName: 'INZAN Athletics',
});
assert.ok(wa && wa.includes('Posture%20Score') && wa.includes('Metabolic%20Age') && wa.includes('Ideal%20Weight'));

console.log('visbodyMapper.test.ts: ALL TESTS PASSED');
