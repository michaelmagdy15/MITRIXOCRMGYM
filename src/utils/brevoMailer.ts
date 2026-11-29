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

export const DEFAULT_INZAN_WHITE_LOGO = 'https://admin.inzanathletics.com/inzanlogo_white.png';

function resolveEmailLogoUrl(brandName: string, logoUrl?: string | null): string {
  const explicit = String(logoUrl || '').trim();
  if (explicit && /^https:\/\//i.test(explicit)) {
    return explicit;
  }
  if (brandName.toLowerCase().includes('inzan')) {
    return DEFAULT_INZAN_WHITE_LOGO;
  }
  return '';
}

function renderEmailShell(params: {
  brandName: string;
  logoUrl?: string | null;
  tagline?: string | null;
  statusLabel: string;
  title: string;
  bodyHtml: string;
  footerNote?: string;
}): string {
  const rawBrand = params.brandName || 'INZAN Athletics';
  const brand = escapeHtml(rawBrand);
  const logoSrc = resolveEmailLogoUrl(rawBrand, params.logoUrl);
  const tagline = escapeHtml(params.tagline || `${rawBrand} · Member Portal`);
  const statusLabel = escapeHtml(params.statusLabel);
  const title = escapeHtml(params.title);
  const footerNote = escapeHtml(
    params.footerNote || `This is an automated security & account message from ${rawBrand}.`
  );

  const heroHeaderHtml = logoSrc
    ? `<img src="${escapeHtml(logoSrc)}" alt="${brand}" width="240" style="display:block;margin:0 auto 14px;width:240px;max-width:100%;height:auto;border:0;outline:none;text-decoration:none;" />`
    : `<p style="margin:0 0 14px;font-size:16px;letter-spacing:0.28em;text-transform:uppercase;color:#F4F4F6;font-weight:800;">${brand}</p>`;

  return `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1.0" />
  <meta name="color-scheme" content="dark light" />
  <meta name="supported-color-schemes" content="dark light" />
  <title>${title} — ${brand}</title>
</head>
<body style="margin:0;padding:0;background-color:#0D0D0F;background-image:linear-gradient(#0D0D0F,#0D0D0F);font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#E6E6E9;-webkit-text-size-adjust:100%;">
  <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;background-color:#0D0D0F;background-image:linear-gradient(#0D0D0F,#0D0D0F);">
    <tr>
      <td align="center" style="padding:28px 14px;">
        <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="560" style="width:100%;max-width:560px;background-color:#1C1C1F;background-image:linear-gradient(#1C1C1F,#1C1C1F);border:1px solid #36363C;border-radius:16px;overflow:hidden;">
          <!-- Pure Black Brand Hero Header -->
          <tr>
            <td align="center" style="padding:30px 28px 24px;background-color:#000000;background-image:linear-gradient(#000000,#000000);border-bottom:1px solid #2E2E34;">
              ${heroHeaderHtml}
              <table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center">
                <tr>
                  <td style="padding:5px 12px;border-radius:999px;background-color:#131315;background-image:linear-gradient(#131315,#131315);border:1px solid #36363C;">
                    <span style="display:inline-block;width:7px;height:7px;border-radius:50%;background-color:#6FD69A;vertical-align:middle;margin-right:6px;"></span>
                    <span style="font-size:10px;line-height:1;letter-spacing:0.22em;text-transform:uppercase;color:#A8A8B0;font-weight:700;vertical-align:middle;">${statusLabel}</span>
                  </td>
                </tr>
              </table>
              <h1 style="margin:18px 0 0;font-size:24px;line-height:1.25;font-weight:800;letter-spacing:-0.02em;color:#F4F4F6;">${title}</h1>
            </td>
          </tr>
          <!-- Main Card Body (#1C1C1F) -->
          <tr>
            <td style="padding:28px;background-color:#1C1C1F;background-image:linear-gradient(#1C1C1F,#1C1C1F);">
              ${params.bodyHtml}
            </td>
          </tr>
          <!-- Architectural Footer -->
          <tr>
            <td align="center" style="padding:18px 28px;background-color:#131315;background-image:linear-gradient(#131315,#131315);border-top:1px solid #2E2E34;">
              <p style="margin:0 0 4px;font-size:11px;letter-spacing:0.14em;text-transform:uppercase;color:#A8A8B0;font-weight:700;">${tagline}</p>
              <p style="margin:0;font-size:11px;line-height:1.5;color:#8A8A93;">${footerNote}</p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`.trim();
}

