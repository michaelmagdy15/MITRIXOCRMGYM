import 'dotenv/config';

import express from "express";
import path from "path";
import fs from "fs";
import zlib from "node:zlib";
import crypto from "node:crypto";

// Short-lived per-tenant auth membership cache (keyed strictly by `${tenantId}:${uid}`)
const tenantAuthCache = new Map<string, { role: string; expiresAt: number }>();
const TENANT_AUTH_CACHE_TTL_MS = 15 * 60_000;
const TENANT_AUTH_CACHE_MAX_ENTRIES = 2000;
import admin from 'firebase-admin';
import { getFirestore } from 'firebase-admin/firestore';
import { isFirestoreQuotaOrUnavailableError } from './src/utils/firestoreQuota.js';
import { registerNeonRoutes } from './src/server/neonServices.js';
import {
  getQuotaAlertHistory,
  getQuotaStatus,
  isQuotaShieldActive,
  markQuotaExhausted,
  onQuotaStateTransition,
  recordFirestoreReads,
  resetQuotaShieldProbe,
  shouldDeferBackgroundJob,
} from './src/utils/sparkQuotaShield.js';
import {
  getBackupMeta,
  getCachedBackupSnapshot,
  isCloudBackupConfigured,
  runIncrementalCloudBackup,
} from './src/services/quotaBackupService.js';
import {
  ALLOWED_ARCHIVE_BUCKETS,
  getArchiveMeta,
  getEdgeMonitorHealth,
  getMemberArchivedAttendance,
  getOrRefreshEdgeMonitorHealth,
  putArchiveBucket,
  searchHistoricalArchive,
  type ArchiveDatasetType,
} from './src/services/historicalArchiveService.js';
import {
  defaultFirebaseConfig,
  strikeCrmConfig,
  inzanConfig,
  tenantConfigs,
  getTenantInfoForHost,
  getRequestHostname,
  getDbForRequest,
  getDbForTenant,
  getAuthForRequest,
  getAuthForTenant,
  getAdminAppForProject,
  getTenantIdForRequest,
} from './src/utils/tenantDb.js';
import { provisionNewGym } from "./provisioning";
import { startNoShowJob, runNoShowScan } from './src/jobs/noShowJob.js';
import { runClassRemindersScan } from './src/jobs/classReminderJob.js';
import { startMembershipExpirationJob, runAllTenantsExpirationScan, runMembershipExpirationWorker, getEffectiveClientStatus, getEffectiveStatus, toEndOfDayMs } from './src/jobs/membershipExpirationJob.js';
import { isStandaloneMode } from './src/config/environment.js';
import {
  isSessionTierAllowed,
  isSessionBranchAllowed,
  isPackageMatchingFilter,
  toCanonicalTier,
  toCanonicalBranchId,
  validateBookingRules,
  getSessionAllowedTiers,
  ALLOWED_ADULT_BRANCHES,
  ALLOWED_YOUTH_HOME_BRANCHES,
  CanonicalTier,
  CanonicalBranchId
} from './src/utils/memberCategories.js';
import { normalizeEgyptPhone, getEgyptPhoneVariants } from './src/utils/phoneUtils.js';
import {
  getSessionStartTime,
  getBookingCutoffMinutes,
  isBookingCutoffExceeded,
  AppError
} from './src/utils/bookingCutoff.js';
import { desktopSyncRouter } from './src/routes/desktopSync.js';
import { redgitsSyncRouter } from './src/routes/redgitsSync.js';
import { inzanLockerRouter } from './src/routes/inzanLockerRouter.js';
import { createMessagingBroadcastRouter } from './src/routes/messagingBroadcast.js';
import {
  buildPasswordResetEmailHtml,
  buildWelcomeEmailHtml,
  sendBrevoTransactionalEmail,
} from './src/utils/brevoMailer.js';
import { allocateNextSequentialMemberId } from './src/utils/memberIdAllocator.js';
import { generateSlotBucketKeys, validateNutritionSlotRules } from './src/utils/nutritionBooking.js';
import { parseSessionStartMs } from './src/utils/ptAttendance.js';

export { getDbForRequest, getRequestHostname, getTenantInfoForHost, getTenantIdForRequest };

async function resolveTenantDefaultCutoffMinutes(db: FirebaseFirestore.Firestore): Promise<number> {
  try {
    const snap = await db.collection('settings').doc('bookingWindow').get();
    const val = snap.exists ? snap.data()?.defaultCutoffMinutes : undefined;
    if (val !== undefined && val !== null && !isNaN(Number(val))) {
      return Number(val);
    }
  } catch (err) {
    console.warn('[API] Failed to read settings/bookingWindow, defaulting to 60m:', err);
  }
  return 60;
}

declare global {
  namespace Express {
    interface Request {
      user?: any;
    }
  }
}

// Default Firebase Admin initialization (shared fallback; tenant routes use tenantDb multi-app registry)
if (admin.apps.length === 0) {
  const initialProjectId = isStandaloneMode()
    ? 'strike-production-f5242'
    : process.env.FIREBASE_PROJECT_ID || 'inzan-crm-spark-26';
  getAdminAppForProject(initialProjectId);
}

// Register Quota Shield transition notifier once on gateway startup
let quotaTransitionHookRegistered = false;
if (!quotaTransitionHookRegistered) {
  quotaTransitionHookRegistered = true;
  onQuotaStateTransition((alert) => {
    console.warn('[QUOTA-ALERT]', JSON.stringify(alert));
    const webhookUrl = String(process.env.QUOTA_ALERT_WEBHOOK_URL || '').trim();
    if (webhookUrl) {
      fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ event: 'quota_shield_transition', alert }),
        signal: AbortSignal.timeout(5000),
      }).catch((err) => {
        console.warn('[QUOTA-ALERT] Webhook delivery failed:', err?.message || err);
      });
    }
    const brevoKey = String(process.env.BREVO_API_KEY || '').trim();
    const alertEmail = String(process.env.QUOTA_ALERT_EMAIL || '').trim();
    if (brevoKey && alertEmail) {
      const fromEmail = String(process.env.BREVO_SENDER_EMAIL || 'alerts@mitrixo.com').trim();
      fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
          'api-key': brevoKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          sender: { name: 'Mitrixo Quota Shield', email: fromEmail },
          to: [{ email: alertEmail }],
          subject: `[Mitrixo] ${alert.tenantId} Quota Shield -> ${alert.toState.toUpperCase()}`,
          textContent: `Tenant ${alert.tenantId} transitioned from ${alert.fromState} to ${alert.toState} (${alert.pacificDate}). Reads: ${alert.reads}, Writes: ${alert.writes}. Reason: ${alert.reason || 'threshold reached'}.`,
        }),
        signal: AbortSignal.timeout(5000),
      }).catch((err) => {
        console.warn('[QUOTA-ALERT] Brevo email delivery failed:', err?.message || err);
      });
    }
  });
}

// ===============================================================
// Reserved subdomains — these can NEVER be provisioned as tenants
// ===============================================================
const RESERVED_SUBDOMAINS = new Set([
  'strike', 'strikeboxing', 'dashboard', 'superadmin', 'admin',
  'www', 'api', 'app', 'test', 'staging', 'dev', 'mail', 'smtp',
  'ftp', 'cdn', 'static', 'assets', 'mitrixo', 'default', 'registry',
]);

// ===============================================================
// Platform Super Admin Email (God Mode)
// ===============================================================
const PLATFORM_SUPER_ADMIN_EMAIL = 'michaelmitry13@gmail.com';

// Simple in-memory rate limiter for public endpoints
const rateLimitMap = new Map<string, { count: number; resetAt: number }>();
const RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000; // 1 hour
const RATE_LIMIT_MAX = 5; // max 5 requests per hour per IP

function isRateLimited(ip: string): boolean {
  const now = Date.now();
  const entry = rateLimitMap.get(ip);
  if (!entry || now > entry.resetAt) {
    rateLimitMap.set(ip, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    if (rateLimitMap.size > 1000) {
      for (const [k, v] of rateLimitMap.entries()) {
        if (now > v.resetAt) rateLimitMap.delete(k);
      }
    }
    return false;
  }
  entry.count++;
  return entry.count > RATE_LIMIT_MAX;
}

/**
 * Middleware: Verifies the caller is a platform super admin.
 * Checks Firebase ID token, then looks up the user in db-registry-2.
 * Michael's email always passes (God Mode).
 */
async function requirePlatformAdmin(req: express.Request, res: express.Response, next: express.NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Unauthorized: Missing or invalid Authorization header.' });
  }
  try {
    const token = authHeader.split('Bearer ')[1];
    const authClient = await getAuthForRequest(req);
    const decodedToken = await authClient.verifyIdToken(token!);

    // God mode: platform owner always passes
    if (decodedToken.email === PLATFORM_SUPER_ADMIN_EMAIL) {
      (req as any).platformUser = decodedToken;
      return next();
    }

    if (process.env.DISABLE_REGISTRY_DB === 'true') {
      return res.status(403).json({ error: 'Forbidden: Platform admin registry is disabled in gateway mode.' });
    }

    // For other users, check db-registry-2 for platform_admin or super_admin role
    const centralDb = getFirestore('db-registry-2');
    const userDoc = await centralDb.collection('platform_admins').doc(decodedToken.uid).get();
    if (userDoc.exists && ['platform_admin', 'super_admin'].includes(userDoc.data()?.role)) {
      (req as any).platformUser = decodedToken;
      return next();
    }

    return res.status(403).json({ error: 'Forbidden: You are not a platform administrator.' });
  } catch (error) {
    console.error('[Auth] Token verification failed:', error);
    return res.status(401).json({ error: 'Unauthorized: Invalid or expired token.' });
  }
}

async function requireAuth(req: express.Request, res: express.Response, next: express.NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Unauthorized: Missing token' });
    return;
  }

  const token = authHeader.split('Bearer ')[1];
  const hostname = getRequestHostname(req);

  let tenantConfig: any;
  let tenantStatus: string;
  try {
    const tenantInfo = await getTenantInfoForHost(hostname);
    tenantConfig = tenantInfo.config;
    tenantStatus = tenantInfo.status;
  } catch (tenantErr) {
    if (isFirestoreQuotaOrUnavailableError(tenantErr)) {
      markQuotaExhausted(hostname || 'default', (tenantErr as Error)?.message);
      res.status(503).json({
        error: 'Database temporarily busy (quota exceeded). Please retry shortly.',
        code: 'FIRESTORE_QUOTA_EXCEEDED',
      });
      return;
    }
    console.error('[Auth] Error resolving tenant host:', tenantErr);
    res.status(500).json({ error: 'Internal error resolving tenant' });
    return;
  }

  if (tenantStatus === 'not_found') {
    res.status(403).json({ error: 'Forbidden: Unknown tenant host' });
    return;
  }

  let authClient: admin.auth.Auth;
  let decodedToken: admin.auth.DecodedIdToken;
  try {
    authClient = await getAuthForRequest(req);
    decodedToken = await authClient.verifyIdToken(token!);
    (req as any).user = decodedToken;
  } catch (tokenErr) {
    console.error('[Auth] Token verification failed:', tokenErr);
    res.status(401).json({ error: 'Unauthorized: Invalid token' });
    return;
  }

  const resolvedTenantId = tenantConfig?.tenantId;

  // Enforce membership for all authenticated requests (unless it's the superadmin dashboard
  // which operates on the registry DB and has no tenantId).
  if (resolvedTenantId) {
    const authCacheKey = `${resolvedTenantId}:${decodedToken.uid}`;
    const cachedAuth = tenantAuthCache.get(authCacheKey);
    const now = Date.now();
    const claimRole = typeof decodedToken.role === 'string' ? decodedToken.role.trim() : '';
    const hasMatchingClaims = decodedToken.tenantId === resolvedTenantId && claimRole.length > 0;

    let memberExists = false;
    let tenantRole = '';

    if (hasMatchingClaims) {
      // Zero-Firestore-Read Fast Path: trust signed Firebase Auth custom claims
      memberExists = true;
      tenantRole = claimRole;
      if (tenantAuthCache.size >= TENANT_AUTH_CACHE_MAX_ENTRIES) {
        for (const [k, v] of tenantAuthCache) {
          if (v.expiresAt <= now) tenantAuthCache.delete(k);
        }
        if (tenantAuthCache.size >= TENANT_AUTH_CACHE_MAX_ENTRIES) {
          const oldestKey = tenantAuthCache.keys().next().value;
          if (oldestKey) tenantAuthCache.delete(oldestKey);
        }
      }
      tenantAuthCache.delete(authCacheKey);
      tenantAuthCache.set(authCacheKey, {
        role: tenantRole,
        expiresAt: now + TENANT_AUTH_CACHE_TTL_MS,
      });
    } else if (cachedAuth && cachedAuth.expiresAt > now) {
      memberExists = true;
      tenantRole = cachedAuth.role;
    } else {
      let memberDb;
      try {
        memberDb = await getDbForRequest(req);
      } catch (dbErr) {
        if (isFirestoreQuotaOrUnavailableError(dbErr)) {
          markQuotaExhausted(resolvedTenantId, (dbErr as Error)?.message);
          res.status(503).json({
            error: 'Database temporarily busy (quota exceeded). Please retry shortly.',
            code: 'FIRESTORE_QUOTA_EXCEEDED',
          });
          return;
        }
        console.error('[Auth] Error resolving tenant database:', dbErr);
        res.status(500).json({ error: 'Internal error resolving tenant' });
        return;
      }

      try {
        const userDoc = await memberDb.collection('users').doc(decodedToken.uid).get();
        recordFirestoreReads(resolvedTenantId, 1);
        if (!userDoc.exists) {
          const isMemberOnboardingPath = req.path.startsWith('/api/member/create-profile') ||
                                         req.path.startsWith('/api/member/link-profile') ||
                                         req.path.startsWith('/api/member/search-profile');
          if (!isMemberOnboardingPath) {
            console.warn(
              `[Auth] User ${decodedToken.uid} is not a member of tenant "${resolvedTenantId}" (host: ${hostname}) — denying access`
            );
            res.status(403).json({ error: 'Forbidden: User is not a member of this tenant' });
            return;
          }
        } else {
          memberExists = true;
          tenantRole = String(userDoc.data()?.role || '');
          if (tenantAuthCache.size >= TENANT_AUTH_CACHE_MAX_ENTRIES) {
            // Evict expired entries first; if still full, drop oldest insertion
            for (const [k, v] of tenantAuthCache) {
              if (v.expiresAt <= now) tenantAuthCache.delete(k);
            }
            if (tenantAuthCache.size >= TENANT_AUTH_CACHE_MAX_ENTRIES) {
              const oldestKey = tenantAuthCache.keys().next().value;
              if (oldestKey) tenantAuthCache.delete(oldestKey);
            }
          }
          tenantAuthCache.delete(authCacheKey);
          tenantAuthCache.set(authCacheKey, {
            role: tenantRole,
            expiresAt: now + TENANT_AUTH_CACHE_TTL_MS,
          });
        }
      } catch (dbReadErr) {
        if (isFirestoreQuotaOrUnavailableError(dbReadErr)) {
          markQuotaExhausted(resolvedTenantId, (dbReadErr as Error)?.message);
          const callerEmail = String(decodedToken.email || '').toLowerCase();
          if (callerEmail === PLATFORM_SUPER_ADMIN_EMAIL || callerEmail === 'magd.gallab@gmail.com') {
            memberExists = true;
            tenantRole = callerEmail === PLATFORM_SUPER_ADMIN_EMAIL ? 'crm_admin' : 'super_admin';
          } else {
            res.status(503).json({
              error: 'Database temporarily busy (quota exceeded). Please retry shortly.',
              code: 'FIRESTORE_QUOTA_EXCEEDED',
            });
            return;
          }
        } else {
          console.error('[Auth] Firestore membership check failed:', dbReadErr);
          res.status(500).json({ error: 'Internal error verifying membership' });
          return;
        }
      }
    }

    (req as any).resolvedTenantId = resolvedTenantId;
    (req as any).tenantRole = tenantRole;

    if (memberExists) {
      if (tenantRole && (decodedToken.role !== tenantRole || decodedToken.tenantId !== resolvedTenantId)) {
        try {
          const existing = (await authClient.getUser(decodedToken.uid)).customClaims || {};
          await authClient.setCustomUserClaims(decodedToken.uid, { ...existing, role: tenantRole, tenantId: resolvedTenantId });
          (req as any).claimsUpdated = true;
        } catch (claimErr) {
          console.error('[Auth] Failed to sync custom claims:', claimErr);
        }
      }
    }
  }

  next();
  return;
}

// Use process.cwd() instead of __dirname to avoid ESM/CJS path resolution issues on Windows
const __dirname = process.cwd();

const SUSPENDED_HTML = `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Account Suspended</title>
  <style>
    body { background: #000; color: #fff; font-family: sans-serif; display: flex; align-items: center; justify-content: center; height: 100vh; margin: 0; }
    div { text-align: center; border: 1px solid #27272a; padding: 40px; border-radius: 24px; background: #09090b; max-width: 400px; box-shadow: 0 10px 40px rgba(0,0,0,0.8); }
    h1 { color: #f43f5e; font-size: 24px; text-transform: uppercase; margin-bottom: 16px; font-weight: 900; letter-spacing: 0.05em; }
    p { color: #a1a1aa; font-size: 14px; line-height: 1.6; margin: 0; }
  </style>
</head>
<body>
  <div>
    <h1>Workspace Suspended</h1>
    <p>This gym CRM workspace has been temporarily suspended. Please contact your system administrator or billing support to resume access.</p>
  </div>
</body>
</html>
`;

const INZAN_LANDING_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Inzan Athletics | Performance & Fitness</title>
  <link rel="icon" type="image/png" href="/inzan-favicon.png" />
  <link href="https://fonts.googleapis.com/css2?family=Montserrat:wght@400;600;700;800;900&display=swap" rel="stylesheet" />
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body {
      background-color: #000000;
      color: #ffffff;
      font-family: 'Montserrat', sans-serif;
      min-height: 100vh;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      text-align: center;
      padding: 24px;
      overflow-x: hidden;
      position: relative;
    }
    .background-glow {
      position: absolute;
      width: 600px;
      height: 600px;
      background: radial-gradient(circle, rgba(255,255,255,0.06) 0%, rgba(0,0,0,0) 70%);
      top: 50%;
      left: 50%;
      transform: translate(-50%, -50%);
      pointer-events: none;
      z-index: 1;
    }
    .content {
      position: relative;
      z-index: 2;
      max-width: 680px;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 28px;
    }
    .logo {
      height: 90px;
      width: auto;
      filter: invert(1);
      margin-bottom: 8px;
    }
    h1 {
      font-size: 2.75rem;
      font-weight: 900;
      letter-spacing: 0.15em;
      text-transform: uppercase;
      line-height: 1.15;
    }
    .tagline {
      font-size: 1.15rem;
      color: #a3a3a3;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      font-weight: 500;
      line-height: 1.6;
    }
    .portal-box {
      margin-top: 16px;
      padding: 24px 32px;
      border: 1px solid rgba(255, 255, 255, 0.12);
      border-radius: 16px;
      background: rgba(255, 255, 255, 0.03);
      backdrop-filter: blur(12px);
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 16px;
      width: 100%;
    }
    .portal-label {
      font-size: 0.85rem;
      letter-spacing: 0.1em;
      color: #737373;
      text-transform: uppercase;
      font-weight: 600;
    }
    .portal-btn {
      display: inline-flex;
      align-items: center;
      gap: 10px;
      background: #ffffff;
      color: #000000;
      font-weight: 700;
      font-size: 0.95rem;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      text-decoration: none;
      padding: 14px 28px;
      border-radius: 8px;
      transition: all 0.2s ease;
    }
    .portal-btn:hover {
      background: #e5e5e5;
      transform: translateY(-2px);
      box-shadow: 0 8px 24px rgba(255,255,255,0.15);
    }
    .footer {
      position: absolute;
      bottom: 24px;
      font-size: 0.75rem;
      color: #525252;
      letter-spacing: 0.05em;
      z-index: 2;
    }
  </style>
</head>
<body>
  <div class="background-glow"></div>
  <div class="content">
    <img src="/inzanlogo.png" alt="Inzan Athletics Logo" class="logo" />
    <h1>Inzan Athletics</h1>
    <p class="tagline">Performance Training & Athletic Conditioning. Our new official website is launching soon.</p>
    <div class="portal-box">
      <span class="portal-label">Athletes, Members & Staff Portal</span>
      <a href="https://admin.inzanathletics.com" class="portal-btn">
        Enter Inzan CRM Dashboard &rarr;
      </a>
    </div>
  </div>
  <div class="footer">&copy; Inzan Athletics. All rights reserved.</div>
