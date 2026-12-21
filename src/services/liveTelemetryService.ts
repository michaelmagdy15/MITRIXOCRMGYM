/**
 * Owner-only Enterprise Live Telemetry, Media Buying Attribution & Audit Intelligence service.
 * Tracks presence (Members, Coaches, Staff), device (Mobile vs PC / OS / Browser),
 * UTM & Ad Click-ID attribution, conversion funnel steps, dwell time, rage clicks,
 * shared-account anomalies, JS errors, and merges CRM business `auditLogs`.
 *
 * Tenant lock:
 *  - INZAN (Sierra): michaelmitry13@gmail.com & fady@inzanathletics.com
 *  - Strike (Bravo): michaelmitry13@gmail.com & magd.gallab@gmail.com
 */

export const LIVE_TELEMETRY_OWNERS_BY_TENANT: Record<'inzan' | 'strike', readonly string[]> = {
  inzan: ['michaelmitry13@gmail.com', 'fady@inzanathletics.com'],
  strike: ['michaelmitry13@gmail.com', 'magd.gallab@gmail.com'],
};

/** Backwards-compatible alias for INZAN owners. */
export const LIVE_TELEMETRY_OWNER_EMAILS = LIVE_TELEMETRY_OWNERS_BY_TENANT.inzan;

export function normalizeTelemetryTenant(tenant?: string | null): 'inzan' | 'strike' | null {
  const t = String(tenant || '').trim().toLowerCase();
  if (t === 'strike' || t === 'strikeboxing' || t.startsWith('strike')) return 'strike';
  if (t === 'inzan' || t === 'inzanathletics' || t.startsWith('inzan')) return 'inzan';
  return null;
}

export function getLiveTelemetryOwnerLabel(tenant?: string | null): string {
  const norm = normalizeTelemetryTenant(tenant);
  if (norm === 'strike') return 'Magd & Michael Only';
  if (norm === 'inzan') return 'Fadi & Michael Only';
  return 'Owners Only';
}

export type TelemetryAudience = 'visitor' | 'member' | 'coach' | 'staff';
export type TelemetryDeviceType = 'mobile' | 'tablet' | 'desktop';
export type TelemetryEventType =
  | 'screen_view'
  | 'button_click'
  | 'rage_click'
  | 'dead_click'
  | 'funnel_step'
  | 'app_error'
  | 'perf_sample'
  | 'api_sample'
  | 'web_vital'
  | 'form_abandon'
  | 'pwa_install';

export interface AcquisitionAttribution {
  utmSource: string;
  utmMedium: string;
  utmCampaign: string;
  utmContent: string;
  utmTerm: string;
  fbclid: string;
  gclid: string;
  ttclid: string;
  referrer: string;
  landingPath: string;
  channel: string;
  hasClickId: boolean;
  capturedAt: number;
}

export interface TelemetryUserContext {
  userId: string;
  userName: string;
  email: string;
  role: string;
  audience: TelemetryAudience;
  currentScreen: string;
}

export interface LiveTelemetrySession {
  id: string;
  userId: string;
  userName: string;
  email: string;
  role: string;
  audience: TelemetryAudience;
  deviceType: TelemetryDeviceType;
  os: string;
  browser: string;
  isPwa: boolean;
  isNativeApp: boolean;
  currentScreen: string;
  lastSeenAt: number;
  sessionStartedAt: number;
  actionsCount: number;
  errorsCount: number;
  rageClicksCount?: number;
  deadClicksCount?: number;
  offlineDropsCount?: number;
  activeMinutes?: number;
  idleMinutes?: number;
  networkType?: string;
  networkRttMs?: number;
  viewport?: string;
  appVersion?: string;
  avgLoadMs: number;
  dayKey: string;
  attribution?: AcquisitionAttribution;
}

export interface LiveTelemetryEvent {
  type: TelemetryEventType;
  label: string;
  screen: string;
  ts: number;
  loadMs?: number;
  dwellMs?: number;
  errorMsg?: string;
  httpStatus?: number;
  endpoint?: string;
  vitalName?: 'LCP' | 'INP' | 'CLS';
  vitalValue?: number;
  formName?: string;
  fieldName?: string;
}

export interface LiveTelemetryEventBatch {
  id?: string;
  sessionId: string;
  userId: string;
  userName: string;
  role: string;
  audience: TelemetryAudience;
  deviceType: TelemetryDeviceType;
  os: string;
  dayKey: string;
  createdAt: number;
  attribution?: AcquisitionAttribution;
  events: LiveTelemetryEvent[];
}

export interface CrmAuditLogInput {
  id: string;
  userId?: string;
  userName?: string;
  action?: string;
  entityType?: string;
  entityId?: string;
  details?: string;
  reason?: string;
  branch?: string;
  timestamp?: string | number;
}

export interface TelemetryCountRow {
  label: string;
  count: number;
  pct: number;
}

export interface TelemetryDwellRow {
  screen: string;
  avgSec: number;
  samples: number;
}

export interface TelemetryErrorRow {
  id: string;
  userName: string;
  role: string;
  audience: TelemetryAudience;
  deviceType: TelemetryDeviceType;
  os: string;
  screen: string;
  message: string;
  ts: number;
  kind?: 'error' | 'rage_click';
}

export interface TelemetryStaffRow {
  userId: string;
  name: string;
  email: string;
  role: string;
  isOnline: boolean;
  activeToday: boolean;
  lastSeenAt: number;
  deviceLabel: string;
  currentScreen: string;
  actionsCount: number;
  errorsCount: number;
  rageClicksCount: number;
  screensVisited: number;
}

export interface SharedAccountAlert {
  userId: string;
  userName: string;
  role: string;
  deviceCount: number;
  devices: string[];
  windowMin: number;
  lastSeenAt: number;
}

export interface CampaignAttributionRow {
  key: string;
  campaign: string;
  source: string;
  medium: string;
  content: string;
  channel: string;
  sessions: number;
  uniqueUsers: number;
  clickIds: number;
  packageViews: number;
  paymentViews: number;
  convPct: number;
}

export interface FunnelStepRow {
  step: string;
  count: number;
  pctOfTop: number;
  dropOffPct: number;
}

export interface PeakWindowRow {
  dayLabel: string;
  hour: number;
  label: string;
  count: number;
}

export interface MediaBuyingSnapshot {
  channels: TelemetryCountRow[];
  campaigns: CampaignAttributionRow[];
  funnel: FunnelStepRow[];
  /** Top screens where visitors/members stopped their session ("Where Visitors Stop"). */
  exitScreens: TelemetryCountRow[];
  /** 7 rows (Sun..Sat) x 24 columns (0..23 Africa/Cairo) */
  peakHoursHeatmap: number[][];
  maxHeatmapCell: number;
  topWindows: PeakWindowRow[];
  attributionCoveragePct: number;
  clickIdCount: number;
  totalAttributedSessions: number;
}

export type UnifiedLogKind =
  | 'audit'
  | 'click'
  | 'screen'
  | 'error'
  | 'rage_click'
  | 'dead_click'
  | 'funnel'
  | 'api_error'
  | 'form_abandon';

export interface ActiveMemberInput {
  id: string;
  name?: string;
  phone?: string;
  packageType?: string;
  status?: string;
}

export interface RecentPaymentInput {
  id: string;
  clientId?: string;
  amount?: number;
  date?: string | number;
  recordedBy?: string;
  sales_rep_id?: string;
  method?: string;
}

export interface SlowApiRow {
  endpoint: string;
  avgMs: number;
  count: number;
  errorCount: number;
}

export interface NetworkAndVitalsSnapshot {
  byConnectionType: TelemetryCountRow[];
  avgRttMs: number;
  totalOfflineDrops: number;
  webVitals: { lcpMs: number; inpMs: number; cls: number };
  slowApiCalls: SlowApiRow[];
  apiErrorRatePct: number;
  totalApiSamples: number;
}

export interface DeadClickRow {
  label: string;
  screen: string;
  count: number;
}

export interface FormAbandonmentRow {
  formName: string;
  lastField: string;
  count: number;
}

export interface SilentChurnMemberRow {
  clientId: string;
  name: string;
  phone: string;
  packageType: string;
  daysSinceOpen: number | null;
}

export interface MemberStickinessSnapshot {
  dau: number;
  wau: number;
  mau: number;
  stickinessPct: number;
  silentChurnMembers: SilentChurnMemberRow[];
}

export interface StaffShiftScoreRow {
  userId: string;
  userName: string;
  role: string;
  activeMinutes: number;
  idleMinutes: number;
  actions: number;
  paymentsLogged: number;
  callsLogged: number;
  efficiencyScore: number;
}

export interface EnvironmentBreakdownSnapshot {
  viewports: TelemetryCountRow[];
  appVersions: TelemetryCountRow[];
  pwaFunnel: {
    promptsShown: number;
    installed: number;
    activePwaUsers: number;
    installRatePct: number;
  };
}

export interface MetaCapiEventPayload {
  event_name: 'Purchase';
  event_time: number;
  action_source: 'website';
  event_id: string;
  user_data: { fbc?: string; external_id: string };
  custom_data: { currency: 'EGP'; value: number; payment_method: string; campaign?: string };
}

export interface UnifiedLogEntry {
  id: string;
  kind: UnifiedLogKind;
  ts: number;
  userName: string;
  role: string;
  deviceLabel: string;
  screenOrEntity: string;
  summary: string;
  details: string;
  channel?: string;
}

