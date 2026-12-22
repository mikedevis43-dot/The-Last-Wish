import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, ApiError, countWords, newRequestId } from '../lib/api';
import { useServer, useServerNow, formatClock } from '../lib/server';
import { SessionTimer, useRemaining } from '../components/SessionTimer';
import { Checkout, PaymentResult, Purpose } from '../components/Checkout';

interface Status {
  entryId: string; queueNumber: number; segmentNumber: number; segmentStatus: string; positionInSegment: number;
  status: 'waiting' | 'called' | 'writing' | 'completed' | 'skipped' | 'cancelled';
  displayStatus: string; peopleAhead: number; estimatedWaitSeconds: number;
  graceExpiresAt: string | null; turnStartsAt: string | null; sharedEndsAt: string | null;
  session: { id: string; status: string; startedAt: string; expiresAt: string; extensionHoldUntil: string | null } | null;
}

const LABEL: Record<string, string> = {
  waiting: 'Waiting', almost: 'Almost your turn', called: 'Your turn', writing: 'Writing',
  completed: 'Completed', skipped: 'Skipped', cancelled: 'Cancelled',
};

function notify(title: string, body: string) {
  try {
    if ('Notification' in window && Notification.permission === 'granted') new Notification(title, { body, icon: '/favicon.svg' });
    navigator.vibrate?.([200, 100, 200]);
  } catch { /* ignore */ }
}

export function QueueRoom() {
  const { entryId = '' } = useParams();
  const navigate = useNavigate();
  const [st, setSt] = useState<Status | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [notifPerm, setNotifPerm] = useState(typeof Notification !== 'undefined' ? Notification.permission : 'denied');
  const [switching, setSwitching] = useState(false);
  const lastStatus = useRef<string>('');
  const now = useServerNow(500);
  const { settings } = useServer();

  const load = useCallback(async () => {
    try {
      const s = await api<Status>('GET', `/api/world-queue/${entryId}`);
      setSt(s); setError('');
      if (s.displayStatus !== lastStatus.current) {
        if (s.displayStatus === 'almost' && lastStatus.current === 'waiting') notify('Almost your turn', `Queue number ${s.queueNumber}: get ready.`);
        if (s.status === 'called') notify('Your writing room is open', 'Enter now: your turn starts in one minute.');
        lastStatus.current = s.displayStatus;
      }
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'We could not refresh your queue position.');
    }
  }, [entryId]);

  useEffect(() => {
    load();
    const fast = st?.status === 'called' || st?.displayStatus === 'almost' || st?.status === 'writing';
    // Far back in the line, refresh less often: a turn takes at least a minute, so 15 s is plenty.
    const far = st?.status === 'waiting' && (st?.peopleAhead ?? 0) > 8;
    const id = setInterval(load, fast ? 2000 : far ? 15000 : 5000);
    return () => clearInterval(id);
  }, [load, st?.status, st?.displayStatus, (st?.peopleAhead ?? 0) > 8]);

  const enter = async () => {
    setBusy(true); setError('');
    try { await api('POST', `/api/world-queue/${entryId}/enter`); await load(); }
    catch (e) { setError(e instanceof ApiError ? e.message : 'Could not enter the room.'); await load(); }
    finally { setBusy(false); }
  };

  if (!st) {
    return <section className="section flow"><div className="narrow center">{error ? <p className="alert" role="alert">{error}</p> : <p className="muted">Loading your place in the queue…</p>}</div></section>;
  }

  const graceLeft = st.graceExpiresAt ? Math.max(0, (Date.parse(st.graceExpiresAt) - now) / 1000) : 0;
  const turnLeft = st.turnStartsAt ? Math.max(0, (Date.parse(st.turnStartsAt) - now) / 1000) : 0;

  // In the room: getting ready (called), shared minute (writing), or private minute (completed, session still running).
  const inRoom = !!st.session && (st.status === 'called' || st.status === 'writing' ||
    (st.status === 'completed' && st.session.status === 'active' && Date.parse(st.session.expiresAt) > now - 5000));
  if (inRoom) {
    return <WorldWritingRoom status={st} reload={load} />;
  }

  return (
    <section className="section flow">
      <div className="narrow">
        <div className="card ticket stack">
          {(st.status === 'waiting' || st.status === 'called') && <>
          <h1 className="page-title" style={{ margin: 0 }}>You are number</h1>
          <div className="number" aria-label={`Queue number ${st.queueNumber}`}>{st.queueNumber}</div>
          <div><span className={`status-pill ${st.status === 'called' ? 'called' : st.displayStatus === 'almost' ? 'almost' : ''}`} role="status">{LABEL[st.displayStatus] ?? st.status}</span></div>
          </>}

          {st.status === 'waiting' && (
            <>
              <div className="statgrid two">
                <div className="stat"><div className="v">{st.peopleAhead}</div><div className="k">ahead of you</div></div>
                <div className="stat"><div className="v">{Math.max(1, Math.round(st.estimatedWaitSeconds / 60))} min</div><div className="k">to wait, about</div></div>
              </div>
              <p className="small muted">Your place is saved. Keep this page open so you don’t miss your turn.</p>
              {st.segmentStatus === 'paused' && <p className="notice">The queue is paused for a moment. Your place is kept.</p>}
              {'Notification' in window && notifPerm === 'default' && (
                <button className="btn" onClick={() => Notification.requestPermission().then(setNotifPerm)}>Tell me when it’s my turn</button>
              )}
            </>
          )}

          {st.status === 'called' && (
            <div className="stack">
              {turnLeft > 0 ? (
                <>
                  <h2 style={{ margin: 0 }}>Your turn starts in <span style={{ fontVariantNumeric: 'tabular-nums' }}>{formatClock(turnLeft)}</span></h2>
                  <p>Go in now and get ready.</p>
                </>
              ) : (
                <>
                  <h2 style={{ margin: 0 }}>Your turn has started</h2>
                  <p>Go in now. <strong style={{ fontVariantNumeric: 'tabular-nums' }}>{formatClock(graceLeft)}</strong> left before it is skipped.</p>
                </>
              )}
              <button className="btn block" onClick={enter} disabled={busy}>{busy ? 'Opening…' : 'Go in'}</button>
            </div>
          )}

          {st.status === 'completed' && (
            <div className="stack">
              <h2 style={{ margin: 0 }}>The world has your words</h2>
              <p className="muted">If you chose to share them, they appear on the site after a quick review.</p>
              <div className="row" style={{ justifyContent: 'center' }}>
                <Link className="btn" to="/begin?choose=world">Write again</Link>
                <Link className="btn ghost" to="/wishes">Read the wishes</Link>
              </div>
            </div>
          )}
          {st.status === 'skipped' && (
            <div className="stack">
              <h2 style={{ margin: 0 }}>Your turn was skipped</h2>
              <p className="muted">You did not come in before your time ended.</p>
              <Link className="btn" to="/begin?choose=world">Join the queue again</Link>
            </div>
          )}
          {st.status === 'cancelled' && <p className="muted">This number was cancelled when you switched.</p>}
          {error && <p className="alert" role="alert">{error}</p>}
        </div>

        {(st.status === 'waiting' || st.status === 'called') && (
          <p className="center small" style={{ marginTop: '1.5rem' }}>
            <button className="linkbtn" onClick={() => setSwitching(true)}>Send a secret wish instead</button>
          </p>
        )}
      </div>

      {switching && settings && (
        <Checkout
          purpose="switch_to_personal" queueEntryId={st.entryId} title="Send a secret wish instead" amountMinor={settings.prices.switch}
          explanation={<>You lose your place, number {st.queueNumber}, and it is not refunded. You get {Math.round(settings.personalSessionSeconds / 60)} minutes to write in private.</>}
          onClose={() => setSwitching(false)}
          onDone={(p: PaymentResult) => p.grantedSessionId && navigate(`/room/${p.grantedSessionId}`)}
        />
      )}
    </section>
  );
}

