// A mock of the HttpClient that core hands a connector. It answers each request with the next
// reply, through the connector's classifier and schema, and keeps what was sent.

import type { BillfoldError } from '@billfold/server';
import type {
  AuthContext,
  Classification,
  Classifier,
  CallContext,
  HttpClient,
  HttpRequest,
  HttpResponse,
  JsonValue,
} from '@billfold/server/connector';
import {
  Credentials,
  Tenant,
  createError,
  err,
  ok,
} from '@billfold/server/connector';
import { FakeClock, mockLogger } from '@billfold/server/testkit';

import { classifyOAuth } from '../src/auth';
import { classify } from '../src/2023-09-25/classify';

export interface MockHttp {
  readonly http: HttpClient;
  readonly sent: readonly HttpRequest[];
}

/** A reply with a status and a body: a value is sent as JSON, a text as it is. */
export const reply = (body: JsonValue, status = 200): HttpResponse => ({
  status,
  headers: {},
  bodyText: typeof body === 'string' ? body : JSON.stringify(body),
});

// What core makes of a classification that is not `ok`, as far as these tests need.
// Paths become issues, as core makes them.
function failure(meaning: Classification): BillfoldError {
  if (meaning.kind !== 'error') {
    return createError('unavailable');
  }
  const { code, paths } = meaning;
  return paths === undefined
    ? createError(code)
    : createError(code, {
        issues: paths.map(path => ({ path, message: 'Refused.' })),
      });
}

/** A mock that reads a response with the adapter's classifier unless the request brings one. */
export function mockHttp(
  replies: readonly HttpResponse[],
  fallback: Classifier = classify,
): MockHttp {
  const sent: HttpRequest[] = [];
  const next = (request: HttpRequest): HttpResponse => {
    sent.push(request);
    return replies[sent.length - 1] ?? reply({}, 599);
  };
  return {
    sent,
    http: {
      json: async (request, schema, own = fallback) => {
        const response = next(request);
        const meaning = own(response);
        if (meaning.kind !== 'ok') {
          return err(failure(meaning));
        }
        const parsed = schema.safeParse(JSON.parse(response.bodyText));
        return await Promise.resolve(
          parsed.success
            ? ok({ value: parsed.data, response })
            : err(createError('response_invalid')),
        );
      },
      text: async (request, own = fallback) => {
        const response = next(request);
        const meaning = own(response);
        return await Promise.resolve(
          meaning.kind === 'ok' ? ok(response) : err(failure(meaning)),
        );
      },
    },
  };
}

/**
 * Answers each request by its method and the last part of its address, such as `GET taxes`, in the
 * order the answers of that address are given. The last of them also answers what comes after it.
 */
export function mockBooks(
  answers: Readonly<Record<string, readonly HttpResponse[]>>,
): MockHttp {
  const sent: HttpRequest[] = [];
  const seen = new Map<string, number>();
  const answerTo = ({ method, url }: HttpRequest): HttpResponse => {
    const [address = ''] = url.split('?');
    const key = `${method} ${address.slice(address.lastIndexOf('/') + 1)}`;
    const count = seen.get(key) ?? 0;
    seen.set(key, count + 1);
    const own = answers[key] ?? [];
    return own[Math.min(count, own.length - 1)] ?? reply({}, 599);
  };
  const ask = (request: HttpRequest): HttpClient => {
    sent.push(request);
    return mockHttp([answerTo(request)]).http;
  };
  return {
    sent,
    http: {
      json: async (request, ...rest) =>
        await ask(request).json(request, ...rest),
      text: async (request, ...rest) =>
        await ask(request).text(request, ...rest),
    },
  };
}

/** A page of an address of the account, with every record on it. */
export const pageOf = (
  name: string,
  records: readonly object[],
  pages = 1,
): HttpResponse =>
  reply(JSON.stringify({ response: { result: { [name]: records, pages } } }));

/** One record of an address of the account. */
export const recordOf = (name: string, record: object): HttpResponse =>
  reply(JSON.stringify({ response: { result: { [name]: record } } }));

export const TAXES = pageOf('taxes', [
  { id: 21, name: 'GST', amount: '5' },
  { id: 22, name: 'PST', amount: '7' },
]);

const account = (id: string, name: string, type: string) => ({
  account_uuid: id,
  account_name: name,
  account_number: id,
  account_type: type,
  account_sub_type: 'Operating Expense',
  state: 'active',
  sub_accounts: [],
});

/** Two expense accounts share the name Travel, so no category can be told to be one of them. */
export const CHART = reply(
  JSON.stringify({
    response: {
      result: {
        journal_entry_accounts: [
          account('a1', 'Office Supplies', 'expense'),
          account('a2', 'Travel', 'expense'),
          account('a3', 'Travel', 'expense'),
          account('a4', 'Sales Taxes Paid', 'expense'),
        ],
      },
    },
  }),
);

export const CATEGORIES = pageOf('categories', [
  { id: 12, category: 'Office Supplies', vis_state: 0 },
  { id: 13, category: 'Travel', vis_state: 0 },
]);

/** A mock for the requests of sign-in, which the sign-in classifier reads. */
export const mockAuthHttp = (replies: readonly HttpResponse[]): MockHttp =>
  mockHttp(replies, classifyOAuth);

/** The id of the ledger of the company in the tests. */
export const BUSINESS = '0e8a5d40-2c3d-4b7a-9f1e-6a2b3c4d5e6f';

export const START = '2026-01-01T00:00:00.000Z';

export const authContext = (http: HttpClient): AuthContext => ({
  http,
  clock: new FakeClock(START),
  logger: mockLogger(),
});

export const callContext = (http: HttpClient): CallContext => ({
  ...authContext(http),
  tenant: Tenant.parse({
    tenantId: 'ACCT1',
    attributes: { businessUuid: BUSINESS },
  }),
  credentials: Credentials.parse({
    accessToken: 'access-1',
    accessTokenExpiresAt: '2026-01-01T01:00:00.000Z',
    attributes: {},
  }),
  signal: new AbortController().signal,
});

export const SETTINGS = {
  clientId: 'client-1',
  clientSecret: 'secret-1',
} as const;
