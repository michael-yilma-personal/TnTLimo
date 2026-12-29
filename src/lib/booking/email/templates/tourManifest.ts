import type { Tenant } from "@/lib/tenant";
import type { ManifestDeparture } from "@/lib/tours/manifest";
import { tourPayloadOf } from "@/lib/tours/booking";
import { describeGuests, formatCents } from "@/lib/tours/pricing";
import { formatDateLong, formatTime12 } from "@/lib/tours/time";
import { emailShell, escapeHtml } from "../shared";
import { button, sectionHeading } from "./tourShared";
import type { SimpleEmail } from "./tourNotices";

const SOURCE_LABELS: Record<string, string> = {
  site: "Website",
  phone: "Phone",
  "peek-import": "Peek",
};

/** Next-day guest list, emailed to the operator each afternoon. */
export function renderTourManifestEmail(args: {
  tenant: Tenant;
  date: string;
  departures: ManifestDeparture[];
}): SimpleEmail {
  const { tenant, date, departures } = args;
  const withGuests = departures.filter((d) => d.bookings.length > 0);
  const totalGuests = withGuests.reduce((n, d) => n + d.confirmedGuests, 0);
  const adminUrl = `${tenant.siteUrl}/admin/tours?date=${date}`;

  const sections = withGuests
    .map((d) => {
      const rows = d.bookings
        .map((b) => {
          const p = tourPayloadOf(b);
          const name = `${b.customerFirstName} ${b.customerLastName}`.trim();
          const lines = [
            `<strong>${escapeHtml(name)}</strong> · ${escapeHtml(describeGuests(d.product, b.ticketCounts, b.guestCount ?? 0))}`,
            `<a href="tel:${escapeHtml(b.customerPhone.replace(/[^\d+]/g, ""))}" style="color: ${tenant.brandColor};">${escapeHtml(b.customerPhone)}</a>`,
            `Pickup: ${escapeHtml(p.pickupAddress || "Not provided")}${p.pickupOutsideArea ? " <em>(outside usual area)</em>" : ""}`,
          ];
          if (d.product.askDropoff && p.dropoffAddress) {
            lines.push(`Drop-off: ${escapeHtml(p.dropoffAddress)}`);
          }
          if (p.notes) lines.push(`Notes: ${escapeHtml(p.notes)}`);
          lines.push(
            `<span style="color: #7a7268;">${escapeHtml(b.confirmationCode)} · ${formatCents(b.totalCents)} · ${SOURCE_LABELS[b.source ?? "site"] ?? "Website"}</span>`
          );
          return `<tr><td style="padding: 12px 16px; border-top: 1px solid #e4ddd2; font-size: 14px; line-height: 1.6;">${lines.join("<br>")}</td></tr>`;
        })
        .join("");
      return `
        ${sectionHeading(`${d.product.name} · ${formatTime12(d.time)} · ${d.confirmedGuests} of ${d.slot.capacity} seats`)}
        <table style="width: 100%; border-collapse: collapse; margin: 12px 0 20px; background: white; border-radius: 12px; overflow: hidden; border: 1px solid #e4ddd2;">
          ${rows}
        </table>
      `;
    })
    .join("");

  const body =
    withGuests.length === 0
      ? `
        <p style="font-size: 16px; line-height: 1.6;">No tour bookings for <strong>${escapeHtml(formatDateLong(date))}</strong>.</p>
        ${button(adminUrl, "Open the manifest", tenant)}
      `
      : `
        <p style="font-size: 16px; line-height: 1.6;">
          Tomorrow, <strong>${escapeHtml(formatDateLong(date))}</strong>: ${totalGuests} ${totalGuests === 1 ? "guest" : "guests"}
          on ${withGuests.length} ${withGuests.length === 1 ? "departure" : "departures"}.
        </p>
        ${sections}
        ${button(adminUrl, "Open the manifest", tenant)}
      `;

  return {
    subject:
      withGuests.length === 0
        ? `[Manifest] ${formatDateLong(date)} · no bookings`
        : `[Manifest] ${formatDateLong(date)} · ${totalGuests} ${totalGuests === 1 ? "guest" : "guests"}`,
    html: emailShell({ tenant, body }),
  };
}
