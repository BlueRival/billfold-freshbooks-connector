# Decisions for FreshBooks

- Notes: `vendor.md`.
- First adapter: `2023-09-25`. The vendor versions endpoints separately, by header, so the adapter is a set: that
  `x-api-version` for journal entries, `Api-Version: alpha` for aging, none elsewhere.
- Auth: OAuth 2.0 authorization code. One token per user reaching several businesses and accounts:
  several companies per sign-in. Accounting calls use the `accountId`; some calls use the `businessId`; ledger-style
  calls (chart of accounts, journal entries, financial reports) use the `business_uuid` from the identity call. All
  three are tenant attributes. Refresh token rotates on every refresh and only one is live (`every_refresh`).
- Contacts: clients (customers) and vendors are separate: `contactRoles: separate`.
- Objects: clients, items, taxes (read), invoices, credit notes, payments, bills, bill vendors, bill payments, journal
  entries where the API allows writes; expenses are out of scope for version 1. Accounts are read from the chart of
  accounts where the API exposes them.
- Sync: `updated_min` search filter (`best_effort`). Deletes via `vis_state` (deleted) on list with a filter.
- Reports: native profit and loss, balance sheet, trial balance, general ledger, aging (the aging API is labelled
  alpha). Company home currency and fiscal year start are not stated in the docs; settle in the milestone.
- Limits: the pages give no number. The headers of real answers do (2026-12-25): 600 calls for most addresses and 100 for
  the reports of the ledger, in a fixed window of 60 seconds. `retry-after` is in every answer and counts the seconds to
  the end of the window.
- The company of a connection is the `account_id`. The sign-in keeps the `business_uuid` in the attributes of the company,
  since the ledger is under that id.

## Settled by real calls, 2026-12-24 and 2026-12-25

- The company comes from `GET systems/systems/{account_id}`: home currency, the month and day the financial year ends, and
  an IANA time zone. None of the pages read describes it.
- An access token lasts 12 hours. A refresh works without `redirect_uri` and gives a new refresh token.
- The list of accounts has 5 types. The sub types seen: Cash & Bank, Current Asset, Property, Plant, and Equipment,
  Current Liability, Equity, Income, Cost of Goods Sold, Operating Expense.
- An unknown id answers 404. The errors are in `response.errors[]`, with `errno`, `field` and `message`.
- Invoice `status` is a whole number. In 20 real invoices the lines add up to the total, and what is outstanding is the
  total less what is paid (2026-12-26). None had a tax, a discount or a surcharge.
- A discount of an invoice is read as a line with a negative amount, as the QuickBooks connector does.
- The profit and loss has the ids of its accounts with `group_by_account=true`, on both bases. The balance sheet has none.

## Settled in an empty test company, 2026-12-26

- Contact ids name the role, `customer:<id>` or `vendor:<vendorid>`, since a client and a vendor can have the same
  number. The contact of an invoice or a payment is always a client.
- A client needs one of a first name, a last name, an email address or an organization (`errno` 7012). A vendor needs a
  name, a currency and a language (`errno` 1004).
- `vis_state` of clients and vendors: 1 is deleted and 2 is archived. A list has the active and the archived records. A
  deleted one can still be read by its id, with `vis_state` 1.
- A page after the last one is empty.
- Times have no zone in them. `updated` of a client is the time in New York (5 hours behind UTC in December, and 4 in
  the summer example on the page). `signup_date` of a client, and `created_at` and `updated_at` of a vendor, are UTC.
  No record has times yet (issue 10): the other records are still to be tried.

## Not settled


- Which scope the chart of accounts needs, and whether the sign-in address takes `scope`.
- That a discount comes off before tax is inferred from the example on the page: it does not show the lines.
- Whether a payment made from a credit names that credit, and how an overpayment is recorded. Both are left out of the
  payments until credit notes are built.
- What a surcharge does to the total. An invoice that has one is refused until then.
- The full list of account sub types, and the values of the status of an expense.
