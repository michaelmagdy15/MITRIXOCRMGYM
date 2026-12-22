import {
  ALLOWED_RECORD_TYPES,
  BLOCKED_TXT_PREFIXES,
  OWNER_TAG,
  PROTECTED_LABEL_FRAGMENTS,
  ZONE_NAME,
  getProtectedHostsForZone,
  hasOwnerTag,
  isProtectedHostname,
  normalizeHostname,
  preserveOwnerComment,
  timingSafeEqualStr,
  validateDnsMutation,
  type DnsMutationInput,
} from './policy';

export interface Env {
  ZONE_NAME?: string;
  CF_ZONE_ID?: string;
  CF_DNS_API_TOKEN?: string;
  OWNER_ACCESS_TOKEN?: string;
}

interface CfDnsRecord {
  id: string;
  type: string;
  name: string;
  content: string;
  proxied?: boolean;
  ttl?: number;
  comment?: string | null;
  created_on?: string;
  modified_on?: string;
}

interface CfApiResponse<T> {
  success: boolean;
  errors?: Array<{ code?: number; message?: string }>;
  result: T;
}

interface GuardResult<T = unknown> {
  status: number;
  body: T;
}

const RECORD_ID_RX = /^[a-fA-F0-9]{16,64}$/;
const CF_API_BASE = 'https://api.cloudflare.com/client/v4';
const cachedZoneIds = new Map<string, string>();

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-API-Key, Mcp-Session-Id',
};

function getZone(env: Env): string {
  return (env.ZONE_NAME || ZONE_NAME).trim().toLowerCase().replace(/\.+$/, '');
}

function json(status: number, body: unknown, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...CORS_HEADERS,
      ...extraHeaders,
    },
  });
}

function getPolicyPayload(zone: string) {
  return {
    zone,
    ownerTag: OWNER_TAG,
    protectedHosts: getProtectedHostsForZone(zone),
    protectedLabelFragments: PROTECTED_LABEL_FRAGMENTS,
    allowedRecordTypes: Array.from(ALLOWED_RECORD_TYPES),
    blockedTxtPrefixes: BLOCKED_TXT_PREFIXES,
    rules: [
      'Root apex (@ / zone) and wildcards (*) are strictly blocked.',
      'Protected CRM, API, email, and infrastructure hosts (and any child subdomains under them) cannot be created, updated, or deleted.',
      `Every created record is tagged with "${OWNER_TAG}" in its Cloudflare comment.`,
      `Only records already carrying "${OWNER_TAG}" can be updated or deleted.`,
      'Existing unmanaged DNS records are never overwritten or deleted.',
      'proxied defaults to false (DNS Only) to avoid SSL redirect loops on external hosts.',
    ],
  };
}

function annotateRecord(rec: CfDnsRecord, zone: string) {
  const protection = isProtectedHostname(rec.name, zone);
  return {
    id: rec.id,
    type: rec.type,
    name: rec.name,
    content: rec.content,
    proxied: Boolean(rec.proxied),
    ttl: rec.ttl ?? 1,
    comment: rec.comment ?? '',
    protected: protection.protected,
    ...(protection.reason ? { protectedReason: protection.reason } : {}),
    ownerManaged: hasOwnerTag(rec.comment),
  };
}

function extractToken(request: Request): string {
  const auth = request.headers.get('Authorization') || '';
  const bearerMatch = auth.match(/^Bearer\s+(.+)$/i);
  if (bearerMatch) return bearerMatch[1].trim();
  const apiKey = request.headers.get('X-API-Key') || '';
  return apiKey.trim();
}

function checkAuth(request: Request, env: Env): GuardResult | null {
  const expected = env.OWNER_ACCESS_TOKEN?.trim() || '';
  if (!expected) {
    return {
      status: 503,
      body: {
        ok: false,
        error: 'Worker OWNER_ACCESS_TOKEN secret is not configured. Run `wrangler secret put OWNER_ACCESS_TOKEN`.',
      },
    };
  }
  const provided = extractToken(request);
  if (!provided || !timingSafeEqualStr(provided, expected)) {
    return {
      status: 401,
      body: { ok: false, error: 'Unauthorized: valid Bearer token or X-API-Key required.' },
    };
  }
  return null;
}

