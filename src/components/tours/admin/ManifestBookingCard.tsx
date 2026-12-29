"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import AdminCancelButton from "@/components/booking/AdminCancelButton";
import AdminResendEmailButton from "@/components/booking/AdminResendEmailButton";
import { formatDateShort, formatTime12 } from "@/lib/tours/time";
import {
  adminButton,
  adminButtonDanger,
  adminButtonPrimary,
  adminInput,
  adminLabel,
  fetchAdminSlots,
  postJson,
  slotStatusText,
  telHref,
  type AdminSlot,
} from "./shared";

/**
 * Serializable view of one booking on the manifest. The server page builds
 * this from the Drizzle row so nothing but plain fields crosses to the client.
 */
export interface ManifestBooking {
  id: string;
  confirmationCode: string;
  name: string;
  phone: string;
  email: string;
  /** "2 adults, 1 child" */
  guests: string;
  pickup: string;
  /** null when the product has no drop-off question. */
  dropoff: string | null;
  notes: string;
  /** "$252.90" */
  paid: string;
  paidOutside: boolean;
  source: string;
  reference: string;
  outsideArea: boolean;
  checkedIn: boolean;
  /** True when Stripe holds a payment that "Cancel + refund" can refund. */
  hasPayment: boolean;
  emailSent: boolean;
  manageHref: string;
  productCode: string;
  date: string;
  time: string;
  /** Every start time the product offers (for the move dialog). */
  times: string[];
}

type Panel = "none" | "move" | "cancel";

