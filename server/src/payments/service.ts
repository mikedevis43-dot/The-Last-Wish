import type pg from 'pg';
import { config } from '../config.js';
import { pool, tx, one, many, logSystem } from '../db.js';
import { merchantReference } from '../crypto.js';
import { bad, conflict, notFound, forbidden } from '../errors.js';
import { getSettings, participationOpen, priceFor, PaymentPurpose, PayerRegion } from '../settings.js';
import { joinQueue, hasCompletedWorldTurn, cancelEntry, QueueEntry } from '../queue.js';
import { applyExtension, isLive, Session, settleExpiry, remainingSeconds } from '../sessions.js';
import { pesapal } from './pesapal.js';
import { paystack } from './paystack.js';
import { mock } from './mock.js';
import type { PaymentProvider } from './provider.js';

export const provider: PaymentProvider =
  config.payments.provider === 'pesapal' ? pesapal : config.payments.provider === 'paystack' ? paystack : mock;

const DESCRIPTIONS: Record<PaymentPurpose, string> = {
  world_entry: 'The Last Wish - World Queue entry',
  world_return: 'The Last Wish - World Queue, another segment',
  personal_entry: 'The Last Wish - Personal Messages',
  world_extension: 'The Last Wish - World Queue extension',
  personal_extension: 'The Last Wish - Personal Messages extension',
  switch_to_world: 'The Last Wish - switch to World Queue',
  switch_to_personal: 'The Last Wish - switch to Personal Messages',
};

export type RequestedPurpose = 'world_entry' | 'personal_entry' | 'world_extension' | 'personal_extension' | 'switch_to_world' | 'switch_to_personal';

interface CreateInput {
  participantId: string;
  purpose: RequestedPurpose;
  sessionId?: string;     // extensions, and switching from a session
  queueEntryId?: string;  // switching from a queue entry
  billing: { email?: string; phone?: string };
  region?: PayerRegion;   // where the payer says they are paying from (sets the price tier)
}

async function event(db: pg.PoolClient | typeof pool, paymentId: string | null, source: string, detail: unknown) {
  await db.query('INSERT INTO payment_events(payment_id, source, detail) VALUES ($1,$2,$3)', [paymentId, source, JSON.stringify(detail ?? {})]);
}

