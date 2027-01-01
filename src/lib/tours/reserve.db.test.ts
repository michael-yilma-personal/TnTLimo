import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "@/lib/booking/db";
import { bookings } from "@/lib/booking/schema";
import { getTourProduct } from "./config";
import { moveBooking, reserveSeats, type ReserveInput } from "./reserve";

/**
 * Overbooking tests against a real Postgres.
 *
 * These write rows, so they only run against the local dev database from
 * `scripts/dev-db.sh` (DATABASE_URL on localhost). With no DATABASE_URL, or
 * one that points anywhere else, the whole file is skipped — it can never
 * touch the production database.
 *
 *   npm run test:db
 */
function isLocalDatabase(): boolean {
  const url = process.env.DATABASE_URL;
  if (!url) return false;
  try {
    return ["localhost", "127.0.0.1"].includes(new URL(url).hostname);
  } catch {
    return false;
  }
}

const TEST_EMAIL = "concurrency-test@example.com";
// Far enough ahead that nothing else in the dev database is on these dates.
const DATE_A = "2031-06-15";
const DATE_B = "2031-06-16";
const DATE_C = "2031-06-17";

const bestOfLa = getTourProduct("best-of-la")!;
const privateTour = getTourProduct("private-tour")!;
const universal = getTourProduct("universal-transport")!;

function input(overrides: Partial<ReserveInput> & Pick<ReserveInput, "product" | "date" | "time">) {
  return {
    guestCount: 1,
    mode: "hold" as const,
    ignoreBookingWindow: true,
    values: {
      payload: { kind: "tour", test: true },
      customerEmail: TEST_EMAIL,
      customerFirstName: "Test",
      customerLastName: "Runner",
      customerPhone: "7145550100",
      subtotalCents: 9600,
      gratuityCents: 0,
      totalCents: 9600,
    },
    ...overrides,
  } satisfies ReserveInput;
}

async function cleanup() {
  await db.delete(bookings).where(eq(bookings.customerEmail, TEST_EMAIL));
}

describe.skipIf(!isLocalDatabase())("seat reservation under concurrency (dev database)", () => {
  beforeEach(cleanup);
  afterAll(cleanup);

  it("10 simultaneous bookings for 3 remaining seats: exactly 3 succeed", async () => {
    // Fill the 24-seat departure to 21.
    const seeded = await reserveSeats(
      input({ product: bestOfLa, date: DATE_A, time: "08:00", guestCount: 21, mode: "confirmed" })
    );
    expect(seeded.ok).toBe(true);

    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        reserveSeats(input({ product: bestOfLa, date: DATE_A, time: "08:00" }))
      )
    );

    expect(results.filter((r) => r.ok)).toHaveLength(3);
    expect(results.filter((r) => !r.ok)).toHaveLength(7);

    const rows = await db.select().from(bookings).where(eq(bookings.customerEmail, TEST_EMAIL));
    const seats = rows
      .filter((r) => r.departureDate === DATE_A)
      .reduce((sum, r) => sum + (r.guestCount ?? 0), 0);
    expect(seats).toBe(24);
  }, 60_000);

  it("simultaneous 2-seat bookings never overshoot when the remainder is odd", async () => {
    await reserveSeats(
      input({ product: bestOfLa, date: DATE_A, time: "08:00", guestCount: 19, mode: "confirmed" })
    );
    // 5 seats left, 6 requests for 2 seats each → exactly 2 fit (4 seats), 1 seat stays unsold.
    const results = await Promise.all(
      Array.from({ length: 6 }, () =>
        reserveSeats(input({ product: bestOfLa, date: DATE_A, time: "08:00", guestCount: 2 }))
      )
    );
    expect(results.filter((r) => r.ok)).toHaveLength(2);
  }, 60_000);

  it("a private tour and the Universal run racing for the one vehicle: only one kind wins", async () => {
    const results = await Promise.all([
      ...["08:00", "09:00", "10:00", "08:00", "09:00"].map((time) =>
        reserveSeats(input({ product: privateTour, date: DATE_B, time, guestCount: 4 }))
      ),
      ...Array.from({ length: 5 }, () =>
        reserveSeats(input({ product: universal, date: DATE_B, time: "08:15", guestCount: 2 }))
      ),
    ]);
    const privateWins = results.slice(0, 5).filter((r) => r.ok).length;
    const universalWins = results.slice(5).filter((r) => r.ok).length;

    // Either one private tour has the vehicle (and nothing else got in), or
    // the Universal run does (all five 2-seat bookings fit in 14 seats).
    expect(
      (privateWins === 1 && universalWins === 0) || (privateWins === 0 && universalWins === 5)
    ).toBe(true);
  }, 60_000);

  it("an expired hold does not block a new booking", async () => {
    const held = await reserveSeats(
      input({ product: privateTour, date: DATE_C, time: "08:00", guestCount: 4 })
    );
    expect(held.ok).toBe(true);
    const blocked = await reserveSeats(
      input({ product: universal, date: DATE_C, time: "08:15", guestCount: 2 })
    );
    expect(blocked.ok).toBe(false);

    // 31 minutes later the 30-minute hold has lapsed.
    const later = new Date(Date.now() + 31 * 60_000);
    const afterExpiry = await reserveSeats(
      input({ product: universal, date: DATE_C, time: "08:15", guestCount: 2, now: later })
    );
    expect(afterExpiry.ok).toBe(true);
  }, 60_000);

  it("the operator override books past capacity on purpose", async () => {
    await reserveSeats(
      input({ product: bestOfLa, date: DATE_A, time: "08:00", guestCount: 24, mode: "confirmed" })
    );
    const refused = await reserveSeats(
      input({ product: bestOfLa, date: DATE_A, time: "08:00", mode: "confirmed" })
    );
    expect(refused.ok).toBe(false);
    const forced = await reserveSeats(
      input({
        product: bestOfLa,
        date: DATE_A,
        time: "08:00",
        mode: "confirmed",
        overrideCapacity: true,
      })
    );
    expect(forced.ok).toBe(true);
  }, 60_000);

  it("moving a booking re-checks the new date and frees the old one", async () => {
    const first = await reserveSeats(
      input({ product: privateTour, date: DATE_B, time: "08:00", guestCount: 4, mode: "confirmed" })
    );
    const second = await reserveSeats(
      input({ product: privateTour, date: DATE_C, time: "08:00", guestCount: 4, mode: "confirmed" })
    );
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;

    // DATE_C is taken by `second`, so `first` cannot move there…
    const refused = await moveBooking({
      bookingId: first.booking.id,
      product: privateTour,
      date: DATE_C,
      time: "10:00",
    });
    expect(refused.ok).toBe(false);

    // …but it can move to a later start time on its own day.
    const moved = await moveBooking({
      bookingId: first.booking.id,
      product: privateTour,
      date: DATE_B,
      time: "10:00",
    });
    expect(moved.ok).toBe(true);
    if (moved.ok) {
      expect(moved.booking.departureTime).toBe("10:00");
      expect(moved.booking.pickupAt.toISOString()).toBe("2031-06-16T17:00:00.000Z");
    }

    // The 8 AM slot it left is bookable again only once the day is free:
    // the vehicle is still committed to the moved tour at 10 AM.
    const sameDay = await reserveSeats(
      input({ product: privateTour, date: DATE_B, time: "08:00", guestCount: 2, mode: "confirmed" })
    );
    expect(sameDay.ok).toBe(false);
  }, 60_000);
});
