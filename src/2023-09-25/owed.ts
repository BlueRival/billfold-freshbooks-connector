// Checks money against the invoice or the bill it is for, before anything is written.
// Written from the answers of a test company on 2026-12-26: FreshBooks takes the contact from the
// document, turns what is paid beyond an invoice into a credit without an error, and puts a draft in
// the books when it is paid. So the document is read first, and what does not fit is refused.

import type { Invoice, PaymentCreate } from '@billfold/server';
import { createError, err, ok } from '@billfold/server/connector';
import type { Result } from '@billfold/server/connector';
import { notThere, rejected } from './map/document-body';

const OTHER_CONTACT = 'This is not the contact of the document.';
const OTHER_CURRENCY = 'This is not the currency of the document.';
const OVER = 'This is more than the document still owes.';
const A_DRAFT = 'The document is a draft.';

const DOCUMENT = 'allocations.0.documentId';

/** What is known of the document. */
type Owing = Pick<Invoice, 'contactId' | 'currency' | 'balance' | 'status'>;

type Paying = Pick<PaymentCreate, 'contactId' | 'currency' | 'amount'>;

/** Whether the money can be put on the document that was read for it. */
export function checkOwed(paying: Paying, found: Result<Owing>): Result<void> {
  if (!found.ok) {
    return found.error.code === 'not_found'
      ? rejected([notThere(DOCUMENT)])
      : found;
  }
  const owing = found.value;
  const issues = [
    ...(paying.contactId === owing.contactId
      ? []
      : [{ path: 'contactId', message: OTHER_CONTACT }]),
    ...(paying.currency === owing.currency
      ? []
      : [{ path: 'currency', message: OTHER_CURRENCY }]),
    ...(owing.status === 'draft' ? [{ path: DOCUMENT, message: A_DRAFT }] : []),
  ];
  if (issues.length > 0) {
    return rejected(issues);
  }
  return paying.amount <= owing.balance
    ? ok(undefined)
    : err(
        createError('rejected', {
          reason: 'over_allocated',
          issues: [{ path: 'allocations.0.amount', message: OVER }],
        }),
      );
}
