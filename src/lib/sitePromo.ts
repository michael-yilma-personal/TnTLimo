/**
 * Site-wide promotion shown in the top banner and beside the Best of LA
 * booking button.
 *
 * This constant is the single source for the promo. The website banner reads
 * it directly, and the `promo_codes` row that tour checkout validates against
 * is seeded from it (see the seed in `drizzle/` and `src/lib/tours/promo.ts`),
 * so the code, the percentage and the product restriction cannot drift apart.
 *
 * The discount is applied by our own checkout (`/tours/book`). While the
 * `NEXT_PUBLIC_TOUR_CHECKOUT=peek` rollback switch is in use, the same code
 * must also exist in Peek.
 *
 * To end the promotion: set `enabled` to false here (hides the banner and
 * stops pre-filling the code) and set the row inactive in `promo_codes`.
 */
export const SITE_PROMO = {
  enabled: true as boolean,
  code: "DIRECT10",
  percentOff: 10,
  /** Product codes (config/tours.json) the promo applies to. */
  productCodes: ["best-of-la"] as readonly string[],
  tourName: "Best of LA group tour",
};
