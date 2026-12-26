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

const Cursor = z.strictObject({ v: z.literal(1), page: z.int().min(1) });
const MOST = 100;

/** The page a cursor names, the first without one. */
function pageOf(cursor: string | undefined): Result<number> {
  if (cursor === undefined) {
    return ok(1);
  }
  const decoded = decodeCursor(cursor, Cursor);
  return decoded.ok ? ok(decoded.value.page) : decoded;
}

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

// The ids of accounting records are whole numbers.
const ID = /^[1-9][0-9]*$/;

const pageRequest = <V, R>(
  ctx: CallContext,
  { path, type, query, listQuery }: Endpoint<V, R>,
  [page, size = MOST]: readonly [number, number | undefined],
): HttpRequest =>
  accountRead(ctx, {
    path,
    operation: `${type}.list`,
    query: {
      ...query,
      ...listQuery,
      page: String(page),
      per_page: String(Math.min(size, MOST)),
    },
  });

async function listPage<V, R extends Kept>(
  ctx: CallContext,
  endpoint: Endpoint<V, R>,
  query: ListQuery,
): ReturnType<Reads<R>['list']> {
  const page = pageOf(query.cursor);
  if (!page.ok) {
    return page;
  }
  const request = pageRequest(ctx, endpoint, [page.value, query.pageSize]);
  const found = await ctx.http.json(request, listed(endpoint));
  if (!found.ok) {
    return found;
  }
  const { more, records } = found.value.value;
  const items = kept(records, query);
  const next = encodeCursor({ v: 1, page: page.value + 1 });
  return items.ok
    ? ok({ items: items.value, ...(more ? { nextCursor: next } : {}) })
    : items;
}

/** The list and the read by id of one address of the account. */
export function readsOf<V, R extends Kept>(endpoint: Endpoint<V, R>): Reads<R> {
  return {
    list: async (ctx, query) => await listPage(ctx, endpoint, query),
    get: async (ctx, id) => {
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
    },
  };
}
