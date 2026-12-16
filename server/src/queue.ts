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
 * Advance one segment. Must run inside a transaction.
 * Turn model (owner decision 16 Dec):
 *  - 'called'  = admitted to the room world_prep_seconds before their turn (get-ready countdown, message box locked).
 *  - 'writing' = their shared minute (world_session_seconds) is running; it starts at turn_starts_at by itself.
 *  - when the shared minute ends the entry is 'completed' and the queue moves on, while the writer keeps a private
 *    continuation minute in their own session (outside the queue).
 * The next person is admitted the moment the current writer's turn starts, so they get the full get-ready minute.
 */
export async function tickSegment(c: pg.PoolClient, segmentId: string, opts: { skipLocked?: boolean } = {}) {
  const seg = await one(c,
    `SELECT * FROM world_queue_segments WHERE id=$1 FOR UPDATE ${opts.skipLocked ? 'SKIP LOCKED' : ''}`, [segmentId]);
  if (!seg || seg.status === 'paused' || seg.status === 'closed') return;
  const s = await getSettings(c);
  const now = Date.now();

  const rows = await many<QueueEntry & { turn_starts_at: Date | null; slot_ends_at: Date | null }>(c,
    "SELECT * FROM world_queue_entries WHERE segment_id=$1 AND status IN ('called','writing') ORDER BY position_in_segment FOR UPDATE", [segmentId]);
  let writer = rows.find((r) => r.status === 'writing') ?? null;
  let called = rows.find((r) => r.status === 'called') ?? null;

  // 1. The shared minute is over: the queue moves on. A writer who never entered is skipped.
  if (writer && (!writer.slot_ends_at || writer.slot_ends_at.getTime() <= now)) {
    if (writer.session_id) {
      await c.query("UPDATE world_queue_entries SET status='completed', completed_at=now() WHERE id=$1", [writer.id]);
    } else {
      await c.query("UPDATE world_queue_entries SET status='skipped', skipped_at=now() WHERE id=$1", [writer.id]);
    }
    writer = null;
  }

  // 2. The get-ready minute is over: their shared minute starts by itself.
  if (!writer && called && called.turn_starts_at && called.turn_starts_at.getTime() <= now) {
    const r = await one(c,
      `UPDATE world_queue_entries SET status='writing',
         slot_ends_at = turn_starts_at + make_interval(secs => $2::int) WHERE id=$1 RETURNING *`,
      [called.id, s.world_session_seconds]);
    writer = r;
    called = null;
    // A slot that already ended while the segment could not tick (e.g. a long pause) is settled on the next tick.
  }

  // 3. Admit the next person one get-ready period before their turn.
  if (!called) {
    const next = await one<QueueEntry>(c,
      `SELECT * FROM world_queue_entries WHERE segment_id=$1 AND status='waiting'
       ORDER BY position_in_segment LIMIT 1 FOR UPDATE`, [segmentId]);
    if (next) {
      const earliest = now + s.world_prep_seconds * 1000;
      const afterWriter = writer?.slot_ends_at ? writer.slot_ends_at.getTime() : 0;
      const turnStarts = new Date(Math.max(earliest, afterWriter));
      const r = await one(c,
        `UPDATE world_queue_entries SET status='called', called_at=now(), turn_starts_at=$2,
           grace_expires_at = $2::timestamptz + make_interval(secs => $3::int) WHERE id=$1 RETURNING *`,
        [next.id, turnStarts, s.world_session_seconds]);
      called = r;
    }
  }

  const activeId = writer?.id ?? called?.id ?? null;
  if (seg.active_queue_entry_id !== activeId) {
    await c.query('UPDATE world_queue_segments SET active_queue_entry_id=$2, updated_at=now() WHERE id=$1', [segmentId, activeId]);
  }
  if (!activeId && seg.status === 'full') {
    const left = await one(c, "SELECT 1 FROM world_queue_entries WHERE segment_id=$1 AND status IN ('waiting','called','writing') LIMIT 1", [segmentId]);
    if (!left) await c.query("UPDATE world_queue_segments SET status='closed', updated_at=now() WHERE id=$1", [segmentId]);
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
  // Each turn holds the queue for the shared minute only (the private minute runs outside the queue).
  const perTurn = s.world_session_seconds;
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
    estimatedWaitSeconds: e.status === 'waiting' ? Math.max(0, ahead * perTurn - s.world_prep_seconds) : 0,
    estimateIsApproximate: true,
    calledAt: e.called_at,
    graceExpiresAt: e.grace_expires_at,
    turnStartsAt: (e as any).turn_starts_at ?? null,
    sharedEndsAt: (e as any).slot_ends_at ?? ((e as any).turn_starts_at ? new Date(new Date((e as any).turn_starts_at).getTime() + s.world_session_seconds * 1000) : null),
    session: session && { id: session.id, status: session.status, startedAt: session.started_at, expiresAt: session.expires_at, extensionHoldUntil: session.extension_hold_until },
    serverNow: new Date().toISOString(),
  };
}

/**
 * Enter the writing room. Allowed once the backend has admitted this entry (get-ready minute) and until their
 * shared minute ends. The session's clock is fixed to the turn: it starts at turn_starts_at and lasts the shared
 * minute plus the private continuation minute, so entering late never adds time and never holds up the queue.
 */
export async function enterRoom(entryId: string, participantId: string) {
  return tx(async (c) => {
    const pre = await entryForParticipant(c, entryId, participantId);
    await tickSegment(c, pre.segment_id);
    const e = (await one<QueueEntry & { turn_starts_at: Date | null; slot_ends_at: Date | null }>(c,
      'SELECT * FROM world_queue_entries WHERE id=$1 FOR UPDATE', [entryId]))!;
    if (e.session_id && ['called', 'writing', 'completed'].includes(e.status)) return e.session_id; // idempotent
    const open = e.status === 'called' || (e.status === 'writing' && e.slot_ends_at && e.slot_ends_at.getTime() > Date.now());
    if (!open || !e.turn_starts_at) {
      throw conflict('not_your_turn', e.status === 'skipped' || e.status === 'writing'
        ? 'Your turn ended before you entered, so it was skipped.'
        : 'It is not your turn yet.');
    }
    const s = await getSettings(c);
    const total = s.world_session_seconds + s.world_continuation_seconds;
    const sess = await one(c,
      `INSERT INTO sessions(participant_id, session_type, status, base_seconds, started_at, expires_at, queue_entry_id, source_payment_id)
       VALUES ($1,'world','active',$2::int, $3::timestamptz, $3::timestamptz + make_interval(secs => $2::int), $4, $5) RETURNING id`,
      [participantId, total, e.turn_starts_at, e.id, e.payment_id]);
    await c.query('UPDATE world_queue_entries SET entered_at=now(), session_id=$2 WHERE id=$1', [e.id, sess.id]);
    return sess.id as string;
  });
}

export async function finishTurn(entryId: string, participantId: string) {
  await tx(async (c) => {
    const e = await entryForParticipant(c, entryId, participantId);
    if (e.session_id) {
      await c.query("UPDATE sessions SET status='finished', ended_at=now(), end_reason='participant_finished', updated_at=now() WHERE id=$1 AND status='active'", [e.session_id]);
    }
    // Finishing during the get-ready minute leaves the turn in place (their time starts by itself); finishing
    // during the shared minute frees the queue early. The next writer's start time stays as promised.
    if (e.status !== 'writing') return;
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
