import { beforeEach, describe, expect, it, vi } from 'vitest';
import { __resetZoneCacheForTests, handleRequest, type Env } from '../index';

const TEST_ENV: Env = {
  ZONE_NAME: 'inzanathletics.com',
  OWNER_ACCESS_TOKEN: 'owner-secret-token',
  CF_DNS_API_TOKEN: 'cf-dns-token',
  CF_ZONE_ID: 'zone1234567890abcdef',
};

const REC_ID_MANAGED = '11112222333344445555666677778888';
const REC_ID_UNMANAGED = 'aaaabbbbccccddddeeeeffff00001111';

function authHeaders(token = 'owner-secret-token') {
  return {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  };
}

function makeMockFetch(routes: Array<{ match: (url: string, init?: RequestInit) => boolean; response: () => Response }>) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    for (const r of routes) {
      if (r.match(url, init)) return r.response();
    }
    if (url === 'https://db.inzanathletics.com/v1/health') {
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    if (url === 'https://admin.inzanathletics.com') {
      return new Response(null, { status: 200 });
    }
    throw new Error(`Unexpected fetch: ${init?.method || 'GET'} ${url}`);
  }) as unknown as typeof fetch;
}

describe('inzan-dns-guard worker', () => {
  beforeEach(() => {
    __resetZoneCacheForTests();
  });

  it('exposes public /health and enforces Bearer auth on /api/* and /mcp', async () => {
    const healthRes = await handleRequest(new Request('https://guard.local/health'), TEST_ENV);
    expect(healthRes.status).toBe(200);
    const health = (await healthRes.json()) as { ok: boolean; configured: { ownerAuth: boolean; cloudflareToken: boolean } };
    expect(health.ok).toBe(true);
    expect(health.configured.ownerAuth).toBe(true);
    expect(health.configured.cloudflareToken).toBe(true);

    const noAuth = await handleRequest(new Request('https://guard.local/api/policy'), TEST_ENV);
    expect(noAuth.status).toBe(401);

    const badAuth = await handleRequest(
      new Request('https://guard.local/api/policy', { headers: authHeaders('wrong') }),
      TEST_ENV
    );
    expect(badAuth.status).toBe(401);

    const goodAuth = await handleRequest(
      new Request('https://guard.local/api/policy', { headers: authHeaders() }),
      TEST_ENV
    );
    expect(goodAuth.status).toBe(200);
    const policy = (await goodAuth.json()) as { protectedHosts: string[] };
    expect(policy.protectedHosts).toContain('admin.inzanathletics.com');
    expect(policy.protectedHosts).toContain('db.inzanathletics.com');
  });

  it('blocks POST /api/records for admin & db BEFORE calling Cloudflare API', async () => {
    const mockFetch = makeMockFetch([]);
    for (const host of ['admin.inzanathletics.com', 'db.inzanathletics.com', 'inzanathletics.com', '*.inzanathletics.com']) {
      const res = await handleRequest(
        new Request('https://guard.local/api/records', {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({ name: host, type: 'CNAME', content: 'evil.example.com' }),
        }),
        TEST_ENV,
        mockFetch
      );
      expect(res.status, `Expected 403 for ${host}`).toBe(403);
    }
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('blocks POST /api/records when target hostname already has an unmanaged record', async () => {
    const mockFetch = makeMockFetch([
      {
        match: (url, init) => url.includes('/dns_records?name=events.inzanathletics.com') && (!init?.method || init.method === 'GET'),
        response: () =>
          new Response(
            JSON.stringify({
              success: true,
              result: [{ id: REC_ID_UNMANAGED, type: 'A', name: 'events.inzanathletics.com', content: '1.2.3.4', comment: '' }],
            }),
            { status: 200 }
          ),
      },
    ]);

    const res = await handleRequest(
      new Request('https://guard.local/api/records', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ name: 'events', type: 'CNAME', content: 'cname.vercel-dns.com' }),
      }),
      TEST_ENV,
      mockFetch
    );
    expect(res.status).toBe(403);
    const body = (await res.json()) as { blocked: boolean };
    expect(body.blocked).toBe(true);
  });

  it('allows POST, PATCH (preserving owner tag), and DELETE on owner-managed records', async () => {
    let patchedBody: Record<string, unknown> | null = null;
    const mockFetch = makeMockFetch([
      {
        match: (url, init) => url.includes('/dns_records?name=events.inzanathletics.com') && (!init?.method || init.method === 'GET'),
        response: () => new Response(JSON.stringify({ success: true, result: [] }), { status: 200 }),
      },
      {
        match: (url, init) => url.endsWith('/dns_records') && init?.method === 'POST',
        response: (_url?: string) =>
          new Response(
            JSON.stringify({
              success: true,
              result: {
                id: REC_ID_MANAGED,
                type: 'CNAME',
                name: 'events.inzanathletics.com',
                content: 'cname.vercel-dns.com',
                proxied: false,
                ttl: 1,
                comment: 'owner-claude-managed | created 2026-12-22 | Launch page',
              },
            }),
            { status: 200 }
          ),
      },
      {
        match: (url, init) => url.endsWith(`/dns_records/${REC_ID_MANAGED}`) && (!init?.method || init.method === 'GET'),
        response: () =>
          new Response(
            JSON.stringify({
              success: true,
              result: {
                id: REC_ID_MANAGED,
                type: 'CNAME',
                name: 'events.inzanathletics.com',
                content: 'cname.vercel-dns.com',
                proxied: false,
                ttl: 1,
                comment: 'owner-claude-managed | created 2026-12-22 | Launch page',
              },
            }),
            { status: 200 }
          ),
      },
      {
        match: (url, init) => {
          if (url.endsWith(`/dns_records/${REC_ID_MANAGED}`) && init?.method === 'PATCH') {
            patchedBody = JSON.parse(String(init.body || '{}'));
            return true;
          }
          return false;
        },
        response: () =>
          new Response(
            JSON.stringify({
              success: true,
              result: {
                id: REC_ID_MANAGED,
                type: 'CNAME',
                name: 'events.inzanathletics.com',
                content: 'new.vercel-dns.com',
                proxied: false,
                ttl: 1,
                comment: 'owner-claude-managed | created 2026-12-22 | Launch page',
              },
            }),
            { status: 200 }
          ),
      },
      {
        match: (url, init) => url.endsWith(`/dns_records/${REC_ID_MANAGED}`) && init?.method === 'DELETE',
        response: () => new Response(JSON.stringify({ success: true, result: { id: REC_ID_MANAGED } }), { status: 200 }),
      },
    ]);

    // CREATE
    const createRes = await handleRequest(
      new Request('https://guard.local/api/records', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ name: 'events', type: 'CNAME', content: 'cname.vercel-dns.com', purpose: 'Launch page' }),
      }),
      TEST_ENV,
      mockFetch
    );
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { record: { ownerManaged: boolean }; crmHealth: { ok: boolean } };
    expect(created.record.ownerManaged).toBe(true);
    expect(created.crmHealth.ok).toBe(true);

    // PATCH
    const patchRes = await handleRequest(
      new Request(`https://guard.local/api/records/${REC_ID_MANAGED}`, {
        method: 'PATCH',
        headers: authHeaders(),
        body: JSON.stringify({ content: 'new.vercel-dns.com' }),
      }),
      TEST_ENV,
      mockFetch
    );
    expect(patchRes.status).toBe(200);
    expect(String((patchedBody as Record<string, unknown> | null)?.comment || '')).toContain('owner-claude-managed');

    // DELETE
    const delRes = await handleRequest(
      new Request(`https://guard.local/api/records/${REC_ID_MANAGED}`, {
        method: 'DELETE',
        headers: authHeaders(),
      }),
      TEST_ENV,
      mockFetch
    );
    expect(delRes.status).toBe(200);
  });

  it('blocks PATCH and DELETE on unmanaged records', async () => {
    const mockFetch = makeMockFetch([
      {
        match: (url, init) => url.endsWith(`/dns_records/${REC_ID_UNMANAGED}`) && (!init?.method || init.method === 'GET'),
        response: () =>
          new Response(
            JSON.stringify({
              success: true,
              result: {
                id: REC_ID_UNMANAGED,
                type: 'CNAME',
                name: 'legacy.inzanathletics.com',
                content: 'legacy.example.com',
                comment: 'manual record',
              },
            }),
            { status: 200 }
          ),
      },
    ]);

    const patchRes = await handleRequest(
      new Request(`https://guard.local/api/records/${REC_ID_UNMANAGED}`, {
        method: 'PATCH',
        headers: authHeaders(),
        body: JSON.stringify({ content: 'hijack.example.com' }),
      }),
      TEST_ENV,
      mockFetch
    );
    expect(patchRes.status).toBe(403);

    const delRes = await handleRequest(
      new Request(`https://guard.local/api/records/${REC_ID_UNMANAGED}`, {
        method: 'DELETE',
        headers: authHeaders(),
      }),
      TEST_ENV,
      mockFetch
    );
    expect(delRes.status).toBe(403);
  });

  it('supports MCP initialize, tools/list, and guarded tools/call', async () => {
    const mockFetch = makeMockFetch([
      {
        match: (url, init) => url.includes('/dns_records?name=events.inzanathletics.com') && (!init?.method || init.method === 'GET'),
        response: () => new Response(JSON.stringify({ success: true, result: [] }), { status: 200 }),
      },
      {
        match: (url, init) => url.endsWith('/dns_records') && init?.method === 'POST',
        response: () =>
          new Response(
            JSON.stringify({
              success: true,
              result: {
                id: REC_ID_MANAGED,
                type: 'CNAME',
                name: 'events.inzanathletics.com',
                content: 'cname.vercel-dns.com',
                proxied: false,
                ttl: 1,
                comment: 'owner-claude-managed | created 2026-12-22 | Events site',
              },
            }),
            { status: 200 }
          ),
      },
    ]);

    const initRes = await handleRequest(
      new Request('https://guard.local/mcp', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' }),
      }),
      TEST_ENV,
      mockFetch
    );
    const initJson = (await initRes.json()) as { result: { serverInfo: { name: string } } };
    expect(initJson.result.serverInfo.name).toBe('inzan-dns-guard');

    const listRes = await handleRequest(
      new Request('https://guard.local/mcp', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
      }),
      TEST_ENV,
      mockFetch
    );
    const listJson = (await listRes.json()) as { result: { tools: Array<{ name: string }> } };
    expect(listJson.result.tools.map((t) => t.name)).toEqual([
      'dns_get_policy',
      'dns_list_records',
      'dns_create_record',
      'dns_update_record',
      'dns_delete_record',
      'dns_check_crm_health',
    ]);

    const blockedCall = await handleRequest(
      new Request('https://guard.local/mcp', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: {
            name: 'dns_create_record',
            arguments: { name: 'admin.inzanathletics.com', type: 'CNAME', content: 'evil.com' },
          },
        }),
      }),
      TEST_ENV,
      mockFetch
    );
    const blockedJson = (await blockedCall.json()) as { result: { isError: boolean; content: Array<{ text: string }> } };
    expect(blockedJson.result.isError).toBe(true);
    expect(blockedJson.result.content[0].text).toContain('protected');

    const okCall = await handleRequest(
      new Request('https://guard.local/mcp', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 4,
          method: 'tools/call',
          params: {
            name: 'dns_create_record',
            arguments: { name: 'events', type: 'CNAME', content: 'cname.vercel-dns.com', purpose: 'Events site' },
          },
        }),
      }),
      TEST_ENV,
      mockFetch
    );
    const okJson = (await okCall.json()) as { result: { isError: boolean; content: Array<{ text: string }> } };
    expect(okJson.result.isError).toBe(false);
    expect(okJson.result.content[0].text).toContain('owner-claude-managed');
  });
});
