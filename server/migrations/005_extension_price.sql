-- Owner decision 15 Dec 2026: time extensions cost KES 10 (was KES 20), in both experiences.
INSERT INTO settings(key, value, updated_at) VALUES
  ('price_world_extension', '1000', now()),
  ('price_personal_extension', '1000', now())
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
