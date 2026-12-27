import { RemoteId } from '@billfold/server';
import { describe, expect, it } from 'vitest';
import { accountFrom, accounts } from '../../src/2023-09-25/account';
import { BUSINESS, callContext, mockHttp, reply } from '../mock';

const MAIN = 'a1000000-0000-4000-8000-000000000001';
const SUB = 'a1000000-0000-4000-8000-000000000002';

const ACCOUNT = {
  account_uuid: MAIN,
  account_name: 'Cash',
  account_number: '1000',
  account_type: 'asset',
  account_sub_type: 'Cash & Bank',
  system_account_name: null,
  currency_code: null,
  state: 'active',
};
const PETTY = {
  ...ACCOUNT,
  account_uuid: SUB,
  account_name: 'Petty Cash',
  account_number: '1000-1',
  parent_account_uuid: MAIN,
  state: 'inactive',
};
const CHART = reply({
  response: {
    result: { journal_entry_accounts: [{ ...ACCOUNT, sub_accounts: [PETTY] }] },
  },
});

describe('the chart of accounts', () => {
  it('has each account and its sub accounts, archived ones when asked for', async () => {
    const { http, sent } = mockHttp([CHART, CHART]);
    const ctx = callContext(http);
    const active = await accounts.list?.(ctx, {});
    const all = await accounts.list?.(ctx, { includeArchived: true });
    expect(active?.ok === true && active.value.items).toHaveLength(1);
    expect(all?.ok === true && all.value.items).toEqual([
      { id: MAIN, status: 'active', code: '1000', name: 'Cash', type: 'bank' },
      {
        id: SUB,
        status: 'archived',
        code: '1000-1',
        name: 'Petty Cash',
        type: 'bank',
        parentId: MAIN,
      },
    ]);
    expect(sent[0]).toMatchObject({
      url: `https://api.freshbooks.com/accounting/businesses/${BUSINESS}/reports/chart_of_accounts`,
      query: { use_ledger_entries: 'true' },
    });
  });

  it('finds one account by its id', async () => {
    const { http } = mockHttp([CHART, CHART, reply({}, 503)]);
    const ctx = callContext(http);
    const sub = await accounts.get?.(ctx, RemoteId.parse(SUB));
    const none = await accounts.get?.(ctx, RemoteId.parse('x'));
    const failed = await accounts.get?.(ctx, RemoteId.parse(SUB));
    expect(sub?.ok === true && sub.value.name).toBe('Petty Cash');
    expect(
      [none, failed].map(one => one?.ok === false && one.error.code),
    ).toEqual(['not_found', 'unavailable']);
  });

  it('fails when it cannot be read, or an account cannot be mapped', async () => {
    const nameless = reply({
      response: {
        result: {
          journal_entry_accounts: [
            { ...ACCOUNT, account_name: '', sub_accounts: [] },
          ],
        },
      },
    });
    const ctx = callContext(mockHttp([reply({}, 403), nameless]).http);
    const codes = [
      await accounts.list?.(ctx, {}),
      await accounts.list?.(ctx, {}),
    ];
    expect(codes.map(one => one?.ok === false && one.error.code)).toEqual([
      'permission_denied',
      'response_invalid',
    ]);
  });

  it('asks for a new sign-in when the id of the ledger is not known', async () => {
    const ctx = callContext(mockHttp([]).http);
    const found = await accounts.list?.(
      { ...ctx, tenant: { ...ctx.tenant, attributes: {} } },
      {},
    );
    expect(found?.ok === false && found.error.code).toBe('auth_required');
  });
});

describe('the type of an account', () => {
  it.each([
    ['asset', 'Current Asset', 'Accounts Receivable', 'accounts_receivable'],
    ['asset', 'Property, Plant, and Equipment', null, 'fixed_asset'],
    ['asset', 'Not seen before', null, 'current_asset'],
    ['liability', 'Current Liability', 'Credit Cards', 'credit_card'],
    ['liability', null, null, 'current_liability'],
    ['expense', 'Cost of Goods Sold', null, 'cost_of_sales'],
    ['expense', 'Operating Expense', null, 'expense'],
  ])('%s, %s, %s is %s', (type, subType, system, unified) => {
    expect(
      accountFrom({
        ...ACCOUNT,
        account_type: type,
        account_sub_type: subType,
        system_account_name: system,
      }),
    ).toMatchObject({ type: unified });
  });

  it('that is none of the five leaves the account out', () => {
    expect(accountFrom({ ...ACCOUNT, account_type: 'other' })).toBe('left_out');
  });
});
