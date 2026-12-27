// Credit notes. How one is read, and what it was used for, is in credits.ts, and how one is written in
// credit-writes.ts.

import type { HandlerOf } from '@billfold/server/connector';
import { changeNote, createNote, deleteNote } from './credit-writes';
import { creditGet, creditsPart, noteFrom } from './credits';
import { deletedOf } from './deleted';
import { listOf } from './reads';

export const creditNotes: HandlerOf<'credit_note'> = {
  list: listOf([creditsPart(noteFrom)]),
  get: creditGet(noteFrom),
  create: createNote,
  update: changeNote,
  delete: deleteNote,
  listDeleted: deletedOf([
    {
      path: 'credit_notes/credit_notes',
      names: ['credit_notes', 'credit_note'],
      type: 'credit_note',
      searches: true,
      creditTypes: ['goodwill'],
    },
  ]),
};
