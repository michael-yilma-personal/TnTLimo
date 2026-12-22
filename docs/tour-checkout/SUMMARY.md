# Tour checkout: summary

> **Confirm before go-live: Best of LA pickup time.** Three sources disagree. Peek's description says "pick up between 8:30 and 9 AM, tour begins at 9 AM". Peek's calendar slot is 8:00 AM. The website says pickup is "typically 7:45–8:00 AM". The new checkout stores the departure as **8:00 AM** and tells customers **"Hotel pickup between 7:45 and 8:00 AM. We'll text you the exact time the evening before."** (matching the website). This wording is on the booking page, the confirmation email and the reminder email. Please confirm the right time with the owner. It is one line to change: `pickupWindowText` in `config/tours.json`.

> **One thing was not done: the database change has not been applied to any Neon database.** `.env.local` points at production, so it was left alone. Details in [BLOCKERS.md](BLOCKERS.md); the step is in [CUTOVER.md](CUTOVER.md).

Branch: `feat/own-tour-checkout` (from `main`, not merged). The live site behaves exactly as before until the switch is turned on.

## What was built

**For customers**
- `/tours/book`: choose a tour, then one page to pick date, start time, tickets or group size, pickup hotel, contact details and promo code, and pay with Stripe. Phone-first, in the site's look.
- All three products, with Peek's prices and rules: Best of LA (per ticket, 24 seats), Private Tour (per group, three start times, takes the vehicle), Universal (per group, 14 seats). Groups of 13+ are sent to a quote request.
- DIRECT10 (10% off Best of LA) arrives applied from the site's Book buttons.
- Confirmation page and email, a "Manage your booking" page with self-service cancel and refund up to 24 hours before departure.
- Reminder email the evening before; review request the evening after.

**No overselling**
- Seats are held for 30 minutes while a customer pays, and released at once if they back out.
- Two people going for the last seats at the same moment: one gets them, the other is told the date just sold out. Tested with 10 simultaneous bookings for 3 seats: exactly 3 succeed.
- The Private Tour and Universal share the one vehicle: a booking for either takes the other off sale that day. Adding a second vehicle later is a one-number change in `config/tours.json`.

**For the owner** (`/admin/tours`, behind the existing admin login)
- Daily guest list with tap-to-call, check-in, and a print view.
- Calendar: close or reopen a date, change capacity.
- Move a booking to another date; cancel with refund; cancel without refund.
- Enter a phone booking or a Peek booking by hand.
- The existing bookings list has a Tours / Transportation filter.
- An email each evening with tomorrow's guest list.

