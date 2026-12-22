import { useCallback, useEffect, useState } from 'react';
import qrcode from 'qrcode-generator';
import { api, ApiError } from '../lib/api';

const post = <T = any,>(path: string, body: unknown = {}) => api<T>('POST', `/api/admin/security/${path}`, body, { participant: false });
type Status = { two_step: boolean; recovery_codes_left: number; signed_in_devices: number };
const message = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');

function Qr({ text }: { text: string }) {
  const q = qrcode(0, 'M');
  q.addData(text);
  q.make();
  const n = q.getModuleCount();
  let d = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) d += `M${x} ${y}h1v1h-1z`;
  return (
    <svg viewBox={`-4 -4 ${n + 8} ${n + 8}`} width="220" height="220" role="img" aria-label="QR code for your authenticator app" shapeRendering="crispEdges">
      <rect x="-4" y="-4" width={n + 8} height={n + 8} fill="#fff" /><path d={d} fill="#000" />
    </svg>
  );
}

function Field({ id, label, value, onChange, type = 'text', autoComplete }: { id: string; label: string; value: string; onChange: (v: string) => void; type?: string; autoComplete: string }) {
  return <div className="field"><label htmlFor={id}>{label}</label><input id={id} type={type} value={value} onChange={(e) => onChange(e.target.value)} autoComplete={autoComplete} required /></div>;
}

export function Security() {
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(() => api<Status>('GET', '/api/admin/security', undefined, { participant: false }).then(setStatus).catch((e) => setError(message(e))), []);
  useEffect(() => { load(); }, [load]);
  if (error) return <p className="alert" role="alert">{error}</p>;
  if (!status) return <p className="muted">Loading…</p>;
  return (
    <div className="stack" style={{ maxWidth: 560 }}>
      <TwoStep status={status} onChange={load} />
      <Password twoStep={status.two_step} onChange={load} />
      <Devices count={status.signed_in_devices} onChange={load} />
    </div>
  );
}

function TwoStep({ status, onChange }: { status: Status; onChange: () => void }) {
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [setup, setSetup] = useState<{ secret: string; url: string } | null>(null);
  const [recovery, setRecovery] = useState<string[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const run = (fn: () => Promise<void>) => async (e: React.FormEvent) => {
    e.preventDefault(); setError(''); setBusy(true);
    try { await fn(); setCode(''); } catch (err) { setError(message(err)); } finally { setBusy(false); }
  };

  if (recovery) return (
    <div className="card stack">
      <h3>Two-step sign-in is on</h3>
      <p>Write these recovery codes down and keep them somewhere safe. Each one signs you in once if you lose your phone. They are not shown again.</p>
      <pre style={{ fontSize: '1rem', lineHeight: 1.8 }}>{recovery.join('\n')}</pre>
      <button className="btn" onClick={() => { setRecovery(null); onChange(); }}>I have saved them</button>
    </div>
  );

  if (status.two_step) return (
    <form className="card stack" onSubmit={run(async () => { await post('two-step/disable', { password, code }); setPassword(''); onChange(); })}>
      <h3>Two-step sign-in is on</h3>
      <p className="muted">Signing in needs your password and a code from your phone. Recovery codes left: {status.recovery_codes_left}.</p>
      <Field id="tp" label="Password" type="password" value={password} onChange={setPassword} autoComplete="current-password" />
      <Field id="tc" label="6-digit code" value={code} onChange={setCode} autoComplete="one-time-code" />
      {error && <p className="alert" role="alert">{error}</p>}
      <button className="btn quiet" type="submit" disabled={busy}>Turn off two-step sign-in</button>
    </form>
  );

  if (setup) return (
    <form className="card stack" onSubmit={run(async () => { setRecovery((await post<{ recoveryCodes: string[] }>('two-step/enable', { code })).recoveryCodes); setSetup(null); })}>
      <h3>Scan this with your authenticator app</h3>
      <p className="muted">Use Google Authenticator or any similar app. On this same phone, <a href={setup.url}>open it in the app</a> instead.</p>
      <Qr text={setup.url} />
      <p className="small">Or type this key into the app: <code style={{ overflowWrap: 'anywhere' }}>{setup.secret}</code></p>
      <Field id="tc" label="6-digit code shown in the app" value={code} onChange={setCode} autoComplete="one-time-code" />
      {error && <p className="alert" role="alert">{error}</p>}
      <button className="btn" type="submit" disabled={busy}>Turn on</button>
    </form>
  );

  return (
    <form className="card stack" onSubmit={run(async () => { setSetup(await post('two-step/start', { password })); setPassword(''); })}>
      <h3>Turn on two-step sign-in</h3>
      <p className="muted">Even someone who learns your password cannot get in without a code from your phone.</p>
      <Field id="tp" label="Your password" type="password" value={password} onChange={setPassword} autoComplete="current-password" />
      {error && <p className="alert" role="alert">{error}</p>}
      <button className="btn" type="submit" disabled={busy}>Start</button>
    </form>
  );
}

function Password({ twoStep, onChange }: { twoStep: boolean; onChange: () => void }) {
  const [f, setF] = useState({ password: '', newPassword: '', confirm: '', code: '' });
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setError(''); setNote('');
    if (f.newPassword !== f.confirm) { setError('The new passwords do not match.'); return; }
    try {
      await post('password', { password: f.password, newPassword: f.newPassword, code: f.code || undefined });
      setF({ password: '', newPassword: '', confirm: '', code: '' });
      setNote('Password changed. Every other device was signed out.');
      onChange();
    } catch (err) { setError(message(err)); }
  };
  return (
    <form className="card stack" onSubmit={submit}>
      <h3>Change password</h3>
      <Field id="pc" label="Current password" type="password" value={f.password} onChange={set('password')} autoComplete="current-password" />
      <Field id="pn" label="New password (12+ characters)" type="password" value={f.newPassword} onChange={set('newPassword')} autoComplete="new-password" />
      <Field id="pr" label="New password again" type="password" value={f.confirm} onChange={set('confirm')} autoComplete="new-password" />
      {twoStep && <Field id="p2" label="6-digit code" value={f.code} onChange={set('code')} autoComplete="one-time-code" />}
      {error && <p className="alert" role="alert">{error}</p>}
      {note && <p role="status">{note}</p>}
      <button className="btn" type="submit">Change password</button>
    </form>
  );
}

function Devices({ count, onChange }: { count: number; onChange: () => void }) {
  const [error, setError] = useState('');
  return (
    <div className="card stack">
      <h3>Signed-in devices: {count}</h3>
      <p className="muted">Signs out every other browser that is using this admin account.</p>
      {error && <p className="alert" role="alert">{error}</p>}
      <button className="btn quiet" disabled={count < 2} onClick={() => post('sign-out-others').then(onChange).catch((e) => setError(message(e)))}>Sign out other devices</button>
    </div>
  );
}
