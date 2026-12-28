// The adapter for FreshBooks' API as of 2023-09-25, the newest version that an address names.
// Limits: the pages give no number (https://www.freshbooks.com/api/limits). The headers of real
// answers do (2026-12-25): x-ratelimit-limit is 600 for most addresses and 100 for the reports of
// the ledger, in a window of 60 seconds that starts with the first call.

import { AdapterId } from '@billfold/server/connector';
import type { Adapter } from '@billfold/server/connector';
import { accounts } from './account';
import {
  ACCOUNT,
  BANK_TRANSACTION,
  BILL,
  BILL_PAYMENT,
  CONTACT,
  CREDIT_NOTE,
  INVOICE,
  ITEM,
  JOURNAL_ENTRY,
  LEDGER_LINE,
  PAYMENT,
  TAX_RATE,
} from './capabilities';
import { bankTransactions } from './bank';
import { bills } from './bill';
import { billPayments } from './bill-payment';
import { classify } from './classify';
import { company } from './company';
import { contacts } from './contact';
import { creditNotes } from './credit-note';
import { invoices } from './invoice';
import { items } from './item';
import { journalEntries } from './journal';
import { ledger } from './ledger';
import { payments } from './payment';
import { taxRates } from './tax';
import { webhookSetup } from './webhook-setup';

// Core computes the reports from the ledger lines.
const ACCRUAL = { basis: ['accrual'] } as const;
// Every posting of a document names it, so core can also count each one when it is paid.
const BOTH_BASES = { basis: ['accrual', 'cash'] } as const;

const CAPABILITIES: Adapter['capabilities'] = {
  // A client and a vendor are two records.
  contactRoles: 'separate',
  currencies: 'any',
  // The books of each currency are apart, with no exchange rate (test company, 2026-12-26).
  ledgerCurrencies: 'home_only',
  // Money that is paid back lowers the credit or the payment it came from. No record is made of it.
  absent: ['vendor_credit', 'refund', 'vendor_refund'],
  objects: {
    account: ACCOUNT,
    bank_transaction: BANK_TRANSACTION,
    bill: BILL,
    bill_payment: BILL_PAYMENT,
    contact: CONTACT,
    credit_note: CREDIT_NOTE,
    invoice: INVOICE,
    item: ITEM,
    journal_entry: JOURNAL_ENTRY,
    ledger_line: LEDGER_LINE,
    payment: PAYMENT,
    tax_rate: TAX_RATE,
  },
  reports: {
    trial_balance: BOTH_BASES,
    profit_and_loss: BOTH_BASES,
    balance_sheet: BOTH_BASES,
    general_ledger: ACCRUAL,
    // The records name every use of a payment and a credit with its day, so past days work too.
    aged_receivables: { ...ACCRUAL, anyDay: true },
    aged_payables: { ...ACCRUAL, anyDay: true },
  },
};

const LIMITS: Adapter['limits'] = [
  { kind: 'rate', scope: 'tenant', limit: 600, windowMs: 60_000 },
];

export const adapterOf = (): Adapter => ({
  id: AdapterId.parse('2023-09-25'),
  capabilities: CAPABILITIES,
  limits: LIMITS,
  classify,
  company,
  objects: {
    account: accounts,
    bank_transaction: bankTransactions,
    bill: bills,
    bill_payment: billPayments,
    contact: contacts,
    credit_note: creditNotes,
    invoice: invoices,
    item: items,
    journal_entry: journalEntries,
    payment: payments,
    tax_rate: taxRates,
  },
  ledger,
  webhookSetup,
});
