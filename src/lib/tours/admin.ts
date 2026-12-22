import { and, eq, isNull, ne } from "drizzle-orm";
import { db } from "@/lib/booking/db";
import { bookings, departureOverrides, type Booking } from "@/lib/booking/schema";
import { sendBookingCancellation, sendBookingConfirmation } from "@/lib/booking/email/send";
import { getTenant } from "@/lib/tenant";
import type { ManualTourBookingInput, TourPayload } from "./booking";
import { getSlot, getTourProduct } from "./config";
import { sendTourMoved } from "./email";
import { isInsidePickupArea } from "./pickupArea";
import { priceSelection } from "./pricing";
import { moveBooking, reserveSeats } from "./reserve";
import { isValidDateString } from "./time";

/**
 * Operator actions behind /admin/tours. The API routes authenticate and parse;
 * the rules live here so they can be tested and reused.
 */

export type ActionResult<T = object> =
  | ({ ok: true } & T)
  | { ok: false; status: 400 | 404 | 409; error: string };

async function loadTourBooking(id: string): Promise<Booking | null> {
  const [booking] = await db
    .select()
    .from(bookings)
    .where(and(eq(bookings.id, id), eq(bookings.tenantId, getTenant().slug)))
    .limit(1);
  return booking && booking.productCode ? booking : null;
}

/* ── Check-in ──────────────────────────────────────────────────────────── */

export async function setCheckedIn(
  bookingId: string,
  checkedIn: boolean
): Promise<ActionResult<{ booking: Booking }>> {
  const booking = await loadTourBooking(bookingId);
  if (!booking) return { ok: false, status: 404, error: "Booking not found." };
  if (booking.status !== "confirmed") {
    return { ok: false, status: 400, error: "Only confirmed bookings can be checked in." };
  }
  const [updated] = await db
    .update(bookings)
    .set({ checkedInAt: checkedIn ? new Date() : null, updatedAt: new Date() })
    .where(eq(bookings.id, bookingId))
    .returning();
  return { ok: true, booking: updated ?? booking };
}

/* ── Close a date / change capacity ────────────────────────────────────── */

export interface OverrideInput {
  productCode: string;
  date: string;
  /** "HH:MM", or null for the whole day. */
  time: string | null;
  closed: boolean;
  /** null = back to the product's normal capacity. */
  capacity: number | null;
  note?: string | null;
}

export async function setDepartureOverride(input: OverrideInput): Promise<ActionResult> {
  const tenant = getTenant();
  const product = getTourProduct(input.productCode);
  if (!product) return { ok: false, status: 400, error: "Unknown tour." };
  if (!isValidDateString(input.date)) return { ok: false, status: 400, error: "Invalid date." };
  if (input.time !== null && !getSlot(product, input.time)) {
    return { ok: false, status: 400, error: "That start time isn't offered." };
  }
  if (
    input.capacity !== null &&
    (!Number.isInteger(input.capacity) || input.capacity < 0 || input.capacity > 500)
  ) {
    return { ok: false, status: 400, error: "Capacity must be a whole number from 0 to 500." };
  }

  const where = and(
    eq(departureOverrides.tenantId, tenant.slug),
    eq(departureOverrides.productCode, product.code),
    eq(departureOverrides.date, input.date),
    input.time === null ? isNull(departureOverrides.time) : eq(departureOverrides.time, input.time)
  );

  // Nothing overridden any more: remove the row so the departure follows config.
  if (!input.closed && input.capacity === null) {
    await db.delete(departureOverrides).where(where);
    return { ok: true };
  }

  const values = {
    closed: input.closed,
    capacity: input.capacity,
    note: input.note?.trim() || null,
    updatedAt: new Date(),
  };
  const updated = await db.update(departureOverrides).set(values).where(where).returning();
  if (updated.length === 0) {
    await db
      .insert(departureOverrides)
      .values({
        tenantId: tenant.slug,
        productCode: product.code,
        date: input.date,
        time: input.time,
        ...values,
      })
      // Two operators clicking at once: the unique constraint keeps one row.
      .onConflictDoNothing();
  }
  return { ok: true };
}

/* ── Cancel without refund ─────────────────────────────────────────────── */

/**
 * Cancel a booking and free its seats WITHOUT touching Stripe (no-show, late
 * cancellation, or a booking paid outside our system). A reason is required
 * and is stored on the booking.
 */
export async function cancelWithoutRefund(
  bookingId: string,
  reason: string,
  opts: { notifyCustomer?: boolean } = {}
): Promise<ActionResult<{ booking: Booking }>> {
  const trimmed = reason.trim();
  if (trimmed.length < 3) {
    return { ok: false, status: 400, error: "Please give a reason for cancelling without a refund." };
  }
  const booking = await loadTourBooking(bookingId);
  if (!booking) return { ok: false, status: 404, error: "Booking not found." };
  if (booking.status === "cancelled") return { ok: true, booking };

  const [updated] = await db
    .update(bookings)
    .set({
      status: "cancelled",
      cancelledAt: new Date(),
      cancellationReason: `Cancelled by operator without refund: ${trimmed}`.slice(0, 500),
      holdExpiresAt: null,
      updatedAt: new Date(),
    })
    .where(and(eq(bookings.id, bookingId), ne(bookings.status, "cancelled")))
    .returning();
  const result = updated ?? booking;

  if (opts.notifyCustomer && result.customerEmail) {
    try {
      await sendBookingCancellation(result, 0);
    } catch (err) {
      console.error("[tours/admin] cancellation email failed:", err);
    }
  }
  return { ok: true, booking: result };
}

