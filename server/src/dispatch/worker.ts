import { config } from '../config.js';
import { pool, one, many, logSystem } from '../db.js';
import { decrypt } from '../crypto.js';
import { getSettings } from '../settings.js';
import { sendEmail, sendSms, PermanentSendError, RateLimitedError } from './providers.js';

/** How long to wait after a provider says we hit its quota (free email plans cap sends per day). */
const RATE_LIMIT_WAIT_SECONDS = 1800;

const BACKOFF_SECONDS = [30, 120, 300, 900, 1800, 3600];

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]!));
}

function buildEmail(recipientName: string, senderName: string | null, link: string, occasion: string = 'newyear') {
  const from = senderName ? escapeHtml(senderName) : 'Someone';
  const xmas = occasion === 'christmas';
  const what = xmas ? 'a Christmas wish' : 'a Last Wish';
  const line = xmas ? 'wrote you a private Christmas wish. It was sealed until Christmas.' : 'wrote you a private message before the year ended. It was sealed until now.';
  const subject = senderName ? `${senderName} left you ${what}` : `Someone left you ${what}`;
  const text = `${recipientName},\n\n${senderName ?? 'Someone'} ${line}\n\nOpen your golden envelope: ${link}\n\nThe Last Wish`;
  const html = `<!doctype html><html><body style="margin:0;background:#070b16;font-family:Georgia,serif;color:#f3ead7">
  <table width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:48px 16px">
  <table width="520" cellpadding="0" cellspacing="0" style="max-width:520px">
  <tr><td style="color:#c9a24b;letter-spacing:4px;font-size:12px;text-align:center">THE LAST WISH</td></tr>
  <tr><td style="padding:32px 0 8px;font-size:24px;text-align:center">${escapeHtml(recipientName)},</td></tr>
  <tr><td style="font-family:Arial,sans-serif;font-size:15px;line-height:1.6;text-align:center;color:#d8d0bf">
  ${from} ${line}</td></tr>
  <tr><td align="center" style="padding:32px 0"><a href="${link}" style="background:#c9a24b;color:#070b16;text-decoration:none;padding:14px 28px;border-radius:999px;font-family:Arial,sans-serif;font-weight:bold;letter-spacing:1px">OPEN YOUR GOLDEN ENVELOPE</a></td></tr>
  <tr><td style="font-family:Arial,sans-serif;font-size:12px;color:#8a8473;text-align:center">This link is private to you. Please do not share it.</td></tr>
  </table></td></tr></table></body></html>`;
  return { subject, html, text };
}

/**
 * Claim due jobs with SKIP LOCKED (safe with several workers), send each, and record the outcome.
 * A job left in 'processing' after a crash is NOT auto-retried: it goes to 'requires_attention'
 * so a message is never sent twice without a human checking the provider first.
 */
