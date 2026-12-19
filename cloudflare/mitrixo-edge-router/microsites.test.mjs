import assert from 'node:assert/strict';
import {
  extractMicrositeSlug,
  handleMicrositeApiRequest,
  handleMicrositeSubdomainRequest,
  isMicrositeApiPath,
  RESERVED_SUBDOMAINS,
  validateMicrositeSlug,
} from './microsites.mjs';

function createMockKv() {
  const store = new Map();
  return {
    async get(key, type) {
      const val = store.get(key);
      if (val === undefined) return null;
      if (type === 'json') return JSON.parse(val);
      return val;
    },
    async put(key, value) {
      store.set(key, String(value));
    },
    async delete(key) {
      store.delete(key);
    },
    _dump() {
      return store;
    },
  };
}

function createMockD1() {
  const microsites = new Map();
  const versions = [];
  let nextVerId = 1;

  return {
    prepare(sql) {
      let bindings = [];
      const stmt = {
        bind(...args) {
          bindings = args;
          return stmt;
        },
        async run() {
          const normalized = sql.replace(/\s+/g, ' ').trim();
          if (normalized.startsWith('CREATE TABLE IF NOT EXISTS')) {
            return { success: true };
          }
          if (normalized.startsWith('INSERT INTO inzan_microsite_versions')) {
            const [
              slug,
              version,
              mode,
              source_format,
              source_code,
              compiled_html,
              target_url,
              note,
              created_by,
              created_at,
            ] = bindings;
            versions.push({
              id: nextVerId++,
              slug,
              version,
              mode,
              source_format,
              source_code,
              compiled_html,
              target_url,
              note,
              created_by,
              created_at,
            });
            return { success: true };
          }
          if (normalized.startsWith('INSERT INTO inzan_microsites')) {
            const [
              slug,
              title,
              description,
              mode,
              source_format,
              target_url,
              visibility,
              pin_hash,
              status,
              current_version,
              created_by,
              updated_by,
              created_at,
              updated_at,
            ] = bindings;
            microsites.set(slug, {
              slug,
              title,
              description,
              mode,
              source_format,
              target_url,
              visibility,
              pin_hash,
              status,
              current_version,
              created_by,
              updated_by,
              created_at,
              updated_at,
            });
            return { success: true };
          }
          if (
            normalized.startsWith(
              'UPDATE inzan_microsites SET title = ?, description = ?, mode = ?'
            )
          ) {
            const [
              title,
              description,
              mode,
              source_format,
              target_url,
              visibility,
              pin_hash,
              status,
              current_version,
              updated_by,
              updated_at,
              slug,
            ] = bindings;
            const row = microsites.get(slug);
            if (row) {
              Object.assign(row, {
                title,
                description,
                mode,
                source_format,
                target_url,
                visibility,
                pin_hash,
                status,
                current_version,
                updated_by,
                updated_at,
              });
            }
            return { success: true };
          }
          if (normalized.startsWith('UPDATE inzan_microsites SET current_version = ?')) {
            const [current_version, mode, source_format, target_url, updated_by, updated_at, slug] =
              bindings;
            const row = microsites.get(slug);
            if (row) {
              Object.assign(row, {
                current_version,
                mode,
                source_format,
                target_url,
                status: 'live',
                updated_by,
                updated_at,
              });
            }
            return { success: true };
          }
          if (normalized.startsWith('UPDATE inzan_microsites SET status = ?')) {
            const [status, updated_by, updated_at, slug] = bindings;
            const row = microsites.get(slug);
            if (row) {
              Object.assign(row, { status, updated_by, updated_at });
            }
            return { success: true };
          }
          if (normalized.startsWith('DELETE FROM inzan_microsite_versions WHERE slug = ?')) {
            const [slug] = bindings;
            for (let i = versions.length - 1; i >= 0; i -= 1) {
              if (versions[i].slug === slug) versions.splice(i, 1);
            }
            return { success: true };
          }
          if (normalized.startsWith('DELETE FROM inzan_microsites WHERE slug = ?')) {
            const [slug] = bindings;
            microsites.delete(slug);
            return { success: true };
          }
          throw new Error(`Unsupported mock D1 run SQL: ${normalized}`);
        },
        async first() {
          const normalized = sql.replace(/\s+/g, ' ').trim();
          if (normalized.includes('FROM inzan_microsites WHERE slug = ?')) {
            return microsites.get(bindings[0]) || null;
          }
          if (normalized.includes('FROM inzan_microsite_versions WHERE slug = ? AND version = ?')) {
            return (
              versions.find((v) => v.slug === bindings[0] && v.version === bindings[1]) || null
            );
          }
          if (normalized.includes("FROM fs_docs WHERE col_path = 'users'")) {
            return null;
          }
          return null;
        },
        async all() {
          const normalized = sql.replace(/\s+/g, ' ').trim();
          if (normalized.includes('FROM inzan_microsites ORDER BY updated_at DESC')) {
            const results = Array.from(microsites.values()).sort((a, b) =>
              String(b.updated_at).localeCompare(String(a.updated_at))
            );
            return { results };
          }
          if (normalized.includes('FROM inzan_microsite_versions WHERE slug = ? ORDER BY version DESC')) {
            const results = versions
              .filter((v) => v.slug === bindings[0])
              .sort((a, b) => b.version - a.version);
            return { results };
          }
          return { results: [] };
        },
      };
      return stmt;
    },
  };
}

