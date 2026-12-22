import { NextResponse } from "next/server";
import { db } from "@/lib/booking/db";
import { dateAvailability } from "@/lib/tours/availability";
import { loadAvailabilityContext } from "@/lib/tours/availabilityDb";
import { isTourProductCode } from "@/lib/tours/config";
import { dateRange, daysBetween, isValidDateString } from "@/lib/tours/time";
import { NO_STORE, guarded, jsonError, requireAdmin } from "../_shared";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_RANGE_DAYS = 62;

/**
 * GET /api/admin/tours/availability?product=<code>&from=YYYY-MM-DD&to=YYYY-MM-DD
 *
 * The operator's view of availability: the same rules as the public calendar
 * (capacity, closures, the shared vehicle) but without the booking window, so
 * today, past dates and dates beyond three months can be looked at. Used by
 * the move dialog and the manual booking form to show seats left.
 */
export async function GET(request: Request) {
  const denied = await requireAdmin(request);
  if (denied) return denied;

  return guarded("availability", async () => {
    const { searchParams } = new URL(request.url);
    const product = searchParams.get("product");
    const from = searchParams.get("from");
    const to = searchParams.get("to") ?? from;

    if (!isTourProductCode(product)) return jsonError("Unknown product", 400);
    if (!isValidDateString(from) || !isValidDateString(to) || to < from) {
      return jsonError("from and to must be dates (YYYY-MM-DD), with to on or after from", 400);
    }
    if (daysBetween(from, to) + 1 > MAX_RANGE_DAYS) {
      return jsonError(`Range is limited to ${MAX_RANGE_DAYS} days`, 400);
    }

    const ctx = await loadAvailabilityContext(db, from, to, new Date(), {
      ignoreBookingWindow: true,
    });
    const dates = dateRange(from, to).map((date) => {
      const day = dateAvailability(product, date, ctx);
      return {
        date: day.date,
        available: day.available,
        seatsLeft: day.seatsLeft,
        reason: day.reason,
        times: day.slots.map((slot) => ({
          time: slot.time,
          endTime: slot.endTime,
          capacity: slot.capacity,
          seatsTaken: slot.seatsTaken,
          seatsLeft: slot.seatsLeft,
          available: slot.available,
          reason: slot.reason,
        })),
      };
    });
    return NextResponse.json({ product, from, to, dates }, { headers: NO_STORE });
  });
}
