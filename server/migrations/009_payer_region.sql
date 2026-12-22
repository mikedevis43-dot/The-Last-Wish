-- Price tier the payer chose at checkout (owner request 22 Dec): kenya, africa or world.
ALTER TABLE payments ADD COLUMN IF NOT EXISTS payer_region text NOT NULL DEFAULT 'kenya';
