import nodemailer from 'nodemailer';
import { config } from '../config.js';

export interface SendResult { providerReference: string | null }

export class PermanentSendError extends Error {}
/** Provider quota or rate limit hit (e.g. a free plan's daily cap). Retried later without using up attempts. */
export class RateLimitedError extends Error {}

/** Email via Resend. The idempotency key (job id) stops duplicates if we retry after a timeout. */
export async function sendEmail(to: string, subject: string, html: string, text: string, idempotencyKey: string): Promise<SendResult> {
  if (config.email.provider === 'console') {
    // The text holds the recipient's secret link, so on the live site it must never be printed to the logs.
    if (config.isProd) throw new Error('Email is not connected yet (EMAIL_PROVIDER=console)');
    console.log(`[email:console] to=${to} subject=${subject}\n${text}`);
    return { providerReference: `console-${idempotencyKey}` };
  }
  if (config.email.provider === 'mailjet') return sendMailjet(to, subject, html, text, idempotencyKey);
  if (config.email.provider === 'smtp') return sendSmtp(genericSmtp(), 'SMTP', to, subject, html, text, idempotencyKey);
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

/** Email via Mailjet's Send API v3.1 over HTTPS (works on hosts that block SMTP ports, like Render's free plan). */
async function sendMailjet(to: string, subject: string, html: string, text: string, idempotencyKey: string): Promise<SendResult> {
  const from = parseFrom(config.email.from);
  const auth = Buffer.from(`${config.email.mailjetKey}:${config.email.mailjetSecret}`).toString('base64');
  const res = await fetch(`${process.env.MAILJET_BASE_URL ?? 'https://api.mailjet.com'}/v3.1/send`, {
    method: 'POST',
    headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ Messages: [{
      From: { Email: from.email, Name: from.name },
      To: [{ Email: to }],
      Subject: subject, TextPart: text, HTMLPart: html,
      CustomID: idempotencyKey.slice(0, 64),
    }] }),
    signal: AbortSignal.timeout(20000),
  });
  const body: any = await res.json().catch(() => ({}));
  const m = body?.Messages?.[0];
  if (res.ok && m?.Status === 'success') return { providerReference: String(m.To?.[0]?.MessageUUID ?? m.To?.[0]?.MessageID ?? '') || null };
  const err = m?.Errors?.[0];
  const msg = `Mailjet ${res.status}: ${err?.ErrorMessage ?? body?.ErrorMessage ?? 'error'}`;
  if (res.status === 429) throw new RateLimitedError(msg);
  if (res.status === 400 && err) throw new PermanentSendError(msg); // e.g. invalid recipient
  throw new Error(msg);
}

/** Email via Brevo's transactional API (free plan, sender verified in Brevo). */
async function sendBrevo(to: string, subject: string, html: string, text: string, idempotencyKey: string): Promise<SendResult> {
  // An SMTP key (xsmtpsib-...) only works on Brevo's SMTP relay, not the HTTP API.
  if (config.email.brevoKey.startsWith('xsmtpsib-')) return sendSmtp(brevoSmtp(), 'Brevo SMTP', to, subject, html, text, idempotencyKey);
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

let smtp: ReturnType<typeof nodemailer.createTransport> | null = null;
/** Any SMTP server, e.g. Gmail: SMTP_HOST=smtp.gmail.com SMTP_PORT=465 SMTP_USER=<gmail> SMTP_PASS=<Google app password>. */
function genericSmtp() {
  const port = Number(process.env.SMTP_PORT ?? 465);
  smtp ??= nodemailer.createTransport({
    host: process.env.SMTP_HOST ?? 'smtp.gmail.com',
    port,
    secure: port === 465,
    auth: { user: process.env.SMTP_USER ?? '', pass: (process.env.SMTP_PASS ?? '').replace(/\s+/g, '') },
    pool: true,
    maxConnections: 2,
    connectionTimeout: 15000,
    socketTimeout: 20000,
  });
  return smtp;
}
function brevoSmtp() {
  smtp ??= nodemailer.createTransport({
    host: process.env.BREVO_SMTP_HOST ?? 'smtp-relay.brevo.com',
    port: Number(process.env.BREVO_SMTP_PORT ?? 587),
    secure: false,
    auth: { user: process.env.BREVO_SMTP_LOGIN ?? '', pass: config.email.brevoKey },
    pool: true,
    maxConnections: 3,
    connectionTimeout: 15000,
    socketTimeout: 20000,
  });
  return smtp;
}

async function sendSmtp(transport: ReturnType<typeof nodemailer.createTransport>, label: string, to: string, subject: string, html: string, text: string, idempotencyKey: string): Promise<SendResult> {
  const from = parseFrom(config.email.from);
  try {
    const info = await transport.sendMail({
      from: { name: from.name, address: from.email }, to, subject, html, text,
      headers: { 'X-Last-Wish-Job': idempotencyKey },
    });
    return { providerReference: info.messageId ?? null };
  } catch (e: any) {
    const code = Number(e?.responseCode ?? 0);
    const msg = `${label} ${code || e?.code || ''}: ${String(e?.response ?? e?.message ?? 'error').slice(0, 200)}`;
    if (/5\.4\.5|limit exceeded|quota/i.test(msg)) throw new RateLimitedError(msg); // Gmail's daily cap is a 550 5.4.5
    if (code >= 550 && code <= 553) throw new PermanentSendError(msg); // recipient rejected
    if (code >= 400 && code < 500) throw new RateLimitedError(msg); // deferred, usually the daily cap
    throw new Error(msg);
  }
}

/** SMS via Africa's Talking. */
export async function sendSms(to: string, message: string): Promise<SendResult> {
  if (config.sms.provider === 'console') {
    // Never pretend a text went out on the live site: keep the job waiting until SMS is connected.
    if (config.isProd) throw new Error('SMS is not connected yet (SMS_PROVIDER=console)');
    console.log(`[sms:console] to=${to}\n${message}`);
    return { providerReference: `console-sms-${Date.now()}` };
  }
  if (config.sms.provider === 'smsgate') return sendViaPhoneGateway(to, message);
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

/** SMS through the owner's Android phone running SMS Gateway for Android (cloud mode). */
async function sendViaPhoneGateway(to: string, message: string): Promise<SendResult> {
  if (!config.sms.gateUser || !config.sms.gatePassword) throw new Error('SMS gateway is not connected yet (SMSGATE_USERNAME/SMSGATE_PASSWORD)');
  const auth = 'Basic ' + Buffer.from(`${config.sms.gateUser}:${config.sms.gatePassword}`).toString('base64');
  const body = JSON.stringify({ textMessage: { text: message }, phoneNumbers: [to], ttl: 6 * 3600 });
  const post = (url: string) => fetch(url, {
    method: 'POST', headers: { Authorization: auth, 'Content-Type': 'application/json', Accept: 'application/json' }, body, signal: AbortSignal.timeout(20000),
  });
  let res = await post(config.sms.gateUrl);
  if (res.status === 404 && config.sms.gateUrl.endsWith('/messages')) res = await post(config.sms.gateUrl.replace(/\/messages$/, '/message'));
  const json: any = await res.json().catch(() => ({}));
  if (res.status === 429) throw new RateLimitedError('SMS gateway rate limit');
  if (res.status === 401 || res.status === 403) throw new Error(`SMS gateway refused the login (${res.status})`);
  if (res.status === 400) throw new PermanentSendError(`SMS gateway: ${json?.message ?? 'bad request'}`);
  if (!res.ok) throw new Error(`SMS gateway ${res.status}`);
  return { providerReference: json?.id ?? null };
}
