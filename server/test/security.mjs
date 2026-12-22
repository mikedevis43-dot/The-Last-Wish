// Attacks a running server (mock payments) and checks that every attempt fails.
// Start it with RENDER=true RATE_LIMIT_SCALE=100 PAYMENT_PROVIDER=mock and the owner@test.local admin, on a fresh database.
// Usage: BASE=http://localhost:8099 DATABASE_URL=... node test/security.mjs
import assert from 'node:assert/strict';
import pg from 'pg';
import { decrypt } from '../dist/crypto.js';
import { totpCode } from '../dist/totp.js';

const BASE = process.env.BASE ?? 'http://localhost:8099';
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const EMAIL = 'owner@test.local', PASSWORD = 'correct horse battery';
let passed = 0;
const ok = (name) => { passed++; console.log(`  ok  ${name}`); };

/** ip = the visitor's real address as Cloudflare reports it; fakeIp = what the visitor claims. */
async function api(method, path, { body, cookie, ip = '10.0.0.1', fakeIp, ref } = {}) {
  const headers = { 'content-type': 'application/json', 'cf-connecting-ip': ip };
  if (fakeIp) headers['x-forwarded-for'] = fakeIp;
  if (cookie) headers.cookie = cookie;
  if (ref) headers['x-participant-ref'] = ref;
  const res = await fetch(BASE + path, { method, headers, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) });
  const cookies = res.headers.getSetCookie().map((c) => c.split(';')[0]);
  return { status: res.status, body: await res.json().catch(() => ({})), headers: res.headers, cookies };
}
const login = (o = {}) => api('POST', '/api/admin/login', { ...o, body: { email: EMAIL, password: PASSWORD, ...o.body } });
const wrong = (o = {}) => login({ ...o, body: { password: 'wrong password!', ...o.body } });
const step = () => Math.floor(Date.now() / 30000);

console.log('admin doors');
const adminRoutes = [['GET', 'dashboard'], ['GET', 'queue'], ['GET', 'sessions'], ['GET', 'payments'], ['GET', 'dispatch'], ['GET', 'moderation'], ['GET', 'settings'],
  ['PUT', 'settings'], ['GET', 'audit'], ['GET', 'health'], ['GET', 'reports'], ['GET', 'security'], ['POST', 'security/password'], ['POST', 'security/sign-out-others'],
  ['POST', 'security/two-step/start'], ['POST', 'security/two-step/enable'], ['POST', 'security/two-step/disable'], ['POST', 'clear-test-data'], ['POST', 'delivery-test'],
  ['POST', 'dispatch/pause'], ['POST', 'dispatch/resume']];
for (const [m, p] of adminRoutes) for (const cookie of [undefined, 'lw_admin=forged-token']) {
  assert.equal((await api(m, `/api/admin/${p}`, { cookie })).status, 401, `${m} ${p}`);
}
ok(`${adminRoutes.length} admin pages and actions refuse visitors and forged cookies`);
assert.equal((await api('POST', '/api/admin/setup', { ip: '10.0.0.2', body: { token: 'guess', name: 'x', email: 'x@x.co', password: 'long enough password' } })).status, 401);
ok('nobody can create a second owner');

console.log('password guessing');
for (let i = 0; i < 5; i++) assert.equal((await wrong({ ip: '10.0.1.1', fakeIp: `1.2.3.${i}` })).status, 401);
assert.equal((await login({ ip: '10.0.1.1', fakeIp: '9.9.9.9' })).status, 429);
ok('5 wrong passwords lock that address, and a faked address does not get around it');
const first = await login({ ip: '10.0.2.1' });
assert.equal(first.status, 200, JSON.stringify(first.body));
const device = first.cookies.find((c) => c.includes('device'));
let session = first.cookies.find((c) => c.includes('admin'));
let refused = 0;
for (let i = 0; i < 25; i++) if ((await wrong({ ip: `10.1.0.${i}` })).status === 429) refused++;
assert.ok(refused >= 5, `refused ${refused}`);
assert.equal((await login({ ip: '10.0.2.2' })).status, 429);
ok('guessing from many addresses locks the account for unknown browsers');
assert.equal((await login({ ip: '10.0.2.3', cookie: device })).status, 200);
ok('the owner still gets in from a browser used before');
const unknown = await api('POST', '/api/admin/login', { ip: '10.0.3.1', body: { email: 'nobody@test.local', password: 'x' } });
await db.query('DELETE FROM admin_login_failures');
const known = await wrong({ ip: '10.0.3.2' });
assert.deepEqual([unknown.status, unknown.body], [known.status, known.body]);
ok('the answer does not reveal which emails are admins');

console.log('two-step sign-in');
const sec = (path, body, ip, cookie = session) => api('POST', `/api/admin/security/${path}`, { body, ip, cookie });
assert.equal((await sec('two-step/start', { password: 'nope' }, '10.0.4.1')).status, 401);
const setup = await sec('two-step/start', { password: PASSWORD }, '10.0.4.2');
assert.equal(setup.status, 200);
const other = (await login({ ip: '10.0.4.3' })).cookies.find((c) => c.includes('admin'));
const on = await sec('two-step/enable', { code: totpCode(setup.body.secret, step() - 1) }, '10.0.4.4');
assert.equal(on.status, 200, JSON.stringify(on.body)); assert.equal(on.body.recoveryCodes.length, 8);
assert.equal((await api('GET', '/api/admin/me', { cookie: other })).status, 401);
ok('turning it on needs the password and signs out every other device');
assert.equal((await login({ ip: '10.0.5.1' })).body.code, 'code_required');
assert.equal((await login({ ip: '10.0.5.2', body: { code: '000000' } })).body.code, 'code_invalid');
const code = totpCode(setup.body.secret, step());
const race = await Promise.all([1, 2, 3].map((n) => login({ ip: `10.0.6.${n}`, body: { code } })));
assert.equal(race.filter((r) => r.status === 200).length, 1);
ok('the password alone is not enough, and one code works only once even when raced');
const rc = on.body.recoveryCodes[0];
assert.equal((await login({ ip: '10.0.7.1', body: { code: rc } })).status, 200);
assert.equal((await login({ ip: '10.0.7.2', body: { code: rc } })).status, 401);
ok('a recovery code works once');
const raw = (await db.query('SELECT totp_secret_enc, recovery_code_hashes FROM admin_users')).rows[0];
assert.ok(raw.totp_secret_enc.startsWith('v1.') && !JSON.stringify(raw).includes(setup.body.secret) && !JSON.stringify(raw).includes(rc));
ok('two-step secrets are not readable in the database');

