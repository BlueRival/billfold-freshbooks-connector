// What every mapping needs.
// Written from .agents/vendor.md section 6, whose source is
// https://www.freshbooks.com/api/active_deleted: vis_state is 0 for an active record,
// 1 for a deleted one and 2 for an archived one, and a list has the active and the archived ones.

import type { RecordStatus } from '@billfold/server';

/** Marks a record that has no unified equivalent. Lists leave it out; a read answers not_found. */
export const LEFT_OUT = 'left_out';

/** A mapped record, a record left out, or nothing when a value of the record cannot be mapped. */
export type Mapped<R> = R | typeof LEFT_OUT | undefined;

/** The same fields without those that have no value, since an optional field is left out. */
export const present = (fields: object): object =>
  Object.fromEntries(
    Object.entries(fields).filter(
      ([, value]) => value !== undefined && value !== null && value !== '',
    ),
  );

/** The unified id of a client. A client and a vendor can have the same number. */
export const customerId = (id: number): string => `customer:${String(id)}`;

/** The unified id of a vendor. */
export const vendorId = (id: number): string => `vendor:${String(id)}`;

const STATUSES: Readonly<Record<number, RecordStatus>> = {
  0: 'active',
  2: 'archived',
};

/** The unified status, or nothing for a deleted record. */
export const statusOf = (visState: number): RecordStatus | undefined =>
  STATUSES[visState];

/** A record as FreshBooks gives it, left out when it is deleted. */
export const notDeleted = <V extends { readonly vis_state: number }>(
  source: V,
): Mapped<V> => (statusOf(source.vis_state) === undefined ? LEFT_OUT : source);
