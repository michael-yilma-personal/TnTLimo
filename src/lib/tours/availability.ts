import {
  TOURS_CONFIG,
  getSlot,
  getTourProduct,
  getTourResource,
  type TourProduct,
  type TourSlot,
  type ToursConfig,
} from "./config";
import { addMonths, todayInZone } from "./time";

/**
 * Seat availability — the pure core.
 *
 * Everything here is a plain function of (config, bookings, overrides, now) so
 * it can be unit-tested exhaustively and reused unchanged by:
 *   • the public availability API (calendar),
 *   • the booking transaction (the re-check under lock — see reserve.ts),
 *   • the admin calendar and manifest.
 *
 * The database-backed loaders live in `availabilityDb.ts`.
 */

/* ── Inputs ────────────────────────────────────────────────────────────── */

/** Minimum a booking row must carry to be counted. */
export interface SeatRow {
  /** Row id — lets "move booking" exclude the booking being moved. */
  id?: string;
  productCode: string | null;
  departureDate: string | null;
  departureTime: string | null;
  guestCount: number | null;
  status: string;
  holdExpiresAt: Date | null;
}

export interface OverrideRow {
  productCode: string;
  date: string;
  /** "HH:MM" or null for the whole day. */
  time: string | null;
  closed: boolean;
  capacity: number | null;
}

/* ── Outputs ───────────────────────────────────────────────────────────── */

export type UnavailableReason =
  | "cutoff" // today or earlier: online booking closes at midnight the day before
  | "beyond-window" // further ahead than the calendar opens
  | "closed" // operator closed it, or a blackout date
  | "sold-out"
  | "vehicle-in-use"; // the shared vehicle is committed to another departure

export interface SlotAvailability {
  time: string;
  endTime: string;
  capacity: number;
  seatsTaken: number;
  seatsLeft: number;
  /** At least one seat can be booked. */
  available: boolean;
  reason: UnavailableReason | null;
}

export interface DateAvailability {
  date: string;
  available: boolean;
  /** Most seats left on any start time that day. */
  seatsLeft: number;
  reason: UnavailableReason | null;
  slots: SlotAvailability[];
}

/* ── Rules ─────────────────────────────────────────────────────────────── */

/**
 * Does this booking hold seats right now?
 * Confirmed bookings always do. An unpaid (`pending`) booking does only until
 * its hold expires — after that the seats go back on sale by themselves.
 */
export function holdsSeats(row: Pick<SeatRow, "status" | "holdExpiresAt">, now: Date): boolean {
  if (row.status === "confirmed") return true;
  if (row.status === "pending") {
    return row.holdExpiresAt !== null && row.holdExpiresAt.getTime() > now.getTime();
  }
  return false;
}

/** Seats taken on one departure (product + date + start time). */
export function seatsTaken(
  rows: readonly SeatRow[],
  productCode: string,
  date: string,
  time: string,
  now: Date,
  excludeBookingId?: string
): number {
  let total = 0;
  for (const row of rows) {
    if (row.productCode !== productCode) continue;
    if (row.departureDate !== date || row.departureTime !== time) continue;
    if (excludeBookingId && row.id === excludeBookingId) continue;
    if (!holdsSeats(row, now)) continue;
    total += row.guestCount ?? 0;
  }
  return total;
}

/**
 * Online booking closes at midnight (tenant time) the day before departure:
 * the earliest date a customer can book is tomorrow.
 */
export function isPastCutoff(date: string, now: Date, timezone: string): boolean {
  return date <= todayInZone(now, timezone);
}

/** Last date the calendar offers. */
export function lastBookableDate(now: Date, timezone: string, config: ToursConfig): string {
  return addMonths(todayInZone(now, timezone), config.bookingWindowMonths);
}

function isBlackout(product: TourProduct, date: string, config: ToursConfig): boolean {
  return config.blackoutDates.includes(date) || product.blackoutDates.includes(date);
}

