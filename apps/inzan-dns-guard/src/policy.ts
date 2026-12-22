export const ZONE_NAME = 'inzanathletics.com';
export const OWNER_TAG = 'owner-claude-managed';
export const MAX_COMMENT_LENGTH = 100;

export const PROTECTED_HOSTS: readonly string[] = Object.freeze([
  'admin.inzanathletics.com',
  'db.inzanathletics.com',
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
  'autodiscover.inzanathletics.com',
  'autoconfig.inzanathletics.com',
]);

export const PROTECTED_LABEL_FRAGMENTS: readonly string[] = Object.freeze([
  '_dmarc',
  '_domainkey',
  '_acme-challenge',
  '_mta-sts',
  'mta-sts',
  '_bimi',
  '_smtp',
  '_cf-custom-hostname',
]);

export const ALLOWED_RECORD_TYPES: ReadonlySet<string> = new Set([
  'A',
  'AAAA',
  'CNAME',
  'TXT',
  'SRV',
  'CAA',
]);

export const BLOCKED_TXT_PREFIXES: readonly string[] = Object.freeze([
  'v=spf1',
  'v=dmarc1',
  'v=dkim1',
]);

const DNS_LABEL_RX = /^[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?$/;

export function getProtectedHostsForZone(zone: string = ZONE_NAME): readonly string[] {
  const normZone = zone.trim().toLowerCase().replace(/\.+$/, '');
  if (normZone === ZONE_NAME) return PROTECTED_HOSTS;
  return PROTECTED_HOSTS.map((host) =>
    host.endsWith(`.${ZONE_NAME}`)
      ? `${host.slice(0, -(ZONE_NAME.length + 1))}.${normZone}`
      : host
  );
}

export function normalizeHostname(
  raw: string,
  zone: string = ZONE_NAME
): { ok: true; fqdn: string } | { ok: false; reason: string } {
  const normZone = zone.trim().toLowerCase().replace(/\.+$/, '');
  const trimmed = String(raw ?? '').trim().toLowerCase().replace(/\.+$/, '');

  if (!trimmed) {
    return { ok: false, reason: 'Hostname is required.' };
  }
  if (/\s/.test(trimmed)) {
    return { ok: false, reason: 'Hostname must not contain whitespace.' };
  }
  if (trimmed.includes('*')) {
    return {
      ok: false,
      reason: `Wildcard records (*.${normZone}) are strictly blocked because they can shadow or break CRM subdomains.`,
    };
  }
  if (trimmed === '@' || trimmed === normZone) {
    return {
      ok: false,
      reason: `Root apex (${normZone}) is protected and cannot be modified by this endpoint.`,
    };
  }
  if (trimmed.startsWith('.') || trimmed.includes('..')) {
    return { ok: false, reason: `Invalid hostname syntax: "${raw}".` };
  }

  let fqdn: string;
  if (trimmed.endsWith(`.${normZone}`)) {
    fqdn = trimmed;
  } else if (!trimmed.includes('.')) {
    fqdn = `${trimmed}.${normZone}`;
  } else {
    return {
      ok: false,
      reason: `Hostname "${trimmed}" is outside the allowed zone "${normZone}".`,
    };
  }

  if (fqdn.length > 253) {
    return { ok: false, reason: 'Hostname exceeds maximum DNS length (253 characters).' };
  }

  const subPart = fqdn.slice(0, -(normZone.length + 1));
  if (!subPart) {
    return { ok: false, reason: `Root apex (${normZone}) is protected.` };
  }

  const labels = subPart.split('.');
  for (const label of labels) {
    if (!DNS_LABEL_RX.test(label)) {
      return {
        ok: false,
        reason: `Invalid DNS label "${label}" in hostname "${fqdn}".`,
      };
    }
  }

  return { ok: true, fqdn };
}

export function isProtectedHostname(
  rawFqdn: string,
  zone: string = ZONE_NAME
): { protected: boolean; reason?: string } {
  const normZone = zone.trim().toLowerCase().replace(/\.+$/, '');
  const fqdn = String(rawFqdn ?? '').trim().toLowerCase().replace(/\.+$/, '');

  if (!fqdn || fqdn === '@' || fqdn === normZone) {
    return {
      protected: true,
      reason: `Root apex (${normZone}) is protected.`,
    };
  }
  if (fqdn.includes('*')) {
    return {
      protected: true,
      reason: `Wildcard hostnames (*.${normZone}) are strictly blocked.`,
    };
  }

  const protectedHosts = getProtectedHostsForZone(normZone);
  for (const host of protectedHosts) {
    if (fqdn === host || fqdn.endsWith(`.${host}`)) {
      return {
        protected: true,
        reason: `Hostname "${fqdn}" is protected (matches or is nested under "${host}").`,
      };
    }
  }

  const labels = fqdn.endsWith(`.${normZone}`)
    ? fqdn.slice(0, -(normZone.length + 1)).split('.')
    : fqdn.split('.');
  for (const label of labels) {
    for (const frag of PROTECTED_LABEL_FRAGMENTS) {
      if (label === frag || label.includes(frag)) {
        return {
          protected: true,
          reason: `Hostname "${fqdn}" contains protected infrastructure label "${frag}".`,
        };
      }
    }
  }

  return { protected: false };
}

export function hasOwnerTag(comment: string | null | undefined): boolean {
  return String(comment ?? '').toLowerCase().includes(OWNER_TAG);
}

function sanitizePurpose(purpose?: string): string {
  const cleaned = String(purpose ?? 'owner subdomain')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return cleaned || 'owner subdomain';
}

export function formatOwnerComment(purpose?: string, now: Date = new Date()): string {
  const dateIso = now.toISOString().slice(0, 10);
  const prefix = `${OWNER_TAG} | created ${dateIso} | `;
  const avail = Math.max(0, MAX_COMMENT_LENGTH - prefix.length);
  const safePurpose = sanitizePurpose(purpose).slice(0, avail).trim();
  return (prefix + safePurpose).slice(0, MAX_COMMENT_LENGTH);
}

export function preserveOwnerComment(
  existingComment: string | null | undefined,
  newPurpose?: string,
  now: Date = new Date()
): string {
  const current = String(existingComment ?? '').trim();
  if (newPurpose && newPurpose.trim()) {
    const dateIso = now.toISOString().slice(0, 10);
    const createdMatch = current.match(/created\s+(\d{4}-\d{2}-\d{2})/i);
    const createdDate = createdMatch ? createdMatch[1] : dateIso;
    const prefix = `${OWNER_TAG} | created ${createdDate} | `;
    const avail = Math.max(0, MAX_COMMENT_LENGTH - prefix.length);
    return (prefix + sanitizePurpose(newPurpose).slice(0, avail).trim()).slice(
      0,
      MAX_COMMENT_LENGTH
    );
  }
  if (hasOwnerTag(current)) {
    return current.slice(0, MAX_COMMENT_LENGTH);
  }
  return formatOwnerComment('updated via inzan-dns-guard', now);
}

export interface DnsMutationInput {
  name: string;
  type: string;
  content: string;
  purpose?: string;
  proxied?: boolean;
  ttl?: number;
}

export type ValidatedDnsMutation =
  | {
      ok: true;
      fqdn: string;
      type: string;
      content: string;
      proxied: boolean;
      ttl: number;
      comment: string;
    }
  | { ok: false; reason: string };

export function validateDnsMutation(
  input: DnsMutationInput,
  zone: string = ZONE_NAME,
  now: Date = new Date()
): ValidatedDnsMutation {
  const hostResult = normalizeHostname(input.name, zone);
  if (!hostResult.ok) return hostResult;

  const protectedCheck = isProtectedHostname(hostResult.fqdn, zone);
  if (protectedCheck.protected) {
    return {
      ok: false,
      reason: protectedCheck.reason || `Hostname "${hostResult.fqdn}" is protected.`,
    };
  }

  const type = String(input.type ?? '').trim().toUpperCase();
  if (!ALLOWED_RECORD_TYPES.has(type)) {
    return {
      ok: false,
      reason: `Record type "${type || '(empty)'}" is not allowed. Allowed types: ${Array.from(ALLOWED_RECORD_TYPES).join(', ')}.`,
    };
  }

  const content = String(input.content ?? '').trim();
  if (!content) {
    return { ok: false, reason: 'Record content is required.' };
  }

  if (type === 'TXT') {
    const normalizedTxt = content.replace(/^["'\s]+/, '').toLowerCase();
    for (const prefix of BLOCKED_TXT_PREFIXES) {
      if (normalizedTxt.startsWith(prefix)) {
        return {
          ok: false,
          reason: `TXT record starting with "${prefix}" is blocked to protect email authentication.`,
        };
      }
    }
  }

  let ttl = 1;
  if (input.ttl !== undefined && input.ttl !== null) {
    const numericTtl = Number(input.ttl);
    if (
      !Number.isInteger(numericTtl) ||
      (numericTtl !== 1 && (numericTtl < 60 || numericTtl > 86400))
    ) {
      return {
        ok: false,
        reason: 'TTL must be 1 (Auto) or an integer between 60 and 86400 seconds.',
      };
    }
    ttl = numericTtl;
  }

  const proxyEligible = type === 'A' || type === 'AAAA' || type === 'CNAME';
  const proxied = proxyEligible ? Boolean(input.proxied ?? false) : false;

  return {
    ok: true,
    fqdn: hostResult.fqdn,
    type,
    content,
    proxied,
    ttl,
    comment: formatOwnerComment(input.purpose, now),
  };
}

export function timingSafeEqualStr(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  const maxLen = Math.max(ab.length, bb.length);
  let diff = ab.length ^ bb.length;
  for (let i = 0; i < maxLen; i += 1) {
    diff |= (ab[i] ?? 0) ^ (bb[i] ?? 0);
  }
  return diff === 0;
}
