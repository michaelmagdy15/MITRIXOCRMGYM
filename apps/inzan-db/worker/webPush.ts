// Pure Web Crypto API Web Push Engine for Cloudflare Workers
// Implements RFC 8292 (VAPID ES256 JWT) & RFC 8291 (Message Encryption with aes128gcm)

export interface WebPushSubscriptionKeys {
  p256dh: string;
  auth: string;
}

export interface WebPushSubscription {
  endpoint: string;
  keys: WebPushSubscriptionKeys;
  platform?: string;
  userAgent?: string;
  updatedAt?: string;
}

export interface WebPushPayload {
  title: string;
  body: string;
  icon?: string;
  badge?: string;
  tag?: string;
  url?: string;
  vibrate?: number[];
  requireInteraction?: boolean;
  renotify?: boolean;
  actions?: Array<{ action: string; title: string }>;
  data?: Record<string, unknown>;
}

export interface VapidConfig {
  publicKey: string; // 65-byte uncompressed P-256 public key (base64url, 87 chars)
  privateKey: string; // 32-byte raw P-256 private scalar d (base64url, 43 chars)
  subject: string; // e.g. 'mailto:admin@inzanathletics.com' or 'https://admin.inzanathletics.com'
}

export interface WebPushSendResult {
  endpoint: string;
  ok: boolean;
  status: number;
  expired?: boolean;
  error?: string;
}

export interface WebPushBatchResult {
  sentCount: number;
  failedCount: number;
  expiredEndpoints: string[];
  errors: Array<{ endpoint: string; status: number; message: string; error: string }>;
  results: WebPushSendResult[];
}

const textEncoder = new TextEncoder();

