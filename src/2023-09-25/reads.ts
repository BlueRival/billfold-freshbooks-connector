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

/** The one record that was read or written. */
export function recordOf<R>(found: Result<Mapped<R>>): Result<R> {
  if (!found.ok) {
    return found;
  }
  const record = found.value;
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
    pages: result['pages'],
    records: result[list],
  }))
    .pipe(
      z.object({
        pages: z.int(),
        records: z.array(schema).readonly(),
      }),
    )
    .transform(({ pages, records }) => ({
      pages,
      records: records.map(map),
    }));

/** The answer that has one record. */
export const one = <V, R>({ names: [, name], schema, map }: Endpoint<V, R>) =>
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

/** The records of one page, and whether there is a page after it. */
interface Found<R> {
  readonly more: boolean;
  readonly records: readonly Mapped<R>[];
}

/** One part of a list, which is read a page at a time. */
export interface Part<R> {
  readonly read: (ctx: CallContext, asked: Asked) => Promise<Result<Found<R>>>;
  /** When a record changed, for a part that cannot be asked for it. */
  readonly changedAt?: ((record: R) => string | undefined) | undefined;
}

// The ids of accounting records are whole numbers.
export const ID = /^[1-9][0-9]*$/;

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
  changedAt?: (record: R) => string | undefined,
): Part<R> => ({
  read: async (ctx, { page, pageSize = MOST, since }) => {
    const request = accountRead(ctx, {
      path: endpoint.path,
      operation: `${endpoint.type}.list`,
      query: {
        ...endpoint.query,
        ...endpoint.listQuery,
        ...searchOf(endpoint.searches, since),
        page: String(page),
        per_page: String(Math.min(pageSize, MOST)),
      },
    });
    const found = await ctx.http.json(request, listed(endpoint));
    if (!found.ok) {
      return found;
    }
    const { pages, records } = found.value.value;
    return ok({ more: page < pages, records });
  },
  changedAt: endpoint.searches === true ? undefined : changedAt,
});

/** Every record of an address, for a record that cannot be read without the others. */
export async function allOf<V, R>(
  ctx: CallContext,
  endpoint: Endpoint<V, R>,
  search: Readonly<Record<string, string>>,
): Promise<Result<readonly R[]>> {
  const part = partOf({
    ...endpoint,
    listQuery: { ...endpoint.listQuery, ...search },
  });
  const records: Mapped<R>[] = [];
  let more = true;
  for (let page = 1; more; page += 1) {
    const found = await part.read(ctx, { page });
    if (!found.ok) {
      return found;
    }
    records.push(...found.value.records);
    ({ more } = found.value);
  }
  return mapped(records);
}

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
  const found = await part.read(ctx, { ...asked, page: at.value.page });
  if (!found.ok) {
    return found;
  }
  const { more, records } = found.value;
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
    return recordOf(found.ok ? ok(found.value.value) : found);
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

/** Records that are mapped once more of the account is read, for example its taxes. */
export interface Completed<V, R> {
  readonly endpoint: Endpoint<V, V>;
  readonly complete: (
    ctx: CallContext,
    sources: readonly V[],
  ) => Promise<Result<readonly Mapped<R>[]>>;
}

/** The unified record of one that was read or written. */
export async function completeOne<V, R>(
  ctx: CallContext,
  { complete }: Completed<V, R>,
  found: Result<V>,
): Promise<Result<R>> {
  if (!found.ok) {
    return found;
  }
  const records = await complete(ctx, [found.value]);
  return recordOf(records.ok ? ok(records.value[0]) : records);
}

/** Records that need more than their own address, as a part of a list. */
export function completedPart<V, R extends Kept>({
  endpoint,
  complete,
}: Completed<V, R>): Part<R> {
  const own = partOf(endpoint);
  return {
    read: async (ctx, asked) => {
      const found = await own.read(ctx, asked);
      const sources = found.ok ? mapped(found.value.records) : found;
      if (!found.ok || !sources.ok) {
        return found.ok ? err(createError('response_invalid')) : found;
      }
      const records = await complete(ctx, sources.value);
      return records.ok
        ? ok({ more: found.value.more, records: records.value })
        : records;
    },
    changedAt: endpoint.searches === true ? undefined : updatedAt,
  };
}

/** The list and the read by id of records that need more than their own address. */
export const completedReadsOf = <V, R extends Kept>(
  target: Completed<V, R>,
): Reads<R> => ({
  list: listOf([completedPart(target)]),
  get: async (ctx, id) =>
    await completeOne(ctx, target, await getOf(target.endpoint)(ctx, id)),
});
