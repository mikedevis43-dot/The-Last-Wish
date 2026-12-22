import { useChristmas } from '../lib/christmas';
import { Link } from 'react-router-dom';
import { kes } from '../lib/api';
import { useServer } from '../lib/server';
import { RegionPriceLine } from './RegionPrices';

export function Choices({ onChoose }: { onChoose?: (k: 'world' | 'personal') => void }) {
  const xmas = useChristmas();
  const { settings } = useServer();
  const p = settings?.prices;
  const cards = [
    {
      key: 'world' as const, name: 'World Queue', tagline: 'Your words to the world.',
      facts: [['Entry', p ? kes(p.worldEntry) : 'KES 20'], ['Writing time', `${Math.round(((settings?.worldSessionSeconds ?? 60) + (settings?.worldContinuationSeconds ?? 60)) / 60)} minutes`], ['Limit', `${settings?.wordLimit ?? 100} words`], ['Extension', `${p ? kes(p.worldExtension) : 'KES 10'} for ${Math.round((settings?.worldExtensionSeconds ?? 120) / 60)} min`]],
    },
    {
      key: 'personal' as const, name: 'Personal Messages', tagline: xmas.visible ? 'Your words to someone special, for Christmas or New Year.' : 'Your words to someone special.',
      facts: [['Entry', p ? kes(p.personalEntry) : 'KES 20'], ['Writing time', `${Math.round((settings?.personalSessionSeconds ?? 300) / 60)} minutes`], ['Limit', `${settings?.wordLimit ?? 100} words per message`], ...(xmas.visible ? [['Opens', 'Christmas or New Year']] : []), ['Extension', `${p ? kes(p.personalExtension) : 'KES 10'} for ${Math.round((settings?.personalExtensionSeconds ?? 180) / 60)} min`]],
    },
  ];
  return (
    <>
    <div className="grid-2">
      {cards.map((c) => (
        <div className="card choice" key={c.key}>
          <span className="eyebrow">{c.key === 'world' ? 'Public · shared queue' : 'Private · your own room'}</span>
          <h3>{c.name}</h3>
          <div className="tagline">{c.tagline}</div>
          <ul className="facts">{c.facts.map(([k, v]) => <li key={k}><span>{k}</span><span>{v}</span></li>)}</ul>
          {onChoose
            ? <button className="btn" onClick={() => onChoose(c.key)}>Choose {c.name}</button>
            : <Link className="btn" to={`/begin?choose=${c.key}`}>Choose {c.name}</Link>}
        </div>
      ))}
    </div>
    <RegionPriceLine className="small muted center" />
    </>
  );
}
