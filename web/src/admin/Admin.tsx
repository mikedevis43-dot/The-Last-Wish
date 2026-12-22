import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, kes } from '../lib/api';
import { Security } from './Security';
import { formatNairobi } from '../lib/server';

const A = <T = any,>(m: 'GET' | 'POST' | 'PUT', p: string, b?: unknown) => api<T>(m, p, b, { participant: false });
type Me = { id: string; name: string; role: 'owner' | 'operator' | 'moderator' };
const fmt = (d?: string | null) => (d ? formatNairobi(d, { dateStyle: 'short', timeStyle: 'medium' }) : '—');

export function Admin() {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const [setup, setSetup] = useState(false);
  useEffect(() => {
    A<Me>('GET', '/api/admin/me').then(setMe).catch(() => {
      A<{ needed: boolean }>('GET', '/api/admin/setup').then((r) => setSetup(r.needed)).catch(() => {}).finally(() => setMe(null));
    });
  }, []);
  if (me === undefined) return <section className="section"><p className="center muted">Loading…</p></section>;
  if (!me && setup) return <Setup onIn={setMe} />;
  if (!me) return <Login onIn={setMe} />;
  return <Dashboard me={me} onOut={() => setMe(null)} />;
}

function Login({ onIn }: { onIn: (m: Me) => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [needCode, setNeedCode] = useState(false);
  const [error, setError] = useState('');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setError('');
    try { onIn(await A<Me>('POST', '/api/admin/login', { email, password, code: code.trim() || undefined })); }
    catch (err) {
      if (err instanceof ApiError && err.code === 'code_required') { setNeedCode(true); return; }
      setError(err instanceof ApiError ? err.message : 'Sign-in failed.');
    }
  };
  return (
    <section className="section"><form className="narrow card stack" onSubmit={submit} style={{ maxWidth: 420 }}>
      <h2>Admin sign in</h2>
      <div className="field"><label htmlFor="ae">Email</label><input id="ae" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" /></div>
      <div className="field"><label htmlFor="ap">Password</label><input id="ap" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" /></div>
      {needCode && <div className="field"><label htmlFor="ac">6-digit code from your authenticator app (or a recovery code)</label><input id="ac" value={code} onChange={(e) => setCode(e.target.value)} autoComplete="one-time-code" autoFocus /></div>}
      {error && <p className="alert" role="alert">{error}</p>}
      <button className="btn" type="submit">Sign in</button>
    </form></section>
  );
}

