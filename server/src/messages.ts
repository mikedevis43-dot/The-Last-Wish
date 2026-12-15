import { pool, tx, one, many } from './db.js';
import { decrypt, encrypt, hashToken, randomToken } from './crypto.js';
import { bad, conflict, notFound } from './errors.js';
import { getSettings, eventPeriod, christmasPersonalOpen, christmasQueueOpen, Settings } from './settings.js';
import { sessionForParticipant, settleExpiry, isLive } from './sessions.js';
import { cleanText, countWords, normaliseContact } from './text.js';
import { config } from './config.js';

export type Occasion = 'christmas' | 'newyear';
export const OCCASION_LABEL: Record<Occasion, { name: string; date: string }> = {
  christmas: { name: 'Christmas', date: '25 December 2026' },
  newyear: { name: 'New Year', date: '1 January 2027' },
};

/** wa.me link the sender taps to share the recipient link on WhatsApp. The link stays locked until dispatch time. */
export function whatsappShareUrl(phone: string, recipientName: string, senderName: string | null, openToken: string, occasion: Occasion = 'newyear', opensAt?: string | Date) {
  const link = `${config.appUrl}/open/${openToken}`;
  const from = senderName ? ` - ${senderName}` : '';
  const o = OCCASION_LABEL[occasion] ?? OCCASION_LABEL.newyear;
  const sealed = Date.now() < new Date(opensAt ?? (occasion === 'christmas' ? '2026-12-25T00:00:00+03:00' : '2027-01-01T00:00:00+03:00')).getTime();
  const text = sealed
    ? `${recipientName}, a sealed ${o.name} wish is waiting for you, and it opens at midnight on ${o.date} (Nairobi time). Watch the countdown here: ${link}${from}`
    : `${recipientName}, a wish is waiting for you. Open it here: ${link}${from}`;
  return `https://wa.me/${phone.replace(/^\+/, '')}?text=${encodeURIComponent(text)}`;
}

export const PUBLIC_CATEGORIES = [
  'Last Wishes', 'Letters to Humanity', 'Messages to the World', 'Gratitude', 'Love', 'Dreams',
  'Regrets', 'Confessions', 'New Beginnings', 'First Wishes',
] as const;
export const CHRISTMAS_CATEGORY = 'Christmas Wishes';

/** Categories a World Queue writer can pick right now (Christmas Wishes only on 25-26 Dec). */
export function activeCategories(s: Settings): string[] {
  return christmasQueueOpen(s) ? [CHRISTMAS_CATEGORY, ...PUBLIC_CATEGORIES] : [...PUBLIC_CATEGORIES];
}

interface SavePersonalInput {
  participantId: string;
  sessionId: string;
  recipientName: string;
  contactType: 'email' | 'phone' | 'whatsapp';
  contact: string;
  message: string;
  senderName?: string;
  teaserWhatsapp?: string;
  occasion?: Occasion;
  clientRequestId?: string;
}

/**
 * Save one private message. Each save is a separate record and never touches the session timer.
 * Returns only after the row (and its dispatch job) is committed.
 */
