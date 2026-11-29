import type { Firestore } from 'firebase-admin/firestore';

export interface BrevoConfig {
  apiKey: string;
  senderEmail: string;
}

const BREVO_CACHE_TTL_MS = 30 * 60 * 1000;
const brevoConfigCache = new Map<string, { config: BrevoConfig; fetchedAt: number }>();

export const DEFAULT_VERIFIED_BREVO_SENDER = 'noreply@inzanathletics.com';
const FREE_WEBMAIL_DOMAIN_REGEX =
  /@(?:gmail\.com|googlemail\.com|yahoo\.com|hotmail\.com|outlook\.com|live\.com|icloud\.com)$/i;

export function sanitizeBrevoSenderEmail(
  candidate?: string | null,
  fallback: string = DEFAULT_VERIFIED_BREVO_SENDER
): string {
  const cleaned = String(candidate || '').trim().toLowerCase();
  if (!cleaned || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleaned) || FREE_WEBMAIL_DOMAIN_REGEX.test(cleaned)) {
    return fallback;
  }
  return cleaned;
}

function escapeHtml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Resolves the Brevo API key and verified sender email without logging or hardcoding secrets.
 * Precedence: environment variables -> Firestore `privateConfig/brevo` (cached 30m in memory).
 */
export async function resolveBrevoConfig(db?: Firestore | null): Promise<BrevoConfig> {
  const envKey = String(process.env.BREVO_API_KEY || '').trim();
  const envSender = String(process.env.BREVO_SENDER_EMAIL || '').trim();
  if (envKey) {
    return {
      apiKey: envKey,
      senderEmail: sanitizeBrevoSenderEmail(envSender, DEFAULT_VERIFIED_BREVO_SENDER),
    };
  }

  const cacheKey = db ? String((db as any)._databaseId?.projectId || 'default') : 'none';
  const cached = brevoConfigCache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < BREVO_CACHE_TTL_MS) {
    return cached.config;
  }

  let dbKey = '';
  let dbSender = '';
  if (db) {
    try {
      const snap = await db.collection('privateConfig').doc('brevo').get();
      if (snap.exists) {
        const data = snap.data() || {};
        dbKey = String(data.apiKey || '').trim();
        dbSender = String(data.senderEmail || '').trim();
      }
    } catch (err: any) {
      console.warn('[BrevoMailer] Failed reading privateConfig/brevo:', err?.message || err);
    }
  }

  const resolved: BrevoConfig = {
    apiKey: dbKey,
    senderEmail: sanitizeBrevoSenderEmail(envSender || dbSender, DEFAULT_VERIFIED_BREVO_SENDER),
  };
  if (resolved.apiKey) {
    brevoConfigCache.set(cacheKey, { config: resolved, fetchedAt: Date.now() });
  }
  return resolved;
}

export async function sendBrevoTransactionalEmail(params: {
  db?: Firestore | null;
  toEmail: string;
  toName?: string;
  senderName: string;
  senderEmail?: string;
  replyTo?: string;
  subject: string;
  html: string;
  text?: string;
}): Promise<{ ok: boolean; messageId?: string; error?: string }> {
  const cfg = await resolveBrevoConfig(params.db);
  if (!cfg.apiKey) {
    return { ok: false, error: 'Email service is not configured (missing Brevo API key).' };
  }

  const effectiveSenderEmail = sanitizeBrevoSenderEmail(params.senderEmail, cfg.senderEmail);

  try {
    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        accept: 'application/json',
        'api-key': cfg.apiKey,
      },
      body: JSON.stringify({
        sender: { name: params.senderName, email: effectiveSenderEmail },
        ...(params.replyTo ? { replyTo: { email: params.replyTo, name: params.senderName } } : {}),
        to: [{ email: params.toEmail, ...(params.toName ? { name: params.toName } : {}) }],
        subject: params.subject,
        htmlContent: params.html,
        ...(params.text ? { textContent: params.text } : {}),
      }),
      signal: AbortSignal.timeout(8000),
    });

    const data: any = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        error: String(data?.message || data?.error || `Brevo HTTP ${res.status}`),
      };
    }

    return { ok: true, messageId: data?.messageId ? String(data.messageId) : undefined };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Brevo network request failed' };
  }
}

