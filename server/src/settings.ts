import { pool, Db } from './db.js';

/** All times are stored as ISO strings with explicit +03:00 (Africa/Nairobi, no DST). */
export const DEFAULT_SETTINGS = {
  event_timezone: 'Africa/Nairobi',
  participation_opens_at: '2026-12-20T00:00:00+03:00',
  last_wishes_opens_at: '2026-12-20T00:00:00+03:00',
  last_wishes_closes_at: '2026-12-31T23:59:59+03:00',
  first_wishes_opens_at: '2027-01-01T00:00:00+03:00',
  first_wishes_closes_at: '2027-01-03T23:59:59+03:00',
  new_year_at: '2027-01-01T00:00:00+03:00',
  private_dispatch_at: '2027-01-01T00:00:00+03:00',
  christmas_dispatch_at: '2026-12-25T00:00:00+03:00',
  // Christmas edition (owner decision, 15 Dec): private Christmas wishes 20-26 Dec, Christmas World Queue 25-26 Dec.
  // Owner decision 22 Dec: Christmas option removed from the site. Already-sealed Christmas wishes still open on christmas_dispatch_at.
  christmas_enabled: false as boolean,
  christmas_queue_opens_at: '2026-12-25T00:00:00+03:00',
  christmas_closes_at: '2026-12-26T23:59:59+03:00',
  grace_period_seconds: 120,
  segment_capacity: 30,
  // World Queue turn (owner decision 16 Dec): admitted world_prep_seconds before the turn to fill in details
  // (message box locked, countdown), then world_session_seconds of shared queue time, then world_continuation_seconds
  // of private time that runs outside the queue while the next writer starts.
  world_session_seconds: 60,
  world_prep_seconds: 60,
  world_continuation_seconds: 60,
  world_extension_seconds: 120,
  personal_session_seconds: 300,
  personal_extension_seconds: 180,
  word_limit: 100,
  // Prices in KES minor units (cents). Changes must be approved by the owner (blueprint s.23 #33).
  price_world_entry: 2000,
  price_personal_entry: 2000,
  price_world_extension: 1000, // KES 10, owner decision 15 Dec
  price_personal_extension: 1000,
  price_switch: 1000,
  price_world_return: 1000,
  extension_checkout_hold_seconds: 300,
  dispatch_paused: false,
  dispatch_batch_size: 50,
  dispatch_max_attempts: 6,
  advertising_enabled: false,
  advertising_min_segment_fill: 30,
  pesapal_ipn_id: '' as string,
  pesapal_ipn_url: '' as string,
};

export type Settings = typeof DEFAULT_SETTINGS;
export type SettingKey = keyof Settings;

let cache: { at: number; value: Settings } | null = null;
const TTL_MS = 5000;

export async function getSettings(db: Db = pool, fresh = false): Promise<Settings> {
  if (!fresh && cache && Date.now() - cache.at < TTL_MS) return cache.value;
  const rows = await db.query('SELECT key, value FROM settings');
  const s: any = { ...DEFAULT_SETTINGS };
  for (const r of rows.rows) if (r.key in s) s[r.key] = r.value;
  cache = { at: Date.now(), value: s };
  return s;
}

export async function setSetting(db: Db, key: SettingKey, value: unknown) {
  await db.query(
    `INSERT INTO settings(key, value, updated_at) VALUES ($1, $2, now())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
    [key, JSON.stringify(value)],
  );
  cache = null;
}

export type EventPeriod = 'before' | 'last_wishes' | 'first_wishes' | 'closed';

export function eventPeriod(s: Settings, now = new Date()): EventPeriod {
  const t = now.getTime();
  if (t < Date.parse(s.participation_opens_at)) return 'before';
  if (t <= Date.parse(s.last_wishes_closes_at)) return 'last_wishes';
  if (t >= Date.parse(s.first_wishes_opens_at) && t <= Date.parse(s.first_wishes_closes_at)) return 'first_wishes';
  if (t < Date.parse(s.first_wishes_opens_at)) return 'last_wishes'; // the final second before midnight
  return 'closed';
}

export function christmasPersonalOpen(s: Settings, now = Date.now()) {
  return s.christmas_enabled === true && now <= Date.parse(s.christmas_closes_at);
}
export function christmasQueueOpen(s: Settings, now = Date.now()) {
  return s.christmas_enabled === true && now >= Date.parse(s.christmas_queue_opens_at) && now <= Date.parse(s.christmas_closes_at);
}

export function participationOpen(s: Settings, now = new Date()): boolean {
  const p = eventPeriod(s, now);
  return p === 'last_wishes' || p === 'first_wishes';
}

export const PURPOSE_PRICE_KEY = {
  world_entry: 'price_world_entry',
  world_return: 'price_world_return',
  personal_entry: 'price_personal_entry',
  world_extension: 'price_world_extension',
  personal_extension: 'price_personal_extension',
  switch_to_world: 'price_switch',
  switch_to_personal: 'price_switch',
} as const;

export type PaymentPurpose = keyof typeof PURPOSE_PRICE_KEY;

/** Settings that are safe to show to anyone. */
export function publicSettings(s: Settings) {
  return {
    timezone: s.event_timezone,
    participationOpensAt: s.participation_opens_at,
    lastWishesOpensAt: s.last_wishes_opens_at,
    lastWishesClosesAt: s.last_wishes_closes_at,
    firstWishesOpensAt: s.first_wishes_opens_at,
    firstWishesClosesAt: s.first_wishes_closes_at,
    newYearAt: s.new_year_at,
    privateDispatchAt: s.private_dispatch_at,
    christmasDispatchAt: s.christmas_dispatch_at,
    christmasQueueOpensAt: s.christmas_queue_opens_at,
    christmasClosesAt: s.christmas_closes_at,
    christmasEnabled: s.christmas_enabled === true,
    gracePeriodSeconds: s.grace_period_seconds,
    segmentCapacity: s.segment_capacity,
    worldSessionSeconds: s.world_session_seconds,
    worldPrepSeconds: s.world_prep_seconds,
    worldContinuationSeconds: s.world_continuation_seconds,
    worldExtensionSeconds: s.world_extension_seconds,
    personalSessionSeconds: s.personal_session_seconds,
    personalExtensionSeconds: s.personal_extension_seconds,
    wordLimit: s.word_limit,
    prices: {
      worldEntry: s.price_world_entry,
      worldReturn: s.price_world_return,
      personalEntry: s.price_personal_entry,
      worldExtension: s.price_world_extension,
      personalExtension: s.price_personal_extension,
      switch: s.price_switch,
    },
    currency: 'KES',
    advertisingEnabled: s.advertising_enabled,
  };
}
