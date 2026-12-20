export interface BiometricVerificationResult {
  authMethod: 'webauthn_biometric' | 'pin_signature';
  signatureHash: string;
  signedAt: string;
}

const CRED_STORAGE_PREFIX = 'inzan_webauthn_cred_v1_';

function toBase64Url(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]!);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(str: string): Uint8Array {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  const bin = atob(padded);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

async function computeDigestHex(text: string): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const enc = new TextEncoder().encode(text);
    const hash = await crypto.subtle.digest('SHA-256', enc);
    return Array.from(new Uint8Array(hash))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
      .slice(0, 24);
  }
  return `sig_${Date.now().toString(36)}`;
}

export async function isPlatformBiometricAvailable(): Promise<boolean> {
  try {
    if (
      typeof window === 'undefined' ||
      typeof window.PublicKeyCredential === 'undefined' ||
      typeof PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable !== 'function'
    ) {
      return false;
    }
    return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return false;
  }
}

/**
 * Prompts per-action Touch ID / Face ID / Android Fingerprint WebAuthn assertion.
 * Enforces explicit user verification on every approval rather than using a static uploaded stamp.
 */
export async function verifyBiometricApproval(params: {
  userId: string;
  userName: string;
  requestId: string;
  stageOrder: number;
}): Promise<BiometricVerificationResult> {
  const { userId, userName, requestId, stageOrder } = params;
  const available = await isPlatformBiometricAvailable();
  if (!available) {
    throw new Error('BIOMETRIC_UNAVAILABLE');
  }

  const storageKey = `${CRED_STORAGE_PREFIX}${userId}`;
  let rawIdB64 = '';
  try {
    rawIdB64 = localStorage.getItem(storageKey) || '';
  } catch {}

  const challenge = new Uint8Array(32);
  crypto.getRandomValues(challenge);

  if (!rawIdB64) {
    const userHandle = new TextEncoder().encode(userId.slice(0, 32));
    const cred = (await navigator.credentials.create({
      publicKey: {
        challenge,
        rp: { name: 'INZAN Athletics Approvals' },
        user: {
          id: userHandle,
          name: userId,
          displayName: userName || 'INZAN Approver',
        },
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
        authenticatorSelection: {
          authenticatorAttachment: 'platform',
          userVerification: 'required',
        },
        timeout: 60_000,
      },
    })) as PublicKeyCredential | null;

    if (!cred) throw new Error('Biometric enrollment cancelled.');
    rawIdB64 = toBase64Url(cred.rawId);
    try {
      localStorage.setItem(storageKey, rawIdB64);
    } catch {}
    const signedAt = new Date().toISOString();
    const signatureHash = await computeDigestHex(`${userId}|${requestId}|${stageOrder}|${rawIdB64}|${signedAt}`);
    return { authMethod: 'webauthn_biometric', signatureHash, signedAt };
  }

  const assertion = (await navigator.credentials.get({
    publicKey: {
      challenge,
      allowCredentials: [{ type: 'public-key', id: fromBase64Url(rawIdB64) }],
      userVerification: 'required',
      timeout: 60_000,
    },
  })) as PublicKeyCredential | null;

  if (!assertion) throw new Error('Biometric verification cancelled.');
  const signedAt = new Date().toISOString();
  const signatureHash = await computeDigestHex(`${userId}|${requestId}|${stageOrder}|${toBase64Url(assertion.rawId)}|${signedAt}`);
  return { authMethod: 'webauthn_biometric', signatureHash, signedAt };
}

/**
 * Clean fallback signature when a device lacks Touch ID / Face ID / Windows Hello.
 */
export async function createPinFallbackSignature(params: {
  userId: string;
  typedName: string;
  pin: string;
  requestId: string;
  stageOrder: number;
}): Promise<BiometricVerificationResult> {
  if (!params.typedName.trim() || params.pin.trim().length < 4) {
    throw new Error('Enter your full name and a 4+ digit confirmation PIN.');
  }
  const signedAt = new Date().toISOString();
  const signatureHash = await computeDigestHex(
    `${params.userId}|${params.typedName.trim()}|${params.requestId}|${params.stageOrder}|${signedAt}`
  );
  return { authMethod: 'pin_signature', signatureHash, signedAt };
}
