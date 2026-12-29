import { NextResponse } from "next/server";
import { getAvailabilityRange } from "@/lib/tours/availabilityDb";
import { isTourProductCode } from "@/lib/tours/config";
import { daysBetween, isValidDateString } from "@/lib/tours/time";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Longest range one request may ask for. The calendar asks a month at a time. */
const MAX_RANGE_DAYS = 62;

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * GET /api/tours/availability?product=<code>&from=YYYY-MM-DD&to=YYYY-MM-DD
 *
 * Per date: every start time with `seatsLeft` and `available`. Never cached —
 * a seat count that is a minute old is how a customer gets all the way to the
 * pay button for a departure that has just sold out.
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const product = searchParams.get("product");
  const from = searchParams.get("from");
  const to = searchParams.get("to");

  if (!isTourProductCode(product)) {
    return NextResponse.json({ error: "Unknown product" }, { status: 400, headers: NO_STORE });
  }
  if (!isValidDateString(from) || !isValidDateString(to) || to < from) {
    return NextResponse.json(
      { error: "from and to must be dates (YYYY-MM-DD), with to on or after from" },
      { status: 400, headers: NO_STORE }
    );
  }
  if (daysBetween(from, to) + 1 > MAX_RANGE_DAYS) {
    return NextResponse.json(
      { error: `Range is limited to ${MAX_RANGE_DAYS} days` },
      { status: 400, headers: NO_STORE }
    );
  }

  try {
    const days = await getAvailabilityRange(product, from, to);
    return NextResponse.json(
      {
        product,
        from,
        to,
        dates: days.map((day) => ({
          date: day.date,
          available: day.available,
          seatsLeft: day.seatsLeft,
          reason: day.reason,
          times: day.slots.map((slot) => ({
            time: slot.time,
            endTime: slot.endTime,
            seatsLeft: slot.seatsLeft,
            available: slot.available,
            reason: slot.reason,
          })),
        })),
      },
      { headers: NO_STORE }
    );
  } catch (err) {
    console.error("[tours/availability] failed:", err);
    return NextResponse.json(
      { error: "Availability is temporarily unavailable. Please try again." },
      { status: 500, headers: NO_STORE }
    );
  }
}
