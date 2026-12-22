import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { api, ApiError, kes } from '../lib/api';

export type Purpose = 'world_entry' | 'personal_entry' | 'world_extension' | 'personal_extension' | 'switch_to_world' | 'switch_to_personal';

export interface PaymentResult {
  id: string; purpose: string; status: string; entitlementStatus: string; amountMinor: number;
  grantedSessionId: string | null; grantedQueueEntryId: string | null;
}

interface Props {
  purpose: Purpose;
  title: string;
  amountMinor: number;
  explanation: React.ReactNode;
  sessionId?: string;
  queueEntryId?: string;
  onClose: () => void;
  onDone: (p: PaymentResult) => void;
}

const BILLING_KEY = 'lw.billing';
/** Which checkout the server uses. Set at build time; the server's answer decides in the end. */
const PROVIDER = (import.meta.env.VITE_PAYMENT_PROVIDER as string | undefined) || 'paystack';
const PROVIDER_NAME = PROVIDER === 'pesapal' ? 'Pesapal' : 'Paystack';
const REGION_KEY = 'lw.region';
type Region = 'kenya' | 'africa' | 'world';
/** First guess from the device's time zone; the payer can change it. */
function guessRegion(): Region {
  try {
    const saved = localStorage.getItem(REGION_KEY);
    if (saved === 'kenya' || saved === 'africa' || saved === 'world') return saved;
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
    if (tz === 'Africa/Nairobi') return 'kenya';
    if (tz.startsWith('Africa/')) return 'africa';
    return 'world';
  } catch { return 'kenya'; }
}
const TERMINAL = ['completed', 'failed', 'cancelled', 'reversed', 'invalid', 'mismatch'];

/**
 * Payment handoff. The provider's hosted checkout (Paystack by default) opens; meanwhile we poll our own backend,
 * which verifies the transaction with the provider. Nothing unlocks from the browser's side.
 */
