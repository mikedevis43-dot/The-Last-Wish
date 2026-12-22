import { PAYMENT_PROVIDER_NAME } from '../lib/api';
import { Link } from 'react-router-dom';
import { useChristmas } from '../lib/christmas';

export const FAQ_ITEMS: { q: string; a: string; christmas?: boolean }[] = [
  { q: 'What is The Last Wish?', a: 'A New Year site. Send someone a secret wish that opens at midnight on 1 January, or write a message to the whole world. Open from 20 December 2026 to 3 January 2027, Nairobi time.' },
  { q: 'How much does it cost?', a: 'In Kenya: KES 20, plus KES 10 for more time, to switch, or to write to the world again. Elsewhere in Africa: KES 30 and KES 15. Outside Africa: about $1 for each (charged as KES 130).' },
  { q: 'How do I pay?', a: `M-Pesa, Airtel Money, or a Visa or Mastercard from any country, on ${PAYMENT_PROVIDER_NAME}’s secure page. We never see your card or your PIN.` },
  { christmas: true, q: 'Can I send a Christmas wish?', a: 'Yes, from 20 to 26 December 2026. When you write a private message, choose Christmas. Written before Christmas, it stays sealed until midnight on 25 December (Nairobi time); written on 25 or 26 December, it is delivered right away. Same price, same golden envelope. On 25 and 26 December the World Queue also has a Christmas edition: pick the Christmas Wishes category to share a Christmas wish with the world. All Christmas options close at the end of 26 December.' },
  { q: 'When does my secret wish arrive?', a: 'At midnight on 1 January 2027, Nairobi time. We text them a private link, and email it too if you add their email. Phone networks are busy at New Year, so a few may arrive a little late. Wishes written after midnight are sent soon after you seal them.' },
  { q: 'Can anyone else read my secret wish?', a: 'No. They are encrypted, and only the person with the private link can open them.' },
  { q: 'Do I need an account?', a: 'No. This browser remembers you, so you can refresh without losing your place.' },
  { q: 'Can I tell the world more than once?', a: 'Yes. Each number is paid for separately, and everyone waits in order.' },
  { q: 'What if I miss my turn?', a: 'You can go in one minute early to get ready. Your time then starts by itself. If you have not come in by the end of your turn, it is skipped.' },
  { q: 'Can I send more than one secret wish?', a: 'Yes. Your 5 minutes cover all the wishes you write, up to 100 words each.' },
  { q: 'Will my message to the world be published?', a: 'Only if you tick the box. We review it first. Your name and country are optional.' },
  { q: 'What happens after 3 January?', a: 'Writing closes at the end of 3 January 2027, Nairobi time. The public wishes stay here to read.' },
];

/** FAQ items for right now: Christmas questions disappear after 26 December. */
export function useFaqItems() {
  const xmas = useChristmas();
  return FAQ_ITEMS.filter((f) => !f.christmas || xmas.visible);
}

export function Faq() {
  return (
    <section className="section flow">
      <div className="narrow">
        <h1 className="page-title">Questions</h1>
        {useFaqItems().map((f) => <details key={f.q}><summary>{f.q}</summary><p>{f.a}</p></details>)}
        <p style={{ marginTop: '2rem' }}>Still need help? <Link to="/contact">Contact us</Link>.</p>
      </div>
    </section>
  );
}
