"use client";

import { useEffect } from "react";

/**
 * After a tour booking is paid, forget the saved form and the hold token for
 * it (both live in sessionStorage — see TourBookingFlow). Without this, going
 * back to the booking page would show the old details and try to release a
 * hold that has already become a confirmed booking.
 */
export default function ClearTourDraft({ productCode }: { productCode: string }) {
  useEffect(() => {
    try {
      window.sessionStorage.removeItem(`tnt-tour-draft-v1:${productCode}`);
      window.sessionStorage.removeItem("tnt-tour-hold-v1");
    } catch {
      // Storage unavailable — nothing to clear.
    }
  }, [productCode]);
  return null;
}
