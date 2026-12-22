import { SITE_PROMO } from "./sitePromo";

/**
 * Where the site's tour "Book" buttons send people.
 *
 * ONE switch moves every button: the env var `NEXT_PUBLIC_TOUR_CHECKOUT`.
 *
 *   • `peek` (the default — also used when the variable is unset or holds
 *     anything else): buttons open Peek's hosted checkout in a new tab,
 *     exactly as the site has always worked.
 *   • `site`: buttons go to our own checkout at `/tours/book`, in the same tab.
 *
 * Going live is setting it to `site` and redeploying; rolling back is setting
 * it to `peek` and redeploying. Nothing else changes.
 *
 * `NEXT_PUBLIC_*` values are inlined into the browser bundle at BUILD time, so
 * a change only takes effect after a redeploy, and the variable has to be read
 * as the literal `process.env.NEXT_PUBLIC_TOUR_CHECKOUT` below.
 */

/** Peek.com hosted checkout — no API key required for link-out booking. Kept for rollback. */
export const PEEK_BOOKING_URL =
  "https://book.peek.com/s/2f3c6fda-91a8-49c1-ac9d-dbc5206f4122/PBdA" as const;

export type TourCheckoutMode = "peek" | "site";

export function parseTourCheckoutMode(value: string | undefined | null): TourCheckoutMode {
  return value?.trim().toLowerCase() === "site" ? "site" : "peek";
}

export const TOUR_CHECKOUT_MODE: TourCheckoutMode = parseTourCheckoutMode(
  process.env.NEXT_PUBLIC_TOUR_CHECKOUT
);

export const IS_SITE_TOUR_CHECKOUT = TOUR_CHECKOUT_MODE === "site";

/** Our own tour checkout. With no `product` it shows the three-card picker. */
export const TOUR_BOOKING_PATH = "/tours/book";

/**
 * Product codes, as in `config/tours.json`. Repeated here as literals (rather
 * than imported from the tours config) so that the header and every marketing
 * page don't pull the config validator into their bundles just to build a
 * link. `siteBooking.test.ts` fails if these drift from the config.
 */
export const TOUR_PRODUCTS = {
  bestOfLa: "best-of-la",
  privateTour: "private-tour",
  universal: "universal-transport",
} as const;

export type TourProductCode = (typeof TOUR_PRODUCTS)[keyof typeof TOUR_PRODUCTS];

/** Marketing page → the product it sells. */
const PRODUCT_BY_PATH: Record<string, TourProductCode> = {
  "/los-angeles-hollywood-tour-from-anaheim": TOUR_PRODUCTS.bestOfLa,
  "/private-los-angeles-tour": TOUR_PRODUCTS.privateTour,
  "/universal-studios-transportation-anaheim": TOUR_PRODUCTS.universal,
};

/**
 * The product a page is about, or null for pages that sell all of them (home,
 * and anything else). Used by the header and the mobile sticky bar, which are
 * shared across pages: on a product page their button books that product; on
 * every other page it opens the picker.
 */
export function tourProductForPath(pathname: string | null | undefined): TourProductCode | null {
  if (!pathname) return null;
  const clean = pathname.replace(/\/+$/, "") || "/";
  return PRODUCT_BY_PATH[clean] ?? null;
}

/** The part of the site promo the link builder needs. */
export interface TourLinkPromo {
  enabled: boolean;
  code: string;
  productCodes: readonly string[];
}

/**
 * Pure link builder — the mode is a parameter so both modes can be tested.
 *
 *   peek → always the Peek URL (Peek has one page for every product).
 *   site → `/tours/book?product=<code>`, plus `&promo=<code>` when the promo
 *          is running and applies to that product (so the discount is filled
 *          in for the customer). No product → the picker, `/tours/book`.
 */
export function buildTourBookingHref(
  mode: TourCheckoutMode,
  productCode?: string | null,
  promo: TourLinkPromo | null = SITE_PROMO
): string {
  if (mode === "peek") return PEEK_BOOKING_URL;
  if (!productCode) return TOUR_BOOKING_PATH;

  const params = new URLSearchParams({ product: productCode });
  if (promo && promo.enabled && promo.code && promo.productCodes.includes(productCode)) {
    params.set("promo", promo.code);
  }
  return `${TOUR_BOOKING_PATH}?${params.toString()}`;
}

export interface TourBookingHrefOptions {
  /** Set false to leave the promo code off the link. Default: include it when it applies. */
  promo?: boolean;
}

/**
 * The href for a tour "Book" button, following `NEXT_PUBLIC_TOUR_CHECKOUT`.
 * Pass the product the button is for, or nothing for a generic "Book a Tour".
 */
export function tourBookingHref(
  productCode?: string | null,
  opts: TourBookingHrefOptions = {}
): string {
  return buildTourBookingHref(
    TOUR_CHECKOUT_MODE,
    productCode,
    opts.promo === false ? null : SITE_PROMO
  );
}

export interface TourBookingLinkProps {
  href: string;
  /** Peek opens in a new tab; our own checkout stays in the same tab. */
  target?: "_blank";
  rel?: "noopener noreferrer";
  /** True when the link leaves the site (Peek). */
  external: boolean;
}

export function buildTourBookingLinkProps(
  mode: TourCheckoutMode,
  productCode?: string | null,
  promo: TourLinkPromo | null = SITE_PROMO
): TourBookingLinkProps {
  const href = buildTourBookingHref(mode, productCode, promo);
  return mode === "peek"
    ? { href, target: "_blank", rel: "noopener noreferrer", external: true }
    : { href, external: false };
}

/**
 * Everything a tour "Book" link needs, for either mode. Spread `href`,
 * `target` and `rel` onto the `<a>` / `<Link>`:
 *
 *   const book = tourBookingLinkProps("best-of-la");
 *   <Link href={book.href} target={book.target} rel={book.rel}>Book</Link>
 */
export function tourBookingLinkProps(
  productCode?: string | null,
  opts: TourBookingHrefOptions = {}
): TourBookingLinkProps {
  return buildTourBookingLinkProps(
    TOUR_CHECKOUT_MODE,
    productCode,
    opts.promo === false ? null : SITE_PROMO
  );
}
