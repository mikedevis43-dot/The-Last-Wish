-- WhatsApp: the sender shares the recipient link themselves (wa.me); at dispatch time the job only unlocks it.
ALTER TABLE personal_messages DROP CONSTRAINT IF EXISTS personal_messages_recipient_contact_type_check;
ALTER TABLE personal_messages ADD CONSTRAINT personal_messages_recipient_contact_type_check
  CHECK (recipient_contact_type IN ('email','phone','whatsapp'));
ALTER TABLE dispatch_jobs DROP CONSTRAINT IF EXISTS dispatch_jobs_channel_check;
ALTER TABLE dispatch_jobs ADD CONSTRAINT dispatch_jobs_channel_check CHECK (channel IN ('email','sms','whatsapp'));
