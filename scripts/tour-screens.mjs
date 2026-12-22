// Takes the phone-width (390px) screenshots kept in docs/tour-checkout/screens/.
//
//   npm run test:e2e            # leaves the local server running data behind
//   node scripts/tour-screens.mjs
//
// Needs the local test server from scripts/e2e-server.sh on port 3100 (local
// database, Stripe test mode) and at least one paid booking in it, which the
// end-to-end tests create.
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "@playwright/test";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3100";
const OUT = resolve("docs/tour-checkout/screens");
const OUTBOX = resolve(".devdb/outbox");
mkdirSync(OUT, { recursive: true });

const sql = (q) =>
  execFileSync("psql", ["-h", "localhost", "-p", process.env.DEV_PG_PORT ?? "54329", "-U", "tnt", "-d", "tnt_dev", "-At", "-F", "\t", "-c", q], { encoding: "utf8" })
    .split("\n").filter(Boolean).map((l) => l.split("\t"));

const pacific = (days) => {
  const t = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const [y, m, d] = t.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
};

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const page = await context.newPage();
const widths = [];

async function shot(name, { fullPage = true } = {}) {
  // Hide the dev-only overlays so the pictures show what a customer sees.
  await page.addStyleTag({ content: "nextjs-portal{display:none!important}" }).catch(() => {});
  // Close the "testing site" pill (only shown on the test site).
  await page.locator('button[aria-label="Dismiss beta notice"]').click({ timeout: 500 }).catch(() => {});
  if (fullPage) {
    // Walk down the page so sections that fade in on scroll are drawn, then
    // return to the top so the sticky header sits where it belongs.
    const height = await page.evaluate(() => document.documentElement.scrollHeight);
    for (let y = 0; y < height; y += 600) {
      await page.evaluate((top) => window.scrollTo(0, top), y);
      await page.waitForTimeout(120);
    }
    await page.evaluate(() => window.scrollTo(0, 0));
  }
  await page.waitForTimeout(500);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  widths.push(`${name}: sideways overflow ${overflow}px`);
  await page.screenshot({ path: join(OUT, name), fullPage });
}

// Emails have no phone layout hint of their own, so show them the way a phone
// mail app does: at the phone's width, in a plain (non-"mobile browser") page.
async function emailShot(file, name) {
  const mail = await browser.newContext({ viewport: { width: 390, height: 600 }, deviceScaleFactor: 2 });
  const p = await mail.newPage();
  await p.goto(pathToFileURL(join(OUTBOX, file)).href);
  const overflow = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  widths.push(`${name}: sideways overflow ${overflow}px`);
  await p.screenshot({ path: join(OUT, name), fullPage: true });
  await mail.close();
}

async function pickDay(date) {
  const day = page.locator(`[data-testid="day-${date}"]`);
  for (let i = 0; i < 6 && !(await day.isVisible().catch(() => false)); i++) await page.locator('[data-testid="cal-next"]').click();
  await day.click();
}

const date = pacific(30);

// 1. Tour picker
await page.goto(`${BASE}/tours/book`);
await page.waitForLoadState("networkidle").catch(() => {});
await shot("01-choose-a-tour.png");

// 2. Best of LA, promo from the link, everything filled in
await page.goto(`${BASE}/tours/book?product=best-of-la&promo=DIRECT10`);
await page.locator('[data-testid="promo-message"]').waitFor();
await pickDay(date);
await page.locator('[data-testid="ticket-child-inc"]').click();
await page.locator("#tour-pickup").fill("Anaheim Marriott, 700 W Convention Way, Anaheim");
await page.keyboard.press("Escape");
await page.locator("#firstName").fill("Dana");
await page.locator("#lastName").fill("Sample");
await page.locator("#email").fill("dana@example.com");
await page.locator("#phone").fill("(714) 555-0100");
await page.locator("#firstName").click();
await shot("02-best-of-la-booking.png");
await page.locator('[data-testid="pay-button"]').scrollIntoViewIfNeeded();
await shot("03-best-of-la-summary-and-pay.png", { fullPage: false });

// 3. Private tour: start times and group prices
await page.goto(`${BASE}/tours/book?product=private-tour`);
await page.locator('[data-testid="cal-grid"]').waitFor();
await pickDay(date);
await page.locator('[data-testid="time-09:00"]').click();
await shot("04-private-tour-booking.png");

// 4. Universal: more than 12 guests → custom quote
await page.goto(`${BASE}/tours/book?product=universal-transport`);
await page.locator('[data-testid="cal-grid"]').waitFor();
await pickDay(date);
for (let i = 0; i < 11; i++) await page.locator('[data-testid="guests-inc"]').click();
await page.locator('[data-testid="custom-quote"]').scrollIntoViewIfNeeded().catch(() => {});
await shot("05-universal-large-group.png", { fullPage: false });

// 5. Success + manage pages for a paid booking made by the end-to-end tests
const [paid] = sql("select confirmation_code, stripe_session_id from bookings where status = 'confirmed' and stripe_session_id is not null and product_code is not null order by created_at desc limit 1");
if (paid) {
  await page.goto(`${BASE}/booking/success?session_id=${paid[1]}`);
  await page.locator('[data-testid="success-details"]').waitFor();
  await shot("06-booking-confirmed.png");
  const file = readdirSync(OUTBOX).find((f) => f.includes(paid[0]) && f.includes("customer-Booking_confirmed"));
  if (file) {
    const html = readFileSync(join(OUTBOX, file), "utf8");
    const href = /href="([^"]*\/booking\/[^"]+\?t=[^"]+)"/.exec(html)?.[1]?.replace(/&amp;/g, "&");
    if (href) {
      await page.goto(href);
      await page.locator('[data-testid="manage-details"]').waitFor();
      await shot("07-manage-booking.png");
    }
    await emailShot(file, "11-email-confirmation.png");
  }
} else {
  console.warn("No paid booking in the local database — run npm run test:e2e first.");
}

// 6. Owner screens
const login = await context.request.post(`${BASE}/api/admin/login`, { data: { username: "e2e-admin", password: "e2e-admin-password" } });
if (!login.ok()) throw new Error("admin login failed");
const [busiest] = sql("select departure_date::text from bookings where status = 'confirmed' and product_code is not null and departure_date >= current_date group by 1 order by count(*) desc, 1 limit 1");
const manifestDate = busiest?.[0] ?? pacific(1);
await page.goto(`${BASE}/admin/tours?date=${manifestDate}`);
await page.locator('[data-testid="manifest-summary"]').waitFor();
await shot("08-owner-manifest.png");
await page.goto(`${BASE}/admin/tours/calendar`);
await page.waitForLoadState("networkidle").catch(() => {});
await shot("09-owner-calendar.png", { fullPage: false });
await page.goto(`${BASE}/admin/tours/new`);
await page.locator('[data-testid="manual-submit"]').waitFor();
await shot("10-owner-new-booking.png");

// 7. Emails as saved by the dev server
for (const [needle, name] of [["operator-_Manifest", "12-email-manifest.png"], ["customer-Tomorrow", "13-email-reminder.png"]]) {
  const file = readdirSync(OUTBOX).filter((f) => f.includes(needle)).sort().pop();
  if (!file) continue;
  await emailShot(file, name);
}

await browser.close();
console.log(widths.join("\n"));
