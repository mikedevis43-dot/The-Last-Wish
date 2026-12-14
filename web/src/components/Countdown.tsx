import { useServer, useServerNow } from '../lib/server';

export function Countdown() {
  const { settings, loaded } = useServer();
  const now = useServerNow(250);
  const target = Date.parse(settings?.newYearAt ?? '2027-01-01T00:00:00+03:00');
  const diff = Math.max(0, target - now);
  if (loaded && diff === 0) {
    return <p className="headline" style={{ marginTop: '2rem' }} role="status">A new year has begun. The next chapter is yours to write.</p>;
  }
  const s = Math.floor(diff / 1000);
  const units = [
    { v: Math.floor(s / 86400), l: 'Days' },
    { v: Math.floor((s % 86400) / 3600), l: 'Hours' },
    { v: Math.floor((s % 3600) / 60), l: 'Minutes' },
    { v: s % 60, l: 'Seconds' },
  ];
  return (
    <div>
      <div className="countdown" role="timer" aria-label={`${units[0].v} days, ${units[1].v} hours, ${units[2].v} minutes until 2027 in Nairobi`}>
        {units.map((u) => (
          <div className="unit" key={u.l} aria-hidden="true">
            <div className="num">{loaded ? String(u.v).padStart(2, '0') : '--'}</div>
            <div className="lbl">{u.l}</div>
          </div>
        ))}
      </div>
      <p className="countdown-note">Until midnight, 1 January 2027 · Nairobi time (EAT)</p>
    </div>
  );
}
