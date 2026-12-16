import type pg from 'pg';
import { pool, tx, one, many, Db, logSystem } from './db.js';
import { getSettings } from './settings.js';
import { bad, conflict, forbidden, notFound } from './errors.js';

const EXPIRY_TOLERANCE_MS = 3000; // small allowance for network latency on the final submit

export interface QueueEntry {
  id: string; participant_id: string; segment_id: string; queue_number: number; position_in_segment: number;
  status: 'waiting' | 'called' | 'writing' | 'completed' | 'skipped' | 'cancelled';
  joined_at: Date; called_at: Date | null; grace_expires_at: Date | null; entered_at: Date | null;
  completed_at: Date | null; skipped_at: Date | null; cancelled_at: Date | null; session_id: string | null; payment_id: string | null;
}

/**
 * Allocate a queue number atomically. Must be called inside a transaction.
 * A transaction-scoped advisory lock serialises allocation so two joins can never
 * get the same number or overfill a segment.
 */
export async function joinQueue(c: pg.PoolClient, participantId: string, paymentId: string | null): Promise<QueueEntry> {
  const s = await getSettings(c);
  await c.query("SELECT pg_advisory_xact_lock(hashtext('world_queue_allocation'))");
  let seg = await one(c,
    `SELECT * FROM world_queue_segments WHERE status='open' AND allocated < capacity
     ORDER BY segment_number DESC LIMIT 1 FOR UPDATE`);
  if (!seg) {
    seg = await one(c,
      `INSERT INTO world_queue_segments(segment_number, capacity)
       VALUES ((SELECT COALESCE(MAX(segment_number),0)+1 FROM world_queue_segments), $1) RETURNING *`,
      [s.segment_capacity]);
  }
  const position = seg.allocated + 1;
  await c.query(
    `UPDATE world_queue_segments SET allocated=$2, status=CASE WHEN $2 >= capacity THEN 'full' ELSE status END, updated_at=now() WHERE id=$1`,
    [seg.id, position]);
  const entry = await one<QueueEntry>(c,
    `INSERT INTO world_queue_entries(participant_id, segment_id, queue_number, position_in_segment, status, payment_id)
     VALUES ($1,$2,nextval('world_queue_number_seq'),$3,'waiting',$4) RETURNING *`,
    [participantId, seg.id, position, paymentId]);
  await tickSegment(c, seg.id);
  return (await one<QueueEntry>(c, 'SELECT * FROM world_queue_entries WHERE id=$1', [entry!.id]))!;
}

/**
 * Advance one segment: skip called participants whose grace expired, complete writers whose
 * session ended, then call the next waiting participant. Must run inside a transaction.
 */
