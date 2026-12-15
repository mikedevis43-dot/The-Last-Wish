import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import '../components/envelope.css';
import { RecipientReveal } from '../components/RecipientReveal';
import { api, ApiError } from '../lib/api';
import { formatNairobi, usePrefersReducedMotion, useServer } from '../lib/server';
import { WishCard, Wish } from '../components/WishCard';
import { useChristmas } from '../lib/christmas';

/** The payment provider returns the payer here (often inside our checkout iframe). We only report back; the backend decides. */
export function PaymentReturn() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const paymentId = params.get('payment') ?? sessionStorage.getItem('lw.pendingPayment') ?? '';
  const inFrame = window.self !== window.top;
  // Opened as a separate checkout tab by our own page: hand back to it and close.
  const opener = (() => { try { return window.opener && window.opener.location.origin === window.location.origin ? window.opener as Window : null; } catch { return null; } })();
  const [msg, setMsg] = useState('Confirming your payment…');

  useEffect(() => {
    if (inFrame) { window.parent.postMessage({ type: 'lw-payment-return', paymentId }, window.location.origin); setMsg('Payment page finished. Returning…'); return; }
    if (opener) {
      opener.postMessage({ type: 'lw-payment-return', paymentId }, window.location.origin);
      setMsg('Payment page finished. You can close this tab and go back to The Last Wish.');
      setTimeout(() => window.close(), 800);
      return;
    }
    if (!paymentId) { setMsg('We could not find a payment to check.'); return; }
    let stop = false; let tries = 0;
    const tick = async () => {
      if (stop) return;
      tries++;
      try {
        const p = await api<any>('POST', `/api/payments/${paymentId}/verify`);
        if (p.status === 'completed' && p.entitlementStatus === 'granted') {
          sessionStorage.removeItem('lw.pendingPayment');
          if (p.grantedQueueEntryId) return navigate(`/queue/${p.grantedQueueEntryId}`, { replace: true });
          if (p.grantedSessionId) return navigate(`/room/${p.grantedSessionId}`, { replace: true });
          return navigate('/begin', { replace: true });
        }
        if (['failed', 'cancelled', 'invalid', 'mismatch', 'reversed'].includes(p.status)) { setMsg('The payment was not completed. Nothing was unlocked.'); return; }
      } catch (e) { if (e instanceof ApiError && e.status === 404) { setMsg('Payment not found.'); return; } }
      if (tries > 40) { setMsg('Still waiting for payment confirmation. If you were charged, your access will appear on the Enter page once it is confirmed.'); return; }
      setTimeout(tick, 3000);
    };
    tick();
    return () => { stop = true; };
  }, [paymentId, inFrame, navigate]);

  return <section className="section"><div className="narrow center stack"><p role="status">{msg}</p>{!inFrame && <Link to="/begin">Back to the experience</Link>}</div></section>;
}

export function Wishes({ archive = false }: { archive?: boolean }) {
  const [params, setParams] = useSearchParams();
  const xmas = useChristmas();
  const period = params.get('period') ?? '';
  const [items, setItems] = useState<Wish[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let stop = false;
    const url = `/api/${archive ? 'public-archive' : 'public-stream'}?${period ? `period=${period}&` : ''}limit=30`;
    const load = () => api<any>('GET', url, undefined, { participant: false }).then((r) => {
      if (stop) return;
      setItems((prev) => {
        if (!prev.length || archive) return r.items;
        const seen = new Set(prev.map((w) => w.id));
        return [...r.items.filter((w: Wish) => !seen.has(w.id)), ...prev];
      });
      setNext((n) => n ?? r.nextBefore);
      setLoading(false);
    }).catch(() => setLoading(false));
    setItems([]); setNext(null); setLoading(true);
    load();
    const id = archive ? 0 : window.setInterval(load, 20_000);
    return () => { stop = true; clearInterval(id); };
  }, [period, archive]);

  const more = async () => {
    if (!next) return;
    const r = await api<any>('GET', `/api/public-archive?${period ? `period=${period}&` : ''}before=${encodeURIComponent(next)}`, undefined, { participant: false });
    setItems((prev) => { const seen = new Set(prev.map((w) => w.id)); return [...prev, ...r.items.filter((w: Wish) => !seen.has(w.id))]; });
    setNext(r.nextBefore);
  };

  return (
    <section className="section">
      <div className="container">
        <p className="eyebrow">{archive ? 'Archive' : 'Live stream'}</p>
        <h1 style={{ fontSize: 'clamp(2.2rem, 6vw, 3.6rem)' }}>{period === 'christmas' ? 'Christmas Wishes' : period === 'first_wishes' ? 'First Wishes' : period === 'last_wishes' ? 'Last Wishes' : 'Wishes from around the world'}</h1>
        <div className="tabs" role="group" aria-label="Filter by event">
          <button className="btn quiet sm" aria-pressed={!period} onClick={() => setParams({})}>All</button>
          {xmas.queueOpen && <button className="btn quiet sm" aria-pressed={period === 'christmas'} onClick={() => setParams({ period: 'christmas' })}>Christmas</button>}
          <button className="btn quiet sm" aria-pressed={period === 'last_wishes'} onClick={() => setParams({ period: 'last_wishes' })}>Last Wishes</button>
          <button className="btn quiet sm" aria-pressed={period === 'first_wishes'} onClick={() => setParams({ period: 'first_wishes' })}>First Wishes</button>
        </div>
        {loading ? <p className="muted">Loading…</p> : items.length === 0
          ? <p className="muted">No wishes yet. Public messages appear here after they are reviewed.</p>
          : <div className="stream" aria-live="polite">{items.map((w) => <WishCard key={w.id} w={w} />)}</div>}
        {next && <p className="center"><button className="btn ghost" onClick={more}>Load more</button></p>}
      </div>
    </section>
  );
}

