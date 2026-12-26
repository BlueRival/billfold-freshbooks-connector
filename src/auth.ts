// Sign-in for FreshBooks: OAuth 2.0 with an authorization code. One sign-in reaches every business
// the user is a member of. Written from:
// - https://www.freshbooks.com/api/authentication
// - https://www.freshbooks.com/api/identity_model
// - https://www.freshbooks.com/api/scopes
// The pages do not state how long an access token lasts; the token answer does, in `expires_in`
// (43,200 seconds on 2026-12-25). A refresh token works once and has no end of its own. The page sends
// redirect_uri with a refresh too; a refresh without it works (2026-12-25), so it is not kept.

import {
  Credentials,
  Tenant,
  createError,
  err,
  ok,
} from '@billfold/server/connector';
import type {
  AuthContext,
  Classification,
  ConnectorAuth,
  HttpRequest,
  HttpResponse,
  Result,
} from '@billfold/server/connector';
import { z } from 'zod';
import { readJson } from './json';
import type { Settings } from './options';
import { scopesFor } from './scopes';

const SIGN_IN = 'https://auth.freshbooks.com/oauth/authorize/';
const API = 'https://api.freshbooks.com';

const Token = z.object({
  access_token: z.string().min(1),
  expires_in: z.int().positive(),
  refresh_token: z.string().min(1),
  scope: z.string().optional(),
});

const Business = z.object({
  name: z.string().nullish(),
  account_id: z.string().nullish(),
  business_uuid: z.string().nullish(),
});

const Identity = z.object({
  response: z.object({
    business_memberships: z.array(
      z.object({ role: z.string(), business: Business }),
    ),
  }),
});
type Membership = z.infer<
  typeof Identity
>['response']['business_memberships'][number];

const OAuthError = z.object({ error: z.string() });

/** What an answer of the token, revoke and identity addresses means. */
export function classifyOAuth({
  status,
  bodyText,
}: HttpResponse): Classification {
  if (status < 400) {
    return { kind: 'ok' };
  }
  if (status === 429) {
    return { kind: 'retry', reason: 'rate_limited' };
  }
  if (status >= 500) {
    return { kind: 'retry', reason: 'unavailable' };
  }
  const vendorCode = readJson(bodyText, OAuthError)?.error ?? String(status);
  const code =
    vendorCode === 'invalid_client' ? 'config_invalid' : 'auth_required';
  return { kind: 'error', code, vendorCode };
}

const fromToken = (token: z.infer<typeof Token>, now: number): Credentials =>
  Credentials.parse({
    accessToken: token.access_token,
    accessTokenExpiresAt: new Date(now + token.expires_in * 1000).toISOString(),
    refreshToken: token.refresh_token,
    ...(token.scope === undefined
      ? {}
      : { scopes: token.scope.split(' ').filter(Boolean) }),
    attributes: {},
  });

async function readToken(
  { http, clock }: AuthContext,
  { clientId, clientSecret }: Settings,
  body: Readonly<Record<string, string>>,
): Promise<Result<Credentials>> {
  const request: HttpRequest = {
    method: 'POST',
    url: `${API}/auth/oauth/token`,
    headers: { accept: 'application/json' },
    body: {
      kind: 'json',
      value: {
        ...body,
        client_id: clientId,
        client_secret: clientSecret,
      },
    },
    operation: 'sign_in',
    // A code and a refresh token each work once: a second try fails.
    retrySafe: false,
    auth: 'none',
  };
  const answer = await http.json(request, Token);
  return answer.ok ? ok(fromToken(answer.value.value, clock.now())) : answer;
}

const isGiven = (text: string | null | undefined): text is string =>
  text !== undefined && text !== null && text !== '';

/**
 * The company of a membership. A client of a business is a member of it without reaching its books,
 * and a business may have no account ("you must gracefully handle the case").
 */
function tenantFrom({ role, business }: Membership): readonly Tenant[] {
  const { name, account_id: accountId, business_uuid: uuid } = business;
  return role === 'client' || !isGiven(accountId) || !isGiven(uuid)
    ? []
    : [
        Tenant.parse({
          tenantId: accountId,
          ...(isGiven(name) ? { name } : {}),
          attributes: { businessUuid: uuid },
        }),
      ];
}

async function tenantsOf(
  { http }: AuthContext,
  { accessToken }: Credentials,
): Promise<Result<readonly Tenant[]>> {
  const request: HttpRequest = {
    method: 'GET',
    url: `${API}/auth/api/v1/users/me`,
    headers: {
      accept: 'application/json',
      authorization: `Bearer ${accessToken}`,
    },
    operation: 'sign_in',
    retrySafe: true,
    auth: 'none',
  };
  const answer = await http.json(request, Identity);
  return answer.ok
    ? ok(answer.value.value.response.business_memberships.flatMap(tenantFrom))
    : answer;
}

/** Trades the code of the callback for credentials, and names the companies they reach. */
async function exchanged(
  ctx: AuthContext,
  settings: Settings,
  { redirectUri, callbackParams }: Parameters<ConnectorAuth['exchange']>[1],
): ReturnType<ConnectorAuth['exchange']> {
  const { code } = callbackParams;
  if (code === undefined) {
    // The user said no, or the sign-in did not finish.
    return err(createError('auth_required'));
  }
  const credentials = await readToken(ctx, settings, {
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUri,
  });
  if (!credentials.ok) {
    return credentials;
  }
  const tenants = await tenantsOf(ctx, credentials.value);
  return tenants.ok
    ? ok({ credentials: credentials.value, tenants: tenants.value })
    : tenants;
}

async function revoked(
  { http }: AuthContext,
  { clientId, clientSecret }: Settings,
  { accessToken, refreshToken }: Credentials,
): Promise<Result<void>> {
  const answer = await http.text({
    method: 'POST',
    url: `${API}/auth/oauth/revoke`,
    body: {
      kind: 'json',
      value: {
        client_id: clientId,
        client_secret: clientSecret,
        token: refreshToken ?? accessToken,
      },
    },
    operation: 'sign_out',
    retrySafe: true,
    auth: 'none',
  });
  return answer.ok ? ok(undefined) : answer;
}

/** The sign-in of the connector, with the app's keys. */
export function authOf(settings: Settings): ConnectorAuth {
  return {
    classify: classifyOAuth,
    signInUrl: ({ redirectUri, state, access }) =>
      `${SIGN_IN}?${new URLSearchParams({
        response_type: 'code',
        client_id: settings.clientId,
        redirect_uri: redirectUri,
        scope: scopesFor(access),
        state,
      }).toString()}`,
    exchange: async (ctx, callback) => await exchanged(ctx, settings, callback),
    refresh: async (ctx, { refreshToken }) =>
      refreshToken === undefined
        ? err(createError('auth_required'))
        : await readToken(ctx, settings, {
            grant_type: 'refresh_token',
            refresh_token: refreshToken,
          }),
    revoke: async (ctx, credentials) =>
      await revoked(ctx, settings, credentials),
  };
}
