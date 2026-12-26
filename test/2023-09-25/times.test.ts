import { Instant } from '@billfold/server';
import { describe, expect, it } from 'vitest';
import {
  NewYorkTime,
  UtcTime,
  updatedMin,
} from '../../src/2023-09-25/map/times';

describe('a time that FreshBooks gives', () => {
  it.each([
    ['in winter', '2026-01-05 09:00:00', '2026-01-05T14:00:00.000Z'],
    ['in summer', '2026-07-05 09:00:00', '2026-07-05T13:00:00.000Z'],
    ['past midnight', '2026-01-05 23:30:00', '2026-01-06T04:30:00.000Z'],
    // The clocks went back at 02:00 on that day.
    ['in the hour twice', '2026-11-01 01:30:00', '2026-11-01T05:30:00.000Z'],
    // They went forward at 02:00 on that day.
    ['in the hour that is left out', '2026-03-08 02:30:00', undefined],
    ['that is none', 'soon', undefined],
  ])('in New York, %s', (_what, text, instant) => {
    expect(NewYorkTime.safeParse(text).data).toBe(instant);
  });

  it.each([
    ['2026-01-05 14:00:00', '2026-01-05T14:00:00.000Z'],
    ['', undefined],
  ])('in UTC, %j', (text, instant) => {
    expect(UtcTime.safeParse(text).data).toBe(instant);
  });
});

describe('the filter for what changed since a moment', () => {
  it.each([
    ['2026-01-05T14:00:00Z', '2026-01-05 09:00:00'],
    ['2026-07-05T13:00:00Z', '2026-07-05 09:00:00'],
    ['2026-11-01T05:50:00Z', '2026-11-01 00:50:00'],
    ['2026-11-01T06:10:00Z', '2026-11-01 01:10:00'],
  ])('%s asks from %s', (since, text) => {
    expect(updatedMin(Instant.parse(since))).toBe(text);
  });
});
