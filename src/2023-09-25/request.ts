// The address and headers of a request.
// Written from https://www.freshbooks.com/api/identity_model: calls to /accounting take the account
// id. The ledger is under the business instead, by its business_uuid.

import { createError, err, ok } from '@billfold/server/connector';
import type { z } from 'zod';
import type {
  CallContext,
  HttpRequest,
  Result,
} from '@billfold/server/connector';
import type { Body } from './map/body';

const BASE = 'https://api.freshbooks.com/accounting';

/** What one read asks for. */
export interface Read {
  /** For example `items/items`, or `reports/chart_of_accounts` for the ledger. */
  readonly path: string;
  readonly operation: string;
  readonly query?: Readonly<Record<string, string>>;
  readonly headers?: Readonly<Record<string, string>>;
}

const get = (
  url: string,
  { operation, query, headers }: Omit<Read, 'path'>,
): HttpRequest => ({
  method: 'GET',
  url,
  headers: { accept: 'application/json', ...headers },
  ...(query === undefined ? {} : { query }),
  operation,
  retrySafe: true,
});

/** A read of the account of the company. */
export const accountRead = (
  { tenant }: CallContext,
  { path, ...read }: Read,
): HttpRequest => get(`${BASE}/account/${tenant.tenantId}/${path}`, read);

/** What one write sends. */
interface Write {
  readonly method: 'POST' | 'PUT';
  readonly path: string;
  readonly operation: string;
  readonly query?: Readonly<Record<string, string>> | undefined;
  readonly body: Body;
}

/** A write to the ledger, which needs its own headers. */
export interface LedgerWrite extends Write {
  readonly headers: Readonly<Record<string, string>>;
}

/** A write. A change can be sent again, since it sets the same values. */
const put = (
  url: string,
  {
    method,
    operation,
    query = {},
    headers,
    body,
  }: Omit<Write, 'path'> & Pick<Read, 'headers'>,
): HttpRequest => ({
  method,
  url,
  headers: { accept: 'application/json', ...headers },
  query,
  body: { kind: 'json', value: body },
  operation,
  retrySafe: method === 'PUT',
});

/** A write to the account of the company. */
export const accountWrite = (
  { tenant }: CallContext,
  { path, ...write }: Write,
): HttpRequest => put(`${BASE}/account/${tenant.tenantId}/${path}`, write);

/** The delete of a record that then is gone. */
export const accountErase = (
  { tenant }: CallContext,
  { path, operation }: Pick<Write, 'path' | 'operation'>,
): HttpRequest => ({
  method: 'DELETE',
  url: `${BASE}/account/${tenant.tenantId}/${path}`,
  headers: { accept: 'application/json' },
  operation,
  retrySafe: true,
});

/** An address of the ledger of the company. */
function ledgerUrl({ tenant }: CallContext, path: string): Result<string> {
  const { businessUuid } = tenant.attributes;
  return businessUuid === undefined
    ? err(createError('auth_required'))
    : ok(`${BASE}/businesses/${businessUuid}/${path}`);
}

/** What an address of the ledger answers to a request, read with the schema. */
async function ledgerAnswer<T>(
  ctx: CallContext,
  schema: z.ZodType<T>,
  ask: { readonly path: string; toRequest(url: string): HttpRequest },
): Promise<Result<T>> {
  const url = ledgerUrl(ctx, ask.path);
  if (!url.ok) {
    return url;
  }
  const found = await ctx.http.json(ask.toRequest(url.value), schema);
  return found.ok ? ok(found.value.value) : found;
}

/** What an address of the ledger answers, read with the schema. */
export const ledgerJson = async <T>(
  ctx: CallContext,
  schema: z.ZodType<T>,
  { path, ...read }: Read,
): Promise<Result<T>> =>
  await ledgerAnswer(ctx, schema, { path, toRequest: url => get(url, read) });

/** What a write to the ledger answers, read with the schema. */
export const ledgerWrite = async <T>(
  ctx: CallContext,
  schema: z.ZodType<T>,
  { path, ...write }: LedgerWrite,
): Promise<Result<T>> =>
  await ledgerAnswer(ctx, schema, { path, toRequest: url => put(url, write) });
