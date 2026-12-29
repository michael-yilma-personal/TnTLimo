import { eq, sql } from "drizzle-orm";
import { withTransaction, type Tx } from "@/lib/booking/db";
import { bookings, type Booking, type NewBooking } from "@/lib/booking/schema";
import { generateConfirmationCode } from "@/lib/booking/bookingCode";
import { getTenant } from "@/lib/tenant";
import { canBook, type SlotAvailability } from "./availability";
import { loadAvailabilityContext, type Queryable } from "./availabilityDb";
import { TOURS_CONFIG, getSlot, type TourProduct } from "./config";
import { zonedDateTimeToUtc } from "./time";

/**
 * Seat allocation. This is the only code that creates or moves a tour booking,
 * and it is what guarantees a departure is never oversold.
 *
 * Each call runs ONE Postgres transaction:
 *
 *   1. take an advisory lock for the shared vehicle on that date (if the
 *      product uses one) and for the departure itself;
 *   2. re-read the seats taken through the same connection;
 *   3. apply the availability rules;
 *   4. insert (or move) the booking;
 *   5. commit, which releases the locks.
 *
 * Two customers paying for the last seats at the same moment therefore queue
 * at step 1: the second one sees the first one's row at step 2 and is refused.
 * `pg_advisory_xact_lock` is released automatically at commit or rollback, so
 * a crashed request can never leave a departure locked.
 */

export type ReserveResult =
  | { ok: true; booking: Booking }
  | { ok: false; message: string; slot: SlotAvailability | null };

/** Columns the caller supplies; this module fills in the seat-related ones. */
export type TourBookingValues = Omit<
  NewBooking,
  | "id"
  | "tenantId"
  | "confirmationCode"
  | "status"
  | "productCode"
  | "departureDate"
  | "departureTime"
  | "guestCount"
  | "pickupAt"
  | "holdExpiresAt"
  | "serviceCode"
  | "serviceLabel"
>;

export interface ReserveInput {
  product: TourProduct;
  date: string;
  time: string;
  guestCount: number;
  values: TourBookingValues;
  /**
   * "hold": unpaid customer booking — `pending`, seats held until the hold
   * expires. "confirmed": operator-entered booking, counts immediately.
   */
  mode: "hold" | "confirmed";
  /** Operator-only: book even when the rules say no. */
  overrideCapacity?: boolean;
  /** Operator-only: allow today / past dates and dates beyond the public window. */
  ignoreBookingWindow?: boolean;
  now?: Date;
}

function lockKeys(product: TourProduct, date: string, time: string): string[] {
  const tenant = getTenant().slug;
  const keys: string[] = [];
  // Resource lock first, always in the same order, so two transactions can
  // never wait on each other.
  if (product.resource) keys.push(`tour:${tenant}:resource:${product.resource}:${date}`);
  keys.push(`tour:${tenant}:departure:${product.code}:${date}:${time}`);
  return keys;
}

async function takeLocks(tx: Tx, keys: readonly string[]): Promise<void> {
  for (const key of [...keys].sort()) {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${key}))`);
  }
}

function isUniqueViolation(err: unknown): boolean {
  const code = (err as { code?: string; cause?: { code?: string } } | null)?.code;
  const causeCode = (err as { cause?: { code?: string } } | null)?.cause?.code;
  return code === "23505" || causeCode === "23505";
}

export async function reserveSeats(input: ReserveInput): Promise<ReserveResult> {
  const { product, date, time, guestCount } = input;
  const tenant = getTenant();
  if (!getSlot(product, time)) {
    return { ok: false, message: "That start time isn't offered.", slot: null };
  }
  if (!Number.isInteger(guestCount) || guestCount < 1) {
    return { ok: false, message: "A booking needs at least one guest.", slot: null };
  }

  // The confirmation code is random; on the (rare) collision the insert fails
  // and aborts the transaction, so retry the whole thing with a new code.
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      return await withTransaction(async (tx) => {
        await takeLocks(tx, lockKeys(product, date, time));

        // Read the clock only after the lock is held: a hold that expired
        // while we were queueing must not be counted.
        const now = input.now ?? new Date();
        const ctx = await loadAvailabilityContext(tx as unknown as Queryable, date, date, now, {
          ignoreBookingWindow: input.ignoreBookingWindow,
        });
        const check = canBook(product, date, time, guestCount, ctx);
        if (!check.ok && !input.overrideCapacity) {
          return { ok: false as const, message: check.message, slot: check.slot };
        }

        const holdExpiresAt =
          input.mode === "hold"
            ? new Date(now.getTime() + TOURS_CONFIG.holdMinutes * 60_000)
            : null;

        const [created] = await tx
          .insert(bookings)
          .values({
            ...input.values,
            tenantId: tenant.slug,
            confirmationCode: generateConfirmationCode(),
            status: input.mode === "hold" ? "pending" : "confirmed",
            serviceCode: product.code,
            serviceLabel: product.name,
            productCode: product.code,
            departureDate: date,
            departureTime: time,
            guestCount,
            pickupAt: zonedDateTimeToUtc(date, time, tenant.timezone),
            holdExpiresAt,
          })
          .returning();
        if (!created) throw new Error("Insert returned no row");
        return { ok: true as const, booking: created };
      });
    } catch (err) {
      if (isUniqueViolation(err) && attempt < 3) continue;
      throw err;
    }
  }
  throw new Error("Could not allocate a confirmation code");
}

export interface MoveInput {
  bookingId: string;
  product: TourProduct;
  date: string;
  time: string;
  overrideCapacity?: boolean;
  now?: Date;
}

/**
 * Move a booking to another date / start time, re-checking availability under
 * the same locks. The booking being moved is left out of the count, so moving
 * a private tour from 8 AM to 9 AM on the same day works.
 */
export async function moveBooking(input: MoveInput): Promise<ReserveResult> {
  const { product, date, time } = input;
  const tenant = getTenant();
  if (!getSlot(product, time)) {
    return { ok: false, message: "That start time isn't offered.", slot: null };
  }

  return withTransaction(async (tx) => {
    await takeLocks(tx, lockKeys(product, date, time));
    const now = input.now ?? new Date();

    const [current] = await tx
      .select()
      .from(bookings)
      .where(eq(bookings.id, input.bookingId))
      .limit(1);
    if (!current || current.productCode !== product.code) {
      return { ok: false as const, message: "Booking not found.", slot: null };
    }
    if (current.status !== "confirmed") {
      return {
        ok: false as const,
        message: "Only confirmed bookings can be moved.",
        slot: null,
      };
    }
    if (current.departureDate === date && current.departureTime === time) {
      return { ok: true as const, booking: current };
    }

    const ctx = await loadAvailabilityContext(tx as unknown as Queryable, date, date, now, {
      // The operator may move a booking onto today or beyond the public window.
      ignoreBookingWindow: true,
      excludeBookingId: current.id,
    });
    const check = canBook(product, date, time, current.guestCount ?? 1, ctx);
    if (!check.ok && !input.overrideCapacity) {
      return { ok: false as const, message: check.message, slot: check.slot };
    }

    const [updated] = await tx
      .update(bookings)
      .set({
        departureDate: date,
        departureTime: time,
        pickupAt: zonedDateTimeToUtc(date, time, tenant.timezone),
        // The old reminder (if any) was for the old date.
        reminderSentAt: null,
        reviewRequestSentAt: null,
        checkedInAt: null,
        updatedAt: now,
      })
      .where(eq(bookings.id, current.id))
      .returning();
    if (!updated) throw new Error("Move returned no row");
    return { ok: true as const, booking: updated };
  });
}
