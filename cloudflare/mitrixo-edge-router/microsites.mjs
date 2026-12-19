import { verifyInzanFirebaseJwt } from './lockerRescue.mjs';

export const RESERVED_SUBDOMAINS = new Set([
  'admin',
  'api',
  'www',
  'app',
  'mail',
  'smtp',
  'imap',
  'pop',
  'ftp',
  'cdn',
  'auth',
  'pay',
  'billing',
  'kiosk',
  'locker',
  'lockers',
  'member',
  'members',
  'portal',
  'static',
  'assets',
  'db',
  'vbt',
  'mitrixo',
  'ns1',
  'ns2',
  'dns',
  'status',
  'blog',
  'shop',
  'store',
  'staging',
  'dev',
  'test',
  'crm',
  'ops',
  'gym',
]);

const SLUG_REGEX = /^[a-z0-9][a-z0-9-]{0,46}[a-z0-9]$/;
const MAX_COMPILED_HTML_BYTES = 5 * 1024 * 1024;
const UNLOCK_COOKIE_TTL_SEC = 43_200;

const ADMIN_ROLES = new Set([
  'super_admin',
  'crm_admin',
  'admin',
  'manager',
  'owner',
  'gm',
  'ceo',
]);

const ALLOWED_CORS_ORIGINS = new Set([
  'https://admin.inzanathletics.com',
  'https://inzan-crm.pages.dev',
  'http://localhost:3000',
  'http://localhost:5173',
  'http://127.0.0.1:3000',
  'http://127.0.0.1:5173',
]);

function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function constantTimeEqual(a, b) {
  const s1 = String(a || '');
  const s2 = String(b || '');
  if (!s1 || s1.length !== s2.length) return false;
  let diff = 0;
  for (let i = 0; i < s1.length; i += 1) {
    diff |= s1.charCodeAt(i) ^ s2.charCodeAt(i);
  }
  return diff === 0;
}

function toHex(buffer) {
  return Array.from(new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function getCorsHeaders(request) {
  const origin = request.headers.get('origin') || '';
  const allowOrigin = ALLOWED_CORS_ORIGINS.has(origin)
    ? origin
    : 'https://admin.inzanathletics.com';
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, x-inzan-d1-key',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function jsonResponse(request, payload, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...getCorsHeaders(request),
      ...extraHeaders,
    },
  });
}

function htmlResponse(html, status = 200, extraHeaders = {}) {
  return new Response(html, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      ...extraHeaders,
    },
  });
}

export function validateMicrositeSlug(raw) {
  const slug = String(raw || '').trim().toLowerCase();
  if (!slug) {
    return { valid: false, slug, reason: 'Subdomain slug is required.' };
  }
  if (!SLUG_REGEX.test(slug)) {
    return {
      valid: false,
      slug,
      reason: 'Use 2–48 lowercase letters, numbers, or hyphens (must start and end with a letter or number).',
    };
  }
  if (RESERVED_SUBDOMAINS.has(slug)) {
    return {
      valid: false,
      slug,
      reason: `"${slug}" is a reserved INZAN system subdomain.`,
    };
  }
  return { valid: true, slug };
}

export function extractMicrositeSlug(hostname) {
  const host = String(hostname || '').trim().toLowerCase().replace(/:\d+$/, '');
  const match = /^([a-z0-9-]+)\.inzanathletics\.com$/.exec(host);
  if (!match) return null;
  const check = validateMicrositeSlug(match[1]);
  return check.valid ? check.slug : null;
}

export function isMicrositeApiPath(pathname) {
  return pathname === '/api/inzan/microsites' || pathname.startsWith('/api/inzan/microsites/');
}

export async function ensureMicrositeTables(db) {
  if (!db) {
    const err = new Error('CRM_DB D1 binding is not configured.');
    err.status = 500;
    throw err;
  }
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS inzan_microsites (
        slug TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        description TEXT DEFAULT '',
        mode TEXT NOT NULL,
        source_format TEXT DEFAULT 'html',
        target_url TEXT DEFAULT '',
        visibility TEXT NOT NULL DEFAULT 'public',
        pin_hash TEXT DEFAULT '',
        status TEXT NOT NULL DEFAULT 'live',
        current_version INTEGER NOT NULL DEFAULT 1,
        created_by TEXT DEFAULT '',
        updated_by TEXT DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`
    )
    .run();

  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS inzan_microsite_versions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        slug TEXT NOT NULL,
        version INTEGER NOT NULL,
        mode TEXT NOT NULL,
        source_format TEXT DEFAULT 'html',
        source_code TEXT DEFAULT '',
        compiled_html TEXT DEFAULT '',
        target_url TEXT DEFAULT '',
        note TEXT DEFAULT '',
        created_by TEXT DEFAULT '',
        created_at TEXT NOT NULL,
        UNIQUE(slug, version)
      )`
    )
    .run();
}