async function resolveZoneId(
  env: Env,
  fetchImpl: typeof fetch
): Promise<{ ok: true; zoneId: string; zone: string; token: string } | { ok: false; res: GuardResult }> {
  const zone = getZone(env);
  const token = env.CF_DNS_API_TOKEN?.trim() || '';
  if (!token) {
    return {
      ok: false,
      res: {
        status: 503,
        body: {
          ok: false,
          error:
            'CF_DNS_API_TOKEN secret is not configured yet. Create a scoped Cloudflare API Token (Zone:Zone:Read + Zone:DNS:Edit on inzanathletics.com only) and run: wrangler secret put CF_DNS_API_TOKEN',
        },
      },
    };
  }

  if (env.CF_ZONE_ID?.trim()) {
    return { ok: true, zoneId: env.CF_ZONE_ID.trim(), zone, token };
  }

  const cached = cachedZoneIds.get(zone);
  if (cached) {
    return { ok: true, zoneId: cached, zone, token };
  }

  const resp = await fetchImpl(`${CF_API_BASE}/zones?name=${encodeURIComponent(zone)}`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  });
  const data = (await resp.json()) as CfApiResponse<Array<{ id: string; name: string }>>;
  if (!resp.ok || !data?.success || !Array.isArray(data.result) || data.result.length === 0) {
    return {
      ok: false,
      res: {
        status: 502,
        body: {
          ok: false,
          error: `Failed to resolve Cloudflare Zone ID for "${zone}".`,
          details: data?.errors ?? [],
        },
      },
    };
  }

  const zoneId = data.result[0].id;
  cachedZoneIds.set(zone, zoneId);
  return { ok: true, zoneId, zone, token };
}

