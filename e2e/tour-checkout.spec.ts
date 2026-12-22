import { expect, test } from "@playwright/test";
import {
  adminLogin,
  availability,
  fillContact,
  outboxFor,
  pacificDatePlus,
  payWithTestCard,
  pickDate,
  resetTestData,
  sql,
  uniqueEmail,
  waitForStatus,
} from "./helpers";

/**
 * Tour checkout, end to end, in a real browser against the dev server, the
 * local database and Stripe test mode.
 *
 * The tests run in order and build on each other (the booking paid for in the
 * first test is cancelled in a later one), which keeps the number of real
 * Stripe Checkout payments to two.
 */

const DATE_GROUP = pacificDatePlus(21); // Best of LA
const DATE_VEHICLE = pacificDatePlus(22); // Private Tour vs Universal
const DATE_ABANDON = pacificDatePlus(23); // abandoned checkout
const DATE_ADMIN = pacificDatePlus(24); // admin manual booking
const DATE_MOVED = pacificDatePlus(25); // …moved to here

let bestOfLaCode = "";

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ request }) => {
  resetTestData([DATE_GROUP, DATE_VEHICLE, DATE_ABANDON, DATE_ADMIN, DATE_MOVED]);
  // Wait until the dev server answers API calls (it may have just restarted).
  await expect
    .poll(
      async () =>
        (await request.get("/api/tours/availability?product=best-of-la").catch(() => null))?.status() ?? 0,
      { timeout: 60_000 }
    )
    .toBe(400);
});

test("Best of LA with DIRECT10 and the 4242 card: confirmed, seats reduced, email rendered", async ({
  page,
  request,
}) => {
  const email = uniqueEmail("bola");
  expect((await availability(request, "best-of-la", DATE_GROUP)).seatsLeft).toBe(24);

  // The promo code arrives in the link, exactly as the site's Book buttons send it.
  await page.goto("/tours/book?product=best-of-la&promo=DIRECT10");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Best of LA Tour");
  await expect(page.getByTestId("promo-message")).toContainText("DIRECT10 applied");

  await pickDate(page, DATE_GROUP);
  // Default is 2 adults; add one child → 3 guests.
  await page.getByTestId("ticket-child-inc").click();
  await expect(page.getByTestId("ticket-adult-count")).toHaveText("2");
  await expect(page.getByTestId("ticket-child-count")).toHaveText("1");

  // 2 × $96 + 1 × $89 = $281; 10% off = $28.10; total $252.90.
  await expect(page.getByTestId("summary-subtotal")).toHaveText("$281");
  await expect(page.getByTestId("summary-discount")).toHaveText("−$28.10");
  await expect(page.getByTestId("summary-total")).toHaveText("$252.90");

  await fillContact(page, {
    firstName: "Dana",
    lastName: "Tester",
    email,
    pickup: "Anaheim Marriott, 700 W Convention Way, Anaheim",
  });
  await page.getByTestId("pay-button").click();

  // While the customer is on Stripe the seats are already held.
  await page.waitForURL(/checkout\.stripe\.com/, { timeout: 60_000 });
  expect((await availability(request, "best-of-la", DATE_GROUP)).seatsLeft).toBe(21);
  const [held] = sql(
    `select confirmation_code, status, total_cents, discount_cents, promo_code, guest_count from bookings where customer_email = '${email}'`
  );
  expect(held.slice(1)).toEqual(["pending", "25290", "2810", "DIRECT10", "3"]);
  bestOfLaCode = held[0];

  // Stripe must be charging exactly our total.
  await expect(page.locator("body")).toContainText("252.90");
  await payWithTestCard(page);

  // Success page shows the tour details.
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("You're booked.");
  await expect(page.locator("body")).toContainText(bestOfLaCode);
  const details = page.getByTestId("success-details");
  await expect(details).toContainText("Best of LA Tour");
  await expect(details).toContainText("2 adults, 1 child");
  await expect(details).toContainText("Anaheim Marriott");

  // The Stripe webhook confirms the booking and counts the promo once.
  const redeemedBefore = Number(sql(`select times_redeemed from promo_codes where code = 'DIRECT10'`)[0][0]);
  await waitForStatus(bestOfLaCode, "confirmed");
  await expect
    .poll(() => sql(`select confirmation_email_sent_at is not null from bookings where confirmation_code = '${bestOfLaCode}'`)[0][0])
    .toBe("t");
  const redeemedAfter = Number(sql(`select times_redeemed from promo_codes where code = 'DIRECT10'`)[0][0]);
  expect(redeemedAfter).toBeGreaterThanOrEqual(Math.max(1, redeemedBefore));

  // Seats stay reduced now that it is confirmed.
  expect((await availability(request, "best-of-la", DATE_GROUP)).seatsLeft).toBe(21);

  // The confirmation email was rendered (saved, not sent, in dev).
  const emails = outboxFor(bestOfLaCode);
  const customer = emails.find((e) => e.file.includes("customer"));
  expect(customer, "customer confirmation email in the outbox").toBeTruthy();
  expect(customer!.html).toContain(`to: ${email}`);
  expect(customer!.html).toContain("Hotel pickup between 7:45 and 8:00 AM");
  expect(customer!.html).toContain("2 adults, 1 child");
  expect(customer!.html).toContain("DIRECT10");
  expect(customer!.html).toContain("$252.90");
  expect(customer!.html).toContain("24 hours before departure");
  expect(customer!.html).toContain("(714) 598-9008");
  expect(customer!.html).toContain("Manage your booking");
  expect(emails.some((e) => e.file.includes("operator"))).toBe(true);
});

