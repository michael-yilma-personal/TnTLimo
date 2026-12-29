import { NextResponse } from "next/server";
import { z } from "zod";
import { releaseHold } from "@/lib/tours/checkout";
import { clientIp, rateLimit } from "@/lib/tours/rateLimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 15;

const bodySchema = z.object({ holdToken: z.string().trim().min(1).max(300) });

/**
 * POST /api/tours/bookings/release — give back the seats of an unpaid attempt.
 *
 * The booking page calls this when the customer returns from Stripe without
 * paying, so their own held seats don't count against them while they change
 * the booking and try again. The token is the signed one returned by the
 * create call, so only the browser that made the hold can release it, and a
 * booking that was actually paid is never touched (see releaseHold).
 *
 * Always answers 200: there is nothing useful the page can do with a failure,
 * and the hold expires on its own anyway.
 */
export async function POST(request: Request) {
  const limit = rateLimit(`release:${clientIp(request)}`, { limit: 20, windowMs: 60_000 });
  if (!limit.allowed) {
    return NextResponse.json({ ok: false }, { status: 429 });
  }
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ ok: false }, { status: 400 });
  }
  try {
    await releaseHold(parsed.data.holdToken);
  } catch (err) {
    console.warn("[tours/release] could not release hold:", err);
  }
  return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
}
