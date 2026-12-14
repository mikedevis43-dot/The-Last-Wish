import { config } from '../config.js';

export interface SendResult { providerReference: string | null }

export class PermanentSendError extends Error {}

/** Email via Resend. The idempotency key (job id) stops duplicates if we retry after a timeout. */
export async function sendEmail(to: string, subject: string, html: string, text: string, idempotencyKey: string): Promise<SendResult> {
  if (config.email.provider === 'console') {
    console.log(`[email:console] to=${to} subject=${subject}\n${text}`);
    return { providerReference: `console-${idempotencyKey}` };
  }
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
  if (res.status === 422 || res.status === 400) throw new PermanentSendError(msg);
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
