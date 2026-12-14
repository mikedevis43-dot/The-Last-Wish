-- The Last Wish: initial schema
-- Money is stored as integer minor units (KES cents). 20 KES = 2000.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE settings (
  key         text PRIMARY KEY,
  value       jsonb NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE participants (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reference_hash         text NOT NULL UNIQUE, -- sha256 of the secret browser reference
  status                 text NOT NULL DEFAULT 'active',
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now()
);

-- Writing sessions. 'ready' = paid but not started yet; the timer starts when the room is opened.
CREATE TABLE sessions (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  participant_id          uuid NOT NULL REFERENCES participants(id),
  session_type            text NOT NULL CHECK (session_type IN ('world','personal')),
  status                  text NOT NULL CHECK (status IN ('ready','active','finished','expired','cancelled','terminated')),
  base_seconds            integer NOT NULL,
  started_at              timestamptz,
  expires_at              timestamptz,
  extension_hold_until    timestamptz, -- an extension checkout is in progress; do not finalise before this
  queue_entry_id          uuid,
  source_payment_id       uuid,
  ended_at                timestamptz,
  end_reason              text,
  created_at              timestamptz NOT NULL DEFAULT now(),
  updated_at              timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sessions_participant_idx ON sessions(participant_id);
CREATE INDEX sessions_active_idx ON sessions(status, expires_at) WHERE status = 'active';

CREATE TABLE world_queue_segments (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  segment_number         integer NOT NULL UNIQUE,
  capacity               integer NOT NULL,
  allocated              integer NOT NULL DEFAULT 0,
  active_queue_entry_id  uuid,
  status                 text NOT NULL DEFAULT 'open' CHECK (status IN ('open','full','paused','closed')),
  paused_reason          text,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE world_queue_entries (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  participant_id    uuid NOT NULL REFERENCES participants(id),
  segment_id        uuid NOT NULL REFERENCES world_queue_segments(id),
  queue_number      bigint NOT NULL UNIQUE,
  position_in_segment integer NOT NULL,
  status            text NOT NULL CHECK (status IN ('waiting','called','writing','completed','skipped','cancelled')),
  payment_id        uuid,
  joined_at         timestamptz NOT NULL DEFAULT now(),
  called_at         timestamptz,
  grace_expires_at  timestamptz,
  entered_at        timestamptz,
  completed_at      timestamptz,
  skipped_at        timestamptz,
  cancelled_at      timestamptz,
  session_id        uuid REFERENCES sessions(id),
  UNIQUE (segment_id, position_in_segment)
);
CREATE INDEX wqe_segment_status_idx ON world_queue_entries(segment_id, status, position_in_segment);
CREATE INDEX wqe_participant_idx ON world_queue_entries(participant_id);
-- One active (called or writing) entry per segment, enforced by the database.
CREATE UNIQUE INDEX wqe_one_active_per_segment ON world_queue_entries(segment_id) WHERE status IN ('called','writing');

CREATE SEQUENCE world_queue_number_seq START 1;

CREATE TABLE payments (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  participant_id        uuid NOT NULL REFERENCES participants(id),
  merchant_reference    text NOT NULL UNIQUE,
  provider              text NOT NULL,
  provider_reference    text, -- Pesapal order_tracking_id
  provider_confirmation text, -- Pesapal confirmation_code
  payment_method        text,
  purpose               text NOT NULL CHECK (purpose IN ('world_entry','world_return','personal_entry','world_extension','personal_extension','switch_to_world','switch_to_personal')),
  amount_minor          integer NOT NULL CHECK (amount_minor > 0),
  currency              text NOT NULL DEFAULT 'KES',
  status                text NOT NULL CHECK (status IN ('created','pending','completed','failed','cancelled','reversed','invalid','mismatch')),
  status_detail         text,
  session_id            uuid REFERENCES sessions(id),
  queue_entry_id        uuid REFERENCES world_queue_entries(id),
  entitlement_status    text NOT NULL DEFAULT 'none' CHECK (entitlement_status IN ('none','granted','not_applicable','failed')),
  redirect_url          text,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  confirmed_at          timestamptz,
  last_checked_at       timestamptz
);
CREATE INDEX payments_participant_idx ON payments(participant_id);
CREATE INDEX payments_status_idx ON payments(status, created_at);
CREATE UNIQUE INDEX payments_provider_ref_idx ON payments(provider, provider_reference) WHERE provider_reference IS NOT NULL;

CREATE TABLE payment_events (
  id            bigserial PRIMARY KEY,
  payment_id    uuid REFERENCES payments(id),
  source        text NOT NULL, -- ipn, callback, poll, admin, create
  detail        jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX payment_events_payment_idx ON payment_events(payment_id);

-- Exactly one entitlement per payment (UNIQUE) makes double-granting impossible.
CREATE TABLE payment_entitlements (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id        uuid NOT NULL UNIQUE REFERENCES payments(id),
  participant_id    uuid NOT NULL REFERENCES participants(id),
  entitlement_type  text NOT NULL,
  duration_seconds  integer,
  status            text NOT NULL DEFAULT 'granted',
  granted_at        timestamptz NOT NULL DEFAULT now(),
  consumed_at       timestamptz,
  session_id        uuid REFERENCES sessions(id),
  queue_entry_id    uuid REFERENCES world_queue_entries(id),
  manual_reason     text,
  granted_by_admin  uuid
);

CREATE TABLE message_extensions (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id      uuid NOT NULL REFERENCES sessions(id),
  participant_id  uuid NOT NULL REFERENCES participants(id),
  payment_id      uuid NOT NULL UNIQUE REFERENCES payments(id),
  extension_type  text NOT NULL,
  added_seconds   integer NOT NULL,
  previous_expires_at timestamptz,
  new_expires_at  timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE experience_switches (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  participant_id    uuid NOT NULL REFERENCES participants(id),
  payment_id        uuid NOT NULL UNIQUE REFERENCES payments(id),
  from_session_id   uuid REFERENCES sessions(id),
  to_type           text NOT NULL,
  forfeited_seconds integer,
  created_at        timestamptz NOT NULL DEFAULT now()
);

-- Private messages. Content and recipient contact are AES-256-GCM encrypted by the app.
CREATE TABLE personal_messages (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  participant_id         uuid NOT NULL REFERENCES participants(id),
  session_id             uuid NOT NULL REFERENCES sessions(id),
  recipient_name_enc     text NOT NULL,
  recipient_contact_type text NOT NULL CHECK (recipient_contact_type IN ('email','phone')),
  recipient_contact_enc  text NOT NULL,
  message_enc            text NOT NULL,
  sender_name_enc        text,
  word_count             integer NOT NULL,
  status                 text NOT NULL DEFAULT 'saved',
  dispatch_status        text NOT NULL DEFAULT 'scheduled',
  scheduled_dispatch_at  timestamptz NOT NULL,
  open_token_hash        text NOT NULL UNIQUE,
  open_token_enc         text NOT NULL, -- needed to build the recipient link at dispatch time
  client_request_id      text,
  saved_at               timestamptz NOT NULL DEFAULT now(),
  sent_at                timestamptz,
  delivered_at           timestamptz,
  opened_at              timestamptz,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  UNIQUE (session_id, client_request_id)
);
CREATE INDEX pm_participant_idx ON personal_messages(participant_id);

CREATE TABLE dispatch_jobs (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id         uuid NOT NULL UNIQUE REFERENCES personal_messages(id),
  channel            text NOT NULL CHECK (channel IN ('email','sms')),
  scheduled_at       timestamptz NOT NULL,
  status             text NOT NULL CHECK (status IN ('scheduled','processing','retry','sent_to_provider','delivered','failed','requires_attention','cancelled')),
  attempts           integer NOT NULL DEFAULT 0,
  last_attempt_at    timestamptz,
  next_attempt_at    timestamptz NOT NULL,
  locked_at          timestamptz,
  provider           text,
  provider_reference text,
  last_error         text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX dispatch_due_idx ON dispatch_jobs(status, next_attempt_at) WHERE status IN ('scheduled','retry');

CREATE TABLE dispatch_attempts (
  id            bigserial PRIMARY KEY,
  job_id        uuid NOT NULL REFERENCES dispatch_jobs(id),
  attempt       integer NOT NULL,
  outcome       text NOT NULL,
  provider_reference text,
  error         text,
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- World Queue messages. Only consented ones go to moderation; only approved ones are public.
CREATE TABLE public_submissions (
  id                       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  participant_id           uuid NOT NULL REFERENCES participants(id),
  session_id               uuid REFERENCES sessions(id),
  message_content          text NOT NULL,
  word_count               integer NOT NULL,
  category                 text NOT NULL,
  event_period             text NOT NULL CHECK (event_period IN ('last_wishes','first_wishes','preview')),
  public_consent           boolean NOT NULL,
  display_name             text,
  country                  text,
  country_display_consent  boolean NOT NULL DEFAULT false,
  moderation_status        text NOT NULL CHECK (moderation_status IN ('not_public','pending','approved','rejected','flagged','removed')),
  moderation_reason        text,
  moderated_by             uuid,
  moderated_at             timestamptz,
  approved_at              timestamptz,
  client_request_id        text,
  created_at               timestamptz NOT NULL DEFAULT now(),
  UNIQUE (session_id, client_request_id)
);
CREATE INDEX ps_stream_idx ON public_submissions(moderation_status, event_period, approved_at DESC);
CREATE INDEX ps_pending_idx ON public_submissions(moderation_status, created_at) WHERE moderation_status = 'pending';

CREATE TABLE notifications (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  participant_id     uuid REFERENCES participants(id),
  notification_type  text NOT NULL,
  delivery_channel   text NOT NULL,
  status             text NOT NULL,
  payload_reference  text,
  sent_at            timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE admin_users (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name           text NOT NULL,
  email          text NOT NULL UNIQUE,
  password_hash  text NOT NULL,
  role           text NOT NULL CHECK (role IN ('owner','operator','moderator')),
  status         text NOT NULL DEFAULT 'active',
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE admin_sessions (
  token_hash   text PRIMARY KEY,
  admin_id     uuid NOT NULL REFERENCES admin_users(id),
  expires_at   timestamptz NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE admin_audit_logs (
  id             bigserial PRIMARY KEY,
  admin_id       uuid REFERENCES admin_users(id),
  action         text NOT NULL,
  entity_type    text,
  entity_id      text,
  reason         text,
  previous_value jsonb,
  new_value      jsonb,
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE system_events (
  id          bigserial PRIMARY KEY,
  level       text NOT NULL,
  source      text NOT NULL,
  message     text NOT NULL,
  detail      jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX system_events_created_idx ON system_events(created_at DESC);

CREATE TABLE IF NOT EXISTS schema_migrations (
  name        text PRIMARY KEY,
  applied_at  timestamptz NOT NULL DEFAULT now()
);
