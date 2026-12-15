import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import './envelope.css';
import './reveal.css';

type Stage = 'room' | 'door' | 'envelope' | 'done';

/**
 * The recipient's reveal: a dark room with a door at the far end. Tapping it swings the door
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
    later(4200, () => setStage('envelope'));
    later(4200 + 5000, finish);
  };

  const skip = () => { timers.current.forEach(clearTimeout); if (stage === 'room') onOpened(); finish(); };

  if (stage === 'done') return null;
  return createPortal(
    <div className={`rv rv-s-${stage}${leaving ? ' rv-leaving' : ''}`} onClick={stage === 'room' ? knock : undefined}>
      <div className="rv-scene" aria-hidden={stage !== 'room'}>
        <span className="rv-ceiling" /><span className="rv-wall-l" /><span className="rv-wall-r" />
        <span className="rv-back" /><span className="rv-floor" /><span className="rv-spill" />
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
          <span className="rv-rays" />
          {Array.from({ length: 14 }, (_, i) => <span key={i} className="rv-mote" style={{ ['--i' as string]: i }} />)}
          <div className="env-wrap rv-env">
            <div className="envelope" aria-hidden="true">
              <span className="letter" /><span className="pocket" /><span className="flap" />
              <span className="seal">W</span>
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
