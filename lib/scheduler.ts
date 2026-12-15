/* The scheduler behind instrumentation.ts: publishes articles whose scheduled
   time has come, sends the search-engine notices that are due (a publish
   redeploys this server, so the one that queued a notice is often gone by the
   time it is due; see lib/searchPing.ts), and asks Google again about a saved
   Search Console key that cannot see the site yet (see lib/google.ts), and
   retries the email alerts that did not go out at once (see lib/notify.ts). Loaded
   only in the Node.js runtime (see instrumentation.ts).

   Off unless both the database and the GitHub token are configured, never
   during `next build`, and never under `next dev`: a laptop with the real token
   in its environment must not commit to the live site on its own.
   RK_SCHEDULER=off turns it off anywhere. */

const EVERY_MS = 5 * 60 * 1000;
// Let start-up (migrations, the first requests) settle before the first tick.
const FIRST_TICK_MS = 60 * 1000;
// After a failed publish, wait before trying again rather than hitting GitHub
// every five minutes with a run that is going to fail the same way.
const BACKOFF_MS = 30 * 60 * 1000;

declare global {
  // eslint-disable-next-line no-var
  var _rkSchedulerStarted: boolean | undefined;
}

export async function startScheduler() {
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  if (process.env.NODE_ENV !== "production") return;
  if (process.env.RK_SCHEDULER === "off") return;
  if (!process.env.DATABASE_URL || !process.env.GITHUB_TOKEN) return;
  if (globalThis._rkSchedulerStarted) return;
  globalThis._rkSchedulerStarted = true;

  const { autoPublishDue } = await import("./publish");
  const { sendDueNotices } = await import("./searchPing");
  const { recheckWaitingLink } = await import("./google");
  const { flushNotices } = await import("./notify");
  const { recordError } = await import("./errorLog");

  let running = false;
  let pausedUntil = 0;

  const tick = async () => {
    if (running) return;
    running = true;
    try {
      if (Date.now() >= pausedUntil) {
        try {
          await autoPublishDue();
        } catch (e) {
          pausedUntil = Date.now() + BACKOFF_MS;
          await recordError(
            `النشر التلقائي للمقالات المجدولة تعذّر: ${e instanceof Error ? e.message : String(e)}`,
            e instanceof Error ? e.stack : undefined,
            "scheduler"
          );
        }
      }
      // Not held back by a failing publish: these are for pages already out.
      if (process.env.RK_SEARCH_PING !== "off") {
        try {
          await sendDueNotices();
        } catch (e) {
          await recordError(
            `Search engine notice failed: ${e instanceof Error ? e.message : String(e)}`,
            e instanceof Error ? e.stack : undefined,
            "search-ping"
          );
        }
      }
      // A saved Google key still waiting for access links itself once Search
      // Console lets the account in (see lib/google.ts).
      try {
        await recheckWaitingLink();
      } catch (e) {
        await recordError(
          `Google connection check failed: ${e instanceof Error ? e.message : String(e)}`,
          e instanceof Error ? e.stack : undefined,
          "google"
        );
      }
      // Email alerts that could not go out the moment they came in.
      try {
        await flushNotices();
      } catch (e) {
        await recordError(
          `Email alert failed: ${e instanceof Error ? e.message : String(e)}`,
          e instanceof Error ? e.stack : undefined,
          "notify"
        );
      }
    } finally {
      running = false;
    }
  };

  setTimeout(() => {
    void tick();
    setInterval(() => void tick(), EVERY_MS).unref?.();
  }, FIRST_TICK_MS).unref?.();
}
