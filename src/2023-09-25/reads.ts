// Lists the records of an account, a page at a time, and reads one by its id.
// Written from https://www.freshbooks.com/api/parameters: page counts from 1, "per_page is silently
// capped at 100", and the answer has the page and the number of pages. A read of one record answers
// it under its own name, in place of the list.

import {
  createError,
  decodeCursor,
  encodeCursor,
  err,
  ok,
} from '@billfold/server/connector';
import type {
  CallContext,
  HttpRequest,
  ObjectHandler,
  Result,
} from '@billfold/server/connector';
import type { Instant, ListQuery } from '@billfold/server';
import { z } from 'zod';
import { LEFT_OUT } from './map/common';
import type { Mapped } from './map/common';
import { updatedMin } from './map/times';
import { accountRead } from './request';

/** What a list needs of a record. */
interface Kept {
  readonly status: string;
  readonly updatedAt?: string;
}

/** The records of one address of the account. */
export interface Endpoint<V, R> {
  /** For example `items/items`. */
  readonly path: string;
  /** The names of the list and of one record in an answer, for example `items` and `item`. */
  readonly names: readonly [string, string];
  /** What the operations of the log start with, for example `item`. */
  readonly type: string;
  /** What every read of the address asks for, for example that the lines are in the answer. */
  readonly query?: Readonly<Record<string, string>>;
  /** What only the list asks for, for example a filter. */
  readonly listQuery?: Readonly<Record<string, string>>;
  /** True when the list takes `search[updated_min]`. Another one ignores it. */
  readonly searches?: boolean;
  readonly schema: z.ZodType<V>;
  readonly map: (record: V) => Mapped<R>;
}

/** Where a list goes on: the address, by its place in the list, and the page of it. */
const Cursor = z.strictObject({
  v: z.literal(1),
  part: z.int().min(0),
  page: z.int().min(1),
});
type Cursor = z.infer<typeof Cursor>;

const START: Cursor = { v: 1, part: 0, page: 1 };
const MOST = 100;

const cursorOf = (cursor: string | undefined): Result<Cursor> =>
  cursor === undefined ? ok(START) : decodeCursor(cursor, Cursor);

/** The records without those left out, or a failure when one of them could not be mapped. */
export function mapped<R>(records: readonly Mapped<R>[]): Result<readonly R[]> {
  return records.includes(undefined)
    ? err(createError('response_invalid'))
    : ok(
        records.flatMap(one =>
          one === LEFT_OUT || one === undefined ? [] : [one],
        ),
      );
}

/** The records the caller asked for, or a failure when one of them could not be mapped. */
export function kept<R extends Kept>(
  records: readonly Mapped<R>[],
  { includeArchived }: ListQuery,
): Result<readonly R[]> {
  const all = mapped(records);
  return all.ok
    ? ok(
        all.value.filter(
          ({ status }) => includeArchived === true || status !== 'archived',
        ),
      )
    : all;
}

/** The one record that was read. */
export function recordOf<R>(record: Mapped<R>): Result<R> {
  if (record === LEFT_OUT) {
    return err(createError('not_found'));
  }
  return record === undefined
    ? err(createError('response_invalid'))
    : ok(record);
}

const Answer = z.object({
  response: z.object({ result: z.looseObject({}) }),
});

const listed = <V, R>({ names: [list], schema, map }: Endpoint<V, R>) =>
  Answer.transform(({ response: { result } }) => ({
    page: result['page'],
    pages: result['pages'],
    records: result[list],
  }))
    .pipe(
      z.object({
        page: z.int(),
        pages: z.int(),
        records: z.array(schema).readonly(),
      }),
    )
    .transform(({ page, pages, records }) => ({
      more: page < pages,
      records: records.map(map),
    }));

const one = <V, R>({ names: [, name], schema, map }: Endpoint<V, R>) =>
  Answer.transform(({ response: { result } }) => ({
    record: result[name],
  }))
    .pipe(z.object({ record: schema }))
    .transform(({ record }) => map(record));

type Reads<R> = Required<Pick<ObjectHandler<R, never, never>, 'list' | 'get'>>;

/** Which page of an address, and since when its records changed. */
interface Asked {
  readonly page: number;
  readonly pageSize?: number | undefined;
  readonly since?: Instant | undefined;
}