export async function savePersonalMessage(input: SavePersonalInput) {
  const s = await getSettings();
  const name = cleanText(input.recipientName);
  if (!name || name.length > 80) throw bad('recipient_name', 'Enter the recipient’s name (up to 80 characters).');
  if (!['email', 'phone', 'whatsapp'].includes(input.contactType)) throw bad('contact_type', 'Choose email or WhatsApp.');
  const contact = normaliseContact(input.contactType === 'email' ? 'email' : 'phone', input.contact);
  if (!contact) throw bad('contact', input.contactType === 'email' ? 'That email address does not look right.' : 'Enter the phone number with country code, for example +254712345678.');
  let teaser: string | null = null;
  if (input.teaserWhatsapp && input.teaserWhatsapp.trim()) {
    teaser = normaliseContact('phone', input.teaserWhatsapp);
    if (!teaser) throw bad('teaser_whatsapp', 'Enter the WhatsApp number with country code, for example +254712345678, or leave it blank.');
  }
  const occasion: Occasion = input.occasion === 'christmas' ? 'christmas' : 'newyear';
  if (occasion === 'christmas' && !christmasPersonalOpen(s))
    throw bad('christmas_closed', 'Christmas wishes have closed. Choose New Year instead.');
  const message = cleanText(input.message);
  const words = countWords(message);
  if (words === 0) throw bad('message_empty', 'Write your message first.');
  if (words > s.word_limit) throw bad('word_limit', `Your message is ${words} words. The limit is ${s.word_limit}.`);
  if (message.length > 2000) throw bad('message_length', 'Your message is too long.');
  const sender = input.senderName ? cleanText(input.senderName).slice(0, 60) : '';
  const clientRequestId = input.clientRequestId?.slice(0, 64) || null;

  return tx(async (c) => {
    let sess = await sessionForParticipant(c, input.sessionId, input.participantId, true);
    sess = await settleExpiry(c, sess);
    if (sess.session_type !== 'personal') throw bad('wrong_type', 'This is not a Personal Messages session.');
    if (!isLive(sess)) throw conflict('session_ended', 'Your writing time has ended. Your message was not saved.');

    if (clientRequestId) {
      const dup = await one(c, 'SELECT id, scheduled_dispatch_at, saved_at FROM personal_messages WHERE session_id=$1 AND client_request_id=$2', [sess.id, clientRequestId]);
      if (dup) return { messageId: dup.id, status: 'saved', dispatchStatus: 'scheduled', scheduledDispatchAt: dup.scheduled_dispatch_at, savedAt: dup.saved_at, duplicate: true,
        whatsappUrl: await shareUrlFor(c, dup.id) };
    }

    const dispatchAt = new Date(Math.max(Date.parse(occasion === 'christmas' ? s.christmas_dispatch_at : s.private_dispatch_at), Date.now()));
    const openToken = randomToken(24);
    const m = await one(c,
      `INSERT INTO personal_messages(participant_id, session_id, recipient_name_enc, recipient_contact_type, recipient_contact_enc,
         message_enc, sender_name_enc, word_count, status, dispatch_status, scheduled_dispatch_at, open_token_hash, open_token_enc, client_request_id, teaser_whatsapp_enc, occasion)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'saved','scheduled',$9,$10,$11,$12,$13,$14) RETURNING id, scheduled_dispatch_at, saved_at, occasion`,
      [input.participantId, sess.id, encrypt(name), input.contactType, encrypt(contact), encrypt(message),
        sender ? encrypt(sender) : null, words, dispatchAt, hashToken(openToken), encrypt(openToken), clientRequestId, teaser ? encrypt(teaser) : null, occasion]);
    await c.query(
      `INSERT INTO dispatch_jobs(message_id, channel, scheduled_at, status, next_attempt_at, last_error)
       VALUES ($1,$2,$3,'scheduled',$3,NULL)`, [m.id, input.contactType === 'email' ? 'email' : input.contactType === 'whatsapp' ? 'whatsapp' : 'sms', dispatchAt]);
    return { messageId: m.id, status: 'saved', dispatchStatus: 'scheduled', scheduledDispatchAt: m.scheduled_dispatch_at, savedAt: m.saved_at, duplicate: false, occasion,
      whatsappUrl: input.contactType === 'whatsapp' ? whatsappShareUrl(contact, name, sender || null, openToken, occasion, m.scheduled_dispatch_at)
        : teaser ? whatsappShareUrl(teaser, name, sender || null, openToken, occasion, m.scheduled_dispatch_at) : null };
  });
}

async function shareUrlFor(c: any, id: string) {
  const r = await one(c, 'SELECT recipient_contact_type, recipient_contact_enc, teaser_whatsapp_enc, recipient_name_enc, sender_name_enc, open_token_enc, occasion, scheduled_dispatch_at FROM personal_messages WHERE id=$1', [id]);
  return shareUrlFromRow(r);
}

