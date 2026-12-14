import type { FastifyRequest } from 'fastify';
import { pool, one, Db } from './db.js';
import { hashToken, randomToken } from './crypto.js';
import { unauthorized } from './errors.js';

export interface Participant { id: string; status: string; created_at: Date }

/** Anonymous participant. The browser keeps the secret reference; we keep only its hash. */
export async function startParticipant(): Promise<{ participant: Participant; reference: string }> {
  const reference = randomToken(24);
  const participant = await one<Participant>(
    pool,
    'INSERT INTO participants(reference_hash) VALUES ($1) RETURNING id, status, created_at',
    [hashToken(reference)],
  );
  return { participant: participant!, reference };
}

export async function findParticipant(db: Db, reference: string | undefined | null): Promise<Participant | null> {
  if (!reference || reference.length < 16 || reference.length > 100) return null;
  return one<Participant>(db, "SELECT id, status, created_at FROM participants WHERE reference_hash=$1 AND status='active'", [hashToken(reference)]);
}

export function participantRef(req: FastifyRequest): string | undefined {
  const h = req.headers['x-participant-ref'];
  return Array.isArray(h) ? h[0] : h;
}

export async function requireParticipant(req: FastifyRequest, db: Db = pool): Promise<Participant> {
  const p = await findParticipant(db, participantRef(req));
  if (!p) throw unauthorized('Your participant reference is missing or invalid. Please refresh the page.');
  return p;
}
