// Signs in to a FreshBooks test account once, and writes the credentials file of the live tests.
// It prints the companies of the sign-in with their ids. CONTRIBUTING.md lists the variables.
//
//   npm run sign-in

import { signInLive } from '@billfold/server/testkit';
import { z } from 'zod';
import { freshbooks } from '../dist/index.mjs';

const env = z
  .object({
    FRESHBOOKS_CLIENT_ID: z.string().min(1),
    FRESHBOOKS_CLIENT_SECRET: z.string().min(1),
    FRESHBOOKS_REDIRECT_URI: z.url(),
    FRESHBOOKS_CREDENTIALS_FILE: z.string().min(1),
  })
  .parse(process.env);

console.log(
  await signInLive({
    connector: freshbooks,
    options: {
      clientId: env.FRESHBOOKS_CLIENT_ID,
      clientSecret: env.FRESHBOOKS_CLIENT_SECRET,
    },
    redirectUri: env.FRESHBOOKS_REDIRECT_URI,
    credentialsFile: env.FRESHBOOKS_CREDENTIALS_FILE,
  }),
);
