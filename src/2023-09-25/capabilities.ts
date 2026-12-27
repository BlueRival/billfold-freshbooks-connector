// What this adapter can do with each type of record, in the unified model's terms.
// Every record is read only for now. The reasons for each field are in the header of its handler.

import type { FieldCapability } from '@billfold/server';

const READ = {
  read: true,
  create: 'unsupported',
  update: 'unsupported',
} as const;

const UNREAD = { ...READ, read: false } as const;

/** Fields that are read and never written, apart from those that are never filled. */
function readOnly(
  read: readonly string[],
  unread: readonly string[],
): Readonly<Record<string, FieldCapability>> {
  return Object.fromEntries([
    ...read.map((name): [string, FieldCapability] => [name, READ]),
    ...unread.map((name): [string, FieldCapability] => [name, UNREAD]),
  ]);
}

// No list can ask for what changed yet: the time zone of FreshBooks' times is not known.
const READS = {
  createModes: [],
  modifiedSince: 'none',
  optimisticConcurrency: false,
} as const;

const TIMES = ['version', 'createdAt', 'updatedAt'] as const;

export const ACCOUNT = {
  ...READS,
  fields: readOnly(
    ['id', 'status', 'code', 'name', 'type', 'currency', 'parentId'],
    [...TIMES, 'description', 'taxRateId'],
  ),
} as const;

export const CONTACT = {
  ...READS,
  fields: readOnly(
    [
      'id',
      'status',
      'name',
      'isCustomer',
      'isVendor',
      'companyName',
      'firstName',
      'lastName',
      'email',
      'phone',
      'website',
      'taxNumber',
      'currency',
      'accountNumber',
      'addresses',
      'addresses.kind',
      'addresses.line1',
      'addresses.line2',
      'addresses.city',
      'addresses.region',
      'addresses.postalCode',
      'addresses.country',
      'addresses.countryCode',
    ],
    [...TIMES, 'addresses.line3'],
  ),
} as const;

export const ITEM = {
  ...READS,
  fields: readOnly(
    [
      'id',
      'status',
      'name',
      'code',
      'description',
      'type',
      'sales',
      'sales.unitPrice',
      'sales.taxRateId',
      'quantityOnHand',
    ],
    [
      ...TIMES,
      'sales.accountId',
      'sales.description',
      'purchase',
      'purchase.unitPrice',
      'purchase.accountId',
      'purchase.taxRateId',
      'purchase.description',
    ],
  ),
} as const;

export const TAX_RATE = {
  ...READS,
  fields: readOnly(
    ['id', 'status', 'name', 'ratePercent'],
    [...TIMES, 'code', 'appliesTo'],
  ),
} as const;

export const INVOICE = {
  ...READS,
  fields: readOnly(
    [
      'id',
      'number',
      'contactId',
      'status',
      'issueDate',
      'dueDate',
      'currency',
      'taxMode',
      'reference',
      'memo',
      'lines',
      'lines.id',
      'lines.description',
      'lines.quantity',
      'lines.unitPrice',
      'lines.amount',
      'subtotal',
      'taxTotal',
      'total',
      'balance',
    ],
    [
      ...TIMES,
      'exchangeRate',
      'lines.itemId',
      'lines.accountId',
      'lines.discountPercent',
      'lines.taxRateId',
      'lines.taxAmount',
      'lines.tracking',
      'lines.tracking.categoryId',
      'lines.tracking.optionId',
    ],
  ),
} as const;

export const PAYMENT = {
  ...READS,
  fields: readOnly(
    [
      'id',
      'status',
      'contactId',
      'date',
      'currency',
      'amount',
      'memo',
      'allocations',
      'allocations.documentType',
      'allocations.documentId',
      'allocations.amount',
      'unallocated',
    ],
    [...TIMES, 'exchangeRate', 'accountId', 'reference'],
  ),
} as const;

export const BILL = {
  ...READS,
  fields: readOnly(
    [
      'id',
      'number',
      'contactId',
      'status',
      'issueDate',
      'dueDate',
      'currency',
      'taxMode',
      'lines',
      'lines.id',
      'lines.description',
      'lines.quantity',
      'lines.unitPrice',
      'lines.amount',
      'lines.taxAmount',
      'subtotal',
      'taxTotal',
      'total',
      'balance',
    ],
    [
      ...TIMES,
      'exchangeRate',
      'reference',
      'memo',
      'lines.itemId',
      'lines.accountId',
      'lines.discountPercent',
      'lines.taxRateId',
      'lines.tracking',
      'lines.tracking.categoryId',
      'lines.tracking.optionId',
    ],
  ),
} as const;

// The fields of a payment are the same whichever way the money goes.
export const BILL_PAYMENT = PAYMENT;

export const JOURNAL_ENTRY = {
  ...READS,
  fields: readOnly(
    [
      'id',
      'status',
      'number',
      'date',
      'currency',
      'memo',
      'lines',
      'lines.id',
      'lines.accountId',
      'lines.side',
      'lines.amount',
    ],
    [
      ...TIMES,
      'exchangeRate',
      'lines.description',
      'lines.contactId',
      'lines.taxRateId',
      'lines.taxAmount',
      'lines.tracking',
      'lines.tracking.categoryId',
      'lines.tracking.optionId',
    ],
  ),
} as const;

export const LEDGER_LINE = {
  ...READS,
  fields: readOnly(
    [
      'id',
      'sourceType',
      'sourceId',
      'date',
      'accountId',
      'side',
      'amount',
      'currency',
      'homeAmount',
      'description',
    ],
    ['contactId', 'tracking', 'tracking.categoryId', 'tracking.optionId'],
  ),
} as const;
