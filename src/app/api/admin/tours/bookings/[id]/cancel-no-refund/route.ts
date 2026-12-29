import { NextResponse } from "next/server";
import { z } from "zod";
import { cancelWithoutRefund } from "@/lib/tours/admin";
import { guarded, jsonError, parseBody, requireAdmin } from "../../../_shared";

export const runtime = "nodejs";

const bodySchema = z.object({
  reason: z.string().trim().max(400),
  notifyCustomer: z.boolean().optional(),
});

/**
 * POST /api/admin/tours/bookings/<id>/cancel-no-refund — cancel and free the
 * seats without calling Stripe (no-show, late cancellation, or a booking paid
 * outside our system). A reason is required.
 */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const denied = await requireAdmin(request);
  if (denied) return denied;

  return guarded("cancel-no-refund", async () => {
    const { id } = await context.params;
    const parsed = await parseBody(request, bodySchema);
    if ("response" in parsed) return parsed.response;

    const result = await cancelWithoutRefund(id, parsed.data.reason, {
      notifyCustomer: parsed.data.notifyCustomer === true,
    });
    if (!result.ok) return jsonError(result.error, result.status);
    return NextResponse.json({ ok: true, status: result.booking.status });
  });
}
