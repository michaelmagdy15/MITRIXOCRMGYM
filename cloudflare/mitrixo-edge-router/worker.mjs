import { handleInzanLockerRescue, shouldTriggerLockerRescue } from './lockerRescue.mjs';
import {
  extractMicrositeSlug,
  handleMicrositeApiRequest,
  handleMicrositeSubdomainRequest,
  isMicrositeApiPath,
} from './microsites.mjs';
import {
  handleMemberEdgeRescue,
  isMemberRescuePath,
  shouldTriggerMemberRescue,
  tryFlushInzanOverlay,
} from './memberEdgeRescue.mjs';

const TENANT_SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,62}$/i;

function sanitizeEdgeTenantId(raw) {
  if (typeof raw !== 'string') return null;
  const clean = raw.trim().toLowerCase();
  if (!clean) return null;
  if (clean === 'inzan') return 'inzanathletics';
  if (clean === 'strikeboxing') return 'strike';
  return TENANT_SLUG_RE.test(clean) ? clean : null;
}

function decodeUnverifiedJwtTenantClaim(authHeader) {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const parts = authHeader.slice(7).trim().split('.');
  if (parts.length !== 3) return null;
  try {
    const padded = parts[1]
      .replace(/-/g, '+')
      .replace(/_/g, '/')
      .padEnd(Math.ceil(parts[1].length / 4) * 4, '=');
    const payload = JSON.parse(atob(padded));
    const claim = sanitizeEdgeTenantId(payload?.tenant_id ?? payload?.tenantId);
    if (claim) return claim;
    if (payload?.aud === 'strike-production-f5242') return 'strike';
    if (payload?.aud === 'vbt-camp-spark-26') return 'vbt';
    if (payload?.aud === 'inzan-crm-spark-26') return 'inzanathletics';
  } catch {
    // ignore malformed JWT; upstream service performs cryptographic signature verification
  }
  return null;
}

export function resolveEdgeTenantId(request, url, env) {
  const host = url.hostname.toLowerCase();

  // 1. Optional dynamic JSON domain map in env.TENANT_DOMAIN_MAP_JSON
  if (env?.TENANT_DOMAIN_MAP_JSON) {
    try {
      const domainMap = JSON.parse(env.TENANT_DOMAIN_MAP_JSON);
      const mapped = sanitizeEdgeTenantId(domainMap?.[host]);
      if (mapped) return mapped;
    } catch {
      // ignore invalid JSON
    }
  }

  // 2. Hostname / Custom Domain resolution
  if (host.startsWith('vbt.') || host.includes('vbt-camp')) return 'vbt';
  if (
    host === 'strike-egy.com' ||
    host.endsWith('.strike-egy.com') ||
    host.includes('strikeboxing') ||
    host.startsWith('strike.')
  ) {
    return 'strike';
  }
  if (host === 'inzanathletics.com' || host.endsWith('.inzanathletics.com') || host.includes('inzan')) {
    return 'inzanathletics';
  }

  const parts = host.split('.');
  if (parts.length === 3 && parts[1] === 'mitrixo' && parts[2] === 'com') {
    const sub = parts[0];
    if (!['www', 'api', 'admin', 'app', 'portal', 'db', 'superadmin'].includes(sub)) {
      const slug = sanitizeEdgeTenantId(sub);
      if (slug) return slug;
    }
  }

  // 3. Firebase JWT Custom Claim (`tenant_id`) or explicit `X-Tenant-Id` header on generic gateway hosts
  const jwtTenant = decodeUnverifiedJwtTenantClaim(request.headers.get('authorization'));
  if (jwtTenant) return jwtTenant;

  const headerTenant = sanitizeEdgeTenantId(request.headers.get('x-tenant-id'));
  if (headerTenant) return headerTenant;

  return 'inzanathletics';
}

