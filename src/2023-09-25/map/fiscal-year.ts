// The financial year of the company.
// The `system` answer names the month and the day on which the year ends (a real account,
// 2026-12-25). The year starts the day after it ends; a day of 0, or past the end of its month, is
// read as the last day of that month.

import { z } from 'zod';

/** The fields of the system that say when its financial year ends. */
export const YearEnd = {
  fiscal_year_end_day: z.int().min(0).max(31),
  fiscal_year_end_month: z.int().min(1).max(12),
};

/** The day of the calendar a financial year starts on. */
export interface YearStart {
  readonly month: number;
  readonly day: number;
}

// A year with no 29 February, so that a year that ends on the last day of February starts on 1 March.
const PLAIN_YEAR = 2001;

/** The day a financial year starts, from the month and day it ends. */
export function yearStartOf(endMonth: number, endDay: number): YearStart {
  const monthEnd = new Date(Date.UTC(PLAIN_YEAR, endMonth, 0)).getUTCDate();
  const lastDay = endDay === 0 || endDay > monthEnd ? monthEnd : endDay;
  const start = new Date(Date.UTC(PLAIN_YEAR, endMonth - 1, lastDay + 1));
  return { month: start.getUTCMonth() + 1, day: start.getUTCDate() };
}
