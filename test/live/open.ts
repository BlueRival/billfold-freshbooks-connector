// Opens a FreshBooks test account for the live tests. The variables it needs are listed in
// CONTRIBUTING.md.

import type { Connection } from '@billfold/server';
import { openLive } from '@billfold/server/testkit';
import { z } from 'zod';
import { freshbooks } from '../../src/index';

export const Env = z.object({
  FRESHBOOKS_CLIENT_ID: z.string().min(1),
  FRESHBOOKS_CLIENT_SECRET: z.string().min(1),
  // Live tests may write records, so they run against a test account only.
  FRESHBOOKS_TENANT_ID: z.string().min(1),
  // The file that `npm run sign-in` wrote. Each refresh writes it again.
  FRESHBOOKS_CREDENTIALS_FILE: z.string().min(1),
  // Optional: a file to add each request and its answer to.
  FRESHBOOKS_RECORD_TO: z.string().min(1).optional(),
});

// The addresses of the token and revoke calls in src/auth.ts. Both carry tokens.
const signInUrls = ['https://api.freshbooks.com/auth/'];

export async function open(env: z.infer<typeof Env>): Promise<Connection> {
  const path = env.FRESHBOOKS_RECORD_TO;
  return await openLive({
    connector: freshbooks,
    options: {
      clientId: env.FRESHBOOKS_CLIENT_ID,
      clientSecret: env.FRESHBOOKS_CLIENT_SECRET,
    },
    companyId: env.FRESHBOOKS_TENANT_ID,
    credentialsFile: env.FRESHBOOKS_CREDENTIALS_FILE,
    record: path === undefined ? undefined : { path, signInUrls },
  });
}
