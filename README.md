# @billfold/freshbooks

<img src="https://bluerival.com/oss/billfold/_assets/_mascot/icon_center_300.png" alt="The Billfold emperor penguin" width="180" align="right">

[![Release](https://github.com/BlueRival/billfold-freshbooks-connector/actions/workflows/release.yml/badge.svg)](https://github.com/BlueRival/billfold-freshbooks-connector/actions/workflows/release.yml)
[![codecov](https://codecov.io/gh/BlueRival/billfold-freshbooks-connector/branch/main/graph/badge.svg)](https://codecov.io/gh/BlueRival/billfold-freshbooks-connector)
[![Quality Gate Status](https://sonarqube.us/api/project_badges/measure?project=BlueRival_billfold-freshbooks-connector&metric=alert_status)](https://sonarqube.us/summary/new_code?id=BlueRival_billfold-freshbooks-connector)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/BlueRival/billfold-freshbooks-connector/badge)](https://scorecard.dev/viewer/?uri=github.com/BlueRival/billfold-freshbooks-connector)
[![Socket Badge](https://badge.socket.dev/npm/package/@billfold/freshbooks)](https://badge.socket.dev/npm/package/@billfold/freshbooks)

**Reads and writes the books of a FreshBooks business through the one interface of Billfold.**

[Documentation](https://bluerival.com/oss/billfold/freshbooks) | [Change log](https://github.com/BlueRival/billfold-freshbooks-connector/blob/main/CHANGELOG.md)

This is the FreshBooks connector for [Billfold](https://bluerival.com/oss/billfold). This is its first release: "Known gaps" lists what it does not do yet. Billfold is not affiliated with or endorsed by FreshBooks.

- **One export:** the package gives you `freshbooks`, which you pass to the functions of `@billfold/server`.
- **Several businesses:** one sign-in reaches every business whose books the user can open.
- **Reports:** Billfold computes them from the ledger lines and the documents. The trial balance, the profit and loss and
  the balance sheet are on the accrual and the cash basis, the others on the accrual basis.
- **Typed:** ships its types, for `import` and for `require`.

<br clear="right">

## Install

```sh
npm install @billfold/server @billfold/freshbooks
```

Node.js 22.18.0 or newer. The first two numbers of the version must match those of `@billfold/server`.

## Quick start

```ts
import { startSignIn } from '@billfold/server';
import { freshbooks } from '@billfold/freshbooks';

const started = await startSignIn({
  connector: freshbooks,
  options: { clientId: 'your client ID', clientSecret: 'your client secret' },
  access: 'read',
  redirectUri: 'https://app.test/callback',
  state: 'a value that ties the answer to this user',
});
if (started.ok) {
  console.log(started.value.url); // Send the user to this address.
}
```

## Register an app at FreshBooks

1. Sign in to FreshBooks, open the developer page of your account and create an app.
2. Add your host's sign-in callback URL as a redirect URI.
3. Add the scopes that the connector asks for: `user:profile:read`, `user:reports:read`, and read, or read and write, for
   `business`, `clients`, `bill_vendors`, `billable_items`, `invoices`, `credit_notes`, `bills`, `bill_payments`, `payments`, `expenses`, `other_income`, `taxes` and `journal_entries`.
4. Copy the client ID and the client secret.

## Settings

| Key            | What it is                            |
| -------------- | ------------------------------------- |
| `clientId`     | The client ID from the app's page.    |
| `clientSecret` | The client secret from the same page. |

## Webhooks

FreshBooks sends webhooks for contacts, items, tax rates, invoices, credit notes, payments and bills, and none for bill
payments, bank transactions, journal entries and accounts. It has no page to turn them on, so the connection does it, for each company:

1. Call `connection.webhooks.turnOn({ address })` with an https address of your host, best one for each company.
2. FreshBooks sends several requests to that address, one for each kind of record. Give each one to `readWebhook`, with the
   secrets that you have stored for the address, or `[]` as long as there are none. Such a request gives `confirm`.
3. Pass its code to `connection.webhooks.confirm({ code })`, and add the secret that it gives to the ones of the address.

Webhooks start after that. `connection.webhooks.turnOff({ address })` stops them.

## Known gaps

- Accounts are read and not written.
- A tax rate has a name and a percentage only: FreshBooks keeps no tax authority and no line of a tax return for it. It
  cannot be archived. A percentage with more than 4 decimals is refused, where FreshBooks would round it.
- FreshBooks works out every amount itself: the quantity of a line times its price, and the tax on top. A line whose
  amount is another one is refused before anything is sent, and the tax amount of a line cannot be written. The amounts
  of an invoice or a bill never hold the tax.
- A tax rate is named on a line by its name and percent. A line with two taxes, or with a percent that has changed since,
  is read without its tax rate.
- FreshBooks takes no key that keeps a create from being done twice, so the connector never sends one again by itself.
- FreshBooks cuts a text that is too long without saying so. The connector lists the limits, and a longer text is refused.
- A bill, a credit note and a journal entry are in the books at once: they have no draft. A journal entry cannot be
  deleted.
- FreshBooks keeps no record of a refund: money that is paid back lowers the payment or the credit it came from.
  `capabilities()` lists both kinds of refund as `absent`.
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
- The profit and loss counts the taxes of bills as an expense, as the trial balance of FreshBooks does; on the accrual
  basis the profit and loss of FreshBooks leaves them out.
- On the cash basis an invoice, a bill or a credit note counts in the share that was paid or used, on that day. Two things
  differ from the cash basis of FreshBooks: journal entries count, and an invoice paid with a credit note is no income.
- Lists give what changed since a moment for contacts, items, tax rates, invoices, payments, bills and
  bank transactions. The list of what was
  deleted has all of these but tax rates, and payments of bills.
- FreshBooks does not say which credit paid an invoice. The connector takes the oldest credit of a client in a currency
  first, so what is left of all credits of a client adds up to what FreshBooks shows.
- A prepayment and an overpayment are payments, with an id that starts with `credit:`, and what is not used yet is
  unallocated. A payment made from a credit is an allocation of that credit, not a payment.
- A payment does not say which account the money went into.
- A bank transaction is an expense, or an other income of FreshBooks. Each has one line with the whole amount, its tax in
  it. FreshBooks enters a new one in the account "Petty Cash", so another account is refused, and the line of money that is
  received can only name the account "Sales". The list of accounts has both.
- FreshBooks gives an expense a name in place of a contact. It is read as the vendor of that name, or as the reference when
  there is none. An other income has no contact, and its source is the reference.
- Bank transactions need the scopes for `expenses`, `other_income`, `bill_vendors`, `taxes` and `reports`. A sign-in from
  before version 0.1.1 lacks the first two: it works as before, and has bank transactions once the user signs in again.
- The aged reports can be made for today or any day before. Like the other reports, they leave out invoices, bills and
  credits in another currency.
- An account whose category the connector does not know gets the general type of its part of the books.

## Contribute

[CONTRIBUTING.md](https://github.com/BlueRival/billfold-freshbooks-connector/blob/main/CONTRIBUTING.md) covers how to build and
test the connector, how to open a pull request, who may merge it and how a change is released.

## Security

Report a vulnerability privately as described in
[SECURITY.md](https://github.com/BlueRival/billfold-freshbooks-connector/blob/main/SECURITY.md).

## License

Apache License 2.0. If you need a different license, write to oss@bluerival.com and we will discuss the details.

See [LICENSE](https://github.com/BlueRival/billfold-freshbooks-connector/blob/main/LICENSE) and [NOTICE](https://github.com/BlueRival/billfold-freshbooks-connector/blob/main/NOTICE). Versions up to 0.0.26 keep the MIT
license they were released under.
