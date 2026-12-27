// The connector and core together, as a host uses them: a sign-in, then two reads
// through the handle. Everything else about the connector is tested on its own.

import { connect, finishSignIn, startSignIn } from '@billfold/server';
import { FakeClock, mockFetch } from '@billfold/server/testkit';
import type { Answer, SentRequest } from '@billfold/server/testkit';
import { expect, it } from 'vitest';
import { freshbooks } from '../src';
import { BUSINESS, SETTINGS, START } from './mock';

const COMPANY = 'ACCT1';
const API = 'https://api.freshbooks.com';

// Each answer has the form of a real one, with invented values.
const ANSWERS: Readonly<Record<string, Answer>> = {
  [`POST ${API}/auth/oauth/token`]: {
    body: {
      access_token: 'access-1',
      refresh_token: 'refresh-1',
      expires_in: 43199,
      token_type: 'Bearer',
    },
  },
  [`GET ${API}/auth/api/v1/users/me`]: {
    body: {
      response: {
        business_memberships: [
          {
            role: 'owner',
            business: {
              name: 'Northwind Bakery',
              account_id: COMPANY,
              business_uuid: BUSINESS,
            },
          },
        ],
      },
    },
  },
  [`GET ${API}/accounting/account/${COMPANY}/systems/systems/${COMPANY}`]: {
    body: {
      response: {
        result: {
          system: {
            name: 'Northwind Bakery',
            currency_code: 'USD',
            timezone: 'America/Denver',
            fiscal_year_end_month: 12,
            fiscal_year_end_day: 31,
          },
        },
      },
    },
  },
  [`GET ${API}/accounting/account/${COMPANY}/taxes/taxes`]: {
    body: {
      response: {
        result: {
          page: 1,
          pages: 1,
          taxes: [{ id: 21, name: 'State tax', amount: '8.25' }],
        },
      },
    },
  },
};

const answer = ({ method, url }: SentRequest): Answer =>
  ANSWERS[`${method} ${url.split('?')[0] ?? ''}`] ?? { status: 404 };

it('signs in, then reads through the handle', async () => {
  const { fetch, sent } = mockFetch(answer);
  const shared = {
    connector: freshbooks,
    options: SETTINGS,
    clock: new FakeClock(START),
    fetch,
  };
  const started = await startSignIn({
    ...shared,
    access: 'read_write',
    redirectUri: 'https://app.test/callback',
    state: 'state-1',
  });
  if (!started.ok) {
    throw new Error(started.error.code);
  }
  const finished = await finishSignIn({
    ...shared,
    session: started.value.session,
    callbackParams: { code: 'code-1', state: 'state-1' },
  });
  if (!finished.ok) {
    throw new Error(finished.error.code);
  }
  const { credentials } = finished.value;
  const books = await connect({
    ...shared,
    credentials,
    companyId: COMPANY,
    updateCredentials: async refresh => await refresh(credentials),
  });
  if (!books.ok) {
    throw new Error(books.error.code);
  }

  const company = await books.value.company.get();
  const rates = await books.value.taxRates.list();
  expect(company.ok && company.value.homeCurrency).toBe('USD');
  expect(rates.ok && rates.value.items.map(({ name }) => name)).toEqual([
    'State tax',
  ]);
  expect(sent.at(-1)?.headers).toMatchObject({
    authorization: 'Bearer access-1',
  });
});
