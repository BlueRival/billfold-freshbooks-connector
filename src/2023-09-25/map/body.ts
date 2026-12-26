// What every body of a write needs.
// Test company, 2026-12-26: a write changes only the fields that are sent, and null clears a text. An
// empty text clears one too, but is refused for an email address.

import type { JsonValue } from '@billfold/server/connector';

export type Body = Readonly<Record<string, JsonValue>>;

/** The fields that have a value, with an empty text as null. */
export const given = (
  fields: Readonly<Record<string, JsonValue | undefined>>,
): Body =>
  Object.fromEntries(
    Object.entries(fields).flatMap(([name, value]) =>
      value === undefined ? [] : [[name, value === '' ? null : value]],
    ),
  );

/** The vis_state of each status. */
export const VIS_STATES = { active: 0, archived: 2 } as const;
export const DELETED = 1;
