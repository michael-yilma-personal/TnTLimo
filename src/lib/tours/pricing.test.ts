import { describe, expect, it } from "vitest";
import { getTourProduct } from "./config";
import {
  checkPromo,
  describeGuests,
  discountFor,
  formatCents,
  maxOnlineGroupSize,
  normalizePromoCode,
  priceSelection,
  totalsFor,
  type PromoRule,
} from "./pricing";

const bestOfLa = getTourProduct("best-of-la")!;
const privateTour = getTourProduct("private-tour")!;
const universal = getTourProduct("universal-transport")!;

function groupPrice(product: typeof privateTour, guests: number) {
  const result = priceSelection(product, { guests });
  return result.ok ? result.subtotalCents : result.reason;
}

describe("per-ticket pricing (Best of LA)", () => {
  it("charges $96 per adult and $89 per child", () => {
    const result = priceSelection(bestOfLa, { tickets: { adult: 2, child: 1 } });
    expect(result).toMatchObject({ ok: true, subtotalCents: 2 * 9600 + 8900, guestCount: 3 });
  });

  it("infants are free but take a seat", () => {
    const result = priceSelection(bestOfLa, { tickets: { adult: 1, infant: 2 } });
    expect(result).toMatchObject({ ok: true, subtotalCents: 9600, guestCount: 3 });
    if (result.ok) expect(result.ticketCounts).toEqual({ adult: 1, child: 0, infant: 2 });
  });

  it("returns one line per ticket type bought", () => {
    const result = priceSelection(bestOfLa, { tickets: { adult: 2, child: 3, infant: 0 } });
    expect(result.ok && result.lines.map((l) => [l.id, l.quantity, l.totalCents])).toEqual([
      ["adult", 2, 19200],
      ["child", 3, 26700],
    ]);
  });

  it("needs at least one adult", () => {
    expect(priceSelection(bestOfLa, { tickets: { child: 2 } })).toMatchObject({
      ok: false,
      reason: "invalid",
    });
    expect(priceSelection(bestOfLa, { tickets: { infant: 1 } })).toMatchObject({ ok: false });
  });

  it("rejects nothing selected, unknown tickets and fractional counts", () => {
    expect(priceSelection(bestOfLa, { tickets: {} })).toMatchObject({ ok: false, reason: "empty" });
    expect(priceSelection(bestOfLa, {})).toMatchObject({ ok: false, reason: "empty" });
    expect(priceSelection(bestOfLa, { tickets: { senior: 1 } })).toMatchObject({
      ok: false,
      reason: "invalid",
    });
    expect(priceSelection(bestOfLa, { tickets: { adult: 1.5 } })).toMatchObject({
      ok: false,
      reason: "invalid",
    });
    expect(priceSelection(bestOfLa, { tickets: { adult: -1 } })).toMatchObject({ ok: false });
  });
});

describe("per-group pricing (Private Tour)", () => {
  it.each([
    [1, 59000],
    [4, 59000],
    [5, 69000],
    [8, 69000],
    [9, 79000],
    [10, 79000],
    [11, 89000],
    [12, 89000],
  ])("%i guests → %i cents", (guests, cents) => {
    expect(groupPrice(privateTour, guests)).toBe(cents);
  });

  it("13 or more guests go to a custom quote, never a price", () => {
    expect(groupPrice(privateTour, 13)).toBe("custom-quote");
    expect(groupPrice(privateTour, 40)).toBe("custom-quote");
  });

  it("records the tier", () => {
    const result = priceSelection(privateTour, { guests: 9 });
    expect(result).toMatchObject({ ok: true, tierId: "9-10", guestCount: 9, ticketCounts: null });
  });

  it("rejects zero and fractional group sizes", () => {
    expect(groupPrice(privateTour, 0)).toBe("empty");
    expect(priceSelection(privateTour, { guests: 2.5 })).toMatchObject({ ok: false });
    expect(priceSelection(privateTour, {})).toMatchObject({ ok: false, reason: "empty" });
  });
});

describe("per-group pricing (Universal transport)", () => {
  it.each([
    [1, 26000],
    [4, 26000],
    [5, 36000],
    [6, 36000],
    [7, 46000],
    [8, 46000],
    [9, 56000],
    [10, 56000],
    [11, 66000],
    [12, 66000],
  ])("%i guests → %i cents", (guests, cents) => {
    expect(groupPrice(universal, guests)).toBe(cents);
  });

  it("13 or more guests go to a custom quote", () => {
    expect(groupPrice(universal, 13)).toBe("custom-quote");
  });

  it("online group size tops out at 12", () => {
    expect(maxOnlineGroupSize(universal)).toBe(12);
    expect(maxOnlineGroupSize(privateTour)).toBe(12);
  });
});

