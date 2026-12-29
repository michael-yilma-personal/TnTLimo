# Tour checkout: go-live runbook

Done once, about 30–45 minutes. Every step can be undone; rollback is step 8.

> **Do the steps in order. Never deploy this code to a site before its database has the change in step 2.** The code reads the new `bookings` columns on every booking, so without them transportation bookings fail too, even with the switch on `peek`.

Nothing in this file is a secret. Where a value is a secret, the file says where to find it instead.

All settings are in **Netlify → Site configuration → Environment variables**. A change to any setting whose name starts with `NEXT_PUBLIC_` only takes effect after a new deploy (**Deploys → Trigger deploy → Deploy site**).

---

## 1. Set up beta

Beta runs the `feat/own-tour-checkout` branch. **Do not merge to `main` yet**: that deploys to the live site, and comes in step 2. First apply the database change to **the database beta uses** (same command as step 2, with beta's connection string). Then on the **beta** site set:

| Variable | Value on beta |
|---|---|
| `NEXT_PUBLIC_TOUR_CHECKOUT` | `site` |
| `STRIPE_SECRET_KEY` | the Stripe **test** secret key (starts `sk_test_`) |
| `STRIPE_WEBHOOK_SECRET` | the signing secret (starts `whsec_`) of the **test-mode** webhook endpoint for beta, see below |
| `TOUR_TEST_EMAIL_TO` | your own email address. Every tour email from beta goes here instead of to the address typed in the form |
| `CRON_SECRET` | any long random text, e.g. the output of `openssl rand -hex 32` |

Leave the existing variables (`DATABASE_URL`, `RESEND_API_KEY`, `BOOKING_TOKEN_SECRET`, `ADMIN_USER`, `ADMIN_PASS`, the Google keys) as they are.

**Stripe webhook for beta.** In the Stripe dashboard, in test mode, under Developers → Webhooks, there should be an endpoint for `https://<beta address>/api/stripe/webhook` listening for these three events. This is the same endpoint the transportation booking already uses; just confirm all three are ticked:

- `checkout.session.completed`
- `checkout.session.expired`
- `checkout.session.async_payment_failed`

Then redeploy beta and run [TEST-CHECKLIST.md](TEST-CHECKLIST.md).

> Check which database beta's `DATABASE_URL` points at. If beta shares the production database, the database change in step 2 is the same single run, and the test bookings from the checklist sit next to real ones until you cancel them (the checklist's "Tidy up" does that).

## 2. Update the production database, then merge

**2a. Database first.**

The change only adds things: three new tables and thirteen new columns on `bookings`. It removes and renames nothing, so the current live site keeps working during and after it.

Take a restore point first: Neon → Branches → Create branch takes a few seconds.

Then, from the project folder:

```
DATABASE_URL="<production connection string from Neon>" npm run db:migrate
```

Paste the connection string from the Neon console (Connection details → pooled connection). Do not save it in a file.

**Check it worked:** the command finishes without an error, and in Neon → Tables you can see `departure_overrides`, `promo_codes` and `tour_job_runs`. If it failed, stop here and do not merge.

**2b. Then merge.** Make sure `NEXT_PUBLIC_TOUR_CHECKOUT` on production is `peek` or not set, then merge `feat/own-tour-checkout` into `main` and let it deploy. Customers still book tours through Peek.

**Check it worked:** `/admin/tours` on the live site loads and shows today's date with "No bookings", `/admin/bookings` still lists the existing bookings, and a Book button still opens Peek.

## 3. Pick the cutover date and black it out in Peek

Choose the first date that will be sold on our site. In Peek, add **Blackout Dates** from that date onward for all three products (Best of LA, Private Tour, Universal). Existing Peek bookings stay and are served as usual; Peek just stops selling new ones.

## 4. Copy forward Peek bookings into our system

For each Peek booking **on or after** the cutover date (Peek → Orders, filtered by activity date):

`/admin/tours` → **New booking** → fill in tour, date, guests, hotel, name, phone → Source **Copied from Peek** → Reference: the Peek booking number → leave "Email the customer a confirmation" unticked → **Save booking**.

No card is charged. This makes our seat counts and guest lists correct from day one. Hand-entered bookings work while the switch is still on `peek`, so do this before step 5.

Guests copied from Peek do not get our reminder or review emails (Peek already sends its own). They do appear on the guest list and the evening manifest email.

## 5. Turn it on

On the **production** site set:

| Variable | Value on production |
|---|---|
| `NEXT_PUBLIC_TOUR_CHECKOUT` | `site` |
| `CRON_SECRET` | a long random text (a different one from beta), e.g. `openssl rand -hex 32` |
| `TOUR_TEST_EMAIL_TO` | **must not be set.** If it is set, real customers do not receive their emails |

`STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` stay as the live values already in place. In the Stripe dashboard (live mode) confirm the production webhook endpoint has the same three events ticked as in step 1.

Redeploy. Every Book button now opens our checkout.

## 6. One real booking, then refund it

Book one Universal (1–4 guests, $260) or Best of LA ticket with a real card. Check:

- the confirmation email arrives,
- it shows on `/admin/tours` for that date,
- then tap **Cancel + refund** on it and confirm the refund appears in Stripe.

That evening, check the scheduled emails. In Netlify → Functions you should see `tour-reminders`, `tour-manifest` and `tour-review-requests` marked as scheduled. They wake every hour but only act at the right Pacific hour: reminders at 4:00 PM, the next-day manifest at 4:05 PM, review requests at 8:00 PM. The manifest email goes to the business inbox (`info@tnttours.org`, the same address that gets new-booking notices) even on a day with no guests, so its arrival the first evening is the proof they run.

## 7. Watch for a week

Each evening glance at the manifest email and at `/admin/tours` for the next day. Anything that looks wrong: step 8.

## 8. Rollback (any time)

1. Set `NEXT_PUBLIC_TOUR_CHECKOUT` to `peek` on production and redeploy.
2. Remove the blackout dates in Peek.

What that does: every Book button goes back to Peek, and our booking page sends visitors to Peek too, so seats are sold in one place only. Bookings already taken on our site are not lost: they stay on `/admin/tours`, their "Manage your booking" links still work (including cancel and refund), and their reminder emails still go out. Re-enter them in Peek if you want Peek's seat counts to include them.

The database change does not need undoing; the extra tables and columns are simply unused.

## 9. Later

After 2–4 weeks with no Peek bookings left to serve, review the Peek contract and notice period.