test("booking a Private Tour makes Universal unavailable that day", async ({ page, request }) => {
  const email = uniqueEmail("private");
  expect((await availability(request, "universal-transport", DATE_VEHICLE)).available).toBe(true);

  await page.goto("/tours/book?product=private-tour");
  await pickDate(page, DATE_VEHICLE);
  await page.getByTestId("time-09:00").click();

  // Group pricing follows the tiers: 2 guests $590, 5 guests $690.
  await expect(page.getByTestId("summary-total")).toHaveText("$590");
  for (let i = 0; i < 3; i++) await page.getByTestId("guests-inc").click();
  await expect(page.getByTestId("guests-count")).toHaveText("5");
  await expect(page.getByTestId("summary-total")).toHaveText("$690");

  // DIRECT10 is for the Best of LA tour only.
  await page.locator("#promo").fill("DIRECT10");
  await page.getByTestId("promo-apply").click();
  await expect(page.getByTestId("promo-message")).toContainText("doesn't apply to this tour");
  await expect(page.getByTestId("summary-total")).toHaveText("$690");

  await fillContact(page, {
    firstName: "Priya",
    lastName: "Private",
    email,
    pickup: "Hyatt Regency Orange County, Garden Grove",
  });
  await page.locator("#tour-dropoff").fill("John Wayne Airport (SNA)");
  await page.getByTestId("pay-button").click();
  await payWithTestCard(page);

  const [row] = sql(
    `select confirmation_code, departure_time, group_tier, total_cents from bookings where customer_email = '${email}'`
  );
  expect(row.slice(1)).toEqual(["09:00", "5-8", "69000"]);
  await waitForStatus(row[0], "confirmed");
  await expect(page.getByTestId("success-details")).toContainText("John Wayne Airport");

  // The one vehicle is now committed: Universal and the other private start
  // times are gone for that day, and other days are unaffected.
  const universal = await availability(request, "universal-transport", DATE_VEHICLE);
  expect(universal.available).toBe(false);
  expect(universal.reason).toBe("vehicle-in-use");
  const privateDay = await availability(request, "private-tour", DATE_VEHICLE);
  expect(privateDay.available).toBe(false);
  expect((await availability(request, "universal-transport", DATE_GROUP)).available).toBe(true);

  // And the customer sees that date greyed out on the Universal calendar.
  await page.goto("/tours/book?product=universal-transport");
  const target = page.getByTestId(`day-${DATE_VEHICLE}`);
  for (let i = 0; i < 6 && !(await target.isVisible().catch(() => false)); i++) {
    await page.getByTestId("cal-next").click();
  }
  await expect(target).toHaveAttribute("data-available", "false");
  await expect(target).toBeDisabled();
});

