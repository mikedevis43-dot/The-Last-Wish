import { config } from '../config.js';
import type { PaymentProvider, StatusResult } from './provider.js';

/**
 * Local development only (refused in production by config.ts).
 * Simulates Pesapal's hosted checkout so flows can be tested without network access.
 */
const orders = new Map<string, { ref: string; amount: number; currency: string; outcome: 'pending' | 'completed' | 'failed' | 'tamper' }>();

export function mockSetOutcome(trackingId: string, outcome: 'completed' | 'failed' | 'tamper') {
  const o = orders.get(trackingId);
  if (!o) return false;
  o.outcome = outcome;
  return true;
}

export const mock: PaymentProvider = {
  name: 'mock',
  async submitOrder(input) {
    const trackingId = `MOCK-${input.merchantReference}`;
    orders.set(trackingId, { ref: input.merchantReference, amount: input.amountMajor, currency: input.currency, outcome: 'pending' });
    return { trackingId, redirectUrl: `${config.appUrl}/dev/mock-checkout?tracking=${encodeURIComponent(trackingId)}` };
  },
  async getStatus(trackingId): Promise<StatusResult> {
    const o = orders.get(trackingId);
    if (!o) return { status: 'invalid', amountMajor: null, currency: null, merchantReference: null, confirmationCode: null, paymentMethod: null, description: 'unknown', raw: null };
    const amount = o.outcome === 'tamper' ? o.amount - 1 : o.amount;
    const status = o.outcome === 'tamper' ? 'completed' : o.outcome;
    return { status, amountMajor: amount, currency: o.currency, merchantReference: o.ref, confirmationCode: status === 'completed' ? 'MOCK123' : null, paymentMethod: 'Mock', description: o.outcome, raw: o };
  },
};
