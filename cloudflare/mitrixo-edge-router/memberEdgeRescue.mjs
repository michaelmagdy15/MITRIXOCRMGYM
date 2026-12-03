const DEFAULT_INZAN_DB_URL = 'https://db.inzanathletics.com';

const MEMBER_RESCUE_PATHS = new Set([
  '/api/member/resolve-email',
  '/api/member/request-password-reset',
  '/api/inzan/redgits-sync/status',
]);

export function isMemberRescuePath(pathname) {
  return MEMBER_RESCUE_PATHS.has(String(pathname || '').replace(/\/+$/, ''));
}

export function shouldTriggerMemberRescue(upstreamRes) {
  if (!upstreamRes) return true;
  if (upstreamRes.ok) return false;
  return upstreamRes.status >= 500 || upstreamRes.status === 429;
}

function jsonResponse(payload, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'X-Mitrixo-Edge-Rescue': 'member-rescue',
      ...extraHeaders,
    },
  });
}

function normalizePhoneDigits(val) {
  return String(val || '').replace(/\D/g, '');
}

function lastNineDigits(val) {
  const digits = normalizePhoneDigits(val);
  return digits.length >= 9 ? digits.slice(-9) : digits;
}

function isDeletedClient(data) {
  if (!data || typeof data !== 'object') return true;
  return Boolean(data.deleted === true || data.isDeleted === true || data.status === 'deleted');
}

function resolvePreferredMemberCode(data, docId) {
  const barcode = String(data?.barcode || '').trim();
  const memberId = String(data?.memberId || '').trim();
  if (barcode && /^[A-Za-z]/.test(barcode)) return barcode;
  if (memberId && /^[A-Za-z]/.test(memberId)) return memberId;
  return memberId || barcode || docId;
}

function getEffectiveClientStatus(data) {
  const raw = String(data?.status || 'active').toLowerCase();
  if (raw === 'frozen' || raw === 'expired' || raw === 'inactive') return raw;
  return data?.status || 'active';
}

function findMatchingClients(docs, term, selectedClientId = '') {
  const active = docs.filter((d) => !isDeletedClient(d.data));
  if (selectedClientId) {
    const exact = active.find((d) => d.id === selectedClientId);
    return exact ? [exact] : [];
  }

  const rawTerm = String(term || '').trim();
  if (!rawTerm) return [];
  const lowerTerm = rawTerm.toLowerCase();
  const digits = normalizePhoneDigits(rawTerm);
  const tail9 = lastNineDigits(rawTerm);

  if (digits.length >= 8 && !/[a-z]/i.test(rawTerm)) {
    const phoneMatches = active.filter((d) => {
      const candidates = [d.data?.phone, d.data?.normalized_phone, d.data?.backupPhone, d.data?.parentId];
      return candidates.some((cand) => {
        const cTail = lastNineDigits(cand);
        return cTail.length >= 8 && cTail === tail9;
      });
    });
    if (phoneMatches.length > 0) return phoneMatches;
  }

  // Exact match by docId, memberId, barcode, secondaryBarcodes, or email
  const exactHit = active.find((d) => {
    const data = d.data || {};
    if (d.id.toLowerCase() === lowerTerm) return true;
    if (String(data.memberId || '').trim().toLowerCase() === lowerTerm) return true;
    if (String(data.barcode || '').trim().toLowerCase() === lowerTerm) return true;
    if (String(data.email || '').trim().toLowerCase() === lowerTerm) return true;
    if (String(data.authEmail || '').trim().toLowerCase() === lowerTerm) return true;
    if (Array.isArray(data.secondaryBarcodes)) {
      return data.secondaryBarcodes.some((b) => String(b || '').trim().toLowerCase() === lowerTerm);
    }
    return false;
  });
  return exactHit ? [exactHit] : [];
}

async function inzanDbFetch(env, path, init = {}, fetchImpl = globalThis.fetch) {
  const baseUrl = String(env.INZAN_DB_URL || DEFAULT_INZAN_DB_URL).replace(/\/+$/, '');
  const headers = new Headers(init.headers || {});
  if (env.INZAN_D1_ADMIN_KEY) {
    headers.set('X-Inzan-Admin-Key', env.INZAN_D1_ADMIN_KEY);
  }
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const res = await fetchImpl(`${baseUrl}${path}`, {
    ...init,
    headers,
    signal: AbortSignal.timeout(8_000),
  });
  const data = await res.json().catch(() => ({}));
  return { res, data };
}

