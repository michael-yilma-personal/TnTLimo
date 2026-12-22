import { and, asc, eq, gt, isNotNull, or } from "drizzle-orm";
import { db } from "@/lib/booking/db";
import { bookings, type Booking } from "@/lib/booking/schema";
import { getTenant } from "@/lib/tenant";
import { holdsSeats, slotAvailability, type SlotAvailability } from "./availability";
import { loadOverrides } from "./availabilityDb";
import { TOURS_CONFIG, type TourProduct } from "./config";

/**
 * The day's guest list ("manifest"): for each product and start time, how
 * full it is and who is on it. Used by the admin manifest page, its print
 * view, and the next-day manifest email to the operator.
 */
export interface ManifestDeparture {
  product: TourProduct;
  time: string;
  slot: SlotAvailability;
  /** Confirmed bookings, oldest first. */
  bookings: Booking[];
  /** Guests on confirmed bookings. */
  confirmedGuests: number;
  /** Seats held by customers who are in checkout right now. */
  heldSeats: number;
  checkedInGuests: number;
}

export async function loadManifest(date: string, now: Date = new Date()): Promise<ManifestDeparture[]> {
  const tenant = getTenant();
  const [rows, overrides] = await Promise.all([
    db
      .select()
      .from(bookings)
      .where(
        and(
          eq(bookings.tenantId, tenant.slug),
          isNotNull(bookings.productCode),
          eq(bookings.departureDate, date),
          or(
            eq(bookings.status, "confirmed"),
            and(eq(bookings.status, "pending"), gt(bookings.holdExpiresAt, now))
          )
        )
      )
      .orderBy(asc(bookings.createdAt)),
    loadOverrides(db, date, date),
  ]);

  const ctx = { now, timezone: tenant.timezone, rows, overrides, ignoreBookingWindow: true };
  const departures: ManifestDeparture[] = [];

  for (const product of TOURS_CONFIG.products) {
    for (const slot of product.times) {
      const onDeparture = rows.filter(
        (r) => r.productCode === product.code && r.departureTime === slot.start
      );
      const confirmed = onDeparture.filter((r) => r.status === "confirmed");
      const held = onDeparture.filter((r) => r.status === "pending" && holdsSeats(r, now));
      departures.push({
        product,
        time: slot.start,
        slot: slotAvailability(product, date, slot.start, ctx),
        bookings: confirmed,
        confirmedGuests: sum(confirmed),
        heldSeats: sum(held),
        checkedInGuests: sum(confirmed.filter((r) => r.checkedInAt !== null)),
      });
    }
  }
  return departures;
}

function sum(rows: Booking[]): number {
  return rows.reduce((total, r) => total + (r.guestCount ?? 0), 0);
}

/** Departures worth showing: anything with guests, plus every single-time product. */
export function visibleDepartures(departures: ManifestDeparture[]): ManifestDeparture[] {
  return departures.filter(
    (d) => d.bookings.length > 0 || d.heldSeats > 0 || d.product.times.length === 1
  );
}