export interface TelemetrySnapshot {
  onlineNow: number;
  activeToday: number;
  active7d: number;
  dauRatioPct: number;
  totalSessions: number;
  mobileCount: number;
  tabletCount: number;
  desktopCount: number;
  byAudience: Record<TelemetryAudience, number>;
  avgLoadMs: number;
  avgMobileLoadMs: number;
  avgDesktopLoadMs: number;
  totalErrors: number;
  totalRageClicks: number;
  totalClicks: number;
  totalScreenViews: number;
  topFeatures: TelemetryCountRow[];
  leastUsedFeatures: TelemetryCountRow[];
  featureDwell: TelemetryDwellRow[];
  topButtons: TelemetryCountRow[];
  rageClicks: TelemetryCountRow[];
  recentErrors: TelemetryErrorRow[];
  sharedAccountAlerts: SharedAccountAlert[];
  onlineSessions: LiveTelemetrySession[];
  allSessionsSorted: LiveTelemetrySession[];
  staffActivityRows: TelemetryStaffRow[];
  mediaBuying: MediaBuyingSnapshot;
  unifiedLogs: UnifiedLogEntry[];
  networkAndVitals: NetworkAndVitalsSnapshot;
  deadClicks: DeadClickRow[];
  totalDeadClicks: number;
  formAbandonment: FormAbandonmentRow[];
  memberStickiness: MemberStickinessSnapshot;
  staffShiftScores: StaffShiftScoreRow[];
  environmentBreakdown: EnvironmentBreakdownSnapshot;
}

const ONLINE_WINDOW_MS = 2 * 60 * 1000;
const SHARED_ACCOUNT_WINDOW_MS = 15 * 60 * 1000;
const HEARTBEAT_INTERVAL_MS = 45 * 1000;
const FLUSH_INTERVAL_MS = 20 * 1000;
const MAX_BATCH_EVENTS = 25;
const RAGE_CLICK_WINDOW_MS = 2000;
const RAGE_CLICK_THRESHOLD = 3;
const ATTRIBUTION_STORAGE_KEY = 'mitrixo_telemetry_attribution_v1';
const VISITOR_ID_STORAGE_KEY = 'mitrixo_visitor_id_v1';
const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

export function getOrCreateVisitorId(): string {
  const generate = () => {
    const rand =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID().replace(/-/g, '').slice(0, 20)
        : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
    return `visitor_${rand}`;
  };
  if (typeof window === 'undefined') return generate();
  try {
    const existing = window.localStorage.getItem(VISITOR_ID_STORAGE_KEY);
    if (existing && /^visitor_[a-zA-Z0-9_-]{8,40}$/.test(existing)) {
      return existing;
    }
    const fresh = generate();
    window.localStorage.setItem(VISITOR_ID_STORAGE_KEY, fresh);
    return fresh;
  } catch {
    return generate();
  }
}

export function getStoredAcquisitionAttribution(): AcquisitionAttribution | undefined {
  if (currentAttribution) return currentAttribution;
  if (typeof window === 'undefined') return undefined;
  try {
    const captured = captureAcquisitionAttribution();
    currentAttribution = captured;
    return captured;
  } catch {
    return undefined;
  }
}

export function mapAttributionToLeadSource(
  attr?: AcquisitionAttribution | null
): 'Instagram' | 'Facebook' | 'TikTok' | 'Google' | 'Website' {
  if (!attr) return 'Website';
  const src = String(attr.utmSource || '').toLowerCase();
  const ref = String(attr.referrer || '').toLowerCase();
  if (src.includes('instagram') || src === 'ig' || ref.includes('instagram.com')) return 'Instagram';
  if (attr.fbclid || src.includes('facebook') || src === 'fb' || src === 'meta' || ref.includes('facebook.com')) return 'Facebook';
  if (attr.ttclid || src.includes('tiktok') || src === 'tt' || ref.includes('tiktok.com')) return 'TikTok';
  if (attr.gclid || src.includes('google') || src.includes('youtube') || ref.includes('google.')) return 'Google';
  return 'Website';
}

export function canAccessLiveTelemetry(email?: string | null, tenant: string = 'inzan'): boolean {
  const normalized = String(email || '').trim().toLowerCase();
  if (!normalized) return false;
  const normTenant = normalizeTelemetryTenant(tenant);
  if (!normTenant) return false;
  return LIVE_TELEMETRY_OWNERS_BY_TENANT[normTenant].includes(normalized);
}

export function resolveTelemetryAudience(role?: string | null): TelemetryAudience {
  const r = String(role || '').trim().toLowerCase();
  if (r === 'visitor' || r === 'guest') return 'visitor';
  if (r === 'client' || r === 'member') return 'member';
  if (r === 'coach' || r === 'fitness_manager' || r === 'studio_manager' || r === 'trainer') {
    return 'coach';
  }
  return 'staff';
}

export function getCairoDayKey(tsMs: number = Date.now()): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Cairo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(tsMs));
  } catch {
    return new Date(tsMs).toISOString().slice(0, 10);
  }
}

export function getCairoDayAndHour(tsMs: number): { dayIdx: number; hour: number } {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Africa/Cairo',
      weekday: 'short',
      hour: '2-digit',
      hour12: false,
    }).formatToParts(new Date(tsMs));
    const wd = parts.find((p) => p.type === 'weekday')?.value || 'Sun';
    const hrRaw = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
    const dayIdx = Math.max(0, DAY_LABELS.indexOf(wd as (typeof DAY_LABELS)[number]));
    const hour = Number.isFinite(hrRaw) ? hrRaw % 24 : 0;
    return { dayIdx, hour };
  } catch {
    const d = new Date(tsMs);
    return { dayIdx: d.getDay(), hour: d.getHours() };
  }
}

/**
 * Pure parser for URL search params + referrer -> normalized Media Buying attribution.
 */
export function parseAttributionFromUrl(
  search: string = '',
  pathname: string = '/',
  referrer: string = '',
  nowMs: number = Date.now()
): AcquisitionAttribution {
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  const utmSource = (params.get('utm_source') || '').trim();
  const utmMedium = (params.get('utm_medium') || '').trim();
  const utmCampaign = (params.get('utm_campaign') || '').trim();
  const utmContent = (params.get('utm_content') || '').trim();
  const utmTerm = (params.get('utm_term') || '').trim();
  const fbclid = (params.get('fbclid') || '').trim();
  const gclid = (params.get('gclid') || '').trim();
  const ttclid = (params.get('ttclid') || '').trim();
  const ref = String(referrer || '').trim();
  const srcLow = utmSource.toLowerCase();
  const refLow = ref.toLowerCase();

  let channel = 'Direct / App';
  if (fbclid || srcLow.includes('facebook') || srcLow.includes('instagram') || srcLow === 'ig' || srcLow === 'fb' || srcLow === 'meta') {
    channel = 'Meta / IG Ads';
  } else if (gclid || srcLow.includes('google') || srcLow.includes('youtube')) {
    channel = 'Google Ads';
  } else if (ttclid || srcLow.includes('tiktok') || srcLow === 'tt') {
    channel = 'TikTok Ads';
  } else if (utmCampaign || utmSource || utmMedium) {
    channel = 'Campaign Link';
  } else if (ref && !refLow.includes('localhost')) {
    channel = 'Organic / Referral';
  }

  return {
    utmSource,
    utmMedium,
    utmCampaign,
    utmContent,
    utmTerm,
    fbclid,
    gclid,
    ttclid,
    referrer: ref.slice(0, 180),
    landingPath: String(pathname || '/').slice(0, 120),
    channel,
    hasClickId: Boolean(fbclid || gclid || ttclid),
    capturedAt: nowMs,
  };
}

export function captureAcquisitionAttribution(): AcquisitionAttribution {
  if (typeof window === 'undefined') {
    return parseAttributionFromUrl('', '/', '', Date.now());
  }
  const fresh = parseAttributionFromUrl(
    window.location.search || '',
    window.location.pathname || '/',
    document.referrer || '',
    Date.now()
  );
  const hasCampaignSignal = Boolean(
    fresh.utmSource || fresh.utmCampaign || fresh.utmMedium || fresh.hasClickId
  );
  try {
    const raw = window.sessionStorage.getItem(ATTRIBUTION_STORAGE_KEY);
    if (!hasCampaignSignal && raw) {
      const saved = JSON.parse(raw) as AcquisitionAttribution;
      if (saved && typeof saved === 'object' && saved.channel) return saved;
    }
    window.sessionStorage.setItem(ATTRIBUTION_STORAGE_KEY, JSON.stringify(fresh));
  } catch {
    // Ignore storage errors in private browsing.
  }
  return fresh;
}

