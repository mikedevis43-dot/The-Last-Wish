import { PAYMENT_PROVIDER_NAME } from '../lib/api';
import { Link } from 'react-router-dom';
import { Story } from '../components/Story';
import { Choices } from '../components/Choices';
import { GoodToKnow } from '../components/GoodToKnow';
import { useChristmas } from '../lib/christmas';
import { RegionPriceTable } from '../components/RegionPrices';

const SUPPORT_EMAIL = import.meta.env.VITE_SUPPORT_EMAIL ?? 'support@thelastwish.example';

function Page({ eyebrow, title, children }: { eyebrow: string; title: string; children: React.ReactNode }) {
  return (
    <section className="section">
      <div className="narrow prose">
        <p className="eyebrow">{eyebrow}</p>
        <h1 style={{ fontSize: 'clamp(2.2rem, 6vw, 3.4rem)' }}>{title}</h1>
        {children}
      </div>
    </section>
  );
}

export function HowItWorks() {
  const xmas = useChristmas();
  return (
    <>
      <Page eyebrow="How it works" title="One world. One queue. One moment.">
        <p>The Last Wish has two experiences. Choose the one that fits what you want to say. You can switch later for KES 10.</p>
        {xmas.visible && <p>Christmas edition, 20 to 26 December: choose Christmas for any private message and it opens at midnight on 25 December 2026 (or straight away if written on 25 or 26 December). On 25 and 26 December the World Queue also has a Christmas Wishes category. Everything Christmas closes at the end of 26 December.</p>}
        <h2>The World Queue</h2>
        <p>For messages to the world, to humanity, or to someone who may never read them.</p>
        <ol>
          <li>Pay KES 20 and receive a queue number in a segment of 30 people.</li>
          <li>Segments run at the same time. Inside each segment, one person writes at a time.</li>
          <li>Watch your position and estimated wait. We can notify you when you are almost up.</li>
          <li>One minute before your turn, your writing room opens so you can get ready (choose a category and whether to publish).</li>
          <li>When the countdown ends, your 2 minutes start by themselves: 1 minute in the shared queue, then 1 private minute to finish. Up to 100 words; whatever you have written is sent when time runs out. Add 2 minutes for KES 10 whenever you need.</li>
          <li>Choose whether your message may be published. Published messages are reviewed first.</li>
        </ol>
        <h2>Personal Messages</h2>
        <p>For words meant for one person: a partner, a parent, a friend, a colleague.</p>
        <ol>
          <li>Pay KES 20 and enter your own private room. There is no queue.</li>
          <li>Open the golden envelope and add the recipient’s name and phone number (email is optional). At opening time we text them the private link, so you never have to send it yourself.</li>
          <li>Write up to 100 words and press Send. The envelope only seals once your message is safely saved.</li>
          <li>Write a new message to someone else. Your 5-minute timer keeps running; add 3 minutes for KES 10.</li>
          <li>{xmas.visible ? 'Choose when each envelope opens: Christmas (until 26 December) or midnight on 1 January 2027 (New Year), Nairobi time. At that moment we email a private link to open it.' : 'At midnight on 1 January 2027 (Nairobi time), every envelope is sent with a private link to open it.'}</li>
        </ol>
        <h2>Prices</h2>
        <RegionPriceTable />
      </Page>
      <section className="section" style={{ paddingTop: 0 }}><div className="container"><Story /></div></section>
      <section className="section" style={{ paddingTop: 0 }}><div className="container"><Choices /></div></section>
      <GoodToKnow />
    </>
  );
}

export function About() {
  return (
    <Page eyebrow="About" title="Some words should not be left unsaid">
      <p>Everyone has something they wish they could say before a year ends or when another begins. The Last Wish gives those words a place.</p>
      <p>The World Queue is the shared human experience: people from many countries taking turns to speak to everyone. Personal Messages is for the things we sometimes struggle to say to one person, sealed in a golden envelope until the new year arrives.</p>
      <p>The Last Wishes gathering runs on 30 and 31 December 2026. At midnight in Nairobi, private messages are sent and the First Wishes begin, running until 3 January 2027. The archive stays open afterwards.</p>
    </Page>
  );
}

export function Terms() {
  return (
    <Page eyebrow="Legal" title="Terms and conditions">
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
    <Page eyebrow="Legal" title="Privacy policy">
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
    <Page eyebrow="Support" title="Contact">
      <p>For help with a payment, a queue number or a private message, email <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.</p>
      <p>For payment questions, include your payment reference (it starts with LW-). Never send us your M-Pesa PIN or card details.</p>
      <p>See also the <Link to="/faq">FAQ</Link>.</p>
    </Page>
  );
}

export function NotFound() {
  return <Page eyebrow="404" title="This page drifted away"><p><Link to="/">Return home</Link></p></Page>;
}
