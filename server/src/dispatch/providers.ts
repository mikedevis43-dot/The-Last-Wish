import { config } from '../config.js';

export interface SendResult { providerReference: string | null }

export class PermanentSendError extends Error {}
/** Provider quota or rate limit hit (e.g. a free plan's daily cap). Retried later without using up attempts. */
export class RateLimitedError extends Error {}

/** Email via Resend. The idempotency key (job id) stops duplicates if we retry after a timeout. */
export async function sendEmail(to: string, subject: string, html: string, text: string, idempotencyKey: string): Promise<SendResult> {
  if (config.email.provider === 'console') {
    console.log(`[email:console] to=${to} subject=${subject}\n${text}`);
    return { providerReference: `console-${idempotencyKey}` };
  }
  if (config.email.provider === 'brevo') return sendBrevo(to, subject, html, text, idempotencyKey);
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config.email.resendKey}`,
      'Content-Type': 'application/json',
      'Idempotency-Key': idempotencyKey,
    },
    body: JSON.stringify({ from: config.email.from, to: [to], subject, html, text }),
    signal: AbortSignal.timeout(20000),
  });
  const body: any = await res.json().catch(() => ({}));
  if (res.ok) return { providerReference: body.id ?? null };
  const msg = `Resend ${res.status}: ${body?.message ?? body?.name ?? 'error'}`;
  if (res.status === 429) throw new RateLimitedError(msg);
  if (res.status === 422 || res.status === 400) throw new PermanentSendError(msg);
  throw new Error(msg);
}

/** Splits 'Name <addr@x>' into its parts; a bare address keeps the site name. */
export function parseFrom(from: string): { name: string; email: string } {
  const m = from.match(/^\s*(.*?)\s*<([^>]+)>\s*$/);
  if (m) return { name: m[1].replace(/^"|"$/g, '') || 'The Last Wish', email: m[2].trim() };
  return { name: 'The Last Wish', email: from.trim() };
}

/** Email via Brevo's transactional API (free plan, sender verified in Brevo). */
async function sendBrevo(to: string, subject: string, html: string, text: string, idempotencyKey: string): Promise<SendResult> {
  const res = await fetch(`${process.env.BREVO_BASE_URL ?? 'https://api.brevo.com'}/v3/smtp/email`, {
    method: 'POST',
    headers: { 'api-key': config.email.brevoKey, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      sender: parseFrom(config.email.from),
      to: [{ email: to }],
      subject,
      htmlContent: html,
      textContent: text,
      headers: { 'X-Last-Wish-Job': idempotencyKey },
    }),
    signal: AbortSignal.timeout(20000),
  });
  const body: any = await res.json().catch(() => ({}));
  if (res.ok) return { providerReference: body.messageId ?? null };
  const msg = `Brevo ${res.status}: ${body?.message ?? body?.code ?? 'error'}`;
  if (res.status === 429) throw new RateLimitedError(msg);
  // 400 = bad request (e.g. invalid address); 401/403 = key or sender problem, worth retrying after a fix; 429 = daily cap, retry later.
  if (res.status === 400) throw new PermanentSendError(msg);
  throw new Error(msg);
}

/** SMS via Africa's Talking. */
export async function sendSms(to: string, message: string): Promise<SendResult> {
  if (config.sms.provider === 'console') {
    console.log(`[sms:console] to=${to}\n${message}`);
    return { providerReference: `console-sms-${Date.now()}` };
  }
  const host = config.sms.atUsername === 'sandbox' ? 'https://api.sandbox.africastalking.com' : 'https://api.africastalking.com';
  const form = new URLSearchParams({ username: config.sms.atUsername, to, message });
  if (config.sms.atSenderId) form.set('from', config.sms.atSenderId);
  const res = await fetch(`${host}/version1/messaging`, {
    method: 'POST',
    headers: { apiKey: config.sms.atApiKey, Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form,
    signal: AbortSignal.timeout(20000),
  });
  const body: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Africa's Talking ${res.status}`);
  const r = body?.SMSMessageData?.Recipients?.[0];
  if (!r) throw new Error(`Africa's Talking: ${body?.SMSMessageData?.Message ?? 'no recipient result'}`);
  // statusCode 100-102 = accepted/queued/sent. 401-409 are permanent (invalid number, blacklisted, etc.).
  if ([100, 101, 102].includes(r.statusCode)) return { providerReference: r.messageId ?? null };
  if (r.statusCode >= 401 && r.statusCode <= 409) throw new PermanentSendError(`Africa's Talking: ${r.status}`);
  throw new Error(`Africa's Talking: ${r.status}`);
}
