import type { InBodyScanRecord, SegmentalBodyMetrics } from './inbodyParser';

export const VISBODY_DATA_ITEM_IDS = [
  'body_weight',
  'fat_free_mass',
  'muscle_mass',
  'body_fat_mass',
  'body_fat_percentage',
  'skeletal_muscle',
  'protein',
  'total_minerals',
  'total_body_water',
  'intracellular_water',
  'extracellular_water',
  'extracellular_water_ratio',
  'waist_hip_ratio',
  'basal_metabolic_rate',
  'metabolic_age',
  'body_mass_index',
  'visceral_fat_grade',
  'segmental_muscle_mass',
  'segmental_fat_mass',
  'body_composition_score',
  'posture_assessment_score',
  'neck_circumference',
  'chest_circumference',
  'waist_circumference',
  'hip_circumference',
  'upper_arm_circumference_left',
  'upper_arm_circumference_right',
  'thigh_circumference_left',
  'thigh_circumference_right',
  'calf_circumference_left',
  'calf_circumference_right',
] as const;

export interface VisbodyScanStudentMeta {
  id?: number;
  name?: string | null;
  mobile?: string | null;
  email?: string | null;
  sex?: number | null;
  height?: number | null;
  birthday?: string | null;
  age?: number | null;
}

export interface VisbodyScanMeta {
  id: number;
  scan_id: string;
  scan_time: string;
  user_id?: number | null;
  student_id?: number | null;
  store_id?: number | null;
  device?: {
    sn?: string | null;
    product_name?: string | null;
    product_model?: string | null;
  } | null;
  student?: VisbodyScanStudentMeta | null;
}

export interface VisbodyDataItemEntry {
  item_id?: string;
  value?: unknown;
  unit?: string;
  extra?: {
    status_info?: {
      status?: string;
      description?: string;
    };
    ideal?: unknown;
    adjustment?: unknown;
    reference?: {
      low?: unknown;
      standard?: unknown;
      high?: unknown;
    };
    converted_value?: unknown;
  };
}

export type VisbodyDataItemsMap = Record<string, VisbodyDataItemEntry | undefined>;

export interface MatchableClientLite {
  id: string;
  name?: string;
  phone?: string;
  backupPhone?: string;
  email?: string;
  memberId?: string;
  status?: string;
  visbodyUserId?: number;
  visbodyStudentId?: number;
}

export type VisbodyMatchConfidence = 'exact_link' | 'phone' | 'email' | 'name' | 'none';

export interface VisbodyClientMatchResult<T extends MatchableClientLite = MatchableClientLite> {
  matchedClient: T | null;
  confidence: VisbodyMatchConfidence;
  suggestedClients: T[];
}

function parseNum(val: unknown): number | undefined {
  if (val === null || val === undefined || val === '') return undefined;
  const n = typeof val === 'number' ? val : parseFloat(String(val).replace(/,/g, '').trim());
  if (!Number.isFinite(n)) return undefined;
  return Math.round(n * 100) / 100;
}

function parsePosNum(val: unknown): number | undefined {
  const n = parseNum(val);
  return n !== undefined && n > 0 ? n : undefined;
}

function parseSegmental(entry?: VisbodyDataItemEntry): SegmentalBodyMetrics | undefined {
  const raw = entry?.value;
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const seg: SegmentalBodyMetrics = {};
  const trunk = parsePosNum(obj.trunk);
  const leftArm = parsePosNum(obj.left_arm ?? obj.leftArm);
  const rightArm = parsePosNum(obj.right_arm ?? obj.rightArm);
  const leftLeg = parsePosNum(obj.left_leg ?? obj.leftLeg);
  const rightLeg = parsePosNum(obj.right_leg ?? obj.rightLeg);
  if (trunk !== undefined) seg.trunk = trunk;
  if (leftArm !== undefined) seg.leftArm = leftArm;
  if (rightArm !== undefined) seg.rightArm = rightArm;
  if (leftLeg !== undefined) seg.leftLeg = leftLeg;
  if (rightLeg !== undefined) seg.rightLeg = rightLeg;
  return Object.keys(seg).length > 0 ? seg : undefined;
}

