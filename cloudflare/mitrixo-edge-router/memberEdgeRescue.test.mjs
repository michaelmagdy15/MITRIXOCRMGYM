import assert from 'node:assert/strict';
import {
  handleMemberEdgeRescue,
  isMemberRescuePath,
  shouldTriggerMemberRescue,
  tryFlushInzanOverlay,
} from './memberEdgeRescue.mjs';

async function runTests() {
  assert.equal(isMemberRescuePath('/api/member/resolve-email'), true);
  assert.equal(isMemberRescuePath('/api/member/request-password-reset'), true);
  assert.equal(isMemberRescuePath('/api/inzan/redgits-sync/status'), true);
  assert.equal(isMemberRescuePath('/api/other'), false);

  assert.equal(shouldTriggerMemberRescue(null), true);
  assert.equal(shouldTriggerMemberRescue(new Response('ok', { status: 200 })), false);
  assert.equal(shouldTriggerMemberRescue(new Response('bad', { status: 400 })), false);
  assert.equal(shouldTriggerMemberRescue(new Response('err', { status: 503 })), true);

  const postedDocs = [];
  const mockFetch = async (input, init = {}) => {
    const u = new URL(String(input));
    if (u.pathname === '/v1/query') {
      const parsedBody = JSON.parse(init.body || '{}');
      if (parsedBody.colPath === 'clients') {
        return new Response(
          JSON.stringify({
            docs: [
              {
                id: 'redgits-100',
                data: {
                  memberId: 'P20',
                  barcode: 'P20',
                  name: 'Omar Adel',
                  phone: '+201064040513',
                  status: 'active',
                  branch: 'Garden 8',
                },
              },
              {
                id: 'redgits-101',
                data: {
                  memberId: 'K11',
                  name: 'Child One',
                  phone: '+201112223334',
                },
              },
              {
                id: 'redgits-102',
                data: {
                  memberId: 'K12',
                  name: 'Child Two',
                  phone: '+201112223334',
                },
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (parsedBody.colPath === 'passwordResetRequests') {
        return new Response(JSON.stringify({ docs: [] }), { status: 200 });
      }
    }

    if (u.pathname === '/v1/doc' && init.method === 'POST') {
      postedDocs.push(JSON.parse(init.body || '{}'));
      return new Response(JSON.stringify({ ok: true, id: 'reset-1' }), { status: 200 });
    }

    if (u.pathname === '/v1/health') {
      return new Response(
        JSON.stringify({
          ok: true,
          overlayActive: true,
          primary: { ok: true },
        }),
        { status: 200 }
      );
    }

    if (u.pathname === '/v1/flush-overlay') {
      return new Response(JSON.stringify({ ok: true, flushed: 42 }), { status: 200 });
    }

    return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
  };

  const env = { INZAN_D1_ADMIN_KEY: 'secret-key' };

  // 1. Single member lookup by memberId
  const resolveBody = new TextEncoder().encode(JSON.stringify({ identifier: 'P20' }));
  const resolveRes = await handleMemberEdgeRescue(
    new Request('https://admin.inzanathletics.com/api/member/resolve-email', { method: 'POST' }),
    new URL('https://admin.inzanathletics.com/api/member/resolve-email'),
    resolveBody,
    env,
    mockFetch
  );
  assert.equal(resolveRes.status, 200);
  const resolvedJson = await resolveRes.json();
  assert.equal(resolvedJson.success, true);
  assert.equal(resolvedJson.memberId, 'P20');
  assert.equal(resolvedJson.clientDocId, 'redgits-100');

  // 2. Family phone multiple profile selection
  const multiBody = new TextEncoder().encode(JSON.stringify({ identifier: '01112223334' }));
  const multiRes = await handleMemberEdgeRescue(
    new Request('https://admin.inzanathletics.com/api/member/resolve-email', { method: 'POST' }),
    new URL('https://admin.inzanathletics.com/api/member/resolve-email'),
    multiBody,
    env,
    mockFetch
  );
  const multiJson = await multiRes.json();
  assert.equal(multiJson.requiresProfileSelection, true);
  assert.equal(multiJson.profiles.length, 2);

  // 3. Password reset validation & queue write
  const badReset = await handleMemberEdgeRescue(
    new Request('https://admin.inzanathletics.com/api/member/request-password-reset', { method: 'POST' }),
    new URL('https://admin.inzanathletics.com/api/member/request-password-reset'),
    new TextEncoder().encode(JSON.stringify({ identifier: 'P20', phone: '01099999999' })),
    env,
    mockFetch
  );
  assert.equal(badReset.status, 400);

  const okReset = await handleMemberEdgeRescue(
    new Request('https://admin.inzanathletics.com/api/member/request-password-reset', { method: 'POST' }),
    new URL('https://admin.inzanathletics.com/api/member/request-password-reset'),
    new TextEncoder().encode(JSON.stringify({ identifier: 'P20', phone: '01064040513' })),
    env,
    mockFetch
  );
  assert.equal(okReset.status, 200);
  assert.equal(postedDocs.length, 1);
  assert.equal(postedDocs[0].col, 'passwordResetRequests');

  // 4. Overlay auto-flush cron helper
  const flushRes = await tryFlushInzanOverlay(env, mockFetch);
  assert.equal(flushRes.checked, true);
  assert.equal(flushRes.flushed, 42);

  console.log('memberEdgeRescue tests passed (4/4).');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