export function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function base64UrlDecode(input: string): Uint8Array {
  const normalized = input.trim().replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function concatBytes(...chunks: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

export function isValidWebPushSubscription(val: unknown): val is WebPushSubscription {
  if (!val || typeof val !== 'object') return false;
  const candidate = val as {
    endpoint?: unknown;
    keys?: { p256dh?: unknown; auth?: unknown } | null;
  };
  if (typeof candidate.endpoint !== 'string') return false;
  const endpoint = candidate.endpoint.trim();
  if (!endpoint.startsWith('https://')) return false;
  try {
    new URL(endpoint);
  } catch {
    return false;
  }
  if (!candidate.keys || typeof candidate.keys !== 'object') return false;
  if (typeof candidate.keys.p256dh !== 'string' || candidate.keys.p256dh.trim().length < 20) {
    return false;
  }
  if (typeof candidate.keys.auth !== 'string' || candidate.keys.auth.trim().length < 10) {
    return false;
  }
  return true;
}

export function extractValidWebPushSubscriptions(...sources: unknown[]): WebPushSubscription[] {
  const seen = new Set<string>();
  const out: WebPushSubscription[] = [];
  const consider = (item: unknown) => {
    if (!isValidWebPushSubscription(item)) return;
    const cleanEndpoint = item.endpoint.trim();
    if (seen.has(cleanEndpoint)) return;
    seen.add(cleanEndpoint);
    out.push({
      endpoint: cleanEndpoint,
      keys: {
        p256dh: item.keys.p256dh.trim(),
        auth: item.keys.auth.trim(),
      },
      ...(typeof item.platform === 'string' ? { platform: item.platform } : {}),
      ...(typeof item.userAgent === 'string' ? { userAgent: item.userAgent } : {}),
      ...(typeof item.updatedAt === 'string' ? { updatedAt: item.updatedAt } : {}),
    });
  };
  for (const src of sources) {
    if (Array.isArray(src)) {
      for (const item of src) consider(item);
    } else {
      consider(src);
    }
  }
  return out;
}

async function hmacSha256(keyBytes: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(keyBytes),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', cryptoKey, toArrayBuffer(data));
  return new Uint8Array(sig);
}

/**
 * Generates an RFC 8292 `Authorization: vapid t=..., k=...` header signed with ES256 (ECDSA P-256).
 */
export async function createVapidAuthHeader(
  endpoint: string,
  vapid: VapidConfig,
  expirationSeconds = 12 * 3600
): Promise<string> {
  const pubBytes = base64UrlDecode(vapid.publicKey);
  if (pubBytes.length !== 65 || pubBytes[0] !== 0x04) {
    throw new Error('VAPID publicKey must be 65-byte uncompressed P-256 point');
  }
  const privBytes = base64UrlDecode(vapid.privateKey);
  if (privBytes.length !== 32) {
    throw new Error('VAPID privateKey must be 32-byte raw P-256 scalar');
  }

  const x = base64UrlEncode(pubBytes.slice(1, 33));
  const y = base64UrlEncode(pubBytes.slice(33, 65));
  const d = base64UrlEncode(privBytes);

  const signingKey = await crypto.subtle.importKey(
    'jwk',
    {
      kty: 'EC',
      crv: 'P-256',
      x,
      y,
      d,
      ext: true,
    },
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  );

  const aud = new URL(endpoint).origin;
  const nowSec = Math.floor(Date.now() / 1000);
  const exp = nowSec + Math.max(60, Math.min(24 * 3600, Math.floor(expirationSeconds)));

  const headerB64 = base64UrlEncode(textEncoder.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claimsB64 = base64UrlEncode(
    textEncoder.encode(JSON.stringify({ aud, exp, sub: vapid.subject }))
  );
  const unsignedToken = `${headerB64}.${claimsB64}`;

  // Web Crypto ECDSA returns IEEE P1363 raw 64-byte (r || s), which ES256 JWT requires directly.
  const sigBuf = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    signingKey,
    toArrayBuffer(textEncoder.encode(unsignedToken))
  );
  const sigB64 = base64UrlEncode(new Uint8Array(sigBuf));
  const jwt = `${unsignedToken}.${sigB64}`;
  return `vapid t=${jwt}, k=${vapid.publicKey}`;
}

/**
 * Encrypts a UTF-8 Web Push JSON payload using RFC 8291 (`aes128gcm`).
 */
export async function encryptWebPushPayload(
  subscription: WebPushSubscription,
  payloadJson: string
): Promise<Uint8Array> {
  const uaPublicBytes = base64UrlDecode(subscription.keys.p256dh);
  if (uaPublicBytes.length !== 65 || uaPublicBytes[0] !== 0x04) {
    throw new Error('Subscription p256dh key must be 65-byte uncompressed P-256 point');
  }
  const authSecret = base64UrlDecode(subscription.keys.auth);
  if (authSecret.length < 16) {
    throw new Error('Subscription auth secret must be at least 16 bytes');
  }

  const uaPublicKey = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(uaPublicBytes),
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );

  const asKeyPair = (await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits']
  )) as CryptoKeyPair;

  const asPublicBytes = new Uint8Array(
    (await crypto.subtle.exportKey('raw', asKeyPair.publicKey)) as ArrayBuffer
  );
  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: 'ECDH', public: uaPublicKey } as unknown as SubtleCryptoDeriveKeyAlgorithm,
      asKeyPair.privateKey,
      256
    )
  );

  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);

  // RFC 8291 Section 3.3 Key Derivation
  const prkKey = await hmacSha256(authSecret, ecdhSecret);
  const keyInfo = concatBytes(
    textEncoder.encode('WebPush: info\0'),
    uaPublicBytes,
    asPublicBytes,
    new Uint8Array([0x01])
  );
  const ikm = (await hmacSha256(prkKey, keyInfo)).slice(0, 32);

  // RFC 8188 aes128gcm CEK & Nonce derivation
  const prk = await hmacSha256(salt, ikm);
  const cek = (
    await hmacSha256(
      prk,
      concatBytes(textEncoder.encode('Content-Encoding: aes128gcm\0'), new Uint8Array([0x01]))
    )
  ).slice(0, 16);
  const nonce = (
    await hmacSha256(
      prk,
      concatBytes(textEncoder.encode('Content-Encoding: nonce\0'), new Uint8Array([0x01]))
    )
  ).slice(0, 12);

  const plaintext = textEncoder.encode(payloadJson);
  // RFC 8188 final record delimiter 0x02 (last & only record, zero extra padding)
  const paddedPlaintext = concatBytes(plaintext, new Uint8Array([0x02]));

  const aesKey = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(cek),
    { name: 'AES-GCM' },
    false,
    ['encrypt']
  );
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(nonce), tagLength: 128 },
      aesKey,
      toArrayBuffer(paddedPlaintext)
    )
  );

  // RFC 8188 86-byte binary header: salt (16) || rs (4, BE=4096) || idlen (1, =65) || keyid (65)
  const recordHeader = new Uint8Array(21);
  recordHeader.set(salt, 0);
  const view = new DataView(recordHeader.buffer);
  view.setUint32(16, 4096, false);
  recordHeader[20] = asPublicBytes.length;

  return concatBytes(recordHeader, asPublicBytes, ciphertext);
}

