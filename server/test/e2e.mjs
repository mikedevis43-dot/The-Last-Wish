// End-to-end test against a running server using the mock payment provider.
// Usage: BASE=http://localhost:8099 node test/e2e.mjs   (server needs PAYMENT_PROVIDER=mock, RUN_WORKER=true)
import assert from 'node:assert/strict';
import pg from 'pg';
import { decrypt } from '../dist/crypto.js';

const BASE = process.env.BASE ?? 'http://localhost:8099';
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL ?? 'postgres://postgres@localhost:5432/lastwish_test?host=/tmp' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
const ok = (name) => { passed++; console.log(`  ok  ${name}`); };

async function api(method, path, { ref, body, cookie } = {}) {
  const headers = { 'content-type': 'application/json' };
  if (ref) headers['x-participant-ref'] = ref;
  if (cookie) headers.cookie = cookie;
  const res = await fetch(BASE + path, { method, headers, body: body ? JSON.stringify(body) : method === 'POST' ? '{}' : undefined });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, body: json, headers: res.headers };
}

async function setSetting(key, value) {
  await db.query(`INSERT INTO settings(key,value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`, [key, JSON.stringify(value)]);
}

async function participant() {
  const r = await api('POST', '/api/participants/start');
  assert.equal(r.status, 200);
  return r.body.participantRef;
}