export function MyMessages() {
  const [items, setItems] = useState<any[] | null>(null);
  useEffect(() => { api<any>('GET', '/api/personal-messages').then((r) => setItems(r.items)).catch(() => setItems([])); }, []);
  const label: Record<string, string> = {
    scheduled: 'Scheduled', pending_dispatch: 'Pending dispatch', processing: 'Processing', sent_to_provider: 'Sent to provider',
    delivered: 'Delivered', failed: 'Failed', requires_attention: 'Requires attention',
  };
  return (
    <section className="section">
      <div className="narrow">
        <p className="eyebrow">Personal Messages</p>
        <h1 style={{ fontSize: 'clamp(2.2rem, 6vw, 3.2rem)' }}>My sealed envelopes</h1>
        <p className="muted small">These are the messages saved from this browser. We do not use accounts, so they only show on the device you wrote them on.</p>
        {items === null ? <p className="muted">Loading…</p> : items.length === 0 ? <p className="muted">No messages yet. <Link to="/begin?choose=personal">Write one</Link>.</p> : (
          <div className="card">
            <ul className="facts">
              {items.map((m) => (
                <li key={m.id}>
                  <span>To {m.recipientName} <span className="muted small">({m.contactType})</span></span>
                  <span>{m.whatsappUrl && m.dispatchStatus === 'scheduled' ? 'Opens at midnight' : m.contactType === 'whatsapp' && m.dispatchStatus === 'sent_to_provider' ? 'Unlocked' : (label[m.dispatchStatus] ?? m.dispatchStatus)}{m.opened ? ' · Opened' : ''}<br /><span className="small muted">{formatNairobi(m.sentAt ?? m.scheduledDispatchAt)}</span>
                    {m.whatsappUrl && <><br /><a href={m.whatsappUrl} target="_blank" rel="noopener noreferrer">Send teaser on WhatsApp</a></>}</span>
                </li>
              ))}
            </ul>
            <p className="small muted">“Sent to provider” means our email provider accepted it. Final delivery depends on email networks. The WhatsApp teaser is sent by you and shows a sealed envelope until midnight.</p>
          </div>
        )}
      </div>
    </section>
  );
}

