import type { Booking } from "@/lib/booking/schema";
import type { Tenant } from "@/lib/tenant";
import { describeBooking, customerDetailRows } from "@/lib/booking/describeBooking";
import { getTourProduct, type TourProduct } from "@/lib/tours/config";
import { formatDateLong, formatTime12 } from "@/lib/tours/time";
import { escapeHtml, formatMoney } from "../shared";

/**
 * Building blocks shared by every tour email (confirmation, reminder, moved,
 * review request). Kept next to the templates so they all look the same.
 */

/** A label/value row where the value is ALREADY html-escaped by the caller. */
export interface RenderRow {
  label: string;
  value: string;
}

export function detailTable(rows: RenderRow[]): string {
  const body = rows
    .map((r, i) => {
      const border = i === 0 ? "" : "border-top: 1px solid #e4ddd2;";
      return `<tr><td style="padding: 12px 16px; color: #7a7268; font-size: 13px; vertical-align: top; ${border}">${escapeHtml(r.label)}</td><td style="padding: 12px 16px; font-weight: 600; text-align: right; ${border}">${r.value}</td></tr>`;
    })
    .join("");
  return `
    <table style="width: 100%; border-collapse: collapse; margin: 20px 0; background: white; border-radius: 12px; overflow: hidden; border: 1px solid #e4ddd2;">
      ${body}
    </table>
  `;
}

export function sectionHeading(text: string): string {
  return `<p style="font-size: 13px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; color: #7a7268; margin: 24px 0 0;">${escapeHtml(text)}</p>`;
}

export function button(href: string, label: string, tenant: Tenant): string {
  return `
    <div style="text-align: center; margin: 28px 0;">
      <a href="${href}" style="display: inline-block; background: ${tenant.brandColor}; color: #0c0b0a; padding: 14px 28px; border-radius: 999px; text-decoration: none; font-weight: 600;">${escapeHtml(label)}</a>
    </div>
  `;
}

/** Highlighted box, used for the pickup window. */
export function callout(html: string): string {
  return `
    <table style="width: 100%; border-collapse: collapse; margin: 20px 0; background: #faf5e9; border-radius: 12px; border: 1px solid #e8dcc0;">
      <tr><td style="padding: 16px; font-size: 14px; line-height: 1.6; color: #5c5346;">${html}</td></tr>
    </table>
  `;
}

export function contactLine(tenant: Tenant): string {
  return `
    <p style="color: #7a7268; font-size: 14px; line-height: 1.6;">
      Questions any time: <a href="mailto:${escapeHtml(tenant.supportEmail)}" style="color: ${tenant.brandColor};">${escapeHtml(tenant.supportEmail)}</a> ·
      <a href="${escapeHtml(tenant.supportPhone.href)}" style="color: ${tenant.brandColor};">${escapeHtml(tenant.supportPhone.display)}</a>
    </p>
  `;
}

export function tourProductFor(booking: Booking): TourProduct | null {
  return getTourProduct(booking.productCode);
}

/** "Friday, January 15, 2027 at 8:00 AM" in the tenant's own wall-clock time. */
export function tourWhen(booking: Booking): string {
  if (!booking.departureDate || !booking.departureTime) return "";
  return `${formatDateLong(booking.departureDate)} at ${formatTime12(booking.departureTime)}`;
}

/** The at-a-glance facts at the top of a tour email. */
export function tourSummaryTable(booking: Booking, tenant: Tenant, paidLabel = "Total paid"): string {
  return detailTable([
    { label: "Confirmation", value: escapeHtml(booking.confirmationCode) },
    { label: "Tour", value: escapeHtml(booking.serviceLabel) },
    { label: "When", value: escapeHtml(tourWhen(booking)) },
    { label: paidLabel, value: formatMoney(booking.totalCents, tenant.currency) },
  ]);
}

export function tourDetailTable(booking: Booking, audience: "customer" | "operator"): string {
  const rows = audience === "customer" ? customerDetailRows(booking) : describeBooking(booking);
  return detailTable(rows.map((r) => ({ label: r.label, value: escapeHtml(r.value) })));
}

/** Pickup window + return info, in the highlighted box. */
export function pickupCallout(product: TourProduct | null, tenant: Tenant): string {
  if (!product) return "";
  const lines = [
    `<p style="margin: 0;"><strong>Pickup:</strong> ${escapeHtml(product.pickupWindowText)}</p>`,
  ];
  if (product.returnInfoText) {
    lines.push(`<p style="margin: 8px 0 0;">${escapeHtml(product.returnInfoText)}</p>`);
  }
  lines.push(
    `<p style="margin: 8px 0 0;">Running late or need to reach us on the day? Call <a href="${escapeHtml(tenant.supportPhone.href)}" style="color: ${tenant.brandColor}; font-weight: 600;">${escapeHtml(tenant.supportPhone.display)}</a>.</p>`
  );
  return callout(lines.join(""));
}

export function whatToKnowList(product: TourProduct | null): string {
  if (!product || product.whatToKnow.length === 0) return "";
  const items = product.whatToKnow
    .map((item) => `<li style="margin: 0 0 6px;">${escapeHtml(item)}</li>`)
    .join("");
  return `
    ${sectionHeading("Good to know")}
    <ul style="font-size: 14px; line-height: 1.6; color: #3d3833; padding-left: 20px; margin: 12px 0 0;">${items}</ul>
  `;
}

export function cancellationPolicy(tenant: Tenant): string {
  return `
    <p style="color: #7a7268; font-size: 14px; line-height: 1.6;">
      <strong>Cancellation:</strong> cancel for a full refund up to <strong>${tenant.cancellationWindowHours} hours before departure</strong>
      using the button above. After that the booking is non-refundable. Need to change the date? Reply to this email or call us and we'll move it for you.
    </p>
  `;
}
