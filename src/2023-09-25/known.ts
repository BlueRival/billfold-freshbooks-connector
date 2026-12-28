// What a line names in FreshBooks' own terms, and its unified id.
// Written from https://www.freshbooks.com/api/taxes, https://www.freshbooks.com/api/expense_categories and
// the answers of a test company on 2026-12-26.
// - A line holds a tax by name and percent, never by id. A second tax of the same name is refused (errno
//   13002), so the name finds it. One whose percent has changed since is another tax now.
// - A line of a bill holds a category of expenses. No category names its account (`account_uuid` was
//   null for each of the 59), and each had exactly one expense account of the same name. A category
//   whose name fits no expense account, or more than one, has no account here.

import { ok } from '@billfold/server/connector';
import type { CallContext, Result } from '@billfold/server/connector';
import { z } from 'zod';
import { chart } from './account';
import { allOf } from './reads';
import type { Endpoint } from './reads';

const Tax = z.object({ id: z.int(), name: z.string(), amount: z.string() });
export type Tax = Readonly<z.infer<typeof Tax>>;

const TAXES: Endpoint<Tax, Tax> = {
  path: 'taxes/taxes',
  names: ['taxes', 'tax'],
  type: 'tax_rate',
  schema: Tax,
  map: tax => tax,
};

export const readTaxes = async (
  ctx: CallContext,
): Promise<Result<readonly Tax[]>> => await allOf(ctx, TAXES, {});

type Text = string | null | undefined;

/** The two taxes that a line can have, by name and percent. */
export interface LineTaxes {
  readonly name1: Text;
  readonly percent1: string | number | null | undefined;
  readonly name2: Text;
  readonly percent2: string | number | null | undefined;
}

/** The id of the one tax of a line. A line with two has none, because a unified line holds one. */
export function taxRateIdOf(
  { name1, percent1, name2, percent2 }: LineTaxes,
  taxes: readonly Tax[],
): string | undefined {
  const [first, ...others] = [
    { name: name1, percent: percent1 },
    { name: name2, percent: percent2 },
  ].filter(({ name }) => Boolean(name));
  const found =
    others.length > 0
      ? undefined
      : taxes.find(
          ({ name, amount }) =>
            name === first?.name && Number(amount) === Number(first.percent),
        );
  return found === undefined ? undefined : String(found.id);
}

const Category = z.object({
  id: z.int(),
  category: z.string(),
  vis_state: z.int(),
});
type Category = Readonly<z.infer<typeof Category>>;

const CATEGORIES: Endpoint<Category, Category> = {
  path: 'expenses/categories',
  names: ['categories', 'category'],
  type: 'bill.categories',
  schema: Category,
  map: category => category,
};

/** The id of the expense account of each name that only one of them has. */
export type ExpenseAccounts = ReadonlyMap<string, string>;

export async function readExpenseAccounts(
  ctx: CallContext,
): Promise<Result<ExpenseAccounts>> {
  const found = await chart(ctx, 'bill.accounts');
  if (!found.ok) {
    return found;
  }
  const expenses = found.value.filter(
    ({ account_type: type }) => type === 'expense',
  );
  const names = expenses.map(({ account_name: name }) => name);
  return ok(
    new Map(
      expenses
        .filter(
          ({ account_name: name }) =>
            names.indexOf(name) === names.lastIndexOf(name),
        )
        .map(({ account_name: name, account_uuid: id }) => [name, id]),
    ),
  );
}

interface Pair {
  readonly category: number;
  readonly account: string;
}

/** Each category with its expense account, apart from those that have none. */
async function readPairs(ctx: CallContext): Promise<Result<readonly Pair[]>> {
  const accounts = await readExpenseAccounts(ctx);
  if (!accounts.ok) {
    return accounts;
  }
  const found = await allOf(ctx, CATEGORIES, {});
  return found.ok
    ? ok(
        found.value.flatMap(({ id, category }) => {
          const account = accounts.value.get(category);
          return account === undefined ? [] : [{ category: id, account }];
        }),
      )
    : found;
}

/** The category of each expense account that has one, by the id of the account. */
export async function readCategories(
  ctx: CallContext,
): Promise<Result<ReadonlyMap<string, number>>> {
  const pairs = await readPairs(ctx);
  return pairs.ok
    ? ok(new Map(pairs.value.map(one => [one.account, one.category])))
    : pairs;
}

/** The expense account of each category that has one, by the id of the category. */
export async function readAccountsByCategory(
  ctx: CallContext,
): Promise<Result<ReadonlyMap<number, string>>> {
  const pairs = await readPairs(ctx);
  return pairs.ok
    ? ok(new Map(pairs.value.map(one => [one.category, one.account])))
    : pairs;
}
