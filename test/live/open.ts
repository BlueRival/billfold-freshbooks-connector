// Opens a FreshBooks test account for the live tests. The variables it needs are listed in
// CONTRIBUTING.md.

import { connect } from '@billfold/server';
import type { Connection, Logger, UpdateCredentials } from '@billfold/server';
import { z } from 'zod';
import { freshbooks } from '../../src/index';
import { recordingFetch } from './record';
import { readSaved, writeSaved } from './saved';

export const Env = z.object({
  FRESHBOOKS_CLIENT_ID: z.string().min(1),
  FRESHBOOKS_CLIENT_SECRET: z.string().min(1),
  // Live tests may write records, so they run against a test account only.
  FRESHBOOKS_TENANT_ID: z.string().min(1),
  // The file with the saved credentials of a sign-in. Each refresh writes it again.
  FRESHBOOKS_CREDENTIALS_FILE: z.string().min(1),
  // Optional: a file to append each exchange to. See record.ts.
  FRESHBOOKS_RECORD_TO: z.string().min(1).optional(),
});

// The token and revoke endpoints that src/auth.ts calls. Both carry tokens.
const isSignIn = (url: string): boolean =>
  url.startsWith('https://api.freshbooks.com/auth/');

// Core logs operations, outcomes and field paths, never a vendor's text. Requests that were
// answered are left out, because there are many.
const print: Logger['debug'] = (event, fields) => {
  if (event !== 'request_answered') {
    console.error(event, fields);
  }
};
const logger: Logger = { debug: print, info: print, warn: print, error: print };

const fetchFor = (record: string | undefined) =>
  record === undefined ? {} : { fetch: recordingFetch(record, isSignIn) };

export async function open(env: z.infer<typeof Env>): Promise<Connection> {
  const path = env.FRESHBOOKS_CREDENTIALS_FILE;
  let saved = await readSaved(path);
  // One process holds the file, so a chain of promises is the lock.
  let turn = Promise.resolve(saved);
  const updateCredentials: UpdateCredentials = async refresh => {
    turn = turn.then(async () => {
      saved = await refresh(saved);
      await writeSaved(path, saved);
      return saved;
    });
    return await turn;
  };
  const connection = await connect({
    connector: freshbooks,
    options: {
      clientId: env.FRESHBOOKS_CLIENT_ID,
      clientSecret: env.FRESHBOOKS_CLIENT_SECRET,
    },
    credentials: saved,
    companyId: env.FRESHBOOKS_TENANT_ID,
    updateCredentials,
    logger,
    ...fetchFor(env.FRESHBOOKS_RECORD_TO),
  });
  if (!connection.ok) {
    throw new Error(`connect failed: ${connection.error.code}`);
  }
  return connection.value;
}
