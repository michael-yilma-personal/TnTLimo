import type { Booking } from "@/lib/booking/schema";
import type { Tenant } from "@/lib/tenant";
import { emailShell, escapeHtml } from "../shared";
import type { ConfirmationEmail } from "./confirmation";
import {
  button,
  cancellationPolicy,
  contactLine,
  detailTable,
  pickupCallout,
  sectionHeading,
  tourDetailTable,
  tourProductFor,
  tourSummaryTable,
  tourWhen,
  whatToKnowList,
} from "./tourShared";

/** Confirmation for a booking made through our own tour checkout. */
export function renderTourConfirmationEmail(args: {
  booking: Booking;
  tenant: Tenant;
  manageUrl: string;
}): ConfirmationEmail {
  const { booking, tenant, manageUrl } = args;
  const product = tourProductFor(booking);
  const customerName = `${booking.customerFirstName} ${booking.customerLastName}`.trim();
  const paidOutside =
    (booking.payload as { paidOutsideSystem?: boolean } | null)?.paidOutsideSystem === true;
  const summary = tourSummaryTable(booking, tenant, paidOutside ? "Total" : "Total paid");

  const customerBody = `
    <p style="font-size: 16px;">Hi ${escapeHtml(booking.customerFirstName)},</p>
    <p style="font-size: 16px; line-height: 1.6;">You're booked. Here are your details:</p>
    ${summary}
    ${pickupCallout(product, tenant)}
    ${sectionHeading("Your booking")}
    ${tourDetailTable(booking, "customer")}
    ${sectionHeading("Booked by")}
    ${detailTable([
      { label: "Name", value: escapeHtml(customerName) },
      { label: "Email", value: escapeHtml(booking.customerEmail) },
      { label: "Phone", value: escapeHtml(booking.customerPhone) },
    ])}
    ${whatToKnowList(product)}
    ${button(manageUrl, "Manage your booking", tenant)}
    ${cancellationPolicy(tenant)}
    ${contactLine(tenant)}
  `;

  const internalBody = `
    <p style="font-size: 16px;">New tour booking from ${escapeHtml(customerName)}</p>
    <p style="font-size: 14px; color: #7a7268;">${escapeHtml(booking.customerEmail)} · ${escapeHtml(booking.customerPhone)}</p>
    ${summary}
    ${sectionHeading("Booking details")}
    ${tourDetailTable(booking, "operator")}
    ${button(`${tenant.siteUrl}/admin/tours?date=${booking.departureDate ?? ""}`, "Open the manifest", tenant)}
  `;

  return {
    subject: `Booking confirmed · ${booking.serviceLabel} · ${booking.confirmationCode}`,
    html: emailShell({ tenant, body: customerBody }),
    internalSubject: `[New tour booking] ${booking.confirmationCode} · ${booking.serviceLabel} · ${tourWhen(booking)} · ${customerName}`,
    internalHtml: emailShell({ tenant, body: internalBody }),
  };
}