export function detectDeviceInfo(): {
  deviceType: TelemetryDeviceType;
  os: string;
  browser: string;
  isPwa: boolean;
  isNativeApp: boolean;
} {
  if (typeof navigator === 'undefined') {
    return {
      deviceType: 'desktop',
      os: 'Unknown',
      browser: 'Unknown',
      isPwa: false,
      isNativeApp: false,
    };
  }
  const ua = navigator.userAgent || '';
  const isNativeApp = /mitrixogymcrmCRM-Mobile|Capacitor|ReactNative/i.test(ua);
  const isTablet = /iPad|Tablet|PlayBook|Silk/i.test(ua) || (/Android/i.test(ua) && !/Mobile/i.test(ua));
  const isMobile =
    isNativeApp ||
    (!isTablet && /iPhone|iPod|Android.*Mobile|Windows Phone|BlackBerry|Mobile/i.test(ua)) ||
    (typeof window !== 'undefined' && window.innerWidth < 768);

  const deviceType: TelemetryDeviceType = isTablet ? 'tablet' : isMobile ? 'mobile' : 'desktop';

  let os = 'Other';
  if (/iPhone|iPad|iPod/i.test(ua)) os = 'iOS';
  else if (/Android/i.test(ua)) os = 'Android';
  else if (/Windows/i.test(ua)) os = 'Windows';
  else if (/Mac OS X|Macintosh/i.test(ua)) os = 'macOS';
  else if (/Linux/i.test(ua)) os = 'Linux';

  let browser = 'Browser';
  if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/CriOS|Chrome\//i.test(ua)) browser = 'Chrome';
  else if (/FxiOS|Firefox\//i.test(ua)) browser = 'Firefox';
  else if (/Safari\//i.test(ua) && !/Chrome|CriOS/i.test(ua)) browser = 'Safari';

  const isPwa =
    typeof window !== 'undefined' &&
    Boolean(
      window.matchMedia?.('(display-mode: standalone)')?.matches ||
        (navigator as unknown as { standalone?: boolean }).standalone
    );

  return { deviceType, os, browser, isPwa, isNativeApp };
}

function toCountRows(map: Map<string, number>, asc = false, limit = 10): TelemetryCountRow[] {
  const entries = Array.from(map.entries()).filter(([k, v]) => k && v > 0);
  const total = entries.reduce((sum, [, v]) => sum + v, 0);
  entries.sort((a, b) => (asc ? a[1] - b[1] : b[1] - a[1]));
  return entries.slice(0, limit).map(([label, count]) => ({
    label,
    count,
    pct: total > 0 ? Math.round((count / total) * 100) : 0,
  }));
}

function parseTimestampMs(raw?: string | number | null): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (!raw) return 0;
  const parsed = Date.parse(String(raw));
  return Number.isFinite(parsed) ? parsed : 0;
}

function isPackageScreen(screen: string): boolean {
  const s = screen.toLowerCase();
  return (
    s.includes('package') ||
    s.includes('storefront:book') ||
    s.includes('storefront:schedule') ||
    s.includes('store') ||
    s.includes('rate') ||
    s.includes('quote')
  );
}

function isPaymentScreen(screen: string): boolean {
  const s = screen.toLowerCase();
  return s.includes('payment') || s.includes('accounting') || s.includes('order_submitted');
}

function isCheckoutScreen(screen: string): boolean {
  const s = screen.toLowerCase();
  return s.includes('checkout') || s.includes('cart');
}

export function aggregateTelemetrySnapshot(
  sessions: LiveTelemetrySession[],
  batches: LiveTelemetryEventBatch[],
  nowMs: number = Date.now(),
  staffDirectory: Array<{ id: string; name?: string; email?: string; role?: string }> = [],
  auditLogs: CrmAuditLogInput[] = [],
  activeMembers: ActiveMemberInput[] = [],
  recentPayments: RecentPaymentInput[] = []
): TelemetrySnapshot {
  const todayKey = getCairoDayKey(nowMs);
  const cutoff7d = nowMs - 7 * 24 * 60 * 60 * 1000;
  const cutoff30d = nowMs - 30 * 24 * 60 * 60 * 1000;
  const sorted = [...sessions].sort((a, b) => (b.lastSeenAt || 0) - (a.lastSeenAt || 0));
  const onlineSessions = sorted.filter((s) => nowMs - (s.lastSeenAt || 0) <= ONLINE_WINDOW_MS);
  const todaySessions = sorted.filter((s) => s.dayKey === todayKey);
  const active7dSessions = sorted.filter((s) => (s.lastSeenAt || 0) >= cutoff7d);
  const active30dSessions = sorted.filter((s) => (s.lastSeenAt || 0) >= cutoff30d);

  // Deduplicate active user IDs for device/audience breakdown using most recent session
  const latestByUser = new Map<string, LiveTelemetrySession>();
  for (const s of sorted) {
    if (!s.userId) continue;
    if (!latestByUser.has(s.userId)) {
      latestByUser.set(s.userId, s);
    }
  }

  let mobileCount = 0;
  let tabletCount = 0;
  let desktopCount = 0;
  const byAudience: Record<TelemetryAudience, number> = { visitor: 0, member: 0, coach: 0, staff: 0 };

  for (const s of latestByUser.values()) {
    if (s.deviceType === 'mobile') mobileCount += 1;
    else if (s.deviceType === 'tablet') tabletCount += 1;
    else desktopCount += 1;
    const aud: TelemetryAudience =
      s.audience === 'visitor' || s.audience === 'member' || s.audience === 'coach'
        ? s.audience
        : 'staff';
    byAudience[aud] += 1;
  }

  // Exit screens ("Where Visitors Stop"): prioritize visitors & members, fall back to all sessions if none
  const exitCounts = new Map<string, number>();
  const exitPool = Array.from(latestByUser.values()).filter(
    (s) => s.audience === 'visitor' || s.audience === 'member'
  );
  const effectiveExitPool = exitPool.length > 0 ? exitPool : Array.from(latestByUser.values());
  for (const s of effectiveExitPool) {
    const scr = String(s.currentScreen || '').trim();
    if (scr) exitCounts.set(scr, (exitCounts.get(scr) || 0) + 1);
  }

  // Shared-account / multi-device anomaly detection (staff/coach active on 2+ devices within 15 min)
  const devicesByUser = new Map<
    string,
    { userName: string; role: string; devices: Set<string>; lastSeenAt: number }
  >();
  for (const s of sorted) {
    if (
      s.audience === 'member' ||
      s.audience === 'visitor' ||
      nowMs - (s.lastSeenAt || 0) > SHARED_ACCOUNT_WINDOW_MS
    ) {
      continue;
    }
    const devKey = `${s.deviceType} · ${s.os} · ${s.browser}`;
    const existing = devicesByUser.get(s.userId) || {
      userName: s.userName || s.email || s.userId,
      role: s.role || 'staff',
      devices: new Set<string>(),
      lastSeenAt: 0,
    };
    existing.devices.add(devKey);
    if ((s.lastSeenAt || 0) > existing.lastSeenAt) existing.lastSeenAt = s.lastSeenAt || 0;
    devicesByUser.set(s.userId, existing);
  }
  const sharedAccountAlerts: SharedAccountAlert[] = [];
  for (const [userId, info] of devicesByUser.entries()) {
    if (info.devices.size >= 2) {
      sharedAccountAlerts.push({
        userId,
        userName: info.userName,
        role: info.role,
        deviceCount: info.devices.size,
        devices: Array.from(info.devices),
        windowMin: 15,
        lastSeenAt: info.lastSeenAt,
      });
    }
  }
  sharedAccountAlerts.sort((a, b) => b.lastSeenAt - a.lastSeenAt);

  // Event & media buying aggregation
  const featureCounts = new Map<string, number>();
  const buttonCounts = new Map<string, number>();
  const rageClickCounts = new Map<string, number>();
  const deadClickMap = new Map<string, { label: string; screen: string; count: number }>();
  const formAbandonMap = new Map<string, { formName: string; lastField: string; count: number }>();
  const apiMap = new Map<string, { sumMs: number; count: number; errorCount: number }>();
  const connectionCounts = new Map<string, number>();
  const viewportCounts = new Map<string, number>();
  const appVersionCounts = new Map<string, number>();
  const callsByUser = new Map<string, number>();
  const dwellByScreen = new Map<string, { sumMs: number; count: number }>();
  const screensByUser = new Map<string, Set<string>>();
  const errors: TelemetryErrorRow[] = [];
  const unifiedLogs: UnifiedLogEntry[] = [];
  let rttSum = 0;
  let rttCnt = 0;
  let totalOfflineDrops = 0;
  let totalDeadClicks = 0;
  let totalApiSamples = 0;
  let totalApiErrors = 0;
  let lcpSum = 0;
  let lcpCnt = 0;
  let inpSum = 0;
  let inpCnt = 0;
  let clsSum = 0;
  let clsCnt = 0;
  let pwaPromptsShown = 0;
  let pwaInstalled = 0;

  const channelCounts = new Map<string, number>();
  const campaignMap = new Map<
    string,
    {
      key: string;
      campaign: string;
      source: string;
      medium: string;
      content: string;
      channel: string;
      sessions: Set<string>;
      users: Set<string>;
      clickIds: number;
      packageUsers: Set<string>;
      paymentUsers: Set<string>;
    }
  >();

  const peakHoursHeatmap: number[][] = Array.from({ length: 7 }, () => Array(24).fill(0));
  const funnelOpenUsers = new Set<string>();
  const funnelPackageUsers = new Set<string>();
  const funnelCheckoutUsers = new Set<string>();
  const funnelLeadUsers = new Set<string>();
  const funnelPaymentUsers = new Set<string>();

  let attributedSessions = 0;
  let clickIdCount = 0;

  for (const s of sorted) {
    const attr = s.attribution;
    const channel = attr?.channel || 'Direct / App';
    channelCounts.set(channel, (channelCounts.get(channel) || 0) + 1);
    if (attr && (attr.utmSource || attr.utmCampaign || attr.hasClickId)) {
      attributedSessions += 1;
    }
    if (attr?.hasClickId) {
      clickIdCount += 1;
    }
    const campName = attr?.utmCampaign || '(organic / direct)';
    const srcName = attr?.utmSource || (channel === 'Direct / App' ? 'direct' : channel.toLowerCase());
    const medName = attr?.utmMedium || '—';
    const contentName = attr?.utmContent || '—';
    const campKey = `${channel}|${campName}|${srcName}|${contentName}`;
    const cRow = campaignMap.get(campKey) || {
      key: campKey,
      campaign: campName,
      source: srcName,
      medium: medName,
      content: contentName,
      channel,
      sessions: new Set<string>(),
      users: new Set<string>(),
      clickIds: 0,
      packageUsers: new Set<string>(),
      paymentUsers: new Set<string>(),
    };
    cRow.sessions.add(s.id);
    if (s.userId) cRow.users.add(s.userId);
    if (attr?.hasClickId) cRow.clickIds += 1;
    campaignMap.set(campKey, cRow);

    if (s.userId) {
      funnelOpenUsers.add(s.userId);
      if (isPackageScreen(s.currentScreen || '')) {
        funnelPackageUsers.add(s.userId);
        cRow.packageUsers.add(s.userId);
      }
      if (isCheckoutScreen(s.currentScreen || '')) {
        funnelCheckoutUsers.add(s.userId);
      }
      if (isPaymentScreen(s.currentScreen || '')) {
        funnelPaymentUsers.add(s.userId);
        cRow.paymentUsers.add(s.userId);
      }
      if ((s.currentScreen || '').toLowerCase().includes('lead')) {
        funnelLeadUsers.add(s.userId);
      }
    }

    // Heatmap count from session start / last seen
    const { dayIdx, hour } = getCairoDayAndHour(s.lastSeenAt || s.sessionStartedAt || nowMs);
    peakHoursHeatmap[dayIdx][hour] += 1;

    // Network, viewport, app version & offline drops
    const netType = String(s.networkType || '').trim().toLowerCase();
    if (netType) connectionCounts.set(netType.toUpperCase(), (connectionCounts.get(netType.toUpperCase()) || 0) + 1);
    if (typeof s.networkRttMs === 'number' && s.networkRttMs > 0) {
      rttSum += s.networkRttMs;
      rttCnt += 1;
    }
    totalOfflineDrops += Number(s.offlineDropsCount || 0);
    if (s.viewport) viewportCounts.set(s.viewport, (viewportCounts.get(s.viewport) || 0) + 1);
    if (s.appVersion) appVersionCounts.set(s.appVersion, (appVersionCounts.get(s.appVersion) || 0) + 1);
  }

  let loadSum = 0;
  let loadCnt = 0;
  let mobLoadSum = 0;
  let mobLoadCnt = 0;
  let deskLoadSum = 0;
  let deskLoadCnt = 0;
  let totalClicks = 0;
  let totalRageClicks = 0;
  let totalScreenViews = 0;

  for (const batch of batches) {
    const events = Array.isArray(batch.events) ? batch.events : [];
    const deviceLabel = `${batch.deviceType === 'mobile' ? 'Mobile' : batch.deviceType === 'tablet' ? 'Tablet' : 'PC'} · ${batch.os || ''}`.trim();
    const bChannel = batch.attribution?.channel;

    for (let i = 0; i < events.length; i += 1) {
      const ev = events[i];
      if (!ev) continue;
      const evTs = Number(ev.ts || batch.createdAt || 0);
      if (evTs > 0 && (ev.type === 'screen_view' || ev.type === 'button_click')) {
        const { dayIdx, hour } = getCairoDayAndHour(evTs);
        peakHoursHeatmap[dayIdx][hour] += 1;
      }

      if (ev.type === 'screen_view') {
        totalScreenViews += 1;
        const scr = String(ev.label || ev.screen || 'unknown').trim();
        if (scr) {
          featureCounts.set(scr, (featureCounts.get(scr) || 0) + 1);
          if (batch.userId) {
            if (!screensByUser.has(batch.userId)) screensByUser.set(batch.userId, new Set());
            screensByUser.get(batch.userId)!.add(scr);
            if (isPackageScreen(scr)) funnelPackageUsers.add(batch.userId);
            if (isCheckoutScreen(scr)) funnelCheckoutUsers.add(batch.userId);
            if (isPaymentScreen(scr)) funnelPaymentUsers.add(batch.userId);
            if (scr.toLowerCase().includes('lead')) funnelLeadUsers.add(batch.userId);
          }
          if (ev.dwellMs && ev.dwellMs > 500 && ev.dwellMs < 3_600_000) {
            const dw = dwellByScreen.get(scr) || { sumMs: 0, count: 0 };
            dw.sumMs += ev.dwellMs;
            dw.count += 1;
            dwellByScreen.set(scr, dw);
          }
          unifiedLogs.push({
            id: `ev-${batch.id || batch.sessionId}-${i}`,
            kind: 'screen',
            ts: evTs,
            userName: batch.userName || 'Unknown',
            role: batch.role || '',
            deviceLabel,
            screenOrEntity: scr,
            summary: `Opened ${scr}`,
            details: ev.dwellMs ? `Spent ~${Math.round(ev.dwellMs / 1000)}s on screen` : '',
            channel: bChannel,
          });
        }
      } else if (ev.type === 'button_click') {
        totalClicks += 1;
        const lbl = String(ev.label || '').trim();
        if (lbl) {
          buttonCounts.set(lbl, (buttonCounts.get(lbl) || 0) + 1);
          unifiedLogs.push({
            id: `ev-${batch.id || batch.sessionId}-${i}`,
            kind: 'click',
            ts: evTs,
            userName: batch.userName || 'Unknown',
            role: batch.role || '',
            deviceLabel,
            screenOrEntity: ev.screen || '',
            summary: `Clicked "${lbl}"`,
            details: `On ${ev.screen || 'app'}`,
            channel: bChannel,
          });
        }
      } else if (ev.type === 'rage_click') {
        totalRageClicks += 1;
        const lbl = String(ev.label || 'Unknown control').trim();
        rageClickCounts.set(lbl, (rageClickCounts.get(lbl) || 0) + 1);
        errors.push({
          id: `rc-${batch.id || batch.sessionId}-${i}`,
          userName: batch.userName || 'Unknown',
          role: batch.role || '',
          audience: batch.audience || 'staff',
          deviceType: batch.deviceType || 'desktop',
          os: batch.os || '',
          screen: ev.screen || '',
          message: `Rage-clicked "${lbl}" (3+ rapid taps)`,
          ts: evTs,
          kind: 'rage_click',
        });
        unifiedLogs.push({
          id: `ev-${batch.id || batch.sessionId}-${i}`,
          kind: 'rage_click',
          ts: evTs,
          userName: batch.userName || 'Unknown',
          role: batch.role || '',
          deviceLabel,
          screenOrEntity: ev.screen || '',
          summary: `Rage-clicked "${lbl}"`,
          details: 'Possible dead or slow button (3+ taps in 2s)',
          channel: bChannel,
        });
      } else if (ev.type === 'funnel_step') {
        const lblLow = String(ev.label || '').toLowerCase();
        if (batch.userId) {
          funnelOpenUsers.add(batch.userId);
          if (lblLow.includes('viewed_package') || lblLow.includes('viewed package')) {
            funnelPackageUsers.add(batch.userId);
          }
          if (lblLow.includes('added_to_cart') || lblLow.includes('started_checkout') || lblLow.includes('cart') || lblLow.includes('checkout')) {
            funnelCheckoutUsers.add(batch.userId);
          }
          if (lblLow.includes('lead_captured') || lblLow.includes('lead')) {
            funnelLeadUsers.add(batch.userId);
          }
          if (lblLow.includes('order_submitted') || lblLow.includes('purchase') || lblLow.includes('payment')) {
            funnelPaymentUsers.add(batch.userId);
          }
        }
        unifiedLogs.push({
          id: `ev-${batch.id || batch.sessionId}-${i}`,
          kind: 'funnel',
          ts: evTs,
          userName: batch.userName || 'Unknown',
          role: batch.role || '',
          deviceLabel,
          screenOrEntity: ev.screen || '',
          summary: `Funnel: ${ev.label}`,
          details: bChannel ? `Channel: ${bChannel}` : '',
          channel: bChannel,
        });
      } else if (ev.type === 'perf_sample' && Number(ev.loadMs) > 0 && Number(ev.loadMs) < 120_000) {
        const ms = Number(ev.loadMs);
        loadSum += ms;
        loadCnt += 1;
        if (batch.deviceType === 'mobile' || batch.deviceType === 'tablet') {
          mobLoadSum += ms;
          mobLoadCnt += 1;
        } else {
          deskLoadSum += ms;
          deskLoadCnt += 1;
        }
      } else if (ev.type === 'app_error') {
        const msg = String(ev.errorMsg || ev.label || 'Unknown error').slice(0, 220);
        errors.push({
          id: `${batch.id || batch.sessionId}-${i}`,
          userName: batch.userName || 'Unknown',
          role: batch.role || '',
          audience: batch.audience || 'staff',
          deviceType: batch.deviceType || 'desktop',
          os: batch.os || '',
          screen: ev.screen || '',
          message: msg,
          ts: evTs,
          kind: 'error',
        });
        unifiedLogs.push({
          id: `ev-${batch.id || batch.sessionId}-${i}`,
          kind: 'error',
          ts: evTs,
          userName: batch.userName || 'Unknown',
          role: batch.role || '',
          deviceLabel,
          screenOrEntity: ev.screen || '',
          summary: 'App Error',
          details: msg,
          channel: bChannel,
        });
      } else if (ev.type === 'dead_click') {
        totalDeadClicks += 1;
        const lbl = String(ev.label || 'Unresponsive element').trim();
        const scr = String(ev.screen || 'unknown').trim();
        const dKey = `${scr}|${lbl}`;
        const prev = deadClickMap.get(dKey) || { label: lbl, screen: scr, count: 0 };
        prev.count += 1;
        deadClickMap.set(dKey, prev);
        unifiedLogs.push({
          id: `ev-${batch.id || batch.sessionId}-${i}`,
          kind: 'dead_click',
          ts: evTs,
          userName: batch.userName || 'Unknown',
          role: batch.role || '',
          deviceLabel,
          screenOrEntity: scr,
          summary: `Dead-clicked "${lbl}"`,
          details: 'Non-interactive element tap',
          channel: bChannel,
        });
      } else if (ev.type === 'api_sample') {
        totalApiSamples += 1;
        const ep = String(ev.endpoint || ev.label || 'api').slice(0, 80);
        const isErr = Number(ev.httpStatus || 0) >= 400;
        if (isErr) totalApiErrors += 1;
        const ms = Number(ev.loadMs || 0);
        const row = apiMap.get(ep) || { sumMs: 0, count: 0, errorCount: 0 };
        row.sumMs += ms;
        row.count += 1;
        if (isErr) row.errorCount += 1;
        apiMap.set(ep, row);
        if (isErr) {
          unifiedLogs.push({
            id: `ev-${batch.id || batch.sessionId}-${i}`,
            kind: 'api_error',
            ts: evTs,
            userName: batch.userName || 'Unknown',
            role: batch.role || '',
            deviceLabel,
            screenOrEntity: ep,
            summary: `API HTTP ${ev.httpStatus}`,
            details: ms > 0 ? `${ms}ms on ${ev.screen || 'app'}` : `On ${ev.screen || 'app'}`,
            channel: bChannel,
          });
        }
      } else if (ev.type === 'web_vital') {
        const val = Number(ev.vitalValue || 0);
        if (ev.vitalName === 'LCP' && val > 0 && val < 60_000) {
          lcpSum += val;
          lcpCnt += 1;
        } else if (ev.vitalName === 'INP' && val > 0 && val < 10_000) {
          inpSum += val;
          inpCnt += 1;
        } else if (ev.vitalName === 'CLS' && val >= 0 && val < 10) {
          clsSum += val;
          clsCnt += 1;
        }
      } else if (ev.type === 'form_abandon') {
        const fName = String(ev.formName || ev.label || 'Form').trim();
        const fld = String(ev.fieldName || 'unknown').trim();
        const fKey = `${fName}|${fld}`;
        const prev = formAbandonMap.get(fKey) || { formName: fName, lastField: fld, count: 0 };
        prev.count += 1;
        formAbandonMap.set(fKey, prev);
        unifiedLogs.push({
          id: `ev-${batch.id || batch.sessionId}-${i}`,
          kind: 'form_abandon',
          ts: evTs,
          userName: batch.userName || 'Unknown',
          role: batch.role || '',
          deviceLabel,
          screenOrEntity: fName,
          summary: `Abandoned "${fName}"`,
          details: `Last field: ${fld}`,
          channel: bChannel,
        });
      } else if (ev.type === 'pwa_install') {
        if (ev.label === 'prompt_shown') pwaPromptsShown += 1;
        else if (ev.label === 'installed') pwaInstalled += 1;
      }
      // Count staff call actions inside clicks for shift output score
      if (
        ev.type === 'button_click' &&
        batch.userId &&
        /\b(call|dial|whatsapp)\b/i.test(String(ev.label || ''))
      ) {
        callsByUser.set(batch.userId, (callsByUser.get(batch.userId) || 0) + 1);
      }
    }
  }

  // Merge CRM business Audit Logs (`auditLogs`)
  for (const log of auditLogs || []) {
    const ts = parseTimestampMs(log.timestamp);
    unifiedLogs.push({
      id: `audit-${log.id}`,
      kind: 'audit',
      ts,
      userName: log.userName || log.userId || 'Staff',
      role: log.branch || 'CRM',
      deviceLabel: 'Audit Log',
      screenOrEntity: `${log.entityType || 'record'}${log.entityId ? ` #${String(log.entityId).slice(0, 12)}` : ''}`,
      summary: String(log.action || 'UPDATED').toUpperCase(),
      details: String(log.details || log.reason || '').slice(0, 240),
    });
  }

  unifiedLogs.sort((a, b) => b.ts - a.ts);
  errors.sort((a, b) => b.ts - a.ts);

  // Build Campaigns table
  const campaigns: CampaignAttributionRow[] = Array.from(campaignMap.values())
    .map((c) => ({
      key: c.key,
      campaign: c.campaign,
      source: c.source,
      medium: c.medium,
      content: c.content,
      channel: c.channel,
      sessions: c.sessions.size,
      uniqueUsers: c.users.size,
      clickIds: c.clickIds,
      packageViews: c.packageUsers.size,
      paymentViews: c.paymentUsers.size,
      convPct:
        c.users.size > 0 ? Math.round((c.paymentUsers.size / c.users.size) * 100) : 0,
    }))
    .sort((a, b) => b.sessions - a.sessions);

  // Build 5-Step Conversion Funnel (Ad/Visitor -> Packages -> Checkout/Cart -> Lead Phone -> Order/Payment)
  const rawFunnel = [
    { step: 'Visitors / App Opened', count: funnelOpenUsers.size },
    { step: 'Viewed Packages / Schedule', count: funnelPackageUsers.size },
    { step: 'Started Checkout / Cart', count: funnelCheckoutUsers.size },
    { step: 'Phone / Lead Captured', count: funnelLeadUsers.size },
    { step: 'Order / Payment', count: funnelPaymentUsers.size },
  ];
  const topCount = Math.max(1, rawFunnel[0].count);
  const funnel: FunnelStepRow[] = rawFunnel.map((row, idx) => {
    const prev = idx > 0 ? Math.max(1, rawFunnel[idx - 1].count) : topCount;
    const dropOffPct =
      idx === 0 || rawFunnel[idx - 1].count === 0
        ? 0
        : Math.max(0, Math.round(((prev - row.count) / prev) * 100));
    return {
      step: row.step,
      count: row.count,
      pctOfTop: rawFunnel[0].count === 0 ? 0 : Math.round((row.count / topCount) * 100),
      dropOffPct,
    };
  });

  // Heatmap peak windows
  let maxHeatmapCell = 0;
  const flatWindows: PeakWindowRow[] = [];
  for (let d = 0; d < 7; d += 1) {
    for (let h = 0; h < 24; h += 1) {
      const cnt = peakHoursHeatmap[d][h];
      if (cnt > maxHeatmapCell) maxHeatmapCell = cnt;
      if (cnt > 0) {
        const hh = `${String(h).padStart(2, '0')}:00`;
        flatWindows.push({
          dayLabel: DAY_LABELS[d],
          hour: h,
          label: `${DAY_LABELS[d]} ${hh}`,
          count: cnt,
        });
      }
    }
  }
  flatWindows.sort((a, b) => b.count - a.count);

  const featureDwell: TelemetryDwellRow[] = Array.from(dwellByScreen.entries())
    .map(([screen, v]) => ({
      screen,
      avgSec: Math.round(v.sumMs / v.count / 1000),
      samples: v.count,
    }))
    .sort((a, b) => b.avgSec - a.avgSec)
    .slice(0, 10);

  // Build Staff Adoption & Performance table comparing directory vs actual telemetry
  const staffActivityRows: TelemetryStaffRow[] = staffDirectory
    .filter((u) => {
      const r = String(u.role || '').toLowerCase();
      return r !== 'client' && r !== 'member';
    })
    .map((u) => {
      const userSessions = sorted.filter((s) => s.userId === u.id);
      const latest = userSessions[0];
      const userToday = userSessions.filter((s) => s.dayKey === todayKey);
      const actionsCount = userToday.reduce((sum, s) => sum + (Number(s.actionsCount) || 0), 0);
      const errorsCount = userToday.reduce((sum, s) => sum + (Number(s.errorsCount) || 0), 0);
      const rageClicksCount = userToday.reduce(
        (sum, s) => sum + (Number(s.rageClicksCount) || 0),
        0
      );
      const isOnline = Boolean(latest && nowMs - (latest.lastSeenAt || 0) <= ONLINE_WINDOW_MS);
      const screensVisited = screensByUser.get(u.id)?.size || 0;
      return {
        userId: u.id,
        name: u.name || u.email || u.id,
        email: u.email || '',
        role: u.role || 'staff',
        isOnline,
        activeToday: userToday.length > 0,
        lastSeenAt: latest?.lastSeenAt || 0,
        deviceLabel: latest
          ? `${latest.deviceType === 'mobile' ? 'Mobile' : latest.deviceType === 'tablet' ? 'Tablet' : 'PC'} · ${latest.os}`
          : '—',
        currentScreen: latest?.currentScreen || '—',
        actionsCount,
        errorsCount,
        rageClicksCount,
        screensVisited,
      };
    })
    .sort(
      (a, b) =>
        Number(b.isOnline) - Number(a.isOnline) ||
        Number(b.activeToday) - Number(a.activeToday) ||
        b.actionsCount - a.actionsCount ||
        b.lastSeenAt - a.lastSeenAt
    );

  const activeTodayCount = new Set(todaySessions.map((s) => s.userId)).size;
  const active7dCount = new Set(active7dSessions.map((s) => s.userId)).size;
  const active30dCount = new Set(active30dSessions.map((s) => s.userId)).size;

  // Member stickiness (DAU/WAU/MAU) & Silent-Churn Radar (active paying members w/ 0 opens in 14+ days)
  const memberDau = new Set(todaySessions.filter((s) => s.audience === 'member').map((s) => s.userId)).size;
  const memberWau = new Set(active7dSessions.filter((s) => s.audience === 'member').map((s) => s.userId)).size;
  const memberMau = new Set(active30dSessions.filter((s) => s.audience === 'member').map((s) => s.userId)).size;
  const memberLastSeen = new Map<string, number>();
  for (const s of sorted) {
    if (!s.userId) continue;
    const prev = memberLastSeen.get(s.userId) || 0;
    if ((s.lastSeenAt || 0) > prev) memberLastSeen.set(s.userId, s.lastSeenAt || 0);
  }
  const silentChurnMembers: SilentChurnMemberRow[] = (activeMembers || [])
    .filter((m) => {
      const st = String(m.status || '').toLowerCase();
      return m.id && (st === 'active' || st === 'nearly expired' || st === '');
    })
    .map((m) => {
      const last = memberLastSeen.get(m.id) || 0;
      const daysSinceOpen = last > 0 ? Math.floor((nowMs - last) / 86_400_000) : null;
      return {
        clientId: m.id,
        name: m.name || m.id,
        phone: m.phone || '',
        packageType: m.packageType || '—',
        daysSinceOpen,
      };
    })
    .filter((m) => m.daysSinceOpen === null || m.daysSinceOpen >= 14)
    .sort((a, b) => (b.daysSinceOpen ?? 9999) - (a.daysSinceOpen ?? 9999))
    .slice(0, 25);

  // Staff Shift Activity vs Output Score
  const paymentsByStaff = new Map<string, number>();
  for (const p of recentPayments || []) {
    const uid = p.recordedBy || p.sales_rep_id || '';
    if (uid) paymentsByStaff.set(uid, (paymentsByStaff.get(uid) || 0) + 1);
  }
  const staffShiftScores: StaffShiftScoreRow[] = staffActivityRows
    .map((row) => {
      const userSess = sorted.filter((s) => s.userId === row.userId);
      const activeMinutes = userSess.reduce((sum, s) => sum + Number(s.activeMinutes || 0), 0);
      const idleMinutes = userSess.reduce((sum, s) => sum + Number(s.idleMinutes || 0), 0);
      const paymentsLogged = paymentsByStaff.get(row.userId) || 0;
      const callsLogged = callsByUser.get(row.userId) || 0;
      const rawScore = Math.round(
        Math.min(100, row.actionsCount * 0.4 + paymentsLogged * 12 + callsLogged * 4 + activeMinutes * 0.5)
      );
      return {
        userId: row.userId,
        userName: row.name,
        role: row.role,
        activeMinutes,
        idleMinutes,
        actions: row.actionsCount,
        paymentsLogged,
        callsLogged,
        efficiencyScore: rawScore,
      };
    })
    .sort((a, b) => b.efficiencyScore - a.efficiencyScore || b.actions - a.actions);

  const slowApiCalls: SlowApiRow[] = Array.from(apiMap.entries())
    .map(([endpoint, v]) => ({
      endpoint,
      avgMs: v.count > 0 ? Math.round(v.sumMs / v.count) : 0,
      count: v.count,
      errorCount: v.errorCount,
    }))
    .sort((a, b) => b.errorCount - a.errorCount || b.avgMs - a.avgMs)
    .slice(0, 12);

  const deadClicks: DeadClickRow[] = Array.from(deadClickMap.values())
    .sort((a, b) => b.count - a.count)
    .slice(0, 12);

  const formAbandonment: FormAbandonmentRow[] = Array.from(formAbandonMap.values())
    .sort((a, b) => b.count - a.count)
    .slice(0, 12);

  const activePwaUsers = Array.from(latestByUser.values()).filter((s) => s.isPwa).length;
  const pwaInstallRatePct =
    pwaPromptsShown > 0
      ? Math.min(100, Math.round((pwaInstalled / pwaPromptsShown) * 100))
      : latestByUser.size > 0
      ? Math.round((activePwaUsers / latestByUser.size) * 100)
      : 0;

  return {
    onlineNow: new Set(onlineSessions.map((s) => s.userId)).size,
    activeToday: activeTodayCount,
    active7d: active7dCount,
    dauRatioPct: active7dCount > 0 ? Math.round((activeTodayCount / active7dCount) * 100) : 0,
    totalSessions: sorted.length,
    mobileCount,
    tabletCount,
    desktopCount,
    byAudience,
    avgLoadMs: loadCnt > 0 ? Math.round(loadSum / loadCnt) : 0,
    avgMobileLoadMs: mobLoadCnt > 0 ? Math.round(mobLoadSum / mobLoadCnt) : 0,
    avgDesktopLoadMs: deskLoadCnt > 0 ? Math.round(deskLoadSum / deskLoadCnt) : 0,
    totalErrors: errors.filter((e) => e.kind !== 'rage_click').length,
    totalRageClicks,
    totalClicks,
    totalScreenViews,
    topFeatures: toCountRows(featureCounts, false, 10),
    leastUsedFeatures: toCountRows(featureCounts, true, 8),
    featureDwell,
    topButtons: toCountRows(buttonCounts, false, 12),
    rageClicks: toCountRows(rageClickCounts, false, 10),
    recentErrors: errors.slice(0, 60),
    sharedAccountAlerts,
    onlineSessions,
    allSessionsSorted: sorted,
    staffActivityRows,
    mediaBuying: {
      channels: toCountRows(channelCounts, false, 8),
      campaigns,
      funnel,
      exitScreens: toCountRows(exitCounts, false, 8),
      peakHoursHeatmap,
      maxHeatmapCell,
      topWindows: flatWindows.slice(0, 4),
      attributionCoveragePct:
        sorted.length > 0 ? Math.round((attributedSessions / sorted.length) * 100) : 0,
      clickIdCount,
      totalAttributedSessions: attributedSessions,
    },
    unifiedLogs: unifiedLogs.slice(0, 300),
    networkAndVitals: {
      byConnectionType: toCountRows(connectionCounts, false, 6),
      avgRttMs: rttCnt > 0 ? Math.round(rttSum / rttCnt) : 0,
      totalOfflineDrops,
      webVitals: {
        lcpMs: lcpCnt > 0 ? Math.round(lcpSum / lcpCnt) : 0,
        inpMs: inpCnt > 0 ? Math.round(inpSum / inpCnt) : 0,
        cls: clsCnt > 0 ? Number((clsSum / clsCnt).toFixed(3)) : 0,
      },
      slowApiCalls,
      apiErrorRatePct: totalApiSamples > 0 ? Math.round((totalApiErrors / totalApiSamples) * 100) : 0,
      totalApiSamples,
    },
    deadClicks,
    totalDeadClicks,
    formAbandonment,
    memberStickiness: {
      dau: memberDau || activeTodayCount,
      wau: memberWau || active7dCount,
      mau: memberMau || active30dCount,
      stickinessPct:
        (memberMau || active30dCount) > 0
          ? Math.round(((memberDau || activeTodayCount) / (memberMau || active30dCount)) * 100)
          : 0,
      silentChurnMembers,
    },
    staffShiftScores,
    environmentBreakdown: {
      viewports: toCountRows(viewportCounts, false, 8),
      appVersions: toCountRows(appVersionCounts, false, 6),
      pwaFunnel: {
        promptsShown: pwaPromptsShown,
        installed: pwaInstalled,
        activePwaUsers,
        installRatePct: pwaInstallRatePct,
      },
    },
  };
}

/**
 * Matches settled CRM payments with Meta click IDs (fbclid) to produce server-ready Meta CAPI payloads.
 */
export function buildMetaCapiPayload(
  sessions: LiveTelemetrySession[],
  payments: RecentPaymentInput[]
): MetaCapiEventPayload[] {
  const attrByUser = new Map<string, AcquisitionAttribution>();
  for (const s of sessions) {
    if (s.userId && s.attribution?.fbclid && !attrByUser.has(s.userId)) {
      attrByUser.set(s.userId, s.attribution);
    }
  }
  const out: MetaCapiEventPayload[] = [];
  for (const p of payments) {
    const cid = String(p.clientId || '');
    const attr = attrByUser.get(cid);
    if (!attr?.fbclid) continue;
    const tsMs = parseTimestampMs(p.date) || Date.now();
    out.push({
      event_name: 'Purchase',
      event_time: Math.floor(tsMs / 1000),
      action_source: 'website',
      event_id: `purchase_${p.id}`,
      user_data: {
        fbc: `fb.1.${Math.floor((attr.capturedAt || tsMs) / 1000)}.${attr.fbclid}`,
        external_id: cid,
      },
      custom_data: {
        currency: 'EGP',
        value: Number(p.amount || 0),
        payment_method: String(p.method || 'Cash'),
        ...(attr.utmCampaign ? { campaign: attr.utmCampaign } : {}),
      },
    });
  }
  return out;
}

/**
 * Matches settled CRM payments with Google click IDs (gclid) for Google Ads Offline Conversion Upload CSV.
 */
export function buildGoogleOfflineConversionsCsv(
  sessions: LiveTelemetrySession[],
  payments: RecentPaymentInput[]
): { rowCount: number; csv: string } {
  const attrByUser = new Map<string, AcquisitionAttribution>();
  for (const s of sessions) {
    if (s.userId && s.attribution?.gclid && !attrByUser.has(s.userId)) {
      attrByUser.set(s.userId, s.attribution);
    }
  }
  const header = 'Google Click ID,Conversion Name,Conversion Time,Conversion Value,Conversion Currency';
  const lines: string[] = [];
  for (const p of payments) {
    const cid = String(p.clientId || '');
    const attr = attrByUser.get(cid);
    if (!attr?.gclid) continue;
    const tsMs = parseTimestampMs(p.date) || Date.now();
    const convTime = new Date(tsMs).toISOString().replace('T', ' ').slice(0, 19) + '+00:00';
    lines.push(`${attr.gclid},Membership Purchase,${convTime},${Number(p.amount || 0)},EGP`);
  }
  return { rowCount: lines.length, csv: [header, ...lines].join('\n') };
}

// ---------- Runtime Tracker (Browser-only, lazy Firestore import) ----------

let activeContext: TelemetryUserContext | null = null;
let listenersBound = false;
let heartbeatTimer: number | null = null;
let flushTimer: number | null = null;
let sessionStartedAt = Date.now();
let actionsCount = 0;
let errorsCount = 0;
let rageClicksCount = 0;
let deadClicksCount = 0;
let offlineDropsCount = 0;
let activeMinutes = 0;
let idleMinutes = 0;
let lastInteractionAt = Date.now();
let lastMinuteTickAt = Date.now();
let avgLoadMs = 0;
let pendingEvents: LiveTelemetryEvent[] = [];
let lastScreen = '';
let lastScreenEnteredAt = 0;
let perfSampleSent = false;
let lastDeadClickAt = 0;
let currentAttribution: AcquisitionAttribution | undefined;
let originalFetch: typeof window.fetch | null = null;
let activeFormDraft: { formName: string; fieldName: string; submitted: boolean } | null = null;
const recentClickHistory = new Map<string, number[]>();
const deviceInfo = detectDeviceInfo();

function readNetworkAndEnv(): {
  networkType?: string;
  networkRttMs?: number;
  viewport?: string;
  appVersion?: string;
} {
  if (typeof window === 'undefined') return {};
  const nav = navigator as Navigator & {
    connection?: { effectiveType?: string; rtt?: number };
  };
  const metaCommit =
    typeof document !== 'undefined'
      ? document.querySelector('meta[name="build-commit"]')?.getAttribute('content') || ''
      : '';
  return {
    ...(nav.connection?.effectiveType ? { networkType: nav.connection.effectiveType } : {}),
    ...(typeof nav.connection?.rtt === 'number' && nav.connection.rtt > 0
      ? { networkRttMs: Math.round(nav.connection.rtt) }
      : {}),
    viewport: `${window.innerWidth}x${window.innerHeight}`,
    appVersion: metaCommit || 'v12.5',
  };
}

function sanitizeApiEndpoint(input: RequestInfo | URL): string {
  try {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const u = new URL(raw, window.location.origin);
    return u.pathname.slice(0, 80) || '/';
  } catch {
    return '/api';
  }
}

function getSessionDocId(ctx: TelemetryUserContext): string {
  const safeUser = String(ctx.userId || 'anon').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40);
  return `${safeUser}_${deviceInfo.deviceType}_${getCairoDayKey()}`;
}

