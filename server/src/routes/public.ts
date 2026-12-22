import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { config } from '../config.js';
import { pool, one } from '../db.js';
import { bad, AppError } from '../errors.js';
import { getSettings, publicSettings, eventPeriod, PURPOSE_PRICE_KEY, priceFor, PAYER_REGIONS, PayerRegion } from '../settings.js';
import { startParticipant, requireParticipant, findParticipant, participantRef } from '../participants.js';
import { currentAdmin } from './admin.js';
import { getSession, startPersonalSession, sessionForParticipant, settleExpiry, sessionView } from '../sessions.js';
import { queueStatus, enterRoom, finishTurn, hasCompletedWorldTurn } from '../queue.js';
import { createPayment, verifyPayment, paymentView, findPaymentByProviderRef } from '../payments/service.js';
import { mockSetOutcome } from '../payments/mock.js';
import {
  savePersonalMessage, personalMessageStatus, listMyPersonalMessages, openRecipientMessage,
  submitWorldMessage, publicStream, PUBLIC_CATEGORIES, activeCategories,
} from '../messages.js';

function parse<T>(schema: z.ZodType<T>, data: unknown): T {
  const r = schema.safeParse(data);
  if (!r.success) throw bad('invalid_input', r.error.issues[0]?.message ?? 'Invalid input.');
  return r.data;
}

// Many Kenyan mobile users share carrier NAT addresses, so limits are generous and scalable.
const rl = (n: number) => Math.ceil(n * Number(process.env.RATE_LIMIT_SCALE ?? 3));

const uuid = z.string().regex(/^[0-9a-f-]{36}$/i, 'Invalid reference.');

