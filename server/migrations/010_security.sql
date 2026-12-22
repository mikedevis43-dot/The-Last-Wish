-- Admin sign-in protection: failed-attempt throttling and two-step sign-in (authenticator app).
CREATE TABLE admin_login_failures (
  id   bigserial PRIMARY KEY,
  key  text NOT NULL,
  at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX admin_login_failures_key_idx ON admin_login_failures(key, at);

ALTER TABLE admin_users
  ADD COLUMN totp_secret_enc text,          -- set while enrolling and while enabled, AES-256-GCM
  ADD COLUMN totp_enabled_at timestamptz,
  ADD COLUMN totp_last_step bigint,         -- last accepted 30 s step, so a code works only once
  ADD COLUMN recovery_code_hashes text[] NOT NULL DEFAULT '{}';

-- World Queue messages the writer did not agree to share are encrypted like private messages.
ALTER TABLE public_submissions ADD COLUMN content_encrypted boolean NOT NULL DEFAULT false;
