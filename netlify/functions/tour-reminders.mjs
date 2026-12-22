import { runTourJob } from "../lib/run-tour-job.mjs";

// 4:00 PM Pacific: reminder email to every confirmed booking departing tomorrow.
//
// Why the schedule is hourly: Netlify cron runs in UTC and knows nothing about
// daylight-saving time, so "4 PM Pacific" is 23:00 UTC in summer and 00:00 UTC
// in winter. Rather than hard-code two UTC hours and get it wrong twice a
// year, this fires every hour and the API route runs the job only when the
// clock in Los Angeles shows the right hour. The other 23 calls return
// immediately. The job itself is safe to run twice.
//
// Scheduled functions only run on the published production deploy.
async function handler() {
  return runTourJob("reminders");
}

export default handler;

export const config = {
  schedule: "0 * * * *",
};
