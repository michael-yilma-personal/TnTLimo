# Blockers

Things the build could not do on its own. Nothing here stopped the code from being finished and tested; both items are steps only Michael can take.

## 1. `.env.local` points at the production database, so no migration was run on Neon

**What was found.** `DATABASE_URL` in `.env.local` is the live Neon database (a Neon host beginning `ep-crimson-credit-…`). A read-only look showed 20 bookings, 10 of them `confirmed`, all with live Stripe sessions (`cs_live_…`) and real customer email addresses.

**What was done instead.** Per the rules in the spec, nothing was written to that database. No migration, no test, no test booking touched it. The only queries run against it were the read-only `SELECT`s used to identify it.

All development and testing used a throwaway Postgres on this machine (`scripts/dev-db.sh`, port 54329, data in `./.devdb`, which is git-ignored). `.env.local` itself was not changed.

**What is still needed.** The migration `drizzle/0003_tour_checkout.sql` has not been applied to any Neon database. It must be applied before the new checkout is used:

- to the database the **beta** site uses, before the test session, and
- to the **production** database, before go-live.

If beta and production share one database, that is a single run. See step 2 of [CUTOVER.md](CUTOVER.md). The migration only adds things (3 new tables, 13 new columns on `bookings`, 2 indexes, one `DIRECT10` row). It drops and renames nothing, so the live transportation booking keeps working while and after it runs.

**Suggested follow-up.** Point `.env.local` at a separate development database (a Neon branch works well) so that `npm run db:migrate` on a developer machine can never reach live bookings by accident.

## 2. Two things can only be proven on a deployed site

These work in local testing but depend on services that do not exist on a developer machine:

- **The seat-locking transaction against real Neon.** The no-oversell lock runs over Neon's WebSocket driver. Locally the same driver and the same code run against local Postgres through a small proxy, and the "10 people, 3 seats" test passes. The first booking on beta is the first time it runs against Neon itself. Step 2 of [TEST-CHECKLIST.md](TEST-CHECKLIST.md) covers it.
- **The three scheduled emails.** Netlify only runs scheduled functions on a published (production) deploy, and they cannot be triggered by visiting a URL. The job logic was tested locally by calling the protected endpoint directly, including running each job twice. Whether Netlify fires them on schedule can only be seen after go-live. [CUTOVER.md](CUTOVER.md) step 6 says what to look for.
