// Which accounts an expense or an other income was posted to.
// Neither record names the account that the money came into or went out of, and an other income does not name
// its account of income. The general ledger does, for each of them (https://www.freshbooks.com/api/general-ledger-report,
// and the answers of a test company on 2026-12-28).
// - An expense is posted to accounts of the type `expense`, its taxes too, and to the account of the money.
// - An other income is posted to one account of the type `income`, to a liability for each tax, and to the account of
//   the money, which is an asset.
// - What an app or the user enters goes through "Petty Cash", in every currency. New ones are written only to it.
// - A report is in one currency and spans at most ten years, so one is read for each currency and decade.

import { ok } from '@billfold/server/connector';
import type { CallContext, Result } from '@billfold/server/connector';
import { z } from 'zod';
import { chart } from './account';
import { ledgerJson } from './request';

/** What the ledger is asked for: the day and the currency of a record. */
interface Dated {
  readonly date: string;
  readonly amount: { readonly code: string };
}

/** The accounts of one record. */
export interface Accounts {
  readonly money?: string;
  readonly income?: string;
}

const Id = z.int().nullish();

const Account = z.object({
  sub_accountid: z.string(),
  account_type: z.string(),
  transactions: z
    .array(z.object({ entity_type: z.string(), expenseid: Id, incomeid: Id }))
    .readonly(),
});

const postingsOf = ({
  sub_accountid: account,
  account_type: type,
  transactions,
}: Readonly<z.infer<typeof Account>>) =>
  transactions.map(posting => ({ ...posting, account, type }));

const Report = z
  .object({
    response: z.object({
      result: z.object({
        general_ledger: z.object({
          data: z.array(z.object({ sub_accounts: z.array(Account) })),
        }),
      }),
    }),
  })
  .transform(({ response: { result } }) =>
    result.general_ledger.data
      .flatMap(({ sub_accounts: accounts }) => accounts)
      .flatMap(postingsOf),
  );
type Posting = Readonly<z.infer<typeof Report>[number]>;

/** The part of a record that a posting tells, or nothing for a tax and for what an expense was for. */
function partOf({ entity_type: entity, account, type }: Posting): Accounts {
  if (entity === 'expense') {
    return type === 'expense' ? {} : { money: account };
  }
  if (type === 'income') {
    return { income: account };
  }
  return type === 'asset' ? { money: account } : {};
}

interface Span {
  readonly currency: string;
  readonly from: string;
  readonly to: string;
}

/** The first and last day of each decade and currency that has a record. */
function spansOf(records: readonly Dated[]): readonly Span[] {
  const spans = new Map<string, Span>();
  for (const { date, amount } of records) {
    const key = `${amount.code} ${date.slice(0, 3)}`;
    const { from, to } = spans.get(key) ?? { from: date, to: date };
    spans.set(key, {
      currency: amount.code,
      from: date < from ? date : from,
      to: date > to ? date : to,
    });
  }
  return [...spans.values()];
}

/** The accounts of each expense or income among these records, by its id. */
export async function readAccounts(
  ctx: CallContext,
  entity: 'expense' | 'other_income',
  records: readonly Dated[],
): Promise<Result<ReadonlyMap<number, Accounts>>> {
  const accounts = new Map<number, Accounts>();
  for (const { currency, from, to } of spansOf(records)) {
    const found = await ledgerJson(ctx, Report, {
      path: 'reports/general_ledger',
      operation: 'bank_transaction.accounts',
      query: {
        locale: 'en',
        start_date: from,
        end_date: to,
        currency_code: currency,
      },
    });
    if (!found.ok) {
      return found;
    }
    for (const posting of found.value) {
      const id = posting.expenseid ?? posting.incomeid;
      if (posting.entity_type === entity && typeof id === 'number') {
        accounts.set(id, { ...accounts.get(id), ...partOf(posting) });
      }
    }
  }
  return ok(accounts);
}

/** The accounts that what is entered by hand is posted to. */
export async function readOwnAccounts(
  ctx: CallContext,
): Promise<Result<Accounts>> {
  const found = await chart(ctx, 'bank_transaction.chart');
  if (!found.ok) {
    return found;
  }
  const named = (name: string) =>
    found.value.find(({ system_account_name: own }) => own === name);
  const [cash, sales] = [named('Petty Cash'), named('Sales')];
  return ok({
    ...(cash === undefined ? {} : { money: cash.account_uuid }),
    ...(sales === undefined ? {} : { income: sales.account_uuid }),
  });
}
