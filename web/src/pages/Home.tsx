import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Countdown } from '../components/Countdown';
import { Story } from '../components/Story';
import { Choices } from '../components/Choices';
import { WishCard, Wish } from '../components/WishCard';
import { api } from '../lib/api';
import { useServer, formatNairobi } from '../lib/server';
import { useFaqItems } from './Faq';
import { useChristmas } from '../lib/christmas';

export function Home() {
  const { settings } = useServer();
  const xmas = useChristmas();
  const faq = useFaqItems();
  useEffect(() => { if (xmas.loaded && !xmas.visible) document.title = 'The Last Wish · New Year wishes'; }, [xmas.loaded, xmas.visible]);
  const [wishes, setWishes] = useState<Wish[]>([]);
  useEffect(() => {
    let stop = false;
    const load = () => api<any>('GET', '/api/public-stream?limit=6', undefined, { participant: false }).then((r) => !stop && setWishes(r.items)).catch(() => {});
    load();
    const id = setInterval(load, 30_000);
    return () => { stop = true; clearInterval(id); };
  }, []);
  const stars = useMemo(() => Array.from({ length: 60 }, () => ({ left: Math.random() * 100, top: Math.random() * 100, delay: Math.random() * 4 })), []);

  return (
    <>
      <section className="hero">
        <div className="stars" aria-hidden="true">
          {stars.map((s, i) => <span key={i} className="star" style={{ left: `${s.left}%`, top: `${s.top}%`, animationDelay: `${s.delay}s` }} />)}
        </div>
        <div className="container">
          <p className="eyebrow">One World · One Queue · One Moment</p>
          <h1>THE LAST WISH</h1>
          <p className="headline">Some words deserve a moment of their own.</p>
          <div className="hero-story"><Story /></div>
          <p className="lede">Before one year becomes another, there are things we want to say. A wish. A confession. A thank you. A final thought. Give your words a place in the moment the world begins again.</p>
          {xmas.visible && <p className="lede" style={{ marginTop: '-0.4rem' }}><strong style={{ color: 'var(--gold-2)', fontWeight: 500 }}>Christmas wishes, 20 to 26 December.</strong> {xmas.beforeChristmas ? 'Send someone a private wish that opens at midnight on Christmas.' : 'Send someone a private Christmas wish today.'}{xmas.queueOpen ? ' The World Queue has a Christmas edition until the end of 26 December.' : ' On 25 and 26 December, share a Christmas wish with the world in the World Queue.'}</p>}
          <div className="row">
            <Link className="btn" to="/begin">Enter the experience</Link>
            <a className="btn ghost" href="#how">Explore how it works</a>
          </div>
          <div className="countdowns">
            {xmas.visible && <Countdown compact target={settings?.christmasDispatchAt ?? '2026-12-25T00:00:00+03:00'} label="Until Christmas · midnight, 25 December · Nairobi time" />}
            <Countdown compact label="Until New Year · midnight, 1 January 2027 · Nairobi time" doneText="A new year has begun. The next chapter is yours to write." />
          </div>
        </div>
      </section>

      <section className="section" id="how">
        <div className="container">
          <div className="center narrow" style={{ marginBottom: '2.5rem' }}>
            <p className="eyebrow">How it works</p>
            <h2>Two ways to be heard</h2>
          </div>
          <div className="grid-2">
            <div className="card">
              <h3>World Queue</h3>
              <p className="muted" style={{ fontFamily: 'var(--serif)', fontStyle: 'italic', fontSize: '1.2rem' }}>One world. Thousands of voices. Your moment to speak.</p>
              <ol className="steps">
                <li>Join a shared queue and get your number.</li>
                <li>Wait for your turn. Each segment of 30 people writes one at a time.</li>
                <li>When you are called, enter your writing room.</li>
                <li>Get ready for a minute, then write your message to the world: 2 minutes, 100 words.</li>
                <li>Extend your time if you need to.</li>
                {xmas.visible && <li>On 25 and 26 December, choose Christmas Wishes to send the world a Christmas message.</li>}
              </ol>
            </div>
            <div className="card">
              <h3>Personal Messages</h3>
              <p className="muted" style={{ fontFamily: 'var(--serif)', fontStyle: 'italic', fontSize: '1.2rem' }}>Some words are meant for someone specific.</p>
              <ol className="steps">
                <li>Enter your own private writing room. No queue.</li>
                <li>Address a message to someone: their name and phone number (email optional). We text them the link, so it stays a secret from you to them.</li>
                <li>Write inside a golden envelope.</li>
                <li>Save as many messages as you like during your 5 minutes.</li>
                <li>{xmas.visible ? 'Choose when it opens: Christmas (until 26 Dec) or midnight on New Year.' : 'Every envelope is sent at midnight on 1 January 2027.'}</li>
              </ol>
            </div>
          </div>
        </div>
      </section>

      <section className="section" id="choose" style={{ paddingTop: 0 }}>
        <div className="container">
          <div className="center narrow" style={{ marginBottom: '2.5rem' }}>
            <p className="eyebrow">Choose your experience</p>
            <h2>Where will your words go?</h2>
          </div>
          <Choices />
        </div>
      </section>

      <section className="section" style={{ paddingTop: 0 }}>
        <div className={`container ${xmas.visible ? 'grid-3' : 'grid-2'}`}>
          {xmas.visible && <div className="card">
            <p className="eyebrow">20 – 26 December 2026</p>
            <h3>Christmas Wishes</h3>
            <p className="muted">Private Christmas wishes for the people you love, sealed in a golden envelope and opened at midnight on Christmas (written on 25 or 26 December, they arrive right away). On 25 and 26 December the World Queue has a Christmas edition too. Closes at the end of 26 December.</p>
          </div>}
          <div className="card">
            <p className="eyebrow">20 – 31 December 2026</p>
            <h3>Last Wishes</h3>
            <p className="muted">Final reflections on 2026. Messages to the world, gratitude, regrets and confessions, gathered until {settings ? formatNairobi(settings.lastWishesClosesAt, { dateStyle: 'long', timeStyle: 'medium' }) : '23:59:59 on 31 December'}.</p>
          </div>
          <div className="card">
            <p className="eyebrow">1 – 3 January 2027</p>
            <h3>First Wishes</h3>
            <p className="muted">Hopes, dreams and new beginnings for 2027, gathered until {settings ? formatNairobi(settings.firstWishesClosesAt, { dateStyle: 'long', timeStyle: 'medium' }) : '23:59:59 on 3 January'}. The archive stays open afterwards.</p>
          </div>
        </div>
      </section>

      <section className="section" style={{ paddingTop: 0 }}>
        <div className="container">
          <div className="row" style={{ justifyContent: 'space-between', marginBottom: '1.5rem' }}>
            <div><p className="eyebrow">Live from the world</p><h2 style={{ margin: 0 }}>Wishes</h2></div>
            <Link className="btn ghost" to="/wishes">See all</Link>
          </div>
          {wishes.length === 0
            ? <p className="muted">The first wishes will appear here once the event opens on 20 December. Every public message is reviewed before it appears.</p>
            : <div className="stream">{wishes.map((w) => <WishCard key={w.id} w={w} />)}</div>}
        </div>
      </section>

      <section className="section" style={{ paddingTop: 0 }}>
        <div className="narrow">
          <p className="eyebrow center">Questions</p>
          <h2 className="center">Before you begin</h2>
          {faq.slice(0, 5).map((f) => <details key={f.q}><summary>{f.q}</summary><p>{f.a}</p></details>)}
          <p className="center" style={{ marginTop: '1.5rem' }}><Link to="/faq">All questions</Link></p>
        </div>
      </section>
    </>
  );
}
