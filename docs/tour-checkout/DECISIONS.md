# Tour checkout: decisions made during the build

Every choice the spec (`TOUR_BOOKING_MIGRATION.md`) did not spell out. Where there was a doubt, the rule was: do what Peek does today. Each one is easy to change; the place to change it is noted.

## Products and prices

| # | Decision | Why | Where to change |
|---|---|---|---|
| 1 | **Infant (under 2) ticket is free and takes a seat.** | Asked for in the spec; an infant still needs a seat on the vehicle. | `config/tours.json` |
| 2 | **A Best of LA booking needs at least one adult.** Children and infants cannot be booked alone. | A booking of only free infant tickets would be a $0 order; unaccompanied children are not something to accept online. | `requiredTicket` in `config/tours.json` |
| 3 | **No gratuity or extra fees on tours.** The price is the ticket price, less any promo. | Matches Peek. The transportation tip logic is not applied to tours. | n/a |
| 4 | **Free tickets are not shown as $0 lines on Stripe.** The guest breakdown is in the line description instead. | Stripe rejects zero-price lines in some setups, and it reads more cleanly. | `src/lib/tours/checkout.ts` |
| 5 | **Totals under $0.50 cannot be paid online.** | Stripe's minimum charge. Not reachable with today's prices. | same |
| 6 | **Booking window: today plus 3 calendar months.** | Peek's calendar shows roughly that far ahead. | `bookingWindowMonths` in `config/tours.json` |
| 7 | **Groups of 13 or more are sent to the contact form** (`/#contact`) and by phone; no payment is taken. | "The existing custom-quote path" is the contact section. | `customQuotePath` in `config/tours.json` |
| 8 | **Pickup area is a soft check**: an 8-mile circle around central Anaheim (covers Anaheim, Buena Park, Fullerton). Outside it the customer sees a note that we'll confirm coverage, and can still book. The owner sees "outside pickup area" on the booking. | A hard block would turn away hotels just past a line on a map. | `pickupArea` in `config/tours.json` |

## Holding seats and paying

| # | Decision | Why |
|---|---|---|
| 9 | **Seats are held for 30 minutes** from the moment the customer taps Pay. Stripe's payment page expires at the same time (plus 30 seconds); our hold runs 2 minutes longer than Stripe's page. | Stripe's shortest allowed expiry is 30 minutes. The 2-minute overlap means a customer can never pay for seats that were already given to someone else. |
| 10 | **A customer who backs out of Stripe gets their seats released at once.** The booking page does this when they return, and again when they tap Pay a second time. Only the browser that made the hold can release it, and a booking that was actually paid is never released. | Otherwise the customer's own held seats count against them. For a private tour, their own chosen date would show as taken. Found by the browser tests. |
| 11 | **A hold frees its seats by the clock, not by a message from Stripe.** Availability ignores any unpaid booking past its hold time. Stripe's "session expired" message then marks it failed for tidiness. | Seats come back even if Stripe's message is late or lost. |
| 12 | **Stripe's "expired" message only fails a tour booking that is still unpaid.** | A late "expired" for an old attempt must not undo a confirmed booking. Transportation behaviour is unchanged. |
| 13 | **Stripe's total must equal ours to the cent**, or the checkout is refused before the customer sees it. | The server always recomputes the price; this is the cross-check. |
| 14 | **A promo redemption is counted when the booking is confirmed**, not when checkout starts. With a redemption limit, two people paying at the same instant could both get the last use. | Counting at checkout start would burn redemptions on abandoned carts. DIRECT10 has no limit, so this does not arise today. |
| 15 | **The promo box retries once and keeps the code if the check fails** (network trouble), with "Tap Apply to try again". | A discount that arrived in a link should not vanish silently. |
| 16 | **Rate limits**: 20 promo checks and 20 hold releases per minute per visitor. | Stops code guessing. |

## The switch

| # | Decision | Why |
|---|---|---|
| 17 | **With the switch on `peek`, our checkout is closed, not just unlinked.** `/tours/book` sends visitors on to Peek and the booking endpoint refuses. Hand-entered admin bookings still work. | Seats should only be sold in one place at a time. It also makes rollback a real off switch. Admin entry must work before go-live so Peek bookings can be copied in (runbook step 4). |
| 18 | **Header and mobile "Book" buttons are page-aware**: on a product page they open that product; elsewhere they open the picker. | "Choosing the right product on each page." |
| 19 | **Analytics**: a Book click is recorded as `begin_checkout`; the hand-off to Stripe as `add_payment_info`; the success page fires the same purchase conversion as transportation, with the tour's value. Clicks inside the booking page itself are not counted as new Book clicks. | Standard GA4 names, no double counting. |
| 20 | **The promo button's look is unchanged**; "applied automatically" is in the text next to it and its tooltip. The promo banner link became an in-site link. One sentence on the transportation page that named Peek is reworded when the switch is on `site`. | Smallest visible change. |

