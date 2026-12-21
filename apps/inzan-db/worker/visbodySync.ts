/**
 * Live Visbody-M60 WellnessHub connector for INZAN Athletics (Cloudflare Worker).
 * Credentials are NEVER hardcoded — loaded strictly from privateConfig/visbody_config
 * or Worker environment secrets.
 */

export const VISBODY_API_BASE = 'https://www.visbody.ai/api';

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

export interface VisbodyConfig {
  email: string;
  password: string;
  storeId?: number;
  storeName?: string;
  deviceCount?: number;
  autoSyncEnabled?: boolean;
  lastSyncedAt?: string;
  lastSyncSummary?: Record<string, unknown>;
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
  student?: {
    id?: number;
    name?: string | null;
    mobile?: string | null;
    email?: string | null;
    sex?: number | null;
    height?: number | null;
    birthday?: string | null;
    age?: number | null;
  } | null;
}

export interface MatchableClientRow {
  id: string;
  name?: string;
  phone?: string;
  backupPhone?: string;
  email?: string;
  memberId?: string;
  status?: string;
  visbodyUserId?: number;
  visbodyStudentId?: number;
  data: Record<string, unknown>;
}

const VISBODY_HEADERS_BASE: Record<string, string> = {
  'Accept-Language': 'en-US',
  'Content-Type': 'application/json',
};

export async function visbodyLogin(
  config: Pick<VisbodyConfig, 'email' | 'password'>,
  kv?: KVNamespace
): Promise<{
  accessToken: string;
  storeId: number;
  storeName: string;
  deviceCount: number;
  account: Record<string, unknown>;
}> {
  const email = String(config.email || '').trim();
  const password = String(config.password || '');
  if (!email || !password) {
    throw new Error('Visbody email and password are required.');
  }

  const cacheKey = `visbody_tok:${email.toLowerCase()}`;
  if (kv) {
    try {
      const cached = (await kv.get(cacheKey, 'json')) as {
        accessToken?: string;
        storeId?: number;
        storeName?: string;
        deviceCount?: number;
        account?: Record<string, unknown>;
        exp?: number;
      } | null;
      if (cached?.accessToken && cached.storeId && cached.exp && cached.exp > Date.now()) {
        return {
          accessToken: cached.accessToken,
          storeId: cached.storeId,
          storeName: cached.storeName || 'Visbody WellnessHub',
          deviceCount: cached.deviceCount || 0,
          account: cached.account || {},
        };
      }
    } catch {
      // Ignore KV cache read error
    }
  }

  const res = await fetch(`${VISBODY_API_BASE}/system/auth/login`, {
    method: 'POST',
    headers: VISBODY_HEADERS_BASE,
    body: JSON.stringify({ username: email, password, type: 'store' }),
  });

  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`Visbody login HTTP ${res.status}: ${txt.slice(0, 200)}`);
  }

  const json = (await res.json()) as {
    code?: number;
    message?: string;
    data?: {
      access_token?: string;
      account?: Record<string, unknown> & {
        store_id?: number;
        device_count?: number;
        store?: { id?: number; name?: string };
      };
    };
  };

  if (json.code !== 0 || !json.data?.access_token) {
    throw new Error(`Visbody login rejected: ${json.message || `code ${json.code}`}`);
  }

  const account = json.data.account || {};
  const storeId = Number(account.store_id || account.store?.id || 0);
  if (!storeId) {
    throw new Error('Visbody login succeeded but no store_id was returned.');
  }

  const result = {
    accessToken: json.data.access_token,
    storeId,
    storeName: String(account.store?.name || account.client_name || 'Visbody WellnessHub'),
    deviceCount: Number(account.device_count || 0),
    account,
  };

  if (kv) {
    try {
      await kv.put(
        cacheKey,
        JSON.stringify({ ...result, exp: Date.now() + 20 * 60 * 1000 }),
        { expirationTtl: 1500 }
      );
    } catch {
      // Ignore KV cache write error
    }
  }

  return result;
}

