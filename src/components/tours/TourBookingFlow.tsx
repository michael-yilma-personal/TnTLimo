"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import AddressAutocomplete from "@/components/transportation/AddressAutocomplete";
import GoogleAddressAutocomplete from "@/components/transportation/GoogleAddressAutocomplete";
import { trackTourPaymentRedirect } from "@/lib/analytics/conversions";
import { TOURS_CONFIG, getTourProduct, type TourProduct } from "@/lib/tours/config";
import { PICKUP_AREA_LABEL, isInsidePickupArea } from "@/lib/tours/pickupArea";
import {
  formatCents,
  maxOnlineGroupSize,
  priceSelection,
  tierLabel,
  totalsFor,
} from "@/lib/tours/pricing";
import {
  addMonths,
  formatDateLong,
  formatTime12,
  todayInZone,
} from "@/lib/tours/time";
import TourCalendar, { type CalendarDay } from "./TourCalendar";
import {
  FieldError,
  NumberStepper,
  RequiredMark,
  SectionCard,
  buttonPrimary,
  inputBase,
  labelClass,
} from "./ui";

/**
 * Customer booking flow for one tour product: date → time → guests → pickup →
 * contact → promo → pay. One page, mobile first; the same look and field
 * styles as the transportation booking wizard, but far fewer decisions.
 *
 * The price shown here is for display. The server recomputes it from the raw
 * counts when the customer pays (see /api/tours/bookings/create).
 */

interface Props {
  productCode: string;
  /** Tenant timezone — decides what "tomorrow" is. */
  timezone: string;
  supportPhone: { display: string; href: string };
  cancellationWindowHours: number;
  /** Promo code from the URL (`?promo=`), applied automatically. */
  initialPromo?: string;
  /** The customer came back from Stripe without paying. */
  cancelled?: boolean;
}

interface FormState {
  date: string;
  time: string;
  tickets: Record<string, number>;
  guests: number;
  pickupAddress: string;
  pickupPlaceId: string;
  pickupLat: number | null;
  pickupLng: number | null;
  dropoffAddress: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  notes: string;
}

interface AppliedPromo {
  code: string;
  percentOff: number;
}

interface ApiDate {
  date: string;
  available: boolean;
  seatsLeft: number;
  reason: string | null;
  times: Array<{
    time: string;
    endTime: string;
    seatsLeft: number;
    available: boolean;
    reason: string | null;
  }>;
}

const GOOGLE_KEY = process.env.NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY ?? "";

/** sessionStorage: the in-progress form, so a refresh or a trip to Stripe and
 *  back doesn't lose it. Cleared when the tab closes. */
const draftKey = (code: string) => `tnt-tour-draft-v1:${code}`;
/** sessionStorage: token of the last unpaid attempt, so its seats can be
 *  released when the customer tries again. */
const HOLD_KEY = "tnt-tour-hold-v1";

/** Shown as "13+" — one past the largest group bookable online. */
function overflowGroupSize(product: TourProduct): number {
  return maxOnlineGroupSize(product) + 1;
}

function initialState(product: TourProduct): FormState {
  const tickets: Record<string, number> = {};
  if (product.pricing.mode === "per-ticket") {
    for (const t of product.pricing.tickets) tickets[t.id] = 0;
    const first = product.pricing.requiredTicket ?? product.pricing.tickets[0].id;
    tickets[first] = 2;
  }
  return {
    date: "",
    time: product.times.length === 1 ? product.times[0].start : "",
    tickets,
    guests: 2,
    pickupAddress: "",
    pickupPlaceId: "",
    pickupLat: null,
    pickupLng: null,
    dropoffAddress: "",
    firstName: "",
    lastName: "",
    email: "",
    phone: "",
    notes: "",
  };
}

