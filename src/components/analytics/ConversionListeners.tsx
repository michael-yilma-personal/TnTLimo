"use client";

import { useEffect } from "react";
import {
  trackPeekTourBookingClick,
  trackPhoneNumberClick,
  trackTourCheckoutStart,
} from "@/lib/analytics/conversions";
import {
  IS_SITE_TOUR_CHECKOUT,
  PEEK_BOOKING_URL,
  TOUR_BOOKING_PATH,
} from "@/lib/siteBooking";

/**
 * Site-wide click tracking for the two conversions that have no single owning
 * component.
 *
 * `tel:` links appear in Header (x3), Footer, MobileCTA, ContactSection, the
 * booking wizard and the booking-management pages — a dozen call sites using a
 * mix of `<a>` and `next/link`. One delegated listener covers all of them and
 * keeps future phone links tracked for free.
 *
 * Tour checkout is the same story: the "Book" link is rendered from a dozen
 * components. What a click on it means depends on the checkout switch
 * (`NEXT_PUBLIC_TOUR_CHECKOUT`, see siteBooking.ts):
 *
 *   • peek — an outbound click to Peek, reported as the Peek click conversion.
 *     It is a *secondary* action in Google Ads: an outbound click is intent,
 *     not revenue, and we don't want Smart Bidding chasing it.
 *   • site — a link into our own checkout at /tours/book, reported as a GA4
 *     `begin_checkout`. The Peek conversion does not fire; the real purchase
 *     is reported from /booking/success.
 *
 * Capture phase, so we run before anything calls `stopPropagation()`. `tel:`
 * hands off to the OS and Peek opens in a new tab, so the page stays alive and
 * the beacon has time to leave; the on-site link is a client-side navigation,
 * which keeps the page (and gtag's queue) alive too.
 */
export default function ConversionListeners() {
  useEffect(() => {
    function onClick(event: MouseEvent) {
      const target = event.target;
      if (!(target instanceof Element)) return;

      const anchor = target.closest("a[href]");
      if (!(anchor instanceof HTMLAnchorElement)) return;

      const href = anchor.getAttribute("href") ?? "";
      if (href.startsWith("tel:")) {
        trackPhoneNumberClick();
        return;
      }

      if (!IS_SITE_TOUR_CHECKOUT) {
        if (href.startsWith(PEEK_BOOKING_URL)) trackPeekTourBookingClick();
        return;
      }

      // Own checkout. Use the resolved URL rather than the raw attribute so a
      // configured base path (NEXT_PUBLIC_BASE_PATH) in front of /tours/book
      // doesn't hide the link.
      if (anchor.origin !== window.location.origin) return;
      const path = anchor.pathname.replace(/\/+$/, "");
      if (!path.endsWith(TOUR_BOOKING_PATH)) return;
      // A link to the checkout from inside the checkout (e.g. the picker's
      // cards, "choose another tour") is not a new start.
      if (window.location.pathname.replace(/\/+$/, "").endsWith(TOUR_BOOKING_PATH)) return;
      trackTourCheckoutStart(new URLSearchParams(anchor.search).get("product") || null);
    }

    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  return null;
}