/** Recipient experience: a golden envelope opened with the secret link. */
export function OpenMessage() {
  const { token = '' } = useParams();
  const reduced = usePrefersReducedMotion();
  const [data, setData] = useState<{ recipientName: string; message: string; senderName: string | null; writtenAt: string } | null>(null);
  const [sealed, setSealed] = useState<{ recipientName: string; opensAt: string; occasion?: string } | null>(null);
  const { offsetMs } = useServer();
  const [left, setLeft] = useState(0);
  const [error, setError] = useState('');
  const [phase, setPhase] = useState<'closed' | 'opening' | 'open'>('closed');

  const load = () => api<any>('GET', `/api/recipient-messages/${encodeURIComponent(token)}`, undefined, { participant: false })
    .then((r) => { if (r.sealed) { setSealed(r); setData(null); } else { setSealed(null); setData(r); } })
    .catch((e) => setError(e instanceof ApiError ? e.message : 'This message could not be opened.'));

  useEffect(() => {
    const meta = document.createElement('meta'); meta.name = 'robots'; meta.content = 'noindex,nofollow'; document.head.appendChild(meta);
    if (token === 'preview') {
      setData({ recipientName: 'Amani', message: 'Happy New Year. Thank you for every phone call, every laugh and every time you believed in me before I did. This year, I wish you peace, good health and a reason to smile every single day.', senderName: 'Someone who loves you', writtenAt: new Date().toISOString() });
    } else load();
    return () => { meta.remove(); };
  }, [token]);

  // Countdown while sealed. The server decides when it opens; at zero we simply ask it again.
  useEffect(() => {
    if (!sealed) return;
    const target = Date.parse(sealed.opensAt);
    let retried = false;
    const tick = () => {
      const ms = target - (Date.now() + offsetMs);
      setLeft(Math.max(0, ms));
      if (ms <= 0 && !retried) { retried = true; setTimeout(load, 3000); }
    };
    tick();
    const t = setInterval(tick, 1000);
    const again = setInterval(() => { if (Date.now() + offsetMs >= target) load(); }, 15000);
    return () => { clearInterval(t); clearInterval(again); };
  }, [sealed?.opensAt, offsetMs]);

  const parts = (() => {
    const s = Math.floor(left / 1000);
    return [Math.floor(s / 86400), Math.floor((s % 86400) / 3600), Math.floor((s % 3600) / 60), s % 60];
  })();

  return (
    <section className="section">
      <div className="narrow center stack">
        <p className="eyebrow">The Last Wish</p>
        {error && <p className="alert" role="alert">{error}</p>}
        {sealed && (
          <>
            <h1 style={{ fontSize: 'clamp(2rem, 6vw, 3rem)' }}>{sealed.recipientName}, someone wrote to you.</h1>
            <div className="env-wrap closed">
              <div className="envelope" role="img" aria-label="A sealed golden envelope">
                <span className="letter" aria-hidden="true" /><span className="pocket" aria-hidden="true" /><span className="flap" aria-hidden="true" />
                <span className="seal" aria-hidden="true">W</span>
              </div>
            </div>
            <p className="env-hint">{sealed.occasion === 'christmas' ? 'A Christmas wish, sealed until midnight on 25 December 2026' : 'Sealed until midnight on 1 January 2027'} (Nairobi time).</p>
            {left > 0 ? (
              <p aria-live="off" style={{ fontFamily: 'var(--serif)', fontSize: '1.6rem' }}>
                {parts[0]}d {String(parts[1]).padStart(2, '0')}h {String(parts[2]).padStart(2, '0')}m {String(parts[3]).padStart(2, '0')}s
              </p>
            ) : <p className="muted" role="status">Unsealing…</p>}
            <p className="small muted">Keep this link. Come back at midnight to open it.</p>
          </>
        )}
        {data && phase !== 'open' && (
          <RecipientReveal recipientName={data.recipientName} reduced={reduced}
            onOpened={() => { if (token === 'preview') return; api('POST', `/api/recipient-messages/${encodeURIComponent(token)}/open`, undefined, { participant: false }).catch(() => {}); }}
            onDone={() => setPhase('open')} />
        )}
        {data && phase === 'open' && (
          <div className="paper letter-reveal" style={{ textAlign: 'left' }}>
            <p style={{ fontFamily: 'var(--serif)', fontSize: '1.3rem' }}>Dear {data.recipientName},</p>
            <p style={{ fontFamily: 'var(--serif)', fontSize: '1.45rem', lineHeight: 1.5, whiteSpace: 'pre-wrap' }}>{data.message}</p>
            <p style={{ fontFamily: 'var(--serif)', fontSize: '1.2rem', textAlign: 'right' }}>{data.senderName ? `— ${data.senderName}` : '— Someone who wanted you to know'}</p>
            <p className="small" style={{ color: '#6b5a3a' }}>Written {formatNairobi(data.writtenAt)}, Nairobi time</p>
          </div>
        )}
        {token === 'preview' && phase === 'open' && <p className="small muted">This is a preview with a sample message. <a href="/open/preview">Watch it again</a></p>}
        {data && phase === 'open' && <Link className="btn ghost" to="/">What is The Last Wish?</Link>}
      </div>
    </section>
  );
}

/** Local development only: simulates the provider's hosted page. */
export function DevMockCheckout() {
  const [params] = useSearchParams();
  const tracking = params.get('tracking') ?? '';
  const [done, setDone] = useState('');
  const pay = async (outcome: 'completed' | 'failed') => {
    const r = await fetch('/api/dev/mock-pay', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tracking, outcome }) });
    const j = await r.json();
    setDone(outcome);
    window.location.href = `/payment/return?payment=${j.paymentId}`;
  };
  return (
    <section className="section"><div className="narrow card stack center">
      <p className="eyebrow">Development checkout (not a real payment)</p>
      <p>Simulate the payment result for {tracking}.</p>
      <div className="row" style={{ justifyContent: 'center' }}>
        <button className="btn" onClick={() => pay('completed')} disabled={!!done}>Pay successfully</button>
        <button className="btn quiet" onClick={() => pay('failed')} disabled={!!done}>Fail payment</button>
      </div>
    </div></section>
  );
}
