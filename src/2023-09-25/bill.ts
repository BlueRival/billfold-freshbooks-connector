// Reads, creates, changes and deletes bills. How one is read is in map/bill.ts.
// Written from https://www.freshbooks.com/api/bills (opened 2026-12-26), and from the answers of a test
// company the same day.
// - A bill has no draft: it is in the books at once.
// - A change without lines is refused (errno 41002), so those that are there are sent again.
// - Each line needs a category of expenses, which known.ts finds by the account.
// - A bill can be deleted with its payments, and they go with it.

import type { BillUpdate, DocumentLineWrite } from '@billfold/server';
import { createError, err, ok } from '@billfold/server/connector';
import type {
  CallContext,
  HandlerOf,
  Result,
} from '@billfold/server/connector';
import { deletedOf } from './deleted';
import { readCategories } from './known';
import { BILLS, isTaxed } from './map/bill';
import type { Source } from './map/bill';
import { given } from './map/body';
import type { Body } from './map/body';
import {
  contactFor,
  dueDays,
  headIssues,
  lineTo,
  linesFor,
  unsupported,
} from './map/document-body';
import type { LineSetting, Now } from './map/document-body';
import { completeOne, completedReadsOf, getOf } from './reads';
import { changeOne, createOne, deleteOf } from './writes';

const { endpoint } = BILLS;
const read = getOf(endpoint);

const NOT_A_CATEGORY = 'This is no account that a bill can be put on.';

const nowOf = (source: Source): Now => ({
  currency: source.currency_code,
  taxMode: source.lines.some(isTaxed) ? 'exclusive' : 'none',
  issueDate: source.issue_date,
  dueDate: source.due_date,
});

const orNull = <T>(value: T | undefined): T | null => value ?? null;

/** The lines that are there, as a write takes them. */
const linesOf = ({ lines, currency_code: code }: Source): readonly Body[] =>
  lines.map(line => ({
    description: orNull(line.description),
    quantity: line.quantity,
    unit_cost: { ...line.unit_cost, code },
    categoryid: orNull(line.category?.id),
    tax_name1: orNull(line.tax_name1),
    tax_percent1: orNull(line.tax_percent1),
    tax_name2: orNull(line.tax_name2),
    tax_percent2: orNull(line.tax_percent2),
  }));

type Categories = ReadonlyMap<string, number>;

const categoryOf = (
  { accountId }: DocumentLineWrite,
  categories: Categories,
): number | undefined =>
  accountId === undefined ? undefined : categories.get(accountId);

const accountIssues = (
  lines: readonly DocumentLineWrite[],
  categories: Categories,
) =>
  lines.flatMap((line, index) =>
    categoryOf(line, categories) !== undefined
      ? []
      : [
          {
            path: `lines.${String(index)}.accountId`,
            message: NOT_A_CATEGORY,
          },
        ],
  );

const billLine =
  (categories: Categories) =>
  (line: DocumentLineWrite, setting: LineSetting): Body => {
    const { description, quantity, price, ...tax } = lineTo(line, setting);
    return {
      description,
      quantity,
      unit_cost: price,
      categoryid: orNull(categoryOf(line, categories)),
      tax_name1: tax.taxName,
      tax_percent1: tax.taxPercent,
    };
  };

/** The lines to write: those given, else the same as before. */
async function linesTo(
  ctx: CallContext,
  fields: BillUpdate & Pick<Now, 'currency'>,
  same: readonly Body[],
): Promise<Result<readonly Body[] | undefined>> {
  if (fields.lines === undefined) {
    return ok(same);
  }
  const categories = await readCategories(ctx);
  if (!categories.ok) {
    return categories;
  }
  const issues = accountIssues(fields.lines, categories.value);
  return issues.length > 0
    ? err(createError('rejected', { reason: 'account_not_allowed', issues }))
    : await linesFor(ctx, fields, billLine(categories.value));
}

const headTo = (fields: BillUpdate) => ({
  bill_number: fields.number,
  issue_date: fields.issueDate,
  currency_code: fields.currency,
});

/** The body of a write. `source` is the bill as it is, for a change. */
async function bodyOf(
  ctx: CallContext,
  fields: BillUpdate & Pick<Now, 'currency'>,
  source?: Source,
): Promise<Result<Body>> {
  const now = source === undefined ? undefined : nowOf(source);
  const issues = headIssues(fields, now);
  if (issues.length > 0) {
    return unsupported(issues);
  }
  const vendor = contactFor('vendor', fields.contactId);
  if (!vendor.ok) {
    return vendor;
  }
  const lines = await linesTo(
    ctx,
    fields,
    source === undefined ? [] : linesOf(source),
  );
  return lines.ok
    ? ok(
        given({
          vendorid: vendor.value,
          ...headTo(fields),
          due_offset_days: dueDays(fields, now),
          lines: lines.value,
        }),
      )
    : lines;
}

// A new bill must have a language and the days to its due day.
const NEW = { language: 'en', due_offset_days: 0 };

export const bills: HandlerOf<'bill'> = {
  ...completedReadsOf(BILLS),
  create: async (ctx, input) => {
    const body = await bodyOf(ctx, input);
    return body.ok
      ? await completeOne(
          ctx,
          BILLS,
          await createOne(ctx, endpoint, { ...NEW, ...body.value }),
        )
      : body;
  },
  update: async (ctx, id, changes) => {
    const source = await read(ctx, id);
    if (!source.ok) {
      return source;
    }
    const { currency_code: currency } = source.value;
    const body = await bodyOf(ctx, { currency, ...changes }, source.value);
    return body.ok
      ? await completeOne(
          ctx,
          BILLS,
          await changeOne(ctx, endpoint, { id, body: body.value }),
        )
      : body;
  },
  delete: deleteOf(endpoint),
  listDeleted: deletedOf([
    { path: endpoint.path, names: endpoint.names, type: 'bill' },
  ]),
};
