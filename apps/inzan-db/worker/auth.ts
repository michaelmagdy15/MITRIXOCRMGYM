export interface VerifiedFirebaseUser {
  uid: string;
  email?: string;
  emailVerified?: boolean;
  name?: string;
  projectId: string;
  tenantId?: string;
  branchId?: string;
  claims: Record<string, unknown>;
}

export interface TenantResolutionInput {
  request: Request;
  verifiedUser?: VerifiedFirebaseUser | null;
  defaultTenantId?: string;
  customDomainMap?: Record<string, string>;
}

export interface ResolvedTenantContext {
  tenantId: string;
  source: 'jwt_claim' | 'firebase_project' | 'hostname' | 'header' | 'default';
  expectedFirebaseProjectId: string | null;
}

const FIREBASE_JWKS_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

const TENANT_SLUG_REGEX = /^[a-z0-9][a-z0-9_-]{0,62}$/i;

/**
 * Built-in multi-tenant Firebase project registry (extensible via TENANT_FIREBASE_PROJECTS_JSON
 * or Postgres `tenants` table lookup).
 */
export const KNOWN_TENANT_FIREBASE_PROJECTS: Readonly<Record<string, string>> = {
  inzanathletics: 'inzan-crm-spark-26',
  strike: 'strike-production-f5242',
  vbt: 'vbt-camp-spark-26',
};

export const PROJECT_TO_TENANT_ID: Readonly<Record<string, string>> = {
  'inzan-crm-spark-26': 'inzanathletics',
  'strike-production-f5242': 'strike',
  'vbt-camp-spark-26': 'vbt',
};

export function sanitizeTenantSlug(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const clean = raw.trim().toLowerCase();
  if (!clean) return null;
  if (clean === 'inzan') return 'inzanathletics';
  if (clean === 'strikeboxing') return 'strike';
  return TENANT_SLUG_REGEX.test(clean) ? clean : null;
}

export function inferTenantIdFromHostname(
  rawHost: string | null | undefined,
  customDomainMap?: Record<string, string>
): string | null {
  if (!rawHost) return null;
  const host = rawHost.trim().toLowerCase().replace(/:\d+$/, '');
  if (!host || host === 'localhost' || host === '127.0.0.1' || host.endsWith('.workers.dev')) {
    return null;
  }

  if (customDomainMap && customDomainMap[host]) {
    return sanitizeTenantSlug(customDomainMap[host]);
  }

  if (
    host === 'inzanathletics.com' ||
    host.endsWith('.inzanathletics.com') ||
    host === 'inzan-crm.pages.dev' ||
    host.endsWith('.inzan-crm.pages.dev') ||
    host === 'inzanathletics.mitrixo.com'
  ) {
    return 'inzanathletics';
  }

  if (
    host === 'strike-egy.com' ||
    host.endsWith('.strike-egy.com') ||
    host.includes('strikeboxing-eg.pro') ||
    host === 'strike.mitrixo.com' ||
    host === 'strikeboxing.mitrixo.com'
  ) {
    return 'strike';
  }

  if (host === 'vbt.mitrixo.com' || host.endsWith('.vbt-camp.pages.dev') || host === 'vbt-camp.pages.dev') {
    return 'vbt';
  }

  // Generic <tenant>.mitrixo.com or <tenant>.localhost routing
  const parts = host.split('.');
  if (parts.length === 3 && parts[1] === 'mitrixo' && parts[2] === 'com') {
    const sub = parts[0]!;
    if (!['www', 'api', 'admin', 'app', 'portal', 'db', 'superadmin'].includes(sub)) {
      return sanitizeTenantSlug(sub);
    }
  }
  if (parts.length === 2 && (parts[1] === 'localhost' || parts[1] === 'local')) {
    return sanitizeTenantSlug(parts[0]);
  }

  return null;
}

export function extractRequestHostCandidate(request: Request): string | null {
  const forwarded = request.headers.get('x-forwarded-host');
  if (forwarded) return forwarded.split(',')[0]!.trim();

  const origin = request.headers.get('origin');
  if (origin) {
    try {
      const originHost = new URL(origin).hostname;
      if (originHost && originHost !== 'localhost' && originHost !== '127.0.0.1') {
        return originHost;
      }
    } catch {
      // ignore invalid Origin header
    }
  }

  try {
    return new URL(request.url).hostname;
  } catch {
    return null;
  }
}

