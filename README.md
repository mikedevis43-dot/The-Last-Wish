# The Last Wish

New Year 2026 → 2027 participation platform: World Queue and Personal Messages, paid through Pesapal, private messages dispatched at 00:00 on 1 January 2027 (Africa/Nairobi).

## Layout

- `server/` Node + Fastify + Postgres. API, payments, queue, dispatch worker, admin API. Serves the built site.
- `web/` React + TypeScript + Vite site and admin dashboard.
- `render.yaml` Render blueprint (web service + Postgres).

## Run locally

```bash
# Postgres running locally, then:
cd server && npm ci && npm run build
DATABASE_URL=postgres://... PAYMENT_PROVIDER=mock RUN_WORKER=true node dist/index.js
cd ../web && npm ci && npm run dev        # http://localhost:5173, proxies /api to :8080
```

`PAYMENT_PROVIDER=mock` simulates Pesapal for development and is refused when `NODE_ENV=production`.
Build the site with `VITE_MOCK_PAYMENTS=true` to include the simulated checkout page.

Create the first admin:

```bash
ADMIN_EMAIL=you@example.com ADMIN_NAME="Baron" ADMIN_PASSWORD='at least 12 chars' ADMIN_ROLE=owner node server/dist/scripts/createAdmin.js
```

Admin dashboard: `/admin`. Roles: owner (everything, settings, audit), operator (operations), moderator (moderation only).

## Tests

`server/test/e2e.mjs` runs 25 end-to-end checks against a running server with the mock provider: payment verification, duplicate notifications, amount mismatch, timers, word limits, multiple private messages, encryption at rest, extensions, queue turns, grace skip, returning price, 70 concurrent joins, switching, moderation, audit, dispatch timing and recipient links.

```bash
createdb lastwish_test
DATABASE_URL=...lastwish_test PORT=8099 APP_URL=http://localhost:8099 RUN_WORKER=true RATE_LIMIT_SCALE=100 node server/dist/index.js &
ADMIN_EMAIL=owner@test.local ADMIN_PASSWORD='correct horse battery' node server/dist/scripts/createAdmin.js
BASE=http://localhost:8099 node server/test/e2e.mjs
```

`server/test/security.mjs` attacks a running server (password guessing, forged cookies, other people's sessions, injection) and checks that nothing gets through. Its header says how to start the server for it.

## Admin sign-in protection

- 5 wrong attempts per address in 15 minutes, 20 per account in an hour. Browsers that signed in before have their own allowance, so attackers cannot lock the owner out.
- Two-step sign-in, password change and "sign out other devices" are in `/admin` → Security.
- Lost phone and no recovery codes: set `ADMIN_DISABLE_2FA=true` in the hosting environment, sign in, turn two-step off, then remove the variable.

## Key rules enforced by the backend

- Prices come only from server settings (integer cents). The browser never sets an amount.
- Entitlements are granted only after `GetTransactionStatus` confirms COMPLETED with matching amount, currency and reference. One entitlement per payment (unique constraint).
- Queue numbers are allocated under a Postgres advisory lock; a partial unique index allows only one called/writing entry per segment.
- Timers live in the database. Extensions add time only after confirmed payment; a short hold keeps the session open while the participant pays.
- Private message content, recipient name and contact are AES-256-GCM encrypted. Recipient links use a random token stored only as a hash (plus an encrypted copy to build the link at dispatch).
- Dispatch never runs before `private_dispatch_at`, claims jobs with `SKIP LOCKED`, retries with backoff, and never auto-retries a job that crashed mid-send.

## Environment

See `render.yaml` for every variable. `MESSAGE_ENCRYPTION_KEY` must be 32 random bytes in base64 (`openssl rand -base64 32`) and must never change after messages are saved.
