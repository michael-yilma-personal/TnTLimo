# Move all tour checkout from Peek to tnttours.org

**Audience:** Claude Code, working in this repo mostly unattended.
**Owner:** Michael. He has little time to test, so the work ships in **one build + one cutover**, not phases.
**Goal:** Customers book and pay for all three Peek products on our own site, through the same stack the transportation booking already uses (Next.js on Netlify → Neon Postgres via Drizzle → Stripe Checkout → Stripe webhook → Resend emails → admin dashboard). Peek is only used afterwards to serve bookings already made there.

Read this whole file before writing code. Then read `AGENTS.md` (this Next.js version differs from your training data: check `node_modules/next/dist/docs/` before using any Next API) and `docs/superpowers/specs/2026-07-05-booking-detail-surfacing-design.md`.

---

## 0. How to work (rules for running unattended)

1. Work on branch `feat/own-tour-checkout`, created from `main`. Commit after each finished section below, with a clear message. **Never push to or merge into `main`.** Push the branch only if a remote is configured; the merge is Michael's call.
2. **Do not stop to ask questions.** When something is unclear, pick the option that matches how Peek works today (section 2), write it down in `docs/tour-checkout/DECISIONS.md`, and continue. Only these stop the work: a failing build you cannot fix after 3 real attempts, or a step that needs a live key, the production database or a real customer.
3. **Hard limits:**
   - Stripe: test mode keys only (`sk_test_…`). Never touch live keys or the live Stripe dashboard.
   - Database: run migrations only against the local/dev database in `.env.local`. If `DATABASE_URL` there points at production (check the Neon host and ask yourself whether real bookings live there: look for rows with `status = 'confirmed'` and real-looking emails), stop and write that in `docs/tour-checkout/BLOCKERS.md` instead of migrating. Migrations must be **additive only** (new tables, new nullable columns). Never drop or rename anything the transportation booking uses.
   - Email: never send to anyone but test addresses. In dev, route all tour emails to `TOUR_TEST_EMAIL_TO` if it is set; otherwise log them to the console.
   - Peek: do not change anything in Peek. Do not call Peek's API.
   - Do not change transportation booking behaviour. Its tests must still pass.
4. Reuse, don't fork. Follow the patterns already in `src/lib/booking/*`, `src/app/api/bookings/*`, `src/app/api/stripe/webhook/route.ts`, `src/app/admin/*`, `src/lib/booking/email/*`, `src/lib/tenant.ts`. Server always recomputes prices; the client total is never trusted (same rule as `computeBookingPrice`).
5. Keep the site's look: warm black and gold (`#c9a96e`), Cormorant headings, Geist body, mobile first. Most customers book on a phone.
6. Write tests as you go (Vitest is already set up). Before finishing, `npm run lint`, `npm test` and `npm run build` must all pass.

---

## 1. What "done" looks like

- A customer can book any of the three products on our site: pick date → time → tickets/group size → pickup hotel → contact details → (promo code) → pay with Stripe → confirmation page + email.
- Seats can never be oversold, including two people paying for the last seats at the same moment.
- Admin can see each day's guest list (the "manifest"), check guests in, close a date, change capacity, move a booking to another date, cancel with refund, and enter a phone or Peek booking by hand.
- Reminder email the day before, review request after the tour, and a next-day manifest email to the operator.
- One environment switch moves every "Book" button between Peek and our checkout, so going live and rolling back are both one change.
- A short test script for Michael and a cutover runbook are written (section 9).

---

## 2. The products (copy of how Peek is set up today)

Put all of this in **`config/tours.json`**, loaded and validated with zod in `src/lib/tours/config.ts`. No product facts hard-coded in components. All times are `America/Los_Angeles` (use `getTenant().timezone`).

### 2.1 Best of LA Tour (shared group tour)
- Code: `best-of-la`. Site page: `/los-angeles-hollywood-tour-from-anaheim`.
- Pricing: **per ticket**. Adult **$96**, Child (2–12) **$89**. Infants under 2: add an "Infant (under 2), free" ticket that counts toward seats. Record this in DECISIONS.md.
- Departure: daily at **8:00 AM** (confirmed 2027-01-01; see section 10, item 1).
- Capacity: **24 guests** per departure, shared by all bookings.
- Pickup: from a hotel in Anaheim, Buena Park or Fullerton. Pickup window text comes from `pickupWindowText` in config (see section 10, item 1).
- Booking cutoff: **midnight the day before** (no same-day bookings online).
- Cancellation: free cancellation with full refund up to **24 hours** before departure (the existing `cancellationWindowHours`).
- Promo: **DIRECT10** = 10% off, this product only.

