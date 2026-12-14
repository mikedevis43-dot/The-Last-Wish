import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AppError } from './errors.js';
import { logSystem } from './db.js';
import { publicRoutes } from './routes/public.js';
import { adminRoutes } from './routes/admin.js';

export async function buildApp() {
  const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? 'info' }, trustProxy: true, bodyLimit: 64 * 1024 });

  await app.register(cookie);
  await app.register(rateLimit, { global: true, max: Math.ceil(300 * Number(process.env.RATE_LIMIT_SCALE ?? 3)), timeWindow: '1 minute' });

  app.addHook('onSend', async (req, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('X-Frame-Options', 'SAMEORIGIN'); // our payment return page loads inside the checkout frame
    if (req.url.startsWith('/api/')) reply.header('Cache-Control', 'no-store');
  });

  app.setErrorHandler(async (err: any, req, reply) => {
    if (err instanceof AppError) return reply.status(err.status).send({ error: err.message, code: err.code });
    if (err.statusCode === 429) return reply.status(429).send({ error: 'Too many requests. Please wait a moment.', code: 'rate_limited' });
    if (err.validation || err.statusCode === 400) return reply.status(400).send({ error: 'Invalid request.', code: 'invalid_input' });
    await logSystem('error', 'http', `${req.method} ${req.url.split('?')[0]}: ${err.message}`);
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
