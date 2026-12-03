import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const APP_DIR = path.resolve(__dirname, '..');
const ADMIN_KEY_FILE = path.join(APP_DIR, '.tmp', '.admin-key');

const REDGITS_ORIGIN = 'https://inzan.redgits.com';
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';

function normalizePhone(raw?: string | null): string {
  if (!raw) return '';
  const str = String(raw).trim();
  if (str.includes('*') || str === 'NOT ALLOWED') return '';
  const digits = str.replace(/[^\d]/g, '');
  if (!digits || digits.length < 8) return '';
  if (/^(20)?0?1[0125]0{8,}$/.test(digits) || /^0{8,}$/.test(digits)) return '';
  if (digits.startsWith('2001') && digits.length === 13) return digits.slice(2);
  if (digits.startsWith('201') && (digits.length === 12 || digits.length === 11)) return '0' + digits.slice(2);
  if (digits.startsWith('1') && digits.length === 10) return '0' + digits;
  return digits;
}

async function queryRemoteUncheckedClients(
  d1Url: string,
  adminKey: string
): Promise<Array<{ doc_id: string; rgId: string }>> {
  const res = await fetch(`${d1Url}/v1/query`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Inzan-Admin-Key': adminKey,
    },
    body: JSON.stringify({ colPath: 'clients' }),
  });
  if (!res.ok) {
    throw new Error(`D1 query failed (${res.status}): ${await res.text()}`);
  }
  const body = (await res.json()) as {
    docs?: Array<{ id: string; data: Record<string, unknown> }>;
  };
  const targets: Array<{ doc_id: string; rgId: string }> = [];
  for (const doc of body.docs ?? []) {
    const d = doc.data || {};
    const phone = normalizePhone(typeof d.phone === 'string' ? d.phone : '');
    const rgId = d.redgitsId ? String(d.redgitsId).trim() : '';
    if (!phone && d.redgitsMobileChecked !== true && rgId) {
      targets.push({ doc_id: doc.id, rgId });
    }
  }
  return targets;
}

