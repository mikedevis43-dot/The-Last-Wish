import pg from 'pg';
import { config } from './config.js';

// bigint -> number (queue numbers stay far below 2^53)
pg.types.setTypeParser(20, (v) => Number(v));

export const pool = new pg.Pool({
  connectionString: config.databaseUrl,
  ssl: config.databaseSsl ? { rejectUnauthorized: false } : undefined,
  max: Number(process.env.DB_POOL_MAX ?? 10),
});

export type Db = pg.Pool | pg.PoolClient;

export async function tx<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

export async function one<T = any>(db: Db, sql: string, params: unknown[] = []): Promise<T | null> {
  const r = await db.query(sql, params);
  return (r.rows[0] as T) ?? null;
}

export async function many<T = any>(db: Db, sql: string, params: unknown[] = []): Promise<T[]> {
  const r = await db.query(sql, params);
  return r.rows as T[];
}

export async function logSystem(level: 'info' | 'warn' | 'error', source: string, message: string, detail?: unknown) {
  try {
    await pool.query('INSERT INTO system_events(level, source, message, detail) VALUES ($1,$2,$3,$4)', [
      level, source, message, detail === undefined ? null : JSON.stringify(detail),
    ]);
  } catch {
    // logging must never break a request
  }
  const line = `[${level}] ${source}: ${message}`;
  if (level === 'error') console.error(line, detail ?? ''); else console.log(line);
}
