import Link from "next/link";
import PromoCodeButton from "@/components/PromoCodeButton";
import { IS_SITE_TOUR_CHECKOUT, tourBookingLinkProps } from "@/lib/siteBooking";
import { SITE_PROMO } from "@/lib/sitePromo";

/**
 * Promotion bar pinned above the header. The outer element holds its space in
 * the page; globals.css sets `--promo-h` whenever it is present, which moves
 * the fixed header and anchor offsets down to match.
 */
export default function PromoBanner() {
  if (!SITE_PROMO.enabled) return null;
  const { code, percentOff, tourName, productCodes } = SITE_PROMO;
  // The promo is for one tour, so "Book now" goes straight to it (with the
  // code already on the link when our own checkout is live).
  const book = tourBookingLinkProps(productCodes[0]);

  return (
    <div data-promo-banner className="h-(--promo-h)">
      <aside
        aria-label="Promotion"
        className="fixed inset-x-0 top-0 z-50 flex h-(--promo-h) items-center justify-between gap-2 bg-gold px-4 font-sans text-ink sm:px-8 lg:justify-center lg:gap-4"
      >
        <p className="min-w-0 text-xs leading-tight lg:text-sm">
          <strong className="block font-bold lg:inline">Book Direct &amp; Save {percentOff}%</strong>{" "}
          <span className="lg:hidden">{tourName}</span>
          <span className="hidden lg:inline">
            on our {tourName}.{" "}
            {IS_SITE_TOUR_CHECKOUT ? "Code applied automatically at checkout:" : "Use code at checkout:"}
          </span>
        </p>
        <div className="flex shrink-0 items-center gap-2">
          <PromoCodeButton code={code} />
          <Link
            href={book.href}
            target={book.target}
            rel={book.rel}
            className="max-[374px]:hidden whitespace-nowrap rounded-full bg-ink px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-charcoal focus:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2 focus-visible:ring-offset-gold"
          >
            Book now
          </Link>
        </div>
      </aside>
    </div>
  );
}
