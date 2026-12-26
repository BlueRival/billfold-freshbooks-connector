# @billfold/freshbooks

The FreshBooks connector of [Billfold](https://bluerival.com/oss/billfold), which puts one interface in front of many online
accounting systems.

**It is in work, and it is not on npm yet.** It signs in, and reads the company, the chart of accounts, the items, the tax
rates, the contacts, the invoices and bills with the payments on them, the journal entries, the ledger lines and the reports made from them. The aged payables follow. The work is tracked in
[BlueRival/billfold#23](https://github.com/BlueRival/billfold/issues/23).

## Register an app at FreshBooks

1. Sign in to FreshBooks, open the developer page of your account and create an app.
2. Add your host's sign-in callback URL as a redirect URI.
3. Add the scopes that the connector asks for: `user:profile:read`, `user:reports:read`, and read, or read and write, for
   `business`, `clients`, `bill_vendors`, `billable_items`, `invoices`, `credit_notes`, `bills`, `bill_payments`, `payments`, `taxes` and `journal_entries`.
4. Copy the client ID and the client secret.

## Settings

| Key            | What it is                            |
| -------------- | ------------------------------------- |
| `clientId`     | The client ID from the app's page.    |
| `clientSecret` | The client secret from the same page. |

## Known gaps

- Nothing is written yet.
- A list cannot ask for what changed since a time, and records carry no times.
- An item with two taxes is read without its tax rate.
- An invoice line is read without its item, its account and its tax rate: FreshBooks gives a tax by name and percent
  only. FreshBooks does not say
  whether the total of an invoice holds its surcharge, so the taxes of its lines decide it.
- Contacts are the clients and the vendors, each as a contact of its own. They are offered only when the user granted both
  `clients` and `bill_vendors`.
- A bill line is read without its account and its tax rate: FreshBooks gives a category of expenses, and no ledger
  account for it.
- The ledger lines and the reports are in the home currency and hold no document in another currency. FreshBooks keeps the
  books of each currency apart, gives no exchange rate, and leaves them out of its own reports in the same way.
- The trial balance, the balance sheet, the profit and loss and the general ledger are on the accrual basis. The profit
  and loss counts the taxes of bills as an expense, as the trial balance of FreshBooks does; the profit and loss of
  FreshBooks leaves them out.
- Lists give what changed since a moment for contacts, items, tax rates, invoices, payments and bills. The list of what was
  deleted has all of these but tax rates, and payments of bills.
- FreshBooks does not say which credit paid an invoice. The connector takes the oldest credit of a client in a currency
  first, so what is left of all credits of a client adds up to what FreshBooks shows.
- A prepayment and an overpayment are payments, with an id that starts with `credit:`, and what is not used yet is
  unallocated. A payment made from a credit is an allocation of that credit, not a payment.
- A payment does not say which account the money went into.
- The aged receivables are refused while an invoice or a credit in another currency is open, since FreshBooks gives no
  exchange rate.
- An account whose category the connector does not know gets the general type of its part of the books.

Billfold is not affiliated with or endorsed by FreshBooks.

## Contribute

[CONTRIBUTING.md](https://github.com/BlueRival/billfold-freshbooks-connector/blob/main/CONTRIBUTING.md) covers how to build and
test the connector, how to open a pull request, who may merge it and how a change is released.

## Security

Report a vulnerability privately as described in
[SECURITY.md](https://github.com/BlueRival/billfold-freshbooks-connector/blob/main/SECURITY.md).

## License

MIT. See [LICENSE](https://github.com/BlueRival/billfold-freshbooks-connector/blob/main/LICENSE).