function Setup({ onIn }: { onIn: (m: Me) => void }) {
  const [f, setF] = useState({ token: '', name: '', email: '', password: '', confirm: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setError('');
    if (f.password !== f.confirm) { setError('The passwords do not match.'); return; }
    setBusy(true);
    try { onIn(await A<Me>('POST', '/api/admin/setup', { token: f.token, name: f.name, email: f.email, password: f.password })); }
    catch (err) { setError(err instanceof ApiError ? err.message : 'Setup failed.'); }
    finally { setBusy(false); }
  };
  return (
    <section className="section"><form className="narrow card stack" onSubmit={submit} style={{ maxWidth: 460 }}>
      <h2>Create the owner account</h2>
      <p className="muted">This appears only once, before any admin exists. The setup key is ADMIN_SETUP_TOKEN in the hosting environment settings.</p>
      <div className="field"><label htmlFor="st">Setup key</label><input id="st" type="password" value={f.token} onChange={set('token')} autoComplete="off" required /></div>
      <div className="field"><label htmlFor="sn">Your name</label><input id="sn" value={f.name} onChange={set('name')} required /></div>
      <div className="field"><label htmlFor="se">Email</label><input id="se" type="email" value={f.email} onChange={set('email')} autoComplete="username" required /></div>
      <div className="field"><label htmlFor="sp">Password (12+ characters)</label><input id="sp" type="password" value={f.password} onChange={set('password')} autoComplete="new-password" minLength={12} required /></div>
      <div className="field"><label htmlFor="sc">Confirm password</label><input id="sc" type="password" value={f.confirm} onChange={set('confirm')} autoComplete="new-password" required /></div>
      {error && <p className="alert" role="alert">{error}</p>}
      <button className="btn" type="submit" disabled={busy}>{busy ? 'Creating…' : 'Create owner account'}</button>
    </form></section>
  );
}

const TABS = ['Overview', 'Queue', 'Sessions', 'Payments', 'Dispatch', 'Moderation', 'Settings', 'Reports', 'Audit', 'Health', 'Security'] as const;
type Tab = typeof TABS[number];
const ROLE_TABS: Record<Me['role'], Tab[]> = {
  owner: [...TABS],
  operator: ['Overview', 'Queue', 'Sessions', 'Payments', 'Dispatch', 'Moderation', 'Settings', 'Reports', 'Health', 'Security'],
  moderator: ['Overview', 'Moderation', 'Security'],
};

function Dashboard({ me, onOut }: { me: Me; onOut: () => void }) {
  const [tab, setTab] = useState<Tab>(me.role === 'moderator' ? 'Moderation' : 'Overview');
  const logout = async () => { await A('POST', '/api/admin/logout').catch(() => {}); onOut(); };
  return (
    <section className="section admin" style={{ paddingTop: '2rem' }}>
      <div className="container">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h2 style={{ margin: 0 }}>Operations</h2>
          <div className="row small"><span className="muted">{me.name} · {me.role}</span><button className="btn quiet sm" onClick={logout}>Sign out</button></div>
        </div>
        <div className="admin-nav" role="tablist">
          {ROLE_TABS[me.role].map((t) => <button key={t} role="tab" aria-pressed={tab === t} aria-selected={tab === t} onClick={() => setTab(t)}>{t}</button>)}
        </div>
        {tab === 'Overview' && <Overview />}
        {tab === 'Queue' && <Queue />}
        {tab === 'Sessions' && <Sessions />}
        {tab === 'Payments' && <Payments />}
        {tab === 'Dispatch' && <Dispatch />}
        {tab === 'Moderation' && <Moderation />}
        {tab === 'Settings' && <Settings canEdit={me.role === 'owner'} />}
        {tab === 'Reports' && <Reports />}
        {tab === 'Audit' && <Audit />}
        {tab === 'Security' && <Security />}
        {tab === 'Health' && <Health isOwner={me.role === 'owner'} />}
      </div>
    </section>
  );
}

function useLoad<T>(path: string, every = 0) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(() => A<T>('GET', path).then((d) => { setData(d); setError(''); }).catch((e) => setError(e.message)), [path]);
  useEffect(() => { load(); if (every) { const id = setInterval(load, every); return () => clearInterval(id); } }, [load, every]);
  return { data, error, reload: load };
}

/** Inline reason capture: every manual intervention needs a documented reason. */
function ReasonAction({ label, onSubmit, optional = false }: { label: string; onSubmit: (reason: string) => Promise<unknown>; optional?: boolean }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [err, setErr] = useState('');
  if (!open) return <button className="btn quiet sm" onClick={() => setOpen(true)}>{label}</button>;
  return (
    <span className="row">
      <input type="text" placeholder={optional ? 'Reason (optional)' : 'Reason (required)'} value={reason} onChange={(e) => setReason(e.target.value)} style={{ minHeight: 34, width: 200 }} />
      <button className="btn sm" onClick={async () => {
        try { await onSubmit(reason); setOpen(false); setReason(''); setErr(''); } catch (e: any) { setErr(e.message); }
      }}>Confirm</button>
      <button className="btn quiet sm" onClick={() => setOpen(false)}>Cancel</button>
      {err && <span className="error">{err}</span>}
    </span>
  );
}

function Overview() {
  const { data, error } = useLoad<any>('/api/admin/dashboard', 10_000);
  if (error) return <p className="alert">{error}</p>;
  if (!data) return <p className="muted">Loading…</p>;
  const k: [string, string | number][] = [
    ['Participants', data.participants], ['World Queue entries', data.world_entries], ['Personal sessions', data.personal_sessions],
    ['Private messages', data.private_messages], ['Public submissions', data.public_submissions], ['Approved public', data.approved_public],
    ['Pending moderation', data.pending_moderation], ['Successful payments', data.successful_payments], ['Failed payments', data.failed_payments],
    ['Revenue', kes(Number(data.revenue_minor))], ['Active segments', data.active_segments], ['Active sessions', data.active_sessions],
    ['Pending dispatch', data.pending_dispatch], ['Failed dispatch', data.failed_dispatch], ['Errors (1h)', data.errors_last_hour],
  ];
  return (
    <div className="stack">
      {(data.emailProvider === 'console' || data.smsProvider === 'console') && <p className="alert">Email: {data.emailProvider}, SMS: {data.smsProvider}. Messages set to “console” are only logged, not delivered. Set the provider keys before 31 December.</p>}
      <p className="small muted">Payments: {data.paymentProvider} ({data.pesapalEnv}) · Dispatch {data.dispatchPaused ? 'PAUSED' : 'armed'} · Server time {fmt(data.serverNow)}</p>
      <div className="kpis">{k.map(([l, v]) => <div className="kpi" key={l}><div className="v">{v}</div><div className="k">{l}</div></div>)}</div>
    </div>
  );
}

