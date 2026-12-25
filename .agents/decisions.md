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
- Limits: not published. Start with 60 per minute and 4 concurrent per account, marked as a guess in a comment
  beside the value.
- Unsettled: rate limit numbers; access token lifetime; invoice status as integer or string; expense status values.