export async function sendWebPushNotification(
  subscription: WebPushSubscription,
  payload: WebPushPayload,
  vapid: VapidConfig,
  options?: {
    ttl?: number;
    urgency?: 'very-low' | 'low' | 'normal' | 'high';
    fetchImpl?: typeof fetch;
  }
): Promise<WebPushSendResult> {
  const fetcher = options?.fetchImpl ?? fetch;
  const endpoint = subscription.endpoint.trim();

  try {
    const payloadJson = JSON.stringify(payload);
    const [encryptedBody, authHeader] = await Promise.all([
      encryptWebPushPayload(subscription, payloadJson),
      createVapidAuthHeader(endpoint, vapid),
    ]);

    const ttl =
      typeof options?.ttl === 'number' && Number.isFinite(options.ttl)
        ? Math.max(0, Math.min(2419200, Math.floor(options.ttl)))
        : 86400;
    const urgency = options?.urgency || 'high';

    const res = await fetcher(endpoint, {
      method: 'POST',
      headers: {
        Authorization: authHeader,
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        TTL: String(ttl),
        Urgency: urgency,
      },
      body: toArrayBuffer(encryptedBody),
    });

    if (res.status >= 200 && res.status < 300) {
      return { endpoint, ok: true, status: res.status };
    }

    const errText = await res.text().catch(() => '');
    const expired = res.status === 404 || res.status === 410;
    return {
      endpoint,
      ok: false,
      status: res.status,
      expired,
      error: errText ? `HTTP ${res.status}: ${errText.slice(0, 200)}` : `HTTP ${res.status}`,
    };
  } catch (err) {
    return {
      endpoint,
      ok: false,
      status: 0,
      expired: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function sendWebPushBatch(
  subscriptions: WebPushSubscription[],
  payload: WebPushPayload,
  vapid: VapidConfig,
  options?: {
    ttl?: number;
    urgency?: 'very-low' | 'low' | 'normal' | 'high';
    fetchImpl?: typeof fetch;
  }
): Promise<WebPushBatchResult> {
  const validSubs = extractValidWebPushSubscriptions(subscriptions);
  if (validSubs.length === 0) {
    return {
      sentCount: 0,
      failedCount: 0,
      expiredEndpoints: [],
      errors: [],
      results: [],
    };
  }

  const results: WebPushSendResult[] = [];
  for (let i = 0; i < validSubs.length; i += 25) {
    const chunk = validSubs.slice(i, i + 25);
    const chunkResults = await Promise.all(
      chunk.map((sub) => sendWebPushNotification(sub, payload, vapid, options))
    );
    results.push(...chunkResults);
  }

  let sentCount = 0;
  let failedCount = 0;
  const expiredEndpoints: string[] = [];
  const errors: Array<{ endpoint: string; status: number; message: string; error: string }> = [];

  for (const r of results) {
    if (r.ok) {
      sentCount += 1;
    } else {
      failedCount += 1;
      if (r.expired) {
        expiredEndpoints.push(r.endpoint);
      }
      errors.push({
        endpoint: r.endpoint,
        status: r.status,
        message: r.error || 'Web Push delivery failed',
        error: r.expired ? 'SubscriptionExpired' : 'WebPushError',
      });
    }
  }

  return {
    sentCount,
    failedCount,
    expiredEndpoints,
    errors,
    results,
  };
}