interface ResolvedOverride {
  closed: boolean;
  capacity: number | null;
}

/** A start-time override beats a whole-day one; either one closing wins. */
function resolveOverride(
  overrides: readonly OverrideRow[],
  productCode: string,
  date: string,
  time: string
): ResolvedOverride {
  const day = overrides.find(
    (o) => o.productCode === productCode && o.date === date && o.time === null
  );
  const slot = overrides.find(
    (o) => o.productCode === productCode && o.date === date && o.time === time
  );
  return {
    closed: Boolean(day?.closed || slot?.closed),
    capacity: slot?.capacity ?? day?.capacity ?? null,
  };
}

function overlaps(a: TourSlot, b: TourSlot): boolean {
  return a.start < b.end && b.start < a.end;
}

/**
 * How many units of a shared resource (vehicles) are committed during `window`
 * on `date`.
 *
 *   • An exclusive product (private tour) uses one unit per booking.
 *   • A shared product (Universal run) uses one unit per departure that has
 *     at least one guest, however many bookings ride in it.
 *
 * `skipDeparture` leaves one shared departure out of the count — used when the
 * candidate is that same departure, which is already running and needs no
 * extra vehicle.
 */
export function resourceUnitsInUse(args: {
  config: ToursConfig;
  resourceId: string;
  date: string;
  window: TourSlot;
  rows: readonly SeatRow[];
  now: Date;
  skipDeparture?: { productCode: string; time: string };
  excludeBookingId?: string;
}): number {
  const { config, resourceId, date, window, rows, now, skipDeparture, excludeBookingId } = args;
  let units = 0;

  for (const product of config.products) {
    if (product.resource !== resourceId) continue;
    for (const slot of product.times) {
      if (!overlaps(slot, window)) continue;
      if (
        skipDeparture &&
        skipDeparture.productCode === product.code &&
        skipDeparture.time === slot.start
      ) {
        continue;
      }
      const active = rows.filter(
        (row) =>
          row.productCode === product.code &&
          row.departureDate === date &&
          row.departureTime === slot.start &&
          (row.guestCount ?? 0) >= 1 &&
          !(excludeBookingId && row.id === excludeBookingId) &&
          holdsSeats(row, now)
      );
      if (active.length === 0) continue;
      units += product.exclusive ? active.length : 1;
    }
  }
  return units;
}

export interface AvailabilityContext {
  now: Date;
  timezone: string;
  /** Active and inactive rows alike; `holdsSeats` filters. Any products. */
  rows: readonly SeatRow[];
  overrides: readonly OverrideRow[];
  config?: ToursConfig;
  /**
   * Admin paths: allow today and past dates, and dates beyond the public
   * window. Capacity, closures and the vehicle rule still apply.
   */
  ignoreBookingWindow?: boolean;
  /** Leave this booking out of every count (used when moving a booking). */
  excludeBookingId?: string;
}