async function loginToRedgits() {
  const cookieJar = new Map<string, string>();
  const saveCookies = (res: Response) => {
    const hdrs = res.headers as unknown as { getSetCookie?: () => string[] };
    const list = typeof hdrs.getSetCookie === 'function' ? hdrs.getSetCookie() : [];
    for (const c of list) {
      const part = c.split(';')[0];
      if (!part) continue;
      const eq = part.indexOf('=');
      if (eq > 0) cookieJar.set(part.slice(0, eq).trim(), part.slice(eq + 1).trim());
    }
  };
  const getCookieHeader = () =>
    Array.from(cookieJar.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');

  const accounts = [
    {
      username: (process.env.REDGITS_USERNAME || 'mi5a').trim(),
      password: process.env.REDGITS_PASSWORD || 'Miko0019_!',
    },
    { username: 'trasnfer', password: String('12122020Aa$') },
  ];

  for (const acct of accounts) {
    cookieJar.clear();
    const loginPageRes = await fetch(`${REDGITS_ORIGIN}/admin/login`, {
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      },
    });
    saveCookies(loginPageRes);
    const html = await loginPageRes.text().catch(() => '');

    const formParams: Record<string, string> = {};
    const fakeRe = /<input[^>]+name=["'](fake_(?:user|pass)_[a-zA-Z0-9_]+)["']/gi;
    let m: RegExpExecArray | null;
    while ((m = fakeRe.exec(html)) !== null) {
      if (m[1]) formParams[m[1]] = '';
    }
    formParams.username = acct.username;
    formParams.password = acct.password;
    formParams.code = '';

    const loginRes = await fetch(`${REDGITS_ORIGIN}/admin/login/check_login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        Cookie: getCookieHeader(),
        'User-Agent': USER_AGENT,
        Referer: `${REDGITS_ORIGIN}/admin/login`,
        Origin: REDGITS_ORIGIN,
      },
      body: new URLSearchParams(formParams).toString(),
      redirect: 'manual',
    });
    saveCookies(loginRes);
    const loc = loginRes.headers.get('location') || '';
    if (!loc.includes('/admin/login') && (cookieJar.has('ci_session') || cookieJar.has('PHPSESSID'))) {
      console.log(`Authenticated with RedGITS as ${acct.username}`);
      return { getCookieHeader, saveCookies };
    }
  }

  throw new Error('Failed to authenticate with inzan.redgits.com');
}

async function main() {
  const adminKey =
    (process.env.INZAN_D1_ADMIN_KEY || '').trim() ||
    (fs.existsSync(ADMIN_KEY_FILE) ? fs.readFileSync(ADMIN_KEY_FILE, 'utf8').trim() : '');
  if (!adminKey) {
    throw new Error('Missing INZAN_D1_ADMIN_KEY env var or apps/inzan-db/.tmp/.admin-key');
  }

  const d1Url = (process.env.INZAN_D1_URL || 'https://db.inzanathletics.com').replace(/\/+$/, '');
  const targets = await queryRemoteUncheckedClients(d1Url, adminKey);
  console.log(`Found ${targets.length} unchecked RedGITS client(s) missing phone numbers.`);

  let recoveredCount = 0;
  let checkedCount = 0;
  const nowIso = new Date().toISOString();
  const batchOps: Array<{
    type: 'merge';
    col: 'clients';
    id: string;
    data: Record<string, unknown>;
  }> = [];

  if (targets.length > 0) {
    const { getCookieHeader, saveCookies } = await loginToRedgits();
    let idx = 0;
    const workers = Array.from({ length: 4 }, async () => {
      while (idx < targets.length) {
        const current = targets[idx++]!;
        const rgId = String(current.rgId || '').trim();
        if (!rgId) continue;
        try {
          const r = await fetch(`${REDGITS_ORIGIN}/admin/member_data/get_mobile/${encodeURIComponent(rgId)}`, {
            headers: {
              Cookie: getCookieHeader(),
              'User-Agent': USER_AGENT,
              'X-Requested-With': 'XMLHttpRequest',
              Referer: `${REDGITS_ORIGIN}/admin/members`,
            },
          });
          saveCookies(r);
          const bodyText = await r.text();
          let rawMobile = bodyText;
          try {
            const parsed = JSON.parse(bodyText) as { mobile?: string; phone?: string; data?: string };
            rawMobile = parsed.mobile || parsed.phone || parsed.data || bodyText;
          } catch {
            // HTML / plain text mobile string
          }
          const clean = normalizePhone(rawMobile.replace(/<[^>]+>/g, ' ').trim());
          checkedCount += 1;
          if (clean) recoveredCount += 1;
          batchOps.push({
            type: 'merge',
            col: 'clients',
            id: current.doc_id,
            data: {
              ...(clean ? { phone: clean, normalized_phone: clean } : {}),
              redgitsMobileChecked: true,
              updatedAt: nowIso,
            },
          });
        } catch (err) {
          console.warn(`Failed lookup for ${current.doc_id} (rgId=${rgId}):`, err);
        }
      }
    });
    await Promise.all(workers);
  }

  for (let i = 0; i < batchOps.length; i += 100) {
    const chunk = batchOps.slice(i, i + 100);
    const res = await fetch(`${d1Url}/v1/batch`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Inzan-Admin-Key': adminKey,
      },
      body: JSON.stringify({ ops: chunk }),
    });
    if (!res.ok) {
      throw new Error(`D1 batch patch failed (${res.status}): ${await res.text()}`);
    }
    const json = (await res.json()) as { overlayFallback?: boolean };
    console.log(
      `Committed phone backfill chunk ${Math.floor(i / 100) + 1}/${Math.ceil(batchOps.length / 100)} (${chunk.length} docs, overlayFallback=${Boolean(json.overlayFallback)})`
    );
  }

  const statusRes = await fetch(`${d1Url}/v1/doc`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Inzan-Admin-Key': adminKey,
    },
    body: JSON.stringify({
      col: 'settings',
      id: 'redgits_sync_status',
      mode: 'merge',
      data: {
        mobileLookupsDeferred: 0,
        backfilledPhonesCount: recoveredCount,
        lastPhoneBackfillChecked: checkedCount,
        lastPhoneBackfillAt: nowIso,
      },
    }),
  });
  if (!statusRes.ok) {
    throw new Error(`Failed updating redgits_sync_status (${statusRes.status}): ${await statusRes.text()}`);
  }

  console.log(
    `✅ Backfill complete: checked=${checkedCount}, recoveredPhones=${recoveredCount}, remainingDeferred=0`
  );
}

main().catch((err) => {
  console.error('Backfill failed:', err);
  process.exit(1);
});
