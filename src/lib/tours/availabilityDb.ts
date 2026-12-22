import { and, eq, gte, isNotNull, lte, or, gt } from "drizzle-orm";
import { db } from "@/lib/booking/db";
import { bookings, departureOverrides } from "@/lib/booking/schema";
import { getTenant } from "@/lib/tenant";
import {
  dateAvailability,
  type AvailabilityContext,
  type DateAvailability,
  type OverrideRow,
  type SeatRow,
} from "./availability";
import { dateRange } from "./time";

/**
 * Database loaders for availability. The rules themselves are in
 * `availability.ts`; these functions only fetch the rows the rules need.
 *
 * `Queryable` is the HTTP client's type. The transaction handle from
 * `withTransaction` has the same query-builder methods, so the booking
 * transaction passes itself in (cast at the call site) and reads through the
 * very connection that holds the lock.
 */
export type Queryable = typeof db;

/** Bookings that hold seats on any tour product between two dates (inclusive). */
export async function loadSeatRows(
  q: Queryable,
  from: string,
  to: string,
  now: Date
): Promise<SeatRow[]> {
  const tenant = getTenant();
  return q
    .select({
      id: bookings.id,
      productCode: bookings.productCode,
      departureDate: bookings.departureDate,
      departureTime: bookings.departureTime,
      guestCount: bookings.guestCount,
      status: bookings.status,
      holdExpiresAt: bookings.holdExpiresAt,
    })
    .from(bookings)
    .where(
      and(
        eq(bookings.tenantId, tenant.slug),
        isNotNull(bookings.productCode),
        gte(bookings.departureDate, from),
        lte(bookings.departureDate, to),
        or(
          eq(bookings.status, "confirmed"),
          and(eq(bookings.status, "pending"), gt(bookings.holdExpiresAt, now))
        )
      )
    );
}

export async function loadOverrides(q: Queryable, from: string, to: string): Promise<OverrideRow[]> {
  const tenant = getTenant();
  return q
    .select({
      productCode: departureOverrides.productCode,
      date: departureOverrides.date,
      time: departureOverrides.time,
      closed: departureOverrides.closed,
      capacity: departureOverrides.capacity,
    })
    .from(departureOverrides)
    .where(
      and(
        eq(departureOverrides.tenantId, tenant.slug),
        gte(departureOverrides.date, from),
        lte(departureOverrides.date, to)
      )
    );
}

/** Everything the rules need for a date range, loaded with two queries. */
export async function loadAvailabilityContext(
  q: Queryable,
  from: string,
  to: string,
  now: Date,
  extra: Partial<Pick<AvailabilityContext, "ignoreBookingWindow" | "excludeBookingId">> = {}
): Promise<AvailabilityContext> {
  const [rows, overrides] = await Promise.all([
    loadSeatRows(q, from, to, now),
    loadOverrides(q, from, to),
  ]);
  return { now, timezone: getTenant().timezone, rows, overrides, ...extra };
}

/** Per-date availability for the booking calendar. */
export async function getAvailabilityRange(
  productCode: string,
  from: string,
  to: string,
  now: Date = new Date()
): Promise<DateAvailability[]> {
  const ctx = await loadAvailabilityContext(db, from, to, now);
  return dateRange(from, to).map((date) => dateAvailability(productCode, date, ctx));
}
