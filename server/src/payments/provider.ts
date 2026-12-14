export interface SubmitOrderInput {
  merchantReference: string;
  amountMajor: number; // KES, e.g. 20
  currency: 'KES';
  description: string;
  callbackUrl: string;
  cancellationUrl: string;
  billing: { email?: string; phone?: string };
}

export interface SubmitOrderResult { trackingId: string; redirectUrl: string }

export type ProviderStatus = 'completed' | 'failed' | 'reversed' | 'pending' | 'invalid';

export interface StatusResult {
  status: ProviderStatus;
  amountMajor: number | null;
  currency: string | null;
  merchantReference: string | null;
  confirmationCode: string | null;
  paymentMethod: string | null;
  description: string | null;
  raw: unknown;
}

export interface PaymentProvider {
  name: 'pesapal' | 'paystack' | 'mock';
  submitOrder(input: SubmitOrderInput): Promise<SubmitOrderResult>;
  getStatus(trackingId: string, merchantReference: string): Promise<StatusResult>;
  ensureIpn?(): Promise<void>;
}
