// A user's file that loads the connector with require. It is type checked, never run.

import type { Connector } from '@billfold/server';
import { freshbooks } from '@billfold/freshbooks';

export const connector: Connector = freshbooks;