export function Checkout({ purpose, title, amountMinor, explanation, sessionId, queueEntryId, onClose, onDone }: Props) {
  const saved = (() => { try { return JSON.parse(localStorage.getItem(BILLING_KEY) ?? '{}'); } catch { return {}; } })();
  // Receipt contact: tap "Phone number" or "Email" first, then fill the box for that one (owner decision 22 Dec).
  const [via, setVia] = useState<'phone' | 'email' | null>(saved.phone ? 'phone' : saved.email ? 'email' : null);
  const [phoneInput, setPhoneInput] = useState<string>(saved.phone ?? '');
  const [emailInput, setEmailInput] = useState<string>(saved.email ?? '');
  const contactRef = useRef<HTMLInputElement>(null);
  const [step, setStep] = useState<'details' | 'starting' | 'paying' | 'confirming' | 'failed'>('details');
  const [error, setError] = useState('');
  const [checkoutUrl, setCheckoutUrl] = useState('');
  const [inWindow, setInWindow] = useState(false); // provider checkout opened in its own tab/window
  const [paymentId, setPaymentId] = useState('');
  const doneRef = useRef(false);
  const [amount, setAmount] = useState(amountMinor);
  const [quotedPurpose, setQuotedPurpose] = useState<string>(purpose);
  const [adminFree, setAdminFree] = useState(false);
  const [region, setRegion] = useState<Region>(guessRegion);
  const [usdApprox, setUsdApprox] = useState<number | null>(null);

  // Always show the price the server will charge.
  useEffect(() => {
    api<any>('GET', `/api/payments/quote?purpose=${purpose}&region=${region}`).then((q) => { setAmount(q.amountMinor); setQuotedPurpose(q.purpose); setAdminFree(!!q.adminFree); setUsdApprox(q.usdApprox ?? null); }).catch(() => {});
    try { localStorage.setItem(REGION_KEY, region); } catch { /* ignore */ }
  }, [purpose, region]);

  const start = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (adminFree) {
      // Signed-in admin: the server grants this free; no checkout window.
      setStep('starting');
      try {
        const r = await api<any>('POST', '/api/payments/create', { purpose, sessionId, queueEntryId });
        const p = await api<PaymentResult>('GET', `/api/payments/${r.paymentId}`);
        if (p.status === 'completed' && p.entitlementStatus === 'granted') { doneRef.current = true; onDone(p); return; }
        setStep('failed'); setError('The admin pass could not be applied. Please try again.');
      } catch (err) {
        setStep('details');
        setError(err instanceof ApiError ? err.message : 'We could not start this.');
      }
      return;
    }
    if (!via) return setError('Tap Phone number or Email.');
    const phone = via === 'phone' ? phoneInput.trim() : '';
    const email = via === 'email' ? emailInput.trim() : '';
    if (via === 'phone' && phone.replace(/\D/g, '').length < 9) return setError('Enter your phone number.');
    if (via === 'email' && !/^\S+@\S+\.\S+$/.test(email)) return setError('Enter your email.');
    localStorage.setItem(BILLING_KEY, JSON.stringify({ phone, email }));
    setStep('starting');
    // Open the window now, while we still have the click, so popup blockers allow it.
    // Paystack's checkout cannot be shown inside a frame, so it gets its own tab; this page keeps checking.
    const win = PROVIDER === 'paystack' ? window.open('', 'lw-checkout') : null;
    try {
      const r = await api<any>('POST', '/api/payments/create', { purpose, sessionId, queueEntryId, phone: phone || undefined, email: email || undefined, region });
      sessionStorage.setItem('lw.pendingPayment', r.paymentId);
      setPaymentId(r.paymentId);
      setCheckoutUrl(r.redirectUrl);
      if (r.provider === 'paystack') {
        if (win) { win.location.href = r.redirectUrl; setInWindow(true); }
        else { window.location.assign(r.redirectUrl); return; } // popup blocked: full-page checkout, the return page finishes up
      } else if (win) win.close();
      setStep('paying');
    } catch (err) {
      win?.close();
      setStep('details');
      setError(err instanceof ApiError ? err.message : 'We could not start the payment.');
    }
  };

  // Poll the backend for the verified status.
  useEffect(() => {
    if (!paymentId) return;
    let stop = false;
    let delay = 3000;
    const tick = async () => {
      if (stop || doneRef.current) return;
      try {
        const p = await api<PaymentResult>('GET', `/api/payments/${paymentId}`);
        if (p.status === 'completed' && p.entitlementStatus === 'granted') {
          doneRef.current = true;
          sessionStorage.removeItem('lw.pendingPayment');
          onDone(p);
          return;
        }
        if (TERMINAL.includes(p.status) || p.entitlementStatus === 'failed') {
          setStep('failed');
          setError(p.status === 'completed'
            ? 'Your payment was received but could not be applied because your session had already ended. Please contact support with your payment reference.'
            : 'The payment was not completed. You have not been charged for this attempt.');
          return;
        }
      } catch { /* keep polling */ }
      delay = Math.min(delay + 1000, 6000);
      setTimeout(tick, delay);
    };
    const t = setTimeout(tick, delay);
    const onMsg = (ev: MessageEvent) => {
      if (ev.origin === window.location.origin && ev.data?.type === 'lw-payment-return') { setStep('confirming'); delay = 1000; }
    };
    window.addEventListener('message', onMsg);
    return () => { stop = true; clearTimeout(t); window.removeEventListener('message', onMsg); };
  }, [paymentId, onDone]);

  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-labelledby="co-title">
      <div className="card dialog" style={step === 'paying' || step === 'confirming' ? { width: 'min(100%, 560px)' } : undefined}>
        <button className="dialog-x" type="button" onClick={onClose} aria-label="Close">×</button>
        <h3 id="co-title">{title}</h3>
        {step === 'details' || step === 'starting' ? (
          <form onSubmit={start} className="co" noValidate>
            <p className="co-line">{explanation}</p>
            <p className="co-price">{adminFree ? 'Free' : kes(amount)}{!adminFree && region === 'world' && usdApprox ? <small> about ${usdApprox.toFixed(2)}</small> : null}</p>
            {quotedPurpose === 'world_return' && !adminFree && <p className="small muted">Your price for coming back.</p>}
            {adminFree ? <p className="small muted">You are signed in as admin, so nothing is charged.</p> : <>
              <div className="co-from">
                <label htmlFor="co-region">Paying from</label>
                <select id="co-region" value={region} onChange={(e) => setRegion(e.target.value as Region)}>
                  <option value="kenya">Kenya</option>
                  <option value="africa">Another African country</option>
                  <option value="world">Outside Africa</option>
                </select>
              </div>
              <div className="field">
                <span className="co-label" id="co-via">Send my receipt to</span>
                <div className="co-via" role="group" aria-labelledby="co-via">
                  {(['phone', 'email'] as const).map((v) => (
                    <button key={v} type="button" aria-pressed={via === v} onClick={() => { flushSync(() => { setVia(v); setError(''); }); contactRef.current?.focus(); }}>{v === 'phone' ? 'Phone number' : 'Email'}</button>
                  ))}
                </div>
                {via === 'phone' && <input ref={contactRef} key="phone" type="tel" inputMode="tel" maxLength={30} aria-label="Your phone number" placeholder={region === 'kenya' ? '07XX XXX XXX' : 'Your phone number'} value={phoneInput} onChange={(e) => { setPhoneInput(e.target.value); setError(''); }} autoComplete="tel" />}
                {via === 'email' && <input ref={contactRef} key="email" type="email" inputMode="email" maxLength={254} aria-label="Your email" placeholder="you@example.com" value={emailInput} onChange={(e) => { setEmailInput(e.target.value); setError(''); }} autoComplete="email" />}
              </div>
            </>}
            {error && <p className="alert" role="alert">{error}</p>}
            <button className="btn block" type="submit" disabled={step === 'starting'}>{step === 'starting' ? 'Opening…' : adminFree ? 'Continue' : `Pay ${kes(amount)}`}</button>
            {!adminFree && <p className="small muted center co-foot">M-Pesa, Airtel Money, Visa or Mastercard. Secured by {PROVIDER_NAME}.</p>}
          </form>
        ) : step === 'failed' ? (
          <div className="stack">
            <p className="alert" role="alert">{error}</p>
            <button className="btn" type="button" onClick={() => { setPaymentId(''); setError(''); setStep('details'); }}>Try again</button>
          </div>
        ) : (
          <div className="stack">
            {inWindow
              ? <p className="co-line">Pay in the {PROVIDER_NAME} tab that just opened, then come back here.</p>
              : <iframe title={`${PROVIDER_NAME} secure checkout`} src={checkoutUrl} style={{ width: '100%', height: 'min(70vh, 620px)', border: 0, borderRadius: 12, background: '#fff' }} />}
            <p className="muted" aria-live="polite">{step === 'confirming' ? 'Confirming your payment…' : 'Waiting for your payment…'}</p>
            <p className="small"><a href={checkoutUrl} target="lw-checkout" rel="opener">Open the payment page again</a></p>
          </div>
        )}
      </div>
    </div>
  );
}
