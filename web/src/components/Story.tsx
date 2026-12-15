import { useEffect, useRef, useState } from 'react';
import { usePrefersReducedMotion } from '../lib/server';

const SCENES = [
  { art: '✦', title: 'Before one year becomes another', text: 'There are things we want to say. The Last Wish gives those words a place, in two ways.' },
  { art: 'queue', title: 'The World Queue', text: 'Join a shared queue of 30 voices. Wait for your number. When you are called, step into the writing room and speak to the world.' },
  { art: '60s', title: 'Your moment to speak', text: 'You have 60 seconds and 100 words. Need longer? Extend by 2 minutes for KES 20.' },
  { art: '✉', title: 'Personal Messages', text: 'Some words are meant for someone specific. Enter your own private room and write inside a golden envelope.' },
  { art: '🔒', title: 'Sealed until midnight', text: 'Write to as many people as you like in 5 minutes. Every envelope is sealed and sent at midnight, Nairobi time: on New Year, or on Christmas if you choose a Christmas wish (20 to 26 December).' },
];
const SCENE_MS = 6000;

export function Story() {
  const reduced = usePrefersReducedMotion();
  const [i, setI] = useState(0);
  const [playing, setPlaying] = useState(!reduced);
  const [progress, setProgress] = useState(0);
  const startRef = useRef(Date.now());

  useEffect(() => { if (reduced) setPlaying(false); }, [reduced]);
  useEffect(() => {
    if (!playing) return;
    startRef.current = Date.now() - progress * SCENE_MS;
    const id = setInterval(() => {
      const p = (Date.now() - startRef.current) / SCENE_MS;
      if (p >= 1) { setI((x) => (x + 1) % SCENES.length); setProgress(0); startRef.current = Date.now(); }
      else setProgress(p);
    }, 100);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, i]);

  const go = (n: number) => { setI(n); setProgress(0); startRef.current = Date.now(); };
  const s = SCENES[i];
  return (
    <div className="story">
      <div className="story-stage" aria-live="polite">
        <div className="story-scene" key={i}>
          {s.art === 'queue' ? (
            <div className="queue-art" aria-hidden="true">{Array.from({ length: 15 }, (_, k) => <i key={k} className={k === 4 ? 'on' : ''} />)}</div>
          ) : (
            <div className="art" aria-hidden="true">{s.art}</div>
          )}
          <h3>{s.title}</h3>
          <p className="muted">{s.text}</p>
        </div>
      </div>
      <div className="story-controls">
        <button className="btn quiet sm" onClick={() => setPlaying(!playing)} aria-label={playing ? 'Pause the story' : 'Play the story'}>
          {playing ? 'Pause' : 'Play'}
        </button>
        <div className="dots" role="group" aria-label="Story scenes">
          {SCENES.map((sc, n) => (
            <button key={n} className="dot" aria-label={`Scene ${n + 1}: ${sc.title}`} aria-current={n === i} onClick={() => go(n)}>
              <span className="fill" style={{ transform: `scaleX(${n < i ? 1 : n === i ? progress : 0})` }} />
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
