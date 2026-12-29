import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { getTenant } from "@/lib/tenant";
import { TOUR_JOBS, TOUR_JOB_HOURS, runTourJob, type TourJob } from "@/lib/tours/jobs";
import { hourInZone } from "@/lib/tours/time";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Sending a day's reminders can take a while.
export const maxDuration = 60;

function authorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 16) return false;
  const provided = request.headers.get("x-cron-secret") ?? "";
  const a = Buffer.from(provided);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * POST /api/internal/tours/jobs/<reminders|manifest|reviews>
 *
 * Called by the Netlify Scheduled Functions in `netlify/functions/`, with the
 * shared `CRON_SECRET` in the `x-cron-secret` header.
 *
 * Cron runs in UTC and has no idea about daylight-saving time, so each job is
 * scheduled at BOTH UTC hours that can be its Pacific hour, and this route
 * runs it only when the Pacific clock actually shows that hour. `?force=1`
 * skips the hour check (for testing by hand). The jobs themselves are safe to
 * run twice.
 */
export async function POST(request: Request, context: { params: Promise<{ job: string }> }) {
  if (!authorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { job } = await context.params;
  if (!(TOUR_JOBS as readonly string[]).includes(job)) {
    return NextResponse.json({ error: "Unknown job" }, { status: 404 });
  }
  const tourJob = job as TourJob;

  const now = new Date();
  const force = new URL(request.url).searchParams.get("force") === "1";
  const hour = hourInZone(now, getTenant().timezone);
  if (!force && hour !== TOUR_JOB_HOURS[tourJob]) {
    return NextResponse.json({
      ok: true,
      job: tourJob,
      skipped: true,
      note: `Not the scheduled hour (Pacific hour is ${hour}, job runs at ${TOUR_JOB_HOURS[tourJob]}).`,
    });
  }

  try {
    const result = await runTourJob(tourJob, now);
    console.log(`[tours/jobs] ${tourJob}:`, JSON.stringify(result));
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    console.error(`[tours/jobs] ${tourJob} failed:`, err);
    return NextResponse.json({ ok: false, error: "Job failed" }, { status: 500 });
  }
}