function enqueueEvent(ev: LiveTelemetryEvent): void {
  if (!activeContext) return;
  pendingEvents.push(ev);
  if (pendingEvents.length >= MAX_BATCH_EVENTS) {
    void flushEvents();
  }
}

async function sendHeartbeat(): Promise<void> {
  if (!activeContext || typeof document === 'undefined' || document.visibilityState === 'hidden') {
    return;
  }
  const now = Date.now();
  if (now - lastMinuteTickAt >= 60_000) {
    const mins = Math.max(1, Math.min(5, Math.floor((now - lastMinuteTickAt) / 60_000)));
    if (now - lastInteractionAt <= 2 * 60_000) activeMinutes += mins;
    else idleMinutes += mins;
    lastMinuteTickAt = now;
  }
  try {
    const [{ doc, setDoc }, { db }] = await Promise.all([
      import('firebase/firestore'),
      import('../firebase'),
    ]);
    const id = getSessionDocId(activeContext);
    const env = readNetworkAndEnv();
    const payload: LiveTelemetrySession = {
      id,
      userId: activeContext.userId,
      userName: activeContext.userName,
      email: activeContext.email,
      role: activeContext.role,
      audience: activeContext.audience,
      deviceType: deviceInfo.deviceType,
      os: deviceInfo.os,
      browser: deviceInfo.browser,
      isPwa: deviceInfo.isPwa,
      isNativeApp: deviceInfo.isNativeApp,
      currentScreen: activeContext.currentScreen,
      lastSeenAt: now,
      sessionStartedAt,
      actionsCount,
      errorsCount,
      rageClicksCount,
      deadClicksCount,
      offlineDropsCount,
      activeMinutes,
      idleMinutes,
      ...env,
      avgLoadMs,
      dayKey: getCairoDayKey(now),
      ...(currentAttribution ? { attribution: currentAttribution } : {}),
    };
    await setDoc(doc(db, 'live_telemetry_sessions', id), payload, { merge: true });
  } catch {
    // Telemetry must never disrupt user workflows.
  }
}

