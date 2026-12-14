import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Routes, Route } from 'react-router-dom';
import '@fontsource/cormorant-garamond/400.css';
import '@fontsource/cormorant-garamond/500.css';
import '@fontsource/cormorant-garamond/400-italic.css';
import '@fontsource/inter/400.css';
import '@fontsource/inter/600.css';
import './styles.css';
import { ServerProvider } from './lib/server';
import { Layout } from './components/Layout';
import { Home } from './pages/Home';
import { Begin } from './pages/Begin';
import { QueueRoom } from './pages/QueueRoom';
import { PersonalRoom } from './pages/PersonalRoom';
import { PaymentReturn, Wishes, MyMessages, OpenMessage, DevMockCheckout } from './pages/Misc';
import { Faq } from './pages/Faq';
import { HowItWorks, About, Terms, Privacy, Contact, NotFound } from './pages/Static';
import { Admin } from './admin/Admin';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ServerProvider>
      <BrowserRouter>
        <Layout>
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/how-it-works" element={<HowItWorks />} />
            <Route path="/begin" element={<Begin />} />
            <Route path="/queue/:entryId" element={<QueueRoom />} />
            <Route path="/room/:sessionId" element={<PersonalRoom />} />
            <Route path="/payment/return" element={<PaymentReturn />} />
            <Route path="/wishes" element={<Wishes />} />
            <Route path="/archive" element={<Wishes archive />} />
            <Route path="/my" element={<MyMessages />} />
            <Route path="/open/:token" element={<OpenMessage />} />
            <Route path="/faq" element={<Faq />} />
            <Route path="/about" element={<About />} />
            <Route path="/terms" element={<Terms />} />
            <Route path="/privacy" element={<Privacy />} />
            <Route path="/contact" element={<Contact />} />
            <Route path="/admin" element={<Admin />} />
            {import.meta.env.DEV || import.meta.env.VITE_MOCK_PAYMENTS === 'true' ? <Route path="/dev/mock-checkout" element={<DevMockCheckout />} /> : null}
            <Route path="*" element={<NotFound />} />
          </Routes>
        </Layout>
      </BrowserRouter>
    </ServerProvider>
  </StrictMode>,
);
