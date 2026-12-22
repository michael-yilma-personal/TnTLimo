#!/usr/bin/env bash
# Starts everything the Playwright end-to-end tests need, then runs `next dev`:
#
#   • the local throwaway Postgres (scripts/dev-db.sh), migrated;
#   • `stripe listen`, forwarding TEST-mode webhooks to the dev server;
#   • the dev server on port 3100, pointed at the local database, with tour
#     checkout switched to "site".
#
# Safety: refuses to start unless STRIPE_SECRET_KEY in .env.local is a test key
# (sk_test_…). DATABASE_URL is overridden with the local database, so nothing
# here can read or write the production database. Tour emails are not sent;
# they are saved as HTML files in .devdb/outbox.
#
# Used by playwright.config.ts (`npm run test:e2e`). Can also be run by hand to
# click through the flow at http://localhost:3100/tours/book
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
PORT="${E2E_PORT:-3100}"

STRIPE_KEY="$(grep -E '^STRIPE_SECRET_KEY=' .env.local | tail -1 | cut -d= -f2- | tr -d '"' | tr -d "'")"
case "$STRIPE_KEY" in
  sk_test_*) ;;
  *) echo "Refusing to start: STRIPE_SECRET_KEY in .env.local is not a test key (sk_test_…)." >&2; exit 1 ;;
esac

scripts/dev-db.sh start >/dev/null
node scripts/dev-db-migrate.mjs >/dev/null

mkdir -p .devdb/outbox
WEBHOOK_SECRET="whsec_local_e2e_placeholder_not_a_real_secret"
if command -v stripe >/dev/null 2>&1; then
  # `stripe listen` gives every listener on this account the same signing
  # secret; ask for it, then start forwarding.
  WEBHOOK_SECRET="$(stripe listen --api-key "$STRIPE_KEY" --print-secret)"
  if [ -f .devdb/stripe-listen.pid ]; then kill "$(cat .devdb/stripe-listen.pid)" 2>/dev/null || true; fi
  nohup stripe listen --api-key "$STRIPE_KEY" \
    --events checkout.session.completed,checkout.session.expired,checkout.session.async_payment_failed \
    --forward-to "localhost:$PORT/api/stripe/webhook" >.devdb/stripe-listen.log 2>&1 &
  echo $! >.devdb/stripe-listen.pid
fi

export DATABASE_URL="postgres://tnt@localhost:${DEV_PG_PORT:-54329}/tnt_dev"
export NEON_LOCAL_WS_PROXY="localhost:${DEV_WS_PORT:-54330}/v1"
export STRIPE_SECRET_KEY="$STRIPE_KEY"
export STRIPE_WEBHOOK_SECRET="$WEBHOOK_SECRET"
export NEXT_PUBLIC_TOUR_CHECKOUT="site"
export NEXT_PUBLIC_SITE_URL="http://localhost:$PORT"
export NEXT_PUBLIC_IS_BETA="true"
# No browser key: the pickup field uses the built-in hotel list instead of
# Google Places, so tests don't spend Google API quota.
export NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY=""
export TOUR_EMAIL_OUTBOX_DIR="$ROOT/.devdb/outbox"
export TOUR_TEST_EMAIL_TO=""
export RESEND_API_KEY=""
export CRON_SECRET="e2e-cron-secret-0123456789abcdef"
export ADMIN_USER="e2e-admin"
export ADMIN_PASS="e2e-admin-password"
export BOOKING_TOKEN_SECRET="e2e-booking-token-secret-0123456789abcdef0123456789"

# The dev server restarts itself when its memory runs high, which drops
# whatever request is in flight and fails a test. Give it room.
export NODE_OPTIONS="${NODE_OPTIONS:-} --max-old-space-size=8192"

exec npx next dev -p "$PORT"
