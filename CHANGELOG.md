# Change log

## 0.1.2 - 2027-01-01

- SECURITY.md says that version 0 is strictly for non-production use, and that all our software is used at your own risk and has no warranty.
- SECURITY.md no longer promises a time for an answer or a fix for version 0.

## 0.1.1 - 2026-12-28

- Bank transactions: expenses and other incomes can be listed, read, made, changed and deleted.
- Before you update, add the scopes `user:expenses:read`, `user:expenses:write`, `user:other_income:read` and `user:other_income:write` to your app on the developer page of FreshBooks (only the two `read` ones if you only read). New sign-ins ask for them.
- Earlier sign-ins keep working as before. They have bank transactions after the user signs in again.
- Ledger lines of expenses and other incomes have the source type `bank_transaction` and its id, where they had `other`.
- Needs `@billfold/server` 0.1.3 or later.

## 0.1.0 - 2026-12-28

- First release for use. It needs `@billfold/server` 0.1. Before 1.0.0 a new minor version may change how you use it, and a new revision does not.

## 0.0.27 - 2026-12-28

- The license is now the Apache License 2.0, which includes a patent grant. It was MIT. Versions up to 0.0.26 keep the MIT license.

## 0.0.26 - 2026-12-27

- Internal: Codecov checks the coverage floor of 90 percent.

## 0.0.25 - 2026-12-27

- Fixed: the aged reports were refused while a record in another currency was open.

## 0.0.24 - 2026-12-27

- The trial balance, the profit and loss and the balance sheet can be read on the cash basis.

## 0.0.23 - 2026-12-27

- The aged receivables and payables can be made for a past day.
- An allocation of a prepayment or an overpayment has the day it was used.

## 0.0.22 - 2026-12-27

- Added: create, change and delete tax rates.
- Needs `@billfold/server` 0.0.86 or newer.

## 0.0.21 - 2026-12-27

- Added: `connection.webhooks` turns the webhooks of a company on and off.
- Needs `@billfold/server` 0.0.85 or newer.

## 0.0.20 - 2026-12-27

- `capabilities().absent` says that FreshBooks has no refunds.
- Needs `@billfold/server` 0.0.84 or newer.

## 0.0.19 - 2026-12-27

- Internal: no test calls the vendor.

## 0.0.18 - 2026-12-27

- Internal: coverage has a floor of 90 percent, and the tests are no longer counted.

## 0.0.17 - 2026-12-27

- Internal: the live tests use the shared helpers of the testkit.

## 0.0.16 - 2026-12-27

- The README shows how to install the package, with a first example.

## 0.0.15 - 2026-12-27

- Internal: Bump oxlint from 1.98.0 to 1.99.0

## 0.0.14 - 2026-12-27

- Internal: the recorder of the live tests reads an answer once.

## 0.0.13 - 2026-12-27

- Internal: a command that loads test data into an empty FreshBooks company.

## 0.0.12 - 2026-12-27

- Added: get the aged payables, and see in `capabilities()` what FreshBooks does not have.

## 0.0.11 - 2026-12-27

- Added: read the webhooks of FreshBooks with `readWebhook`.

## 0.0.10 - 2026-12-27

- Added: write contacts, items, invoices, credit notes, bills, payments and journal entries.

## 0.0.9 - 2026-12-27

- Added: read credit notes, prepayments and overpayments, and get the aged receivables.

## 0.0.8 - 2026-12-27

- Fixed: an invoice with a surcharge failed the whole list.

## 0.0.7 - 2026-12-27

- Added: times on records, lists of what changed since a moment, and lists of what was deleted.

## 0.0.6 - 2026-12-27

- Added: read journal entries and ledger lines, and get the reports made from them.

## 0.0.5 - 2026-12-27

- Added: read bills and bill payments.

## 0.0.4 - 2026-12-27

- Added: read clients and vendors as contacts.

## 0.0.3 - 2026-12-27

- Added: read payments made on invoices.

## 0.0.2 - 2026-12-27

- Added: read invoices.

## 0.0.1 - 2026-12-27

- Added: sign in with FreshBooks, and read the company, the chart of accounts, items and tax rates.