export async function tickSegment(c: pg.PoolClient, segmentId: string, opts: { skipLocked?: boolean } = {}) {
  const seg = await one(c,
    `SELECT * FROM world_queue_segments WHERE id=$1 FOR UPDATE ${opts.skipLocked ? 'SKIP LOCKED' : ''}`, [segmentId]);
  if (!seg || seg.status === 'paused' || seg.status === 'closed') return;
  const s = await getSettings(c);
  const now = Date.now();

  let active = await one<QueueEntry>(c,
    "SELECT * FROM world_queue_entries WHERE segment_id=$1 AND status IN ('called','writing') FOR UPDATE", [segmentId]);

  if (active?.status === 'called' && active.grace_expires_at && active.grace_expires_at.getTime() < now) {
    await c.query("UPDATE world_queue_entries SET status='skipped', skipped_at=now() WHERE id=$1", [active.id]);
    active = null;
  }

  if (active?.status === 'writing') {
    const sess = active.session_id
      ? await one(c, 'SELECT * FROM sessions WHERE id=$1 FOR UPDATE', [active.session_id]) : null;
    const holding = sess?.extension_hold_until && sess.extension_hold_until.getTime() > now;
    const timeUp = sess && sess.status === 'active' && sess.expires_at.getTime() + EXPIRY_TOLERANCE_MS < now && !holding;
    if (!sess || sess.status !== 'active' || timeUp) {
      if (sess && sess.status === 'active') {
        await c.query("UPDATE sessions SET status='expired', ended_at=now(), end_reason='time_up', updated_at=now() WHERE id=$1", [sess.id]);
      }
      await c.query("UPDATE world_queue_entries SET status='completed', completed_at=now() WHERE id=$1", [active.id]);
      active = null;
    }
  }

  if (!active) {
    const next = await one<QueueEntry>(c,
      `SELECT * FROM world_queue_entries WHERE segment_id=$1 AND status='waiting'
       ORDER BY position_in_segment LIMIT 1 FOR UPDATE`, [segmentId]);
    if (next) {
      await c.query(
        `UPDATE world_queue_entries SET status='called', called_at=now(),
           grace_expires_at = now() + make_interval(secs => $2::int) WHERE id=$1`,
        [next.id, s.grace_period_seconds]);
      await c.query('UPDATE world_queue_segments SET active_queue_entry_id=$2, updated_at=now() WHERE id=$1', [segmentId, next.id]);
    } else {
      await c.query('UPDATE world_queue_segments SET active_queue_entry_id=NULL, updated_at=now() WHERE id=$1', [segmentId]);
      if (seg.status === 'full') {
        const left = await one(c, "SELECT 1 FROM world_queue_entries WHERE segment_id=$1 AND status IN ('waiting','called','writing') LIMIT 1", [segmentId]);
        if (!left) await c.query("UPDATE world_queue_segments SET status='closed', updated_at=now() WHERE id=$1", [segmentId]);
      }
    }
  } else if (seg.active_queue_entry_id !== active.id) {
    await c.query('UPDATE world_queue_segments SET active_queue_entry_id=$2, updated_at=now() WHERE id=$1', [segmentId, active.id]);
  }
}

/** Worker: advance every live segment. Segments locked by a request are skipped and retried next tick. */
export async function tickAllSegments() {
  const segs = await many(pool, "SELECT id FROM world_queue_segments WHERE status IN ('open','full')");
  for (const seg of segs) {
    try {
      await tx((c) => tickSegment(c, seg.id, { skipLocked: true }));
    } catch (e: any) {
      await logSystem('error', 'queue', 'Segment tick failed', { segment: seg.id, error: e.message });
    }
  }
}

export async function entryForParticipant(db: Db, entryId: string, participantId: string): Promise<QueueEntry> {
  if (!/^[0-9a-f-]{36}$/i.test(entryId)) throw bad('invalid_reference', 'Invalid queue reference.');
  const e = await one<QueueEntry>(db, 'SELECT * FROM world_queue_entries WHERE id=$1', [entryId]);
  if (!e) throw notFound('Queue entry not found.');
  if (e.participant_id !== participantId) throw forbidden('This queue entry belongs to another participant.');
  return e;
}

export async function queueStatus(entryId: string, participantId: string) {
  // Opportunistically advance the segment so status is fresh even between worker ticks.
  const countAhead = async (x: QueueEntry) => x.status !== 'waiting' ? 0 : (await one(pool,
    `SELECT COUNT(*)::int AS n FROM world_queue_entries
     WHERE segment_id=$1 AND (status IN ('called','writing') OR (status='waiting' AND position_in_segment < $2))`,
    [x.segment_id, x.position_in_segment])).n as number;
  let e = await entryForParticipant(pool, entryId, participantId);
  let ahead = await countAhead(e);
  // Opportunistically advance the segment so status is fresh between worker ticks, but only for
  // people at or near the front: far-back polls stay read-only, which keeps the server light at scale.
  if (e.status === 'called' || e.status === 'writing' || (e.status === 'waiting' && ahead <= 2)) {
    await tx((c) => tickSegment(c, e.segment_id, { skipLocked: true }));
    e = (await one<QueueEntry>(pool, 'SELECT * FROM world_queue_entries WHERE id=$1', [entryId]))!;
    ahead = await countAhead(e);
  }
  const s = await getSettings();
  const seg = await one(pool, 'SELECT segment_number, status, capacity, allocated FROM world_queue_segments WHERE id=$1', [e.segment_id]);
  // Rough estimate: each turn uses the base writing time plus some of the grace period.
  const perTurn = s.world_session_seconds + Math.round(s.grace_period_seconds / 4);
  const session = e.session_id ? await one(pool, 'SELECT id, status, started_at, expires_at, extension_hold_until FROM sessions WHERE id=$1', [e.session_id]) : null;
  const displayStatus = e.status === 'waiting' && ahead <= 2 ? 'almost' : e.status;
  return {
    entryId: e.id,
    queueNumber: e.queue_number,
    segmentNumber: seg.segment_number,
    segmentStatus: seg.status,
    positionInSegment: e.position_in_segment,
    status: e.status,
    displayStatus,
    peopleAhead: ahead,
    estimatedWaitSeconds: e.status === 'waiting' ? ahead * perTurn : 0,
    estimateIsApproximate: true,
    calledAt: e.called_at,
    graceExpiresAt: e.grace_expires_at,
    session: session && { id: session.id, status: session.status, startedAt: session.started_at, expiresAt: session.expires_at, extensionHoldUntil: session.extension_hold_until },
    serverNow: new Date().toISOString(),
  };
}

