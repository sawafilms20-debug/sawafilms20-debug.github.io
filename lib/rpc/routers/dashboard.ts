import { z } from "zod";
import { adminProcedure, type Router } from "../core";
import { dbq, one } from "@/lib/db";
import { getPublishState, type PublishState } from "@/lib/publishState";

/* The landing screen and the shell's sidebar badges.

   `summary` feeds the badges and is cheap enough to poll. `home` is the daily
   overview: what needs her, the last seven days, what happened lately. Neither
   writes anything. Promoting scheduled articles used to happen here, on read,
   which flipped a row to «منشور» in the database without putting it on the
   live site; the scheduler does that now, together with the publish. */

/** The owner's day. Every bucket and every "today" on the home is cut here. */
const TZ = "Asia/Damascus";

const localDay = new Intl.DateTimeFormat("en-CA", {
  timeZone: TZ,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/* Shared bounds for the seven-day card. The current window runs from the start
   of the local day six days ago until now; the previous window is the same
   stretch shifted back exactly seven days. At noon that is six and a half days
   against six and a half days, not against seven full ones, which would make
   every morning look like a drop. TZ is a constant, so it is written into the
   SQL. */
const BOUNDS = `
  b AS (
    SELECT (date_trunc('day', now() AT TIME ZONE '${TZ}') - interval '6 days') AT TIME ZONE '${TZ}'  AS cur_start,
           (date_trunc('day', now() AT TIME ZONE '${TZ}') - interval '13 days') AT TIME ZONE '${TZ}' AS prev_start,
           now() - interval '7 days'                                                      AS prev_end
  )`;

type Week = { views: number; visitors: number; sessions: number; enquiries: number };

type ActivityKind = "enquiry" | "subscriber" | "recommendation" | "article" | "publish";

export type HomeData = {
  generatedAt: string;
  /** Names of the parts that failed, so the screen can say which panel is missing. */
  failed: string[];
  waiting: {
    enquiriesAwaiting: number;
    oldestAwaitingAt: string | null;
    pendingRecommendations: number;
    linkedinNew: number;
    drafts: number;
    scheduled: number;
    nextScheduledAt: string | null;
  };
  /** Only when the caller asked for it; the shell usually already has it. */
  publish: PublishState | null;
  week: {
    tz: typeof TZ;
    from: string;
    to: string;
    current: Week;
    previous: Week;
    series: { d: string; views: number; visitors: number; sessions: number }[];
  };
  recentEnquiries: { id: number; name: string; message: string; status: string; createdAt: string }[];
  scheduledArticles: { id: number; slug: string; titleAr: string; scheduledAt: string }[];
  activity: {
    kind: ActivityKind;
    id: number | null;
    label: string;
    /** Publishes only: what went out, and whether the scheduler did it. */
    meta: { articles: number; overrides: number; auto: boolean } | null;
    at: string;
  }[];
  topArticle: { id: number | null; slug: string; title: string; views: number; readers: number } | null;
  openErrors: number;
};

const n = (v: unknown) => Number(v ?? 0) || 0;

/** Every local day from `days - 1` days ago to today, oldest first. */
function lastLocalDays(days: number): string[] {
  const out: string[] = [];
  const now = Date.now();
  // Walk in 12-hour steps and dedupe, so a day is never skipped or repeated
  // whatever the offset between the server clock and the owner's zone.
  for (let h = (days - 1) * 24 + 12; h >= 0; h -= 12) {
    const d = localDay.format(new Date(now - h * 3600_000));
    if (out[out.length - 1] !== d) out.push(d);
  }
  return out.slice(-days);
}

export const dashboardRouter: Router = {
  summary: adminProcedure({
    input: z.object({}).optional(),
    handler: async () => {
      const [counts, traffic, recent, scheduled] = await Promise.all([
        one<Record<string, string>>(
          `SELECT
             (SELECT count(*) FROM articles WHERE status='published')::text AS published,
             -- Same definitions as the blog's tabs: a scheduled article is still
             -- status 'draft' until it goes out, but it is not a draft.
             (SELECT count(*) FROM articles WHERE status='draft' AND "scheduledAt" IS NULL)::text     AS drafts,
             (SELECT count(*) FROM articles WHERE status='draft' AND "scheduledAt" IS NOT NULL)::text AS scheduled,
             (SELECT count(*) FROM enquiries WHERE status IN ('new','read'))::text AS awaiting,
             (SELECT count(*) FROM enquiries)::text                               AS total,
             (SELECT count(*) FROM error_logs WHERE NOT "isResolved")::text        AS errors,
             (SELECT count(*) FROM testimonials WHERE "pendingReview")::text       AS pending,
             (SELECT count(*) FROM linkedin_posts
               WHERE status='new' AND "archivedAt" IS NULL)::text                  AS linkedin`
        ),
        /* Kept for older callers (views30d, visitors30d, series). One scan
           returns both the per-day rows and the total row. */
        dbq<{ d: string | null; n: string; visitors: string }>(
          `SELECT d, count(*) FILTER (WHERE type='pageview')::text AS n,
                  count(DISTINCT visitor_id)::text AS visitors
             FROM (SELECT to_char(date_trunc('day', ts AT TIME ZONE '${TZ}'), 'YYYY-MM-DD') AS d,
                          type, visitor_id
                     FROM events WHERE ts > now() - interval '30 days') x
            GROUP BY GROUPING SETS ((d), ())`),
        dbq(
          `SELECT id, name, email, message, status, "createdAt"
             FROM enquiries ORDER BY "createdAt" DESC LIMIT 6`
        ),
        dbq(
          `SELECT id, slug, "titleAr", "scheduledAt"
             FROM articles WHERE "scheduledAt" IS NOT NULL AND status <> 'published'
            ORDER BY "scheduledAt" ASC LIMIT 6`
        ),
      ]);

      const total = traffic.find((r) => r.d === null);
      const perDay = new Map(traffic.filter((r) => r.d !== null).map((r) => [r.d as string, r.n]));

      return {
        views30d: n(total?.n),
        visitors30d: n(total?.visitors),
        published: n(counts?.published),
        drafts: n(counts?.drafts),
        scheduled: n(counts?.scheduled),
        linkedinNew: n(counts?.linkedin),
        enquiriesAwaiting: n(counts?.awaiting),
        enquiriesTotal: n(counts?.total),
        openErrors: n(counts?.errors),
        pendingRecommendations: n(counts?.pending),
        series: lastLocalDays(30).map((d) => ({ d, n: perDay.get(d) ?? "0" })),
        recentEnquiries: recent,
        scheduledArticles: scheduled,
      };
    },
  }),

  home: adminProcedure({
    input: z
      .object({
        /** false when the shell already holds the publish state. */
        withPublish: z.boolean().optional(),
      })
      .optional(),
    handler: async (input): Promise<HomeData> => {
      const withPublish = input?.withPublish ?? true;

      /* One round. Every part settles on its own: an events scan that times out
         must not take the messages and the to-do list down with it. */
      const parts = {
        counts: one<Record<string, string | null>>(
          `WITH ${BOUNDS}
           SELECT
             (SELECT count(*) FROM enquiries WHERE status IN ('new','read'))::text AS awaiting,
             (SELECT min("createdAt") FROM enquiries WHERE status IN ('new','read'))  AS "oldestAwaitingAt",
             (SELECT count(*) FROM testimonials WHERE "pendingReview")::text        AS pending,
             (SELECT count(*) FROM linkedin_posts
               WHERE status='new' AND "archivedAt" IS NULL)::text                   AS linkedin,
             (SELECT count(*) FROM articles WHERE status='draft' AND "scheduledAt" IS NULL)::text     AS drafts,
             (SELECT count(*) FROM articles WHERE status='draft' AND "scheduledAt" IS NOT NULL)::text AS scheduled,
             (SELECT min("scheduledAt") FROM articles
               WHERE status='draft' AND "scheduledAt" IS NOT NULL)                  AS "nextScheduledAt",
             (SELECT count(*) FROM error_logs WHERE NOT "isResolved")::text         AS errors,
             (SELECT count(*) FROM enquiries, b WHERE "createdAt" >= b.cur_start)::text AS "enqCur",
             (SELECT count(*) FROM enquiries, b
               WHERE "createdAt" >= b.prev_start AND "createdAt" < b.prev_end)::text AS "enqPrev"`),
        week: one<Record<string, string>>(
          `WITH ${BOUNDS}
           SELECT
             count(*) FILTER (WHERE e.ts >= b.cur_start AND e.type='pageview')::text AS views,
             count(DISTINCT e.visitor_id) FILTER (WHERE e.ts >= b.cur_start)::text    AS visitors,
             count(DISTINCT e.session_id) FILTER (WHERE e.ts >= b.cur_start)::text    AS sessions,
             count(*) FILTER (WHERE e.ts < b.prev_end AND e.type='pageview')::text    AS "prevViews",
             count(DISTINCT e.visitor_id) FILTER (WHERE e.ts < b.prev_end)::text      AS "prevVisitors",
             count(DISTINCT e.session_id) FILTER (WHERE e.ts < b.prev_end)::text      AS "prevSessions"
           FROM events e, b
           WHERE e.ts >= b.prev_start AND (e.ts >= b.cur_start OR e.ts < b.prev_end)`),
        // One row per local calendar day, zero-filled, so the sparkline never
        // joins two non-adjacent days as if they were neighbours.
        series: dbq<{ d: string; views: string; visitors: string; sessions: string }>(
          `WITH days AS (
             SELECT generate_series(date_trunc('day', now() AT TIME ZONE '${TZ}') - interval '6 days',
                                    date_trunc('day', now() AT TIME ZONE '${TZ}'),
                                    interval '1 day') AS d
           )
           SELECT to_char(days.d, 'YYYY-MM-DD') AS d,
                  count(e.id) FILTER (WHERE e.type='pageview')::text AS views,
                  count(DISTINCT e.visitor_id)::text                 AS visitors,
                  count(DISTINCT e.session_id)::text                 AS sessions
             FROM days
             LEFT JOIN events e
               ON e.ts >= (days.d AT TIME ZONE '${TZ}')
              AND e.ts <  ((days.d + interval '1 day') AT TIME ZONE '${TZ}')
            GROUP BY days.d
            ORDER BY days.d`),
        recent: dbq<HomeData["recentEnquiries"][number]>(
          `SELECT id, name, message, status, "createdAt"
             FROM enquiries ORDER BY "createdAt" DESC LIMIT 6`
        ),
        scheduled: dbq<HomeData["scheduledArticles"][number]>(
          `SELECT id, slug, "titleAr", "scheduledAt"
             FROM articles WHERE "scheduledAt" IS NOT NULL AND status <> 'published'
            ORDER BY "scheduledAt" ASC LIMIT 6`
        ),
        // Subscriber emails are never selected: a name or nothing.
        activity: dbq<{ kind: ActivityKind; id: number; label: string | null; at: string }>(
          `(SELECT 'enquiry' AS kind, id, name AS label, "createdAt" AS at
              FROM enquiries ORDER BY "createdAt" DESC LIMIT 8)
           UNION ALL
           (SELECT 'subscriber', id, name, "createdAt"
              FROM newsletter_subscribers ORDER BY "createdAt" DESC LIMIT 8)
           UNION ALL
           (SELECT 'recommendation', id, "authorName", "submittedAt"
              FROM testimonials WHERE "submittedAt" IS NOT NULL
             ORDER BY "submittedAt" DESC LIMIT 8)
           UNION ALL
           (SELECT 'article', id, "titleAr", "publishedAt"
              FROM articles WHERE status='published' AND "publishedAt" IS NOT NULL
               AND "publishedAt" <= now()
             ORDER BY "publishedAt" DESC LIMIT 8)
           ORDER BY at DESC LIMIT 8`
        ),
        // Separate from the union so a database that has not run the
        // publish_runs migration yet still gets the rest of the feed.
        publishes: dbq<{ id: number; at: string; articles: number; overrides: number; auto: boolean }>(
          `SELECT id, "createdAt" AS at, articles, overrides, auto
             FROM publish_runs WHERE "commit" IS NOT NULL
            ORDER BY "createdAt" DESC LIMIT 8`
        ),
        top: one<{ id: number | null; slug: string; title: string; views: string; readers: string }>(
          `WITH ${BOUNDS},
           -- Same folding as «الزيارات»: /blog/x, /blog/x/ and
           -- /blog/x/index.html are one article.
           p AS (
             SELECT e.visitor_id,
                    regexp_replace(coalesce(nullif(e.path,''),'/'), '(/index\\.html?)?/*$', '/') AS np
               FROM events e, b
              WHERE e.ts >= b.cur_start AND e.type='pageview'
           ),
           v AS (
             SELECT regexp_replace(np, '^/blog/([^/]+)/$', '\\1') AS slug,
                    count(*) AS views, count(DISTINCT visitor_id) AS readers
               FROM p
              WHERE np ~ '^/blog/[^/]+/$' AND np <> '/blog/p/'
              GROUP BY 1 ORDER BY 2 DESC LIMIT 1
           )
           SELECT a.id, v.slug, coalesce(a."titleAr", v.slug) AS title,
                  v.views::text AS views, v.readers::text AS readers
             FROM v LEFT JOIN articles a ON a.slug = v.slug`),
        publish: withPublish ? getPublishState() : Promise.resolve(null),
      };

      const keys = Object.keys(parts) as (keyof typeof parts)[];
      const settled = await Promise.allSettled(keys.map((k) => parts[k]));
      const failed: string[] = [];
      const got = <K extends keyof typeof parts>(
        k: K,
        quiet = false
      ): Awaited<(typeof parts)[K]> | null => {
        const r = settled[keys.indexOf(k)];
        if (r.status === "fulfilled") return r.value as Awaited<(typeof parts)[K]>;
        if (quiet) return null;
        failed.push(k);
        console.error(`[dashboard.home] ${k} failed:`, r.reason);
        return null;
      };

      const counts = got("counts");
      const week = got("week");
      const series = got("series");
      const recent = got("recent");
      const scheduled = got("scheduled");
      const activity = got("activity");
      const top = got("top");
      const publish = got("publish");
      // A missing publish_runs table is not worth a warning on screen.
      const publishes = got("publishes", true) ?? [];

      const feed: HomeData["activity"] = [
        ...(activity ?? []).map((a) => ({
          kind: a.kind,
          id: a.id,
          label: a.label ?? "",
          meta: null,
          at: new Date(a.at).toISOString(),
        })),
        ...publishes.map((p) => ({
          kind: "publish" as const,
          id: p.id,
          label: "",
          meta: { articles: n(p.articles), overrides: n(p.overrides), auto: !!p.auto },
          at: new Date(p.at).toISOString(),
        })),
      ]
        .sort((x, y) => (x.at < y.at ? 1 : x.at > y.at ? -1 : 0))
        .slice(0, 8);

      const days = (series ?? []).map((r) => ({
        d: r.d,
        views: n(r.views),
        visitors: n(r.visitors),
        sessions: n(r.sessions),
      }));

      const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);

      return {
        generatedAt: new Date().toISOString(),
        failed,
        waiting: {
          enquiriesAwaiting: n(counts?.awaiting),
          oldestAwaitingAt: iso(counts?.oldestAwaitingAt),
          pendingRecommendations: n(counts?.pending),
          linkedinNew: n(counts?.linkedin),
          drafts: n(counts?.drafts),
          scheduled: n(counts?.scheduled),
          nextScheduledAt: iso(counts?.nextScheduledAt),
        },
        publish: publish ?? null,
        week: {
          tz: TZ,
          from: days[0]?.d ?? lastLocalDays(7)[0],
          to: days[days.length - 1]?.d ?? lastLocalDays(1)[0],
          current: {
            views: n(week?.views),
            visitors: n(week?.visitors),
            sessions: n(week?.sessions),
            enquiries: n(counts?.enqCur),
          },
          previous: {
            views: n(week?.prevViews),
            visitors: n(week?.prevVisitors),
            sessions: n(week?.prevSessions),
            enquiries: n(counts?.enqPrev),
          },
          series: days,
        },
        recentEnquiries: (recent ?? []).map((e) => ({ ...e, createdAt: new Date(e.createdAt).toISOString() })),
        scheduledArticles: (scheduled ?? []).map((a) => ({
          ...a,
          scheduledAt: new Date(a.scheduledAt).toISOString(),
        })),
        activity: feed,
        topArticle: top
          ? { id: top.id, slug: top.slug, title: top.title, views: n(top.views), readers: n(top.readers) }
          : null,
        openErrors: n(counts?.errors),
      };
    },
  }),
};
