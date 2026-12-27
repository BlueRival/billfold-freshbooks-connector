import { describe, expect, it } from 'vitest';
import { company } from '../../src/2023-09-25/company';
import { callContext, mockHttp, reply } from '../mock';

const SYSTEM = {
  name: 'Northwind Bakery',
  currency_code: 'CAD',
  timezone: 'America/Toronto',
  vat_number: '',
  fiscal_year_end_month: 3,
  fiscal_year_end_day: 31,
};
const answer = (changes: object) =>
  reply(
    JSON.stringify({
      response: { result: { system: { ...SYSTEM, ...changes } } },
    }),
  );

describe('the company', () => {
  it('is read from the system of the account', async () => {
    const { http, sent } = mockHttp([answer({})]);
    const found = await company.get(callContext(http));
    expect(found.ok && found.value).toEqual({
      tenantId: 'ACCT1',
      name: 'Northwind Bakery',
      homeCurrency: 'CAD',
      timeZone: 'America/Toronto',
      fiscalYearStartMonth: 4,
      fiscalYearStartDay: 1,
    });
    expect(sent[0]?.url).toBe(
      'https://api.freshbooks.com/accounting/account/ACCT1/systems/systems/ACCT1',
    );
  });

  it.each([
    [12, 31, 1, 1],
    [2, 28, 3, 1],
    [2, 0, 3, 1],
    [6, 15, 6, 16],
  ])('with a year that ends on %d/%d starts one on %d/%d', async (...days) => {
    const [endMonth, endDay, month, day] = days;
    const { http } = mockHttp([
      answer({
        fiscal_year_end_month: endMonth,
        fiscal_year_end_day: endDay,
      }),
    ]);
    const found = await company.get(callContext(http));
    expect(
      found.ok && [
        found.value.fiscalYearStartMonth,
        found.value.fiscalYearStartDay,
      ],
    ).toEqual([month, day]);
  });

  it('is refused when its currency is none, or it cannot be read', async () => {
    const { http } = mockHttp([answer({ currency_code: '?' }), reply({}, 403)]);
    const ctx = callContext(http);
    const codes = [await company.get(ctx), await company.get(ctx)].map(one =>
      one.ok ? '' : one.error.code,
    );
    expect(codes).toEqual(['response_invalid', 'permission_denied']);
  });
});
