import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { ADMIN_SESSION_COOKIE, isAdminSessionValue } from "@/lib/admin/auth";
import { getTenant } from "@/lib/tenant";
import { TOURS_CONFIG, getTourProduct } from "@/lib/tours/config";
import { isValidDateString, todayInZone } from "@/lib/tours/time";
import ManualBookingForm from "@/components/tours/admin/ManualBookingForm";

export const dynamic = "force-dynamic";

interface PageProps {
  searchParams: Promise<{ date?: string; product?: string }>;
}

export default async function NewTourBookingPage({ searchParams }: PageProps) {
  const authCookie = (await cookies()).get(ADMIN_SESSION_COOKIE)?.value;
  if (!(await isAdminSessionValue(authCookie))) {
    redirect("/admin/login");
  }

  const params = await searchParams;
  const today = todayInZone(new Date(), getTenant().timezone);
  const product = getTourProduct(params.product) ?? TOURS_CONFIG.products[0];

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <div>
        <p className="text-xs font-semibold uppercase tracking-wider text-stone-500">New booking</p>
        <h2 className="font-display text-2xl font-semibold text-stone-900">Enter a booking by hand</h2>
        <p className="mt-1 text-sm text-stone-600">
          For phone bookings, and for copying Peek bookings in. No card is charged; the booking is
          confirmed immediately and takes its seats on the manifest.
        </p>
      </div>
      <ManualBookingForm
        initialProductCode={product.code}
        initialDate={isValidDateString(params.date) ? params.date : today}
      />
    </div>
  );
}
