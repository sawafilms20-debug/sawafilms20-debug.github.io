/* Server start-up hook (Next.js calls register() once per server process).

   It runs the scheduler that makes a scheduled article actually reach the
   site. The editor promises «المقال المجدول ينشر نفسه في هذا الموعد دون تدخّل
   منك», and the public site is static files that change only when a publish
   commits them, so something has to publish at the scheduled time without her.
   Railway runs `next start` as one long-lived process, so a timer here needs no
   cron service.

   The timer and its guards live in lib/scheduler.ts. */

/* Only a literal NEXT_RUNTIME check inside an if-block lets webpack drop the
   import from the edge build. An early `return` does not: the edge compile then
   tries to resolve pg, fs and crypto and the dev server answers 500. */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startScheduler } = await import("./lib/scheduler");
    await startScheduler();
  }
}
