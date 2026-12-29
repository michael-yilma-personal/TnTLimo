import { and, eq } from "drizzle-orm";
import type Stripe from "stripe";
import { db } from "@/lib/booking/db";
import { bookings, type Booking } from "@/lib/booking/schema";
import { getStripe, withTenantStripe } from "@/lib/booking/stripe";
import { signManageToken, verifyManageToken } from "@/lib/booking/manageToken";
import { getTenant } from "@/lib/tenant";
import type { CreateTourBookingInput, TourPayload } from "./booking";
import { TOURS_CONFIG, getSlot, getTourProduct, type TourProduct } from "./config";
import { isInsidePickupArea } from "./pickupArea";
import {
  describeGuests,
  priceSelection,
  totalsFor,
  type PriceLine,
} from "./pricing";
import { validatePromoCode } from "./promo";
import { reserveSeats } from "./reserve";
import { formatDateLong, formatTime12 } from "./time";

/**
 * Customer checkout for a tour: price it on the server, hold the seats, open a
 * Stripe Checkout session. The API route is a thin wrapper around
 * `createTourCheckout` so the same code is exercised by tests.
 */

const LOG = "[tours/checkout]";

type SessionCreateParams = NonNullable<
  Parameters<Stripe["checkout"]["sessions"]["create"]>[0]
>;
type SessionLineItem = NonNullable<SessionCreateParams["line_items"]>[number];
type SessionDiscount = NonNullable<SessionCreateParams["discounts"]>[number];

/** Stripe's smallest chargeable amount in USD. */
const MIN_CHARGE_CENTS = 50;

/**
 * Seats stay held a little longer than the Stripe session lives, so a payment
 * that completes in the session's last seconds still finds its seats.
 */
const HOLD_GRACE_MS = 2 * 60_000;

export type CheckoutResult =
  | {
      ok: true;
      booking: Booking;
      checkoutUrl: string;
      /** Lets the same browser release this hold if it starts over. */
      holdToken: string;
    }
  | {
      ok: false;
      status: 400 | 409;
      error: string;
      /** Which part of the form the error belongs to. */
      field?: "promo" | "guests" | "date" | "pickup";
      /** True when the group must go to the custom-quote path instead. */
      customQuote?: boolean;
    };

export async function createTourCheckout(input: CreateTourBookingInput): Promise<CheckoutResult> {
  const product = getTourProduct(input.productCode);
  if (!product) return { ok: false, status: 400, error: "Unknown tour." };
  if (!getSlot(product, input.time)) {
    return { ok: false, status: 400, error: "That start time isn't offered.", field: "date" };
  }

  /* ── Authoritative price. Nothing from the browser but raw counts. ───── */
  const priced = priceSelection(product, { tickets: input.tickets, guests: input.guests });
  if (!priced.ok) {
    return {
      ok: false,
      status: 400,
      error: priced.message,
      field: "guests",
      customQuote: priced.reason === "custom-quote",
    };
  }

  let promoCode: string | null = null;
  let percentOff: number | null = null;
  if (input.promoCode && input.promoCode.trim() !== "") {
    const promo = await validatePromoCode(input.promoCode, product.code);
    if (!promo.ok) return { ok: false, status: 400, error: promo.message, field: "promo" };
    promoCode = promo.code;
    percentOff = promo.percentOff;
  }

  const totals = totalsFor(priced.subtotalCents, percentOff);
  if (totals.totalCents < MIN_CHARGE_CENTS) {
    return {
      ok: false,
      status: 400,
      error: "This booking can't be paid for online. Please call us to book.",
    };
  }

  /* ── Free the seats of an earlier unpaid attempt from this browser. ──── */
  if (input.releaseHoldToken) {
    await releaseHold(input.releaseHoldToken).catch((err) => {
      console.warn(`${LOG} could not release previous hold:`, err);
    });
  }

  const pickupPoint =
    typeof input.pickup.lat === "number" && typeof input.pickup.lng === "number"
      ? { lat: input.pickup.lat, lng: input.pickup.lng }
      : null;

  const payload: TourPayload = {
    kind: "tour",
    productCode: product.code,
    date: input.date,
    time: input.time,
    tickets: priced.ticketCounts,
    guests: priced.guestCount,
    pickupAddress: input.pickup.address,
    pickupPlaceId: input.pickup.placeId || null,
    pickupOutsideArea: pickupPoint ? !isInsidePickupArea(pickupPoint) : false,
    dropoffAddress: product.askDropoff ? input.dropoffAddress || null : null,
    notes: input.notes || null,
    promoCode,
  };

  /* ── Hold the seats (locked transaction — see reserve.ts). ───────────── */
  const reserved = await reserveSeats({
    product,
    date: input.date,
    time: input.time,
    guestCount: priced.guestCount,
    mode: "hold",
    values: {
      payload,
      customerEmail: input.customer.email.toLowerCase(),
      customerFirstName: input.customer.firstName,
      customerLastName: input.customer.lastName,
      customerPhone: input.customer.phone,
      subtotalCents: totals.subtotalCents,
      gratuityCents: 0,
      totalCents: totals.totalCents,
      ticketCounts: priced.ticketCounts,
      groupTier: priced.tierId,
      promoCode,
      discountCents: totals.discountCents,
      source: "site",
    },
  });
  if (!reserved.ok) {
    return { ok: false, status: 409, error: reserved.message, field: "date" };
  }
  const booking = reserved.booking;

  /* ── Stripe Checkout. If anything fails, give the seats back. ────────── */
  try {
    const session = await openStripeSession({
      booking,
      product,
      lines: priced.lines,
      guestSummary: describeGuests(product, priced.ticketCounts, priced.guestCount),
      discountCents: totals.discountCents,
      promoCode,
      percentOff,
    });

    const [updated] = await db
      .update(bookings)
      .set({
        stripeSessionId: session.id,
        holdExpiresAt: new Date(session.expires_at * 1000 + HOLD_GRACE_MS),
        updatedAt: new Date(),
      })
      .where(eq(bookings.id, booking.id))
      .returning();

    return {
      ok: true,
      booking: updated ?? booking,
      checkoutUrl: session.url!,
      holdToken: signManageToken(booking.id),
    };
  } catch (err) {
    console.error(`${LOG} ${booking.confirmationCode}: Stripe session failed, releasing seats`, err);
    await db
      .update(bookings)
      .set({ status: "payment_failed", holdExpiresAt: null, updatedAt: new Date() })
      .where(and(eq(bookings.id, booking.id), eq(bookings.status, "pending")));
    throw err;
  }
}

