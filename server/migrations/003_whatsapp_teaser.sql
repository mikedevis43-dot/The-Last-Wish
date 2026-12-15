-- Optional WhatsApp number for a teaser the sender shares themselves; the email still goes out at midnight.
ALTER TABLE personal_messages ADD COLUMN IF NOT EXISTS teaser_whatsapp_enc text;
