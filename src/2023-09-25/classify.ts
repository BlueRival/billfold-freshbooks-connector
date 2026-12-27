// What an answer of the API means.
// Written from https://www.freshbooks.com/api/errors (the status codes and the error numbers) and
// from real answers of 2026-12-25: the errors are in response.errors[] with a message, an errno and
// the field, and retry-after counts the seconds to the end of the window of the rate limit.

import type { Classification, HttpResponse } from '@billfold/server/connector';
import { z } from 'zod';
import { readJson } from '../json';

const SECOND_MS = 1000;

const Faults = z.object({
  response: z.object({
    errors: z.array(z.object({ errno: z.union([z.int(), z.string()]) })).min(1),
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

function refused({ status, bodyText }: HttpResponse): Classification {
  const fault = readJson(bodyText, Faults)?.response.errors[0]?.errno;
  return (
    BY_STATUS[status] ?? {
      kind: 'error',
      code: 'internal',
      vendorCode: String(fault ?? status),
    }
  );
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
