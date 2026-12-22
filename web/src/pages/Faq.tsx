import { PAYMENT_PROVIDER_NAME } from '../lib/api';
import { Link } from 'react-router-dom';
import { useChristmas } from '../lib/christmas';

export const FAQ_ITEMS: { q: string; a: string; christmas?: boolean }[] = [
  { q: 'What is The Last Wish?', a: 'A New Year event where you can write a message to the world through the World Queue, or private messages to specific people through Personal Messages. It runs from 20 December 2026 to 3 January 2027, Nairobi time.' },
  { q: 'How much does it cost?', a: 'World Queue entry is KES 20 for 2 minutes of writing (1 shared minute in the queue plus 1 private minute) and 100 words. Personal Messages is KES 20 for 5 minutes, with up to 100 words per message. Extensions are KES 10 (2 more minutes in the World Queue, 3 more in Personal Messages). Switching between experiences costs KES 10, and joining another World Queue segment after finishing a turn costs KES 10. These are the prices in Kenya. From another African country, entry is KES 30 and the extras KES 15. From outside Africa, everything is about $1 (charged as KES 130; your bank converts it).' },
  { q: 'How do I pay?', a: `Through ${PAYMENT_PROVIDER_NAME}’s secure checkout, using M-Pesa, Airtel Money, or a Visa or Mastercard card from any country (prices are in Kenyan shillings and your bank converts them). We never see your card or M-Pesa PIN. Access is only unlocked after ${PAYMENT_PROVIDER_NAME} confirms the payment to our server.` },
  { christmas: true, q: 'Can I send a Christmas wish?', a: 'Yes, from 20 to 26 December 2026. When you write a private message, choose Christmas. Written before Christmas, it stays sealed until midnight on 25 December (Nairobi time); written on 25 or 26 December, it is delivered right away. Same price, same golden envelope. On 25 and 26 December the World Queue also has a Christmas edition: pick the Christmas Wishes category to share a Christmas wish with the world. All Christmas options close at the end of 26 December.' },
  { q: 'When are private messages delivered?', a: 'Private messages are scheduled for 00:00 on 1 January 2027, Nairobi time. The Last Wish texts the recipient the private link by SMS, and emails it too if you add their email, so you never have to send it yourself. Phone and email networks can add delays, so a few may arrive a little after midnight. Messages written after midnight are sent shortly after they are saved.' },
  { q: 'Will my private messages ever be public?', a: 'No. Private messages never appear in the public stream, archive or moderation tools. They are encrypted when stored and the recipient opens them with a private link.' },
  { q: 'Do I need an account or a verification code?', a: 'No. There are no accounts, no OTP codes and no phone verification. Your browser keeps an anonymous reference so you can refresh without losing your place.' },
  { q: 'Can I book more than one queue number?', a: 'Yes. Each number is paid separately. There is no fast-track or VIP: everyone waits in order.' },
  { q: 'What if I miss my turn?', a: 'Your writing room opens one minute before your turn, so you can get ready. Your time then starts by itself, whether or not you have entered. If you do not enter before your turn ends, it is skipped and the queue moves on.' },
  { q: 'Does writing another private message restart my timer?', a: 'No. Your 5 minutes keep running across all the messages you write in that session.' },
  { q: 'Will my World Queue message be published?', a: 'Only if you tick the consent box. Consented messages are reviewed before they appear. You can choose a display name and whether to show your country.' },
  { q: 'What happens after 3 January?', a: 'Submissions close at 23:59:59 on 3 January 2027, Nairobi time. The website and the public archive stay open.' },
];

/** FAQ items for right now: Christmas questions disappear after 26 December. */
export function useFaqItems() {
  const xmas = useChristmas();
  return FAQ_ITEMS.filter((f) => !f.christmas || xmas.visible);
}

export function Faq() {
  return (
    <section className="section">
      <div className="narrow">
        <p className="eyebrow">Questions</p>
        <h1 style={{ fontSize: 'clamp(2.2rem, 6vw, 3.4rem)' }}>Frequently asked questions</h1>
        {useFaqItems().map((f) => <details key={f.q}><summary>{f.q}</summary><p>{f.a}</p></details>)}
        <p style={{ marginTop: '2rem' }}>Still need help? <Link to="/contact">Contact us</Link>.</p>
      </div>
    </section>
  );
}
