import { PAYMENT_PROVIDER_NAME } from '../lib/api';
import { Link } from 'react-router-dom';
import { RegionPriceTable } from '../components/RegionPrices';

const SUPPORT_EMAIL = import.meta.env.VITE_SUPPORT_EMAIL ?? 'support@thelastwish.example';

function Page({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="section flow">
      <div className="narrow prose">
        <h1 className="page-title">{title}</h1>
        {children}
      </div>
    </section>
  );
}

export function HowItWorks() {
  return (
    <section className="section flow">
      <div className="narrow">
        <h1 className="page-title center">How it works</h1>
        <div className="how">
          <h2>Send a secret wish</h2>
          <ol className="steps">
            <li>Pay. Your 5 minutes start when you begin writing.</li>
            <li>Open the envelope, add their name and phone number, and write your wish.</li>
            <li>At midnight on 1 January, Nairobi time, we send it to them.</li>
          </ol>
          <Link className="btn" to="/begin?choose=personal">Send a secret wish</Link>
        </div>
        <div className="how">
          <h2>Tell the world</h2>
          <ol className="steps">
            <li>Pay and get your number in the World Queue.</li>
            <li>When your turn comes, write for 2 minutes.</li>
            <li>Choose whether everyone can read it on the site.</li>
          </ol>
          <Link className="btn ghost" to="/begin?choose=world">Tell the world</Link>
        </div>
        <div className="how">
          <h2>Prices</h2>
          <RegionPriceTable />
        </div>
        <p className="center"><Link to="/faq">More questions</Link></p>
      </div>
    </section>
  );
}

export function About() {
  return (
    <Page title="Some words should not be left unsaid">
      <p>Everyone has something they wish they had said before the year ended. The Last Wish gives those words a place: in one person’s hands at midnight, or in front of the whole world.</p>
      <p>It runs from 20 December 2026 to 3 January 2027, Nairobi time. The public wishes stay here to read afterwards.</p>
    </Page>
  );
}

export function Terms() {
  return (
    <Page title="Terms and conditions">
      <p className="notice">Draft for review by the organiser before launch.</p>
      <h2>The service</h2>
      <p>The Last Wish lets you buy timed writing sessions: a turn in the World Queue or a Personal Messages room. Prices are shown in Kenyan Shillings before you pay and depend on where you say you are paying from: Kenya, the rest of Africa, or outside Africa.</p>
      <h2>Payments</h2>
      <p>Payments are processed by {PAYMENT_PROVIDER_NAME}. A session, queue number, extension or switch is only granted after {PAYMENT_PROVIDER_NAME} confirms your payment to us. Unused time is not refunded or transferred, including when you switch experiences. If a confirmed payment cannot be applied (for example, an extension confirmed after your session ended), contact us with your payment reference.</p>
      <h2>Queue</h2>
      <p>Queue numbers are allocated in order by our server. Waiting times are estimates. If you do not enter your writing room before your turn ends, your turn is skipped.</p>
      <h2>Your content</h2>
      <p>You are responsible for what you write. Do not write anything unlawful, threatening, hateful or harassing, or anything that shares another person’s private information. Public messages are reviewed and may be rejected or removed. Private messages are delivered to the contact you provide; make sure it is correct.</p>
      <h2>Delivery</h2>
      <p>Private messages are scheduled for 00:00 on 25 December 2026 or 00:00 on 1 January 2027, Africa/Nairobi time, as the sender chooses. We send the private link by SMS, and by email if one is given. SMS and email networks may delay delivery, and we cannot guarantee delivery to every number or address.</p>
      <h2>Contact</h2>
      <p>Questions: <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.</p>
    </Page>
  );
}

export function Privacy() {
  return (
    <Page title="Privacy policy">
      <p className="notice">Draft for review by the organiser before launch.</p>
      <h2>What we collect</h2>
      <ul>
        <li>An anonymous participant reference stored in your browser. No account, name or verification is required.</li>
        <li>For private messages: the recipient’s name, their phone number, an optional email address, your message and an optional signature. These are encrypted when stored.</li>
        <li>For World Queue messages: your message, the category, and only if you choose, a display name and country.</li>
        <li>For payments: the amount, purpose, status and {PAYMENT_PROVIDER_NAME} references. The phone number or email you enter at checkout is passed to {PAYMENT_PROVIDER_NAME} for your receipt and is not stored by us.</li>
      </ul>
      <h2>How we use it</h2>
      <p>To run your session and the queue, to deliver your private messages at the new year, to publish World Queue messages you agreed to share after review, and to keep financial records.</p>
      <h2>Who sees it</h2>
      <p>Private messages are only shown to the person who holds the private link (sent by SMS and, if given, by email). They are never published. Operators can see delivery status for support, but not message content in their dashboards. We share data with our payment provider and our SMS and email providers (delivery) only as needed.</p>
      <h2>Retention</h2>
      <p>Private messages are kept until delivered and then for a limited period so recipients can reopen them. Approved public messages stay in the archive. Payment records are kept as required by law.</p>
      <h2>Contact</h2>
      <p>To ask about or remove your data, email <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.</p>
    </Page>
  );
}

export function Contact() {
  return (
    <Page title="Contact">
      <p>For help with a payment, a queue number or a private message, email <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.</p>
      <p>For payment questions, include your payment reference (it starts with LW-). Never send us your M-Pesa PIN or card details.</p>
      <p>See also the <Link to="/faq">FAQ</Link>.</p>
    </Page>
  );
}

export function NotFound() {
  return <Page title="This page drifted away"><p><Link to="/">Return home</Link></p></Page>;
}