function Queue() {
  const { data, reload } = useLoad<any>('/api/admin/queue', 5000);
  const [open, setOpen] = useState<string | null>(null);
  const entries = useLoad<any>(open ? `/api/admin/queue/${open}/entries` : '/api/admin/me');
  return (
    <div className="tablewrap">
      <table><thead><tr><th>Seg</th><th>Status</th><th>Allocated</th><th>Waiting</th><th>Done</th><th>Skipped</th><th>Active writer</th><th></th></tr></thead>
        <tbody>{data?.segments.map((s: any) => (
          <tr key={s.id}>
            <td>{s.segment_number}</td><td>{s.status}{s.paused_reason ? ` (${s.paused_reason})` : ''}</td><td>{s.allocated}/{s.capacity}</td>
            <td>{s.waiting}</td><td>{s.completed}</td><td>{s.skipped}</td>
            <td>{s.active ? `#${s.active.queue_number} ${s.active.status}` : '—'}</td>
            <td className="row">
              <button className="btn quiet sm" onClick={() => setOpen(open === s.id ? null : s.id)}>{open === s.id ? 'Hide' : 'Entries'}</button>
              {s.status === 'paused'
                ? <ReasonAction label="Resume" onSubmit={(r) => A('POST', `/api/admin/queue/${s.id}/resume`, { reason: r }).then(reload)} />
                : s.status !== 'closed' && <ReasonAction label="Pause" onSubmit={(r) => A('POST', `/api/admin/queue/${s.id}/pause`, { reason: r }).then(reload)} />}
            </td>
          </tr>))}</tbody></table>
      {open && entries.data?.entries && (
        <table style={{ marginTop: '1rem' }}><thead><tr><th>#</th><th>Pos</th><th>Status</th><th>Joined</th><th>Called</th><th>Entered</th><th>Ended</th></tr></thead>
          <tbody>{entries.data.entries.map((e: any) => <tr key={e.id}><td>{e.queue_number}</td><td>{e.position_in_segment}</td><td>{e.status}</td><td>{fmt(e.joined_at)}</td><td>{fmt(e.called_at)}</td><td>{fmt(e.entered_at)}</td><td>{fmt(e.completed_at ?? e.skipped_at ?? e.cancelled_at)}</td></tr>)}</tbody></table>
      )}
    </div>
  );
}

function Sessions() {
  const { data, reload } = useLoad<any>('/api/admin/sessions', 10_000);
  return (
    <div className="tablewrap"><table><thead><tr><th>Type</th><th>Status</th><th>Started</th><th>Expires</th><th>Ext.</th><th>End reason</th><th></th></tr></thead>
      <tbody>{data?.sessions.map((s: any) => (
        <tr key={s.id}><td>{s.session_type}</td><td>{s.status}</td><td>{fmt(s.started_at)}</td><td>{fmt(s.expires_at)}</td><td>{s.extensions}</td><td>{s.end_reason ?? ''}</td>
          <td>{['active', 'ready'].includes(s.status) && <ReasonAction label="Terminate" onSubmit={(r) => A('POST', `/api/admin/sessions/${s.id}/terminate`, { reason: r }).then(reload)} />}</td></tr>
      ))}</tbody></table></div>
  );
}

