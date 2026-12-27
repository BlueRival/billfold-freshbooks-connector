// Reads the chart of accounts.
// Written from https://www.freshbooks.com/api/chart-of-accounts. The list is a report that answers
// every account at once, each with its sub accounts, one level deep. One account is read from the
// same list: the address of one account names its fields differently and needs a second call for its
// parent.
//
// The page names five types and only examples of the sub types. The ones below are those of a real
// account (2026-12-25). An account with another sub type gets the general type of its part of the books.

import { Account as UnifiedAccount } from '@billfold/server';
import type { AccountType, ListQuery } from '@billfold/server';
import { createError, err, ok } from '@billfold/server/connector';
import type {
  CallContext,
  HandlerOf,
  Result,
} from '@billfold/server/connector';
import { z } from 'zod';
import { LEFT_OUT, present } from './map/common';
import type { Mapped } from './map/common';
import { kept, recordOf } from './reads';
import { ledgerRead } from './request';

const Fields = {
  account_uuid: z.string(),
  account_name: z.string(),
  account_number: z.string().nullish(),
  account_type: z.string(),
  account_sub_type: z.string().nullish(),
  system_account_name: z.string().nullish(),
  currency_code: z.string().nullish(),
  state: z.string(),
};
const SubAccount = z.object({
  ...Fields,
  parent_account_uuid: z.string().nullish(),
});
type SubAccount = z.infer<typeof SubAccount>;

const Chart = z
  .object({
    response: z.object({
      result: z.object({
        journal_entry_accounts: z.array(
          z.object({ ...Fields, sub_accounts: z.array(SubAccount) }),
        ),
      }),
    }),
  })
  .transform(({ response: { result } }): readonly SubAccount[] =>
    result.journal_entry_accounts.flatMap(({ sub_accounts: subs, ...main }) => [
      main,
      ...subs,
    ]),
  );

const TYPES: Readonly<Record<string, AccountType>> = {
  asset: 'current_asset',
  liability: 'current_liability',
  equity: 'equity',
  income: 'income',
  expense: 'expense',
};

// The sub types and the accounts of the system that name a narrower unified type.
const NARROWER: Readonly<Record<string, AccountType>> = {
  'asset/Cash & Bank': 'bank',
  'asset/Property, Plant, and Equipment': 'fixed_asset',
  'expense/Cost of Goods Sold': 'cost_of_sales',
};
const BY_SYSTEM_NAME: Readonly<Record<string, AccountType>> = {
  'Accounts Receivable': 'accounts_receivable',
  'Accounts Payable': 'accounts_payable',
  'Credit Cards': 'credit_card',
};

const typeOf = (account: SubAccount): AccountType | undefined =>
  BY_SYSTEM_NAME[account.system_account_name ?? ''] ??
  NARROWER[`${account.account_type}/${account.account_sub_type ?? ''}`] ??
  TYPES[account.account_type];

const STATUSES: Readonly<Record<string, 'active' | 'archived'>> = {
  active: 'active',
  inactive: 'archived',
};

/** The unified account, left out when its type or state has no unified equivalent. */
export function accountFrom(account: SubAccount): Mapped<UnifiedAccount> {
  const type = typeOf(account);
  const status = STATUSES[account.state];
  if (type === undefined || status === undefined) {
    return LEFT_OUT;
  }
  return UnifiedAccount.safeParse(
    present({
      id: account.account_uuid,
      status,
      code: account.account_number,
      name: account.account_name,
      type,
      currency: account.currency_code,
      parentId: account.parent_account_uuid,
    }),
  ).data;
}

async function chart(
  ctx: CallContext,
  operation: string,
): Promise<Result<readonly SubAccount[]>> {
  const request = ledgerRead(ctx, {
    path: 'reports/chart_of_accounts',
    operation,
    query: { use_ledger_entries: 'true' },
  });
  if (!request.ok) {
    return request;
  }
  const found = await ctx.http.json(request.value, Chart);
  return found.ok ? ok(found.value.value) : found;
}

async function list(ctx: CallContext, query: ListQuery) {
  const found = await chart(ctx, 'account.list');
  if (!found.ok) {
    return found;
  }
  const items = kept(found.value.map(accountFrom), query);
  return items.ok ? ok({ items: items.value }) : items;
}

export const accounts: HandlerOf<'account'> = {
  list,
  get: async (ctx, id) => {
    const found = await chart(ctx, 'account.get');
    if (!found.ok) {
      return found;
    }
    const account = found.value.find(({ account_uuid: uuid }) => uuid === id);
    return account === undefined
      ? err(createError('not_found'))
      : recordOf(accountFrom(account));
  },
};
