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
import type { ListQuery } from '@billfold/server';
import { z } from 'zod';
import { LEFT_OUT } from './map/common';
import type { Mapped } from './map/common';
import { accountRead } from './request';

/** What a list needs of a record. */
interface Kept {
  readonly status: string;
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

/** The records the caller asked for, or nothing when one of them could not be mapped. */
export function kept<R extends Kept>(
  records: readonly Mapped<R>[],
  { includeArchived }: ListQuery,
): Result<readonly R[]> {
  if (records.includes(undefined)) {
    return err(createError('response_invalid'));
  }
  return ok(
    records
      .flatMap(one => (one === LEFT_OUT || one === undefined ? [] : [one]))
      .filter(
        ({ status }) => includeArchived === true || status !== 'archived',
      ),
  );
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

/** One address of a list: how to ask for a page of it, and how to read the answer. */
interface Part<R> {
  readonly request: (
    ctx: CallContext,
    page: number,
    size: number | undefined,
  ) => HttpRequest;
  readonly schema: z.ZodType<{
    readonly more: boolean;
    readonly records: readonly Mapped<R>[];
  }>;
}

// The ids of accounting records are whole numbers.
const ID = /^[1-9][0-9]*$/;

/** An address as a part of a list. */
export const partOf = <V, R>(endpoint: Endpoint<V, R>): Part<R> => ({
  request: (ctx, page, size = MOST) =>
    accountRead(ctx, {
      path: endpoint.path,
      operation: `${endpoint.type}.list`,
      query: {
        ...endpoint.query,
        ...endpoint.listQuery,
        page: String(page),
        per_page: String(Math.min(size, MOST)),
      },
    }),
  schema: listed(endpoint),
});

/** The next page of this address, else the start of the next address, else none. */
function nextOf(at: Cursor, more: boolean, parts: number): object {
  if (more) {
    return { nextCursor: encodeCursor({ ...at, page: at.page + 1 }) };
  }
  const part = at.part + 1;
  return part < parts ? { nextCursor: encodeCursor({ ...START, part }) } : {};
}

/** Lists each address to its end, in the order given. */
export function listOf<R extends Kept>(
  parts: readonly Part<R>[],
): Reads<R>['list'] {
  return async (ctx, query) => {
    const at = cursorOf(query.cursor);
    const part = at.ok ? parts[at.value.part] : undefined;
    if (!at.ok || part === undefined) {
      return at.ok ? err(createError('cursor_expired')) : at;
    }
    const request = part.request(ctx, at.value.page, query.pageSize);
    const found = await ctx.http.json(request, part.schema);
    if (!found.ok) {
      return found;
    }
    const { more, records } = found.value.value;
    const items = kept(records, query);
    return items.ok
      ? ok({ items: items.value, ...nextOf(at.value, more, parts.length) })
      : items;
  };
}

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

/** The list and the read by id of one address of the account. */
export const readsOf = <V, R extends Kept>(
  endpoint: Endpoint<V, R>,
): Reads<R> => ({
  list: listOf([partOf(endpoint)]),
  get: getOf(endpoint),
});