function Payments() {
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const { data, reload } = useLoad<any>(`/api/admin/payments?status=${status}&q=${encodeURIComponent(q)}`, 15_000);
  return (
    <div className="stack">
      <div className="row">
        <select value={status} onChange={(e) => setStatus(e.target.value)} style={{ width: 180 }}>
          {['', 'pending', 'completed', 'failed', 'mismatch', 'invalid', 'reversed'].map((s) => <option key={s} value={s}>{s || 'All statuses'}</option>)}
        </select>
        <input type="text" placeholder="Search reference" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 220 }} />
      </div>
      <div className="tablewrap"><table><thead><tr><th>Reference</th><th>Purpose</th><th>Amount</th><th>Status</th><th>Entitlement</th><th>Method</th><th>Created</th><th>Confirmed</th><th></th></tr></thead>
        <tbody>{data?.payments.map((p: any) => (
          <tr key={p.id}><td>{p.merchant_reference}<div className="small muted">{p.provider_reference}</div></td><td>{p.purpose}</td><td>{kes(p.amount_minor)}</td>
            <td>{p.status}{p.status_detail && <div className="small muted">{p.status_detail}</div>}</td><td>{p.entitlement_status}</td><td>{p.payment_method ?? ''}</td>
            <td>{fmt(p.created_at)}</td><td>{fmt(p.confirmed_at)}</td>
            <td>{['pending', 'failed', 'invalid'].includes(p.status) && <button className="btn quiet sm" onClick={() => A('POST', `/api/admin/payments/${p.id}/recheck`).then(reload)}>Re-check</button>}</td></tr>
        ))}</tbody></table></div>
    </div>
  );
}

function Dispatch() {
  const { data, reload } = useLoad<any>('/api/admin/dispatch', 10_000);
  const [detail, setDetail] = useState<any>(null);
  if (!data) return <p className="muted">Loading…</p>;
  return (
    <div className="stack">
      <p>Scheduled for <strong>{fmt(data.dispatchAt)}</strong> (Nairobi). Status: <strong>{data.paused ? 'PAUSED' : 'armed'}</strong></p>
      <div className="row">
        {data.paused
          ? <ReasonAction label="Resume dispatch" onSubmit={(r) => A('POST', '/api/admin/dispatch/resume', { reason: r }).then(reload)} />
          : <ReasonAction label="Emergency pause" onSubmit={(r) => A('POST', '/api/admin/dispatch/pause', { reason: r }).then(reload)} />}
      </div>
      <div className="kpis">{data.counts.map((c: any) => <div className="kpi" key={c.status}><div className="v">{c.n}</div><div className="k">{c.status}</div></div>)}</div>
      <h3>Needs attention</h3>
      <div className="tablewrap"><table><thead><tr><th>Channel</th><th>Status</th><th>Attempts</th><th>Last error</th><th>Next attempt</th><th></th></tr></thead>
        <tbody>{data.problems.map((j: any) => (
          <tr key={j.id}><td>{j.channel}</td><td>{j.status}</td><td>{j.attempts}</td><td>{j.last_error}</td><td>{fmt(j.next_attempt_at)}</td>
            <td className="row"><button className="btn quiet sm" onClick={() => A('GET', `/api/admin/dispatch/${j.id}`).then(setDetail)}>Inspect</button>
              {['failed', 'requires_attention'].includes(j.status) && <ReasonAction label="Retry" onSubmit={(r) => A('POST', `/api/admin/dispatch/${j.id}/retry`, { reason: r }).then(reload)} />}</td></tr>
        ))}</tbody></table></div>
      {detail && (
        <div className="card small"><p>Recipient {detail.job.recipient} via {detail.job.channel} · provider ref {detail.job.provider_reference ?? '—'}</p>
          <ul>{detail.attempts.map((a: any) => <li key={a.attempt}>#{a.attempt} {a.outcome} {a.error ?? ''} {fmt(a.created_at)}</li>)}</ul>
          <button className="btn quiet sm" onClick={() => setDetail(null)}>Close</button></div>
      )}
    </div>
  );
}

function Moderation() {
  const [status, setStatus] = useState('pending');
  const [q, setQ] = useState('');
  const { data, reload } = useLoad<any>(`/api/admin/moderation?status=${status}&q=${encodeURIComponent(q)}`, 15_000);
  const act = (id: string, action: string, reason?: string) => A('POST', `/api/admin/moderation/${id}/${action}`, { reason }).then(reload);
  return (
    <div className="stack">
      <p className="small muted">Only World Queue messages whose writers consented to publication appear here. Private messages never do.</p>
      <div className="row">
        {['pending', 'approved', 'flagged', 'rejected', 'removed'].map((s) => <button key={s} className="btn quiet sm" aria-pressed={status === s} onClick={() => setStatus(s)}>{s}</button>)}
        <input type="text" placeholder="Search text" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 220, minHeight: 34 }} />
      </div>
      {data?.items.length === 0 && <p className="muted">Nothing here.</p>}
      {data?.items.map((m: any) => (
        <div className="card" key={m.id}>
          <p style={{ fontFamily: 'var(--serif)', fontSize: '1.2rem', whiteSpace: 'pre-wrap' }}>{m.message_content}</p>
          <p className="small muted">{m.category} · {m.event_period} · {m.display_name || 'Anonymous'}{m.country_display_consent && m.country ? ` · ${m.country}` : ''} · {fmt(m.created_at)}{m.moderation_reason ? ` · Reason: ${m.moderation_reason}` : ''}</p>
          <div className="row">
            {['pending', 'flagged', 'rejected'].includes(m.moderation_status) && <button className="btn sm" onClick={() => act(m.id, 'approve')}>Approve</button>}
            {['pending', 'flagged'].includes(m.moderation_status) && <ReasonAction label="Reject" onSubmit={(r) => act(m.id, 'reject', r)} />}
            {['pending', 'approved'].includes(m.moderation_status) && <ReasonAction label="Flag" onSubmit={(r) => act(m.id, 'flag', r)} />}
            {['approved', 'flagged'].includes(m.moderation_status) && <ReasonAction label="Remove" onSubmit={(r) => act(m.id, 'remove', r)} />}
          </div>
        </div>
      ))}
    </div>
  );
}

