import Link from "next/link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { ADMIN_SESSION_COOKIE, isAdminSessionValue } from "@/lib/admin/auth";
import { db } from "@/lib/booking/db";
import { getTenant } from "@/lib/tenant";
import { dateAvailability, type OverrideRow } from "@/lib/tours/availability";
import { loadAvailabilityContext } from "@/lib/tours/availabilityDb";
import { TOURS_CONFIG, getTourProduct } from "@/lib/tours/config";
import { addDays, dateRange, formatDateShort, todayInZone } from "@/lib/tours/time";
import CalendarSlotRow, {
  CalendarDayToggle,
  type OverrideState,
} from "@/components/tours/admin/CalendarSlotRow";

export const dynamic = "force-dynamic";

/** How many days ahead the operator calendar shows. */
const DAYS_AHEAD = 60;

interface PageProps {
  searchParams: Promise<{ product?: string }>;
}

function findOverride(
  overrides: readonly OverrideRow[],
  productCode: string,
  date: string,
  time: string | null
): OverrideState | null {
  const row = overrides.find(
    (o) => o.productCode === productCode && o.date === date && o.time === time
  );
  return row ? { closed: row.closed, capacity: row.capacity } : null;
}

export default async function TourCalendarPage({ searchParams }: PageProps) {
  const authCookie = (await cookies()).get(ADMIN_SESSION_COOKIE)?.value;
  if (!(await isAdminSessionValue(authCookie))) {
    redirect("/admin/login");
  }

  const tenant = getTenant();
  const params = await searchParams;
  const product = getTourProduct(params.product) ?? TOURS_CONFIG.products[0];
  const multiTime = product.times.length > 1;

  const now = new Date();
  const today = todayInZone(now, tenant.timezone);
  const from = today;
  const to = addDays(today, DAYS_AHEAD - 1);
  const ctx = await loadAvailabilityContext(db, from, to, now, { ignoreBookingWindow: true });

  const days = dateRange(from, to).map((date) => ({
    date,
    day: dateAvailability(product.code, date, ctx),
    dayOverride: findOverride(ctx.overrides, product.code, date, null),
  }));

  return (
    <div className="space-y-5">
      <div>
        <p className="text-xs font-semibold uppercase tracking-wider text-stone-500">
          Calendar · next {DAYS_AHEAD} days
        </p>
        <h2 className="font-display text-2xl font-semibold text-stone-900">{product.name}</h2>
        <p className="mt-1 text-sm text-stone-600">
          Seats used / capacity for each departure. Close a date to stop new bookings (existing
          bookings stay), or change how many seats it has.
        </p>
      </div>

      <nav className="flex flex-wrap gap-2" aria-label="Product">
        {TOURS_CONFIG.products.map((p) => {
          const active = p.code === product.code;
          return (
            <Link
              key={p.code}
              href={`/admin/tours/calendar?product=${p.code}`}
              data-testid={`cal-product-${p.code}`}
              aria-current={active ? "page" : undefined}
              className={`inline-flex min-h-11 items-center rounded-full border px-4 py-2 text-sm font-medium transition-colors ${
                active
                  ? "bg-stone-900 text-white border-stone-900"
                  : "bg-white text-stone-700 border-stone-300 hover:border-stone-500"
              }`}
            >
              {p.name}
            </Link>
          );
        })}
      </nav>

      <div className="space-y-3">
        {days.map(({ date, day, dayOverride }) => (
          <section
            key={date}
            data-testid={`cal-day-${product.code}-${date}`}
            className="rounded-2xl border border-stone-200 bg-white shadow-sm overflow-hidden"
          >
            <header className="flex flex-wrap items-center justify-between gap-2 bg-stone-100 px-4 py-2">
              <Link
                href={`/admin/tours?date=${date}`}
                className="inline-flex min-h-11 items-center text-sm font-semibold text-stone-900 underline-offset-2 hover:underline"
              >
                {formatDateShort(date)}
                {date === today ? " · Today" : ""}
                <span className="ml-2 text-xs font-normal text-stone-500">manifest →</span>
              </Link>
              {multiTime && (
                <CalendarDayToggle
                  productCode={product.code}
                  date={date}
                  dayOverride={dayOverride}
                />
              )}
            </header>
            {day.slots.map((slot) => (
              <CalendarSlotRow
                // The key includes the override state so a refreshed row
                // re-reads its capacity field from the server.
                key={`${slot.time}-${slot.capacity}-${slot.reason ?? "open"}`}
                slot={{
                  productCode: product.code,
                  date,
                  time: slot.time,
                  showTime: multiTime,
                  seatsTaken: slot.seatsTaken,
                  capacity: slot.capacity,
                  defaultCapacity: product.capacity,
                  reason: slot.reason,
                  slotOverride: findOverride(ctx.overrides, product.code, date, slot.time),
                  dayOverride,
                }}
              />
            ))}
          </section>
        ))}
      </div>
    </div>
  );
}
