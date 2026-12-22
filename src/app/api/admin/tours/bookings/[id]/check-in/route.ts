import { NextResponse } from "next/server";
import { z } from "zod";
import { setCheckedIn } from "@/lib/tours/admin";
import { guarded, jsonError, parseBody, requireAdmin } from "../../../_shared";

export const runtime = "nodejs";

const bodySchema = z.object({ checkedIn: z.boolean() });

/** POST /api/admin/tours/bookings/<id>/check-in — tick a guest on or off. */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const denied = await requireAdmin(request);
  if (denied) return denied;

  return guarded("check-in", async () => {
    const { id } = await context.params;
    const parsed = await parseBody(request, bodySchema);
    if ("response" in parsed) return parsed.response;

    const result = await setCheckedIn(id, parsed.data.checkedIn);
    if (!result.ok) return jsonError(result.error, result.status);
    return NextResponse.json({
      ok: true,
      checkedInAt: result.booking.checkedInAt?.toISOString() ?? null,
    });
  });
}