</body>
</html>
`;

async function injectFirebaseConfig(html: string, hostname: string): Promise<string> {
  const normalizedHost = hostname.toLowerCase();
  let { config } = await getTenantInfoForHost(normalizedHost);
  
  // Safeguard: Ensure inzan tenant info is never empty or pointing to default
  const isTenantInzan = config?.tenantId === 'inzanathletics' || normalizedHost.includes('inzan');
  if (isTenantInzan && (!config || config.tenantId !== 'inzanathletics' || !config.firestoreDatabaseId)) {
    config = inzanConfig;
  }

  const scriptTag = `<script type="text/javascript">window.__FIREBASE_CONFIG__ = ${JSON.stringify(config)};</script>`;
  let updatedHtml = html.replace("<!-- FIREBASE_CONFIG_PLACEHOLDER -->", scriptTag);
  
  const tenantName = isTenantInzan ? 'INZAN Athletics' : 'STRIKE';
  const tenantFullTitle = isTenantInzan ? 'INZAN Athletics' : 'Strike Boxing Club';
  const tenantDesc = isTenantInzan 
    ? 'Official Member Portal & Training Management - Inzan Athletics' 
    : 'Official Member Portal & Gym Management - Strike Boxing Club';
  const favicon = isTenantInzan ? '/inzan-favicon.png' : '/favicon.png';
  const pwaIcon = isTenantInzan ? '/inzan-pwa-icon.png' : '/pwa-icon.png';
  const splashLogo = isTenantInzan ? '/inzanlogo.png' : '/strikelogo_white.png';
  const manifestUrl = isTenantInzan ? '/manifest.webmanifest?tenant=inzanathletics' : '/manifest.webmanifest';
  
  // Prefer the exact public custom domain if accessed, otherwise construct from hostname
  const hostDomain = normalizedHost.includes('inzan')
    ? 'https://admin.inzanathletics.com'
    : (hostname.includes('localhost') ? `http://${hostname}` : `https://${hostname}`);
  
  const ogImage = isTenantInzan ? `${hostDomain}/inzan-og.png` : `https://strike-egy.com/pwa-icon.png`;

  // Update Page Title
  updatedHtml = updatedHtml.replace(/<title>.*?<\/title>/i, `<title>${tenantFullTitle}</title>`);
  
  // Update Favicon & PWA Icons
  updatedHtml = updatedHtml.replace(/\/favicon\.png/g, favicon);
  updatedHtml = updatedHtml.replace(/\/pwa-icon\.png/g, pwaIcon);
  updatedHtml = updatedHtml.replace(/href="\/manifest\.webmanifest"/g, `href="${manifestUrl}"`);
  
  // Update App Titles for home screen
  updatedHtml = updatedHtml.replace(/content="STRIKE"/g, `content="${tenantName}"`);
  
  // Update OpenGraph / Social Metadata
  updatedHtml = updatedHtml.replace(/content="Strike Boxing Club"/g, `content="${tenantFullTitle}"`);
  updatedHtml = updatedHtml.replace(/content="Official Member Portal & Gym Management Platform"/g, `content="${tenantDesc}"`);
  updatedHtml = updatedHtml.replace(/https:\/\/strike-egy\.com\/pwa-icon\.png/g, ogImage);

  const splashPlaceholderDataUri =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

  // Update initial static splash screen assets in HTML for non-JS / crawler requests
  if (isTenantInzan) {
    updatedHtml = updatedHtml.replace(splashPlaceholderDataUri, splashLogo);
    updatedHtml = updatedHtml.replace(/\/strikelogo_white\.png/g, splashLogo);
    updatedHtml = updatedHtml.replace(/STRIKE BOXING CLUB/g, 'INZAN ATHLETICS');
    updatedHtml = updatedHtml.replace(
      /<div[^>]*id=["']?mobile-splash-bg["']?[^>]*><\/div>/i,
      '<div id="mobile-splash-bg" class="mobile-splash-bg" style="background-color: #08080a; background-image: none;"></div>'
    );
    updatedHtml = updatedHtml.replace(/\/strike_slide_outdoor\.png/g, '/mitrixogymcrm_sessions_slide.png');
  } else {
    updatedHtml = updatedHtml.replace(splashPlaceholderDataUri, '/strikelogo_white.png');
    updatedHtml = updatedHtml.replace(
      /<div[^>]*id=["']?mobile-splash-bg["']?[^>]*><\/div>/i,
      '<div id="mobile-splash-bg" class="mobile-splash-bg" style="background-image: url(\'/strike_slide_outdoor.png\');"></div>'
    );
  }

  return updatedHtml;
}

function buildSystemNotification(payload: {
  type: string;
  title: string;
  body: string;
  severity?: 'info' | 'success' | 'warning' | 'critical';
  data?: Record<string, any>;
}) {
  const now = new Date().toISOString();
  return {
    audience: 'staff',
    readBy: [],
    createdAt: now,
    updatedAt: now,
    severity: payload.severity || 'info',
    ...payload
  };
}

const CLASS_BOOKING_POLICY_VERSION = '2026-09-14';
const CLASS_CANCELLATION_CUTOFF_MS = 2 * 60 * 60 * 1000;

function isStaffRole(role: unknown): boolean {
  return ['manager', 'admin', 'rep', 'coach', 'super_admin', 'crm_admin', 'staff'].includes(String(role || '').toLowerCase());
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  const PORT = Number(process.env.PORT) || 8080;

  // Lightweight zero-dependency gzip compression for JSON API & HTML responses (> 1 KB)
  app.use((req, res, next) => {
    if (req.method === 'HEAD' || req.path === '/api/health') {
      return next();
    }
    const acceptEncoding = String(req.headers['accept-encoding'] || '');
    if (!/\bgzip\b/i.test(acceptEncoding)) {
      return next();
    }
    const origSend = res.send.bind(res);
    res.send = function compressedSend(body?: any): express.Response {
      if (res.headersSent || res.getHeader('Content-Encoding') || res.getHeader('Content-Range')) {
        return origSend(body);
      }
      // Objects passed to res.send() are delegated to res.json() by Express, which re-enters with a string
      if (typeof body !== 'string' && !Buffer.isBuffer(body)) {
        return origSend(body);
      }
      const existingCt = String(res.getHeader('Content-Type') || '');
      if (
        existingCt &&
        /^(image|video|audio|font)\//i.test(existingCt) ||
        /application\/(pdf|zip|gzip|x-gzip|x-brotli|octet-stream)/i.test(existingCt) ||
        /text\/event-stream/i.test(existingCt)
      ) {
        return origSend(body);
      }
      if (Buffer.isBuffer(body) && !existingCt) {
        return origSend(body);
      }
      const rawBuf = Buffer.isBuffer(body) ? body : Buffer.from(body, 'utf8');
      if (rawBuf.length <= 1024) {
        return origSend(body);
      }
      try {
        const gz = zlib.gzipSync(rawBuf, { level: 6 });
        if (gz.length >= rawBuf.length) {
          return origSend(body);
        }
        if (!existingCt && typeof body === 'string') {
          res.type('html');
        }
        res.removeHeader('Content-Length');
        res.setHeader('Content-Encoding', 'gzip');
        res.vary('Accept-Encoding');
        return origSend(gz);
      } catch {
        return origSend(body);
      }
    };
    next();
  });

  // Allow 32mb JSON strictly on the on-site RedGITS agent upload route; cap default bodies at 2mb for 512MB RAM safety
  app.use('/api/inzan/lockers/redgits-agent/submit', express.json({ limit: '32mb' }));
  app.use(express.json({ limit: '2mb' }));

  // Desktop sync router for Windows Offline Desktop apps (Strike & Inzan Athletics)
  app.use('/api/desktop', desktopSyncRouter);

  // Live RedGITS -> Inzan Athletics DB sync router
  app.use('/api/inzan/redgits-sync', redgitsSyncRouter);
  app.use('/api/inzan/lockers', inzanLockerRouter);
  app.use('/api/messaging', createMessagingBroadcastRouter(requireAuth));

  // Dedicated Cloud Run / Render health check probe
  app.get("/api/health", async (req, res) => {
    try {
      const mode = isStandaloneMode() ? "standalone" : "multi-tenant";
      res.json({
        status: "ok",
        mode,
        timestamp: new Date().toISOString()
      });
    } catch (err: any) {
      res.status(500).json({ status: "error", error: err.message });
    }
  });

  app.get("/api/debug-trace", requirePlatformAdmin, async (req, res) => {
    const trace: any = {};
    try {
      trace.env = {
        STANDALONE_MODE: process.env.STANDALONE_MODE,
        GOOGLE_APPLICATION_CREDENTIALS: process.env.GOOGLE_APPLICATION_CREDENTIALS,
        GOOGLE_CLOUD_PROJECT: process.env.GOOGLE_CLOUD_PROJECT,
        saKeyExists: process.env.GOOGLE_APPLICATION_CREDENTIALS ? fs.existsSync(process.env.GOOGLE_APPLICATION_CREDENTIALS) : false,
      };
      trace.isStandalone = isStandaloneMode();
      trace.hostname = getRequestHostname(req);
      const tenantInfo = await getTenantInfoForHost(trace.hostname);
      trace.tenantInfo = tenantInfo;
      const db = await getDbForRequest(req);
      trace.gotDb = true;
      const snap = await db.collection("clients").limit(1).get();
      trace.firestoreOk = true;
      trace.sampleDoc = snap.docs.length > 0 ? snap.docs[0]!.id : 'none';
      const authClient = await getAuthForRequest(req);
      const authList = await authClient.listUsers(1);
      trace.authOk = true;
      trace.sampleUser = authList.users.length > 0 ? authList.users[0]!.email : 'none';
      res.json({ success: true, trace });
    } catch (err: any) {
      trace.failedAt = err.message;
      trace.stack = err.stack;
      res.status(500).json({ success: false, trace });
    }
  });

  // Authenticated Cron trigger for Membership Expiration (fails closed in production if CRON_SECRET is missing)
  app.post("/api/cron/membership-expiration", async (req, res) => {
    const cronTenant = isStandaloneMode() ? 'strike' : 'inzanathletics';
    try {
      const cronSecret = process.env.CRON_SECRET;
      if (process.env.NODE_ENV === 'production' && !cronSecret) {
        res.status(401).json({ error: "CRON_SECRET not configured" });
        return;
      }
      if (cronSecret && req.headers['x-cron-secret'] !== cronSecret) {
        res.status(401).json({ error: "Unauthorized cron trigger" });
        return;
      }
      const force = req.query.force === 'true' || req.body?.force === true;
      if (!force && isQuotaShieldActive(cronTenant)) {
        res.json({ status: "skipped", reason: "QUOTA_SHIELD_ACTIVE" });
        return;
      }
      const results = await runAllTenantsExpirationScan({ force });
      res.json({ status: "success", results });
    } catch (err: any) {
      if (isFirestoreQuotaOrUnavailableError(err)) {
        markQuotaExhausted(cronTenant, err?.message);
      }
      console.error("[Cron API] Error running membership expiration:", err);
      res.status(500).json({ error: err.message });
    }
  });

  // Authenticated Cron trigger for No-Show processing
  app.post("/api/cron/no-show-check", async (req, res) => {
    const cronTenant = isStandaloneMode() ? 'strike' : 'inzanathletics';
    try {
      const cronSecret = process.env.CRON_SECRET;
      if (process.env.NODE_ENV === 'production' && !cronSecret) {
        res.status(401).json({ error: "CRON_SECRET not configured" });
        return;
      }
      if (cronSecret && req.headers['x-cron-secret'] !== cronSecret) {
        res.status(401).json({ error: "Unauthorized cron trigger" });
        return;
      }
      if (shouldDeferBackgroundJob(cronTenant)) {
        res.json({ status: "skipped", reason: "QUOTA_SHIELD_ACTIVE" });
        return;
      }
      await runNoShowScan();
      res.json({ status: "success", message: "No-show scan completed" });
    } catch (err: any) {
      if (isFirestoreQuotaOrUnavailableError(err)) {
        markQuotaExhausted(cronTenant, err?.message);
      }
      console.error("[Cron API] Error running no-show scan:", err);
      res.status(500).json({ error: err.message });
    }
  });

  // Authenticated Cron trigger for Class Reminders (90-150 min pre-class)
  app.post("/api/cron/class-reminders", async (req, res) => {
    const cronTenant = isStandaloneMode() ? 'strike' : 'inzanathletics';
    try {
      const cronSecret = process.env.CRON_SECRET;
      if (process.env.NODE_ENV === 'production' && !cronSecret) {
        res.status(401).json({ error: "CRON_SECRET not configured" });
        return;
      }
      if (cronSecret && req.headers['x-cron-secret'] !== cronSecret) {
        res.status(401).json({ error: "Unauthorized cron trigger" });
        return;
      }
      if (shouldDeferBackgroundJob(cronTenant)) {
        res.json({ status: "skipped", reason: "QUOTA_SHIELD_ACTIVE" });
        return;
      }
      const result = await runClassRemindersScan();
      res.json({ status: "success", ...result });
    } catch (err: any) {
      if (isFirestoreQuotaOrUnavailableError(err)) {
        markQuotaExhausted(cronTenant, err?.message);
      }
      console.error("[Cron API] Error running class reminders:", err);
      res.status(500).json({ error: err.message });
    }
  });

  // Authenticated Cron trigger for Nightly Incremental Cloud Backup -> Cloudflare KV
  app.post("/api/cron/nightly-backup", async (req, res) => {
    const cronTenant = isStandaloneMode() ? 'strike' : 'inzanathletics';
    try {
      const cronSecret = process.env.CRON_SECRET;
      if (process.env.NODE_ENV === 'production' && !cronSecret) {
        res.status(401).json({ error: "CRON_SECRET not configured" });
        return;
      }
      if (cronSecret && req.headers['x-cron-secret'] !== cronSecret) {
        res.status(401).json({ error: "Unauthorized cron trigger" });
        return;
      }
      const cronDb = isStandaloneMode() ? getFirestore() : getDbForTenant('inzanathletics');
      const result = await runIncrementalCloudBackup(cronTenant, cronDb);
      res.json({ status: result.ok ? "success" : "skipped", ...result });
    } catch (err: any) {
      console.error("[Cron API] Error running nightly backup:", err);
      res.status(500).json({ error: err.message });
    }
  });

  // Zero-Firestore-Read Quota Shield & Cloud Backup status endpoint
  app.get("/api/quota/status", async (req, res) => {
    try {
      const tenantId = await getTenantIdForRequest(req).catch(() =>
        isStandaloneMode() ? 'strike' : 'inzanathletics'
      );
      const status = getQuotaStatus(tenantId);
      const [backupMeta, edgeMonitor] = await Promise.all([
        getBackupMeta(tenantId),
        getOrRefreshEdgeMonitorHealth({
          state: status.state,
          readPercent: status.readPercent,
          reads: status.reads,
          readLimit: status.readLimit,
        }),
      ]);
      res.json({
        ok: true,
        status,
        backupMeta,
        cloudBackupConfigured: isCloudBackupConfigured(),
        alerts: getQuotaAlertHistory(tenantId),
        edgeMonitor,
      });
    } catch (err: any) {
      console.error("[API] Error getting quota status:", err);
      res.status(500).json({ error: err?.message || "Failed to read quota status" });
    }
  });

  // Zero-Firestore-Read Cloud Backup Snapshot fallback for authenticated CRM staff
  app.get("/api/quota/backup-snapshot", requireAuth, async (req, res) => {
    try {
      const tenantId = String(
        (req as any).resolvedTenantId ||
        (await getTenantIdForRequest(req).catch(() => (isStandaloneMode() ? 'strike' : 'inzanathletics')))
      );
      const userEmail = String((req as any).user?.email || '').toLowerCase();
      const role = String((req as any).tenantRole || (req as any).user?.role || '').toLowerCase();
      const staffRoles = new Set([
        'crm_admin',
        'super_admin',
        'admin',
        'manager',
        'fitness_manager',
        'rep',
        'coach',
        'trainer',
      ]);
      const isSuper = userEmail === PLATFORM_SUPER_ADMIN_EMAIL || userEmail === 'magd.gallab@gmail.com';
      if (!isSuper && !staffRoles.has(role)) {
        res.status(403).json({ error: "Forbidden: Staff role required for backup snapshots." });
        return;
      }

      const snapshot = await getCachedBackupSnapshot(tenantId);
      if (isQuotaShieldActive(tenantId)) {
        res.setHeader('X-Mitrixo-Quota-Shield', 'active');
      }
      if (!snapshot) {
        res.status(404).json({ error: "No cloud backup snapshot found yet for this tenant." });
        return;
      }
      res.json({ ok: true, snapshot });
    } catch (err: any) {
      console.error("[API] Error serving backup snapshot:", err);
      res.status(500).json({ error: err?.message || "Failed to load cloud backup snapshot" });
    }
  });

  // Admin-triggered incremental cloud backup
  app.post("/api/admin/backup-now", requireAuth, async (req, res) => {
    try {
      const tenantId = String(
        (req as any).resolvedTenantId ||
        (await getTenantIdForRequest(req).catch(() => (isStandaloneMode() ? 'strike' : 'inzanathletics')))
      );
      const userEmail = String((req as any).user?.email || '').toLowerCase();
      const role = String((req as any).tenantRole || (req as any).user?.role || '').toLowerCase();
      const isSuper = userEmail === PLATFORM_SUPER_ADMIN_EMAIL || userEmail === 'magd.gallab@gmail.com';
      const allowed = new Set(['crm_admin', 'super_admin', 'admin', 'manager']);
      if (!isSuper && !allowed.has(role)) {
        res.status(403).json({ error: "Forbidden: Admin or manager role required." });
        return;
      }
      const db = await getDbForRequest(req);
      const result = await runIncrementalCloudBackup(tenantId, db, { force: true });
      res.status(result.quotaExceeded ? 503 : 200).json(result);
    } catch (err: any) {
      console.error("[API] Admin backup-now error:", err);
      res.status(500).json({ error: err?.message || "Failed to run cloud backup" });
    }
  });

  // Admin manual Quota Shield probe reset
  app.post("/api/admin/quota-reset", requireAuth, async (req, res) => {
    try {
      const tenantId = String(
        (req as any).resolvedTenantId ||
        (await getTenantIdForRequest(req).catch(() => (isStandaloneMode() ? 'strike' : 'inzanathletics')))
      );
      const userEmail = String((req as any).user?.email || '').toLowerCase();
      const role = String((req as any).tenantRole || (req as any).user?.role || '').toLowerCase();
      const isSuper = userEmail === PLATFORM_SUPER_ADMIN_EMAIL || userEmail === 'magd.gallab@gmail.com';
      const allowed = new Set(['crm_admin', 'super_admin', 'admin', 'manager']);
      if (!isSuper && !allowed.has(role)) {
        res.status(403).json({ error: "Forbidden: Admin or manager role required." });
        return;
      }
      const status = resetQuotaShieldProbe(tenantId);
      res.json({ ok: true, status });
    } catch (err: any) {
      console.error("[API] Admin quota-reset error:", err);
      res.status(500).json({ error: err?.message || "Failed to reset quota shield probe" });
    }
  });

  // ── Zero-Firestore-Read Historical Archive Endpoints (Cloudflare KV) ─────────
  const ARCHIVE_STAFF_ROLES = new Set([
    'crm_admin',
    'super_admin',
    'admin',
    'manager',
    'fitness_manager',
    'rep',
    'coach',
    'trainer',
  ]);
  const ARCHIVE_ALLOWED_TYPES = new Set<ArchiveDatasetType>([
    'leads',
    'invitations',
    'callCenterLog',
    'attendance',
  ]);

  function isArchiveStaffCaller(req: express.Request): boolean {
    const userEmail = String((req as any).user?.email || '').toLowerCase();
    const role = String((req as any).tenantRole || (req as any).user?.role || '').toLowerCase();
    return (
      userEmail === PLATFORM_SUPER_ADMIN_EMAIL ||
      userEmail === 'magd.gallab@gmail.com' ||
      ARCHIVE_STAFF_ROLES.has(role)
    );
  }

  app.get("/api/archive/meta", requireAuth, async (req, res) => {
    try {
      if (!isArchiveStaffCaller(req)) {
        res.status(403).json({ error: "Forbidden: Staff role required for historical archive." });
        return;
      }
      const tenantId = String(
        (req as any).resolvedTenantId ||
          (await getTenantIdForRequest(req).catch(() => (isStandaloneMode() ? 'strike' : 'inzanathletics')))
      );
      const result = await getArchiveMeta(tenantId);
      res.json({ ok: true, ...result });
    } catch (err: any) {
      console.error("[API] Error reading archive meta:", err);
      res.status(500).json({ error: err?.message || "Failed to load archive metadata" });
    }
  });

  app.get("/api/archive/member-attendance", requireAuth, async (req, res) => {
    try {
      const tenantId = String(
        (req as any).resolvedTenantId ||
          (await getTenantIdForRequest(req).catch(() => (isStandaloneMode() ? 'strike' : 'inzanathletics')))
      );
      const clientId = String(req.query.clientId || '').trim();
      const memberId = String(req.query.memberId || '').trim();
      if (!clientId && !memberId) {
        res.status(400).json({ error: "clientId or memberId query parameter is required." });
        return;
      }

      if (!isArchiveStaffCaller(req)) {
        const ownDocId = String((req as any).user?.clientDocId || '').trim();
        const ownRecId = String((req as any).user?.clientRecordId || '').trim();
        const matchesOwn =
          (clientId && (clientId === ownDocId || clientId === ownRecId)) ||
          (memberId && (memberId === ownDocId || memberId === ownRecId));
        if (!matchesOwn) {
          res.status(403).json({ error: "Forbidden: You can only inspect your own attendance archive." });
          return;
        }
      }

      const result = await getMemberArchivedAttendance(tenantId, [clientId, memberId].filter(Boolean));
      res.json({ ok: true, ...result });
    } catch (err: any) {
      console.error("[API] Error reading archived member attendance:", err);
      res.status(500).json({ error: err?.message || "Failed to load archived attendance" });
    }
  });

  app.get("/api/archive/search", requireAuth, async (req, res) => {
    try {
      if (!isArchiveStaffCaller(req)) {
        res.status(403).json({ error: "Forbidden: Staff role required for archive search." });
        return;
      }
      const type = String(req.query.type || 'leads').trim() as ArchiveDatasetType;
      if (!ARCHIVE_ALLOWED_TYPES.has(type)) {
        res.status(400).json({ error: "Invalid archive type. Allowed: leads, invitations, callCenterLog, attendance." });
        return;
      }
      const q = String(req.query.q || '').slice(0, 120);
      const limitCount = Math.min(Math.max(1, Number(req.query.limit) || 50), 200);
      const tenantId = String(
        (req as any).resolvedTenantId ||
          (await getTenantIdForRequest(req).catch(() => (isStandaloneMode() ? 'strike' : 'inzanathletics')))
      );
      const result = await searchHistoricalArchive(tenantId, type, q, limitCount);
      res.json({ ok: true, ...result });
    } catch (err: any) {
      console.error("[API] Error searching archive:", err);
      res.status(500).json({ error: err?.message || "Failed to search historical archive" });
    }
  });

  app.post(
    "/api/admin/archive-upload/:bucket",
    express.raw({ type: ['application/octet-stream', 'application/gzip'], limit: '10mb' }),
    async (req, res) => {
      try {
        const cronSecret = process.env.CRON_SECRET;
        if (!cronSecret || req.headers['x-cron-secret'] !== cronSecret) {
          res.status(401).json({ error: "Unauthorized archive upload trigger" });
          return;
        }
        const bucket = String(req.params.bucket || '').trim();
        if (!ALLOWED_ARCHIVE_BUCKETS.has(bucket as any)) {
          res.status(400).json({ error: `Invalid archive bucket "${bucket}".` });
          return;
        }
        if (!Buffer.isBuffer(req.body) || req.body.byteLength === 0) {
          res.status(400).json({ error: "Empty archive payload." });
          return;
        }
        const tenantId = await getTenantIdForRequest(req).catch(() =>
          isStandaloneMode() ? 'strike' : 'inzanathletics'
        );
        await putArchiveBucket(tenantId, bucket, req.body);
        res.json({
          ok: true,
          tenantId,
          bucket,
          bytes: req.body.byteLength,
        });
      } catch (err: any) {
        console.error("[API] Archive upload error:", err);
        res.status(500).json({ error: err?.message || "Failed to store archive bucket" });
      }
    }
  );

  // Free-tier Firestore-backed media storage for Spark projects without Firebase Storage buckets.
  // Strike (and any tenant using Firebase Storage directly) never calls this endpoint.
  const ALLOWED_STORAGE_CONTENT_TYPES = new Set([
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/gif',
    'application/pdf',
  ]);
  const MAX_SPARK_STORAGE_BYTES = 700 * 1024;

  app.post("/api/storage/upload", requireAuth, async (req, res) => {
    try {
      const { dataBase64, contentType, fileName, category } = req.body || {};
      if (typeof dataBase64 !== 'string' || !dataBase64.trim()) {
        res.status(400).json({ error: 'Missing dataBase64 payload.' });
        return;
      }
      const cleanBase64 = dataBase64.trim().replace(/^data:[^;]+;base64,/i, '').replace(/\s+/g, '');
      const buf = Buffer.from(cleanBase64, 'base64');
      if (!buf.length) {
        res.status(400).json({ error: 'Invalid or empty base64 file payload.' });
        return;
      }
      if (buf.length > MAX_SPARK_STORAGE_BYTES) {
        res.status(413).json({ error: 'File exceeds 700 KB free-tier storage limit after compression.' });
        return;
      }

      const rawType = String(contentType || '').split(';')[0]!.trim().toLowerCase();
      const safeType = ALLOWED_STORAGE_CONTENT_TYPES.has(rawType) ? rawType : 'application/octet-stream';
      const safeFileName = String(fileName || 'asset')
        .replace(/[^\w.-]+/g, '_')
        .slice(0, 120) || 'asset';
      const assetId = crypto.randomUUID().replace(/-/g, '');
      const db = await getDbForRequest(req);

      await db.collection('media_assets').doc(assetId).set({
        contentType: safeType,
        base64Data: buf.toString('base64'),
        byteLength: buf.length,
        fileName: safeFileName,
        category: String(category || 'general').replace(/[^\w.-]+/g, '_').slice(0, 40) || 'general',
        uploadedBy: String((req as any).user?.uid || ''),
        createdAt: new Date().toISOString(),
      });

      res.json({ id: assetId, url: `/api/storage/file/${assetId}` });
    } catch (err: any) {
      console.error("[API] Error uploading storage asset:", err);
      res.status(500).json({ error: err?.message || 'Failed to store uploaded file.' });
    }
  });

  app.get("/api/storage/file/:id", async (req, res) => {
    try {
      const assetId = String(req.params.id || '').trim();
      if (!/^[a-zA-Z0-9_-]{8,64}$/.test(assetId)) {
        res.status(400).json({ error: 'Invalid asset ID.' });
        return;
      }
      const db = await getDbForRequest(req);
      const snap = await db.collection('media_assets').doc(assetId).get();
      if (!snap.exists) {
        res.status(404).json({ error: 'Asset not found.' });
        return;
      }
      const data = snap.data() || {};
      const base64Data = typeof data.base64Data === 'string' ? data.base64Data : '';
      if (!base64Data) {
        res.status(404).json({ error: 'Asset payload missing.' });
        return;
      }
      const buf = Buffer.from(base64Data, 'base64');
      const rawType = String(data.contentType || '').split(';')[0]!.trim().toLowerCase();
      const safeType = ALLOWED_STORAGE_CONTENT_TYPES.has(rawType) ? rawType : 'application/octet-stream';
      const safeFileName = String(data.fileName || assetId).replace(/["\r\n\\]/g, '_').slice(0, 120);
      const disposition = safeType === 'application/octet-stream' ? 'attachment' : 'inline';

      res.setHeader('Content-Type', safeType);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.setHeader('Content-Disposition', `${disposition}; filename="${safeFileName}"`);
      res.send(buf);
    } catch (err: any) {
      console.error("[API] Error serving storage asset:", err);
      res.status(500).json({ error: err?.message || 'Failed to read asset.' });
    }
  });




  // Provisioning endpoint for new gym onboarding
  app.post("/api/provision", requirePlatformAdmin, async (req, res) => {
    const { tenantId, tenantName, ownerEmail, ownerName, ownerPassword, locationId, enableMobileApp, packageTier } = req.body;
    if (!tenantId || !tenantName || !ownerEmail || !ownerName) {
      return res.status(400).json({ error: "Missing required fields: tenantId, tenantName, ownerEmail, ownerName" });
    }
    
    try {
      console.log(`[Server] Received provisioning request for tenant: ${tenantId}, enableMobileApp: ${enableMobileApp}`);
      const result = await provisionNewGym({
        tenantId,
        tenantName,
        ownerEmail,
        ownerName,
        ownerPassword,
        locationId,
        enableMobileApp,
        packageTier,
      });
      return res.json(result);
    } catch (error) {
      console.error("[Server] Provisioning error:", error);
      return res.status(500).json({ error: (error as Error).message });
    }
  });

  // Public endpoint for new tenant subscription requests (rate-limited)
  app.post("/api/subscription-request", async (req, res) => {
    // Rate limiting
    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    if (isRateLimited(clientIp)) {
      return res.status(429).json({ error: "Too many requests. Please try again later." });
    }

    const { gymName, subdomain, ownerName, ownerEmail, amountPaid, paymentMethod, transactionId, plan } = req.body;
    
    if (!gymName || !subdomain || !ownerName || !ownerEmail) {
      return res.status(400).json({ error: "Missing required fields: gymName, subdomain, ownerName, ownerEmail" });
    }

    // Subdomain alphanumeric check
    if (!/^[a-z0-9-]+$/.test(subdomain.trim())) {
      return res.status(400).json({ error: "Subdomain must contain only lowercase letters, numbers, and hyphens." });
    }

    // Reserved subdomain check
    if (RESERVED_SUBDOMAINS.has(subdomain.trim().toLowerCase())) {
      return res.status(400).json({ error: "This subdomain is reserved and cannot be used." });
    }

    if (process.env.DISABLE_REGISTRY_DB === 'true') {
      return res.status(503).json({ error: 'Self-serve multi-tenant registration is disabled in standalone gateway mode.' });
    }

    try {
      const centralDb = getFirestore('db-registry-2');
      
      // Check if subdomain is already taken in tenants registry
      const tenantDoc = await centralDb.collection('tenants').doc(subdomain.trim().toLowerCase()).get();
      if (tenantDoc.exists) {
        return res.status(409).json({ error: "This subdomain is already taken." });
      }

      // Check if subdomain is already taken in pending requests
      const requestDoc = await centralDb.collection('requests').doc(subdomain.trim().toLowerCase()).get();
      if (requestDoc.exists && requestDoc.data()?.status === 'pending') {
        return res.status(409).json({ error: "This subdomain is pending approval." });
      }

      const requestId = subdomain.trim().toLowerCase();
      const newRequest = {
        id: requestId,
        gymName: gymName.trim(),
        subdomain: requestId,
        ownerName: ownerName.trim(),
        ownerEmail: ownerEmail.trim(),
        amountPaid: amountPaid || 0,
        paymentMethod: paymentMethod || 'Mock checkout',
        transactionId: transactionId || `TX-${Math.random().toString(36).substring(2, 12).toUpperCase()}`,
        status: 'pending',
        createdAt: new Date().toISOString(),
        plan: plan || 'professional'
      };

      await centralDb.collection('requests').doc(requestId).set(newRequest);
      console.log(`[Server] Subscription request registered for: ${requestId}`);
      return res.json({ success: true, requestId });
    } catch (error) {
      console.error("[Server] Error creating subscription request:", error);
      return res.status(500).json({ error: (error as Error).message });
    }
  });

  // Endpoint for Super Admin to approve a pending request and trigger provisioning
  app.post("/api/approve-request", requirePlatformAdmin, async (req, res) => {
    const { requestId } = req.body;
    if (!requestId) {
      return res.status(400).json({ error: "Missing required field: requestId" });
    }

    if (process.env.DISABLE_REGISTRY_DB === 'true') {
      return res.status(503).json({ error: 'Self-serve multi-tenant registration is disabled in standalone gateway mode.' });
    }

    try {
      const centralDb = getFirestore('db-registry-2');
      const requestRef = centralDb.collection('requests').doc(requestId);
      const requestSnap = await requestRef.get();

      if (!requestSnap.exists) {
        return res.status(404).json({ error: "Subscription request not found." });
      }

      const requestData = requestSnap.data();
      if (!requestData) {
        return res.status(500).json({ error: "Subscription request document is empty." });
      }

      if (requestData.status !== 'pending') {
        return res.status(400).json({ error: `Request is already ${requestData.status}.` });
      }

      console.log(`[Server] Super Admin approved subscription request: ${requestId}. Starting provisioning...`);

      // Execute provisioning
      const result = await provisionNewGym({
        tenantId: requestData.subdomain,
        tenantName: requestData.gymName,
        ownerEmail: requestData.ownerEmail,
        ownerName: requestData.ownerName,
        enableMobileApp: requestData.plan === 'premium',
        packageTier: requestData.plan as any // starter, professional, premium
      });

      // Update request status to approved
      await requestRef.update({
        status: 'approved',
        approvedAt: new Date().toISOString(),
        databaseId: result.databaseId,
        ownerUid: result.ownerUid
      });

      return res.json({
        success: true,
        databaseId: result.databaseId,
        temporaryPassword: result.temporaryPassword
      });
    } catch (error) {
      console.error("[Server] Approval and provisioning error:", error);
      return res.status(500).json({ error: (error as Error).message });
    }
  });

  // Admin endpoint to force-reset a user's Firebase Auth password
  // Uses Firebase Admin SDK — the ONLY way to reset synthetic email passwords
  app.post("/api/admin/reset-password", requirePlatformAdmin, async (req, res) => {
    const { uid, email } = req.body;
    const DEFAULT_PASSWORD = '12345678';
    
    if (!uid && !email) {
      return res.status(400).json({ error: "Missing required field: uid or email" });
    }

    try {
      const authClient = await getAuthForRequest(req);
      let targetUid = uid;
      
      // If only email was provided, look up the UID
      if (!targetUid && email) {
        try {
          const userRecord = await authClient.getUserByEmail(email);
          targetUid = userRecord.uid;
        } catch (lookupErr: any) {
          return res.status(404).json({ error: `No Firebase Auth user found for email: ${email}` });
        }
      }
      
      // Reset the password using Admin SDK
      await authClient.updateUser(targetUid, { password: DEFAULT_PASSWORD });
      
      console.log(`[Server] Password reset to default for user.`);
      return res.json({ success: true, message: 'Password has been reset to the default temporary password.' });
    } catch (error) {
      console.error("[Server] Password reset error:", error);
      return res.status(500).json({ error: (error as Error).message });
    }
  });

  // Tenant-level endpoint to force-reset another user's password
  app.post("/api/tenant/reset-user-password", requireAuth, async (req, res) => {
    const { targetUserId, email: fallbackEmail, name: fallbackName, clientId, memberId, phone } = req.body;
    const DEFAULT_PASSWORD = '12345678';

    if (!targetUserId && !fallbackEmail) {
      return res.status(400).json({ error: "Missing required field: targetUserId or email" });
    }

    try {
      const hostname = getRequestHostname(req);
      const { config } = await getTenantInfoForHost(hostname);
      const db = await getDbForRequest(req);
      const authClient = await getAuthForRequest(req);
      
      const callerUid = (req as any).user.uid;
      const callerEmail = String((req as any).user.email || "").toLowerCase();
      const callerDoc = await db.collection("users").doc(callerUid).get();
      const callerRole = callerDoc.data()?.role || "";

      const ADMIN_ROLES = [
        "admin",
        "super_admin",
        "crm_admin",
        "manager",
        "owner",
        "front_desk",
        "frontdesk",
        "receptionist",
        "sales_manager",
        "fitness_manager",
        "general_manager",
        "ceo",
        "rep",
        "sales_rep",
        "sales",
        "staff",
      ];
      const isSuperCaller =
        callerEmail === PLATFORM_SUPER_ADMIN_EMAIL ||
        callerEmail === "magd.gallab@gmail.com" ||
        callerEmail.endsWith("@inzan.com");

      if (!isSuperCaller && !ADMIN_ROLES.includes(callerRole?.toLowerCase())) {
        return res.status(403).json({ error: "Forbidden: Insufficient permissions to reset user passwords." });
      }

      const isClientPortalReset = Boolean(clientId || memberId);
      let resolvedTargetUserId = String(targetUserId || "").trim();

      if (resolvedTargetUserId === callerUid && !isClientPortalReset) {
        return res.status(400).json({ error: "You cannot force-reset your own password." });
      }

      let targetDoc = resolvedTargetUserId ? await db.collection("users").doc(resolvedTargetUserId).get() : null;
      let targetData = targetDoc?.exists ? targetDoc.data() : null;

      // If resetting a Client Member Portal password and targetUserId points to the caller or a non-client staff user,
      // detach from the staff user and target the dedicated member portal account instead.
      if (
        isClientPortalReset &&
        (resolvedTargetUserId === callerUid ||
          (targetData?.role && String(targetData.role).toLowerCase() !== "client"))
      ) {
        resolvedTargetUserId = "";
        targetDoc = null;
        targetData = null;
      }

      // Also check coaches collection if resolvedTargetUserId is a coach's userId
      let linkedCoachData: any = null;
      if (resolvedTargetUserId && !isClientPortalReset) {
        try {
          const coachSnap = await db.collection("coaches").where("userId", "==", resolvedTargetUserId).limit(1).get();
          if (!coachSnap.empty) {
            linkedCoachData = coachSnap.docs[0]!.data();
          }
        } catch {}
      }

      const targetEmail = String(
        (isClientPortalReset ? fallbackEmail || targetData?.email : targetData?.email || linkedCoachData?.email || fallbackEmail) || ""
      ).trim().toLowerCase();
      const targetName =
        String(
          (targetData?.name && targetData.name !== "Member" ? targetData.name : "") ||
          linkedCoachData?.name ||
          fallbackName ||
          ""
        ).trim() ||
        targetEmail.split("@")[0] ||
        "User";

      let effectiveUid = resolvedTargetUserId || "";

      try {
        if (!resolvedTargetUserId) {
          throw { code: "auth/user-not-found" };
        }
        // Reset the password in Firebase Auth using Admin SDK (and keep email/displayName synced if present)
        await authClient.updateUser(resolvedTargetUserId, {
          password: DEFAULT_PASSWORD,
          ...(targetEmail ? { email: targetEmail } : {}),
          ...(targetName ? { displayName: targetName } : {}),
        });
      } catch (authErr: any) {
        const isNotFound =
          authErr?.code === "auth/user-not-found" ||
          String(authErr?.message || "").includes("There is no user record corresponding to the provided identifier");
        if (!isNotFound) {
          throw authErr;
        }

        // User was transferred (e.g. from RedGITS) or is pending and has no Firebase Auth record under targetUserId yet
        if (!targetEmail) {
          return res.status(400).json({ error: "Cannot activate or reset password: user has no email address configured." });
        }

        try {
          const existingByEmail = await authClient.getUserByEmail(targetEmail);
          effectiveUid = existingByEmail.uid;
          await authClient.updateUser(effectiveUid, {
            password: DEFAULT_PASSWORD,
            displayName: targetName,
          });
        } catch (emailErr: any) {
          if (emailErr?.code === "auth/user-not-found") {
            const createdRecord = await authClient.createUser({
              ...(resolvedTargetUserId ? { uid: resolvedTargetUserId } : {}),
              email: targetEmail,
              password: DEFAULT_PASSWORD,
              displayName: targetName,
            });
            effectiveUid = createdRecord.uid;
          } else {
            throw emailErr;
          }
        }
      }

      const nowIso = new Date().toISOString();
      if (effectiveUid !== resolvedTargetUserId && targetData) {
        await db.collection("users").doc(effectiveUid).set(
          {
            ...targetData,
            id: effectiveUid,
            mustChangePassword: true,
            isPending: false,
            authActivated: true,
            updatedAt: nowIso,
          },
          { merge: true }
        );
        if (resolvedTargetUserId) {
          await db.collection("users").doc(resolvedTargetUserId).delete();
        }
      } else {
        // Update Firestore user document to flag mustChangePassword and mark activated
        const preservedRole =
          targetData?.role ||
          (linkedCoachData
            ? linkedCoachData.isFitnessManager
              ? "fitness_manager"
              : "coach"
            : clientId || memberId
            ? "client"
            : undefined);
        await db.collection("users").doc(effectiveUid).set(
          {
            id: effectiveUid,
            ...(targetEmail ? { email: targetEmail } : {}),
            ...(targetName ? { name: targetName } : {}),
            ...(preservedRole ? { role: preservedRole } : {}),
            ...(linkedCoachData?.isFitnessManager ? { isFitnessManager: true } : {}),
            ...(linkedCoachData?.coachId ? { coachId: linkedCoachData.coachId } : {}),
            ...(memberId ? { clientRecordId: String(memberId) } : {}),
            ...(clientId ? { clientDocId: String(clientId) } : {}),
            ...(phone ? { phone: String(phone) } : {}),
            mustChangePassword: true,
            isPending: false,
            authActivated: true,
            updatedAt: nowIso,
          },
          { merge: true }
        );
      }

      if (clientId) {
        await db.collection("clients").doc(String(clientId)).set(
          {
            portalUserId: effectiveUid,
            updatedAt: nowIso,
          },
          { merge: true }
        );
      }

      console.log(`[Server] Force reset password / activation executed for ${targetUserId || targetEmail} -> ${effectiveUid}.`);
      return res.json({ success: true, uid: effectiveUid, message: 'Password has been reset to "12345678".' });
    } catch (error) {
      console.error("[Server] Tenant password reset error:", error);
      return res.status(500).json({ error: (error as Error).message });
    }
  });

  // Tenant-level endpoint to create a Firebase Auth user
  app.post("/api/tenant/create-auth-user", requireAuth, async (req, res) => {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ error: "Missing required fields: email or password" });
    }

    try {
      const hostname = getRequestHostname(req);
      const { config } = await getTenantInfoForHost(hostname);
      const db = await getDbForRequest(req);
      const authClient = await getAuthForRequest(req);
      
      const callerUid = (req as any).user.uid;
      const callerDoc = await db.collection("users").doc(callerUid).get();
      const callerRole = callerDoc.data()?.role || "";

      const ADMIN_ROLES = [
        "admin",
        "super_admin",
        "crm_admin",
        "manager",
        "front_desk",
        "receptionist",
        "sales_manager",
        "fitness_manager",
        "general_manager",
        "ceo",
        "rep",
      ];
      if (!ADMIN_ROLES.includes(callerRole?.toLowerCase())) {
        return res.status(403).json({ error: "Forbidden: Staff permissions required to create portal accounts." });
      }

      // Check if user already exists first to prevent duplicate accounts
      let userRecord;
      try {
        userRecord = await authClient.getUserByEmail(email);
        
        // Prevent cross-tenant overlap (H-6)
        const existingUserDoc = await db.collection('users').doc(userRecord.uid).get();
        if (!existingUserDoc.exists) {
          return res.status(409).json({ error: "This email is already registered with another account on the platform." });
        }
        
        console.log(`[Server] Auth account already exists.`);
      } catch (err: any) {
        if (err.code === 'auth/user-not-found') {
          // Create Firebase Auth user using Admin SDK
          userRecord = await authClient.createUser({
            email,
            password
          });
          console.log(`[Server] Auth account created.`);
        } else {
          throw err;
        }
      }

      return res.json({ success: true, uid: userRecord.uid });
    } catch (error) {
      console.error("[Server] Tenant create-auth-user error:", error);
      return res.status(500).json({ error: (error as Error).message });
    }
  });

  // Public endpoint for coach login by coachId, email, phone, or Name (pre-auth)
  app.post("/api/coach/resolve-email", async (req, res) => {
    const { term } = req.body;
    if (!term || typeof term !== "string") {
      return res.status(400).json({ error: "Missing search term" });
    }

    try {
      const db = await getDbForRequest(req);
      const authClient = await getAuthForRequest(req);
      const cleanTerm = term.trim();
      const lowerTerm = cleanTerm.toLowerCase();

      // Normalize coach ID format (e.g., '003' -> 'COACH-003', '3' -> 'COACH-003', 'coach-003' -> 'COACH-003')
      let coachIdTerm = cleanTerm.toUpperCase();
      if (/^\d+$/.test(cleanTerm)) {
        coachIdTerm = `COACH-${cleanTerm.padStart(3, '0')}`;
      } else if (/^COACH-\d+$/i.test(cleanTerm)) {
        const parts = cleanTerm.split('-');
        coachIdTerm = `COACH-${parts[1]!.padStart(3, '0')}`;
      }

      const isCoachPortalRole = (u: any) =>
        Boolean(
          u?.isFitnessManager ||
          ['coach', 'fitness_manager', 'studio_manager', 'manager', 'admin', 'super_admin', 'crm_admin'].includes(String(u?.role || '').toLowerCase())
        );

      const buildEgyptPhoneVariants = (input: string): string[] => {
        const digits = String(input || '').replace(/\D/g, '');
        if (digits.length < 8) return [];
        const variants = new Set<string>([input.trim(), digits]);
        let local01 = digits;
        if (digits.startsWith('2001') && digits.length === 13) local01 = digits.slice(2);
        else if (digits.startsWith('201') && (digits.length === 12 || digits.length === 11)) local01 = '0' + digits.slice(2);
        else if (digits.startsWith('1') && digits.length === 10) local01 = '0' + digits;
        if (local01.startsWith('01') && local01.length === 11) {
          variants.add(local01);
          variants.add(`+2${local01}`);
          variants.add(`2${local01}`);
          variants.add(local01.slice(1));
        }
        return Array.from(variants);
      };

      const phoneVariants = buildEgyptPhoneVariants(cleanTerm);

      let resolvedEmail = '';
      let resolvedCoachId = '';
      let resolvedName = '';
      let resolvedUid = '';
      let matchedCoachDocRef: FirebaseFirestore.DocumentReference | null = null;
      let matchedCoachData: any = null;

      // 1. Direct email match in users collection
      const usersByEmail = await db.collection("users")
        .where("email", "==", lowerTerm)
        .limit(1)
        .get();

      if (!usersByEmail.empty) {
        const u = usersByEmail.docs[0]!.data();
        if (isCoachPortalRole(u)) {
          resolvedEmail = u.email;
          resolvedCoachId = u.coachId || u.customId || '';
          resolvedName = u.name || '';
          resolvedUid = usersByEmail.docs[0]!.id;
        }
      }

      // 2. Direct email match in coaches collection
      if (!resolvedEmail) {
        const coachesByEmail = await db.collection("coaches")
          .where("email", "==", lowerTerm)
          .limit(1)
          .get();

        if (!coachesByEmail.empty) {
          const d = coachesByEmail.docs[0]!;
          const c = d.data();
          matchedCoachDocRef = d.ref;
          matchedCoachData = c;
          resolvedEmail = c.email || '';
          resolvedCoachId = c.coachId || c.customId || '';
          resolvedName = c.name || '';
          resolvedUid = c.userId || '';
        }
      }

      // 3. Search in users collection by coachId
      if (!resolvedEmail) {
        const usersByCoachId = await db.collection("users")
          .where("coachId", "==", coachIdTerm)
          .limit(1)
          .get();

        if (!usersByCoachId.empty) {
          const u = usersByCoachId.docs[0]!.data();
          if (u.email && isCoachPortalRole(u)) {
            resolvedEmail = u.email;
            resolvedCoachId = u.coachId;
            resolvedName = u.name;
            resolvedUid = usersByCoachId.docs[0]!.id;
          }
        }
      }

      // 4. Search in coaches collection by coachId
      if (!resolvedEmail && !matchedCoachData) {
        const coachesByCoachId = await db.collection("coaches")
          .where("coachId", "==", coachIdTerm)
          .limit(1)
          .get();

        if (!coachesByCoachId.empty) {
          const d = coachesByCoachId.docs[0]!;
          const c = d.data();
          matchedCoachDocRef = d.ref;
          matchedCoachData = c;
          resolvedCoachId = c.coachId || c.customId || '';
          resolvedName = c.name || '';
          resolvedUid = c.userId || '';
          if (c.email) {
            resolvedEmail = c.email;
          } else if (c.userId) {
            const uDoc = await db.collection("users").doc(c.userId).get();
            if (uDoc.exists && uDoc.data()?.email) {
              resolvedEmail = uDoc.data()!.email;
            }
          }
        }
      }

      // 5. Search by phone number (all Egyptian variants across users & coaches)
      if (!resolvedEmail && phoneVariants.length > 0) {
        const phoneSet = new Set(phoneVariants.map((v) => v.toLowerCase()));
        const allUsersSnap = await db.collection("users").get();
        for (const d of allUsersSnap.docs) {
          const u = d.data();
          if (!isCoachPortalRole(u)) continue;
          const uPhones = [u.phone, u.mobile, u.normalized_phone].filter(Boolean).map((p: any) => String(p).trim().toLowerCase());
          const uDigits = uPhones.map((p) => p.replace(/\D/g, ''));
          if (uPhones.some((p) => phoneSet.has(p)) || phoneVariants.some((v) => uDigits.includes(v.replace(/\D/g, '')))) {
            if (u.email) {
              resolvedEmail = u.email;
              resolvedCoachId = u.coachId || u.customId || '';
              resolvedName = u.name || '';
              resolvedUid = d.id;
              break;
            }
          }
        }
      }

      if (!resolvedEmail && phoneVariants.length > 0) {
        const allCoachesSnap = await db.collection("coaches").get();
        const phoneSet = new Set(phoneVariants.map((v) => v.toLowerCase()));
        for (const d of allCoachesSnap.docs) {
          const c = d.data();
          const cPhones = [c.phone, c.mobile, c.normalized_phone].filter(Boolean).map((p: any) => String(p).trim().toLowerCase());
          const cDigits = cPhones.map((p) => p.replace(/\D/g, ''));
          const isPhoneMatch = cPhones.some((p) => phoneSet.has(p)) || phoneVariants.some((v) => cDigits.includes(v.replace(/\D/g, '')));
          if (!isPhoneMatch) continue;
          matchedCoachDocRef = d.ref;
          matchedCoachData = c;
          resolvedCoachId = c.coachId || c.customId || d.id;
          resolvedName = c.name || 'Coach';
          resolvedUid = c.userId || '';
          if (c.email) {
            resolvedEmail = c.email;
          } else if (c.userId) {
            const uDoc = await db.collection("users").doc(c.userId).get();
            if (uDoc.exists && uDoc.data()?.email) {
              resolvedEmail = uDoc.data()!.email;
            }
          }
          if (resolvedEmail) break;
        }
      }

      // 6. Search coaches collection by name (case-insensitive)
      if (!resolvedEmail && !matchedCoachData) {
        const allCoachesSnap = await db.collection("coaches").get();
        for (const d of allCoachesSnap.docs) {
          const c = d.data();
          if (c.name && c.name.toLowerCase() === lowerTerm) {
            matchedCoachDocRef = d.ref;
            matchedCoachData = c;
            resolvedCoachId = c.coachId || c.customId || '';
            resolvedName = c.name;
            resolvedUid = c.userId || '';
            if (c.email) {
              resolvedEmail = c.email;
              break;
            } else if (c.userId) {
              const uDoc = await db.collection("users").doc(c.userId).get();
              if (uDoc.exists && uDoc.data()?.email) {
                resolvedEmail = uDoc.data()!.email;
                resolvedCoachId = uDoc.data()!.coachId || c.coachId;
                break;
              }
            }
          }
        }
      }

      // 7. Search users collection by name
      if (!resolvedEmail) {
        const allUsersSnap = await db.collection("users").get();
        for (const d of allUsersSnap.docs) {
          const u = d.data();
          if (isCoachPortalRole(u) && u.name && u.name.toLowerCase() === lowerTerm) {
            if (u.email) {
              resolvedEmail = u.email;
              resolvedCoachId = u.coachId || u.customId || '';
              resolvedName = u.name;
              resolvedUid = d.id;
              break;
            }
          }
        }
      }

      // 7b. Auto-provision Firebase Auth account if matched a RedGITS/synced coach lacking an Auth/email login
      if (!resolvedEmail && matchedCoachData && matchedCoachDocRef) {
        const slug = String(matchedCoachData.coachId || matchedCoachDocRef.id)
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '') || 'staff';
        const syntheticEmail = `coach.${slug}@mitrixogymcrm-coach.local`;
        const initialPass = (req.body && typeof req.body.password === 'string' && req.body.password.length >= 6)
          ? req.body.password
          : '12345678';
        try {
          let userRec;
          try {
            userRec = await authClient.getUserByEmail(syntheticEmail);
          } catch {
            userRec = await authClient.createUser({
              email: syntheticEmail,
              password: initialPass,
              displayName: matchedCoachData.name || 'Coach',
            });
          }
          resolvedEmail = userRec.email || syntheticEmail;
          resolvedUid = userRec.uid;
          await matchedCoachDocRef.set({
            email: resolvedEmail,
            userId: resolvedUid,
            updatedAt: new Date().toISOString(),
          }, { merge: true });
        } catch (provErr) {
          console.warn("[API] Auto-provision coach auth warning:", provErr);
        }
      }

      // 8. If cleanTerm is already an email format, check Firebase Auth directly
      if (!resolvedEmail && lowerTerm.includes('@')) {
        try {
          const userRec = await authClient.getUserByEmail(lowerTerm);
          resolvedEmail = userRec.email!;
          resolvedUid = userRec.uid;
          resolvedName = userRec.displayName || 'Coach';
        } catch {}
      }

      if (!resolvedEmail) {
        return res.status(404).json({ error: "Phone number, Coach ID, or Email not found. Please check and try again." });
      }

      // Ensure the coach's users/{uid} document exists and has the right role/name/coachId
      try {
        const targetUid = resolvedUid || (await authClient.getUserByEmail(resolvedEmail)).uid;
        if (targetUid) {
          const existingUserSnap = await db.collection("users").doc(targetUid).get();
          const existingUser = existingUserSnap.exists ? existingUserSnap.data() : null;
          let coachDocData: any = null;
          const coachSnap = await db.collection("coaches").where("userId", "==", targetUid).limit(1).get();
          if (!coachSnap.empty) {
            coachDocData = coachSnap.docs[0]!.data();
          } else {
            const coachByEmailSnap = await db.collection("coaches").where("email", "==", resolvedEmail.toLowerCase()).limit(1).get();
            if (!coachByEmailSnap.empty) {
              coachDocData = coachByEmailSnap.docs[0]!.data();
            }
          }
          const isFM = Boolean(coachDocData?.isFitnessManager || existingUser?.isFitnessManager || existingUser?.role === "fitness_manager");
          const shouldHeal =
            !existingUser ||
            !existingUser.role ||
            existingUser.role === "client" ||
            existingUser.name === "Member" ||
            existingUser.name === "New User";
          if (shouldHeal) {
            await db.collection("users").doc(targetUid).set(
              {
                id: targetUid,
                name: resolvedName || coachDocData?.name || existingUser?.name || "Coach",
                email: resolvedEmail.toLowerCase(),
                role: isFM ? "fitness_manager" : "coach",
                isFitnessManager: isFM,
                ...(resolvedCoachId || coachDocData?.coachId ? { coachId: resolvedCoachId || coachDocData?.coachId } : {}),
                ...(coachDocData?.phone ? { phone: coachDocData.phone } : {}),
                jobTitle: isFM ? "Fitness Manager" : "Coach",
                department: "Fitness",
                status: "working",
                authActivated: true,
                isPending: false,
                updatedAt: new Date().toISOString(),
              },
              { merge: true }
            );
          }
        }
      } catch (healErr) {
        console.warn("[API] Coach user doc self-heal warning:", healErr);
      }

      // Sync password if provided and matches valid test or default passwords
      const candidatePass = req.body && req.body.password;
      if (candidatePass && (candidatePass === '12345678' || candidatePass === 'InzanCoach123!')) {
        try {
          const targetUid = resolvedUid || (await authClient.getUserByEmail(resolvedEmail)).uid;
          await authClient.updateUser(targetUid, { password: candidatePass });
        } catch {}
      }

      return res.json({
        email: resolvedEmail,
        coachId: resolvedCoachId,
        name: resolvedName
      });
    } catch (error) {
      console.error("[API] Error resolving coach email:", error);
      return res.status(500).json({ error: (error as Error).message });
    }
  });

  /** Build case-insensitive & compact lookup variants for memberId / barcode / secondaryBarcodes queries. */
  const buildMemberCodeVariants = (rawTerm: string): string[] => {
    const clean = String(rawTerm || '')
      .trim()
      .replace(/^#/, '')
      .replace(/^mem-/i, '')
      .trim();
    if (!clean) return [];
    const compact = clean.replace(/\s|-/g, '');
    return Array.from(
      new Set([
        clean,
        clean.toUpperCase(),
        clean.toLowerCase(),
        compact,
        compact.toUpperCase(),
        compact.toLowerCase(),
      ].filter(Boolean))
    ).slice(0, 10);
  };

  /** Prefer Inzan letter-prefixed barcode (e.g. P20, Q1496, C238, O851) when memberId holds internal redgitsId/cardId. */
  const resolvePreferredMemberCode = (data: any, fallbackId = ''): string => {
    const mid = String(data?.memberId || '').replace(/^#/, '').trim();
    const bc = String(data?.barcode || '').replace(/^#/, '').trim();
    const rgId = String(data?.redgitsId || '').trim();
    const cardId = String(data?.cardId || '').trim();
    if (bc && /^[qcpo]\s*-?\s*\d+$/i.test(bc)) {
      if (!mid || mid === rgId || mid === cardId || /^redgits-/i.test(mid)) {
        return bc.replace(/\s+/g, '').toUpperCase();
      }
    }
    if (mid && /^[qcpo]\s*-?\s*\d+$/i.test(mid)) {
      return mid.replace(/\s+/g, '').toUpperCase();
    }
    return mid || (bc ? (/^[qcpo]/i.test(bc) ? bc.toUpperCase() : bc) : '') || fallbackId;
  };

  /** Lookup a client doc across memberId, barcode, secondaryBarcodes, integer memberId, doc ID, and email. */
  const findClientDocByCodeOrId = async (
    db: FirebaseFirestore.Firestore,
    rawTerm: string
  ): Promise<FirebaseFirestore.DocumentSnapshot | null> => {
    const variants = buildMemberCodeVariants(rawTerm);
    const cleanId = rawTerm.trim().replace(/^#/, '').toLowerCase().replace(/^mem-/, '');
    if (variants.length > 0) {
      const [midSnap, bcSnap, secSnap] = await Promise.all([
        db.collection("clients").where("memberId", "in", variants).limit(1).get(),
        db.collection("clients").where("barcode", "in", variants).limit(1).get(),
        db.collection("clients").where("secondaryBarcodes", "array-contains-any", variants).limit(1).get(),
      ]);
      if (!midSnap.empty) return midSnap.docs[0]!;
      if (!bcSnap.empty) return bcSnap.docs[0]!;
      if (!secSnap.empty) return secSnap.docs[0]!;
    }
    if (/^\d+$/.test(cleanId)) {
      const qNum = await db.collection("clients").where("memberId", "==", parseInt(cleanId, 10)).limit(1).get();
      if (!qNum.empty) return qNum.docs[0]!;
    }
    if (!rawTerm.includes("/")) {
      const docById = await db.collection("clients").doc(rawTerm.trim()).get();
      if (docById.exists) return docById;
    }
    return null;
  };

  // Public endpoint for member login fallback by memberId, phone, or email (pre-auth)
  // Supports multi-profile family accounts sharing 1 phone number
  app.post("/api/member/resolve-email", async (req, res) => {
    const rawSearch = (req.body?.memberId || req.body?.phone || req.body?.identifier || req.body?.term || '').toString().trim();
    const { selectedMemberId, childId } = req.body || {};
    if (!rawSearch) {
      return res.status(400).json({ error: "Missing memberId or phone search term" });
    }

    try {
      const db = await getDbForRequest(req);
      const authClient = await getAuthForRequest(req);
      const hostname = getRequestHostname(req);
      const { config } = await getTenantInfoForHost(hostname);
      const tenantId = config?.tenantId || (config?.firestoreDatabaseId ? config.firestoreDatabaseId.replace(/^db-/, '') : 'default');

      const rawTerm = rawSearch.replace(/^#/, '').trim();
      const cleanId = rawTerm.toLowerCase().replace(/^mem-/, '');
      const chosenTarget = (selectedMemberId || childId || '').toString().replace(/^#/, '').trim();

      const isDeletedClientRecord = (d: any): boolean =>
        Boolean(d?.accountDeleted === true || String(d?.status || '').toLowerCase() === 'deleted');

      // Search queries against clients collection
      let clientData: any = null;
      let clientDocId = '';

      // Phone & Multi-Child / Family Account Detection
      const phoneDigits = rawTerm.replace(/[^\d+]/g, '');
      const isLikelyPhone = phoneDigits.length >= 8;

      if (isLikelyPhone) {
        const phoneVariants = [rawTerm, phoneDigits];
        if (phoneDigits.startsWith('01')) {
          phoneVariants.push('+20' + phoneDigits.substring(1));
          phoneVariants.push('20' + phoneDigits.substring(1));
        } else if (phoneDigits.startsWith('201')) {
          phoneVariants.push('+' + phoneDigits);
          phoneVariants.push('01' + phoneDigits.substring(3));
        } else if (phoneDigits.startsWith('+201')) {
          phoneVariants.push(phoneDigits.substring(1));
          phoneVariants.push('01' + phoneDigits.substring(4));
        }
        const uniquePhoneVariants = [...new Set(phoneVariants)];

        const phoneQueries = [
          ...uniquePhoneVariants.map(pv => db.collection("clients").where("phone", "==", pv).get()),
          ...uniquePhoneVariants.map(pv => db.collection("clients").where("parentPhone", "==", pv).get()),
          db.collection("clients").where("parentId", "==", rawTerm).get()
        ];

        const phoneSnaps = await Promise.all(phoneQueries);
        const matchedMap = new Map<string, FirebaseFirestore.QueryDocumentSnapshot>();
        for (const snap of phoneSnaps) {
          for (const d of snap.docs) {
            if (!isDeletedClientRecord(d.data())) {
              matchedMap.set(d.id, d);
            }
          }
        }

        const matchedDocs = Array.from(matchedMap.values());

        if (chosenTarget) {
          const chosenLower = chosenTarget.toLowerCase();
          const found = matchedDocs.find(d => {
            const dData = d.data();
            return (
              d.id === chosenTarget ||
              String(dData.memberId || '').toLowerCase() === chosenLower ||
              String(dData.barcode || '').toLowerCase() === chosenLower ||
              resolvePreferredMemberCode(dData, d.id).toLowerCase() === chosenLower
            );
          });
          if (found) {
            clientData = found.data();
            clientDocId = found.id;
          }
        } else if (matchedDocs.length > 1) {
          // Multiple siblings / family profiles share this parent phone
          const profiles = matchedDocs.map(d => {
            const data = d.data();
            return {
              id: d.id,
              memberId: resolvePreferredMemberCode(data, d.id),
              name: data.name || 'Student',
              category: data.memberCategory || data.category || 'Adults',
              branch: data.branch || data.branchId || 'main',
              status: getEffectiveClientStatus(data),
              phone: data.phone || rawTerm,
              parentId: data.parentId || rawTerm,
              membershipExpiry: data.membershipExpiry || data.endDate || ''
            };
          });

          return res.json({
            requiresProfileSelection: true,
            parentPhone: rawTerm,
            profiles
          });
        } else if (matchedDocs.length === 1) {
          clientData = matchedDocs[0]!.data();
          clientDocId = matchedDocs[0]!.id;
        }
      }

      // 1-4. Lookup by memberId, barcode (e.g. P20/Q/C/O), secondaryBarcodes, integer memberId, or doc ID
      if (!clientData) {
        const matchedDoc = await findClientDocByCodeOrId(db, rawTerm);
        if (matchedDoc && matchedDoc.exists) {
          clientData = matchedDoc.data();
          clientDocId = matchedDoc.id;
        }
      }

      // 5. Match on email
      if (!clientData) {
        const q5 = await db.collection("clients").where("email", "==", rawTerm.toLowerCase()).limit(1).get();
        if (!q5.empty) {
          clientData = q5.docs[0]!.data();
          clientDocId = q5.docs[0]!.id;
        }
      }

      if (!clientData || isDeletedClientRecord(clientData)) {
        return res.status(404).json({ error: "Member ID or phone not found. Please verify your details or contact the front desk." });
      }

      // Preserve the canonical letter-prefixed display code (e.g. P20) without mutating memberId/barcode
      const preferredDisplayCode = resolvePreferredMemberCode(clientData, clientDocId);
      const effectiveMemberId = String(clientData.memberId || preferredDisplayCode || cleanId).toLowerCase();
      const preferredCodeLower = String(preferredDisplayCode || effectiveMemberId).toLowerCase();
      const syntheticEmail = `member-${effectiveMemberId}@${tenantId}.mitrixo-member.local`;

      let authUser: any = null;
      if (clientData.portalUserId) {
        try {
          authUser = await authClient.getUser(clientData.portalUserId);
        } catch {}
      }

      if (!authUser) {
        const candidateEmails = Array.from(new Set([
          clientData.authEmail,
          clientData.email,
          `member-${effectiveMemberId}@${tenantId}.mitrixo-member.local`,
          `member-${preferredCodeLower}@${tenantId}.mitrixo-member.local`,
          `member-${effectiveMemberId}@${tenantId}-member.local`,
          `member-${preferredCodeLower}@${tenantId}-member.local`,
          `member-${effectiveMemberId}@strike-member.local`,
          `member-${effectiveMemberId}@strike.mitrixo-member.local`,
          `member-${effectiveMemberId}@default.mitrixo-member.local`,
          `member-${effectiveMemberId}@mitrixogymcrm-member.local`,
          syntheticEmail
        ].filter(Boolean) as string[]));

        for (const candidate of candidateEmails) {
          try {
            authUser = await authClient.getUserByEmail(candidate);
            if (authUser) break;
          } catch {}
        }
      }

      if (!authUser) {
        const emailToCreate = clientData.authEmail || clientData.email || syntheticEmail;
        console.log(`[Auth] Auto-provisioning auth user for member ${preferredDisplayCode} (${effectiveMemberId}): ${emailToCreate}`);
        authUser = await authClient.createUser({
          email: emailToCreate,
          password: (req.body && req.body.password) || '12345678',
          displayName: clientData.name || `Member ${preferredDisplayCode}`
        });
      }

      const emailToUse = authUser.email || syntheticEmail;

      // If user exists and password is provided and matches known test or default passwords (12345678 or Inzan1234!), sync it
      const candidatePass = req.body && req.body.password;
      if (authUser && candidatePass && (candidatePass === '12345678' || candidatePass === 'Inzan1234!')) {
        try {
          await authClient.updateUser(authUser.uid, { password: candidatePass });
        } catch {}
      }

      // Ensure user document exists in tenant users collection without mutating clientData.memberId / barcode
      if (authUser) {
        await db.collection("users").doc(authUser.uid).set({
          uid: authUser.uid,
          email: emailToUse,
          name: clientData.name || `Member ${preferredDisplayCode}`,
          role: 'client',
          clientRecordId: String(clientData.memberId || preferredDisplayCode || clientDocId),
          clientDocId,
          tenantId,
          updatedAt: new Date().toISOString()
        }, { merge: true });

        // Link portalUserId on client document only if missing or changed
        if (clientDocId && (clientData.portalUserId !== authUser.uid || clientData.authEmail !== emailToUse)) {
          await db.collection("clients").doc(clientDocId).set({
            portalUserId: authUser.uid,
            authEmail: emailToUse
          }, { merge: true });
        }
      }

      const effectiveStatus = getEffectiveClientStatus(clientData);

      return res.json({
        success: true,
        email: emailToUse,
        name: clientData.name,
        memberId: preferredDisplayCode,
        clientDocId,
        category: clientData.memberCategory || clientData.category || 'Adults',
        branch: clientData.branch || clientData.branchId || 'main',
        status: effectiveStatus,
        client: {
          id: clientDocId,
          memberId: preferredDisplayCode,
          name: clientData.name,
          email: emailToUse,
          status: effectiveStatus
        }
      });
    } catch (error) {
      console.error("[API] Error resolving member email:", error);
      return res.status(500).json({ error: (error as Error).message });
    }
  });

  // Self-service permanent member account deletion (Apple Guideline 5.1.1(v))
  app.post("/api/member/delete-account", async (req, res) => {
    try {
      const authHeader = req.headers.authorization;
      if (!authHeader?.startsWith("Bearer ")) {
        return res.status(401).json({ error: "Authentication required." });
      }
      const token = authHeader.split("Bearer ")[1];
      if (!token) {
        return res.status(401).json({ error: "Authentication required." });
      }

      const db = await getDbForRequest(req);
      const authClient = await getAuthForRequest(req);
      const decoded = await authClient.verifyIdToken(token);
      const uid = decoded.uid;
      const email = String(decoded.email || "").trim().toLowerCase();

      const userRef = db.collection("users").doc(uid);
      const userSnap = await userRef.get();
      const userData = userSnap.exists ? (userSnap.data() || {}) : {};
      const role = String(userData.role || (decoded as any).role || "client").toLowerCase();
      const staffRoles = new Set(["admin", "crm_admin", "super_admin", "manager", "coach", "trainer", "fitness_manager", "rep", "sales_rep", "staff"]);
      if (staffRoles.has(role)) {
        return res.status(403).json({ error: "Staff accounts must be deactivated by an administrator." });
      }

      const clientRefs = new Map<string, FirebaseFirestore.DocumentReference>();
      if (userData.clientDocId) {
        clientRefs.set(String(userData.clientDocId), db.collection("clients").doc(String(userData.clientDocId)));
      }
      const [byPortalUid, byEmail] = await Promise.all([
        db.collection("clients").where("portalUserId", "==", uid).get(),
        email ? db.collection("clients").where("email", "==", email).get() : Promise.resolve(null),
      ]);
      byPortalUid.docs.forEach((d) => clientRefs.set(d.id, d.ref));
      byEmail?.docs.forEach((d) => clientRefs.set(d.id, d.ref));

      const nowIso = new Date().toISOString();
      const primaryClientSnap = clientRefs.size > 0 ? await Array.from(clientRefs.values())[0]!.get() : null;
      const primaryClientData = primaryClientSnap?.exists ? (primaryClientSnap.data() || {}) : {};

      // Record facility audit trail before scrubbing PII
      try {
        await db.collection("passwordResetRequests").add({
          type: "ACCOUNT_DELETION",
          uid,
          clientId: primaryClientSnap?.id || "",
          clientName: String(primaryClientData.name || userData.name || ""),
          memberId: String(primaryClientData.memberId || userData.clientRecordId || ""),
          email,
          phone: String(primaryClientData.phone || userData.phone || ""),
          status: "completed",
          requestedAt: nowIso,
          deletedAt: nowIso,
        });
      } catch (auditErr) {
        console.warn("[AccountDeletion] Failed to write audit log:", auditErr);
      }

      // Scrub PII and mark linked client docs Deleted so login/resolve-email never resurrects them
      await Promise.all(
        Array.from(clientRefs.values()).map(async (ref) => {
          const snap = await ref.get();
          const cData = snap.exists ? (snap.data() || {}) : {};
          await ref.set(
            {
              accountDeleted: true,
              deletedAt: nowIso,
              deletedMemberId: String(cData.memberId || cData.deletedMemberId || ""),
              status: "Deleted",
              onboardingPending: false,
              portalUserId: "",
              email: "",
              authEmail: "",
              phone: "",
              normalized_phone: "",
              memberId: "",
              barcode: "",
              secondaryBarcodes: [],
              expoPushToken: "",
              fcmToken: "",
              updatedAt: nowIso,
            },
            { merge: true }
          );
        })
      );

      // Delete primary + stale client users docs for this UID / email
      const usersToDelete = new Map<string, FirebaseFirestore.DocumentReference>();
      usersToDelete.set(uid, userRef);
      if (email) {
        const dupUsers = await db.collection("users").where("email", "==", email).get();
        dupUsers.docs.forEach((d) => {
          const dRole = String(d.data()?.role || "client").toLowerCase();
          if (dRole === "client" || d.id === uid) {
            usersToDelete.set(d.id, d.ref);
          }
        });
      }
      await Promise.all(Array.from(usersToDelete.values()).map((r) => r.delete()));

      // Finally delete Firebase Auth user
      try {
        await authClient.deleteUser(uid);
      } catch (authDelErr: any) {
        if (authDelErr?.code !== "auth/user-not-found") {
          throw authDelErr;
        }
      }

      console.log(`[AccountDeletion] Permanently deleted member UID=${uid} email=${email || "none"} clients=${clientRefs.size}`);
      return res.json({ ok: true, deleted: true });
    } catch (error: any) {
      console.error("[API] Error deleting member account:", error);
      return res.status(500).json({ error: error?.message || "Failed to delete account." });
    }
  });

  // Shared sliding-window IP rate limiter for unauthenticated public member endpoints
  const publicEndpointRateMap = new Map<string, number[]>();
  const getClientIpKey = (req: express.Request): string =>
    String(req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for'] || req.ip || '')
      .split(',')[0]!
      .trim() || 'unknown';
  const checkPublicRateLimit = (scope: string, req: express.Request, maxHits: number, windowMs: number): boolean => {
    const key = `${scope}:${getClientIpKey(req)}`;
    const now = Date.now();
    const hits = (publicEndpointRateMap.get(key) || []).filter((ts) => now - ts < windowMs);
    if (hits.length >= maxHits) {
      publicEndpointRateMap.set(key, hits);
      return false;
    }
    hits.push(now);
    publicEndpointRateMap.set(key, hits);
    if (publicEndpointRateMap.size > 2000) {
      for (const [k, v] of publicEndpointRateMap.entries()) {
        if (!v.some((ts) => now - ts < windowMs)) publicEndpointRateMap.delete(k);
      }
    }
    return true;
  };

  const resolveAuthEmailBranding = async (req: express.Request, db: FirebaseFirestore.Firestore) => {
    const hostname = getRequestHostname(req);
    const { config } = await getTenantInfoForHost(hostname);
    const tenantId = String(config?.tenantId || '').toLowerCase();
    const isInzan = tenantId.includes('inzan') || hostname.toLowerCase().includes('inzan');
    const isStrike = tenantId.includes('strike') || hostname.toLowerCase().includes('strike');

    let brandName = isInzan ? 'INZAN Athletics' : isStrike ? 'STRIKE' : 'Mitrixo GYM';
    let replyTo: string | undefined;
    let customHttpsLogoUrl: string | null = null;
    try {
      const brandingSnap = await db.collection('settings').doc('branding').get();
      const bData = brandingSnap.data();
      const rawName = String(bData?.companyName || '').trim();
      if (rawName && rawName.toLowerCase() !== 'mitrixogymcrm' && rawName.toLowerCase() !== 'mitrixo') {
        brandName = rawName;
      }
      if (bData?.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(bData.email).trim())) {
        replyTo = String(bData.email).trim();
      }
      const rawLogoUrl = String(bData?.logoUrl || '').trim();
      if (/^https:\/\//i.test(rawLogoUrl)) {
        customHttpsLogoUrl = rawLogoUrl;
      }
    } catch {
      // Fallback to host-resolved brandName
    }

    const portalUrl =
      hostname && !hostname.includes('localhost') && !hostname.includes('onrender.com')
        ? `https://${hostname}`
        : isInzan
        ? 'https://admin.inzanathletics.com'
        : isStrike
        ? 'https://strike-egy.com'
        : 'https://admin.inzanathletics.com';

    const logoUrl = isInzan
      ? 'https://admin.inzanathletics.com/inzanlogo_white.png'
      : isStrike
      ? 'https://strike-egy.com/strikelogo_white.png'
      : customHttpsLogoUrl;

    const senderEmail = isStrike ? 'noreply@strikeboxing-eg.pro' : 'noreply@inzanathletics.com';
    return { brandName, portalUrl, replyTo, senderEmail, logoUrl };
  };

  // Allocate the next sequential collision-free numeric Member ID from tenant counters/clients
  app.post("/api/auth/allocate-member-id", requireAuth, async (req, res) => {
    if (!checkPublicRateLimit('allocate_member_id', req, 20, 15 * 60 * 1000)) {
      return res.status(429).json({ error: "Too many member ID allocation requests. Please try again shortly." });
    }
    try {
      const db = await getDbForRequest(req);
      const memberId = await allocateNextSequentialMemberId(db);
      return res.json({ ok: true, memberId });
    } catch (error: any) {
      console.error("[API] Error allocating member ID:", error);
      return res.status(500).json({ error: error?.message || "Failed to allocate sequential member ID." });
    }
  });

  // Send branded Welcome & Login Details email immediately after member sign-up ($0/mo Brevo free tier)
  app.post("/api/auth/send-welcome-email", requireAuth, async (req, res) => {
    if (!checkPublicRateLimit('welcome_email', req, 10, 15 * 60 * 1000)) {
      return res.status(429).json({ error: "Too many welcome email requests. Please try again shortly." });
    }
    try {
      const caller = (req as any).user as admin.auth.DecodedIdToken;
      const toEmail = String(caller?.email || req.body?.email || '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(toEmail) || toEmail.endsWith('.local')) {
        return res.status(400).json({ error: "A valid email address is required." });
      }

      const db = await getDbForRequest(req);
      const authClient = await getAuthForRequest(req);
      const { brandName, portalUrl, replyTo, senderEmail, logoUrl } = await resolveAuthEmailBranding(req, db);

      let memberName = String(req.body?.name || caller?.name || '').trim();
      let memberId = String(req.body?.memberId || '').trim();

      try {
        const userSnap = await db.collection("users").doc(caller.uid).get();
        if (userSnap.exists) {
          const uData = userSnap.data() || {};
          if (!memberName && uData.name) memberName = String(uData.name);
          if (!memberId && uData.clientRecordId) memberId = String(uData.clientRecordId);
        }
      } catch {
        // Use body/token fallbacks
      }

      let verifyLink: string | null = null;
      try {
        verifyLink = await authClient.generateEmailVerificationLink(toEmail, { url: portalUrl });
      } catch (verErr: any) {
        console.warn('[API] Welcome email verification link skipped:', verErr?.message || verErr);
      }

      const html = buildWelcomeEmailHtml({
        brandName,
        memberName: memberName || 'Member',
        memberId: memberId || 'Pending',
        email: toEmail,
        portalUrl,
        verifyLink,
        logoUrl,
      });

      const sendResult = await sendBrevoTransactionalEmail({
        db,
        toEmail,
        toName: memberName || undefined,
        senderName: brandName,
        senderEmail,
        replyTo,
        subject: `Welcome to ${brandName} — Your Member Login Details`,
        html,
        text: `Welcome to ${brandName}! Login Email: ${toEmail}${memberId ? ` | Member ID: ${memberId}` : ''}${verifyLink ? ` | Verify Email: ${verifyLink}` : ''} | Portal: ${portalUrl}`,
      });

      if (!sendResult.ok) {
        return res.status(502).json({ error: sendResult.error || 'Failed to send welcome email.' });
      }
      return res.json({ ok: true, messageId: sendResult.messageId });
    } catch (error: any) {
      console.error("[API] Error sending welcome email:", error);
      return res.status(500).json({ error: error?.message || "Failed to send welcome email." });
    }
  });

  // Public self-service email password reset (sends Firebase one-time reset link via Brevo)
  app.post("/api/auth/request-password-reset", async (req, res) => {
    if (!checkPublicRateLimit('email_pwd_reset', req, 8, 15 * 60 * 1000)) {
      return res.status(429).json({ error: "Too many reset requests. Please try again in 15 minutes." });
    }
    const email = String(req.body?.email || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ error: "Please enter a valid email address." });
    }

    try {
      const db = await getDbForRequest(req);
      const authClient = await getAuthForRequest(req);
      const { brandName, portalUrl, replyTo, senderEmail, logoUrl } = await resolveAuthEmailBranding(req, db);

      let userRecord: admin.auth.UserRecord;
      try {
        userRecord = await authClient.getUserByEmail(email);
      } catch (lookupErr: any) {
        if (lookupErr?.code === 'auth/user-not-found') {
          // Do not leak whether email exists
          return res.json({ ok: true, delivered: true });
        }
        throw lookupErr;
      }

      const resetLink = await authClient.generatePasswordResetLink(email, { url: portalUrl });
      let recipientName = userRecord.displayName || '';
      let memberId = '';
      try {
        const uSnap = await db.collection("users").doc(userRecord.uid).get();
        if (uSnap.exists) {
          const uData = uSnap.data() || {};
          recipientName = String(uData.name || recipientName || '');
          memberId = String(uData.clientRecordId || '');
        }
      } catch {
        // optional metadata
      }

      const html = buildPasswordResetEmailHtml({
        brandName,
        recipientName,
        memberId: memberId || undefined,
        email,
        resetLink,
        logoUrl,
      });

      const sendResult = await sendBrevoTransactionalEmail({
        db,
        toEmail: email,
        toName: recipientName || undefined,
        senderName: brandName,
        senderEmail,
        replyTo,
        subject: `Reset your ${brandName} password`,
        html,
        text: `Reset your ${brandName} password using this link: ${resetLink}`,
      });

      if (!sendResult.ok) {
        return res.status(502).json({ error: sendResult.error || 'Failed to deliver reset email.' });
      }
      return res.json({ ok: true, delivered: true, messageId: sendResult.messageId });
    } catch (error: any) {
      console.error("[API] Error sending password reset email:", error);
      return res.status(500).json({ error: error?.message || "Failed to send password reset email." });
    }
  });

  // Public rate-limited member password reset (sends instant email reset link when email is verified/provided; falls back to reception queue)
  app.post("/api/member/request-password-reset", async (req, res) => {
    if (!checkPublicRateLimit('pwd_reset', req, 10, 15 * 60 * 1000)) {
      return res.status(429).json({ error: "Too many reset requests. Please try again in 15 minutes." });
    }
    const rawMemberId = String(req.body?.memberId || '').trim();
    const rawPhone = String(req.body?.phone || '').trim();
    const rawEmail = String(req.body?.email || '').trim().toLowerCase();
    if (!rawMemberId || !rawPhone) {
      return res.status(400).json({ error: "Member ID and phone number are required." });
    }

    try {
      const db = await getDbForRequest(req);
      const clientDoc = await findClientDocByCodeOrId(db, rawMemberId);
      if (!clientDoc || !clientDoc.exists) {
        return res.status(400).json({ error: "Could not verify Member ID and phone number. Please contact reception." });
      }
      const clientData = clientDoc.data() || {};
      const inputDigits = rawPhone.replace(/\D/g, '');
      const tailInput = inputDigits.slice(-9);
      const knownPhones = [clientData.phone, clientData.normalized_phone, clientData.backupPhone]
        .filter(Boolean)
        .map((p: any) => String(p).replace(/\D/g, ''));
      const phoneMatches =
        inputDigits.length >= 8 &&
        knownPhones.some((kp) => kp.length >= 8 && (kp === inputDigits || kp.slice(-9) === tailInput));

      if (!phoneMatches) {
        return res.status(400).json({ error: "Could not verify Member ID and phone number. Please contact reception." });
      }

      const preferredCode = resolvePreferredMemberCode(clientData, rawMemberId);
      const isValidRealEmail = (val: string) =>
        /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val) && !val.endsWith('.local');
      const targetEmail =
        [rawEmail, String(clientData.authEmail || ''), String(clientData.email || '')]
          .map((v) => v.trim().toLowerCase())
          .find(isValidRealEmail) || '';

      if (targetEmail) {
        try {
          const authClient = await getAuthForRequest(req);
          const { brandName, portalUrl, replyTo, senderEmail, logoUrl } = await resolveAuthEmailBranding(req, db);
          let targetUid = String(clientData.portalUserId || '').trim();

          if (targetUid) {
            try {
              const existingAuth = await authClient.getUser(targetUid);
              if (!existingAuth.email || existingAuth.email.toLowerCase().endsWith('.local')) {
                await authClient.updateUser(targetUid, { email: targetEmail });
              }
            } catch {
              targetUid = '';
            }
          }

          if (!targetUid) {
            try {
              const byEmail = await authClient.getUserByEmail(targetEmail);
              targetUid = byEmail.uid;
            } catch {
              const created = await authClient.createUser({
                email: targetEmail,
                displayName: String(clientData.name || preferredCode || 'Member'),
                password: crypto.randomBytes(12).toString('base64url'),
              });
              targetUid = created.uid;
            }
            await db.collection("clients").doc(clientDoc.id).set(
              { portalUserId: targetUid, email: targetEmail, authEmail: targetEmail, updatedAt: new Date().toISOString() },
              { merge: true }
            );
            await db.collection("users").doc(targetUid).set(
              {
                id: targetUid,
                uid: targetUid,
                name: String(clientData.name || 'Member'),
                email: targetEmail,
                role: 'client',
                clientRecordId: preferredCode,
                clientDocId: clientDoc.id,
                active: true,
              },
              { merge: true }
            );
          }

          const resetLink = await authClient.generatePasswordResetLink(targetEmail, { url: portalUrl });
          const html = buildPasswordResetEmailHtml({
            brandName,
            recipientName: String(clientData.name || ''),
            memberId: preferredCode,
            email: targetEmail,
            resetLink,
            logoUrl,
          });
          const sendResult = await sendBrevoTransactionalEmail({
            db,
            toEmail: targetEmail,
            toName: String(clientData.name || ''),
            senderName: brandName,
            senderEmail,
            replyTo,
            subject: `Reset your ${brandName} password`,
            html,
            text: `Reset your ${brandName} password (Member ID ${preferredCode}): ${resetLink}`,
          });

          if (sendResult.ok) {
            await db.collection("passwordResetRequests").add({
              clientDocId: clientDoc.id,
              memberId: preferredCode,
              name: String(clientData.name || ''),
              phone: rawPhone,
              email: targetEmail,
              requestedAt: new Date().toISOString(),
              status: 'sent',
              type: 'member',
            }).catch((auditErr: any) => {
              console.warn('[API] Non-fatal passwordResetRequests audit log error:', auditErr?.message || auditErr);
            });
            return res.json({ ok: true, emailSent: true });
          }
        } catch (emailFlowErr: any) {
          console.warn('[API] Direct member email reset fallback to queue:', emailFlowErr?.message || emailFlowErr);
        }
      }

      const existingReqs = await db
        .collection("passwordResetRequests")
        .where("clientDocId", "==", clientDoc.id)
        .limit(5)
        .get();
      if (existingReqs.docs.some((d) => String(d.data()?.status || '').toLowerCase() === 'pending')) {
        return res.json({ ok: true, deduplicated: true });
      }

      await db.collection("passwordResetRequests").add({
        clientDocId: clientDoc.id,
        memberId: preferredCode,
        name: String(clientData.name || ''),
        phone: rawPhone,
        email: rawEmail || String(clientData.authEmail || clientData.email || '').trim(),
        requestedAt: new Date().toISOString(),
        status: 'pending',
        type: 'member',
      });

      return res.json({ ok: true, emailSent: false });
    } catch (error) {
      console.error("[API] Error creating member password reset request:", error);
      return res.status(500).json({ error: (error as Error).message || "Failed to submit password reset request." });
    }
  });

  // Public rate-limited member self check-in with daily kiosk PIN
  app.post("/api/attendance/self-checkin", async (req, res) => {
    if (!checkPublicRateLimit('self_checkin', req, 20, 5 * 60 * 1000)) {
      return res.status(429).json({ success: false, message: "Too many check-in attempts. Please ask reception." });
    }
    const rawIdentifier = String(req.body?.identifier || '').trim();
    const rawPin = String(req.body?.pin || '').trim();
    const rawBranch = String(req.body?.branch || '').trim();
    if (!rawIdentifier || !rawPin) {
      return res.status(400).json({ success: false, message: "Member ID/phone and daily PIN are required." });
    }

    try {
      const db = await getDbForRequest(req);
      const brandingSnap = await db.collection("settings").doc("branding").get();
      const expectedPin = String(brandingSnap.data()?.dailyCheckinPin || '').trim();
      if (!expectedPin || rawPin !== expectedPin) {
        return res.json({ success: false, message: "Invalid daily check-in PIN." });
      }

      let clientDoc = await findClientDocByCodeOrId(db, rawIdentifier);
      if (!clientDoc) {
        const digits = rawIdentifier.replace(/\D/g, '');
        if (digits.length >= 8) {
          const phoneVars = Array.from(new Set([
            rawIdentifier,
            digits,
            digits.startsWith('01') ? `+2${digits}` : '',
            digits.startsWith('01') ? `2${digits}` : '',
            digits.startsWith('201') ? `0${digits.slice(2)}` : '',
            digits.startsWith('201') ? `+${digits}` : '',
          ].filter(Boolean))).slice(0, 10);
          const phoneSnap = await db.collection("clients").where("phone", "in", phoneVars).limit(1).get();
          if (!phoneSnap.empty) clientDoc = phoneSnap.docs[0]!;
        }
      }

      if (!clientDoc || !clientDoc.exists) {
        return res.json({ success: false, message: "Member account not found." });
      }

      const clientData = clientDoc.data() || {};
      const effStatus = getEffectiveClientStatus(clientData);
      if (effStatus === 'Expired' || effStatus === 'Frozen' || effStatus === 'Suspended') {
        return res.json({ success: false, message: `Membership is ${effStatus.toLowerCase()}. Please see reception.` });
      }

      const lastCheckInMs = clientData.lastCheckIn ? new Date(clientData.lastCheckIn).getTime() : NaN;
      if (!Number.isNaN(lastCheckInMs) && Date.now() - lastCheckInMs < 2 * 60 * 60 * 1000) {
        return res.json({ success: false, message: "Already checked in recently." });
      }

      const nowIso = new Date().toISOString();
      const preferredCode = resolvePreferredMemberCode(clientData, String(clientData.memberId || clientDoc.id));
      await db.collection("attendance").add({
        clientId: clientDoc.id,
        clientName: String(clientData.name || 'Member'),
        memberId: preferredCode,
        timestamp: nowIso,
        date: nowIso.slice(0, 10),
        branch: rawBranch || clientData.branch || 'Main',
        source: 'self_checkin',
      });

      const clientUpdates: Record<string, any> = {
        lastCheckIn: nowIso,
        updatedAt: nowIso,
      };
      if (typeof clientData.sessionsRemaining === 'number' && clientData.sessionsRemaining > 0) {
        clientUpdates.sessionsRemaining = Math.max(0, clientData.sessionsRemaining - 1);
      }
      await clientDoc.ref.set(clientUpdates, { merge: true });

      return res.json({
        success: true,
        message: `Checked in! Welcome, ${clientData.name || 'Member'}.`,
      });
    } catch (error) {
      console.error("[API] Error during member self-checkin:", error);
      return res.status(500).json({ success: false, message: "Failed to record self check-in." });
    }
  });

  // Switch Active Profile for Multi-Child / Family Accounts
  app.post("/api/auth/switch-profile", requireAuth, async (req, res) => {
    try {
      const targetClientId = (req.body?.targetClientId || req.body?.targetMemberId || '').toString().trim();
      if (!targetClientId) {
        return res.status(400).json({ error: "Missing targetClientId or targetMemberId" });
      }

      const db = await getDbForRequest(req);
      const callerEmail = (req as any).user?.email || '';
      const callerUid = (req as any).user?.uid || '';

      // Resolve target profile doc (supports docId, memberId, barcode P20/Q/C/O, secondaryBarcodes)
      const resolvedDoc = await findClientDocByCodeOrId(db, targetClientId);

      if (!resolvedDoc || !resolvedDoc.exists) {
        return res.status(404).json({ error: "Target student profile not found" });
      }
      const targetDoc = resolvedDoc;

      const targetData = targetDoc.data()!;
      const preferredMemberCode = resolvePreferredMemberCode(targetData, targetDoc.id);

      // Verify permission: caller must either be admin or share phone/parentId
      let callerClient: any = null;
      const callerSnap = await db.collection("clients").where("authEmail", "==", callerEmail).limit(1).get();
      if (!callerSnap.empty) {
        callerClient = callerSnap.docs[0]!.data();
      }

      const isCallerAdmin = callerEmail === PLATFORM_SUPER_ADMIN_EMAIL || (req as any).user?.role === 'admin';
      const sharesParent = callerClient?.parentId && callerClient.parentId === targetData.parentId;
      const sharesPhone = callerClient?.phone && targetData.phone && (callerClient.phone === targetData.phone || callerClient.phone.includes(targetData.phone) || targetData.phone.includes(callerClient.phone));
      const isSameMember = callerClient && (callerClient.id === targetDoc.id || callerClient.memberId === targetData.memberId);

      if (!isCallerAdmin && !sharesParent && !sharesPhone && !isSameMember) {
        return res.status(403).json({ error: "Unauthorized: You do not have access to switch to this student profile." });
      }

      const effectiveStatus = getEffectiveClientStatus(targetData);

      return res.json({
        success: true,
        active_member_id: preferredMemberCode,
        activeProfile: {
          id: targetDoc.id,
          memberId: preferredMemberCode,
          name: targetData.name || 'Student',
          category: targetData.memberCategory || targetData.category || 'Adults',
          branch: targetData.branch || targetData.branchId || 'main',
          phone: targetData.phone || '',
          parentId: targetData.parentId || '',
          status: effectiveStatus,
          membershipExpiry: targetData.membershipExpiry || targetData.endDate || '',
          packages: targetData.packages || [],
          sessionsRemaining: targetData.sessionsRemaining || 0
        },
        client: {
          id: targetDoc.id,
          ...targetData,
          status: effectiveStatus
        }
      });
    } catch (err) {
      console.error("[API] Error switching profile:", err);
      return res.status(500).json({ error: (err as Error).message });
    }
  });

  // Admin endpoint: Run membership expiration worker on demand
  app.post("/api/admin/run-expiry-scan", requireAuth, async (req, res) => {
    try {
      const db = await getDbForRequest(req);
      const callerEmail = (req as any).user?.email || '';
      const callerRole = (req as any).user?.role || '';
      const ADMIN_ROLES = ["admin", "super_admin", "crm_admin", "manager"];

      if (!ADMIN_ROLES.includes(callerRole.toLowerCase()) && callerEmail !== PLATFORM_SUPER_ADMIN_EMAIL) {
        return res.status(403).json({ error: "Forbidden: Only staff and admins can run the expiry scan." });
      }

      const singleTenantResult = await runMembershipExpirationWorker(db);
      return res.json({
        success: true,
        message: "Membership expiration scan completed successfully.",
        result: singleTenantResult
      });
    } catch (err) {
      console.error("[API] Error running expiry scan:", err);
      return res.status(500).json({ error: (err as Error).message });
    }
  });

  // CRM Dynamic Pricing & Packages Query endpoint
  // Matches SQL logic:
  // SELECT * FROM packages 
  // WHERE tier = :selected_tier 
  //   AND (branch_id = :selected_branch OR branch_id IS NULL OR is_all_branches = TRUE)
  //   AND is_active = TRUE;
  const handleGetPackages = async (req: express.Request, res: express.Response) => {
    try {
      const db = await getDbForRequest(req);
      const { tier, category, branch, branch_id, is_pt } = req.query;

      const snap = await db.collection("packages").get();
      const allPkgs = snap.docs.map(d => ({ id: d.id, ...d.data() }));

      const selectedTier = (tier || category || '') as string;
      const selectedBranch = (branch || branch_id || '') as string;
      const isPtSelected = is_pt === 'true' || is_pt === '1';

      if (!selectedTier && !selectedBranch && !is_pt) {
        return res.json({ total: allPkgs.length, packages: allPkgs });
      }

      const filtered = allPkgs.filter((pkg: any) => {
        return isPackageMatchingFilter(pkg, selectedTier || 'Adults', selectedBranch, isPtSelected);
      });

      return res.json({
        total: filtered.length,
        filter: {
          tier: selectedTier,
          branch: selectedBranch,
          isPt: isPtSelected
        },
        packages: filtered
      });
    } catch (err) {
      console.error("[API] Error fetching packages:", err);
      return res.status(500).json({ error: (err as Error).message });
    }
  };

  app.get("/api/packages", handleGetPackages);
  app.get("/api/v1/packages", handleGetPackages);

  // ===============================================================
  // AGENT 3: STRICT TIER & BRANCH ACCESS CONTROL ENGINE
  // Endpoint: GET /api/v1/sessions
  // Objective: Enforce strict branch isolation for youth & zero cross-tier access
  // ===============================================================
  app.get("/api/v1/sessions", async (req, res) => {
    try {
      const db = await getDbForRequest(req);
      const { memberId, clientId, member_id, client_id, date, branch, branch_id, tier, category } = req.query;

      const targetMemberId = (memberId || clientId || member_id || client_id || '') as string;
      const explicitTier = (tier || category || '') as string;
      const explicitBranch = (branch || branch_id || '') as string;

      let memberData: any = null;
      let memberCanonicalTier: CanonicalTier | null = explicitTier ? toCanonicalTier(explicitTier) : null;
      let memberHomeBranch: CanonicalBranchId | '' = explicitBranch ? toCanonicalBranchId(explicitBranch) : '';

      // If member ID is provided, retrieve authoritative member record from Firestore
      if (targetMemberId) {
        let clientDoc = await db.collection("clients").doc(targetMemberId).get();
        if (!clientDoc.exists) {
          const snap = await db.collection("clients").where("memberId", "==", targetMemberId).limit(1).get();
          if (!snap.empty) clientDoc = snap.docs[0]!;
        }
        if (!clientDoc.exists) {
          const snap = await db.collection("clients").where("portalUserId", "==", targetMemberId).limit(1).get();
          if (!snap.empty) clientDoc = snap.docs[0]!;
        }

        if (clientDoc.exists) {
          memberData = clientDoc.data()!;
          memberCanonicalTier = toCanonicalTier(
            memberData.tier || memberData.memberCategory || memberData.category || explicitTier
          );
          memberHomeBranch = toCanonicalBranchId(
            memberData.home_branch_id || memberData.branch_id || memberData.branchId || memberData.homeBranch || memberData.branch || explicitBranch
          );
        }
      }

      const isAdult = memberCanonicalTier === 'ADULT';

      let classQuery: FirebaseFirestore.Query = db.collection("classSchedules");
      if (date && typeof date === 'string') {
        classQuery = classQuery.where("date", "==", date);
      }

      const classSnap = await classQuery.get();
      const sessions: any[] = [];

      for (const doc of classSnap.docs) {
        const data = doc.data();
        if (data.status === 'cancelled') continue;

        const sessionCanonicalBranch = toCanonicalBranchId(
          data.branch_id || data.branchId || data.branch || data.location
        );
        const sessionCanonicalTier = toCanonicalTier(
          data.tier || data.category || data.name
        );

        if (memberCanonicalTier) {
          if (!isAdult) {
            // 1. Branch Isolation for Under-18s (Kids & Juniors):
            // Members with tiers Kids, Kids Pro, Juniors, Juniors Pro MUST have an immutable home_branch_id.
            // session.branch_id == member.home_branch_id
            // Mivida youth must NEVER see Maxim; Maxim youth must NEVER see Mivida.
            if (!sessionCanonicalBranch || sessionCanonicalBranch !== memberHomeBranch) {
              continue;
            }

            // 2. Strict Tier Gating (Zero Cross-Tier Access):
            // Exact tier matching required:
            // Kids -> session.tier == 'KIDS'
            // Kids Pro -> session.tier == 'KIDS_PRO'
            // Juniors -> session.tier == 'JUNIORS'
            // Juniors Pro -> session.tier == 'JUNIORS_PRO'
            if (sessionCanonicalTier !== memberCanonicalTier) {
              continue;
            }
          } else {
            // 3. Adult Multi-Branch Access:
            // Allowed branches: strike_maxim, strike_mivida, impact.
            // allows filtering by any of these 3 branch IDs, or returns all three if no filter is passed.
            if (!ALLOWED_ADULT_BRANCHES.includes(sessionCanonicalBranch as CanonicalBranchId)) {
              continue;
            }

            // Optional explicit branch filter
            const filterBranch = toCanonicalBranchId(explicitBranch);
            if (filterBranch && sessionCanonicalBranch !== filterBranch) {
              continue;
            }

            // Zero cross-tier access: Adult only sees Adult classes
            if (sessionCanonicalTier !== 'ADULT') {
              continue;
            }
          }
        } else {
          // Public or non-member discovery:
          const filterBranch = toCanonicalBranchId(explicitBranch);
          if (filterBranch && sessionCanonicalBranch !== filterBranch) {
            continue;
          }
          if (explicitTier && sessionCanonicalTier !== toCanonicalTier(explicitTier)) {
            continue;
          }
        }

        sessions.push({
          id: doc.id,
          ...data,
          branch_id: sessionCanonicalBranch,
          tier: sessionCanonicalTier
        });
      }

      return res.json({
        total: sessions.length,
        filterApplied: {
          memberId: targetMemberId || null,
          tier: memberCanonicalTier || 'ALL',
          home_branch_id: memberHomeBranch || null,
          has_all_branch_access: isAdult,
          allowed_branches: isAdult ? ALLOWED_ADULT_BRANCHES : (memberHomeBranch ? [memberHomeBranch] : [])
        },
        sessions
      });
    } catch (err) {
      console.error("[API] Error in GET /api/v1/sessions:", err);
      return res.status(500).json({ error: (err as Error).message });
    }
  });

  // ===============================================================
  // MEMBER PORTAL & STAFF GUEST INVITATIONS + SMART LEAD CREATION
  // ===============================================================
  app.post("/api/member/guest-invite", requireAuth, async (req, res) => {
    try {
      const db = await getDbForRequest(req);
      const {
        clientId,
        guestName,
        guestPhone,
        guestNationalId,
        status: requestedStatus,
        visitDate,
        createdBy,
      } = req.body || {};

      const trimmedName = String(guestName || "").trim();
      const trimmedPhone = String(guestPhone || "").trim();
      const cleanNatId = String(guestNationalId || "")
        .replace(/[^a-zA-Z0-9]/g, "")
        .trim()
        .toUpperCase();

      if (!clientId) {
        return res.status(400).json({ error: "Missing host member clientId." });
      }
      if (!trimmedName || trimmedName.length < 2) {
        return res.status(400).json({ error: "Please enter the guest's full name." });
      }
      if (!trimmedPhone || trimmedPhone.replace(/\D/g, "").length < 8) {
        return res.status(400).json({ error: "Please enter a valid guest phone number." });
      }
      if (!cleanNatId || cleanNatId.length < 5) {
        return res.status(400).json({ error: "Please enter the guest's National ID." });
      }

      // 1. Load Host Member
      let hostDoc = await db.collection("clients").doc(String(clientId)).get();
      if (!hostDoc.exists) {
        const snap = await db.collection("clients").where("memberId", "==", String(clientId)).limit(1).get();
        if (!snap.empty) hostDoc = snap.docs[0]!;
      }
      if (!hostDoc.exists) {
        return res.status(404).json({ error: "Host member not found." });
      }
      const hostData = hostDoc.data() || {};
      const hostId = hostDoc.id;

      // 2. Check remaining invitations balance
      const curRemaining =
        typeof hostData.guestInvitesRemaining === "number"
          ? hostData.guestInvitesRemaining
          : typeof hostData.invitationsRemaining === "number"
          ? hostData.invitationsRemaining
          : Math.max(
              0,
              Number(hostData.invitationsTotal ?? hostData.guestInvitations ?? 3) -
                Number(hostData.invitationsUsed ?? 0)
            );

      if (curRemaining <= 0) {
        return res.status(400).json({
          error: "No guest invitation passes remaining in this membership package.",
        });
      }

      // 3. Check guestInvites and clients by Phone Variants AND National ID
      const phoneVariants = getEgyptPhoneVariants(trimmedPhone).slice(0, 10);

      if (phoneVariants.length > 0) {
        const invPhoneSnap = await db
          .collection("guestInvites")
          .where("guestPhone", "in", phoneVariants)
          .limit(1)
          .get();
        if (!invPhoneSnap.empty) {
          const prev = invPhoneSnap.docs[0]!.data();
          return res.status(409).json({
            error: `"${prev.guestName || "This visitor"}" (${trimmedPhone}) has already been invited before by ${prev.hostName || "a member"} (Code: ${prev.inviteCode || "N/A"}). A guest cannot be invited twice — their Lead profile is already in the system!`,
          });
        }
      }

      const invNatSnap = await db
        .collection("guestInvites")
        .where("guestNationalId", "==", cleanNatId)
        .limit(1)
        .get();
      if (!invNatSnap.empty) {
        const prev = invNatSnap.docs[0]!.data();
        return res.status(409).json({
          error: `National ID ${cleanNatId} ("${prev.guestName || "Visitor"}") has already been invited before by ${prev.hostName || "a member"} (Code: ${prev.inviteCode || "N/A"}). A guest cannot be invited twice!`,
        });
      }

      const matchedClients = new Map<string, Record<string, any>>();
      if (phoneVariants.length > 0) {
        const [byPhone, byNorm] = await Promise.all([
          db.collection("clients").where("phone", "in", phoneVariants).get(),
          db.collection("clients").where("normalized_phone", "in", phoneVariants).get(),
        ]);
        byPhone.forEach((d) => matchedClients.set(d.id, d.data()));
        byNorm.forEach((d) => matchedClients.set(d.id, d.data()));
      }
      const byNat = await db.collection("clients").where("nationalId", "==", cleanNatId).get();
      byNat.forEach((d) => matchedClients.set(d.id, d.data()));

      let existingUninvitedLeadDoc: { id: string; data: Record<string, any> } | null = null;
      for (const [docId, data] of matchedClients.entries()) {
        if (data.isDeleted) continue;
        const statusLower = String(data.status || "").trim().toLowerCase();
        if (statusLower && statusLower !== "lead") {
          return res.status(409).json({
            error: `Cannot invite "${data.name || "Member"}" (#${data.memberId || docId}) as a guest — this Phone Number or National ID already belongs to an existing gym member (${data.status})!`,
          });
        }
        if (
          data.invitedAsGuest === true ||
          Boolean(data.guestSerial) ||
          String(data.advertisingSource || "").toLowerCase().includes("guest") ||
          String(data.typeOfClient || "").toLowerCase().includes("guest")
        ) {
          return res.status(409).json({
            error: `"${data.name || "This guest"}" already has a Guest Lead profile in the system (Invited by ${data.referredByName || "a member"}, Code: ${data.guestSerial || "N/A"}). They cannot be invited twice!`,
          });
        }
        if (!existingUninvitedLeadDoc) {
          existingUninvitedLeadDoc = { id: docId, data };
        }
      }

      // 4. Generate Invite Code & Create/Update Single Deduplicated Lead Profile in clients
      const nowIso = new Date().toISOString();
      const tenantId = getTenantIdForRequest(req);
      const isInzan = String(tenantId || "").toLowerCase().includes("inzan");
      const digits = "0123456789";
      let randomDigits = "";
      for (let i = 0; i < 6; i++) {
        randomDigits += digits.charAt(Math.floor(Math.random() * digits.length));
      }
      const inviteCode = `${isInzan ? "INV" : "ST"}-${randomDigits}`;
      const status = requestedStatus === "Attended" ? "Attended" : "Pending";
      const normPhone = normalizeEgyptPhone(trimmedPhone);
      const chosenAttendanceIso = visitDate
        ? new Date(`${visitDate}T12:00:00`).toISOString()
        : nowIso;

      const leadRef = existingUninvitedLeadDoc
        ? db.collection("clients").doc(existingUninvitedLeadDoc.id)
        : db.collection("clients").doc();

      const noteText = `Guest Invitation (${inviteCode}) by Member ${hostData.name || ""} (#${hostData.memberId || hostId}) • National ID: ${cleanNatId}`;
      const leadPayload: Record<string, any> = {
        id: leadRef.id,
        leadId: existingUninvitedLeadDoc?.data?.leadId || inviteCode,
        name: trimmedName,
        phone: trimmedPhone,
        normalized_phone: normPhone,
        nationalId: cleanNatId,
        status: "Lead",
        stage: status === "Attended" ? "Trial" : "New",
        source: "Referral",
        advertisingSource: "Guest Invitation",
        typeOfClient: "Guest Invitation",
        interest: "Interested",
        category: "None",
        invitedByType: "Member",
        invitedById: hostId,
        referredBy: hostId,
        referredByMemberId: hostData.memberId || hostData.legacyMemberId || hostId,
        referredByName: hostData.name || "",
        salesRep: hostData.salesRep || hostData.assignedTo || "",
        assignedTo: hostData.assignedTo || hostData.salesRep || "",
        salesName: hostData.salesName || "",
        invitedAsGuest: true,
        invitedAt: nowIso,
        guestSerial: inviteCode,
        ...(status === "Attended" ? { trialDate: chosenAttendanceIso.slice(0, 10) } : {}),
        frontDeskNote: noteText,
        notes: noteText,
        branch: hostData.branch || hostData.homeBranch || "Garden 8",
        createdAt: existingUninvitedLeadDoc?.data?.createdAt || nowIso,
        updatedAt: nowIso,
      };
      await leadRef.set(leadPayload, { merge: true });

      // 5. Save guestInvites record
      const invitePayload: Record<string, any> = {
        hostClientId: hostId,
        hostId,
        hostMemberId: hostData.memberId || hostData.legacyMemberId || "",
        hostName: hostData.name || "",
        guestName: trimmedName,
        guestPhone: trimmedPhone,
        normalizedPhone: normPhone,
        guestNationalId: cleanNatId,
        guestClientId: leadRef.id,
        inviteCode,
        status,
        createdAt: nowIso,
        branch: hostData.branch || hostData.homeBranch || "Garden 8",
        ...(status === "Attended"
          ? {
              attendedAt: chosenAttendanceIso,
              attendanceDate: chosenAttendanceIso,
              confirmedBy: createdBy || req.user?.name || req.user?.email || "Reception",
            }
          : visitDate
          ? { attendanceDate: chosenAttendanceIso }
          : {}),
      };
      const inviteDocRef = await db.collection("guestInvites").add(invitePayload);

      // 6. Deduct 1 Guest Invite Pass from Host Member
      const newRemaining = Math.max(0, curRemaining - 1);
      await hostDoc.ref.set(
        {
          guestInvitesRemaining: newRemaining,
          invitationsRemaining: newRemaining,
          invitationsUsed: admin.firestore.FieldValue.increment(1),
          updatedAt: nowIso,
        },
        { merge: true }
      );

      await db.collection("auditLogs").add({
        action: "CREATE",
        entityType: "CLIENT",
        entityId: hostId,
        details: `Generated guest invitation (${inviteCode}) & Lead profile for "${trimmedName}" (${trimmedPhone}, National ID: ${cleanNatId}) under member ${hostData.name || hostId} [${status}]`,
        timestamp: nowIso,
        userId: req.user?.uid || hostId,
        userName: createdBy || req.user?.name || hostData.name || "Member",
      });

      return res.status(201).json({
        ok: true,
        inviteId: inviteDocRef.id,
        inviteCode,
        guestClientId: leadRef.id,
        remaining: newRemaining,
      });
    } catch (err) {
      console.error("[API] Error in POST /api/member/guest-invite:", err);
      return res.status(500).json({ error: (err as Error).message });
    }
  });

  // ===============================================================
  // AGENT 3: STRICT SERVER-SIDE BOOKING INTERCEPTOR & ACCESS GUARD
  // Endpoint: POST /api/v1/bookings
  // Objective: Intercept and reject invalid bookings before insertion
  // ===============================================================
  app.post("/api/v1/bookings", requireAuth, async (req, res) => {
    try {
      const db = await getDbForRequest(req);
      const {
        memberId, member_id, clientId, client_id,
        sessionId, session_id, classId, class_id,
        member: directMember,
        session: directSession,
        date
      } = req.body || {};

      const targetMemberId = (memberId || member_id || clientId || client_id || req.user?.uid || '') as string;
      const targetSessionId = (sessionId || session_id || classId || class_id || '') as string;

      // 1. Resolve Member Record
      let memberRecord: any = directMember ? { ...directMember } : null;
      let memberDocRef: FirebaseFirestore.DocumentReference | null = null;

      if (!memberRecord && targetMemberId) {
        let clientDoc = await db.collection("clients").doc(targetMemberId).get();
        if (!clientDoc.exists) {
          const snap = await db.collection("clients").where("memberId", "==", targetMemberId).limit(1).get();
          if (!snap.empty) clientDoc = snap.docs[0]!;
        }
        if (!clientDoc.exists) {
          const snap = await db.collection("clients").where("portalUserId", "==", targetMemberId).limit(1).get();
          if (!snap.empty) clientDoc = snap.docs[0]!;
        }

        if (clientDoc.exists) {
          memberDocRef = clientDoc.ref;
          memberRecord = { id: clientDoc.id, ...clientDoc.data() };
        }
      }

      if (!memberRecord) {
        return res.status(404).json({ error: "Member not found" });
      }

      // 2. Resolve Session Record
      let sessionRecord: any = directSession ? { ...directSession } : null;
      let sessionDocRef: FirebaseFirestore.DocumentReference | null = null;

      if (!sessionRecord && targetSessionId) {
        const classDoc = await db.collection("classSchedules").doc(targetSessionId).get();
        if (classDoc.exists) {
          sessionDocRef = classDoc.ref;
          sessionRecord = { id: classDoc.id, ...classDoc.data() };
        } else {
          // Check 'sessions' collection fallback
          const sessDoc = await db.collection("sessions").doc(targetSessionId).get();
          if (sessDoc.exists) {
            sessionDocRef = sessDoc.ref;
            sessionRecord = { id: sessDoc.id, ...sessDoc.data() };
          }
        }
      }

      if (!sessionRecord) {
        return res.status(404).json({ error: "Session not found" });
      }

      // Check Booking Cutoff Window (Lead-Time Restriction)
      const tenantDefaultCutoffMinutes = await resolveTenantDefaultCutoffMinutes(db);
      const now = new Date();
      const sessionStartTime = getSessionStartTime(sessionRecord);
      if (sessionStartTime) {
        const cutoffMinutes = getBookingCutoffMinutes(sessionRecord, tenantDefaultCutoffMinutes);
        const isStaff = isStaffRole(req.user?.role);
        if (!req.body?.isAdminRequest && !isStaff && isBookingCutoffExceeded(sessionRecord, cutoffMinutes, now)) {
          return res.status(403).json({
            error: `Booking for this session closed ${cutoffMinutes} minutes before start time. Please see the front desk for walk-in availability.`,
            code: 'BOOKING_CUTOFF_EXCEEDED'
          });
        }
      }

      // 3. Server-side Interceptor: Strict Tier & Branch Access Validation
      const validation = validateBookingRules(memberRecord, sessionRecord);
      if (!validation.allowed) {
        return res.status(validation.status).json({
          error: validation.error,
          code: "PERMISSION_DENIED",
          details: validation.details
        });
      }

      // 4. Booking Execution & State Persistence
      const canonicalMemberId = memberRecord.id || targetMemberId || 'member';
      const canonicalSessionId = sessionRecord.id || targetSessionId || `session_${Date.now()}`;
      const bookingId = `${canonicalSessionId}_${canonicalMemberId}`;

      // Update Firestore session attendees and record booking if documents exist
      if (sessionDocRef) {
        await db.runTransaction(async (transaction) => {
          const sDoc = await transaction.get(sessionDocRef!);
          if (sDoc.exists) {
            const sData = sDoc.data()!;
            const attendees: string[] = sData.attendees ? [...sData.attendees] : [];
            if (!attendees.includes(canonicalMemberId)) {
              attendees.push(canonicalMemberId);
              transaction.update(sessionDocRef!, {
                attendees,
                updatedAt: new Date().toISOString()
              });
            }
          }

          // Record in classBookings collection
          const bookingDocRef = db.collection("classBookings").doc(bookingId);
          transaction.set(bookingDocRef, {
            bookingId,
            sessionId: canonicalSessionId,
            classId: canonicalSessionId,
            memberId: canonicalMemberId,
            memberName: memberRecord.name || 'Member',
            branch_id: validation.details?.sessionBranch,
            tier: validation.details?.sessionTier,
            status: 'confirmed',
            bookedAt: new Date().toISOString(),
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
          }, { merge: true });

          // Record in auditLogs
          const auditRef = db.collection("auditLogs").doc();
          transaction.set(auditRef, {
            action: "BOOKING_CREATED",
            entityType: "CLASS_BOOKING",
            entityId: bookingId,
            details: `Booked session ${sessionRecord.name || canonicalSessionId} for ${memberRecord.name || canonicalMemberId}`,
            timestamp: new Date().toISOString(),
            userId: req.user?.uid || canonicalMemberId,
            userName: req.user?.email || memberRecord.name || "Member"
          });
        });
      } else {
        // Direct object booking (e.g. from tests or mock sessions)
        const bookingDocRef = db.collection("classBookings").doc(bookingId);
        await bookingDocRef.set({
          bookingId,
          sessionId: canonicalSessionId,
          classId: canonicalSessionId,
          memberId: canonicalMemberId,
          memberName: memberRecord.name || 'Member',
          branch_id: validation.details?.sessionBranch,
          tier: validation.details?.sessionTier,
          status: 'confirmed',
          bookedAt: new Date().toISOString(),
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        }, { merge: true });
      }

      return res.status(200).json({
        success: true,
        bookingId,
        message: "Booking confirmed successfully",
        booking: {
          memberId: canonicalMemberId,
          sessionId: canonicalSessionId,
          branch_id: validation.details?.sessionBranch,
          tier: validation.details?.sessionTier
        }
      });
    } catch (err: any) {
      console.error("[API] Error in POST /api/v1/bookings:", err);
      return res.status(500).json({ error: err.message || "Failed to process booking" });
    }
  });

  // Tenant-level endpoint to activate a pending user account
  app.post("/api/tenant/activate-user", requireAuth, async (req, res) => {
    const { pendingDocId, email, role, name } = req.body;
    const DEFAULT_PASSWORD = '12345678';

    if (!pendingDocId || !email || !role || !name) {
      return res.status(400).json({ error: "Missing required fields: pendingDocId, email, role, or name" });
    }

    try {
      const hostname = getRequestHostname(req);
      const { config } = await getTenantInfoForHost(hostname);
      const db = await getDbForRequest(req);
      const authClient = await getAuthForRequest(req);
      
      const callerUid = (req as any).user.uid;
      const callerDoc = await db.collection("users").doc(callerUid).get();
      const callerRole = callerDoc.data()?.role || "";

      const ADMIN_ROLES = ["admin", "super_admin", "crm_admin", "manager"];
      if (!ADMIN_ROLES.includes(callerRole?.toLowerCase())) {
        return res.status(403).json({ error: "Forbidden: Only admins can activate users." });
      }

      const pendingDoc = await db.collection("users").doc(pendingDocId).get();
      const existingData = pendingDoc.exists ? pendingDoc.data() || {} : {};
      const cleanEmail = String(email).trim().toLowerCase();

      // Check if user already exists in Firebase Auth (by UID first, then by email)
      let uid = "";
      try {
        const byUid = await authClient.getUser(pendingDocId);
        uid = byUid.uid;
        await authClient.updateUser(uid, {
          email: cleanEmail,
          password: DEFAULT_PASSWORD,
          displayName: name,
        });
      } catch (uidErr: any) {
        try {
          const userRecord = await authClient.getUserByEmail(cleanEmail);
          uid = userRecord.uid;
          await authClient.updateUser(uid, {
            password: DEFAULT_PASSWORD,
            displayName: name,
          });
        } catch (authErr: any) {
          if (authErr?.code === 'auth/user-not-found') {
            // Create new user in Firebase Auth preserving pendingDocId as UID so linked clients/payments remain intact
            const userRecord = await authClient.createUser({
              uid: pendingDocId,
              email: cleanEmail,
              password: DEFAULT_PASSWORD,
              displayName: name
            });
            uid = userRecord.uid;
          } else {
            throw authErr;
          }
        }
      }

      // Write/update user in Firestore preserving all existing profile/permission fields
      const newUser = {
        ...existingData,
        id: uid,
        name,
        email: cleanEmail,
        role,
        isPending: false,
        authActivated: true,
        mustChangePassword: true,
        updatedAt: new Date().toISOString(),
      };
      await db.collection("users").doc(uid).set(newUser, { merge: true });

      // Clean up pending doc in Firestore if it has a different ID
      if (pendingDocId !== uid) {
        await db.collection("users").doc(pendingDocId).delete();
      }

      console.log(`[Server] User account activated: ${pendingDocId} -> ${uid}.`);
      return res.json({ success: true, uid });
    } catch (error) {
      console.error("[Server] Tenant activate user error:", error);
      return res.status(500).json({ error: (error as Error).message });
    }
  });

  // ─── PUBLIC QR Code Check-In Endpoint ───
  app.post("/api/attendance/qr-checkin", requireAuth, async (req, res) => {
    const { qrData, branch } = req.body;
    if (!qrData) {
      return res.status(400).json({ error: "Missing qrData parameter" });
    }

    try {
      const hostname = getRequestHostname(req);
      const { config } = await getTenantInfoForHost(hostname);
      const tenantId = config?.tenantId;
      const db = await getDbForRequest(req);


      // Search by ID first
      let clientSnap = await db.collection('clients').doc(qrData).get();
      let clientDoc = null;
      if (clientSnap.exists) {
        clientDoc = clientSnap;
      } else {
        // Search by memberId
        const q1 = await db.collection('clients').where('memberId', '==', qrData).limit(1).get();
        if (!q1.empty) {
          clientDoc = q1.docs[0];
        } else {
          // Search by phone
          const q2 = await db.collection('clients').where('phone', '==', qrData).limit(1).get();
          if (!q2.empty) {
            clientDoc = q2.docs[0];
          }
        }
      }

      if (!clientDoc) {
        return res.status(404).json({ error: "Member not found. Please check the QR code or ID." });
      }

      const client = clientDoc.data();
      const clientId = clientDoc.id;

      if (!client) {
        return res.status(404).json({ error: "Member not found." });
      }

      // 1. Validation checks
      if (client.status === 'Expired') {
        return res.status(400).json({ error: `${client.name}'s membership is expired. Please visit the front desk to renew.` });
      }
      if (client.status === 'Hold') {
        return res.status(400).json({ error: `${client.name}'s membership is currently on hold.` });
      }

      // Check double check-in
      const cairoDateStr = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });
      const todayCheckinsSnap = await db.collection('attendance')
        .where('clientId', '==', clientId)
        .get();
      
      const todayCheckins = todayCheckinsSnap.docs.filter(docSnap => {
        const data = docSnap.data();
        if (!data.date) return false;
        try {
          return new Date(data.date).toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' }) === cairoDateStr;
        } catch {
          return false;
        }
      });
      const checkinCount = todayCheckins.length;

      // Count expected sessions
      const sessionsSnap = await db.collection('sessions')
        .where('clientId', '==', clientId)
        .where('date', '==', cairoDateStr)
        .get();
      const ptSessionsCount = sessionsSnap.docs.filter(docSnap => {
        const status = docSnap.data().status;
        return status === 'Scheduled' || status === 'Attended';
      }).length;

      const classesSnap = await db.collection('classes')
        .where('date', '==', cairoDateStr)
        .get();
      const groupClassesCount = classesSnap.docs.filter(docSnap => {
        const attendees = docSnap.data().attendees || [];
        return attendees.includes(clientId);
      }).length;

      const totalExpected = Math.max(1, ptSessionsCount + groupClassesCount);

      if (checkinCount >= totalExpected) {
        const msg = totalExpected === 1
          ? `Double check-in blocked. ${client.name} has already checked in today.`
          : `Double check-in blocked. ${client.name} has already checked in ${checkinCount} times today for ${totalExpected} scheduled sessions.`;
        return res.status(400).json({ error: msg });
      }

      // 2. Add Attendance document
      const attendanceData = {
        clientId,
        branch: branch || 'MAIN',
        date: new Date().toISOString(),
        recordedBy: 'qr-reader',
        packageName: client.packageType || '',
      };
      await db.collection('attendance').add(attendanceData);

      // 3. Mark matching scheduled PT sessions today to 'Attended'
      const scheduledPTs = sessionsSnap.docs.filter(docSnap => docSnap.data().status === 'Scheduled');
      for (const ptDoc of scheduledPTs) {
        await ptDoc.ref.update({ status: 'Attended' });
      }

      // 4. Decrement remaining sessions
      const packagesCopy = client.packages ? [...client.packages] : [];
      const activePkgIdx = packagesCopy.findIndex((p: any) => p.status === 'Active');
      const updateData: any = {};

      if (activePkgIdx !== -1) {
        const activePkg = packagesCopy[activePkgIdx];
        if (activePkg && typeof activePkg.sessionsRemaining === 'number' && activePkg.sessionsRemaining > 0) {
          packagesCopy[activePkgIdx] = {
            ...activePkg,
            sessionsRemaining: activePkg.sessionsRemaining - 1
          };
          updateData.packages = packagesCopy;
        }
      }

      if (typeof client.sessionsRemaining === 'number' && client.sessionsRemaining > 0) {
        updateData.sessionsRemaining = client.sessionsRemaining - 1;
      }

      if (Object.keys(updateData).length > 0) {
        await db.collection('clients').doc(clientId).update(updateData);
      }

      // Log audit trail
      await db.collection('auditLogs').add({
        action: 'CREATE',
        entityType: 'ATTENDANCE',
        entityId: clientId,
        details: `Attendance recorded via QR: ${client.name} at ${branch || 'MAIN'}`,
        timestamp: new Date().toISOString(),
        userId: 'qr-reader',
        userName: 'QR Reader API'
      });

      return res.json({ success: true, message: `Check-in recorded for ${client.name}`, clientName: client.name });
    } catch (err: any) {
      console.error("[QR Checkin] Error:", err);
      return res.status(500).json({ error: err.message || "Failed to process QR checkin" });
    }
  });

  // ─── ATOMIC ATTENDANCE CHECK-IN & AUDIT TRAIL ENDPOINT ───
  // Transactional session credit deduction + AttendanceRecord insertion + roster status update
  const handleAttendanceCheckIn = async (req: express.Request, res: express.Response) => {
    try {
      const {
        memberId,
        clientId,
        sessionId,
        classId,
        packageId,
        sessionTitle,
        branchId,
        branchName,
        sessionDate,
        sessionTime,
        status = 'ATTENDED',
        checkedInBy,
        deductCredit = true
      } = req.body;

      const targetMemberId = memberId || clientId;
      const targetSessionId = sessionId || classId;

      if (!targetMemberId) {
        return res.status(400).json({ error: "Missing memberId or clientId parameter" });
      }

      const db = await getDbForRequest(req);

      // Resolve staff user name for audit log
      let staffName = checkedInBy || 'Staff';
      if (!checkedInBy && req.user?.uid) {
        try {
          const userDoc = await db.collection('users').doc(req.user.uid).get();
          if (userDoc.exists) {
            staffName = userDoc.data()?.name || userDoc.data()?.email || 'Staff';
          }
        } catch {
          // ignore
        }
      }

      // Initial read to locate member doc reference
      let clientRef = db.collection('clients').doc(targetMemberId);
      let clientDoc = await clientRef.get();
      if (!clientDoc.exists) {
        const byMemberSnap = await db.collection('clients').where('memberId', '==', targetMemberId).limit(1).get();
        if (!byMemberSnap.empty) {
          clientDoc = byMemberSnap.docs[0]!;
          clientRef = clientDoc.ref;
        } else {
          const byPhoneSnap = await db.collection('clients').where('phone', '==', targetMemberId).limit(1).get();
          if (!byPhoneSnap.empty) {
            clientDoc = byPhoneSnap.docs[0]!;
            clientRef = clientDoc.ref;
          }
        }
      }

      if (!clientDoc.exists) {
        return res.status(404).json({ error: "Member not found" });
      }

      const canonicalClientId = clientDoc.id;

      // References for session and booking if provided
      const sessionRef = targetSessionId ? db.collection('classSchedules').doc(targetSessionId) : null;
      const bookingRef = targetSessionId ? db.collection('classBookings').doc(`${targetSessionId}_${canonicalClientId}`) : null;

      const result = await db.runTransaction(async (transaction) => {
        // === 1. ALL READS FIRST ===
        const currentClientSnap = await transaction.get(clientRef);
        if (!currentClientSnap.exists) {
          throw new Error("Client record not found during transaction");
        }
        const clientData = currentClientSnap.data() || {};

        let sessionSnap: any = null;
        if (sessionRef) {
          sessionSnap = await transaction.get(sessionRef);
        }

        let bookingSnap: any = null;
        if (bookingRef) {
          bookingSnap = await transaction.get(bookingRef);
        }

        // === 2. LOGIC & GUARDS ===
        const sessionData = sessionSnap?.exists ? sessionSnap.data() : null;

        // Check active package & credits
        const packages: any[] = Array.isArray(clientData.packages) ? [...clientData.packages] : [];
        let targetPkg: any = null;
        let targetPkgIdx = -1;

        if (packageId) {
          targetPkgIdx = packages.findIndex(p => p.id === packageId);
          if (targetPkgIdx !== -1) targetPkg = packages[targetPkgIdx];
        }

        if (!targetPkg) {
          // Find first active non-PT package with remaining credits
          targetPkgIdx = packages.findIndex(p => {
            const isPt = p.type === 'pt' || p.isPT === true ||
                         (p.name || '').toLowerCase().includes('pt') ||
                         (p.packageName || '').toLowerCase().includes('pt');
            if (isPt) return false;
            const hasCredits = (typeof p.creditsLeft === 'number' && p.creditsLeft > 0) ||
                               (typeof p.sessionsRemaining === 'number' && p.sessionsRemaining > 0) ||
                               p.sessionsTotal === 'unlimited';
            const isActive = p.status !== 'Expired' && p.status !== 'Inactive';
            return isActive && hasCredits;
          });
          if (targetPkgIdx !== -1) targetPkg = packages[targetPkgIdx];
        }

        const isUnlimited = clientData.isUnlimited === true || 
                            clientData.membershipType === 'unlimited' || 
                            targetPkg?.sessionsTotal === 'unlimited';

        const rawRemaining = typeof targetPkg?.creditsLeft === 'number'
          ? targetPkg.creditsLeft
          : typeof targetPkg?.sessionsRemaining === 'number'
            ? targetPkg.sessionsRemaining
            : typeof clientData.sessionsRemaining === 'number'
              ? clientData.sessionsRemaining
              : 0;

        let remainingCreditsAfter = rawRemaining;
        const requesterDoc = await db.collection('users').doc(req.user?.uid || '').get();
        const requesterRole = requesterDoc.data()?.role || req.user?.role;
        const requesterIsStaff = isStaffRole(requesterRole);
        const willDeduct = (deductCredit === false || deductCredit === 'false') ? (requesterIsStaff ? false : true) : true;

        if (willDeduct && !isUnlimited) {
          if (rawRemaining <= 0) {
            throw new Error("Cannot check in: Member has 0 credits remaining on their package.");
          }
          remainingCreditsAfter = Math.max(0, rawRemaining - 1);

          if (targetPkgIdx !== -1) {
            const updatedPkg = { ...packages[targetPkgIdx] };
            if (typeof updatedPkg.creditsLeft === 'number') {
              updatedPkg.creditsLeft = Math.max(0, updatedPkg.creditsLeft - 1);
            }
            if (typeof updatedPkg.sessionsRemaining === 'number') {
              updatedPkg.sessionsRemaining = Math.max(0, updatedPkg.sessionsRemaining - 1);
            }
            updatedPkg.usedSessions = (updatedPkg.usedSessions || 0) + 1;
            packages[targetPkgIdx] = updatedPkg;
          }
        }

        const newUsedSessions = (clientData.usedSessions || 0) + (willDeduct ? 1 : 0);
        const newClientRemaining = isUnlimited ? clientData.sessionsRemaining : (willDeduct ? remainingCreditsAfter : clientData.sessionsRemaining);

        const nowIso = new Date().toISOString();
        const recordId = `att_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
        const resolvedBranchName = branchName || sessionData?.branch || clientData.branch || 'Maxim Compound';
        const resolvedBranchId = branchId || sessionData?.branch_id || sessionData?.branchId || toCanonicalBranchId(resolvedBranchName) || 'strike_maxim';
        const resolvedSessionTitle = sessionTitle || sessionData?.name || sessionData?.title || sessionData?.className || 'Class Session';
        const resolvedSessionDate = sessionDate || sessionData?.date || (sessionData?.startTime ? sessionData.startTime.substring(0, 10) : nowIso.substring(0, 10));
        const resolvedSessionTime = sessionTime || sessionData?.time || (sessionData?.startTime ? `${sessionData.startTime.substring(11, 16)} - ${sessionData.endTime ? sessionData.endTime.substring(11, 16) : ''}` : 'Class');

        // Check if backdating a past session check-in
        let effectiveCheckInTime = nowIso;
        if (resolvedSessionDate && resolvedSessionDate < nowIso.substring(0, 10)) {
          const rawTime = (resolvedSessionTime || '10:00').split('-')[0].trim();
          const cleanTime = rawTime.length === 5 ? rawTime : '10:00';
          effectiveCheckInTime = `${resolvedSessionDate}T${cleanTime}:00.000Z`;
        }

        const attendanceRecord = {
          id: recordId,
          memberId: canonicalClientId,
          clientId: canonicalClientId,
          packageId: targetPkg?.id || clientData.packageId || '',
          sessionId: targetSessionId || '',
          sessionTitle: resolvedSessionTitle,
          branchId: resolvedBranchId,
          branchName: resolvedBranchName,
          sessionDate: resolvedSessionDate,
          sessionTime: resolvedSessionTime,
          checkedInAt: effectiveCheckInTime,
          checkedInBy: staffName,
          status: String(status).toUpperCase() as 'ATTENDED' | 'NO_SHOW' | 'CANCELLED',
          remainingCreditsAfter: typeof remainingCreditsAfter === 'number' ? remainingCreditsAfter : 0,
          createdAt: nowIso
        };

        // === 3. ALL WRITES LAST ===
        // Update client document if credits were deducted
        if (willDeduct) {
          transaction.update(clientRef, {
            packages,
            sessionsRemaining: newClientRemaining,
            usedSessions: newUsedSessions,
            updatedAt: nowIso
          });
        }

        // Subcollection writes: members/{memberId}/attendance_history and clients/{clientId}/attendance_history
        const memberHistoryRef = db.collection('members').doc(canonicalClientId).collection('attendance_history').doc(recordId);
        transaction.set(memberHistoryRef, attendanceRecord);

        const clientHistoryRef = db.collection('clients').doc(canonicalClientId).collection('attendance_history').doc(recordId);
        transaction.set(clientHistoryRef, attendanceRecord);

        // Top-level collection write: attendance_logs
        const logRef = db.collection('attendance_logs').doc(recordId);
        transaction.set(logRef, attendanceRecord);

        // Legacy attendance collection write for backward compatibility
        const legacyRef = db.collection('attendance').doc(recordId);
        transaction.set(legacyRef, {
          id: recordId,
          clientId: canonicalClientId,
          memberId: canonicalClientId,
          branch: resolvedBranchName,
          date: effectiveCheckInTime,
          recordedBy: staffName,
          packageName: targetPkg?.packageName || targetPkg?.name || clientData.packageType || '',
          sessionTitle: resolvedSessionTitle,
          status: attendanceRecord.status,
          remainingCreditsAfter: attendanceRecord.remainingCreditsAfter
        });

        // Set of aliases for member to ensure thorough match in arrays
        const aliasSet = new Set([canonicalClientId, targetMemberId, clientData?.memberId].filter(Boolean));

        // Update class schedule session attendees if session exists
        if (sessionRef && sessionSnap?.exists) {
          const currentCheckedIn: string[] = sessionData?.checkedIn || [];
          const currentNoShows: string[] = sessionData?.noShows || [];
          const currentAttendees: string[] = sessionData?.attendees || [];

          if (attendanceRecord.status === 'ATTENDED') {
            const nextCheckedIn = currentCheckedIn.some(id => aliasSet.has(id))
              ? currentCheckedIn
              : [...currentCheckedIn, canonicalClientId];
            const nextNoShows = currentNoShows.filter(id => !aliasSet.has(id));
            const nextAttendees = currentAttendees.some(id => aliasSet.has(id))
              ? currentAttendees
              : [...currentAttendees, canonicalClientId];
            transaction.update(sessionRef, {
              checkedIn: nextCheckedIn,
              noShows: nextNoShows,
              attendees: nextAttendees,
              updatedAt: nowIso
            });

            // If the member was previously flagged as no-show, forgive the strike and clear lockout
            const wasMarkedNoShow = currentNoShows.some(id => aliasSet.has(id)) || bookingSnap?.data()?.status === 'no-show';
            if (wasMarkedNoShow) {
              const currentStrikes = clientData.noShowStrikes || clientData.strikes || 0;
              const newStrikes = Math.max(0, currentStrikes - 1);
              const clientUpdates: Record<string, any> = {
                noShowStrikes: newStrikes,
                strikes: newStrikes,
                updatedAt: nowIso
              };
              if (newStrikes < 3 && clientData.bookingBlockedUntil) {
                clientUpdates.bookingBlockedUntil = null;
              }
              transaction.update(clientRef, clientUpdates);
            }
          } else if (attendanceRecord.status === 'NO_SHOW') {
            const nextNoShows = currentNoShows.some(id => aliasSet.has(id))
              ? currentNoShows
              : [...currentNoShows, canonicalClientId];
            const nextCheckedIn = currentCheckedIn.filter(id => !aliasSet.has(id));
            transaction.update(sessionRef, {
              noShows: nextNoShows,
              checkedIn: nextCheckedIn,
              updatedAt: nowIso
            });
          }
        }

        // Update classBookings document if present (write to both canonical and target ID keys to guarantee match)
        if (bookingRef) {
          transaction.set(bookingRef, {
            classId: targetSessionId,
            clientId: canonicalClientId,
            status: attendanceRecord.status === 'ATTENDED' ? 'attended' : attendanceRecord.status === 'NO_SHOW' ? 'no-show' : 'cancelled',
            checkedInAt: attendanceRecord.status === 'ATTENDED' ? effectiveCheckInTime : null,
            updatedAt: nowIso
          }, { merge: true });
        }
        if (targetSessionId && targetMemberId && targetMemberId !== canonicalClientId) {
          const alternateBookingRef = db.collection('classBookings').doc(`${targetSessionId}_${targetMemberId}`);
          transaction.set(alternateBookingRef, {
            classId: targetSessionId,
            clientId: canonicalClientId,
            memberId: targetMemberId,
            status: attendanceRecord.status === 'ATTENDED' ? 'attended' : attendanceRecord.status === 'NO_SHOW' ? 'no-show' : 'cancelled',
            checkedInAt: attendanceRecord.status === 'ATTENDED' ? effectiveCheckInTime : null,
            updatedAt: nowIso
          }, { merge: true });
        }

        return attendanceRecord;
      });

      console.log(`[Attendance CheckIn] Successfully processed for member ${canonicalClientId}:`, result.id);
      return res.json({ success: true, record: result });
    } catch (err: any) {
      console.error("[Attendance CheckIn] Transaction Error:", err);
      return res.status(400).json({ error: err.message || "Failed to process check-in" });
    }
  };

  app.post("/api/v1/attendance/check-in", requireAuth, handleAttendanceCheckIn);
  app.post("/api/attendance/check-in", requireAuth, handleAttendanceCheckIn);

  // ─── DEDICATED RETROACTIVE ATTENDANCE CHECK-IN & RECONCILIATION ENDPOINT ───
  const handleRetroactiveAttendanceCheckIn = async (req: express.Request, res: express.Response) => {
    try {
      const sessionId = req.params.sessionId || req.body.sessionId || req.body.classId;
      const {
        memberId,
        clientId,
        reason = 'Manual reconciliation with paper attendance sheet',
        notes,
        forceEnroll = false,
        deductCredit
      } = req.body;

      const targetMemberId = memberId || clientId;
      if (!sessionId || !targetMemberId) {
        return res.status(400).json({ error: "Missing sessionId or memberId parameter" });
      }

      const db = await getDbForRequest(req);

      // Enforce role check: Only allow staff, managers, and administrators
      const requesterDoc = await db.collection('users').doc(req.user?.uid || '').get();
      const requesterRole = requesterDoc.data()?.role || req.user?.role;
      if (!isStaffRole(requesterRole)) {
        return res.status(403).json({
          error: "Forbidden: Only staff, managers, and administrators can perform retroactive check-ins.",
          code: "INSUFFICIENT_PERMISSIONS"
        });
      }

      const staffName = requesterDoc.data()?.name || requesterDoc.data()?.email || req.user?.email || 'Staff';
      const effectiveReason = notes || reason || 'Manual reconciliation with paper attendance sheet';

      // Locate member doc reference
      let clientRef = db.collection('clients').doc(targetMemberId);
      let clientDoc = await clientRef.get();
      if (!clientDoc.exists) {
        const byMemberSnap = await db.collection('clients').where('memberId', '==', targetMemberId).limit(1).get();
        if (!byMemberSnap.empty) {
          clientDoc = byMemberSnap.docs[0]!;
          clientRef = clientDoc.ref;
        } else {
          const byPhoneSnap = await db.collection('clients').where('phone', '==', targetMemberId).limit(1).get();
          if (!byPhoneSnap.empty) {
            clientDoc = byPhoneSnap.docs[0]!;
            clientRef = clientDoc.ref;
          }
        }
      }

      if (!clientDoc.exists) {
        return res.status(404).json({ error: "Member not found" });
      }

      const canonicalClientId = clientDoc.id;
      const sessionRef = db.collection('classSchedules').doc(sessionId);
      const bookingRef = db.collection('classBookings').doc(`${sessionId}_${canonicalClientId}`);

      const result = await db.runTransaction(async (transaction) => {
        // === 1. ALL READS FIRST ===
        const currentClientSnap = await transaction.get(clientRef);
        if (!currentClientSnap.exists) {
          throw new Error("Client record not found during transaction");
        }
        const clientData = currentClientSnap.data() || {};

        const sessionSnap = await transaction.get(sessionRef);
        if (!sessionSnap.exists) {
          throw new Error(`Session ${sessionId} not found`);
        }
        const sessionData = sessionSnap.data() || {};

        const bookingSnap = await transaction.get(bookingRef);
        const bookingData = bookingSnap.exists ? bookingSnap.data() : null;

        // === 2. GUARDS & STATUS CHECK ===
        const aliasSet = new Set([canonicalClientId, targetMemberId, clientData?.memberId].filter(Boolean));
        const currentCheckedIn: string[] = sessionData.checkedIn || [];
        const currentNoShows: string[] = sessionData.noShows || [];
        const currentAttendees: string[] = sessionData.attendees || [];

        const isAlreadyCheckedIn = currentCheckedIn.some(id => aliasSet.has(id)) || bookingData?.status === 'attended';
        if (isAlreadyCheckedIn) {
          return {
            alreadyCheckedIn: true,
            message: "Member is already marked as attended in this session.",
            sessionId,
            memberId: canonicalClientId
          };
        }

        // Capacity and Enrollment Check
        const isEnrolled = currentAttendees.some(id => aliasSet.has(id));
        const sessionCapacity = Number(sessionData.capacity) || 30;
        if (!isEnrolled && currentAttendees.length >= sessionCapacity && !forceEnroll) {
          throw new Error(`Session is at full capacity (${sessionCapacity} members). Use forceEnroll=true to override.`);
        }

        // Pre-deduction check:
        // If the member was already in attendees or has a 'booked' booking, credit was pre-deducted at reservation time.
        const wasPreBooked = isEnrolled || (bookingSnap.exists && bookingData?.status === 'booked');
        const willDeduct = typeof deductCredit === 'boolean' ? deductCredit : !wasPreBooked;

        const packages: any[] = Array.isArray(clientData.packages) ? [...clientData.packages] : [];
        let targetPkg: any = null;
        let targetPkgIdx = -1;

        if (willDeduct) {
          // Find first active package with credits
          targetPkgIdx = packages.findIndex(p => {
            const isPt = p.type === 'pt' || p.isPT === true ||
                         (p.name || '').toLowerCase().includes('pt') ||
                         (p.packageName || '').toLowerCase().includes('pt');
            if (isPt) return false;
            const hasCredits = (typeof p.creditsLeft === 'number' && p.creditsLeft > 0) ||
                               (typeof p.sessionsRemaining === 'number' && p.sessionsRemaining > 0) ||
                               p.sessionsTotal === 'unlimited';
            const isActive = p.status !== 'Expired' && p.status !== 'Inactive';
            return isActive && hasCredits;
          });
          if (targetPkgIdx !== -1) targetPkg = packages[targetPkgIdx];

          const isUnlimited = clientData.isUnlimited === true || clientData.membershipType === 'unlimited' || targetPkg?.sessionsTotal === 'unlimited';
          const rawRemaining = typeof targetPkg?.creditsLeft === 'number'
            ? targetPkg.creditsLeft
            : typeof targetPkg?.sessionsRemaining === 'number'
              ? targetPkg.sessionsRemaining
              : typeof clientData.sessionsRemaining === 'number'
                ? clientData.sessionsRemaining
                : 0;

          if (!isUnlimited && rawRemaining <= 0) {
            throw new Error("Cannot check in: Member has 0 credits remaining on their active package.");
          }

          if (!isUnlimited && targetPkgIdx !== -1) {
            const updatedPkg = { ...packages[targetPkgIdx] };
            if (typeof updatedPkg.creditsLeft === 'number') {
              updatedPkg.creditsLeft = Math.max(0, updatedPkg.creditsLeft - 1);
            }
            if (typeof updatedPkg.sessionsRemaining === 'number') {
              updatedPkg.sessionsRemaining = Math.max(0, updatedPkg.sessionsRemaining - 1);
            }
            updatedPkg.usedSessions = (updatedPkg.usedSessions || 0) + 1;
            packages[targetPkgIdx] = updatedPkg;
          }
        }

        const nowIso = new Date().toISOString();
        const recordId = `att_retro_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
        const sessionDate = sessionData.date || (sessionData.startTime ? sessionData.startTime.substring(0, 10) : nowIso.substring(0, 10));
        const sessionTime = sessionData.time || (sessionData.startTime ? `${sessionData.startTime.substring(11, 16)} - ${sessionData.endTime ? sessionData.endTime.substring(11, 16) : ''}` : '10:00');
        const resolvedBranch = sessionData.branch || clientData.branch || 'Main Studio';
        const resolvedBranchId = sessionData.branch_id || sessionData.branchId || toCanonicalBranchId(resolvedBranch) || 'strike_maxim';

        // Effective backdated timestamp if session was in past
        let effectiveCheckInTime = nowIso;
        if (sessionDate < nowIso.substring(0, 10)) {
          const rawTime = (sessionTime || '10:00').split('-')[0].trim();
          const cleanTime = rawTime.length === 5 ? rawTime : '10:00';
          effectiveCheckInTime = `${sessionDate}T${cleanTime}:00.000Z`;
        }

        const previousStatus = currentNoShows.some(id => aliasSet.has(id))
          ? 'NO_SHOW'
          : isEnrolled
            ? 'BOOKED'
            : 'UNMARKED';

        // === 3. ALL WRITES LAST ===
        // Update client doc if credit was deducted
        if (willDeduct) {
          const isUnlimited = clientData.isUnlimited === true || clientData.membershipType === 'unlimited' || targetPkg?.sessionsTotal === 'unlimited';
          const newRemaining = isUnlimited ? clientData.sessionsRemaining : Math.max(0, (Number(clientData.sessionsRemaining) || 1) - 1);
          transaction.update(clientRef, {
            packages,
            sessionsRemaining: newRemaining,
            usedSessions: (clientData.usedSessions || 0) + 1,
            updatedAt: nowIso
          });
        }

        // Forgive no-show strikes if member was previously marked as no-show
        const wasMarkedNoShow = currentNoShows.some(id => aliasSet.has(id)) || bookingData?.status === 'no-show';
        if (wasMarkedNoShow) {
          const currentStrikes = clientData.noShowStrikes || clientData.strikes || 0;
          const newStrikes = Math.max(0, currentStrikes - 1);
          const clientUpdates: Record<string, any> = {
            noShowStrikes: newStrikes,
            strikes: newStrikes,
            updatedAt: nowIso
          };
          if (newStrikes < 3 && clientData.bookingBlockedUntil) {
            clientUpdates.bookingBlockedUntil = null;
          }
          transaction.update(clientRef, clientUpdates);
        }

        // Update session attendees arrays
        const nextCheckedIn = currentCheckedIn.some(id => aliasSet.has(id))
          ? currentCheckedIn
          : [...currentCheckedIn, canonicalClientId];
        const nextNoShows = currentNoShows.filter(id => !aliasSet.has(id));
        const nextAttendees = currentAttendees.some(id => aliasSet.has(id))
          ? currentAttendees
          : [...currentAttendees, canonicalClientId];

        transaction.update(sessionRef, {
          checkedIn: nextCheckedIn,
          noShows: nextNoShows,
          attendees: nextAttendees,
          updatedAt: nowIso
        });

        // Update classBookings document
        const bookingUpdate = {
          classId: sessionId,
          clientId: canonicalClientId,
          status: 'attended',
          checkInType: 'RETROACTIVE',
          checkedInAt: effectiveCheckInTime,
          checkedInBy: req.user?.uid || 'staff',
          checkedInByName: staffName,
          notes: effectiveReason,
          updatedAt: nowIso
        };
        transaction.set(bookingRef, bookingUpdate, { merge: true });

        if (targetMemberId !== canonicalClientId) {
          const altBookingRef = db.collection('classBookings').doc(`${sessionId}_${targetMemberId}`);
          transaction.set(altBookingRef, { ...bookingUpdate, memberId: targetMemberId }, { merge: true });
        }

        // Write immutable audit log entry to attendance_audit_logs
        const auditLogRef = db.collection('attendance_audit_logs').doc();
        const auditLogData = {
          id: auditLogRef.id,
          sessionId: sessionId,
          sessionDate: sessionDate,
          sessionTime: sessionTime,
          sessionTitle: sessionData.name || 'Group Class',
          branch: resolvedBranch,
          branchId: resolvedBranchId,
          memberId: canonicalClientId,
          memberName: clientData.name || '',
          memberPhone: clientData.phone || '',
          performedBy: req.user?.uid || 'staff',
          performedByName: staffName,
          performedAt: nowIso,
          action: 'RETROACTIVE_CHECK_IN',
          previousStatus: previousStatus,
          newStatus: 'ATTENDED',
          checkInType: 'RETROACTIVE',
          creditDeducted: willDeduct,
          notes: effectiveReason
        };
        transaction.set(auditLogRef, auditLogData);

        // Subcollection and legacy attendance collection writes
        const attHistoryRef = db.collection('clients').doc(canonicalClientId).collection('attendance_history').doc(recordId);
        transaction.set(attHistoryRef, auditLogData);

        const legacyAttRef = db.collection('attendance').doc(recordId);
        transaction.set(legacyAttRef, {
          id: recordId,
          clientId: canonicalClientId,
          memberId: canonicalClientId,
          branch: resolvedBranch,
          date: effectiveCheckInTime,
          recordedBy: staffName,
          packageName: targetPkg?.packageName || targetPkg?.name || clientData.packageType || '',
          sessionTitle: sessionData.name || 'Group Class',
          status: 'ATTENDED',
          checkInType: 'RETROACTIVE',
          notes: effectiveReason
        });

        return {
          id: recordId,
          auditLogId: auditLogRef.id,
          sessionId,
          memberId: canonicalClientId,
          memberName: clientData.name || '',
          status: 'ATTENDED',
          checkInType: 'RETROACTIVE',
          creditDeducted: willDeduct,
          checkedInAt: effectiveCheckInTime,
          checkedInBy: staffName
        };
      });

      return res.json({ success: true, record: result });
    } catch (err: any) {
      console.error("[Retroactive CheckIn Error]:", err);
      return res.status(400).json({ error: err.message || "Failed to process retroactive check-in" });
    }
  };

  const handleBatchAttendanceReconcile = async (req: express.Request, res: express.Response) => {
    try {
      const sessionId = req.params.sessionId || req.body.sessionId || req.body.classId;
      const { items = [], defaultReason = 'Batch reconciliation with physical paper attendance sheet' } = req.body;
      if (!sessionId || !Array.isArray(items)) {
        return res.status(400).json({ error: "Missing sessionId or items array parameter" });
      }

      const db = await getDbForRequest(req);
      const requesterDoc = await db.collection('users').doc(req.user?.uid || '').get();
      const requesterRole = requesterDoc.data()?.role || req.user?.role;
      if (!isStaffRole(requesterRole)) {
        return res.status(403).json({
          error: "Forbidden: Only staff, managers, and administrators can perform attendance reconciliation.",
          code: "INSUFFICIENT_PERMISSIONS"
        });
      }

      const results: any[] = [];
      for (const item of items) {
        const memberId = item.memberId || item.clientId;
        if (!memberId) continue;
        try {
          if (item.paperPresent === true || item.status === 'ATTENDED' || item.status === 'attended') {
            const fakeReq = {
              params: { sessionId },
              body: {
                sessionId,
                memberId,
                reason: item.reason || defaultReason,
                forceEnroll: item.forceEnroll || false,
                deductCredit: item.deductCredit
              },
              user: req.user,
              headers: req.headers
            } as any;
            let capturedResult: any = null;
            let capturedError: any = null;
            const fakeRes = {
              status: (code: number) => ({
                json: (data: any) => { capturedError = { code, ...data }; }
              }),
              json: (data: any) => { capturedResult = data; }
            } as any;
            await handleRetroactiveAttendanceCheckIn(fakeReq, fakeRes);
            results.push({ memberId, success: !capturedError, data: capturedResult || capturedError });
          } else if (item.paperPresent === false || item.status === 'NO_SHOW' || item.status === 'no-show') {
            // Mark no-show
            const sessionRef = db.collection('classSchedules').doc(sessionId);
            const sDoc = await sessionRef.get();
            if (sDoc.exists) {
              const currentNoShows = sDoc.data()?.noShows || [];
              const currentCheckedIn = sDoc.data()?.checkedIn || [];
              const nextNoShows = Array.from(new Set([...currentNoShows, memberId]));
              const nextCheckedIn = currentCheckedIn.filter((id: string) => id !== memberId);
              await sessionRef.update({
                noShows: nextNoShows,
                checkedIn: nextCheckedIn,
                updatedAt: new Date().toISOString()
              });
              await db.collection('classBookings').doc(`${sessionId}_${memberId}`).set({
                status: 'no-show',
                updatedAt: new Date().toISOString()
              }, { merge: true });
              results.push({ memberId, success: true, status: 'NO_SHOW' });
            }
          }
        } catch (itemErr: any) {
          results.push({ memberId, success: false, error: itemErr.message });
        }
      }

      return res.json({ success: true, processedCount: results.length, results });
    } catch (err: any) {
      console.error("[Batch Reconcile Error]:", err);
      return res.status(500).json({ error: err.message || "Failed to process batch reconciliation" });
    }
  };

  app.post("/api/v1/sessions/:sessionId/attendance/retroactive-checkin", requireAuth, handleRetroactiveAttendanceCheckIn);
  app.post("/api/v1/attendance/retroactive-checkin", requireAuth, handleRetroactiveAttendanceCheckIn);
  app.post("/api/sessions/:sessionId/attendance/retroactive-checkin", requireAuth, handleRetroactiveAttendanceCheckIn);
  app.post("/api/v1/sessions/:sessionId/attendance/batch-reconcile", requireAuth, handleBatchAttendanceReconcile);
  app.post("/api/sessions/:sessionId/attendance/batch-reconcile", requireAuth, handleBatchAttendanceReconcile);

  const getAuthorizedInzanCallCenterDb = async (req: express.Request, res: express.Response) => {
    const tenantId = await getTenantIdForRequest(req);
    if (tenantId !== 'inzanathletics') {
      res.status(404).json({ error: 'Call Center workflow is only available for Inzan Athletics.' });
      return null;
    }

    const db = await getDbForRequest(req);
    const userId = req.user?.uid;
    const userDoc = userId ? await db.collection('users').doc(userId).get() : null;
    const user = userDoc?.data() || {};
    const role = String(user.role || '').toLowerCase();
    if (!userDoc?.exists || !['manager', 'admin', 'rep', 'super_admin', 'crm_admin'].includes(role)) {
      res.status(403).json({ error: 'You do not have permission to access the Inzan Call Center.' });
      return null;
    }

    if (role !== 'super_admin' && role !== 'crm_admin') {
      let callCenterAllowed = user.customPermissions?.['operations.call_center'] !== false;
      if (callCenterAllowed && user.permissionTemplateId) {
        const templateDoc = await db.collection('permission_templates').doc(String(user.permissionTemplateId)).get();
        const templatePermission = templateDoc.data()?.permissions?.['operations.call_center'];
        if (templatePermission === false) callCenterAllowed = false;
      }
      if (!callCenterAllowed) {
        res.status(403).json({ error: 'Call Center permission is disabled for this account.' });
        return null;
      }
    }

    return { db, userId: userId as string, user };
  };

  // Syncs {role, tenantId} custom claims (done inside requireAuth) so Storage rules can verify staff + tenant.
app.post('/api/auth/sync-claims', requireAuth, (req, res) => {
  res.json({ ok: true, refreshed: Boolean((req as any).claimsUpdated) });
});

  // Mobile Persistent Session Endpoints: issues a long-lived tenant-scoped device session token
  // and exchanges it for a fresh Firebase Custom Token if WebView IndexedDB/cookies are evicted.
  app.post('/api/auth/mobile-token', requireAuth, async (req, res) => {
    try {
      const db = await getDbForRequest(req);
      const tenantId = await getTenantIdForRequest(req);
      const uid = String((req as any).user?.uid || '');
      if (!uid) {
        return res.status(401).json({ error: 'Unauthorized' });
      }
      const crypto = await import('crypto');
      const rawToken = crypto.randomBytes(32).toString('hex');
      const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
      const now = new Date();
      const expiresAt = new Date(now.getTime() + 180 * 24 * 60 * 60 * 1000).toISOString(); // 180 days

      await db.collection('mobile_auth_sessions').doc(tokenHash).set({
        uid,
        tenantId,
        email: (req as any).user?.email || '',
        createdAt: now.toISOString(),
        lastUsedAt: now.toISOString(),
        expiresAt,
      });

      return res.json({ ok: true, mobileToken: rawToken, expiresAt });
    } catch (error: any) {
      console.error('[API] Failed to issue mobile session token:', error);
      return res.status(500).json({ error: 'Failed to create mobile session token.' });
    }
  });

  app.post('/api/auth/mobile-restore', async (req, res) => {
    let resolvedTenantForCatch = isStandaloneMode() ? 'strike' : 'inzanathletics';
    try {
      const { mobileToken } = req.body || {};
      if (!mobileToken || typeof mobileToken !== 'string' || mobileToken.length < 32) {
        return res.status(400).json({ error: 'Invalid mobile session token.' });
      }

      const db = await getDbForRequest(req);
      const authClient = await getAuthForRequest(req);
      const tenantId = await getTenantIdForRequest(req);
      resolvedTenantForCatch = tenantId || resolvedTenantForCatch;
      const crypto = await import('crypto');
      const tokenHash = crypto.createHash('sha256').update(mobileToken.trim()).digest('hex');

      const sessionDoc = await db.collection('mobile_auth_sessions').doc(tokenHash).get();
      recordFirestoreReads(resolvedTenantForCatch, 1);
      if (!sessionDoc.exists) {
        return res.status(401).json({ error: 'Mobile session expired or not found.' });
      }

      const sessionData = sessionDoc.data() || {};
      if (sessionData.tenantId && sessionData.tenantId !== tenantId) {
        return res.status(403).json({ error: 'Cross-tenant session restore denied.' });
      }

      if (sessionData.expiresAt && Date.parse(sessionData.expiresAt) < Date.now()) {
        await sessionDoc.ref.delete().catch(() => {});
        return res.status(401).json({ error: 'Mobile session token has expired.' });
      }

      const uid = String(sessionData.uid || '');
      if (!uid) {
        return res.status(401).json({ error: 'Invalid session user.' });
      }

      const userDoc = await db.collection('users').doc(uid).get();
      recordFirestoreReads(resolvedTenantForCatch, 1);
      if (userDoc.exists && userDoc.data()?.status === 'nonworking') {
        await sessionDoc.ref.delete().catch(() => {});
        return res.status(403).json({ error: 'Account has been deactivated.' });
      }

      const role = String(userDoc.data()?.role || 'client');
      const customToken = await authClient.createCustomToken(uid, {
        role,
        tenantId,
      });

      await sessionDoc.ref.set(
        { lastUsedAt: new Date().toISOString() },
        { merge: true }
      ).catch(() => {});

      return res.json({
        ok: true,
        customToken,
        uid,
        email: sessionData.email || userDoc.data()?.email || '',
      });
    } catch (error: any) {
      console.error('[API] Failed to restore mobile session:', error);
      if (isFirestoreQuotaOrUnavailableError(error)) {
        markQuotaExhausted(resolvedTenantForCatch, error?.message);
        return res.status(503).json({
          error: 'Database temporarily busy. Please sign in normally.',
          code: 'FIRESTORE_QUOTA_EXCEEDED',
        });
      }
      return res.status(500).json({ error: 'Failed to restore mobile session.' });
    }
  });

app.get('/api/call-center/logs', requireAuth, async (req, res) => {
    try {
      const access = await getAuthorizedInzanCallCenterDb(req, res);
      if (!access) return;

      const logsQuery = String(access.user.role || '').toLowerCase() === 'rep'
        ? access.db.collection('callCenterLog').where('createdBy', '==', access.userId).limit(1000)
        : access.db.collection('callCenterLog').orderBy('createdAt', 'desc').limit(1000);
      const snapshot = await logsQuery.get();
      return res.json({ logs: snapshot.docs.map((doc) => ({ ...doc.data(), id: doc.id })) });
    } catch (error: any) {
      console.error('[API] Failed to load Inzan call center logs:', error);
      return res.status(500).json({ error: 'Failed to load call history.' });
    }
  });

  app.post('/api/call-center/logs', requireAuth, async (req, res) => {
    try {
      const access = await getAuthorizedInzanCallCenterDb(req, res);
      if (!access) return;

      const { clientDocId, callType, comment, reminderDate } = req.body || {};
      const allowedCallTypes = new Set(['Answer', 'Not Interested', 'No Answer', 'Interested', 'Social Media', 'Follow Up', 'Call Later']);
      if (typeof clientDocId !== 'string' || !clientDocId.trim() || !allowedCallTypes.has(callType) || typeof comment !== 'string' || !comment.trim()) {
        return res.status(400).json({ error: 'A contact, valid call outcome, and call note are required.' });
      }

      const normalizedReminderDate = typeof reminderDate === 'string' ? reminderDate.trim() : '';
      if (callType === 'Call Later') {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(normalizedReminderDate)) {
          return res.status(400).json({ error: 'Choose a valid reminder date for Call Later.' });
        }
        const parsedReminderDate = Date.parse(`${normalizedReminderDate}T12:00:00.000Z`);
        if (!Number.isFinite(parsedReminderDate) || normalizedReminderDate < new Date().toISOString().slice(0, 10)) {
          return res.status(400).json({ error: 'The reminder date cannot be in the past.' });
        }
      }

      const { db, userId, user } = access;
      const clientRef = db.collection('clients').doc(clientDocId.trim());
      const cooldownRef = db.collection('callCenterCooldowns').doc(clientDocId.trim());
      const callLogRef = db.collection('callCenterLog').doc();
      const reminderTaskRef = callType === 'Call Later' ? db.collection('tasks').doc() : null;
      const now = new Date();
      const nowIso = now.toISOString();
      const nowMs = now.getTime();
      const cooldownLengthMs = 15 * 24 * 60 * 60 * 1000;

      const savedLog = await db.runTransaction(async (transaction) => {
        const clientSnapshot = await transaction.get(clientRef);
        if (!clientSnapshot.exists) {
          const error: any = new Error('Contact not found. Refresh the Call Center list and try again.');
          error.statusCode = 404;
          throw error;
        }

        const client = clientSnapshot.data() || {};
        if (String(user.role || '').toLowerCase() === 'rep') {
          const userName = String(user.name || '').trim().toLowerCase();
          const assignments = [client.assignedTo, client.salesRep, client.salesName]
            .filter((value) => typeof value === 'string' && value.trim())
            .map((value) => String(value).trim().toLowerCase());
          if (!assignments.includes(userId.toLowerCase()) && (!userName || !assignments.includes(userName))) {
            const error: any = new Error('This contact is not assigned to your sales account. Ask a manager to assign it before logging the call.');
            error.statusCode = 403;
            throw error;
          }
        }
        const memberId = String(client.memberId || clientDocId).trim();
        const cooldownSnapshot = await transaction.get(cooldownRef);
        const memberCallLogsSnapshot = await transaction.get(db.collection('callCenterLog').where('memberId', '==', memberId));
        const previousFollowUps = memberCallLogsSnapshot.docs.filter((callLog) => {
          const data = callLog.data();
          return data.callType === 'Call Later' && data.reminderDate && data.reminderStatus !== 'completed';
        });
        const previousTaskSnapshots = await Promise.all(previousFollowUps
          .map((callLog) => callLog.data().reminderTaskId)
          .filter((taskId): taskId is string => typeof taskId === 'string' && taskId.length > 0)
          .map((taskId) => transaction.get(db.collection('tasks').doc(taskId))));
        let latestCooldownUntil = Date.parse(String(cooldownSnapshot.data()?.cooldownUntil || '')) || 0;
        for (const callLog of memberCallLogsSnapshot.docs) {
          const data = callLog.data();
          if (data.callType !== 'Not Interested') continue;
          const createdAt = Date.parse(String(data.createdAt || ''));
          if (Number.isFinite(createdAt)) latestCooldownUntil = Math.max(latestCooldownUntil, createdAt + cooldownLengthMs);
        }

        if (latestCooldownUntil > nowMs) {
          const error: any = new Error(`This contact is in a 15-day cooldown until ${new Date(latestCooldownUntil).toLocaleDateString('en-GB')}.`);
          error.statusCode = 409;
          throw error;
        }

        const cooldownUntil = callType === 'Not Interested'
          ? new Date(nowMs + cooldownLengthMs).toISOString()
          : (cooldownSnapshot.data()?.cooldownUntil || undefined);
        const logData = {
          id: callLogRef.id,
          clientDocId: clientDocId.trim(),
          memberId,
          memberName: String(client.name || ''),
          memberPhone: String(client.phone || ''),
          memberStatus: String(client.status || ''),
          packageData: String(client.packageType || ''),
          callType,
          comment: comment.trim(),
          source: String(client.source || ''),
          createdBy: userId,
          createdByName: String(user.name || user.email || ''),
          createdAt: nowIso,
          branch: String(client.branch || ''),
          ...(cooldownUntil ? { cooldownUntil } : {}),
          ...(callType === 'Call Later' ? { reminderDate: normalizedReminderDate, reminderStatus: 'pending' as const } : {}),
          ...(reminderTaskRef ? { reminderTaskId: reminderTaskRef.id } : {}),
        };

        for (const previousLog of previousFollowUps) {
          transaction.update(previousLog.ref, { reminderStatus: 'completed', reminderCompletedAt: nowIso });
        }
        for (const taskSnapshot of previousTaskSnapshots) {
          if (taskSnapshot.exists) transaction.update(taskSnapshot.ref, { status: 'Completed' });
        }

        transaction.set(callLogRef, logData);
        transaction.set(cooldownRef, {
          clientDocId: clientDocId.trim(),
          memberId,
          lastCallAt: nowIso,
          ...(cooldownUntil ? { cooldownUntil } : {}),
        }, { merge: true });

        if (reminderTaskRef) {
          transaction.set(reminderTaskRef, {
            title: `Call reminder: ${String(client.name || memberId)}`,
            description: `Call Later follow-up. ${comment.trim()}`,
            dueDate: normalizedReminderDate,
            status: 'Pending',
            priority: 'Medium',
            clientId: clientDocId.trim(),
            assignedTo: userId,
            createdBy: userId,
            createdAt: nowIso,
          });
        }

        return logData;
      });

      return res.status(201).json({ log: savedLog });
    } catch (error: any) {
      if (error?.statusCode === 403 || error?.statusCode === 404 || error?.statusCode === 409) {
        return res.status(error.statusCode).json({ error: error.message });
      }
      console.error('[API] Failed to save Inzan call center log:', error);
      return res.status(500).json({ error: 'Failed to save call log. Please try again.' });
    }
  });

  // Server-authoritative endpoint for class booking
  // Handles capacity checks, waitlist promotion, package session deduction, points award, and prevents double-booking
  app.post("/api/classes/book", requireAuth, async (req, res) => {
    try {
      const { classId, action, clientId, bookingPolicyAccepted, bookingPolicyVersion, isAdminRequest, role: bodyRole } = req.body;
      if (!classId || !action || !clientId) {
        return res.status(400).json({ error: "Missing required fields" });
      }

      const db = await getDbForRequest(req);
      const requesterDoc = await db.collection('users').doc(req.user?.uid || '').get();
      const requesterRole = requesterDoc.data()?.role || req.user?.role || bodyRole;
      const requesterIsStaff = isStaffRole(requesterRole) || (isAdminRequest === true && isStaffRole(bodyRole));
      const classRef = db.collection("classSchedules").doc(classId);

      // Resolve client document
      let clientRef = db.collection("clients").doc(clientId);
      let clientDoc = await clientRef.get();
      if (!clientDoc.exists) {
        const clientByMemberSnap = await db.collection("clients").where("memberId", "==", clientId).limit(1).get();
        if (!clientByMemberSnap.empty) {
          clientDoc = clientByMemberSnap.docs[0]!;
          clientRef = clientDoc.ref;
        } else {
          const clientByUidSnap = await db.collection("clients").where("portalUserId", "==", clientId).limit(1).get();
          if (!clientByUidSnap.empty) {
            clientDoc = clientByUidSnap.docs[0]!;
            clientRef = clientDoc.ref;
          }
        }
      }

      const canonicalClientId = clientDoc.exists ? clientDoc.id : clientId;
      const clientData = clientDoc.exists ? clientDoc.data() : null;
      const memberIdStr = clientData?.memberId || canonicalClientId;

      const tenantDefaultCutoffMinutes = await resolveTenantDefaultCutoffMinutes(db);
      let promotedPushPayload: { token: string; className: string; classId: string } | null = null;

      await db.runTransaction(async (transaction) => {
        // === 1. ALL READS FIRST ===
        const classDoc = await transaction.get(classRef);
        if (!classDoc.exists) {
          throw new Error("Class not found");
        }

        const currentClientDoc = clientDoc.exists ? await transaction.get(clientRef) : null;
        const currentClientData = currentClientDoc?.exists ? currentClientDoc.data() : null;

        // Points wallet read upfront
        const walletRef = db.collection("pointsWallets").doc(canonicalClientId);
        const walletDoc = await transaction.get(walletRef);

        // Entitlements read upfront (used for both join deductions and leave refunds)
        const entQuery = db.collection("entitlements")
          .where("memberId", "==", canonicalClientId)
          .where("status", "==", "active");
        const entSnap = await transaction.get(entQuery);

        // Pre-read first waitlisted member & their entitlements BEFORE any writes
        let promotedIdCandidate: string | null = null;
        let promotedClientSnap: FirebaseFirestore.DocumentSnapshot | null = null;
        let promotedEntSnap: FirebaseFirestore.QuerySnapshot | null = null;
        if (action === 'leave') {
          const candWaitlist: any[] = Array.isArray(classDoc.data()?.waitlist) ? classDoc.data()!.waitlist : [];
          if (candWaitlist.length > 0 && candWaitlist[0]) {
            promotedIdCandidate = String(candWaitlist[0]);
            promotedClientSnap = await transaction.get(db.collection('clients').doc(promotedIdCandidate));
            promotedEntSnap = await transaction.get(
              db.collection('entitlements')
                .where('memberId', '==', promotedIdCandidate)
                .where('status', '==', 'active')
            );
          }
        }

        // === 2. LOGIC & GUARDS (NO READS, NO WRITES) ===
        const classData = classDoc.data();
        let attendees: string[] = classData?.attendees ? [...classData.attendees] : [];
        let waitlist: string[] = classData?.waitlist ? [...classData.waitlist] : [];
        const capacity = classData?.capacity || 0;

        const isAlreadyAttendee = attendees.some(id => id === canonicalClientId || id === clientId || (clientData?.memberId && id === clientData.memberId));
        const isAlreadyWaitlisted = waitlist.some(id => id === canonicalClientId || id === clientId || (clientData?.memberId && id === clientData.memberId));

        const clientEffective = currentClientData || clientData;

        // 1. Fallback guardrail: check client membership status
        const effectiveStatus = getEffectiveClientStatus(clientEffective);
        if (effectiveStatus === 'Expired') {
          throw new Error("Your membership has expired. Please renew your package to book classes.");
        }
        if (effectiveStatus === 'Frozen' || effectiveStatus === 'Suspended') {
          throw new Error(`Your membership is currently ${effectiveStatus.toLowerCase()}. Please contact the front desk.`);
        }

        // 1b. No-Show penalty lockout policy
        if (clientEffective?.bookingBlockedUntil) {
          const blockedUntilDate = new Date(clientEffective.bookingBlockedUntil);
          if (!isNaN(blockedUntilDate.getTime()) && blockedUntilDate.getTime() > Date.now()) {
            const formattedDate = blockedUntilDate.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
            throw new Error(`Class booking is temporarily suspended until ${formattedDate} due to exceeding no-show strike policy. Please contact front desk.`);
          }
        }

        // 2 & 3. Strict Tier & Branch Access Control Engine
        const validation = validateBookingRules(clientEffective, classData);
        if (!validation.allowed) {
          throw new Error(validation.error);
        }

        // === 3. ALL WRITES LAST (NO READS ALLOWED) ===
        if (action === 'join') {
          // Check Booking Cutoff Window (Lead-Time Restriction)
          const now = new Date();
          const sessionStartTime = getSessionStartTime(classData);
          if (sessionStartTime) {
            const cutoffMinutes = getBookingCutoffMinutes(classData, tenantDefaultCutoffMinutes);

            // Strict client app rejection
            if (!isAdminRequest && !requesterIsStaff && isBookingCutoffExceeded(classData, cutoffMinutes, now)) {
              throw new AppError(
                `Booking for this session closed ${cutoffMinutes} minutes before start time. Please see the front desk for walk-in availability.`,
                403,
                'BOOKING_CUTOFF_EXCEEDED'
              );
            }
          }

          if (!requesterIsStaff && (bookingPolicyAccepted !== true || bookingPolicyVersion !== CLASS_BOOKING_POLICY_VERSION)) {
            throw new Error('You must accept the class booking terms before booking.');
          }

          if (isAlreadyAttendee || isAlreadyWaitlisted) {
            throw new Error("Already booked or waitlisted");
          }

          if (attendees.length < capacity) {
            // Find a valid class entitlement and deduct from it
            let validEnt: any = null;
            let validEntRef: any = null;
            
            const now = new Date().getTime();
            for (const d of entSnap.docs) {
              const entData = d.data();
              if (entData.type !== 'class' && entData.type !== 'all') continue;
              if (entData.validUntil && toEndOfDayMs(entData.validUntil) < now) continue;
              if (entData.sessionsTotal !== 'unlimited' && entData.sessionsUsed >= entData.sessionsTotal) continue;
              
              validEnt = entData;
              validEntRef = d.ref;
              break;
            }

            if (validEnt) {
              // Deduct from entitlement document
              if (validEnt.sessionsTotal !== 'unlimited') {
                transaction.update(validEntRef, {
                  sessionsUsed: validEnt.sessionsUsed + 1
                });
              }

              // Record adjustment
              const adjRef = db.collection(`entitlements/${validEntRef.id}/adjustments`).doc();
              transaction.set(adjRef, {
                entitlementId: validEntRef.id,
                type: 'deduct',
                amount: 1,
                reason: `Booked Class: ${classData?.name || 'Unknown'}`,
                performedBy: clientId,
                createdAt: new Date().toISOString()
              });
            } else {
              // Fallback for Strike tenant or direct client packages
              const packages: any[] = Array.isArray(clientEffective?.packages) ? [...clientEffective.packages] : [];
              let packageDeducted = false;

              for (let i = 0; i < packages.length; i++) {
                const pkg = packages[i];
                const pkgStatus = (pkg.status || '').toLowerCase();
                if (pkgStatus === 'expired' || pkgStatus === 'inactive' || pkgStatus === 'cancelled') continue;
                if (pkg.endDate && toEndOfDayMs(pkg.endDate) < now) continue;

                // Private Training (PT) packages are for 1-on-1 sessions only, not group classes!
                const isPtPkg = pkg.type === 'pt' || pkg.isPT === true || 
                  (pkg.name || '').toLowerCase().includes('pt') || 
                  (pkg.packageName || '').toLowerCase().includes('pt') || 
                  (pkg.name || '').toLowerCase().includes('private') || 
                  (pkg.packageName || '').toLowerCase().includes('private');
                if (isPtPkg) continue;

                if (pkg.sessionsTotal !== 'unlimited' && pkg.sessionsRemaining !== undefined && pkg.sessionsRemaining <= 0) continue;

                if (pkg.sessionsRemaining !== undefined && pkg.sessionsTotal !== 'unlimited') {
                  pkg.sessionsRemaining = Math.max(0, pkg.sessionsRemaining - 1);
                  pkg.usedSessions = (pkg.usedSessions || 0) + 1;
                }
                packageDeducted = true;
                break;
              }

              const rawRemaining = clientEffective?.sessionsRemaining;
              const hasPtOnly = packages.length > 0 && packages.every(p => 
                p.type === 'pt' || p.isPT === true || 
                (p.name || '').toLowerCase().includes('pt') || 
                (p.packageName || '').toLowerCase().includes('pt') ||
                (p.name || '').toLowerCase().includes('private') || 
                (p.packageName || '').toLowerCase().includes('private')
              );
              const hasRemaining = !hasPtOnly && typeof rawRemaining === 'number' && rawRemaining > 0;
              const isUnlimited =
                clientEffective?.membershipType === 'unlimited' ||
                clientEffective?.isUnlimited === true ||
                rawRemaining === 'unlimited' ||
                (!hasPtOnly && (clientEffective?.status === 'Active' || clientEffective?.status === 'Nearly Expired') && rawRemaining === undefined);

              if (!packageDeducted && !hasRemaining && !isUnlimited) {
                if (hasPtOnly) {
                  throw new Error("You have an active Private Training (PT) package. PT sessions cannot be used for group classes.");
                }
                throw new Error("No active package or remaining sessions found for this member.");
              }

              if (currentClientDoc?.exists) {
                let newRemaining: any;
                if (typeof rawRemaining === 'number') {
                  newRemaining = Math.max(0, rawRemaining - 1);
                } else if (packageDeducted) {
                  const activePkg = packages.find(p => p.sessionsRemaining !== undefined);
                  newRemaining = activePkg ? activePkg.sessionsRemaining : 0;
                } else {
                  newRemaining = rawRemaining;
                }

                const currentUsed = typeof currentClientData?.usedSessions === 'number' ? currentClientData.usedSessions : 0;
                const newUsed = currentUsed + 1;
                const currentPoints = typeof currentClientData?.points === 'number' ? currentClientData.points : 0;
                const newPoints = currentPoints + 10;

                console.log(`[Classes Book] Deducted 1 session for client ${canonicalClientId}. Previous: ${rawRemaining}, New: ${newRemaining}, Used: ${newUsed}`);

                transaction.update(clientRef, {
                  packages,
                  sessionsRemaining: newRemaining,
                  usedSessions: newUsed,
                  points: newPoints,
                  updatedAt: new Date().toISOString()
                });

                // Update points wallet using already-read walletDoc
                if (walletDoc.exists) {
                  const wData = walletDoc.data()!;
                  const newBalance = (wData.balance || 0) + 10;
                  transaction.update(walletRef, {
                    balance: newBalance,
                    totalEarned: (wData.totalEarned || 0) + 10,
                    lastUpdated: new Date().toISOString()
                  });
                } else {
                  transaction.set(walletRef, {
                    memberId: memberIdStr,
                    balance: 10,
                    totalEarned: 10,
                    totalSpent: 0,
                    lastUpdated: new Date().toISOString()
                  });
                }

                // Log points transaction
                const pointsTxnRef = db.collection("pointsTransactions").doc();
                transaction.set(pointsTxnRef, {
                  memberId: memberIdStr,
                  type: 'credit',
                  amount: 10,
                  reason: 'gift',
                  description: `Class Booking: ${classData?.name || 'Workout Class'}`,
                  balanceBefore: currentPoints,
                  balanceAfter: newPoints,
                  createdBy: 'system',
                  createdAt: new Date().toISOString()
                });
              }
            }

            attendees.push(canonicalClientId);

            // Dual-write into classBookings for analytics, CRM roster, and background triggers
            const bookingDocRef = db.collection("classBookings").doc(`${classId}_${canonicalClientId}`);
            transaction.set(bookingDocRef, {
              classId,
              scheduleId: classId,
              className: classData?.name || 'Workout Class',
              classDate: classData?.date || (classData?.startTime ? classData.startTime.substring(0, 10) : ''),
              classTime: classData?.time || '',
              classStartTime: classData?.startTime || '',
              classEndTime: classData?.endTime || '',
              branch: classData?.branch || '',
              coachName: classData?.coachName || classData?.instructorName || '',
              clientId: canonicalClientId,
              memberId: memberIdStr,
              memberName: clientData?.name || 'Member',
              memberPhone: clientData?.phone || '',
              status: 'booked',
              policyAcceptedAt: requesterIsStaff ? null : new Date().toISOString(),
              policyVersion: requesterIsStaff ? null : CLASS_BOOKING_POLICY_VERSION,
              bookedAt: new Date().toISOString(),
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString()
            });

            const notificationRef = db.collection("systemNotifications").doc();
            transaction.set(notificationRef, buildSystemNotification({
              type: 'class_booking_created',
              title: 'New class booking',
              body: `${clientData?.name || 'Member'} booked ${classData?.name || 'Workout Class'}${classData?.time ? ` at ${classData.time}` : ''}.`,
              severity: 'success',
              data: {
                classId,
                bookingId: bookingDocRef.id,
                clientId: canonicalClientId,
                memberId: memberIdStr,
                className: classData?.name || 'Workout Class',
                memberName: clientData?.name || 'Member',
                branch: classData?.branch || '',
                status: 'booked'
              }
            }));
          } else {
            // Class full, add to waitlist
            waitlist.push(canonicalClientId);

            // Dual-write waitlist record into classBookings
            const bookingDocRef = db.collection("classBookings").doc(`${classId}_${canonicalClientId}`);
            transaction.set(bookingDocRef, {
              classId,
              scheduleId: classId,
              className: classData?.name || 'Workout Class',
              classDate: classData?.date || (classData?.startTime ? classData.startTime.substring(0, 10) : ''),
              classTime: classData?.time || '',
              classStartTime: classData?.startTime || '',
              classEndTime: classData?.endTime || '',
              branch: classData?.branch || '',
              coachName: classData?.coachName || classData?.instructorName || '',
              clientId: canonicalClientId,
              memberId: memberIdStr,
              memberName: clientData?.name || 'Member',
              memberPhone: clientData?.phone || '',
              status: 'waitlist',
              policyAcceptedAt: requesterIsStaff ? null : new Date().toISOString(),
              policyVersion: requesterIsStaff ? null : CLASS_BOOKING_POLICY_VERSION,
              bookedAt: new Date().toISOString(),
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString()
            });

            const notificationRef = db.collection("systemNotifications").doc();
            transaction.set(notificationRef, buildSystemNotification({
              type: 'class_waitlist_joined',
              title: 'Member joined waitlist',
              body: `${clientData?.name || 'Member'} joined the waitlist for ${classData?.name || 'Workout Class'}.`,
              severity: 'warning',
              data: {
                classId,
                bookingId: bookingDocRef.id,
                clientId: canonicalClientId,
                memberId: memberIdStr,
                className: classData?.name || 'Workout Class',
                memberName: clientData?.name || 'Member',
                branch: classData?.branch || '',
                status: 'waitlist'
              }
            }));
          }
        } else if (action === 'leave') {
          const attendeeIndex = attendees.findIndex(id => id === canonicalClientId || id === clientId || (clientData?.memberId && id === clientData.memberId));
          if (attendeeIndex > -1) {
            attendees.splice(attendeeIndex, 1);
            const classStartTimeStr = classData?.startTime || (classData?.date ? `${classData.date}T${classData?.time || '00:00'}` : null);
            const classStartTimeMs = classStartTimeStr ? new Date(classStartTimeStr).getTime() : 0;
            const isLateCancellation = classStartTimeMs > 0 && classStartTimeMs - Date.now() < CLASS_CANCELLATION_CUTOFF_MS;

            // Mark cancelled in classBookings
            const bookingDocRef = db.collection("classBookings").doc(`${classId}_${canonicalClientId}`);
            transaction.set(bookingDocRef, {
              status: 'cancelled',
              cancelledAt: new Date().toISOString(),
              cancellationRefunded: !isLateCancellation,
              updatedAt: new Date().toISOString()
            }, { merge: true });

            // Refund credits only when the member cancels before the policy cutoff.
            // Use already read entSnap (NO READ AFTER WRITE)
            let entToRefund: any = null;
            let entToRefundRef: any = null;
            
            // Find the most appropriate entitlement to refund (one that has used sessions)
            for (const d of entSnap.docs) {
              const entData = d.data();
              if (entData.type !== 'class' && entData.type !== 'all') continue;
              if (entData.sessionsTotal !== 'unlimited' && entData.sessionsUsed > 0) {
                entToRefund = entData;
                entToRefundRef = d.ref;
                break;
              }
            }

            if (!isLateCancellation && entToRefund && entToRefund.sessionsTotal !== 'unlimited') {
              transaction.update(entToRefundRef, {
                sessionsUsed: Math.max(0, entToRefund.sessionsUsed - 1)
              });

              // Record adjustment
              const adjRef = db.collection(`entitlements/${entToRefundRef.id}/adjustments`).doc();
              transaction.set(adjRef, {
                entitlementId: entToRefundRef.id,
                type: 'refund',
                amount: 1,
                reason: `Cancelled Class: ${classData?.name || 'Unknown'}`,
                performedBy: clientId,
                createdAt: new Date().toISOString()
              });
            } else if (!isLateCancellation && !entToRefund && currentClientDoc?.exists) {
              // Strike tenant fallback refund for embedded package or sessionsRemaining
              const packages: any[] = Array.isArray(clientEffective?.packages) ? [...clientEffective.packages] : [];
              for (let i = 0; i < packages.length; i++) {
                const pkg = packages[i];
                if (pkg.sessionsTotal !== 'unlimited' && pkg.usedSessions && pkg.usedSessions > 0) {
                  pkg.usedSessions = Math.max(0, pkg.usedSessions - 1);
                  if (typeof pkg.sessionsRemaining === 'number') {
                    pkg.sessionsRemaining = pkg.sessionsRemaining + 1;
                  }
                  break;
                }
              }
              const rawRemaining = clientEffective?.sessionsRemaining;
              const newRemaining = typeof rawRemaining === 'number' ? rawRemaining + 1 : rawRemaining;
              transaction.update(clientRef, {
                packages,
                sessionsRemaining: newRemaining,
                updatedAt: new Date().toISOString()
              });
            }

            // Waitlist FIFO Promotion (Enforce 2-hour cutoff rule from PRD: automatic promotion stops 2 hours before class)
            const isWithinTwoHours = classStartTimeMs > 0 && (classStartTimeMs - Date.now() < CLASS_CANCELLATION_CUTOFF_MS);

            if (waitlist.length > 0 && !isWithinTwoHours) {
              const promotedId = waitlist.shift();
              if (promotedId) {
                const promotedData = promotedId === promotedIdCandidate && promotedClientSnap?.exists
                  ? promotedClientSnap.data() || {}
                  : null;
                const promotedStatus = promotedData ? getEffectiveClientStatus(promotedData) : 'Active';
                const isEligibleForPromotion =
                  promotedStatus !== 'Expired' &&
                  promotedStatus !== 'Frozen' &&
                  promotedStatus !== 'Suspended';

                if (isEligibleForPromotion) {
                  attendees.push(promotedId);
                  const promoNowIso = new Date().toISOString();
                  const promotedDocRef = db.collection("classBookings").doc(`${classId}_${promotedId}`);
                  transaction.set(promotedDocRef, {
                    status: 'booked',
                    promotedAt: promoNowIso,
                    updatedAt: promoNowIso
                  }, { merge: true });

                  // Deduct 1 session credit from promoted member's active class entitlement or fallback package
                  const nowMsPromo = Date.now();
                  let promoEntToDeduct: any = null;
                  let promoEntRef: any = null;
                  if (promotedId === promotedIdCandidate && promotedEntSnap) {
                    for (const ed of promotedEntSnap.docs) {
                      const eData = ed.data();
                      if (eData.type !== 'class' && eData.type !== 'all') continue;
                      if (eData.validUntil && toEndOfDayMs(eData.validUntil) < nowMsPromo) continue;
                      if (eData.sessionsTotal !== 'unlimited' && eData.sessionsUsed >= eData.sessionsTotal) continue;
                      promoEntToDeduct = eData;
                      promoEntRef = ed.ref;
                      break;
                    }
                  }

                  if (promoEntToDeduct && promoEntRef) {
                    if (promoEntToDeduct.sessionsTotal !== 'unlimited') {
                      transaction.update(promoEntRef, {
                        sessionsUsed: promoEntToDeduct.sessionsUsed + 1,
                        updatedAt: promoNowIso,
                      });
                    }
                    const promoAdjRef = db.collection(`entitlements/${promoEntRef.id}/adjustments`).doc();
                    transaction.set(promoAdjRef, {
                      entitlementId: promoEntRef.id,
                      type: 'deduct',
                      amount: 1,
                      reason: `Waitlist Promoted: ${classData?.name || 'Workout Class'}`,
                      performedBy: 'waitlist_promotion',
                      createdAt: promoNowIso,
                    });
                  } else if (promotedId === promotedIdCandidate && promotedClientSnap?.exists && promotedData) {
                    const promoPackages: any[] = Array.isArray(promotedData.packages) ? [...promotedData.packages] : [];
                    for (let i = 0; i < promoPackages.length; i++) {
                      const pkg = promoPackages[i];
                      const pkgStatus = String(pkg.status || '').toLowerCase();
                      if (pkgStatus === 'expired' || pkgStatus === 'inactive' || pkgStatus === 'cancelled') continue;
                      if (pkg.endDate && toEndOfDayMs(pkg.endDate) < nowMsPromo) continue;
                      const isPtPkg = pkg.type === 'pt' || pkg.isPT === true ||
                        (pkg.name || '').toLowerCase().includes('pt') ||
                        (pkg.packageName || '').toLowerCase().includes('pt') ||
                        (pkg.name || '').toLowerCase().includes('private') ||
                        (pkg.packageName || '').toLowerCase().includes('private');
                      if (isPtPkg) continue;
                      if (pkg.sessionsTotal !== 'unlimited' && typeof pkg.sessionsRemaining === 'number' && pkg.sessionsRemaining <= 0) continue;
                      if (typeof pkg.sessionsRemaining === 'number' && pkg.sessionsTotal !== 'unlimited') {
                        pkg.sessionsRemaining = Math.max(0, pkg.sessionsRemaining - 1);
                        pkg.usedSessions = (pkg.usedSessions || 0) + 1;
                      }
                      break;
                    }
                    const promoUpdates: Record<string, any> = {
                      packages: promoPackages,
                      updatedAt: promoNowIso,
                    };
                    if (typeof promotedData.sessionsRemaining === 'number' && promotedData.sessionsRemaining > 0) {
                      promoUpdates.sessionsRemaining = Math.max(0, promotedData.sessionsRemaining - 1);
                      promoUpdates.usedSessions = (typeof promotedData.usedSessions === 'number' ? promotedData.usedSessions : 0) + 1;
                    }
                    transaction.update(promotedClientSnap.ref, promoUpdates);
                  }

                  const promoMemberName = promotedData?.name || promotedId;
                  transaction.set(db.collection("auditLogs").doc(), {
                    action: 'WAITLIST_PROMOTION',
                    entityType: 'CLASS',
                    entityId: classId,
                    details: `Promoted ${promoMemberName} from waitlist to booked for ${classData?.name || 'Workout Class'}`,
                    timestamp: promoNowIso,
                    userId: promotedId,
                    userName: promoMemberName,
                  });

                  transaction.set(db.collection("systemNotifications").doc(), buildSystemNotification({
                    type: 'class_waitlist_promoted',
                    title: 'Waitlist Member Promoted',
                    body: `${promoMemberName} was promoted from waitlist into ${classData?.name || 'Workout Class'}.`,
                    severity: 'success',
                    data: {
                      classId,
                      clientId: promotedId,
                      className: classData?.name || 'Workout Class',
                      memberName: promoMemberName,
                    },
                  }));

                  transaction.set(db.collection('clients').doc(promotedId).collection('notifications').doc(), {
                    type: 'WAITLIST_PROMOTED',
                    title: "You're in! Promoted from Waitlist",
                    body: `A spot opened up in ${classData?.name || 'Workout Class'} and you are now booked!`,
                    read: false,
                    createdAt: promoNowIso,
                    data: {
                      classId,
                      className: classData?.name || 'Workout Class',
                      url: '/member/classes',
                    },
                  });

                  const promoToken = promotedData?.expoPushToken;
                  if (typeof promoToken === 'string' && promoToken.startsWith('ExponentPushToken')) {
                    promotedPushPayload = {
                      token: promoToken,
                      className: classData?.name || 'Workout Class',
                      classId,
                    };
                  }
                }
              }
            }
          } else {
            const waitlistIndex = waitlist.findIndex(id => id === canonicalClientId || id === clientId || (clientData?.memberId && id === clientData.memberId));
            if (waitlistIndex > -1) {
              waitlist.splice(waitlistIndex, 1);
              const bookingDocRef = db.collection("classBookings").doc(`${classId}_${canonicalClientId}`);
              transaction.set(bookingDocRef, {
                status: 'cancelled',
                cancelledAt: new Date().toISOString(),
                updatedAt: new Date().toISOString()
              }, { merge: true });
            } else {
              throw new Error("Client not found in attendees or waitlist");
            }
          }
        } else {
          throw new Error("Invalid action");
        }

        transaction.update(classRef, { 
          attendees, 
          waitlist,
          updatedAt: new Date().toISOString()
        });

        // Audit log
        transaction.set(db.collection("auditLogs").doc(), {
          action: "UPDATE",
          entityType: 'CLASS',
          entityId: classId,
          details: `${action === 'join' ? 'Booked or Waitlisted' : 'Cancelled booking'} for class ${classData?.name || classId}`,
          timestamp: new Date().toISOString(),
          userId: req.user?.uid || canonicalClientId,
          userName: req.user?.email || clientData?.name || "Member"
        });
      });

      if (promotedPushPayload) {
        const pushInfo: { token: string; className: string; classId: string } = promotedPushPayload;
        fetch("https://exp.host/--/api/v2/push/send", {
          method: "POST",
          headers: { "Accept": "application/json", "Content-Type": "application/json" },
          body: JSON.stringify({
            to: pushInfo.token,
            title: "You're in! Promoted from Waitlist",
            body: `A spot opened up in ${pushInfo.className} and you are now booked!`,
            sound: "default",
            priority: "high",
            channelId: "member-alerts",
            data: { type: "WAITLIST_PROMOTED", classId: pushInfo.classId, url: "/member/classes" },
          }),
          signal: AbortSignal.timeout(8000),
        }).catch(() => {});
      }

      return res.json({ success: true, message: `Class ${action} successful` });
    } catch (err: any) {
      console.error("[Classes Book] Error:", err);
      const status = err.status || (err.code === 'BOOKING_CUTOFF_EXCEEDED' ? 403 : 500);
      return res.status(status).json({ 
        error: err.message || "Failed to process booking",
        code: err.code || "BOOKING_ERROR"
      });
    }
  });

  // Server-authoritative endpoint to cancel a class
  // 1. Validates staff authorization
  // 2. Marks class as cancelled with reason and timestamp
  // 3. Atomically refunds session tokens to ALL enrolled attendees (packages, entitlements, sessionsRemaining)
  // 4. Updates classBookings records to status 'cancelled' with cancellationRefunded: true
  // 5. Sends high-priority push notifications and systemNotifications apologizing to members and confirming the token refund
  app.post("/api/classes/cancel", requireAuth, async (req: any, res: any) => {
    try {
      const { classId, reason, approvalRequestId } = req.body;
      if (!classId) {
        return res.status(400).json({ error: "Missing classId" });
      }

      const db = await getDbForRequest(req);
      const requesterDoc = await db.collection('users').doc(req.user?.uid || '').get();
      const requesterRole = requesterDoc.data()?.role || req.user?.role;
      const isStaff = isStaffRole(requesterRole);
      if (!isStaff) {
        return res.status(403).json({ error: "Only staff or coaches can cancel classes" });
      }

      const isManagerOrAdmin = ['manager', 'admin', 'super_admin', 'crm_admin'].includes(String(requesterRole || '').toLowerCase());

      const classRef = db.collection("classSchedules").doc(classId);
      const classDoc = await classRef.get();
      if (!classDoc.exists) {
        return res.status(404).json({ error: "Class not found" });
      }

      const classData = classDoc.data() || {};
      if (classData.status === 'cancelled') {
        return res.status(400).json({ error: "This class is already cancelled" });
      }

      const attendees: string[] = Array.isArray(classData.attendees) ? classData.attendees : [];
      const waitlist: string[] = Array.isArray(classData.waitlist) ? classData.waitlist : [];
      const cancelReason = reason?.trim() || "Instructor scheduling update / Facility maintenance";
      const cancelledAt = new Date().toISOString();

      if (!isManagerOrAdmin) {
        // Coach/Instructor cancellation requires manager approval per PRD §10, §20, §32
        const approvalReq = await db.collection("approvalRequests").add({
          type: 'class_cancellation',
          status: 'pending',
          requesterId: req.user?.uid || '',
          requesterName: requesterDoc.data()?.name || req.user?.email || "Instructor",
          requesterRole: String(requesterRole || 'coach'),
          targetEntityId: classId,
          targetEntityType: 'class',
          details: {
            classId,
            className: classData.name || '',
            date: classData.date || '',
            startTime: classData.startTime || '',
            instructorId: classData.instructorId || '',
            attendeesCount: attendees.length,
            waitlistCount: waitlist.length,
            attendees,
            waitlist
          },
          reason: cancelReason,
          approverRole: 'manager',
          createdAt: cancelledAt
        });

        await db.collection("auditLogs").add({
          action: "REQUEST_CLASS_CANCELLATION",
          entityType: 'CLASS',
          entityId: classId,
          details: `Instructor requested cancellation for class ${classData.name || classId} (${classData.date || ''}). Reason: ${cancelReason}. Sent for manager approval (Request ID: ${approvalReq.id}).`,
          timestamp: cancelledAt,
          userId: req.user?.uid || 'instructor',
          userName: requesterDoc.data()?.name || req.user?.email || "Instructor"
        });

        return res.json({
          status: 'PENDING_APPROVAL',
          approvalRequestId: approvalReq.id,
          message: 'Class cancellation request submitted for manager approval.'
        });
      }

      if (approvalRequestId) {
        await db.collection("approvalRequests").doc(approvalRequestId).update({
          status: 'approved',
          approvedBy: req.user?.uid || 'manager',
          approvedAt: cancelledAt,
          updatedAt: cancelledAt
        });
      }

      // Resolve attendee client documents and their push tokens / entitlements
      const memberRefunds: { clientId: string; name: string; phone: string; pushToken?: string }[] = [];

      for (const attendeeId of attendees) {
        let cDoc = await db.collection("clients").doc(attendeeId).get();
        if (!cDoc.exists) {
          const snap = await db.collection("clients").where("memberId", "==", attendeeId).limit(1).get();
          if (!snap.empty) cDoc = snap.docs[0]!;
          else {
            const snapUid = await db.collection("clients").where("portalUserId", "==", attendeeId).limit(1).get();
            if (!snapUid.empty) cDoc = snapUid.docs[0]!;
          }
        }

        if (cDoc.exists) {
          const cData = cDoc.data() || {};
          const cRef = cDoc.ref;
          
          let pushToken = cData.expoPushToken;
          if (!pushToken && cData.portalUserId) {
            const uDoc = await db.collection("users").doc(cData.portalUserId).get();
            pushToken = uDoc.data()?.expoPushToken;
          }

          // Refund session token:
          // 1. Check active entitlements
          const entSnap = await db.collection("entitlements")
            .where("memberId", "==", cDoc.id)
            .where("status", "==", "active")
            .get();

          let refundedViaEnt = false;
          for (const entDoc of entSnap.docs) {
            const entData = entDoc.data();
            if ((entData.type === 'class' || entData.type === 'all') && entData.sessionsTotal !== 'unlimited' && entData.sessionsUsed > 0) {
              await entDoc.ref.update({
                sessionsUsed: Math.max(0, entData.sessionsUsed - 1),
                updatedAt: cancelledAt
              });
              await db.collection(`entitlements/${entDoc.id}/adjustments`).add({
                entitlementId: entDoc.id,
                type: 'refund',
                amount: 1,
                reason: `Class Cancelled by Gym: ${classData.name}`,
                performedBy: req.user?.uid || 'system',
                createdAt: cancelledAt
              });
              refundedViaEnt = true;
              break;
            }
          }

          if (!refundedViaEnt) {
            // 2. Direct client packages & sessionsRemaining refund
            const packages = Array.isArray(cData.packages) ? [...cData.packages] : [];
            for (let i = 0; i < packages.length; i++) {
              const pkg = packages[i];
              if (pkg.sessionsTotal !== 'unlimited' && pkg.usedSessions && pkg.usedSessions > 0) {
                pkg.usedSessions = Math.max(0, pkg.usedSessions - 1);
                if (typeof pkg.sessionsRemaining === 'number') {
                  pkg.sessionsRemaining = pkg.sessionsRemaining + 1;
                }
                break;
              }
            }
            const rawRemaining = cData.sessionsRemaining;
            const newRemaining = typeof rawRemaining === 'number' ? rawRemaining + 1 : rawRemaining;
            const newUsed = typeof cData.usedSessions === 'number' ? Math.max(0, cData.usedSessions - 1) : cData.usedSessions;

            await cRef.update({
              packages,
              sessionsRemaining: newRemaining,
              usedSessions: newUsed,
              updatedAt: cancelledAt
            });
          }

          // Update classBookings record
          const bookingDocRef = db.collection("classBookings").doc(`${classId}_${cDoc.id}`);
          await bookingDocRef.set({
            status: 'cancelled',
            cancelledAt,
            cancelledBy: req.user?.uid || 'staff',
            cancelReason,
            cancellationRefunded: true,
            updatedAt: cancelledAt
          }, { merge: true });

          // In-app notification
          await db.collection("systemNotifications").add(buildSystemNotification({
            type: 'class_cancelled_refunded',
            title: `Class Cancelled: ${classData.name}`,
            body: `Dear ${cData.name || 'Member'}, your ${classData.name} session on ${classData.date || 'today'} has been cancelled. Your session token has been automatically returned to your balance. We apologize for the inconvenience.`,
            severity: 'warning',
            data: {
              classId,
              clientId: cDoc.id,
              className: classData.name,
              refunded: true,
            }
          }));

          memberRefunds.push({
            clientId: cDoc.id,
            name: cData.name || 'Member',
            phone: cData.phone || '',
            pushToken
          });
        }
      }

      // Also mark waitlist bookings as cancelled
      for (const waitlistId of waitlist) {
        const bookingDocRef = db.collection("classBookings").doc(`${classId}_${waitlistId}`);
        await bookingDocRef.set({
          status: 'cancelled',
          cancelledAt,
          cancelledBy: req.user?.uid || 'staff',
          cancelReason,
          updatedAt: cancelledAt
        }, { merge: true });
      }

      // Mark the class schedule document as cancelled
      await classRef.update({
        status: 'cancelled',
        cancelReason,
        cancelledAt,
        cancelledBy: req.user?.uid || 'staff',
        updatedAt: cancelledAt
      });

      // Audit log
      await db.collection("auditLogs").add({
        action: "CANCEL_CLASS",
        entityType: 'CLASS',
        entityId: classId,
        details: `Cancelled class ${classData.name} (${classData.date} ${classData.time || ''}). Reason: ${cancelReason}. Refunded ${memberRefunds.length} members.`,
        timestamp: cancelledAt,
        userId: req.user?.uid || 'staff',
        userName: requesterDoc.data()?.name || req.user?.email || "Staff"
      });

      // Send Expo Push notifications in a batch to all attendees with registered tokens
      const pushMessages: any[] = [];
      const classDateStr = classData.date || (classData.startTime ? classData.startTime.substring(0, 10) : 'today');
      const classTimeStr = classData.time || '';

      for (const m of memberRefunds) {
        if (m.pushToken && m.pushToken.startsWith('ExponentPushToken')) {
          pushMessages.push({
            to: m.pushToken,
            title: `Class Cancelled: ${classData.name}`,
            body: `Dear ${m.name}, your ${classData.name} class on ${classDateStr}${classTimeStr ? ` at ${classTimeStr}` : ''} has unfortunately been cancelled. We sincerely apologize for any inconvenience. Your session token has been fully restored to your account.`,
            priority: 'high',
            sound: 'default',
            channelId: 'member-alerts',
            data: {
              type: 'class_cancelled',
              classId,
              className: classData.name
            }
          });
        }
      }

      if (pushMessages.length > 0) {
        try {
          await fetch("https://exp.host/--/api/v2/push/send", {
            method: "POST",
            headers: {
              "Accept": "application/json",
              "Accept-encoding": "gzip, deflate",
              "Content-Type": "application/json",
            },
            body: JSON.stringify(pushMessages),
          });
          console.log(`[Classes Cancel] Sent ${pushMessages.length} push notifications for cancelled class ${classId}`);
        } catch (pushErr) {
          console.error("[Classes Cancel] Error sending push notifications:", pushErr);
        }
      }

      return res.json({
        success: true,
        message: `Class cancelled successfully. Refunded ${memberRefunds.length} members.`,
        refundedCount: memberRefunds.length,
        notifiedCount: pushMessages.length
      });
    } catch (err: any) {
      console.error("[Classes Cancel] Error:", err);
      return res.status(500).json({ error: err.message || "Failed to cancel class" });
    }
  });

  // ===============================================================
  // NUTRITION BOOKING & CONCURRENCY ROUTES (PRD §6.5, §11, §13, §14, §25, §26)
  // Enforces:
  // 1. Authenticated actor & tenant isolation via getDbForRequest(req)
  // 2. Deterministic slot reservation bucket locks to prevent double-booking
  // 3. Nutritionist schedule working hours & active status validation
  // ===============================================================

  app.post('/api/nutrition/book', requireAuth, async (req: any, res: any) => {
    try {
      const {
        clientId,
        clientName,
        clientPhone,
        nutritionistId,
        nutritionistName,
        date,
        startTime,
        endTime,
        notes,
        status,
        paymentStatus,
        price
      } = req.body;

      if (!clientId || !nutritionistId || !date || !startTime || !endTime) {
        return res.status(400).json({ error: 'clientId, nutritionistId, date, startTime, and endTime are required' });
      }

      const db = await getDbForRequest(req);
      const requesterDoc = await db.collection('users').doc(req.user?.uid || '').get();
      const requesterRole = requesterDoc.data()?.role || req.user?.role;
      const isStaff = isStaffRole(requesterRole);

      // Non-staff members can only book for themselves
      if (!isStaff) {
        const memberUid = req.user?.uid;
        const clientDoc = await db.collection('clients').doc(clientId).get();
        const clientData = clientDoc.data() || {};
        const isOwner = clientId === memberUid || clientData.portalUserId === memberUid || clientData.memberId === memberUid;
        if (!isOwner) {
          return res.status(403).json({ error: 'Forbidden: You can only book nutrition appointments for yourself.' });
        }
      }

      const bucketKeys = generateSlotBucketKeys(nutritionistId, date, startTime, endTime);
      const nowIso = new Date().toISOString();
      const appointmentRef = db.collection('nutritionAppointments').doc();

      await db.runTransaction(async (transaction: any) => {
        // 1. Validate nutritionist profile
        const profRef = db.collection('nutritionistProfiles').doc(nutritionistId);
        const profSnap = await transaction.get(profRef);
        if (!profSnap.exists) {
          throw new AppError('Nutritionist profile not found', 404);
        }
        const profData = profSnap.data();
        validateNutritionSlotRules({
          nutritionistId,
          date,
          startTime,
          endTime,
          schedule: profData.schedule,
          active: profData.active
        });

        // 2. Check deterministic slot reservation locks
        for (const key of bucketKeys) {
          const lockRef = db.collection('nutritionSlotReservations').doc(key);
          const lockSnap = await transaction.get(lockRef);
          if (lockSnap.exists && lockSnap.data()?.active !== false) {
            throw new AppError(`Time slot conflict: Selected time (${startTime} - ${endTime}) is already reserved for this nutritionist.`, 409);
          }
        }

        // 3. Acquire reservation locks
        for (const key of bucketKeys) {
          const lockRef = db.collection('nutritionSlotReservations').doc(key);
          transaction.set(lockRef, {
            appointmentId: appointmentRef.id,
            nutritionistId,
            date,
            timeBucket: key.split('_').pop() || '',
            clientId,
            active: true,
            createdAt: nowIso
          });
        }

        // 4. Create appointment document
        transaction.set(appointmentRef, {
          id: appointmentRef.id,
          clientId,
          clientName: clientName || 'Member',
          clientPhone: clientPhone || '',
          nutritionistId,
          nutritionistName: nutritionistName || profData.name || 'Nutritionist',
          date,
          startTime,
          endTime,
          notes: notes || '',
          status: status || 'Scheduled',
          paymentStatus: paymentStatus || 'completed',
          price: typeof price === 'number' ? price : 0,
          bookedBy: req.user?.uid || 'portal',
          createdAt: nowIso,
          updatedAt: nowIso
        });
      });

      // Audit log
      await db.collection('auditLogs').add({
        action: 'CREATE',
        entityType: 'SESSION',
        entityId: appointmentRef.id,
        details: `Booked nutrition appointment for ${clientName || clientId} with ${nutritionistName || nutritionistId} on ${date} at ${startTime}`,
        timestamp: nowIso,
        userId: req.user?.uid || 'staff',
        userName: requesterDoc.data()?.name || req.user?.email || 'User'
      });

      return res.json({
        success: true,
        appointmentId: appointmentRef.id,
        message: 'Nutrition appointment successfully booked.'
      });
    } catch (err: any) {
      console.error('[Nutrition Book] Error:', err);
      const statusCode = err.statusCode || (err.message?.includes('conflict') ? 409 : 400);
      return res.status(statusCode).json({ error: err.message || 'Failed to book nutrition appointment.' });
    }
  });

  app.post('/api/nutrition/reschedule', requireAuth, async (req: any, res: any) => {
    try {
      const { appointmentId, newDate, newStartTime, newEndTime, reason } = req.body;
      if (!appointmentId || !newDate || !newStartTime || !newEndTime) {
        return res.status(400).json({ error: 'appointmentId, newDate, newStartTime, and newEndTime are required' });
      }

      const db = await getDbForRequest(req);
      const requesterDoc = await db.collection('users').doc(req.user?.uid || '').get();
      const requesterRole = requesterDoc.data()?.role || req.user?.role;
      const isStaff = isStaffRole(requesterRole);
      const nowIso = new Date().toISOString();

      await db.runTransaction(async (transaction: any) => {
        const appRef = db.collection('nutritionAppointments').doc(appointmentId);
        const appSnap = await transaction.get(appRef);
        if (!appSnap.exists) {
          throw new AppError('Appointment not found', 404);
        }
        const appData = appSnap.data();

        // Non-staff can only reschedule own appointment
        if (!isStaff && appData.clientId !== req.user?.uid) {
          const clientDoc = await db.collection('clients').doc(appData.clientId).get();
          if (clientDoc.data()?.portalUserId !== req.user?.uid) {
            throw new AppError('Forbidden: You can only reschedule your own appointments', 403);
          }
        }

        // Validate nutritionist working hours on new date/time
        const profRef = db.collection('nutritionistProfiles').doc(appData.nutritionistId);
        const profSnap = await transaction.get(profRef);
        if (profSnap.exists) {
          validateNutritionSlotRules({
            nutritionistId: appData.nutritionistId,
            date: newDate,
            startTime: newStartTime,
            endTime: newEndTime,
            schedule: profSnap.data()?.schedule,
            active: profSnap.data()?.active
          });
        }

        // Check new bucket locks
        const newBucketKeys = generateSlotBucketKeys(appData.nutritionistId, newDate, newStartTime, newEndTime);
        for (const key of newBucketKeys) {
          const lockRef = db.collection('nutritionSlotReservations').doc(key);
          const lockSnap = await transaction.get(lockRef);
          if (lockSnap.exists && lockSnap.data()?.active !== false && lockSnap.data()?.appointmentId !== appointmentId) {
            throw new AppError(`Time slot conflict: Selected time (${newStartTime} - ${newEndTime}) is already reserved.`, 409);
          }
        }

        // Release old bucket locks
        try {
          const oldBucketKeys = generateSlotBucketKeys(appData.nutritionistId, appData.date, appData.startTime, appData.endTime);
          for (const key of oldBucketKeys) {
            const lockRef = db.collection('nutritionSlotReservations').doc(key);
            transaction.delete(lockRef);
          }
        } catch {
          // Ignore parse errors on old time
        }

        // Set new bucket locks
        for (const key of newBucketKeys) {
          const lockRef = db.collection('nutritionSlotReservations').doc(key);
          transaction.set(lockRef, {
            appointmentId,
            nutritionistId: appData.nutritionistId,
            date: newDate,
            timeBucket: key.split('_').pop() || '',
            clientId: appData.clientId,
            active: true,
            createdAt: nowIso
          });
        }

        // Update appointment
        transaction.update(appRef, {
          date: newDate,
          startTime: newStartTime,
          endTime: newEndTime,
          status: 'Rescheduled',
          rescheduleReason: reason || '',
          rescheduledAt: nowIso,
          updatedAt: nowIso
        });
      });

      // Audit log
      await db.collection('auditLogs').add({
        action: 'UPDATE',
        entityType: 'SESSION',
        entityId: appointmentId,
        details: `Rescheduled nutrition appointment ${appointmentId} to ${newDate} at ${newStartTime}. Reason: ${reason || 'Not specified'}`,
        timestamp: nowIso,
        userId: req.user?.uid || 'staff',
        userName: requesterDoc.data()?.name || req.user?.email || 'User'
      });

      return res.json({ success: true, appointmentId, message: 'Appointment rescheduled successfully.' });
    } catch (err: any) {
      console.error('[Nutrition Reschedule] Error:', err);
      const statusCode = err.statusCode || (err.message?.includes('conflict') ? 409 : 400);
      return res.status(statusCode).json({ error: err.message || 'Failed to reschedule appointment.' });
    }
  });

  app.post('/api/nutrition/cancel', requireAuth, async (req: any, res: any) => {
    try {
      const { appointmentId, reason } = req.body;
      if (!appointmentId) {
        return res.status(400).json({ error: 'appointmentId is required' });
      }

      const db = await getDbForRequest(req);
      const requesterDoc = await db.collection('users').doc(req.user?.uid || '').get();
      const requesterRole = requesterDoc.data()?.role || req.user?.role;
      const isStaff = isStaffRole(requesterRole);
      const nowIso = new Date().toISOString();

      await db.runTransaction(async (transaction: any) => {
        const appRef = db.collection('nutritionAppointments').doc(appointmentId);
        const appSnap = await transaction.get(appRef);
        if (!appSnap.exists) {
          throw new AppError('Appointment not found', 404);
        }
        const appData = appSnap.data();

        // Non-staff can only cancel own appointment
        if (!isStaff && appData.clientId !== req.user?.uid) {
          const clientDoc = await db.collection('clients').doc(appData.clientId).get();
          if (clientDoc.data()?.portalUserId !== req.user?.uid) {
            throw new AppError('Forbidden: You can only cancel your own appointments', 403);
          }
        }

        // Release slot reservation locks
        try {
          const bucketKeys = generateSlotBucketKeys(appData.nutritionistId, appData.date, appData.startTime, appData.endTime);
          for (const key of bucketKeys) {
            const lockRef = db.collection('nutritionSlotReservations').doc(key);
            transaction.delete(lockRef);
          }
        } catch {
          // Ignore
        }

        // Update appointment doc
        transaction.update(appRef, {
          status: 'Cancelled',
          cancellationReason: reason || 'Cancelled by member/staff',
          cancelledAt: nowIso,
          cancelledBy: req.user?.uid || 'staff',
          updatedAt: nowIso
        });
      });

      // Audit log
      await db.collection('auditLogs').add({
        action: 'UPDATE',
        entityType: 'SESSION',
        entityId: appointmentId,
        details: `Cancelled nutrition appointment ${appointmentId}. Reason: ${reason || 'Not specified'}`,
        timestamp: nowIso,
        userId: req.user?.uid || 'staff',
        userName: requesterDoc.data()?.name || req.user?.email || 'User'
      });

      return res.json({ success: true, appointmentId, message: 'Appointment cancelled successfully.' });
    } catch (err: any) {
      console.error('[Nutrition Cancel] Error:', err);
      return res.status(err.statusCode || 400).json({ error: err.message || 'Failed to cancel appointment.' });
    }
  });

  // ===============================================================
  // AGENT 3 & FIX 1: Strict Two-Phase Booking Interceptor (POST /api/v1/bookings)
  // Enforces:
  // 1. ALL reads executed before ANY writes.
  // 2. session.allowed_tiers inclusion check against member.tier.
  // 3. Home branch isolation for Youth vs Multi-facility for Adults.
  // ===============================================================
  app.post('/api/v1/bookings', requireAuth, async (req: any, res: any) => {
    try {
      const { sessionId, session_id, memberId, member_id, isAdminRequest, role: bodyRole } = req.body;
      const targetSessionId = sessionId || session_id;
      const targetMemberId = memberId || member_id;

      if (!targetSessionId || !targetMemberId) {
        return res.status(400).json({ error: 'sessionId and memberId are required' });
      }

      const db = await getDbForRequest(req);
      const tenantDefaultCutoffMinutes = await resolveTenantDefaultCutoffMinutes(db);
      const sessionRef = db.collection('classSchedules').doc(targetSessionId);
      let memberRef = db.collection('clients').doc(targetMemberId);

      const bookingResult = await db.runTransaction(async (transaction) => {
        // --- PHASE 1: ALL READS FIRST ---
        let memberDoc = await transaction.get(memberRef);
        if (!memberDoc.exists) {
          const querySnap = await db.collection('clients').where('memberId', '==', targetMemberId).limit(1).get();
          if (!querySnap.empty) {
            memberRef = querySnap.docs[0]!.ref;
            memberDoc = await transaction.get(memberRef);
          }
        }
        if (!memberDoc.exists) {
          throw new Error('Member not found');
        }

        let sessionDoc = await transaction.get(sessionRef);
        let activeSessionRef = sessionRef;
        if (!sessionDoc.exists) {
          const fallbackRef = db.collection('classes').doc(targetSessionId);
          sessionDoc = await transaction.get(fallbackRef);
          if (sessionDoc.exists) {
            activeSessionRef = fallbackRef;
          }
        }
        if (!sessionDoc.exists) {
          throw new Error('Session not found');
        }

        // --- PHASE 2: LOGIC & GUARDS (NO READS, NO WRITES) ---
        const member = memberDoc.data()!;
        const session = sessionDoc.data()!;

        // 1. Dynamic Membership Expiration Status
        const effectiveStatus = getEffectiveStatus(member);
        if (effectiveStatus === 'EXPIRED') {
          throw new Error('Your membership has expired. Please renew your package to book sessions.');
        }
        if (effectiveStatus === 'HOLD') {
          throw new Error('Your membership is currently on hold.');
        }

        // 2. Strict Matrix Validation (Branch Isolation & Tier Array Check)
        const validation = validateBookingRules(member, session);
        if (!validation.allowed) {
          throw new Error(validation.error);
        }

        // Check Booking Cutoff Window (Lead-Time Restriction)
        const now = new Date();
        const sessionStartTime = getSessionStartTime(session);
        if (sessionStartTime) {
          const cutoffMinutes = getBookingCutoffMinutes(session, tenantDefaultCutoffMinutes);
          const requesterIsStaff = isStaffRole(req.user?.role) || (isAdminRequest && isStaffRole(bodyRole));
          if (!isAdminRequest && !requesterIsStaff && isBookingCutoffExceeded(session, cutoffMinutes, now)) {
            throw new AppError(
              `Booking for this session closed ${cutoffMinutes} minutes before start time. Please see the front desk for walk-in availability.`,
              403,
              'BOOKING_CUTOFF_EXCEEDED'
            );
          }
        }

        const attendees: string[] = Array.isArray(session.attendees) ? [...session.attendees] : [];
        const capacity = Number(session.capacity) || 15;
        if (attendees.includes(memberDoc.id) || attendees.includes(member.memberId)) {
          throw new Error('Already booked this session');
        }
        if (attendees.length >= capacity) {
          throw new Error('Session is fully booked');
        }

        // 3. Package & Credit Verification
        let hasCredits = member.sessionsRemaining === 'unlimited' || member.isUnlimited === true;
        let newRemaining = member.sessionsRemaining;
        const packages: any[] = Array.isArray(member.packages) ? [...member.packages] : [];

        if (!hasCredits) {
          for (const pkg of packages) {
            if ((pkg.status || '').toLowerCase() === 'expired') continue;
            if (pkg.sessionsRemaining !== undefined && pkg.sessionsRemaining > 0) {
              pkg.sessionsRemaining -= 1;
              pkg.usedSessions = (pkg.usedSessions || 0) + 1;
              newRemaining = pkg.sessionsRemaining;
              hasCredits = true;
              break;
            }
          }
        }

        if (!hasCredits && typeof member.sessionsRemaining === 'number' && member.sessionsRemaining > 0) {
          newRemaining = member.sessionsRemaining - 1;
          hasCredits = true;
        }

        if (!hasCredits) {
          throw new Error('No active sessions or credits remaining');
        }

        // --- PHASE 3: ALL WRITES LAST (NO READS ALLOWED) ---
        attendees.push(memberDoc.id);
        transaction.update(activeSessionRef, {
          attendees,
          updatedAt: new Date().toISOString()
        });

        transaction.update(memberRef, {
          packages,
          sessionsRemaining: newRemaining !== undefined ? newRemaining : member.sessionsRemaining,
          usedSessions: (member.usedSessions || 0) + 1,
          updatedAt: new Date().toISOString()
        });

        const bookingId = `${targetSessionId}_${memberDoc.id}`;
        const bookingRef = db.collection('classBookings').doc(bookingId);
        transaction.set(bookingRef, {
          id: bookingId,
          classId: targetSessionId,
          scheduleId: targetSessionId,
          memberId: memberDoc.id,
          memberName: member.name || 'Member',
          status: 'booked',
          bookedAt: new Date().toISOString(),
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        });

        return { success: true, bookingId };
      });

      return res.json(bookingResult);
    } catch (err: any) {
      console.error('[API /api/v1/bookings] Error:', err);
      const isForbidden = err.status === 403 || err.code === 'BOOKING_CUTOFF_EXCEEDED' || err.message?.includes('reserved for tiers') || err.message?.includes('other facilities') || err.message?.includes('expired') || err.message?.includes('closed');
      return res.status(err.status || (isForbidden ? 403 : 400)).json({
        error: err.message || 'Booking failed',
        code: err.code || (isForbidden ? 'PERMISSION_DENIED' : 'BOOKING_FAILED')
      });
    }
  });

  // ===============================================================
  // AGENT 3 & DECOUPLING: Schedule Filter Endpoint (GET /api/v1/sessions)
  // Returns sessions matching member's tier (via allowed_tiers) and branch rules
  // ===============================================================
  app.get('/api/v1/sessions', requireAuth, async (req: any, res: any) => {
    try {
      const db = await getDbForRequest(req);
      const memberId = (req.query.memberId || req.query.member_id) as string;

      let sessionsSnap = await db.collection('classSchedules').get();
      if (sessionsSnap.empty) {
        sessionsSnap = await db.collection('classes').get();
      }

      let allSessions = sessionsSnap.docs.map(doc => {
        const data = doc.data();
        return {
          id: doc.id,
          ...data,
          allowed_tiers: getSessionAllowedTiers(data)
        };
      });

      if (memberId) {
        let memberDoc = await db.collection('clients').doc(memberId).get();
        if (!memberDoc.exists) {
          const snap = await db.collection('clients').where('memberId', '==', memberId).limit(1).get();
          if (!snap.empty) {
            memberDoc = snap.docs[0]!;
          }
        }

        if (memberDoc.exists) {
          const member = memberDoc.data()!;
          const memberTier = toCanonicalTier(member.tier || member.memberCategory || member.category);
          const memberBranch = toCanonicalBranchId(member.home_branch_id || member.branch_id || member.branch);
          const isAdult = memberTier === 'ADULT' || member.category?.toUpperCase() === 'ADULT';

          allSessions = allSessions.filter(session => {
            const sessionBranch = toCanonicalBranchId((session as any).branch_id || (session as any).branch || (session as any).location);
            const branchMatches = isAdult
              ? ALLOWED_ADULT_BRANCHES.includes(sessionBranch as any)
              : sessionBranch === memberBranch;

            const allowedTiers: CanonicalTier[] = session.allowed_tiers;
            const tierMatches = allowedTiers.includes(memberTier);

            return branchMatches && tierMatches;
          });
        }
      }

      return res.json({ sessions: allSessions });
    } catch (err: any) {
      console.error('[API /api/v1/sessions] Error:', err);
      return res.status(500).json({ error: err.message || 'Failed to fetch sessions' });
    }
  });

  // ===============================================================
  // Member Portal: Search Client Profile (POST /api/member/search-profile)
  // ===============================================================
  app.post("/api/member/search-profile", requireAuth, async (req: any, res: any) => {
    try {
      const searchTerm = (req.body?.searchTerm || req.body?.term || "").toString().trim();
      if (!searchTerm) {
        return res.status(400).json({ error: "Search term is required" });
      }

      const db = await getDbForRequest(req);
      const rawTerm = searchTerm.toLowerCase();
      const strippedMemberId = rawTerm.replace(/^mem-/, "");
      const cleanDigits = rawTerm.replace(/\D/g, "");
      const clean9 = cleanDigits.slice(-9);
      const normalizedPhone = normalizeEgyptPhone(searchTerm);
      const phoneVariants = getEgyptPhoneVariants(searchTerm);

      const docLookups: Promise<any>[] = [];
      const queryLookups: Promise<any>[] = [];

      if (!rawTerm.includes("/")) {
        docLookups.push(db.collection("clients").doc(searchTerm).get());
        if (rawTerm !== searchTerm) {
          docLookups.push(db.collection("clients").doc(rawTerm).get());
        }
      }

      const memberIdVariants = buildMemberCodeVariants(searchTerm);

      if (memberIdVariants.length > 0) {
        queryLookups.push(
          db.collection("clients").where("memberId", "in", memberIdVariants).limit(10).get(),
          db.collection("clients").where("barcode", "in", memberIdVariants).limit(10).get(),
          db.collection("clients").where("secondaryBarcodes", "array-contains-any", memberIdVariants).limit(10).get()
        );
      }
      if (/^\d+$/.test(strippedMemberId)) {
        queryLookups.push(
          db.collection("clients").where("memberId", "==", Number(strippedMemberId)).limit(5).get()
        );
      }
      if (normalizedPhone) {
        queryLookups.push(
          db.collection("clients").where("normalized_phone", "==", normalizedPhone).limit(10).get()
        );
      }
      const uniquePhoneVariants = Array.from(new Set(phoneVariants)).filter(Boolean).slice(0, 10);
      if (uniquePhoneVariants.length > 0) {
        queryLookups.push(
          db.collection("clients").where("phone", "in", uniquePhoneVariants).limit(10).get()
        );
      }
      if (rawTerm.includes("@")) {
        queryLookups.push(
          db.collection("clients").where("email", "==", rawTerm).limit(5).get()
        );
      }
      if (cleanDigits.length >= 10) {
        queryLookups.push(
          db.collection("clients").where("nationalId", "==", searchTerm).limit(5).get()
        );
      }

      const [docResults, queryResults] = await Promise.all([
        Promise.all(docLookups),
        Promise.all(queryLookups),
      ]);

      const candidateMap = new Map<string, any>();
      for (const d of docResults) {
        if (d && d.exists) {
          candidateMap.set(d.id, d);
        }
      }
      for (const qSnap of queryResults) {
        if (qSnap && Array.isArray(qSnap.docs)) {
          for (const d of qSnap.docs) {
            candidateMap.set(d.id, d);
          }
        }
      }
      const candidateDocs = Array.from(candidateMap.values());

      const callerUid = req.user?.uid;
      let matchedDoc: any = null;
      let isAlreadyLinkedToOther = false;

      for (const doc of candidateDocs) {
        const data = doc.data();
        const memberId = (data.memberId || doc.id || "").toString().toLowerCase();
        const cleanMemberId = memberId.replace(/^mem-/, "");
        const barcodeLower = (data.barcode || "").toString().replace(/^#/, "").trim().toLowerCase();
        const secBarcodesLower = Array.isArray(data.secondaryBarcodes)
          ? data.secondaryBarcodes.map((b: any) => String(b || "").replace(/^#/, "").trim().toLowerCase())
          : [];
        const rawClean = rawTerm.replace(/^#/, "").replace(/^mem-/, "");
        const docPhone = (data.phone || "").toString();
        const docNormPhone = data.normalized_phone || normalizeEgyptPhone(docPhone);
        const docPhoneDigits = docPhone.replace(/\D/g, "");
        const clientEmail = (data.email || "").toLowerCase();
        const nationalId = (data.nationalId || "").toString().toLowerCase();

        const matches = 
          memberId === rawTerm ||
          memberId === `mem-${rawTerm}` ||
          cleanMemberId === rawClean ||
          (Boolean(barcodeLower) && barcodeLower === rawClean) ||
          secBarcodesLower.includes(rawClean) ||
          (Boolean(normalizedPhone) && Boolean(docNormPhone) && docNormPhone === normalizedPhone) ||
          phoneVariants.includes(docPhone) ||
          (Boolean(clean9) && docPhoneDigits.slice(-9) === clean9) ||
          (Boolean(clientEmail) && clientEmail === rawTerm) ||
          (Boolean(nationalId) && nationalId === rawTerm);

        if (matches) {
          if (data.portalUserId && data.portalUserId !== callerUid) {
            isAlreadyLinkedToOther = true;
          } else {
            matchedDoc = doc;
            break;
          }
        }
      }

      if (isAlreadyLinkedToOther && !matchedDoc) {
        return res.status(409).json({
          error: "This member profile is already linked to another account. Please contact reception."
        });
      }

      if (!matchedDoc) {
        return res.json({
          success: true,
          found: false,
          message: "No matching member profile found. You can create a new pass or ask reception."
        });
      }

      const clientData = matchedDoc.data();
      return res.json({
        success: true,
        found: true,
        client: {
          id: matchedDoc.id,
          memberId: resolvePreferredMemberCode(clientData, matchedDoc.id),
          name: clientData.name || "Member",
          phone: clientData.phone || "",
          email: clientData.email || "",
          status: getEffectiveStatus(clientData) || clientData.status || "Active",
          branch: clientData.branch || clientData.homeBranch || "Maxim Compound",
          tier: toCanonicalTier(clientData.tier || clientData.memberCategory || clientData.category),
        }
      });
    } catch (err: any) {
      console.error("[API /api/member/search-profile] Error:", err);
      return res.status(500).json({ error: err.message || "Failed to search member profile" });
    }
  });

  // ===============================================================
  // Member Portal: Link Client Profile (POST /api/member/link-profile)
  // ===============================================================
  app.post("/api/member/link-profile", requireAuth, async (req: any, res: any) => {
    try {
      const clientId = (req.body?.clientId || "").toString().trim();
      const memberId = (req.body?.memberId || "").toString().trim();
      if (!clientId && !memberId) {
        return res.status(400).json({ error: "clientId or memberId is required" });
      }

      const db = await getDbForRequest(req);
      const tenantId = await getTenantIdForRequest(req);
      const callerUid = req.user?.uid;

      let clientDoc: any = null;
      if (clientId) {
        const docSnap = await db.collection("clients").doc(clientId).get();
        if (docSnap.exists) {
          clientDoc = docSnap;
        }
      }

      if (!clientDoc && memberId) {
        clientDoc = await findClientDocByCodeOrId(db, memberId);
      }

      if (!clientDoc || !clientDoc.exists) {
        return res.status(404).json({ error: "Member profile not found" });
      }

      const clientData = clientDoc.data()!;
      if (clientData.portalUserId && clientData.portalUserId !== callerUid) {
        return res.status(409).json({ error: "This profile is already linked to another member account." });
      }

      const nowIso = new Date().toISOString();
      const effectiveMemberId = clientData.memberId || clientDoc.id;

      // 1. Update client document with portalUserId
      await clientDoc.ref.update({
        portalUserId: callerUid,
        authEmail: req.user?.email || clientData.email || "",
        updatedAt: nowIso
      });

      // 2. Ensure user document in tenant's users collection is updated
      await db.collection("users").doc(callerUid).set({
        uid: callerUid,
        name: clientData.name || req.user?.name || "Member",
        phone: clientData.phone || req.user?.phone_number || "",
        email: req.user?.email || clientData.email || "",
        role: "client",
        clientRecordId: effectiveMemberId,
        clientDocId: clientDoc.id,
        tenantId,
        updatedAt: nowIso
      }, { merge: true });

      return res.json({
        success: true,
        client: {
          id: clientDoc.id,
          ...clientData,
          portalUserId: callerUid,
          status: getEffectiveStatus(clientData) || clientData.status || "Active"
        }
      });
    } catch (err: any) {
      console.error("[API /api/member/link-profile] Error:", err);
      return res.status(500).json({ error: err.message || "Failed to link member profile" });
    }
  });

  // ===============================================================
  // Member Portal: Create Client Profile (POST /api/member/create-profile)
  // ===============================================================
  app.post("/api/member/create-profile", requireAuth, async (req: any, res: any) => {
    try {
      const name = (req.body?.name || "").toString().trim();
      const phone = (req.body?.phone || req.user?.phone_number || "").toString().trim();
      const branch = (req.body?.branch || "").toString().trim();

      if (!name) {
        return res.status(400).json({ error: "Full Name is required" });
      }

      const db = await getDbForRequest(req);
      const tenantId = await getTenantIdForRequest(req);
      const callerUid = req.user?.uid;

      // Generate atomic sequential numeric member ID via counters/clients with collision check
      let newMemberId = "";
      try {
        newMemberId = await allocateNextSequentialMemberId(db);
      } catch (err) {
        console.warn("[API /api/member/create-profile] Counter generation fallback:", err);
        newMemberId = String(Math.floor(10000 + Math.random() * 90000));
      }

      const nowIso = new Date().toISOString();
      const joinDate = nowIso.split("T")[0];
      const normalizedPhone = normalizeEgyptPhone(phone) || phone.replace(/\D/g, "");

      const newClientData: any = {
        name,
        memberId: newMemberId,
        phone: phone || "",
        normalized_phone: normalizedPhone || "",
        email: req.user?.email || "",
        status: "Active",
        joinDate,
        startDate: joinDate,
        branch: branch || "Maxim Compound",
        homeBranch: branch || "Maxim Compound",
        portalUserId: callerUid,
        points: 0,
        packages: [],
        source: "Member Portal Self-Registration",
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      // Add to clients collection
      const clientDocRef = await db.collection("clients").add(newClientData);

      // Create / update user document in users collection
      await db.collection("users").doc(callerUid).set({
        uid: callerUid,
        name,
        phone: phone || "",
        email: req.user?.email || "",
        role: "client",
        clientRecordId: newMemberId,
        clientDocId: clientDocRef.id,
        tenantId,
        updatedAt: nowIso,
      }, { merge: true });

      console.log(`[API /api/member/create-profile] Created member pass ${newMemberId} (${clientDocRef.id}) for user ${callerUid} on tenant ${tenantId}`);

      return res.json({
        success: true,
        client: {
          id: clientDocRef.id,
          ...newClientData,
        }
      });
    } catch (err: any) {
      console.error("[API /api/member/create-profile] Error:", err);
      return res.status(500).json({ error: err.message || "Failed to create member profile" });
    }
  });

  // Admin seeder for Strike Gym official weekly schedules (Maxim, Mivida, Impact)
  app.post("/api/admin/seed-strike-schedules", requireAuth, async (req, res) => {
    try {
      const hostname = getRequestHostname(req);
      const { config } = await getTenantInfoForHost(hostname);
      const tenantId = (config?.tenantId || '').toLowerCase();
      if (!tenantId.includes('strike') && tenantId !== '') {
        return res.status(403).json({ error: "This schedule seeder is exclusively for Strike Gym." });
      }

      // Check caller role
      const db = await getDbForRequest(req);
      const userRef = db.collection("users").doc(req.user?.uid || '');
      const userSnap = await userRef.get();
      const userData = userSnap.data();
      const role = userData?.role || '';
      if (!['admin', 'manager', 'super_admin', 'crm_admin'].includes(role) && req.user?.email !== PLATFORM_SUPER_ADMIN_EMAIL) {
        return res.status(403).json({ error: "Admin or Manager privileges required." });
      }

      const days = Number(req.body.days) || 60;
      const branchFilter = req.body.branch ? String(req.body.branch).toLowerCase() : undefined;

      const { generateStrikeClassesForDateRange } = await import('./src/constants/strikeSchedules.js');
      const classesToSeed = generateStrikeClassesForDateRange(new Date(), days, branchFilter as any);

      const chunkSize = 400;
      let count = 0;
      for (let i = 0; i < classesToSeed.length; i += chunkSize) {
        const chunk = classesToSeed.slice(i, i + chunkSize);
        const batch = db.batch();
        for (const item of chunk) {
          const docRef = db.collection('classSchedules').doc(item.id);
          batch.set(docRef, item, { merge: true });
        }
        await batch.commit();
        count += chunk.length;
      }

      return res.json({ success: true, count, message: `Successfully seeded ${count} class sessions across ${days} days.` });
    } catch (err: any) {
      console.error("[Seed Strike Schedules] Error:", err);
      return res.status(500).json({ error: err.message || "Failed to seed schedules" });
    }
  });

  // Fetch active coaches for member booking (both coaches collection and users with role='coach')
  app.get("/api/member/coaches", async (req, res) => {
    try {
      const db = await getDbForRequest(req);
      const coachesMap = new Map<string, any>();

      // 1. Check coaches collection
      try {
        const coachesSnap = await db.collection("coaches").get();
        coachesSnap.forEach(d => {
          const data = d.data();
          if (data.active !== false && data.status !== 'inactive') {
            coachesMap.set(d.id, {
              id: d.id,
              name: data.name || 'Coach',
              specialty: data.specialty || 'Personal Trainer',
              branch: data.branch || '',
              avatar: data.avatar || data.photoUrl || ''
            });
          }
        });
      } catch (e) {
        console.warn("[API /api/member/coaches] Warning reading coaches collection:", e);
      }

      // 2. Check users collection for coaches/trainers
      try {
        const usersSnap = await db.collection("users")
          .where("role", "in", ["coach", "trainer"])
          .get();
        usersSnap.forEach(d => {
          const data = d.data();
          if (data.status !== 'inactive' && data.active !== false) {
            const existing = Array.from(coachesMap.values()).find(c => c.name.toLowerCase() === (data.name || '').toLowerCase());
            if (!existing) {
              coachesMap.set(d.id, {
                id: d.id,
                name: data.name || 'Coach',
                specialty: data.specialty || 'Personal Trainer',
                branch: data.branch || '',
                avatar: data.avatar || data.photoUrl || ''
              });
            }
          }
        });
      } catch (e) {
        console.warn("[API /api/member/coaches] Warning reading users collection:", e);
      }

      return res.json(Array.from(coachesMap.values()));
    } catch (err: any) {
      console.error("[API /api/member/coaches] Error:", err);
      return res.status(500).json({ error: "Failed to fetch coaches" });
    }
  });

  // Server-authoritative endpoint for PT/Session booking
  app.post("/api/sessions/book", requireAuth, async (req, res) => {
    try {
      const { sessionData } = req.body;
      if (!sessionData || !sessionData.coachId || !sessionData.clientId || !sessionData.date || !sessionData.startTime || !sessionData.type) {
        return res.status(400).json({ error: "Missing required session fields" });
      }

      const db = await getDbForRequest(req);
      
      const newSessionRef = db.collection("sessions").doc();
      const coachRef = db.collection("coachSchedules").doc(sessionData.coachId);
      const clientRef = db.collection("clients").doc(sessionData.clientId);

      const existingSessionsQuery = db.collection("sessions")
        .where("coachId", "==", sessionData.coachId)
        .where("date", "==", sessionData.date)
        .where("startTime", "==", sessionData.startTime)
        .where("type", "==", sessionData.type)
        .where("status", "in", ["Scheduled", "Completed", "No Show"]);

      await db.runTransaction(async (transaction) => {
        const coachDoc = await transaction.get(coachRef);
        const clientDoc = await transaction.get(clientRef);
        const existingSnap = await transaction.get(existingSessionsQuery);

        if (!clientDoc.exists) throw new Error("Client not found");
        const client = clientDoc.data()!;
        const requesterDoc = await db.collection('users').doc(req.user?.uid || '').get();
        const requesterRole = requesterDoc.data()?.role || req.user?.role;
        const requesterIsStaff = isStaffRole(requesterRole);
        if (!requesterIsStaff) {
          const clientPortalUid = client.portalUserId;
          const isOwner = clientPortalUid === req.user?.uid || clientDoc.id === req.user?.uid || client.memberId === req.user?.uid;
          if (!isOwner) {
            throw new Error("Forbidden: You can only book sessions for your own profile.");
          }
        }

        // Standard default schedule if coach hasn't customized their schedule in portal yet
        const defaultDays: Record<string, any> = {
          monday:    { enabled: true, startTime: '09:00', endTime: '21:00', capacities: { '1-on-1': 1, Partner: 2, 'Small Group': 5, Class: 15, Nutrition: 1 } },
          tuesday:   { enabled: true, startTime: '09:00', endTime: '21:00', capacities: { '1-on-1': 1, Partner: 2, 'Small Group': 5, Class: 15, Nutrition: 1 } },
          wednesday: { enabled: true, startTime: '09:00', endTime: '21:00', capacities: { '1-on-1': 1, Partner: 2, 'Small Group': 5, Class: 15, Nutrition: 1 } },
          thursday:  { enabled: true, startTime: '09:00', endTime: '21:00', capacities: { '1-on-1': 1, Partner: 2, 'Small Group': 5, Class: 15, Nutrition: 1 } },
          friday:    { enabled: true, startTime: '09:00', endTime: '21:00', capacities: { '1-on-1': 1, Partner: 2, 'Small Group': 5, Class: 15, Nutrition: 1 } },
          saturday:  { enabled: true, startTime: '09:00', endTime: '21:00', capacities: { '1-on-1': 1, Partner: 2, 'Small Group': 5, Class: 15, Nutrition: 1 } },
          sunday:    { enabled: true, startTime: '09:00', endTime: '21:00', capacities: { '1-on-1': 1, Partner: 2, 'Small Group': 5, Class: 15, Nutrition: 1 } }
        };

        const coachSchedule = (coachDoc.exists && coachDoc.data()?.days) ? coachDoc.data()?.days : defaultDays;
        const dateObj = new Date(sessionData.date);
        const days = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'] as const;
        const dayOfWeek = days[dateObj.getDay()] as typeof days[number];
        
        const dayConfig = coachSchedule[dayOfWeek];
        if (!dayConfig || !dayConfig.enabled) {
          throw new Error("Coach is not available on this day");
        }

        const slotRule = dayConfig.slotRules?.[sessionData.startTime];
        const blockedSlots: string[] = Array.isArray(dayConfig.blockedSlots) ? dayConfig.blockedSlots : [];
        if (
          blockedSlots.includes(`${sessionData.startTime}-${sessionData.endTime}`) ||
          slotRule?.type === 'Break'
        ) {
          throw new Error("This time slot is marked as a coach break / unavailable");
        }

        if (slotRule) {
          if (slotRule.type && slotRule.type !== 'Any' && slotRule.type !== sessionData.type) {
            throw new Error(`Coach has dedicated the ${sessionData.startTime} slot to ${slotRule.type} sessions only`);
          }
        }

        const capacity = slotRule?.capacity ?? dayConfig.capacities?.[sessionData.type] ?? 0;
        if (capacity === 0) {
          throw new Error(`Coach does not offer ${sessionData.type} sessions on this day`);
        }

        if (existingSnap.docs.length >= capacity) {
          throw new Error(`This time slot is fully booked for ${sessionData.type} sessions`);
        }

        // Fallback guardrail: check client membership status
        const effectiveStatus = getEffectiveClientStatus(client);
        if (effectiveStatus === 'Expired') {
          throw new Error("Your membership has expired. Please renew your package to book sessions.");
        }
        if (effectiveStatus === 'Frozen' || effectiveStatus === 'Suspended') {
          throw new Error(`Your membership is currently ${effectiveStatus.toLowerCase()}. Please contact the front desk.`);
        }

        // Branch check if branch is specified on session (RBAC: Adults have unrestricted multi-branch access)
        if (sessionData.branch) {
          const clientBranch = client.branch || client.branchId || client.homeBranch || '';
          const clientCategory = client.memberCategory || client.category || 'Adults';
          const hasMultiBranch = Boolean(client.has_multi_branch_access || client.isMultiBranch);
          if (!isSessionBranchAllowed(sessionData.branch, clientBranch, hasMultiBranch, clientCategory)) {
            throw new Error(`Your registered facility (${clientBranch || 'Home Facility'}) cannot book sessions at ${sessionData.branch}.`);
          }
        }
        
        // -- ENTITLEMENT ENGINE INTEGRATION --
        const entQuery = db.collection("entitlements")
          .where("memberId", "==", sessionData.clientId)
          .where("status", "==", "active");
        
        const entSnap = await transaction.get(entQuery);
        let validEnt: any = null;
        let validEntRef: any = null;
        
        const now = new Date().getTime();
        for (const d of entSnap.docs) {
          const entData = d.data();
          if (entData.type !== 'pt' && entData.type !== 'all') continue;
          if (entData.validUntil && toEndOfDayMs(entData.validUntil) < now) continue;
          if (entData.sessionsTotal !== 'unlimited' && entData.sessionsUsed >= entData.sessionsTotal) continue;
          
          validEnt = entData;
          validEntRef = d.ref;
          break;
        }

        if (validEnt) {
          // Deduct session
          if (validEnt.sessionsTotal !== 'unlimited') {
            transaction.update(validEntRef, {
              sessionsUsed: validEnt.sessionsUsed + 1
            });
          }

          // Record adjustment
          const adjRef = db.collection(`entitlements/${validEntRef.id}/adjustments`).doc();
          transaction.set(adjRef, {
            entitlementId: validEntRef.id,
            type: 'deduct',
            amount: 1,
            reason: `Booked PT Session on ${sessionData.date}`,
            performedBy: sessionData.clientId,
            createdAt: new Date().toISOString()
          });
        } else {
          // Fallback for Strike tenant or direct client packages
          const packages: any[] = Array.isArray(client.packages) ? [...client.packages] : [];
          let ptDeducted = false;

          for (let i = 0; i < packages.length; i++) {
            const pkg = packages[i];
            const pkgStatus = (pkg.status || '').toLowerCase();
            if (pkgStatus === 'expired' || pkgStatus === 'inactive' || pkgStatus === 'cancelled') continue;
            if (pkg.endDate && toEndOfDayMs(pkg.endDate) < now) continue;
            
            const isPtPkg = pkg.type === 'pt' || pkg.isPT === true || 
              (pkg.name || '').toLowerCase().includes('pt') || 
              (pkg.packageName || '').toLowerCase().includes('pt') || 
              (pkg.name || '').toLowerCase().includes('private') || 
              (pkg.packageName || '').toLowerCase().includes('private');
            if (isPtPkg) {
              if (pkg.sessionsTotal !== 'unlimited' && pkg.sessionsRemaining !== undefined && pkg.sessionsRemaining <= 0) continue;
              if (pkg.sessionsRemaining !== undefined && pkg.sessionsTotal !== 'unlimited') {
                pkg.sessionsRemaining = Math.max(0, pkg.sessionsRemaining - 1);
                pkg.usedSessions = (pkg.usedSessions || 0) + 1;
              }
              ptDeducted = true;
              break;
            }
          }

          const rawPtRemaining = client.ptSessionsRemaining ?? client.sessionsRemaining;
          const hasPtSessions = typeof rawPtRemaining === 'number' && rawPtRemaining > 0;
          const isUnlimitedPt = client.membershipType === 'unlimited_pt';

          if (!ptDeducted && !hasPtSessions && !isUnlimitedPt) {
            throw new Error("No active PT entitlement or private training package with remaining sessions found.");
          }

          const newPtRemaining = typeof rawPtRemaining === 'number' ? Math.max(0, rawPtRemaining - 1) : rawPtRemaining;
          const newSessionsRemaining = typeof client.sessionsRemaining === 'number' ? Math.max(0, client.sessionsRemaining - 1) : client.sessionsRemaining;
          const newUsedSessions = (client.usedSessions || 0) + 1;

          transaction.update(clientRef, {
            packages,
            ptSessionsRemaining: newPtRemaining,
            sessionsRemaining: newSessionsRemaining,
            usedSessions: newUsedSessions,
            updatedAt: new Date().toISOString()
          });
        }

        const newSession = {
          ...sessionData,
          coachId: sessionData.coachId,
          trainerId: sessionData.coachId, // Ensure backwards compatibility for legacy components
          status: 'Scheduled',
          deductedOnBook: true,
          entitlementId: validEntRef?.id || null,
          createdAt: new Date().toISOString()
        };
        transaction.set(newSessionRef, newSession);
        
        transaction.set(db.collection("auditLogs").doc(), {
          action: "CREATE",
          entityType: "SESSION",
          entityId: newSessionRef.id,
          details: `Booked ${sessionData.type} session for ${sessionData.date} at ${sessionData.startTime}`,
          timestamp: new Date().toISOString(),
          userId: req.user?.uid || "system",
          userName: req.user?.email || "System API"
        });
      });

      return res.json({ success: true, sessionId: newSessionRef.id });
    } catch (err: any) {
      console.error("[Sessions Book] Error:", err);
      return res.status(500).json({ error: err.message || "Failed to process booking" });
    }
  });

  // Server-authoritative endpoint for PT/Session cancellation
  app.post("/api/sessions/cancel", requireAuth, async (req, res) => {
    try {
      const { sessionId } = req.body;
      if (!sessionId) {
        return res.status(400).json({ error: "Missing sessionId" });
      }

      const db = await getDbForRequest(req);
      const sessionRef = db.collection("sessions").doc(sessionId);
      
      await db.runTransaction(async (transaction) => {
        const sessionDoc = await transaction.get(sessionRef);
        if (!sessionDoc.exists) throw new Error("Session not found");
        const session = sessionDoc.data()!;
        if (session.status !== 'Scheduled') {
          throw new Error(`Cannot cancel a session with status ${session.status}`);
        }

        const clientRef = db.collection("clients").doc(session.clientId);
        const clientDoc = await transaction.get(clientRef);
        const entRef = session.entitlementId ? db.collection("entitlements").doc(session.entitlementId) : null;
        const entDoc = entRef ? await transaction.get(entRef) : null;

        const sessionStartMs = parseSessionStartMs(session.date, session.time || session.startTime, session.startTimeIso);
        const isLateCancel = !isNaN(sessionStartMs) && (sessionStartMs - Date.now() < 12 * 60 * 60 * 1000);

        if (!isLateCancel) {
          if (entDoc && entDoc.exists && entRef) {
            const entData = entDoc.data()!;
            if (entData.sessionsTotal !== 'unlimited' && typeof entData.sessionsUsed === 'number') {
              transaction.update(entRef, {
                sessionsUsed: Math.max(0, entData.sessionsUsed - 1)
              });
            }
          } else if (clientDoc.exists) {
            const client = clientDoc.data()!;
            const updateData: any = {};

            if (session.packageId && client.packages) {
              const packagesCopy = [...client.packages];
              const pkgIdx = packagesCopy.findIndex((p: any) => p.id === session.packageId);
              if (pkgIdx !== -1) {
                if (typeof packagesCopy[pkgIdx].sessionsRemaining === 'number') {
                  packagesCopy[pkgIdx].sessionsRemaining += 1;
                  updateData.packages = packagesCopy;
                }
              }
            } else if (typeof client.sessionsRemaining === 'number') {
              updateData.sessionsRemaining = client.sessionsRemaining + 1;
            }

            if (typeof client.ptSessionsRemaining === 'number') {
              updateData.ptSessionsRemaining = client.ptSessionsRemaining + 1;
            }
            if (typeof client.usedSessions === 'number') {
              updateData.usedSessions = Math.max(0, client.usedSessions - 1);
            }

            if (Object.keys(updateData).length > 0) {
              transaction.update(clientRef, updateData);
            }
          }
        }

        transaction.update(sessionRef, isLateCancel
          ? { status: 'Cancelled', forfeitedLateCancel: true }
          : { status: 'Cancelled' }
        );

        transaction.set(db.collection("auditLogs").doc(), {
          action: "UPDATE",
          entityType: "SESSION",
          entityId: sessionId,
          details: isLateCancel
            ? `Cancelled session (<12h notice, token forfeited)`
            : `Cancelled session and refunded to package`,
          timestamp: new Date().toISOString(),
          userId: req.user?.uid || "system",
          userName: req.user?.email || "System API"
        });
      });

      return res.json({ success: true, message: "Session cancelled" });
    } catch (err: any) {
      console.error("[Sessions Cancel] Error:", err);
      return res.status(500).json({ error: err.message || "Failed to cancel session" });
    }
  });

  // Server-authoritative endpoint for PT/Session reschedule
  app.post("/api/sessions/reschedule", requireAuth, async (req, res) => {
    try {
      const { sessionId, newDate, newStartTime, newEndTime } = req.body;
      if (!sessionId || !newDate || !newStartTime || !newEndTime) {
        return res.status(400).json({ error: "Missing required fields" });
      }

      const db = await getDbForRequest(req);
      const sessionRef = db.collection("sessions").doc(sessionId);
      
      await db.runTransaction(async (transaction) => {
        const sessionDoc = await transaction.get(sessionRef);
        if (!sessionDoc.exists) throw new Error("Session not found");
        const session = sessionDoc.data()!;
        if (session.status !== 'Scheduled') {
          throw new Error(`Cannot reschedule a session with status ${session.status}`);
        }

        const coachRef = db.collection("coachSchedules").doc(session.coachId);
        const coachDoc = await transaction.get(coachRef);
        if (!coachDoc.exists) throw new Error("Coach schedule not found");

        const existingSessionsQuery = db.collection("sessions")
          .where("coachId", "==", session.coachId)
          .where("date", "==", newDate)
          .where("startTime", "==", newStartTime)
          .where("type", "==", session.type)
          .where("status", "in", ["Scheduled", "Completed", "No Show"]);

        const existingSnap = await transaction.get(existingSessionsQuery);

        const coachSchedule = coachDoc.data()?.days || {};
        const dateObj = new Date(newDate);
        const days = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'] as const;
        const dayOfWeek = days[dateObj.getDay()] as typeof days[number];
        
        const dayConfig = coachSchedule[dayOfWeek];
        if (!dayConfig || !dayConfig.enabled) {
          throw new Error("Coach is not available on this day");
        }

        const slotRule = dayConfig.slotRules?.[newStartTime];
        const blockedSlots: string[] = Array.isArray(dayConfig.blockedSlots) ? dayConfig.blockedSlots : [];
        if (
          blockedSlots.includes(`${newStartTime}-${newEndTime}`) ||
          slotRule?.type === 'Break'
        ) {
          throw new Error("This time slot is marked as a coach break / unavailable");
        }

        if (slotRule) {
          if (slotRule.type && slotRule.type !== 'Any' && slotRule.type !== session.type) {
            throw new Error(`Coach has dedicated the ${newStartTime} slot to ${slotRule.type} sessions only`);
          }
        }

        const capacity = slotRule?.capacity ?? dayConfig.capacities?.[session.type] ?? 0;
        if (capacity === 0) {
          throw new Error(`Coach does not offer ${session.type} sessions on this day`);
        }

        if (existingSnap.docs.length >= capacity) {
          throw new Error(`This time slot is fully booked for ${session.type} sessions`);
        }

        transaction.update(sessionRef, {
           date: newDate,
           startTime: newStartTime,
           endTime: newEndTime,
           status: 'Scheduled'
        });

        transaction.set(db.collection("auditLogs").doc(), {
          action: "UPDATE",
          entityType: "SESSION",
          entityId: sessionId,
          details: `Rescheduled session from ${session.date} ${session.startTime} to ${newDate} ${newStartTime}`,
          timestamp: new Date().toISOString(),
          userId: req.user?.uid || "system",
          userName: req.user?.email || "System API"
        });
      });

      return res.json({ success: true, message: "Session rescheduled" });
    } catch (err: any) {
      console.error("[Sessions Reschedule] Error:", err);
      return res.status(500).json({ error: err.message || "Failed to reschedule session" });
    }
  });

  // --- Admin Requests API ---
  app.post("/api/requests/freeze", requireAuth, async (req, res) => {
    try {
      const { requestId } = req.body;
      const db = await getDbForRequest(req);
      
      await db.runTransaction(async (transaction: any) => {
        const reqRef = db.collection("bookingRequests").doc(requestId);
        const reqSnap = await transaction.get(reqRef);
        if (!reqSnap.exists) throw new Error("Request not found");
        
        const reqData = reqSnap.data() as any;
        if (reqData.status !== "Pending" || reqData.type !== "freeze") {
          throw new Error("Invalid or already processed request");
        }
        
        const clientId = reqData.clientId;
        const packageId = reqData.packageId;
        
        const clientRef = db.collection("clients").doc(clientId);
        const clientSnap = await transaction.get(clientRef);
        if (!clientSnap.exists) throw new Error("Client not found");
        
        const clientData = clientSnap.data() as any;
        let packages = clientData.packages || [];
        const pkgIndex = packages.findIndex((p: any) => p.id === packageId);
        
        if (pkgIndex === -1) throw new Error("Package not found on client");
        
        const pkg = packages[pkgIndex];
        if (pkg.status !== "Active") throw new Error("Can only freeze active packages");
        
        // Add 7 days to endDate (or custom requested days)
        const daysToAdd = reqData.days || 7;
        if (pkg.endDate) {
          const endDateObj = new Date(pkg.endDate);
          endDateObj.setDate(endDateObj.getDate() + daysToAdd);
          pkg.endDate = endDateObj.toISOString();
        }
        
        pkg.freezeCount = (pkg.freezeCount || 0) + 1;
        pkg.freezeDaysUsed = (Number(pkg.freezeDaysUsed) || 0) + daysToAdd;
        packages[pkgIndex] = pkg;

        const clientUpdates: Record<string, any> = { packages };
        if (clientData.membershipExpiry) {
          const mExp = new Date(clientData.membershipExpiry);
          mExp.setDate(mExp.getDate() + daysToAdd);
          clientUpdates.membershipExpiry = mExp.toISOString();
          const todayMs = Date.now();
          clientUpdates.daysRemaining = Math.max(0, Math.ceil((mExp.getTime() - todayMs) / (1000 * 60 * 60 * 24)));
        }
        const curFreezeUsed = Number(clientData.freezeDaysUsed || 0);
        const curFreezeRem = Number(clientData.freezeDaysRemaining ?? clientData.freezeAllowanceDays ?? 30);
        clientUpdates.freezeDaysUsed = curFreezeUsed + daysToAdd;
        clientUpdates.freezeDaysRemaining = Math.max(0, curFreezeRem - daysToAdd);
        clientUpdates.freezeCoins = clientUpdates.freezeDaysRemaining;
        
        transaction.update(clientRef, clientUpdates);
        transaction.update(reqRef, { status: "Approved", updatedAt: new Date().toISOString() });
      });
      
      return res.json({ success: true, message: "Package frozen for 7 days" });
    } catch (err: any) {
      console.error("[Requests Freeze] Error:", err);
      return res.status(500).json({ error: err.message || "Failed to process freeze" });
    }
  });

  app.post("/api/requests/assessment/assign", requireAuth, async (req, res) => {
    try {
      const { requestId, coachId } = req.body;
      const db = await getDbForRequest(req);
      
      const reqRef = db.collection("assessments").doc(requestId);
      await reqRef.update({
        assignedCoachId: coachId,
        status: "Assigned",
        updatedAt: new Date().toISOString()
      });
      
      return res.json({ success: true, message: "Assessment assigned to coach" });
    } catch (err: any) {
      console.error("[Assessment Assign] Error:", err);
      return res.status(500).json({ error: err.message || "Failed to assign assessment" });
    }
  });

  // --- Member Guest Invitations API (Authoritative Quota Deduction) ---
  app.post("/api/member/guest-invite", requireAuth, async (req: any, res: any) => {
    try {
      const db = await getDbForRequest(req);
      const { guestName, guestPhone, clientId: targetClientId, visitDate } = req.body;

      if (!guestName || !guestPhone) {
        return res.status(400).json({ error: "Guest name and phone number are required." });
      }

      let clientId = targetClientId;
      if (!clientId) {
        const userDoc = await db.collection("users").doc(req.user.uid).get();
        if (userDoc.exists) {
          const uData = userDoc.data() || {};
          clientId = uData.clientDocId || uData.clientRecordId;
        }
        if (!clientId) {
          const clientQuery = await db.collection("clients").where("portalUserId", "==", req.user.uid).limit(1).get();
          if (!clientQuery.empty) {
            clientId = clientQuery.docs[0]?.id;
          }
        }
      }

      if (!clientId) {
        return res.status(404).json({ error: "Member profile not found." });
      }

      const clientRef = db.collection("clients").doc(clientId);
      const clientSnap = await clientRef.get();
      if (!clientSnap.exists) {
        return res.status(404).json({ error: "Member profile not found." });
      }

      const clientData = clientSnap.data() || {};

      const userRole = (req.user as any)?.role || "client";
      const isStaffCaller = ["admin", "manager", "crm_admin", "super_admin", "staff", "receptionist", "frontdesk"].includes(userRole);
      if (!isStaffCaller && clientData.portalUserId && clientData.portalUserId !== req.user.uid) {
        return res.status(403).json({ error: "Unauthorized to issue guest invites for this member." });
      }

      const invitationsTotal = Number(clientData.invitationsTotal ?? clientData.guestInvitations ?? 3);
      let currentRemaining: number;
      if (typeof clientData.guestInvitesRemaining === "number") {
        currentRemaining = clientData.guestInvitesRemaining;
      } else if (typeof clientData.invitationsRemaining === "number") {
        currentRemaining = clientData.invitationsRemaining;
      } else {
        const used = Number(clientData.invitationsUsed ?? 0);
        currentRemaining = Math.max(0, invitationsTotal - used);
      }

      if (currentRemaining <= 0) {
        return res.status(400).json({
          error: "No guest invitations remaining in member's package.",
          remaining: 0,
          total: invitationsTotal,
        });
      }

      const newRemaining = Math.max(0, currentRemaining - 1);
      const currentUsed = Number(clientData.invitationsUsed ?? 0);
      const newUsed = currentUsed + 1;

      const tenantId = (req.headers["x-tenant-id"] as string) || "";
      const prefix = tenantId.toLowerCase().includes("strike") ? "ST" : "INV";
      const randDigits = Math.floor(100000 + Math.random() * 900000).toString();
      const inviteCode = `${prefix}-${randDigits}`;

      const nowIso = new Date().toISOString();
      const invitePayload: Record<string, any> = {
        hostClientId: clientId,
        hostId: clientId,
        hostMemberId: clientData.memberId || clientData.legacyMemberId || "",
        hostName: clientData.name || "",
        guestName: guestName.trim(),
        guestPhone: guestPhone.trim(),
        inviteCode,
        status: "Pending",
        createdAt: nowIso,
        branch: clientData.branch || clientData.homeBranch || "MAIN",
      };

      if (visitDate) {
        invitePayload.attendanceDate = new Date(`${visitDate}T12:00:00`).toISOString();
      }

      const inviteRef = db.collection("guestInvites").doc();
      const auditRef = db.collection("auditLogs").doc();

      const batch = db.batch();
      batch.set(inviteRef, invitePayload);

      const clientUpdates: Record<string, any> = {
        guestInvitesRemaining: newRemaining,
        invitationsRemaining: newRemaining,
        invitationsUsed: newUsed,
        invitationsTotal: Math.max(invitationsTotal, newRemaining + newUsed),
        updatedAt: nowIso,
      };

      if (Array.isArray(clientData.packages)) {
        clientUpdates.packages = clientData.packages.map((p: any) => {
          if (p.status === "Active" && (p.guestInvitationsRemaining !== undefined || p.guestInvitations !== undefined)) {
            return {
              ...p,
              guestInvitationsRemaining: Math.max(0, (Number(p.guestInvitationsRemaining ?? p.guestInvitations ?? 3)) - 1),
              guestInvitationsUsed: (Number(p.guestInvitationsUsed) || 0) + 1,
            };
          }
          return p;
        });
      }

      batch.update(clientRef, clientUpdates);

      batch.set(auditRef, {
        action: "CREATE",
        entityType: "CLIENT",
        entityId: clientId,
        details: `Guest invite issued for "${guestName.trim()}" (${guestPhone.trim()}) under ${clientData.name} (Code: ${inviteCode}). Remaining quota: ${newRemaining}/${invitationsTotal}`,
        timestamp: nowIso,
        userId: req.user.uid,
        userName: clientData.name || "Member",
      });

      await batch.commit();

      return res.json({
        success: true,
        invite: { id: inviteRef.id, ...invitePayload },
        inviteCode,
        remaining: newRemaining,
        total: invitationsTotal,
        used: newUsed,
      });
    } catch (err: any) {
      console.error("[Guest Invite API] Error:", err);
      return res.status(500).json({ error: err.message || "Failed to create guest invitation." });
    }
  });

  // --- Member Assessment Request API ---
  app.post("/api/member/assessment", requireAuth, async (req: any, res: any) => {
    try {
      const db = await getDbForRequest(req);
      const {
        clientId: targetClientId,
        clientName: rawClientName,
        fullName,
        phone,
        email,
        membershipId,
        timePeriod,
        preferredHour,
        ageGroup,
        membershipType,
        notes,
        injuries,
        goals,
        hasCoachPreference,
        preferredCoachId,
        preferredCoachName,
        coachName: rawCoachName,
        referralSource,
        source,
      } = req.body;

      const clientName = (rawClientName || fullName || "").trim();
      const coachName = (rawCoachName || preferredCoachName || "").trim();

      if (!clientName || !phone) {
        return res.status(400).json({ error: "Client name and phone number are required." });
      }

      let clientId = targetClientId;
      if (!clientId) {
        const userDoc = await db.collection("users").doc(req.user.uid).get();
        if (userDoc.exists) {
          const uData = userDoc.data() || {};
          clientId = uData.clientDocId || uData.clientRecordId;
        }
        if (!clientId) {
          const q = await db.collection("clients").where("portalUserId", "==", req.user.uid).limit(1).get();
          if (!q.empty) clientId = q.docs[0]?.id;
        }
      }

      let freePtRemaining = 0;
      let hasPaidPt = false;
      let resolvedMemberId = membershipId || "Guest";

      if (clientId && clientId !== "guest") {
        const cSnap = await db.collection("clients").doc(clientId).get();
        if (cSnap.exists) {
          const cData = cSnap.data() || {};
          resolvedMemberId = cData.memberId || cData.legacyMemberId || membershipId || "Guest";
          const freePtCount = Number(cData.freePtSessionsTotal || 0);
          const freePtUsed = Number(cData.freePtSessionsUsed || 0);
          freePtRemaining = Math.max(0, freePtCount - freePtUsed);
          hasPaidPt = (Number(cData.paidPtSessionsRemaining) || Number(cData.ptSessionsRemaining) || 0) > 0;
        }
      }

      const tenantId = await getTenantIdForRequest(req);
      const isInzan = tenantId === 'inzanathletics' || tenantId.includes('inzan');

      const nowIso = new Date().toISOString();
      const assessmentData: Record<string, any> = {
        clientId: clientId || "guest",
        portalUserId: req.user.uid,
        clientName,
        phone: phone.trim(),
        email: (email || "").trim(),
        membershipId: String(resolvedMemberId).trim(),
        timePeriod: timePeriod || "Morning [8AM - 4PM]",
        preferredHour: preferredHour || "10:00 AM",
        ageGroup: ageGroup || "21 to 30",
        membershipType: membershipType || "1 Month",
        notes: notes?.trim() || "",
        injuries: injuries?.trim() || notes?.trim() || "",
        goals: goals?.trim() || "",
        hasCoachPreference: Boolean(hasCoachPreference),
        preferredCoachId: preferredCoachId && preferredCoachId !== "any" ? preferredCoachId : null,
        preferredCoachName: coachName || "Any Coach",
        coachName: coachName || null,
        referralSource: referralSource || "Floor Service",
        assignedCoachId: isInzan ? null : (preferredCoachId && preferredCoachId !== "any" ? preferredCoachId : null),
        assignedCoachName: isInzan ? null : (hasCoachPreference ? (coachName || null) : null),
        routedTo: isInzan ? "fitness_manager" : "coach",
        triageStatus: isInzan ? "AwaitingFitnessManager" : "Assigned",
        status: "Pending",
        source: source || "member_app",
        tenantId: tenantId || "inzanathletics",
        freePtSessionsRemaining: freePtRemaining,
        hasPaidPtPackage: hasPaidPt,
        ptEntitlementSummary: hasPaidPt
          ? "Paid PT Package Active"
          : freePtRemaining > 0
          ? `${freePtRemaining} Free PT Sessions Available`
          : "No PT Package — Awaiting Payment",
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      const asmntRef = await db.collection("assessments").add(assessmentData);

      if (isInzan && clientId && clientId !== "guest") {
        await db.collection("clients").doc(clientId).set({
          ptAssessmentStatus: "PendingFitnessManager",
          ptAssessmentRequestedAt: nowIso,
          ...(email ? { email: String(email).trim() } : {}),
        }, { merge: true });
      }

      await db.collection("auditLogs").add({
        action: "CREATE",
        entityType: "ASSESSMENT",
        entityId: asmntRef.id,
        details: `PT Assessment requested for ${clientName} (${phone.trim()}${email ? `, ${email.trim()}` : ""}) - Preferred Coach: ${coachName || "Any Coach"}`,
        timestamp: nowIso,
        userId: req.user.uid,
        userName: clientName,
      });

      return res.json({ success: true, id: asmntRef.id });
    } catch (err: any) {
      console.error("[Assessment Request API] Error:", err);
      return res.status(500).json({ error: err.message || "Failed to submit assessment request." });
    }
  });

  // --- Public Website Assessment & Catalog API (CORS-enabled for inzanathletics.com) ---
  const PUBLIC_INZAN_ORIGINS = new Set([
    "https://inzanathletics.com",
    "https://www.inzanathletics.com",
    "https://admin.inzanathletics.com",
    "https://inzan-landing.pages.dev",
    "https://inzan-crm.pages.dev",
  ]);
  const setPublicInzanCors = (req: express.Request, res: express.Response) => {
    const reqOrigin = String(req.headers.origin || "");
    const isAllowed =
      PUBLIC_INZAN_ORIGINS.has(reqOrigin) ||
      /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(reqOrigin);
    res.setHeader("Access-Control-Allow-Origin", isAllowed ? reqOrigin : "https://inzanathletics.com");
    res.vary("Origin");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, x-tenant-id");
  };

  app.options("/api/public/assessment", (req, res) => {
    setPublicInzanCors(req, res);
    return res.status(204).end();
  });

  app.post("/api/public/assessment", async (req: any, res: any) => {
    setPublicInzanCors(req, res);
    try {
      const db = getDbForTenant("inzanathletics");
      const {
        fullName,
        clientName: rawClientName,
        phone,
        email,
        membershipId,
        timePeriod,
        preferredHour,
        ageGroup,
        membershipType,
        notes,
        injuries,
        goals,
        hasCoachPreference,
        preferredCoachId,
        preferredCoachName,
        coachName: rawCoachName,
        referralSource,
      } = req.body || {};

      const clientName = String(rawClientName || fullName || "").trim();
      const cleanPhone = String(phone || "").trim();
      const cleanEmail = String(email || "").trim();
      const coachName = String(rawCoachName || preferredCoachName || "").trim();

      if (!clientName || !cleanPhone || !cleanEmail) {
        return res.status(400).json({ error: "Full name, phone number, and email address are required." });
      }

      // Check if an existing member/lead matches by phone or membershipId
      let matchedClientId = "guest";
      let resolvedMemberId = String(membershipId || "Guest").trim() || "Guest";
      let freePtRemaining = 0;
      let hasPaidPt = false;

      if (resolvedMemberId && resolvedMemberId.toLowerCase() !== "guest") {
        const mSnap = await db.collection("clients").where("memberId", "==", resolvedMemberId).limit(1).get();
        if (!mSnap.empty && mSnap.docs[0]) {
          const docSnap = mSnap.docs[0];
          matchedClientId = docSnap.id;
          const cData = docSnap.data() || {};
          const freePtCount = Number(cData.freePtSessionsTotal || 0);
          const freePtUsed = Number(cData.freePtSessionsUsed || 0);
          freePtRemaining = Math.max(0, freePtCount - freePtUsed);
          hasPaidPt = (Number(cData.paidPtSessionsRemaining) || Number(cData.ptSessionsRemaining) || 0) > 0;
        }
      }

      const nowIso = new Date().toISOString();
      const assessmentData: Record<string, any> = {
        clientId: matchedClientId,
        clientName,
        phone: cleanPhone,
        email: cleanEmail,
        membershipId: resolvedMemberId,
        timePeriod: timePeriod || "Morning [8AM - 4PM]",
        preferredHour: preferredHour || "10:00 AM",
        ageGroup: ageGroup || "21 to 30",
        membershipType: membershipType || "Guest",
        notes: String(notes || "").trim(),
        injuries: String(injuries || notes || "").trim(),
        goals: String(goals || "").trim(),
        hasCoachPreference: Boolean(hasCoachPreference),
        preferredCoachId: preferredCoachId && preferredCoachId !== "any" ? preferredCoachId : null,
        preferredCoachName: Boolean(hasCoachPreference) ? (coachName || "Any Coach") : "Any Coach",
        coachName: Boolean(hasCoachPreference) ? (coachName || null) : null,
        referralSource: referralSource || "Social Media",
        assignedCoachId: null,
        assignedCoachName: null,
        routedTo: "fitness_manager",
        triageStatus: "AwaitingFitnessManager",
        status: "Pending",
        source: "website",
        tenantId: "inzanathletics",
        freePtSessionsRemaining: freePtRemaining,
        hasPaidPtPackage: hasPaidPt,
        ptEntitlementSummary: hasPaidPt
          ? "Paid PT Package Active"
          : freePtRemaining > 0
          ? `${freePtRemaining} Free PT Sessions Available`
          : "Website Booking — Complimentary Assessment",
        preferredDate: timePeriod || "Morning [8AM - 4PM]",
        preferredTime: preferredHour || "10:00 AM",
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      const asmntRef = await db.collection("assessments").add(assessmentData);

      await db.collection("auditLogs").add({
        action: "CREATE",
        entityType: "ASSESSMENT",
        entityId: asmntRef.id,
        details: `[Website] PT Assessment requested for ${clientName} (${cleanPhone}, ${cleanEmail}) - Preferred Coach: ${coachName || "Any Coach"}`,
        timestamp: nowIso,
        userId: "website_public",
        userName: clientName,
      });

      return res.json({ success: true, id: asmntRef.id });
    } catch (err: any) {
      console.error("[Public Assessment API] Error:", err);
      return res.status(500).json({ error: err.message || "Failed to submit assessment request." });
    }
  });

  const INZAN_CATALOG_TTL_MS = 5 * 60 * 1000;
  let inzanCatalogCache: { payload: any; expiresAt: number } | null = null;

  app.options("/api/public/inzan-catalog", (req, res) => {
    setPublicInzanCors(req, res);
    return res.status(204).end();
  });

  app.get("/api/public/inzan-catalog", async (req: any, res: any) => {
    setPublicInzanCors(req, res);
    try {
      if (req.query?.refresh !== '1' && inzanCatalogCache && Date.now() < inzanCatalogCache.expiresAt) {
        return res.json(inzanCatalogCache.payload);
      }

      const db = getDbForTenant("inzanathletics");
      const [pkgSnap, coachSnap, schedSnap] = await Promise.all([
        db.collection("packages").get(),
        db.collection("coaches").get(),
        db.collection("classSchedules").get(),
      ]);

      const packages = pkgSnap.docs
        .map((d) => ({ id: d.id, ...d.data() } as any))
        .filter((p) => !p.deleted_at && p.status !== "inactive");

      const coaches = coachSnap.docs
        .map((d) => ({ id: d.id, ...d.data() } as any))
        .filter((c) => c.active === true && c.status !== "Inactive" && c.status !== "inactive");

      const classSchedules = schedSnap.docs
        .map((d) => ({ id: d.id, ...d.data() } as any))
        .filter((s) => s.status !== "cancelled");

      const payload = { packages, coaches, classSchedules };
      inzanCatalogCache = { payload, expiresAt: Date.now() + INZAN_CATALOG_TTL_MS };
      return res.json(payload);
    } catch (err: any) {
      console.error("[Public Inzan Catalog API] Error:", err);
      return res.status(500).json({ error: err.message || "Failed to load catalog." });
    }
  });

  // Push-notification relay to the Expo push API.
  // Authenticated via requireAuth: previously this was an unauthenticated open relay,
  // so anyone could push arbitrary payloads (including a "url" deep-link field) to any
  // staff/member device token. Requiring a valid Firebase ID token ensures only signed-in
  // users can trigger notifications, and the mobile app's deep-link validation guards the
  // payload regardless.
  app.post("/api/proxy-push", requireAuth, async (req, res) => {
    try {
      let messages: any[] | null = Array.isArray(req.body?.messages) ? req.body.messages : null;
      if (!messages && req.body?.userId && req.body?.title) {
        const db = await getDbForRequest(req);
        const uid = String(req.body.userId).trim();
        const [uSnap, cSnap] = await Promise.all([
          db.collection("users").doc(uid).get().catch(() => null),
          db.collection("clients").doc(uid).get().catch(() => null),
        ]);
        const tokens = Array.from(
          new Set(
            [uSnap?.data()?.expoPushToken, cSnap?.data()?.expoPushToken].filter(
              (t): t is string => typeof t === "string" && t.startsWith("ExponentPushToken")
            )
          )
        );
        if (tokens.length === 0) {
          return res.json({ data: [], skipped: true });
        }
        messages = tokens.map((to) => ({
          to,
          title: String(req.body.title),
          body: String(req.body.body || ""),
          sound: "default",
          priority: "high",
          data: req.body.data || {},
        }));
      }

      if (!messages || !Array.isArray(messages)) {
        return res.status(400).json({ error: "Missing or invalid 'messages' array in request body." });
      }
      if (messages.length > 100) {
        return res.status(400).json({ error: "Too many messages in a single request (max 100)." });
      }

      // Expo accepts either a single message object or an array; normalize to array.
      const payload = JSON.stringify(messages.map((message: any) => ({
        priority: "high",
        sound: "default",
        channelId: "member-alerts",
        interruptionLevel: "active",
        ...message,
        data: {
          ...(message.data || {}),
          channelId: message.channelId || "member-alerts",
          sound: message.sound || "default",
        },
      })));

      const response = await fetch("https://exp.host/--/api/v2/push/send", {
        method: "POST",
        headers: {
          "Accept": "application/json",
          "Accept-encoding": "gzip, deflate",
          "Content-Type": "application/json",
        },
        body: payload,
      });

      const resData = await response.json();
      return res.status(response.status).json(resData);
    } catch (err: any) {
      console.error("[Push Proxy] Error forwarding push request:", err);
      return res.status(500).json({ error: err.message || "Failed to forward push request." });
    }
  });

  // Dynamic tenant-aware Web App Manifest (for Android Chrome & iOS Safari "Add to Home Screen")
  app.get(["/manifest.webmanifest", "/manifest.json"], async (req, res) => {
    try {
      const hostname = getRequestHostname(req);
      const normalizedHost = hostname.toLowerCase();
      const queryTenant = String(req.query.tenant || "").toLowerCase();
      let { config } = await getTenantInfoForHost(normalizedHost);
      const isTenantInzan =
        config?.tenantId === "inzanathletics" ||
        normalizedHost.includes("inzan") ||
        queryTenant.includes("inzan");

      const appName = isTenantInzan ? "INZAN Athletics" : "Strike Boxing Club";
      const shortName = isTenantInzan ? "INZAN Athletics" : "STRIKE";
      const description = isTenantInzan
        ? "INZAN Athletics — Official Member & Staff Portal"
        : "Strike Boxing Club — Member & Staff Portal";
      const iconSrc = isTenantInzan ? "/inzan-pwa-icon.png" : "/pwa-icon.png";
      const bgColor = isTenantInzan ? "#ffffff" : "#000000";
      const themeColor = isTenantInzan ? "#000000" : "#000000";

      const manifestPayload = {
        name: appName,
        short_name: shortName,
        description,
        theme_color: themeColor,
        background_color: bgColor,
        display: "standalone",
        orientation: "portrait",
        start_url: "/?pwa=1",
        scope: "/",
        id: isTenantInzan ? "com.inzanathletics.crm.pwa" : "com.mitrixogymcrmboxing.crm.pwa",
        icons: [
          {
            src: iconSrc,
            sizes: "192x192",
            type: "image/png",
            purpose: "any",
          },
          {
            src: iconSrc,
            sizes: "512x512",
            type: "image/png",
            purpose: "any",
          },
          {
            src: iconSrc,
            sizes: "512x512",
            type: "image/png",
            purpose: "maskable",
          },
        ],
      };

      res.setHeader("Content-Type", "application/manifest+json; charset=utf-8");
      res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
      return res.status(200).send(JSON.stringify(manifestPayload));
    } catch (err) {
      console.error("[Manifest] Error serving dynamic manifest:", err);
      return res.status(500).json({ error: "Failed to generate manifest" });
    }
  });

  // Dynamic Apple iOS Mobile Configuration Profile (.mobileconfig) Web Clip Installer
  // Allows 1-tap forced "Add to Home Screen" installation on iPhone / iPad with Inzan Athletics or Strike icon & full-screen mode
  app.get("/api/pwa/ios-profile.mobileconfig", async (req, res) => {
    try {
      const hostname = getRequestHostname(req);
      const normalizedHost = hostname.toLowerCase();
      const queryTenant = String(req.query.tenant || "").toLowerCase();
      let { config } = await getTenantInfoForHost(normalizedHost);
      const isTenantInzan =
        config?.tenantId === "inzanathletics" ||
        normalizedHost.includes("inzan") ||
        queryTenant.includes("inzan");

      const appLabel = isTenantInzan ? "INZAN Athletics" : "STRIKE";
      const bundleIdPrefix = isTenantInzan ? "com.inzanathletics.crm" : "com.mitrixogymcrmboxing.crm";
      const targetUrl = isTenantInzan
        ? "https://admin.inzanathletics.com/?pwa=1"
        : normalizedHost.includes("localhost")
        ? `http://${hostname}/?pwa=1`
        : `https://${hostname}/?pwa=1`;

      const iconRelPath = isTenantInzan
        ? path.join(process.cwd(), "public", "inzan-pwa-icon.png")
        : path.join(process.cwd(), "public", "pwa-icon.png");

      let iconBase64 = "";
      if (fs.existsSync(iconRelPath)) {
        iconBase64 = fs.readFileSync(iconRelPath).toString("base64");
      }

      const webClipUuid = isTenantInzan
        ? "A1B2C3D4-E5F6-4711-8899-001122334455"
        : "B2C3D4E5-F6A1-4711-8899-554433221100";
      const profileUuid = isTenantInzan
        ? "C3D4E5F6-A1B2-4711-8899-998877665544"
        : "D4E5F6A1-B2C3-4711-8899-445566778899";

      const mobileConfigXml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>PayloadContent</key>
  <array>
    <dict>
      <key>FullScreen</key>
      <true/>
      <key>Precomposed</key>
      <true/>
      ${iconBase64 ? `<key>Icon</key>\n      <data>${iconBase64}</data>` : ""}
      <key>IsRemovable</key>
      <true/>
      <key>Label</key>
      <string>${appLabel}</string>
      <key>PayloadDescription</key>
      <string>Installs the official ${appLabel} Web App directly onto your iPhone or iPad Home Screen.</string>
      <key>PayloadDisplayName</key>
      <string>${appLabel} Home Screen App</string>
      <key>PayloadIdentifier</key>
      <string>${bundleIdPrefix}.webclip</string>
      <key>PayloadType</key>
      <string>com.apple.webClip.managed</string>
      <key>PayloadUUID</key>
      <string>${webClipUuid}</string>
      <key>PayloadVersion</key>
      <integer>1</integer>
      <key>URL</key>
      <string>${targetUrl}</string>
    </dict>
  </array>
  <key>PayloadDescription</key>
  <string>Official ${appLabel} Mobile App Home Screen Installer. Adds ${appLabel} directly to your Home Screen in full-screen app mode.</string>
  <key>PayloadDisplayName</key>
  <string>${appLabel} App Installer</string>
  <key>PayloadIdentifier</key>
  <string>${bundleIdPrefix}.profile</string>
  <key>PayloadOrganization</key>
  <string>${appLabel}</string>
  <key>PayloadRemovalDisallowed</key>
  <false/>
  <key>PayloadType</key>
  <string>Configuration</string>
  <key>PayloadUUID</key>
  <string>${profileUuid}</string>
  <key>PayloadVersion</key>
  <integer>1</integer>
</dict>
</plist>`;

      const filename = isTenantInzan ? "Inzan-Athletics-App.mobileconfig" : "Strike-App.mobileconfig";
      res.setHeader("Content-Type", "application/x-apple-aspen-config; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
      res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
      return res.status(200).send(mobileConfigXml);
    } catch (err) {
      console.error("[iOS Profile] Error generating .mobileconfig:", err);
      return res.status(500).send("Failed to generate iOS configuration profile");
    }
  });

  registerNeonRoutes(app);

  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "custom", // Use custom to intercept and transform index.html requests
    });
    
    // Serve static files via Vite middleware
    app.use(vite.middlewares);

    app.get("*", async (req, res, next) => {
      const hostname = getRequestHostname(req);
      const rawHost = ((req.get('host') || '').split(':')[0] || '').toLowerCase();
      if (rawHost === 'inzanathletics.com' || rawHost === 'www.inzanathletics.com' || hostname === 'inzanathletics.com' || hostname === 'www.inzanathletics.com') {
        return res.status(200).set({ "Content-Type": "text/html" }).end(INZAN_LANDING_HTML);
      }
      try {
        const { status } = await getTenantInfoForHost(hostname);
        if (status === 'landing_page') {
          return res.status(200).set({ "Content-Type": "text/html" }).end(INZAN_LANDING_HTML);
        }
        if (status === 'suspended') {
          return res.status(402).set({ "Content-Type": "text/html" }).end(SUSPENDED_HTML);
        }
        
        const templatePath = path.join(process.cwd(), "index.html");
        let template = fs.readFileSync(templatePath, "utf-8");
        
        // Transform the template (injects react preambles, HMR client script, etc.)
        template = await vite.transformIndexHtml(req.originalUrl, template);
        
        // Inject the dynamic client config
        const html = await injectFirebaseConfig(template, hostname);
        
        return res.status(200).set({ "Content-Type": "text/html" }).end(html);
      } catch (e) {
        vite.ssrFixStacktrace(e as Error);
        next(e);
        return;
      }
    });
  } else {
    const distPath = path.join(process.cwd(), "dist");
    const templatePath = path.join(distPath, "index.html");
    
    // Read production index.html once on startup
    let productionTemplate = "";
    try {
      if (fs.existsSync(templatePath)) {
        productionTemplate = fs.readFileSync(templatePath, "utf-8");
        console.log("[Server] Loaded production index.html template into memory cache.");
      }
    } catch (err) {
      console.error("[Server] Failed to pre-load production index.html:", err);
    }
    
    const normalizedDistRoot = path.resolve(distPath);
    const compressedAssetIndex = new Set<string>();
    const scanDistCompressed = (dir: string) => {
      try {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            scanDistCompressed(full);
          } else if (entry.isFile() && (entry.name.endsWith('.br') || entry.name.endsWith('.gz'))) {
            compressedAssetIndex.add(full);
          }
        }
      } catch {
        // Ignore missing/unreadable dist directory at startup
      }
    };
    scanDistCompressed(normalizedDistRoot);

    const applyStaticCacheHeaders = (res: express.Response, filePath: string) => {
      const normalizedFile = path.resolve(filePath);
      const rel = path.relative(normalizedDistRoot, normalizedFile).replace(/\\/g, '/');
      if (
        rel === 'sw.js' ||
        rel === 'version.json' ||
        rel === 'manifest.webmanifest' ||
        /^workbox-[^/]+\.js$/i.test(rel) ||
        rel === 'index.html'
      ) {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      } else if (rel.startsWith('assets/')) {
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      } else if (/\.(png|jpe?g|webp|svg|ico|woff2?)$/i.test(rel)) {
        res.setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
      } else {
        res.setHeader('Cache-Control', 'public, max-age=3600');
      }
    };

    // Serve pre-compressed .br / .gz sidecars generated at build time ($0 runtime CPU)
    app.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') return next();
      if (req.path === '/' || req.path === '/index.html' || req.path.endsWith('/')) return next();

      let decodedPath = '';
      try {
        decodedPath = decodeURIComponent(req.path);
      } catch {
        return next();
      }
      if (decodedPath.includes('\0')) return next();

      const candidate = path.resolve(normalizedDistRoot, '.' + decodedPath);
      if (!candidate.startsWith(normalizedDistRoot + path.sep)) return next();

      const ext = path.extname(candidate).toLowerCase();
      if (!ext || ext === '.html') return next();

      const acceptEnc = String(req.headers['accept-encoding'] || '');
      let encoding: 'br' | 'gzip' | null = null;
      let sidecarPath = '';
      if (/\bbr\b/i.test(acceptEnc) && compressedAssetIndex.has(`${candidate}.br`)) {
        encoding = 'br';
        sidecarPath = `${candidate}.br`;
      } else if (/\bgzip\b/i.test(acceptEnc) && compressedAssetIndex.has(`${candidate}.gz`)) {
        encoding = 'gzip';
        sidecarPath = `${candidate}.gz`;
      }
      if (!encoding || !sidecarPath) return next();

      if (ext === '.webmanifest') {
        res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
      } else {
        res.type(ext);
      }
      res.setHeader('Content-Encoding', encoding);
      res.vary('Accept-Encoding');
      applyStaticCacheHeaders(res, candidate);
      return res.sendFile(sidecarPath);
    });

    // Serve static assets, but do not serve index.html statically (index: false)
    app.use(
      express.static(distPath, {
        index: false,
        setHeaders: (res, filePath) => {
          applyStaticCacheHeaders(res, filePath);
        },
      })
    );

    // Never return index.html for missing JS/CSS/static assets (prevents MIME type script execution crash)
    app.all(["/assets/*", "/*.js", "/*.css", "/*.map", "/*.wasm", "/*.json", "/*.png", "/*.jpg", "/*.jpeg", "/*.svg", "/*.ico"], (req, res) => {
      res.status(404).type('text/plain').send('Static asset not found');
    });

    // Explicitly serve standalone HTML files so they never fall through to index.html
    app.get(["/quote-generator.html", "/help-guide.html", "/privacy.html"], (req, res, next) => {
      const filePath = path.join(distPath, req.path);
      if (fs.existsSync(filePath)) {
        return res.sendFile(filePath);
      }
      next();
    });
    
    app.get("*", async (req, res) => {
      const hostname = getRequestHostname(req);
      const rawHost = ((req.get('host') || '').split(':')[0] || '').toLowerCase();
      if (rawHost === 'inzanathletics.com' || rawHost === 'www.inzanathletics.com' || hostname === 'inzanathletics.com' || hostname === 'www.inzanathletics.com') {
        return res.status(200).set({ "Content-Type": "text/html" }).end(INZAN_LANDING_HTML);
      }
      try {
        const { status } = await getTenantInfoForHost(hostname);
        if (status === 'landing_page') {
          return res.status(200).set({ "Content-Type": "text/html" }).end(INZAN_LANDING_HTML);
        }
        if (status === 'suspended') {
          return res.status(402).set({ "Content-Type": "text/html" }).end(SUSPENDED_HTML);
        }
        
        // Use cached template if available, fallback to reading from disk
        let template = productionTemplate;
        if (!template) {
          if (!fs.existsSync(templatePath)) {
            return res.status(200).json({ status: "ok", service: "mitrixo-gateway", mode: "api-only" });
          }
          template = fs.readFileSync(templatePath, "utf-8");
        }
        
        // Inject dynamic config into production index.html
        const html = await injectFirebaseConfig(template, hostname);

        return res
          .status(200)
          .set({
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-cache, no-store, must-revalidate",
          })
          .send(html);
      } catch (error) {
        console.error("Error serving index.html:", error);
        return res.status(500).send("Internal Server Error");
      }
    });
  }

  app.listen(PORT, "0.0.0.0", async () => {
    console.log(`Server running on http://localhost:${PORT}`);
    
    // Start background jobs (disabled on API-only gateway where Cloudflare Worker crons drive jobs)
    if (process.env.DISABLE_INPROCESS_CRONS !== 'true') {
      startNoShowJob();
      startMembershipExpirationJob();
    }
  });
}

startServer();
