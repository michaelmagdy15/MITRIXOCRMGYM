/**
 * Owner-only Live Telemetry & Usage Intelligence service.
 * Tracks presence (Members, Coaches, Staff), device (Mobile vs PC / OS / Browser),
 * screen views, button clicks, page load times, and JS errors via batched D1-backed
 * Firestore writes (`live_telemetry_sessions` & `live_telemetry_events`).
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

export type TelemetryAudience = 'member' | 'coach' | 'staff';
export type TelemetryDeviceType = 'mobile' | 'tablet' | 'desktop';
export type TelemetryEventType = 'screen_view' | 'button_click' | 'app_error' | 'perf_sample';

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
  avgLoadMs: number;
  dayKey: string;
}

export interface LiveTelemetryEvent {
  type: TelemetryEventType;
  label: string;
  screen: string;
  ts: number;
  loadMs?: number;
  errorMsg?: string;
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
  events: LiveTelemetryEvent[];
}

export interface TelemetryCountRow {
  label: string;
  count: number;
  pct: number;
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
  screensVisited: number;
}

export interface TelemetrySnapshot {
  onlineNow: number;
  activeToday: number;
  totalSessions: number;
  mobileCount: number;
  tabletCount: number;
  desktopCount: number;
  byAudience: Record<TelemetryAudience, number>;
  avgLoadMs: number;
  avgMobileLoadMs: number;
  avgDesktopLoadMs: number;
  totalErrors: number;
  totalClicks: number;
  totalScreenViews: number;
  topFeatures: TelemetryCountRow[];
  leastUsedFeatures: TelemetryCountRow[];
  topButtons: TelemetryCountRow[];
  recentErrors: TelemetryErrorRow[];
  onlineSessions: LiveTelemetrySession[];
  allSessionsSorted: LiveTelemetrySession[];
  staffActivityRows: TelemetryStaffRow[];
}

const ONLINE_WINDOW_MS = 2 * 60 * 1000;
const HEARTBEAT_INTERVAL_MS = 45 * 1000;
const FLUSH_INTERVAL_MS = 20 * 1000;
const MAX_BATCH_EVENTS = 25;

export function canAccessLiveTelemetry(email?: string | null, tenant: string = 'inzan'): boolean {
  const normalized = String(email || '').trim().toLowerCase();
  if (!normalized) return false;
  const normTenant = normalizeTelemetryTenant(tenant);
  if (!normTenant) return false;
  return LIVE_TELEMETRY_OWNERS_BY_TENANT[normTenant].includes(normalized);
}

export function resolveTelemetryAudience(role?: string | null): TelemetryAudience {
  const r = String(role || '').trim().toLowerCase();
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

export function aggregateTelemetrySnapshot(
  sessions: LiveTelemetrySession[],
  batches: LiveTelemetryEventBatch[],
  nowMs: number = Date.now(),
  staffDirectory: Array<{ id: string; name?: string; email?: string; role?: string }> = []
): TelemetrySnapshot {
  const todayKey = getCairoDayKey(nowMs);
  const sorted = [...sessions].sort((a, b) => (b.lastSeenAt || 0) - (a.lastSeenAt || 0));
  const onlineSessions = sorted.filter((s) => nowMs - (s.lastSeenAt || 0) <= ONLINE_WINDOW_MS);
  const todaySessions = sorted.filter((s) => s.dayKey === todayKey);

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
  const byAudience: Record<TelemetryAudience, number> = { member: 0, coach: 0, staff: 0 };

  for (const s of latestByUser.values()) {
    if (s.deviceType === 'mobile') mobileCount += 1;
    else if (s.deviceType === 'tablet') tabletCount += 1;
    else desktopCount += 1;
    const aud: TelemetryAudience =
      s.audience === 'member' || s.audience === 'coach' ? s.audience : 'staff';
    byAudience[aud] += 1;
  }

  const featureCounts = new Map<string, number>();
  const buttonCounts = new Map<string, number>();
  const screensByUser = new Map<string, Set<string>>();
  const errors: TelemetryErrorRow[] = [];

  let loadSum = 0;
  let loadCnt = 0;
  let mobLoadSum = 0;
  let mobLoadCnt = 0;
  let deskLoadSum = 0;
  let deskLoadCnt = 0;
  let totalClicks = 0;
  let totalScreenViews = 0;

  for (const batch of batches) {
    const events = Array.isArray(batch.events) ? batch.events : [];
    for (let i = 0; i < events.length; i += 1) {
      const ev = events[i];
      if (!ev) continue;
      if (ev.type === 'screen_view') {
        totalScreenViews += 1;
        const scr = String(ev.label || ev.screen || 'unknown').trim();
        if (scr) {
          featureCounts.set(scr, (featureCounts.get(scr) || 0) + 1);
          if (batch.userId) {
            if (!screensByUser.has(batch.userId)) screensByUser.set(batch.userId, new Set());
            screensByUser.get(batch.userId)!.add(scr);
          }
        }
      } else if (ev.type === 'button_click') {
        totalClicks += 1;
        const lbl = String(ev.label || '').trim();
        if (lbl) {
          buttonCounts.set(lbl, (buttonCounts.get(lbl) || 0) + 1);
        }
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
        errors.push({
          id: `${batch.id || batch.sessionId}-${i}`,
          userName: batch.userName || 'Unknown',
          role: batch.role || '',
          audience: batch.audience || 'staff',
          deviceType: batch.deviceType || 'desktop',
          os: batch.os || '',
          screen: ev.screen || '',
          message: String(ev.errorMsg || ev.label || 'Unknown error').slice(0, 220),
          ts: Number(ev.ts || batch.createdAt || 0),
        });
      }
    }
  }

  errors.sort((a, b) => b.ts - a.ts);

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

  return {
    onlineNow: new Set(onlineSessions.map((s) => s.userId)).size,
    activeToday: new Set(todaySessions.map((s) => s.userId)).size,
    totalSessions: sorted.length,
    mobileCount,
    tabletCount,
    desktopCount,
    byAudience,
    avgLoadMs: loadCnt > 0 ? Math.round(loadSum / loadCnt) : 0,
    avgMobileLoadMs: mobLoadCnt > 0 ? Math.round(mobLoadSum / mobLoadCnt) : 0,
    avgDesktopLoadMs: deskLoadCnt > 0 ? Math.round(deskLoadSum / deskLoadCnt) : 0,
    totalErrors: errors.length,
    totalClicks,
    totalScreenViews,
    topFeatures: toCountRows(featureCounts, false, 10),
    leastUsedFeatures: toCountRows(featureCounts, true, 8),
    topButtons: toCountRows(buttonCounts, false, 12),
    recentErrors: errors.slice(0, 40),
    onlineSessions,
    allSessionsSorted: sorted,
    staffActivityRows,
  };
}

// ---------- Runtime Tracker (Browser-only, lazy Firestore import) ----------

let activeContext: TelemetryUserContext | null = null;
let listenersBound = false;
let heartbeatTimer: number | null = null;
let flushTimer: number | null = null;
let sessionStartedAt = Date.now();
let actionsCount = 0;
let errorsCount = 0;
let avgLoadMs = 0;
let pendingEvents: LiveTelemetryEvent[] = [];
let lastScreen = '';
let perfSampleSent = false;
const deviceInfo = detectDeviceInfo();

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
  try {
    const [{ doc, setDoc }, { db }] = await Promise.all([
      import('firebase/firestore'),
      import('../firebase'),
    ]);
    const now = Date.now();
    const id = getSessionDocId(activeContext);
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
      avgLoadMs,
      dayKey: getCairoDayKey(now),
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
  // Never capture long paragraphs or empty icon clicks
  if (!rawText || rawText.length > 48) return '';
  return rawText;
}

function bindListenersOnce(): void {
  if (listenersBound || typeof window === 'undefined' || typeof document === 'undefined') return;
  listenersBound = true;

  // Capture navigation load timing once per session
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

  // Passive delegated button click listener (never captures input values or passwords)
  document.addEventListener(
    'click',
    (e: MouseEvent) => {
      if (!activeContext) return;
      const target = e.target as HTMLElement | null;
      if (!target || typeof target.closest !== 'function') return;
      const btn = target.closest('button, a, [role="button"]') as HTMLElement | null;
      if (!btn) return;
      const label = extractButtonLabel(btn);
      if (!label) return;
      actionsCount += 1;
      enqueueEvent({
        type: 'button_click',
        label,
        screen: activeContext.currentScreen,
        ts: Date.now(),
      });
    },
    { passive: true, capture: true }
  );

  // JS runtime errors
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
  const userChanged = !activeContext || activeContext.userId !== ctx.userId;
  activeContext = { ...ctx };
  if (userChanged) {
    sessionStartedAt = Date.now();
    actionsCount = 0;
    errorsCount = 0;
    lastScreen = '';
  }
  bindListenersOnce();
  if (ctx.currentScreen && ctx.currentScreen !== lastScreen) {
    lastScreen = ctx.currentScreen;
    enqueueEvent({
      type: 'screen_view',
      label: ctx.currentScreen,
      screen: ctx.currentScreen,
      ts: Date.now(),
    });
  }
  void sendHeartbeat();
}

export function updateLiveTelemetryContext(ctx: TelemetryUserContext): void {
  initLiveTelemetry(ctx);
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
  activeContext = null;
}
