// Reads credit notes. How a credit is read, and what it was used for, is in credits.ts.

import type { HandlerOf } from '@billfold/server/connector';
import { creditGet, creditsPart, noteFrom } from './credits';
import { deletedOf } from './deleted';
import { listOf } from './reads';

export const creditNotes: HandlerOf<'credit_note'> = {
  list: listOf([creditsPart(noteFrom)]),
  get: creditGet(noteFrom),
  listDeleted: deletedOf([
    {
      path: 'credit_notes/credit_notes',
      names: ['credit_notes', 'credit_note'],
      type: 'credit_note',
      searches: true,
    },
  ]),
};
