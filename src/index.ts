// The FreshBooks connector for Billfold. This package exports this one value.

import { ConnectorId, ok } from '@billfold/server/connector';
import type { Connector } from '@billfold/server/connector';
import { adapterOf } from './2023-09-25';
import { inspect } from './2023-09-25/inspect';
import { authOf } from './auth';
import { configFields, readSettings } from './options';
import { webhooks } from './webhooks';

export const freshbooks: Connector = {
  manifest: {
    id: ConnectorId.parse('freshbooks'),
    name: 'FreshBooks',
    pkce: false,
  },
  configFields,
  configure: options => {
    const settings = readSettings(options);
    if (!settings.ok) {
      return settings;
    }
    const adapter = adapterOf();
    return ok({
      auth: authOf(settings.value),
      adapters: [adapter],
      webhooks,
      inspect: async ctx => await inspect(adapter, ctx),
    });
  },
};
