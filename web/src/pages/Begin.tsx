import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Choices } from '../components/Choices';
import { Checkout, PaymentResult } from '../components/Checkout';
import { api } from '../lib/api';
import { useServer, formatNairobi } from '../lib/server';

interface Me {
  activeSessions: { id: string; type: 'world' | 'personal'; status: string; expiresAt: string | null; queueEntryId: string | null }[];
  activeQueueEntries: { entryId: string; queueNumber: number; status: string; segmentNumber: number }[];
}

export function Begin() {
  const { settings, period, loaded } = useServer();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [choice, setChoice] = useState<'world' | 'personal' | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);

  useEffect(() => { api<Me>('GET', '/api/participants/me').then(setMe).catch(() => {}); }, []);
  // Signed-in admins can use everything free, at any time.
  useEffect(() => { api<any>('GET', '/api/admin/me', undefined, { participant: false }).then(() => setIsAdmin(true)).catch(() => {}); }, []);
  useEffect(() => {
    const c = params.get('choose');
    if ((c === 'world' || c === 'personal') && (period === 'last_wishes' || period === 'first_wishes' || isAdmin)) setChoice(c);
  }, [params, period, isAdmin]);

  const open = period === 'last_wishes' || period === 'first_wishes' || isAdmin;
  const onDone = (p: PaymentResult) => {
    if (p.grantedQueueEntryId) navigate(`/queue/${p.grantedQueueEntryId}`);
    else if (p.grantedSessionId) navigate(`/room/${p.grantedSessionId}`);
  };
  const hasActive = me && (me.activeSessions.some((s) => s.type === 'personal') || me.activeQueueEntries.length > 0);

  return (
    <section className="section">
      <div className="container">
        <div className="center narrow" style={{ marginBottom: '2rem' }}>
          <p className="eyebrow">Choose your experience</p>
          <h1 style={{ fontSize: 'clamp(2.2rem, 6vw, 3.6rem)' }}>Where will your words go?</h1>
          {isAdmin && <p className="notice" role="status">Signed in as admin: everything is free for you, at any time.</p>}
          {loaded && !open && settings && (
            <p className="notice" role="status">
              {period === 'before'
                ? <>Participation opens on {formatNairobi(settings.participationOpensAt, { dateStyle: 'full', timeStyle: 'short' })}, Nairobi time. You can read how it works until then.</>
                : <>Submissions have closed. Thank you to everyone who wrote. The <Link to="/archive">archive</Link> remains open.</>}
            </p>
          )}
        </div>

        {hasActive && (
          <div className="card" style={{ marginBottom: '1.5rem' }}>
            <h3>Continue where you left off</h3>
            <div className="row">
              {me!.activeQueueEntries.map((e) => (
                <Link key={e.entryId} className="btn ghost sm" to={`/queue/${e.entryId}`}>Queue number {e.queueNumber} · {e.status}</Link>
              ))}
              {me!.activeSessions.filter((s) => s.type === 'personal').map((s) => (
                <Link key={s.id} className="btn ghost sm" to={`/room/${s.id}`}>Personal room · {s.status === 'ready' ? 'ready to start' : 'in progress'}</Link>
              ))}
            </div>
          </div>
        )}

        <Choices onChoose={open ? setChoice : undefined} />
        {!open && <p className="center small muted" style={{ marginTop: '1rem' }}>Payment buttons appear when participation is open.</p>}
      </div>

      {choice && settings && (
        <Checkout
          purpose={choice === 'world' ? 'world_entry' : 'personal_entry'}
          title={choice === 'world' ? 'Join the World Queue' : 'Open your Personal Messages room'}
          amountMinor={choice === 'world' ? settings.prices.worldEntry : settings.prices.personalEntry}
          explanation={choice === 'world'
            ? <>You will receive a queue number in a 30-person segment. Your writing room opens a minute before your turn so you can get ready, then you get {Math.round((settings.worldSessionSeconds + (settings.worldContinuationSeconds ?? 60)) / 60)} minutes to write up to {settings.wordLimit} words. If you have already completed a World Queue turn, joining another segment costs {`KES ${settings.prices.worldReturn / 100}`} and the checkout will show that price.</>
            : <>Your private room opens with a {Math.round(settings.personalSessionSeconds / 60)}-minute timer that starts when you enter. Write as many separate messages as you like until it ends. Each one opens at midnight on 1 January 2027, Nairobi time. From 20 to 26 December you can also choose Christmas for any message.</>}
          onClose={() => setChoice(null)}
          onDone={onDone}
        />
      )}
    </section>
  );
}
