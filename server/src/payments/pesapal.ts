import { config } from '../config.js';
import { getSettings, setSetting } from '../settings.js';
import { pool, logSystem } from '../db.js';
import type { PaymentProvider, StatusResult, SubmitOrderInput, SubmitOrderResult } from './provider.js';

/** Pesapal API 3.0, hosted checkout. Credentials stay server-side. */
const BASE = config.payments.pesapalEnv === 'live'
  ? 'https://pay.pesapal.com/v3'
  : 'https://cybqa.pesapal.com/pesapalv3';

let token: { value: string; expiresAt: number } | null = null;

async function call(path: string, init: RequestInit & { auth?: boolean; allowBodyError?: boolean } = {}): Promise<any> {
  const headers: Record<string, string> = { Accept: 'application/json', 'Content-Type': 'application/json' };
  if (init.auth !== false) headers.Authorization = `Bearer ${await getToken()}`;
  const res = await fetch(`${BASE}${path}`, { ...init, headers, signal: AbortSignal.timeout(20000) });
  const text = await res.text();
  let body: any;
  try { body = JSON.parse(text); } catch { body = { raw: text }; }
  // GetTransactionStatus reports an unpaid order as an 'error' (payment_details_not_found) with HTTP 200.
  if (!res.ok || (!init.allowBodyError && body?.error && (body.error.code || body.error.message))) {
    const msg = body?.error?.message || body?.message || `HTTP ${res.status}`;
    throw new Error(`Pesapal ${path} failed: ${msg}`);
  }
  return body;
}

async function getToken(): Promise<string> {
  if (token && token.expiresAt - 60_000 > Date.now()) return token.value;
  if (!config.payments.pesapalKey || !config.payments.pesapalSecret) throw new Error('Pesapal credentials are not configured');
  const body = await call('/api/Auth/RequestToken', {
    method: 'POST',
    auth: false,
    body: JSON.stringify({ consumer_key: config.payments.pesapalKey, consumer_secret: config.payments.pesapalSecret }),
  });
  if (!body.token) throw new Error('Pesapal did not return a token');
  const exp = body.expiryDate ? Date.parse(body.expiryDate) : NaN;
  token = { value: body.token, expiresAt: Number.isFinite(exp) ? exp : Date.now() + 4 * 60_000 };
  return token.value;
}

function mapStatus(code: number | undefined, desc: string | undefined): StatusResult['status'] {
  // status_code: 0 INVALID, 1 COMPLETED, 2 FAILED, 3 REVERSED
  if (code === 1) return 'completed';
  if (code === 2) return 'failed';
  if (code === 3) return 'reversed';
  const d = (desc ?? '').toLowerCase();
  if (d === 'completed') return 'completed';
  if (d === 'failed') return 'failed';
  if (d === 'reversed') return 'reversed';
  return 'pending'; // INVALID is also returned while the customer has not paid yet
}

export const pesapal: PaymentProvider = {
  name: 'pesapal',

  async ensureIpn() {
    const s = await getSettings(pool, true);
    const url = `${config.appUrl}/api/payments/pesapal/ipn`;
    if (s.pesapal_ipn_id && s.pesapal_ipn_url === url) return;
    const body = await call('/api/URLSetup/RegisterIPN', {
      method: 'POST',
      body: JSON.stringify({ url, ipn_notification_type: 'GET' }),
    });
    if (!body.ipn_id) throw new Error('Pesapal did not return an ipn_id');
    await setSetting(pool, 'pesapal_ipn_id', body.ipn_id);
    await setSetting(pool, 'pesapal_ipn_url', url);
    await logSystem('info', 'pesapal', 'Registered IPN URL', { url, ipn_id: body.ipn_id });
  },

  async submitOrder(input: SubmitOrderInput): Promise<SubmitOrderResult> {
    await this.ensureIpn!();
    const s = await getSettings(pool, true);
    const body = await call('/api/Transactions/SubmitOrderRequest', {
      method: 'POST',
      body: JSON.stringify({
        id: input.merchantReference,
        currency: input.currency,
        amount: input.amountMajor,
        description: input.description.slice(0, 100),
        callback_url: input.callbackUrl,
        cancellation_url: input.cancellationUrl,
        notification_id: s.pesapal_ipn_id,
        billing_address: {
          email_address: input.billing.email ?? '',
          phone_number: input.billing.phone ?? '',
          country_code: 'KE',
        },
      }),
    });
    if (!body.order_tracking_id || !body.redirect_url) throw new Error('Pesapal did not return a tracking id / redirect url');
    return { trackingId: body.order_tracking_id, redirectUrl: body.redirect_url };
  },

  async getStatus(trackingId: string): Promise<StatusResult> {
    const body = await call(`/api/Transactions/GetTransactionStatus?orderTrackingId=${encodeURIComponent(trackingId)}`, { method: 'GET', allowBodyError: true });
    if (!body || typeof body.status_code !== 'number') throw new Error(`Pesapal status response unreadable: ${JSON.stringify(body).slice(0, 200)}`);
    return {
      status: mapStatus(body.status_code, body.payment_status_description),
      amountMajor: typeof body.amount === 'number' ? body.amount : body.amount != null ? Number(body.amount) : null,
      currency: body.currency ?? null,
      merchantReference: body.merchant_reference ?? null,
      confirmationCode: body.confirmation_code ?? null,
      paymentMethod: body.payment_method ?? null,
      description: body.description ?? body.payment_status_description ?? null,
      raw: body,
    };
  },
};
