import { and, eq, sql } from "drizzle-orm";
import { db } from "@/lib/booking/db";
import { promoCodes } from "@/lib/booking/schema";
import { getTenant } from "@/lib/tenant";
import { checkPromo, normalizePromoCode, type PromoCheck } from "./pricing";

/**
 * Promo codes, database side. The rules (active, dates, product, redemption
 * cap) are the pure `checkPromo` in pricing.ts; this file only reads and
 * updates the `promo_codes` table.
 */

export async function validatePromoCode(
  rawCode: string,
  productCode: string,
  now: Date = new Date()
): Promise<PromoCheck> {
  const code = normalizePromoCode(rawCode);
  if (!code || code.length > 40) {
    return { ok: false, message: "That promo code isn't valid." };
  }
  const [row] = await db
    .select()
    .from(promoCodes)
    .where(and(eq(promoCodes.tenantId, getTenant().slug), eq(promoCodes.code, code)))
    .limit(1);
  return checkPromo(row ?? null, { productCode, now });
}

/**
 * Count one use of a promo. Called once, when the Stripe webhook (or an
 * operator) moves a booking to `confirmed` — never when a checkout merely
 * starts, so abandoned checkouts don't use up a limited code.
 */
export async function redeemPromo(rawCode: string): Promise<void> {
  const code = normalizePromoCode(rawCode);
  await db
    .update(promoCodes)
    .set({ timesRedeemed: sql`${promoCodes.timesRedeemed} + 1`, updatedAt: new Date() })
    .where(and(eq(promoCodes.tenantId, getTenant().slug), eq(promoCodes.code, code)));
}
