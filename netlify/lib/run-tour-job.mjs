// Shared by the three scheduled functions in ../functions.
//
// A scheduled function cannot be called by URL and gets no payload, so each
// one simply calls the matching protected API route on this same site:
//
//   POST <site>/api/internal/tours/jobs/<job>     header  x-cron-secret
//
// The route does the work (and decides whether it is the right Pacific hour —
// see the note on schedules in each function file).

/**
 * @param {"reminders" | "manifest" | "reviews"} job
 * @returns {Promise<Response>}
 */
export async function runTourJob(job) {
  // URL is set by Netlify to the site's main address.
  const site = (process.env.URL || process.env.NEXT_PUBLIC_SITE_URL || "").replace(/\/$/, "");
  const secret = process.env.CRON_SECRET;

  if (!site || !secret) {
    console.error(`[tour-job:${job}] missing ${!site ? "site URL" : "CRON_SECRET"}; nothing run`);
    return new Response("Not configured", { status: 500 });
  }

  try {
    const res = await fetch(`${site}/api/internal/tours/jobs/${job}`, {
      method: "POST",
      headers: { "x-cron-secret": secret, "user-agent": "tnt-scheduled-job" },
    });
    const text = await res.text();
    console.log(`[tour-job:${job}] ${res.status} ${text.slice(0, 500)}`);
    return new Response(text, { status: res.status });
  } catch (err) {
    console.error(`[tour-job:${job}] request failed:`, err);
    return new Response("Request failed", { status: 502 });
  }
}