function getSigningSecret(env) {
  return String(env?.PROXY_SHARED_SECRET || env?.INZAN_D1_ADMIN_KEY || 'inzan-ms-salt');
}

export async function hashPin(slug, pin, env) {
  const material = `${slug}:${getSigningSecret(env)}:${String(pin || '').trim()}`;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(material));
  return toHex(digest);
}

export async function signUnlockCookie(slug, expEpochSec, env) {
  const payload = `${slug}.${expEpochSec}`;
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(getSigningSecret(env)),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload));
  return `${expEpochSec}.${toHex(sig)}`;
}

export async function verifyUnlockCookie(slug, cookieVal, env) {
  const raw = String(cookieVal || '').trim();
  const dotIdx = raw.indexOf('.');
  if (dotIdx <= 0) return false;
  const expStr = raw.slice(0, dotIdx);
  const sigHex = raw.slice(dotIdx + 1);
  const expEpochSec = Number(expStr);
  if (!Number.isFinite(expEpochSec) || expEpochSec <= Math.floor(Date.now() / 1000)) {
    return false;
  }
  const expected = await signUnlockCookie(slug, expEpochSec, env);
  return constantTimeEqual(raw, expected) && Boolean(sigHex);
}

function getCookieMap(request) {
  const cookieHeader = request.headers.get('cookie') || '';
  const map = new Map();
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const name = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (name) map.set(name, decodeURIComponent(val));
  }
  return map;
}

function buildUnlockSetCookie(slug, cookieValue, maxAgeSec = UNLOCK_COOKIE_TTL_SEC) {
  return `inzan_ms_auth_${slug}=${encodeURIComponent(cookieValue)}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${maxAgeSec}`;
}

async function authenticateBearerStaff(token, env, options = {}) {
  const verifyFn = options.verifyJwt || verifyInzanFirebaseJwt;
  const decoded = await verifyFn(token);
  const email = String(decoded.email || '').toLowerCase();
  const isSuperAdminEmail =
    email === 'michaelmitry13@gmail.com' ||
    email === 'magd.gallab@gmail.com' ||
    (email.endsWith('@inzan.com') && decoded.email_verified === true);

  let userData = null;
  if (env.CRM_DB) {
    try {
      const uidRow = await env.CRM_DB.prepare(
        "SELECT data FROM fs_docs WHERE col_path = 'users' AND doc_id = ? LIMIT 1"
      )
        .bind(String(decoded.sub || decoded.uid || ''))
        .first();
      if (uidRow?.data) {
        userData = JSON.parse(uidRow.data);
      } else if (email) {
        const emailRow = await env.CRM_DB.prepare(
          "SELECT data FROM fs_docs WHERE col_path = 'users' AND lower(json_extract(data, '$.email')) = ? LIMIT 1"
        )
          .bind(email)
          .first();
        if (emailRow?.data) {
          userData = JSON.parse(emailRow.data);
        }
      }
    } catch {
      // Ignore if fs_docs table is absent in isolated tests
    }
  }

  const claimRole = String(decoded.role || '').toLowerCase();
  const role = String(
    userData?.role || claimRole || (isSuperAdminEmail ? 'crm_admin' : 'client')
  ).toLowerCase();

  const isAdmin = isSuperAdminEmail || ADMIN_ROLES.has(role);
  return {
    authenticated: true,
    isAdmin,
    actor: email || decoded.sub || decoded.uid || 'staff',
    role,
  };
}

export async function authenticateMicrositeAdmin(request, env, options = {}) {
  const d1KeyHeader = request.headers.get('x-inzan-d1-key') || '';
  if (d1KeyHeader && env?.INZAN_D1_ADMIN_KEY && constantTimeEqual(d1KeyHeader, env.INZAN_D1_ADMIN_KEY)) {
    return {
      authenticated: true,
      isAdmin: true,
      actor: 'd1-admin-key',
      role: 'crm_admin',
    };
  }

  const authHeader = request.headers.get('authorization') || '';
  if (!authHeader.startsWith('Bearer ')) {
    return { authenticated: false, isAdmin: false, status: 401, error: 'Missing Authorization Bearer token.' };
  }
  const token = authHeader.slice(7).trim();
  if (!token) {
    return { authenticated: false, isAdmin: false, status: 401, error: 'Empty bearer token.' };
  }

  try {
    const authResult = await authenticateBearerStaff(token, env, options);
    if (!authResult.isAdmin) {
      return {
        authenticated: true,
        isAdmin: false,
        status: 403,
        error: 'Admin or Owner permission is required to manage INZAN subdomains.',
      };
    }
    return authResult;
  } catch (err) {
    return {
      authenticated: false,
      isAdmin: false,
      status: err?.status || 401,
      error: err?.message || 'Invalid or expired authentication token.',
    };
  }
}