/* ── Move to another date / time ───────────────────────────────────────── */

export async function moveTourBooking(
  bookingId: string,
  target: { date: string; time: string; overrideCapacity?: boolean; notifyCustomer?: boolean }
): Promise<ActionResult<{ booking: Booking; emailSent: boolean }>> {
  const booking = await loadTourBooking(bookingId);
  if (!booking) return { ok: false, status: 404, error: "Booking not found." };
  const product = getTourProduct(booking.productCode);
  if (!product) return { ok: false, status: 400, error: "This booking's tour no longer exists." };
  if (!isValidDateString(target.date)) return { ok: false, status: 400, error: "Invalid date." };

  const previous = { date: booking.departureDate ?? "", time: booking.departureTime ?? "" };
  const moved = await moveBooking({
    bookingId,
    product,
    date: target.date,
    time: target.time,
    overrideCapacity: target.overrideCapacity,
  });
  if (!moved.ok) return { ok: false, status: 409, error: moved.message };

  const changed =
    moved.booking.departureDate !== previous.date || moved.booking.departureTime !== previous.time;
  let emailSent = false;
  if (changed && target.notifyCustomer !== false && moved.booking.customerEmail) {
    try {
      await sendTourMoved(moved.booking, previous);
      emailSent = true;
    } catch (err) {
      console.error("[tours/admin] moved-booking email failed:", err);
    }
  }
  return { ok: true, booking: moved.booking, emailSent };
}

/* ── New booking entered by hand ───────────────────────────────────────── */

/**
 * A phone booking, or a Peek booking copied in at cutover. No Stripe: the
 * booking is `confirmed` straight away and the amount (if any) is recorded as
 * paid outside our system. Capacity is respected unless the owner ticks
 * "override capacity".
 */
export async function createManualBooking(
  input: ManualTourBookingInput
): Promise<ActionResult<{ booking: Booking; emailSent: boolean }>> {
  const product = getTourProduct(input.productCode);
  if (!product) return { ok: false, status: 400, error: "Unknown tour." };
  if (!getSlot(product, input.time)) {
    return { ok: false, status: 400, error: "That start time isn't offered." };
  }

  const priced = priceSelection(product, { tickets: input.tickets, guests: input.guests });
  // The operator may enter a group larger than the online limit (a custom
  // quote agreed by phone); everything else must be a valid selection.
  let guestCount: number;
  let listCents: number;
  let ticketCounts: Record<string, number> | null = null;
  let tierId: string | null = null;
  if (priced.ok) {
    guestCount = priced.guestCount;
    listCents = priced.subtotalCents;
    ticketCounts = priced.ticketCounts;
    tierId = priced.tierId;
  } else if (priced.reason === "custom-quote" && typeof input.guests === "number") {
    guestCount = input.guests;
    listCents = 0;
  } else {
    return { ok: false, status: 400, error: priced.message };
  }

  const amountCents = input.amountPaidCents ?? listCents;
  const pickupPoint =
    typeof input.pickup.lat === "number" && typeof input.pickup.lng === "number"
      ? { lat: input.pickup.lat, lng: input.pickup.lng }
      : null;

  const payload: TourPayload = {
    kind: "tour",
    productCode: product.code,
    date: input.date,
    time: input.time,
    tickets: ticketCounts,
    guests: guestCount,
    pickupAddress: input.pickup.address,
    pickupPlaceId: input.pickup.placeId || null,
    pickupOutsideArea: pickupPoint ? !isInsidePickupArea(pickupPoint) : false,
    dropoffAddress: product.askDropoff ? input.dropoffAddress || null : null,
    notes: input.notes || null,
    promoCode: null,
    enteredByOperator: true,
    paidOutsideSystem: true,
    externalReference: input.externalReference || null,
  };

  const reserved = await reserveSeats({
    product,
    date: input.date,
    time: input.time,
    guestCount,
    mode: "confirmed",
    overrideCapacity: input.overrideCapacity === true,
    ignoreBookingWindow: true,
    values: {
      payload,
      customerEmail: input.customer.email.toLowerCase(),
      customerFirstName: input.customer.firstName,
      customerLastName: input.customer.lastName,
      customerPhone: input.customer.phone,
      subtotalCents: amountCents,
      gratuityCents: 0,
      totalCents: amountCents,
      ticketCounts,
      groupTier: tierId,
      promoCode: null,
      discountCents: 0,
      source: input.source,
    },
  });
  if (!reserved.ok) {
    return {
      ok: false,
      status: 409,
      error: `${reserved.message} Tick "Override capacity" to book anyway.`,
    };
  }

  let emailSent = false;
  if (input.sendConfirmationEmail && reserved.booking.customerEmail) {
    try {
      await sendBookingConfirmation(reserved.booking);
      await db
        .update(bookings)
        .set({ confirmationEmailSentAt: new Date(), updatedAt: new Date() })
        .where(eq(bookings.id, reserved.booking.id));
      emailSent = true;
    } catch (err) {
      console.error("[tours/admin] manual booking confirmation email failed:", err);
    }
  }
  return { ok: true, booking: reserved.booking, emailSent };
}
