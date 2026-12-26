// Reads, creates and changes items.
// Written from https://www.freshbooks.com/api/items. An item is what an invoice line is filled from,
// so it has a sales side only. One with an inventory count is inventory; FreshBooks does not say
// whether another one is a product or a service, so it is non_inventory. tax1 and tax2 are the ids of
// its taxes, 0 for none. The unified item has one tax rate for its sales, so an item with two taxes
// leaves taxRateId out.

import { Item as UnifiedItem } from '@billfold/server';
import type { ItemUpdate } from '@billfold/server';
import type { HandlerOf } from '@billfold/server/connector';
import { z } from 'zod';
import { VIS_STATES, given } from './map/body';
import type { Body } from './map/body';
import { LEFT_OUT, present, statusOf } from './map/common';
import type { Mapped } from './map/common';
import { deletedOf } from './deleted';
import { NewYorkTime } from './map/times';
import { readsOf } from './reads';
import type { Endpoint } from './reads';
import { changeOne, createOne } from './writes';

const Item = z.object({
  id: z.int(),
  name: z.string(),
  description: z.string().nullish(),
  sku: z.string().nullish(),
  inventory: z.union([z.string(), z.number()]).nullish(),
  unit_cost: z.object({ amount: z.string() }).nullish(),
  tax1: z.int().nullish(),
  tax2: z.int().nullish(),
  vis_state: z.int(),
  updated: NewYorkTime.nullish(),
});
type Item = z.infer<typeof Item>;

function taxOf({ tax1, tax2 }: Item): string | undefined {
  const [first, second] = [tax1, tax2].filter(
    tax => tax !== undefined && tax !== null && tax !== 0,
  );
  return second === undefined && first !== undefined && first !== null
    ? String(first)
    : undefined;
}

/** The unified item, left out when it is deleted. */
export function itemFrom(item: Item): Mapped<UnifiedItem> {
  const status = statusOf(item.vis_state);
  if (status === undefined) {
    return LEFT_OUT;
  }
  const isCounted = item.inventory !== undefined && item.inventory !== null;
  return UnifiedItem.safeParse(
    present({
      id: String(item.id),
      status,
      name: item.name,
      code: item.sku,
      description: item.description,
      type: isCounted ? 'inventory' : 'non_inventory',
      sales: present({
        unitPrice: item.unit_cost?.amount,
        taxRateId: taxOf(item),
      }),
      quantityOnHand: isCounted ? String(item.inventory) : undefined,
      updatedAt: item.updated,
    }),
  ).data;
}

const ITEMS: Endpoint<Item, UnifiedItem> = {
  path: 'items/items',
  names: ['items', 'item'],
  type: 'item',
  searches: true,
  schema: Item,
  map: itemFrom,
};

/** The fields given, under their FreshBooks names. A tax rate that is given is the only one. */
function itemBody({ sales, status, ...fields }: ItemUpdate): Body {
  const { unitPrice, taxRateId } = sales ?? {};
  return given({
    name: fields.name,
    sku: fields.code,
    description: fields.description,
    unit_cost: unitPrice === undefined ? undefined : { amount: unitPrice },
    tax1: taxRateId,
    tax2: taxRateId === undefined ? undefined : 0,
    vis_state: status === undefined ? undefined : VIS_STATES[status],
  });
}

export const items: HandlerOf<'item'> = {
  ...readsOf(ITEMS),
  create: async (ctx, input) => await createOne(ctx, ITEMS, itemBody(input)),
  update: async (ctx, id, changes) =>
    await changeOne(ctx, ITEMS, { id, body: itemBody(changes) }),
  listDeleted: deletedOf([
    {
      path: ITEMS.path,
      names: ITEMS.names,
      type: 'item',
      searches: true,
    },
  ]),
};
