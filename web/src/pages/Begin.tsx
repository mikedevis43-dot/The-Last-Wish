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
    <section className="section flow">
      <div className="container">
        <h1 className="page-title center">Choose your wish</h1>
        {isAdmin && <p className="notice center" role="status">Signed in as admin: everything is free for you.</p>}
        {loaded && !open && settings && (
          <p className="notice center" role="status">
            {period === 'before'
              ? <>Opens on {formatNairobi(settings.participationOpensAt, { dateStyle: 'full', timeStyle: 'short' })}, Nairobi time.</>
              : <>The Last Wish has closed. Thank you to everyone who wrote. <Link to="/archive">Read the wishes</Link></>}
          </p>
        )}
        {hasActive && (
          <div className="resume">
            {me!.activeQueueEntries.map((e) => (
              <Link key={e.entryId} className="btn" to={`/queue/${e.entryId}`}>Back to my place, number {e.queueNumber}</Link>
            ))}
            {me!.activeSessions.filter((s) => s.type === 'personal').map((s) => (
              <Link key={s.id} className="btn" to={`/room/${s.id}`}>Continue my secret wish</Link>
            ))}
          </div>
        )}
        <Choices onChoose={open ? setChoice : undefined} />
      </div>

      {choice && settings && (
        <Checkout
          purpose={choice === 'world' ? 'world_entry' : 'personal_entry'}
          title={choice === 'world' ? 'Tell the world' : 'Send a secret wish'}
          amountMinor={choice === 'world' ? settings.prices.worldEntry : settings.prices.personalEntry}
          explanation={choice === 'world'
            ? <>Take a number, wait for your turn, then write for {Math.round((settings.worldSessionSeconds + (settings.worldContinuationSeconds ?? 60)) / 60)} minutes.</>
            : <>Write for {Math.round(settings.personalSessionSeconds / 60)} minutes, to as many people as you like. We deliver each wish at midnight on 1 January, Nairobi time.</>}
          onClose={() => setChoice(null)}
          onDone={onDone}
        />
      )}
    </section>
  );
}
