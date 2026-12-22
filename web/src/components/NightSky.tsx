import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';

export interface NightSkyHandle { burst: (x: number, y: number) => void }

interface Spark { x: number; y: number; vx: number; vy: number; age: number; life: number; color: string; size: number }
interface Rocket { x: number; y: number; vy: number; targetY: number; color: string }

const COLORS = ['255,214,130', '255,240,205', '240,176,72', '222,84,78'];
const GRAVITY = 46;

/** The New Year sky behind the landing page: fixed stars and a quiet firework every few seconds. */
export const NightSky = forwardRef<NightSkyHandle, { reduced: boolean }>(function NightSky({ reduced }, ref) {
  const starsRef = useRef<HTMLCanvasElement>(null);
  const fireRef = useRef<HTMLCanvasElement>(null);
  const sparks = useRef<Spark[]>([]);

  const explode = (x: number, y: number, color: string, count: number, speed: number) => {
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + Math.random() * 0.12;
      const v = speed * (0.55 + Math.random() * 0.45);
      sparks.current.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, age: 0, life: 1.7 + Math.random() * 1.1, color, size: 0.9 + Math.random() * 0.7 });
    }
  };

  useImperativeHandle(ref, () => ({
    burst: (clientX, clientY) => {
      const box = fireRef.current?.getBoundingClientRect();
      if (!box || reduced) return;
      const x = clientX - box.left, y = clientY - box.top;
      explode(x, y, COLORS[0], 90, 330);
      explode(x, y, COLORS[1], 50, 210);
    },
  }), [reduced]);

  useEffect(() => {
    const stars = starsRef.current!, fire = fireRef.current!;
    const sctx = stars.getContext('2d')!, ctx = fire.getContext('2d')!;
    let w = 0, h = 0, raf = 0, last = 0, wait = 0.2, side = 0, visible = true;
    const rockets: Rocket[] = [];

    const resize = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      w = fire.clientWidth; h = fire.clientHeight;
      for (const [c, x] of [[stars, sctx], [fire, ctx]] as const) {
        c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
        x.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
      // The same sky on every visit, thinning towards the horizon.
      const rnd = (i: number, n: number) => { const v = Math.sin(i * 12.9898 + n * 78.233) * 43758.5453; return v - Math.floor(v); };
      const n = Math.round(Math.min(420, (w * h) / 2600));
      for (let i = 0; i < n; i++) {
        const y = Math.pow(rnd(i, 2), 1.35) * 0.86;
        const r = rnd(i, 3) < 0.06 ? 1.5 : rnd(i, 3) < 0.3 ? 1 : 0.6;
        sctx.fillStyle = `rgba(${rnd(i, 5) < 0.3 ? '255,226,170' : '226,232,255'},${(0.3 + rnd(i, 4) * 0.6) * (1 - y * 0.7)})`;
        sctx.beginPath(); sctx.arc(rnd(i, 1) * w, y * h, r, 0, Math.PI * 2); sctx.fill();
      }
    };

    const frame = (t: number) => {
      raf = requestAnimationFrame(frame);
      const dt = Math.min(0.05, (t - last) / 1000 || 0); last = t;
      wait -= dt;
      if (wait <= 0) {
        wait = 1.7 + Math.random() * 1.8;
        side = 1 - side; // alternate sides so the envelope and words stay clear
        rockets.push({ x: w * (side ? 0.72 + Math.random() * 0.22 : 0.06 + Math.random() * 0.22), y: h * 0.9, vy: -h * 0.62,
          targetY: h * (0.14 + Math.random() * 0.3), color: COLORS[Math.floor(Math.random() * COLORS.length)] });
      }
      ctx.clearRect(0, 0, w, h);
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineCap = 'round';
      for (let i = rockets.length - 1; i >= 0; i--) {
        const r = rockets[i];
        r.y += r.vy * dt;
        ctx.strokeStyle = `rgba(${r.color},0.5)`; ctx.lineWidth = 1.4;
        ctx.beginPath(); ctx.moveTo(r.x, r.y); ctx.lineTo(r.x, r.y + 22); ctx.stroke();
        if (r.y <= r.targetY) { rockets.splice(i, 1); const v = Math.min(290, 150 + w * 0.12); explode(r.x, r.y, r.color, 64, v); explode(r.x, r.y, COLORS[1], 26, v * 0.5); }
      }
      const drag = Math.pow(0.28, dt);
      sparks.current = sparks.current.filter((s) => {
        s.age += dt;
        if (s.age >= s.life) return false;
        s.vx *= drag; s.vy = s.vy * drag + GRAVITY * dt;
        s.x += s.vx * dt; s.y += s.vy * dt;
        const a = Math.pow(1 - s.age / s.life, 1.4);
        ctx.strokeStyle = `rgba(${s.color},${a * 0.9})`; ctx.lineWidth = s.size;
        ctx.beginPath(); ctx.moveTo(s.x, s.y); ctx.lineTo(s.x - s.vx * 0.2, s.y - s.vy * 0.2); ctx.stroke();
        return true;
      });
    };

    const update = () => {
      cancelAnimationFrame(raf);
      if (!reduced && visible && !document.hidden) { last = performance.now(); raf = requestAnimationFrame(frame); }
    };
    const ro = new ResizeObserver(resize); ro.observe(fire);
    const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; update(); }); io.observe(fire);
    document.addEventListener('visibilitychange', update);
    resize(); update();
    return () => { cancelAnimationFrame(raf); ro.disconnect(); io.disconnect(); document.removeEventListener('visibilitychange', update); };
  }, [reduced]);

  return <div className="lp-sky" aria-hidden="true"><canvas ref={starsRef} /><canvas ref={fireRef} /></div>;
});
