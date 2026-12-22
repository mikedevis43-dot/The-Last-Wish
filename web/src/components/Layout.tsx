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
            <NavLink to="/my">My wishes</NavLink>
            <Link to="/begin" className="btn sm">Start</Link>
          </nav>
        </div>
      </header>
      <main id="main">{children}</main>
      <footer className="footer">
        <div className="container">
          <Link to="/faq">Questions</Link>
          <Link to="/contact">Contact</Link>
          <Link to="/about">About</Link>
          <Link to="/terms">Terms</Link>
          <Link to="/privacy">Privacy</Link>
        </div>
      </footer>
    </>
  );
}
