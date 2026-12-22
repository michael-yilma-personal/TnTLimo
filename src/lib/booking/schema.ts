import {
  pgTable,
  text,
  timestamp,
  integer,
  jsonb,
  uuid,
  index,
  date,
  boolean,
  unique,
  primaryKey,
} from "drizzle-orm/pg-core";

/**
 * Booking status lifecycle:
 *   pending        — row created, customer being redirected to Stripe Checkout
 *   confirmed      — Stripe webhook confirmed payment
 *   cancelled      — customer or operator cancelled, refund issued
 *   refund_failed  — cancellation attempted but Stripe refund failed (manual review)
 *   payment_failed — Stripe checkout expired or failed
 */
export type BookingStatus =
  | "pending"
  | "confirmed"
  | "cancelled"
  | "refund_failed"
  | "payment_failed";

/** How a booking got into the system. */
export type BookingSource = "site" | "phone" | "peek-import";

export const bookings = pgTable(
  "bookings",
  {
    id: uuid("id").primaryKey().defaultRandom(),

    /**
     * Tenant scope. Today everything is "tnt". When the platform goes
     * multi-tenant this is the column every query filters by.
     */
    tenantId: text("tenant_id").notNull().default("tnt"),

    /** Short human-readable confirmation code shown to customers, e.g. "B-7K9F2". */
    confirmationCode: text("confirmation_code").notNull().unique(),

    status: text("status").$type<BookingStatus>().notNull().default("pending"),

    serviceCode: text("service_code").notNull(),
    serviceLabel: text("service_label").notNull(),

    /** Full wizard state snapshot — preserves exact form values for support. */
    payload: jsonb("payload").notNull(),

    customerEmail: text("customer_email").notNull(),
    customerFirstName: text("customer_first_name").notNull(),
    customerLastName: text("customer_last_name").notNull(),
    customerPhone: text("customer_phone").notNull(),

    /** ISO 8601 of pickup time (stored with timezone). */
    pickupAt: timestamp("pickup_at", { withTimezone: true }).notNull(),

    /** Amounts in USD cents (Stripe convention). */
    subtotalCents: integer("subtotal_cents").notNull(),
    gratuityCents: integer("gratuity_cents").notNull().default(0),
    totalCents: integer("total_cents").notNull(),

    /** Stripe references — populated as the flow progresses. */
    stripeSessionId: text("stripe_session_id"),
    stripePaymentIntentId: text("stripe_payment_intent_id"),
    stripeRefundId: text("stripe_refund_id"),

    cancellationReason: text("cancellation_reason"),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),

    /**
     * Timestamp the confirmation email was successfully delivered to Resend.
     * Tracked separately from `status` so a webhook retry whose email step
     * previously failed can recover. NULL means: status may be confirmed but
     * we never managed to send the customer email yet — retry candidates.
     */
    confirmationEmailSentAt: timestamp("confirmation_email_sent_at", { withTimezone: true }),

    /**
     * Counter of failed email-send attempts. Useful for diagnostics on the
     * admin page; not currently used to gate retries.
     */
    confirmationEmailAttempts: integer("confirmation_email_attempts").notNull().default(0),

    /** Last email error message, if any — surfaced in the admin dashboard. */
    confirmationEmailLastError: text("confirmation_email_last_error"),

    /* ── Tour checkout (all nullable / defaulted) ─────────────────────────
     * Set only for bookings made through our own tour checkout. Transportation
     * rows leave every one of these NULL (or at its default), so nothing that
     * reads transportation bookings has to know they exist.
     * ──────────────────────────────────────────────────────────────────── */

    /** Tour product code from config/tours.json. NULL for transportation rows. */
    productCode: text("product_code"),
    /** Departure day in the tenant's timezone, "YYYY-MM-DD". */
    departureDate: date("departure_date", { mode: "string" }),
    /** Departure start time in the tenant's timezone, "HH:MM" (24h). */
    departureTime: text("departure_time"),
    /** Seats this booking takes (infants included). */
    guestCount: integer("guest_count"),
    /** Per-ticket products: e.g. {"adult":2,"child":1,"infant":0}. */
    ticketCounts: jsonb("ticket_counts").$type<Record<string, number>>(),
    /** Per-group products: the price tier id, e.g. "5-8". */
    groupTier: text("group_tier"),
    promoCode: text("promo_code"),
    discountCents: integer("discount_cents").default(0),
    /** Where the booking came from. */
    source: text("source").$type<BookingSource>().default("site"),
    /**
     * When an unpaid (`pending`) booking stops holding its seats. A pending row
     * past this time no longer counts toward capacity.
     */
    holdExpiresAt: timestamp("hold_expires_at", { withTimezone: true }),
    checkedInAt: timestamp("checked_in_at", { withTimezone: true }),
    reminderSentAt: timestamp("reminder_sent_at", { withTimezone: true }),
    reviewRequestSentAt: timestamp("review_request_sent_at", { withTimezone: true }),

    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("bookings_tenant_idx").on(table.tenantId),
    index("bookings_email_idx").on(table.customerEmail),
    index("bookings_status_idx").on(table.status),
    index("bookings_pickup_idx").on(table.pickupAt),
    index("bookings_product_departure_idx").on(table.productCode, table.departureDate),
  ]
);