export async function handleMemberEdgeRescue(request, url, bodyBuf, env, fetchImpl = globalThis.fetch) {
  const pathname = String(url.pathname || '').replace(/\/+$/, '');
  if (!env.INZAN_D1_ADMIN_KEY) {
    return jsonResponse({ error: 'Edge rescue admin key not configured' }, 503);
  }

  if (pathname === '/api/inzan/redgits-sync/status' && request.method === 'GET') {
    const { res, data } = await inzanDbFetch(
      env,
      '/v1/doc?col=settings&id=inzan_redgits_sync',
      { method: 'GET' },
      fetchImpl
    );
    if (!res.ok) {
      return jsonResponse({ error: data?.error || 'Failed to read RedGITS sync status' }, res.status);
    }
    if (!data?.exists) {
      return jsonResponse({ exists: false, sync: null, rescuedAtEdge: true }, 200);
    }
    return jsonResponse({ exists: true, sync: data.data, ...(data.data || {}), rescuedAtEdge: true }, 200);
  }

  let body = {};
  if (bodyBuf && bodyBuf.byteLength > 0) {
    try {
      body = JSON.parse(new TextDecoder().decode(bodyBuf));
    } catch {
      return jsonResponse({ error: 'Invalid JSON request body' }, 400);
    }
  }

  if (pathname === '/api/member/resolve-email' && request.method === 'POST') {
    const rawTerm = String(body.identifier || body.memberId || body.phone || body.email || '').trim();
    const selectedClientId = String(body.selectedClientId || '').trim();
    if (!rawTerm && !selectedClientId) {
      return jsonResponse({ error: 'Member ID, phone, or email is required.' }, 400);
    }

    const { res: queryRes, data: queryData } = await inzanDbFetch(
      env,
      '/v1/query',
      {
        method: 'POST',
        body: JSON.stringify({ colPath: 'clients', filters: [] }),
      },
      fetchImpl
    );
    if (!queryRes.ok) {
      return jsonResponse({ error: queryData?.error || 'Failed to query member directory' }, 503);
    }

    const docs = Array.isArray(queryData?.docs) ? queryData.docs : [];
    const matched = findMatchingClients(docs, rawTerm, selectedClientId);

    if (matched.length === 0) {
      return jsonResponse(
        { error: 'Member ID or phone not found. Please verify your details or contact the front desk.' },
        404
      );
    }

    if (matched.length > 1) {
      const profiles = matched.map((d) => {
        const data = d.data || {};
        return {
          id: d.id,
          memberId: resolvePreferredMemberCode(data, d.id),
          name: data.name || 'Student',
          category: data.memberCategory || data.category || 'Adults',
          branch: data.branch || data.branchId || 'main',
          status: getEffectiveClientStatus(data),
          phone: data.phone || rawTerm,
          parentId: data.parentId || rawTerm,
          membershipExpiry: data.membershipExpiry || data.endDate || '',
        };
      });
      return jsonResponse({
        requiresProfileSelection: true,
        parentPhone: rawTerm,
        profiles,
        rescuedAtEdge: true,
      });
    }

    const clientDoc = matched[0];
    const clientData = clientDoc.data || {};
    const preferredDisplayCode = resolvePreferredMemberCode(clientData, clientDoc.id);
    const effectiveMemberId = String(clientData.memberId || preferredDisplayCode || clientDoc.id).toLowerCase();
    const emailToUse =
      clientData.authEmail ||
      clientData.email ||
      `member-${effectiveMemberId}@inzanathletics.mitrixo-member.local`;
    const effectiveStatus = getEffectiveClientStatus(clientData);

    return jsonResponse({
      success: true,
      email: emailToUse,
      name: clientData.name || `Member ${preferredDisplayCode}`,
      memberId: preferredDisplayCode,
      clientDocId: clientDoc.id,
      category: clientData.memberCategory || clientData.category || 'Adults',
      branch: clientData.branch || clientData.branchId || 'main',
      status: effectiveStatus,
      client: {
        id: clientDoc.id,
        memberId: preferredDisplayCode,
        name: clientData.name || `Member ${preferredDisplayCode}`,
        email: emailToUse,
        status: effectiveStatus,
      },
      rescuedAtEdge: true,
    });
  }

  if (pathname === '/api/member/request-password-reset' && request.method === 'POST') {
    const rawTerm = String(body.identifier || body.memberId || body.email || '').trim();
    const phoneInput = String(body.phone || '').trim();
    if (!rawTerm || !phoneInput) {
      return jsonResponse({ error: 'Member ID and registered phone number are required.' }, 400);
    }

    const { res: queryRes, data: queryData } = await inzanDbFetch(
      env,
      '/v1/query',
      {
        method: 'POST',
        body: JSON.stringify({ colPath: 'clients', filters: [] }),
      },
      fetchImpl
    );
    if (!queryRes.ok) {
      return jsonResponse({ error: queryData?.error || 'Failed to query member directory' }, 503);
    }

    const docs = Array.isArray(queryData?.docs) ? queryData.docs : [];
    const matched = findMatchingClients(docs, rawTerm, String(body.selectedClientId || '').trim());
    if (matched.length === 0) {
      return jsonResponse({ error: 'Member account not found.' }, 404);
    }

    const clientDoc = matched[0];
    const clientData = clientDoc.data || {};
    const inputTail = lastNineDigits(phoneInput);
    const knownPhones = [clientData.phone, clientData.normalized_phone, clientData.backupPhone]
      .map(lastNineDigits)
      .filter((p) => p.length >= 8);

    if (!inputTail || !knownPhones.includes(inputTail)) {
      return jsonResponse(
        { error: 'Phone number does not match the registered number for this member.' },
        400
      );
    }

    // Deduplicate pending requests
    const { res: reqQueryRes, data: reqQueryData } = await inzanDbFetch(
      env,
      '/v1/query',
      {
        method: 'POST',
        body: JSON.stringify({
          colPath: 'passwordResetRequests',
          filters: [
            { kind: 'where', field: 'clientDocId', op: '==', value: clientDoc.id },
            { kind: 'where', field: 'status', op: '==', value: 'pending' },
          ],
        }),
      },
      fetchImpl
    );

    const existingPending =
      reqQueryRes.ok && Array.isArray(reqQueryData?.docs) ? reqQueryData.docs : [];
    if (existingPending.length === 0) {
      const preferredCode = resolvePreferredMemberCode(clientData, clientDoc.id);
      await inzanDbFetch(
        env,
        '/v1/doc',
        {
          method: 'POST',
          body: JSON.stringify({
            col: 'passwordResetRequests',
            mode: 'set',
            data: {
              clientDocId: clientDoc.id,
              memberId: preferredCode,
              name: clientData.name || `Member ${preferredCode}`,
              phone: phoneInput,
              email: clientData.authEmail || clientData.email || '',
              requestedAt: new Date().toISOString(),
              status: 'pending',
              type: 'member',
              rescuedAtEdge: true,
            },
          }),
        },
        fetchImpl
      );
    }

    return jsonResponse({ ok: true, emailSent: false, rescuedAtEdge: true }, 200);
  }

  return jsonResponse({ error: 'Method or path not supported by member edge rescue' }, 404);
}

