// Bank transactions: the expenses, then the other incomes. How one is read is in bank-reads.ts, and how one is
// written in bank-writes.ts. An id names the kind, because the two can have the same number.
// FreshBooks sends webhooks for expenses and none for other incomes (https://www.freshbooks.com/api/webhooks), so the
// connector offers none for bank transactions.

import { createError, err } from '@billfold/server/connector';
import type { HandlerOf, Result } from '@billfold/server/connector';
import {
  EXPENSES,
  INCOMES,
  PARTS,
  readExpense,
  readIncome,
} from './bank-reads';
import {
  createExpense,
  createIncome,
  updateExpense,
  updateIncome,
} from './bank-writes';
import { deletedOf } from './deleted';
import { expenseId, incomeId } from './map/bank';
import { completeOne, listOf } from './reads';
import { deleteOf } from './writes';

const deleteExpense = deleteOf(EXPENSES.endpoint);
const deleteIncome = deleteOf(INCOMES.endpoint);

/** What to do with an id: one thing for an expense, the other for an income. */
async function byKind<T>(
  id: string,
  does: {
    readonly expense: (number: string) => Promise<Result<T>>;
    readonly income: (number: string) => Promise<Result<T>>;
  },
): Promise<Result<T>> {
  for (const kind of ['expense', 'income'] as const) {
    if (id.startsWith(`${kind}:`)) {
      return await does[kind](id.slice(kind.length + 1));
    }
  }
  return err(createError('not_found'));
}

export const bankTransactions: HandlerOf<'bank_transaction'> = {
  list: listOf(PARTS),
  get: async (ctx, id) =>
    await byKind(id, {
      expense: async number =>
        await completeOne(ctx, EXPENSES, await readExpense(ctx, number)),
      income: async number =>
        await completeOne(ctx, INCOMES, await readIncome(ctx, number)),
    }),
  create: async (ctx, input) =>
    input.direction === 'spent'
      ? await createExpense(ctx, input)
      : await createIncome(ctx, input),
  update: async (ctx, id, changes) =>
    await byKind(id, {
      expense: async number => await updateExpense(ctx, number, changes),
      income: async number => await updateIncome(ctx, number, changes),
    }),
  delete: async (ctx, id) =>
    await byKind(id, {
      expense: async number => await deleteExpense(ctx, number),
      income: async number => await deleteIncome(ctx, number),
    }),
  listDeleted: deletedOf([
    {
      path: EXPENSES.endpoint.path,
      names: EXPENSES.endpoint.names,
      type: 'bank_transaction',
      searches: true,
      idOf: expenseId,
    },
    {
      path: INCOMES.endpoint.path,
      names: INCOMES.endpoint.names,
      type: 'bank_transaction',
      idOf: incomeId,
    },
  ]),
};
