// Creates a record of an account, and changes one by its id.
// Written from https://www.freshbooks.com/api/active_deleted: a change is a PUT to the address of the
// record. The answer has the whole record, as a read does. A create is not sent again after a lost
// answer, because FreshBooks takes no key that would keep it from making a second record.

import { createError, err, ok } from '@billfold/server/connector';
import type { CallContext, Result } from '@billfold/server/connector';
import type { Body } from './map/body';
import { ID, one, recordOf } from './reads';
import type { Endpoint } from './reads';
import { accountWrite } from './request';

export async function createOne<V, R>(
  ctx: CallContext,
  endpoint: Endpoint<V, R>,
  body: Body,
): Promise<Result<R>> {
  const request = accountWrite(ctx, {
    method: 'POST',
    path: endpoint.path,
    operation: `${endpoint.type}.create`,
    query: endpoint.query,
    body: { [endpoint.names[1]]: body },
  });
  const found = await ctx.http.json(request, one(endpoint));
  return recordOf(found.ok ? ok(found.value.value) : found);
}

export async function changeOne<V, R>(
  ctx: CallContext,
  endpoint: Endpoint<V, R>,
  { id, body }: { readonly id: string; readonly body: Body },
): Promise<Result<R>> {
  if (!ID.test(id)) {
    return err(createError('not_found'));
  }
  const request = accountWrite(ctx, {
    method: 'PUT',
    path: `${endpoint.path}/${id}`,
    operation: `${endpoint.type}.update`,
    query: endpoint.query,
    body: { [endpoint.names[1]]: body },
  });
  const found = await ctx.http.json(request, one(endpoint));
  return recordOf(found.ok ? ok(found.value.value) : found);
}
