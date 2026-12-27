// Turns the webhooks of an account on and off.
// Written from https://www.freshbooks.com/api/webhooks (read 2026-12-26). Each kind of record is a
// registration of its own. FreshBooks sends a code to the address of each, and starts to send webhooks
// when it gets the code back. The code is what it signs them with.
// Test company, 2026-12-27: registering the same kind and address again answers 422, so what is there is
// read first. A wrong code answers 422 too, and a registration that is not there 404.

import type { ObjectType } from '@billfold/server';
import { createError, err, ok } from '@billfold/server/connector';
import type {
  CallContext,
  HttpRequest,
  Result,
  WebhookSetup,
} from '@billfold/server/connector';
import { z } from 'zod';
import { readCode, TYPES } from '../webhooks';
import type { Body } from './map/body';

const MOST = 100;

const Registration = z.object({
  callbackid: z.int(),
  event: z.string(),
  uri: z.string(),
  verified: z.boolean(),
});
type Registration = Readonly<z.infer<typeof Registration>>;

const Registrations = z.object({
  response: z.object({
    result: z.object({
      callbacks: z.array(Registration).readonly(),
      pages: z.int(),
    }),
  }),
});

interface Ask {
  readonly method: HttpRequest['method'];
  readonly operation: string;
  /** What comes after the address of the registrations. */
  readonly path?: string;
  readonly query?: Readonly<Record<string, string>>;
  readonly body?: Body;
}

const requestOf = (
  { tenant }: CallContext,
  { method, operation, path = '', query = {}, body }: Ask,
): HttpRequest => ({
  method,
  url: `https://api.freshbooks.com/events/account/${tenant.tenantId}/events/callbacks${path}`,
  headers: { accept: 'application/json' },
  query,
  ...(body === undefined ? {} : { body: { kind: 'json', value: body } }),
  operation,
  retrySafe: method !== 'POST',
});

/** Sends a request whose answer says nothing more than that it worked. */
async function send(ctx: CallContext, ask: Ask): Promise<Result<void>> {
  const answer = await ctx.http.text(requestOf(ctx, ask));
  return answer.ok ? ok(undefined) : answer;
}

/** Every registration of the account for this address. */
async function registered(
  ctx: CallContext,
  address: string,
  operation: string,
): Promise<Result<readonly Registration[]>> {
  const all: Registration[] = [];
  let [page, pages] = [1, 1];
  while (page <= pages) {
    const query = { page: String(page), per_page: String(MOST) };
    const request = requestOf(ctx, { method: 'GET', operation, query });
    const found = await ctx.http.json(request, Registrations);
    if (!found.ok) {
      return found;
    }
    const { callbacks, pages: last } = found.value.value.response.result;
    all.push(...callbacks);
    [page, pages] = [page + 1, last];
  }
  return ok(all.filter(({ uri }) => uri === address));
}

/** The kinds of FreshBooks whose records can be of one of these types. */
const kindsOf = (types: readonly ObjectType[]): readonly string[] =>
  [...TYPES]
    .filter(([, own]) => own.some(type => types.includes(type)))
    .map(([kind]) => kind);

/** What one kind still needs: a registration, the code again, or nothing. */
function missing(
  kind: string,
  address: string,
  there: readonly Registration[],
): readonly Ask[] {
  const operation = 'webhooks.turn_on';
  const known = there.find(({ event }) => event === kind);
  if (known === undefined) {
    const body = { callback: { event: kind, uri: address } };
    return [{ method: 'POST', operation, body }];
  }
  const path = `/${String(known.callbackid)}`;
  const body = { callback: { resend: true } };
  return known.verified ? [] : [{ method: 'PUT', operation, path, body }];
}

/** Sends one request after the other, and stops at the first that fails. */
async function sendAll(
  ctx: CallContext,
  asks: readonly Ask[],
): Promise<Result<void>> {
  for (const ask of asks) {
    const sent = await send(ctx, ask);
    // A registration that was deleted in the meantime is what a delete wants.
    const isGone =
      !sent.ok && sent.error.code === 'not_found' && ask.method === 'DELETE';
    if (!sent.ok && !isGone) {
      return sent;
    }
  }
  return ok(undefined);
}

const WRONG_CODE = err(
  createError('validation_failed', {
    issues: [
      {
        path: 'code',
        message: 'This is no code of a webhook that waits for one.',
      },
    ],
  }),
);

export const webhookSetup: WebhookSetup = {
  turnOn: async (ctx, { address, types }) => {
    const there = await registered(ctx, address, 'webhooks.turn_on');
    return there.ok
      ? await sendAll(
          ctx,
          kindsOf(types).flatMap(kind => missing(kind, address, there.value)),
        )
      : there;
  },
  confirm: async (ctx, code) => {
    const read = readCode(code);
    if (read === undefined) {
      return WRONG_CODE;
    }
    const { id, verifier } = read;
    const sent = await send(ctx, {
      method: 'PUT',
      operation: 'webhooks.confirm',
      path: `/${id}`,
      body: { callback: { verifier } },
    });
    if (sent.ok) {
      return ok({ secret: verifier });
    }
    return ['not_found', 'rejected'].includes(sent.error.code)
      ? WRONG_CODE
      : sent;
  },
  turnOff: async (ctx, address) => {
    const operation = 'webhooks.turn_off';
    const there = await registered(ctx, address, operation);
    return there.ok
      ? await sendAll(
          ctx,
          there.value.map(({ callbackid }) => ({
            method: 'DELETE',
            operation,
            path: `/${String(callbackid)}`,
          })),
        )
      : there;
  },
};
