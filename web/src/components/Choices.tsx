import { Link } from 'react-router-dom';
import { NairobiSkyline } from './NairobiSkyline';
import { RegionPriceLine } from './RegionPrices';
import './choices.css';

const CARDS = [
  { key: 'personal' as const, name: 'Send a secret wish', line: 'To one person. It opens at midnight.' },
  { key: 'world' as const, name: 'Tell the world', line: 'Take your turn. Everyone is listening.' },
];

/** Two pictures, two choices. The whole card is the button. */
export function Choices({ onChoose }: { onChoose?: (k: 'world' | 'personal') => void }) {
  return (
    <>
      <div className="picks">
        {CARDS.map((c) => {
          const body = <>
            <span className={`pick-pic ${c.key}`} aria-hidden="true">{c.key === 'personal' ? <img src="/envelope/closed.webp" alt="" /> : <NairobiSkyline />}</span>
            <span className="pick-name">{c.name}</span>
            <span className="pick-line">{c.line}</span>
          </>;
          return onChoose
            ? <button key={c.key} type="button" className="pick" onClick={() => onChoose(c.key)}>{body}</button>
            : <div key={c.key} className="pick">{body}</div>;
        })}
      </div>
      <RegionPriceLine className="small muted center" />
      <p className="center small"><Link to="/how-it-works">How it works</Link></p>
    </>
  );
}
