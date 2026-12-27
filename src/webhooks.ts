// Reads the webhooks of FreshBooks.
// Written from https://www.freshbooks.com/api/webhooks (read 2026-12-26).
// A webhook is about one record: the body is a form with `name`, for example invoice.create, `object_id`,
// `account_id` and ids of the business and the user. The header X-FreshBooks-Hmac-SHA256 holds an
// HMAC-SHA256 in base64. It is not made from the body, but from its fields as JSON the way Python writes it:
// each value as a text, in the order they were sent, with a space after each colon and comma. The key is the
// verifier, the code that FreshBooks sent when the address was registered.

import { createError, err, ok } from '@billfold/server/connector';
import type { WebhookCode, WebhookReader } from '@billfold/server/connector';
import { TenantId } from '@billfold/server';
import type { ObjectType } from '@billfold/server';

/** The nouns with webhooks that are records of the unified model, and every type each can be. */
export const TYPES = new Map<string, readonly ObjectType[]>([
  ['bill', ['bill']],
  ['bill_vendor', ['contact']],
  ['client', ['contact']],
  // A prepayment is a credit in FreshBooks, and a use of a credit is a payment.
  ['credit_note', ['credit_note', 'payment']],
  ['invoice', ['invoice']],
  ['item', ['item']],
  ['payment', ['payment', 'credit_note']],
  ['tax', ['tax_rate']],
]);

/** The text that FreshBooks signs. */
const signedText = (form: Readonly<URLSearchParams>): string =>
  `{${[...form]
    .map(([name, value]) => `${JSON.stringify(name)}: ${JSON.stringify(value)}`)
    .join(', ')}}`;

// The name of the request that asks whether an address is the host's. It is not signed with anything known.
const ASKS = 'callback.verify';

const CODE = /^(?<id>\d+) (?<verifier>\S+)$/;

/** The registration and its verifier, of a code that `confirmOf` made. */
export function readCode(
  code: string,
): { readonly id: string; readonly verifier: string } | undefined {
  const { id, verifier } = CODE.exec(code)?.groups ?? {};
  return id === undefined || verifier === undefined
    ? undefined
    : { id, verifier };
}

/** The code in a request that confirms an address, for `WebhookSetup.confirm`. */
function confirmOf({
  body,
}: Parameters<WebhookReader['read']>[0]): WebhookCode | undefined {
  const form = new URLSearchParams(body);
  const tenantId = TenantId.safeParse(form.get('account_id'));
  const code = `${form.get('object_id') ?? ''} ${form.get('verifier') ?? ''}`;
  return form.get('name') === ASKS &&
    tenantId.success &&
    readCode(code) !== undefined
    ? { tenantId: tenantId.data, code }
    : undefined;
}

export const webhooks: WebhookReader = {
  confirmOf,
  read: (request, secret) => {
    const form = new URLSearchParams(request.body);
    const signature = request.headers['x-freshbooks-hmac-sha256'];
    if (!request.isTextSigned(signedText(form), signature, secret)) {
      return err(createError('permission_denied'));
    }
    const tenantId = TenantId.safeParse(form.get('account_id'));
    const [noun = ''] = (form.get('name') ?? '').split('.');
    return tenantId.success
      ? ok({
          changes: [{ tenantId: tenantId.data, types: TYPES.get(noun) ?? [] }],
        })
      : err(createError('response_invalid'));
  },
};
