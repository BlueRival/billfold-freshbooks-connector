// Moments in time. FreshBooks gives them as text without a zone, for example "2026-01-05 14:00:00".
// Settled by writing records in a test company at a known moment (2026-12-26):
// - `updated` and `created_at` of clients, invoices, items, payments and taxes are the time in New York,
//   and so is the filter `search[updated_min]` of their lists.
// - `signup_date` of a client, and `created_at` and `updated_at` of bills and vendors, are UTC.
// In autumn one hour comes twice in New York. A time in it is read as the first of the two.

import { Instant } from '@billfold/server';
import { z } from 'zod';

const HOUR_MS = 3_600_000;

// Swedish writes a time as FreshBooks does: 2026-01-05 14:00:00.
const NEW_YORK = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/New_York',
  dateStyle: 'short',
  timeStyle: 'medium',
});

const inNewYork = (time: number): string => NEW_YORK.format(new Date(time));

const instantOf = (time: number): Instant =>
  Instant.parse(new Date(time).toISOString());

/** Reads a text as if it were UTC, and as nothing when it is no time. */
const Utc = z
  .string()
  .transform(text => Date.parse(`${text.replace(' ', 'T')}Z`))
  .pipe(z.number());

/** A time in UTC. */
export const UtcTime = Utc.transform(instantOf);

/** A time in New York, which is four or five hours behind UTC. */
export const NewYorkTime = z.string().transform((text, ctx) => {
  const local = Utc.safeParse(text).data ?? Number.NaN;
  const time = [4, 5]
    .map(hours => local + hours * HOUR_MS)
    .find(one => Number.isFinite(one) && inNewYork(one) === text);
  if (time === undefined) {
    ctx.addIssue({ code: 'custom', message: 'This is no time in New York.' });
    return z.NEVER;
  }
  return instantOf(time);
});

/**
 * The filter that finds every record changed at or after a moment. Within an hour before the clocks go
 * back, a later change can have an earlier time, so it asks from an hour before.
 */
export function updatedMin(since: Instant): string {
  const time = Date.parse(since);
  const repeats = inNewYork(time + HOUR_MS) <= inNewYork(time);
  return inNewYork(repeats ? time - HOUR_MS : time);
}
