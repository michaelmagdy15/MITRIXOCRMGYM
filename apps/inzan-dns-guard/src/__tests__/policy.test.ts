import { describe, expect, it } from 'vitest';
import {
  OWNER_TAG,
  formatOwnerComment,
  hasOwnerTag,
  isProtectedHostname,
  normalizeHostname,
  preserveOwnerComment,
  timingSafeEqualStr,
  validateDnsMutation,
} from '../policy';

const FIXED_DATE = new Date('2026-12-22T12:00:00.000Z');

describe('inzan-dns-guard policy', () => {
  it('blocks protected CRM, API, apex, wildcard, email, and foreign hosts', () => {
    const blockedHosts = [
      'admin.inzanathletics.com',
      'ADMIN.INZANATHLETICS.COM.',
      'db.inzanathletics.com',
      'sub.admin.inzanathletics.com',
      'staging.db.inzanathletics.com',
      'crm.inzanathletics.com',
      'app.inzanathletics.com',
      'portal.inzanathletics.com',
      'members.inzanathletics.com',
      'guest.inzanathletics.com',
      'kiosk.inzanathletics.com',
      'ops.inzanathletics.com',
      'owner-ops.inzanathletics.com',
      'staff-roles.inzanathletics.com',
      'guidebook.inzanathletics.com',
      'cdn.inzanathletics.com',
      'www.inzanathletics.com',
      'mail.inzanathletics.com',
      'inzanathletics.com',
      '@',
      '*.inzanathletics.com',
      '*.shop.inzanathletics.com',
      '_dmarc.inzanathletics.com',
      's1._domainkey.inzanathletics.com',
      '_acme-challenge.shop.inzanathletics.com',
      '_cf-custom-hostname.events.inzanathletics.com',
      'evil.com',
    ];

    for (const host of blockedHosts) {
      const res = validateDnsMutation(
        { name: host, type: 'CNAME', content: 'target.example.com' },
        undefined,
        FIXED_DATE
      );
      expect(res.ok, `Expected "${host}" to be blocked`).toBe(false);
    }
  });

  it('normalizes short labels and full valid FQDNs cleanly', () => {
    expect(normalizeHostname('shop')).toEqual({ ok: true, fqdn: 'shop.inzanathletics.com' });
    expect(normalizeHostname('EVENTS.INZANATHLETICS.COM.')).toEqual({
      ok: true,
      fqdn: 'events.inzanathletics.com',
    });
    expect(normalizeHostname('sgf.inzanathletics.com')).toEqual({
      ok: true,
      fqdn: 'sgf.inzanathletics.com',
    });
    expect(normalizeHostname('_vercel.shop.inzanathletics.com')).toEqual({
      ok: true,
      fqdn: '_vercel.shop.inzanathletics.com',
    });
    expect(isProtectedHostname('events.inzanathletics.com').protected).toBe(false);
  });

  it('blocks disallowed record types and email-auth TXT prefixes', () => {
    for (const type of ['MX', 'NS', 'SOA', 'DS']) {
      const res = validateDnsMutation({
        name: 'events',
        type,
        content: 'mail.example.com',
      });
      expect(res.ok, `Expected type "${type}" to be blocked`).toBe(false);
    }

    for (const content of [
      'v=spf1 include:_spf.google.com ~all',
      '"v=DMARC1; p=reject"',
      '  v=dkim1; k=rsa; p=ABC',
    ]) {
      const res = validateDnsMutation({
        name: 'events',
        type: 'TXT',
        content,
      });
      expect(res.ok, `Expected TXT "${content}" to be blocked`).toBe(false);
    }
  });

  it('allows valid subdomains, defaults proxied=false, forces TXT proxied=false, and tags comments', () => {
    const cnameRes = validateDnsMutation(
      {
        name: 'events',
        type: 'cname',
        content: 'cname.vercel-dns.com',
        purpose: 'Ramadan Tournament landing page',
      },
      undefined,
      FIXED_DATE
    );
    expect(cnameRes.ok).toBe(true);
    if (cnameRes.ok) {
      expect(cnameRes.fqdn).toBe('events.inzanathletics.com');
      expect(cnameRes.type).toBe('CNAME');
      expect(cnameRes.proxied).toBe(false);
      expect(cnameRes.ttl).toBe(1);
      expect(cnameRes.comment).toBe(
        `${OWNER_TAG} | created 2026-12-22 | Ramadan Tournament landing page`
      );
      expect(hasOwnerTag(cnameRes.comment)).toBe(true);
    }

    const txtRes = validateDnsMutation(
      {
        name: '_vercel.events.inzanathletics.com',
        type: 'TXT',
        content: 'vc-domain-verify=abc123',
        proxied: true,
        ttl: 300,
      },
      undefined,
      FIXED_DATE
    );
    expect(txtRes.ok).toBe(true);
    if (txtRes.ok) {
      expect(txtRes.proxied).toBe(false);
      expect(txtRes.ttl).toBe(300);
    }
  });

  it('truncates comments to <= 100 chars and preserves owner tag on updates', () => {
    const longPurpose = 'x'.repeat(200);
    const created = formatOwnerComment(longPurpose, FIXED_DATE);
    expect(created.length).toBeLessThanOrEqual(100);
    expect(hasOwnerTag(created)).toBe(true);

    const kept = preserveOwnerComment(
      `${OWNER_TAG} | created 2026-12-01 | Old purpose`,
      undefined,
      FIXED_DATE
    );
    expect(kept).toBe(`${OWNER_TAG} | created 2026-12-01 | Old purpose`);

    const renamed = preserveOwnerComment(
      `${OWNER_TAG} | created 2026-12-01 | Old purpose`,
      'New landing page',
      FIXED_DATE
    );
    expect(renamed).toBe(`${OWNER_TAG} | created 2026-12-01 | New landing page`);
  });

  it('compares tokens with constant-time equality', () => {
    expect(timingSafeEqualStr('secret-123', 'secret-123')).toBe(true);
    expect(timingSafeEqualStr('secret-123', 'secret-124')).toBe(false);
    expect(timingSafeEqualStr('secret-123', 'secret-1234')).toBe(false);
  });
});