export async function publicRoutes(app: FastifyInstance) {
  app.get('/api/time', async () => {
    const s = await getSettings();
    return { serverNow: Date.now(), period: eventPeriod(s), settings: publicSettings(s), categories: activeCategories(s) };
  });

  app.get('/api/health', async () => {
    await pool.query('SELECT 1');
    return { ok: true };
  });

  // ---------- participants ----------
  app.post('/api/participants/start', { config: { rateLimit: { max: rl(20), timeWindow: '1 minute' } } }, async () => {
    const { participant, reference } = await startParticipant();
    return { participantRef: reference, participantId: participant.id };
  });

  app.get('/api/participants/me', async (req) => {
    const p = await requireParticipant(req);
    const sessions = await pool.query(
      `SELECT * FROM sessions WHERE participant_id=$1 AND status IN ('ready','active') ORDER BY created_at DESC LIMIT 20`, [p.id]);
    const entries = await pool.query(
      `SELECT e.id, e.queue_number, e.status, s.segment_number FROM world_queue_entries e JOIN world_queue_segments s ON s.id=e.segment_id
       WHERE e.participant_id=$1 AND e.status IN ('waiting','called','writing') ORDER BY e.joined_at DESC LIMIT 20`, [p.id]);
    const active = [];
    for (const row of sessions.rows) {
      const settled = await settleExpiry(pool, row);
      if (settled.status === 'ready' || settled.status === 'active') active.push(sessionView(settled));
    }
    return {
      participantId: p.id,
      activeSessions: active,
      activeQueueEntries: entries.rows.map((e) => ({ entryId: e.id, queueNumber: e.queue_number, status: e.status, segmentNumber: e.segment_number })),
    };
  });

  // ---------- sessions ----------
  app.get<{ Params: { id: string } }>('/api/sessions/:id', async (req) => {
    const p = await requireParticipant(req);
    return getSession(req.params.id, p.id);
  });

  app.post<{ Params: { id: string } }>('/api/sessions/:id/start', async (req) => {
    const p = await requireParticipant(req);
    return startPersonalSession(req.params.id, p.id);
  });

  app.post<{ Params: { id: string } }>('/api/sessions/:id/finish', async (req) => {
    const p = await requireParticipant(req);
    const s = await sessionForParticipant(pool, req.params.id, p.id);
    if (s.session_type === 'world' && s.queue_entry_id) {
      await finishTurn(s.queue_entry_id, p.id);
    } else {
      await pool.query("UPDATE sessions SET status='finished', ended_at=now(), end_reason='participant_finished', updated_at=now() WHERE id=$1 AND status='active'", [s.id]);
    }
    return getSession(s.id, p.id);
  });

  // ---------- world queue ----------
  app.get<{ Params: { id: string } }>('/api/world-queue/:id', async (req) => {
    const p = await requireParticipant(req);
    return queueStatus(req.params.id, p.id);
  });

  app.post<{ Params: { id: string } }>('/api/world-queue/:id/enter', async (req) => {
    const p = await requireParticipant(req);
    const sessionId = await enterRoom(req.params.id, p.id);
    return getSession(sessionId, p.id);
  });

  app.post<{ Params: { id: string } }>('/api/world-queue/:id/finish', async (req) => {
    const p = await requireParticipant(req);
    await finishTurn(req.params.id, p.id);
    return queueStatus(req.params.id, p.id);
  });

  app.post('/api/world-messages', { config: { rateLimit: { max: rl(10), timeWindow: '1 minute' } } }, async (req) => {
    const p = await requireParticipant(req);
    const b = parse(z.object({
      sessionId: uuid,
      message: z.string().max(4000),
      category: z.string().max(60).default('Messages to the World'),
      publicConsent: z.boolean(),
      displayName: z.string().max(80).optional(),
      country: z.string().max(80).optional(),
      countryConsent: z.boolean().optional(),
      clientRequestId: z.string().max(64).optional(),
    }), req.body);
    return submitWorldMessage({ participantId: p.id, ...b });
  });

  // ---------- personal messages ----------
  app.post('/api/personal-messages/save', { config: { rateLimit: { max: rl(20), timeWindow: '1 minute' } } }, async (req) => {
    const p = await requireParticipant(req);
    const b = parse(z.object({
      sessionId: uuid,
      recipientName: z.string().max(200),
      recipientPhone: z.string().max(40),
      recipientEmail: z.string().max(300).optional(),
      message: z.string().max(4000),
      senderName: z.string().max(120).optional(),
      occasion: z.enum(['christmas', 'newyear']).optional(),
      clientRequestId: z.string().max(64).optional(),
    }), req.body);
    return savePersonalMessage({ participantId: p.id, ...b });
  });

  app.get<{ Params: { id: string } }>('/api/personal-messages/:id/status', async (req) => {
    const p = await requireParticipant(req);
    return personalMessageStatus(req.params.id, p.id);
  });

  app.get('/api/personal-messages', async (req) => {
    const p = await requireParticipant(req);
    return { items: await listMyPersonalMessages(p.id) };
  });

  // ---------- recipient ----------
  app.get<{ Params: { token: string } }>('/api/recipient-messages/:token', { config: { rateLimit: { max: rl(30), timeWindow: '1 minute' } } }, async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    reply.header('X-Robots-Tag', 'noindex');
    return openRecipientMessage(req.params.token, false);
  });

  app.post<{ Params: { token: string } }>('/api/recipient-messages/:token/open', { config: { rateLimit: { max: rl(30), timeWindow: '1 minute' } } }, async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    return openRecipientMessage(req.params.token, true);
  });

  // ---------- public stream ----------
  app.get<{ Querystring: { period?: string; before?: string; limit?: string } }>('/api/public-stream', async (req) => {
    return publicStream({ period: req.query.period, before: req.query.before, limit: Number(req.query.limit ?? 20) });
  });

  app.get<{ Querystring: { period?: string; before?: string } }>('/api/public-archive', async (req) => {
    return publicStream({ period: req.query.period, before: req.query.before, limit: 50 });
  });

  // ---------- payments ----------
  app.post('/api/payments/create', { config: { rateLimit: { max: rl(10), timeWindow: '1 minute' } } }, async (req) => {
    // Safety: on the public site, never take payments through Pesapal's sandbox (no real money would move).
    const testKeys = (config.payments.provider === 'pesapal' && config.payments.pesapalEnv === 'sandbox')
      || (config.payments.provider === 'paystack' && !config.payments.paystackSecret.startsWith('sk_live_'));
    const admin = await currentAdmin(req);
    if (!admin && config.isProd && testKeys && process.env.ALLOW_SANDBOX_PAYMENTS !== 'true') {
      throw new AppError(503, 'payments_not_live', 'Payments are not open yet. Please check back shortly.');
    }
    const p = await requireParticipant(req);
    const b = parse(z.object({
      purpose: z.enum(['world_entry', 'personal_entry', 'world_extension', 'personal_extension', 'switch_to_world', 'switch_to_personal']),
      sessionId: uuid.optional(),
      queueEntryId: uuid.optional(),
      phone: z.string().max(30).optional(),
      email: z.string().max(254).optional(),
      region: z.enum(PAYER_REGIONS).optional(),
    }), req.body);
    const phone = b.phone?.trim() || undefined;
    const email = b.email?.trim() || undefined;
    return createPayment({ participantId: p.id, purpose: b.purpose, sessionId: b.sessionId, queueEntryId: b.queueEntryId, billing: { phone, email }, region: b.region, adminId: admin?.id });
  });

  // Server-side price for what the participant is about to buy (e.g. returning participants pay less).
  app.get<{ Querystring: { purpose?: string; region?: string } }>('/api/payments/quote', async (req) => {
    const p = await requireParticipant(req);
    const s = await getSettings();
    let purpose = String(req.query.purpose ?? '');
    if (!(purpose in PURPOSE_PRICE_KEY)) throw bad('invalid_input', 'Unknown purpose.');
    if (purpose === 'world_entry' && await hasCompletedWorldTurn(pool, p.id)) purpose = 'world_return';
    const adminFree = !!(await currentAdmin(req));
    const region = (PAYER_REGIONS as readonly string[]).includes(String(req.query.region)) ? req.query.region as PayerRegion : 'kenya';
    const amountMinor = priceFor(s, purpose as keyof typeof PURPOSE_PRICE_KEY, region);
    return { purpose, region, amountMinor: adminFree ? 0 : amountMinor, currency: 'KES', usdApprox: Math.round((amountMinor / 100 / Number(s.usd_kes_rate)) * 100) / 100, adminFree };
  });

  app.get<{ Params: { id: string } }>('/api/payments/:id', async (req) => {
    const p = await requireParticipant(req);
    const v = await paymentView(req.params.id, p.id);
    if (v.status === 'pending') {
      await verifyPayment(v.id, 'poll');
      return paymentView(req.params.id, p.id);
    }
    return v;
  });

  app.post<{ Params: { id: string } }>('/api/payments/:id/verify', { config: { rateLimit: { max: rl(20), timeWindow: '1 minute' } } }, async (req) => {
    const p = await requireParticipant(req);
    await paymentView(req.params.id, p.id); // ownership check
    await verifyPayment(req.params.id, 'verify');
    return paymentView(req.params.id, p.id);
  });

  // Pesapal IPN (registered as GET). We never trust the notification itself: it only triggers a status check.
  const ipnHandler = async (req: any) => {
    const q = { ...(req.query ?? {}), ...(typeof req.body === 'object' ? req.body : {}) };
    const trackingId = String(q.OrderTrackingId ?? q.orderTrackingId ?? '');
    const merchantRef = String(q.OrderMerchantReference ?? q.orderMerchantReference ?? '');
    const type = String(q.OrderNotificationType ?? q.orderNotificationType ?? 'IPNCHANGE');
    const pay = trackingId || merchantRef ? await findPaymentByProviderRef(trackingId, merchantRef) : null;
    if (pay) await verifyPayment(pay.id, 'ipn');
    return { orderNotificationType: type, orderTrackingId: trackingId, orderMerchantReference: merchantRef, status: pay ? 200 : 500 };
  };
  app.get('/api/payments/pesapal/ipn', ipnHandler);
  app.post('/api/payments/pesapal/ipn', ipnHandler);
  app.post('/api/payments/pesapal/callback', ipnHandler);

  // Paystack webhook. Like the Pesapal IPN, it is only a hint: we re-verify with Paystack's API before
  // granting anything, so a forged call cannot unlock access. Always answer 200 so Paystack stops retrying.
  app.post('/api/payments/paystack/webhook', { config: { rateLimit: { max: rl(300), timeWindow: '1 minute' } } }, async (req) => {
    const ref = String((req.body as any)?.data?.reference ?? '');
    if (ref && /^[A-Za-z0-9-]{4,80}$/.test(ref)) {
      const pay = await findPaymentByProviderRef(ref, ref);
      if (pay) await verifyPayment(pay.id, 'ipn').catch(() => {});
    }
    return { ok: true };
  });

  // ---------- dev only: simulated checkout ----------
  if (!config.isProd && config.payments.provider === 'mock') {
    app.post('/api/dev/mock-pay', async (req) => {
      const b = parse(z.object({ tracking: z.string(), outcome: z.enum(['completed', 'failed', 'tamper']) }), req.body);
      const ok = mockSetOutcome(b.tracking, b.outcome);
      const pay = await one(pool, 'SELECT id FROM payments WHERE provider_reference=$1', [b.tracking]);
      if (pay) await verifyPayment(pay.id, 'ipn');
      return { ok, paymentId: pay?.id ?? null };
    });
  }

  // Unused hook kept for symmetry with blueprint naming.
  app.get('/api/participants/check', async (req) => ({ valid: !!(await findParticipant(pool, participantRef(req))) }));
}
