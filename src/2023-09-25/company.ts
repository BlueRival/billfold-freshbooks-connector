// The system of an account as the unified CompanyInfo.
// Written from the answer of a real account (2026-12-25): GET systems/systems/{account id} has the
// currency, the month and day the financial year ends, and an IANA time zone. Its country is a
// name, not a code, so countryCode is left out.

import { CompanyInfo } from '@billfold/server';
import { createError, err, ok } from '@billfold/server/connector';
import type { CompanyHandler } from '@billfold/server/connector';
import { z } from 'zod';
import { present } from './map/common';
import { YearEnd, yearStartOf } from './map/fiscal-year';
import { accountRead } from './request';

const System = z.object({
  name: z.string(),
  currency_code: z.string(),
  timezone: z.string().nullish(),
  vat_number: z.string().nullish(),
  ...YearEnd,
});

const Answer = z.object({
  response: z.object({ result: z.object({ system: System }) }),
});

function companyFrom(tenantId: string, system: z.infer<typeof System>) {
  const { month, day } = yearStartOf(
    system.fiscal_year_end_month,
    system.fiscal_year_end_day,
  );
  return CompanyInfo.safeParse(
    present({
      tenantId,
      name: system.name,
      homeCurrency: system.currency_code,
      fiscalYearStartMonth: month,
      fiscalYearStartDay: day,
      taxNumber: system.vat_number,
      timeZone: system.timezone,
    }),
  ).data;
}

export const company: CompanyHandler = {
  get: async ctx => {
    const { tenantId } = ctx.tenant;
    const found = await ctx.http.json(
      accountRead(ctx, {
        path: `systems/systems/${tenantId}`,
        operation: 'company.get',
      }),
      Answer,
    );
    if (!found.ok) {
      return found;
    }
    const info = companyFrom(
      tenantId,
      found.value.value.response.result.system,
    );
    return info === undefined ? err(createError('response_invalid')) : ok(info);
  },
};
