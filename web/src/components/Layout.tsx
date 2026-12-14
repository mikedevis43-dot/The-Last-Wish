import { useState, ReactNode } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { useEffect } from 'react';

export function Layout({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  useEffect(() => { setOpen(false); window.scrollTo(0, 0); }, [loc.pathname]);
  return (
    <>
      <a className="skip" href="#main">Skip to content</a>
      <header className="header">
        <div className="container">
          <Link to="/" className="brand">THE LAST <span>WISH</span></Link>
          <button className="nav-toggle" aria-expanded={open} aria-controls="nav" onClick={() => setOpen(!open)}>Menu</button>
          <nav id="nav" className={`nav ${open ? 'open' : ''}`} aria-label="Main">
            <NavLink to="/how-it-works">How it works</NavLink>
            <NavLink to="/wishes">Wishes</NavLink>
            <NavLink to="/faq">FAQ</NavLink>
            <NavLink to="/my">My messages</NavLink>
            <Link to="/begin" className="btn sm">Enter</Link>
          </nav>
        </div>
      </header>
      <main id="main">{children}</main>
      <footer className="footer">
        <div className="container">
          <div>
            <div className="brand" style={{ marginBottom: '0.5rem' }}>THE LAST <span>WISH</span></div>
            <p>One World. One Queue. One Moment.</p>
            <p className="small">Some words should not be left unsaid.</p>
          </div>
          <div>
            <Link to="/how-it-works">How it works</Link>
            <Link to="/wishes">Last Wishes</Link>
            <Link to="/wishes?period=first_wishes">First Wishes</Link>
            <Link to="/archive">Archive</Link>
            <Link to="/about">About</Link>
          </div>
          <div>
            <Link to="/faq">FAQ</Link>
            <Link to="/terms">Terms</Link>
            <Link to="/privacy">Privacy</Link>
            <Link to="/contact">Contact</Link>
          </div>
        </div>
      </footer>
    </>
  );
}
