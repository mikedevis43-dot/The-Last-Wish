import { useServerNow, formatClock } from '../lib/server';

export function useRemaining(expiresAt: string | null | undefined) {
  const now = useServerNow(250);
  if (!expiresAt) return 0;
  return Math.max(0, (Date.parse(expiresAt) - now) / 1000);
}

export function SessionTimer({ expiresAt, totalSeconds, label = 'Time left' }: { expiresAt: string | null; totalSeconds: number; label?: string }) {
  const remaining = useRemaining(expiresAt);
  const low = remaining <= 15;
  const pct = totalSeconds > 0 ? Math.min(100, (remaining / totalSeconds) * 100) : 0;
  return (
    <div>
      <div className={`timer ${low ? 'low' : ''}`} role="timer" aria-live={low ? 'assertive' : 'off'}>
        <span className="small muted">{label}</span>
        <strong>{formatClock(remaining)}</strong>
      </div>
      <div className="timerbar" aria-hidden="true"><div style={{ width: `${pct}%` }} /></div>
    </div>
  );
}