export async function fetchVisbodyScanList(
  accessToken: string,
  storeId: number,
  maxPages = 5
): Promise<{ total: number; list: VisbodyScanMeta[] }> {
  const all: VisbodyScanMeta[] = [];
  let total = 0;

  for (let page = 1; page <= maxPages; page++) {
    const url = `${VISBODY_API_BASE}/v2/platform/scan-data/list?store_id=${storeId}&page=${page}&size=100`;
    const res = await fetch(url, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Accept-Language': 'en-US',
      },
    });
    if (!res.ok) {
      throw new Error(`Visbody scan list HTTP ${res.status} on page ${page}`);
    }
    const json = (await res.json()) as {
      code?: number;
      message?: string;
      data?: { total?: number; list?: VisbodyScanMeta[] };
    };
    if (json.code !== 0) {
      throw new Error(`Visbody scan list error: ${json.message || json.code}`);
    }
    const pageList = Array.isArray(json.data?.list) ? json.data!.list! : [];
    total = Number(json.data?.total ?? pageList.length);
    all.push(...pageList);
    if (pageList.length < 100 || all.length >= total) break;
  }

  return { total, list: all };
}

export async function fetchVisbodyUnboundReports(
  accessToken: string,
  storeId: number
): Promise<{ total: number; list: VisbodyScanMeta[] }> {
  const url = `${VISBODY_API_BASE}/platform/report?store_id=${storeId}&page=1&size=50`;
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Accept-Language': 'en-US',
    },
  });
  if (!res.ok) return { total: 0, list: [] };
  const json = (await res.json()) as {
    code?: number;
    data?: { total?: number; list?: VisbodyScanMeta[] };
  };
  if (json.code !== 0) return { total: 0, list: [] };
  const list = Array.isArray(json.data?.list) ? json.data!.list! : [];
  return { total: Number(json.data?.total ?? list.length), list };
}

export async function fetchVisbodyScanDataItems(
  accessToken: string,
  scanId: string
): Promise<Record<string, any>> {
  const itemsParam = VISBODY_DATA_ITEM_IDS.join(',');
  const url = `${VISBODY_API_BASE}/data-item/scan/${encodeURIComponent(scanId)}?language=en-US&unit_group=metric&item_ids=${encodeURIComponent(itemsParam)}`;
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Accept-Language': 'en-US',
    },
  });
  if (!res.ok) {
    throw new Error(`Visbody data-item HTTP ${res.status} for ${scanId}`);
  }
  const json = (await res.json()) as {
    code?: number;
    data?: { data_items?: Record<string, any> };
  };
  if (json.code !== 0) {
    return {};
  }
  return json.data?.data_items || {};
}