## Emails and scheduled jobs

| # | Decision | Why |
|---|---|---|
| 21 | **Test emails never reach strangers.** If `TOUR_TEST_EMAIL_TO` is set, every tour email goes there with `[TEST → intended address]` in the subject. Off production with no test address, emails are only logged. | Spec rule. `TOUR_TEST_EMAIL_TO` must not be set on the live site. |
| 22 | **Scheduled functions wake hourly and act only at the right Pacific hour** (reminders 4 PM, manifest 4 PM, reviews 8 PM). | Netlify schedules are in UTC, which shifts by an hour with daylight saving. Checking the Pacific hour in our code keeps 4 PM at 4 PM all year. |
| 23 | **Safe to run twice.** Each reminder and review request is claimed on the booking before sending; the manifest is recorded per date in a small new table, `tour_job_runs`. | Spec rule. Tested by running each job twice. |
| 24 | **The manifest email is sent every evening, even with no guests.** | An empty manifest confirms the job is alive; silence would be ambiguous. |
| 25 | **Guests copied from Peek get no reminder or review email from us.** They are on the guest list and manifest. | Peek already emails them; two reminders from two systems would confuse. |
| 26 | **Moving a booking emails the customer the new details by default** (can be unticked). **Cancelling without refund does not email by default** (can be ticked). | A moved date must reach the guest. A no-refund cancellation is usually already being handled by phone. |
| 27 | **Operator emails go to the business inbox** (`info@tnttours.org`), as transportation notices already do. | Reuse. |

## Admin screens

| # | Decision | Why |
|---|---|---|
| 28 | **"Seats used" on the guest list = confirmed guests plus live unpaid holds**, with holds shown separately as "held in checkout". | The number matches what a customer can still buy. |
| 29 | **"Cancel + refund" only appears when there is a Stripe payment to refund.** Hand-entered bookings get "Cancel without refund". | Nothing to refund on a booking paid elsewhere. |
| 30 | **Close and capacity are set per departure.** The Private Tour also has "Close whole day". Reopening clears both. An empty capacity box restores the normal number. | Matches how the owner thinks about a day. |
| 31 | **Hand-entered bookings**: amount is prefilled with the list price and can be overwritten; a group of 13+ is allowed with a typed amount; email is optional and no confirmation is sent unless ticked; the pickup is plain text with no area check; "Override capacity" lets the owner book into a full, closed or vehicle-taken departure on purpose. | Phone bookings and Peek copies do not always fit the online rules. |
| 32 | **After a move or cancel you stay on the same day**, with a banner saying what happened. The print view is its own page and lists only departures that have bookings. | Less tapping; a clean sheet of paper. |
| 33 | **The admin "Logout" button text was made readable.** It was dark text on the dark header. | Noticed in the phone screenshots; one-line fix. |

## Data and plumbing

| # | Decision | Why |
|---|---|---|
| 34 | **Date and capacity overrides are stored per product**, not per vehicle. | The owner closes "the Universal run on the 14th", not "the van". The vehicle rule itself stays in config. |
| 35 | **A second, WebSocket connection to Neon is used for the seat-locking step only** (new dependency: `ws`). Everything else keeps the existing connection. | Neon's plain HTTP connection cannot hold a lock across several statements. |
| 36 | **A private Postgres on the developer machine** (`scripts/dev-db.sh`) is used for all development and tests, through a small proxy so the same Neon driver code runs. The database tests refuse to run unless the address is `localhost`. | `.env.local` points at production (see [BLOCKERS.md](BLOCKERS.md)). |
| 37 | **The browser tests use `stripe listen`** (Stripe CLI, installed with Homebrew) to deliver test webhooks, and pay on Stripe's real hosted test page. The test server refuses to start with anything but an `sk_test_` key. | Spec. |
| 38 | **The browser tests may retry.** The Next dev server occasionally restarts itself when its memory runs high (seen on pages this work did not touch); a retry reruns the ordered tests on the fresh server. | Avoids false failures. Not a production concern: production does not run the dev server. |
| 39 | **Three lint errors that were already on the success page were fixed** while that page was being edited. A type error that was already in `src/lib/pricing/engine.test.ts` was left alone; it does not affect the build or the tests. | Needed for a clean `npm run lint`; out of scope otherwise. |