async function flushEvents(): Promise<void> {
  if (!activeContext || pendingEvents.length === 0) return;
  const batchEvents = pendingEvents.splice(0, MAX_BATCH_EVENTS);
  try {
    const [{ addDoc, collection }, { db }] = await Promise.all([
      import('firebase/firestore'),
      import('../firebase'),
    ]);
    const now = Date.now();
    const batchDoc: LiveTelemetryEventBatch = {
      sessionId: getSessionDocId(activeContext),
      userId: activeContext.userId,
      userName: activeContext.userName,
      role: activeContext.role,
      audience: activeContext.audience,
      deviceType: deviceInfo.deviceType,
      os: deviceInfo.os,
      dayKey: getCairoDayKey(now),
      createdAt: now,
      ...(currentAttribution ? { attribution: currentAttribution } : {}),
      events: batchEvents,
    };
    await addDoc(collection(db, 'live_telemetry_events'), batchDoc);
  } catch {
    // Drop silently on transient network failures so memory never grows.
  }
}

function extractButtonLabel(el: HTMLElement): string {
  const tourAttr = el.getAttribute('data-tour');
  if (tourAttr) return tourAttr.replace(/[-_]+/g, ' ').trim().slice(0, 48);
  const aria = el.getAttribute('aria-label');
  if (aria) return aria.trim().slice(0, 48);
  const title = el.getAttribute('title');
  if (title) return title.trim().slice(0, 48);
  const rawText = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
  if (!rawText || rawText.length > 48) return '';
  return rawText;
}