export async function tryFlushInzanOverlay(env, fetchImpl = globalThis.fetch) {
  if (!env.INZAN_D1_ADMIN_KEY) return { checked: false, flushed: 0 };
  const baseUrl = String(env.INZAN_DB_URL || DEFAULT_INZAN_DB_URL).replace(/\/+$/, '');
  try {
    const healthRes = await fetchImpl(`${baseUrl}/v1/health`, {
      method: 'GET',
      signal: AbortSignal.timeout(5_000),
    });
    if (!healthRes.ok) return { checked: true, flushed: 0, healthStatus: healthRes.status };
    const health = await healthRes.json().catch(() => null);
    if (!health?.overlayActive || !health?.primary?.ok) {
      return {
        checked: true,
        flushed: 0,
        overlayActive: Boolean(health?.overlayActive),
        primaryOk: Boolean(health?.primary?.ok),
      };
    }

    const flushRes = await fetchImpl(`${baseUrl}/v1/flush-overlay`, {
      method: 'POST',
      headers: {
        'X-Inzan-Admin-Key': env.INZAN_D1_ADMIN_KEY,
        'Content-Type': 'application/json',
      },
      signal: AbortSignal.timeout(15_000),
    });
    const flushBody = await flushRes.json().catch(() => ({}));
    return {
      checked: true,
      flushed: Number(flushBody?.flushed ?? 0),
      ok: flushRes.ok,
    };
  } catch (err) {
    return {
      checked: true,
      flushed: 0,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