const SETTING_HELP: Record<string, string> = {
  price_world_entry: 'cents (2000 = KES 20)', price_personal_entry: 'cents', price_world_extension: 'cents', price_personal_extension: 'cents',
  price_switch: 'cents', price_world_return: 'cents', grace_period_seconds: 'seconds', world_session_seconds: 'seconds',
  world_extension_seconds: 'seconds', personal_session_seconds: 'seconds', personal_extension_seconds: 'seconds',
};

function Settings({ canEdit }: { canEdit: boolean }) {
  const { data, reload } = useLoad<any>('/api/admin/settings');
  const [draft, setDraft] = useState<Record<string, any>>({});
  const [reason, setReason] = useState('');
  const [msg, setMsg] = useState('');
  if (!data) return <p className="muted">Loading…</p>;
  const save = async () => {
    setMsg('');
    try { await A('PUT', '/api/admin/settings', { changes: draft, reason }); setDraft({}); setReason(''); setMsg('Saved and audited.'); reload(); }
    catch (e: any) { setMsg(e.message); }
  };
  return (
    <div className="stack">
      {!canEdit && <p className="notice">Only the owner can change settings.</p>}
      <p className="small muted">Price changes affect what participants pay. Do not change prices or rules without the owner’s approval.</p>
      <div className="tablewrap"><table><tbody>
        {Object.entries(data.settings).map(([k, v]) => {
          const cur = k in draft ? draft[k] : v;
          return (
            <tr key={k}><td>{k}<div className="small muted">{SETTING_HELP[k] ?? ''}</div></td>
              <td>{typeof v === 'boolean'
                ? <input type="checkbox" disabled={!canEdit} checked={!!cur} onChange={(e) => setDraft({ ...draft, [k]: e.target.checked })} />
                : <input type={typeof v === 'number' ? 'number' : 'text'} disabled={!canEdit} value={String(cur)}
                    onChange={(e) => setDraft({ ...draft, [k]: typeof v === 'number' ? Number(e.target.value) : e.target.value })} style={{ minHeight: 36 }} />}</td></tr>
          );
        })}
      </tbody></table></div>
      {canEdit && Object.keys(draft).length > 0 && (
        <div className="row"><input type="text" placeholder="Reason for change (required)" value={reason} onChange={(e) => setReason(e.target.value)} style={{ width: 320 }} />
          <button className="btn sm" onClick={save} disabled={reason.trim().length < 3}>Save {Object.keys(draft).length} change(s)</button></div>
      )}
      {msg && <p className="notice">{msg}</p>}
    </div>
  );
}

