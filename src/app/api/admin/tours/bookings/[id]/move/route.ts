import { NextResponse } from "next/server";
import { z } from "zod";
import { moveTourBooking } from "@/lib/tours/admin";
import { isValidDateString, isValidTimeString } from "@/lib/tours/time";
import { guarded, jsonError, parseBody, requireAdmin } from "../../../_shared";

export const runtime = "nodejs";

const bodySchema = z.object({
  date: z.string().refine(isValidDateString, "Pick a date"),
  time: z.string().refine(isValidTimeString, "Pick a start time"),
  overrideCapacity: z.boolean().optional(),
  notifyCustomer: z.boolean().optional(),
});

/**
 * POST /api/admin/tours/bookings/<id>/move — move a booking to another date or
 * start time. Availability is re-checked under the seat lock; the customer is
 * emailed the new details unless `notifyCustomer` is false.
 */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const denied = await requireAdmin(request);
  if (denied) return denied;

  return guarded("move", async () => {
    const { id } = await context.params;
    const parsed = await parseBody(request, bodySchema);
    if ("response" in parsed) return parsed.response;

    const result = await moveTourBooking(id, parsed.data);
    if (!result.ok) return jsonError(result.error, result.status);
    return NextResponse.json({
      ok: true,
      departureDate: result.booking.departureDate,
      departureTime: result.booking.departureTime,
      emailSent: result.emailSent,
    });
  });
}
