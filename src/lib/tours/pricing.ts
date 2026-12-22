import type { TourProduct, TourTier } from "./config";

/**
 * Tour pricing — pure, shared by the booking page's live summary (client) and
 * the booking API (server). The server never trusts a total from the browser:
 * it calls `priceSelection` again on the raw ticket / guest counts.
 *
 * All amounts are integer US cents.
 */

/** What the customer picked. Per-ticket products use `tickets`, group products `guests`. */
export interface TourSelection {
  tickets?: Record<string, number>;
  guests?: number;
}

export interface PriceLine {
  /** Ticket id or tier id. */
  id: string;
  label: string;
  quantity: number;
  unitCents: number;
  totalCents: number;
}

export type PriceResult =
  | {
      ok: true;
      subtotalCents: number;
      /** Seats the booking takes (free infants included). */
      guestCount: number;
      lines: PriceLine[];
      /** Normalised ticket counts (per-ticket products only). */
      ticketCounts: Record<string, number> | null;
      /** Price tier id (per-group products only). */
      tierId: string | null;
    }
  | {
      ok: false;
      /**
       * "custom-quote": the group is too large to book online.
       * "empty": nothing selected yet. "invalid": bad input.
       */
      reason: "custom-quote" | "empty" | "invalid";
      message: string;
    };

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

export function findTier(product: TourProduct, guests: number): TourTier | null {
  if (product.pricing.mode !== "per-group") return null;
  return (
    product.pricing.tiers.find((t) => guests >= t.minGuests && guests <= t.maxGuests) ?? null
  );
}

/** Largest group that can be booked online for a per-group product. */
export function maxOnlineGroupSize(product: TourProduct): number {
  if (product.pricing.mode !== "per-group") return product.maxGuestsPerBooking;
  const topTier = Math.max(...product.pricing.tiers.map((t) => t.maxGuests));
  return Math.min(topTier, product.maxGuestsPerBooking);
}

export function priceSelection(product: TourProduct, selection: TourSelection): PriceResult {
  if (product.pricing.mode === "per-ticket") {
    const raw = selection.tickets ?? {};
    const known = new Set(product.pricing.tickets.map((t) => t.id));
    for (const [id, count] of Object.entries(raw)) {
      if (!known.has(id)) {
        return { ok: false, reason: "invalid", message: `Unknown ticket type "${id}".` };
      }
      if (!isCount(count)) {
        return { ok: false, reason: "invalid", message: "Ticket counts must be whole numbers." };
      }
    }

    const ticketCounts: Record<string, number> = {};
    const lines: PriceLine[] = [];
    let subtotalCents = 0;
    let guestCount = 0;
    for (const ticket of product.pricing.tickets) {
      const quantity = raw[ticket.id] ?? 0;
      ticketCounts[ticket.id] = quantity;
      if (quantity === 0) continue;
      const totalCents = quantity * ticket.priceCents;
      lines.push({
        id: ticket.id,
        label: ticket.label,
        quantity,
        unitCents: ticket.priceCents,
        totalCents,
      });
      subtotalCents += totalCents;
      guestCount += quantity;
    }

    if (guestCount === 0) {
      return { ok: false, reason: "empty", message: "Choose at least one ticket." };
    }
    const required = product.pricing.requiredTicket;
    if (required && (ticketCounts[required] ?? 0) < 1) {
      const label =
        product.pricing.tickets.find((t) => t.id === required)?.label.toLowerCase() ?? required;
      return {
        ok: false,
        reason: "invalid",
        message: `Each booking needs at least one ${label}.`,
      };
    }
    if (guestCount > product.maxGuestsPerBooking) {
      return {
        ok: false,
        reason: "custom-quote",
        message: `Groups over ${product.maxGuestsPerBooking} need a custom quote.`,
      };
    }
    return { ok: true, subtotalCents, guestCount, lines, ticketCounts, tierId: null };
  }

  const guests = selection.guests;
  if (!isCount(guests) || guests === 0) {
    return { ok: false, reason: "empty", message: "Tell us how many guests are coming." };
  }
  const maxOnline = maxOnlineGroupSize(product);
  if (guests > maxOnline) {
    return {
      ok: false,
      reason: "custom-quote",
      message: `Groups over ${maxOnline} need a custom quote.`,
    };
  }
  const tier = findTier(product, guests);
  if (!tier) {
    return { ok: false, reason: "invalid", message: "No price is set for that group size." };
  }
  return {
    ok: true,
    subtotalCents: tier.priceCents,
    guestCount: guests,
    lines: [
      {
        id: tier.id,
        label: `${product.name} · ${tierLabel(tier)}`,
        quantity: 1,
        unitCents: tier.priceCents,
        totalCents: tier.priceCents,
      },
    ],
    ticketCounts: null,
    tierId: tier.id,
  };
}