/**
 * Resolves `tenant_id` dynamically from Firebase Custom Claims (`tenant_id` / `tenantId`),
 * verified Firebase project (`aud`), hostname/custom-domain mapping, or `X-Tenant-Id` header,
 * rejecting cross-tenant spoofing if a verified JWT claim conflicts with a requested tenant header/host.
 */
export function resolveTenantContext(input: TenantResolutionInput): ResolvedTenantContext {
  const fallback = sanitizeTenantSlug(input.defaultTenantId) || 'inzanathletics';
  const hostCandidate = extractRequestHostCandidate(input.request);
  const hostTenant = inferTenantIdFromHostname(hostCandidate, input.customDomainMap);
  const headerTenant = sanitizeTenantSlug(input.request.headers.get('x-tenant-id'));

  const claimTenant = sanitizeTenantSlug(
    input.verifiedUser?.tenantId ??
      input.verifiedUser?.claims?.tenant_id ??
      input.verifiedUser?.claims?.tenantId
  );

  if (claimTenant) {
    if (headerTenant && headerTenant !== claimTenant) {
      throw new Error(
        `Cross-tenant access denied: token belongs to '${claimTenant}' but X-Tenant-Id requested '${headerTenant}'`
      );
    }
    return {
      tenantId: claimTenant,
      source: 'jwt_claim',
      expectedFirebaseProjectId:
        KNOWN_TENANT_FIREBASE_PROJECTS[claimTenant] ?? input.verifiedUser?.projectId ?? null,
    };
  }

  const projectTenant = input.verifiedUser?.projectId
    ? PROJECT_TO_TENANT_ID[input.verifiedUser.projectId] ?? null
    : null;
  if (projectTenant) {
    if (headerTenant && headerTenant !== projectTenant) {
      throw new Error(
        `Cross-tenant access denied: Firebase project '${input.verifiedUser?.projectId}' maps to '${projectTenant}' but X-Tenant-Id requested '${headerTenant}'`
      );
    }
    return {
      tenantId: projectTenant,
      source: 'firebase_project',
      expectedFirebaseProjectId: input.verifiedUser?.projectId ?? null,
    };
  }

  if (hostTenant) {
    return {
      tenantId: hostTenant,
      source: 'hostname',
      expectedFirebaseProjectId: KNOWN_TENANT_FIREBASE_PROJECTS[hostTenant] ?? null,
    };
  }

  if (headerTenant) {
    return {
      tenantId: headerTenant,
      source: 'header',
      expectedFirebaseProjectId: KNOWN_TENANT_FIREBASE_PROJECTS[headerTenant] ?? null,
    };
  }

  return {
    tenantId: fallback,
    source: 'default',
    expectedFirebaseProjectId: KNOWN_TENANT_FIREBASE_PROJECTS[fallback] ?? null,
  };
}

export function buildAllowedFirebaseProjects(
  primaryProjectId?: string,
  extraProjectsJson?: string
): string[] {
  const set = new Set<string>(Object.values(KNOWN_TENANT_FIREBASE_PROJECTS));
  if (primaryProjectId?.trim()) {
    set.add(primaryProjectId.trim());
  }
  if (extraProjectsJson?.trim()) {
    try {
      const parsed = JSON.parse(extraProjectsJson) as Record<string, unknown> | unknown[];
      if (Array.isArray(parsed)) {
        for (const p of parsed) if (typeof p === 'string' && p.trim()) set.add(p.trim());
      } else if (parsed && typeof parsed === 'object') {
        for (const val of Object.values(parsed)) {
          if (typeof val === 'string' && val.trim()) set.add(val.trim());
        }
      }
    } catch {
      // ignore malformed env JSON
    }
  }
  return Array.from(set);
}

interface CachedJwks {
  keys: JsonWebKey[];
  expiresAt: number;
}

let jwksCache: CachedJwks | null = null;
const importedKeyCache = new Map<string, CryptoKey>();

function base64UrlToUint8Array(input: string): Uint8Array {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(input.length / 4) * 4, '=');
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function decodeBase64UrlJson<T>(segment: string): T {
  const bytes = base64UrlToUint8Array(segment);
  const text = new TextDecoder().decode(bytes);
  return JSON.parse(text) as T;
}

