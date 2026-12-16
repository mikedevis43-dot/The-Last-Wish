import type pg from 'pg';
import { pool, tx, one, Db } from './db.js';
import { bad, conflict, forbidden, notFound } from './errors.js';

export const EXPIRY_TOLERANCE_MS = 3000;

export interface Session {
  id: string; participant_id: string; session_type: 'world' | 'personal';
  status: 'ready' | 'active' | 'finished' | 'expired' | 'cancelled' | 'terminated';
  base_seconds: number; started_at: Date | null; expires_at: Date | null; extension_hold_until: Date | null;
  queue_entry_id: string | null; ended_at: Date | null; end_reason: string | null; created_at: Date;
}

export function isLive(s: Session, now = Date.now()): boolean {
  return s.status === 'active' && !!s.expires_at && s.expires_at.getTime() + EXPIRY_TOLERANCE_MS >= now;
}

/** Personal sessions expire lazily (world sessions are finalised by the queue tick). */
export async function settleExpiry(db: Db, s: Session): Promise<Session> {
  const now = Date.now();
  const holding = s.extension_hold_until && s.extension_hold_until.getTime() > now;
  if (s.session_type === 'personal' && s.status === 'active' && s.expires_at &&
      s.expires_at.getTime() + EXPIRY_TOLERANCE_MS < now && !holding) {
    const u = await one<Session>(db,
      "UPDATE sessions SET status='expired', ended_at=now(), end_reason='time_up', updated_at=now() WHERE id=$1 AND status='active' RETURNING *",
      [s.id]);
    return u ?? s;
  }
  return s;
}

export async function sessionForParticipant(db: Db, sessionId: string, participantId: string, lock = false): Promise<Session> {
  if (!/^[0-9a-f-]{36}$/i.test(sessionId)) throw bad('invalid_reference', 'Invalid session reference.');
  const s = await one<Session>(db, `SELECT * FROM sessions WHERE id=$1 ${lock ? 'FOR UPDATE' : ''}`, [sessionId]);
  if (!s) throw notFound('Session not found.');
  if (s.participant_id !== participantId) throw forbidden('This session belongs to another participant.');
  return s;
}

export function sessionView(s: Session) {
  return {
    id: s.id,
    type: s.session_type,
    status: s.status,
    baseSeconds: s.base_seconds,
    startedAt: s.started_at,
    expiresAt: s.expires_at,
    extensionHoldUntil: s.extension_hold_until,
    queueEntryId: s.queue_entry_id,
    endReason: s.end_reason,
    serverNow: new Date().toISOString(),
  };
}

export async function getSession(sessionId: string, participantId: string) {
  const s = await sessionForParticipant(pool, sessionId, participantId);
  return sessionView(await settleExpiry(pool, s));
}

/**
 * Starts the writing timer when the participant first taps the message box (owner decision 16 Dec),
 * not when they open the room or fill in names and contacts. Idempotent.
 */
export async function startPersonalSession(sessionId: string, participantId: string) {
  return tx(async (c) => {
    const s = await sessionForParticipant(c, sessionId, participantId, true);
    if (s.session_type === 'world') {
      if (s.status !== 'active' || s.started_at) return sessionView(s);
      if (!isLive(s)) throw conflict('session_ended', 'Your time to get ready has ended.');
      const u = await one<Session>(c,
        `UPDATE sessions SET started_at=now(),
           expires_at = LEAST(expires_at, now() + make_interval(secs => base_seconds + COALESCE((SELECT SUM(added_seconds) FROM message_extensions WHERE session_id=$1), 0)::int)),
           updated_at=now() WHERE id=$1 RETURNING *`, [s.id]);
      return sessionView(u!);
    }
    if (s.session_type !== 'personal') throw bad('wrong_type', 'This is not a Personal Messages session.');
    if (s.status === 'active') return sessionView(await settleExpiry(c, s));
    if (s.status !== 'ready') throw conflict('session_closed', 'This session has already ended.');
    const u = await one<Session>(c,
      `UPDATE sessions SET status='active', started_at=now(), expires_at=now() + make_interval(secs => base_seconds), updated_at=now()
       WHERE id=$1 RETURNING *`, [s.id]);
    return sessionView(u!);
  });
}

/** Apply a confirmed, paid extension. Returns false if the session can no longer be extended. */
export async function applyExtension(c: pg.PoolClient, sessionId: string, addedSeconds: number, paymentId: string, participantId: string, type: string) {
  const s = await one<Session>(c, 'SELECT * FROM sessions WHERE id=$1 FOR UPDATE', [sessionId]);
  if (!s || s.status !== 'active' || !s.expires_at) return false;
  const prev = s.expires_at;
  const u = await one<Session>(c,
    `UPDATE sessions SET expires_at = GREATEST(expires_at, now()) + make_interval(secs => $2::int),
       extension_hold_until = NULL, updated_at=now() WHERE id=$1 RETURNING *`, [sessionId, addedSeconds]);
  await c.query(
    `INSERT INTO message_extensions(session_id, participant_id, payment_id, extension_type, added_seconds, previous_expires_at, new_expires_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`, [sessionId, participantId, paymentId, type, addedSeconds, prev, u!.expires_at]);
  return true;
}

export function remainingSeconds(s: Session): number {
  if (s.status !== 'active' || !s.expires_at) return 0;
  return Math.max(0, Math.round((s.expires_at.getTime() - Date.now()) / 1000));
}
