import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, ApiError } from '../lib/api';
import { useServer, formatNairobi } from '../lib/server';
import { SessionTimer, useRemaining } from '../components/SessionTimer';
import { GoldenEnvelope } from '../components/GoldenEnvelope';
import { Checkout, Purpose } from '../components/Checkout';

interface Sess { id: string; type: string; status: string; baseSeconds: number; startedAt: string | null; expiresAt: string | null; extensionHoldUntil: string | null }

export function PersonalRoom() {
  const { sessionId = '' } = useParams();
  const navigate = useNavigate();
  const { settings } = useServer();
  const [sess, setSess] = useState<Sess | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<{ messageId: string; recipientName: string; scheduledDispatchAt: string; whatsappUrl?: string | null }[]>([]);
  const [checkout, setCheckout] = useState<Purpose | null>(null);

  const load = useCallback(async () => {
    try { setSess(await api<Sess>('GET', `/api/sessions/${sessionId}`)); }
    catch (e) { setError(e instanceof ApiError ? e.message : 'Could not load your room.'); }
  }, [sessionId]);
  useEffect(() => { load(); const id = setInterval(load, 10_000); return () => clearInterval(id); }, [load]);
  useEffect(() => {
    api<any>('GET', '/api/personal-messages').then((r) => setSaved(r.items.filter((m: any) => true).map((m: any) => ({ messageId: m.id, recipientName: m.recipientName, scheduledDispatchAt: m.scheduledDispatchAt, whatsappUrl: m.whatsappUrl })))).catch(() => {});
  }, []);

  const remaining = useRemaining(sess?.expiresAt);
  const holding = !!sess?.extensionHoldUntil && Date.parse(sess.extensionHoldUntil) > Date.now();
  const live = sess?.status === 'active' && (remaining > 0 || holding);
  useEffect(() => { if (sess?.status === 'active' && remaining <= 0 && !holding) { const t = setTimeout(load, 3500); return () => clearTimeout(t); } }, [remaining, holding, sess?.status, load]);

  const begin = async () => {
    setBusy(true); setError('');
    try { setSess(await api<Sess>('POST', `/api/sessions/${sessionId}/start`)); }
    catch (e) { setError(e instanceof ApiError ? e.message : 'Could not start your session.'); }
    finally { setBusy(false); }
  };

  if (!sess) return <section className="section"><div className="narrow center">{error ? <p className="alert" role="alert">{error}</p> : <p className="muted">Opening your room…</p>}</div></section>;
  if (sess.type !== 'personal') return <section className="section"><div className="narrow"><p className="alert">This is not a Personal Messages room.</p></div></section>;

  const total = sess.startedAt && sess.expiresAt ? (Date.parse(sess.expiresAt) - Date.parse(sess.startedAt)) / 1000 : sess.baseSeconds;

  return (
    <section className="section flow">
      <div className="narrow stack">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h1 className="page-title" style={{ margin: 0 }}>Your secret wish</h1>
          {sess.status === 'active' && <SessionTimer expiresAt={sess.expiresAt} totalSeconds={total} />}
        </div>

        {sess.status === 'ready' && <p className="muted">Paid. Your {Math.round(sess.baseSeconds / 60)} minutes start only when you tap the message box.</p>}
        {error && <p className="alert" role="alert">{error}</p>}

        {(sess.status === 'active' || sess.status === 'ready') && (
          <>
            <GoldenEnvelope sessionId={sess.id} disabled={sess.status === 'active' ? !live : busy}
              onMessageFocus={sess.status === 'ready' && !busy ? begin : undefined}
              onSaved={(m) => setSaved((s) => [m, ...s])} />
            {holding && remaining <= 0 && <p className="notice" role="status">Your time is paused while we confirm your payment.</p>}
            {live && settings && (
              <div className="row" style={{ justifyContent: 'center' }}>
                <button className="btn ghost" onClick={() => setCheckout('personal_extension')}>Add {Math.round(settings.personalExtensionSeconds / 60)} minutes</button>
                <button className="linkbtn small" onClick={() => setCheckout('switch_to_world')}>Tell the world instead</button>
              </div>
            )}
          </>
        )}

        {['expired', 'finished', 'cancelled', 'terminated'].includes(sess.status) && (
          <div className="card stack center">
            <h3>{sess.status === 'cancelled' ? 'This room is closed' : 'Your time has ended'}</h3>
            <p className="muted">Every wish you sealed is safe. See them in <Link to="/my">My wishes</Link>.</p>
            <Link className="btn" to="/begin">Write more</Link>
          </div>
        )}

        {saved.length > 0 && (
          <div className="card">
            <h3>Sealed</h3>
            <ul className="facts">
              {saved.map((m) => <li key={m.messageId}><span>To {m.recipientName}</span><span>{formatNairobi(m.scheduledDispatchAt, { dateStyle: 'medium', timeStyle: 'short' })}</span></li>)}
            </ul>
          </div>
        )}
      </div>

      {checkout && settings && (
        <Checkout
          purpose={checkout} sessionId={sess.id}
          title={checkout === 'personal_extension' ? 'More time' : 'Tell the world instead'}
          amountMinor={checkout === 'personal_extension' ? settings.prices.personalExtension : settings.prices.switch}
          explanation={checkout === 'personal_extension'
            ? <>{Math.round(settings.personalExtensionSeconds / 60)} more minutes. Your timer pauses while you pay.</>
            : <>This room closes and unused time is not refunded. Wishes you already sealed are still delivered. You join the back of the World Queue.</>}
          onClose={() => setCheckout(null)}
          onDone={(p) => { setCheckout(null); if (p.grantedQueueEntryId) navigate(`/queue/${p.grantedQueueEntryId}`); else load(); }}
        />
      )}
    </section>
  );
}
