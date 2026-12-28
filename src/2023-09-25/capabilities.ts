// What this adapter can do with each type of record, in the unified model's terms.
// The reasons for each field are in the header of its handler.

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

const READS = {
  createModes: [],
  modifiedSince: 'none',
  optimisticConcurrency: false,
} as const;

// FreshBooks does not say that every change of a record moves its time.
const CHANGES = { ...READS, modifiedSince: 'best_effort' } as const;

// FreshBooks sends webhooks for these (https://www.freshbooks.com/api/webhooks, read 2026-12-26).
const WEBHOOKS = { webhooks: true } as const;

const WRITE = { read: true, create: 'optional', update: 'optional' } as const;
const NEW = { read: true, create: 'required', update: 'unsupported' } as const;
const STATUS = {
  read: true,
  create: 'unsupported',
  update: 'optional',
} as const;

// FreshBooks cuts a longer text without an error (test company, 2026-12-26).
const text = (maxLength: number) => ({ ...WRITE, maxLength });

const TIMES = ['version', 'createdAt', 'updatedAt'] as const;

export const ACCOUNT = {
  ...READS,
  fields: readOnly(
    ['id', 'status', 'code', 'name', 'type', 'currency', 'parentId'],
    [...TIMES, 'description', 'taxRateId'],
  ),
} as const;

// A client and a vendor hold texts of other lengths, which the cases say. A country is any text, and one
// that is a code is read as countryCode too.
const kindsOf = (...values: readonly string[]) => ({
  ...WRITE,
  create: 'required' as const,
  values,
});

export const CONTACT = {
  ...CHANGES,
  ...WEBHOOKS,
  fields: {
    ...readOnly(
      ['id', 'createdAt', 'updatedAt', 'companyName', 'addresses.countryCode'],
      ['version', 'addresses.line3'],
    ),
    status: STATUS,
    name: { ...text(255), create: 'required' as const },
    isCustomer: NEW,
    isVendor: NEW,
    firstName: text(255),
    lastName: text(255),
    email: text(255),
    phone: text(25),
    website: text(255),
    taxNumber: text(30),
    currency: WRITE,
    accountNumber: text(20),
    addresses: WRITE,
    'addresses.kind': kindsOf('billing', 'shipping'),
    'addresses.line1': text(50),
    'addresses.line2': text(50),
    'addresses.city': text(50),
    'addresses.region': text(50),
    'addresses.postalCode': text(13),
    'addresses.country': text(50),
  },
  cases: [
    {
      when: { isCustomer: true },
      fields: {
        firstName: text(50),
        lastName: text(50),
        email: text(100),
        website: UNREAD,
        accountNumber: UNREAD,
        'addresses.line2': text(255),
      },
    },
    {
      when: { isVendor: true },
      fields: { taxNumber: UNREAD, 'addresses.kind': kindsOf('billing') },
    },
  ],
};

// An item with an inventory count is not made here: the unified item has no count to write.
export const ITEM = {
  ...CHANGES,
  ...WEBHOOKS,
  fields: {
    ...readOnly(
      ['id', 'updatedAt', 'quantityOnHand'],
      [
        'version',
        'createdAt',
        'sales.accountId',
        'sales.description',
        'purchase',
        'purchase.unitPrice',
        'purchase.accountId',
        'purchase.taxRateId',
        'purchase.description',
      ],
    ),
    status: STATUS,
    name: { ...text(255), create: 'required' as const },
    code: text(255),
    description: WRITE,
    type: { ...NEW, values: ['non_inventory'] },
    sales: WRITE,
    'sales.unitPrice': WRITE,
    'sales.taxRateId': WRITE,
  },
};

export const TAX_RATE = {
  ...CHANGES,
  ...WEBHOOKS,
  fields: {
    ...readOnly(
      ['id', 'updatedAt', 'status'],
      ['version', 'createdAt', 'code', 'appliesTo', 'reportedLikeId'],
    ),
    name: { ...text(15), create: 'required' as const },
    ratePercent: { ...WRITE, create: 'required' as const },
  },
};

// FreshBooks works out every amount, so a line has a quantity and a price or neither, and its tax is not
// written. A tax is always beside the amounts, never in them.
const LINES = {
  lines: { ...WRITE, create: 'required' as const },
  'lines.description': WRITE,
  'lines.quantity': { ...WRITE, needs: ['lines.unitPrice'] },
  'lines.unitPrice': { ...WRITE, needs: ['lines.quantity'] },
  'lines.amount': { ...WRITE, create: 'required' as const },
  'lines.taxRateId': WRITE,
};
const NOT_IN_LINES = [
  'lines.itemId',
  'lines.discountPercent',
  'lines.tracking',
  'lines.tracking.categoryId',
  'lines.tracking.optionId',
];
const DOCUMENT = {
  contactId: { ...WRITE, create: 'required' as const },
  issueDate: { ...WRITE, create: 'required' as const },
  currency: WRITE,
  taxMode: {
    ...WRITE,
    create: 'required' as const,
    values: ['exclusive', 'none'],
  },
  ...LINES,
};
const TOTALS = ['id', 'status', 'lines.id', 'subtotal', 'taxTotal', 'total'];

