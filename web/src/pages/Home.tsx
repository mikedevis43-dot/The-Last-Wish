import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import '../components/envelope.css';
import './home.css';
import { Countdown } from '../components/Countdown';
import { NairobiSkyline } from '../components/NairobiSkyline';
import { NightSky, NightSkyHandle } from '../components/NightSky';
import { usePrefersReducedMotion } from '../lib/server';
import { RegionPriceLine } from '../components/RegionPrices';

const SEND = '/begin?choose=personal';
const OPENING_MS = 1700;

/** The landing page is one picture: the golden envelope over Nairobi at midnight. Everything explanatory lives on /how-it-works. */
export function Home() {
  const reduced = usePrefersReducedMotion();
  const navigate = useNavigate();
  const [opening, setOpening] = useState(false);
  const sky = useRef<NightSkyHandle>(null);
  const envelope = useRef<HTMLButtonElement>(null);
  const timer = useRef(0);
  useEffect(() => () => clearTimeout(timer.current), []);

  const open = () => {
    if (opening) return;
    if (reduced) return navigate(SEND);
    const box = envelope.current!.getBoundingClientRect();
    setOpening(true);
    sky.current?.burst(box.left + box.width / 2, box.top + box.height * 0.6);
    timer.current = window.setTimeout(() => navigate(SEND), OPENING_MS);
  };

  return (
    <div className={`lp ${opening ? 'lp-opening' : ''}`}>
      <section className="lp-hero">
        <NightSky ref={sky} reduced={reduced} />
        <NairobiSkyline />
        <div className="lp-content">
          <h1>Send a secret wish. <span>It opens at midnight.</span></h1>
          <div className={`env-wrap lp-env ${opening ? 'opening' : 'closed'}`}>
            <span className="lp-halo" aria-hidden="true" />
            <button ref={envelope} type="button" className="envelope" onClick={open} aria-label="Open the golden envelope and send a secret wish">
              <img className="env-img env-closed" src="/envelope/closed.webp" alt="" draggable={false} />
              <img className="env-img env-open" src="/envelope/open.webp" alt="" draggable={false} />
              <span className="lp-shine" aria-hidden="true" style={{ maskImage: 'url("/envelope/closed.webp")', WebkitMaskImage: 'url("/envelope/closed.webp")' }} />
              <span className="env-glow" aria-hidden="true" />
            </button>
          </div>
          <div className="lp-actions">
            <Link className="btn" to={SEND}>Send a secret wish</Link>
            <Link className="btn ghost" to="/begin?choose=world">Tell the world</Link>
          </div>
          <Countdown compact label="to New Year in Nairobi" doneText="Happy New Year." />
        </div>
      </section>

      <section className="lp-steps" aria-label="How it works">
        <ol>
          <li>
            <span className="lp-pic lp-write" aria-hidden="true">
              <img src="/envelope/open.webp" alt="" loading="lazy" />
              <svg viewBox="0 0 200 200"><text x="58" y="112">Dear Mama,</text></svg>
            </span>
            Write
          </li>
          <li><span className="lp-pic lp-seal" aria-hidden="true"><img src="/envelope/closed.webp" alt="" loading="lazy" /></span>Seal</li>
          <li>
            <span className="lp-pic lp-midnight" aria-hidden="true">
              <svg viewBox="0 0 200 200">
                <circle cx="100" cy="100" r="84" />
                {Array.from({ length: 12 }, (_, i) => <path key={i} d={i % 3 ? 'M100 24v8' : 'M100 24v17'} transform={`rotate(${i * 30} 100 100)`} />)}
                <path className="hands" d="M96 114l4-84 4 84z" /><circle className="hub" cx="100" cy="100" r="9" />
              </svg>
            </span>
            Opens at midnight
          </li>
        </ol>
        <RegionPriceLine className="small muted center" />
        <p><Link to="/how-it-works">How it works and prices</Link></p>
      </section>
    </div>
  );
}
