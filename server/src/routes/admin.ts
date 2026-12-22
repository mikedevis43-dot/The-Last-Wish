import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type pg from 'pg';
import { config } from '../config.js';
import { pool, tx, one, many, Db } from '../db.js';
import { hashToken, randomToken, hashPassword, encrypt, decrypt } from '../crypto.js';
import { COOKIE, checkCredentials, revokeOtherSessions, startAdminSession } from '../adminAuth.js';
import { matchTotp, newTotpSecret, otpauthUrl } from '../totp.js';
import { timingSafeEqual, createHash, randomBytes } from 'node:crypto';
import { bad, forbidden, unauthorized, notFound } from '../errors.js';
import { getSettings, setSetting, DEFAULT_SETTINGS, SettingKey } from '../settings.js';
import { tickSegment } from '../queue.js';
import { verifyPayment } from '../payments/service.js';
import { sendEmail, sendSms } from '../dispatch/providers.js';
import { normaliseContact } from '../text.js';

type Role = 'owner' | 'operator' | 'moderator';
interface Admin { id: string; name: string; email: string; role: Role }

export async function currentAdmin(req: FastifyRequest): Promise<Admin | null> {
  const token = req.cookies?.[COOKIE];
  if (!token) return null;
  return one<Admin>(pool,
    `SELECT a.id, a.name, a.email, a.role FROM admin_sessions s JOIN admin_users a ON a.id = s.admin_id
     WHERE s.token_hash=$1 AND s.expires_at > now() AND a.status='active'`, [hashToken(token)]);
}

async function requireAdmin(req: FastifyRequest, roles: Role[]): Promise<Admin> {
  const a = await currentAdmin(req);
  if (!a) throw unauthorized('Admin sign-in required.');
  if (!roles.includes(a.role)) throw forbidden('Your admin role does not allow this.');
  return a;
}