async function probeTarget(url, init = {}) {
  const startedAt = Date.now();
  try {
    const res = await fetch(url, {
      ...init,
      signal: AbortSignal.timeout(10000),
    });
    const latencyMs = Date.now() - startedAt;
    let body = null;
    if (init.parseJson) {
      body = await res.json().catch(() => null);
    }
    return {
      ok: res.ok,
      status: res.status,
      latencyMs,
      body,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      latencyMs: Date.now() - startedAt,
      error: err instanceof Error ? err.message : String(err),
      body: null,
    };
  }
}

async function runEdgeMonitor(env, gatewayOrigin, nowIso) {
  if (!env.QUOTA_BACKUPS) return;

  const [inzanGateway, inzanQuota, strikeProduction, vbtPortal, prevRaw] = await Promise.all([
    probeTarget(`${gatewayOrigin}/api/health`, {
      headers: { 'User-Agent': 'Mitrixo-Edge-Monitor/1.0' },
    }),
    probeTarget(`${gatewayOrigin}/api/quota/status`, {
      parseJson: true,
      headers: {
        'User-Agent': 'Mitrixo-Edge-Monitor/1.0',
        'x-tenant-id': 'inzanathletics',
      },
    }),
    probeTarget('https://strike-egy.com/api/health', {
      headers: { 'User-Agent': 'Mitrixo-Edge-Monitor/1.0' },
    }),
    probeTarget('https://vbt.mitrixo.com/', {
      method: 'HEAD',
      headers: { 'User-Agent': 'Mitrixo-Edge-Monitor/1.0' },
    }),
    env.QUOTA_BACKUPS.get('monitor:health:latest', 'json').catch(() => null),
  ]);

  const quotaState = inzanQuota.body?.status?.state || 'unknown';
  const readPercent = Number(inzanQuota.body?.status?.readPercent ?? 0);
  const reads = Number(inzanQuota.body?.status?.reads ?? 0);
  const readLimit = Number(inzanQuota.body?.status?.readLimit ?? 50000);
  const overallOk = Boolean(inzanGateway.ok && inzanQuota.ok && strikeProduction.ok && vbtPortal.ok);

  const prevHistory = Array.isArray(prevRaw?.history) ? prevRaw.history : [];
  const nextHistory = [
    ...prevHistory.slice(-23),
    {
      t: nowIso,
      ok: overallOk,
      inzanMs: inzanGateway.latencyMs,
      strikeMs: strikeProduction.latencyMs,
      vbtMs: vbtPortal.latencyMs,
      quotaState,
    },
  ];

  const report = {
    checkedAt: nowIso,
    overallOk,
    checks: {
      inzanGateway: {
        ok: inzanGateway.ok,
        status: inzanGateway.status,
        latencyMs: inzanGateway.latencyMs,
        ...(inzanGateway.error ? { error: inzanGateway.error } : {}),
      },
      inzanQuota: {
        ok: inzanQuota.ok,
        status: inzanQuota.status,
        latencyMs: inzanQuota.latencyMs,
        quotaState,
        readPercent,
        reads,
        readLimit,
        ...(inzanQuota.error ? { error: inzanQuota.error } : {}),
      },
      strikeProduction: {
        ok: strikeProduction.ok,
        status: strikeProduction.status,
        latencyMs: strikeProduction.latencyMs,
        ...(strikeProduction.error ? { error: strikeProduction.error } : {}),
      },
      vbtPortal: {
        ok: vbtPortal.ok,
        status: vbtPortal.status,
        latencyMs: vbtPortal.latencyMs,
        ...(vbtPortal.error ? { error: vbtPortal.error } : {}),
      },
    },
    history: nextHistory,
  };

  if (!overallOk || (quotaState !== 'normal' && quotaState !== 'unknown')) {
    console.warn(
      '[EDGE-MONITOR-ALERT]',
      JSON.stringify({ checkedAt: nowIso, overallOk, quotaState, checks: report.checks })
    );
  }

  await env.QUOTA_BACKUPS.put('monitor:health:latest', JSON.stringify(report));
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const host = url.hostname.toLowerCase();
    const isMicrositeAdminHost =
      host === 'admin.inzanathletics.com' ||
      host === 'inzan-crm.pages.dev' ||
      host.endsWith('.inzan-crm.pages.dev') ||
      host === 'inzanathletics.mitrixo.com' ||
      host.endsWith('.workers.dev') ||
      host === 'localhost' ||
      host === '127.0.0.1';

    if (isMicrositeAdminHost && isMicrositeApiPath(url.pathname)) {
      return handleMicrositeApiRequest(request, url, env);
    }
    if (extractMicrositeSlug(host)) {
      return handleMicrositeSubdomainRequest(request, url, env);
    }
    // Custom-Domain Workers (Management OS on ops. & D1 engine on db.) handle all their own paths including /api/*
    if (host === 'ops.inzanathletics.com' || host === 'db.inzanathletics.com') {
      return fetch(request);
    }
    if (
      (host === 'inzanathletics.com' || host.endsWith('.inzanathletics.com')) &&
      !url.pathname.startsWith('/api/')
    ) {
      return fetch(request);
    }
    const gatewayOrigin = env.GATEWAY_ORIGIN || 'https://mitrixo-gateway.onrender.com';
    const targetUrl = `${gatewayOrigin}${url.pathname}${url.search}`;

    const headers = new Headers(request.headers);
    headers.delete('host');
    headers.delete('x-inzan-d1-key');
    headers.set('x-forwarded-host', url.hostname);
    if (env.PROXY_SHARED_SECRET) {
      headers.set('x-proxy-secret', env.PROXY_SHARED_SECRET);
    }
    const tenantId = resolveEdgeTenantId(request, url, env);
    headers.set('x-tenant-id', tenantId);
    if (tenantId === 'inzanathletics' && env.INZAN_D1_ADMIN_KEY) {
      headers.set('x-inzan-d1-key', env.INZAN_D1_ADMIN_KEY);
    }

    const isInzanLockerPath =
      tenantId === 'inzanathletics' && url.pathname.startsWith('/api/inzan/lockers/');
    const isInzanMemberRescuePath =
      tenantId === 'inzanathletics' && isMemberRescuePath(url.pathname);
    const shouldBufferBody =
      (isInzanLockerPath || isInzanMemberRescuePath) &&
      request.method !== 'GET' &&
      request.method !== 'HEAD';
    const bodyBuf = shouldBufferBody ? await request.arrayBuffer() : null;

    const init = {
      method: request.method,
      headers,
      redirect: 'manual',
    };
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      init.body = shouldBufferBody ? bodyBuf : request.body;
    }

    if (!isInzanLockerPath && !isInzanMemberRescuePath) {
      if (!env.GATEWAY_FALLBACK_ORIGIN) {
        return fetch(targetUrl, init);
      }
      try {
        const res = await fetch(targetUrl, { ...init, signal: AbortSignal.timeout(12_000) });
        if (res.status < 500) return res;
      } catch {
        // Fall through to secondary gateway origin when primary fails
      }
      const fallbackUrl = `${env.GATEWAY_FALLBACK_ORIGIN.replace(/\/+$/, '')}${url.pathname}${url.search}`;
      return fetch(fallbackUrl, init);
    }

    const lockerTimeoutMs =
      isInzanLockerPath && (request.method === 'GET' || url.pathname.endsWith('/public/session/status'))
        ? 2_800
        : isInzanLockerPath
        ? 4_500
        : 10_000;

    let upstreamRes = null;
    try {
      upstreamRes = await fetch(targetUrl, {
        ...init,
        signal: AbortSignal.timeout(lockerTimeoutMs),
      });
    } catch {
      if (env.GATEWAY_FALLBACK_ORIGIN) {
        try {
          const fallbackUrl = `${env.GATEWAY_FALLBACK_ORIGIN.replace(/\/+$/, '')}${url.pathname}${url.search}`;
          upstreamRes = await fetch(fallbackUrl, { ...init, signal: AbortSignal.timeout(lockerTimeoutMs) });
        } catch {
          upstreamRes = null;
        }
      }
      if (!upstreamRes) {
        return isInzanMemberRescuePath
          ? handleMemberEdgeRescue(request, url, bodyBuf, env)
          : handleInzanLockerRescue(request, url, bodyBuf, env);
      }
    }

    if (upstreamRes.ok) {
      return upstreamRes;
    }

    if (isInzanMemberRescuePath && shouldTriggerMemberRescue(upstreamRes)) {
      return handleMemberEdgeRescue(request, url, bodyBuf, env);
    }

    const resClone = upstreamRes.clone();
    const errText = await resClone.text().catch(() => '');
    if (isInzanLockerPath && shouldTriggerLockerRescue(upstreamRes, errText)) {
      return handleInzanLockerRescue(request, url, bodyBuf, env);
    }

    return new Response(errText || (await upstreamRes.text().catch(() => '')), {
      status: upstreamRes.status,
      statusText: upstreamRes.statusText,
      headers: upstreamRes.headers,
    });
  },

  async scheduled(event, env, ctx) {
    const gatewayOrigin = env.GATEWAY_ORIGIN || 'https://mitrixo-gateway.onrender.com';

    if (event.cron === '01 22 * * *') {
      ctx.waitUntil(
        Promise.allSettled([
          fetch(`${gatewayOrigin}/api/cron/membership-expiration`, {
            method: 'POST',
            headers: {
              'x-cron-secret': env.CRON_SECRET || '',
            },
          }),
          fetch(`${gatewayOrigin}/api/cron/nightly-backup`, {
            method: 'POST',
            headers: {
              'x-cron-secret': env.CRON_SECRET || '',
            },
          }),
        ]).catch(() => {})
      );
      return;
    }

    const dt = new Date(event.scheduledTime);
    const utcHour = dt.getUTCHours();
    const utcMin = dt.getUTCMinutes();
    const utcDay = dt.getUTCDay();

    // Auto-flush Inzan KV write overlay whenever D1 primary is healthy
    ctx.waitUntil(tryFlushInzanOverlay(env).catch(() => {}));

    // Cairo active gym window: 6:00 AM - 1:00 AM Cairo (04:00 - 22:59 UTC) = ~589h/mo,
    // leaving 161h/mo buffer inside Render's 750h/mo free workspace limit.
    if (utcHour >= 4 && utcHour < 23) {
      ctx.waitUntil(
        fetch(`${gatewayOrigin}/api/health`, {
          headers: { 'User-Agent': 'Mitrixo-Edge-KeepWarm/1.0' },
        }).catch(() => {})
      );
      if (utcMin % 10 === 0) {
        ctx.waitUntil(runEdgeMonitor(env, gatewayOrigin, dt.toISOString()).catch(() => {}));
      }
      if (utcMin % 20 === 0) {
        ctx.waitUntil(
          fetch(`${gatewayOrigin}/api/cron/no-show-check`, {
            method: 'POST',
            headers: {
              'x-cron-secret': env.CRON_SECRET || '',
            },
          }).catch(() => {})
        );
      }
      if (utcMin % 30 === 0) {
        ctx.waitUntil(
          fetch(`${gatewayOrigin}/api/cron/class-reminders`, {
            method: 'POST',
            headers: {
              'x-cron-secret': env.CRON_SECRET || '',
            },
          }).catch(() => {})
        );
      }
    }

    if (
      env.SUPABASE_URL &&
      env.SUPABASE_SERVICE_ROLE_KEY &&
      (utcDay === 0 || utcDay === 3) &&
      utcHour === 6 &&
      utcMin === 0
    ) {
      ctx.waitUntil(
        fetch(`${env.SUPABASE_URL}/rest/v1/keepalive`, {
          method: 'POST',
          headers: {
            apikey: env.SUPABASE_SERVICE_ROLE_KEY,
            Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
            'Content-Type': 'application/json',
            Prefer: 'resolution=merge-duplicates',
          },
          body: JSON.stringify({ id: 1, pinged_at: dt.toISOString() }),
        }).catch(() => {})
      );
    }
  },
};
