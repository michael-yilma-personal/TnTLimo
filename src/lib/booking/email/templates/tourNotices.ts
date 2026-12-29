import type { Booking } from "@/lib/booking/schema";
import type { Tenant } from "@/lib/tenant";
import { TOURS_CONFIG } from "@/lib/tours/config";
import { formatDateLong, formatTime12 } from "@/lib/tours/time";
import { emailShell, escapeHtml } from "../shared";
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

export interface SimpleEmail {
  subject: string;
  html: string;
}

/** Sent the afternoon before departure. */
export function renderTourReminderEmail(args: {
  booking: Booking;
  tenant: Tenant;
  manageUrl: string;
}): SimpleEmail {
  const { booking, tenant, manageUrl } = args;
  const product = tourProductFor(booking);
  const body = `
    <p style="font-size: 16px;">Hi ${escapeHtml(booking.customerFirstName)},</p>
    <p style="font-size: 16px; line-height: 1.6;">
      This is a reminder that your <strong>${escapeHtml(booking.serviceLabel)}</strong> is tomorrow,
      ${escapeHtml(tourWhen(booking))}.
    </p>
    ${pickupCallout(product, tenant)}
    ${sectionHeading("Your booking")}
    ${tourDetailTable(booking, "customer")}
    ${whatToKnowList(product)}
    ${button(manageUrl, "View your booking", tenant)}
    ${contactLine(tenant)}
  `;
  return {
    subject: `Tomorrow: ${booking.serviceLabel} · ${booking.confirmationCode}`,
    html: emailShell({ tenant, body }),
  };
}

/** Sent the evening after the tour. */
export function renderTourReviewRequestEmail(args: { booking: Booking; tenant: Tenant }): SimpleEmail {
  const { booking, tenant } = args;
  const body = `
    <p style="font-size: 16px;">Hi ${escapeHtml(booking.customerFirstName)},</p>
    <p style="font-size: 16px; line-height: 1.6;">
      Thank you for spending the day with us. We hope you enjoyed your ${escapeHtml(booking.serviceLabel)}.
    </p>
    <p style="font-size: 16px; line-height: 1.6;">
      We are a small local company, and a short review makes a real difference to us.
      It takes about a minute.
    </p>
    ${button(TOURS_CONFIG.reviewUrl, "Leave a review", tenant)}
    <p style="color: #7a7268; font-size: 14px; line-height: 1.6;">
      If anything wasn't right, please reply to this email and tell us first. We read every message.
    </p>
    ${contactLine(tenant)}
  `;
  return {
    subject: `How was your ${booking.serviceLabel}?`,
    html: emailShell({ tenant, body }),
  };
}

/** Sent when the operator moves a booking to another date or start time. */
export function renderTourMovedEmail(args: {
  booking: Booking;
  tenant: Tenant;
  manageUrl: string;
  previous: { date: string; time: string };
}): SimpleEmail {
  const { booking, tenant, manageUrl, previous } = args;
  const product = tourProductFor(booking);
  const was = `${formatDateLong(previous.date)} at ${formatTime12(previous.time)}`;
  const body = `
    <p style="font-size: 16px;">Hi ${escapeHtml(booking.customerFirstName)},</p>
    <p style="font-size: 16px; line-height: 1.6;">
      Your booking <strong>${escapeHtml(booking.confirmationCode)}</strong> has been moved. Here are the new details:
    </p>
    ${detailTable([
      { label: "New date and time", value: escapeHtml(tourWhen(booking)) },
      { label: "Was", value: `<span style="font-weight: 400; color: #7a7268; text-decoration: line-through;">${escapeHtml(was)}</span>` },
    ])}
    ${pickupCallout(product, tenant)}
    ${sectionHeading("Your booking")}
    ${tourSummaryTable(booking, tenant)}
    ${tourDetailTable(booking, "customer")}
    ${button(manageUrl, "Manage your booking", tenant)}
    ${cancellationPolicy(tenant)}
    <p style="color: #7a7268; font-size: 14px; line-height: 1.6;">
      If you didn't ask for this change, or the new time doesn't work, please call us.
    </p>
    ${contactLine(tenant)}
  `;
  return {
    subject: `Your booking has moved · ${booking.serviceLabel} · ${booking.confirmationCode}`,
    html: emailShell({ tenant, body }),
  };
}
