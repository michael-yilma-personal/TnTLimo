CREATE TABLE "departure_overrides" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" text DEFAULT 'tnt' NOT NULL,
	"product_code" text NOT NULL,
	"date" date NOT NULL,
	"time" text,
	"closed" boolean DEFAULT false NOT NULL,
	"capacity" integer,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "departure_overrides_slot_unique" UNIQUE NULLS NOT DISTINCT("tenant_id","product_code","date","time")
);
--> statement-breakpoint
CREATE TABLE "promo_codes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" text DEFAULT 'tnt' NOT NULL,
	"code" text NOT NULL,
	"percent_off" integer NOT NULL,
	"product_codes" text[] NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"starts_at" timestamp with time zone,
	"ends_at" timestamp with time zone,
	"max_redemptions" integer,
	"times_redeemed" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "promo_codes_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "tour_job_runs" (
	"tenant_id" text DEFAULT 'tnt' NOT NULL,
	"job" text NOT NULL,
	"run_date" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tour_job_runs_tenant_id_job_run_date_pk" PRIMARY KEY("tenant_id","job","run_date")
);
--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "product_code" text;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "departure_date" date;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "departure_time" text;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "guest_count" integer;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "ticket_counts" jsonb;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "group_tier" text;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "promo_code" text;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "discount_cents" integer DEFAULT 0;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "source" text DEFAULT 'site';--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "hold_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "checked_in_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "reminder_sent_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "review_request_sent_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "departure_overrides_date_idx" ON "departure_overrides" USING btree ("date");--> statement-breakpoint
CREATE INDEX "bookings_product_departure_idx" ON "bookings" USING btree ("product_code","departure_date");--> statement-breakpoint
-- Seed the site promo. Must match SITE_PROMO in src/lib/sitePromo.ts
-- (src/lib/tours/promoSeed.test.ts fails if the two drift apart).
INSERT INTO "promo_codes" ("code", "percent_off", "product_codes", "active")
VALUES ('DIRECT10', 10, ARRAY['best-of-la']::text[], true)
ON CONFLICT ("code") DO NOTHING;
