import type { ReactNode } from "react";

/**
 * Small form pieces for the tour booking flow. The class strings are the same
 * ones the transportation booking wizard uses, so both flows look alike.
 * (They are private constants inside that 3,000-line wizard; they are repeated
 * here rather than exported from it so the transportation flow stays untouched.)
 */

export const inputBase =
  "w-full rounded-xl border border-border bg-white px-4 py-3 text-sm text-ink placeholder:text-muted/70 outline-none transition focus:border-gold focus:ring-2 focus:ring-gold/30 disabled:opacity-60";

export const labelClass =
  "block font-sans text-xs font-semibold text-muted uppercase tracking-wide mb-1.5";

export const buttonPrimary =
  "inline-flex items-center justify-center gap-2 rounded-full bg-ink px-7 py-3 text-sm font-semibold text-white transition hover:bg-charcoal disabled:opacity-60 cursor-pointer disabled:cursor-not-allowed focus:outline-none focus:ring-2 focus:ring-gold focus:ring-offset-2 focus:ring-offset-cream";

export function RequiredMark() {
  return (
    <span className="text-sunset" aria-hidden="true">
      *
    </span>
  );
}

export function FieldError({ message, testId }: { message?: string; testId?: string }) {
  if (!message) return null;
  return (
    <p className="mt-2 text-xs text-red-600" role="alert" data-testid={testId}>
      {message}
    </p>
  );
}

/** A numbered step card. */
export function SectionCard({
  number,
  title,
  children,
  sectionRef,
}: {
  number: number;
  title: string;
  children: ReactNode;
  sectionRef?: (el: HTMLElement | null) => void;
}) {
  return (
    <section
      ref={sectionRef}
      // Clears the fixed header (and promo bar) when scrolled to.
      className="scroll-mt-28 rounded-3xl border border-border bg-white p-5 sm:p-7 shadow-[0_4px_16px_-6px_rgba(12,11,10,0.10)]"
    >
      <div className="mb-4 flex items-center gap-3">
        <span
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gold/15 font-sans text-xs font-bold text-gold-dark ring-1 ring-gold/30"
          aria-hidden="true"
        >
          {number}
        </span>
        <h2 className="font-display text-xl sm:text-2xl font-semibold text-ink leading-tight">
          {title}
        </h2>
      </div>
      {children}
    </section>
  );
}

/** − / count / + with 44px tap targets. */
export function NumberStepper({
  value,
  min,
  max,
  onChange,
  ariaLabel,
  testId,
  display,
}: {
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
  ariaLabel: string;
  testId?: string;
  /** Text shown instead of the number (e.g. "13+"). */
  display?: string;
}) {
  const buttonClass =
    "flex h-11 w-11 items-center justify-center rounded-lg text-ink hover:bg-cream cursor-pointer disabled:cursor-not-allowed disabled:text-muted/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-gold";
  return (
    <div
      className="inline-flex shrink-0 items-center rounded-xl border border-border bg-white p-1"
      role="group"
      aria-label={ariaLabel}
    >
      <button
        type="button"
        onClick={() => onChange(Math.max(min, value - 1))}
        disabled={value <= min}
        aria-label={`Fewer: ${ariaLabel}`}
        data-testid={testId ? `${testId}-dec` : undefined}
        className={buttonClass}
      >
        <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" aria-hidden="true">
          <path d="M5 12h14" />
        </svg>
      </button>
      <span
        className="w-10 text-center font-sans text-base font-semibold tabular-nums text-ink"
        aria-live="polite"
        data-testid={testId ? `${testId}-count` : undefined}
      >
        {display ?? value}
      </span>
      <button
        type="button"
        onClick={() => onChange(Math.min(max, value + 1))}
        disabled={value >= max}
        aria-label={`More: ${ariaLabel}`}
        data-testid={testId ? `${testId}-inc` : undefined}
        className={buttonClass}
      >
        <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" aria-hidden="true">
          <path d="M12 5v14M5 12h14" />
        </svg>
      </button>
    </div>
  );
}