export async function fetchVisbodyReportLinks(
  accessToken: string,
  numericId: number
): Promise<{ pdfUrl: string | null; htmlUrl: string | null }> {
  const headers = {
    Authorization: `Bearer ${accessToken}`,
    'Accept-Language': 'en-US',
  };
  const [pdfRes, htmlRes] = await Promise.all([
    fetch(`${VISBODY_API_BASE}/platform/scan-data/pdf/${numericId}`, { headers }).catch(() => null),
    fetch(`${VISBODY_API_BASE}/platform/scan-data/html/${numericId}`, { headers }).catch(() => null),
  ]);

  let pdfUrl: string | null = null;
  let htmlUrl: string | null = null;

  if (pdfRes?.ok) {
    const j = (await pdfRes.json().catch(() => null)) as { code?: number; data?: unknown } | null;
    if (j?.code === 0 && typeof j.data === 'string' && j.data.startsWith('http')) {
      pdfUrl = j.data;
    }
  }
  if (htmlRes?.ok) {
    const j = (await htmlRes.json().catch(() => null)) as { code?: number; data?: unknown } | null;
    if (j?.code === 0 && typeof j.data === 'string' && j.data.startsWith('http')) {
      htmlUrl = j.data;
    }
  }

  return { pdfUrl, htmlUrl };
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

function parseSegmental(entry?: any): Record<string, number> | undefined {
  const raw = entry?.value;
  if (!raw || typeof raw !== 'object') return undefined;
  const seg: Record<string, number> = {};
  const trunk = parsePosNum(raw.trunk);
  const leftArm = parsePosNum(raw.left_arm ?? raw.leftArm);
  const rightArm = parsePosNum(raw.right_arm ?? raw.rightArm);
  const leftLeg = parsePosNum(raw.left_leg ?? raw.leftLeg);
  const rightLeg = parsePosNum(raw.right_leg ?? raw.rightLeg);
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

export function mapVisbodyScanForWorker(
  scanMeta: VisbodyScanMeta,
  dataItems: Record<string, any>,
  existingLink?: {
    memberId?: string;
    linkStatus?: 'linked' | 'unmatched';
    linkedBy?: string;
    linkedAt?: string;
  }
): Record<string, unknown> {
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

  const rec: Record<string, unknown> = {
    id: `visbody_${scanMeta.id}`,
    memberId,
    date: scanMeta.scan_time || new Date().toISOString(),
    weight,
    source: 'visbody',
    visbodyNumericId: scanMeta.id,
    visbodyScanId: scanMeta.scan_id,
    linkStatus,
    recordedBy: scanMeta.device?.product_name || 'Visbody-M60',
  };

  if (userId !== undefined && userId !== null) rec.visbodyUserId = Number(userId);
  if (studentId !== undefined && studentId !== null) rec.visbodyStudentId = Number(studentId);
  if (student?.name) rec.visbodyStudentName = String(student.name).trim();
  if (student?.email) rec.visbodyStudentEmail = String(student.email).trim();
  if (student?.mobile) rec.visbodyStudentMobile = String(student.mobile).trim();
  if (existingLink?.linkedBy) rec.linkedBy = existingLink.linkedBy;
  if (existingLink?.linkedAt) rec.linkedAt = existingLink.linkedAt;

  if (scanMeta.device?.product_name) rec.deviceName = scanMeta.device.product_name;
  if (scanMeta.device?.sn) rec.deviceSn = scanMeta.device.sn;
  if (heightCm !== undefined) rec.heightCm = heightCm;

  if (bodyFat !== undefined) rec.bodyFat = bodyFat;
  if (muscleMass !== undefined) rec.muscleMass = muscleMass;
  if (bodyFatMass !== undefined) rec.bodyFatMass = bodyFatMass;
  if (bmi !== undefined) rec.bmi = bmi;
  if (visceralFatLevel !== undefined) rec.visceralFatLevel = visceralFatLevel;
  if (bmr !== undefined) rec.bmr = bmr;
  if (totalBodyWater !== undefined) rec.totalBodyWater = totalBodyWater;
  if (inbodyScore !== undefined) rec.inbodyScore = inbodyScore;
  if (postureScore !== undefined) rec.postureScore = postureScore;
  if (fatFreeMass !== undefined) rec.fatFreeMass = fatFreeMass;
  if (protein !== undefined) rec.protein = protein;
  if (minerals !== undefined) rec.minerals = minerals;
  if (intracellularWater !== undefined) rec.intracellularWater = intracellularWater;
  if (extracellularWater !== undefined) rec.extracellularWater = extracellularWater;
  if (ecwRatio !== undefined) rec.ecwRatio = ecwRatio;
  if (waistHipRatio !== undefined) rec.waistHipRatio = waistHipRatio;
  if (metabolicAge !== undefined) rec.metabolicAge = metabolicAge;
  if (idealWeight !== undefined) rec.idealWeight = idealWeight;
  if (weightAdjustment !== undefined) rec.weightAdjustment = weightAdjustment;

  if (neck !== undefined) rec.neck = neck;
  if (chest !== undefined) rec.chest = chest;
  if (waist !== undefined) rec.waist = waist;
  if (hips !== undefined) rec.hips = hips;
  if (arms !== undefined) rec.arms = arms;
  if (leftArm !== undefined) rec.leftArm = leftArm;
  if (rightArm !== undefined) rec.rightArm = rightArm;
  if (leftThigh !== undefined) rec.leftThigh = leftThigh;
  if (rightThigh !== undefined) rec.rightThigh = rightThigh;
  if (leftCalf !== undefined) rec.leftCalf = leftCalf;
  if (rightCalf !== undefined) rec.rightCalf = rightCalf;

  if (segmentalMuscle) rec.segmentalMuscle = segmentalMuscle;
  if (segmentalFat) rec.segmentalFat = segmentalFat;
  if (Object.keys(statusBadges).length > 0) rec.statusBadges = statusBadges;

  return rec;
}

export function getSuggestedClientsForScan(
  scanMeta: {
    student?: { name?: string | null; email?: string | null; mobile?: string | null } | null;
  },
  clients: MatchableClientRow[],
  limit = 5
): Array<{ id: string; name: string; phone: string; memberId: string; status: string }> {
  const sName = normalizeNameForMatch(scanMeta.student?.name);
  const sTokens = sName ? sName.split(' ').filter((t) => t.length >= 2) : [];
  const sEmail = normalizeEmailForMatch(scanMeta.student?.email);
  const sEmailPrefix = sEmail ? sEmail.split('@')[0].replace(/[0-9._-]+/g, ' ').trim() : '';
  const sPhone = normalizeDigitsForPhoneMatch(scanMeta.student?.mobile);
  const sPhone8 = sPhone ? sPhone.slice(-8) : '';

  if (sTokens.length === 0 && !sEmailPrefix && !sPhone8) return [];

  const scored: Array<{ client: MatchableClientRow; score: number }> = [];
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
      if (String(c.status || '').toLowerCase() === 'active') score += 2;
      scored.push({ client: c, score });
    }
  }

  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ client }) => ({
      id: client.id,
      name: String(client.name || 'Unnamed'),
      phone: String(client.phone || ''),
      memberId: String(client.memberId || ''),
      status: String(client.status || ''),
    }));
}

