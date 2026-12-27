import { Credentials } from '@billfold/server/connector';
import type { JsonValue } from '@billfold/server/connector';
import { describe, expect, it } from 'vitest';
import { authOf, classifyOAuth } from '../src/auth';
import { SETTINGS, authContext, mockAuthHttp, reply } from './mock';

const auth = authOf(SETTINGS);
const REDIRECT = 'https://app.test/callback';
const BUSINESS = '0e8a5d40-2c3d-4b7a-9f1e-6a2b3c4d5e6f';

const token = reply({
  access_token: 'access-1',
  refresh_token: 'refresh-1',
  expires_in: 3600,
  scope: 'user:profile:read user:taxes:read',
});

const member = (role: string, business: JsonValue): JsonValue => ({
  role,
  business,
});
const identity = (memberships: readonly JsonValue[]) =>
  reply({ response: { business_memberships: memberships } });

const OWN = member('owner', {
  name: 'Northwind Bakery',
  account_id: 'ACCT1',
  business_uuid: BUSINESS,
});

const CREDENTIALS = Credentials.parse({
  accessToken: 'access-1',
  accessTokenExpiresAt: '2026-01-01T01:00:00.000Z',
  refreshToken: 'refresh-1',
  attributes: {},
});
const NO_REFRESH = Credentials.parse({
  accessToken: 'access-1',
  accessTokenExpiresAt: '2026-01-01T01:00:00.000Z',
  attributes: {},
});

const callback = {
  redirectUri: REDIRECT,
  callbackParams: { code: 'code-1', state: 'state-1' },
};

describe('the sign-in address', () => {
  it('names the app, the scopes, the state and the way back', () => {
    const url = new URL(
      auth.signInUrl({ redirectUri: REDIRECT, state: 's', access: 'read' }),
    );
    expect(url.origin + url.pathname).toBe(
      'https://auth.freshbooks.com/oauth/authorize/',
    );
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      response_type: 'code',
      client_id: 'client-1',
      redirect_uri: REDIRECT,
      state: 's',
    });
  });
});

describe('the exchange of a code', () => {
  it('gives the credentials and the companies, with the ids of both kinds', async () => {
    const { http, sent } = mockAuthHttp([token, identity([OWN])]);
    const grant = await auth.exchange(authContext(http), callback);
    expect(grant.ok && grant.value).toEqual({
      credentials: {
        ...CREDENTIALS,
        scopes: ['user:profile:read', 'user:taxes:read'],
      },
      tenants: [
        {
          tenantId: 'ACCT1',
          name: 'Northwind Bakery',
          attributes: { businessUuid: BUSINESS },
        },
      ],
    });
    expect(sent[0]?.body).toEqual({
      kind: 'json',
      value: {
        grant_type: 'authorization_code',
        code: 'code-1',
        client_id: 'client-1',
        client_secret: 'secret-1',
        redirect_uri: REDIRECT,
      },
    });
  });

  it('leaves out a business without books, and one the user is a client of', async () => {
    const { http } = mockAuthHttp([
      token,
      identity([
        member('owner', { name: 'No books', business_uuid: BUSINESS }),
        member('client', { account_id: 'ACCT2', business_uuid: BUSINESS }),
        member('admin', { account_id: 'ACCT3', business_uuid: BUSINESS }),
      ]),
    ]);
    const grant = await auth.exchange(authContext(http), callback);
    expect(
      grant.ok && grant.value.tenants.map(({ tenantId }) => tenantId),
    ).toEqual(['ACCT3']);
  });

  it('says that the user has to sign in when there is no code, or a wrong one', async () => {
    const none = await auth.exchange(authContext(mockAuthHttp([]).http), {
      ...callback,
      callbackParams: { error: 'access_denied' },
    });
    const wrong = mockAuthHttp([reply({ error: 'invalid_grant' }, 400)]);
    const refused = await auth.exchange(authContext(wrong.http), callback);
    expect([none, refused].map(one => (one.ok ? '' : one.error.code))).toEqual([
      'auth_required',
      'auth_required',
    ]);
  });

  it('fails when the companies cannot be read', async () => {
    const { http } = mockAuthHttp([token, reply({}, 503)]);
    const grant = await auth.exchange(authContext(http), callback);
    expect(grant.ok ? '' : grant.error.code).toBe('unavailable');
  });
});

describe('a refresh', () => {
  it('gives a new access token and a new refresh token', async () => {
    const { http, sent } = mockAuthHttp([
      reply({ access_token: 'a2', refresh_token: 'r2', expires_in: 60 }),
    ]);
    const fresh = await auth.refresh(authContext(http), CREDENTIALS);
    expect(fresh.ok && fresh.value).toEqual({
      accessToken: 'a2',
      accessTokenExpiresAt: '2026-01-01T00:01:00.000Z',
      refreshToken: 'r2',
      attributes: {},
    });
    expect(sent[0]?.body).toMatchObject({
      value: { grant_type: 'refresh_token', refresh_token: 'refresh-1' },
    });
    expect(sent[0]?.retrySafe).toBe(false);
  });

  it('asks for a new sign-in without a refresh token', async () => {
    const { http, sent } = mockAuthHttp([]);
    const fresh = await auth.refresh(authContext(http), NO_REFRESH);
    expect(fresh.ok ? '' : fresh.error.code).toBe('auth_required');
    expect(sent).toEqual([]);
  });
});

describe('a sign-out', () => {
  it.each([
    ['the refresh token', CREDENTIALS, 'refresh-1'],
    ['the access token when it is the only one', NO_REFRESH, 'access-1'],
  ])('revokes %s', async (_what, credentials, sentToken) => {
    const { http, sent } = mockAuthHttp([reply({})]);
    const done = await auth.revoke?.(authContext(http), credentials);
    expect(done?.ok).toBe(true);
    expect(sent[0]?.body).toMatchObject({ value: { token: sentToken } });
  });

  it('says so when it fails', async () => {
    const { http } = mockAuthHttp([reply({}, 500)]);
    const done = await auth.revoke?.(authContext(http), CREDENTIALS);
    expect(done?.ok).toBe(false);
  });
});

describe('an answer of the sign-in', () => {
  it.each([
    [200, '{}', { kind: 'ok' }],
    [429, '', { kind: 'retry', reason: 'rate_limited' }],
    [500, '', { kind: 'retry', reason: 'unavailable' }],
    [
      401,
      '{"error":"invalid_client"}',
      { kind: 'error', code: 'config_invalid', vendorCode: 'invalid_client' },
    ],
    [
      401,
      'no JSON',
      { kind: 'error', code: 'auth_required', vendorCode: '401' },
    ],
  ])('%d %s', (status, bodyText, meaning) => {
    expect(classifyOAuth({ status, bodyText, headers: {} })).toEqual(meaning);
  });
});
