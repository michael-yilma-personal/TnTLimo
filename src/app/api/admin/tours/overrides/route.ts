import { NextResponse } from "next/server";
import { z } from "zod";
import { setDepartureOverride } from "@/lib/tours/admin";
import { isValidDateString, isValidTimeString } from "@/lib/tours/time";
import { guarded, jsonError, parseBody, requireAdmin } from "../_shared";

export const runtime = "nodejs";

const bodySchema = z.object({
  productCode: z.string().min(1),
  date: z.string().refine(isValidDateString, "Invalid date"),
  /** "HH:MM", or null for the whole day. */
  time: z.string().refine(isValidTimeString, "Invalid start time").nullable(),
  closed: z.boolean(),
  /** null = back to the product's normal capacity. */
  capacity: z.number().int().min(0).max(500).nullable(),
  note: z.string().trim().max(300).nullable().optional(),
});

/**
 * POST /api/admin/tours/overrides — close or reopen a date (or one start
 * time) and change how many seats a departure has.
 */
export async function POST(request: Request) {
  const denied = await requireAdmin(request);
  if (denied) return denied;

  return guarded("overrides", async () => {
    const parsed = await parseBody(request, bodySchema);
    if ("response" in parsed) return parsed.response;

    const result = await setDepartureOverride(parsed.data);
    if (!result.ok) return jsonError(result.error, result.status);
    return NextResponse.json({ ok: true });
  });
}