function shareUrlFromRow(r: any): string | null {
  const phone = r.recipient_contact_type === 'whatsapp' ? decrypt(r.recipient_contact_enc) : r.teaser_whatsapp_enc ? decrypt(r.teaser_whatsapp_enc) : null;
  if (!phone) return null;
  return whatsappShareUrl(phone, decrypt(r.recipient_name_enc), r.sender_name_enc ? decrypt(r.sender_name_enc) : null, decrypt(r.open_token_enc), r.occasion, r.scheduled_dispatch_at);
}

export async function personalMessageStatus(messageId: string, participantId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(messageId)) throw bad('invalid_reference', 'Invalid message reference.');
  const m = await one(pool,
    `SELECT m.id, m.participant_id, m.status, m.dispatch_status, m.scheduled_dispatch_at, m.saved_at, m.sent_at, m.delivered_at, m.opened_at,
            j.status AS job_status
     FROM personal_messages m LEFT JOIN dispatch_jobs j ON j.message_id = m.id WHERE m.id=$1`, [messageId]);
  if (!m || m.participant_id !== participantId) throw notFound('Message not found.');
  return {
    id: m.id, status: m.status, dispatchStatus: m.dispatch_status, scheduledDispatchAt: m.scheduled_dispatch_at,
    savedAt: m.saved_at, sentAt: m.sent_at, deliveredAt: m.delivered_at, opened: !!m.opened_at,
  };
}

export async function listMyPersonalMessages(participantId: string) {
  const rows = await many(pool,
    `SELECT id, recipient_name_enc, recipient_contact_type, recipient_contact_enc, teaser_whatsapp_enc, sender_name_enc, open_token_enc, occasion,
            dispatch_status, scheduled_dispatch_at, saved_at, sent_at, opened_at
     FROM personal_messages WHERE participant_id=$1 ORDER BY saved_at DESC LIMIT 100`, [participantId]);
  return rows.map((r) => ({
    id: r.id, recipientName: decrypt(r.recipient_name_enc), contactType: r.recipient_contact_type,
    whatsappUrl: shareUrlFromRow(r), occasion: r.occasion,
    dispatchStatus: r.dispatch_status, scheduledDispatchAt: r.scheduled_dispatch_at, savedAt: r.saved_at, sentAt: r.sent_at, opened: !!r.opened_at,
  }));
}

/** Recipient view. The token is the only key; nothing private is ever put in a URL except this unguessable token. */
export async function openRecipientMessage(token: string, markOpened: boolean) {
  if (!token || token.length < 20 || token.length > 100) throw notFound('This message link is not valid.');
  const m = await one(pool,
    `SELECT id, recipient_name_enc, recipient_contact_type, message_enc, sender_name_enc, saved_at, sent_at, opened_at, dispatch_status, occasion,
            scheduled_dispatch_at, scheduled_dispatch_at <= now() AS due
     FROM personal_messages WHERE open_token_hash=$1`, [hashToken(token)]);
  if (!m) throw notFound('This message link is not valid.');
  // Sealed until dispatch time, checked here on the server, so a link shared early (e.g. on WhatsApp) cannot open before New Year.
  const unlocked = ['sent_to_provider', 'delivered', 'processing'].includes(m.dispatch_status) || !!m.sent_at
    || (m.recipient_contact_type === 'whatsapp' && m.due);
  if (!unlocked) {
    if (markOpened) throw notFound(`This message is still sealed. It opens at midnight on ${OCCASION_LABEL[m.occasion as Occasion]?.date ?? '1 January 2027'} (Nairobi time).`);
    return { sealed: true as const, opensAt: m.scheduled_dispatch_at, occasion: m.occasion, recipientName: decrypt(m.recipient_name_enc) };
  }
  if (markOpened && !m.opened_at) await pool.query('UPDATE personal_messages SET opened_at=now() WHERE id=$1', [m.id]);
  return {
    recipientName: decrypt(m.recipient_name_enc),
    message: decrypt(m.message_enc),
    occasion: m.occasion,
    senderName: m.sender_name_enc ? decrypt(m.sender_name_enc) : null,
    writtenAt: m.saved_at,
  };
}

