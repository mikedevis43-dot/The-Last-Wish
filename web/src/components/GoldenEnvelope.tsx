import { useEffect, useRef, useState } from 'react';
import './envelope.css';
import { api, ApiError, countWords, newRequestId } from '../lib/api';
import { usePrefersReducedMotion, useServer, formatNairobi } from '../lib/server';

type Phase = 'closed' | 'opening' | 'open' | 'saving' | 'sealing' | 'sealed';

interface Props {
  sessionId: string;
  disabled: boolean; // session not live
  onSaved: (m: { messageId: string; recipientName: string; scheduledDispatchAt: string; whatsappUrl?: string | null }) => void;
}

const DRAFT_KEY = (sid: string) => `lw.draft.personal.${sid}`;

export function GoldenEnvelope({ sessionId, disabled, onSaved }: Props) {
  const { settings } = useServer();
  const limit = settings?.wordLimit ?? 100;
  const reduced = usePrefersReducedMotion();
  const [phase, setPhase] = useState<Phase>('closed');
  const [recipientName, setRecipientName] = useState('');
  const [contactType, setContactType] = useState<'email' | 'whatsapp'>('email');
  const [contact, setContact] = useState('');
  const [message, setMessage] = useState('');
  const [senderName, setSenderName] = useState('');
  const [error, setError] = useState('');
  const [saved, setSaved] = useState<{ when: string; whatsappUrl?: string | null } | null>(null);
  const requestId = useRef(newRequestId());
  const nameRef = useRef<HTMLInputElement>(null);

  // Preserve an unsent draft across refreshes.
  useEffect(() => {
    const d = localStorage.getItem(DRAFT_KEY(sessionId));
    if (d) {
      try {
        const j = JSON.parse(d);
        setRecipientName(j.recipientName ?? ''); setContactType(j.contactType === 'whatsapp' ? 'whatsapp' : 'email'); setContact(j.contact ?? '');
        setMessage(j.message ?? ''); setSenderName(j.senderName ?? '');
        if (j.recipientName || j.message) setPhase('open');
      } catch { /* ignore */ }
    }
  }, [sessionId]);
  useEffect(() => {
    if (phase === 'open' || phase === 'saving') {
      localStorage.setItem(DRAFT_KEY(sessionId), JSON.stringify({ recipientName, contactType, contact, message, senderName }));
    }
  }, [recipientName, contactType, contact, message, senderName, phase, sessionId]);

  const words = countWords(message);

  const open = () => {
    if (disabled || phase !== 'closed') return;
    setPhase(reduced ? 'open' : 'opening');
    if (!reduced) setTimeout(() => setPhase('open'), 1300);
  };
  useEffect(() => { if (phase === 'open') nameRef.current?.focus(); }, [phase]);

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!recipientName.trim()) return setError('Enter the recipient’s name.');
    if (!contact.trim()) return setError(contactType === 'email' ? 'Enter their email address.' : 'Enter their WhatsApp number.');
    if (words === 0) return setError('Write your message first.');
    if (words > limit) return setError(`Your message is ${words} words. The limit is ${limit}.`);
    setPhase('saving');
    try {
      const r = await api<any>('POST', '/api/personal-messages/save', {
        sessionId, recipientName, contactType, contact, message, senderName: senderName || undefined, clientRequestId: requestId.current,
      });
      // Only now, after the backend has confirmed the save, do we seal the envelope.
      localStorage.removeItem(DRAFT_KEY(sessionId));
      setSaved({ when: r.scheduledDispatchAt, whatsappUrl: r.whatsappUrl });
      setPhase(reduced ? 'sealed' : 'sealing');
      if (!reduced) setTimeout(() => setPhase('sealed'), 2400);
      onSaved({ messageId: r.messageId, recipientName, scheduledDispatchAt: r.scheduledDispatchAt, whatsappUrl: r.whatsappUrl });
    } catch (err) {
      setPhase('open');
      setError(err instanceof ApiError ? err.message : 'Your message was not saved. Please try again.');
    }
  };

  const writeAnother = () => {
    setRecipientName(''); setContact(''); setContactType('email'); setMessage(''); setError(''); setSaved(null);
    requestId.current = newRequestId();
    setPhase('closed');
  };

  const envClass = `env-wrap ${phase === 'saving' ? 'open' : phase}`;
  const showForm = phase === 'open' || phase === 'saving';

  return (
    <div>
      {!showForm && (
        <div className={envClass}>
          <button
            type="button" className="envelope" onClick={open} disabled={disabled && phase === 'closed'}
            aria-label={phase === 'closed' ? 'Open the golden envelope to write a message' : 'Golden envelope'}
          >
            <span className="letter" aria-hidden="true" />
            <span className="pocket" aria-hidden="true" />
            <span className="flap" aria-hidden="true" />
            <span className="seal" aria-hidden="true">W</span>
          </button>
          {phase === 'closed' && <p className="env-hint">{disabled ? 'Your writing time has ended.' : 'Tap the envelope to open it.'}</p>}
        </div>
      )}

      {showForm && (
        <form className="paper" onSubmit={send} noValidate aria-busy={phase === 'saving'}>
          <div className="field">
            <label htmlFor="rname">To (recipient’s name)</label>
            <input id="rname" ref={nameRef} type="text" value={recipientName} maxLength={80} onChange={(e) => setRecipientName(e.target.value)} autoComplete="off" required />
          </div>
          <div className="field">
            <span id="ctype-label" style={{ display: 'block', fontSize: '0.82rem', color: '#6b5a3a', marginBottom: '0.35rem' }}>Deliver by</span>
            <div className="segmented" role="group" aria-labelledby="ctype-label">
              <button type="button" aria-pressed={contactType === 'email'} onClick={() => setContactType('email')}>Email</button>
              <button type="button" aria-pressed={contactType === 'whatsapp'} onClick={() => setContactType('whatsapp')}>WhatsApp</button>
            </div>
          </div>
          <div className="field">
            <label htmlFor="rcontact">{contactType === 'email' ? 'Their email address' : 'Their WhatsApp number'}</label>
            <input id="rcontact" type={contactType === 'email' ? 'email' : 'tel'} inputMode={contactType === 'email' ? 'email' : 'tel'}
              placeholder={contactType === 'email' ? 'name@example.com' : '+254 7XX XXX XXX'} value={contact} maxLength={254}
              onChange={(e) => setContact(e.target.value)} autoComplete="off" required />
          </div>
          <div className="field">
            <label htmlFor="msg">Your message</label>
            <textarea id="msg" value={message} onChange={(e) => setMessage(e.target.value)} aria-describedby="wc" required />
            <div id="wc" className={`wordcount ${words > limit ? 'over' : ''}`} aria-live="polite">{words} / {limit} words</div>
          </div>
          <div className="field">
            <label htmlFor="sname">Sign it as (optional)</label>
            <input id="sname" type="text" value={senderName} maxLength={60} onChange={(e) => setSenderName(e.target.value)} placeholder="Leave blank to stay anonymous" />
          </div>
          {error && <p className="alert" role="alert">{error}</p>}
          <button className="btn block" type="submit" disabled={phase === 'saving' || disabled || words > limit}>
            {phase === 'saving' ? 'Sealing…' : 'Send'}
          </button>
          <p className="small" style={{ color: '#6b5a3a', marginTop: '0.8rem' }}>
            {contactType === 'email'
              ? 'Private. We email it at midnight on 1 January 2027 (Nairobi time). Delivery times depend on email networks.'
              : 'Private. After you save it, you send them the sealed link on WhatsApp yourself. It opens at midnight on 1 January 2027 (Nairobi time).'}
          </p>
        </form>
      )}

      {(phase === 'sealing' || phase === 'sealed') && saved && (
        <div className="stack center" style={{ marginTop: '1.5rem' }} aria-live="polite">
          <p className="success" role="status">
            Sealed and saved for {recipientName}. Scheduled for {formatNairobi(saved.when)} (Nairobi time).
          </p>
          {saved.whatsappUrl && (
            <div className="stack center">
              <a className="btn" href={saved.whatsappUrl} target="_blank" rel="noopener noreferrer">Send the link on WhatsApp</a>
              <p className="small muted">WhatsApp opens with the sealed link ready to send to {recipientName}. It opens for them at midnight. You can also find this button later in My messages.</p>
            </div>
          )}
          {phase === 'sealed' && !disabled && (
            <button className="btn" type="button" onClick={writeAnother}>Write a new message</button>
          )}
          <p className="small muted">Your session timer keeps running while you write more messages.</p>
        </div>
      )}
    </div>
  );
}