export function normalizeDigitsForPhoneMatch(raw?: string | null): string {
  const digits = String(raw || '').replace(/[^0-9]/g, '');
  if (digits.length < 8) return '';
  return digits.slice(-10);
}

export function normalizeNameForMatch(raw?: string | null): string {
  return String(raw || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeEmailForMatch(raw?: string | null): string {
  return String(raw || '').trim().toLowerCase();
}

export function mapVisbodyDataItemsToScanRecord(
  scanMeta: VisbodyScanMeta,
  dataItems: VisbodyDataItemsMap,
  existingLink?: {
    memberId?: string;
    linkStatus?: 'linked' | 'unmatched';
    linkedBy?: string;
    linkedAt?: string;
  }
): InBodyScanRecord {
  const getVal = (key: string) => dataItems[key]?.value;
  const getStatus = (key: string) => {
    const desc = dataItems[key]?.extra?.status_info?.description;
    return typeof desc === 'string' && desc.trim() ? desc.trim() : undefined;
  };

  const weight = parsePosNum(getVal('body_weight')) ?? 0;
  const bodyFat = parsePosNum(getVal('body_fat_percentage'));
  const muscleMass =
    parsePosNum(getVal('skeletal_muscle')) ?? parsePosNum(getVal('muscle_mass'));
  const bodyFatMass = parsePosNum(getVal('body_fat_mass'));
  const bmi = parsePosNum(getVal('body_mass_index'));
  const visceralFatLevel = parsePosNum(getVal('visceral_fat_grade'));
  const bmrRaw = parsePosNum(getVal('basal_metabolic_rate'));
  const bmr = bmrRaw !== undefined ? Math.round(bmrRaw) : undefined;
  const totalBodyWater = parsePosNum(getVal('total_body_water'));
  const inbodyScoreRaw = parsePosNum(getVal('body_composition_score'));
  const inbodyScore = inbodyScoreRaw !== undefined ? Math.round(inbodyScoreRaw) : undefined;
  const postureScoreRaw = parsePosNum(getVal('posture_assessment_score'));
  const postureScore = postureScoreRaw !== undefined ? Math.round(postureScoreRaw) : undefined;
  const fatFreeMass = parsePosNum(getVal('fat_free_mass'));
  const protein = parsePosNum(getVal('protein'));
  const minerals = parsePosNum(getVal('total_minerals'));
  const intracellularWater = parsePosNum(getVal('intracellular_water'));
  const extracellularWater = parsePosNum(getVal('extracellular_water'));
  const ecwRatio = parsePosNum(getVal('extracellular_water_ratio'));
  const waistHipRatio = parsePosNum(getVal('waist_hip_ratio'));
  const metabolicAgeRaw = parsePosNum(getVal('metabolic_age'));
  const metabolicAge = metabolicAgeRaw !== undefined ? Math.round(metabolicAgeRaw) : undefined;

  const idealWeight = parsePosNum(dataItems.body_weight?.extra?.ideal);
  const weightAdjustment = parseNum(dataItems.body_weight?.extra?.adjustment);

  const neck = parsePosNum(getVal('neck_circumference'));
  const chest = parsePosNum(getVal('chest_circumference'));
  const waist = parsePosNum(getVal('waist_circumference'));
  const hips = parsePosNum(getVal('hip_circumference'));
  const leftArm = parsePosNum(getVal('upper_arm_circumference_left'));
  const rightArm = parsePosNum(getVal('upper_arm_circumference_right'));
  const arms =
    leftArm !== undefined && rightArm !== undefined
      ? Math.round(((leftArm + rightArm) / 2) * 10) / 10
      : (leftArm ?? rightArm);
  const leftThigh = parsePosNum(getVal('thigh_circumference_left'));
  const rightThigh = parsePosNum(getVal('thigh_circumference_right'));
  const leftCalf = parsePosNum(getVal('calf_circumference_left'));
  const rightCalf = parsePosNum(getVal('calf_circumference_right'));

  const segmentalMuscle = parseSegmental(dataItems.segmental_muscle_mass);
  const segmentalFat = parseSegmental(dataItems.segmental_fat_mass);

  const statusBadges: Record<string, string> = {};
  for (const [k, label] of [
    ['body_weight', 'weight'],
    ['body_fat_percentage', 'bodyFat'],
    ['skeletal_muscle', 'muscleMass'],
    ['basal_metabolic_rate', 'bmr'],
    ['visceral_fat_grade', 'visceralFat'],
    ['waist_hip_ratio', 'waistHipRatio'],
    ['body_mass_index', 'bmi'],
  ] as const) {
    const s = getStatus(k);
    if (s) statusBadges[label] = s;
  }

  const student = scanMeta.student;
  const studentId = scanMeta.student_id ?? student?.id;
  const userId = scanMeta.user_id ?? undefined;
  const heightCm = parsePosNum(student?.height ?? undefined);
  const memberId = existingLink?.memberId?.trim() || '';
  const linkStatus: 'linked' | 'unmatched' = memberId
    ? (existingLink?.linkStatus || 'linked')
    : 'unmatched';

  const record: InBodyScanRecord = {
    id: `visbody_${scanMeta.id}`,
    memberId,
    date: scanMeta.scan_time || new Date().toISOString(),
    weight,
    source: 'visbody',
    visbodyNumericId: scanMeta.id,
    visbodyScanId: scanMeta.scan_id,
    linkStatus,
  };

  if (userId !== undefined && userId !== null) record.visbodyUserId = Number(userId);
  if (studentId !== undefined && studentId !== null) record.visbodyStudentId = Number(studentId);
  if (student?.name) record.visbodyStudentName = String(student.name).trim();
  if (student?.email) record.visbodyStudentEmail = String(student.email).trim();
  if (student?.mobile) record.visbodyStudentMobile = String(student.mobile).trim();
  if (existingLink?.linkedBy) record.linkedBy = existingLink.linkedBy;
  if (existingLink?.linkedAt) record.linkedAt = existingLink.linkedAt;

  if (scanMeta.device?.product_name) record.deviceName = scanMeta.device.product_name;
  if (scanMeta.device?.sn) record.deviceSn = scanMeta.device.sn;
  if (heightCm !== undefined) record.heightCm = heightCm;

  if (bodyFat !== undefined) record.bodyFat = bodyFat;
  if (muscleMass !== undefined) record.muscleMass = muscleMass;
  if (bodyFatMass !== undefined) record.bodyFatMass = bodyFatMass;
  if (bmi !== undefined) record.bmi = bmi;
  if (visceralFatLevel !== undefined) record.visceralFatLevel = visceralFatLevel;
  if (bmr !== undefined) record.bmr = bmr;
  if (totalBodyWater !== undefined) record.totalBodyWater = totalBodyWater;
  if (inbodyScore !== undefined) record.inbodyScore = inbodyScore;
  if (postureScore !== undefined) record.postureScore = postureScore;
  if (fatFreeMass !== undefined) record.fatFreeMass = fatFreeMass;
  if (protein !== undefined) record.protein = protein;
  if (minerals !== undefined) record.minerals = minerals;
  if (intracellularWater !== undefined) record.intracellularWater = intracellularWater;
  if (extracellularWater !== undefined) record.extracellularWater = extracellularWater;
  if (ecwRatio !== undefined) record.ecwRatio = ecwRatio;
  if (waistHipRatio !== undefined) record.waistHipRatio = waistHipRatio;
  if (metabolicAge !== undefined) record.metabolicAge = metabolicAge;
  if (idealWeight !== undefined) record.idealWeight = idealWeight;
  if (weightAdjustment !== undefined) record.weightAdjustment = weightAdjustment;

  if (neck !== undefined) record.neck = neck;
  if (chest !== undefined) record.chest = chest;
  if (waist !== undefined) record.waist = waist;
  if (hips !== undefined) record.hips = hips;
  if (arms !== undefined) record.arms = arms;
  if (leftArm !== undefined) record.leftArm = leftArm;
  if (rightArm !== undefined) record.rightArm = rightArm;
  if (leftThigh !== undefined) record.leftThigh = leftThigh;
  if (rightThigh !== undefined) record.rightThigh = rightThigh;
  if (leftCalf !== undefined) record.leftCalf = leftCalf;
  if (rightCalf !== undefined) record.rightCalf = rightCalf;

  if (segmentalMuscle) record.segmentalMuscle = segmentalMuscle;
  if (segmentalFat) record.segmentalFat = segmentalFat;
  if (Object.keys(statusBadges).length > 0) record.statusBadges = statusBadges;

  record.recordedBy = scanMeta.device?.product_name || 'Visbody-M60';
  return record;
}

function getFuzzySuggestions<T extends MatchableClientLite>(
  scanMeta: VisbodyScanMeta,
  clients: T[],
  limit = 5
): T[] {
  const sName = normalizeNameForMatch(scanMeta.student?.name);
  const sTokens = sName ? sName.split(' ').filter((t) => t.length >= 2) : [];
  const sEmail = normalizeEmailForMatch(scanMeta.student?.email);
  const sEmailPrefix = sEmail ? sEmail.split('@')[0].replace(/[0-9._-]+/g, ' ').trim() : '';
  const sPhone = normalizeDigitsForPhoneMatch(scanMeta.student?.mobile);
  const sPhone8 = sPhone ? sPhone.slice(-8) : '';

  if (sTokens.length === 0 && !sEmailPrefix && !sPhone8) return [];

  const scored: Array<{ client: T; score: number }> = [];
  for (const c of clients) {
    if (c.status === 'Merged') continue;
    let score = 0;
    const cName = normalizeNameForMatch(c.name);
    const cEmail = normalizeEmailForMatch(c.email);
    const cPhone1 = normalizeDigitsForPhoneMatch(c.phone);
    const cPhone2 = normalizeDigitsForPhoneMatch(c.backupPhone);

    if (sPhone8 && (cPhone1.endsWith(sPhone8) || cPhone2.endsWith(sPhone8))) score += 100;
    if (sEmail && cEmail && sEmail === cEmail) score += 90;
    if (sName && cName && sName === cName) score += 80;
    if (sTokens.length > 0 && cName) {
      const cTokens = cName.split(' ').filter((t) => t.length >= 2);
      let overlap = 0;
      for (const st of sTokens) {
        if (cTokens.includes(st)) overlap += 1;
        else if (cTokens.some((ct) => ct.startsWith(st) || st.startsWith(ct))) overlap += 0.5;
      }
      if (overlap > 0) score += overlap * 20;
    }
    if (score === 0 && sEmailPrefix && sEmailPrefix.length >= 4 && cName && cName.includes(sEmailPrefix)) {
      score += 12;
    }
    if (score > 0) {
      // Slight preference for active members over old leads when scores tie
      if (String(c.status || '').toLowerCase() === 'active') score += 2;
      scored.push({ client: c, score });
    }
  }

  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.client);
}

/**
 * Deterministic multi-tier matcher linking a Visbody scan to a CRM client.
 * Priority: exact prior link -> phone -> email -> unique full name -> suggestions.
 */
export function matchVisbodyScanToClient<T extends MatchableClientLite>(
  scanMeta: VisbodyScanMeta,
  clients: T[],
  priorVisbodyLinks?: {
    byUserId?: Map<number, string>;
    byStudentId?: Map<number, string>;
  }
): VisbodyClientMatchResult<T> {
  const validClients = clients.filter((c) => c && c.id && c.status !== 'Merged');
  const byId = new Map(validClients.map((c) => [c.id, c]));

  const vUserId = scanMeta.user_id ?? undefined;
  const vStudentId = scanMeta.student_id ?? scanMeta.student?.id ?? undefined;

  // 1. Explicit link on client record or prior linked scan map
  if (vUserId !== undefined && vUserId !== null) {
    const priorClientId = priorVisbodyLinks?.byUserId?.get(Number(vUserId));
    if (priorClientId && byId.has(priorClientId)) {
      return { matchedClient: byId.get(priorClientId)!, confidence: 'exact_link', suggestedClients: [] };
    }
    const directUser = validClients.find((c) => Number(c.visbodyUserId) === Number(vUserId));
    if (directUser) {
      return { matchedClient: directUser, confidence: 'exact_link', suggestedClients: [] };
    }
  }
  if (vStudentId !== undefined && vStudentId !== null) {
    const priorClientId = priorVisbodyLinks?.byStudentId?.get(Number(vStudentId));
    if (priorClientId && byId.has(priorClientId)) {
      return { matchedClient: byId.get(priorClientId)!, confidence: 'exact_link', suggestedClients: [] };
    }
    const directStudent = validClients.find((c) => Number(c.visbodyStudentId) === Number(vStudentId));
    if (directStudent) {
      return { matchedClient: directStudent, confidence: 'exact_link', suggestedClients: [] };
    }
  }

  // 2. Normalized phone (last 9-10 digits)
  const sPhone = normalizeDigitsForPhoneMatch(scanMeta.student?.mobile);
  if (sPhone.length >= 9) {
    const sPhone9 = sPhone.slice(-9);
    const phoneMatches = validClients.filter((c) => {
      const p1 = normalizeDigitsForPhoneMatch(c.phone);
      const p2 = normalizeDigitsForPhoneMatch(c.backupPhone);
      return (p1.length >= 9 && p1.slice(-9) === sPhone9) || (p2.length >= 9 && p2.slice(-9) === sPhone9);
    });
    if (phoneMatches.length === 1) {
      return { matchedClient: phoneMatches[0], confidence: 'phone', suggestedClients: [] };
    }
    if (phoneMatches.length > 1) {
      const activeOnly = phoneMatches.filter((c) => String(c.status || '').toLowerCase() === 'active');
      if (activeOnly.length === 1) {
        return { matchedClient: activeOnly[0], confidence: 'phone', suggestedClients: [] };
      }
      return { matchedClient: null, confidence: 'none', suggestedClients: phoneMatches.slice(0, 5) };
    }
  }

  // 3. Exact lowercase email match
  const sEmail = normalizeEmailForMatch(scanMeta.student?.email);
  if (sEmail && sEmail.includes('@')) {
    const emailMatches = validClients.filter((c) => normalizeEmailForMatch(c.email) === sEmail);
    if (emailMatches.length === 1) {
      return { matchedClient: emailMatches[0], confidence: 'email', suggestedClients: [] };
    }
    if (emailMatches.length > 1) {
      return { matchedClient: null, confidence: 'none', suggestedClients: emailMatches.slice(0, 5) };
    }
  }

  // 4. Exact normalized full name match (ONLY if unique single client!)
  const sName = normalizeNameForMatch(scanMeta.student?.name);
  if (sName && sName.includes(' ') && sName.length >= 5) {
    const nameMatches = validClients.filter((c) => normalizeNameForMatch(c.name) === sName);
    if (nameMatches.length === 1) {
      return { matchedClient: nameMatches[0], confidence: 'name', suggestedClients: [] };
    }
    if (nameMatches.length > 1) {
      // Ambiguous exact name — do NOT auto-link blindly; return all exact matches as top suggestions
      return { matchedClient: null, confidence: 'none', suggestedClients: nameMatches.slice(0, 5) };
    }
  }

  // 5. No confident auto-match — return top fuzzy suggestions for 1-click linking
  return {
    matchedClient: null,
    confidence: 'none',
    suggestedClients: getFuzzySuggestions(scanMeta, validClients, 5),
  };
}