function isValidEmail(value: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

function isValidPhone(value: string) {
  return value.replace(/\D/g, "").length >= 7;
}

function monthOf(date: string): string {
  return date.slice(0, 7);
}

function lastDayOfMonth(month: string): string {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${month}-${String(last).padStart(2, "0")}`;
}

export default function TourBookingFlow({
  productCode,
  timezone,
  supportPhone,
  cancellationWindowHours,
  initialPromo,
  cancelled,
}: Props) {
  const product = getTourProduct(productCode)!;
  const isPerTicket = product.pricing.mode === "per-ticket";

  const [state, setState] = useState<FormState>(() => initialState(product));
  const [hydrated, setHydrated] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState("");
  const [customQuoteUrl, setCustomQuoteUrl] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  /* ── Calendar window ─────────────────────────────────────────────────── */
  // Computed after mount: "today in Los Angeles" depends on the clock, and a
  // server-rendered value could disagree with the browser at midnight.
  const [today, setToday] = useState<string | null>(null);
  const [month, setMonth] = useState<string | null>(null);
  const [availability, setAvailability] = useState<Record<string, ApiDate>>({});
  const [loadedMonths, setLoadedMonths] = useState<Record<string, "loading" | "ready" | "error">>({});

  const firstMonth = today ? monthOf(today) : null;
  const lastBookable = today ? addMonths(today, TOURS_CONFIG.bookingWindowMonths) : null;
  const lastMonth = lastBookable ? monthOf(lastBookable) : null;

  /* ── Promo ───────────────────────────────────────────────────────────── */
  const [promoInput, setPromoInput] = useState(initialPromo ?? "");
  const [promo, setPromo] = useState<AppliedPromo | null>(null);
  const [promoMessage, setPromoMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [promoChecking, setPromoChecking] = useState(false);

  /* ── Address search fallback ─────────────────────────────────────────── */
  const [addressSearchDown, setAddressSearchDown] = useState(GOOGLE_KEY === "");

  const sectionRefs = useRef<Record<string, HTMLElement | null>>({});

  /* ── Mount: clock, saved draft ───────────────────────────────────────── */
  useEffect(() => {
    const now = todayInZone(new Date(), timezone);
    let restored: Partial<FormState> | null = null;
    try {
      const raw = window.sessionStorage.getItem(draftKey(product.code));
      if (raw) restored = JSON.parse(raw) as Partial<FormState>;
    } catch {
      // Private mode or corrupt JSON — start fresh.
    }
    // One-time sync from browser-only sources (clock, sessionStorage); doing
    // it during render would make the server and client HTML disagree.
    setToday(now);
    if (restored) {
      setState((s) => ({ ...s, ...restored }));
      // A saved date in the past is dropped by the availability check below.
      if (typeof restored.date === "string" && restored.date > now) {
        setMonth(monthOf(restored.date));
      } else {
        setMonth(monthOf(now));
      }
    } else {
      setMonth(monthOf(now));
    }
    setHydrated(true);
  }, [product.code, timezone]);

  /* ── Back from Stripe without paying: give the held seats back ───────── */
  // Otherwise the customer's own hold counts against them (a private tour
  // would even show their chosen date as taken). Availability waits for this.
  const [holdSettled, setHoldSettled] = useState(!cancelled);
  useEffect(() => {
    if (!cancelled) return;
    let token: string | null = null;
    try {
      token = window.sessionStorage.getItem(HOLD_KEY);
    } catch {
      // Storage unavailable — nothing to release from this browser.
    }
    if (!token) {
      setHoldSettled(true);
      return;
    }
    let active = true;
    fetch("/api/tours/bookings/release", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ holdToken: token }),
    })
      .then(() => {
        try {
          window.sessionStorage.removeItem(HOLD_KEY);
        } catch {
          // ignore
        }
      })
      .catch(() => {
        // The hold expires on its own; the next attempt also releases it.
      })
      .finally(() => {
        if (active) setHoldSettled(true);
      });
    return () => {
      active = false;
    };
  }, [cancelled]);

  /* ── Persist the draft ───────────────────────────────────────────────── */
  useEffect(() => {
    if (!hydrated) return;
    try {
      window.sessionStorage.setItem(draftKey(product.code), JSON.stringify(state));
    } catch {
      // Storage unavailable — the form still works, it just won't survive a refresh.
    }
  }, [state, hydrated, product.code]);

  /* ── Availability, one month at a time ───────────────────────────────── */
  const loadMonth = useCallback(
    async (target: string, opts: { force?: boolean } = {}) => {
      if (!today || !lastBookable || !holdSettled) return;
      if (!opts.force && loadedMonths[target]) return;
      const from = `${target}-01` < today ? today : `${target}-01`;
      const monthEnd = lastDayOfMonth(target);
      const to = monthEnd > lastBookable ? lastBookable : monthEnd;
      if (to < from) {
        setLoadedMonths((m) => ({ ...m, [target]: "ready" }));
        return;
      }
      setLoadedMonths((m) => ({ ...m, [target]: "loading" }));
      try {
        const res = await fetch(
          `/api/tours/availability?product=${encodeURIComponent(product.code)}&from=${from}&to=${to}`,
          { cache: "no-store" }
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as { dates: ApiDate[] };
        setAvailability((prev) => {
          const next = { ...prev };
          for (const d of data.dates) next[d.date] = d;
          return next;
        });
        setLoadedMonths((m) => ({ ...m, [target]: "ready" }));
      } catch {
        setLoadedMonths((m) => ({ ...m, [target]: "error" }));
      }
    },
    [today, lastBookable, holdSettled, loadedMonths, product.code]
  );

  useEffect(() => {
    if (month) void loadMonth(month);
  }, [month, loadMonth]);

  /* ── Derived: selected departure, seats, price ───────────────────────── */
  const selectedDay = state.date ? availability[state.date] : undefined;
  const selectedSlot = selectedDay?.times.find((t) => t.time === state.time);
  const seatsLeft = selectedSlot?.available ? selectedSlot.seatsLeft : null;

  const priced = useMemo(
    () =>
      priceSelection(product, isPerTicket ? { tickets: state.tickets } : { guests: state.guests }),
    [product, isPerTicket, state.tickets, state.guests]
  );
  const guestCount = isPerTicket
    ? Object.values(state.tickets).reduce((a, b) => a + b, 0)
    : state.guests;
  const needsQuote = !priced.ok && priced.reason === "custom-quote";
  const totals = priced.ok ? totalsFor(priced.subtotalCents, promo?.percentOff ?? null) : null;
  const overSeats = seatsLeft !== null && guestCount > seatsLeft;

  // Drop a selection the latest availability says is gone.
  useEffect(() => {
    if (!state.date || !selectedDay) return;
    if (!selectedDay.available) {
      setState((s) => ({ ...s, date: "", time: product.times.length === 1 ? s.time : "" }));
      return;
    }
    if (state.time && selectedSlot && !selectedSlot.available) {
      const firstOpen = selectedDay.times.find((t) => t.available);
      setState((s) => ({ ...s, time: firstOpen?.time ?? "" }));
    }
  }, [state.date, state.time, selectedDay, selectedSlot, product.times.length]);

  /* ── Pickup area (soft check) ────────────────────────────────────────── */
  const pickupOutsideArea =
    state.pickupLat !== null &&
    state.pickupLng !== null &&
    !isInsidePickupArea({ lat: state.pickupLat, lng: state.pickupLng });

  /* ── Field helpers ───────────────────────────────────────────────────── */
  function setField<K extends keyof FormState>(key: K, value: FormState[K]) {
    setState((s) => ({ ...s, [key]: value }));
    setErrors((e) => {
      if (!e[key as string]) return e;
      const next = { ...e };
      delete next[key as string];
      return next;
    });
  }

  function clearError(key: string) {
    setErrors((e) => {
      if (!e[key]) return e;
      const next = { ...e };
      delete next[key];
      return next;
    });
  }

  function selectDate(date: string) {
    const day = availability[date];
    if (!day?.available) return;
    const keepTime = day.times.find((t) => t.time === state.time && t.available);
    const firstOpen = day.times.find((t) => t.available);
    setState((s) => ({
      ...s,
      date,
      time: keepTime ? s.time : product.times.length === 1 ? product.times[0].start : (firstOpen?.time ?? ""),
    }));
    clearError("date");
    clearError("time");
    setFormError("");
  }

  function setTicket(id: string, count: number) {
    setState((s) => ({ ...s, tickets: { ...s.tickets, [id]: count } }));
    clearError("guests");
  }

  /* ── Promo ───────────────────────────────────────────────────────────── */
  const applyPromo = useCallback(
    async (rawCode: string, opts: { silent?: boolean } = {}) => {
      const code = rawCode.trim();
      if (!code) {
        setPromo(null);
        setPromoMessage(null);
        return;
      }
      setPromoChecking(true);
      type PromoReply = { valid?: boolean; code?: string; percentOff?: number; error?: string };
      // One check. `null` means we got no real answer (network or server
      // trouble), which is different from "that code is not valid".
      const check = async (): Promise<PromoReply | null> => {
        try {
          const res = await fetch("/api/tours/promo", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ code, productCode: product.code }),
          });
          const data = (await res.json().catch(() => null)) as PromoReply | null;
          return data && typeof data.valid === "boolean" ? data : null;
        } catch {
          return null;
        }
      };
      try {
        let data = await check();
        if (!data) {
          await new Promise((resolve) => setTimeout(resolve, 1200));
          data = await check();
        }
        if (!data) {
          // Keep the code in the box so a discount from a link is not lost
          // without the customer knowing.
          setPromo(null);
          setPromoInput(code);
          setPromoMessage({
            ok: false,
            text: "We couldn't check that code. Tap Apply to try again.",
          });
        } else if (data.valid && data.code && data.percentOff) {
          setPromo({ code: data.code, percentOff: data.percentOff });
          setPromoInput(data.code);
          setPromoMessage({ ok: true, text: `${data.code} applied: ${data.percentOff}% off.` });
        } else {
          setPromo(null);
          // A code from the URL that doesn't fit this tour is not the
          // customer's mistake, so don't show them an error for it.
          if (opts.silent) {
            setPromoInput("");
            setPromoMessage(null);
          } else {
            setPromoMessage({ ok: false, text: data.error ?? "That promo code isn't valid." });
          }
        }
      } finally {
        setPromoChecking(false);
      }
    },
    [product.code]
  );

  // Apply the code from the link once.
  const autoApplied = useRef(false);
  useEffect(() => {
    if (autoApplied.current || !initialPromo) return;
    autoApplied.current = true;
    void applyPromo(initialPromo, { silent: true });
  }, [initialPromo, applyPromo]);

  /* ── Submit ──────────────────────────────────────────────────────────── */
  function validate(): Record<string, string> {
    const next: Record<string, string> = {};
    if (!state.date) next.date = "Pick a date.";
    else if (!state.time) next.time = "Pick a start time.";
    if (!priced.ok) next.guests = priced.message;
    else if (overSeats) {
      next.guests =
        seatsLeft === 1
          ? "Only 1 seat is left on this date."
          : `Only ${seatsLeft} seats are left on this date.`;
    }
    if (state.pickupAddress.trim().length < 3) {
      next.pickup = "Tell us where to pick you up.";
    }
    if (!state.firstName.trim()) next.firstName = "First name is required.";
    if (!state.lastName.trim()) next.lastName = "Last name is required.";
    if (!isValidEmail(state.email)) next.email = "Enter a valid email address.";
    if (!isValidPhone(state.phone)) next.phone = "Enter a valid phone number.";
    return next;
  }

  const SECTION_OF: Record<string, string> = {
    date: "date",
    time: "time",
    guests: "guests",
    pickup: "pickup",
    firstName: "contact",
    lastName: "contact",
    email: "contact",
    phone: "contact",
    promo: "promo",
  };

  function scrollToSection(name: string) {
    sectionRefs.current[name]?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    setFormError("");
    setCustomQuoteUrl(null);

    const found = validate();
    setErrors(found);
    const firstKey = Object.keys(found)[0];
    if (firstKey) {
      scrollToSection(SECTION_OF[firstKey] ?? "date");
      return;
    }
    if (!priced.ok || !totals) return;

    setSubmitting(true);
    let releaseHoldToken: string | undefined;
    try {
      releaseHoldToken = window.sessionStorage.getItem(HOLD_KEY) ?? undefined;
    } catch {
      // ignore
    }

    try {
      const res = await fetch("/api/tours/bookings/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          productCode: product.code,
          date: state.date,
          time: state.time,
          ...(isPerTicket ? { tickets: state.tickets } : { guests: state.guests }),
          pickup: {
            address: state.pickupAddress.trim(),
            ...(state.pickupPlaceId ? { placeId: state.pickupPlaceId } : {}),
            ...(state.pickupLat !== null && state.pickupLng !== null
              ? { lat: state.pickupLat, lng: state.pickupLng }
              : {}),
          },
          ...(product.askDropoff && state.dropoffAddress.trim()
            ? { dropoffAddress: state.dropoffAddress.trim() }
            : {}),
          ...(state.notes.trim() ? { notes: state.notes.trim() } : {}),
          customer: {
            firstName: state.firstName.trim(),
            lastName: state.lastName.trim(),
            email: state.email.trim(),
            phone: state.phone.trim(),
          },
          ...(promo ? { promoCode: promo.code } : {}),
          ...(releaseHoldToken ? { releaseHoldToken } : {}),
        }),
      });

      const data = (await res.json().catch(() => ({}))) as {
        checkoutUrl?: string;
        holdToken?: string;
        totalCents?: number;
        error?: string;
        field?: string;
        customQuoteUrl?: string;
        diagnosticId?: string;
        detail?: string;
      };

      if (!res.ok || !data.checkoutUrl) {
        const ref = data.diagnosticId && res.status >= 500 ? ` (ref: ${data.diagnosticId})` : "";
        const dev = data.detail ? `\nDetail: ${data.detail}` : "";
        const message = `${data.error ?? "We couldn't start your booking. Please try again."}${ref}${dev}`;

        if (data.field === "promo") {
          setPromo(null);
          setPromoMessage({ ok: false, text: message });
          scrollToSection("promo");
        } else if (data.field === "guests") {
          setErrors({ guests: message });
          setCustomQuoteUrl(data.customQuoteUrl ?? null);
          scrollToSection("guests");
        } else if (data.field === "date") {
          // Someone else took the seats while this customer was filling in
          // the form. Show the fresh calendar so they can pick again.
          setErrors({ date: message });
          if (month) void loadMonth(month, { force: true });
          scrollToSection("date");
        } else {
          setFormError(message);
        }
        setSubmitting(false);
        return;
      }

      try {
        if (data.holdToken) window.sessionStorage.setItem(HOLD_KEY, data.holdToken);
      } catch {
        // ignore
      }
      trackTourPaymentRedirect((data.totalCents ?? totals.totalCents) / 100);
      // Stripe hosts the payment page; the customer returns to /booking/success.
      window.location.href = data.checkoutUrl;
    } catch {
      setFormError("We couldn't reach the booking system. Check your connection and try again.");
      setSubmitting(false);
    }
  }

  /* ── Calendar data ───────────────────────────────────────────────────── */
  const calendarDays = useMemo(() => {
    const map: Record<string, CalendarDay> = {};
    for (const [date, day] of Object.entries(availability)) {
      map[date] = {
        available: day.available,
        // "X seats left" only means something on a shared departure.
        seatsLeft: product.exclusive ? null : day.seatsLeft,
        reason: day.reason,
      };
    }
    return map;
  }, [availability, product.exclusive]);

  const monthStatus = month ? loadedMonths[month] : undefined;
  const ticketTotal = guestCount;
  const perBookingCap = Math.min(product.maxGuestsPerBooking, seatsLeft ?? product.capacity);

  /* ── Render ──────────────────────────────────────────────────────────── */
  return (
    <form onSubmit={handleSubmit} noValidate className="pb-16">
      <div className="max-w-6xl mx-auto px-5 sm:px-8">
        <header className="pt-6 pb-8">
          <Link
            href={product.sitePath}
            className="inline-flex items-center gap-1 font-sans text-sm text-muted hover:text-ink transition-colors"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
            </svg>
            Tour details
          </Link>
          <p className="mt-5 text-xs font-semibold uppercase tracking-[0.18em] text-gold">Book online</p>
          <h1 className="mt-2 font-display text-3xl sm:text-4xl font-semibold text-ink leading-tight">
            {product.name}
          </h1>
          <p className="mt-3 max-w-2xl font-sans text-sm sm:text-base text-muted leading-relaxed">
            {product.summary}
          </p>
        </header>

        {cancelled && (
          <div
            role="status"
            className="mb-6 rounded-2xl border border-gold/50 bg-gold/10 px-5 py-4 font-sans text-sm text-ink"
          >
            Your payment wasn&apos;t completed, so nothing was charged. Your details are still
            here, and you can try again whenever you&apos;re ready.
          </div>
        )}

        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start">
          <div className="space-y-6">
            {/* 1. Date */}
            <SectionCard
              number={1}
              title="Choose your date"
              sectionRef={(el) => {
                sectionRefs.current.date = el;
              }}
            >
              {month && firstMonth && lastMonth && today && lastBookable ? (
                <TourCalendar
                  month={month}
                  minMonth={firstMonth}
                  maxMonth={lastMonth}
                  days={calendarDays}
                  selected={state.date}
                  loading={monthStatus === "loading" || monthStatus === undefined}
                  onMonthChange={setMonth}
                  onSelect={selectDate}
                />
              ) : (
                <div className="h-72 animate-pulse rounded-2xl bg-sand" aria-hidden="true" />
              )}
              {monthStatus === "error" && (
                <p className="mt-3 text-sm text-red-700" role="alert">
                  We couldn&apos;t load availability.{" "}
                  <button
                    type="button"
                    className="underline font-semibold cursor-pointer"
                    onClick={() => month && void loadMonth(month, { force: true })}
                  >
                    Try again
                  </button>
                </p>
              )}
              <p className="mt-4 text-xs text-muted leading-relaxed">
                Online booking closes at midnight the day before. Need a seat for today?{" "}
                <a href={supportPhone.href} className="text-gold-dark font-semibold hover:underline">
                  Call {supportPhone.display}
                </a>
                .
              </p>
              <FieldError message={errors.date} testId="date-error" />
            </SectionCard>

            {/* 2. Time */}
            <SectionCard
              number={2}
              title={product.times.length > 1 ? "Choose your start time" : "Departure"}
              sectionRef={(el) => {
                sectionRefs.current.time = el;
              }}
            >
              {product.times.length > 1 ? (
                <>
                  <div className="grid grid-cols-3 gap-2 sm:gap-3" role="group" aria-label="Start time">
                    {product.times.map((slot) => {
                      const info = selectedDay?.times.find((t) => t.time === slot.start);
                      const disabled = !state.date || !info?.available;
                      const active = state.time === slot.start && !disabled;
                      return (
                        <button
                          key={slot.start}
                          type="button"
                          data-testid={`time-${slot.start}`}
                          disabled={disabled}
                          aria-pressed={active}
                          onClick={() => {
                            setField("time", slot.start);
                            clearError("time");
                          }}
                          className={`min-h-[3.5rem] rounded-xl border px-2 py-2 text-center transition cursor-pointer disabled:cursor-not-allowed disabled:opacity-45 focus:outline-none focus-visible:ring-2 focus-visible:ring-gold ${
                            active
                              ? "border-gold bg-gold/10 ring-1 ring-gold"
                              : "border-border bg-white hover:border-ink/40"
                          }`}
                        >
                          <span className="block text-sm font-semibold text-ink">
                            {formatTime12(slot.start)}
                          </span>
                          <span className="block text-[11px] text-muted">
                            to {formatTime12(slot.end)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  {!state.date && (
                    <p className="mt-3 text-xs text-muted">Pick a date first to see open start times.</p>
                  )}
                </>
              ) : (
                <p className="font-display text-xl font-semibold text-ink">
                  {formatTime12(product.times[0].start)}
                  {state.date && (
                    <span className="font-sans text-sm font-normal text-muted">
                      {" "}
                      · {formatDateLong(state.date)}
                    </span>
                  )}
                </p>
              )}
              <p className="mt-3 text-sm text-ink/80 leading-relaxed">{product.pickupWindowText}</p>
              {product.returnInfoText && (
                <p className="mt-1 text-sm text-muted leading-relaxed">{product.returnInfoText}</p>
              )}
              <FieldError message={errors.time} testId="time-error" />
            </SectionCard>

            {/* 3. Guests */}
            <SectionCard
              number={3}
              title={isPerTicket ? "Tickets" : "How many guests?"}
              sectionRef={(el) => {
                sectionRefs.current.guests = el;
              }}
            >
              {product.pricing.mode === "per-ticket" ? (
                <div className="divide-y divide-border">
                  {product.pricing.tickets.map((ticket) => {
                    const count = state.tickets[ticket.id] ?? 0;
                    const room = Math.max(0, perBookingCap - ticketTotal);
                    return (
                      <div
                        key={ticket.id}
                        className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-ink">{ticket.label}</p>
                          <p className="text-xs text-muted">
                            {ticket.note ? `${ticket.note} · ` : ""}
                            {ticket.priceCents === 0 ? "Free" : formatCents(ticket.priceCents)}
                          </p>
                        </div>
                        <NumberStepper
                          value={count}
                          min={0}
                          max={count + room}
                          onChange={(n) => setTicket(ticket.id, n)}
                          ariaLabel={`${ticket.label} tickets`}
                          testId={`ticket-${ticket.id}`}
                        />
                      </div>
                    );
                  })}
                </div>
              ) : (
                <>
                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <p className="text-sm font-semibold text-ink">Guests</p>
                      <p className="text-xs text-muted">One price for the whole group</p>
                    </div>
                    <NumberStepper
                      value={state.guests}
                      min={1}
                      max={overflowGroupSize(product)}
                      onChange={(n) => {
                        setField("guests", n);
                        clearError("guests");
                        setCustomQuoteUrl(null);
                      }}
                      ariaLabel="Number of guests"
                      testId="guests"
                      display={
                        state.guests >= overflowGroupSize(product)
                          ? `${overflowGroupSize(product)}+`
                          : undefined
                      }
                    />
                  </div>
                  <ul className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3" aria-label="Group prices">
                    {product.pricing.tiers.map((tier) => {
                      const active =
                        state.guests >= tier.minGuests && state.guests <= tier.maxGuests;
                      return (
                        <li
                          key={tier.id}
                          className={`rounded-xl border px-3 py-2 text-center ${
                            active ? "border-gold bg-gold/10" : "border-border bg-cream/60"
                          }`}
                        >
                          <span className="block text-[11px] text-muted">{tierLabel(tier)}</span>
                          <span className="block text-sm font-semibold text-ink">
                            {formatCents(tier.priceCents)}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                </>
              )}

              {needsQuote && (
                <div
                  className="mt-4 rounded-xl border border-gold/50 bg-gold/10 px-4 py-3 text-sm text-ink"
                  data-testid="custom-quote"
                >
                  Groups of {overflowGroupSize(product)} or more need a custom quote.{" "}
                  <Link
                    href={customQuoteUrl ?? TOURS_CONFIG.customQuotePath}
                    data-testid="custom-quote-link"
                    className="font-semibold text-gold-dark underline underline-offset-2"
                  >
                    Request a quote
                  </Link>{" "}
                  or call{" "}
                  <a href={supportPhone.href} className="font-semibold text-gold-dark underline underline-offset-2">
                    {supportPhone.display}
                  </a>
                  .
                </div>
              )}
              {!needsQuote && seatsLeft !== null && !product.exclusive && seatsLeft < 6 && (
                <p className="mt-3 text-xs font-semibold text-sunset" data-testid="seats-left-note">
                  {seatsLeft === 1 ? "Only 1 seat left" : `Only ${seatsLeft} seats left`} on this date.
                </p>
              )}
              {!needsQuote && <FieldError message={errors.guests} testId="guests-error" />}
            </SectionCard>

            {/* 4. Pickup */}
            <SectionCard
              number={4}
              title="Pickup"
              sectionRef={(el) => {
                sectionRefs.current.pickup = el;
              }}
            >
              <div className="space-y-4">
                <div data-error={errors.pickup ? "true" : undefined}>
                  {addressSearchDown ? (
                    <AddressAutocomplete
                      id="tour-pickup"
                      label={product.pickupLabel}
                      value={state.pickupAddress}
                      placeholder="Hotel name or street address"
                      required
                      onChange={(value) => {
                        setState((s) => ({
                          ...s,
                          pickupAddress: value,
                          pickupPlaceId: "",
                          pickupLat: null,
                          pickupLng: null,
                        }));
                        clearError("pickup");
                      }}
                    />
                  ) : (
                    <GoogleAddressAutocomplete
                      id="tour-pickup"
                      label={product.pickupLabel}
                      value={state.pickupAddress}
                      placeId={state.pickupPlaceId}
                      placeholder="Search for your hotel or address"
                      required
                      onUnavailable={() => setAddressSearchDown(true)}
                      onChange={(picked) => {
                        const address = picked.formattedAddress || picked.name || "";
                        // Keep the hotel's name: drivers look for the name on
                        // the building, not the street number.
                        const withName =
                          picked.name && address && !address.includes(picked.name)
                            ? `${picked.name}, ${address}`
                            : address;
                        setState((s) => ({
                          ...s,
                          pickupAddress: withName,
                          pickupPlaceId: picked.placeId,
                          pickupLat: picked.location?.lat ?? null,
                          pickupLng: picked.location?.lng ?? null,
                        }));
                        clearError("pickup");
                      }}
                    />
                  )}
                  <p className="mt-1.5 text-xs text-muted">
                    We pick up from hotels in {PICKUP_AREA_LABEL}.
                  </p>
                  {pickupOutsideArea && (
                    <p
                      className="mt-2 rounded-xl border border-sunset/40 bg-sunset/5 px-3 py-2 text-xs text-ink leading-relaxed"
                      role="status"
                      data-testid="pickup-area-warning"
                    >
                      This looks outside our usual pickup area ({PICKUP_AREA_LABEL}). You can still
                      book. We&apos;ll contact you to confirm the pickup or arrange a nearby meeting
                      point.
                    </p>
                  )}
                  <FieldError message={errors.pickup} testId="pickup-error" />
                </div>

                {product.askDropoff && (
                  <div>
                    <label htmlFor="tour-dropoff" className={labelClass}>
                      Drop-off location, if different
                    </label>
                    <input
                      id="tour-dropoff"
                      value={state.dropoffAddress}
                      onChange={(e) => setField("dropoffAddress", e.target.value)}
                      placeholder="Leave blank to return to your pickup location"
                      autoComplete="off"
                      maxLength={300}
                      className={inputBase}
                    />
                  </div>
                )}
              </div>
            </SectionCard>

            {/* 5. Contact */}
            <SectionCard
              number={5}
              title="Your details"
              sectionRef={(el) => {
                sectionRefs.current.contact = el;
              }}
            >
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="firstName" className={labelClass}>
                    First name <RequiredMark />
                  </label>
                  <input
                    id="firstName"
                    value={state.firstName}
                    onChange={(e) => setField("firstName", e.target.value)}
                    autoComplete="given-name"
                    aria-invalid={errors.firstName ? "true" : undefined}
                    className={`${inputBase} ${errors.firstName ? "border-red-500 ring-2 ring-red-200" : ""}`}
                  />
                  <FieldError message={errors.firstName} />
                </div>
                <div>
                  <label htmlFor="lastName" className={labelClass}>
                    Last name <RequiredMark />
                  </label>
                  <input
                    id="lastName"
                    value={state.lastName}
                    onChange={(e) => setField("lastName", e.target.value)}
                    autoComplete="family-name"
                    aria-invalid={errors.lastName ? "true" : undefined}
                    className={`${inputBase} ${errors.lastName ? "border-red-500 ring-2 ring-red-200" : ""}`}
                  />
                  <FieldError message={errors.lastName} />
                </div>
                <div>
                  <label htmlFor="email" className={labelClass}>
                    Email <RequiredMark />
                  </label>
                  <input
                    id="email"
                    type="email"
                    value={state.email}
                    onChange={(e) => setField("email", e.target.value)}
                    autoComplete="email"
                    inputMode="email"
                    aria-invalid={errors.email ? "true" : undefined}
                    className={`${inputBase} ${errors.email ? "border-red-500 ring-2 ring-red-200" : ""}`}
                  />
                  <FieldError message={errors.email} />
                </div>
                <div>
                  <label htmlFor="phone" className={labelClass}>
                    Mobile phone <RequiredMark />
                  </label>
                  <input
                    id="phone"
                    type="tel"
                    value={state.phone}
                    onChange={(e) => setField("phone", e.target.value)}
                    autoComplete="tel"
                    inputMode="tel"
                    placeholder="+1 (714) 555-0100"
                    aria-invalid={errors.phone ? "true" : undefined}
                    className={`${inputBase} ${errors.phone ? "border-red-500 ring-2 ring-red-200" : ""}`}
                  />
                  <FieldError message={errors.phone} />
                </div>
              </div>
              <p className="mt-2 text-xs text-muted">
                We text your pickup details to this number, so please use the phone you&apos;ll have
                with you.
              </p>
              <div className="mt-4">
                <label htmlFor="notes" className={labelClass}>
                  Anything else we should know?
                </label>
                <textarea
                  id="notes"
                  value={state.notes}
                  onChange={(e) => setField("notes", e.target.value)}
                  rows={3}
                  maxLength={2000}
                  placeholder="Room number, mobility needs, car seats, special requests…"
                  className={`${inputBase} resize-y min-h-[96px]`}
                />
              </div>
            </SectionCard>
          </div>

          {/* 6 + 7. Promo, summary, pay */}
          <aside
            className="lg:sticky lg:top-28"
            ref={(el) => {
              sectionRefs.current.promo = el;
            }}
          >
            <div className="rounded-3xl border border-border bg-white p-6 shadow-[0_4px_16px_-6px_rgba(12,11,10,0.10)]">
              <h2 className="font-display text-xl font-semibold text-ink">Your booking</h2>
              <dl className="mt-4 space-y-2.5 font-sans text-sm">
                <div className="flex justify-between gap-4">
                  <dt className="text-muted">Date</dt>
                  <dd className="text-right font-medium text-ink" data-testid="summary-date">
                    {state.date ? formatDateLong(state.date) : "Not chosen yet"}
                  </dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-muted">Start time</dt>
                  <dd className="text-right font-medium text-ink">
                    {state.time ? formatTime12(state.time) : "Not chosen yet"}
                  </dd>
                </div>
              </dl>

              <div className="mt-4 border-t border-border pt-4 space-y-2 font-sans text-sm">
                {priced.ok ? (
                  priced.lines.map((line) => (
                    <div key={line.id} className="flex justify-between gap-4">
                      <span className="text-ink">
                        {isPerTicket ? `${line.quantity} × ${line.label}` : tierLabelFor(product, line.id)}
                      </span>
                      <span className="tabular-nums text-ink">
                        {line.totalCents === 0 ? "Free" : formatCents(line.totalCents)}
                      </span>
                    </div>
                  ))
                ) : (
                  <p className="text-muted">
                    {needsQuote ? "Custom quote needed for this group size." : priced.message}
                  </p>
                )}
              </div>

              {/* Promo code */}
              <div className="mt-4 border-t border-border pt-4">
                <label htmlFor="promo" className={labelClass}>
                  Promo code
                </label>
                <div className="flex gap-2">
                  <input
                    id="promo"
                    value={promoInput}
                    onChange={(e) => {
                      setPromoInput(e.target.value.toUpperCase());
                      if (promo) setPromo(null);
                      setPromoMessage(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        void applyPromo(promoInput);
                      }
                    }}
                    autoComplete="off"
                    autoCapitalize="characters"
                    spellCheck={false}
                    maxLength={40}
                    placeholder="Enter code"
                    className={`${inputBase} uppercase tracking-wider`}
                  />
                  <button
                    type="button"
                    data-testid="promo-apply"
                    onClick={() => void applyPromo(promoInput)}
                    disabled={promoChecking || promoInput.trim() === ""}
                    className="shrink-0 rounded-xl border border-ink px-4 text-sm font-semibold text-ink transition hover:bg-ink hover:text-white disabled:opacity-50 cursor-pointer disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-gold"
                  >
                    {promoChecking ? "Checking…" : promo ? "Applied" : "Apply"}
                  </button>
                </div>
                {promoMessage && (
                  <p
                    className={`mt-2 text-xs ${promoMessage.ok ? "text-green-700" : "text-red-600"}`}
                    role={promoMessage.ok ? "status" : "alert"}
                    data-testid="promo-message"
                  >
                    {promoMessage.text}
                  </p>
                )}
              </div>

              {/* Totals */}
              <dl className="mt-4 border-t border-border pt-4 space-y-2 font-sans text-sm">
                <div className="flex justify-between gap-4">
                  <dt className="text-muted">Subtotal</dt>
                  <dd className="tabular-nums text-ink" data-testid="summary-subtotal">
                    {totals ? formatCents(totals.subtotalCents) : "—"}
                  </dd>
                </div>
                {totals && totals.discountCents > 0 && promo && (
                  <div className="flex justify-between gap-4 text-green-700">
                    <dt>
                      {promo.code} ({promo.percentOff}% off)
                    </dt>
                    <dd className="tabular-nums" data-testid="summary-discount">
                      −{formatCents(totals.discountCents)}
                    </dd>
                  </div>
                )}
                <div className="flex items-baseline justify-between gap-4 border-t border-border pt-3">
                  <dt className="font-semibold text-ink">Total</dt>
                  <dd
                    className="font-display text-2xl font-semibold tabular-nums text-ink"
                    data-testid="summary-total"
                  >
                    {totals ? formatCents(totals.totalCents) : "—"}
                  </dd>
                </div>
              </dl>

              {formError && (
                <p
                  className="mt-4 whitespace-pre-line rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
                  role="alert"
                  data-testid="form-error"
                >
                  {formError}
                </p>
              )}

              <button
                type="submit"
                data-testid="pay-button"
                disabled={submitting || needsQuote}
                className={`${buttonPrimary} mt-5 w-full min-h-[3.25rem]`}
              >
                {submitting
                  ? "Taking you to secure payment…"
                  : totals
                    ? `Pay ${formatCents(totals.totalCents)} securely`
                    : "Continue to payment"}
              </button>
              <p className="mt-3 text-center text-xs text-muted leading-relaxed">
                Secure card payment by Stripe. Your seats are held for{" "}
                {TOURS_CONFIG.holdMinutes} minutes while you pay.
              </p>
              <p className="mt-3 rounded-xl bg-cream px-3 py-2.5 text-xs text-muted leading-relaxed">
                <span className="font-semibold text-ink">Free cancellation</span> with a full refund
                up to {cancellationWindowHours} hours before departure.
              </p>
            </div>
          </aside>
        </div>
      </div>
    </form>
  );
}

function tierLabelFor(product: TourProduct, tierId: string): string {
  if (product.pricing.mode !== "per-group") return tierId;
  const tier = product.pricing.tiers.find((t) => t.id === tierId);
  return tier ? `Group of ${tierLabel(tier)}` : tierId;
}