/**
 * Per-departure changes made by the operator: close a date (or one start
 * time), or change how many seats a departure has.
 *
 * `time` NULL means "the whole day" for that product. The unique constraint
 * treats NULLs as equal, so there is at most one whole-day row and one row per
 * start time.
 */
export const departureOverrides = pgTable(
  "departure_overrides",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: text("tenant_id").notNull().default("tnt"),
    productCode: text("product_code").notNull(),
    date: date("date", { mode: "string" }).notNull(),
    /** "HH:MM", or NULL for the whole day. */
    time: text("time"),
    closed: boolean("closed").notNull().default(false),
    /** Seats for this departure. NULL = use the product's configured capacity. */
    capacity: integer("capacity"),
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique("departure_overrides_slot_unique")
      .on(table.tenantId, table.productCode, table.date, table.time)
      .nullsNotDistinct(),
    index("departure_overrides_date_idx").on(table.date),
  ]
);

/** Promo codes accepted by tour checkout. `code` is stored uppercase. */
export const promoCodes = pgTable("promo_codes", {
  id: uuid("id").primaryKey().defaultRandom(),
  tenantId: text("tenant_id").notNull().default("tnt"),
  code: text("code").notNull().unique(),
  percentOff: integer("percent_off").notNull(),
  /** Product codes the promo applies to. */
  productCodes: text("product_codes").array().notNull(),
  active: boolean("active").notNull().default(true),
  startsAt: timestamp("starts_at", { withTimezone: true }),
  endsAt: timestamp("ends_at", { withTimezone: true }),
  /** NULL = unlimited. */
  maxRedemptions: integer("max_redemptions"),
  timesRedeemed: integer("times_redeemed").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * One row per scheduled job per day, so a job that is triggered twice (Netlify
 * retries, or the two UTC schedules that cover daylight-saving time) does its
 * once-a-day work only once. Used by the operator manifest email.
 */
export const tourJobRuns = pgTable(
  "tour_job_runs",
  {
    tenantId: text("tenant_id").notNull().default("tnt"),
    job: text("job").notNull(),
    /** The tenant-local day the run was for. */
    runDate: date("run_date", { mode: "string" }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.tenantId, table.job, table.runDate] })]
);

export type Booking = typeof bookings.$inferSelect;
export type NewBooking = typeof bookings.$inferInsert;
export type DepartureOverride = typeof departureOverrides.$inferSelect;
export type PromoCode = typeof promoCodes.$inferSelect;