export function buildWelcomeEmailHtml(params: {
  brandName: string;
  memberName: string;
  memberId: string;
  email: string;
  portalUrl: string;
  verifyLink?: string | null;
  logoUrl?: string | null;
  tagline?: string | null;
}): string {
  const rawBrand = params.brandName || 'INZAN Athletics';
  const brand = escapeHtml(rawBrand);
  const name = escapeHtml(params.memberName || 'Member');
  const memberId = escapeHtml(params.memberId || 'Pending');
  const email = escapeHtml(params.email);
  const portalUrl = escapeHtml(params.portalUrl);
  const verifyLink = params.verifyLink ? escapeHtml(params.verifyLink) : '';

  const bodyHtml = `
              <p style="margin:0 0 18px;font-size:14px;line-height:1.65;color:#E6E6E9;">
                Your <strong style="color:#FFFFFF;">${brand}</strong> member portal account is ready. Save these credentials for web and mobile app sign-in:
              </p>
              <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;background-color:#232327;background-image:linear-gradient(#232327,#232327);border:1px solid #36363C;border-radius:12px;margin-bottom:22px;">
                <tr>
                  <td style="padding:14px 18px;border-bottom:1px solid #36363C;">
                    <span style="display:block;font-size:10px;letter-spacing:0.18em;text-transform:uppercase;color:#8A8A93;font-weight:700;margin-bottom:6px;">Member ID</span>
                    <span style="display:inline-block;padding:4px 10px;border-radius:6px;background-color:#131315;background-image:linear-gradient(#131315,#131315);border:1px solid #36363C;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:14px;font-weight:700;color:#F2C46D;letter-spacing:0.06em;">${memberId}</span>
                  </td>
                </tr>
                <tr>
                  <td style="padding:14px 18px;border-bottom:1px solid #36363C;">
                    <span style="display:block;font-size:10px;letter-spacing:0.18em;text-transform:uppercase;color:#8A8A93;font-weight:700;margin-bottom:4px;">Login Email</span>
                    <span style="font-size:14px;font-weight:700;color:#E6E6E9;text-decoration:none;"><a href="mailto:${email}" style="color:#E6E6E9;text-decoration:none;font-weight:700;">${email}</a></span>
                  </td>
                </tr>
                <tr>
                  <td style="padding:14px 18px;">
                    <span style="display:block;font-size:10px;letter-spacing:0.18em;text-transform:uppercase;color:#8A8A93;font-weight:700;margin-bottom:4px;">Password</span>
                    <span style="font-size:13px;font-weight:600;color:#A8A8B0;">The password you chose during Sign Up</span>
                  </td>
                </tr>
              </table>
              ${
                verifyLink
                  ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin-bottom:12px;">
                      <tr>
                        <td align="center">
                          <a href="${verifyLink}" style="display:block;width:100%;box-sizing:border-box;background-color:#FFFFFF;background-image:linear-gradient(#FFFFFF,#FFFFFF);color:#131315;text-decoration:none;font-weight:800;font-size:13px;letter-spacing:0.08em;text-transform:uppercase;padding:14px 24px;border-radius:10px;text-align:center;">Verify Email Address</a>
                        </td>
                      </tr>
                    </table>`
                  : ''
              }
              <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin-bottom:20px;">
                <tr>
                  <td align="center">
                    <a href="${portalUrl}" style="display:block;width:100%;box-sizing:border-box;background-color:#232327;background-image:linear-gradient(#232327,#232327);border:1px solid #4A4A52;color:#E6E6E9;text-decoration:none;font-weight:700;font-size:13px;letter-spacing:0.06em;text-transform:uppercase;padding:12px 20px;border-radius:10px;text-align:center;">Open ${brand} Portal</a>
                  </td>
                </tr>
              </table>
              ${
                verifyLink
                  ? `<p style="margin:0;font-size:11px;line-height:1.5;color:#8A8A93;word-break:break-all;">Verification link: <span style="color:#A8A8B0;">${verifyLink}</span></p>`
                  : ''
              }`;

  return renderEmailShell({
    brandName: rawBrand,
    logoUrl: params.logoUrl,
    tagline: params.tagline,
    statusLabel: 'Member Portal',
    title: `Welcome, ${name}`,
    bodyHtml,
  });
}

export function buildPasswordResetEmailHtml(params: {
  brandName: string;
  recipientName?: string;
  memberId?: string;
  email: string;
  resetLink: string;
  logoUrl?: string | null;
  tagline?: string | null;
}): string {
  const rawBrand = params.brandName || 'INZAN Athletics';
  const brand = escapeHtml(rawBrand);
  const greeting = params.recipientName ? `Hi ${escapeHtml(params.recipientName)},` : 'Hello,';
  const email = escapeHtml(params.email);
  const memberId = params.memberId ? escapeHtml(params.memberId) : '';
  const resetLink = escapeHtml(params.resetLink);

  const bodyHtml = `
              <p style="margin:0 0 12px;font-size:15px;font-weight:700;color:#F4F4F6;">${greeting}</p>
              <p style="margin:0 0 18px;font-size:14px;line-height:1.65;color:#E6E6E9;">
                We received a request to reset the password for your <strong style="color:#FFFFFF;">${brand}</strong> account. Use the button below to choose a new password:
              </p>
              <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;background-color:#232327;background-image:linear-gradient(#232327,#232327);border:1px solid #36363C;border-radius:12px;margin-bottom:22px;">
                <tr>
                  <td style="padding:14px 18px;${memberId ? 'border-bottom:1px solid #36363C;' : ''}">
                    <span style="display:block;font-size:10px;letter-spacing:0.18em;text-transform:uppercase;color:#8A8A93;font-weight:700;margin-bottom:4px;">Account Email</span>
                    <span style="font-size:14px;font-weight:700;color:#E6E6E9;"><a href="mailto:${email}" style="color:#E6E6E9;text-decoration:none;font-weight:700;">${email}</a></span>
                  </td>
                </tr>
                ${
                  memberId
                    ? `<tr>
                        <td style="padding:14px 18px;">
                          <span style="display:block;font-size:10px;letter-spacing:0.18em;text-transform:uppercase;color:#8A8A93;font-weight:700;margin-bottom:6px;">Member ID</span>
                          <span style="display:inline-block;padding:4px 10px;border-radius:6px;background-color:#131315;background-image:linear-gradient(#131315,#131315);border:1px solid #36363C;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:14px;font-weight:700;color:#F2C46D;letter-spacing:0.06em;">${memberId}</span>
                        </td>
                      </tr>`
                    : ''
                }
              </table>
              <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin-bottom:20px;">
                <tr>
                  <td align="center">
                    <a href="${resetLink}" style="display:block;width:100%;box-sizing:border-box;background-color:#FFFFFF;background-image:linear-gradient(#FFFFFF,#FFFFFF);color:#131315;text-decoration:none;font-weight:800;font-size:13px;letter-spacing:0.08em;text-transform:uppercase;padding:14px 28px;border-radius:10px;text-align:center;">Set New Password</a>
                  </td>
                </tr>
              </table>
              <p style="margin:0 0 12px;font-size:12px;line-height:1.6;color:#A8A8B0;">
                If you didn&apos;t request this reset, you can safely ignore this email &mdash; your password will stay unchanged.
              </p>
              <p style="margin:0;font-size:11px;line-height:1.5;color:#8A8A93;word-break:break-all;">
                Direct link: <span style="color:#A8A8B0;">${resetLink}</span>
              </p>`;

  return renderEmailShell({
    brandName: rawBrand,
    logoUrl: params.logoUrl,
    tagline: params.tagline,
    statusLabel: 'Account Security',
    title: 'Reset Your Password',
    bodyHtml,
  });
}