console.log('password change');
const next = 'a brand new passphrase';
assert.equal((await sec('password', { password: PASSWORD, newPassword: next }, '10.0.8.1')).body.code, 'code_required');
const changed = await sec('password', { password: PASSWORD, code: on.body.recoveryCodes[1], newPassword: next }, '10.0.8.2');
assert.equal(changed.status, 200);
assert.equal((await api('GET', '/api/admin/me', { cookie: session })).status, 401);
session = changed.cookies.find((c) => c.includes('admin'));
assert.equal((await api('GET', '/api/admin/me', { cookie: session })).status, 200);
ok('changing the password ends every earlier session');
assert.equal((await sec('two-step/disable', { password: next, code: on.body.recoveryCodes[2] }, '10.0.8.3')).status, 200);
assert.equal((await sec('password', { password: next, newPassword: PASSWORD }, '10.0.8.4')).status, 200);

console.log('private wishes');
const start = async () => (await api('POST', '/api/participants/start')).body.participantRef;
const A = await start(), B = await start();
const pay = async (ref, purpose) => {
  const r = await api('POST', '/api/payments/create', { ref, body: { purpose, phone: '0712345678' } });
  await api('POST', '/api/dev/mock-pay', { body: { tracking: new URL(r.body.redirectUrl).searchParams.get('tracking'), outcome: 'completed' } });
  return (await api('GET', `/api/payments/${r.body.paymentId}`, { ref })).body;
};
const p = await pay(A, 'personal_entry');
await api('POST', `/api/sessions/${p.grantedSessionId}/start`, { ref: A });
const SECRET = 'a very private wish';
const wish = { sessionId: p.grantedSessionId, recipientName: 'Mum', recipientPhone: '0711111111', message: SECRET };
const saved = await api('POST', '/api/personal-messages/save', { ref: A, body: wish });
assert.equal(saved.status, 200);
assert.equal((await api('POST', '/api/personal-messages/save', { ref: B, body: wish })).status, 403);
assert.equal((await api('GET', `/api/sessions/${p.grantedSessionId}`, { ref: B })).status, 403);
assert.equal((await api('GET', `/api/payments/${p.id}`, { ref: B })).status, 403);
assert.equal((await api('GET', `/api/personal-messages/${saved.body.messageId}/status`, { ref: B })).status, 404);
assert.equal((await api('GET', '/api/personal-messages', { ref: B })).body.items.length, 0);
ok('another visitor cannot see or use someone else’s room, payment or wishes');
session = (await login({ ip: '10.0.9.1' })).cookies.find((c) => c.includes('admin'));
for (const path of ['dashboard', 'dispatch', 'moderation', 'reports', 'health', 'audit', 'sessions', 'payments']) {
  assert.ok(!JSON.stringify((await api('GET', `/api/admin/${path}`, { cookie: session })).body).includes(SECRET), path);
}
ok('even an admin page never shows a private wish');
const token = decrypt((await db.query('SELECT open_token_enc FROM personal_messages')).rows[0].open_token_enc);
assert.ok(!JSON.stringify((await api('GET', `/api/recipient-messages/${token}`)).body).includes(SECRET));
ok('a sealed wish stays sealed before midnight, even with its link');

console.log('hostile input');
const inject = "' OR 1=1 --";
assert.equal((await api('GET', `/api/public-stream?period=${encodeURIComponent(inject)}&limit=abc`)).status, 400);
assert.equal((await api('GET', `/api/world-queue/${'-'.repeat(36)}`, { ref: A })).status, 400);
assert.equal((await api('GET', `/api/participants/me`, { ref: inject.repeat(3) })).status, 401);
const errorsBefore = (await db.query("SELECT COUNT(*)::int n FROM system_events WHERE level='error'")).rows[0].n;
assert.equal((await fetch(`${BASE}/api/participants/start`, { method: 'POST', headers: { 'content-type': 'text/evil' }, body: 'x' })).status, 415);
assert.equal((await api('POST', '/api/participants/start', { body: { x: 'x'.repeat(100_000) } })).status, 413);
assert.equal((await db.query("SELECT COUNT(*)::int n FROM system_events WHERE level='error'")).rows[0].n, errorsBefore);
for (const f of ['/../server/dist/config.js', '/..%2f..%2frender.yaml', '/.env', '/.git/config']) {
  const t = await (await fetch(BASE + f)).text();
  assert.ok(!/databaseUrl|ipAllowList|\[core\]/.test(t), f);
}
ok('database injection, broken requests and file snooping get nowhere');
const page = await fetch(`${BASE}/`);
assert.match(page.headers.get('content-security-policy') ?? '', /script-src 'self'/);
ok('pages tell browsers to run only our own code');

console.log(`\n${passed} security checks passed`);
await db.end();
