# @billfold/freshbooks

The FreshBooks connector of [Billfold](https://bluerival.com/oss/billfold), which puts one interface in front of many online
accounting systems.

**It is in work, and it is not on npm yet.** It signs in, and reads the company, the chart of accounts, the items, the tax
rates, the contacts, the invoices, credit notes and bills with the payments on them, the journal entries, the ledger lines
and the reports made from them. It writes contacts, items, invoices, credit notes, bills, payments and journal entries.
The work is tracked in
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

## Webhooks

FreshBooks sends webhooks for contacts, items, tax rates, invoices, credit notes, payments and bills, and none for bill
payments, journal entries and accounts. It has no page to turn them on, so your host does it through the API of FreshBooks,
for each company and each kind of record:

1. Send a POST to `https://api.freshbooks.com/events/account/<company id>/events/callbacks` with the access token of the
   connection, the kind of record and the address of your host:

   ```json
   { "callback": { "event": "invoice", "uri": "https://example.com/webhooks" } }
   ```

2. FreshBooks sends a form to that address with a `verifier` and an `object_id`. Do not give this one to `readWebhook`. Store
   the verifier.
3. Send a PUT to the same address of the API with `/<object_id>` after it:

   ```json
   { "callback": { "verifier": "<verifier>" } }
   ```

Webhooks start after that. Give each one to `readWebhook` with the stored verifier as `secret`. Each registration has a
verifier of its own, so give each an address of its own, for example with the kind of record in the path. The kinds are
`client`, `bill_vendor`, `item`, `tax`, `invoice`, `credit_note`, `payment` and `bill`.

## Known gaps

- Accounts and tax rates are read and not written.
- FreshBooks works out every amount itself: the quantity of a line times its price, and the tax on top. A line whose
  amount is another one is refused before anything is sent, and the tax amount of a line cannot be written. The amounts
  of an invoice or a bill never hold the tax.
- A tax rate is named on a line by its name and percent. A line with two taxes, or with a percent that has changed since,
  is read without its tax rate.
- FreshBooks takes no key that keeps a create from being done twice, so the connector never sends one again by itself.
- FreshBooks cuts a text that is too long without saying so. The connector lists the limits, and a longer text is refused.
- A bill, a credit note and a journal entry are in the books at once: they have no draft. A journal entry cannot be
  deleted.
- A payment is for one invoice, or for none, which makes it a prepayment. It cannot be changed. A payment of a bill is for
  one bill. A payment of more than is owed is refused, where FreshBooks would make a credit without saying so.
- Which invoice a credit is used on is read and not written.
- An item with two taxes is read without its tax rate.
- An invoice line is read without its item and its account. FreshBooks does not say whether the total of an invoice holds its surcharge, so the taxes of its lines decide it.
- Contacts are the clients and the vendors, each as a contact of its own. They are offered only when the user granted both
  `clients` and `bill_vendors`.
- A bill line names a category of expenses. The connector takes the expense account of the same name for its account, and
  refuses an account that is no such category, for example the one for the sales taxes paid.
- A ledger line of a journal entry names the entry by its day, text, account and amount. Where two entries are the same in
  all of these, the line names none.
- The ledger lines and the reports are in the home currency and hold no document in another currency. FreshBooks keeps the
  books of each currency apart, gives no exchange rate, and leaves them out of its own reports in the same way.
  `capabilities()` says so with `ledgerCurrencies: 'home_only'`.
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
- The aged reports are refused while an invoice, a bill or a credit in another currency is open, since FreshBooks gives no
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