export default function ManifestBookingCard({ booking }: { booking: ManifestBooking }) {
  const router = useRouter();
  const b = booking;
  const [checkedIn, setCheckedIn] = useState(b.checkedIn);
  const [checkInBusy, setCheckInBusy] = useState(false);
  const [checkInError, setCheckInError] = useState<string | null>(null);
  const [panel, setPanel] = useState<Panel>("none");

  async function toggleCheckIn() {
    const next = !checkedIn;
    setCheckInBusy(true);
    setCheckInError(null);
    setCheckedIn(next); // optimistic: the driver is standing at a hotel door
    const res = await postJson(
      `/api/admin/tours/bookings/${encodeURIComponent(b.id)}/check-in`,
      { checkedIn: next }
    );
    setCheckInBusy(false);
    if (!res.ok) {
      if (res.status === 401) {
        router.push("/admin/login");
        return;
      }
      setCheckedIn(!next);
      setCheckInError(res.data.error ?? "Could not save. Try again.");
      return;
    }
    router.refresh();
  }

  return (
    <article
      data-testid={`booking-${b.confirmationCode}`}
      className={`rounded-2xl border bg-white p-4 shadow-sm ${
        checkedIn ? "border-green-300" : "border-stone-200"
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-lg font-semibold leading-snug text-stone-900 break-words">{b.name}</h3>
          <p className="mt-0.5 text-sm font-medium text-stone-700">{b.guests}</p>
        </div>
        <span className="shrink-0 rounded-full bg-stone-100 px-2.5 py-1 font-mono text-xs text-stone-700">
          {b.confirmationCode}
        </span>
      </div>

      <a
        href={telHref(b.phone)}
        className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-xl border border-stone-300 px-4 py-2 text-base font-semibold text-amber-800 hover:border-amber-500"
      >
        <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z" />
        </svg>
        {b.phone}
      </a>

      <dl className="mt-3 space-y-2 text-sm">
        <Fact label="Pickup">
          {b.pickup || "Not provided"}
          {b.outsideArea && (
            <span className="ml-2 inline-flex rounded-full bg-orange-100 px-2 py-0.5 text-xs font-semibold text-orange-800">
              Outside usual pickup area
            </span>
          )}
        </Fact>
        {b.dropoff !== null && <Fact label="Drop-off">{b.dropoff || "Same as pickup"}</Fact>}
        {b.notes && <Fact label="Notes">{b.notes}</Fact>}
        <Fact label="Paid">
          {b.paid}
          {b.paidOutside && <span className="text-stone-500"> · outside our system</span>}
          <span className="text-stone-500"> · {b.source}</span>
          {b.reference && <span className="text-stone-500"> · ref {b.reference}</span>}
        </Fact>
      </dl>

      <button
        type="button"
        data-testid={`checkin-${b.confirmationCode}`}
        aria-pressed={checkedIn}
        onClick={toggleCheckIn}
        disabled={checkInBusy}
        className={`mt-4 flex min-h-14 w-full items-center justify-center gap-2 rounded-xl border-2 px-4 py-3 text-base font-semibold transition-colors cursor-pointer disabled:opacity-70 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
          checkedIn
            ? "border-green-600 bg-green-600 text-white hover:bg-green-700"
            : "border-stone-900 bg-white text-stone-900 hover:bg-stone-100"
        }`}
      >
        {checkedIn ? "✓ Checked in (tap to undo)" : "Check in"}
      </button>
      {checkInError && (
        <p className="mt-2 text-sm text-red-700" role="alert">
          {checkInError}
        </p>
      )}

      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          data-testid={`move-${b.confirmationCode}`}
          aria-expanded={panel === "move"}
          onClick={() => setPanel(panel === "move" ? "none" : "move")}
          className={adminButton}
        >
          Move
        </button>
        <button
          type="button"
          data-testid={`cancel-norefund-${b.confirmationCode}`}
          aria-expanded={panel === "cancel"}
          onClick={() => setPanel(panel === "cancel" ? "none" : "cancel")}
          className={adminButtonDanger}
        >
          Cancel without refund
        </button>
        {b.hasPayment && (
          <AdminCancelButton
            bookingId={b.id}
            confirmationCode={b.confirmationCode}
            total={b.paid}
            size="lg"
          />
        )}
        {b.email && (
          <AdminResendEmailButton
            bookingId={b.id}
            variant={b.emailSent ? "resend" : "retry"}
            size="lg"
          />
        )}
        <Link href={b.manageHref} target="_blank" rel="noreferrer" className={adminButton}>
          Customer page ↗
        </Link>
      </div>

      {panel === "move" && <MovePanel booking={b} onClose={() => setPanel("none")} />}
      {panel === "cancel" && <CancelPanel booking={b} onClose={() => setPanel("none")} />}
    </article>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-3">
      <dt className="w-16 shrink-0 text-xs font-semibold uppercase tracking-wider text-stone-500 pt-0.5">
        {label}
      </dt>
      <dd className="min-w-0 flex-1 text-stone-900 break-words">{children}</dd>
    </div>
  );
}

/* ── Move to another date / start time ─────────────────────────────────── */

function MovePanel({ booking, onClose }: { booking: ManifestBooking; onClose: () => void }) {
  const router = useRouter();
  const b = booking;
  const [date, setDate] = useState(b.date);
  const [time, setTime] = useState(b.time);
  const [override, setOverride] = useState(false);
  const [notify, setNotify] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [slots, setSlots] = useState<{ key: string; slots: AdminSlot[] | null } | null>(null);

  // Show what is free on the chosen date before the operator commits.
  useEffect(() => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
    let cancelled = false;
    const key = `${b.productCode}:${date}`;
    fetchAdminSlots(b.productCode, date).then((result) => {
      if (!cancelled) setSlots({ key, slots: result });
    });
    return () => {
      cancelled = true;
    };
  }, [b.productCode, date]);

  const current = slots?.key === `${b.productCode}:${date}` ? slots.slots : null;
  const slot = current?.find((s) => s.time === time) ?? null;
  const unchanged = date === b.date && time === b.time;

  async function submit() {
    setBusy(true);
    setError(null);
    const res = await postJson<{ departureDate?: string }>(
      `/api/admin/tours/bookings/${encodeURIComponent(b.id)}/move`,
      { date, time, overrideCapacity: override, notifyCustomer: notify }
    );
    if (!res.ok) {
      if (res.status === 401) {
        router.push("/admin/login");
        return;
      }
      setBusy(false);
      setError(res.data.error ?? "Could not move this booking.");
      return;
    }
    // Stay on this day's manifest; the page shows a banner linking to the new day.
    router.replace(
      `/admin/tours?date=${b.date}&moved=${encodeURIComponent(b.confirmationCode)}&to=${date}`
    );
    router.refresh();
    onClose();
  }

  return (
    <div className="mt-3 rounded-xl border border-amber-300 bg-amber-50 p-4" role="group" aria-label="Move booking">
      <p className="text-sm font-semibold text-stone-900">Move {b.confirmationCode}</p>
      <p className="mt-0.5 text-xs text-stone-600">
        Now: {formatDateShort(b.date)} at {formatTime12(b.time)}
      </p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <div>
          <label className={adminLabel} htmlFor={`move-date-${b.id}`}>
            New date
          </label>
          <input
            id={`move-date-${b.id}`}
            data-testid="move-date"
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className={adminInput}
          />
        </div>
        <div>
          <label className={adminLabel} htmlFor={`move-time-${b.id}`}>
            Start time
          </label>
          <select
            id={`move-time-${b.id}`}
            data-testid="move-time"
            value={time}
            onChange={(e) => setTime(e.target.value)}
            className={adminInput}
          >
            {b.times.map((t) => (
              <option key={t} value={t}>
                {formatTime12(t)}
              </option>
            ))}
          </select>
        </div>
      </div>

      {!unchanged && slot && (
        <p
          className={`mt-2 text-sm font-medium ${slot.available ? "text-green-800" : "text-red-700"}`}
        >
          {slotStatusText(slot)}
        </p>
      )}

      <label className="mt-3 flex min-h-11 items-center gap-3 text-sm text-stone-800 cursor-pointer">
        <input
          type="checkbox"
          checked={notify}
          onChange={(e) => setNotify(e.target.checked)}
          className="h-5 w-5 rounded border-stone-400"
        />
        Email the customer the new details
      </label>
      <label className="flex min-h-11 items-center gap-3 text-sm text-stone-800 cursor-pointer">
        <input
          type="checkbox"
          data-testid="move-override"
          checked={override}
          onChange={(e) => setOverride(e.target.checked)}
          className="h-5 w-5 rounded border-stone-400"
        />
        Override capacity (move even if it is full or closed)
      </label>

      {error && (
        <p data-testid="move-error" className="mt-2 text-sm font-medium text-red-700" role="alert">
          {error}
        </p>
      )}

      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          data-testid="move-submit"
          onClick={submit}
          disabled={busy || unchanged || !date}
          className={adminButtonPrimary}
        >
          {busy ? "Moving…" : "Move booking"}
        </button>
        <button type="button" onClick={onClose} disabled={busy} className={adminButton}>
          Close
        </button>
      </div>
    </div>
  );
}

/* ── Cancel without refund ─────────────────────────────────────────────── */

function CancelPanel({ booking, onClose }: { booking: ManifestBooking; onClose: () => void }) {
  const router = useRouter();
  const b = booking;
  const [reason, setReason] = useState("");
  const [notify, setNotify] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    if (reason.trim().length < 3) {
      setError("Please type a short reason.");
      return;
    }
    setBusy(true);
    setError(null);
    const res = await postJson(
      `/api/admin/tours/bookings/${encodeURIComponent(b.id)}/cancel-no-refund`,
      { reason, notifyCustomer: notify }
    );
    if (!res.ok) {
      if (res.status === 401) {
        router.push("/admin/login");
        return;
      }
      setBusy(false);
      setError(res.data.error ?? "Could not cancel this booking.");
      return;
    }
    // The booking leaves the manifest; the page shows a banner saying so.
    router.replace(
      `/admin/tours?date=${b.date}&cancelled=${encodeURIComponent(b.confirmationCode)}`
    );
    router.refresh();
    onClose();
  }

  return (
    <div
      className="mt-3 rounded-xl border border-red-200 bg-red-50 p-4"
      role="group"
      aria-label="Cancel without refund"
    >
      <p className="text-sm font-semibold text-stone-900">
        Cancel {b.confirmationCode} without refund
      </p>
      <p className="mt-0.5 text-xs text-stone-600">
        No money moves and the seats are freed straight away. Use for a no-show, a late
        cancellation, or a booking paid outside this system.
      </p>
      <label className={`${adminLabel} mt-3`} htmlFor={`cancel-reason-${b.id}`}>
        Reason (required)
      </label>
      <input
        id={`cancel-reason-${b.id}`}
        data-testid="cancel-reason"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        placeholder="e.g. No-show at pickup"
        maxLength={400}
        className={adminInput}
      />
      {b.email && (
        <label className="mt-2 flex min-h-11 items-center gap-3 text-sm text-stone-800 cursor-pointer">
          <input
            type="checkbox"
            checked={notify}
            onChange={(e) => setNotify(e.target.checked)}
            className="h-5 w-5 rounded border-stone-400"
          />
          Email the customer that it was cancelled
        </label>
      )}
      {error && (
        <p className="mt-2 text-sm font-medium text-red-700" role="alert">
          {error}
        </p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          data-testid="cancel-norefund-submit"
          onClick={submit}
          disabled={busy}
          className="inline-flex min-h-11 items-center justify-center rounded-xl border border-red-600 bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-50 cursor-pointer"
        >
          {busy ? "Cancelling…" : "Cancel booking, no refund"}
        </button>
        <button type="button" onClick={onClose} disabled={busy} className={adminButton}>
          Keep booking
        </button>
      </div>
    </div>
  );
}
