-- World Queue timing (owner decision 16 Dec): the next writer is admitted one minute before their turn
-- (get-ready countdown), their shared minute then starts automatically, and a private continuation minute
-- follows outside the queue. So one segment can have one 'called' (getting ready) and one 'writing' entry at once.
ALTER TABLE world_queue_entries ADD COLUMN IF NOT EXISTS turn_starts_at timestamptz;
ALTER TABLE world_queue_entries ADD COLUMN IF NOT EXISTS slot_ends_at timestamptz;
DROP INDEX IF EXISTS wqe_one_active_per_segment;
CREATE UNIQUE INDEX IF NOT EXISTS wqe_one_called_per_segment ON world_queue_entries(segment_id) WHERE status = 'called';
CREATE UNIQUE INDEX IF NOT EXISTS wqe_one_writing_per_segment ON world_queue_entries(segment_id) WHERE status = 'writing';
UPDATE world_queue_entries SET turn_starts_at = COALESCE(entered_at, called_at, now()) WHERE status IN ('called','writing') AND turn_starts_at IS NULL;
UPDATE world_queue_entries SET slot_ends_at = now() WHERE status = 'writing' AND slot_ends_at IS NULL;
DELETE FROM settings WHERE key = 'world_prep_seconds';