function bindListenersOnce(): void {
  if (listenersBound || typeof window === 'undefined' || typeof document === 'undefined') return;
  listenersBound = true;

  if (!perfSampleSent) {
    perfSampleSent = true;
    window.setTimeout(() => {
      try {
        const nav = performance.getEntriesByType?.('navigation')?.[0] as
          | PerformanceNavigationTiming
          | undefined;
        const loadMs = nav ? Math.round(nav.loadEventEnd || nav.domContentLoadedEventEnd || 0) : 0;
        if (loadMs > 0 && loadMs < 120_000) {
          avgLoadMs = loadMs;
          enqueueEvent({
            type: 'perf_sample',
            label: 'initial_load',
            screen: activeContext?.currentScreen || 'app',
            ts: Date.now(),
            loadMs,
          });
        }
      } catch {}
    }, 2500);
  }

  // Core Web Vitals observers (LCP, CLS, FID/INP)
  try {
    if (typeof PerformanceObserver !== 'undefined') {
      const lcpObs = new PerformanceObserver((list) => {
        const entries = list.getEntries();
        const last = entries[entries.length - 1];
        if (last && last.startTime > 0 && last.startTime < 60_000) {
          enqueueEvent({
            type: 'web_vital',
            label: 'LCP',
            screen: activeContext?.currentScreen || 'app',
            ts: Date.now(),
            vitalName: 'LCP',
            vitalValue: Math.round(last.startTime),
          });
          lcpObs.disconnect();
        }
      });
      lcpObs.observe({ type: 'largest-contentful-paint', buffered: true });

      let clsAccum = 0;
      const clsObs = new PerformanceObserver((list) => {
        for (const entry of list.getEntries() as Array<PerformanceEntry & { hadRecentInput?: boolean; value?: number }>) {
          if (!entry.hadRecentInput && entry.value) clsAccum += entry.value;
        }
        if (clsAccum > 0 && clsAccum < 10) {
          enqueueEvent({
            type: 'web_vital',
            label: 'CLS',
            screen: activeContext?.currentScreen || 'app',
            ts: Date.now(),
            vitalName: 'CLS',
            vitalValue: Number(clsAccum.toFixed(3)),
          });
        }
      });
      clsObs.observe({ type: 'layout-shift', buffered: true });

      const inpObs = new PerformanceObserver((list) => {
        const entry = list.getEntries()[0] as (PerformanceEntry & { processingStart?: number }) | undefined;
        if (entry && entry.processingStart) {
          const delay = Math.round(entry.processingStart - entry.startTime);
          if (delay > 0 && delay < 10_000) {
            enqueueEvent({
              type: 'web_vital',
              label: 'INP',
              screen: activeContext?.currentScreen || 'app',
              ts: Date.now(),
              vitalName: 'INP',
              vitalValue: delay,
            });
            inpObs.disconnect();
          }
        }
      });
      inpObs.observe({ type: 'first-input', buffered: true });
    }
  } catch {}

  // Passive fetch latency & HTTP 4xx/5xx sampler (sanitized pathname only)
  try {
    if (!originalFetch && typeof window.fetch === 'function') {
      originalFetch = window.fetch.bind(window);
      window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
        const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        const skip =
          !activeContext ||
          rawUrl.includes('live_telemetry') ||
          rawUrl.includes('firestore.googleapis.com/google.firestore.v1.Firestore/Listen');
        if (skip || !originalFetch) {
          return (originalFetch || fetch)(input, init);
        }
        const t0 = Date.now();
        try {
          const res = await originalFetch(input, init);
          const ms = Date.now() - t0;
          if (ms >= 2000 || res.status >= 400) {
            enqueueEvent({
              type: 'api_sample',
              label: `HTTP ${res.status}`,
              endpoint: sanitizeApiEndpoint(input),
              httpStatus: res.status,
              loadMs: ms,
              screen: activeContext?.currentScreen || 'app',
              ts: Date.now(),
            });
          }
          return res;
        } catch (err) {
          enqueueEvent({
            type: 'api_sample',
            label: 'NETWORK_FAIL',
            endpoint: sanitizeApiEndpoint(input),
            httpStatus: 599,
            loadMs: Date.now() - t0,
            screen: activeContext?.currentScreen || 'app',
            ts: Date.now(),
          });
          throw err;
        }
      };
    }
  } catch {}

  // Track activity timestamps for active vs idle shift scoring
  const markActive = () => {
    lastInteractionAt = Date.now();
  };
  window.addEventListener('pointerdown', markActive, { passive: true });
  window.addEventListener('keydown', markActive, { passive: true });

  // Track offline drops
  window.addEventListener('offline', () => {
    offlineDropsCount += 1;
  });

  // Track PWA install funnel
  window.addEventListener('beforeinstallprompt', () => {
    enqueueEvent({
      type: 'pwa_install',
      label: 'prompt_shown',
      screen: activeContext?.currentScreen || 'app',
      ts: Date.now(),
    });
  });
  window.addEventListener('appinstalled', () => {
    enqueueEvent({
      type: 'pwa_install',
      label: 'installed',
      screen: activeContext?.currentScreen || 'app',
      ts: Date.now(),
    });
  });

  // Track form focus & submit for abandonment detection (field name only, NEVER values!)
  document.addEventListener(
    'focusin',
    (e: FocusEvent) => {
      if (!activeContext) return;
      const target = e.target as HTMLElement | null;
      if (!target || !['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName)) return;
      const formEl = target.closest('form, [role="dialog"]') as HTMLElement | null;
      if (!formEl) return;
      const formName =
        formEl.getAttribute('aria-label') ||
        formEl.getAttribute('data-form-name') ||
        formEl.querySelector('h2, h3')?.textContent?.trim().slice(0, 40) ||
        activeContext.currentScreen;
      const fieldName = (
        target.getAttribute('name') ||
        target.getAttribute('aria-label') ||
        target.getAttribute('placeholder') ||
        target.id ||
        'field'
      ).slice(0, 40);
      activeFormDraft = { formName, fieldName, submitted: false };
    },
    { passive: true, capture: true }
  );
  document.addEventListener(
    'submit',
    () => {
      if (activeFormDraft) activeFormDraft.submitted = true;
    },
    { passive: true, capture: true }
  );

  // Passive delegated button click + rage-click + dead-click detector (never captures input values or passwords)
  document.addEventListener(
    'click',
    (e: MouseEvent) => {
      if (!activeContext) return;
      lastInteractionAt = Date.now();
      const target = e.target as HTMLElement | null;
      if (!target || typeof target.closest !== 'function') return;
      const btn = target.closest('button, a, [role="button"]') as HTMLElement | null;
      if (!btn) {
        const interactive = target.closest('input, select, textarea, label, summary, [tabindex]');
        const nowDc = Date.now();
        if (!interactive && nowDc - lastDeadClickAt >= 1500) {
          const maybeLabel = extractButtonLabel(target);
          if (maybeLabel && window.getComputedStyle?.(target)?.cursor === 'pointer') {
            lastDeadClickAt = nowDc;
            deadClicksCount += 1;
            enqueueEvent({
              type: 'dead_click',
              label: maybeLabel,
              screen: activeContext.currentScreen,
              ts: nowDc,
            });
          }
        }
        return;
      }
      const label = extractButtonLabel(btn);
      if (!label) return;
      const now = Date.now();
      actionsCount += 1;
      enqueueEvent({
        type: 'button_click',
        label,
        screen: activeContext.currentScreen,
        ts: now,
      });

      // Rage-click check: 3+ taps on same button within 2s
      const prev = (recentClickHistory.get(label) || []).filter(
        (t) => now - t <= RAGE_CLICK_WINDOW_MS
      );
      prev.push(now);
      recentClickHistory.set(label, prev);
      if (prev.length === RAGE_CLICK_THRESHOLD) {
        rageClicksCount += 1;
        enqueueEvent({
          type: 'rage_click',
          label,
          screen: activeContext.currentScreen,
          ts: now,
        });
      }
    },
    { passive: true, capture: true }
  );

  window.addEventListener('error', (event) => {
    if (!activeContext) return;
    const msg = String(event.message || 'Runtime error').slice(0, 200);
    errorsCount += 1;
    enqueueEvent({
      type: 'app_error',
      label: 'js_error',
      screen: activeContext.currentScreen,
      ts: Date.now(),
      errorMsg: msg,
    });
  });

  window.addEventListener('unhandledrejection', (event) => {
    if (!activeContext) return;
    const reason = event.reason;
    const msg = String(reason?.message || reason || 'Unhandled promise rejection').slice(0, 200);
    errorsCount += 1;
    enqueueEvent({
      type: 'app_error',
      label: 'promise_rejection',
      screen: activeContext.currentScreen,
      ts: Date.now(),
      errorMsg: msg,
    });
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      void sendHeartbeat();
    } else {
      void flushEvents();
    }
  });

  heartbeatTimer = window.setInterval(() => {
    void sendHeartbeat();
  }, HEARTBEAT_INTERVAL_MS);

  flushTimer = window.setInterval(() => {
    void flushEvents();
  }, FLUSH_INTERVAL_MS);
}