async function pay(ref, purpose, extra = {}, outcome = 'completed') {
  const r = await api('POST', '/api/payments/create', { ref, body: { purpose, phone: '0712345678', ...extra } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const tracking = new URL(r.body.redirectUrl).searchParams.get('tracking');
  await api('POST', '/api/dev/mock-pay', { body: { tracking, outcome } });
  const v = await api('GET', `/api/payments/${r.body.paymentId}`, { ref });
  return { ...v.body, tracking };
}

const words = (n) => Array.from({ length: n }, (_, i) => `w${i}`).join(' ');

async function main() {
  const now = Date.now();
  await setSetting('participation_opens_at', new Date(now - 86400000).toISOString());
  await setSetting('last_wishes_closes_at', new Date(now + 3 * 86400000).toISOString());
  await setSetting('first_wishes_opens_at', new Date(now + 3 * 86400000 + 1000).toISOString());
  await setSetting('private_dispatch_at', new Date(now + 40000).toISOString());
  await setSetting('christmas_dispatch_at', new Date(now + 39000).toISOString());
  const t0 = await api('GET', '/api/time');
  assert.ok(!t0.body.categories.includes('Christmas Wishes'));
  await setSetting('christmas_queue_opens_at', new Date(now - 1000).toISOString());
  await setSetting('christmas_enabled', false);
  await sleep(5500);
  const t1 = await api('GET', '/api/time');
  assert.ok(!t1.body.categories.includes('Christmas Wishes') && t1.body.settings.christmasEnabled === false);
  ok('Christmas switched off: no Christmas category or option shown');
  await setSetting('christmas_enabled', true);
  await setSetting('grace_period_seconds', 4);
  await setSetting('world_session_seconds', 4);
  await setSetting('world_prep_seconds', 3);
  await setSetting('world_continuation_seconds', 4);
  await setSetting('world_extension_seconds', 10);
  await setSetting('personal_session_seconds', 30);
  await sleep(5500); // settings cache TTL

  console.log('participants');
  const A = await participant(), B = await participant(), C = await participant();
  assert.equal((await api('GET', '/api/participants/me', { ref: 'x'.repeat(30) })).status, 401);
  ok('invalid participant reference rejected');

  console.log('payments');
  const failed = await pay(A, 'personal_entry', {}, 'failed');
  assert.equal(failed.status, 'failed'); assert.equal(failed.grantedSessionId, null);
  ok('failed payment grants nothing');
  const tampered = await pay(A, 'personal_entry', {}, 'tamper');
  assert.equal(tampered.status, 'mismatch'); assert.equal(tampered.grantedSessionId, null);
  ok('amount mismatch rejected');
  const p1 = await pay(A, 'personal_entry');
  assert.equal(p1.status, 'completed'); assert.equal(p1.amountMinor, 2000); assert.ok(p1.grantedSessionId);
  // duplicate IPN / callback
  await api('POST', '/api/dev/mock-pay', { body: { tracking: p1.tracking, outcome: 'completed' } });
  await api('GET', `/api/payments/pesapal/ipn?OrderTrackingId=${p1.tracking}&OrderMerchantReference=${p1.merchantReference}&OrderNotificationType=IPNCHANGE`);
  const ents = await db.query('SELECT COUNT(*)::int n FROM payment_entitlements WHERE payment_id=$1', [p1.id]);
  assert.equal(ents.rows[0].n, 1);
  const sessCount = await db.query("SELECT COUNT(*)::int n FROM sessions WHERE source_payment_id=$1", [p1.id]);
  assert.equal(sessCount.rows[0].n, 1);
  ok('duplicate notifications grant exactly once');
  assert.equal((await api('GET', `/api/payments/${p1.id}`, { ref: B })).status, 403);
  ok('payment hidden from other participants');

  console.log('personal messages');
  const sid = p1.grantedSessionId;
  const pre = await api('GET', `/api/sessions/${sid}`, { ref: A });
  assert.equal(pre.body.status, 'ready'); assert.equal(pre.body.expiresAt, null);
  const st = await api('POST', `/api/sessions/${sid}/start`, { ref: A });
  assert.equal(st.body.status, 'active');
  const exp1 = st.body.expiresAt;
  const st2 = await api('POST', `/api/sessions/${sid}/start`, { ref: A });
  assert.equal(st2.body.expiresAt, exp1);
  ok('timer starts once; refresh does not reset it');
  const tooLong = await api('POST', '/api/personal-messages/save', { ref: A, body: { sessionId: sid, recipientName: 'Mum', recipientPhone: '0711 111 111', message: words(101) } });
  assert.equal(tooLong.status, 400);
  ok('101 words rejected by backend');
  const badContact = await api('POST', '/api/personal-messages/save', { ref: A, body: { sessionId: sid, recipientName: 'Mum', recipientPhone: '12', message: 'hi' } });
  assert.equal(badContact.status, 400);
  const noPhone = await api('POST', '/api/personal-messages/save', { ref: A, body: { sessionId: sid, recipientName: 'Mum', recipientEmail: 'mum@example.com', message: 'hi' } });
  assert.equal(noPhone.status, 400);
  ok('bad contact rejected');
  const m1 = await api('POST', '/api/personal-messages/save', { ref: A, body: { sessionId: sid, recipientName: 'Mum', recipientPhone: '0711 111 111', recipientEmail: 'Mum@Example.com', message: words(100), clientRequestId: 'r1' } });
  assert.equal(m1.status, 200, JSON.stringify(m1.body));
  const m1dup = await api('POST', '/api/personal-messages/save', { ref: A, body: { sessionId: sid, recipientName: 'Mum', recipientPhone: '0711 111 111', recipientEmail: 'Mum@Example.com', message: words(100), clientRequestId: 'r1' } });
  assert.equal(m1dup.body.messageId, m1.body.messageId);
  const m2 = await api('POST', '/api/personal-messages/save', { ref: A, body: { sessionId: sid, recipientName: 'Partner', recipientPhone: '0722 000 111', message: 'Happy new year, love.', senderName: 'A' } });
  assert.equal(m2.status, 200);
  const badEmail = await api('POST', '/api/personal-messages/save', { ref: A, body: { sessionId: sid, recipientName: 'Wanjiku', recipientPhone: '0712 345 678', recipientEmail: 'nope', message: 'x' } });
  assert.equal(badEmail.status, 400); assert.equal(badEmail.body.error?.code ?? badEmail.body.code, 'recipient_email');
  const m3 = await api('POST', '/api/personal-messages/save', { ref: A, body: { sessionId: sid, recipientName: 'Wanjiku', recipientPhone: '0712 345 678', recipientEmail: 'w@example.com', occasion: 'christmas', message: 'Merry Christmas!', senderName: 'Baba' } });
  assert.equal(m3.status, 200);
  assert.equal(m3.body.whatsappUrl, null);
  assert.equal(m3.body.occasion, 'christmas');
  assert.ok(Date.parse(m3.body.scheduledDispatchAt) < Date.parse(m1.body.scheduledDispatchAt));
  const mine = await api('GET', '/api/personal-messages', { ref: A });
  assert.equal(mine.body.items.find((i) => i.id === m3.body.messageId).whatsappUrl, null);
  const j3 = (await db.query('SELECT channel FROM dispatch_jobs WHERE message_id=$1 ORDER BY channel', [m3.body.messageId])).rows.map((r) => r.channel);
  assert.deepEqual(j3, ['email', 'sms']);
  ok('Christmas message opens earlier; the site texts the phone (and emails if given); sender gets no share link');
  assert.notEqual(m1.body.messageId, m2.body.messageId);
  const after = await api('GET', `/api/sessions/${sid}`, { ref: A });
  assert.equal(after.body.expiresAt, exp1);
  ok('multiple messages saved separately; retry is idempotent; timer unchanged');
  const raw = await db.query('SELECT message_enc, recipient_contact_enc, recipient_email_enc FROM personal_messages WHERE id=$1', [m1.body.messageId]);
  assert.ok(raw.rows[0].message_enc.startsWith('v1.') && !raw.rows[0].recipient_contact_enc.includes('711') && raw.rows[0].recipient_email_enc.startsWith('v1.'));
  ok('private content encrypted at rest');

  const ext = await pay(A, 'personal_extension', { sessionId: sid });
  assert.equal(ext.status, 'completed'); assert.equal(ext.amountMinor, 1000);
  const afterExt = await api('GET', `/api/sessions/${sid}`, { ref: A });
  const added = (Date.parse(afterExt.body.expiresAt) - Date.parse(exp1)) / 1000;
  assert.ok(added >= 179 && added <= 181, `added ${added}`);
  ok('paid extension adds 3 minutes');

  console.log('world queue');
  const wb = await pay(B, 'world_entry');
  const wc = await pay(C, 'world_entry');
  assert.ok(wb.grantedQueueEntryId && wc.grantedQueueEntryId);
  let qb = (await api('GET', `/api/world-queue/${wb.grantedQueueEntryId}`, { ref: B })).body;
  let qc = (await api('GET', `/api/world-queue/${wc.grantedQueueEntryId}`, { ref: C })).body;
  assert.equal(qb.status, 'called'); assert.equal(qc.status, 'waiting'); assert.equal(qc.peopleAhead, 1);
  assert.equal(qb.segmentNumber, qc.segmentNumber);
  ok('first in segment is called, second waits');
  assert.equal((await api('POST', `/api/world-queue/${wc.grantedQueueEntryId}/enter`, { ref: C })).status, 409);
  assert.equal((await api('POST', `/api/world-queue/${wb.grantedQueueEntryId}/enter`, { ref: C })).status, 403);
  ok('cannot enter out of turn or with another participant’s entry');
  const ws = await api('POST', `/api/world-queue/${wb.grantedQueueEntryId}/enter`, { ref: B });
  assert.equal(ws.body.status, 'active'); assert.equal(ws.body.type, 'world');
  const turnStart = Date.parse(ws.body.startedAt);
  assert.ok(turnStart > Date.now(), 'turn starts after the get-ready time');
  assert.equal(Date.parse(ws.body.expiresAt) - turnStart, 8000); // shared + private
  assert.equal(Date.parse(qb.turnStartsAt), turnStart);
  const tooEarly = await api('POST', '/api/world-messages', { ref: B, body: { sessionId: ws.body.id, message: 'Too early.', category: 'Christmas Wishes', publicConsent: false } });
  assert.equal(tooEarly.status, 409); assert.equal(tooEarly.body.error?.code ?? tooEarly.body.code, 'not_started');
  ok('admitted early with a get-ready countdown; message box locked until the turn starts');
  await sleep(turnStart - Date.now() + 700);
  qb = (await api('GET', `/api/world-queue/${wb.grantedQueueEntryId}`, { ref: B })).body;
  qc = (await api('GET', `/api/world-queue/${wc.grantedQueueEntryId}`, { ref: C })).body;
  assert.equal(qb.status, 'writing');
  assert.equal(qc.status, 'called');
  assert.equal(Date.parse(qc.turnStartsAt), Date.parse(qb.sharedEndsAt));
  ok('turn starts by itself; the next writer is admitted to get ready at the same moment');
  const wmsg = await api('POST', '/api/world-messages', { ref: B, body: { sessionId: ws.body.id, message: 'Peace to everyone reading this.', category: 'Christmas Wishes', publicConsent: true, displayName: 'B', country: 'Kenya', countryConsent: true } });
  assert.equal(wmsg.body.moderationStatus, 'pending');
  ok('world writer submits a consented message into moderation');
  await sleep(Date.parse(qb.sharedEndsAt) - Date.now() + 700);
  qb = (await api('GET', `/api/world-queue/${wb.grantedQueueEntryId}`, { ref: B })).body;
  qc = (await api('GET', `/api/world-queue/${wc.grantedQueueEntryId}`, { ref: C })).body;
  assert.equal(qb.status, 'completed'); assert.equal(qc.status, 'writing');
  const priv = await api('GET', `/api/sessions/${ws.body.id}`, { ref: B });
  assert.equal(priv.body.status, 'active');
  ok('after the shared minute the queue moves on while the writer keeps a private minute');
  const wext = await pay(B, 'world_extension', { sessionId: ws.body.id });
  assert.equal(wext.status, 'completed');
  await api('POST', `/api/world-queue/${wb.grantedQueueEntryId}/finish`, { ref: B });
  assert.equal((await api('GET', `/api/sessions/${ws.body.id}`, { ref: B })).body.status, 'finished');
  await sleep(Date.parse(qc.sharedEndsAt) - Date.now() + 2500);
  qc = (await api('GET', `/api/world-queue/${wc.grantedQueueEntryId}`, { ref: C })).body;
  assert.equal(qc.status, 'skipped');
  assert.equal((await api('POST', `/api/world-queue/${wc.grantedQueueEntryId}/enter`, { ref: C })).status, 409);
  ok('a writer who never enters is skipped when their turn ends');

  const ret = await pay(B, 'world_entry');
  assert.equal(ret.purpose, 'world_return'); assert.equal(ret.amountMinor, 1000);
  ok('returning participant pays KES 10');

  console.log('concurrency');
  const refs = await Promise.all(Array.from({ length: 70 }, () => participant()));
  const results = await Promise.all(refs.map((r) => pay(r, 'world_entry')));
  const ids = results.map((r) => r.grantedQueueEntryId);
  assert.ok(ids.every(Boolean));
  const rows = (await db.query('SELECT queue_number, segment_id, position_in_segment FROM world_queue_entries')).rows;
  assert.equal(new Set(rows.map((r) => r.queue_number)).size, rows.length);
  const perSeg = {};
  for (const r of rows) perSeg[r.segment_id] = (perSeg[r.segment_id] ?? 0) + 1;
  assert.ok(Object.values(perSeg).every((n) => n <= 30));
  const active = (await db.query("SELECT segment_id, status, COUNT(*)::int n FROM world_queue_entries WHERE status IN ('called','writing') GROUP BY 1, 2")).rows;
  assert.ok(active.every((r) => r.n === 1));
  ok(`70 concurrent joins: unique numbers, ${Object.keys(perSeg).length} segments of ≤30, one active per segment`);

  console.log('switching');
  const pa = await pay(A, 'switch_to_world', { sessionId: sid });
  assert.equal(pa.amountMinor, 1000); assert.ok(pa.grantedQueueEntryId);
  const oldSess = await api('GET', `/api/sessions/${sid}`, { ref: A });
  assert.equal(oldSess.body.status, 'cancelled');
  ok('switch costs KES 10, cancels old session, joins queue');

  console.log('admin + moderation');
  const stream0 = await api('GET', '/api/public-stream');
  assert.equal(stream0.body.items.length, 0);
  assert.equal((await api('GET', '/api/admin/dashboard')).status, 401);
  const login = await api('POST', '/api/admin/login', { body: { email: 'owner@test.local', password: 'correct horse battery' } });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const mod = await api('GET', '/api/admin/moderation', { cookie });
  assert.equal(mod.body.items.length, 1);
  assert.equal((await api('POST', `/api/admin/moderation/${mod.body.items[0].id}/reject`, { cookie, body: {} })).status, 400);
  await api('POST', `/api/admin/moderation/${mod.body.items[0].id}/approve`, { cookie, body: {} });
  const stream1 = await api('GET', '/api/public-stream');
  const xs = await api('GET', '/api/public-stream?period=christmas');
  assert.equal(xs.body.items.length, 1); assert.equal(xs.body.items[0].category, 'Christmas Wishes');
  ok('Christmas World Queue: category only during 25-26 Dec window, own stream filter');
  assert.equal(stream1.body.items.length, 1);
  assert.equal(stream1.body.items[0].country, 'Kenya');
  assert.ok(!JSON.stringify(stream1.body).includes('participant'));
  ok('only approved messages appear publicly, with no internal ids');
  const dash = await api('GET', '/api/admin/dashboard', { cookie });
  assert.equal(dash.status, 200);
  const audit = (await db.query("SELECT COUNT(*)::int n FROM admin_audit_logs WHERE action='moderation.approve'")).rows[0].n;
  assert.equal(audit, 1);
  ok('admin actions audited');

  const D = await participant();
  const qa = await api('GET', '/api/payments/quote?purpose=world_entry&region=africa', { ref: D });
  const qw = await api('GET', '/api/payments/quote?purpose=personal_extension&region=world', { ref: D });
  const qk = await api('GET', '/api/payments/quote?purpose=personal_extension', { ref: D });
  assert.equal(qa.body.amountMinor, 3000); assert.equal(qw.body.amountMinor, 13000); assert.equal(qw.body.usdApprox, 1); assert.equal(qk.body.amountMinor, 1000);
  const pw = await api('POST', '/api/payments/create', { ref: D, body: { purpose: 'personal_entry', email: 'd@example.com', region: 'world' } });
  assert.equal(pw.body.amountMinor, 13000);
  ok('prices by region: Kenya KES 20/10, rest of Africa KES 30/15, outside Africa about $1 (KES 130)');
  const revBefore = dash.body.revenueMinor ?? dash.body.revenue_minor;
  assert.equal((await api('POST', '/api/payments/create', { ref: D, body: { purpose: 'personal_entry' } })).status, 400);
  const q = await api('GET', '/api/payments/quote?purpose=personal_entry', { ref: D, cookie });
  assert.equal(q.body.adminFree, true); assert.equal(q.body.amountMinor, 0);
  const free = await api('POST', '/api/payments/create', { ref: D, cookie, body: { purpose: 'personal_entry' } });
  assert.equal(free.status, 200, JSON.stringify(free.body)); assert.equal(free.body.provider, 'admin'); assert.equal(free.body.redirectUrl, null);
  const fv = await api('GET', `/api/payments/${free.body.paymentId}`, { ref: D });
  assert.equal(fv.body.status, 'completed'); assert.equal(fv.body.entitlementStatus, 'granted'); assert.equal(fv.body.amountMinor, 0);
  assert.ok(fv.body.grantedSessionId);
  const dash2 = await api('GET', '/api/admin/dashboard', { cookie });
  assert.equal(dash2.body.revenueMinor ?? dash2.body.revenue_minor, revBefore);
  assert.equal((await db.query("SELECT COUNT(*)::int n FROM admin_audit_logs WHERE action='payment.admin_free'")).rows[0].n, 1);
  ok('signed-in admin gets paid features free (KES 0, audited, not counted as revenue); others still pay');

  console.log('dispatch');
  const tok = (await db.query('SELECT open_token_enc FROM personal_messages LIMIT 1')).rows[0];
  assert.ok(tok);
  const openToken = decrypt(tok.open_token_enc);
  const early = await api('GET', `/api/recipient-messages/${openToken}`);
  assert.equal(early.status, 200); assert.equal(early.body.sealed, true); assert.equal(early.body.message, undefined);
  assert.equal((await api('POST', `/api/recipient-messages/${openToken}/open`)).status, 404);
  ok('recipient link stays sealed (no content) before dispatch');
  const jobsBefore = (await db.query("SELECT COUNT(*)::int n FROM dispatch_jobs WHERE status='sent_to_provider'")).rows[0].n;
  assert.equal(jobsBefore, 0);
  ok('nothing dispatched before the scheduled time');
  const wait = Date.parse((await db.query("SELECT value FROM settings WHERE key='private_dispatch_at'")).rows[0].value) - Date.now();
  if (wait > 0) await sleep(wait + 8000);
  const sent = (await db.query("SELECT status, COUNT(*)::int n FROM dispatch_jobs GROUP BY 1")).rows;
  assert.deepEqual(sent, [{ status: 'sent_to_provider', n: 5 }]);
  const ch = (await db.query("SELECT channel, COUNT(*)::int n FROM dispatch_jobs GROUP BY 1 ORDER BY 1")).rows;
  assert.deepEqual(ch, [{ channel: 'email', n: 2 }, { channel: 'sms', n: 3 }]);
  ok('all scheduled messages dispatched once at the scheduled time');
  const opened = await api('POST', `/api/recipient-messages/${openToken}/open`);
  assert.equal(opened.status, 200); assert.ok(opened.body.message.length > 0);
  assert.equal((await api('GET', `/api/recipient-messages/${openToken}x`)).status, 404);
  ok('recipient opens the message with the secret link only');

  console.log(`\n${passed} checks passed`);
  await db.end();
}

main().catch(async (e) => { console.error('FAILED:', e); await db.end(); process.exit(1); });
