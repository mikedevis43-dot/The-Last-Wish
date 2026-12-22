import type { FastifyReply, FastifyRequest } from 'fastify';
import { timingSafeEqual } from 'node:crypto';
import { config } from './config.js';
import { pool, one, tx, logSystem } from './db.js';
import { decrypt, hashPassword, hashToken, randomToken, verifyPassword } from './crypto.js';
import { AppError, unauthorized } from './errors.js';
import { matchTotp } from './totp.js';

// The __Host- prefix makes browsers refuse the cookie unless it is Secure and set by exactly this host.
export const COOKIE = config.isProd ? '__Host-lw_admin' : 'lw_admin';
const DEVICE_COOKIE = config.isProd ? '__Host-lw_device' : 'lw_device';
const SESSION_HOURS = 12;

const cookieOptions = (maxAge: number) => ({ path: '/', httpOnly: true, sameSite: 'strict' as const, secure: config.isProd, maxAge });

/** Marks a browser that has signed in before. Tied to the password hash, so a password change forgets every device. */
function deviceToken(a: { id: string; password_hash: string }) {
  return hashToken(`device:${a.id}:${a.password_hash}`);
}

export async function startAdminSession(reply: FastifyReply, a: { id: string; password_hash: string }) {
  const token = randomToken(32);
  await pool.query('DELETE FROM admin_sessions WHERE expires_at < now()');
  await pool.query('INSERT INTO admin_sessions(token_hash, admin_id, expires_at) VALUES ($1,$2, now() + make_interval(hours => $3))',
    [hashToken(token), a.id, SESSION_HOURS]);
  reply.setCookie(COOKIE, token, cookieOptions(SESSION_HOURS * 3600));
  reply.setCookie(DEVICE_COOKIE, deviceToken(a), cookieOptions(180 * 24 * 3600));
}

/** Signs the admin out everywhere except the browser making this request. */
export async function revokeOtherSessions(req: FastifyRequest, adminId: string): Promise<number> {
  const r = await pool.query('DELETE FROM admin_sessions WHERE admin_id=$1 AND token_hash<>$2', [adminId, hashToken(req.cookies?.[COOKIE] ?? '')]);
  return r.rowCount ?? 0;
}

interface Limit { key: string; max: number; minutes: number }

/**
 * Counts this attempt before the password is checked, so parallel guesses cannot slip past the limit.
 * Refused attempts are not counted: an attacker cannot keep a lock going forever just by hammering it.
 */
async function reserveAttempt(limits: Limit[]): Promise<number[]> {
  await pool.query("DELETE FROM admin_login_failures WHERE at < now() - interval '1 day'");
  const ids: number[] = [];
  for (const l of limits) ids.push((await one<{ id: number }>(pool, 'INSERT INTO admin_login_failures(key) VALUES ($1) RETURNING id', [l.key]))!.id);
  for (const l of limits) {
    const n = (await one<{ n: number }>(pool,
      'SELECT COUNT(*)::int AS n FROM admin_login_failures WHERE key=$1 AND at > now() - make_interval(mins => $2)', [l.key, l.minutes]))!.n;
    if (n > l.max) {
      await pool.query('DELETE FROM admin_login_failures WHERE id = ANY($1)', [ids]);
      throw new AppError(429, 'too_many_attempts', 'Too many wrong attempts. Please wait 15 minutes and try again.');
    }
  }
  return ids;
}

/** Checks an authenticator or recovery code. Each code works once, even if two requests race. */
async function useSecondFactor(adminId: string, code: string): Promise<boolean> {
  return tx(async (c) => {
    const a = await one(c, 'SELECT * FROM admin_users WHERE id=$1 FOR UPDATE', [adminId]);
    if (!a?.totp_secret_enc) return false;
    const clean = code.replace(/[\s-]/g, '');
    const step = matchTotp(decrypt(a.totp_secret_enc), clean, a.totp_last_step);
    if (step !== null) {
      await c.query('UPDATE admin_users SET totp_last_step=$2 WHERE id=$1', [a.id, step]);
      return true;
    }
    const used = await c.query(
      'UPDATE admin_users SET recovery_code_hashes = array_remove(recovery_code_hashes, $2) WHERE id=$1 AND $2 = ANY(recovery_code_hashes)',
      [a.id, hashToken(`recovery:${clean.toLowerCase()}`)]);
    return used.rowCount === 1;
  });
}

let decoyHash: Promise<string> | null = null;

/** Two-step sign-in is on, unless the hosting owner sets ADMIN_DISABLE_2FA=true to recover a lost phone. */
export function needsSecondFactor(a: { totp_enabled_at: Date | null }) {
  return !!a.totp_enabled_at && process.env.ADMIN_DISABLE_2FA !== 'true';
}

/**
 * Full credential check: password, then the second step if it is on. Used for sign-in and again before
 * sensitive account changes. Throws the same error for an unknown email and a wrong password.
 */
export async function checkCredentials(req: FastifyRequest, emailInput: string, password: string, code?: string) {
  const email = emailInput.trim().toLowerCase();
  const a = await one(pool, "SELECT * FROM admin_users WHERE email=$1 AND status='active'", [email]);

  // A browser that has signed in before has its own allowance, so attackers elsewhere cannot lock the owner out.
  const device = Buffer.from(req.cookies?.[DEVICE_COOKIE] ?? '');
  const expected = Buffer.from(a ? deviceToken(a) : '');
  const knownDevice = !!a && device.length === expected.length && timingSafeEqual(device, expected);
  const reserved = await reserveAttempt(knownDevice
    ? [{ key: `device:${a.id}`, max: 10, minutes: 15 }]
    : [{ key: `ip:${req.ip}`, max: 5, minutes: 15 }, { key: `account:${hashToken(email)}`, max: 20, minutes: 60 }]);

  decoyHash ??= hashPassword(randomToken());
  const passwordOk = await verifyPassword(password, a?.password_hash ?? await decoyHash);
  if (!a || !passwordOk) {
    await logSystem('warn', 'admin', 'Failed admin sign-in', { ip: req.ip, step: 'password' });
    throw unauthorized('Email or password is incorrect.');
  }
  if (needsSecondFactor(a)) {
    if (!code) {
      await pool.query('DELETE FROM admin_login_failures WHERE id = ANY($1)', [reserved]);
      throw new AppError(401, 'code_required', 'Enter the 6-digit code from your authenticator app.');
    }
    if (!(await useSecondFactor(a.id, code))) {
      await logSystem('warn', 'admin', 'Failed admin sign-in', { ip: req.ip, step: 'code' });
      throw new AppError(401, 'code_invalid', 'That code is not right, or it was already used. Wait for the next one.');
    }
  }
  await pool.query('DELETE FROM admin_login_failures WHERE id = ANY($1)', [reserved]);
  return a;
}