const DRAFT = (sid: string) => `lw.draft.world.${sid}`;

function WorldWritingRoom({ status, reload }: { status: Status; reload: () => Promise<void> }) {
  const session = status.session!;
  const { settings, categories } = useServer();
  const navigate = useNavigate();
  const limit = settings?.wordLimit ?? 100;
  const [message, setMessage] = useState(() => localStorage.getItem(DRAFT(session.id)) ?? '');
  const [category, setCategory] = useState(() => categories.includes('Christmas Wishes') ? 'Christmas Wishes' : 'Messages to the World');
  const [publicConsent, setPublicConsent] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [country, setCountry] = useState('');
  const [submitted, setSubmitted] = useState<{ moderationStatus: string } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [checkout, setCheckout] = useState<Purpose | null>(null);
  const reqId = useRef(newRequestId());
  const remaining = useRemaining(session.expiresAt);
  const holding = !!session.extensionHoldUntil && Date.parse(session.extensionHoldUntil) > Date.now();
  const timeUp = remaining <= 0;
  const words = countWords(message);
  const prepSeconds = settings?.worldPrepSeconds ?? 60;
  // Owner decision 16 Dec: the writer is admitted a minute early with a get-ready countdown (message box locked);
  // their 2 minutes then start by themselves: the shared queue minute, then a private continuation minute.
  const prepLeft = useRemaining(session.startedAt);
  const started = prepLeft <= 0;
  const total = Math.max(1, (Date.parse(session.expiresAt) - Date.parse(session.startedAt)) / 1000);
  const sharedLeft = useRemaining(status.sharedEndsAt);
  const autoSent = useRef(false);

  useEffect(() => { localStorage.setItem(DRAFT(session.id), message); }, [message, session.id]);

  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setError('');
    if (!started) return setError('Your writing time has not started yet.');
    if (words === 0) return setError('Write your message first.');
    if (words > limit) return setError(`Your message is ${words} words. The limit is ${limit}.`);
    setBusy(true);
    try {
      const r = await api<any>('POST', '/api/world-messages', {
        sessionId: session.id, message, category, publicConsent, displayName: displayName || undefined,
        country: country || undefined, countryConsent: publicConsent && !!country.trim(), clientRequestId: reqId.current,
      });
      setSubmitted(r);
      localStorage.removeItem(DRAFT(session.id));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Your message was not submitted. Please try again.');
    } finally { setBusy(false); }
  };

  // When time runs out, whatever has been written is sent automatically (owner decision 16 Dec).
  useEffect(() => {
    if (!started || submitted || busy || holding || autoSent.current) return;
    if (remaining > 0 && remaining <= 2 && words > 0 && words <= limit) {
      autoSent.current = true;
      submit();
    }
  }, [remaining, started, submitted, busy, holding, words, limit]);

  const finish = async () => {
    setBusy(true);
    try { await api('POST', `/api/world-queue/${status.entryId}/finish`); } catch { /* status reload shows truth */ }
    await reload(); setBusy(false);
  };

  return (
    <section className="section flow">
      <div className="narrow stack">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h1 className="page-title" style={{ margin: 0 }}>Tell the world</h1>
          <SessionTimer expiresAt={started ? session.expiresAt : session.startedAt} totalSeconds={started ? total : prepSeconds} label={started ? 'Time left' : 'Starts in'} />
        </div>

        {submitted ? (
          <div className="card stack">
            <p className="success" role="status">
              Received.{' '}
              {submitted.moderationStatus === 'pending' ? 'It appears on the site after a quick review.' : 'It stays private and will not be published.'}
            </p>
            <button className="btn" onClick={finish} disabled={busy}>Done</button>
          </div>
        ) : (
          <form className="card stack" onSubmit={submit} noValidate>
            <p className="muted" role="status" style={{ margin: 0 }}>
              {!started ? 'Get ready. The box opens when the countdown ends.'
                : timeUp ? ''
                : sharedLeft > 0 ? 'The world is listening. Write now.'
                : 'Finish in your own time. We send it for you when time runs out.'}
            </p>
            <div className="field">
              <label htmlFor="wm">Your message to the world</label>
              <textarea id="wm" value={message} onChange={(e) => setMessage(e.target.value)} disabled={!started || (timeUp && !holding)} placeholder={started ? '' : 'Opens when your turn starts…'} aria-describedby="wwc" style={{ fontFamily: 'var(--serif)', fontSize: '1.25rem' }} />
              <div id="wwc" className={`wordcount ${words > limit ? 'over' : ''}`} aria-live="polite">{words} / {limit} words</div>
            </div>
            <label className="check"><input type="checkbox" checked={publicConsent} onChange={(e) => setPublicConsent(e.target.checked)} />
              <span>Show my message on the site, where anyone can read it. We review it first.</span></label>
            {publicConsent && (
              <>
                <div className="grid-2">
                  <div className="field"><label htmlFor="dn">Your name (optional)</label><input id="dn" type="text" maxLength={40} value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="Anonymous" /></div>
                  <div className="field"><label htmlFor="ct">Your country (optional, shown)</label><input id="ct" type="text" maxLength={56} value={country} onChange={(e) => setCountry(e.target.value)} /></div>
                </div>
                <div className="field">
                  <label htmlFor="cat">What is it about?</label>
                  <select id="cat" value={category} onChange={(e) => setCategory(e.target.value)}>
                    {categories.map((c) => <option key={c}>{c}</option>)}
                  </select>
                </div>
              </>
            )}
            {error && <p className="alert" role="alert">{error}</p>}
            {timeUp && holding && <p className="notice" role="status">Your time is paused while we confirm your payment.</p>}
            {timeUp && !holding && <p className="alert" role="alert">Your time has ended.</p>}
            <div className="row">
              <button className="btn" type="submit" disabled={busy || !started || (timeUp && !holding) || words > limit}>{busy ? 'Sending…' : 'Send to the world'}</button>
              {!timeUp && settings && (
                <button className="btn ghost" type="button" onClick={() => setCheckout('world_extension')}>
                  Add {Math.round(settings.worldExtensionSeconds / 60)} minutes
                </button>
              )}
            </div>
            <p className="small muted"><button className="linkbtn" type="button" onClick={() => setCheckout('switch_to_personal')}>Send a secret wish instead</button></p>
          </form>
        )}
      </div>

      {checkout && settings && (
        <Checkout
          purpose={checkout} sessionId={session.id}
          title={checkout === 'world_extension' ? 'More time' : 'Send a secret wish instead'}
          amountMinor={checkout === 'world_extension' ? settings.prices.worldExtension : settings.prices.switch}
          explanation={checkout === 'world_extension'
            ? <>{Math.round(settings.worldExtensionSeconds / 60)} more minutes. Your timer pauses while you pay.</>
            : <>Your turn ends now and unused time is not refunded. You get {Math.round(settings.personalSessionSeconds / 60)} minutes to write in private.</>}
          onClose={() => setCheckout(null)}
          onDone={(p) => { setCheckout(null); if (p.purpose === 'switch_to_personal' && p.grantedSessionId) navigate(`/room/${p.grantedSessionId}`); else reload(); }}
        />
      )}
    </section>
  );
}