function validateTargetUrl(rawUrl) {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) {
    return { valid: false, reason: 'Target URL is required in Redirect mode.' };
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, reason: 'Enter a valid URL starting with https://.' };
  }
  if (parsed.protocol !== 'https:') {
    return { valid: false, reason: 'Redirect URLs must use https://.' };
  }
  if (parsed.hostname.toLowerCase().endsWith('.inzanathletics.com') && parsed.hostname.toLowerCase() !== 'admin.inzanathletics.com') {
    // Avoid trivial self-redirect loops when possible, though allow external/claude links
  }
  return { valid: true, url: parsed.toString() };
}

function kvLiveKey(slug) {
  return `microsite:${slug}:live`;
}

function serializeMicrositeRow(row) {
  return {
    slug: row.slug,
    url: `https://${row.slug}.inzanathletics.com`,
    title: row.title,
    description: row.description || '',
    mode: row.mode,
    sourceFormat: row.source_format || 'html',
    targetUrl: row.target_url || '',
    visibility: row.visibility || 'public',
    hasPin: Boolean(row.pin_hash),
    status: row.status || 'live',
    currentVersion: Number(row.current_version || 1),
    createdBy: row.created_by || '',
    updatedBy: row.updated_by || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function buildKvLivePayload(meta, versionRow) {
  return {
    slug: meta.slug,
    title: meta.title,
    description: meta.description || '',
    mode: meta.mode,
    sourceFormat: versionRow?.source_format || meta.source_format || 'html',
    compiledHtml: versionRow?.compiled_html || '',
    targetUrl: versionRow?.target_url || meta.target_url || '',
    visibility: meta.visibility || 'public',
    pinHash: meta.pin_hash || '',
    status: meta.status || 'live',
    currentVersion: Number(meta.current_version || versionRow?.version || 1),
    updatedAt: meta.updated_at,
  };
}

async function syncKvFromD1(slug, env) {
  if (!env?.CRM_DB || !env?.QUOTA_BACKUPS) return null;
  const meta = await env.CRM_DB.prepare('SELECT * FROM inzan_microsites WHERE slug = ? LIMIT 1')
    .bind(slug)
    .first();
  if (!meta) return null;

  if (meta.status !== 'live') {
    await env.QUOTA_BACKUPS.delete(kvLiveKey(slug)).catch(() => {});
    return null;
  }

  const ver = await env.CRM_DB.prepare(
    'SELECT * FROM inzan_microsite_versions WHERE slug = ? AND version = ? LIMIT 1'
  )
    .bind(slug, Number(meta.current_version || 1))
    .first();

  const livePayload = buildKvLivePayload(meta, ver);
  await env.QUOTA_BACKUPS.put(kvLiveKey(slug), JSON.stringify(livePayload));
  return livePayload;
}

export async function handleMicrositeApiRequest(request, url, env, options = {}) {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: getCorsHeaders(request) });
  }

  const auth = await authenticateMicrositeAdmin(request, env, options);
  if (!auth.authenticated || !auth.isAdmin) {
    return jsonResponse(request, { ok: false, error: auth.error || 'Unauthorized' }, auth.status || 401);
  }

  try {
    await ensureMicrositeTables(env.CRM_DB);
  } catch (err) {
    return jsonResponse(
      request,
      { ok: false, error: err?.message || 'Database initialization failed.' },
      err?.status || 500
    );
  }

  const pathname = url.pathname.replace(/\/+$/, '') || '/api/inzan/microsites';

  // GET /api/inzan/microsites/check?slug=...
  if (request.method === 'GET' && pathname === '/api/inzan/microsites/check') {
    const rawSlug = url.searchParams.get('slug') || '';
    const check = validateMicrositeSlug(rawSlug);
    if (!check.valid) {
      return jsonResponse(request, { ok: true, valid: false, available: false, ...check });
    }
    const existing = await env.CRM_DB.prepare('SELECT slug, status, current_version FROM inzan_microsites WHERE slug = ? LIMIT 1')
      .bind(check.slug)
      .first();
    return jsonResponse(request, {
      ok: true,
      valid: true,
      slug: check.slug,
      url: `https://${check.slug}.inzanathletics.com`,
      available: !existing,
      existingStatus: existing?.status || null,
      currentVersion: existing?.current_version || null,
    });
  }

  // GET /api/inzan/microsites
  if (request.method === 'GET' && pathname === '/api/inzan/microsites') {
    const rowsRes = await env.CRM_DB.prepare(
      'SELECT slug, title, description, mode, source_format, target_url, visibility, pin_hash, status, current_version, created_by, updated_by, created_at, updated_at FROM inzan_microsites ORDER BY updated_at DESC'
    ).all();
    const microsites = (rowsRes?.results || []).map(serializeMicrositeRow);
    return jsonResponse(request, {
      ok: true,
      microsites,
      reservedSlugs: Array.from(RESERVED_SUBDOMAINS).sort(),
    });
  }

  // POST /api/inzan/microsites (Create or publish new version)
  if (request.method === 'POST' && pathname === '/api/inzan/microsites') {
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return jsonResponse(request, { ok: false, error: 'Invalid JSON request body.' }, 400);
    }

    const slugCheck = validateMicrositeSlug(body.slug);
    if (!slugCheck.valid) {
      return jsonResponse(request, { ok: false, error: slugCheck.reason }, 400);
    }
    const slug = slugCheck.slug;
    const title = String(body.title || slug).trim().slice(0, 120) || slug;
    const description = String(body.description || '').trim().slice(0, 400);
    const mode = body.mode === 'redirect' ? 'redirect' : 'hosted';
    const sourceFormat = ['html', 'react', 'markdown'].includes(body.sourceFormat)
      ? body.sourceFormat
      : mode === 'redirect'
      ? 'link'
      : 'html';
    const visibility = ['public', 'pin', 'staff'].includes(body.visibility)
      ? body.visibility
      : 'public';
    const status = body.status === 'unpublished' ? 'unpublished' : 'live';
    const note = String(body.note || '').trim().slice(0, 240);

    let compiledHtml = '';
    let sourceCode = '';
    let targetUrl = '';

    if (mode === 'hosted') {
      compiledHtml = String(body.compiledHtml || '').trim();
      sourceCode = String(body.sourceCode ?? compiledHtml);
      if (!compiledHtml) {
        return jsonResponse(
          request,
          { ok: false, error: 'Compiled HTML content is required when Host Permanently mode is selected.' },
          400
        );
      }
      if (new TextEncoder().encode(compiledHtml).length > MAX_COMPILED_HTML_BYTES) {
        return jsonResponse(
          request,
          { ok: false, error: 'Published microsite HTML exceeds the 5 MB edge limit.' },
          413
        );
      }
    } else {
      const urlCheck = validateTargetUrl(body.targetUrl);
      if (!urlCheck.valid) {
        return jsonResponse(request, { ok: false, error: urlCheck.reason }, 400);
      }
      targetUrl = urlCheck.url;
      sourceCode = targetUrl;
    }

    const existing = await env.CRM_DB.prepare('SELECT * FROM inzan_microsites WHERE slug = ? LIMIT 1')
      .bind(slug)
      .first();

    let pinHash = '';
    if (visibility === 'pin') {
      const rawPin = String(body.pin || '').trim();
      if (rawPin) {
        if (!/^\d{4,8}$/.test(rawPin)) {
          return jsonResponse(
            request,
            { ok: false, error: 'PIN must be 4 to 8 numeric digits.' },
            400
          );
        }
        pinHash = await hashPin(slug, rawPin, env);
      } else if (existing?.pin_hash) {
        pinHash = existing.pin_hash;
      } else {
        return jsonResponse(
          request,
          { ok: false, error: 'A 4–8 digit PIN is required for PIN-protected subdomains.' },
          400
        );
      }
    }

    const nowIso = new Date().toISOString();
    const nextVersion = existing ? Number(existing.current_version || 1) + 1 : 1;

    await env.CRM_DB.prepare(
      `INSERT INTO inzan_microsite_versions
        (slug, version, mode, source_format, source_code, compiled_html, target_url, note, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        slug,
        nextVersion,
        mode,
        sourceFormat,
        sourceCode,
        compiledHtml,
        targetUrl,
        note || (existing ? `Updated to v${nextVersion}` : 'Initial publish'),
        auth.actor,
        nowIso
      )
      .run();

    if (existing) {
      await env.CRM_DB.prepare(
        `UPDATE inzan_microsites
         SET title = ?, description = ?, mode = ?, source_format = ?, target_url = ?, visibility = ?, pin_hash = ?, status = ?, current_version = ?, updated_by = ?, updated_at = ?
         WHERE slug = ?`
      )
        .bind(
          title,
          description,
          mode,
          sourceFormat,
          targetUrl,
          visibility,
          pinHash,
          status,
          nextVersion,
          auth.actor,
          nowIso,
          slug
        )
        .run();
    } else {
      await env.CRM_DB.prepare(
        `INSERT INTO inzan_microsites
          (slug, title, description, mode, source_format, target_url, visibility, pin_hash, status, current_version, created_by, updated_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(
          slug,
          title,
          description,
          mode,
          sourceFormat,
          targetUrl,
          visibility,
          pinHash,
          status,
          nextVersion,
          auth.actor,
          auth.actor,
          nowIso,
          nowIso
        )
        .run();
    }

    await syncKvFromD1(slug, env);

    const saved = await env.CRM_DB.prepare('SELECT * FROM inzan_microsites WHERE slug = ? LIMIT 1')
      .bind(slug)
      .first();
    return jsonResponse(
      request,
      {
        ok: true,
        microsite: serializeMicrositeRow(saved),
      },
      existing ? 200 : 201
    );
  }

  // Slug-scoped routes: /api/inzan/microsites/:slug[/action]
  const subPath = pathname.slice('/api/inzan/microsites/'.length);
  const parts = subPath.split('/').filter(Boolean);
  if (parts.length < 1 || parts.length > 2) {
    return jsonResponse(request, { ok: false, error: 'Unknown microsite API route.' }, 404);
  }

  const slugCheck = validateMicrositeSlug(decodeURIComponent(parts[0]));
  if (!slugCheck.valid) {
    return jsonResponse(request, { ok: false, error: slugCheck.reason }, 400);
  }
  const slug = slugCheck.slug;
  const action = parts[1] || '';

  // GET /api/inzan/microsites/:slug/versions
  if (request.method === 'GET' && action === 'versions') {
    const includeSource = url.searchParams.get('includeSource') === '1';
    const meta = await env.CRM_DB.prepare('SELECT * FROM inzan_microsites WHERE slug = ? LIMIT 1')
      .bind(slug)
      .first();
    if (!meta) {
      return jsonResponse(request, { ok: false, error: 'Subdomain not found.' }, 404);
    }

    const verRows = await env.CRM_DB.prepare(
      `SELECT id, slug, version, mode, source_format, ${includeSource ? 'source_code, compiled_html,' : ''} target_url, note, created_by, created_at
       FROM inzan_microsite_versions WHERE slug = ? ORDER BY version DESC`
    )
      .bind(slug)
      .all();

    return jsonResponse(request, {
      ok: true,
      microsite: serializeMicrositeRow(meta),
      versions: (verRows?.results || []).map((v) => ({
        id: v.id,
        slug: v.slug,
        version: Number(v.version),
        mode: v.mode,
        sourceFormat: v.source_format,
        targetUrl: v.target_url || '',
        note: v.note || '',
        createdBy: v.created_by || '',
        createdAt: v.created_at,
        ...(includeSource
          ? {
              sourceCode: v.source_code || '',
              compiledHtml: v.compiled_html || '',
            }
          : {}),
      })),
    });
  }

  // POST /api/inzan/microsites/:slug/rollback
  if (request.method === 'POST' && action === 'rollback') {
    const body = await request.json().catch(() => null);
    const targetVersion = Number(body?.version);
    if (!Number.isInteger(targetVersion) || targetVersion < 1) {
      return jsonResponse(request, { ok: false, error: 'Valid target version integer is required.' }, 400);
    }

    const ver = await env.CRM_DB.prepare(
      'SELECT * FROM inzan_microsite_versions WHERE slug = ? AND version = ? LIMIT 1'
    )
      .bind(slug, targetVersion)
      .first();
    if (!ver) {
      return jsonResponse(request, { ok: false, error: `Version v${targetVersion} not found.` }, 404);
    }

    const nowIso = new Date().toISOString();
    await env.CRM_DB.prepare(
      `UPDATE inzan_microsites
       SET current_version = ?, mode = ?, source_format = ?, target_url = ?, status = 'live', updated_by = ?, updated_at = ?
       WHERE slug = ?`
    )
      .bind(
        targetVersion,
        ver.mode,
        ver.source_format || 'html',
        ver.target_url || '',
        auth.actor,
        nowIso,
        slug
      )
      .run();

    await syncKvFromD1(slug, env);

    const updated = await env.CRM_DB.prepare('SELECT * FROM inzan_microsites WHERE slug = ? LIMIT 1')
      .bind(slug)
      .first();
    return jsonResponse(request, {
      ok: true,
      microsite: serializeMicrositeRow(updated),
      rolledBackTo: targetVersion,
    });
  }

  // PATCH /api/inzan/microsites/:slug/status
  if (request.method === 'PATCH' && action === 'status') {
    const body = await request.json().catch(() => null);
    const nextStatus = body?.status === 'unpublished' ? 'unpublished' : body?.status === 'live' ? 'live' : '';
    if (!nextStatus) {
      return jsonResponse(request, { ok: false, error: 'Status must be "live" or "unpublished".' }, 400);
    }

    const existing = await env.CRM_DB.prepare('SELECT * FROM inzan_microsites WHERE slug = ? LIMIT 1')
      .bind(slug)
      .first();
    if (!existing) {
      return jsonResponse(request, { ok: false, error: 'Subdomain not found.' }, 404);
    }

    const nowIso = new Date().toISOString();
    await env.CRM_DB.prepare(
      'UPDATE inzan_microsites SET status = ?, updated_by = ?, updated_at = ? WHERE slug = ?'
    )
      .bind(nextStatus, auth.actor, nowIso, slug)
      .run();

    await syncKvFromD1(slug, env);

    const updated = await env.CRM_DB.prepare('SELECT * FROM inzan_microsites WHERE slug = ? LIMIT 1')
      .bind(slug)
      .first();
    return jsonResponse(request, { ok: true, microsite: serializeMicrositeRow(updated) });
  }

  // DELETE /api/inzan/microsites/:slug
  if (request.method === 'DELETE' && !action) {
    const existing = await env.CRM_DB.prepare('SELECT slug FROM inzan_microsites WHERE slug = ? LIMIT 1')
      .bind(slug)
      .first();
    if (!existing) {
      return jsonResponse(request, { ok: false, error: 'Subdomain not found.' }, 404);
    }

    if (env.QUOTA_BACKUPS) {
      await env.QUOTA_BACKUPS.delete(kvLiveKey(slug)).catch(() => {});
    }
    await env.CRM_DB.prepare('DELETE FROM inzan_microsite_versions WHERE slug = ?').bind(slug).run();
    await env.CRM_DB.prepare('DELETE FROM inzan_microsites WHERE slug = ?').bind(slug).run();

    return jsonResponse(request, { ok: true, deleted: slug });
  }

  return jsonResponse(request, { ok: false, error: 'Method or route not supported.' }, 405);
}