async function cfRequest<T>(
  token: string,
  path: string,
  fetchImpl: typeof fetch,
  init?: RequestInit
): Promise<{ ok: true; result: T } | { ok: false; status: number; errors: Array<{ code?: number; message?: string }> }> {
  const resp = await fetchImpl(`${CF_API_BASE}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  const data = (await resp.json()) as CfApiResponse<T>;
  if (!resp.ok || !data?.success) {
    return {
      ok: false,
      status: resp.status || 502,
      errors: data?.errors ?? [{ message: 'Cloudflare API request failed.' }],
    };
  }
  return { ok: true, result: data.result };
}

async function fetchWithTimeout(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs = 5000
): Promise<{ status: number; ok: boolean; error?: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetchImpl(url, { ...init, signal: controller.signal });
    return { status: resp.status, ok: resp.ok };
  } catch (err) {
    return {
      status: 0,
      ok: false,
      error: err instanceof Error ? err.message : 'Network error',
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function checkCrmHealth(fetchImpl: typeof fetch = fetch) {
  const [db, admin] = await Promise.all([
    fetchWithTimeout(fetchImpl, 'https://db.inzanathletics.com/v1/health', { method: 'GET' }),
    fetchWithTimeout(fetchImpl, 'https://admin.inzanathletics.com', { method: 'HEAD' }),
  ]);
  return {
    ok: db.ok && admin.ok,
    checkedAt: new Date().toISOString(),
    db,
    admin,
  };
}

async function listRecordsGuarded(
  env: Env,
  fetchImpl: typeof fetch,
  opts: { name?: string; type?: string } = {}
): Promise<GuardResult> {
  const resolved = await resolveZoneId(env, fetchImpl);
  if (!resolved.ok) return resolved.res;

  const qs = new URLSearchParams({ per_page: '100' });
  if (opts.name?.trim()) {
    const norm = normalizeHostname(opts.name, resolved.zone);
    if (norm.ok) {
      qs.set('name', norm.fqdn);
    } else {
      qs.set('name', opts.name.trim().toLowerCase().replace(/\.+$/, ''));
    }
  }
  if (opts.type?.trim()) {
    qs.set('type', opts.type.trim().toUpperCase());
  }

  const cf = await cfRequest<CfDnsRecord[]>(
    resolved.token,
    `/zones/${resolved.zoneId}/dns_records?${qs.toString()}`,
    fetchImpl
  );
  if (!cf.ok) {
    return { status: 502, body: { ok: false, error: 'Failed to list DNS records.', details: cf.errors } };
  }

  return {
    status: 200,
    body: {
      ok: true,
      zone: resolved.zone,
      count: cf.result.length,
      records: cf.result.map((r) => annotateRecord(r, resolved.zone)),
    },
  };
}

async function createRecordGuarded(
  env: Env,
  fetchImpl: typeof fetch,
  input: DnsMutationInput
): Promise<GuardResult> {
  const zone = getZone(env);
  // HARD POLICY CHECK FIRST — BEFORE touching Cloudflare API or requiring zone lookup
  const validated = validateDnsMutation(input, zone);
  if (!validated.ok) {
    return {
      status: 403,
      body: { ok: false, blocked: true, error: validated.reason },
    };
  }

  const resolved = await resolveZoneId(env, fetchImpl);
  if (!resolved.ok) return resolved.res;

  // Refuse to create on top of any existing non-owner-managed record
  const existingRes = await cfRequest<CfDnsRecord[]>(
    resolved.token,
    `/zones/${resolved.zoneId}/dns_records?name=${encodeURIComponent(validated.fqdn)}&per_page=100`,
    fetchImpl
  );
  if (!existingRes.ok) {
    return {
      status: 502,
      body: { ok: false, error: 'Failed to inspect existing records before creation.', details: existingRes.errors },
    };
  }

  const unmanaged = existingRes.result.filter((r) => !hasOwnerTag(r.comment));
  if (unmanaged.length > 0) {
    return {
      status: 403,
      body: {
        ok: false,
        blocked: true,
        error: `Hostname "${validated.fqdn}" already has existing non-owner-managed DNS record(s); refusing to touch or conflict with existing infrastructure.`,
        existingRecords: unmanaged.map((r) => annotateRecord(r, zone)),
      },
    };
  }

  const created = await cfRequest<CfDnsRecord>(
    resolved.token,
    `/zones/${resolved.zoneId}/dns_records`,
    fetchImpl,
    {
      method: 'POST',
      body: JSON.stringify({
        type: validated.type,
        name: validated.fqdn,
        content: validated.content,
        proxied: validated.proxied,
        ttl: validated.ttl,
        comment: validated.comment,
      }),
    }
  );
  if (!created.ok) {
    return {
      status: created.status,
      body: { ok: false, error: 'Cloudflare failed to create DNS record.', details: created.errors },
    };
  }

  const crmHealth = await checkCrmHealth(fetchImpl);
  return {
    status: 201,
    body: {
      ok: true,
      record: annotateRecord(created.result, zone),
      rollback: {
        method: 'DELETE',
        path: `/api/records/${created.result.id}`,
      },
      crmHealth,
    },
  };
}

async function updateRecordGuarded(
  env: Env,
  fetchImpl: typeof fetch,
  recordId: string,
  body: Partial<DnsMutationInput>
): Promise<GuardResult> {
  if (!RECORD_ID_RX.test(recordId)) {
    return { status: 400, body: { ok: false, error: 'Invalid DNS record ID format.' } };
  }

  const resolved = await resolveZoneId(env, fetchImpl);
  if (!resolved.ok) return resolved.res;

  const currentRes = await cfRequest<CfDnsRecord>(
    resolved.token,
    `/zones/${resolved.zoneId}/dns_records/${recordId}`,
    fetchImpl
  );
  if (!currentRes.ok) {
    return {
      status: currentRes.status === 404 ? 404 : 502,
      body: { ok: false, error: 'Failed to load existing DNS record.', details: currentRes.errors },
    };
  }

  const existing = currentRes.result;
  const existingProt = isProtectedHostname(existing.name, resolved.zone);
  if (existingProt.protected) {
    return {
      status: 403,
      body: { ok: false, blocked: true, error: existingProt.reason || 'Record hostname is protected.' },
    };
  }
  if (!hasOwnerTag(existing.comment)) {
    return {
      status: 403,
      body: {
        ok: false,
        blocked: true,
        error: `Record "${existing.name}" was not created with "${OWNER_TAG}"; refusing to modify unmanaged infrastructure.`,
      },
    };
  }

  const mergedInput: DnsMutationInput = {
    name: body.name ?? existing.name,
    type: body.type ?? existing.type,
    content: body.content ?? existing.content,
    proxied: body.proxied !== undefined ? body.proxied : existing.proxied,
    ttl: body.ttl !== undefined ? body.ttl : existing.ttl,
    purpose: body.purpose,
  };
  const validated = validateDnsMutation(mergedInput, resolved.zone);
  if (!validated.ok) {
    return { status: 403, body: { ok: false, blocked: true, error: validated.reason } };
  }

  const safeComment = preserveOwnerComment(existing.comment, body.purpose);
  const patched = await cfRequest<CfDnsRecord>(
    resolved.token,
    `/zones/${resolved.zoneId}/dns_records/${recordId}`,
    fetchImpl,
    {
      method: 'PATCH',
      body: JSON.stringify({
        type: validated.type,
        name: validated.fqdn,
        content: validated.content,
        proxied: validated.proxied,
        ttl: validated.ttl,
        comment: safeComment,
      }),
    }
  );
  if (!patched.ok) {
    return {
      status: patched.status,
      body: { ok: false, error: 'Cloudflare failed to update DNS record.', details: patched.errors },
    };
  }

  const crmHealth = await checkCrmHealth(fetchImpl);
  return {
    status: 200,
    body: {
      ok: true,
      previous: annotateRecord(existing, resolved.zone),
      record: annotateRecord(patched.result, resolved.zone),
      crmHealth,
    },
  };
}

async function deleteRecordGuarded(
  env: Env,
  fetchImpl: typeof fetch,
  recordId: string
): Promise<GuardResult> {
  if (!RECORD_ID_RX.test(recordId)) {
    return { status: 400, body: { ok: false, error: 'Invalid DNS record ID format.' } };
  }

  const resolved = await resolveZoneId(env, fetchImpl);
  if (!resolved.ok) return resolved.res;

  const currentRes = await cfRequest<CfDnsRecord>(
    resolved.token,
    `/zones/${resolved.zoneId}/dns_records/${recordId}`,
    fetchImpl
  );
  if (!currentRes.ok) {
    return {
      status: currentRes.status === 404 ? 404 : 502,
      body: { ok: false, error: 'Failed to load existing DNS record.', details: currentRes.errors },
    };
  }

  const existing = currentRes.result;
  const existingProt = isProtectedHostname(existing.name, resolved.zone);
  if (existingProt.protected) {
    return {
      status: 403,
      body: { ok: false, blocked: true, error: existingProt.reason || 'Record hostname is protected.' },
    };
  }
  if (!hasOwnerTag(existing.comment)) {
    return {
      status: 403,
      body: {
        ok: false,
        blocked: true,
        error: `Record "${existing.name}" was not created with "${OWNER_TAG}"; refusing to delete unmanaged infrastructure.`,
      },
    };
  }

  const deleted = await cfRequest<{ id: string }>(
    resolved.token,
    `/zones/${resolved.zoneId}/dns_records/${recordId}`,
    fetchImpl,
    { method: 'DELETE' }
  );
  if (!deleted.ok) {
    return {
      status: deleted.status,
      body: { ok: false, error: 'Cloudflare failed to delete DNS record.', details: deleted.errors },
    };
  }

  const crmHealth = await checkCrmHealth(fetchImpl);
  return {
    status: 200,
    body: {
      ok: true,
      deleted: annotateRecord(existing, resolved.zone),
      crmHealth,
    },
  };
}

const MCP_TOOLS = [
  {
    name: 'dns_get_policy',
    description:
      'Returns the immutable INZAN DNS Guard policy, including protected hostnames (admin.inzanathletics.com, db.inzanathletics.com, etc.), allowed record types, and tagging rules.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'dns_list_records',
    description:
      'Lists DNS records in inzanathletics.com with protection and owner-managed annotations.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Optional subdomain or FQDN filter.' },
        type: { type: 'string', description: 'Optional record type filter (A, AAAA, CNAME, TXT, etc.).' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'dns_create_record',
    description:
      'Creates a new owner-managed subdomain DNS record under inzanathletics.com. Automatically blocked for protected CRM/API/email hosts, apex, wildcards, or existing unmanaged records. Tags record with owner-claude-managed and verifies CRM health afterward.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Subdomain label (e.g. "events") or full hostname (e.g. "events.inzanathletics.com").' },
        type: { type: 'string', enum: ['A', 'AAAA', 'CNAME', 'TXT', 'SRV', 'CAA'] },
        content: { type: 'string', description: 'Target IP, CNAME host, or TXT value.' },
        purpose: { type: 'string', description: 'Short purpose stored in the Cloudflare comment.' },
        proxied: { type: 'boolean', description: 'Defaults to false (DNS Only). Ignored for TXT/SRV/CAA.' },
        ttl: { type: 'integer', description: '1 for Auto (default), or 60–86400.' },
      },
      required: ['name', 'type', 'content'],
      additionalProperties: false,
    },
  },
  {
    name: 'dns_update_record',
    description:
      'Updates an existing DNS record ONLY if it carries the owner-claude-managed tag and is not protected. Preserves the tag and verifies CRM health afterward.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Cloudflare DNS record ID.' },
        name: { type: 'string' },
        type: { type: 'string', enum: ['A', 'AAAA', 'CNAME', 'TXT', 'SRV', 'CAA'] },
        content: { type: 'string' },
        purpose: { type: 'string' },
        proxied: { type: 'boolean' },
        ttl: { type: 'integer' },
      },
      required: ['id'],
      additionalProperties: false,
    },
  },
  {
    name: 'dns_delete_record',
    description:
      'Deletes a DNS record ONLY if it carries the owner-claude-managed tag and is not protected. Verifies CRM health afterward.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Cloudflare DNS record ID.' },
      },
      required: ['id'],
      additionalProperties: false,
    },
  },
  {
    name: 'dns_check_crm_health',
    description:
      'Verifies both live CRM endpoints (db.inzanathletics.com/v1/health and admin.inzanathletics.com) are healthy.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
];

async function handleMcpRequest(
  request: Request,
  env: Env,
  fetchImpl: typeof fetch
): Promise<Response> {
  let payload: { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> };
  try {
    payload = (await request.json()) as typeof payload;
  } catch {
    return json(400, {
      jsonrpc: '2.0',
      id: null,
      error: { code: -32700, message: 'Parse error: invalid JSON.' },
    });
  }

  const id = payload.id ?? null;
  const method = payload.method || '';

  if (method === 'notifications/initialized') {
    return new Response(null, { status: 202, headers: CORS_HEADERS });
  }
  if (method === 'ping') {
    return json(200, { jsonrpc: '2.0', id, result: {} });
  }
  if (method === 'initialize') {
    return json(200, {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'inzan-dns-guard', version: '1.0.0' },
      },
    });
  }
  if (method === 'tools/list') {
    return json(200, {
      jsonrpc: '2.0',
      id,
      result: { tools: MCP_TOOLS },
    });
  }
  if (method === 'tools/call') {
    const params = payload.params || {};
    const toolName = String(params.name || '');
    const args = (params.arguments && typeof params.arguments === 'object'
      ? params.arguments
      : {}) as Record<string, unknown>;

    let result: GuardResult;
    switch (toolName) {
      case 'dns_get_policy':
        result = { status: 200, body: getPolicyPayload(getZone(env)) };
        break;
      case 'dns_list_records':
        result = await listRecordsGuarded(env, fetchImpl, {
          name: typeof args.name === 'string' ? args.name : undefined,
          type: typeof args.type === 'string' ? args.type : undefined,
        });
        break;
      case 'dns_create_record':
        result = await createRecordGuarded(env, fetchImpl, {
          name: String(args.name ?? ''),
          type: String(args.type ?? ''),
          content: String(args.content ?? ''),
          purpose: typeof args.purpose === 'string' ? args.purpose : undefined,
          proxied: typeof args.proxied === 'boolean' ? args.proxied : undefined,
          ttl: typeof args.ttl === 'number' ? args.ttl : undefined,
        });
        break;
      case 'dns_update_record':
        result = await updateRecordGuarded(env, fetchImpl, String(args.id ?? ''), {
          name: typeof args.name === 'string' ? args.name : undefined,
          type: typeof args.type === 'string' ? args.type : undefined,
          content: typeof args.content === 'string' ? args.content : undefined,
          purpose: typeof args.purpose === 'string' ? args.purpose : undefined,
          proxied: typeof args.proxied === 'boolean' ? args.proxied : undefined,
          ttl: typeof args.ttl === 'number' ? args.ttl : undefined,
        });
        break;
      case 'dns_delete_record':
        result = await deleteRecordGuarded(env, fetchImpl, String(args.id ?? ''));
        break;
      case 'dns_check_crm_health':
        result = { status: 200, body: await checkCrmHealth(fetchImpl) };
        break;
      default:
        return json(200, {
          jsonrpc: '2.0',
          id,
          error: { code: -32601, message: `Unknown tool: ${toolName}` },
        });
    }

    return json(200, {
      jsonrpc: '2.0',
      id,
      result: {
        content: [{ type: 'text', text: JSON.stringify(result.body, null, 2) }],
        isError: result.status >= 400,
      },
    });
  }

  return json(200, {
    jsonrpc: '2.0',
    id,
    error: { code: -32601, message: `Method not found: ${method}` },
  });
}

export function __resetZoneCacheForTests() {
  cachedZoneIds.clear();
}

export async function handleRequest(
  request: Request,
  env: Env,
  fetchImpl: typeof fetch = fetch
): Promise<Response> {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const zone = getZone(env);

  if (path === '/health' && request.method === 'GET') {
    return json(200, {
      ok: true,
      service: 'inzan-dns-guard',
      zone,
      configured: {
        ownerAuth: Boolean(env.OWNER_ACCESS_TOKEN?.trim()),
        cloudflareToken: Boolean(env.CF_DNS_API_TOKEN?.trim()),
        explicitZoneId: Boolean(env.CF_ZONE_ID?.trim()),
      },
    });
  }

  if (path === '/mcp' || path.startsWith('/api/')) {
    const authError = checkAuth(request, env);
    if (authError) return json(authError.status, authError.body);
  }

  if (path === '/mcp' && request.method === 'POST') {
    return handleMcpRequest(request, env, fetchImpl);
  }

  if (path === '/api/policy' && request.method === 'GET') {
    return json(200, getPolicyPayload(zone));
  }

  if (path === '/api/crm-health' && request.method === 'GET') {
    return json(200, await checkCrmHealth(fetchImpl));
  }

  if (path === '/api/records' && request.method === 'GET') {
    const res = await listRecordsGuarded(env, fetchImpl, {
      name: url.searchParams.get('name') ?? undefined,
      type: url.searchParams.get('type') ?? undefined,
    });
    return json(res.status, res.body);
  }

  if (path === '/api/records' && request.method === 'POST') {
    let body: DnsMutationInput;
    try {
      body = (await request.json()) as DnsMutationInput;
    } catch {
      return json(400, { ok: false, error: 'Invalid JSON request body.' });
    }
    const res = await createRecordGuarded(env, fetchImpl, body);
    return json(res.status, res.body);
  }

  const recMatch = path.match(/^\/api\/records\/([^/]+)$/);
  if (recMatch) {
    const recordId = decodeURIComponent(recMatch[1]);
    if (request.method === 'PATCH') {
      let body: Partial<DnsMutationInput>;
      try {
        body = (await request.json()) as Partial<DnsMutationInput>;
      } catch {
        return json(400, { ok: false, error: 'Invalid JSON request body.' });
      }
      const res = await updateRecordGuarded(env, fetchImpl, recordId, body);
      return json(res.status, res.body);
    }
    if (request.method === 'DELETE') {
      const res = await deleteRecordGuarded(env, fetchImpl, recordId);
      return json(res.status, res.body);
    }
  }

  return json(404, {
    ok: false,
    error: 'Not found. Available endpoints: GET /health, GET /api/policy, GET /api/crm-health, GET/POST /api/records, PATCH/DELETE /api/records/:id, POST /mcp',
  });
}

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    return handleRequest(request, env, fetch);
  },
};