test("abandoned checkout: seats are held, then come back after the hold expires", async ({
  page,
  request,
}) => {
  const email = uniqueEmail("abandon");
  await page.goto("/tours/book?product=universal-transport");
  await pickDate(page, DATE_ABANDON);
  for (let i = 0; i < 4; i++) await page.getByTestId("guests-inc").click(); // 6 guests
  await expect(page.getByTestId("summary-total")).toHaveText("$360");
  await fillContact(page, {
    firstName: "Abby",
    lastName: "Abandon",
    email,
    pickup: "Disneyland Hotel, Anaheim",
  });
  await page.getByTestId("pay-button").click();
  await page.waitForURL(/checkout\.stripe\.com/, { timeout: 60_000 });

  // Held: 14 − 6 = 8 seats left, and the Private Tour is blocked by the hold.
  expect((await availability(request, "universal-transport", DATE_ABANDON)).seatsLeft).toBe(8);
  expect((await availability(request, "private-tour", DATE_ABANDON)).available).toBe(false);

  const [row] = sql(
    `select id, confirmation_code, stripe_session_id, extract(epoch from (hold_expires_at - now()))::int from bookings where customer_email = '${email}'`
  );
  const [id, code, sessionId, holdSeconds] = row;
  // 30-minute hold plus the short grace period.
  expect(Number(holdSeconds)).toBeGreaterThan(29 * 60);
  expect(Number(holdSeconds)).toBeLessThan(34 * 60);
  expect(sessionId).toMatch(/^cs_test_/);

  // The customer walks away. Simulate 35 minutes passing by moving the hold
  // into the past: the seats return without anything else happening.
  sql(`update bookings set hold_expires_at = now() - interval '5 minutes' where id = '${id}'`);
  expect((await availability(request, "universal-transport", DATE_ABANDON)).seatsLeft).toBe(14);
  expect((await availability(request, "private-tour", DATE_ABANDON)).available).toBe(true);

  // Stripe then expires the session; the webhook marks the booking failed.
  const { execFileSync } = await import("node:child_process");
  const key = execFileSync("sh", [
    "-c",
    "grep -E '^STRIPE_SECRET_KEY=' .env.local | tail -1 | cut -d= -f2- | tr -d '\"'",
  ])
    .toString()
    .trim();
  expect(key.startsWith("sk_test_")).toBe(true);
  const expire = await request.post(`https://api.stripe.com/v1/checkout/sessions/${sessionId}/expire`, {
    headers: { Authorization: `Bearer ${key}` },
  });
  expect(expire.ok()).toBe(true);
  await waitForStatus(code, "payment_failed");
  expect((await availability(request, "universal-transport", DATE_ABANDON)).seatsLeft).toBe(14);
});

test("coming back from Stripe unpaid and trying again does not double-hold seats", async ({
  page,
  request,
}) => {
  const email = uniqueEmail("retry");
  await page.goto("/tours/book?product=universal-transport");
  await pickDate(page, DATE_ABANDON);
  for (let i = 0; i < 6; i++) await page.getByTestId("guests-inc").click(); // 8 guests
  await fillContact(page, {
    firstName: "Rita",
    lastName: "Retry",
    email,
    pickup: "Disneyland Hotel, Anaheim",
  });
  await page.getByTestId("pay-button").click();
  await page.waitForURL(/checkout\.stripe\.com/, { timeout: 60_000 });
  expect((await availability(request, "universal-transport", DATE_ABANDON)).seatsLeft).toBe(6);

  // Back to our site (what Stripe's "back" arrow does). The form is restored
  // and the customer's own held seats are given back straight away, so their
  // hold does not count against them.
  await page.goto("/tours/book?product=universal-transport&cancelled=1");
  await expect(page.locator("body")).toContainText("Your payment wasn't completed");
  await expect(page.locator("#firstName")).toHaveValue("Rita");
  await expect(page.getByTestId("guests-count")).toHaveText("8");
  await expect
    .poll(async () => (await availability(request, "universal-transport", DATE_ABANDON)).seatsLeft)
    .toBe(14);
  await expect(page.getByTestId(`day-${DATE_ABANDON}`)).toHaveAttribute("aria-pressed", "true");

  // Trying again makes one new hold; the first attempt is closed.
  await page.getByTestId("pay-button").click();
  await page.waitForURL(/checkout\.stripe\.com/, { timeout: 60_000 });
  const rows = sql(`select status from bookings where customer_email = '${email}' order by created_at`);
  expect(rows.map((r) => r[0])).toEqual(["payment_failed", "pending"]);
  expect((await availability(request, "universal-transport", DATE_ABANDON)).seatsLeft).toBe(6);
});

