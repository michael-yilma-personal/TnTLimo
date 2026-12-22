import { NextResponse } from "next/server";
import { createTourBookingSchema, firstIssue } from "@/lib/tours/booking";
import { createTourCheckout } from "@/lib/tours/checkout";
import { TOURS_CONFIG } from "@/lib/tours/config";

export const runtime = "nodejs";

/**
 * POST /api/tours/bookings/create
 *
 * Validates the form, recomputes the price on the server, holds the seats in a
 * locked transaction and returns a Stripe Checkout URL. The browser's idea of
 * the price is never used. Same error / diagnostic-id pattern as
 * `/api/bookings/create`.
 */
export async function POST(request: Request) {
  // Short id we surface to the client so a user-reported failure can be
  // correlated with the matching line in Netlify's function logs.
  const diagnosticId = Math.random().toString(36).slice(2, 8);

  try {
    const body = await request.json().catch(() => null);
    const parsed = createTourBookingSchema.safeParse(body);
    if (!parsed.success) {
      const error = firstIssue(parsed.error);
      console.warn(`[tours/bookings/create ${diagnosticId}] rejected: ${error}`);
      return NextResponse.json({ error, diagnosticId }, { status: 400 });
    }

    const result = await createTourCheckout(parsed.data);
    if (!result.ok) {
      console.warn(`[tours/bookings/create ${diagnosticId}] rejected: ${result.error}`);
      return NextResponse.json(
        {
          error: result.error,
          field: result.field,
          ...(result.customQuote ? { customQuoteUrl: TOURS_CONFIG.customQuotePath } : {}),
          diagnosticId,
        },
        { status: result.status }
      );
    }

    return NextResponse.json({
      bookingId: result.booking.id,
      confirmationCode: result.booking.confirmationCode,
      totalCents: result.booking.totalCents,
      checkoutUrl: result.checkoutUrl,
      holdToken: result.holdToken,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[tours/bookings/create ${diagnosticId}] unhandled error:`, err);
    return NextResponse.json(
      {
        error:
          "We couldn't start your booking. Please try again, or contact us if it keeps failing.",
        diagnosticId,
        // Surface message in non-prod so dev tab shows it; in prod it's omitted.
        ...(process.env.NODE_ENV !== "production" ? { detail: message } : {}),
      },
      { status: 500 }
    );
  }
}