/** One address of a list: how to ask for a page of it, and how to read the answer. */
interface Part<R> {
  readonly request: (ctx: CallContext, asked: Asked) => HttpRequest;
  readonly schema: z.ZodType<{
    readonly more: boolean;
    readonly records: readonly Mapped<R>[];
  }>;
  /** When a record changed, for an address that cannot be asked for it. */
  readonly changedAt?: (record: R) => string | undefined;
}

// The ids of accounting records are whole numbers.
const ID = /^[1-9][0-9]*$/;

const searchOf = (
  searches: boolean | undefined,
  since: Instant | undefined,
): object =>
  searches === true && since !== undefined
    ? { 'search[updated_min]': updatedMin(since) }
    : {};

/** An address as a part of a list. */
export const partOf = <V, R>(
  endpoint: Endpoint<V, R>,
  changedAt: (record: R) => string | undefined,
): Part<R> => ({
  request: (ctx, { page, pageSize = MOST, since }) =>
    accountRead(ctx, {
      path: endpoint.path,
      operation: `${endpoint.type}.list`,
      query: {
        ...endpoint.query,
        ...endpoint.listQuery,
        ...searchOf(endpoint.searches, since),
        page: String(page),
        per_page: String(Math.min(pageSize, MOST)),
      },
    }),
  schema: listed(endpoint),
  ...(endpoint.searches === true ? {} : { changedAt }),
});

/** The next page of this address, else the start of the next address, else none. */
function nextOf(at: Cursor, more: boolean, parts: number): object {
  if (more) {
    return { nextCursor: encodeCursor({ ...at, page: at.page + 1 }) };
  }
  const part = at.part + 1;
  return part < parts ? { nextCursor: encodeCursor({ ...START, part }) } : {};
}

/** Whether a record changed since a moment. One without a time counts as changed. */
const isSince =
  <R>({ changedAt }: Part<R>, since: Instant | undefined) =>
  (record: Mapped<R>): boolean => {
    const isRecord = record !== undefined && record !== LEFT_OUT;
    const changed = isRecord ? changedAt?.(record) : undefined;
    return (
      since === undefined ||
      changed === undefined ||
      Date.parse(changed) >= Date.parse(since)
    );
  };

interface Walked<R> {
  readonly records: readonly Mapped<R>[];
  readonly next: object;
}

/** Reads one page. Each address is read to its end, in the order given. */
export async function walk<R>(
  ctx: CallContext,
  parts: readonly Part<R>[],
  {
    cursor,
    ...asked
  }: Omit<Asked, 'page'> & { readonly cursor?: string | undefined },
): Promise<Result<Walked<R>>> {
  const at = cursorOf(cursor);
  const part = at.ok ? parts[at.value.part] : undefined;
  if (!at.ok || part === undefined) {
    return at.ok ? err(createError('cursor_expired')) : at;
  }
  const request = part.request(ctx, { ...asked, page: at.value.page });
  const found = await ctx.http.json(request, part.schema);
  if (!found.ok) {
    return found;
  }
  const { more, records } = found.value.value;
  return ok({
    records: records.filter(isSince(part, asked.since)),
    next: nextOf(at.value, more, parts.length),
  });
}

/** Lists the records of each address. */
export const listOf =
  <R extends Kept>(parts: readonly Part<R>[]): Reads<R>['list'] =>
  async (ctx, query) => {
    const found = await walk(ctx, parts, {
      ...query,
      since: query.modifiedSince,
    });
    if (!found.ok) {
      return found;
    }
    const items = kept(found.value.records, query);
    return items.ok ? ok({ items: items.value, ...found.value.next }) : items;
  };

/** The read by id of one address of the account. */
export const getOf =
  <V, R>(endpoint: Endpoint<V, R>) =>
  async (ctx: CallContext, id: string): Promise<Result<R>> => {
    if (!ID.test(id)) {
      return err(createError('not_found'));
    }
    const request = accountRead(ctx, {
      path: `${endpoint.path}/${id}`,
      operation: `${endpoint.type}.get`,
      query: endpoint.query ?? {},
    });
    const found = await ctx.http.json(request, one(endpoint));
    return found.ok ? recordOf(found.value.value) : found;
  };

/** When a unified record changed. */
export const updatedAt = ({ updatedAt: at }: Kept): string | undefined => at;

/** The list and the read by id of one address of the account. */
export const readsOf = <V, R extends Kept>(
  endpoint: Endpoint<V, R>,
): Reads<R> => ({
  list: listOf([partOf(endpoint, updatedAt)]),
  get: getOf(endpoint),
});