/** Creates a payment order. The price always comes from server settings, never from the browser. */
export async function createPayment(input: CreateInput & { adminId?: string }) {
  const s = await getSettings();
  const admin = !!input.adminId;
  // Signed-in admins use every paid feature free, at any time (owner decision 16 Dec), for testing and support.
  if (!admin && !participationOpen(s)) throw conflict('event_closed', 'Participation is not open right now.');
  if (!admin && !input.billing.email && !input.billing.phone) throw bad('billing_required', 'Enter a phone number or email for the payment receipt.');

  const prepared = await tx(async (c) => {
    let purpose: PaymentPurpose = input.purpose;
    let sessionId: string | null = null;
    let queueEntryId: string | null = null;

    if (purpose === 'world_entry' && await hasCompletedWorldTurn(c, input.participantId)) purpose = 'world_return';

    if (purpose === 'world_extension' || purpose === 'personal_extension') {
      const want = purpose === 'world_extension' ? 'world' : 'personal';
      const sess = await lockOwnSession(c, input.sessionId, input.participantId);
      if (sess.session_type !== want) throw bad('wrong_type', 'This extension does not match your session type.');
      if (!isLive(sess)) throw conflict('session_ended', 'Your writing time has already ended, so it cannot be extended.');
      if (sess.extension_hold_until && sess.extension_hold_until.getTime() > Date.now()) {
        const pend = await one(c, "SELECT id FROM payments WHERE session_id=$1 AND status IN ('created','pending') AND purpose=$2", [sess.id, purpose]);
        if (pend) throw conflict('extension_pending', 'An extension payment is already in progress for this session.');
      }
      // Hold the session open while the participant pays, so the queue does not move on.
      await c.query('UPDATE sessions SET extension_hold_until = now() + make_interval(secs => $2::int), updated_at=now() WHERE id=$1',
        [sess.id, s.extension_checkout_hold_seconds]);
      sessionId = sess.id;
    }

    if (purpose === 'switch_to_personal') {
      if (input.sessionId) {
        const sess = await lockOwnSession(c, input.sessionId, input.participantId);
        if (sess.session_type !== 'world' || !['active', 'ready'].includes(sess.status)) throw conflict('cannot_switch', 'There is no active World Queue session to switch from.');
        sessionId = sess.id;
        queueEntryId = sess.queue_entry_id;
      } else if (input.queueEntryId) {
        const e = await one<QueueEntry>(c, 'SELECT * FROM world_queue_entries WHERE id=$1', [input.queueEntryId]);
        if (!e || e.participant_id !== input.participantId) throw notFound('Queue entry not found.');
        if (!['waiting', 'called', 'writing'].includes(e.status)) throw conflict('cannot_switch', 'This queue entry is no longer active.');
        queueEntryId = e.id;
        sessionId = e.session_id;
      } else throw bad('source_required', 'Choose what you are switching from.');
    }

    if (purpose === 'switch_to_world') {
      const sess = await lockOwnSession(c, input.sessionId, input.participantId);
      if (sess.session_type !== 'personal' || !['active', 'ready'].includes(sess.status)) throw conflict('cannot_switch', 'There is no active Personal Messages session to switch from.');
      sessionId = sess.id;
    }

    const region: PayerRegion = input.region ?? 'kenya';
    const amountMinor = priceFor(s, purpose, region);
    if (!Number.isInteger(amountMinor) || amountMinor <= 0) throw new Error(`Bad price for ${purpose}`);
    const ref = merchantReference();
    if (admin) {
      // Free admin pass: recorded as a completed KES 0 payment so every entitlement path stays the same.
      const p = await one(c,
        `INSERT INTO payments(participant_id, merchant_reference, provider, purpose, amount_minor, currency, status, payment_method,
           status_detail, confirmed_at, session_id, queue_entry_id)
         VALUES ($1,$2,'admin',$3,0,'KES','completed','admin_free',$4, now(),$5,$6) RETURNING *`,
        [input.participantId, ref, purpose, `admin ${input.adminId}`, sessionId, queueEntryId]);
      await event(c, p.id, 'admin_free', { purpose, adminId: input.adminId });
      await c.query(
        `INSERT INTO admin_audit_logs(admin_id, action, entity_type, entity_id, reason) VALUES ($1,'payment.admin_free','payment',$2,$3)`,
        [input.adminId, p.id, purpose]);
      await grantEntitlement(c, p);
      return { ...p, adminFree: true };
    }
    const p = await one(c,
      `INSERT INTO payments(participant_id, merchant_reference, provider, purpose, amount_minor, currency, status, session_id, queue_entry_id, payer_region)
       VALUES ($1,$2,$3,$4,$5,'KES','created',$6,$7,$8) RETURNING *`,
      [input.participantId, ref, provider.name, purpose, amountMinor, sessionId, queueEntryId, region]);
    await event(c, p.id, 'create', { purpose, amountMinor, region });
    return p;
  });

  if ((prepared as any).adminFree) {
    return { paymentId: prepared.id, redirectUrl: null, provider: 'admin', purpose: prepared.purpose, amountMinor: 0, currency: 'KES' };
  }

  try {
    const order = await provider.submitOrder({
      merchantReference: prepared.merchant_reference,
      amountMajor: prepared.amount_minor / 100,
      currency: 'KES',
      description: DESCRIPTIONS[prepared.purpose as PaymentPurpose],
      callbackUrl: `${config.appUrl}/payment/return?payment=${prepared.id}`,
      cancellationUrl: `${config.appUrl}/payment/return?payment=${prepared.id}&cancelled=1`,
      billing: input.billing,
    });
    await pool.query(
      "UPDATE payments SET status='pending', provider_reference=$2, redirect_url=$3, updated_at=now() WHERE id=$1",
      [prepared.id, order.trackingId, order.redirectUrl]);
    await event(pool, prepared.id, 'submit', { trackingId: order.trackingId });
    return { paymentId: prepared.id, redirectUrl: order.redirectUrl, provider: provider.name, purpose: prepared.purpose, amountMinor: prepared.amount_minor, currency: 'KES' };
  } catch (e: any) {
    await pool.query("UPDATE payments SET status='failed', status_detail=$2, updated_at=now() WHERE id=$1", [prepared.id, `submit failed: ${e.message}`.slice(0, 500)]);
    if (prepared.session_id && prepared.purpose.endsWith('_extension')) {
      await pool.query('UPDATE sessions SET extension_hold_until=NULL WHERE id=$1', [prepared.session_id]);
    }
    await logSystem('error', 'payments', 'Order submission failed', { payment: prepared.id, error: e.message });
    throw new Error('We could not start the payment. Please try again.');
  }
}

