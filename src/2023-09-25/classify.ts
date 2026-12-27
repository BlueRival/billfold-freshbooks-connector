// What an answer of the API means.
// Written from https://www.freshbooks.com/api/errors (the status codes and the error numbers) and
// from real answers of 2026-12-25: the errors are in response.errors[] with a message, an errno and
// the field, and retry-after counts the seconds to the end of the window of the rate limit.

import type { RejectionReason } from '@billfold/server';
import type { Classification, HttpResponse } from '@billfold/server/connector';
import { z } from 'zod';
import { readJson } from '../json';

const SECOND_MS = 1000;

const Faults = z.object({
  response: z.object({
    errors: z
      .array(
        z.object({
          errno: z.union([z.int(), z.string()]),
          field: z.string().nullish(),
        }),
      )
      .min(1),
  }),
});

// The journal entries answer 500 for an id that is not there.
const Missing = z.object({ message: z.string().startsWith('Could not find') });

const BY_STATUS: Readonly<Record<number, Classification>> = {
  401: { kind: 'error', code: 'auth_required' },
  403: { kind: 'error', code: 'permission_denied' },
  404: { kind: 'error', code: 'not_found' },
};

function limited(headers: HttpResponse['headers']): Classification {
  const seconds = Number(headers['retry-after'] ?? Number.NaN);
  return Number.isInteger(seconds) && seconds >= 0
    ? { kind: 'retry', reason: 'rate_limited', afterMs: seconds * SECOND_MS }
    : { kind: 'retry', reason: 'rate_limited' };
}

// Why a write was refused, by the number of the error (test company, 2026-12-26).
const REASONS: Readonly<Record<string, RejectionReason>> = {
  409: 'duplicate_number',
  8003: 'duplicate_number',
  8004: 'record_in_use',
  11003: 'duplicate_number',
  41005: 'duplicate_number',
  12002: 'duplicate_name',
  13002: 'duplicate_name',
  31002: 'duplicate_name',
};

// What answers a write to a record that is deleted: an invoice, a credit, a payment.
const DELETED = ['1011', '11007', '13009'];

// The fields that FreshBooks checks itself, by their unified paths.
const PATHS: Readonly<Record<string, string>> = {
  email: 'email',
  primary_contact_email: 'email',
  customerid: 'contactId',
  clientid: 'contactId',
  vendorid: 'contactId',
  tax1: 'sales.taxRateId',
};

function rejected(vendorCode: string, field: string): Classification {
  if (DELETED.includes(vendorCode)) {
    return { kind: 'error', code: 'not_found' };
  }
  const path = PATHS[field];
  return {
    kind: 'error',
    code: 'rejected',
    reason: REASONS[vendorCode] ?? 'other',
    ...(path === undefined ? {} : { paths: [path] }),
    vendorCode,
  };
}

// The journal entries answer 400 for a fault, and 409 for a number that is taken.
const REFUSED = [400, 409, 422];

function refused({ status, bodyText }: HttpResponse): Classification {
  const errors = readJson(bodyText, Faults)?.response.errors ?? [];
  const { errno = status, field } = errors[0] ?? {};
  const vendorCode = String(errno);
  return REFUSED.includes(status)
    ? rejected(vendorCode, field ?? '')
    : (BY_STATUS[status] ?? { kind: 'error', code: 'internal', vendorCode });
}

export function classify(response: HttpResponse): Classification {
  const { status, headers } = response;
  if (status < 400) {
    return { kind: 'ok' };
  }
  if (status === 429) {
    return limited(headers);
  }
  if (readJson(response.bodyText, Missing) !== undefined) {
    return { kind: 'error', code: 'not_found' };
  }
  return status >= 500 && status !== 501
    ? { kind: 'retry', reason: 'unavailable' }
    : refused(response);
}
