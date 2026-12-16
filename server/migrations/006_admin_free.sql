-- Admin passes (owner decision 16 Dec): signed-in admins use paid features free, recorded as KES 0 payments.
ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_amount_minor_check;
ALTER TABLE payments ADD CONSTRAINT payments_amount_minor_check CHECK (amount_minor > 0 OR (amount_minor = 0 AND provider = 'admin'));
