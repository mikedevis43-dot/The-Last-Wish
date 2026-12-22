import { useServer, useServerNow } from './server';

/**
 * Christmas edition windows (Nairobi time, from server settings):
 * - private Christmas wishes can be written until the end of 26 December;
 * - they open at midnight on 25 December (or straight away if written on 25-26 December);
 * - the World Queue's Christmas Wishes category runs 25-26 December only.
 * Everything Christmas disappears from the site after 26 December.
 */
export function useChristmas(tickMs = 30_000) {
  const { settings, loaded } = useServer();
  const now = useServerNow(tickMs);
  const opensAt = Date.parse(settings?.christmasDispatchAt ?? '2026-12-25T00:00:00+03:00');
  const queueOpensAt = Date.parse(settings?.christmasQueueOpensAt ?? '2026-12-25T00:00:00+03:00');
  const closesAt = Date.parse(settings?.christmasClosesAt ?? '2026-12-26T23:59:59+03:00');
  // Owner decision 22 Dec: Christmas removed from the site; hidden unless the server turns it back on.
  const visible = settings?.christmasEnabled === true && now <= closesAt;
  return {
    loaded,
    visible,
    personalOpen: visible,
    beforeChristmas: now < opensAt,
    queueOpen: now >= queueOpensAt && visible,
    opensAtIso: settings?.christmasDispatchAt ?? '2026-12-25T00:00:00+03:00',
  };
}
