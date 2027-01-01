import { describe, expect, it } from "vitest";
import rawConfig from "@/../config/tours.json";
import {
  canBook,
  dateAvailability,
  holdsSeats,
  isPastCutoff,
  lastBookableDate,
  resourceUnitsInUse,
  seatsTaken,
  slotAvailability,
  type AvailabilityContext,
  type OverrideRow,
  type SeatRow,
} from "./availability";
import { TOURS_CONFIG, getTourProduct, parseToursConfig } from "./config";

const LA = "America/Los_Angeles";
/** Noon Pacific on Sunday 10 January 2027. */
const NOW = new Date("2027-01-10T20:00:00Z");
const DATE = "2027-01-20";

const bestOfLa = getTourProduct("best-of-la")!;
const privateTour = getTourProduct("private-tour")!;
const universal = getTourProduct("universal-transport")!;

let seq = 0;
function row(
  productCode: string,
  time: string,
  guestCount: number,
  extra: Partial<SeatRow> = {}
): SeatRow {
  return {
    id: `b${++seq}`,
    productCode,
    departureDate: DATE,
    departureTime: time,
    guestCount,
    status: "confirmed",
    holdExpiresAt: null,
    ...extra,
  };
}

function ctx(
  rows: SeatRow[] = [],
  overrides: OverrideRow[] = [],
  extra: Partial<AvailabilityContext> = {}
): AvailabilityContext {
  return { now: NOW, timezone: LA, rows, overrides, ...extra };
}

const minutes = (n: number) => new Date(NOW.getTime() + n * 60_000);

describe("which bookings hold seats", () => {
  it("confirmed always, pending only until the hold expires", () => {
    expect(holdsSeats({ status: "confirmed", holdExpiresAt: null }, NOW)).toBe(true);
    expect(holdsSeats({ status: "pending", holdExpiresAt: minutes(10) }, NOW)).toBe(true);
    expect(holdsSeats({ status: "pending", holdExpiresAt: minutes(-1) }, NOW)).toBe(false);
    expect(holdsSeats({ status: "pending", holdExpiresAt: NOW }, NOW)).toBe(false);
    expect(holdsSeats({ status: "pending", holdExpiresAt: null }, NOW)).toBe(false);
  });

  it("cancelled, failed and refund-failed bookings never do", () => {
    for (const status of ["cancelled", "payment_failed", "refund_failed"]) {
      expect(holdsSeats({ status, holdExpiresAt: minutes(10) }, NOW)).toBe(false);
    }
  });
});

describe("capacity math (Best of LA, 24 seats)", () => {
  it("is empty with no bookings", () => {
    const slot = slotAvailability(bestOfLa, DATE, "08:00", ctx());
    expect(slot).toMatchObject({ capacity: 24, seatsTaken: 0, seatsLeft: 24, available: true });
  });

  it("adds confirmed bookings and live holds, ignores everything else", () => {
    const rows = [
      row("best-of-la", "08:00", 6),
      row("best-of-la", "08:00", 4, { status: "pending", holdExpiresAt: minutes(20) }),
      row("best-of-la", "08:00", 5, { status: "pending", holdExpiresAt: minutes(-5) }),
      row("best-of-la", "08:00", 3, { status: "cancelled" }),
      row("best-of-la", "08:00", 2, { status: "payment_failed" }),
      row("best-of-la", "08:00", 9, { departureDate: "2027-01-21" }),
      row("universal-transport", "08:15", 7),
    ];
    expect(seatsTaken(rows, "best-of-la", DATE, "08:00", NOW)).toBe(10);
    expect(slotAvailability(bestOfLa, DATE, "08:00", ctx(rows)).seatsLeft).toBe(14);
  });

  it("an expired hold gives its seats back without anyone touching the row", () => {
    const hold = row("best-of-la", "08:00", 24, {
      status: "pending",
      holdExpiresAt: minutes(30),
    });
    expect(slotAvailability(bestOfLa, DATE, "08:00", ctx([hold])).available).toBe(false);
    const later = ctx([hold], [], { now: minutes(31) });
    expect(slotAvailability(bestOfLa, DATE, "08:00", later)).toMatchObject({
      seatsLeft: 24,
      available: true,
    });
  });

  it("sells out at exactly 24 and refuses a booking larger than what's left", () => {
    const rows = [row("best-of-la", "08:00", 21)];
    expect(canBook(bestOfLa, DATE, "08:00", 3, ctx(rows)).ok).toBe(true);
    const tooMany = canBook(bestOfLa, DATE, "08:00", 4, ctx(rows));
    expect(tooMany.ok).toBe(false);
    if (!tooMany.ok) expect(tooMany.message).toContain("Only 3 seats are left");

    const full = slotAvailability(bestOfLa, DATE, "08:00", ctx([row("best-of-la", "08:00", 24)]));
    expect(full).toMatchObject({ seatsLeft: 0, available: false, reason: "sold-out" });
  });

  it("is not affected by the shared vehicle", () => {
    const rows = [row("private-tour", "08:00", 4), row("universal-transport", "08:15", 14)];
    expect(slotAvailability(bestOfLa, DATE, "08:00", ctx(rows)).seatsLeft).toBe(24);
  });
});

