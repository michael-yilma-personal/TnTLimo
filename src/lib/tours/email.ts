import type { Booking } from "@/lib/booking/schema";
import { manageUrl, sendOne } from "@/lib/booking/email/send";
import {
  renderTourMovedEmail,
  renderTourReminderEmail,
  renderTourReviewRequestEmail,
} from "@/lib/booking/email/templates/tourNotices";
import { renderTourManifestEmail } from "@/lib/booking/email/templates/tourManifest";
import type { Ride } from "@/lib/booking/rides";
import { getTenant } from "@/lib/tenant";
import type { ManifestDeparture } from "./manifest";

/**
 * Tour emails other than the confirmation and cancellation (those go through
 * the shared `sendBookingConfirmation` / `sendBookingCancellation`, which are
 * tour-aware). Every send here is routed by `routeTourEmail`, so test bookings
 * never reach real inboxes.
 */

export async function sendTourReminder(booking: Booking): Promise<void> {
  const tenant = getTenant();
  const { subject, html } = renderTourReminderEmail({
    booking,
    tenant,
    manageUrl: manageUrl(booking, tenant.siteUrl),
  });
  await sendOne({
    from: tenant.fromEmail,
    to: booking.customerEmail,
    subject,
    html,
    replyTo: tenant.supportEmail,
    audience: "customer",
    bookingCode: booking.confirmationCode,
    tour: true,
  });
}

export async function sendTourReviewRequest(booking: Booking): Promise<void> {
  const tenant = getTenant();
  const { subject, html } = renderTourReviewRequestEmail({ booking, tenant });
  await sendOne({
    from: tenant.fromEmail,
    to: booking.customerEmail,
    subject,
    html,
    replyTo: tenant.supportEmail,
    audience: "customer",
    bookingCode: booking.confirmationCode,
    tour: true,
  });
}

export async function sendTourMoved(
  booking: Booking,
  previous: { date: string; time: string }
): Promise<void> {
  const tenant = getTenant();
  const { subject, html } = renderTourMovedEmail({
    booking,
    tenant,
    manageUrl: manageUrl(booking, tenant.siteUrl),
    previous,
  });
  await sendOne({
    from: tenant.fromEmail,
    to: booking.customerEmail,
    subject,
    html,
    replyTo: tenant.supportEmail,
    audience: "customer",
    bookingCode: booking.confirmationCode,
    tour: true,
  });
}

export async function sendTourManifest(
  date: string,
  departures: ManifestDeparture[],
  rides: Ride[]
): Promise<void> {
  const tenant = getTenant();
  const { subject, html } = renderTourManifestEmail({ tenant, date, departures, rides });
  await sendOne({
    from: tenant.fromEmail,
    to: tenant.supportEmail,
    subject,
    html,
    audience: "operator",
    bookingCode: `manifest-${date}`,
    tour: true,
  });
}
