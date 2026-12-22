"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { TOURS_CONFIG, getTourProduct } from "@/lib/tours/config";
import { formatCents, priceSelection } from "@/lib/tours/pricing";
import { formatDateShort, formatTime12 } from "@/lib/tours/time";
import {
  adminButton,
  adminButtonPrimary,
  adminInput,
  adminLabel,
  centsToDollarInput,
  fetchAdminSlots,
  parseDollarsToCents,
  postJson,
  slotStatusText,
  type AdminSlot,
} from "./shared";

/**
 * "New booking by hand": a phone booking, or a Peek booking copied in at
 * cutover. Same questions as the customer flow plus where it came from and
 * what was already paid. Nothing goes to Stripe.
 *
 * Built for entering many bookings in a row: after saving, "Enter another"
 * keeps the tour, date, start time and source.
 */

type Source = "phone" | "peek-import";

interface PersonFields {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  pickupAddress: string;
  dropoffAddress: string;
  notes: string;
  externalReference: string;
}

const EMPTY_PERSON: PersonFields = {
  firstName: "",
  lastName: "",
  email: "",
  phone: "",
  pickupAddress: "",
  dropoffAddress: "",
  notes: "",
  externalReference: "",
};

interface SavedBooking {
  confirmationCode: string;
  date: string;
  emailSent: boolean;
  name: string;
}

interface CreateResponse {
  ok?: boolean;
  confirmationCode?: string;
  departureDate?: string;
  emailSent?: boolean;
}

function defaultTickets(productCode: string): Record<string, number> {
  const product = getTourProduct(productCode);
  if (!product || product.pricing.mode !== "per-ticket") return {};
  const required = product.pricing.requiredTicket;
  return Object.fromEntries(
    product.pricing.tickets.map((t) => [t.id, t.id === required ? 1 : 0])
  );
}