function Reports() {
  const { data } = useLoad<any>('/api/admin/reports', 60_000);
  if (!data) return <p className="muted">Loading…</p>;
  const rate = data.conversion.created ? Math.round((data.conversion.completed / data.conversion.created) * 100) : 0;
  return (
    <div className="grid-2">
      <div className="card"><h3>Revenue by type</h3><ul className="facts">{data.revenue.map((r: any) => <li key={r.purpose}><span>{r.purpose} ({r.n})</span><span>{kes(Number(r.amount_minor))}</span></li>)}</ul>
        <p className="small">Payment conversion: {data.conversion.completed}/{data.conversion.created} ({rate}%)</p></div>
      <div className="card"><h3>Queue</h3><ul className="facts"><li><span>Average wait</span><span>{data.queue.avg_wait_seconds ? `${Math.round(data.queue.avg_wait_seconds / 60)} min` : '—'}</span></li>
        <li><span>Completed turns</span><span>{data.queue.completed}</span></li><li><span>Skipped turns</span><span>{data.queue.skipped}</span></li></ul></div>
      <div className="card"><h3>Daily participants</h3><ul className="facts">{data.daily.map((d: any) => <li key={d.day}><span>{d.day}</span><span>{d.participants}</span></li>)}</ul></div>
      <div className="card"><h3>Dispatch</h3><ul className="facts">{data.dispatch.map((d: any) => <li key={d.channel + d.status}><span>{d.channel} · {d.status}</span><span>{d.n}</span></li>)}</ul></div>
      <div className="card"><h3>Moderation</h3><ul className="facts">{data.moderation.map((d: any) => <li key={d.moderation_status}><span>{d.moderation_status}</span><span>{d.n}</span></li>)}</ul></div>
      <div className="card"><h3>Countries (consented)</h3><ul className="facts">{data.countries.map((d: any) => <li key={d.country}><span>{d.country}</span><span>{d.n}</span></li>)}</ul></div>
    </div>
  );
}

function Audit() {
  const { data } = useLoad<any>('/api/admin/audit', 30_000);
  return <div className="tablewrap"><table><thead><tr><th>When</th><th>Who</th><th>Action</th><th>Entity</th><th>Reason</th><th>Change</th></tr></thead>
    <tbody>{data?.items.map((l: any) => <tr key={l.id}><td>{fmt(l.created_at)}</td><td>{l.admin_name ?? 'system'}</td><td>{l.action}</td><td>{l.entity_type} {l.entity_id}</td><td>{l.reason ?? ''}</td>
      <td className="small">{l.previous_value !== null ? JSON.stringify(l.previous_value) : ''}{l.new_value !== null ? ` → ${JSON.stringify(l.new_value)}` : ''}</td></tr>)}</tbody></table></div>;
}

function DeliveryTest() {
  const [channel, setChannel] = useState<'email' | 'sms'>('email');
  const [to, setTo] = useState('');
  const [result, setResult] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const run = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setResult('');
    try {
      const r = await A<any>('POST', '/api/admin/delivery-test', { channel, to });
      setResult(r.ok ? `${r.provider}: ${r.note}` : `${r.provider} failed: ${r.error}`);
    } catch (err) { setResult(err instanceof ApiError ? err.message : 'Test failed.'); }
    finally { setBusy(false); }
  };
  return (
    <form className="card stack" onSubmit={run} style={{ marginBottom: '1rem' }}>
      <h3 style={{ margin: 0 }}>Delivery test</h3>
      <p className="small muted">Sends one test message with the current email or SMS provider. Owner only.</p>
      <div className="row">
        <select value={channel} onChange={(e) => setChannel(e.target.value as 'email' | 'sms')} aria-label="Channel">
          <option value="email">Email</option><option value="sms">SMS</option>
        </select>
        <input value={to} onChange={(e) => setTo(e.target.value)} placeholder={channel === 'email' ? 'you@example.com' : '07XX XXX XXX'} aria-label="Send to" required />
        <button className="btn sm" type="submit" disabled={busy}>{busy ? 'Sending…' : 'Send test'}</button>
      </div>
      {result && <p className="small" role="status">{result}</p>}
    </form>
  );
}

function Health({ isOwner }: { isOwner: boolean }) {
  const { data } = useLoad<any>('/api/admin/health', 15_000);
  return <>{isOwner && <DeliveryTest />}<div className="tablewrap"><table><thead><tr><th>When</th><th>Level</th><th>Source</th><th>Message</th></tr></thead>
    <tbody>{data?.events.map((e: any) => <tr key={e.id}><td>{fmt(e.created_at)}</td><td>{e.level}</td><td>{e.source}</td><td>{e.message}{e.detail ? <div className="small muted">{JSON.stringify(e.detail)}</div> : null}</td></tr>)}</tbody></table></div></>;
}
