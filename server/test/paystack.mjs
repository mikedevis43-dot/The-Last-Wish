// Usage: node test/fake-paystack.mjs & then start the server with PAYMENT_PROVIDER=paystack PAYSTACK_SECRET_KEY=sk_test_fake PAYSTACK_BASE_URL=http://localhost:8777 PORT=8099 (participation open), then: node test/paystack.mjs
import assert from 'node:assert/strict';
const B = 'http://localhost:8099', F = 'http://localhost:8777';
const j = async (m, p, { ref, body, base = B, h = {} } = {}) => { const r = await fetch(base + p, { method: m, headers: { 'content-type': 'application/json', ...(ref ? { 'x-participant-ref': ref } : {}), ...h }, body: body ? JSON.stringify(body) : m === 'POST' ? '{}' : undefined }); return { s: r.status, b: await r.json().catch(() => ({})) }; };
const fset = (ref, st, amt) => fetch(`${F}/_set/${ref}/${st}${amt ? '/' + amt : ''}`, { headers: { authorization: 'Bearer sk_test_fake' } });
const ref = (await j('POST', '/api/participants/start')).b.participantRef;
const c = await j('POST', '/api/payments/create', { ref, body: { purpose: 'personal_entry', phone: '0712345678' } });
assert.equal(c.s, 200, JSON.stringify(c.b)); assert.equal(c.b.provider, 'paystack'); assert.ok(c.b.redirectUrl.includes('paystack'));
const pref = c.b.redirectUrl.split('/').pop();
let v = await j('POST', `/api/payments/${c.b.paymentId}/verify`, { ref }); assert.equal(v.b.status, 'pending'); console.log('ok  pending while abandoned');
const forged = await j('POST', '/api/payments/paystack/webhook', { body: { event: 'charge.success', data: { reference: pref, amount: 2000 } } });
assert.equal(forged.s, 200); v = await j('GET', `/api/payments/${c.b.paymentId}`, { ref }); assert.equal(v.b.status, 'pending'); console.log('ok  forged webhook does not unlock');
await fset(pref, 'success');
await j('POST', '/api/payments/paystack/webhook', { body: { event: 'charge.success', data: { reference: pref } } });
v = await j('GET', `/api/payments/${c.b.paymentId}`, { ref }); assert.equal(v.b.status, 'completed'); assert.equal(v.b.entitlementStatus, 'granted'); assert.ok(v.b.grantedSessionId); console.log('ok  real success via webhook grants once');
await j('POST', '/api/payments/paystack/webhook', { body: { data: { reference: pref } } });
v = await j('GET', `/api/payments/${c.b.paymentId}`, { ref }); assert.equal(v.b.entitlementStatus, 'granted'); console.log('ok  duplicate webhook harmless');
// amount tamper
const ref2 = (await j('POST', '/api/participants/start')).b.participantRef;
const c2 = await j('POST', '/api/payments/create', { ref: ref2, body: { purpose: 'world_entry', email: 'a@b.co' } });
const p2 = c2.b.redirectUrl.split('/').pop(); await fset(p2, 'success', 100);
v = await j('POST', `/api/payments/${c2.b.paymentId}/verify`, { ref: ref2 }); assert.equal(v.b.status, 'mismatch'); assert.notEqual(v.b.entitlementStatus, 'granted'); console.log('ok  amount mismatch refused');
// failed
const ref3 = (await j('POST', '/api/participants/start')).b.participantRef;
const c3 = await j('POST', '/api/payments/create', { ref: ref3, body: { purpose: 'world_entry', phone: '0712345678' } });
await fset(c3.b.redirectUrl.split('/').pop(), 'failed');
v = await j('POST', `/api/payments/${c3.b.paymentId}/verify`, { ref: ref3 }); assert.equal(v.b.status, 'failed'); console.log('ok  failed payment unlocks nothing');
console.log('all paystack checks passed');