async function fetchJwks(forceRefresh = false): Promise<JsonWebKey[]> {
  const now = Date.now();
  if (!forceRefresh && jwksCache && jwksCache.expiresAt > now) {
    return jwksCache.keys;
  }

  const res = await fetch(FIREBASE_JWKS_URL, {
    cf: { cacheTtl: 300, cacheEverything: true },
  } as RequestInit);
  if (!res.ok) {
    throw new Error(`Failed to fetch Firebase JWKS: ${res.status}`);
  }

  const cacheControl = res.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeMs = maxAgeMatch ? Number(maxAgeMatch[1]) * 1000 : 300_000;

  const body = (await res.json()) as { keys?: JsonWebKey[] };
  const keys = Array.isArray(body.keys) ? body.keys : [];
  jwksCache = {
    keys,
    expiresAt: now + Math.max(60_000, maxAgeMs),
  };
  importedKeyCache.clear();
  return keys;
}

async function getCryptoKeyByKid(kid: string): Promise<CryptoKey | null> {
  const cached = importedKeyCache.get(kid);
  if (cached) return cached;

  let keys = await fetchJwks(false);
  let jwk = keys.find((k) => (k as { kid?: string }).kid === kid);
  if (!jwk) {
    keys = await fetchJwks(true);
    jwk = keys.find((k) => (k as { kid?: string }).kid === kid);
  }
  if (!jwk) return null;

  const cryptoKey = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify']
  );
  importedKeyCache.set(kid, cryptoKey);
  return cryptoKey;
}

export async function verifyFirebaseIdToken(
  token: string,
  expectedProjectIds: string | string[]
): Promise<VerifiedFirebaseUser> {
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed JWT');
  }

  const allowedProjects = (
    Array.isArray(expectedProjectIds) ? expectedProjectIds : [expectedProjectIds]
  )
    .map((p) => p.trim())
    .filter(Boolean);

  if (allowedProjects.length === 0) {
    throw new Error('No Firebase project IDs configured for JWT verification');
  }

  const [headerB64, payloadB64, sigB64] = parts;
  const header = decodeBase64UrlJson<{ alg?: string; kid?: string }>(headerB64);
  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Unsupported JWT algorithm or missing kid');
  }

  const payload = decodeBase64UrlJson<Record<string, unknown>>(payloadB64);
  const nowSec = Math.floor(Date.now() / 1000);

  const aud = typeof payload.aud === 'string' ? payload.aud : '';
  if (!aud || !allowedProjects.includes(aud)) {
    throw new Error('Invalid JWT audience');
  }
  if (payload.iss !== `https://securetoken.google.com/${aud}`) {
    throw new Error('Invalid JWT issuer');
  }
  if (typeof payload.sub !== 'string' || payload.sub.length === 0 || payload.sub.length > 128) {
    throw new Error('Invalid JWT subject');
  }
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec - 30) {
    throw new Error('JWT expired');
  }
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) {
    throw new Error('JWT issued in the future');
  }

  const key = await getCryptoKeyByKid(header.kid);
  if (!key) {
    throw new Error('Matching Google JWK not found');
  }

  const signingInput = new TextEncoder().encode(`${headerB64}.${payloadB64}`);
  const signature = base64UrlToUint8Array(sigB64);
  const valid = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, signature, signingInput);
  if (!valid) {
    throw new Error('Invalid JWT signature');
  }

  const claimTenant =
    sanitizeTenantSlug(payload.tenant_id) ??
    sanitizeTenantSlug(payload.tenantId) ??
    PROJECT_TO_TENANT_ID[aud];

  const claimBranch =
    typeof payload.branch_id === 'string'
      ? payload.branch_id.trim()
      : typeof payload.branchId === 'string'
      ? payload.branchId.trim()
      : undefined;

  return {
    uid: payload.sub,
    email: typeof payload.email === 'string' ? payload.email : undefined,
    emailVerified: payload.email_verified === true,
    name: typeof payload.name === 'string' ? payload.name : undefined,
    projectId: aud,
    tenantId: claimTenant ?? undefined,
    branchId: claimBranch || undefined,
    claims: payload,
  };
}