async function runTests() {
  const env = {
    INZAN_D1_ADMIN_KEY: 'test-d1-admin-key',
    PROXY_SHARED_SECRET: 'test-hmac-secret-123',
    CRM_DB: createMockD1(),
    QUOTA_BACKUPS: createMockKv(),
  };

  // 1. Slug validation & reserved blocklist
  assert.equal(RESERVED_SUBDOMAINS.has('admin'), true);
  assert.equal(RESERVED_SUBDOMAINS.has('api'), true);
  assert.equal(RESERVED_SUBDOMAINS.has('db'), true);
  assert.equal(RESERVED_SUBDOMAINS.has('kiosk'), true);

  assert.equal(validateMicrositeSlug('guidebook').valid, true);
  assert.equal(validateMicrositeSlug('admin').valid, false);
  assert.equal(validateMicrositeSlug('api').valid, false);
  assert.equal(validateMicrositeSlug('a').valid, false);
  assert.equal(validateMicrositeSlug('-bad-').valid, false);
  assert.equal(validateMicrositeSlug('bad_slug').valid, false);

  assert.equal(extractMicrositeSlug('guidebook.inzanathletics.com'), 'guidebook');
  assert.equal(extractMicrositeSlug('GUIDEBOOK.inzanathletics.com'), 'guidebook');
  assert.equal(extractMicrositeSlug('admin.inzanathletics.com'), null);
  assert.equal(extractMicrositeSlug('db.inzanathletics.com'), null);
  assert.equal(extractMicrositeSlug('kiosk.inzanathletics.com'), null);
  assert.equal(extractMicrositeSlug('a.b.inzanathletics.com'), null);
  assert.equal(isMicrositeApiPath('/api/inzan/microsites'), true);
  assert.equal(isMicrositeApiPath('/api/inzan/microsites/guidebook/rollback'), true);
  assert.equal(isMicrositeApiPath('/api/inzan/lockers/status'), false);

  // 2. Reject unauthenticated API requests & non-admin Bearer tokens
  const unauthRes = await handleMicrositeApiRequest(
    new Request('https://admin.inzanathletics.com/api/inzan/microsites'),
    new URL('https://admin.inzanathletics.com/api/inzan/microsites'),
    env
  );
  assert.equal(unauthRes.status, 401);

  const memberRes = await handleMicrositeApiRequest(
    new Request('https://admin.inzanathletics.com/api/inzan/microsites', {
      headers: { Authorization: 'Bearer fake-member-jwt' },
    }),
    new URL('https://admin.inzanathletics.com/api/inzan/microsites'),
    env,
    { verifyJwt: async () => ({ sub: 'member-1', email: 'member@gmail.com', role: 'client' }) }
  );
  assert.equal(memberRes.status, 403);

  const adminHeaders = {
    'Content-Type': 'application/json',
    Authorization: 'Bearer fake-admin-jwt',
  };
  const adminOpts = {
    verifyJwt: async () => ({
      sub: 'owner-1',
      email: 'michaelmitry13@gmail.com',
      email_verified: true,
    }),
  };

  // 3. Publish hosted HTML microsite v1 -> serve on guidebook.inzanathletics.com
  const publishV1 = await handleMicrositeApiRequest(
    new Request('https://admin.inzanathletics.com/api/inzan/microsites', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        slug: 'guidebook',
        title: 'INZAN Owner Guidebook',
        mode: 'hosted',
        sourceFormat: 'markdown',
        sourceCode: '# Welcome v1',
        compiledHtml: '<!doctype html><html><body><h1>Guidebook v1</h1></body></html>',
        visibility: 'public',
        note: 'First edition',
      }),
    }),
    new URL('https://admin.inzanathletics.com/api/inzan/microsites'),
    env,
    adminOpts
  );
  assert.equal(publishV1.status, 201);
  const v1Json = await publishV1.json();
  assert.equal(v1Json.microsite.currentVersion, 1);
  assert.equal(v1Json.microsite.url, 'https://guidebook.inzanathletics.com');

  const serveV1 = await handleMicrositeSubdomainRequest(
    new Request('https://guidebook.inzanathletics.com/'),
    new URL('https://guidebook.inzanathletics.com/'),
    env
  );
  assert.equal(serveV1.status, 200);
  assert.equal(serveV1.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.match(serveV1.headers.get('Content-Security-Policy') || '', /default-src/);
  assert.match(await serveV1.text(), /Guidebook v1/);

  // 4. Update to v2 and rollback to v1
  const publishV2 = await handleMicrositeApiRequest(
    new Request('https://admin.inzanathletics.com/api/inzan/microsites', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        slug: 'guidebook',
        title: 'INZAN Owner Guidebook',
        mode: 'hosted',
        sourceFormat: 'html',
        compiledHtml: '<!doctype html><html><body><h1>Guidebook v2</h1></body></html>',
        visibility: 'public',
        note: 'Second edition',
      }),
    }),
    new URL('https://admin.inzanathletics.com/api/inzan/microsites'),
    env,
    adminOpts
  );
  assert.equal(publishV2.status, 200);
  assert.equal((await publishV2.json()).microsite.currentVersion, 2);

  const rollbackRes = await handleMicrositeApiRequest(
    new Request('https://admin.inzanathletics.com/api/inzan/microsites/guidebook/rollback', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ version: 1 }),
    }),
    new URL('https://admin.inzanathletics.com/api/inzan/microsites/guidebook/rollback'),
    env,
    adminOpts
  );
  assert.equal(rollbackRes.status, 200);
  assert.equal((await rollbackRes.json()).rolledBackTo, 1);

  const serveAfterRollback = await handleMicrositeSubdomainRequest(
    new Request('https://guidebook.inzanathletics.com/'),
    new URL('https://guidebook.inzanathletics.com/'),
    env
  );
  assert.match(await serveAfterRollback.text(), /Guidebook v1/);

  // 5. Quick Link Redirect preserving hash fragment (#roles)
  const publishRedirect = await handleMicrositeApiRequest(
    new Request('https://admin.inzanathletics.com/api/inzan/microsites', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        slug: 'staff-roles',
        title: 'Staff Roles Matrix',
        mode: 'redirect',
        targetUrl: 'https://claude.ai/artifact/QRW3YxabntPyXNymKAxyE1#roles',
        visibility: 'public',
      }),
    }),
    new URL('https://admin.inzanathletics.com/api/inzan/microsites'),
    env,
    adminOpts
  );
  assert.equal(publishRedirect.status, 201);

  const serveRedirect = await handleMicrositeSubdomainRequest(
    new Request('https://staff-roles.inzanathletics.com/'),
    new URL('https://staff-roles.inzanathletics.com/'),
    env
  );
  assert.equal(serveRedirect.status, 302);
  assert.equal(
    serveRedirect.headers.get('Location'),
    'https://claude.ai/artifact/QRW3YxabntPyXNymKAxyE1#roles'
  );

  // 6. PIN-protected microsite gate, wrong PIN rejection, valid PIN unlock cookie
  const publishPin = await handleMicrositeApiRequest(
    new Request('https://admin.inzanathletics.com/api/inzan/microsites', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        slug: 'owner-ops',
        title: 'Owner Private Ops',
        mode: 'hosted',
        compiledHtml: '<!doctype html><html><body>Secret Owner Vault</body></html>',
        visibility: 'pin',
        pin: '2580',
      }),
    }),
    new URL('https://admin.inzanathletics.com/api/inzan/microsites'),
    env,
    adminOpts
  );
  assert.equal(publishPin.status, 201);

  // Ensure list never leaks pin_hash
  const listRes = await handleMicrositeApiRequest(
    new Request('https://admin.inzanathletics.com/api/inzan/microsites', {
      headers: { 'x-inzan-d1-key': env.INZAN_D1_ADMIN_KEY },
    }),
    new URL('https://admin.inzanathletics.com/api/inzan/microsites'),
    env
  );
  const listJson = await listRes.json();
  const ownerRow = listJson.microsites.find((m) => m.slug === 'owner-ops');
  assert.equal(ownerRow.hasPin, true);
  assert.equal('pin_hash' in ownerRow, false);

  const lockedRes = await handleMicrositeSubdomainRequest(
    new Request('https://owner-ops.inzanathletics.com/'),
    new URL('https://owner-ops.inzanathletics.com/'),
    env
  );
  assert.equal(lockedRes.status, 401);
  assert.equal(lockedRes.headers.get('X-Robots-Tag'), 'noindex, nofollow');
  assert.match(await lockedRes.text(), /Passcode/);

  const wrongPinRes = await handleMicrositeSubdomainRequest(
    new Request('https://owner-ops.inzanathletics.com/__inzan_unlock', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: '0000' }),
    }),
    new URL('https://owner-ops.inzanathletics.com/__inzan_unlock'),
    env
  );
  assert.equal(wrongPinRes.status, 401);

  const unlockRes = await handleMicrositeSubdomainRequest(
    new Request('https://owner-ops.inzanathletics.com/__inzan_unlock', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: '2580' }),
    }),
    new URL('https://owner-ops.inzanathletics.com/__inzan_unlock'),
    env
  );
  assert.equal(unlockRes.status, 200);
  const setCookie = unlockRes.headers.get('Set-Cookie') || '';
  assert.match(setCookie, /inzan_ms_auth_owner-ops=/);
  const cookiePair = setCookie.split(';')[0];

  const unlockedServe = await handleMicrositeSubdomainRequest(
    new Request('https://owner-ops.inzanathletics.com/', {
      headers: { Cookie: cookiePair },
    }),
    new URL('https://owner-ops.inzanathletics.com/'),
    env
  );
  assert.equal(unlockedServe.status, 200);
  assert.match(await unlockedServe.text(), /Secret Owner Vault/);

  // 7. Unpublish -> 404, Delete -> removed
  const unpubRes = await handleMicrositeApiRequest(
    new Request('https://admin.inzanathletics.com/api/inzan/microsites/guidebook/status', {
      method: 'PATCH',
      headers: adminHeaders,
      body: JSON.stringify({ status: 'unpublished' }),
    }),
    new URL('https://admin.inzanathletics.com/api/inzan/microsites/guidebook/status'),
    env,
    adminOpts
  );
  assert.equal(unpubRes.status, 200);

  const unpubServe = await handleMicrositeSubdomainRequest(
    new Request('https://guidebook.inzanathletics.com/'),
    new URL('https://guidebook.inzanathletics.com/'),
    env
  );
  assert.equal(unpubServe.status, 404);

  const deleteRes = await handleMicrositeApiRequest(
    new Request('https://admin.inzanathletics.com/api/inzan/microsites/guidebook', {
      method: 'DELETE',
      headers: adminHeaders,
    }),
    new URL('https://admin.inzanathletics.com/api/inzan/microsites/guidebook'),
    env,
    adminOpts
  );
  assert.equal(deleteRes.status, 200);

  console.log('microsites edge tests passed (7/7).');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
