import { useServer, useServerNow } from '../lib/server';

/** A countdown to a fixed Nairobi moment. Hidden once it has passed unless `doneText` is given. */
export function Countdown({ target: targetIso, label, doneText, compact }: { target?: string; label?: string; doneText?: string; compact?: boolean } = {}) {
  const { settings, loaded } = useServer();
  const now = useServerNow(250);
  const target = Date.parse(targetIso ?? settings?.newYearAt ?? '2027-01-01T00:00:00+03:00');
  const diff = Math.max(0, target - now);
  if (loaded && diff === 0) {
    if (!doneText) return null;
    return <p className="headline" style={{ marginTop: '2rem' }} role="status">{doneText}</p>;
  }
  const s = Math.floor(diff / 1000);
  const units = [
    { v: Math.floor(s / 86400), l: 'Days' },
    { v: Math.floor((s % 86400) / 3600), l: 'Hours' },
    { v: Math.floor((s % 3600) / 60), l: 'Minutes' },
    { v: s % 60, l: 'Seconds' },
  ];
  const note = label ?? 'Until midnight, 1 January 2027 · Nairobi time (EAT)';
  return (
    <div className={compact ? 'countdown-compact' : undefined}>
      <div className="countdown" role="timer" aria-label={`${units[0].v} days, ${units[1].v} hours, ${units[2].v} minutes. ${note}`}>
        {units.map((u) => (
          <div className="unit" key={u.l} aria-hidden="true">
            <div className="num">{loaded ? String(u.v).padStart(2, '0') : '--'}</div>
            <div className="lbl">{u.l}</div>
          </div>
        ))}
      </div>
      <p className="countdown-note">{note}</p>
    </div>
  );
}
