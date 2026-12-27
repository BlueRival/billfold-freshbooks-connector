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

/** A read of the ledger of the company. */
function ledgerRead(
  { tenant }: CallContext,
  { path, ...read }: Read,
): Result<HttpRequest> {
  const { businessUuid } = tenant.attributes;
  return businessUuid === undefined
    ? err(createError('auth_required'))
    : ok(get(`${BASE}/businesses/${businessUuid}/${path}`, read));
}

/** What an address of the ledger answers, read with the schema. */
export async function ledgerJson<T>(
  ctx: CallContext,
  schema: z.ZodType<T>,
  read: Read,
): Promise<Result<T>> {
  const request = ledgerRead(ctx, read);
  if (!request.ok) {
    return request;
  }
  const found = await ctx.http.json(request.value, schema);
  return found.ok ? ok(found.value.value) : found;
}
