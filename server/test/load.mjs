// Load test against a server with PAYMENT_PROVIDER=mock.
// Usage: BASE=http://localhost:8099 USERS=1000 CONC=200 POLL_SECONDS=60 node test/load.mjs
const BASE = process.env.BASE ?? 'http://localhost:8099';
const USERS = +(process.env.USERS ?? 1000), CONC = +(process.env.CONC ?? 200), POLL = +(process.env.POLL_SECONDS ?? 60);
// Defaults match the site: queue status every 5 s (2 s when close), clock sync every 60 s.
const POLL_MS = +(process.env.POLL_MS ?? 5000), TIME_EVERY = +(process.env.TIME_EVERY ?? 12);
const lat = {}; const errs = {};
async function call(name, method, path, { ref, body } = {}) {
  const headers = { 'content-type': 'application/json' }; if (ref) headers['x-participant-ref'] = ref;
  const t = performance.now();
  try {
    const res = await fetch(BASE + path, { method, headers, body: body ? JSON.stringify(body) : method === 'POST' ? '{}' : undefined });
    const j = await res.json().catch(() => ({}));
    (lat[name] ??= []).push(performance.now() - t);
    if (!res.ok) { errs[`${name} ${res.status}`] = (errs[`${name} ${res.status}`] ?? 0) + 1; return null; }
    return j;
  } catch (e) { errs[`${name} ${e.code ?? e.message}`] = (errs[`${name} ${e.code ?? e.message}`] ?? 0) + 1; return null; }
}
async function user() {
  const p = await call('participant', 'POST', '/api/participants/start'); if (!p) return null;
  const ref = p.participantRef;
  const c = await call('pay.create', 'POST', '/api/payments/create', { ref, body: { purpose: 'world_entry', phone: '0712345678' } }); if (!c) return null;
  const tracking = new URL(c.redirectUrl).searchParams.get('tracking');
  await call('pay.complete', 'POST', '/api/dev/mock-pay', { body: { tracking, outcome: 'completed' } });
  const v = await call('pay.status', 'GET', `/api/payments/${c.paymentId}`, { ref });
  return v?.grantedQueueEntryId ? { ref, entry: v.grantedQueueEntryId } : null;
}
async function pool(n, c, fn) { const out = []; let i = 0; await Promise.all(Array.from({ length: c }, async () => { while (i < n) { const k = i++; out[k] = await fn(k); } })); return out; }
const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(s.length * p))]?.toFixed(0); };
const t0 = Date.now();
const users = (await pool(USERS, CONC, user)).filter(Boolean);
console.log(`joined ${users.length}/${USERS} in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
const end = Date.now() + POLL * 1000;
await Promise.all(users.map(async (u, i) => {
  await new Promise((r) => setTimeout(r, Math.random() * POLL_MS));
  for (let k = 0; Date.now() < end; k++) {
    const st = await call('queue.status', 'GET', `/api/world-queue/${u.entry}`, { ref: u.ref });
    if (k % TIME_EVERY === 0) await call('time', 'GET', '/api/time');
    // Same schedule as the site: 2 s near the front, 15 s when more than 8 are ahead, else POLL_MS.
    const near = st && (st.status !== 'waiting' || st.peopleAhead <= 2);
    await new Promise((r) => setTimeout(r, near ? 2000 : st?.peopleAhead > 8 ? 15000 : POLL_MS));
  }
}));
for (const [k, a] of Object.entries(lat)) console.log(`${k.padEnd(14)} n=${String(a.length).padStart(6)}  p50=${pct(a, .5)}ms  p95=${pct(a, .95)}ms  p99=${pct(a, .99)}ms`);
console.log('errors', errs);
