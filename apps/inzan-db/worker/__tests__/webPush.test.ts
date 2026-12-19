import { describe, expect, it } from 'vitest';
import {
  base64UrlDecode,
  base64UrlEncode,
  createVapidAuthHeader,
  encryptWebPushPayload,
  sendWebPushBatch,
  type VapidConfig,
  type WebPushSubscription,
} from '../webPush';

async function hmacSha256Test(keyBytes: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const k = await crypto.subtle.importKey(
    'raw',
    keyBytes.buffer.slice(keyBytes.byteOffset, keyBytes.byteOffset + keyBytes.byteLength),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign(
    'HMAC',
    k,
    data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)
  );
  return new Uint8Array(sig);
}

function concatTest(...chunks: Uint8Array[]): Uint8Array {
  let len = 0;
  for (const c of chunks) len += c.length;
  const out = new Uint8Array(len);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

describe('worker/webPush (RFC 8291 + RFC 8292)', () => {
  it('encrypts a payload with aes128gcm that decrypts cleanly using subscriber ECDH private key', async () => {
    // Generate subscriber P-256 ECDH keypair + 16-byte auth secret
    const uaKeys = (await crypto.subtle.generateKey(
      { name: 'ECDH', namedCurve: 'P-256' },
      true,
      ['deriveBits']
    )) as CryptoKeyPair;
    const uaPublicBytes = new Uint8Array(
      (await crypto.subtle.exportKey('raw', uaKeys.publicKey)) as ArrayBuffer
    );
    const authSecret = crypto.getRandomValues(new Uint8Array(16));

    const subscription: WebPushSubscription = {
      endpoint: 'https://fcm.googleapis.com/fcm/send/test-endpoint-123',
      keys: {
        p256dh: base64UrlEncode(uaPublicBytes),
        auth: base64UrlEncode(authSecret),
      },
    };

    const original = JSON.stringify({
      title: 'INZAN ATHLETICS: Call Ahmed',
      body: 'Tap to dial +201012345678 now',
      data: { type: 'CLICK_TO_CALL', phoneNumber: '+201012345678' },
    });

    const encrypted = await encryptWebPushPayload(subscription, original);
    // Minimum RFC 8188 header = 16 salt + 4 rs + 1 idlen + 65 keyid = 86 bytes
    expect(encrypted.length).toBeGreaterThan(86 + 16);

    // Parse RFC 8188 header independently
    const salt = encrypted.slice(0, 16);
    const rs = new DataView(encrypted.buffer, encrypted.byteOffset, encrypted.byteLength).getUint32(16, false);
    const idlen = encrypted[20];
    expect(rs).toBe(4096);
    expect(idlen).toBe(65);

    const asPublicBytes = encrypted.slice(21, 21 + idlen);
    const ciphertext = encrypted.slice(21 + idlen);

    // Subscriber independently derives shared ECDH secret + CEK + nonce
    const asPublicKey = await crypto.subtle.importKey(
      'raw',
      asPublicBytes,
      { name: 'ECDH', namedCurve: 'P-256' },
      false,
      []
    );
    const sharedSecret = new Uint8Array(
      await crypto.subtle.deriveBits(
        { name: 'ECDH', public: asPublicKey } as unknown as SubtleCryptoDeriveKeyAlgorithm,
        uaKeys.privateKey,
        256
      )
    );

    const te = new TextEncoder();
    const prkKey = await hmacSha256Test(authSecret, sharedSecret);
    const ikm = (
      await hmacSha256Test(
        prkKey,
        concatTest(te.encode('WebPush: info\0'), uaPublicBytes, asPublicBytes, new Uint8Array([0x01]))
      )
    ).slice(0, 32);

    const prk = await hmacSha256Test(salt, ikm);
    const cek = (
      await hmacSha256Test(prk, concatTest(te.encode('Content-Encoding: aes128gcm\0'), new Uint8Array([0x01])))
    ).slice(0, 16);
    const nonce = (
      await hmacSha256Test(prk, concatTest(te.encode('Content-Encoding: nonce\0'), new Uint8Array([0x01])))
    ).slice(0, 12);

    const aesKey = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['decrypt']);
    const paddedPlaintext = new Uint8Array(
      await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce, tagLength: 128 }, aesKey, ciphertext)
    );

    expect(paddedPlaintext[paddedPlaintext.length - 1]).toBe(0x02);
    const decoded = new TextDecoder().decode(paddedPlaintext.slice(0, -1));
    expect(decoded).toBe(original);
  });

  it('signs a valid RFC 8292 ES256 VAPID Authorization header verifiable with the public key', async () => {
    const vapidKeys = (await crypto.subtle.generateKey(
      { name: 'ECDSA', namedCurve: 'P-256' },
      true,
      ['sign', 'verify']
    )) as CryptoKeyPair;
    const pubRaw = new Uint8Array(
      (await crypto.subtle.exportKey('raw', vapidKeys.publicKey)) as ArrayBuffer
    );
    const jwk = (await crypto.subtle.exportKey('jwk', vapidKeys.privateKey)) as JsonWebKey;
    const vapid: VapidConfig = {
      publicKey: base64UrlEncode(pubRaw),
      privateKey: jwk.d!,
      subject: 'mailto:admin@inzanathletics.com',
    };

    const header = await createVapidAuthHeader(
      'https://fcm.googleapis.com/fcm/send/abc-xyz',
      vapid
    );
    expect(header.startsWith('vapid t=')).toBe(true);
    const match = header.match(/^vapid t=([^,]+),\s*k=(.+)$/);
    expect(match).not.toBeNull();
    const jwt = match![1];
    const pubParam = match![2];
    expect(pubParam).toBe(vapid.publicKey);

    const [hdrB64, claimsB64, sigB64] = jwt.split('.');
    const claims = JSON.parse(new TextDecoder().decode(base64UrlDecode(claimsB64)));
    expect(claims.aud).toBe('https://fcm.googleapis.com');
    expect(claims.sub).toBe('mailto:admin@inzanathletics.com');
    expect(claims.exp).toBeGreaterThan(Math.floor(Date.now() / 1000));

    const verified = await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      vapidKeys.publicKey,
      base64UrlDecode(sigB64),
      new TextEncoder().encode(`${hdrB64}.${claimsB64}`)
    );
    expect(verified).toBe(true);
  });

  it('tracks delivered vs 410 expired subscriptions and deduplicates endpoints in sendWebPushBatch', async () => {
    const vapidKeys = (await crypto.subtle.generateKey(
      { name: 'ECDSA', namedCurve: 'P-256' },
      true,
      ['sign']
    )) as CryptoKeyPair;
    const pubRaw = new Uint8Array(
      (await crypto.subtle.exportKey('raw', vapidKeys.publicKey)) as ArrayBuffer
    );
    const jwk = (await crypto.subtle.exportKey('jwk', vapidKeys.privateKey)) as JsonWebKey;
    const vapid: VapidConfig = {
      publicKey: base64UrlEncode(pubRaw),
      privateKey: jwk.d!,
      subject: 'mailto:admin@inzanathletics.com',
    };

    const uaKeys = (await crypto.subtle.generateKey(
      { name: 'ECDH', namedCurve: 'P-256' },
      true,
      ['deriveBits']
    )) as CryptoKeyPair;
    const uaPub = base64UrlEncode(
      new Uint8Array((await crypto.subtle.exportKey('raw', uaKeys.publicKey)) as ArrayBuffer)
    );
    const auth = base64UrlEncode(crypto.getRandomValues(new Uint8Array(16)));

    const subOk: WebPushSubscription = {
      endpoint: 'https://fcm.googleapis.com/fcm/send/ok-1',
      keys: { p256dh: uaPub, auth },
    };
    const subGone: WebPushSubscription = {
      endpoint: 'https://fcm.googleapis.com/fcm/send/gone-2',
      keys: { p256dh: uaPub, auth },
    };
    const subBad = { endpoint: 'http://insecure.local/x', keys: { p256dh: 'short', auth: 'x' } } as WebPushSubscription;

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith('ok-1')) return new Response(null, { status: 201 });
      return new Response('Subscription expired', { status: 410 });
    };

    const batch = await sendWebPushBatch(
      [subOk, subOk, subGone, subBad],
      { title: 'Test', body: 'Hello Android PWA' },
      vapid,
      { ttl: 120, urgency: 'high', fetchImpl: mockFetch }
    );

    expect(batch.sentCount).toBe(1);
    expect(batch.failedCount).toBe(1);
    expect(batch.expiredEndpoints).toEqual(['https://fcm.googleapis.com/fcm/send/gone-2']);
  });
});