test("cancelling from the manage page refunds the payment and frees the seats", async ({
  page,
  request,
}) => {
  expect(bestOfLaCode, "needs the booking from the first test").not.toBe("");
  expect((await availability(request, "best-of-la", DATE_GROUP)).seatsLeft).toBe(21);

  // The "Manage your booking" link from the confirmation email.
  const customer = outboxFor(bestOfLaCode).find((e) => e.file.includes("customer"))!;
  const manageHref = /href="([^"]*\/booking\/[^"]+\?t=[^"]+)"/.exec(customer.html)![1];
  await page.goto(manageHref.replace(/&amp;/g, "&"));

  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Your booking");
  const details = page.getByTestId("manage-details");
  await expect(details).toContainText("2 adults, 1 child");
  await expect(details).toContainText("Promo DIRECT10");
  await expect(page.locator("body")).toContainText("free cancellation window");

  await page.getByRole("button", { name: "Cancel booking" }).click();
  await page.getByRole("button", { name: "Yes, cancel and refund" }).click();
  await expect(page.locator("body")).toContainText("This booking was cancelled", { timeout: 60_000 });
  await expect(page.locator("body")).toContainText("The refund has been issued");

  const [row] = sql(
    `select status, stripe_refund_id like 're_%', cancelled_at is not null from bookings where confirmation_code = '${bestOfLaCode}'`
  );
  expect(row).toEqual(["cancelled", "t", "t"]);
  expect((await availability(request, "best-of-la", DATE_GROUP)).seatsLeft).toBe(24);

  // Cancellation email rendered with the refund amount.
  const cancellation = outboxFor(bestOfLaCode).find(
    (e) => e.file.includes("customer") && e.html.includes("has been cancelled")
  );
  expect(cancellation, "cancellation email in the outbox").toBeTruthy();
  expect(cancellation!.html).toContain("$252.90");
});

