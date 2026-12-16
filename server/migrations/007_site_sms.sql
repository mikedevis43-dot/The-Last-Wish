-- Owner decision 16 Dec: the site texts the recipient (SMS from sender ID LASTWISH) at opening time.
-- Recipient phone is required; email is optional and gets its own job. Senders no longer share links themselves.
ALTER TABLE personal_messages ADD COLUMN IF NOT EXISTS recipient_email_enc text;
ALTER TABLE dispatch_jobs DROP CONSTRAINT IF EXISTS dispatch_jobs_message_id_key;
CREATE UNIQUE INDEX IF NOT EXISTS dispatch_jobs_message_channel_idx ON dispatch_jobs(message_id, channel);
