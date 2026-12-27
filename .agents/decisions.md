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
- Credits, decided 2026-12-26 (issue 16): the oldest credit of a client in a currency is used first, by its date and then
  its id. One use can take from several credits. What is left equals the balance FreshBooks gives. Each read of a credit
  needs all credits and all uses of the client, so a list of credits is one page made of all of them.
- A prepayment and an overpayment are payments with the id `credit:<id>`. Using a credit changes no time of it, so
  credit notes have no filter for changes, and a list of changed payments always has every prepayment and overpayment.
- Lists of credits take `search[clientid]`, `search[updated_min]` and `search[vis_state]`, though the page names none and
  the records have no time. A deleted credit cannot be restored (`errno` 11007).
- The aged payables are not offered: core needs vendor credits for them, and FreshBooks has none (BlueRival/billfold#310).
- Invoices with taxes, checked with eight of them: a line has up to two taxes, a compounded one is also on the first, the
  tax is rounded once for each tax of the invoice, and a discount comes off before tax.
- A surcharge cannot be written by an app (`errno` 1038), so none was seen. An invoice that has one is not refused, since
  that would fail the whole list: the percents of the taxes tell whether its total holds the surcharge.
- Ledger lines come from the general ledger, and core computes the reports from them. The trial balance it computes was
  the same as the one of FreshBooks for each account. The balance sheet of FreshBooks has no account ids.
- A report spans at most ten years, and one of the ledger has no pages. Reports allow 100 calls a minute.
- The books of each currency are apart, with no exchange rate. A report without `currency_code` is in the home currency and
  holds no line of another one. How a host can tell is BlueRival/billfold#309.
- The taxes of a bill are posted to expense accounts ("Sales Taxes Paid"). The trial balance has them. The profit and
  loss does not, and its net profit differs by them.
- The profit and loss on the cash basis answered 400 for the test company, so only the accrual basis is given (issue 17).
- `journal_entries/journal_entry_details`, the older list, has no bills, no other currency and other account ids, and was
  empty for a real company. It is not used.
- Journal entries: the pages are `page_number` and `page_size`. One entry is read by its id, which the manual does not say.
  An unknown id answers 500 with "Could not find". A name and a number are required.
- Bills: the vendor is in an answer only with `include[]=vendor`. `outstanding` is the total less the payments. FreshBooks
  refuses a payment of more than is left (`errno` 41103). `tax_amount1` and `tax_amount2` of a line are texts with four
  decimals, so the tax of a line is its `total_amount` less its `amount`.
- The categories of expenses, which bill lines name, have an `account_uuid` that was null for each of the 59, in the test
  company and in a real one. So a bill line has no account.
- A bill payment does not name its vendor. The filter `search[ids][]` of the bills, once for each id, finds the bills of a
  page of payments. A list of ids in one parameter, or numbered ones, does not work. A deleted bill is not found by it, and
  its payments are in no list. An archived one is.
- Money and credits of a client: an overpayment becomes two payments, one on the invoice with `overpaymentid` and one on
  a new credit with `creditid`. A credit note (`goodwill`) and a prepayment also come with a payment on the credit. A
  credit used on an invoice is a payment with `from_credit` true, and nothing in it names the credit it came from. `paid`
  of a credit stays its full amount after it is used. Only the balance of all credits of a client is given
  (`include[]=credit_balance`).
- Times have no zone in them. `updated` and `created_at` of clients, invoices, items, payments and taxes are the time in
  New York, and `search[updated_min]` of their lists is in the same zone, to the second, and takes in that second.
  `signup_date` of a client, and `created_at` and `updated_at` of bills and vendors, are UTC, and their lists ignore the
  filter. Bill payments and credit notes have no time.
- In autumn one hour comes twice in New York. A time in it is read as the first, and the filter then asks from an hour
  before, so no change is missed.
- `search[vis_state]=1` lists the deleted clients, vendors, items, invoices, payments, bills and bill payments, with the
  time of the deletion, apart from bill payments. A deleted tax is gone.

## Not settled


- Which scope the chart of accounts needs, and whether the sign-in address takes `scope`.
- The full list of account sub types, and the values of the status of an expense.
