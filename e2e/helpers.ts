import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type APIRequestContext, type Page } from "@playwright/test";

/**
 * Helpers for the tour-checkout end-to-end tests. Everything here talks to the
 * LOCAL dev database (scripts/dev-db.sh) and Stripe TEST mode only.
 */

export const OUTBOX_DIR = join(process.cwd(), ".devdb", "outbox");
export const ADMIN = { user: "e2e-admin", pass: "e2e-admin-password" };
const PG = ["-h", "localhost", "-p", process.env.DEV_PG_PORT ?? "54329", "-U", "tnt", "-d", "tnt_dev"];

/** Run SQL against the local dev database and return the rows as string arrays. */
export function sql(query: string): string[][] {
  const out = execFileSync("psql", [...PG, "-At", "-F", "\t", "-c", query], { encoding: "utf8" });
  return out
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line) => line.split("\t"));
}

/** "YYYY-MM-DD" for today in Los Angeles, plus `days`. */
export function pacificDatePlus(days: number): string {
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  const [y, m, d] = today.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

export function uniqueEmail(tag: string): string {
  return `e2e-${tag}-${Date.now()}@example.com`;
}

/** Remove everything earlier runs left on the dates the tests use. */
export function resetTestData(dates: string[]): void {
  const list = dates.map((d) => `'${d}'`).join(",");
  sql(`delete from bookings where customer_email like 'e2e-%@example.com' or departure_date in (${list})`);
  sql(`delete from departure_overrides where date in (${list})`);
}

export interface SlotInfo {
  time: string;
  seatsLeft: number;
  available: boolean;
  reason: string | null;
}

export async function availability(
  request: APIRequestContext,
  product: string,
  date: string
): Promise<{ available: boolean; seatsLeft: number; reason: string | null; times: SlotInfo[] }> {
  const res = await request.get(`/api/tours/availability?product=${product}&from=${date}&to=${date}`);
  expect(res.ok()).toBe(true);
  expect(res.headers()["cache-control"]).toContain("no-store");
  const body = await res.json();
  return body.dates[0];
}

/** Move the booking calendar to the month of `date` and click the day. */
export async function pickDate(page: Page, date: string): Promise<void> {
  const target = new Intl.DateTimeFormat("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${date}T00:00:00Z`));
  const label = page.getByTestId("cal-month");
  await expect(label).toBeVisible();
  for (let i = 0; i < 6 && (await label.textContent())?.trim() !== target; i++) {
    await page.getByTestId("cal-next").click();
  }
  await expect(label).toHaveText(target);
  const day = page.getByTestId(`day-${date}`);
  await expect(day).toHaveAttribute("data-available", "true");
  await day.click();
  await expect(day).toHaveAttribute("aria-pressed", "true");
}

export async function fillContact(
  page: Page,
  contact: { firstName: string; lastName: string; email: string; phone?: string; pickup: string }
): Promise<void> {
  await page.locator("#tour-pickup").fill(contact.pickup);
  await page.locator("#firstName").fill(contact.firstName);
  await page.locator("#lastName").fill(contact.lastName);
  await page.locator("#email").fill(contact.email);
  await page.locator("#phone").fill(contact.phone ?? "(714) 555-0100");
  // Close the hotel suggestion list if it is still open.
  await page.keyboard.press("Escape");
}

/**
 * Pay on Stripe's hosted Checkout page with the standard test card.
 *
 * Stripe serves two layouts of this page. The current one keeps the payment
 * form in an iframe with a list of payment methods (Card has to be chosen
 * first); the older one has the card fields directly on the page.
 */
export async function payWithTestCard(page: Page): Promise<void> {
  await page.waitForURL(/checkout\.stripe\.com/, { timeout: 60_000 });

  const legacyCard = page.locator("#cardNumber");
  const form = page.frameLocator('iframe[src*="elements-inner"]').first();
  const cardOption = form.locator('[role="button"][data-value="card"]');
  // Wait for whichever layout Stripe serves.
  const deadline = Date.now() + 60_000;
  let legacy = false;
  for (;;) {
    if (await legacyCard.isVisible().catch(() => false)) {
      legacy = true;
      break;
    }
    if (await cardOption.isVisible().catch(() => false)) break;
    if (Date.now() > deadline) throw new Error("Stripe Checkout did not show a card form");
    await page.waitForTimeout(500);
  }

  if (legacy) {
    await legacyCard.fill("4242 4242 4242 4242");
    await page.locator("#cardExpiry").fill("12 / 34");
    await page.locator("#cardCvc").fill("123");
    await page.locator("#billingName").fill("E2E Tester");
    const zip = page.locator("#billingPostalCode");
    if (await zip.isVisible().catch(() => false)) await zip.fill("92802");
    await page.getByTestId("hosted-payment-submit-button").click();
  } else {
    await cardOption.click();
    const number = form.locator("#payment-numberInput");
    await number.waitFor({ state: "visible", timeout: 30_000 });
    await number.fill("4242 4242 4242 4242");
    await form.locator("#payment-expiryInput").fill("12 / 34");
    await form.locator("#payment-cvcInput").fill("123");
    await form.locator("#payment-nameInput").fill("E2E Tester");
    const country = form.locator("#payment-countryInput");
    if (await country.isVisible().catch(() => false)) await country.selectOption("US");
    const zip = form.locator("#payment-postalCodeInput");
    if (await zip.isVisible().catch(() => false)) await zip.fill("92802");
    // Do not save the test card to Link.
    const link = form.locator("#payment-linkOptInInput");
    if (await link.isChecked().catch(() => false)) await link.uncheck({ force: true });
    await form.getByTestId("payment-form-submit-button").click();
  }
  await page.waitForURL(/\/booking\/success\?session_id=/, { timeout: 90_000 });
}

/** Wait until the Stripe webhook has moved the booking to `status`. */
export async function waitForStatus(code: string, status: string, timeoutMs = 60_000): Promise<void> {
  const started = Date.now();
  let last = "";
  while (Date.now() - started < timeoutMs) {
    last = sql(`select status from bookings where confirmation_code = '${code}'`)[0]?.[0] ?? "";
    if (last === status) return;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`Booking ${code} is "${last}", expected "${status}" after ${timeoutMs}ms`);
}

/** HTML files the dev server saved instead of sending, for one booking. */
export function outboxFor(code: string): Array<{ file: string; html: string }> {
  let files: string[] = [];
  try {
    files = readdirSync(OUTBOX_DIR);
  } catch {
    return [];
  }
  return files
    .filter((f) => f.includes(code.replace(/[^a-zA-Z0-9-]+/g, "_")))
    .map((file) => ({ file, html: readFileSync(join(OUTBOX_DIR, file), "utf8") }));
}

export async function adminLogin(page: Page): Promise<void> {
  const res = await page.request.post("/api/admin/login", {
    data: { username: ADMIN.user, password: ADMIN.pass },
  });
  expect(res.ok()).toBe(true);
}
