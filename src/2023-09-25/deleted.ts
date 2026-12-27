// Lists deleted records.
// Written from https://www.freshbooks.com/api/active_deleted, where vis_state 1 is a deleted record, and
// from the answers of a test company on 2026-12-26: `search[vis_state]=1` gives the deleted records of
// clients, vendors, items, invoices, payments, bills and bill payments, with no limit in time. A tax is
// deleted for good and is in no list.
// A deleted record has the time of its last change, and nobody changes one after it is deleted. The
// payments of bills have no time, so each deleted one is given whatever moment is asked for.

import { DeletedRecord } from '@billfold/server';
import { ok } from '@billfold/server/connector';
import type { ObjectHandler } from '@billfold/server/connector';
import { z } from 'zod';
import type { Mapped } from './map/common';
import { NewYorkTime, UtcTime } from './map/times';
import { mapped, partOf, walk } from './reads';
import type { Endpoint } from './reads';

type ListDeleted = NonNullable<
  ObjectHandler<never, never, never>['listDeleted']
>;

/** An address whose deleted records are listed. */
type Address = Pick<Endpoint<never, never>, 'path' | 'names' | 'type'> & {
  readonly searches?: boolean;
  /** The unified id, when it is not the number alone. */
  readonly idOf?: (id: number) => string;
};

const Gone = z
  .object({
    id: z.int().optional(),
    vendorid: z.int().optional(),
    updated: NewYorkTime.nullish(),
    updated_at: UtcTime.nullish(),
  })
  .transform(({ id, vendorid, updated, updated_at: changed }) => ({
    id: vendorid ?? id,
    at: updated ?? changed,
  }));

type Gone = Readonly<z.infer<typeof Gone>>;

const goneOf =
  (idOf: (id: number) => string) =>
  ({ id, at }: Gone): Mapped<DeletedRecord> =>
    id === undefined
      ? undefined
      : DeletedRecord.parse({
          id: idOf(id),
          ...(typeof at === 'string' ? { deletedAt: at } : {}),
        });

const partFor = ({ idOf = String, ...address }: Address) =>
  partOf(
    {
      ...address,
      listQuery: { 'search[vis_state]': '1' },
      schema: Gone,
      map: goneOf(idOf),
    },
    ({ deletedAt }) => deletedAt,
  );

/** Lists the deleted records of each address. */
export function deletedOf(addresses: readonly Address[]): ListDeleted {
  const parts = addresses.map(partFor);
  return async (ctx, query) => {
    const found = await walk(ctx, parts, query);
    if (!found.ok) {
      return found;
    }
    const items = mapped(found.value.records);
    return items.ok ? ok({ items: items.value, ...found.value.next }) : items;
  };
}
