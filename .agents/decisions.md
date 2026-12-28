# Decisions for FreshBooks

- Notes: `vendor.md`.
- First adapter: `2023-09-25`. The vendor versions endpoints separately, by header, so the adapter is a set: that
  `x-api-version` for journal entries, `Api-Version: alpha` for aging, none elsewhere.
- Auth: OAuth 2.0 authorization code. One token per user reaching several businesses and accounts:
  several companies per sign-in. Accounting calls use the `accountId`; some calls use the `businessId`; ledger-style
  calls (chart of accounts, journal entries, financial reports) use the `business_uuid` from the identity call. All
  three are tenant attributes. Refresh token rotates on every refresh and only one is live (`every_refresh`).
- Contacts: clients (customers) and vendors are separate: `contactRoles: separate`.
- Objects: clients, items, taxes, invoices, credit notes, payments, bills, bill vendors, bill payments, journal
  entries where the API allows writes, expenses and other incomes. Accounts are read from the chart of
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
- The profit and loss has the ids of its accounts with `group_by_account=true`, on the accrual basis. The balance sheet has none.

## Settled in an empty test company, 2026-12-26

- Contact ids name the role, `customer:<id>` or `vendor:<vendorid>`, since a client and a vendor can have the same
  number. The contact of an invoice or a payment is always a client.
- A client needs one of a first name, a last name, an email address or an organization (`errno` 7012). A vendor needs a
  name, a currency and a language (`errno` 1004).
- `vis_state` of clients and vendors: 1 is deleted and 2 is archived. A list has the active and the archived records. A
  deleted one can still be read by its id, with `vis_state` 1.
- A page after the last one is empty.
- A credit has no time, and its payment record (`search[payment_or_credit]=credit`, by `creditid`) has one. So a credit note
  and a prepayment have the time of their last change.
- Credits, decided 2026-12-26 (issue 16): the oldest credit of a client in a currency is used first, by its date and then
  its id. One use can take from several credits. What is left equals the balance FreshBooks gives. Each read of a credit
  needs all credits and all uses of the client, so a list of credits is one page made of all of them.
- A prepayment and an overpayment are payments with the id `credit:<id>`. Using a credit changes no time of it, so
  credit notes have no filter for changes, and a list of changed payments always has every prepayment and overpayment.
- Lists of credits take `search[clientid]`, `search[updated_min]` and `search[vis_state]`, though the page names none and
  the records have no time. A deleted credit cannot be restored (`errno` 11007).
