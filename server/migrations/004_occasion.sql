ALTER TABLE personal_messages ADD COLUMN IF NOT EXISTS occasion text NOT NULL DEFAULT 'newyear';
DO $$ BEGIN
  ALTER TABLE personal_messages ADD CONSTRAINT personal_messages_occasion_check CHECK (occasion IN ('christmas','newyear'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
