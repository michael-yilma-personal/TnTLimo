import Link from "next/link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { ADMIN_SESSION_COOKIE, isAdminSessionValue } from "@/lib/admin/auth";
import { signManageToken } from "@/lib/booking/manageToken";
import type { Booking } from "@/lib/booking/schema";
import { getTenant } from "@/lib/tenant";
import { tourPayloadOf } from "@/lib/tours/booking";
import { TOURS_CONFIG } from "@/lib/tours/config";
import { loadManifest, visibleDepartures, type ManifestDeparture } from "@/lib/tours/manifest";
import { describeGuests, formatCents } from "@/lib/tours/pricing";
import {
  addDays,
  formatDateLong,
  formatDateShort,
  formatTime12,
  isValidDateString,
  todayInZone,
} from "@/lib/tours/time";
import ManifestBookingCard, {
  type ManifestBooking,
} from "@/components/tours/admin/ManifestBookingCard";
import ManifestDatePicker from "@/components/tours/admin/ManifestDatePicker";
import { adminButton, adminButtonPrimary, sourceLabel } from "@/components/tours/admin/shared";

export const dynamic = "force-dynamic";

interface PageProps {
  searchParams: Promise<{ date?: string; moved?: string; to?: string; cancelled?: string }>;
}

function toCard(booking: Booking, departure: ManifestDeparture): ManifestBooking {
  const payload = tourPayloadOf(booking);
  const { product } = departure;
  return {
    id: booking.id,
    confirmationCode: booking.confirmationCode,
    name: `${booking.customerFirstName} ${booking.customerLastName}`.trim(),
    phone: booking.customerPhone,
    email: booking.customerEmail,
    guests: describeGuests(product, booking.ticketCounts, booking.guestCount ?? 0),
    pickup: payload.pickupAddress ?? "",
    dropoff: product.askDropoff ? (payload.dropoffAddress ?? "") : null,
    notes: payload.notes ?? "",
    paid: formatCents(booking.totalCents),
    paidOutside: payload.paidOutsideSystem === true,
    source: sourceLabel(booking.source),
    reference: payload.externalReference ?? "",
    outsideArea: payload.pickupOutsideArea === true,
    checkedIn: booking.checkedInAt !== null,
    hasPayment: Boolean(booking.stripePaymentIntentId || booking.stripeSessionId),
    emailSent: booking.confirmationEmailSentAt !== null,
    manageHref: `/booking/${booking.confirmationCode}?t=${encodeURIComponent(signManageToken(booking.id))}`,
    productCode: product.code,
    date: booking.departureDate ?? "",
    time: booking.departureTime ?? departure.time,
    times: product.times.map((t) => t.start),
  };
}

