// Reads the expenses and the other incomes with the accounts, the vendors and the taxes that they name.
// The sources are in map/bank.ts and bank-accounts.ts. The list of expenses takes `search[updated_min]`, and the one
// of other incomes ignores it (test company, 2026-12-28).

import type { BankTransaction } from '@billfold/server';
import { ok } from '@billfold/server/connector';
import type { CallContext, Result } from '@billfold/server/connector';
import { readAccounts } from './bank-accounts';
import type { Accounts } from './bank-accounts';
import { readVendorIds } from './contact';
import { readAccountsByCategory, readTaxes } from './known';
import { Expense, Income, expenseFrom, incomeFrom, isTaxed } from './map/bank';
import { notDeleted } from './map/common';
import type { Mapped } from './map/common';
import { completedPart, getOf } from './reads';
import type { Completed } from './reads';

type Many = Promise<Result<readonly Mapped<BankTransaction>[]>>;

/** What the expenses name: their accounts, their vendors and their taxes. */
interface Known {
  readonly accounts: ReadonlyMap<number, Accounts>;
  readonly categories: ReadonlyMap<number, string>;
  readonly vendors: ReadonlyMap<string, string>;
}

const NO_VENDORS: ReadonlyMap<string, string> = new Map();

/** The vendors are read only when an expense has the name of one. */
async function readKnown(
  ctx: CallContext,
  sources: readonly Expense[],
): Promise<Result<Known>> {
  const accounts = await readAccounts(ctx, 'expense', sources);
  if (!accounts.ok) {
    return accounts;
  }
  const categories = await readAccountsByCategory(ctx);
  if (!categories.ok) {
    return categories;
  }
  const vendors = sources.some(({ vendor }) => Boolean(vendor))
    ? await readVendorIds(ctx)
    : ok(NO_VENDORS);
  return vendors.ok
    ? ok({
        accounts: accounts.value,
        categories: categories.value,
        vendors: vendors.value,
      })
    : vendors;
}

const namesOf = (
  { expenseid: id, categoryid: category, vendor }: Expense,
  { accounts, categories, vendors }: Known,
) => ({
  accountId: accounts.get(id)?.money,
  lineAccountId: categories.get(category),
  contactId: vendors.get(vendor ?? ''),
});

async function expensesFrom(
  ctx: CallContext,
  sources: readonly Expense[],
): Many {
  if (sources.length === 0) {
    return ok([]);
  }
  const known = await readKnown(ctx, sources);
  if (!known.ok) {
    return known;
  }
  const taxes = sources.some(isTaxed) ? await readTaxes(ctx) : ok([]);
  return taxes.ok
    ? ok(
        sources.map(source =>
          expenseFrom(source, namesOf(source, known.value), taxes.value),
        ),
      )
    : taxes;
}

async function incomesFrom(ctx: CallContext, sources: readonly Income[]): Many {
  if (sources.length === 0) {
    return ok([]);
  }
  const accounts = await readAccounts(ctx, 'other_income', sources);
  if (!accounts.ok) {
    return accounts;
  }
  const taxes = sources.some(source => source.taxes.length > 0)
    ? await readTaxes(ctx)
    : ok([]);
  return taxes.ok
    ? ok(
        sources.map(source => {
          const { money, income } = accounts.value.get(source.incomeid) ?? {};
          const names = { accountId: money, lineAccountId: income };
          return incomeFrom(source, names, taxes.value);
        }),
      )
    : taxes;
}

export const EXPENSES: Completed<Expense, BankTransaction> = {
  endpoint: {
    path: 'expenses/expenses',
    names: ['expenses', 'expense'],
    type: 'bank_transaction',
    searches: true,
    schema: Expense,
    map: notDeleted,
  },
  complete: expensesFrom,
};

export const INCOMES: Completed<Income, BankTransaction> = {
  endpoint: {
    path: 'other_incomes/other_incomes',
    names: ['other_income', 'other_income'],
    type: 'bank_transaction',
    schema: Income,
    map: notDeleted,
  },
  complete: incomesFrom,
};

export const readExpense = getOf(EXPENSES.endpoint);
export const readIncome = getOf(INCOMES.endpoint);

export const PARTS = [completedPart(EXPENSES), completedPart(INCOMES)];
