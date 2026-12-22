"use client";

import { formatDateLong } from "@/lib/tours/time";

/**
 * Month calendar for picking a departure date. Days that can't be booked
 * (past the cutoff, sold out, closed) are greyed and not clickable; days with
 * few seats left say so.
 */

export interface CalendarDay {
  available: boolean;
  /** Seats left, or null when a count is meaningless (private tour). */
  seatsLeft: number | null;
  reason: string | null;
}

interface Props {
  /** "YYYY-MM" being shown. */
  month: string;
  minMonth: string;
  maxMonth: string;
  days: Record<string, CalendarDay>;
  selected: string;
  loading: boolean;
  onMonthChange: (month: string) => void;
  onSelect: (date: string) => void;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** Show "X left" below this many seats. */
const LOW_SEATS = 6;

function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

function monthLabel(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(
    new Date(Date.UTC(y, m - 1, 1))
  );
}

function reasonLabel(day: CalendarDay | undefined): string {
  if (!day) return "not available";
  switch (day.reason) {
    case "sold-out":
    case "vehicle-in-use":
      return "sold out";
    case "closed":
      return "not running";
    default:
      return "not available";
  }
}

export default function TourCalendar({
  month,
  minMonth,
  maxMonth,
  days,
  selected,
  loading,
  onMonthChange,
  onSelect,
}: Props) {
  const [year, monthIndex] = month.split("-").map(Number);
  const daysInMonth = new Date(Date.UTC(year, monthIndex, 0)).getUTCDate();
  const firstWeekday = new Date(Date.UTC(year, monthIndex - 1, 1)).getUTCDay();

  const cells: Array<string | null> = [
    ...Array.from({ length: firstWeekday }, () => null),
    ...Array.from(
      { length: daysInMonth },
      (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`
    ),
  ];

  const navClass =
    "flex h-11 w-11 items-center justify-center rounded-full border border-border bg-white text-ink transition hover:border-ink cursor-pointer disabled:cursor-not-allowed disabled:opacity-35 focus:outline-none focus-visible:ring-2 focus-visible:ring-gold";

  return (
    <div>
      <div className="mb-3 flex items-center justify-between">
        <button
          type="button"
          className={navClass}
          onClick={() => onMonthChange(shiftMonth(month, -1))}
          disabled={month <= minMonth}
          aria-label="Previous month"
          data-testid="cal-prev"
        >
          <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5} aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
          </svg>
        </button>
        <p
          className="font-display text-lg font-semibold text-ink"
          aria-live="polite"
          data-testid="cal-month"
        >
          {monthLabel(month)}
        </p>
        <button
          type="button"
          className={navClass}
          onClick={() => onMonthChange(shiftMonth(month, 1))}
          disabled={month >= maxMonth}
          aria-label="Next month"
          data-testid="cal-next"
        >
          <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5} aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
          </svg>
        </button>
      </div>

      <div className="grid grid-cols-7 gap-1 text-center" aria-hidden="true">
        {WEEKDAYS.map((d) => (
          <span key={d} className="py-1 font-sans text-[11px] font-semibold uppercase tracking-wide text-muted">
            {d}
          </span>
        ))}
      </div>

      <div
        className={`grid grid-cols-7 gap-1 transition-opacity ${loading ? "opacity-50" : ""}`}
        role="group"
        aria-label={`${monthLabel(month)} departure dates`}
        aria-busy={loading}
        data-testid="cal-grid"
        data-loading={loading ? "true" : "false"}
      >
        {cells.map((date, i) => {
          if (!date) return <span key={`blank-${i}`} />;
          const day = days[date];
          const available = Boolean(day?.available) && !loading;
          const isSelected = selected === date && available;
          const low = available && day?.seatsLeft != null && day.seatsLeft < LOW_SEATS;
          const soldOut = !available && (day?.reason === "sold-out" || day?.reason === "vehicle-in-use");
          const label = available
            ? `${formatDateLong(date)}${low ? `, ${day!.seatsLeft} seats left` : ""}`
            : `${formatDateLong(date)}, ${reasonLabel(day)}`;

          return (
            <button
              key={date}
              type="button"
              disabled={!available}
              aria-pressed={isSelected}
              aria-label={label}
              data-testid={`day-${date}`}
              data-available={available ? "true" : "false"}
              data-reason={day?.reason ?? ""}
              onClick={() => onSelect(date)}
              className={`flex aspect-square min-h-11 flex-col items-center justify-center rounded-xl border text-sm transition focus:outline-none focus-visible:ring-2 focus-visible:ring-gold ${
                isSelected
                  ? "border-ink bg-ink text-white font-semibold"
                  : available
                    ? "border-border bg-white text-ink font-medium hover:border-gold cursor-pointer"
                    : "border-transparent bg-sand/60 text-muted/50 cursor-not-allowed"
              }`}
            >
              <span className={soldOut ? "line-through" : ""}>{Number(date.slice(8))}</span>
              {low && (
                <span
                  className={`text-[9px] leading-none font-semibold ${isSelected ? "text-gold-light" : "text-sunset"}`}
                >
                  {day!.seatsLeft} left
                </span>
              )}
              {soldOut && <span className="text-[9px] leading-none">Full</span>}
            </button>
          );
        })}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 font-sans text-[11px] text-muted">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-3 w-3 rounded border border-border bg-white" aria-hidden="true" /> Available
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-3 w-3 rounded bg-sand" aria-hidden="true" /> Not available
        </span>
      </div>
    </div>
  );
}
