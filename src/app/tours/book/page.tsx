import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import Header from "@/components/Header";
import Footer from "@/components/Footer";
import TourBookingFlow from "@/components/tours/TourBookingFlow";
import { IS_SITE_TOUR_CHECKOUT, PEEK_BOOKING_URL, buildTourBookingHref } from "@/lib/siteBooking";
import { TOURS_CONFIG, getTourProduct } from "@/lib/tours/config";
import { getTenant } from "@/lib/tenant";

const tenant = getTenant();

interface PageProps {
  searchParams: Promise<{ product?: string; promo?: string; cancelled?: string }>;
}

export async function generateMetadata({ searchParams }: PageProps): Promise<Metadata> {
  const { product: code } = await searchParams;
  const product = getTourProduct(code);
  return {
    title: product ? `Book ${product.name} · ${tenant.shortName}` : `Book a tour · ${tenant.shortName}`,
    description: product
      ? `Book the ${product.name} online with ${tenant.name}. Pick your date, pay securely, free cancellation up to ${tenant.cancellationWindowHours} hours before.`
      : `Book a Los Angeles tour or Universal Studios transportation online with ${tenant.name}.`,
    // A checkout page, not content: keep it out of search results.
    robots: { index: false, follow: true },
  };
}

/**
 * /tours/book                     → product picker (three cards)
 * /tours/book?product=<code>      → booking flow for that product
 * /tours/book?product=…&promo=…   → same, with the promo code pre-applied
 */
export default async function TourBookPage({ searchParams }: PageProps) {
  // While the switch is on "peek" (before go-live, or after a rollback) our
  // checkout is closed: anyone who lands here goes to Peek like every Book
  // button does, so seats are only ever sold in one place.
  if (!IS_SITE_TOUR_CHECKOUT) redirect(PEEK_BOOKING_URL);

  const { product: code, promo, cancelled } = await searchParams;
  const product = getTourProduct(code);

  return (
    <>
      <Header solid />
      <main className="bg-cream text-ink min-h-screen pt-20 md:pt-24">
        {product ? (
          <TourBookingFlow
            // Remount when switching product so no state leaks across tours.
            key={product.code}
            productCode={product.code}
            timezone={tenant.timezone}
            supportPhone={tenant.supportPhone}
            cancellationWindowHours={tenant.cancellationWindowHours}
            initialPromo={typeof promo === "string" ? promo.slice(0, 40) : undefined}
            cancelled={cancelled === "1"}
          />
        ) : (
          <ProductPicker unknown={Boolean(code)} />
        )}
      </main>
      <Footer />
    </>
  );
}

function ProductPicker({ unknown }: { unknown: boolean }) {
  return (
    <div className="max-w-5xl mx-auto px-5 sm:px-8 pt-6 pb-20">
      <p className="text-xs font-semibold uppercase tracking-[0.18em] text-gold">Book online</p>
      <h1 className="mt-2 font-display text-3xl sm:text-4xl font-semibold text-ink leading-tight">
        What would you like to book?
      </h1>
      <p className="mt-3 max-w-2xl font-sans text-sm sm:text-base text-muted leading-relaxed">
        Pick a tour, choose your date and pay securely. Free cancellation up to{" "}
        {tenant.cancellationWindowHours} hours before departure.
      </p>
      {unknown && (
        <p className="mt-4 rounded-2xl border border-gold/50 bg-gold/10 px-5 py-3 text-sm text-ink" role="status">
          We couldn&apos;t find that tour. Please choose one below.
        </p>
      )}

      <ul className="mt-8 grid gap-5 md:grid-cols-3">
        {TOURS_CONFIG.products.map((product) => (
          <li key={product.code}>
            <Link
              // Always our own checkout (this page IS our checkout), with the
              // promo code attached where one applies.
              href={buildTourBookingHref("site", product.code)}
              data-testid={`pick-${product.code}`}
              className="group flex h-full flex-col rounded-3xl border border-border bg-white p-6 shadow-[0_4px_16px_-6px_rgba(12,11,10,0.10)] transition hover:border-gold focus:outline-none focus-visible:ring-2 focus-visible:ring-gold"
            >
              <h2 className="font-display text-2xl font-semibold text-ink leading-tight">
                {product.name}
              </h2>
              <p className="mt-2 flex-1 font-sans text-sm text-muted leading-relaxed">
                {product.summary}
              </p>
              <p className="mt-4 font-sans text-sm font-semibold text-ink">{product.priceFromText}</p>
              <span className="mt-4 inline-flex items-center justify-center gap-2 rounded-full bg-ink px-6 py-3 text-sm font-semibold text-white transition group-hover:bg-charcoal">
                Check dates
                <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5} aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M17 8l4 4m0 0l-4 4m4-4H3" />
                </svg>
              </span>
            </Link>
          </li>
        ))}
      </ul>

      <p className="mt-10 font-sans text-sm text-muted">
        Looking for an airport transfer or a private ride?{" "}
        <Link href="/transportation/book" className="font-semibold text-gold-dark hover:underline">
          Book transportation
        </Link>
        . Group larger than 12?{" "}
        <Link href={TOURS_CONFIG.customQuotePath} className="font-semibold text-gold-dark hover:underline">
          Request a quote
        </Link>{" "}
        or call{" "}
        <a href={tenant.supportPhone.href} className="font-semibold text-gold-dark hover:underline">
          {tenant.supportPhone.display}
        </a>
        .
      </p>
    </div>
  );
}
