/**
 * Where a tour-checkout email actually goes.
 *
 * Test bookings must never email real people, so every tour email passes
 * through here before it is handed to Resend:
 *
 *   • `TOUR_TEST_EMAIL_TO` set  → sent to that address instead, with the
 *     intended recipient shown in the subject. Use this on the beta site.
 *   • not production (local dev, tests) and no test address → not sent at all;
 *     logged to the console (and saved to `TOUR_EMAIL_OUTBOX_DIR` if set).
 *   • production with no test address → sent normally.
 *
 * `TOUR_TEST_EMAIL_TO` must NOT be set on the live production site, or real
 * customers would not receive their confirmations.
 */
export type TourEmailRoute = { mode: "send"; to: string; subject: string } | { mode: "log" };

export function routeTourEmail(
  to: string,
  subject: string,
  env: Record<string, string | undefined> = process.env
): TourEmailRoute {
  const testTo = env.TOUR_TEST_EMAIL_TO?.trim();
  if (testTo) {
    return { mode: "send", to: testTo, subject: `[TEST → ${to}] ${subject}` };
  }
  if (env.NODE_ENV !== "production") return { mode: "log" };
  return { mode: "send", to, subject };
}

/**
 * Dev/test only: save an unsent email as an HTML file so it can be opened in a
 * browser (and so the end-to-end tests can assert it was rendered).
 */
export async function writeToOutbox(email: {
  to: string;
  subject: string;
  html: string;
  audience: string;
  bookingCode: string;
}): Promise<void> {
  const dir = process.env.TOUR_EMAIL_OUTBOX_DIR;
  if (!dir || process.env.NODE_ENV === "production") return;
  try {
    const { mkdir, writeFile } = await import("node:fs/promises");
    const { join } = await import("node:path");
    await mkdir(dir, { recursive: true });
    const safe = (s: string) => s.replace(/[^a-zA-Z0-9-]+/g, "_").slice(0, 60);
    const name = `${Date.now()}-${safe(email.bookingCode)}-${safe(email.audience)}-${safe(email.subject)}.html`;
    const header = `<!-- to: ${email.to}\n     subject: ${email.subject} -->\n`;
    await writeFile(join(dir, name), header + email.html, "utf8");
  } catch (err) {
    console.warn("[tours/emailRouting] could not write outbox file:", err);
  }
}
