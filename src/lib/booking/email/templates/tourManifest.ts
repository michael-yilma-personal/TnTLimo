import type { Tenant } from "@/lib/tenant";
import type { ManifestDeparture } from "@/lib/tours/manifest";
import type { Ride } from "@/lib/booking/rides";
import { describeBooking } from "@/lib/booking/describeBooking";
import { VEHICLES } from "@/lib/pricing/engine";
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

/** Next-day guest list and transportation rides, emailed to the operator each afternoon. */
export function renderTourManifestEmail(args: {
  tenant: Tenant;
  date: string;
  departures: ManifestDeparture[];
  rides: Ride[];
}): SimpleEmail {
  const { tenant, date, departures, rides } = args;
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

  const guestText = `${totalGuests} ${totalGuests === 1 ? "guest" : "guests"}`;
  const rideText = `${rides.length} ${rides.length === 1 ? "ride" : "rides"}`;
  const summary = [
    withGuests.length > 0
      ? `${guestText} on ${withGuests.length} ${withGuests.length === 1 ? "tour departure" : "tour departures"}`
      : "no tour bookings",
    rides.length > 0 ? `${rideText} (transportation)` : "no transportation rides",
  ].join(", ");

  const body = `
    <p style="font-size: 16px; line-height: 1.6;">
      Tomorrow, <strong>${escapeHtml(formatDateLong(date))}</strong>: ${summary}.
    </p>
    ${sections}
    ${ridesSection(rides, tenant)}
    ${button(adminUrl, "Open the manifest", tenant)}
  `;

  const counts = [withGuests.length > 0 ? guestText : "", rides.length > 0 ? rideText : ""].filter(Boolean);
  return {
    subject: `[Manifest] ${formatDateLong(date)} · ${counts.join(" · ") || "no bookings"}`,
    html: emailShell({ tenant, body }),
  };
}

const RIDE_TIME_LABELS: Record<Ride["kind"], string> = {
  pickup: "Pickup",
  arrival: "Flight lands",
  departure: "Flight departs",
};

/** Transportation rides, earliest first. Empty string when there are none. */
function ridesSection(rides: Ride[], tenant: Tenant): string {
  if (rides.length === 0) return "";
  const rows = rides
    .map(({ booking: b, time, kind, isReturn }) => {
      const p = (b.payload ?? {}) as Record<string, unknown>;
      const facts = new Map(describeBooking(b).map((r) => [r.label, r.value]));
      const fact = (label: string) => facts.get(label) || "Not provided";
      const airport = fact("Airport");
      const hotel = facts.get("Hotel / address");
      // A round trip has one address; which end it is depends on the leg.
      const pickup = hotel ? (isReturn ? hotel : airport) : fact("Pickup");
      const dropoff = hotel ? (isReturn ? airport : hotel) : facts.get("Drop-off");

      const lines: [string, string | undefined][] = [
        ["Pickup", pickup],
        ["Drop-off", dropoff],
        // The booking form only asks for the arriving flight's number.
        ["Flight", b.serviceCode === "airport-transfer" && !isReturn ? `${fact("Airline")} ${fact("Flight #")}` : undefined],
        ["Meet & greet", kind === "arrival" ? facts.get("Meet & greet") : undefined],
        ["Hours", facts.get("Hours booked")],
        ["Planned stops", facts.get("Planned stops / notes")],
        ["Extra stop", facts.get("Extra stop") === "No" ? undefined : facts.get("Extra stop")],
        ["Vehicle", VEHICLES.find((v) => v.id === p.vehicleId)?.name ?? "Not provided"],
        ["Passengers", fact("Passengers")],
        ["Luggage", fact("Luggage")],
        ["Child seats", facts.get("Child seats") === "None" ? undefined : facts.get("Child seats")],
        ["Notes", facts.get("Notes")],
      ];
      const html = [
        `<strong>${RIDE_TIME_LABELS[kind]} ${escapeHtml(formatTime12(time))}</strong>${isReturn ? " · return trip" : ""}`,
        `<strong>${escapeHtml(`${b.customerFirstName.trim()} ${b.customerLastName}`.trim())}</strong> · <a href="tel:${escapeHtml(b.customerPhone.replace(/[^\d+]/g, ""))}" style="color: ${tenant.brandColor};">${escapeHtml(b.customerPhone)}</a>`,
        ...lines.flatMap(([label, value]) => (value ? [`${escapeHtml(label)}: ${escapeHtml(value)}`] : [])),
        `<span style="color: #7a7268;">${escapeHtml(b.confirmationCode)} · ${escapeHtml(b.serviceLabel)} · ${formatCents(b.totalCents)}</span>`,
      ];
      return `<tr><td style="padding: 12px 16px; border-top: 1px solid #e4ddd2; font-size: 14px; line-height: 1.6;">${html.join("<br>")}</td></tr>`;
    })
    .join("");
  const flightNote = rides.some((r) => r.kind === "departure")
    ? `<p style="font-size: 13px; color: #7a7268; margin: 8px 0 0;">"Flight departs" is the flight time the customer entered, not a pickup time. Agree the pickup time with them.</p>`
    : "";
  return `
    ${sectionHeading(`Transportation · ${rides.length} ${rides.length === 1 ? "ride" : "rides"}`)}
    ${flightNote}
    <table style="width: 100%; border-collapse: collapse; margin: 12px 0 20px; background: white; border-radius: 12px; overflow: hidden; border: 1px solid #e4ddd2;">
      ${rows}
    </table>
  `;
}