describe("operator overrides", () => {
  const override = (o: Partial<OverrideRow>): OverrideRow => ({
    productCode: "best-of-la",
    date: DATE,
    time: null,
    closed: false,
    capacity: null,
    ...o,
  });

  it("a whole-day closure closes every start time", () => {
    const day = dateAvailability(
      "private-tour",
      DATE,
      ctx([], [override({ productCode: "private-tour", closed: true })])
    );
    expect(day.available).toBe(false);
    expect(day.slots.every((s) => s.reason === "closed")).toBe(true);
  });

  it("closing one start time leaves the others open", () => {
    const day = dateAvailability(
      "private-tour",
      DATE,
      ctx([], [override({ productCode: "private-tour", time: "09:00", closed: true })])
    );
    expect(day.slots.map((s) => s.available)).toEqual([true, false, true]);
  });

  it("a capacity override replaces the configured capacity", () => {
    const rows = [row("best-of-la", "08:00", 10)];
    const smaller = slotAvailability(
      bestOfLa,
      DATE,
      "08:00",
      ctx(rows, [override({ capacity: 12 })])
    );
    expect(smaller).toMatchObject({ capacity: 12, seatsLeft: 2 });
    const bigger = slotAvailability(bestOfLa, DATE, "08:00", ctx(rows, [override({ capacity: 30 })]));
    expect(bigger.seatsLeft).toBe(20);
  });

  it("a start-time capacity beats the whole-day one", () => {
    const slot = slotAvailability(
      bestOfLa,
      DATE,
      "08:00",
      ctx([], [override({ capacity: 10 }), override({ time: "08:00", capacity: 16 })])
    );
    expect(slot.capacity).toBe(16);
  });

  it("lowering capacity below what is sold shows sold out, never negative", () => {
    const slot = slotAvailability(
      bestOfLa,
      DATE,
      "08:00",
      ctx([row("best-of-la", "08:00", 10)], [override({ capacity: 6 })])
    );
    expect(slot).toMatchObject({ seatsLeft: 0, available: false, reason: "sold-out" });
  });

  it("overrides for another date or product are ignored", () => {
    const slot = slotAvailability(
      bestOfLa,
      DATE,
      "08:00",
      ctx(
        [],
        [
          override({ date: "2027-01-21", closed: true }),
          override({ productCode: "private-tour", closed: true }),
        ]
      )
    );
    expect(slot.available).toBe(true);
  });

  it("config blackout dates close the product", () => {
    const config = parseToursConfig({ ...rawConfig, blackoutDates: [DATE] });
    const slot = slotAvailability(
      getTourProduct("best-of-la", config)!,
      DATE,
      "08:00",
      ctx([], [], { config })
    );
    expect(slot.reason).toBe("closed");
  });
});

