import Link from "next/link";
import { cookies } from "next/headers";
import type { ReactNode } from "react";
import AdminLogoutButton from "@/components/booking/AdminLogoutButton";
import { getTenant } from "@/lib/tenant";
import { ADMIN_SESSION_COOKIE, isAdminSessionValue } from "@/lib/admin/auth";

const tenant = getTenant();

export const metadata = {
  title: `Operator dashboard · ${tenant.shortName}`,
  robots: { index: false, follow: false, nocache: true },
};

export default async function AdminLayout({ children }: { children: ReactNode }) {
  const authCookie = (await cookies()).get(ADMIN_SESSION_COOKIE)?.value;
  const isAuthenticated = await isAdminSessionValue(authCookie);

  return (
    <div className="min-h-screen bg-stone-50 text-stone-900 print:bg-white">
      {/* Hidden on paper so the printed manifest is just the guest list. */}
      <header className="bg-stone-900 text-stone-100 print:hidden">
        <div className="max-w-6xl mx-auto px-5 sm:px-8 py-4 flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-stone-400">
              Operator dashboard
            </p>
            <h1 className="font-display text-lg font-semibold">{tenant.name}</h1>
          </div>
          <nav className="flex flex-wrap items-center gap-x-1 gap-y-1 text-sm">
            <NavLink href="/admin/tours">Tours</NavLink>
            <NavLink href="/admin/tours/calendar">Calendar</NavLink>
            <NavLink href="/admin/tours/new">New booking</NavLink>
            <NavLink href="/admin/bookings">Bookings</NavLink>
            <a
              href={tenant.siteUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-11 items-center px-2 text-stone-300 hover:text-amber-300 transition-colors"
            >
              ↗ Public site
            </a>
            {isAuthenticated ? <AdminLogoutButton /> : null}
          </nav>
        </div>
      </header>
      <main className="max-w-6xl mx-auto px-5 sm:px-8 py-8 print:max-w-none print:p-0">{children}</main>
    </div>
  );
}

/** Nav link with a phone-sized tap target. */
function NavLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link
      href={href}
      className="inline-flex min-h-11 items-center rounded-lg px-2 font-medium hover:text-amber-300 transition-colors"
    >
      {children}
    </Link>
  );
}
