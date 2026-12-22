import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq, gte, lte } from "drizzle-orm";
import { db } from "@/lib/booking/db";
import { bookings, departureOverrides } from "@/lib/booking/schema";
import { GET as availabilityGET } from "./availability/route";
import { POST as bookingsPOST } from "./bookings/route";
import { POST as checkInPOST } from "./bookings/[id]/check-in/route";
import { POST as movePOST } from "./bookings/[id]/move/route";
import { POST as cancelPOST } from "./bookings/[id]/cancel-no-refund/route";
import { POST as overridesPOST } from "./overrides/route";

/**
 * Operator tour routes, end to end against a real Postgres: auth, validation,
 * and the rules in src/lib/tours/admin.ts.
 *
 * Like the seat-reservation test, this writes rows, so it only runs against
 * the local dev database (DATABASE_URL on localhost). Run with:
 *
 *   DATABASE_URL=postgres://tnt@localhost:54329/tnt_dev \
 *   NEON_LOCAL_WS_PROXY=localhost:54330/v1 \
 *   npx vitest run src/app/api/admin/tours/routes.db.test.ts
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

const TEST_EMAIL = "admin-routes-test@example.com";
const ADMIN_PASS = "test-admin-pass";
// Dates nothing else in the dev database uses.
const DATE_A = "2032-03-10";
const DATE_B = "2032-03-11";
const DATE_C = "2032-03-12";

function post(path: string, body: unknown, authed = true): Request {
  return new Request(`http://localhost${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(authed ? { "x-admin-token": ADMIN_PASS } : {}),
    },
    body: JSON.stringify(body),
  });
}

const params = (id: string) => ({ params: Promise.resolve({ id }) });

function manual(overrides: Record<string, unknown> = {}) {
  return {
    productCode: "best-of-la",
    date: DATE_A,
    time: "08:00",
    tickets: { adult: 2, child: 1, infant: 0 },
    pickup: { address: "Anaheim Marriott" },
    customer: { firstName: "Pat", lastName: "Tester", email: TEST_EMAIL, phone: "714-555-0100" },
    source: "phone",
    ...overrides,
  };
}

async function create(overrides: Record<string, unknown> = {}) {
  const res = await bookingsPOST(post("/api/admin/tours/bookings", manual(overrides)));
  return { res, data: (await res.json()) as Record<string, unknown> };
}

async function slots(product: string, date: string) {
  const res = await availabilityGET(
    new Request(
      `http://localhost/api/admin/tours/availability?product=${product}&from=${date}&to=${date}`,
      { headers: { "x-admin-token": ADMIN_PASS } }
    )
  );
  const data = (await res.json()) as {
    dates: Array<{
      times: Array<{ time: string; seatsLeft: number; capacity: number; reason: string | null }>;
    }>;
  };
  return data.dates[0].times;
}

async function cleanup() {
  await db.delete(bookings).where(eq(bookings.customerEmail, TEST_EMAIL));
  await db
    .delete(departureOverrides)
    .where(and(gte(departureOverrides.date, DATE_A), lte(departureOverrides.date, DATE_C)));
}

describe.skipIf(!isLocalDatabase())("operator tour routes (dev database)", () => {
  const previousPass = process.env.ADMIN_PASS;
  beforeAll(() => {
    process.env.ADMIN_PASS = ADMIN_PASS;
  });
  beforeEach(cleanup);
  afterAll(async () => {
    await cleanup();
    process.env.ADMIN_PASS = previousPass;
  });

  it("every route refuses a caller who is not signed in", async () => {
    const id = "00000000-0000-0000-0000-000000000000";
    const responses = await Promise.all([
      bookingsPOST(post("/x", manual(), false)),
      checkInPOST(post("/x", { checkedIn: true }, false), params(id)),
      movePOST(post("/x", { date: DATE_B, time: "08:00" }, false), params(id)),
      cancelPOST(post("/x", { reason: "No-show" }, false), params(id)),
      overridesPOST(
        post("/x", { productCode: "best-of-la", date: DATE_A, time: null, closed: true, capacity: null }, false)
      ),
      availabilityGET(
        new Request(`http://localhost/x?product=best-of-la&from=${DATE_A}&to=${DATE_A}`)
      ),
    ]);
    expect(responses.map((r) => r.status)).toEqual([401, 401, 401, 401, 401, 401]);
    const rows = await db.select().from(bookings).where(eq(bookings.customerEmail, TEST_EMAIL));
    expect(rows).toHaveLength(0);
  });

  it("a manual booking is confirmed at once, takes its seats and records the source", async () => {
    const { res, data } = await create({
      source: "peek-import",
      amountPaidCents: 25000,
      externalReference: "PEEK-123",
      notes: "Stroller",
    });
    expect(res.status).toBe(200);
    expect(data.ok).toBe(true);
    expect(String(data.confirmationCode)).toMatch(/^B-/);
    expect(data.emailSent).toBe(false);

    const [row] = await db.select().from(bookings).where(eq(bookings.id, String(data.bookingId)));
    expect(row).toMatchObject({
      status: "confirmed",
      source: "peek-import",
      productCode: "best-of-la",
      departureDate: DATE_A,
      departureTime: "08:00",
      guestCount: 3,
      totalCents: 25000,
      stripeSessionId: null,
    });
    expect(row.payload).toMatchObject({
      paidOutsideSystem: true,
      externalReference: "PEEK-123",
      pickupAddress: "Anaheim Marriott",
      notes: "Stroller",
    });

    const [slot] = await slots("best-of-la", DATE_A);
    expect(slot.seatsLeft).toBe(21);
  });

  it("defaults the amount to the list price, and accepts a booking with no email", async () => {
    // The blank-email booking is removed by id (cleanup matches on the test email).
    const { res, data } = await create({
      customer: { firstName: "No", lastName: "Email", email: "", phone: "7145550100" },
    });
    expect(res.status).toBe(200);
    const id = String(data.bookingId);
    try {
      const [row] = await db.select().from(bookings).where(eq(bookings.id, id));
      expect(row.customerEmail).toBe("");
      expect(row.totalCents).toBe(2 * 9600 + 8900);
    } finally {
      await db.delete(bookings).where(eq(bookings.id, id));
    }
  });

  it("rejects bad input with a readable message", async () => {
    const noPhone = await create({
      customer: { firstName: "Pat", lastName: "Tester", email: TEST_EMAIL, phone: "12" },
    });
    expect(noPhone.res.status).toBe(400);
    expect(noPhone.data.error).toBe("Enter a valid phone number");

    const badSource = await create({ source: "site" });
    expect(badSource.res.status).toBe(400);

    const noAdult = await create({ tickets: { child: 2 } });
    expect(noAdult.res.status).toBe(400);
    expect(String(noAdult.data.error)).toContain("at least one adult");
  });

  it("respects capacity unless the owner overrides it", async () => {
    const full = await create({ tickets: { adult: 24 } });
    expect(full.res.status).toBe(200);

    const refused = await create({ tickets: { adult: 1 } });
    expect(refused.res.status).toBe(409);
    expect(String(refused.data.error)).toContain("Override capacity");

    const forced = await create({ tickets: { adult: 1 }, overrideCapacity: true });
    expect(forced.res.status).toBe(200);
  });

  it("a group above the online limit can be entered by hand with an agreed amount", async () => {
    const { res, data } = await create({
      productCode: "universal-transport",
      time: "08:15",
      tickets: undefined,
      guests: 13,
      amountPaidCents: 80000,
    });
    expect(res.status).toBe(200);
    const [row] = await db.select().from(bookings).where(eq(bookings.id, String(data.bookingId)));
    expect(row).toMatchObject({ guestCount: 13, totalCents: 80000, groupTier: null });
  });

  it("checks a guest in and out", async () => {
    const { data } = await create();
    const id = String(data.bookingId);

    const on = await checkInPOST(post("/x", { checkedIn: true }), params(id));
    expect(on.status).toBe(200);
    expect(((await on.json()) as { checkedInAt: string | null }).checkedInAt).not.toBeNull();

    const off = await checkInPOST(post("/x", { checkedIn: false }), params(id));
    expect(((await off.json()) as { checkedInAt: string | null }).checkedInAt).toBeNull();

    const bad = await checkInPOST(post("/x", { checkedIn: "yes" }), params(id));
    expect(bad.status).toBe(400);
    const missing = await checkInPOST(
      post("/x", { checkedIn: true }),
      params("00000000-0000-0000-0000-000000000000")
    );
    expect(missing.status).toBe(404);
  });

  it("moves a booking, re-checking the new date", async () => {
    const { data } = await create();
    const id = String(data.bookingId);

    // Fill the target date so the move is refused…
    await create({ date: DATE_B, tickets: { adult: 23 } });
    const refused = await movePOST(
      post("/x", { date: DATE_B, time: "08:00", notifyCustomer: false }),
      params(id)
    );
    expect(refused.status).toBe(409);
    expect(String(((await refused.json()) as { error: string }).error)).toContain("Only 1 seat");

    // …and a free date so it succeeds.
    const moved = await movePOST(
      post("/x", { date: DATE_C, time: "08:00", notifyCustomer: false }),
      params(id)
    );
    expect(moved.status).toBe(200);
    expect(await moved.json()).toMatchObject({ ok: true, departureDate: DATE_C, emailSent: false });

    expect((await slots("best-of-la", DATE_A))[0].seatsLeft).toBe(24);
    expect((await slots("best-of-la", DATE_C))[0].seatsLeft).toBe(21);

    // The override forces it onto the full date.
    const forced = await movePOST(
      post("/x", { date: DATE_B, time: "08:00", overrideCapacity: true, notifyCustomer: false }),
      params(id)
    );
    expect(forced.status).toBe(200);

    const badTime = await movePOST(post("/x", { date: DATE_C, time: "13:00" }), params(id));
    expect(badTime.status).toBe(409);
  });

  it("cancels without a refund only with a reason, and frees the seats", async () => {
    const { data } = await create();
    const id = String(data.bookingId);

    const noReason = await cancelPOST(post("/x", { reason: " " }), params(id));
    expect(noReason.status).toBe(400);

    const done = await cancelPOST(post("/x", { reason: "No-show at pickup" }), params(id));
    expect(done.status).toBe(200);

    const [row] = await db.select().from(bookings).where(eq(bookings.id, id));
    expect(row.status).toBe("cancelled");
    expect(row.cancellationReason).toContain("No-show at pickup");
    expect(row.stripeRefundId).toBeNull();
    expect((await slots("best-of-la", DATE_A))[0].seatsLeft).toBe(24);

    // Doing it again is harmless.
    const again = await cancelPOST(post("/x", { reason: "No-show at pickup" }), params(id));
    expect(again.status).toBe(200);
  });

  it("closes and reopens a date, and changes capacity", async () => {
    const override = (body: Record<string, unknown>) =>
      overridesPOST(
        post("/x", { productCode: "best-of-la", date: DATE_A, time: null, capacity: null, ...body })
      );
    const rowCount = async () =>
      (
        await db
          .select()
          .from(departureOverrides)
          .where(eq(departureOverrides.date, DATE_A))
      ).length;

    expect((await override({ closed: true })).status).toBe(200);
    expect((await slots("best-of-la", DATE_A))[0].reason).toBe("closed");
    // Saving the same whole-day row twice must update it, not add a second.
    expect((await override({ closed: true, note: "Vehicle service" })).status).toBe(200);
    expect(await rowCount()).toBe(1);

    // A closed date refuses a manual booking unless overridden.
    expect((await create()).res.status).toBe(409);

    // Reopening with nothing else overridden removes the row.
    expect((await override({ closed: false })).status).toBe(200);
    expect(await rowCount()).toBe(0);
    expect((await slots("best-of-la", DATE_A))[0]).toMatchObject({ reason: null, capacity: 24 });

    // Capacity for one start time.
    expect((await override({ time: "08:00", closed: false, capacity: 10 })).status).toBe(200);
    expect((await slots("best-of-la", DATE_A))[0]).toMatchObject({ capacity: 10, seatsLeft: 10 });
    expect((await override({ time: "08:00", closed: false, capacity: 12 })).status).toBe(200);
    expect(await rowCount()).toBe(1);
    expect((await slots("best-of-la", DATE_A))[0].capacity).toBe(12);

    // Validation.
    expect((await override({ time: "13:00", closed: true })).status).toBe(400);
    expect((await override({ closed: true, capacity: -1 })).status).toBe(400);
    expect((await override({ productCode: "nope", closed: true })).status).toBe(400);
  });

  it("the operator availability view ignores the booking window but not the vehicle rule", async () => {
    await create({ productCode: "private-tour", time: "09:00", tickets: undefined, guests: 4 });
    const privateSlots = await slots("private-tour", DATE_A);
    expect(privateSlots.map((s) => s.reason)).toEqual(["vehicle-in-use", "sold-out", "vehicle-in-use"]);
    expect((await slots("universal-transport", DATE_A))[0].reason).toBe("vehicle-in-use");

    const tooLong = await availabilityGET(
      new Request("http://localhost/x?product=best-of-la&from=2032-01-01&to=2032-06-01", {
        headers: { "x-admin-token": ADMIN_PASS },
      })
    );
    expect(tooLong.status).toBe(400);
  });
});
