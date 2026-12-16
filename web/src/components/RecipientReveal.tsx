import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import './envelope.css';
import './reveal.css';

type Stage = 'room' | 'door' | 'envelope' | 'done';

/** The full reveal takes about 20 seconds from the tap: 8.5 s for the door and passing through it, 11.5 s for the envelope waiting on the other side. */
const DOOR_MS = 8500;
const ENVELOPE_MS = 11500;

// A fixed, evenly scattered starfield (same on every visit).
const STARS = Array.from({ length: 220 }, (_, i) => {
  const r = (n: number) => { const x = Math.sin(i * 12.9898 + n * 78.233) * 43758.5453; return x - Math.floor(x); };
  const size = r(3) < 0.1 ? 3 : r(3) < 0.4 ? 2 : 1.2;
  return { left: `${r(1) * 100}%`, top: `${r(2) * 64}%`, width: `${size}px`, height: `${size}px`,
    animationDelay: `${(r(4) * 6).toFixed(2)}s`, animationDuration: `${(3 + r(5) * 4).toFixed(2)}s`, opacity: 0.5 + r(6) * 0.5 } as React.CSSProperties;
});

/**
 * The recipient's reveal: a dark starry night sky with a door standing alone. Tapping it swings the door
 * slowly open, golden light floods out, and the golden envelope then opens over five seconds.
 */
export function RecipientReveal({ recipientName, reduced, onOpened, onDone }: {
  recipientName: string; reduced: boolean; onOpened: () => void; onDone: () => void;
}) {
  const [stage, setStage] = useState<Stage>('room');
  const [leaving, setLeaving] = useState(false);
  const timers = useRef<number[]>([]);
  const doorRef = useRef<HTMLButtonElement>(null);
  const later = (ms: number, f: () => void) => { timers.current.push(window.setTimeout(f, ms)); };

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    doorRef.current?.focus({ preventScroll: true });
    return () => { document.body.style.overflow = prev; timers.current.forEach(clearTimeout); };
  }, []);

  const finish = () => {
    setLeaving(true);
    later(reduced ? 0 : 700, () => { setStage('done'); onDone(); });
  };

  const knock = () => {
    if (stage !== 'room') return;
    onOpened();
    if (reduced) return finish();
    setStage('door');
    later(DOOR_MS, () => setStage('envelope'));
    later(DOOR_MS + ENVELOPE_MS, finish);
  };

  const skip = () => { timers.current.forEach(clearTimeout); if (stage === 'room') onOpened(); finish(); };

  if (stage === 'done') return null;
  return createPortal(
    <div className={`rv rv-s-${stage}${leaving ? ' rv-leaving' : ''}`} onClick={stage === 'room' ? knock : undefined}>
      <div className="rv-scene" aria-hidden={stage !== 'room'}>
        <span className="rv-sky" /><span className="rv-milky" />
        <span className="rv-stars">{STARS.map((st, i) => <i key={i} style={st} />)}</span>
        <span className="rv-ground" /><span className="rv-shadow" /><span className="rv-spill" />
        <span className="rv-glow" />
        <span className="rv-doorway">
          <button ref={doorRef} type="button" className="rv-door" aria-label="Open the door"
            onClick={(e) => { e.stopPropagation(); knock(); }}>
            <span className="rv-panel rv-panel-top" /><span className="rv-panel rv-panel-bottom" />
            <span className="rv-knob" />
          </button>
        </span>
        <span className="rv-seam" />
      </div>
      <div className="rv-flash" />

      {stage === 'room' && (
        <div className="rv-caption">
          <p className="rv-line">{recipientName}, something is waiting for you behind the door.</p>
          <p className="rv-tap">Tap the door</p>
        </div>
      )}

      {stage === 'envelope' && (
        <div className="rv-stage" role="status" aria-label="Your golden envelope is opening">
          <span className="rv-sky" />
          <span className="rv-stars">{STARS.map((st, i) => <i key={i} style={st} />)}</span>
          <span className="rv-rays" />
          {Array.from({ length: 14 }, (_, i) => <span key={i} className="rv-mote" style={{ ['--i' as string]: i }} />)}
          <div className="env-wrap rv-env">
            <div className="envelope" aria-hidden="true">
              <img className="env-img env-closed" src="/envelope/closed.webp" alt="" draggable={false} />
              <img className="env-img env-open" src="/envelope/open.webp" alt="" draggable={false} />
              <span className="env-glow" aria-hidden="true" />
            </div>
          </div>
          <span className="rv-burst" />
        </div>
      )}

      <button type="button" className="rv-skip" onClick={(e) => { e.stopPropagation(); skip(); }}>Skip</button>
    </div>,
    document.body,
  );
}
