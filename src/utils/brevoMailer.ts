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

function escapeEmailDisplay(raw: string): string {
  return escapeHtml(raw).replace(/@/g, '&#8203;@').replace(/\./g, '&#8203;.');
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
      // Self-heal once from Firebase Admin if running against D1 and privateConfig/brevo wasn't copied yet
      if (!dbKey && (db as any)?.__isD1Admin) {
        try {
          const [{ getFirestore: getAdminFirestore }, { getAdminAppForProject }] = await Promise.all([
            import('firebase-admin/firestore'),
            import('./tenantDb.js'),
          ]);
          const fbDb = getAdminFirestore(getAdminAppForProject('inzan-crm-spark-26'));
          const fbSnap = await fbDb.collection('privateConfig').doc('brevo').get();
          if (fbSnap.exists) {
            const fbData = fbSnap.data() || {};
            dbKey = String(fbData.apiKey || '').trim();
            dbSender = String(fbData.senderEmail || '').trim();
            if (dbKey) {
              await db.collection('privateConfig').doc('brevo').set(fbData, { merge: true }).catch(() => {});
            }
          }
        } catch (healErr: any) {
          console.warn('[BrevoMailer] Self-heal privateConfig/brevo fallback failed:', healErr?.message || healErr);
        }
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

  const heroRowHtml = logoSrc
    ? `<!-- Pure Black Logo-Only Hero Banner (no HTML text inside to stay dark-mode proof) -->
          <tr>
            <td align="center" bgcolor="#000000" style="padding:32px 28px;background-color:#000000;background-image:linear-gradient(#000000,#000000);">
              <img src="${escapeHtml(logoSrc)}" alt="${brand}" width="230" style="display:block;margin:0 auto;width:230px;max-width:85%;height:auto;border:0;outline:none;text-decoration:none;" />
            </td>
          </tr>`
    : `<tr>
            <td align="center" bgcolor="#FFFFFF" style="padding:26px 28px 18px;background-color:#FFFFFF;border-bottom:1px solid #E4E4E7;">
              <p style="margin:0;font-size:15px;letter-spacing:0.26em;text-transform:uppercase;color:#111113;font-weight:800;">${brand}</p>
            </td>
          </tr>`;

  return `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1.0" />
  <meta name="color-scheme" content="light dark" />
  <meta name="supported-color-schemes" content="light dark" />
  <title>${title} — ${brand}</title>
</head>
<body style="margin:0;padding:0;background-color:#F4F4F5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#3F3F46;-webkit-text-size-adjust:100%;">
  <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" bgcolor="#F4F4F5" style="width:100%;background-color:#F4F4F5;">
    <tr>
      <td align="center" style="padding:28px 14px;">
        <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="560" bgcolor="#FFFFFF" style="width:100%;max-width:560px;background-color:#FFFFFF;border:1px solid #E4E4E7;border-radius:14px;overflow:hidden;">
          ${heroRowHtml}
          <!-- Main Card Body -->
          <tr>
            <td style="padding:32px 28px 28px;background-color:#FFFFFF;">
              <p style="margin:0 0 8px;font-size:11px;letter-spacing:0.2em;text-transform:uppercase;color:#71717A;font-weight:700;">${statusLabel}</p>
              <h1 style="margin:0 0 16px;font-size:24px;line-height:1.25;font-weight:800;letter-spacing:-0.02em;color:#09090B;">${title}</h1>
              ${params.bodyHtml}
            </td>
          </tr>
          <!-- Architectural Footer -->
          <tr>
            <td align="center" bgcolor="#FAFAFA" style="padding:18px 28px;background-color:#FAFAFA;border-top:1px solid #E4E4E7;">
              <p style="margin:0 0 4px;font-size:11px;letter-spacing:0.14em;text-transform:uppercase;color:#52525B;font-weight:700;">${tagline}</p>
              <p style="margin:0;font-size:11px;line-height:1.5;color:#71717A;">${footerNote}</p>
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
  const emailDisplay = escapeEmailDisplay(params.email);
  const portalUrl = escapeHtml(params.portalUrl);
  const verifyLink = params.verifyLink ? escapeHtml(params.verifyLink) : '';

  const bodyHtml = `
              <p style="margin:0 0 20px;font-size:14px;line-height:1.65;color:#3F3F46;">
                Your <strong style="color:#09090B;">${brand}</strong> member portal account is ready. Save these credentials for web and mobile app sign-in:
              </p>
              <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" bgcolor="#F8F8FA" style="width:100%;background-color:#F8F8FA;border:1px solid #E4E4E7;border-radius:10px;margin-bottom:24px;">
                <tr>
                  <td style="padding:14px 18px;border-bottom:1px solid #E4E4E7;">
                    <span style="display:block;font-size:10px;letter-spacing:0.16em;text-transform:uppercase;color:#71717A;font-weight:700;margin-bottom:6px;">Member ID</span>
                    <span style="display:inline-block;padding:4px 10px;border-radius:6px;background-color:#EFEFF2;border:1px solid #D4D4D8;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:14px;font-weight:700;color:#09090B;letter-spacing:0.05em;">${memberId}</span>
                  </td>
                </tr>
                <tr>
                  <td style="padding:14px 18px;border-bottom:1px solid #E4E4E7;">
                    <span style="display:block;font-size:10px;letter-spacing:0.16em;text-transform:uppercase;color:#71717A;font-weight:700;margin-bottom:4px;">Login Email</span>
                    <span style="font-size:14px;font-weight:700;color:#09090B;">${emailDisplay}</span>
                  </td>
                </tr>
                <tr>
                  <td style="padding:14px 18px;">
                    <span style="display:block;font-size:10px;letter-spacing:0.16em;text-transform:uppercase;color:#71717A;font-weight:700;margin-bottom:4px;">Password</span>
                    <span style="font-size:13px;font-weight:500;color:#52525B;">The password you chose during Sign Up</span>
                  </td>
                </tr>
              </table>
              ${
                verifyLink
                  ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin-bottom:12px;">
                      <tr>
                        <td align="center" bgcolor="#111113" style="background-color:#111113;border-radius:10px;">
                          <a href="${verifyLink}" style="display:block;padding:14px 24px;font-size:13px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#FFFFFF;text-decoration:none;text-align:center;">Verify Email Address</a>
                        </td>
                      </tr>
                    </table>`
                  : ''
              }
              <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin-bottom:22px;">
                <tr>
                  <td align="center" bgcolor="#F4F4F5" style="background-color:#F4F4F5;border:1px solid #D4D4D8;border-radius:10px;">
                    <a href="${portalUrl}" style="display:block;padding:12px 20px;font-size:13px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:#18181B;text-decoration:none;text-align:center;">Open ${brand} Portal</a>
                  </td>
                </tr>
              </table>
              ${
                verifyLink
                  ? `<p style="margin:0;font-size:11px;line-height:1.5;color:#71717A;word-break:break-all;">Verification link: <span style="color:#52525B;">${verifyLink}</span></p>`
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
  const emailDisplay = escapeEmailDisplay(params.email);
  const memberId = params.memberId ? escapeHtml(params.memberId) : '';
  const resetLink = escapeHtml(params.resetLink);

  const bodyHtml = `
              <p style="margin:0 0 10px;font-size:15px;font-weight:700;color:#09090B;">${greeting}</p>
              <p style="margin:0 0 20px;font-size:14px;line-height:1.65;color:#3F3F46;">
                We received a request to reset the password for your <strong style="color:#09090B;">${brand}</strong> account. Use the button below to choose a new password:
              </p>
              <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" bgcolor="#F8F8FA" style="width:100%;background-color:#F8F8FA;border:1px solid #E4E4E7;border-radius:10px;margin-bottom:24px;">
                <tr>
                  <td style="padding:14px 18px;${memberId ? 'border-bottom:1px solid #E4E4E7;' : ''}">
                    <span style="display:block;font-size:10px;letter-spacing:0.16em;text-transform:uppercase;color:#71717A;font-weight:700;margin-bottom:4px;">Account Email</span>
                    <span style="font-size:14px;font-weight:700;color:#09090B;">${emailDisplay}</span>
                  </td>
                </tr>
                ${
                  memberId
                    ? `<tr>
                        <td style="padding:14px 18px;">
                          <span style="display:block;font-size:10px;letter-spacing:0.16em;text-transform:uppercase;color:#71717A;font-weight:700;margin-bottom:6px;">Member ID</span>
                          <span style="display:inline-block;padding:4px 10px;border-radius:6px;background-color:#EFEFF2;border:1px solid #D4D4D8;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:14px;font-weight:700;color:#09090B;letter-spacing:0.05em;">${memberId}</span>
                        </td>
                      </tr>`
                    : ''
                }
              </table>
              <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin-bottom:22px;">
                <tr>
                  <td align="center" bgcolor="#111113" style="background-color:#111113;border-radius:10px;">
                    <a href="${resetLink}" style="display:block;padding:14px 28px;font-size:13px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#FFFFFF;text-decoration:none;text-align:center;">Set New Password</a>
                  </td>
                </tr>
              </table>
              <p style="margin:0 0 12px;font-size:12px;line-height:1.6;color:#52525B;">
                If you didn&apos;t request this reset, you can safely ignore this email &mdash; your password will stay unchanged.
              </p>
              <p style="margin:0;font-size:11px;line-height:1.5;color:#71717A;word-break:break-all;">
                Direct link: <span style="color:#52525B;">${resetLink}</span>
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