interface WorldMessageInput {
  participantId: string;
  sessionId: string;
  message: string;
  category: string;
  publicConsent: boolean;
  displayName?: string;
  country?: string;
  countryConsent?: boolean;
  clientRequestId?: string;
}

/** A World Queue message. Only consented messages enter moderation; nothing is public until approved. */
export async function submitWorldMessage(input: WorldMessageInput) {
  const s = await getSettings();
  const message = cleanText(input.message);
  const words = countWords(message);
  if (words === 0) throw bad('message_empty', 'Write your message first.');
  if (words > s.word_limit) throw bad('word_limit', `Your message is ${words} words. The limit is ${s.word_limit}.`);
  if (message.length > 2000) throw bad('message_length', 'Your message is too long.');
  const category = activeCategories(s).includes(input.category) ? input.category : 'Messages to the World';
  const displayName = input.displayName ? cleanText(input.displayName).slice(0, 40) : null;
  const country = input.countryConsent && input.country ? cleanText(input.country).slice(0, 56) : null;
  const period = eventPeriod(s);
  const eventPeriodValue = period === 'first_wishes' ? 'first_wishes' : period === 'last_wishes' ? 'last_wishes' : 'preview';
  const clientRequestId = input.clientRequestId?.slice(0, 64) || null;

  return tx(async (c) => {
    const sess = await sessionForParticipant(c, input.sessionId, input.participantId, true);
    if (sess.session_type !== 'world') throw bad('wrong_type', 'This is not a World Queue session.');
    if (!isLive(sess)) throw conflict('session_ended', 'Your writing time has ended. Your message was not submitted.');
    if (clientRequestId) {
      const dup = await one(c, 'SELECT id, moderation_status FROM public_submissions WHERE session_id=$1 AND client_request_id=$2', [sess.id, clientRequestId]);
      if (dup) return { submissionId: dup.id, moderationStatus: dup.moderation_status, duplicate: true };
    }
    const r = await one(c,
      `INSERT INTO public_submissions(participant_id, session_id, message_content, word_count, category, event_period, public_consent,
         display_name, country, country_display_consent, moderation_status, client_request_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id, moderation_status`,
      [input.participantId, sess.id, message, words, category, eventPeriodValue, !!input.publicConsent, displayName,
        country, !!(input.countryConsent && country), input.publicConsent ? 'pending' : 'not_public', clientRequestId]);
    return { submissionId: r.id, moderationStatus: r.moderation_status, duplicate: false };
  });
}

/** Approved public messages only. Never includes participant ids or anything private. */
export async function publicStream(opts: { period?: string; before?: string; limit?: number }) {
  const limit = Math.min(Math.max(opts.limit ?? 20, 1), 50);
  const params: unknown[] = [];
  let where = "moderation_status='approved' AND public_consent = true";
  if (opts.period === 'last_wishes' || opts.period === 'first_wishes') {
    params.push(opts.period); where += ` AND event_period=$${params.length}`;
  } else if (opts.period === 'christmas') {
    params.push(CHRISTMAS_CATEGORY); where += ` AND category=$${params.length}`;
  }
  if (opts.before && !Number.isNaN(Date.parse(opts.before))) {
    params.push(new Date(opts.before)); where += ` AND approved_at < $${params.length}`;
  }
  params.push(limit);
  const rows = await many(pool,
    `SELECT id, message_content, category, event_period, display_name,
            CASE WHEN country_display_consent THEN country END AS country, approved_at
     FROM public_submissions WHERE ${where} ORDER BY approved_at DESC LIMIT $${params.length}`, params);
  return {
    items: rows.map((r) => ({
      id: r.id, message: r.message_content, category: r.category, period: r.event_period,
      displayName: r.display_name || 'Anonymous', country: r.country, approvedAt: r.approved_at,
    })),
    nextBefore: rows.length === limit ? rows[rows.length - 1].approved_at : null,
  };
}
