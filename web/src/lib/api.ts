const REF_KEY = 'lw.participantRef';

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}

let refPromise: Promise<string> | null = null;

/** Anonymous participant reference: created by the backend, kept in this browser. */
export function getParticipantRef(): Promise<string> {
  const existing = localStorage.getItem(REF_KEY);
  if (existing) return Promise.resolve(existing);
  if (!refPromise) {
    refPromise = fetch('/api/participants/start', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
      .then(async (r) => {
        if (!r.ok) throw new ApiError(r.status, 'participant', 'We could not start your session. Please refresh.');
        const j = await r.json();
        localStorage.setItem(REF_KEY, j.participantRef);
        return j.participantRef as string;
      })
      .finally(() => { refPromise = null; });
  }
  return refPromise;
}

export async function api<T = any>(method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown, opts: { participant?: boolean; retry?: boolean } = {}): Promise<T> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (opts.participant !== false) headers['x-participant-ref'] = await getParticipantRef();
  let res: Response;
  try {
    res = await fetch(path, { method, headers, body: body !== undefined ? JSON.stringify(body) : method === 'GET' ? undefined : '{}', credentials: 'same-origin' });
  } catch {
    throw new ApiError(0, 'network', 'Network problem. Check your connection and try again.');
  }
  const json = await res.json().catch(() => ({}));
  if (res.status === 401 && opts.participant !== false && opts.retry !== false && json.code === 'unauthorized' && !path.startsWith('/api/admin')) {
    // Stored reference no longer valid (e.g. database reset): start a fresh one once.
    localStorage.removeItem(REF_KEY);
    return api<T>(method, path, body, { ...opts, retry: false });
  }
  if (!res.ok) throw new ApiError(res.status, json.code ?? 'error', json.error ?? 'Something went wrong. Please try again.');
  return json as T;
}

export const kes = (minor: number) => `KES ${(minor / 100).toLocaleString('en-KE', { maximumFractionDigits: 2 })}`;

export function newRequestId() {
  return (crypto.randomUUID?.() ?? `${Date.now()}-${Math.random()}`).slice(0, 64);
}

export function countWords(text: string) {
  const t = text.trim();
  return t ? t.split(/\s+/u).length : 0;
}

/** Name of the payment company shown to visitors. Set VITE_PAYMENT_PROVIDER at build time. */
export const PAYMENT_PROVIDER_NAME = (import.meta.env.VITE_PAYMENT_PROVIDER as string | undefined) === 'paystack' ? 'Paystack' : 'Pesapal';
