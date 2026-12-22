import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import { isIP } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { AppError } from './errors.js';
import { logSystem } from './db.js';
import { publicRoutes } from './routes/public.js';
import { adminRoutes } from './routes/admin.js';

/** Recipient links are secret: whoever has one can read the message, so they must never reach the server logs. */
const redactUrl = (url: string) => url.replace(/(\/open\/|\/recipient-messages\/)[^/?#]+/g, '$1[hidden]');

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "frame-src 'self' https://pay.pesapal.com https://cybqa.pesapal.com", // Pesapal's checkout frame; Paystack opens its own tab
  "frame-ancestors 'self'", // our payment return page loads inside the checkout frame
  "form-action 'self'",
  "base-uri 'none'",
  "object-src 'none'",
].join('; ');

export async function buildApp() {
  const app = Fastify({
    logger: {
      level: process.env.LOG_LEVEL ?? 'info',
      serializers: { req: (req) => ({ method: req.method, url: redactUrl(req.url), remoteAddress: req.ip }) },
    },
    trustProxy: true,
    bodyLimit: 64 * 1024,
  });

  // X-Forwarded-For can be made up by the visitor. Render sits behind Cloudflare, which always overwrites
  // CF-Connecting-IP with the real address, so rate limits and sign-in protection use that there.
  if (process.env.RENDER) {
    app.addHook('onRequest', async (req) => {
      const real = req.headers['cf-connecting-ip'];
      if (typeof real === 'string' && isIP(real)) Object.defineProperty(req, 'ip', { value: real });
    });
  }

  await app.register(cookie);
  await app.register(rateLimit, { global: true, max: Math.ceil(300 * Number(process.env.RATE_LIMIT_SCALE ?? 3)), timeWindow: '1 minute' });

  app.addHook('onSend', async (req, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('X-Frame-Options', 'SAMEORIGIN'); // same rule as frame-ancestors, for older browsers
    reply.header('Content-Security-Policy', CSP);
    reply.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (config.isProd) reply.header('Strict-Transport-Security', 'max-age=31536000');
    if (req.url.startsWith('/api/')) reply.header('Cache-Control', 'no-store');
  });

  app.setErrorHandler(async (err: any, req, reply) => {
    if (err instanceof AppError) return reply.status(err.status).send({ error: err.message, code: err.code });
    if (err.statusCode === 429) return reply.status(429).send({ error: 'Too many requests. Please wait a moment.', code: 'rate_limited' });
    if (err.validation || err.statusCode === 400 || err.code === '22P02') return reply.status(400).send({ error: 'Invalid request.', code: 'invalid_input' });
    // Other malformed requests (too large, wrong content type) are the caller's fault: answer, but do not fill the event log.
    if (err.statusCode >= 400 && err.statusCode < 500) return reply.status(err.statusCode).send({ error: 'Invalid request.', code: 'invalid_input' });
    await logSystem('error', 'http', `${req.method} ${redactUrl(req.url.split('?')[0])}: ${err.message}`);
    return reply.status(500).send({ error: err.message?.startsWith('We could not') ? err.message : 'Something went wrong on our side. Please try again.', code: 'server_error' });
  });

  await app.register(publicRoutes);
  await app.register(adminRoutes);

  // Serve the built frontend (single service on Render).
  const webDist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../web/dist');
  if (existsSync(webDist)) {
    await app.register(fastifyStatic, { root: webDist, wildcard: false, index: false, maxAge: '7d', immutable: true });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/')) return reply.status(404).send({ error: 'Not found', code: 'not_found' });
      if (req.url.startsWith('/open/')) reply.header('X-Robots-Tag', 'noindex');
      reply.header('Cache-Control', 'no-cache');
      return reply.type('text/html').sendFile('index.html', { maxAge: 0, immutable: false });
    });
  } else {
    app.setNotFoundHandler((req, reply) => reply.status(404).send({ error: 'Not found', code: 'not_found' }));
  }
  return app;
}