export function tierLabel(tier: TourTier): string {
  return tier.minGuests === tier.maxGuests
    ? `${tier.minGuests} guests`
    : `${tier.minGuests}–${tier.maxGuests} guests`;
}

/* ── Promo ─────────────────────────────────────────────────────────────── */

/** The fields of a promo code the rules need (a `promo_codes` row satisfies it). */
export interface PromoRule {
  code: string;
  percentOff: number;
  productCodes: readonly string[];
  active: boolean;
  startsAt: Date | null;
  endsAt: Date | null;
  maxRedemptions: number | null;
  timesRedeemed: number;
}

export type PromoCheck =
  | { ok: true; code: string; percentOff: number }
  | { ok: false; message: string };

export function normalizePromoCode(input: string): string {
  return input.trim().toUpperCase();
}

/**
 * Decide whether a promo may be used. `promo` is null when the code does not
 * exist. Messages are written for customers.
 */
export function checkPromo(
  promo: PromoRule | null,
  args: { productCode: string; now: Date }
): PromoCheck {
  const invalid = { ok: false as const, message: "That promo code isn't valid." };
  if (!promo) return invalid;
  if (!promo.active) return invalid;
  if (promo.startsAt && args.now < promo.startsAt) return invalid;
  if (promo.endsAt && args.now >= promo.endsAt) {
    return { ok: false, message: "That promo code has expired." };
  }
  if (promo.maxRedemptions !== null && promo.timesRedeemed >= promo.maxRedemptions) {
    return { ok: false, message: "That promo code has been fully used." };
  }
  if (!promo.productCodes.includes(args.productCode)) {
    return { ok: false, message: "That promo code doesn't apply to this tour." };
  }
  if (!Number.isInteger(promo.percentOff) || promo.percentOff < 1 || promo.percentOff > 100) {
    return invalid;
  }
  return { ok: true, code: promo.code, percentOff: promo.percentOff };
}

/** Discount in cents: round(subtotal × percent / 100), never more than the subtotal. */
export function discountFor(subtotalCents: number, percentOff: number): number {
  const discount = Math.round((subtotalCents * percentOff) / 100);
  return Math.max(0, Math.min(subtotalCents, discount));
}

export interface TourTotals {
  subtotalCents: number;
  discountCents: number;
  totalCents: number;
}

export function totalsFor(subtotalCents: number, percentOff: number | null): TourTotals {
  const discountCents = percentOff ? discountFor(subtotalCents, percentOff) : 0;
  return {
    subtotalCents,
    discountCents,
    totalCents: Math.max(0, subtotalCents - discountCents),
  };
}

export function formatCents(cents: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(cents / 100);
}

/** "2 adults, 1 child" — used on manifests, emails and the manage page. */
export function describeGuests(
  product: TourProduct,
  ticketCounts: Record<string, number> | null | undefined,
  guestCount: number
): string {
  if (product.pricing.mode === "per-ticket" && ticketCounts) {
    const bits = product.pricing.tickets
      .map((t) => ({ t, n: ticketCounts[t.id] ?? 0 }))
      .filter(({ n }) => n > 0)
      .map(({ t, n }) => `${n} ${pluralize(t.label.toLowerCase(), n)}`);
    if (bits.length > 0) return bits.join(", ");
  }
  return `${guestCount} ${guestCount === 1 ? "guest" : "guests"}`;
}

function pluralize(word: string, n: number): string {
  if (n === 1) return word;
  if (word === "child") return "children";
  return `${word}s`;
}