export function initLiveTelemetry(ctx: TelemetryUserContext): void {
  if (!ctx?.userId || typeof window === 'undefined') return;
  if (!currentAttribution) {
    currentAttribution = captureAcquisitionAttribution();
  }
  const userChanged = !activeContext || activeContext.userId !== ctx.userId;
  activeContext = { ...ctx };
  if (userChanged) {
    sessionStartedAt = Date.now();
    lastInteractionAt = Date.now();
    lastMinuteTickAt = Date.now();
    actionsCount = 0;
    errorsCount = 0;
    rageClicksCount = 0;
    deadClicksCount = 0;
    offlineDropsCount = 0;
    activeMinutes = 0;
    idleMinutes = 0;
    lastScreen = '';
    lastScreenEnteredAt = Date.now();
    activeFormDraft = null;
  }
  bindListenersOnce();
  if (ctx.currentScreen && ctx.currentScreen !== lastScreen) {
    const now = Date.now();
    if (activeFormDraft && !activeFormDraft.submitted) {
      enqueueEvent({
        type: 'form_abandon',
        label: activeFormDraft.formName,
        formName: activeFormDraft.formName,
        fieldName: activeFormDraft.fieldName,
        screen: lastScreen || ctx.currentScreen,
        ts: now,
      });
      activeFormDraft = null;
    }
    const dwellMs = lastScreen ? Math.max(0, now - lastScreenEnteredAt) : undefined;
    lastScreen = ctx.currentScreen;
    lastScreenEnteredAt = now;
    enqueueEvent({
      type: 'screen_view',
      label: ctx.currentScreen,
      screen: ctx.currentScreen,
      ts: now,
      ...(dwellMs !== undefined ? { dwellMs } : {}),
    });
    if (isPackageScreen(ctx.currentScreen) || isPaymentScreen(ctx.currentScreen)) {
      enqueueEvent({
        type: 'funnel_step',
        label: isPaymentScreen(ctx.currentScreen) ? 'Reached Payments' : 'Viewed Packages',
        screen: ctx.currentScreen,
        ts: now,
      });
    }
  }
  void sendHeartbeat();
}

export function updateLiveTelemetryContext(ctx: TelemetryUserContext): void {
  initLiveTelemetry(ctx);
}

export function trackTelemetryFunnelStep(
  step: 'viewed_package' | 'added_to_cart' | 'started_checkout' | 'lead_captured' | 'order_submitted',
  label?: string
): void {
  if (!activeContext) return;
  const now = Date.now();
  const displayLabel = label ? `${step}: ${String(label).slice(0, 60)}` : step;
  enqueueEvent({
    type: 'funnel_step',
    label: displayLabel,
    screen: activeContext.currentScreen || 'storefront',
    ts: now,
  });
  if (step === 'lead_captured' || step === 'order_submitted') {
    void flushEvents();
  }
}

export function stopLiveTelemetry(): void {
  if (heartbeatTimer !== null && typeof window !== 'undefined') {
    window.clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
  if (flushTimer !== null && typeof window !== 'undefined') {
    window.clearInterval(flushTimer);
    flushTimer = null;
  }
  if (originalFetch && typeof window !== 'undefined') {
    window.fetch = originalFetch;
    originalFetch = null;
  }
  activeFormDraft = null;
  activeContext = null;
}
