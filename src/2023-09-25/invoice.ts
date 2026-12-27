// Reads, creates, changes and deletes invoices. How one is read is in map/invoice.ts.
// Written from https://www.freshbooks.com/api/invoices (opened 2026-12-26), and from the answers of a
// test company the same day.
// - An invoice is made as a draft, or in the books with the status sent. Neither sends an email.
// - The lines that are sent replace those there. A discount of the whole invoice is read as a line, so
//   it goes too.
// - The due day is kept as days after the day of the invoice, so a change of one day needs the other.
// - FreshBooks refuses to delete an invoice that has a payment.

import type { InvoiceUpdate } from '@billfold/server';
import { ok } from '@billfold/server/connector';
import type {
  CallContext,
  HandlerOf,
  Result,
} from '@billfold/server/connector';
import { deletedOf } from './deleted';
import { given } from './map/body';
import type { Body } from './map/body';
import {
  NO_VALUE,
  contactFor,
  dueDays,
  headIssues,
  linesFor,
  saleLine,
  unsupported,
} from './map/document-body';
import type { Now } from './map/document-body';
import { DRAFT, INVOICES } from './map/invoice';
import type { Source } from './map/invoice';
import { areTaxed } from './map/lines';
import { completeOne, completedReadsOf, getOf } from './reads';
import { changeOne, createOne, deleteOf } from './writes';

const { endpoint } = INVOICES;
const read = getOf(endpoint);

const SENT = 2;

const nowOf = (source: Source): Now => ({
  currency: source.currency_code,
  taxMode: areTaxed(source.lines) ? 'exclusive' : 'none',
  issueDate: source.create_date,
  dueDate: source.due_date,
});

/** The status to write, or nothing when it stays. An invoice in the books does not leave them. */
function statusTo(
  { post }: InvoiceUpdate,
  source: Source | undefined,
): number | undefined {
  if (source === undefined) {
    return post === true ? SENT : DRAFT;
  }
  return post === true && source.status === DRAFT ? SENT : undefined;
}

const postIssues = ({ post }: InvoiceUpdate, source: Source | undefined) =>
  post === false && source !== undefined && source.status !== DRAFT
    ? [{ path: 'post', message: NO_VALUE }]
    : [];

const headTo = (fields: InvoiceUpdate) => ({
  invoice_number: fields.number,
  create_date: fields.issueDate,
  currency_code: fields.currency,
  po_number: fields.reference,
  notes: fields.memo,
});

/** A line for goods or services, and not for time. */
const itemLine: typeof saleLine = (line, setting) => ({
  type: 0,
  ...saleLine(line, setting),
});

/** The body of a write. `source` is the invoice as it is, for a change. */
async function bodyOf(
  ctx: CallContext,
  fields: InvoiceUpdate & Pick<Now, 'currency'>,
  source?: Source,
): Promise<Result<Body>> {
  const now = source === undefined ? undefined : nowOf(source);
  const issues = [...headIssues(fields, now), ...postIssues(fields, source)];
  if (issues.length > 0) {
    return unsupported(issues);
  }
  const client = contactFor('customer', fields.contactId);
  if (!client.ok) {
    return client;
  }
  const lines = await linesFor(ctx, fields, itemLine);
  return lines.ok
    ? ok(
        given({
          ...headTo(fields),
          customerid: client.value,
          due_offset_days: dueDays(fields, now),
          status: statusTo(fields, source),
          lines: lines.value,
          discount_value: lines.value === undefined ? undefined : 0,
        }),
      )
    : lines;
}

export const invoices: HandlerOf<'invoice'> = {
  ...completedReadsOf(INVOICES),
  create: async (ctx, input) => {
    const body = await bodyOf(ctx, input);
    return body.ok
      ? await completeOne(
          ctx,
          INVOICES,
          await createOne(ctx, endpoint, body.value),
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
          INVOICES,
          await changeOne(ctx, endpoint, { id, body: body.value }),
        )
      : body;
  },
  delete: deleteOf(endpoint),
  listDeleted: deletedOf([
    {
      path: endpoint.path,
      names: endpoint.names,
      type: 'invoice',
      searches: true,
    },
  ]),
};