function renderNotFoundPage(slug) {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${escapeHtml(slug)}.inzanathletics.com — Not Published</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Michroma&family=Mulish:wght@400;600;700&display=swap" rel="stylesheet" />
  <style>
    body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0a0a0a;color:#f5f5f5;font-family:'Mulish',system-ui,sans-serif;padding:24px}
    .card{max-width:480px;width:100%;background:#121212;border:1px solid #262626;border-radius:16px;padding:32px;text-align:center}
    .brand{font-family:'Michroma',sans-serif;font-size:12px;letter-spacing:0.22em;color:#d4af37;text-transform:uppercase;margin-bottom:16px}
    h1{font-family:'Michroma',sans-serif;font-size:20px;margin:0 0 12px}
    p{color:#a3a3a3;font-size:14px;line-height:1.6;margin:0}
  </style>
</head>
<body>
  <div class="card">
    <div class="brand">INZAN ATHLETICS</div>
    <h1>This INZAN page is not published yet</h1>
    <p><strong>${escapeHtml(slug)}.inzanathletics.com</strong> is either paused or hasn't been published from the INZAN CRM Admin Panel yet.</p>
  </div>
</body>
</html>`;
}

function renderPinGatePage(slug, title, errorMsg = '') {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${escapeHtml(title)} — INZAN Passcode Required</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Michroma&family=Mulish:wght@400;600;700&display=swap" rel="stylesheet" />
  <style>
    *{box-sizing:border-box}
    body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0a0a0a;color:#fafafa;font-family:'Mulish',system-ui,sans-serif;padding:24px}
    .card{max-width:420px;width:100%;background:#121212;border:1px solid #262626;border-radius:18px;padding:32px;box-shadow:0 24px 60px rgba(0,0,0,0.6)}
    .brand{font-family:'Michroma',sans-serif;font-size:11px;letter-spacing:0.24em;color:#d4af37;text-transform:uppercase;margin-bottom:14px}
    h1{font-family:'Michroma',sans-serif;font-size:18px;margin:0 0 8px;line-height:1.35}
    p{color:#a3a3a3;font-size:14px;line-height:1.5;margin:0 0 22px}
    label{display:block;font-size:12px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#d4d4d4;margin-bottom:8px}
    input{width:100%;padding:14px 16px;border-radius:10px;border:1px solid #333;background:#0a0a0a;color:#fff;font-size:20px;letter-spacing:0.35em;text-align:center;outline:none}
    input:focus{border-color:#d4af37}
    button{width:100%;margin-top:14px;padding:13px 16px;border-radius:10px;border:0;background:#d4af37;color:#0a0a0a;font-weight:800;font-size:14px;cursor:pointer;letter-spacing:0.04em}
    button:hover{background:#e5c158}
    .err{margin-top:14px;padding:10px 12px;border-radius:8px;background:rgba(239,68,68,0.12);border:1px solid rgba(239,68,68,0.4);color:#fca5a5;font-size:13px;display:${errorMsg ? 'block' : 'none'}}
  </style>
</head>
<body>
  <div class="card">
    <div class="brand">INZAN ATHLETICS · PRIVATE GUIDE</div>
    <h1>${escapeHtml(title || slug)}</h1>
    <p>Enter the 4–8 digit passcode provided by INZAN management to access this page.</p>
    <form id="unlockForm" method="POST" action="/__inzan_unlock">
      <label for="pin">Passcode</label>
      <input id="pin" name="pin" type="password" inputmode="numeric" pattern="[0-9]{4,8}" minlength="4" maxlength="8" autocomplete="one-time-code" required autofocus />
      <button type="submit">Unlock Page</button>
      <div id="err" class="err">${escapeHtml(errorMsg)}</div>
    </form>
  </div>
  <script>
    const form = document.getElementById('unlockForm');
    const errEl = document.getElementById('err');
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      errEl.style.display = 'none';
      const pin = document.getElementById('pin').value.trim();
      const res = await fetch('/__inzan_unlock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: JSON.stringify({ pin })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok) {
        window.location.reload();
      } else {
        errEl.textContent = data.error || 'Incorrect passcode.';
        errEl.style.display = 'block';
      }
    });
  </script>
</body>
</html>`;
}

function renderStaffGatePage(slug, title) {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${escapeHtml(title)} — INZAN Staff Only</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Michroma&family=Mulish:wght@400;600;700&display=swap" rel="stylesheet" />
  <style>
    body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0a0a0a;color:#fafafa;font-family:'Mulish',system-ui,sans-serif;padding:24px}
    .card{max-width:460px;width:100%;background:#121212;border:1px solid #262626;border-radius:18px;padding:32px;text-align:center}
    .brand{font-family:'Michroma',sans-serif;font-size:11px;letter-spacing:0.24em;color:#d4af37;text-transform:uppercase;margin-bottom:14px}
    h1{font-family:'Michroma',sans-serif;font-size:18px;margin:0 0 10px}
    p{color:#a3a3a3;font-size:14px;line-height:1.6;margin:0 0 22px}
    a.btn{display:inline-block;padding:12px 20px;border-radius:10px;background:#d4af37;color:#0a0a0a;font-weight:800;font-size:14px;text-decoration:none}
  </style>
</head>
<body>
  <div class="card">
    <div class="brand">INZAN ATHLETICS · STAFF ONLY</div>
    <h1>${escapeHtml(title || slug)}</h1>
    <p>This internal resource is restricted to verified INZAN CRM administrators. Open it from the CRM Admin Panel or authenticate with a staff token.</p>
    <a class="btn" href="https://admin.inzanathletics.com">Open INZAN CRM Admin</a>
  </div>
</body>
</html>`;
}

async function loadLiveMicrosite(slug, env) {
  if (env?.QUOTA_BACKUPS) {
    try {
      const cached = await env.QUOTA_BACKUPS.get(kvLiveKey(slug), 'json');
      if (cached && cached.slug === slug) {
        return cached;
      }
    } catch {
      // Fall back to D1
    }
  }
  if (!env?.CRM_DB) return null;
  try {
    await ensureMicrositeTables(env.CRM_DB);
    return await syncKvFromD1(slug, env);
  } catch {
    return null;
  }
}

export async function handleMicrositeSubdomainRequest(request, url, env, options = {}) {
  const slug = extractMicrositeSlug(url.hostname);
  if (!slug) {
    return htmlResponse(renderNotFoundPage('unknown'), 404, { 'Cache-Control': 'no-store' });
  }

  if (url.pathname === '/__inzan_logout') {
    return new Response(null, {
      status: 302,
      headers: {
        Location: '/',
        'Set-Cookie': buildUnlockSetCookie(slug, '', 0),
        'Cache-Control': 'no-store',
      },
    });
  }

  const site = await loadLiveMicrosite(slug, env);
  if (!site || site.status !== 'live') {
    return htmlResponse(renderNotFoundPage(slug), 404, {
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex, nofollow',
    });
  }

  // Handle unlock submission for PIN / Staff gated sites
  if (url.pathname === '/__inzan_unlock' && request.method === 'POST') {
    const contentType = request.headers.get('content-type') || '';
    let submittedPin = '';
    let submittedIdToken = '';

    if (contentType.includes('application/json')) {
      const json = await request.json().catch(() => ({}));
      submittedPin = String(json?.pin || '').trim();
      submittedIdToken = String(json?.idToken || '').trim();
    } else {
      const formData = await request.formData().catch(() => null);
      submittedPin = String(formData?.get('pin') || '').trim();
      submittedIdToken = String(formData?.get('idToken') || '').trim();
    }

    if (site.visibility === 'pin') {
      const candidateHash = await hashPin(slug, submittedPin, env);
      if (!submittedPin || !constantTimeEqual(candidateHash, site.pinHash)) {
        if (request.headers.get('accept')?.includes('application/json') || contentType.includes('application/json')) {
          return new Response(JSON.stringify({ ok: false, error: 'Incorrect passcode.' }), {
            status: 401,
            headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
          });
        }
        return htmlResponse(renderPinGatePage(slug, site.title, 'Incorrect passcode.'), 401, {
          'Cache-Control': 'no-store',
          'X-Robots-Tag': 'noindex, nofollow',
        });
      }
    } else if (site.visibility === 'staff') {
      const authHeader = request.headers.get('authorization') || '';
      const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : submittedIdToken;
      if (!token) {
        return new Response(JSON.stringify({ ok: false, error: 'Staff token is required.' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
        });
      }
      try {
        const staffAuth = await authenticateBearerStaff(token, env, options);
        if (!staffAuth.isAdmin) {
          return new Response(JSON.stringify({ ok: false, error: 'Staff admin permission required.' }), {
            status: 403,
            headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
          });
        }
      } catch (err) {
        return new Response(JSON.stringify({ ok: false, error: err?.message || 'Invalid token.' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
        });
      }
    }

    const expEpochSec = Math.floor(Date.now() / 1000) + UNLOCK_COOKIE_TTL_SEC;
    const cookieVal = await signUnlockCookie(slug, expEpochSec, env);
    const setCookie = buildUnlockSetCookie(slug, cookieVal, UNLOCK_COOKIE_TTL_SEC);

    if (request.headers.get('accept')?.includes('application/json') || contentType.includes('application/json')) {
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Set-Cookie': setCookie,
          'Cache-Control': 'no-store',
        },
      });
    }
    return new Response(null, {
      status: 303,
      headers: {
        Location: '/',
        'Set-Cookie': setCookie,
        'Cache-Control': 'no-store',
      },
    });
  }

  // Enforce access gates on non-public subdomains
  if (site.visibility === 'pin' || site.visibility === 'staff') {
    const cookies = getCookieMap(request);
    const cookieVal = cookies.get(`inzan_ms_auth_${slug}`) || '';
    let unlocked = cookieVal ? await verifyUnlockCookie(slug, cookieVal, env) : false;

    if (!unlocked && site.visibility === 'staff') {
      const authHeader = request.headers.get('authorization') || '';
      if (authHeader.startsWith('Bearer ')) {
        try {
          const staffAuth = await authenticateBearerStaff(authHeader.slice(7).trim(), env, options);
          if (staffAuth.isAdmin) unlocked = true;
        } catch {
          unlocked = false;
        }
      }
    }

    if (!unlocked) {
      const gateHtml =
        site.visibility === 'pin'
          ? renderPinGatePage(slug, site.title)
          : renderStaffGatePage(slug, site.title);
      return htmlResponse(gateHtml, 401, {
        'Cache-Control': 'no-store',
        'X-Robots-Tag': 'noindex, nofollow',
      });
    }
  }

  const securityHeaders = {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    ...(site.visibility !== 'public' ? { 'X-Robots-Tag': 'noindex, nofollow' } : {}),
  };

  if (site.mode === 'redirect') {
    const urlCheck = validateTargetUrl(site.targetUrl);
    if (!urlCheck.valid) {
      return htmlResponse(renderNotFoundPage(slug), 502, { 'Cache-Control': 'no-store' });
    }
    return new Response(null, {
      status: 302,
      headers: {
        Location: urlCheck.url,
        'Cache-Control': 'no-store',
        ...securityHeaders,
      },
    });
  }

  return htmlResponse(site.compiledHtml || '', 200, {
    'Cache-Control': site.visibility === 'public' ? 'public, max-age=60' : 'private, no-store',
    'Content-Security-Policy':
      "default-src 'self' 'unsafe-inline' 'unsafe-eval' https: data: blob:; frame-ancestors 'self' https://admin.inzanathletics.com;",
    ...securityHeaders,
  });
}
