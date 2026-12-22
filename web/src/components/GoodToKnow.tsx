import { Link } from 'react-router-dom';
import { useServer, formatNairobi } from '../lib/server';
import { useFaqItems } from '../pages/Faq';

/** The event dates and first questions, moved here from the landing page. */
export function GoodToKnow() {
  const { settings } = useServer();
  const faq = useFaqItems();
  const until = (iso: string | undefined, fallback: string) => (iso ? formatNairobi(iso, { dateStyle: 'long', timeStyle: 'medium' }) : fallback);
  return (
    <>
      <section className="section" style={{ paddingTop: 0 }}>
        <div className="container grid-2">
          <div className="card">
            <h3>Last Wishes</h3>
            <p className="muted">Final reflections on 2026. Messages to the world, gratitude, regrets and confessions, gathered until {until(settings?.lastWishesClosesAt, '23:59:59 on 31 December')}.</p>
          </div>
          <div className="card">
            <h3>First Wishes</h3>
            <p className="muted">Hopes, dreams and new beginnings for 2027, gathered until {until(settings?.firstWishesClosesAt, '23:59:59 on 3 January')}. The archive stays open afterwards.</p>
          </div>
        </div>
      </section>
      <section className="section" style={{ paddingTop: 0 }}>
        <div className="narrow">
          <h2 className="center">Before you begin</h2>
          {faq.slice(0, 5).map((f) => <details key={f.q}><summary>{f.q}</summary><p>{f.a}</p></details>)}
          <p className="center" style={{ marginTop: '1.5rem' }}><Link to="/faq">All questions</Link></p>
        </div>
      </section>
    </>
  );
}