- FreshBooks has no vendor credits (no page names any). The capabilities say so, and core makes the aged payables without
  them (BlueRival/billfold#310).
- FreshBooks has no refunds either, decided 2026-12-27 (issue 45). No page of the API names any. Its help pages say to lower
  the payment or the credit by what is paid back (https://support.freshbooks.com/hc/en-us/articles/115011722588 and
  https://support.freshbooks.com/hc/en-us/articles/115011590827, read as a search engine quotes them). So the balances
  are right without a record.
- Aged reports of past days, decided 2026-12-27 (issue 51): `anyDay` is true for both. Each payment and each use of a
  credit has a day, and there are no refunds and no vendor credits. Money paid back lowers the payment itself, so a day
  before that shows the lower amount too. Core checks each balance and refuses the report when one does not add up.
- Invoices with taxes, checked with eight of them: a line has up to two taxes, a compounded one is also on the first, the
  tax is rounded once for each tax of the invoice, and a discount comes off before tax.
- A surcharge cannot be written by an app (`errno` 1038), so none was seen. An invoice that has one is not refused, since
  that would fail the whole list: the percents of the taxes tell whether its total holds the surcharge.
- Ledger lines come from the general ledger, and core computes the reports from them. The trial balance it computes was
  the same as the one of FreshBooks for each account. The balance sheet of FreshBooks has no account ids.
- A report spans at most ten years, and one of the ledger has no pages. Reports allow 100 calls a minute.
- The books of each currency are apart, with no exchange rate. A report without `currency_code` is in the home currency and
  holds no line of another one. `ledgerCurrencies` tells a host so (BlueRival/billfold#309).
- The taxes of a bill are posted to expense accounts ("Sales Taxes Paid"). The trial balance has them. The profit and
  loss does not, and its net profit differs by them.
- The cash basis is not given by account: the profit and loss answers 400 for `cash_based` with `group_by_account` in two
  companies, for each period, and without the latter the income is one row with no account. The trial balance and the
  general ledger take `cash_based` and give accrual amounts.
- So core computes the cash basis (issue 17, BlueRival/billfold#274), from the ledger lines, which name their documents.
  Compared by hand with the totals of the profit and loss of FreshBooks for the test company, 2026-12-27: a month was the
  same but for one cent of rounding. In a longer period two things differ, and explain all of it: FreshBooks leaves the
  journal entries out, and it counts an invoice that was paid with a credit note as income, without taking off the credit.
  Its expenses on the cash basis hold the taxes of bills.
- `journal_entries/journal_entry_details`, the older list, has no bills, no other currency and other account ids, and was
  empty for a real company. It is not used.
- Journal entries: the pages are `page_number` and `page_size`. One entry is read by its id, which the manual does not say.
  An unknown id answers 500 with "Could not find". A name and a number are required.
- Bills: the vendor is in an answer only with `include[]=vendor`. `outstanding` is the total less the payments. FreshBooks
  refuses a payment of more than is left (`errno` 41103). `tax_amount1` and `tax_amount2` of a line are texts with four
  decimals, so the tax of a line is its `total_amount` less its `amount`.
- The categories of expenses, which bill lines name, have an `account_uuid` that was null for each of the 59, in the test
  company and in a real one. Each had exactly one expense account of the same name, so the name finds the account. Three
  expense accounts have no category: Sales Taxes Paid and one for each tax under it.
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
- Taxes, settled in the test company on 2026-12-27: a new one needs a name (`errno` 1001 without) that no other tax has
  (13002) and that has at most 15 characters (413, 1017), and an amount from 0 to 100 (1018). An amount is rounded to 4
  decimals without a word, so the connector refuses more. A PUT changes the name or the amount. A DELETE answers 200, and
  404 (1012) from then on. There is no archive, and no field for a tax authority, so `reportedLikeId` is not supported.

## Writes, settled in the test company, 2026-12-26

- A change is a PUT with only the fields that change, apart from journal entries, which need the whole entry, and bills,
  which are refused without `lines` (`errno` 41002). `null` clears a text. An empty text does too, but is refused for an
  email address. Delete is `vis_state` 1, archive 2, and 0 brings back an archived record and no deleted one.
- A refused write answers 422, with `errno` and `field`. Journal entries answer 409 for a number that is taken, 400 for a
  wrong number, and 500 for an account that is not there and for sides that do not match.
- Texts that are too long are cut without an error, apart from the ones marked with an E, which are refused:
  - client: organization 255, first and last name 50, email 100, phone 25, VAT number 30, street 50, second line 255,
    city, province and country 50, postal code 13.
  - vendor: name, first and last name, email and website 255, phone 25, account number 20, street, second line, city,
    province and country 50, postal code 13.
  - item: name 255 E, SKU 255. Invoice: number 10 E, PO number 255 E. Bill: number 20. Credit: number 10 E.
  - journal entry: name 50 E, number 11 E with at least one digit.
  - descriptions, notes and lines took 3,000 characters.
- Two clients may share a name and an email. A vendor name (`errno` 31002), an item name (12002), a tax name (13002), an
  invoice number (8003), a credit number (11003) and a bill number of the same vendor (41005) must be unique.
- FreshBooks works out a line as its quantity times its price, rounded half away from zero. No amount of a line, tax or
  document can be written. So an amount that is not that product is refused as `unsupported` before anything is sent.
- An invoice is made as a draft, or with `status` 2, which puts it in the books and sends no email. The due day is not
  written: `due_offset_days` is, and it stays when the day of the invoice changes. An unknown tax name on a line is
  accepted, so the connector takes the name and percent from the tax rate.
- An invoice with a payment cannot be deleted (`errno` 8004). A bill can be, and its payments go with it.
- FreshBooks turns what is paid beyond an invoice into a credit without an error, puts a draft that is paid in the books,
  and takes the contact from the invoice. So the invoice or the bill is read before a payment is made, and what does not
  fit is refused.
- A payment for no invoice is a credit of the type `prepayment`. FreshBooks lets a credit be used on an invoice and names
  no credit, so allocations of a credit are not written.
- A payment can change its amount, day and note in FreshBooks. Billfold has no update of a payment.
- A line of the general ledger that comes from a journal entry has only the texts of the entry, and the list of entries
  has no filter for days. The connector reads all entries when such a line is there, and only when the connection may
  read them.

## Expenses and other incomes, settled in the test company, 2026-12-28

- Both are bank transactions, with the ids `expense:<id>` and `income:<id>`. An expense below zero gives money back, so it
  is `received`. New received money is always an other income.
- Neither names the account of the money. The general ledger does. What an app enters goes through the account with the
  system name "Petty Cash", in USD, EUR and JPY. This is seen in the test company only, so a read takes the account from
  the ledger, and only a create relies on it.
- An expense is posted to the account with the name of its category. An other income is posted to the account with the
  system name "Sales", for each of its five categories, so the category is not read, and a new one is `other`.
- `accountid`, `account_name`, `bank_name` and `transactionid` of an expense are for the imported ones. `account_name` is
  refused without a valid `transactionid` (`errno` 1109).
- A new expense needs `staffid`: the `userid` of the role of the user in the account, from `users/me`. A wrong one is
  refused (1004). The list of the staff answers 403.
- The amount of both holds the tax. A tax is an amount of money, and an expense refuses more than its percent gives (4003).
  A name and a percent without an amount are no tax. An expense can have two taxes.
- An amount with three decimals is kept, and the ledger rounds it half away from zero.
- A change of an expense takes only the fields that change. One of an other income without `date` is refused, and with
  others left out it can fail with `errno` 500, so the connector sends the whole record.
- An other income must have a `source`, which can be empty. An amount below zero is refused. Its note is cut to 255
  characters without an error. The notes of an expense took 70,000.
- `updated` of an expense, and `created_at` and `updated_at` of an other income, are the time in New York. The list of
  expenses takes `search[updated_min]`, and the one of other incomes ignores it.
- `vis_state` 1 deletes both, and `search[vis_state]=1` lists the deleted ones with the time.
- `status` of an expense is read-only: 0 internal, 1 outstanding, 2 invoiced, 4 recouped. It tells how it is billed to a
  client, so the connector does not read it.

## Webhooks, from the page of FreshBooks, 2026-12-26

- The signature covers the form fields as JSON the way Python writes it, not the body. The connector makes that text, and
  core compares (`isTextSigned`, BlueRival/billfold#319).
- A `credit_note` can be a prepayment, which is a payment here, and a `payment` can be the use of a credit. So each says
  that both types changed.
- An address is registered and confirmed through the API, once for each kind of record (`webhookSetup`,
  BlueRival/billfold#320). Settled in the test company on 2026-12-27: the same kind and address again answers 422, a wrong
  verifier 422, a registration that is not there 404, and a delete 204. These answers hold `errno` and `message` with
  nothing around them. A resend answers 200. So the registrations are read before one is made.
- The code for `confirm` is the id of the registration and the verifier. The verifier is also the secret.
- Real ones were read on 2026-12-26 in the test company: 14 webhooks, at least one of each of the 8 kinds, within seconds of
  the change. Each signature was right, and another key was refused. The page does not name `invoice.markAsSent`, which
  came too, so the connector looks only at the part before the dot.
- The fields come in another order than on the page, and the signature follows the order they came in.
- The webhook that confirms an address is `callback.verify`. It holds the `verifier`, and `object_id` is the id of the
  registration.
- A prepayment sent `credit_note.create` and `payment.create`.

## Not settled


- Which scope the chart of accounts needs, and whether the sign-in address takes `scope`.
- The full list of account sub types.
