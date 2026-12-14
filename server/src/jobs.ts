import { pool, logSystem } from './db.js';
import { tickAllSegments } from './queue.js';
import { reconcilePending } from './payments/service.js';
import { runDispatchBatch } from './dispatch/worker.js';

/**
 * Background loops. A Postgres advisory lock makes sure only one worker runs them,
 * even if the web service and a dedicated worker both start them.
 */
export async function startJobs() {
  const client = await pool.connect();
  const lock = await client.query("SELECT pg_try_advisory_lock(hashtext('last_wish_worker')) AS ok");
  if (!lock.rows[0].ok) {
    client.release();
    console.log('[jobs] another worker holds the lock; retrying in 30s');
    setTimeout(() => startJobs().catch(() => {}), 30_000);
    return;
  }
  console.log('[jobs] worker lock acquired');
  // Keep the client (and its session-level lock) for the life of the process.
  client.on('error', (e) => { logSystem('error', 'jobs', 'worker lock connection lost', { error: e.message }); process.exit(1); });

  loop('queue', 2000, tickAllSegments);
  loop('payments', 30_000, reconcilePending);
  loop('dispatch', 5000, async () => {
    // Drain in batches while there is work, then rest.
    for (let i = 0; i < 20; i++) if ((await runDispatchBatch()) === 0) break;
  });
  // Free hosting tiers sleep after ~15 min without inbound traffic, which would stop these loops
  // (and midnight dispatch). KEEPALIVE_URL makes the service call its own public URL every 10 min.
  const keepalive = process.env.KEEPALIVE_URL === 'auto'
    ? (process.env.RENDER_EXTERNAL_URL ? `${process.env.RENDER_EXTERNAL_URL}/api/health` : undefined)
    : process.env.KEEPALIVE_URL;
  if (keepalive) {
    loop('keepalive', 10 * 60_000, async () => {
      const res = await fetch(keepalive, { signal: AbortSignal.timeout(20_000) });
      if (!res.ok) throw new Error(`keepalive ${res.status}`);
    });
  }
}

function loop(name: string, everyMs: number, fn: () => Promise<unknown>) {
  const run = async () => {
    try { await fn(); } catch (e: any) { await logSystem('error', `jobs.${name}`, e.message); }
    setTimeout(run, everyMs);
  };
  setTimeout(run, 500);
}
