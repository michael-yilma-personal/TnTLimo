import { NextResponse } from "next/server";
import { createManualBooking } from "@/lib/tours/admin";
import { manualTourBookingSchema } from "@/lib/tours/booking";
import { guarded, jsonError, parseBody, requireAdmin } from "../_shared";

export const runtime = "nodejs";

/**
 * POST /api/admin/tours/bookings — a booking entered by hand (a phone booking,
 * or a Peek booking copied in at cutover). No Stripe: confirmed immediately.
 */
export async function POST(request: Request) {
  const denied = await requireAdmin(request);
  if (denied) return denied;

  return guarded("manual booking", async () => {
    const parsed = await parseBody(request, manualTourBookingSchema);
    if ("response" in parsed) return parsed.response;

    const result = await createManualBooking(parsed.data);
    if (!result.ok) return jsonError(result.error, result.status);

    return NextResponse.json({
      ok: true,
      bookingId: result.booking.id,
      confirmationCode: result.booking.confirmationCode,
      departureDate: result.booking.departureDate,
      emailSent: result.emailSent,
    });
  });
}