describe("booking cutoff: midnight Pacific the day before", () => {
  it("today and earlier are closed, tomorrow is open", () => {
    // NOW is noon Pacific on Jan 10.
    expect(isPastCutoff("2027-01-09", NOW, LA)).toBe(true);
    expect(isPastCutoff("2027-01-10", NOW, LA)).toBe(true);
    expect(isPastCutoff("2027-01-11", NOW, LA)).toBe(false);
  });

  it("flips exactly at Pacific midnight (winter, UTC-8)", () => {
    const justBefore = new Date("2027-01-11T07:59:59Z"); // 11:59:59 PM Jan 10
    const midnight = new Date("2027-01-11T08:00:00Z"); // 12:00:00 AM Jan 11
    expect(isPastCutoff("2027-01-11", justBefore, LA)).toBe(false);
    expect(isPastCutoff("2027-01-11", midnight, LA)).toBe(true);
    expect(isPastCutoff("2027-01-12", midnight, LA)).toBe(false);
  });

  it("flips exactly at Pacific midnight (summer, UTC-7)", () => {
    const justBefore = new Date("2027-07-11T06:59:59Z");
    const midnight = new Date("2027-07-11T07:00:00Z");
    expect(isPastCutoff("2027-07-11", justBefore, LA)).toBe(false);
    expect(isPastCutoff("2027-07-11", midnight, LA)).toBe(true);
  });

  it("is right on the nights the clocks change", () => {
    // Spring forward, Sunday 14 March 2027 (the day is 23 hours long).
    expect(isPastCutoff("2027-03-14", new Date("2027-03-14T07:59:59Z"), LA)).toBe(false);
    expect(isPastCutoff("2027-03-14", new Date("2027-03-14T08:00:00Z"), LA)).toBe(true);
    // The following midnight is at 07:00 UTC because the offset is now UTC-7.
    expect(isPastCutoff("2027-03-15", new Date("2027-03-15T06:59:59Z"), LA)).toBe(false);
    expect(isPastCutoff("2027-03-15", new Date("2027-03-15T07:00:00Z"), LA)).toBe(true);
    // Fall back, Sunday 7 November 2027 (the day is 25 hours long).
    expect(isPastCutoff("2027-11-07", new Date("2027-11-07T06:59:59Z"), LA)).toBe(false);
    expect(isPastCutoff("2027-11-07", new Date("2027-11-07T07:00:00Z"), LA)).toBe(true);
    expect(isPastCutoff("2027-11-08", new Date("2027-11-08T07:59:59Z"), LA)).toBe(false);
    expect(isPastCutoff("2027-11-08", new Date("2027-11-08T08:00:00Z"), LA)).toBe(true);
  });

  it("availability reports the cutoff and the end of the booking window", () => {
    expect(slotAvailability(bestOfLa, "2027-01-10", "08:00", ctx()).reason).toBe("cutoff");
    expect(slotAvailability(bestOfLa, "2027-01-11", "08:00", ctx()).available).toBe(true);
    expect(lastBookableDate(NOW, LA, TOURS_CONFIG)).toBe("2027-04-10");
    expect(slotAvailability(bestOfLa, "2027-04-10", "08:00", ctx()).available).toBe(true);
    expect(slotAvailability(bestOfLa, "2027-04-11", "08:00", ctx()).reason).toBe("beyond-window");
  });

  it("the operator can book today and beyond the window, but not past capacity", () => {
    const admin = { ignoreBookingWindow: true };
    expect(slotAvailability(bestOfLa, "2027-01-10", "08:00", ctx([], [], admin)).available).toBe(
      true
    );
    expect(slotAvailability(bestOfLa, "2027-09-01", "08:00", ctx([], [], admin)).available).toBe(
      true
    );
    const full = [row("best-of-la", "08:00", 24)];
    expect(canBook(bestOfLa, DATE, "08:00", 1, ctx(full, [], admin)).ok).toBe(false);
  });
});