**The switch**
- `NEXT_PUBLIC_TOUR_CHECKOUT`: `peek` (default, today's behaviour) or `site`. One setting moves every Book button, and turns our checkout page on or off.

Screens at phone width are in [`screens/`](screens/).

## How it was checked

| Check | Result |
|---|---|
| `npm run lint` | passes (0 errors; 2 warnings that were there before, in files this work did not touch) |
| `npm test` | 244 tests pass. Includes all 123 that existed before, so transportation pricing and booking logic is unchanged |
| `npm run build` | passes |
| `npm run test:db` (seat locking against a real Postgres) | 17 tests pass. With the lock removed on purpose, the test fails (10 of 10 bookings get through), so it does test what it claims |
| `npm run test:e2e` (a real browser, Stripe test mode, the 4242 card) | 7 tests pass: paid booking with DIRECT10; Private Tour blocks Universal; abandoned checkout frees seats; back out and retry; cancel and refund from the manage page; admin hand entry, check-in and move; admin close date and capacity |
| Scheduled jobs | Each run twice by hand: second run sends nothing. Refused without the secret |
| Phone layout, 390 px | 13 screenshots, no sideways scrolling on any |
| Switch left on `peek` | Production build still links to Peek everywhere; `/tours/book` forwards to Peek |

Not checked, because it cannot be from a developer machine: the seat lock against Neon itself, and Netlify firing the scheduled functions. Both are covered by steps in the test checklist and runbook. See [BLOCKERS.md](BLOCKERS.md).

## Rolling back

Set `NEXT_PUBLIC_TOUR_CHECKOUT=peek`, redeploy, remove the Peek blackout dates. Bookings already taken on the site stay manageable. Nothing in the database needs undoing. Full detail: [CUTOVER.md](CUTOVER.md) step 8.

## Open questions

From the spec's list:

1. **Best of LA pickup time**: see the top of this page.
2. **Infant (under 2) ticket** is free and counts toward the 24 seats. Confirm that is how the owner wants it.
3. **Shared vehicle**: Private Tour and Universal cannot both run on one day, as in Peek. Change `units` in `config/tours.json` when there is a second vehicle.
4. **Fees**: Peek's per-booking fee goes away; Stripe's normal card fee applies. No booking fee is added for customers.

Found during the build:

5. **Which database does the beta site use?** If it shares production's, the checklist's test bookings sit beside real ones until cancelled, and the database step happens once, not twice.
6. **Stripe webhook events.** Both the test and live webhook endpoints should have `checkout.session.completed`, `checkout.session.expired` and `checkout.session.async_payment_failed` ticked. Seats are released by the clock either way; "expired" only tidies the booking's status.
7. **`.env.local` points at production.** Worth pointing at a development database so a local command cannot reach live bookings.
8. **Private Tour pickup wording** is "Your guide meets you at your pickup location at your chosen start time. The tour runs six hours." Written for this build; adjust in `config/tours.json` if the owner words it differently.
9. **Evening manifest email** goes to `info@tnttours.org`. Say if the driver or owner should get it at another address.

## Files touched

About 130 files (13 of them screenshots); roughly 12,500 lines added, about 170 changed in existing files.

**New**
- `config/tours.json`: all product facts (prices, times, capacity, vehicle, wording).
- `drizzle/0003_tour_checkout.sql`: the database change (adds only).
- `src/lib/tours/`: config loader, pricing, promo, availability, seat locking (`reserve.ts`), Stripe checkout, emails, guest list, scheduled jobs, admin actions, and their tests.
- `src/lib/booking/email/templates/tour*.ts`: confirmation, reminder, review, moved, manifest emails.
- `src/app/tours/book/`, `src/components/tours/`: the customer booking page.
- `src/app/admin/tours/`, `src/components/tours/admin/`: guest list, print view, calendar, new booking.
- `src/app/api/tours/`, `src/app/api/admin/tours/`, `src/app/api/internal/tours/jobs/`: the endpoints behind them.
- `netlify/functions/tour-*.mjs`: the three scheduled functions.
- `e2e/`, `playwright.config.ts`: browser tests. `scripts/dev-db.sh`, `scripts/dev-ws-proxy.mjs`, `scripts/dev-db-migrate.mjs`, `scripts/e2e-server.sh`, `scripts/tour-screens.mjs`, `scripts/screenshot.mjs`: local database and test tooling.
- `docs/tour-checkout/`: these documents and the screenshots. `TOUR_BOOKING_MIGRATION.md`: the spec.

**Existing files changed**
- Database and booking core: `src/lib/booking/schema.ts` (new nullable columns and tables), `db.ts` (adds the locking connection), `describeBooking.ts`, `email/send.ts`, `email/templates/confirmation.ts` and `cancellation.ts` (tour wording; transportation wording unchanged).
- Payments: `src/app/api/stripe/webhook/route.ts` (confirms tour bookings, counts the promo), `src/app/api/bookings/[id]/confirm/route.ts`.
- Customer pages: `src/app/booking/success/page.tsx`, `src/app/booking/[code]/page.tsx` (show tour details).
- The switch: `src/lib/siteBooking.ts`, `src/lib/sitePromo.ts`, `src/lib/analytics/conversions.ts`, and every place a Book button lives: `Header`, `MobileCTA`, `FinalCTA`, `Services`, `PromoBanner`, `PromoCodeButton`, `FAQ`, `service/ServiceHero`, `service/ServiceCTA`, `analytics/ConversionListeners`, the three product pages, `src/app/page.tsx`, `src/app/layout.tsx`, `src/app/transportation/page.tsx`.
- Admin: `src/app/admin/layout.tsx` (menu), `src/app/admin/bookings/page.tsx` (filter), `AdminCancelButton`, `AdminResendEmailButton`, `AdminLogoutButton`.
- Project: `package.json`, `package-lock.json` (adds `ws`; dev-only `@playwright/test`, `@types/ws`; new scripts), `.gitignore`, `.env.example`.

## Where to read next

- [TEST-CHECKLIST.md](TEST-CHECKLIST.md): the 15-minute test on beta.
- [CUTOVER.md](CUTOVER.md): going live, and rolling back.
- [DECISIONS.md](DECISIONS.md): the choices made where the spec was silent.
- [BLOCKERS.md](BLOCKERS.md): what could not be done from here.