/** Enter the writing room. Only allowed if the backend has called this entry and the grace period is still open. */
export async function enterRoom(entryId: string, participantId: string) {
  return tx(async (c) => {
    const pre = await entryForParticipant(c, entryId, participantId);
    await tickSegment(c, pre.segment_id);
    const e = (await one<QueueEntry>(c, 'SELECT * FROM world_queue_entries WHERE id=$1 FOR UPDATE', [entryId]))!;
    if (e.status === 'writing' && e.session_id) return e.session_id; // idempotent
    if (e.status !== 'called') {
      throw conflict('not_your_turn', e.status === 'skipped'
        ? 'Your grace period ended before you entered, so your turn was skipped.'
        : 'It is not your turn yet.');
    }
    const s = await getSettings(c);
    const sess = await one(c,
      // The writing timer starts when the writer first taps the message box (sessions/:id/start).
      // Until then they get world_prep_seconds to fill in details; if they never tap it, the writing time
      // follows on by itself, so the queue never stalls.
      `INSERT INTO sessions(participant_id, session_type, status, base_seconds, started_at, expires_at, queue_entry_id, source_payment_id)
       VALUES ($1,'world','active',$2::int, NULL, now() + make_interval(secs => $2::int + $3::int), $4, $5) RETURNING id`,
      [participantId, s.world_session_seconds, s.world_prep_seconds, e.id, e.payment_id]);
    await c.query("UPDATE world_queue_entries SET status='writing', entered_at=now(), session_id=$2 WHERE id=$1", [e.id, sess.id]);
    return sess.id as string;
  });
}

export async function finishTurn(entryId: string, participantId: string) {
  await tx(async (c) => {
    const e = await entryForParticipant(c, entryId, participantId);
    if (e.status !== 'writing') return;
    if (e.session_id) {
      await c.query("UPDATE sessions SET status='finished', ended_at=now(), end_reason='participant_finished', updated_at=now() WHERE id=$1 AND status='active'", [e.session_id]);
    }
    await c.query("UPDATE world_queue_entries SET status='completed', completed_at=now() WHERE id=$1", [e.id]);
    await tickSegment(c, e.segment_id);
  });
}

/** Cancel a queue entry (used by switching). Must run in a transaction. */
export async function cancelEntry(c: pg.PoolClient, entryId: string) {
  const e = await one<QueueEntry>(c, 'SELECT * FROM world_queue_entries WHERE id=$1 FOR UPDATE', [entryId]);
  if (!e || !['waiting', 'called', 'writing'].includes(e.status)) return;
  if (e.session_id) {
    await c.query("UPDATE sessions SET status='cancelled', ended_at=now(), end_reason='switched', updated_at=now() WHERE id=$1 AND status='active'", [e.session_id]);
  }
  await c.query("UPDATE world_queue_entries SET status='cancelled', cancelled_at=now() WHERE id=$1", [e.id]);
  await tickSegment(c, e.segment_id);
}

export async function hasCompletedWorldTurn(db: Db, participantId: string): Promise<boolean> {
  const r = await one(db, "SELECT 1 FROM world_queue_entries WHERE participant_id=$1 AND status='completed' LIMIT 1", [participantId]);
  return !!r;
}