export async function audit(db: Db, admin: Admin | null, action: string, entityType: string | null, entityId: string | null, reason: string | null, prev?: unknown, next?: unknown) {
  await db.query(
    `INSERT INTO admin_audit_logs(admin_id, action, entity_type, entity_id, reason, previous_value, new_value) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [admin?.id ?? null, action, entityType, entityId, reason, prev === undefined ? null : JSON.stringify(prev), next === undefined ? null : JSON.stringify(next)]);
}

function parse<T>(schema: z.ZodType<T>, data: unknown): T {
  const r = schema.safeParse(data);
  if (!r.success) throw bad('invalid_input', r.error.issues[0]?.message ?? 'Invalid input.');
  return r.data;
}

const reasonSchema = z.object({ reason: z.string().trim().min(3, 'A reason is required.').max(500) });
const ALL: Role[] = ['owner', 'operator', 'moderator'];
const OPS: Role[] = ['owner', 'operator'];
const OWNER: Role[] = ['owner'];
const MOD: Role[] = ['owner', 'operator', 'moderator'];

function sameSecret(a: string, b: string) {
  const h = (x: string) => createHash('sha256').update(x).digest();
  return timingSafeEqual(h(a), h(b));
}

export async function adminRoutes(app: FastifyInstance) {
  // ---------- first owner setup ----------
  // Works only while no admin exists, and only with ADMIN_SETUP_TOKEN from the host's environment settings.
  // Lets the owner create the first login on hosting with no shell access.
  app.get('/api/admin/setup', async () => {
    const r = await one<{ n: number }>(pool, 'SELECT COUNT(*)::int AS n FROM admin_users');
    return { needed: !!process.env.ADMIN_SETUP_TOKEN && r!.n === 0 };
  });

  app.post('/api/admin/setup', { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async (req, reply) => {
    const b = parse(z.object({
      token: z.string().min(1).max(500),
      name: z.string().trim().min(1, 'Name is required.').max(100),
      email: z.string().trim().toLowerCase().email('Enter a valid email.').max(254),
      password: z.string().min(12, 'Use at least 12 characters.').max(200),
    }), req.body);
    const expected = process.env.ADMIN_SETUP_TOKEN;
    if (!expected || !sameSecret(b.token.trim(), expected)) throw unauthorized('Setup key is incorrect.');
    const password_hash = await hashPassword(b.password);
    const a = await tx(async (db) => {
      await db.query("SELECT pg_advisory_xact_lock(hashtext('last_wish_admin_setup'))");
      const c = await one<{ n: number }>(db, 'SELECT COUNT(*)::int AS n FROM admin_users');
      if (c!.n > 0) throw forbidden('Setup is already complete. Sign in instead.');
      const row = await one<Admin>(db,
        "INSERT INTO admin_users(name, email, password_hash, role) VALUES ($1,$2,$3,'owner') RETURNING id, name, email, role",
        [b.name, b.email, password_hash]);
      await audit(db, row, 'setup_first_owner', 'admin_user', row!.id, null);
      return row!;
    });
    await startAdminSession(reply, { id: a.id, password_hash });
    return { id: a.id, name: a.name, role: a.role };
  });

  app.post('/api/admin/login', { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async (req, reply) => {
    const b = parse(z.object({ email: z.string().max(254), password: z.string().max(200), code: z.string().max(40).optional() }), req.body);
    const a = await checkCredentials(req, b.email, b.password, b.code);
    await startAdminSession(reply, a);
    await audit(pool, a, 'login', 'admin_user', a.id, null);
    return { id: a.id, name: a.name, role: a.role };
  });

  app.post('/api/admin/logout', async (req, reply) => {
    const token = req.cookies?.[COOKIE];
    if (token) await pool.query('DELETE FROM admin_sessions WHERE token_hash=$1', [hashToken(token)]);
    reply.clearCookie(COOKIE, { path: '/' });
    return { ok: true };
  });

  app.get('/api/admin/me', async (req) => {
    const a = await currentAdmin(req);
    if (!a) throw unauthorized();
    return a;
  });

  // ---------- account security (each admin manages their own) ----------
  const strict = { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } };
  const credentials = z.object({ password: z.string().max(200), code: z.string().max(40).optional() });

  app.get('/api/admin/security', async (req) => {
    const a = await requireAdmin(req, ALL);
    return one(pool, `SELECT totp_enabled_at IS NOT NULL AS two_step, cardinality(recovery_code_hashes) AS recovery_codes_left,
        (SELECT COUNT(*) FROM admin_sessions WHERE admin_id=$1 AND expires_at > now())::int AS signed_in_devices FROM admin_users WHERE id=$1`, [a.id]);
  });

  app.post('/api/admin/security/password', strict, async (req, reply) => {
    const a = await requireAdmin(req, ALL);
    const b = parse(credentials.extend({ newPassword: z.string().min(12, 'Use at least 12 characters.').max(200) }), req.body);
    await checkCredentials(req, a.email, b.password, b.code);
    const password_hash = await hashPassword(b.newPassword);
    await tx(async (c) => {
      await c.query('UPDATE admin_users SET password_hash=$2 WHERE id=$1', [a.id, password_hash]);
      await c.query('DELETE FROM admin_sessions WHERE admin_id=$1', [a.id]);
      await audit(c, a, 'admin.password_change', 'admin_user', a.id, null);
    });
    await startAdminSession(reply, { id: a.id, password_hash });
    return { ok: true };
  });

  app.post('/api/admin/security/sign-out-others', async (req) => {
    const a = await requireAdmin(req, ALL);
    const signedOut = await revokeOtherSessions(req, a.id);
    await audit(pool, a, 'admin.sign_out_others', 'admin_user', a.id, null, undefined, { signedOut });
    return { signedOut };
  });

  // Two-step sign-in: start (password) -> scan the key -> enable (first code) -> recovery codes shown once.
  app.post('/api/admin/security/two-step/start', strict, async (req) => {
    const a = await requireAdmin(req, ALL);
    const b = parse(credentials, req.body);
    const row = await checkCredentials(req, a.email, b.password, b.code);
    if (row.totp_enabled_at) throw bad('already_on', 'Two-step sign-in is already on.');
    const secret = newTotpSecret();
    await pool.query('UPDATE admin_users SET totp_secret_enc=$2, totp_last_step=NULL WHERE id=$1 AND totp_enabled_at IS NULL', [a.id, encrypt(secret)]);
    return { secret, url: otpauthUrl(secret, a.email) };
  });

  app.post('/api/admin/security/two-step/enable', strict, async (req) => {
    const a = await requireAdmin(req, ALL);
    const { code } = parse(z.object({ code: z.string().max(40) }), req.body);
    const recoveryCodes = Array.from({ length: 8 }, () => randomBytes(8).toString('hex').replace(/(.{4})(?=.)/g, '$1-'));
    await tx(async (c) => {
      const row = await one(c, 'SELECT * FROM admin_users WHERE id=$1 FOR UPDATE', [a.id]);
      if (row.totp_enabled_at || !row.totp_secret_enc) throw bad('not_started', 'Start the setup again.');
      const step = matchTotp(decrypt(row.totp_secret_enc), code.replace(/\s/g, ''), null);
      if (step === null) throw bad('code_invalid', 'That code is not right. Check the app and try the newest code.');
      await c.query('UPDATE admin_users SET totp_enabled_at=now(), totp_last_step=$2, recovery_code_hashes=$3 WHERE id=$1',
        [a.id, step, recoveryCodes.map((r) => hashToken(`recovery:${r.replace(/-/g, '')}`))]);
      await audit(c, a, 'admin.two_step_on', 'admin_user', a.id, null);
    });
    await revokeOtherSessions(req, a.id);
    return { recoveryCodes };
  });

  app.post('/api/admin/security/two-step/disable', strict, async (req) => {
    const a = await requireAdmin(req, ALL);
    const b = parse(credentials, req.body);
    await checkCredentials(req, a.email, b.password, b.code);
    await pool.query("UPDATE admin_users SET totp_enabled_at=NULL, totp_secret_enc=NULL, totp_last_step=NULL, recovery_code_hashes='{}' WHERE id=$1", [a.id]);
    await audit(pool, a, 'admin.two_step_off', 'admin_user', a.id, null);
    return { ok: true };
  });

  // ---------- dashboard ----------
  app.get('/api/admin/dashboard', async (req) => {
    await requireAdmin(req, ALL);
    const r = await one(pool, `SELECT
      (SELECT COUNT(*) FROM participants)::int AS participants,
      (SELECT COUNT(*) FROM world_queue_entries)::int AS world_entries,
      (SELECT COUNT(*) FROM sessions WHERE session_type='personal' AND status <> 'ready')::int AS personal_sessions,
      (SELECT COUNT(*) FROM personal_messages)::int AS private_messages,
      (SELECT COUNT(*) FROM public_submissions WHERE public_consent)::int AS public_submissions,
      (SELECT COUNT(*) FROM public_submissions WHERE moderation_status='approved')::int AS approved_public,
      (SELECT COUNT(*) FROM public_submissions WHERE moderation_status='pending')::int AS pending_moderation,
      (SELECT COUNT(*) FROM payments WHERE status='completed' AND provider<>'admin')::int AS successful_payments,
      (SELECT COUNT(*) FROM payments WHERE status IN ('failed','invalid','mismatch'))::int AS failed_payments,
      (SELECT COALESCE(SUM(amount_minor),0) FROM payments WHERE status='completed' AND provider<>'admin')::bigint AS revenue_minor,
      (SELECT COUNT(*) FROM world_queue_segments WHERE status IN ('open','full','paused'))::int AS active_segments,
      (SELECT COUNT(*) FROM sessions WHERE status='active' AND expires_at > now())::int AS active_sessions,
      (SELECT COUNT(*) FROM dispatch_jobs WHERE status IN ('scheduled','retry','processing'))::int AS pending_dispatch,
      (SELECT COUNT(*) FROM dispatch_jobs WHERE status IN ('failed','requires_attention'))::int AS failed_dispatch,
      (SELECT COUNT(*) FROM system_events WHERE level='error' AND created_at > now() - interval '1 hour')::int AS errors_last_hour`);
    const s = await getSettings();
    return { ...r, dispatchPaused: s.dispatch_paused, paymentProvider: config.payments.provider, pesapalEnv: config.payments.pesapalEnv, emailProvider: config.email.provider, smsProvider: config.sms.provider, serverNow: new Date().toISOString() };
  });

  // ---------- queue ----------
  app.get('/api/admin/queue', async (req) => {
    await requireAdmin(req, OPS);
    const segs = await many(pool, `SELECT s.*,
        (SELECT COUNT(*) FROM world_queue_entries e WHERE e.segment_id=s.id AND e.status='waiting')::int AS waiting,
        (SELECT COUNT(*) FROM world_queue_entries e WHERE e.segment_id=s.id AND e.status='completed')::int AS completed,
        (SELECT COUNT(*) FROM world_queue_entries e WHERE e.segment_id=s.id AND e.status='skipped')::int AS skipped,
        (SELECT row_to_json(x) FROM (SELECT e.queue_number, e.status, e.called_at, e.grace_expires_at, e.entered_at FROM world_queue_entries e
           WHERE e.segment_id=s.id AND e.status IN ('called','writing')) x) AS active
      FROM world_queue_segments s ORDER BY s.segment_number DESC LIMIT 200`);
    return { segments: segs };
  });

  app.get<{ Params: { id: string } }>('/api/admin/queue/:id/entries', async (req) => {
    await requireAdmin(req, OPS);
    return { entries: await many(pool,
      `SELECT id, queue_number, position_in_segment, status, joined_at, called_at, grace_expires_at, entered_at, completed_at, skipped_at, cancelled_at
       FROM world_queue_entries WHERE segment_id=$1 ORDER BY position_in_segment`, [req.params.id]) };
  });

  for (const action of ['pause', 'resume'] as const) {
    app.post<{ Params: { id: string } }>(`/api/admin/queue/:id/${action}`, async (req) => {
      const a = await requireAdmin(req, OPS);
      const { reason } = parse(reasonSchema, req.body);
      return tx(async (c) => {
        const seg = await one(c, 'SELECT * FROM world_queue_segments WHERE id=$1 FOR UPDATE', [req.params.id]);
        if (!seg) throw notFound();
        let next: string;
        if (action === 'pause') {
          if (seg.status === 'closed') throw bad('closed', 'This segment is closed.');
          next = 'paused';
          await c.query("UPDATE world_queue_segments SET status='paused', paused_reason=$2, updated_at=now() WHERE id=$1", [seg.id, reason]);
        } else {
          next = seg.allocated >= seg.capacity ? 'full' : 'open';
          await c.query('UPDATE world_queue_segments SET status=$2, paused_reason=NULL, updated_at=now() WHERE id=$1', [seg.id, next]);
          // Resume the segment.
          const s = await getSettings(c);
          // Whoever was getting ready gets a fresh get-ready minute, so nobody's turn starts unnoticed.
          const moved = await many(c, `UPDATE world_queue_entries SET turn_starts_at = now() + make_interval(secs => $2::int),
                           grace_expires_at = now() + make_interval(secs => $2::int + $3::int)
                         WHERE segment_id=$1 AND status='called' AND turn_starts_at < now() + make_interval(secs => $2::int)
                         RETURNING session_id, turn_starts_at`, [seg.id, s.world_prep_seconds, s.world_session_seconds]);
          for (const m of moved) {
            if (m.session_id) await c.query(`UPDATE sessions SET started_at=$2, expires_at=$2::timestamptz + make_interval(secs => base_seconds), updated_at=now()
                                             WHERE id=$1 AND status='active'`, [m.session_id, m.turn_starts_at]);
          }
          await tickSegment(c, seg.id);
        }
        await audit(c, a, `queue.${action}`, 'segment', seg.id, reason, { status: seg.status }, { status: next });
        return { ok: true, status: next };
      });
    });
  }

  // ---------- sessions ----------
  app.get('/api/admin/sessions', async (req) => {
    await requireAdmin(req, OPS);
    return { sessions: await many(pool,
      `SELECT s.id, s.session_type, s.status, s.started_at, s.expires_at, s.extension_hold_until, s.end_reason, s.created_at,
         (SELECT COUNT(*) FROM message_extensions x WHERE x.session_id=s.id)::int AS extensions
       FROM sessions s WHERE s.status IN ('ready','active') OR s.updated_at > now() - interval '2 hours'
       ORDER BY s.created_at DESC LIMIT 300`) };
  });

  app.post<{ Params: { id: string } }>('/api/admin/sessions/:id/terminate', async (req) => {
    const a = await requireAdmin(req, OPS);
    const { reason } = parse(reasonSchema, req.body);
    return tx(async (c) => {
      const s = await one(c, 'SELECT * FROM sessions WHERE id=$1 FOR UPDATE', [req.params.id]);
      if (!s) throw notFound();
      await c.query("UPDATE sessions SET status='terminated', ended_at=now(), end_reason=$2, updated_at=now() WHERE id=$1", [s.id, `admin: ${reason}`]);
      if (s.queue_entry_id) {
        const e = await one(c, 'SELECT segment_id FROM world_queue_entries WHERE id=$1', [s.queue_entry_id]);
        if (e) await tickSegment(c, e.segment_id);
      }
      await audit(c, a, 'session.terminate', 'session', s.id, reason, { status: s.status }, { status: 'terminated' });
      return { ok: true };
    });
  });

  // ---------- payments ----------
  app.get<{ Querystring: { status?: string; q?: string } }>('/api/admin/payments', async (req) => {
    await requireAdmin(req, OPS);
    const params: unknown[] = [];
    let where = 'TRUE';
    if (req.query.status) { params.push(req.query.status); where += ` AND p.status=$${params.length}`; }
    if (req.query.q) { params.push(`%${req.query.q}%`); where += ` AND (p.merchant_reference ILIKE $${params.length} OR p.provider_reference ILIKE $${params.length})`; }
    return { payments: await many(pool,
      `SELECT p.id, p.merchant_reference, p.provider_reference, p.participant_id, p.purpose, p.amount_minor, p.currency, p.status,
              p.status_detail, p.entitlement_status, p.payment_method, p.created_at, p.confirmed_at
       FROM payments p WHERE ${where} ORDER BY p.created_at DESC LIMIT 300`, params) };
  });

  app.post<{ Params: { id: string } }>('/api/admin/payments/:id/recheck', async (req) => {
    const a = await requireAdmin(req, OPS);
    const p = await verifyPayment(req.params.id, 'admin');
    await audit(pool, a, 'payment.recheck', 'payment', req.params.id, null, undefined, { status: p?.status });
    return { status: p?.status, entitlement: p?.entitlement_status };
  });

  // ---------- dispatch ----------
  app.get('/api/admin/dispatch', async (req) => {
    await requireAdmin(req, OPS);
    const s = await getSettings();
    const counts = await many(pool, 'SELECT status, COUNT(*)::int AS n FROM dispatch_jobs GROUP BY status');
    const problems = await many(pool,
      `SELECT j.id, j.channel, j.status, j.attempts, j.last_error, j.last_attempt_at, j.next_attempt_at
       FROM dispatch_jobs j WHERE j.status IN ('failed','requires_attention','retry') ORDER BY j.updated_at DESC LIMIT 200`);
    return { dispatchAt: s.private_dispatch_at, paused: s.dispatch_paused, counts, problems };
  });

  app.post<{ Params: { id: string } }>('/api/admin/dispatch/:id/retry', async (req) => {
    const a = await requireAdmin(req, OPS);
    const { reason } = parse(reasonSchema, req.body);
    const j = await one(pool, "UPDATE dispatch_jobs SET status='retry', next_attempt_at=now(), updated_at=now() WHERE id=$1 AND status IN ('failed','requires_attention') RETURNING id", [req.params.id]);
    if (!j) throw bad('not_retryable', 'Only failed or attention-needed jobs can be retried.');
    await audit(pool, a, 'dispatch.retry', 'dispatch_job', req.params.id, reason);
    return { ok: true };
  });

  for (const [action, value] of [['pause', true], ['resume', false]] as const) {
    app.post(`/api/admin/dispatch/${action}`, async (req) => {
      const a = await requireAdmin(req, OPS);
      const { reason } = parse(reasonSchema, req.body);
      const s = await getSettings(pool, true);
      await setSetting(pool, 'dispatch_paused', value);
      await audit(pool, a, `dispatch.${action}`, 'settings', 'dispatch_paused', reason, s.dispatch_paused, value);
      return { paused: value };
    });
  }

  // ---------- moderation (public submissions only; private messages never appear here) ----------
  app.get<{ Querystring: { status?: string; q?: string } }>('/api/admin/moderation', async (req) => {
    await requireAdmin(req, MOD);
    const params: unknown[] = [req.query.status ?? 'pending'];
    let where = 'public_consent = true AND moderation_status=$1';
    if (req.query.q) { params.push(`%${req.query.q}%`); where += ` AND message_content ILIKE $${params.length}`; }
    return { items: await many(pool,
      `SELECT id, message_content, category, event_period, display_name, country, country_display_consent, moderation_status,
              moderation_reason, created_at, approved_at, moderated_at
       FROM public_submissions WHERE ${where} ORDER BY created_at ${params[0] === 'pending' ? 'ASC' : 'DESC'} LIMIT 200`, params) };
  });

  const modActions: Record<string, { to: string; from: string[]; needsReason: boolean }> = {
    approve: { to: 'approved', from: ['pending', 'flagged', 'rejected'], needsReason: false },
    reject: { to: 'rejected', from: ['pending', 'flagged'], needsReason: true },
    flag: { to: 'flagged', from: ['pending', 'approved'], needsReason: true },
    remove: { to: 'removed', from: ['approved', 'flagged'], needsReason: true },
  };
  for (const [name, rule] of Object.entries(modActions)) {
    app.post<{ Params: { id: string } }>(`/api/admin/moderation/:id/${name}`, async (req) => {
      const a = await requireAdmin(req, MOD);
      const body = parse(z.object({ reason: z.string().trim().max(500).optional() }), req.body ?? {});
      if (rule.needsReason && (!body.reason || body.reason.length < 3)) throw bad('reason_required', 'A reason is required.');
      return tx(async (c) => {
        const row = await one(c, 'SELECT id, moderation_status, public_consent FROM public_submissions WHERE id=$1 FOR UPDATE', [req.params.id]);
        if (!row || !row.public_consent) throw notFound();
        if (!rule.from.includes(row.moderation_status)) throw bad('bad_state', `Cannot ${name} a ${row.moderation_status} message.`);
        await c.query(
          `UPDATE public_submissions SET moderation_status=$2, moderation_reason=$3, moderated_by=$4, moderated_at=now(),
             approved_at = CASE WHEN $2='approved' THEN now() ELSE approved_at END WHERE id=$1`,
          [row.id, rule.to, body.reason ?? null, a.id]);
        await audit(c, a, `moderation.${name}`, 'public_submission', row.id, body.reason ?? null, { status: row.moderation_status }, { status: rule.to });
        return { ok: true, status: rule.to };
      });
    });
  }

  // ---------- settings ----------
  app.get('/api/admin/settings', async (req) => {
    await requireAdmin(req, OPS);
    const s = await getSettings(pool, true);
    const { pesapal_ipn_id, pesapal_ipn_url, ...rest } = s;
    return { settings: rest, defaults: DEFAULT_SETTINGS };
  });

  app.put('/api/admin/settings', async (req) => {
    const a = await requireAdmin(req, OWNER);
    const b = parse(z.object({ changes: z.record(z.string(), z.unknown()), reason: z.string().trim().min(3).max(500) }), req.body);
    const editable = Object.keys(DEFAULT_SETTINGS).filter((k) => !k.startsWith('pesapal_')) as SettingKey[];
    return tx(async (c: pg.PoolClient) => {
      const before = await getSettings(c, true);
      for (const [k, v] of Object.entries(b.changes)) {
        if (!editable.includes(k as SettingKey)) throw bad('unknown_setting', `Unknown setting ${k}.`);
        const def = (DEFAULT_SETTINGS as any)[k];
        if (typeof def === 'number' && (typeof v !== 'number' || !Number.isInteger(v) || v < 0)) throw bad('bad_value', `${k} must be a whole number.`);
        if (typeof def === 'boolean' && typeof v !== 'boolean') throw bad('bad_value', `${k} must be true or false.`);
        if (typeof def === 'string' && k.endsWith('_at') && (typeof v !== 'string' || Number.isNaN(Date.parse(v)))) throw bad('bad_value', `${k} must be a date-time.`);
        if (k.startsWith('price_') && (v as number) < 100) throw bad('bad_value', 'Prices are in cents and must be at least 100 (KES 1).');
        await setSetting(c, k as SettingKey, v);
        await audit(c, a, 'settings.update', 'settings', k, b.reason, (before as any)[k], v);
      }
      return { settings: await getSettings(c, true) };
    });
  });

  // ---------- audit, health, reports ----------
  app.get('/api/admin/audit', async (req) => {
    await requireAdmin(req, OWNER);
    return { items: await many(pool,
      `SELECT l.*, a.name AS admin_name FROM admin_audit_logs l LEFT JOIN admin_users a ON a.id = l.admin_id ORDER BY l.created_at DESC LIMIT 300`) };
  });

  app.get('/api/admin/health', async (req) => {
    await requireAdmin(req, OPS);
    return { events: await many(pool, 'SELECT * FROM system_events ORDER BY created_at DESC LIMIT 200') };
  });

  // Owner-only pre-launch reset (owner decision 17 Dec): removes test activity (sessions, queue, messages,
  // dispatch jobs, public submissions, admin free passes) but keeps settings, admins, audit logs and real payments.
  // Refused once paid entries are open, so it can never wipe launch data. dryRun returns the counts only.
  app.post('/api/admin/clear-test-data', async (req) => {
    const a = await requireAdmin(req, OWNER);
    const b = parse(z.object({ dryRun: z.boolean().default(true), confirm: z.string().optional() }), req.body ?? {});
    const s = await getSettings(pool, true);
    if (Date.now() >= Date.parse(s.participation_opens_at)) throw bad('too_late', 'Paid entries are already open, so test data can no longer be cleared.');
    const tables = ['dispatch_attempts', 'dispatch_jobs', 'personal_messages', 'public_submissions', 'message_extensions',
      'experience_switches', 'notifications', 'world_queue_entries', 'world_queue_segments', 'sessions'];
    return tx(async (c) => {
      const counts: Record<string, number> = {};
      for (const t of tables) counts[t] = (await one(c, `SELECT COUNT(*)::int n FROM ${t}`)).n;
      counts.admin_free_payments = (await one(c, "SELECT COUNT(*)::int n FROM payments WHERE provider='admin'")).n;
      counts.payments_kept = (await one(c, "SELECT COUNT(*)::int n FROM payments WHERE provider<>'admin'")).n;
      if (b.dryRun) return { dryRun: true, counts };
      if (b.confirm !== 'CLEAR TEST DATA') throw bad('confirm', 'Type CLEAR TEST DATA to confirm.');
      for (const t of ['dispatch_attempts', 'dispatch_jobs', 'personal_messages', 'public_submissions', 'message_extensions', 'experience_switches', 'notifications']) {
        await c.query(`DELETE FROM ${t}`);
      }
      await c.query("DELETE FROM payment_events WHERE payment_id IN (SELECT id FROM payments WHERE provider='admin')");
      await c.query("DELETE FROM payment_entitlements WHERE payment_id IN (SELECT id FROM payments WHERE provider='admin')");
      await c.query("DELETE FROM payments WHERE provider='admin'");
      // Real payments stay; only their links to the deleted test sessions/queue entries are cleared.
      await c.query('UPDATE payment_entitlements SET session_id=NULL, queue_entry_id=NULL');
      await c.query('UPDATE payments SET session_id=NULL, queue_entry_id=NULL');
      await c.query('UPDATE world_queue_segments SET active_queue_entry_id=NULL');
      await c.query('DELETE FROM world_queue_entries');
      await c.query('DELETE FROM world_queue_segments');
      await c.query('DELETE FROM sessions');
      await c.query("SELECT setval('world_queue_number_seq', 1, false)");
      await audit(c, a, 'data.clear_test', 'database', null, 'Pre-launch test data cleared', counts, null);
      return { dryRun: false, cleared: counts };
    });
  });

  // Owner-only check that the email/SMS keys work, before the midnight dispatch depends on them.
  app.post('/api/admin/delivery-test', { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async (req) => {
    const a = await requireAdmin(req, OWNER);
    const b = parse(z.object({ channel: z.enum(['email', 'sms']), to: z.string().trim().min(3).max(254) }), req.body);
    const to = normaliseContact(b.channel === 'email' ? 'email' : 'phone', b.to);
    if (!to) throw bad('invalid_contact', b.channel === 'email' ? 'Enter a valid email address.' : 'Enter a valid phone number.');
    const provider = b.channel === 'email' ? config.email.provider : config.sms.provider;
    const text = 'This is a delivery test from The Last Wish admin. If you received it, private messages can be delivered.';
    try {
      const r = b.channel === 'email'
        ? await sendEmail(to, 'The Last Wish delivery test', `<p>${text}</p>`, text, `delivery-test-${randomToken(8)}`)
        : await sendSms(to, text);
      await audit(pool, a, 'delivery.test', 'delivery', b.channel, null, null, { provider, ok: true });
      return { ok: true, provider, providerReference: r.providerReference,
        note: provider === 'console' ? 'The provider is still "console", so nothing was really sent. It was only written to the server log.' : 'Sent. Check the inbox or phone.' };
    } catch (e: any) {
      await audit(pool, a, 'delivery.test', 'delivery', b.channel, null, null, { provider, ok: false, error: e.message });
      return { ok: false, provider, error: e.message };
    }
  });

  app.get('/api/admin/reports', async (req) => {
    await requireAdmin(req, OPS);
    const daily = await many(pool,
      `SELECT to_char(date_trunc('day', created_at AT TIME ZONE 'Africa/Nairobi'), 'YYYY-MM-DD') AS day, COUNT(*)::int AS participants
       FROM participants GROUP BY 1 ORDER BY 1`);
    const revenue = await many(pool,
      `SELECT purpose, COUNT(*)::int AS n, SUM(amount_minor)::bigint AS amount_minor FROM payments WHERE status='completed' AND provider<>'admin' GROUP BY purpose ORDER BY purpose`);
    const conversion = await one(pool,
      `SELECT COUNT(*)::int AS created, COUNT(*) FILTER (WHERE status='completed')::int AS completed FROM payments`);
    const queue = await one(pool,
      `SELECT AVG(EXTRACT(EPOCH FROM (called_at - joined_at)))::int AS avg_wait_seconds,
              COUNT(*) FILTER (WHERE status='completed')::int AS completed, COUNT(*) FILTER (WHERE status='skipped')::int AS skipped
       FROM world_queue_entries`);
    const dispatch = await many(pool, 'SELECT channel, status, COUNT(*)::int AS n FROM dispatch_jobs GROUP BY channel, status');
    const moderation = await many(pool, 'SELECT moderation_status, COUNT(*)::int AS n FROM public_submissions GROUP BY 1');
    const countries = await many(pool,
      `SELECT country, COUNT(*)::int AS n FROM public_submissions WHERE country_display_consent AND country IS NOT NULL GROUP BY 1 ORDER BY 2 DESC LIMIT 30`);
    return { daily, revenue, conversion, queue, dispatch, moderation, countries };
  });

  // Operational view of one private message's delivery, without its content.
  app.get<{ Params: { id: string } }>('/api/admin/dispatch/:id', async (req) => {
    const a = await requireAdmin(req, OPS);
    const j = await one(pool,
      `SELECT j.*, m.recipient_contact_type, m.recipient_contact_enc FROM dispatch_jobs j JOIN personal_messages m ON m.id=j.message_id WHERE j.id=$1`, [req.params.id]);
    if (!j) throw notFound();
    const contact = decrypt(j.recipient_contact_enc);
    const masked = j.recipient_contact_type === 'email' ? contact.replace(/^(.).*(@.*)$/, '$1***$2') : contact.replace(/.(?=.{3})/g, '*');
    const attempts = await many(pool, 'SELECT attempt, outcome, provider_reference, error, created_at FROM dispatch_attempts WHERE job_id=$1 ORDER BY id', [j.id]);
    await audit(pool, a, 'dispatch.inspect', 'dispatch_job', j.id, null);
    delete j.recipient_contact_enc;
    return { job: { ...j, recipient: masked }, attempts };
  });
}
