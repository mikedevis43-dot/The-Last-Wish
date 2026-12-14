export interface Wish { id: string; message: string; category: string; period: string; displayName: string; country: string | null; approvedAt: string }

function relative(iso: string) {
  const d = (Date.now() - Date.parse(iso)) / 1000;
  if (d < 60) return 'just now';
  if (d < 3600) return `${Math.floor(d / 60)} min ago`;
  if (d < 86400) return `${Math.floor(d / 3600)} h ago`;
  return new Intl.DateTimeFormat('en-KE', { timeZone: 'Africa/Nairobi', dateStyle: 'medium' }).format(new Date(iso));
}

export function WishCard({ w }: { w: Wish }) {
  return (
    <article className="wish">
      <span className="eyebrow">{w.category}</span>
      <p>{w.message}</p>
      <div className="meta">
        <span>{w.displayName}{w.country ? ` · ${w.country}` : ''}</span>
        <span>{w.period === 'first_wishes' ? 'First Wishes' : 'Last Wishes'} · {relative(w.approvedAt)}</span>
      </div>
    </article>
  );
}
