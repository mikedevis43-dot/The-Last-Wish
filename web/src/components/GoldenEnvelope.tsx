import { useEffect, useRef, useState } from 'react';
import './envelope.css';
import { api, ApiError, countWords, newRequestId } from '../lib/api';
import { usePrefersReducedMotion, useServer, formatNairobi } from '../lib/server';
import { useChristmas } from '../lib/christmas';

type Phase = 'closed' | 'opening' | 'open' | 'saving' | 'sealing' | 'sealed';

interface Props {
  sessionId: string;
  disabled: boolean; // session not live
  onSaved: (m: { messageId: string; recipientName: string; scheduledDispatchAt: string; whatsappUrl?: string | null }) => void;
}

const DRAFT_KEY = (sid: string) => `lw.draft.personal.${sid}`;

export function GoldenEnvelope({ sessionId, disabled, onSaved }: Props) {
  const { settings } = useServer();
  const xmas = useChristmas(5000);
  const christmasOpen = xmas.personalOpen;
  const limit = settings?.wordLimit ?? 100;
  const reduced = usePrefersReducedMotion();
  const [phase, setPhase] = useState<Phase>('closed');
  const [recipientName, setRecipientName] = useState('');
  const [teaser, setTeaser] = useState('');
  const [occasion, setOccasion] = useState<'christmas' | 'newyear'>('newyear');
  const when = occasion === 'christmas' && christmasOpen ? 'christmas' : 'newyear';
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
        setRecipientName(j.recipientName ?? ''); setTeaser(j.teaser ?? ''); setContact(j.contact ?? '');
        setMessage(j.message ?? ''); setSenderName(j.senderName ?? '');
        if (j.recipientName || j.message) setPhase('open');
      } catch { /* ignore */ }
    }
  }, [sessionId]);
  useEffect(() => {
    if (phase === 'open' || phase === 'saving') {
      localStorage.setItem(DRAFT_KEY(sessionId), JSON.stringify({ recipientName, teaser, contact, message, senderName }));
    }
  }, [recipientName, teaser, contact, message, senderName, phase, sessionId]);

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
    if (!contact.trim()) return setError('Enter their email address.');
    if (words === 0) return setError('Write your message first.');
    if (words > limit) return setError(`Your message is ${words} words. The limit is ${limit}.`);
    setPhase('saving');
    try {
      const r = await api<any>('POST', '/api/personal-messages/save', {
        sessionId, recipientName, contactType: 'email', contact, teaserWhatsapp: teaser.trim() || undefined, occasion: when, message, senderName: senderName || undefined, clientRequestId: requestId.current,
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
    setRecipientName(''); setContact(''); setTeaser(''); setMessage(''); setError(''); setSaved(null);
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
            <label htmlFor="rcontact">Their email address</label>
            <input id="rcontact" type="email" inputMode="email" placeholder="name@example.com" value={contact} maxLength={254}
              onChange={(e) => setContact(e.target.value)} autoComplete="off" required />
          </div>
          <div className="field">
            <label htmlFor="rteaser">Their WhatsApp number (optional)</label>
            <input id="rteaser" type="tel" inputMode="tel" placeholder="+254 7XX XXX XXX" value={teaser} maxLength={40}
              onChange={(e) => setTeaser(e.target.value)} autoComplete="off" aria-describedby="rteaser-help" />
            <span id="rteaser-help" className="small" style={{ color: '#6b5a3a' }}>Add it to send them a teaser on WhatsApp now: a sealed envelope with a countdown to midnight.</span>
          </div>
          {christmasOpen && (
            <div className="field">
              <span id="occ-label" style={{ display: 'block', fontSize: '0.82rem', color: '#6b5a3a', marginBottom: '0.35rem' }}>When should it open?</span>
              <div className="segmented" role="group" aria-labelledby="occ-label">
                <button type="button" aria-pressed={when === 'christmas'} onClick={() => setOccasion('christmas')}>{xmas.beforeChristmas ? 'Christmas · 25 Dec' : 'Christmas · now'}</button>
                <button type="button" aria-pressed={when === 'newyear'} onClick={() => setOccasion('newyear')}>New Year · 1 Jan</button>
              </div>
            </div>
          )}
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
            {when === 'christmas' && !xmas.beforeChristmas ? 'Private. It is Christmas, so we email it right away. Delivery times depend on email networks.' : `Private. We email it at midnight on ${when === 'christmas' ? '25 December 2026' : '1 January 2027'} (Nairobi time). Delivery times depend on email networks.`}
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
              <a className="btn" href={saved.whatsappUrl} target="_blank" rel="noopener noreferrer">Send the teaser on WhatsApp</a>
              <p className="small muted">{Date.parse(saved.when) > Date.now() + 60_000 ? <>WhatsApp opens with a teaser ready to send to {recipientName}: a sealed envelope that opens at midnight. The full message is also emailed to them at midnight.</> : <>WhatsApp opens with a message ready to send to {recipientName}, with the link to their wish. It is also on its way to their email.</>} You can find this button later in My messages.</p>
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