export default function ManualBookingForm({
  initialProductCode,
  initialDate,
}: {
  initialProductCode: string;
  initialDate: string;
}) {
  const router = useRouter();
  const [productCode, setProductCode] = useState(initialProductCode);
  const [date, setDate] = useState(initialDate);
  const product = getTourProduct(productCode) ?? TOURS_CONFIG.products[0];
  const [time, setTime] = useState(product.times[0].start);
  const [tickets, setTickets] = useState<Record<string, number>>(() =>
    defaultTickets(initialProductCode)
  );
  const [guests, setGuests] = useState("2");
  const [person, setPerson] = useState<PersonFields>(EMPTY_PERSON);
  const [source, setSource] = useState<Source>("phone");
  const [amount, setAmount] = useState("");
  /** Once the operator types an amount we stop overwriting it with the list price. */
  const [amountEdited, setAmountEdited] = useState(false);
  const [overrideCapacity, setOverrideCapacity] = useState(false);
  const [sendEmail, setSendEmail] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<SavedBooking | null>(null);
  const [slots, setSlots] = useState<{ key: string; slots: AdminSlot[] | null } | null>(null);
  /** Bumped after each save so the seat count is fetched again. */
  const [refreshTick, setRefreshTick] = useState(0);

  const perTicket = product.pricing.mode === "per-ticket";
  const guestNumber = Number(guests);

  const priced = useMemo(
    () =>
      priceSelection(
        product,
        perTicket ? { tickets } : { guests: Number.isInteger(guestNumber) ? guestNumber : 0 }
      ),
    [product, perTicket, tickets, guestNumber]
  );
  const listCents = priced.ok ? priced.subtotalCents : null;
  const guestCount = priced.ok
    ? priced.guestCount
    : perTicket
      ? Object.values(tickets).reduce((n, v) => n + v, 0)
      : Number.isInteger(guestNumber)
        ? guestNumber
        : 0;
  // A group above the online limit is fine here (a quote agreed by phone);
  // the operator just has to type the amount.
  const customQuote = !priced.ok && priced.reason === "custom-quote" && !perTicket;
  const amountValue = amountEdited
    ? amount
    : listCents !== null
      ? centsToDollarInput(listCents)
      : "";

  const slotKey = `${product.code}:${date}:${refreshTick}`;
  useEffect(() => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
    let cancelled = false;
    fetchAdminSlots(product.code, date).then((result) => {
      if (!cancelled) setSlots({ key: slotKey, slots: result });
    });
    return () => {
      cancelled = true;
    };
  }, [product.code, date, slotKey]);
  const slot = (slots?.key === slotKey ? slots.slots : null)?.find((s) => s.time === time) ?? null;
  const wontFit = slot !== null && (!slot.available || guestCount > slot.seatsLeft);

  function changeProduct(code: string) {
    const next = getTourProduct(code);
    if (!next) return;
    setProductCode(code);
    setTime(next.times[0].start);
    setTickets(defaultTickets(code));
    setAmountEdited(false);
    setAmount("");
    setError(null);
  }

  function setField<K extends keyof PersonFields>(key: K, value: string) {
    setPerson((p) => ({ ...p, [key]: value }));
  }

  function setTicket(id: string, value: number) {
    setTickets((t) => ({ ...t, [id]: Math.max(0, Math.min(99, value)) }));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    if (!priced.ok && !customQuote) {
      setError(priced.message);
      return;
    }
    const amountCents = amountValue.trim() === "" ? null : parseDollarsToCents(amountValue);
    if (amountValue.trim() !== "" && amountCents === null) {
      setError("Amount paid must be a dollar amount, like 590 or 590.00.");
      return;
    }
    if (customQuote && amountCents === null) {
      setError("This group is larger than the online limit, so please type the amount agreed.");
      return;
    }

    setBusy(true);
    const res = await postJson<CreateResponse>("/api/admin/tours/bookings", {
      productCode: product.code,
      date,
      time,
      ...(perTicket ? { tickets } : { guests: guestNumber }),
      pickup: { address: person.pickupAddress },
      ...(product.askDropoff && person.dropoffAddress.trim()
        ? { dropoffAddress: person.dropoffAddress }
        : {}),
      ...(person.notes.trim() ? { notes: person.notes } : {}),
      customer: {
        firstName: person.firstName,
        lastName: person.lastName,
        email: person.email.trim(),
        phone: person.phone,
      },
      source,
      ...(amountCents !== null ? { amountPaidCents: amountCents } : {}),
      ...(person.externalReference.trim()
        ? { externalReference: person.externalReference }
        : {}),
      overrideCapacity,
      sendConfirmationEmail: sendEmail && person.email.trim() !== "",
    });
    setBusy(false);

    if (!res.ok || !res.data.confirmationCode) {
      if (res.status === 401) {
        router.push("/admin/login");
        return;
      }
      setError(res.data.error ?? "Could not save this booking.");
      return;
    }
    setSaved({
      confirmationCode: res.data.confirmationCode,
      date: res.data.departureDate ?? date,
      emailSent: res.data.emailSent === true,
      name: `${person.firstName} ${person.lastName}`.trim(),
    });
    setRefreshTick((n) => n + 1);
  }

  /** Keep tour, date, start time and source; clear everything about the guest. */
  function enterAnother() {
    setSaved(null);
    setPerson(EMPTY_PERSON);
    setTickets(defaultTickets(product.code));
    setGuests("2");
    setAmount("");
    setAmountEdited(false);
    setOverrideCapacity(false);
    setError(null);
  }

  if (saved) {
    return (
      <div
        data-testid="manual-success"
        className="rounded-2xl border border-green-300 bg-green-50 p-5"
        role="status"
      >
        <p className="text-sm font-semibold uppercase tracking-wider text-green-800">Booking saved</p>
        <p className="mt-1 font-display text-3xl font-semibold text-stone-900">
          {saved.confirmationCode}
        </p>
        <p className="mt-1 text-sm text-stone-700">
          {saved.name} · {product.name} · {formatDateShort(saved.date)}
        </p>
        <p className="mt-1 text-sm text-stone-600">
          {saved.emailSent
            ? "A confirmation email was sent to the customer."
            : "No email was sent to the customer."}
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" onClick={enterAnother} className={adminButtonPrimary}>
            Enter another
          </button>
          <Link href={`/admin/tours?date=${saved.date}`} className={adminButton}>
            View that day&apos;s manifest
          </Link>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-6" noValidate>
      {/* What and when */}
      <fieldset className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm space-y-4">
        <legend className="px-1 text-sm font-semibold text-stone-900">Tour</legend>
        <div>
          <label className={adminLabel} htmlFor="mb-product">
            Tour
          </label>
          <select
            id="mb-product"
            name="productCode"
            value={product.code}
            onChange={(e) => changeProduct(e.target.value)}
            className={adminInput}
          >
            {TOURS_CONFIG.products.map((p) => (
              <option key={p.code} value={p.code}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className={adminLabel} htmlFor="mb-date">
              Date
            </label>
            <input
              id="mb-date"
              name="date"
              type="date"
              required
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className={adminInput}
            />
          </div>
          <div>
            <label className={adminLabel} htmlFor="mb-time">
              Start time
            </label>
            <select
              id="mb-time"
              name="time"
              value={time}
              onChange={(e) => setTime(e.target.value)}
              className={adminInput}
            >
              {product.times.map((t) => (
                <option key={t.start} value={t.start}>
                  {formatTime12(t.start)}
                </option>
              ))}
            </select>
          </div>
        </div>
        {slot && (
          <p
            data-testid="manual-seats"
            className={`text-sm font-medium ${wontFit ? "text-red-700" : "text-green-800"}`}
          >
            {slotStatusText(slot)}
            {wontFit && slot.available ? ` — not enough for ${guestCount}` : ""}
            {wontFit ? ". Tick “Override capacity” below to book anyway." : ""}
          </p>
        )}
      </fieldset>

      {/* Who is coming */}
      <fieldset className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm space-y-4">
        <legend className="px-1 text-sm font-semibold text-stone-900">Guests</legend>
        {product.pricing.mode === "per-ticket" ? (
          <div className="space-y-3">
            {product.pricing.tickets.map((ticket) => (
              <div key={ticket.id} className="flex items-center justify-between gap-3">
                <label htmlFor={`mb-ticket-${ticket.id}`} className="min-w-0">
                  <span className="block text-base font-medium text-stone-900">{ticket.label}</span>
                  <span className="block text-xs text-stone-500">
                    {ticket.note ? `${ticket.note} · ` : ""}
                    {ticket.priceCents === 0 ? "Free" : formatCents(ticket.priceCents)}
                  </span>
                </label>
                <Stepper
                  id={`mb-ticket-${ticket.id}`}
                  name={`ticket-${ticket.id}`}
                  value={tickets[ticket.id] ?? 0}
                  onChange={(v) => setTicket(ticket.id, v)}
                  label={ticket.label}
                />
              </div>
            ))}
          </div>
        ) : (
          <div className="flex items-center justify-between gap-3">
            <label htmlFor="mb-guests" className="min-w-0">
              <span className="block text-base font-medium text-stone-900">Number of guests</span>
              <span className="block text-xs text-stone-500">One price for the whole group</span>
            </label>
            <Stepper
              id="mb-guests"
              name="guests"
              value={Number.isInteger(guestNumber) ? guestNumber : 0}
              onChange={(v) => setGuests(String(Math.max(1, Math.min(99, v))))}
              label="Guests"
            />
          </div>
        )}
        <p className="text-sm text-stone-600">
          {listCents !== null
            ? `List price: ${formatCents(listCents)}`
            : customQuote
              ? "Larger than the online limit: type the amount agreed below."
              : !priced.ok
                ? priced.message
                : ""}
        </p>
      </fieldset>

      {/* Pickup */}
      <fieldset className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm space-y-4">
        <legend className="px-1 text-sm font-semibold text-stone-900">Pickup</legend>
        <div>
          <label className={adminLabel} htmlFor="mb-pickup">
            {product.pickupLabel}
          </label>
          <input
            id="mb-pickup"
            name="pickupAddress"
            required
            value={person.pickupAddress}
            onChange={(e) => setField("pickupAddress", e.target.value)}
            placeholder="Hotel name or address"
            autoComplete="off"
            className={adminInput}
          />
        </div>
        {product.askDropoff && (
          <div>
            <label className={adminLabel} htmlFor="mb-dropoff">
              Drop-off, if different
            </label>
            <input
              id="mb-dropoff"
              name="dropoffAddress"
              value={person.dropoffAddress}
              onChange={(e) => setField("dropoffAddress", e.target.value)}
              placeholder="Leave empty if same as pickup"
              autoComplete="off"
              className={adminInput}
            />
          </div>
        )}
      </fieldset>

      {/* Contact */}
      <fieldset className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm space-y-4">
        <legend className="px-1 text-sm font-semibold text-stone-900">Contact</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className={adminLabel} htmlFor="mb-first">
              First name
            </label>
            <input
              id="mb-first"
              name="firstName"
              required
              value={person.firstName}
              onChange={(e) => setField("firstName", e.target.value)}
              autoComplete="off"
              className={adminInput}
            />
          </div>
          <div>
            <label className={adminLabel} htmlFor="mb-last">
              Last name
            </label>
            <input
              id="mb-last"
              name="lastName"
              required
              value={person.lastName}
              onChange={(e) => setField("lastName", e.target.value)}
              autoComplete="off"
              className={adminInput}
            />
          </div>
          <div>
            <label className={adminLabel} htmlFor="mb-phone">
              Phone
            </label>
            <input
              id="mb-phone"
              name="phone"
              type="tel"
              inputMode="tel"
              required
              value={person.phone}
              onChange={(e) => setField("phone", e.target.value)}
              autoComplete="off"
              className={adminInput}
            />
          </div>
          <div>
            <label className={adminLabel} htmlFor="mb-email">
              Email (optional)
            </label>
            <input
              id="mb-email"
              name="email"
              type="email"
              inputMode="email"
              value={person.email}
              onChange={(e) => setField("email", e.target.value)}
              autoComplete="off"
              className={adminInput}
            />
          </div>
        </div>
        <div>
          <label className={adminLabel} htmlFor="mb-notes">
            Notes
          </label>
          <textarea
            id="mb-notes"
            name="notes"
            rows={3}
            value={person.notes}
            onChange={(e) => setField("notes", e.target.value)}
            className={`${adminInput} resize-y`}
          />
        </div>
      </fieldset>

      {/* Where it came from and what was paid */}
      <fieldset className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm space-y-4">
        <legend className="px-1 text-sm font-semibold text-stone-900">Source and payment</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className={adminLabel} htmlFor="mb-source">
              Source
            </label>
            <select
              id="mb-source"
              name="source"
              value={source}
              onChange={(e) => setSource(e.target.value as Source)}
              className={adminInput}
            >
              <option value="phone">Phone booking</option>
              <option value="peek-import">Copied from Peek</option>
            </select>
          </div>
          <div>
            <label className={adminLabel} htmlFor="mb-amount">
              Amount paid outside this system ($)
            </label>
            <input
              id="mb-amount"
              name="amountPaid"
              inputMode="decimal"
              value={amountValue}
              onChange={(e) => {
                setAmountEdited(true);
                setAmount(e.target.value);
              }}
              placeholder="0"
              autoComplete="off"
              className={adminInput}
            />
          </div>
        </div>
        <div>
          <label className={adminLabel} htmlFor="mb-ref">
            Reference (e.g. Peek booking number)
          </label>
          <input
            id="mb-ref"
            name="externalReference"
            value={person.externalReference}
            onChange={(e) => setField("externalReference", e.target.value)}
            autoComplete="off"
            className={adminInput}
          />
        </div>
        <p className="text-xs text-stone-500">
          No card is charged. The booking is confirmed straight away and takes its seats.
        </p>
        <label className="flex min-h-11 items-center gap-3 text-sm text-stone-800 cursor-pointer">
          <input
            type="checkbox"
            name="overrideCapacity"
            checked={overrideCapacity}
            onChange={(e) => setOverrideCapacity(e.target.checked)}
            className="h-5 w-5 rounded border-stone-400"
          />
          Override capacity (book even if the departure is full, closed or the vehicle is in use)
        </label>
        <label className="flex min-h-11 items-center gap-3 text-sm text-stone-800 cursor-pointer">
          <input
            type="checkbox"
            name="sendConfirmationEmail"
            checked={sendEmail}
            onChange={(e) => setSendEmail(e.target.checked)}
            className="h-5 w-5 rounded border-stone-400"
          />
          Email the customer a confirmation
          {source === "peek-import" ? " (Peek has already emailed them)" : ""}
        </label>
      </fieldset>

      {error && (
        <p
          data-testid="manual-error"
          className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm font-medium text-red-800"
          role="alert"
        >
          {error}
        </p>
      )}

      <button
        type="submit"
        data-testid="manual-submit"
        disabled={busy}
        className={`${adminButtonPrimary} w-full min-h-14 text-base sm:w-auto sm:px-8`}
      >
        {busy ? "Saving…" : "Save booking"}
      </button>
    </form>
  );
}

function Stepper({
  id,
  name,
  value,
  onChange,
  label,
}: {
  id: string;
  name: string;
  value: number;
  onChange: (value: number) => void;
  label: string;
}) {
  const button =
    "flex h-11 w-11 items-center justify-center rounded-lg text-xl font-semibold text-stone-800 hover:bg-stone-100 disabled:text-stone-300 cursor-pointer disabled:cursor-not-allowed";
  return (
    <div className="inline-flex shrink-0 items-center rounded-xl border border-stone-300 bg-white p-1">
      <button
        type="button"
        aria-label={`Fewer: ${label}`}
        onClick={() => onChange(value - 1)}
        disabled={value <= 0}
        className={button}
      >
        −
      </button>
      <input
        id={id}
        name={name}
        type="number"
        inputMode="numeric"
        min={0}
        max={99}
        value={value}
        onChange={(e) => {
          const next = Number(e.target.value);
          if (Number.isInteger(next)) onChange(next);
        }}
        className="w-12 bg-transparent text-center text-base font-semibold tabular-nums text-stone-900 outline-none"
      />
      <button
        type="button"
        aria-label={`More: ${label}`}
        onClick={() => onChange(value + 1)}
        className={button}
      >
        +
      </button>
    </div>
  );
}
