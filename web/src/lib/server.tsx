import { createContext, useContext, useEffect, useState, ReactNode } from 'react';
import { api } from './api';

export interface PublicSettings {
  timezone: string;
  participationOpensAt: string;
  lastWishesOpensAt: string;
  lastWishesClosesAt: string;
  firstWishesOpensAt: string;
  firstWishesClosesAt: string;
  newYearAt: string;
  privateDispatchAt: string;
  christmasDispatchAt?: string;
  christmasQueueOpensAt?: string;
  christmasClosesAt?: string;
  christmasEnabled?: boolean;
  gracePeriodSeconds: number;
  segmentCapacity: number;
  worldSessionSeconds: number;
  worldPrepSeconds?: number;
  worldContinuationSeconds?: number;
  worldExtensionSeconds: number;
  personalSessionSeconds: number;
  personalExtensionSeconds: number;
  wordLimit: number;
  regionPrices?: { africa: { entry: number; small: number }; world: { entry: number; small: number } };
  usdKesRate?: number;
  prices: { worldEntry: number; worldReturn: number; personalEntry: number; worldExtension: number; personalExtension: number; switch: number };
  currency: string;
  advertisingEnabled: boolean;
}

interface ServerState {
  offsetMs: number; // serverNow - Date.now()
  period: 'before' | 'last_wishes' | 'first_wishes' | 'closed';
  settings: PublicSettings | null;
  categories: string[];
  loaded: boolean;
}

const Ctx = createContext<ServerState>({ offsetMs: 0, period: 'before', settings: null, categories: [], loaded: false });

/** Server time is authoritative: we measure the offset once (with round-trip correction) and refresh it periodically. */
export function ServerProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<ServerState>({ offsetMs: 0, period: 'before', settings: null, categories: [], loaded: false });
  useEffect(() => {
    let stop = false;
    const sync = async () => {
      try {
        const t0 = Date.now();
        const r = await api<any>('GET', '/api/time', undefined, { participant: false });
        const t1 = Date.now();
        if (!stop) setState({ offsetMs: r.serverNow - (t0 + t1) / 2, period: r.period, settings: r.settings, categories: r.categories, loaded: true });
      } catch {
        if (!stop) setState((s) => ({ ...s, loaded: true }));
      }
    };
    sync();
    const id = setInterval(sync, 60_000);
    return () => { stop = true; clearInterval(id); };
  }, []);
  return <Ctx.Provider value={state}>{children}</Ctx.Provider>;
}

export const useServer = () => useContext(Ctx);

/** Current server time, ticking. */
export function useServerNow(intervalMs = 250) {
  const { offsetMs } = useServer();
  const [now, setNow] = useState(() => Date.now() + offsetMs);
  useEffect(() => {
    setNow(Date.now() + offsetMs);
    const id = setInterval(() => setNow(Date.now() + offsetMs), intervalMs);
    return () => clearInterval(id);
  }, [offsetMs, intervalMs]);
  return now;
}

export function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(() => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const on = () => setReduced(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return reduced;
}

export function formatNairobi(iso: string | Date, opts: Intl.DateTimeFormatOptions = { dateStyle: 'medium', timeStyle: 'short' }) {
  return new Intl.DateTimeFormat('en-KE', { timeZone: 'Africa/Nairobi', ...opts }).format(new Date(iso));
}

export function formatClock(totalSeconds: number) {
  const s = Math.max(0, Math.floor(totalSeconds));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}