export async function runDispatchBatch(): Promise<number> {
  const s = await getSettings(pool, true);
  if (s.dispatch_paused) return 0;
  if (Date.now() < Math.min(Date.parse(s.private_dispatch_at), Date.parse(s.christmas_dispatch_at))) return 0; // never early; each job also waits for its own time

  await pool.query(
    `UPDATE dispatch_jobs SET status='requires_attention', last_error='worker stopped mid-send; check provider before retrying', updated_at=now()
     WHERE status='processing' AND locked_at < now() - interval '5 minutes'`);

  const jobs = await many(pool,
    `UPDATE dispatch_jobs SET status='processing', locked_at=now(), attempts=attempts+1, last_attempt_at=now(), updated_at=now()
     WHERE id IN (
       SELECT id FROM dispatch_jobs
       WHERE status IN ('scheduled','retry') AND next_attempt_at <= now() AND scheduled_at <= now()
       ORDER BY scheduled_at, created_at LIMIT $1 FOR UPDATE SKIP LOCKED)
     RETURNING *`, [s.dispatch_batch_size]);

  const rateLimited = new Set<string>();
  for (const job of jobs) {
    if (rateLimited.has(job.channel)) {
      // The provider already refused this batch for quota: put the rest back untouched.
      await pool.query(
        `UPDATE dispatch_jobs SET status='retry', attempts=GREATEST(attempts-1,0), locked_at=NULL, next_attempt_at=now() + make_interval(secs => $2::int), updated_at=now() WHERE id=$1`,
        [job.id, RATE_LIMIT_WAIT_SECONDS]);
      continue;
    }
    const m = await one(pool, 'SELECT * FROM personal_messages WHERE id=$1', [job.message_id]);
    await pool.query("UPDATE personal_messages SET dispatch_status='processing', updated_at=now() WHERE id=$1", [m.id]);
    try {
      const phoneOrLegacy = decrypt(m.recipient_contact_enc);
      const contact = job.channel === 'email'
        ? (m.recipient_email_enc ? decrypt(m.recipient_email_enc) : phoneOrLegacy) // legacy rows stored the email as the contact
        : phoneOrLegacy;
      const name = decrypt(m.recipient_name_enc);
      const sender = m.sender_name_enc ? decrypt(m.sender_name_enc) : null;
      const link = `${config.appUrl}/open/${decrypt(m.open_token_enc)}`;
      if (job.channel === 'whatsapp') {
        // The sender already shared the link on WhatsApp; reaching dispatch time is what unlocks it.
        await pool.query(`UPDATE dispatch_jobs SET status='sent_to_provider', provider='whatsapp', provider_reference='shared-by-sender', last_error=NULL, locked_at=NULL, updated_at=now() WHERE id=$1`, [job.id]);
        await pool.query("UPDATE personal_messages SET dispatch_status='sent_to_provider', sent_at=now(), updated_at=now() WHERE id=$1", [m.id]);
        await pool.query('INSERT INTO dispatch_attempts(job_id, attempt, outcome, provider_reference) VALUES ($1,$2,$3,$4)', [job.id, job.attempts, 'sent', 'shared-by-sender']);
        continue;
      }
      let result;
      if (job.channel === 'email') {
        const e = buildEmail(name, sender, link, m.occasion);
        result = await sendEmail(contact, e.subject, e.html, e.text, `lw-${job.id}`);
      } else {
        result = await sendSms(contact, `${name}, ${sender ?? 'someone'} left you a private ${m.occasion === 'christmas' ? 'Christmas' : 'New Year'} message on The Last Wish. Open it: ${link}`);
      }
      await pool.query(
        `UPDATE dispatch_jobs SET status='sent_to_provider', provider=$2, provider_reference=$3, last_error=NULL, locked_at=NULL, updated_at=now() WHERE id=$1`,
        [job.id, job.channel === 'email' ? config.email.provider : config.sms.provider, result.providerReference]);
      await pool.query("UPDATE personal_messages SET dispatch_status='sent_to_provider', sent_at=now(), updated_at=now() WHERE id=$1", [m.id]);
      await pool.query('INSERT INTO dispatch_attempts(job_id, attempt, outcome, provider_reference) VALUES ($1,$2,$3,$4)', [job.id, job.attempts, 'sent', result.providerReference]);
    } catch (e: any) {
      if (e instanceof RateLimitedError) {
        // Not the message's fault: give the attempt back and try again later.
        await pool.query(
          `UPDATE dispatch_jobs SET status='retry', attempts=GREATEST(attempts-1,0), last_error=$2, locked_at=NULL, next_attempt_at=now() + make_interval(secs => $3::int), updated_at=now() WHERE id=$1`,
          [job.id, String(e.message).slice(0, 500), RATE_LIMIT_WAIT_SECONDS]);
        await pool.query("UPDATE personal_messages SET dispatch_status='pending_dispatch', updated_at=now() WHERE id=$1", [m.id]);
        await pool.query('INSERT INTO dispatch_attempts(job_id, attempt, outcome, error) VALUES ($1,$2,$3,$4)', [job.id, job.attempts, 'retry', String(e.message).slice(0, 500)]);
        rateLimited.add(job.channel);
        continue;
      }
      const permanent = e instanceof PermanentSendError;
      const exhausted = job.attempts >= s.dispatch_max_attempts;
      const status = permanent || exhausted ? 'failed' : 'retry';
      const delay = BACKOFF_SECONDS[Math.min(job.attempts - 1, BACKOFF_SECONDS.length - 1)];
      await pool.query(
        `UPDATE dispatch_jobs SET status=$2, last_error=$3, locked_at=NULL, next_attempt_at=now() + make_interval(secs => $4::int), updated_at=now() WHERE id=$1`,
        [job.id, status, String(e.message).slice(0, 500), delay]);
      await pool.query('UPDATE personal_messages SET dispatch_status=$2, updated_at=now() WHERE id=$1', [m.id, status === 'failed' ? 'failed' : 'pending_dispatch']);
      await pool.query('INSERT INTO dispatch_attempts(job_id, attempt, outcome, error) VALUES ($1,$2,$3,$4)', [job.id, job.attempts, status, String(e.message).slice(0, 500)]);
      if (status === 'failed') await logSystem('warn', 'dispatch', 'Message delivery failed', { job: job.id, error: e.message });
    }
  }
  return jobs.length;
}
