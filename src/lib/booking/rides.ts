import { and, eq, isNull, or, sql } from "drizzle-orm";
import { db } from "./db";
import { bookings, type Booking } from "./schema";
import { getTenant } from "@/lib/tenant";
import { zonedDateTimeToUtc } from "@/lib/tours/time";

/**
 * Transportation rides on a given day, for the nightly email to the operator.
 *
 * Dates come from the wall-clock strings the customer picked
 * ("2027-02-04T18:05" in the payload), NOT from `pickup_at`: on bookings made
 * before January 2027 that column was converted using the customer's own
 * browser timezone, so it can be hours off and even land on the wrong day.
 */
export interface Ride {
  booking: Booking;
  /** "HH:MM", Pacific wall-clock time. */
  time: string;
  /**
   * What `time` means. Airport bookings only store the FLIGHT time; the
   * pickup time is arranged with the customer.
   */
  kind: "pickup" | "arrival" | "departure";
  /** The second leg of an airport round trip. */
  isReturn: boolean;
}

/**
 * The instant to store as `pickup_at`: the time the customer typed, read as
 * the tenant's local time wherever the customer's browser happens to be. For
 * airport bookings this is the (first) flight time. Null if missing/invalid.
 */
export function pickupAtFromPayload(
  serviceCode: string,
  payload: Record<string, unknown>,
  timezone: string
): Date | null {
  const local = serviceCode === "airport-transfer" ? payload.flightTime : payload.pickupDateTime;
  const m = typeof local === "string" ? /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(local) : null;
  if (!m || Number.isNaN(Date.parse(`${m[1]}T${m[2]}Z`))) return null;
  return zonedDateTimeToUtc(m[1], m[2], timezone);
}

/** The legs of one transportation booking that happen on `date`. */
export function ridesOn(booking: Booking, date: string): Ride[] {
  const p = (booking.payload ?? {}) as Record<string, unknown>;
  const rides: Ride[] = [];
  const add = (value: unknown, kind: Ride["kind"], isReturn = false) => {
    if (typeof value !== "string" || !value.startsWith(`${date}T`)) return;
    rides.push({ booking, time: value.slice(11, 16), kind, isReturn });
  };

  if (booking.serviceCode === "airport-transfer") {
    const roundTrip = p.roundTrip === true;
    add(p.flightTime, roundTrip || p.airportDirection === "from-airport" ? "arrival" : "departure");
    if (roundTrip) add(p.returnFlightTime, "departure", true);
  } else {
    add(p.pickupDateTime, "pickup");
  }
  return rides;
}

/** Every confirmed ride on `date` ("YYYY-MM-DD"), earliest first. */
export async function loadRides(date: string): Promise<Ride[]> {
  const onDate = (field: string) =>
    sql`${bookings.payload} ->> ${field}::text LIKE ${`${date}T%`}`;
  const rows = await db
    .select()
    .from(bookings)
    .where(
      and(
        eq(bookings.tenantId, getTenant().slug),
        isNull(bookings.productCode),
        eq(bookings.status, "confirmed"),
        or(onDate("flightTime"), onDate("returnFlightTime"), onDate("pickupDateTime"))
      )
    );
  return rows.flatMap((b) => ridesOn(b, date)).sort((a, b) => a.time.localeCompare(b.time));
}