test("admin: enter a booking by hand, check the guest in, move it to another date", async ({
  page,
  request,
}) => {
  await page.goto("/admin/tours/new");
  await expect(page).toHaveURL(/\/admin\/login/); // not signed in yet
  await adminLogin(page);

  await page.goto("/admin/tours/new");
  await page.locator('[name="productCode"]').selectOption("best-of-la");
  await page.locator('[name="date"]').fill(DATE_ADMIN);
  await page.locator('[name="ticket-adult"]').fill("2");
  await page.locator('[name="ticket-child"]').fill("2");
  await page.locator('[name="pickupAddress"]').fill("Howard Johnson Anaheim");
  await page.locator('[name="firstName"]').fill("Peek");
  await page.locator('[name="lastName"]').fill("Import");
  await page.locator('[name="email"]').fill(uniqueEmail("admin"));
  await page.locator('[name="phone"]').fill("714-555-0199");
  await page.locator('[name="source"]').selectOption("peek-import");
  await page.locator('[name="externalReference"]').fill("PEEK-12345");
  await page.getByTestId("manual-submit").click();

  const success = page.getByTestId("manual-success");
  await expect(success).toBeVisible();
  const code = /B-[0-9A-Z]{5}/.exec((await success.textContent()) ?? "")![0];

  const [row] = sql(
    `select status, source, guest_count, stripe_session_id is null, total_cents from bookings where confirmation_code = '${code}'`
  );
  expect(row).toEqual(["confirmed", "peek-import", "4", "t", String(2 * 9600 + 2 * 8900)]);
  // It takes seats like any other booking.
  expect((await availability(request, "best-of-la", DATE_ADMIN)).seatsLeft).toBe(20);

  // Manifest for that day.
  await page.goto(`/admin/tours?date=${DATE_ADMIN}`);
  await expect(page.getByTestId("seats-best-of-la-08:00")).toContainText("4 / 24");
  const card = page.getByTestId(`booking-${code}`);
  await expect(card).toContainText("Peek Import");
  await expect(card).toContainText("2 adults, 2 children");
  await expect(card).toContainText("Howard Johnson Anaheim");
  await expect(card.locator('a[href^="tel:"]')).toBeVisible();

  // Check in.
  const checkin = page.getByTestId(`checkin-${code}`);
  await expect(checkin).toHaveAttribute("aria-pressed", "false");
  await checkin.click();
  await expect(checkin).toHaveAttribute("aria-pressed", "true");
  // The button flips at once; the save follows a moment later.
  await expect
    .poll(() => sql(`select checked_in_at is not null from bookings where confirmation_code = '${code}'`)[0][0])
    .toBe("t");

  // Move to another date.
  await page.getByTestId(`move-${code}`).click();
  await page.getByTestId("move-date").fill(DATE_MOVED);
  await page.getByTestId("move-submit").click();
  await expect
    .poll(() => sql(`select departure_date::text from bookings where confirmation_code = '${code}'`)[0][0])
    .toBe(DATE_MOVED);

  expect((await availability(request, "best-of-la", DATE_ADMIN)).seatsLeft).toBe(24);
  expect((await availability(request, "best-of-la", DATE_MOVED)).seatsLeft).toBe(20);
  await page.goto(`/admin/tours?date=${DATE_MOVED}`);
  await expect(page.getByTestId(`booking-${code}`)).toBeVisible();
  await expect(page.getByTestId("seats-best-of-la-08:00")).toContainText("4 / 24");

  // The customer was emailed the new details.
  const moved = outboxFor(code).find((e) => e.html.includes("has been moved"));
  expect(moved, "moved-booking email in the outbox").toBeTruthy();
});

test("admin: closing a date takes it off sale; a full date refuses a manual booking without the override", async ({
  page,
  request,
}) => {
  await adminLogin(page);

  // Close Best of LA on DATE_ADMIN from the calendar.
  await page.goto("/admin/tours/calendar");
  const rowId = `cal-best-of-la-${DATE_ADMIN}-08:00`;
  const toggle = page.getByTestId(rowId).getByTestId("toggle-closed");
  await toggle.click();
  await expect(toggle).toHaveText("Reopen");
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  expect((await availability(request, "best-of-la", DATE_ADMIN)).reason).toBe("closed");

  // Reopen, then cut capacity to 4 seats.
  await toggle.click();
  await expect(toggle).toHaveText("Close");
  expect((await availability(request, "best-of-la", DATE_ADMIN)).available).toBe(true);
  await page.getByTestId(rowId).getByRole("button", { name: "Capacity" }).click();
  await page.getByTestId(rowId).getByTestId("capacity-input").fill("4");
  await page.getByTestId(rowId).getByTestId("capacity-save").click();
  await expect
    .poll(async () => (await availability(request, "best-of-la", DATE_ADMIN)).seatsLeft)
    .toBe(4);

  // A 5-guest phone booking does not fit…
  const body = {
    productCode: "best-of-la",
    date: DATE_ADMIN,
    time: "08:00",
    tickets: { adult: 5 },
    pickup: { address: "Anaheim Majestic Garden Hotel" },
    customer: { firstName: "Phone", lastName: "Caller", email: "", phone: "7145550123" },
    source: "phone",
  };
  const refused = await page.request.post("/api/admin/tours/bookings", { data: body });
  expect(refused.status()).toBe(409);
  // …unless the owner overrides capacity on purpose.
  const forced = await page.request.post("/api/admin/tours/bookings", {
    data: { ...body, overrideCapacity: true },
  });
  expect(forced.ok()).toBe(true);
  expect((await availability(request, "best-of-la", DATE_ADMIN)).available).toBe(false);
});