export function buildWelcomeEmailHtml(params: {
  brandName: string;
  memberName: string;
  memberId: string;
  email: string;
  portalUrl: string;
  verifyLink?: string | null;
}): string {
  const brand = escapeHtml(params.brandName || 'INZAN Athletics');
  const name = escapeHtml(params.memberName || 'Member');
  const memberId = escapeHtml(params.memberId || 'Pending');
  const email = escapeHtml(params.email);
  const portalUrl = escapeHtml(params.portalUrl);
  const verifyLink = params.verifyLink ? escapeHtml(params.verifyLink) : '';

  return `
<!DOCTYPE html>
<html>
<body style="margin:0;padding:24px;background-color:#09090b;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#f4f4f5;">
  <div style="max-width:560px;margin:0 auto;background-color:#111115;border:1px solid #27272a;border-radius:16px;overflow:hidden;">
    <div style="padding:28px 28px 20px;border-bottom:1px solid #27272a;text-align:center;">
      <p style="margin:0 0 6px;font-size:11px;letter-spacing:0.25em;text-transform:uppercase;color:#a1a1aa;font-weight:700;">${brand}</p>
      <h1 style="margin:0;font-size:22px;font-weight:800;color:#ffffff;">Welcome, ${name}</h1>
    </div>
    <div style="padding:28px;">
      <p style="margin:0 0 16px;font-size:14px;line-height:1.6;color:#d4d4d8;">
        Your <strong>${brand}</strong> member portal account has been created. Save these sign-in details for your web &amp; mobile app access:
      </p>
      <div style="background-color:#18181b;border:1px solid #27272a;border-radius:12px;padding:16px 18px;margin-bottom:22px;">
        <p style="margin:0 0 8px;font-size:13px;color:#a1a1aa;">Login Email: <strong style="color:#ffffff;">${email}</strong></p>
        <p style="margin:0 0 8px;font-size:13px;color:#a1a1aa;">Member ID: <strong style="color:#ffffff;font-family:monospace;">${memberId}</strong></p>
        <p style="margin:0;font-size:13px;color:#a1a1aa;">Password: <strong style="color:#d4d4d8;">The password you chose during Sign Up</strong></p>
      </div>
      ${
        verifyLink
          ? `<div style="text-align:center;margin-bottom:18px;">
              <a href="${verifyLink}" style="display:inline-block;background-color:#ffffff;color:#09090b;text-decoration:none;font-weight:700;font-size:14px;padding:12px 24px;border-radius:10px;">Verify Email Address</a>
             </div>`
          : ''
      }
      <div style="text-align:center;margin-bottom:20px;">
        <a href="${portalUrl}" style="display:inline-block;background-color:#27272a;color:#ffffff;text-decoration:none;font-weight:600;font-size:13px;padding:10px 20px;border-radius:10px;">Open ${brand} Portal</a>
      </div>
      ${
        verifyLink
          ? `<p style="margin:0;font-size:11px;line-height:1.5;color:#71717a;word-break:break-all;">Verification link: ${verifyLink}</p>`
          : ''
      }
    </div>
  </div>
</body>
</html>`.trim();
}

export function buildPasswordResetEmailHtml(params: {
  brandName: string;
  recipientName?: string;
  memberId?: string;
  email: string;
  resetLink: string;
}): string {
  const brand = escapeHtml(params.brandName || 'INZAN Athletics');
  const greeting = params.recipientName ? `Hi ${escapeHtml(params.recipientName)},` : 'Hello,';
  const email = escapeHtml(params.email);
  const memberId = params.memberId ? escapeHtml(params.memberId) : '';
  const resetLink = escapeHtml(params.resetLink);

  return `
<!DOCTYPE html>
<html>
<body style="margin:0;padding:24px;background-color:#09090b;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#f4f4f5;">
  <div style="max-width:560px;margin:0 auto;background-color:#111115;border:1px solid #27272a;border-radius:16px;overflow:hidden;">
    <div style="padding:28px 28px 20px;border-bottom:1px solid #27272a;text-align:center;">
      <p style="margin:0 0 6px;font-size:11px;letter-spacing:0.25em;text-transform:uppercase;color:#a1a1aa;font-weight:700;">${brand}</p>
      <h1 style="margin:0;font-size:22px;font-weight:800;color:#ffffff;">Reset Your Password</h1>
    </div>
    <div style="padding:28px;">
      <p style="margin:0 0 14px;font-size:14px;line-height:1.6;color:#d4d4d8;">${greeting}</p>
      <p style="margin:0 0 18px;font-size:14px;line-height:1.6;color:#d4d4d8;">
        We received a request to reset the password for your <strong>${brand}</strong> account (<strong>${email}</strong>${memberId ? ` · ID <strong style="font-family:monospace;">${memberId}</strong>` : ''}).
      </p>
      <div style="text-align:center;margin:24px 0;">
        <a href="${resetLink}" style="display:inline-block;background-color:#ffffff;color:#09090b;text-decoration:none;font-weight:700;font-size:14px;padding:13px 28px;border-radius:10px;">Set New Password</a>
      </div>
      <p style="margin:0 0 12px;font-size:12px;line-height:1.6;color:#a1a1aa;">
        If you didn't request this reset, you can safely ignore this email.
      </p>
      <p style="margin:0;font-size:11px;line-height:1.5;color:#71717a;word-break:break-all;">
        Direct link: ${resetLink}
      </p>
    </div>
  </div>
</body>
</html>`.trim();
}