export const INVOICE = {
  ...CHANGES,
  ...WEBHOOKS,
  createModes: ['draft', 'posted'] as const,
  fields: {
    ...readOnly(
      [...TOTALS, 'createdAt', 'updatedAt', 'balance'],
      [
        'version',
        'exchangeRate',
        'lines.accountId',
        'lines.taxAmount',
        ...NOT_IN_LINES,
      ],
    ),
    ...DOCUMENT,
    number: text(10),
    dueDate: WRITE,
    reference: text(255),
    memo: WRITE,
  },
};

export const CREDIT_NOTE = {
  ...READS,
  ...WEBHOOKS,
  createModes: ['posted'] as const,
  fields: {
    ...readOnly(
      [
        ...TOTALS,
        'updatedAt',
        'balance',
        'allocations',
        'allocations.documentId',
        'allocations.amount',
        'allocations.date',
      ],
      [
        'version',
        'createdAt',
        'exchangeRate',
        'reference',
        'lines.accountId',
        'lines.taxAmount',
        ...NOT_IN_LINES,
      ],
    ),
    ...DOCUMENT,
    number: text(10),
    memo: WRITE,
  },
};

export const BILL = {
  ...CHANGES,
  ...WEBHOOKS,
  createModes: ['posted'] as const,
  fields: {
    ...readOnly(
      [...TOTALS, 'createdAt', 'updatedAt', 'balance', 'lines.taxAmount'],
      ['version', 'exchangeRate', 'reference', 'memo', ...NOT_IN_LINES],
    ),
    ...DOCUMENT,
    'lines.accountId': { ...WRITE, create: 'required' as const },
    number: text(20),
    dueDate: WRITE,
  },
};

// A payment is made and deleted, never changed. It is for one invoice or bill, in full.
const MADE = { read: true, create: 'optional', update: 'unsupported' } as const;
const NOT_IN_PAYMENTS = [
  'version',
  'createdAt',
  'exchangeRate',
  'accountId',
] as const;
const paymentFields = (document: 'invoice' | 'bill') => ({
  ...readOnly(['id', 'status', 'unallocated'], NOT_IN_PAYMENTS),
  contactId: NEW,
  date: NEW,
  currency: NEW,
  amount: NEW,
  memo: MADE,
  allocations: { ...MADE, maxItems: 1 },
  'allocations.documentType': { ...NEW, values: [document] },
  'allocations.documentId': NEW,
  'allocations.amount': { ...NEW, equals: 'amount' },
});

export const PAYMENT = {
  ...CHANGES,
  ...WEBHOOKS,
  fields: {
    ...paymentFields('invoice'),
    ...readOnly(['updatedAt', 'reference', 'allocations.date'], []),
  },
};

export const BILL_PAYMENT = {
  ...READS,
  fields: {
    ...paymentFields('bill'),
    ...readOnly([], ['updatedAt', 'reference', 'allocations.date']),
    allocations: { ...NEW, maxItems: 1 },
  },
};

// An expense for money that was spent, an other income for money that was received. Each has one line with the whole
// amount, its tax in it. Neither is made in another account than the one for petty cash, nor moved to one.
export const BANK_TRANSACTION = {
  ...CHANGES,
  createModes: ['posted'] as const,
  fields: {
    ...readOnly(
      [
        'id',
        'status',
        'createdAt',
        'updatedAt',
        'subtotal',
        'taxTotal',
        'total',
      ],
      [
        'version',
        'number',
        'exchangeRate',
        'lines.id',
        'lines.description',
        'lines.quantity',
        'lines.unitPrice',
        ...NOT_IN_LINES,
      ],
    ),
    direction: NEW,
    accountId: NEW,
    contactId: WRITE,
    date: { ...WRITE, create: 'required' as const },
    currency: WRITE,
    taxMode: {
      ...WRITE,
      create: 'required' as const,
      values: ['inclusive', 'none'],
    },
    reference: text(255),
    memo: WRITE,
    lines: { ...WRITE, create: 'required' as const, maxItems: 1 },
    'lines.accountId': { ...WRITE, create: 'required' as const },
    'lines.amount': { ...WRITE, create: 'required' as const },
    'lines.taxRateId': WRITE,
    'lines.taxAmount': { ...WRITE, needs: ['lines.taxRateId'] },
  },
  cases: [
    {
      when: { direction: 'spent' },
      fields: { reference: { ...WRITE, create: 'unsupported' as const } },
    },
    {
      when: { direction: 'received' },
      fields: {
        contactId: { ...WRITE, create: 'unsupported' as const },
        memo: text(255),
      },
    },
  ],
};

export const JOURNAL_ENTRY = {
  ...READS,
  createModes: ['posted'] as const,
  fields: {
    ...readOnly(
      ['id', 'status', 'lines.id'],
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
    number: { ...text(11), create: 'required' as const },
    date: { ...WRITE, create: 'required' as const },
    currency: WRITE,
    memo: WRITE,
    lines: { ...WRITE, create: 'required' as const },
    'lines.accountId': { ...WRITE, create: 'required' as const },
    'lines.side': { ...WRITE, create: 'required' as const },
    'lines.amount': { ...WRITE, create: 'required' as const },
  },
};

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
