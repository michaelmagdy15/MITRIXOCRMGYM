import type { Env } from './env';

export interface EmailPayload {
  to: string;
  subject: string;
  html: string;
  text: string;
}

export interface EmailSendResult {
  status: 'sent' | 'skipped' | 'failed';
  provider: 'resend' | 'brevo' | 'none';
  detail?: string;
}

export function getConfiguredEmailProvider(env: Env): 'resend' | 'brevo' | 'none' {
  if (env.RESEND_API_KEY && env.RESEND_API_KEY.trim().length > 0) return 'resend';
  if (env.BREVO_API_KEY && env.BREVO_API_KEY.trim().length > 0) return 'brevo';
  return 'none';
}

export async function sendEmailFreeTier(env: Env, payload: EmailPayload): Promise<EmailSendResult> {
  const fromRaw = (env.EMAIL_FROM || 'INZAN Management OS <ops@inzanathletics.com>').trim();

  if (env.RESEND_API_KEY && env.RESEND_API_KEY.trim().length > 0) {
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.RESEND_API_KEY.trim()}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: fromRaw,
          to: [payload.to],
          subject: payload.subject,
          html: payload.html,
          text: payload.text,
        }),
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        console.error('[Email][Resend] HTTP error', res.status, errText);
        return { status: 'failed', provider: 'resend', detail: `HTTP ${res.status}` };
      }
      return { status: 'sent', provider: 'resend' };
    } catch (err) {
      console.error('[Email][Resend] Exception', err);
      return {
        status: 'failed',
        provider: 'resend',
        detail: err instanceof Error ? err.message : String(err),
      };
    }
  }

  if (env.BREVO_API_KEY && env.BREVO_API_KEY.trim().length > 0) {
    const emailMatch = fromRaw.match(/<([^>]+)>/);
    const senderEmail = emailMatch?.[1] || fromRaw;
    const senderName = emailMatch ? fromRaw.replace(emailMatch[0], '').trim() || 'INZAN Management OS' : 'INZAN Management OS';

    try {
      const res = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
          'api-key': env.BREVO_API_KEY.trim(),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          sender: { name: senderName, email: senderEmail },
          to: [{ email: payload.to }],
          subject: payload.subject,
          htmlContent: payload.html,
          textContent: payload.text,
        }),
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        console.error('[Email][Brevo] HTTP error', res.status, errText);
        return { status: 'failed', provider: 'brevo', detail: `HTTP ${res.status}` };
      }
      return { status: 'sent', provider: 'brevo' };
    } catch (err) {
      console.error('[Email][Brevo] Exception', err);
      return {
        status: 'failed',
        provider: 'brevo',
        detail: err instanceof Error ? err.message : String(err),
      };
    }
  }

  return { status: 'skipped', provider: 'none', detail: 'no_provider_configured' };
}