async function openStripeSession(args: {
  booking: Booking;
  product: TourProduct;
  lines: PriceLine[];
  guestSummary: string;
  discountCents: number;
  promoCode: string | null;
  percentOff: number | null;
}): Promise<Stripe.Checkout.Session> {
  const { booking, product, lines, guestSummary, discountCents, promoCode, percentOff } = args;
  const tenant = getTenant();
  const stripe = getStripe();
  const when = `${formatDateLong(booking.departureDate!)} at ${formatTime12(booking.departureTime!)}`;

  // One Stripe line per paid ticket type (or one for the group tier). Free
  // tickets (infants) are listed in the description rather than as $0 lines.
  const paidLines = lines.filter((line) => line.unitCents > 0);
  const lineItems: SessionLineItem[] = paidLines.map((line, i) => ({
    quantity: line.quantity,
    price_data: {
      currency: tenant.currency,
      unit_amount: line.unitCents,
      product_data: {
        name: product.pricing.mode === "per-ticket" ? `${product.name} · ${line.label}` : line.label,
        ...(i === 0
          ? { description: `${when} · ${guestSummary} · ${booking.confirmationCode}` }
          : {}),
      },
    },
  }));

  // Our own discount, expressed to Stripe as a one-off fixed-amount coupon so
  // the Stripe total is exactly the total we computed.
  let discounts: SessionDiscount[] | undefined;
  if (discountCents > 0) {
    const coupon = await stripe.coupons.create(
      {
        amount_off: discountCents,
        currency: tenant.currency,
        duration: "once",
        max_redemptions: 1,
        name: promoCode && percentOff ? `${promoCode} (${percentOff}% off)` : "Discount",
        metadata: { bookingId: booking.id, confirmationCode: booking.confirmationCode },
      },
      withTenantStripe()
    );
    discounts = [{ coupon: coupon.id }];
  }

  const metadata = {
    bookingId: booking.id,
    confirmationCode: booking.confirmationCode,
    tenantId: tenant.slug,
    productCode: product.code,
  };

  const session = await stripe.checkout.sessions.create(
    {
      mode: "payment",
      payment_method_types: ["card"],
      customer_email: booking.customerEmail,
      line_items: lineItems,
      ...(discounts ? { discounts } : {}),
      metadata,
      payment_intent_data: {
        metadata,
        description: `${product.name} — ${booking.customerFirstName} ${booking.customerLastName} — ${when}`,
      },
      success_url: `${tenant.siteUrl}/booking/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${tenant.siteUrl}/tours/book?product=${encodeURIComponent(product.code)}&cancelled=1`,
      // Stripe's minimum session life is 30 minutes; the extra seconds keep us
      // clear of the limit if our clock runs slightly behind Stripe's.
      expires_at: Math.floor(Date.now() / 1000) + TOURS_CONFIG.holdMinutes * 60 + 30,
    },
    withTenantStripe()
  );

  // Our computed total is the truth. If Stripe disagrees, do not let the
  // customer pay a different amount: kill the session and fail loudly.
  if (session.amount_total !== booking.totalCents || !session.url) {
    await stripe.checkout.sessions.expire(session.id, {}, withTenantStripe()).catch(() => {});
    throw new Error(
      `Stripe total ${session.amount_total} does not match booking total ${booking.totalCents} ` +
        `for ${booking.confirmationCode}`
    );
  }
  return session;
}

/**
 * Release the seats of an unpaid booking early (before its hold would expire).
 * Does nothing unless the booking is still `pending`.
 */
export async function releaseHold(token: string): Promise<void> {
  const bookingId = verifyManageToken(token);
  if (!bookingId) return;
  const [booking] = await db.select().from(bookings).where(eq(bookings.id, bookingId)).limit(1);
  if (!booking || booking.status !== "pending" || !booking.productCode) return;

  if (booking.stripeSessionId) {
    // Expire first: if the customer actually paid, Stripe refuses (the session
    // is complete) and we leave the booking for the webhook to confirm.
    try {
      await getStripe().checkout.sessions.expire(booking.stripeSessionId, {}, withTenantStripe());
    } catch (err) {
      console.warn(`${LOG} ${booking.confirmationCode}: session not expirable, keeping hold`, err);
      return;
    }
  }
  await db
    .update(bookings)
    .set({ status: "payment_failed", holdExpiresAt: null, updatedAt: new Date() })
    .where(and(eq(bookings.id, booking.id), eq(bookings.status, "pending")));
}
