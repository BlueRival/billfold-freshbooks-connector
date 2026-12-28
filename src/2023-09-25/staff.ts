// Who the signed-in user is among the staff of the account. A new expense must name one of them.
// Written from https://www.freshbooks.com/api/identity_model and from the answer of a test company (2026-12-28):
// `roles` has the account and the id of the user in it. An id that is not there is refused (errno 1004).

import { createError, err, ok } from '@billfold/server/connector';
import type { CallContext, Result } from '@billfold/server/connector';
import { z } from 'zod';

const Me = z.object({
  response: z.object({
    roles: z.array(
      z.object({ accountid: z.string().nullish(), userid: z.int().nullish() }),
    ),
  }),
});

export async function readStaffId(ctx: CallContext): Promise<Result<number>> {
  const found = await ctx.http.json(
    {
      method: 'GET',
      url: 'https://api.freshbooks.com/auth/api/v1/users/me',
      headers: { accept: 'application/json' },
      operation: 'bank_transaction.staff',
      retrySafe: true,
    },
    Me,
  );
  if (!found.ok) {
    return found;
  }
  const own = found.value.value.response.roles.find(
    ({ accountid: account }) => account === ctx.tenant.tenantId,
  );
  return typeof own?.userid === 'number'
    ? ok(own.userid)
    : err(createError('permission_denied'));
}