describe("shared vehicle: one sprinter does a Private Tour OR the Universal run", () => {
  it("with nothing booked, both products are open", () => {
    expect(dateAvailability("private-tour", DATE, ctx()).slots.map((s) => s.available)).toEqual([
      true,
      true,
      true,
    ]);
    expect(dateAvailability("universal-transport", DATE, ctx())).toMatchObject({
      available: true,
      seatsLeft: 14,
    });
  });

  it("a confirmed Private Tour blocks Universal and the other private start times", () => {
    const rows = [row("private-tour", "09:00", 6)];
    const universalDay = dateAvailability("universal-transport", DATE, ctx(rows));
    expect(universalDay).toMatchObject({ available: false, reason: "vehicle-in-use" });

    const privateDay = dateAvailability("private-tour", DATE, ctx(rows));
    expect(privateDay.available).toBe(false);
    expect(privateDay.slots.map((s) => s.reason)).toEqual([
      "vehicle-in-use",
      "sold-out",
      "vehicle-in-use",
    ]);
  });

  it("a held (unpaid) Private Tour blocks too, until the hold expires", () => {
    const rows = [
      row("private-tour", "08:00", 2, { status: "pending", holdExpiresAt: minutes(30) }),
    ];
    expect(dateAvailability("universal-transport", DATE, ctx(rows)).available).toBe(false);
    expect(
      dateAvailability("universal-transport", DATE, ctx(rows, [], { now: minutes(31) })).available
    ).toBe(true);
  });

  it("a Universal booking with at least one guest blocks the Private Tour", () => {
    const rows = [row("universal-transport", "08:15", 1)];
    const privateDay = dateAvailability("private-tour", DATE, ctx(rows));
    expect(privateDay.available).toBe(false);
    expect(privateDay.slots.every((s) => s.reason === "vehicle-in-use")).toBe(true);
  });

  it("Universal stays shared: more bookings fit until 14 seats are gone", () => {
    const rows = [row("universal-transport", "08:15", 6), row("universal-transport", "08:15", 4)];
    expect(slotAvailability(universal, DATE, "08:15", ctx(rows))).toMatchObject({
      seatsTaken: 10,
      seatsLeft: 4,
      available: true,
    });
    expect(canBook(universal, DATE, "08:15", 4, ctx(rows)).ok).toBe(true);
    expect(canBook(universal, DATE, "08:15", 5, ctx(rows)).ok).toBe(false);
  });

  it("a cancelled Private Tour frees the vehicle", () => {
    const rows = [row("private-tour", "08:00", 6, { status: "cancelled" })];
    expect(dateAvailability("universal-transport", DATE, ctx(rows)).available).toBe(true);
    expect(dateAvailability("private-tour", DATE, ctx(rows)).available).toBe(true);
  });

  it("bookings on another date do not matter", () => {
    const rows = [row("private-tour", "08:00", 6, { departureDate: "2027-01-21" })];
    expect(dateAvailability("universal-transport", DATE, ctx(rows)).available).toBe(true);
  });

  it("a private booking takes the whole vehicle, so its own slot is sold out", () => {
    const rows = [row("private-tour", "08:00", 2)];
    expect(canBook(privateTour, DATE, "08:00", 2, ctx(rows)).ok).toBe(false);
  });

  it("moving a private tour to another start time ignores the booking itself", () => {
    const booking = row("private-tour", "08:00", 6);
    const moving = ctx([booking], [], { excludeBookingId: booking.id });
    expect(canBook(privateTour, DATE, "10:00", 6, moving).ok).toBe(true);
    expect(canBook(privateTour, DATE, "10:00", 6, ctx([booking])).ok).toBe(false);
  });

  it("counts vehicle units: one per private booking, one per Universal run", () => {
    const window = { start: "08:00", end: "19:00" };
    const count = (rows: SeatRow[]) =>
      resourceUnitsInUse({
        config: TOURS_CONFIG,
        resourceId: "sprinter",
        date: DATE,
        window,
        rows,
        now: NOW,
      });
    expect(count([])).toBe(0);
    expect(count([row("universal-transport", "08:15", 3), row("universal-transport", "08:15", 5)])).toBe(1);
    expect(count([row("private-tour", "08:00", 3)])).toBe(1);
    expect(count([row("best-of-la", "08:00", 20)])).toBe(0);
  });
});

describe("the rule is config-driven: a second vehicle is `units: 2`", () => {
  const config = parseToursConfig({
    ...rawConfig,
    resources: [{ id: "sprinter", units: 2, seats: 14 }],
  });
  const two = (rows: SeatRow[]) => ctx(rows, [], { config });

  it("a Private Tour and the Universal run can share a day", () => {
    const rows = [row("private-tour", "08:00", 6)];
    expect(dateAvailability("universal-transport", DATE, two(rows)).available).toBe(true);
    expect(dateAvailability("private-tour", DATE, two(rows)).available).toBe(true);
  });

  it("two commitments use both vehicles; a third is refused", () => {
    const rows = [row("private-tour", "08:00", 6), row("universal-transport", "08:15", 3)];
    expect(dateAvailability("private-tour", DATE, two(rows)).available).toBe(false);
    // Universal is already running, so it still sells its remaining seats.
    expect(dateAvailability("universal-transport", DATE, two(rows))).toMatchObject({
      available: true,
      seatsLeft: 11,
    });
  });

  it("two private tours fit, a third does not, and Universal is then blocked", () => {
    const rows = [row("private-tour", "08:00", 6), row("private-tour", "10:00", 4)];
    expect(dateAvailability("private-tour", DATE, two(rows)).available).toBe(false);
    expect(dateAvailability("universal-transport", DATE, two(rows)).available).toBe(false);
  });
});

describe("config validation", () => {
  it("the shipped config is valid and has the three Peek products", () => {
    expect(TOURS_CONFIG.products.map((p) => p.code)).toEqual([
      "best-of-la",
      "private-tour",
      "universal-transport",
    ]);
    expect(bestOfLa.capacity).toBe(24);
    expect(universal.capacity).toBe(14);
    expect(privateTour.times.map((t) => t.start)).toEqual(["08:00", "09:00", "10:00"]);
    expect(privateTour.resource).toBe("sprinter");
    expect(universal.resource).toBe("sprinter");
    expect(bestOfLa.resource).toBeNull();
  });

  it("rejects a product that names a vehicle that does not exist", () => {
    const broken = structuredClone(rawConfig) as typeof rawConfig;
    (broken.products[1] as { resource: string | null }).resource = "limo";
    expect(() => parseToursConfig(broken)).toThrow();
  });
});