/** Availability of one start time. */
export function slotAvailability(
  product: TourProduct,
  date: string,
  time: string,
  ctx: AvailabilityContext
): SlotAvailability {
  const config = ctx.config ?? TOURS_CONFIG;
  const slot = getSlot(product, time);
  if (!slot) {
    throw new Error(`${product.code} has no ${time} departure`);
  }

  const override = resolveOverride(ctx.overrides, product.code, date, time);
  const capacity = Math.max(0, override.capacity ?? product.capacity);
  const taken = seatsTaken(ctx.rows, product.code, date, time, ctx.now, ctx.excludeBookingId);

  const unavailable = (reason: UnavailableReason): SlotAvailability => ({
    time,
    endTime: slot.end,
    capacity,
    seatsTaken: taken,
    seatsLeft: 0,
    available: false,
    reason,
  });

  if (!ctx.ignoreBookingWindow) {
    if (isPastCutoff(date, ctx.now, ctx.timezone)) return unavailable("cutoff");
    if (date > lastBookableDate(ctx.now, ctx.timezone, config)) return unavailable("beyond-window");
  }
  if (override.closed || isBlackout(product, date, config)) return unavailable("closed");

  const resource = getTourResource(product.resource, config);

  if (product.exclusive) {
    // One booking takes the departure. With a shared resource, the question
    // is whether a vehicle is free for this window; without one, whether this
    // start time is already taken.
    const free = resource
      ? resourceUnitsInUse({
          config,
          resourceId: resource.id,
          date,
          window: slot,
          rows: ctx.rows,
          now: ctx.now,
          excludeBookingId: ctx.excludeBookingId,
        }) < resource.units
      : taken === 0;
    if (!free) return unavailable(resource && taken === 0 ? "vehicle-in-use" : "sold-out");
    const seats = Math.min(capacity, resource?.seats ?? capacity);
    if (seats < 1) return unavailable("sold-out");
    return {
      time,
      endTime: slot.end,
      capacity,
      seatsTaken: taken,
      seatsLeft: seats,
      available: true,
      reason: null,
    };
  }

  // Shared departure. If nobody is on it yet it needs a free vehicle first.
  if (resource && taken === 0) {
    const inUse = resourceUnitsInUse({
      config,
      resourceId: resource.id,
      date,
      window: slot,
      rows: ctx.rows,
      now: ctx.now,
      skipDeparture: { productCode: product.code, time },
      excludeBookingId: ctx.excludeBookingId,
    });
    if (inUse >= resource.units) return unavailable("vehicle-in-use");
  }

  const seatsLeft = Math.max(0, capacity - taken);
  if (seatsLeft === 0) return unavailable("sold-out");
  return {
    time,
    endTime: slot.end,
    capacity,
    seatsTaken: taken,
    seatsLeft,
    available: true,
    reason: null,
  };
}

/** Availability of every start time on one date. */
export function dateAvailability(
  productCode: string,
  date: string,
  ctx: AvailabilityContext
): DateAvailability {
  const config = ctx.config ?? TOURS_CONFIG;
  const product = getTourProduct(productCode, config);
  if (!product) throw new Error(`Unknown tour product ${productCode}`);

  const slots = product.times.map((slot) => slotAvailability(product, date, slot.start, ctx));
  const open = slots.filter((s) => s.available);
  return {
    date,
    available: open.length > 0,
    seatsLeft: open.reduce((max, s) => Math.max(max, s.seatsLeft), 0),
    reason: open.length > 0 ? null : (slots[0]?.reason ?? "sold-out"),
    slots,
  };
}

/**
 * Can `guestCount` seats be booked on this departure?
 * This is the check the booking transaction repeats while holding the lock.
 */
export function canBook(
  product: TourProduct,
  date: string,
  time: string,
  guestCount: number,
  ctx: AvailabilityContext
): { ok: true; slot: SlotAvailability } | { ok: false; slot: SlotAvailability; message: string } {
  const slot = slotAvailability(product, date, time, ctx);
  if (slot.available && guestCount <= slot.seatsLeft) return { ok: true, slot };
  return { ok: false, slot, message: unavailableMessage(slot, guestCount) };
}

/** Customer-facing explanation of why a departure can't be booked. */
export function unavailableMessage(slot: SlotAvailability, guestCount: number): string {
  switch (slot.reason) {
    case "cutoff":
      return "Online booking for this date has closed. Please call us and we'll see what we can do.";
    case "beyond-window":
      return "That date isn't open for booking yet.";
    case "closed":
      return "This date isn't available. Please pick another date.";
    case "vehicle-in-use":
      return "Our vehicle is already booked on this date. Please pick another date.";
    case "sold-out":
      return "This departure is sold out. Please pick another date.";
    default:
      return slot.seatsLeft === 1
        ? `Only 1 seat is left on this departure, and you asked for ${guestCount}.`
        : `Only ${slot.seatsLeft} seats are left on this departure, and you asked for ${guestCount}.`;
  }
}
