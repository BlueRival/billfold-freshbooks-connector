import { ItemCreate, ItemUpdate, RemoteId } from '@billfold/server';
import { describe, expect, it } from 'vitest';
import { items } from '../../src/2023-09-25/item';
import { callContext, mockHttp, reply } from '../mock';

const SAVED = reply({
  response: { result: { item: { id: 11, name: 'Shelf', vis_state: 0 } } },
});

type Replies = Parameters<typeof mockHttp>[0];

async function update(changes: object, replies: Replies) {
  const { http, sent } = mockHttp(replies);
  const changed = await items.update?.(
    callContext(http),
    RemoteId.parse('11'),
    ItemUpdate.parse(changes),
    {},
  );
  return { changed, sent };
}

describe('a write of an item', () => {
  it('sends the name alone when there is nothing else', async () => {
    const { http, sent } = mockHttp([SAVED]);
    const input = ItemCreate.parse({ name: 'Shelf', type: 'non_inventory' });
    await items.create?.(callContext(http), input);
    expect(sent[0]?.body).toEqual({
      kind: 'json',
      value: { item: { name: 'Shelf' } },
    });
  });

  it('replaces both taxes with the one that is given', async () => {
    const { sent } = await update({ sales: { taxRateId: '21' } }, [SAVED]);
    expect(sent[0]?.body).toEqual({
      kind: 'json',
      value: { item: { tax1: '21', tax2: 0 } },
    });
  });

  it('gives the error of FreshBooks when it is refused', async () => {
    const taken = reply(
      { response: { errors: [{ errno: 12002, field: 'name' }] } },
      422,
    );
    const { changed } = await update({ name: 'Shelf' }, [taken]);
    expect(changed).toMatchObject({ error: { code: 'rejected' } });
    const { http } = mockHttp([taken]);
    const input = ItemCreate.parse({ name: 'Shelf', type: 'non_inventory' });
    expect(await items.create?.(callContext(http), input)).toMatchObject({
      error: { code: 'rejected' },
    });
  });
});
