import { and, eq, isNotNull, isNull, ne } from "drizzle-orm";
import { db } from "@/lib/booking/db";
import { loadRides } from "@/lib/booking/rides";
import { bookings, tourJobRuns, type Booking } from "@/lib/booking/schema";
import { getTenant } from "@/lib/tenant";
import { sendTourManifest, sendTourReminder, sendTourReviewRequest } from "./email";
import { loadManifest } from "./manifest";
import { addDays, todayInZone } from "./time";

/**
 * Scheduled jobs. Each is triggered by a Netlify Scheduled Function that calls
 * a protected API route (see `netlify/functions/` and
 * `src/app/api/internal/tours/jobs/[job]/route.ts`).
 *
 * Every job is safe to run twice:
 *   • reminders and review requests stamp the booking BEFORE sending, with an
 *     UPDATE that only succeeds if the stamp was empty, so two overlapping runs
 *     can never both email the same guest (a failed send clears the stamp so
 *     the next run retries);
 *   • the manifest email claims a (job, date) row in `tour_job_runs` first.
 */

export const TOUR_JOBS = ["reminders", "manifest", "reviews"] as const;
export type TourJob = (typeof TOUR_JOBS)[number];

/** The Pacific hour each job is meant to run at. */
export const TOUR_JOB_HOURS: Record<TourJob, number> = {
  reminders: 16, // 4:00 PM
  manifest: 16, // 4:05 PM
  reviews: 20, // 8:00 PM
};

export interface JobResult {
  job: TourJob;
  /** The tenant-local date the job worked on. */
  date: string;
  sent: number;
  failed: number;
  skipped: boolean;
  note?: string;
}

/**
 * Bookings Peek is still serving get Peek's own reminder and review emails,
 * so imported ones are left out to avoid emailing those guests twice.
 */
function eligibleForCustomerEmails() {
  return and(
    isNotNull(bookings.productCode),
    eq(bookings.status, "confirmed"),
    ne(bookings.customerEmail, ""),
    ne(bookings.source, "peek-import")
  );
}

async function sendEach(
  rows: Booking[],
  column: "reminderSentAt" | "reviewRequestSentAt",
  send: (booking: Booking) => Promise<void>,
  now: Date
): Promise<{ sent: number; failed: number }> {
  let sent = 0;
  let failed = 0;
  for (const row of rows) {
    // Claim: only one run can flip the stamp from NULL.
    const [claimed] = await db
      .update(bookings)
      .set({ [column]: now, updatedAt: now })
      .where(and(eq(bookings.id, row.id), isNull(bookings[column])))
      .returning();
    if (!claimed) continue;
    try {
      await send(claimed);
      sent++;
    } catch (err) {
      failed++;
      console.error(`[tours/jobs] ${column} send failed for ${row.confirmationCode}:`, err);
      await db
        .update(bookings)
        .set({ [column]: null, updatedAt: new Date() })
        .where(eq(bookings.id, row.id));
    }
  }
  return { sent, failed };
}

/** Reminder to every confirmed booking departing tomorrow. */
export async function runReminderJob(now: Date = new Date()): Promise<JobResult> {
  const tenant = getTenant();
  const tomorrow = addDays(todayInZone(now, tenant.timezone), 1);
  const rows = await db
    .select()
    .from(bookings)
    .where(
      and(
        eq(bookings.tenantId, tenant.slug),
        eligibleForCustomerEmails(),
        eq(bookings.departureDate, tomorrow),
        isNull(bookings.reminderSentAt)
      )
    );
  const { sent, failed } = await sendEach(rows, "reminderSentAt", sendTourReminder, now);
  return { job: "reminders", date: tomorrow, sent, failed, skipped: false };
}

/** Review request to every booking that departed today and was not cancelled. */
export async function runReviewJob(now: Date = new Date()): Promise<JobResult> {
  const tenant = getTenant();
  const today = todayInZone(now, tenant.timezone);
  const rows = await db
    .select()
    .from(bookings)
    .where(
      and(
        eq(bookings.tenantId, tenant.slug),
        eligibleForCustomerEmails(),
        eq(bookings.departureDate, today),
        isNull(bookings.reviewRequestSentAt)
      )
    );
  const { sent, failed } = await sendEach(rows, "reviewRequestSentAt", sendTourReviewRequest, now);
  return { job: "reviews", date: today, sent, failed, skipped: false };
}

/** Tomorrow's tour guest list and transportation rides, emailed to the operator. Once per day. */
export async function runManifestJob(now: Date = new Date()): Promise<JobResult> {
  const tenant = getTenant();
  const tomorrow = addDays(todayInZone(now, tenant.timezone), 1);

  const [claimed] = await db
    .insert(tourJobRuns)
    .values({ tenantId: tenant.slug, job: "manifest", runDate: tomorrow })
    .onConflictDoNothing()
    .returning();
  if (!claimed) {
    return {
      job: "manifest",
      date: tomorrow,
      sent: 0,
      failed: 0,
      skipped: true,
      note: "Already sent for this date.",
    };
  }

  try {
    const [departures, rides] = await Promise.all([
      loadManifest(tomorrow, now),
      loadRides(tomorrow),
    ]);
    await sendTourManifest(tomorrow, departures, rides);
    return { job: "manifest", date: tomorrow, sent: 1, failed: 0, skipped: false };
  } catch (err) {
    // Release the claim so the next trigger retries.
    await db
      .delete(tourJobRuns)
      .where(
        and(
          eq(tourJobRuns.tenantId, tenant.slug),
          eq(tourJobRuns.job, "manifest"),
          eq(tourJobRuns.runDate, tomorrow)
        )
      );
    throw err;
  }
}

export async function runTourJob(job: TourJob, now: Date = new Date()): Promise<JobResult> {
  switch (job) {
    case "reminders":
      return runReminderJob(now);
    case "manifest":
      return runManifestJob(now);
    case "reviews":
      return runReviewJob(now);
  }
}