export function matchVisbodyUserToClients(
  scanMeta: VisbodyScanMeta,
  clients: MatchableClientRow[],
  priorLinks: { byUserId: Map<number, string>; byStudentId: Map<number, string> }
): {
  matchedClient: MatchableClientRow | null;
  confidence: 'exact_link' | 'phone' | 'email' | 'name' | 'none';
} {
  const validClients = clients.filter((c) => c && c.id && c.status !== 'Merged');
  const byId = new Map(validClients.map((c) => [c.id, c]));

  const vUserId = scanMeta.user_id ?? undefined;
  const vStudentId = scanMeta.student_id ?? scanMeta.student?.id ?? undefined;

  if (vUserId !== undefined && vUserId !== null) {
    const prior = priorLinks.byUserId.get(Number(vUserId));
    if (prior && byId.has(prior)) return { matchedClient: byId.get(prior)!, confidence: 'exact_link' };
    const direct = validClients.find((c) => Number(c.visbodyUserId) === Number(vUserId));
    if (direct) return { matchedClient: direct, confidence: 'exact_link' };
  }
  if (vStudentId !== undefined && vStudentId !== null) {
    const prior = priorLinks.byStudentId.get(Number(vStudentId));
    if (prior && byId.has(prior)) return { matchedClient: byId.get(prior)!, confidence: 'exact_link' };
    const direct = validClients.find((c) => Number(c.visbodyStudentId) === Number(vStudentId));
    if (direct) return { matchedClient: direct, confidence: 'exact_link' };
  }

  const sPhone = normalizeDigitsForPhoneMatch(scanMeta.student?.mobile);
  if (sPhone.length >= 9) {
    const sPhone9 = sPhone.slice(-9);
    const phoneMatches = validClients.filter((c) => {
      const p1 = normalizeDigitsForPhoneMatch(c.phone);
      const p2 = normalizeDigitsForPhoneMatch(c.backupPhone);
      return (p1.length >= 9 && p1.slice(-9) === sPhone9) || (p2.length >= 9 && p2.slice(-9) === sPhone9);
    });
    if (phoneMatches.length === 1) return { matchedClient: phoneMatches[0], confidence: 'phone' };
    if (phoneMatches.length > 1) {
      const activeOnly = phoneMatches.filter((c) => String(c.status || '').toLowerCase() === 'active');
      if (activeOnly.length === 1) return { matchedClient: activeOnly[0], confidence: 'phone' };
    }
  }

  const sEmail = normalizeEmailForMatch(scanMeta.student?.email);
  if (sEmail && sEmail.includes('@')) {
    const emailMatches = validClients.filter((c) => normalizeEmailForMatch(c.email) === sEmail);
    if (emailMatches.length === 1) return { matchedClient: emailMatches[0], confidence: 'email' };
  }

  const sName = normalizeNameForMatch(scanMeta.student?.name);
  if (sName && sName.includes(' ') && sName.length >= 5) {
    const nameMatches = validClients.filter((c) => normalizeNameForMatch(c.name) === sName);
    if (nameMatches.length === 1) return { matchedClient: nameMatches[0], confidence: 'name' };
  }

  return { matchedClient: null, confidence: 'none' };
}

export function computeLatestInBodySummaryForWorker(
  records: Array<Record<string, unknown>>
): Record<string, unknown> | null {
  const valid = records.filter((r) => Number(r.weight) > 0);
  if (valid.length === 0) return null;
  const sorted = [...valid].sort((a, b) =>
    String(b.date || '').localeCompare(String(a.date || ''))
  );
  const latest = sorted[0]!;
  const summary: Record<string, unknown> = {
    scanId: String(latest.id || ''),
    date: String(latest.date || new Date().toISOString()),
    weight: Number(latest.weight),
    scanCount: sorted.length,
  };
  for (const k of [
    'visbodyNumericId',
    'visbodyScanId',
    'bodyFat',
    'muscleMass',
    'bmi',
    'visceralFatLevel',
    'bmr',
    'inbodyScore',
    'postureScore',
    'metabolicAge',
    'source',
  ]) {
    if (latest[k] !== undefined && latest[k] !== null && latest[k] !== '') {
      summary[k] = latest[k];
    }
  }
  return summary;
}