export default async function TourManifestPage({ searchParams }: PageProps) {
  const authCookie = (await cookies()).get(ADMIN_SESSION_COOKIE)?.value;
  if (!(await isAdminSessionValue(authCookie))) {
    redirect("/admin/login");
  }

  const tenant = getTenant();
  const params = await searchParams;
  const today = todayInZone(new Date(), tenant.timezone);
  const date = isValidDateString(params.date) ? params.date : today;

  const all = await loadManifest(date);
  const departures = visibleDepartures(all);
  const shownProducts = new Set(departures.map((d) => d.product.code));
  const emptyProducts = TOURS_CONFIG.products.filter((p) => !shownProducts.has(p.code));

  const totalGuests = all.reduce((n, d) => n + d.confirmedGuests, 0);
  const checkedIn = all.reduce((n, d) => n + d.checkedInGuests, 0);
  const dayLabel = date === today ? "Today" : date === addDays(today, 1) ? "Tomorrow" : null;

  return (
    <div className="space-y-5">
      {/* Day header + navigation */}
      <section className="space-y-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-stone-500">
            Manifest{dayLabel ? ` · ${dayLabel}` : ""}
          </p>
          <h2 className="font-display text-2xl font-semibold text-stone-900">
            {formatDateLong(date)}
          </h2>
          <p className="mt-1 text-sm text-stone-600" data-testid="manifest-summary">
            {totalGuests === 0
              ? "No guests booked."
              : `${totalGuests} ${totalGuests === 1 ? "guest" : "guests"} · ${checkedIn} checked in`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link href={`/admin/tours?date=${addDays(date, -1)}`} className={adminButton} aria-label="Previous day">
            ← Prev
          </Link>
          <Link href="/admin/tours" className={date === today ? adminButtonPrimary : adminButton}>
            Today
          </Link>
          <Link href={`/admin/tours?date=${addDays(date, 1)}`} className={adminButton} aria-label="Next day">
            Next →
          </Link>
          <ManifestDatePicker date={date} />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link href={`/admin/tours/print?date=${date}`} className={adminButton}>
            Print view
          </Link>
          <Link href={`/admin/tours/new?date=${date}`} className={adminButton}>
            + New booking
          </Link>
        </div>
      </section>

      {/* Result of the last action (the booking itself has left this list) */}
      {params.moved && isValidDateString(params.to) && (
        <p className="rounded-xl border border-green-300 bg-green-50 px-4 py-3 text-sm text-green-900" role="status">
          {params.moved} moved to {formatDateShort(params.to)}.{" "}
          {params.to !== date && (
            <Link href={`/admin/tours?date=${params.to}`} className="font-semibold underline">
              View that day
            </Link>
          )}
        </p>
      )}
      {params.cancelled && (
        <p className="rounded-xl border border-stone-300 bg-stone-100 px-4 py-3 text-sm text-stone-800" role="status">
          {params.cancelled} was cancelled without a refund. Its seats are free again.
        </p>
      )}

      {/* Departures */}
      {departures.map((departure) => {
        const key = `${departure.product.code}-${departure.time}`;
        const { slot } = departure;
        const closed = slot.reason === "closed";
        const full = slot.reason === "sold-out";
        return (
          <section key={key} data-testid={`departure-${key}`} className="space-y-3">
            <header className="rounded-2xl bg-stone-900 px-4 py-3 text-stone-100">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="font-display text-lg font-semibold leading-snug">
                    {departure.product.name}
                  </h3>
                  <p className="text-sm text-stone-300">{formatTime12(departure.time)}</p>
                </div>
                <div className="shrink-0 text-right">
                  <p
                    data-testid={`seats-${key}`}
                    className="font-display text-2xl font-semibold tabular-nums text-amber-300"
                  >
                    {slot.seatsTaken} / {slot.capacity}
                  </p>
                  <p className="text-[11px] uppercase tracking-wider text-stone-400">seats used</p>
                </div>
              </div>
              <div className="mt-2 flex flex-wrap gap-2 text-xs font-semibold">
                {closed && <span className="rounded-full bg-red-200 px-2.5 py-1 text-red-900">Closed</span>}
                {full && <span className="rounded-full bg-amber-200 px-2.5 py-1 text-amber-900">Full</span>}
                {slot.reason === "vehicle-in-use" && (
                  <span className="rounded-full bg-stone-600 px-2.5 py-1 text-stone-100">
                    Vehicle in use on another booking
                  </span>
                )}
                {departure.heldSeats > 0 && (
                  <span className="rounded-full bg-stone-700 px-2.5 py-1 text-stone-100">
                    {departure.heldSeats} held in checkout
                  </span>
                )}
                {departure.confirmedGuests > 0 && (
                  <span className="rounded-full bg-stone-700 px-2.5 py-1 text-stone-100">
                    {departure.checkedInGuests} of {departure.confirmedGuests} checked in
                  </span>
                )}
              </div>
            </header>

            {departure.bookings.length === 0 ? (
              <p className="rounded-2xl border border-dashed border-stone-300 bg-white px-4 py-6 text-center text-sm text-stone-500">
                No bookings on this departure.
              </p>
            ) : (
              <div className="grid gap-3 lg:grid-cols-2">
                {departure.bookings.map((booking) => (
                  <ManifestBookingCard key={booking.id} booking={toCard(booking, departure)} />
                ))}
              </div>
            )}
          </section>
        );
      })}

      {emptyProducts.length > 0 && (
        <p className="text-sm text-stone-500">
          No bookings: {emptyProducts.map((p) => p.name).join(", ")}.
        </p>
      )}
    </div>
  );
}