async function lockOwnSession(c: pg.PoolClient, sessionId: string | undefined, participantId: string): Promise<Session> {
  if (!sessionId || !/^[0-9a-f-]{36}$/i.test(sessionId)) throw bad('session_required', 'A valid session is required.');
  const sess = await one<Session>(c, 'SELECT * FROM sessions WHERE id=$1 FOR UPDATE', [sessionId]);
  if (!sess) throw notFound('Session not found.');
  if (sess.participant_id !== participantId) throw forbidden('This session belongs to another participant.');
  return settleExpiry(c, sess);
}

/**
 * Ask the provider for the real status and, if it is a valid completed payment, grant the
 * entitlement exactly once. Safe to call any number of times from IPN, callback or polling.
 */
export async function verifyPayment(paymentId: string, source: string) {
  const p0 = await one(pool, 'SELECT * FROM payments WHERE id=$1', [paymentId]);
  if (!p0) throw notFound('Payment not found.');
  if (!p0.provider_reference || ['completed', 'failed', 'cancelled', 'invalid', 'mismatch'].includes(p0.status) && p0.entitlement_status !== 'none') {
    return p0;
  }
  let st;
  try {
    st = await provider.getStatus(p0.provider_reference, p0.merchant_reference);
  } catch (e: any) {
    await logSystem('warn', 'payments', 'Status check failed', { payment: paymentId, error: e.message });
    return p0;
  }

  return tx(async (c) => {
    const p = await one(c, 'SELECT * FROM payments WHERE id=$1 FOR UPDATE', [paymentId]);
    await event(c, p.id, source, { providerStatus: st.status, amount: st.amountMajor, currency: st.currency, ref: st.merchantReference });
    await c.query('UPDATE payments SET last_checked_at=now() WHERE id=$1', [p.id]);

    if (p.status === 'completed') {
      if (st.status === 'reversed') {
        await c.query("UPDATE payments SET status='reversed', status_detail='reversed after completion', updated_at=now() WHERE id=$1", [p.id]);
        await logSystem('warn', 'payments', 'Completed payment was reversed; needs review', { payment: p.id });
      }
      return p; // already processed: never grant twice
    }

    if (st.status === 'completed') {
      const amountOk = st.amountMajor !== null && Math.round(st.amountMajor * 100) === p.amount_minor;
      const currencyOk = (st.currency ?? '').toUpperCase() === p.currency;
      const refOk = !st.merchantReference || st.merchantReference === p.merchant_reference;
      if (!amountOk || !currencyOk || !refOk) {
        await c.query("UPDATE payments SET status='mismatch', status_detail=$2, updated_at=now() WHERE id=$1",
          [p.id, `expected ${p.amount_minor / 100} ${p.currency} ${p.merchant_reference}, got ${st.amountMajor} ${st.currency} ${st.merchantReference}`]);
        await logSystem('error', 'payments', 'Payment amount/currency/reference mismatch', { payment: p.id });
        return one(c, 'SELECT * FROM payments WHERE id=$1', [p.id]);
      }
      await c.query(
        `UPDATE payments SET status='completed', confirmed_at=now(), provider_confirmation=$2, payment_method=$3, status_detail=NULL, updated_at=now() WHERE id=$1`,
        [p.id, st.confirmationCode, st.paymentMethod]);
      await grantEntitlement(c, { ...p, status: 'completed' });
      return one(c, 'SELECT * FROM payments WHERE id=$1', [p.id]);
    }

    if (st.status === 'failed' || st.status === 'reversed') {
      await c.query('UPDATE payments SET status=$2, status_detail=$3, updated_at=now() WHERE id=$1', [p.id, st.status, st.description]);
      if (p.session_id && p.purpose.endsWith('_extension')) await c.query('UPDATE sessions SET extension_hold_until=NULL WHERE id=$1', [p.session_id]);
    } else if (Date.now() - p.created_at.getTime() > 6 * 3600_000) {
      await c.query("UPDATE payments SET status='invalid', status_detail='not paid within 6 hours', updated_at=now() WHERE id=$1", [p.id]);
    }
    return one(c, 'SELECT * FROM payments WHERE id=$1', [p.id]);
  });
}

