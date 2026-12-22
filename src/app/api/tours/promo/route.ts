import { NextResponse } from "next/server";
import { z } from "zod";
import { getTourProduct } from "@/lib/tours/config";
import { priceSelection, totalsFor } from "@/lib/tours/pricing";
import { validatePromoCode } from "@/lib/tours/promo";
import { clientIp, rateLimit } from "@/lib/tours/rateLimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z.object({
  code: z.string().trim().min(1).max(40),
  productCode: z.string().min(1),
  tickets: z.record(z.string(), z.number().int().min(0).max(99)).optional(),
  guests: z.number().int().min(1).max(99).optional(),
});

/**
 * POST /api/tours/promo — check a promo code for the live price summary.
 *
 * Returns the discount for the current selection, or a friendly error. This is
 * for display only: the booking API validates the code again when it charges.
 */
export async function POST(request: Request) {
  const limit = rateLimit(`promo:${clientIp(request)}`, { limit: 20, windowMs: 60_000 });
  if (!limit.allowed) {
    return NextResponse.json(
      { valid: false, error: "Too many tries. Please wait a minute and try again." },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } }
    );
  }

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ valid: false, error: "Enter a promo code." }, { status: 400 });
  }
  const { code, productCode, tickets, guests } = parsed.data;
  const product = getTourProduct(productCode);
  if (!product) {
    return NextResponse.json({ valid: false, error: "Unknown tour." }, { status: 400 });
  }

  try {
    const promo = await validatePromoCode(code, product.code);
    if (!promo.ok) {
      // 200 on purpose: a wrong code is a normal answer, not a failed request.
      return NextResponse.json({ valid: false, error: promo.message });
    }
    const priced = priceSelection(product, { tickets, guests });
    const totals = priced.ok ? totalsFor(priced.subtotalCents, promo.percentOff) : null;
    return NextResponse.json({
      valid: true,
      code: promo.code,
      percentOff: promo.percentOff,
      subtotalCents: totals?.subtotalCents ?? null,
      discountCents: totals?.discountCents ?? null,
      totalCents: totals?.totalCents ?? null,
    });
  } catch (err) {
    console.error("[tours/promo] failed:", err);
    return NextResponse.json(
      { valid: false, error: "We couldn't check that code. Please try again." },
      { status: 500 }
    );
  }
}
