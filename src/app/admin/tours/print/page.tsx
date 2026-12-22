import Link from "next/link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { ADMIN_SESSION_COOKIE, isAdminSessionValue } from "@/lib/admin/auth";
import { getTenant } from "@/lib/tenant";
import { tourPayloadOf } from "@/lib/tours/booking";
import { loadManifest } from "@/lib/tours/manifest";
import { describeGuests } from "@/lib/tours/pricing";
import { formatDateLong, formatTime12, isValidDateString, todayInZone } from "@/lib/tours/time";
import PrintButton from "@/components/tours/admin/PrintButton";
import { adminButton } from "@/components/tours/admin/shared";

export const dynamic = "force-dynamic";

interface PageProps {
  searchParams: Promise<{ date?: string }>;
}

/**
 * Paper manifest: black on white, one tick box per booking, nothing that
 * needs a screen. The admin header and the buttons are hidden when printing.
 */
export default async function TourManifestPrintPage({ searchParams }: PageProps) {
  const authCookie = (await cookies()).get(ADMIN_SESSION_COOKIE)?.value;
  if (!(await isAdminSessionValue(authCookie))) {
    redirect("/admin/login");
  }

  const tenant = getTenant();
  const params = await searchParams;
  const date = isValidDateString(params.date) ? params.date : todayInZone(new Date(), tenant.timezone);
  const departures = (await loadManifest(date)).filter((d) => d.bookings.length > 0);
  const totalGuests = departures.reduce((n, d) => n + d.confirmedGuests, 0);

  return (
    <div className="bg-white text-black">
      <div className="mb-5 flex flex-wrap items-center gap-2 print:hidden">
        <PrintButton />
        <Link href={`/admin/tours?date=${date}`} className={adminButton}>
          ← Back to manifest
        </Link>
      </div>

      <header className="border-b-2 border-black pb-2">
        <h2 className="text-xl font-bold">
          {tenant.shortName} manifest · {formatDateLong(date)}
        </h2>
        <p className="text-sm">
          {totalGuests} {totalGuests === 1 ? "guest" : "guests"} on {departures.length}{" "}
          {departures.length === 1 ? "departure" : "departures"}
        </p>
      </header>

      {departures.length === 0 && <p className="mt-6 text-base">No bookings for this date.</p>}

      {departures.map((d) => (
        <section key={`${d.product.code}-${d.time}`} className="mt-5 break-inside-avoid">
          <h3 className="text-base font-bold">
            {d.product.name} · {formatTime12(d.time)} · {d.confirmedGuests} of {d.slot.capacity}{" "}
            seats
          </h3>
          <ul className="mt-1 border-t border-black">
            {d.bookings.map((b) => {
              const p = tourPayloadOf(b);
              return (
                <li
                  key={b.id}
                  className="flex gap-3 border-b border-neutral-400 py-2 text-sm leading-snug break-inside-avoid"
                >
                  <span
                    aria-hidden="true"
                    className="mt-0.5 inline-block h-5 w-5 shrink-0 border-2 border-black"
                  />
                  <div className="min-w-0 flex-1">
                    <p>
                      <span className="font-bold">
                        {b.customerFirstName} {b.customerLastName}
                      </span>{" "}
                      · {describeGuests(d.product, b.ticketCounts, b.guestCount ?? 0)} ·{" "}
                      {b.customerPhone}
                    </p>
                    <p>
                      Pickup: {p.pickupAddress || "Not provided"}
                      {p.pickupOutsideArea ? " (outside usual area)" : ""}
                    </p>
                    {d.product.askDropoff && p.dropoffAddress && <p>Drop-off: {p.dropoffAddress}</p>}
                    {p.notes && <p>Notes: {p.notes}</p>}
                  </div>
                  <span className="shrink-0 font-mono text-xs">{b.confirmationCode}</span>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