/** Must be called with the payment row locked. The UNIQUE(payment_id) constraint is the final guard. */
async function grantEntitlement(c: pg.PoolClient, p: any) {
  const s = await getSettings(c);
  let sessionId: string | null = null;
  let entryId: string | null = null;
  let duration: number | null = null;
  let ok = true;

  switch (p.purpose as PaymentPurpose) {
    case 'world_entry':
    case 'world_return': {
      const e = await joinQueue(c, p.participant_id, p.id);
      entryId = e.id;
      break;
    }
    case 'personal_entry': {
      duration = s.personal_session_seconds;
      const sess = await one(c,
        `INSERT INTO sessions(participant_id, session_type, status, base_seconds, source_payment_id)
         VALUES ($1,'personal','ready',$2,$3) RETURNING id`, [p.participant_id, duration, p.id]);
      sessionId = sess.id;
      break;
    }
    case 'world_extension':
    case 'personal_extension': {
      duration = p.purpose === 'world_extension' ? s.world_extension_seconds : s.personal_extension_seconds;
      sessionId = p.session_id;
      ok = await applyExtension(c, p.session_id, duration!, p.id, p.participant_id, p.purpose);
      break;
    }
    case 'switch_to_personal':
    case 'switch_to_world': {
      let forfeited = 0;
      if (p.session_id) {
        const from = await one<Session>(c, 'SELECT * FROM sessions WHERE id=$1 FOR UPDATE', [p.session_id]);
        if (from && ['active', 'ready'].includes(from.status)) {
          forfeited = from.status === 'ready' ? from.base_seconds : remainingSeconds(from);
          await c.query("UPDATE sessions SET status='cancelled', ended_at=now(), end_reason='switched', updated_at=now() WHERE id=$1", [from.id]);
        }
      }
      if (p.queue_entry_id) await cancelEntry(c, p.queue_entry_id);
      if (p.purpose === 'switch_to_personal') {
        duration = s.personal_session_seconds;
        const sess = await one(c,
          `INSERT INTO sessions(participant_id, session_type, status, base_seconds, source_payment_id)
           VALUES ($1,'personal','ready',$2,$3) RETURNING id`, [p.participant_id, duration, p.id]);
        sessionId = sess.id;
      } else {
        const e = await joinQueue(c, p.participant_id, p.id);
        entryId = e.id;
      }
      await c.query(
        'INSERT INTO experience_switches(participant_id, payment_id, from_session_id, to_type, forfeited_seconds) VALUES ($1,$2,$3,$4,$5)',
        [p.participant_id, p.id, p.session_id, p.purpose === 'switch_to_personal' ? 'personal' : 'world', forfeited]);
      break;
    }
  }

  if (!ok) {
    await c.query("UPDATE payments SET entitlement_status='failed', status_detail='session ended before payment confirmed', updated_at=now() WHERE id=$1", [p.id]);
    await logSystem('error', 'payments', 'Paid extension could not be applied; session already ended. Needs refund or manual review.', { payment: p.id });
    return;
  }

  await c.query(
    `INSERT INTO payment_entitlements(payment_id, participant_id, entitlement_type, duration_seconds, session_id, queue_entry_id)
     VALUES ($1,$2,$3,$4,$5,$6)`,
    [p.id, p.participant_id, p.purpose, duration, sessionId, entryId]);
  await c.query(
    `UPDATE payments SET entitlement_status='granted',
       session_id = COALESCE($2, session_id), queue_entry_id = COALESCE($3, queue_entry_id), updated_at=now() WHERE id=$1`,
    [p.id, p.purpose.startsWith('switch') ? sessionId ?? p.session_id : sessionId, entryId]);
}

export async function paymentView(paymentId: string, participantId: string) {
  const p = await one(pool, 'SELECT * FROM payments WHERE id=$1', [paymentId]);
  if (!p) throw notFound('Payment not found.');
  if (p.participant_id !== participantId) throw forbidden('This payment belongs to another participant.');
  const ent = await one(pool, 'SELECT session_id, queue_entry_id, entitlement_type FROM payment_entitlements WHERE payment_id=$1', [p.id]);
  return {
    id: p.id,
    purpose: p.purpose,
    amountMinor: p.amount_minor,
    currency: p.currency,
    status: p.status,
    entitlementStatus: p.entitlement_status,
    merchantReference: p.merchant_reference,
    grantedSessionId: ent?.session_id ?? null,
    grantedQueueEntryId: ent?.queue_entry_id ?? null,
    createdAt: p.created_at,
    confirmedAt: p.confirmed_at,
  };
}

export async function findPaymentByProviderRef(trackingId: string, merchantRef: string) {
  return one(pool, 'SELECT id FROM payments WHERE provider_reference=$1 OR merchant_reference=$2 LIMIT 1', [trackingId, merchantRef]);
}

/** Worker backup: re-check pending payments in case an IPN was missed. */
export async function reconcilePending() {
  const rows = await many(pool,
    `SELECT id FROM payments WHERE status='pending' AND created_at > now() - interval '7 hours'
       AND (last_checked_at IS NULL OR last_checked_at < now() - interval '45 seconds')
     ORDER BY last_checked_at NULLS FIRST, created_at LIMIT 50`);
  for (const r of rows) await verifyPayment(r.id, 'reconcile').catch(() => {});
}