### 2.2 Private Tour (whole vehicle)
- Code: `private-tour`. Site page: `/private-los-angeles-tour`.
- Pricing: **per group**, by group size: 1–4 **$590**, 5–8 **$690**, 9–10 **$790**, 11–12 **$890**. 13 or more guests → send to the existing custom-quote path (don't take payment).
- Start times: **8:00 AM, 9:00 AM or 10:00 AM**; each runs 6 hours (ends 2, 3 or 4 PM).
- Exclusive: one booking takes the vehicle. No other booking can share it.
- Extra questions: pickup location (required), drop-off location if different (optional). The description says guests can be dropped at a local airport afterwards, so keep drop-off as free text.
- Cutoff: midnight the day before. Cancellation: 24 hours, full refund.

### 2.3 Universal Studios Transportation from Anaheim
- Code: `universal-transport`. Site page: `/universal-studios-transportation-anaheim`.
- Pricing: **per group**: 1–4 **$260**, 5–6 **$360**, 7–8 **$460**, 9–10 **$560**, 11–12 **$660**. 13+ → custom quote.
- Departure: daily at **8:15 AM** hotel pickup; return pickup from Universal typically 6:00–7:00 PM (show as info text).
- Capacity: **14 guests** per departure, shared by several bookings.
- Extra questions: pickup location (required), drop-off location if different (optional).
- Cutoff: midnight the day before. Cancellation: 24 hours, full refund.

### 2.4 Shared vehicle (important)
In Peek, the Private Tour and Universal both draw on the same single vehicle (one 14-seat vehicle). Copy that rule:
- Config `resources: [{ "id": "sprinter", "units": 1, "seats": 14 }]`; Private Tour and Universal list `"resource": "sprinter"`. Best of LA has its own capacity (24) and no shared resource.
- On a given date, the vehicle is either doing **one Private Tour** or **the Universal run**, not both: their time windows overlap (8 AM to evening).
  - A confirmed or held Private Tour on a date → Universal shows sold out that date, and the other private start times too.
  - A confirmed or held Universal booking with ≥1 guest on a date → Private Tour shows unavailable that date.
- Make this rule config-driven (resource units + each product's start/end time), not special-cased in code, so the owner can add a second vehicle later by changing `units` to 2.

### 2.5 Common
- Review link for post-tour emails: `https://r3.direct/rv33mm`.
- Default "blackout" dates: none. Admin can add them.
- Group products: max 12 per booking online.

---

## 3. Data model (Drizzle, additive migration)

Generate with `npm run db:generate`, apply to the dev DB with `npm run db:migrate` (rules in section 0.3).

1. **Extend `bookings`** (all new columns nullable or with defaults, so existing transportation rows and code are untouched):
   - `product_code text` (null for transportation rows)
   - `departure_date date`, `departure_time text` (`"08:00"`)
   - `guest_count integer`
   - `ticket_counts jsonb` (for example `{"adult":2,"child":1,"infant":0}`), `group_tier text` for group products
   - `promo_code text`, `discount_cents integer default 0`
   - `source text default 'site'`: `'site' | 'phone' | 'peek-import'`
   - `hold_expires_at timestamptz` (when an unpaid hold stops counting)
   - `checked_in_at timestamptz`
   - `reminder_sent_at timestamptz`, `review_request_sent_at timestamptz`
   - Index on `(product_code, departure_date)`.
   - Keep using existing `service_code`/`service_label` (set `service_code = product_code`), `pickup_at` (departure start as timestamptz), `payload` (full form snapshot), Stripe columns, status lifecycle, confirmation code, email tracking columns.
2. **New table `departure_overrides`**: `id`, `tenant_id`, `product_code` (or `resource_id`), `date`, `time` (null = whole day), `closed boolean`, `capacity integer` (null = default), `note`, timestamps. Unique on `(tenant_id, product_code, date, time)`.
3. **New table `promo_codes`**: `code` (unique, uppercase), `percent_off`, `product_codes text[]`, `active boolean`, `starts_at`, `ends_at`, `max_redemptions`, `times_redeemed`, timestamps. Seed **DIRECT10**: 10%, `['best-of-la']`, active, no end date. Make `src/lib/sitePromo.ts` read from the same source (or a shared constant used by both the seed and the banner) so the banner and checkout cannot drift apart. Update its comment: the discount now lives in our checkout, not Peek.

---

## 4. Availability and overbooking (the core)

`src/lib/tours/availability.ts`, pure functions plus one DB-backed function, all with tests.

- **Seats taken** for a departure = sum of `guest_count` of bookings with that `product_code`, date and time where `status = 'confirmed'`, **or** `status = 'pending'` and `hold_expires_at > now()`.
- **Capacity** = override capacity if set, else config. Closed override or blackout → 0.
- **Resource rule** from 2.4 is applied on top.
- **Cutoff**: departures at or after midnight Pacific of the current day are not bookable (that is, earliest bookable date is tomorrow).
- `GET /api/tours/availability?product=…&from=YYYY-MM-DD&to=YYYY-MM-DD` → per date: each start time with `seatsLeft`, `available`. Cache-Control `no-store`. Max range 62 days. The booking calendar shows 3 months ahead; render sold out and closed dates as disabled.

**Concurrency (must not oversell):** booking creation runs in one database transaction that takes an advisory lock for the departure (and for the resource if the product uses one): `SELECT pg_advisory_xact_lock(hashtext($key))`, then re-counts seats, then inserts the `pending` booking with `hold_expires_at = now() + 30 minutes`, then commits. Check `src/lib/booking/db.ts`: if it uses the Neon **HTTP** driver, which can't run interactive transactions, add a second export using the Neon **WebSocket Pool** driver (`@neondatabase/serverless` `Pool` + `drizzle-orm/neon-serverless`) and use it only for this path. Write a test that fires 10 parallel creates at a departure with 3 seats left and asserts exactly the right number succeed (run it against the dev DB, skipped when no `DATABASE_URL`).

Stripe Checkout session: `expires_at` = the same 30 minutes (Stripe's minimum). On `checkout.session.expired`, mark the booking `payment_failed` (existing handler already does this; make sure it also applies to tour bookings).

---

## 5. Pricing and promo

`src/lib/tours/pricing.ts` (pure, tested; shared by client summary and server):
- Per-ticket: Σ count × price. Per-group: tier price by guest count.
- Promo: validate on the server (exists, active, in date range, product allowed, under max redemptions); discount = round(subtotal × percent / 100) in cents; never below $0.
- No gratuity step for tours (Peek had none). Note this in DECISIONS.md.
- `POST /api/tours/promo` validates a code for the live summary (returns discount or a friendly error). Rate-limit lightly (in-memory per IP is fine).
- Stripe line items: one line per ticket type (or one line for the group tier), and apply the discount as a Stripe coupon created on the fly with `amount_off` equal to our computed discount, `duration: once`. Our computed total is the truth; the Stripe total must match it exactly. Assert that in code.
- Increment `times_redeemed` only when the webhook confirms payment.

---

## 6. Customer booking flow

New route **`/tours/book?product=<code>`** (and accept `&promo=DIRECT10` to prefill). One component `src/components/tours/TourBookingFlow.tsx`, built from the same UI pieces and step style as `TransportationBookingWizard.tsx`, but much smaller. Steps on one page, mobile first:

1. **Date**: month calendar from the availability API; disabled days greyed; shows "X seats left" when fewer than 6.
2. **Time**: only for Private Tour (8/9/10 AM). Others show the fixed time as text.
3. **Guests**: ticket steppers (Best of LA) or a guest count with the tier price shown live (group products). Cap by seats left and by 12 for group products; at 13+ show the custom-quote link.
4. **Pickup**: hotel or address using the existing `GoogleAddressAutocomplete` (fallback `AddressAutocomplete`), with a soft check against the Anaheim / Buena Park / Fullerton area using `src/lib/geo/service-area.ts`. Outside the area → warning text, not a block. Drop-off field for Private Tour and Universal.
5. **Contact**: first name, last name, email, phone, notes.
6. **Promo code** field + live price summary (subtotal, discount, total).
7. **Pay** → `POST /api/tours/bookings/create` → redirect to Stripe Checkout.

Then reuse `/booking/success` (show tour details) and `/booking/[code]` (manage/cancel page) with tour-aware text. Cancellation through the manage page follows the existing 24-hour rule and refund code; it must free the seats (status `cancelled` already excludes them from the count).

Also add the product picker at `/tours/book` with no `product` param (three cards).

`POST /api/tours/bookings/create`: zod-validate, recompute price, run the locked transaction (section 4), create the Stripe Checkout session through the existing `getStripe()` / `withTenantStripe` helpers, store `stripe_session_id`, return the URL. Same error/diagnostic-id pattern as `src/app/api/bookings/create/route.ts`.

---

## 7. Webhook, emails, scheduled jobs

- **Webhook**: extend `src/app/api/stripe/webhook/route.ts` so tour bookings go through the same two stages (confirm, then send email). Redeem the promo on confirm. Keep it idempotent.
- **Emails** (`src/lib/booking/email/templates/`): make `describeBooking()` understand tour bookings (product, date, time, pickup window, guests by ticket type, pickup and drop-off, promo and discount, total, manage link). Customer confirmation must include: what to bring/know if set in config, the pickup window, the cancellation policy, and phone number.
- **Scheduled jobs** with Netlify Scheduled Functions (check the current Netlify docs for the Next.js runtime; put them in `netlify/functions/`), each calling a protected internal API route (`CRON_SECRET` header):
  - Daily **4:00 PM Pacific**: reminder email for every confirmed booking departing tomorrow (sets `reminder_sent_at`).
  - Daily **4:05 PM Pacific**: next-day manifest email to the operator (`getTenant().supportEmail`): per product and time, guests, ticket mix, pickup address, phone, notes. Also link to the admin manifest.
  - Daily **8:00 PM Pacific**: review request for bookings that departed today and were not cancelled (sets `review_request_sent_at`; link `https://r3.direct/rv33mm`).
  - Make each job safe to run twice.

---

## 8. Admin (mobile-friendly, behind the existing admin login)

Under `/admin/tours`:
- **Manifest** (default view): pick a date (defaults to today, Pacific). For each product and time: seats used / capacity, list of bookings (name, phone as `tel:` link, guests by type, pickup, drop-off, notes, paid total, source), a **Check in** toggle per booking, and a **Print** view. Big tap targets; this replaces the Peek app on the owner's phone.
- **Calendar**: next 60 days per product with seats used/capacity; buttons to **close/reopen a date or time** and **change capacity** (writes `departure_overrides`).
- **Booking actions** (reuse existing confirm/cancel/resend components where possible): cancel with full refund (existing), cancel without refund (sets status, no Stripe call; requires a reason), **move to another date/time** (re-checks availability under the same lock; emails the customer the new details).
- **New booking by hand**: same fields as the customer flow, plus `source` (phone / peek-import) and "paid outside our system" (no Stripe; status `confirmed`; optional amount recorded). It must respect capacity, with an explicit "override capacity" checkbox for the owner. This is how future Peek bookings get copied in at cutover.
- Add tour bookings to the existing `/admin/bookings` list with a filter (Tours / Transportation).

---

## 9. Switch, tests and handover

### 9.1 One switch for all buttons
- New env `NEXT_PUBLIC_TOUR_CHECKOUT` = `peek` (default) or `site`.
- Add `tourBookingHref(productCode, opts?)` in `src/lib/siteBooking.ts`: returns `PEEK_BOOKING_URL` when `peek`, else `/tours/book?product=…` (+ `&promo=DIRECT10` for Best of LA while the promo is active). Replace every `PEEK_BOOKING_URL` usage (Header, MobileCTA, FinalCTA, Services, PromoBanner, ServiceHero, ServiceCTA, the three product pages) with this helper, choosing the right product on each page. Universal page → `universal-transport`; generic "Book a Tour" → the `/tours/book` picker.
- When `site`: internal links open in the same tab (no `target="_blank"`); FAQ text no longer mentions Peek; `PromoCodeButton` says the code is applied automatically; `ConversionListeners` tracks a begin-checkout event instead of the Peek click; the success page fires the same purchase conversion as transportation, with the tour's value.
- Keep `PEEK_BOOKING_URL` in place for rollback.

### 9.2 Tests you run yourself
- Unit: pricing (every tier edge: 4/5, 8/9, 10/11, 12/13), promo rules, cutoff around midnight Pacific (DST dates too), resource rule (private blocks Universal and the reverse), capacity math with holds and expiry.
- Concurrency test from section 4.
- End-to-end with Playwright (add as a dev dependency) against `next dev` with Stripe test keys and `stripe listen --forward-to localhost:3000/api/stripe/webhook` (install the Stripe CLI if missing; if you can't, call the webhook handler with a signed test event built with `stripe.webhooks.generateTestHeaderString`). Flows: book Best of LA with DIRECT10 and card 4242 4242 4242 4242 → confirmed, seats reduced, email rendered; book a Private Tour → Universal shows unavailable that day; abandon checkout → seats come back after expiry (simulate time); cancel from the manage page → refund called and seats freed; admin manual booking and move-date.
- Phone layout check at 390 px wide for the booking flow and the manifest (Playwright screenshots in `docs/tour-checkout/screens/`).

### 9.3 Write these files for Michael
- `docs/tour-checkout/DECISIONS.md`: every choice you made that this file didn't spell out.
- `docs/tour-checkout/TEST-CHECKLIST.md`: **one 15-minute session** on the beta site in Stripe test mode, written for a non-developer: about 8 numbered steps with what he should see after each. Include the test card.
- `docs/tour-checkout/CUTOVER.md`: the go-live runbook in section 9.4, with exact env var names and values to set in Netlify (no secrets in the file).
- `docs/tour-checkout/SUMMARY.md`: what was built, files touched, how to roll back, open questions.

### 9.4 Cutover runbook (Michael does this once, ~30–45 min)
1. Merge the branch; deploy to beta with `NEXT_PUBLIC_TOUR_CHECKOUT=site`, test keys; run TEST-CHECKLIST.
2. Run the migration on production (`npm run db:migrate` with the production `DATABASE_URL`). It is additive, so the live transportation booking keeps working.
3. Pick a **cutover date**. In Peek, add **Blackout Dates** for all three products from that date onward (existing Peek bookings stay and are served as usual).
4. For Peek bookings **on or after** the cutover date, enter each in `/admin/tours` → New booking → source `peek-import`, paid outside system, so seats and manifests are right. (List them from Peek → Orders, filtered by activity date.)
5. Set `NEXT_PUBLIC_TOUR_CHECKOUT=site` on production, redeploy.
6. Make one real booking with a real card for a cheap Universal or Best of LA ticket and refund it from the admin page.
7. **Rollback** at any time: set `NEXT_PUBLIC_TOUR_CHECKOUT=peek`, redeploy, remove the Peek blackout dates.
8. After 2–4 weeks with no Peek bookings left to serve, review the Peek contract/notice period.

---

## 10. Open items (use these defaults, list them in SUMMARY.md)

1. **Settled 2027-01-01: pickup and tour start at 8:00 AM** (replaces 8:30–9:00 AM pickup, 9:00 AM start, set 2026-12-28). The original note follows. **Best of LA pickup time conflicts across sources.** Peek's description says "pick up between 8:30 and 9 AM, tour begins at 9 AM", Peek's calendar slot is 8:00 AM, and the website says pickup "typically 7:45–8:00 AM". Store the departure as 8:00 AM, use `pickupWindowText: "Hotel pickup between 7:45 and 8:00 AM. We'll text you the exact time the evening before."` (matches the website), and flag it at the top of SUMMARY.md so Michael confirms with the owner before go-live.
2. Infant (under 2) ticket: free, counts toward capacity.
3. Shared vehicle rule: section 2.4 mirrors Peek's single "vehicle" resource. Changeable in config.
4. Peek's per-booking fee disappears; Stripe's normal card fees apply. No booking fee is added to customers.

When everything in sections 3–9 is done and lint, tests and build pass, finish with a short message listing: branch name, the four docs paths, the open items, and anything in BLOCKERS.md.