describe("promo rules", () => {
  const now = new Date("2027-01-10T12:00:00Z");
  const direct10: PromoRule = {
    code: "DIRECT10",
    percentOff: 10,
    productCodes: ["best-of-la"],
    active: true,
    startsAt: null,
    endsAt: null,
    maxRedemptions: null,
    timesRedeemed: 0,
  };
  const check = (promo: PromoRule | null, productCode = "best-of-la") =>
    checkPromo(promo, { productCode, now });

  it("accepts DIRECT10 on Best of LA", () => {
    expect(check(direct10)).toEqual({ ok: true, code: "DIRECT10", percentOff: 10 });
  });

  it("refuses it on the other products", () => {
    expect(check(direct10, "private-tour")).toMatchObject({ ok: false });
    expect(check(direct10, "universal-transport")).toMatchObject({ ok: false });
  });

  it("refuses unknown and inactive codes", () => {
    expect(check(null)).toMatchObject({ ok: false });
    expect(check({ ...direct10, active: false })).toMatchObject({ ok: false });
  });

  it("honours the start and end dates", () => {
    expect(check({ ...direct10, startsAt: new Date("2027-02-01T00:00:00Z") }).ok).toBe(false);
    expect(check({ ...direct10, startsAt: new Date("2027-01-01T00:00:00Z") }).ok).toBe(true);
    expect(check({ ...direct10, endsAt: new Date("2027-01-10T12:00:00Z") }).ok).toBe(false);
    expect(check({ ...direct10, endsAt: new Date("2027-01-10T12:00:01Z") }).ok).toBe(true);
  });

  it("honours the redemption cap", () => {
    expect(check({ ...direct10, maxRedemptions: 5, timesRedeemed: 4 }).ok).toBe(true);
    expect(check({ ...direct10, maxRedemptions: 5, timesRedeemed: 5 }).ok).toBe(false);
  });

  it("refuses a nonsensical percentage", () => {
    expect(check({ ...direct10, percentOff: 0 }).ok).toBe(false);
    expect(check({ ...direct10, percentOff: 101 }).ok).toBe(false);
  });

  it("normalises what the customer typed", () => {
    expect(normalizePromoCode("  direct10 ")).toBe("DIRECT10");
  });
});

describe("discount and totals", () => {
  it("is round(subtotal × percent / 100)", () => {
    expect(discountFor(9600, 10)).toBe(960);
    expect(discountFor(9600 + 8900, 10)).toBe(1850);
    expect(discountFor(8900, 10)).toBe(890);
    expect(discountFor(999, 10)).toBe(100); // 99.9 rounds up
    expect(discountFor(994, 10)).toBe(99); // 99.4 rounds down
  });

  it("never exceeds the subtotal and never goes negative", () => {
    expect(discountFor(5000, 100)).toBe(5000);
    expect(discountFor(5000, 150)).toBe(5000);
    expect(discountFor(5000, -10)).toBe(0);
    expect(totalsFor(5000, 100).totalCents).toBe(0);
  });

  it("totals add up", () => {
    expect(totalsFor(2 * 9600 + 8900, 10)).toEqual({
      subtotalCents: 28100,
      discountCents: 2810,
      totalCents: 25290,
    });
    expect(totalsFor(59000, null)).toEqual({
      subtotalCents: 59000,
      discountCents: 0,
      totalCents: 59000,
    });
  });
});

describe("display helpers", () => {
  it("formats money", () => {
    expect(formatCents(9600)).toBe("$96");
    expect(formatCents(25290)).toBe("$252.90");
  });

  it("describes guests by ticket type", () => {
    expect(describeGuests(bestOfLa, { adult: 2, child: 1, infant: 0 }, 3)).toBe(
      "2 adults, 1 child"
    );
    expect(describeGuests(bestOfLa, { adult: 1, child: 2, infant: 1 }, 4)).toBe(
      "1 adult, 2 children, 1 infant"
    );
    expect(describeGuests(privateTour, null, 6)).toBe("6 guests");
    expect(describeGuests(universal, null, 1)).toBe("1 guest");
  });
});
