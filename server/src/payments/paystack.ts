import { config } from '../config.js';
import type { PaymentProvider, StatusResult, SubmitOrderInput, SubmitOrderResult } from './provider.js';

/**
 * Paystack (Kenya), hosted checkout with M-Pesa and card.
 * Our merchant reference is the Paystack transaction reference, so a notification can never point
 * at someone else's payment. The secret key stays server-side.
 * Amounts: Paystack uses the currency's subunit (KES cents), so KES 20 = 2000.
 */
const BASE = (process.env.PAYSTACK_BASE_URL ?? 'https://api.paystack.co').replace(/\/$/, '');

async function call(path: string, init: RequestInit = {}): Promise<any> {
  if (!config.payments.paystackSecret) throw new Error('Paystack secret key is not configured');
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${config.payments.paystackSecret}`, 'Content-Type': 'application/json', Accept: 'application/json' },
    signal: AbortSignal.timeout(20000),
  });
  const text = await res.text();
  let body: any;
  try { body = JSON.parse(text); } catch { body = { raw: text }; }
  if (!res.ok || body?.status !== true) {
    const err = new Error(`Paystack ${path.split('?')[0]} failed: ${body?.message ?? `HTTP ${res.status}`}`) as Error & { httpStatus?: number };
    err.httpStatus = res.status;
    throw err;
  }
  return body.data;
}

function mapStatus(s: string | undefined): StatusResult['status'] {
  switch ((s ?? '').toLowerCase()) {
    case 'success': return 'completed';
    case 'failed': return 'failed';
    case 'reversed': return 'reversed';
    // 'abandoned' is also the state of a checkout the customer has not finished yet, so it stays pending.
    default: return 'pending';
  }
}

/** Paystack requires an email. Participants may give only a phone, so use a non-deliverable placeholder then. */
function customerEmail(input: SubmitOrderInput): string {
  const e = input.billing.email?.trim();
  if (e && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) return e;
  return `${input.merchantReference.toLowerCase()}@${process.env.PAYSTACK_PLACEHOLDER_EMAIL_DOMAIN ?? 'example.com'}`;
}

export const paystack: PaymentProvider = {
  name: 'paystack',

  async submitOrder(input: SubmitOrderInput): Promise<SubmitOrderResult> {
    const data = await call('/transaction/initialize', {
      method: 'POST',
      body: JSON.stringify({
        email: customerEmail(input),
        amount: Math.round(input.amountMajor * 100),
        currency: input.currency,
        reference: input.merchantReference,
        callback_url: input.callbackUrl,
        // No channel list (owner decision 22 Dec: anyone in the world can pay): Paystack shows every method enabled
        // on the account, e.g. M-Pesa, Airtel Money, cards from any country, Apple Pay, Google Pay, PesaLink.
        metadata: {
          cancel_action: input.cancellationUrl,
          phone: input.billing.phone ?? undefined,
          custom_fields: [{ display_name: 'Item', variable_name: 'item', value: input.description.slice(0, 100) }],
        },
      }),
    });
    if (!data?.authorization_url || !data?.reference) throw new Error('Paystack did not return a checkout URL');
    return { trackingId: data.reference, redirectUrl: data.authorization_url };
  },

  async getStatus(trackingId: string): Promise<StatusResult> {
    let data: any;
    try {
      data = await call(`/transaction/verify/${encodeURIComponent(trackingId)}`, { method: 'GET' });
    } catch (e: any) {
      // A reference Paystack does not know yet is simply not paid.
      if (e.httpStatus === 400 || e.httpStatus === 404) {
        return { status: 'pending', amountMajor: null, currency: null, merchantReference: trackingId, confirmationCode: null, paymentMethod: null, description: e.message, raw: null };
      }
      throw e;
    }
    return {
      status: mapStatus(data?.status),
      amountMajor: typeof data?.amount === 'number' ? data.amount / 100 : null,
      currency: data?.currency ?? null,
      merchantReference: data?.reference ?? null,
      confirmationCode: data?.receipt_number ?? (data?.id != null ? String(data.id) : null),
      paymentMethod: data?.channel ?? null,
      description: data?.gateway_response ?? data?.status ?? null,
      raw: data,
    };
  },
};
