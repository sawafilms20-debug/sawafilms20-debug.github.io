import fs from "fs";
import path from "path";
import { z } from "zod";
import { adminProcedure, type Router } from "../core";
import { dbq, one } from "@/lib/db";
import {
  OWNER_TZ,
  CONVERSION_EVENTS,
  blogSlug,
  canonicalHost,
  channelLabel,
  channelOf,
  countryCode,
  countryLabel,
  deviceLabel,
  eventLabel,
  isSelfHost,
  normPath,
  pageLabel,
  placeLabel,
  sourceName,
  unknownPlace,
  utmSourceName,
  UNKNOWN_PLACE,
  type Channel,
  type LabelLang,
} from "@/lib/analyticsLabels";

/* Traffic.

   The store is the single denormalised `events` table this site has been
   filling since launch: one row per pageview, 'leave' ping or event, with
   `type` discriminating. Splitting it into page_views/events/sessions would
   throw away the existing rows and buy nothing these queries need.

   Definitions every screen relies on:
   - a visitor is a browser (visitor_id) that viewed a page in the window;
   - a session is a visit (session_id) with at least one pageview in it;
   - a session is engaged when it has 2+ pageviews, 10+ visible seconds, or
     any click or form result; bounce rate is the rest;
   - the window is cut in the owner's zone (Asia/Damascus): «٣٠ يومًا» is
     today plus the 29 local days before it.

   `eventData` carries the shape of an interaction and never the person who
   performed it: tracking a contact submission with the visitor's name and email
   attached writes a second, un-retained copy of personal data.

   Labels go out in both of the dashboard's languages: the Arabic in the field
   it always had (`label`, `k`, `channel`…) and the English beside it
   (`labelEn`, `channelEn`…), so switching language on the screen needs no
   refetch. Keys and the stored rows are untouched. */

const rangeInput = z
  .object({
    /** 0 means since the first event. */
    days: z.number().int().min(0).max(3650).optional(),
  })
  .passthrough();

const TZ = OWNER_TZ;
const WEEK_AFTER_DAYS = 180;
/** One visible stretch on one page longer than this is a tab left open. */
const MAX_SECONDS = 1800;
const NOT_CLICKS = ["form_submit", ...CONVERSION_EVENTS];

// regexp_replace that folds "/about", "/about/" and "/about/index.html".
const NORM_PATH = `regexp_replace(coalesce(nullif(path,''),'/'), '(/index\\.html?)?/*$', '/')`;

type Win = {
  days: number;
  from: Date;
  to: Date;
  bucket: "day" | "week";
  prevFrom: Date | null;
  prevTo: Date | null;
};

const DAY_MS = 86_400_000;

async function resolveWindow(daysIn: number | undefined): Promise<Win> {
  const days = daysIn ?? 30;
  if (days === 0) {
    const r = await one<{ from: Date; to: Date }>(
      `SELECT (date_trunc('day', coalesce(min(ts), now()) AT TIME ZONE $1::text) AT TIME ZONE $1::text) AS "from",
              now() AS "to"
         FROM events`,
      [TZ]
    );
    const from = r!.from;
    const to = r!.to;
    const span = (to.getTime() - from.getTime()) / DAY_MS;
    return { days, from, to, bucket: span > WEEK_AFTER_DAYS ? "week" : "day", prevFrom: null, prevTo: null };
  }
  const r = await one<{ from: Date; to: Date; prevFrom: Date; prevTo: Date }>(
    `WITH b AS (
       SELECT ((date_trunc('day', now() AT TIME ZONE $1::text) - ($2::int - 1) * interval '1 day')
                 AT TIME ZONE $1::text) AS f,
              now() AS t
     )
     SELECT f AS "from", t AS "to",
            f - $2::int * interval '1 day' AS "prevFrom",
            t - $2::int * interval '1 day' AS "prevTo"
       FROM b`,
    [TZ, days]
  );
  // The previous window ends at the same moment of its last day as this one
  // does now, so a half-finished today is compared with a half-finished day.
  return {
    days,
    from: r!.from,
    to: r!.to,
    bucket: days > WEEK_AFTER_DAYS ? "week" : "day",
    prevFrom: r!.prevFrom,
    prevTo: r!.prevTo,
  };
}

const n = (v: unknown): number => {
  const x = Number(v);
  return Number.isFinite(x) ? x : 0;
};
const ratio = (a: number, b: number): number => (b > 0 ? a / b : 0);
const iso = (d: Date | string): string => (d instanceof Date ? d : new Date(d)).toISOString();

/* --------------------------------------------------------------- titles */

/* Article titles by slug: the dashboard's own articles, plus the hand-built
   guides in docs/blog/<slug>/ that live only as HTML. Read once per process;
   the guides change only with a deploy. */
let staticTitles: Map<string, string> | null = null;

function guideTitles(): Map<string, string> {
  if (staticTitles) return staticTitles;
  staticTitles = new Map();
  try {
    const dir = path.join(process.cwd(), "docs", "blog");
    for (const slug of fs.readdirSync(dir)) {
      if (slug === "p") continue;
      const file = path.join(dir, slug, "index.html");
      if (!fs.existsSync(file)) continue;
      const m = /<title>([^<]+)<\/title>/i.exec(fs.readFileSync(file, "utf8").slice(0, 4000));
      if (m) staticTitles.set(slug, m[1].replace(/\s*\|\s*رحيق كنجو\s*$/, "").trim());
    }
  } catch {
    /* no docs folder on this host: database titles only */
  }
  return staticTitles;
}

async function titlesBySlug(): Promise<Map<string, string>> {
  const map = new Map(guideTitles());
  const rows = await dbq<{ slug: string; titleAr: string }>(`SELECT slug, "titleAr" FROM articles`);
  for (const r of rows) if (r.titleAr) map.set(r.slug, r.titleAr);
  return map;
}

/* --------------------------------------------------------------- totals */

export type Totals = {
  pageViews: number;
  visitors: number;
  newVisitors: number;
  returningVisitors: number;
  sessions: number;
  engagedSessions: number;
  engagedRate: number;
  bounceRate: number;
  avgSessionSec: number;
  ctaClicks: number;
  enquiries: number;
  signups: number;
  conversionRate: number;
};

/* Per-session rollup over a window, reused by totals and the sessions list. */
const SESSION_ROLLUP = `
  SELECT session_id,
         count(*) FILTER (WHERE type='pageview')                                   AS pv,
         coalesce(sum(least(duration, ${MAX_SECONDS}))
                    FILTER (WHERE type='leave' AND duration > 0), 0)                AS secs,
         count(*) FILTER (WHERE type='event' AND coalesce(event_name,'') <> 'form_submit') AS ev
    FROM events
   WHERE ts >= $1 AND ts <= $2
   GROUP BY session_id`;

async function totalsFor(from: Date, to: Date, allTime: boolean): Promise<Totals> {
  const p = [from, to];
  const [base, sess, vis, conv] = await Promise.all([
    one<{ pv: string; visitors: string; clicks: string }>(
      `SELECT count(*) FILTER (WHERE type='pageview')                          AS pv,
              count(DISTINCT visitor_id) FILTER (WHERE type='pageview')        AS visitors,
              count(*) FILTER (WHERE type='event' AND event_name IS NOT NULL
                                 AND event_name <> ALL($3::text[]))           AS clicks
         FROM events WHERE ts >= $1 AND ts <= $2`,
      [...p, NOT_CLICKS]
    ),
    one<{ sessions: string; engaged: string; avgsec: string }>(
      `WITH s AS (${SESSION_ROLLUP})
       SELECT count(*) FILTER (WHERE pv > 0)                                        AS sessions,
              count(*) FILTER (WHERE pv > 0 AND (pv >= 2 OR secs >= 10 OR ev > 0))  AS engaged,
              coalesce(round(avg(secs) FILTER (WHERE pv > 0)), 0)                   AS avgsec
         FROM s`,
      p
    ),
    /* New = first pageview ever falls inside the window. Since the beginning
       everyone is new by that rule, so there "returning" means came back in a
       second visit. */
    one<{ newv: string; multi: string }>(
      `WITH v AS (
         SELECT DISTINCT visitor_id FROM events
          WHERE type='pageview' AND ts >= $1 AND ts <= $2
       )
       SELECT count(*) FILTER (WHERE f.first >= $1) AS newv,
              count(*) FILTER (WHERE f.visits > 1)  AS multi
         FROM v
         CROSS JOIN LATERAL (
           SELECT min(e.ts) AS first, count(DISTINCT e.session_id) AS visits
             FROM events e
            WHERE e.visitor_id = v.visitor_id AND e.type='pageview' AND e.ts <= $2
         ) f`,
      p
    ),
    one<{ enquiries: string; signups: string }>(
      `SELECT (SELECT count(*) FROM enquiries
                WHERE "createdAt" >= $1 AND "createdAt" <= $2)              AS enquiries,
              (SELECT count(*) FROM newsletter_subscribers
                WHERE "createdAt" >= $1 AND "createdAt" <= $2)              AS signups`,
      p
    ),
  ]);

  const visitors = n(base?.visitors);
  const sessions = n(sess?.sessions);
  const engaged = n(sess?.engaged);
  const enquiries = n(conv?.enquiries);
  const returning = allTime ? n(vis?.multi) : Math.max(0, visitors - n(vis?.newv));
  const engagedRate = ratio(engaged, sessions);
  return {
    pageViews: n(base?.pv),
    visitors,
    newVisitors: Math.max(0, visitors - returning),
    returningVisitors: returning,
    sessions,
    engagedSessions: engaged,
    engagedRate,
    bounceRate: sessions > 0 ? 1 - engagedRate : 0,
    avgSessionSec: n(sess?.avgsec),
    ctaClicks: n(base?.clicks),
    enquiries,
    signups: n(conv?.signups),
    // A share of visitors, so at most 1: messages can also arrive from pages
    // without the tracker, or from people who blocked it.
    conversionRate: Math.min(1, ratio(enquiries, visitors)),
  };
}

/* ------------------------------------------------------------- sessions */

type EntryRow = { h: string | null; u: string | null; m: string | null };

function sessionChannel(r: EntryRow): Channel {
  return channelOf(r.h, r.u, r.m);
}

/* Where a message's visit began: its campaign, else the site that sent it,
   else direct. Messages from before the forms reported this, or from a page
   without the tracker, are "unknown". */
function enquirySource(r: { u: string | null; h: string | null }, lang: LabelLang): string {
  if (r.u) return utmSourceName(r.u);
  if (r.h === null) return unknownPlace(lang);
  if (r.h === "") return channelLabel("direct", lang);
  const ch = channelOf(r.h);
  return ch === "search" || ch === "social" || ch === "email" ? sourceName(r.h) : r.h;
}

/* Old rows can still carry an href as the event name, from before clicks had
   names. Fold them into the names the tracker uses now. */
const EVENT_KEY = `CASE
    WHEN event_name ~* '^mailto:'            THEN 'email'
    WHEN event_name ~* '^tel:'               THEN 'phone'
    WHEN event_name ~* 'wa\\.me|whatsapp'    THEN 'whatsapp'
    WHEN event_name ~* 'linkedin\\.com'      THEN 'linkedin'
    WHEN event_name ~  '^/contact'           THEN 'go_contact'
    WHEN event_name ~  '^/'                  THEN 'cta:' || event_name
    ELSE event_name END`;

export const analyticsRouter: Router = {
  overview: adminProcedure({
    input: rangeInput.optional().default({}),
    handler: async (input) => {
      const win = await resolveWindow(input?.days);
      const [totals, previous, series] = await Promise.all([
        totalsFor(win.from, win.to, win.days === 0),
        win.prevFrom && win.prevTo ? totalsFor(win.prevFrom, win.prevTo, false) : Promise.resolve(null),
        // One row per local day (or week), including the empty ones: a chart
        // that skips quiet days draws a trend that did not happen.
        dbq<{ d: string; views: number; visitors: number; sessions: number }>(
          `WITH b AS (
             SELECT generate_series(
                      date_trunc($3::text, $1::timestamptz AT TIME ZONE $4::text),
                      date_trunc($3::text, $2::timestamptz AT TIME ZONE $4::text),
                      ('1 ' || $3::text)::interval) AS d
           ), e AS (
             SELECT date_trunc($3::text, ts AT TIME ZONE $4::text) AS d,
                    count(*)                   AS views,
                    count(DISTINCT visitor_id) AS visitors,
                    count(DISTINCT session_id) AS sessions
               FROM events
              WHERE type='pageview' AND ts >= $1 AND ts <= $2
              GROUP BY 1
           )
           SELECT to_char(b.d, 'YYYY-MM-DD')   AS d,
                  coalesce(e.views, 0)::int    AS views,
                  coalesce(e.visitors, 0)::int AS visitors,
                  coalesce(e.sessions, 0)::int AS sessions
             FROM b LEFT JOIN e ON e.d = b.d
            ORDER BY b.d`,
          [win.from, win.to, win.bucket, TZ]
        ),
      ]);

      return {
        range: { days: win.days, from: iso(win.from), to: iso(win.to), tz: TZ, bucket: win.bucket },
        totals,
        previous,
        series: series.map((r) => ({
          d: r.d,
          views: n(r.views),
          visitors: n(r.visitors),
          sessions: n(r.sessions),
        })),
      };
    },
  }),

  breakdowns: adminProcedure({
    input: rangeInput.optional().default({}),
    handler: async (input) => {
      const win = await resolveWindow(input?.days);
      const p = [win.from, win.to];
      const W = `ts >= $1 AND ts <= $2`;
      const ENTRY = `SELECT DISTINCT ON (session_id) session_id, path, referrer_host, utm_source, utm_medium
                       FROM events WHERE type='pageview' AND ${W}
                      ORDER BY session_id, ts`;

      const [titles, pages, entryPages, sources, countries, cities, unknown, devices, browsers, os, utm] =
        await Promise.all([
          titlesBySlug(),
          dbq<{ p: string; views: string; visitors: string; avgsec: string }>(
            `SELECT p,
                    count(*) FILTER (WHERE type='pageview')                       AS views,
                    count(DISTINCT visitor_id) FILTER (WHERE type='pageview')     AS visitors,
                    coalesce(round(avg(least(duration, ${MAX_SECONDS}))
                               FILTER (WHERE type='leave' AND duration > 0)), 0)  AS avgsec
               FROM (SELECT type, visitor_id, duration, ${NORM_PATH} AS p
                       FROM events WHERE ${W} AND type IN ('pageview','leave')) x
              GROUP BY p
             HAVING count(*) FILTER (WHERE type='pageview') > 0
              ORDER BY 2 DESC, 3 DESC
              LIMIT 20`,
            p
          ),
          dbq<{ p: string; sessions: string }>(
            `SELECT ${NORM_PATH} AS p, count(*) AS sessions
               FROM (${ENTRY}) entry
              GROUP BY 1 ORDER BY 2 DESC LIMIT 12`,
            p
          ),
          // Arrivals, not pageviews: a reader who came from LinkedIn and read
          // four pages is one visit from LinkedIn.
          dbq<EntryRow & { sessions: string }>(
            `SELECT lower(coalesce(referrer_host,''))  AS h,
                    lower(coalesce(utm_source,''))     AS u,
                    lower(coalesce(utm_medium,''))     AS m,
                    count(*)                           AS sessions
               FROM (${ENTRY}) entry
              GROUP BY 1, 2, 3`,
            p
          ),
          dbq<{ c: string | null; visitors: string }>(
            `SELECT country AS c, count(DISTINCT visitor_id) AS visitors
               FROM events
              WHERE type='pageview' AND ${W}
                AND country IS NOT NULL AND country NOT IN ('', 'Unknown', 'ZZ')
              GROUP BY 1`,
            p
          ),
          dbq<{ c: string | null; city: string; visitors: string }>(
            `SELECT country AS c, city, count(DISTINCT visitor_id) AS visitors
               FROM events
              WHERE type='pageview' AND ${W} AND coalesce(city,'') <> ''
              GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 40`,
            p
          ),
          one<{ n: string }>(
            `SELECT count(*) AS n FROM (
               SELECT visitor_id FROM events
                WHERE type='pageview' AND ${W}
                GROUP BY visitor_id
               HAVING bool_and(country IS NULL OR country IN ('', 'Unknown', 'ZZ'))
             ) x`,
            p
          ),
          dbq<{ k: string; sessions: string }>(
            `SELECT coalesce(device,'unknown') AS k, count(DISTINCT session_id) AS sessions
               FROM events WHERE type='pageview' AND ${W} GROUP BY 1 ORDER BY 2 DESC`,
            p
          ),
          dbq<{ k: string; sessions: string }>(
            `SELECT coalesce(browser,'Other') AS k, count(DISTINCT session_id) AS sessions
               FROM events WHERE type='pageview' AND ${W} GROUP BY 1 ORDER BY 2 DESC LIMIT 10`,
            p
          ),
          dbq<{ k: string; sessions: string }>(
            `SELECT coalesce(os,'Other') AS k, count(DISTINCT session_id) AS sessions
               FROM events WHERE type='pageview' AND ${W} GROUP BY 1 ORDER BY 2 DESC LIMIT 10`,
            p
          ),
          // Sessions, not rows: a refresh of a tagged landing page is not a
          // second visit from the campaign.
          dbq<{ source: string; medium: string | null; campaign: string | null; sessions: string; visitors: string }>(
            `SELECT lower(utm_source)                AS source,
                    nullif(lower(utm_medium), '')    AS medium,
                    nullif(utm_campaign, '')         AS campaign,
                    count(DISTINCT session_id)       AS sessions,
                    count(DISTINCT visitor_id)       AS visitors
               FROM events
              WHERE type='pageview' AND ${W} AND coalesce(utm_source,'') <> ''
              GROUP BY 1, 2, 3 ORDER BY 4 DESC, 5 DESC LIMIT 20`,
            p
          ),
        ]);

      const channelSums = new Map<Channel, number>();
      const hostSums = new Map<string, number>();
      for (const r of sources) {
        const k = sessionChannel(r);
        channelSums.set(k, (channelSums.get(k) ?? 0) + n(r.sessions));
        if (r.h && !isSelfHost(r.h)) {
          const h = canonicalHost(r.h);
          hostSums.set(h, (hostSums.get(h) ?? 0) + n(r.sessions));
        }
      }

      // Older rows store English names, newer ones ISO codes: one row per country.
      // The Arabic name stays the key; its English name rides along.
      const countrySums = new Map<string, number>();
      const countryEn = new Map<string, string>();
      for (const r of countries) {
        const k = countryLabel(r.c);
        countrySums.set(k, (countrySums.get(k) ?? 0) + n(r.visitors));
        if (!countryEn.has(k)) countryEn.set(k, countryLabel(r.c, "en"));
      }
      const citySums = new Map<string, number>();
      const cityEn = new Map<string, string>();
      for (const r of cities) {
        const country = countryCode(r.c) ?? r.c;
        const k = placeLabel(r.city, country);
        citySums.set(k, (citySums.get(k) ?? 0) + n(r.visitors));
        if (!cityEn.has(k)) cityEn.set(k, placeLabel(r.city, country, "en"));
      }
      const sorted = <K>(m: Map<K, number>) => [...m.entries()].sort((a, b) => b[1] - a[1]);

      return {
        pages: pages.map((r) => ({
          path: r.p,
          label: pageLabel(r.p, titles),
          labelEn: pageLabel(r.p, titles, "en"),
          views: n(r.views),
          visitors: n(r.visitors),
          avgSec: n(r.avgsec),
        })),
        entryPages: entryPages.map((r) => ({
          path: r.p,
          label: pageLabel(r.p, titles),
          labelEn: pageLabel(r.p, titles, "en"),
          sessions: n(r.sessions),
        })),
        channels: sorted(channelSums)
          .filter(([, v]) => v > 0)
          .map(([k, sessions]) => ({ k, label: channelLabel(k), labelEn: channelLabel(k, "en"), sessions })),
        referrers: sorted(hostSums)
          .slice(0, 10)
          .map(([host, sessions]) => ({ host, sessions })),
        countries: sorted(countrySums)
          .filter(([k]) => k !== UNKNOWN_PLACE)
          .slice(0, 12)
          .map(([k, visitors]) => ({ k, labelEn: countryEn.get(k) ?? k, visitors })),
        cities: sorted(citySums)
          .slice(0, 12)
          .map(([k, visitors]) => ({ k, labelEn: cityEn.get(k) ?? k, visitors })),
        unknownLocationVisitors: n(unknown?.n),
        devices: devices.map((r) => ({
          k: r.k,
          label: deviceLabel(r.k),
          labelEn: deviceLabel(r.k, "en"),
          sessions: n(r.sessions),
        })),
        browsers: browsers.map((r) => ({ k: r.k, sessions: n(r.sessions) })),
        os: os.map((r) => ({ k: r.k, sessions: n(r.sessions) })),
        utm: utm.map((r) => ({
          source: r.source,
          medium: r.medium,
          campaign: r.campaign,
          sessions: n(r.sessions),
          visitors: n(r.visitors),
        })),
      };
    },
  }),

  conversions: adminProcedure({
    input: rangeInput.optional().default({}),
    handler: async (input) => {
      const win = await resolveWindow(input?.days);
      const p = [win.from, win.to];
      const W = `ts >= $1 AND ts <= $2`;
      const [funnel, events, bySource] = await Promise.all([
        one<{
          visitors: string;
          contact: string;
          clickers: string;
          enquiries: string;
          replied: string;
          signups: string;
        }>(
          `SELECT
             (SELECT count(DISTINCT visitor_id) FROM events
               WHERE type='pageview' AND ${W})                                  AS visitors,
             (SELECT count(DISTINCT visitor_id) FROM events
               WHERE type='pageview' AND ${W} AND path LIKE '/contact%')        AS contact,
             (SELECT count(DISTINCT visitor_id) FROM events
               WHERE type='event' AND ${W} AND event_name IS NOT NULL
                 AND event_name <> ALL($3::text[]))                             AS clickers,
             (SELECT count(*) FROM enquiries
               WHERE "createdAt" >= $1 AND "createdAt" <= $2)                   AS enquiries,
             (SELECT count(*) FROM enquiries
               WHERE "createdAt" >= $1 AND "createdAt" <= $2
                 AND status = 'replied')                                        AS replied,
             (SELECT count(*) FROM newsletter_subscribers
               WHERE "createdAt" >= $1 AND "createdAt" <= $2)                   AS signups`,
          [...p, NOT_CLICKS]
        ),
        dbq<{ k: string; n: string; people: string }>(
          `SELECT ${EVENT_KEY} AS k, count(*) AS n, count(DISTINCT visitor_id) AS people
             FROM events
            WHERE type='event' AND ${W} AND event_name IS NOT NULL AND event_name <> 'form_submit'
            GROUP BY 1 ORDER BY 2 DESC LIMIT 20`,
          p
        ),
        dbq<{ u: string | null; m: string | null; h: string | null; n: string }>(
          `SELECT nullif(lower("utmSource"), '') AS u,
                  nullif(lower("utmMedium"), '') AS m,
                  lower("refHost")               AS h,
                  count(*)                       AS n
             FROM enquiries
            WHERE "createdAt" >= $1 AND "createdAt" <= $2
            GROUP BY 1, 2, 3`,
          p
        ),
      ]);

      // Where each message's visit began (see enquirySource). The Arabic
      // name stays the key, as before; its English name rides along.
      const srcSums = new Map<string, number>();
      const srcEn = new Map<string, string>();
      for (const r of bySource) {
        const k = enquirySource(r, "ar");
        srcSums.set(k, (srcSums.get(k) ?? 0) + n(r.n));
        if (!srcEn.has(k)) srcEn.set(k, enquirySource(r, "en"));
      }

      return {
        funnel: {
          visitors: n(funnel?.visitors),
          contactPageVisitors: n(funnel?.contact),
          // People who pressed a contact button, so each step counts people.
          ctaClicks: n(funnel?.clickers),
          enquiries: n(funnel?.enquiries),
          replied: n(funnel?.replied),
          signups: n(funnel?.signups),
        },
        events: events.map((r) => ({
          k: r.k,
          label: eventLabel(r.k),
          labelEn: eventLabel(r.k, "en"),
          n: n(r.n),
          people: n(r.people),
        })),
        enquiriesBySource: [...srcSums.entries()]
          .sort((a, b) => b[1] - a[1])
          .map(([k, v]) => ({ k, labelEn: srcEn.get(k) ?? k, n: v })),
      };
    },
  }),

  live: adminProcedure({
    input: z.object({}).passthrough().optional(),
    handler: async () => {
      /* Anyone who loaded a page or clicked in the last five minutes, placed
         on the last page they opened. */
      const rows = await dbq<{ p: string; visitors: string }>(
        `WITH a AS (
           SELECT DISTINCT visitor_id FROM events
            WHERE type IN ('pageview','event') AND ts > now() - interval '5 minutes'
         ), cur AS (
           SELECT DISTINCT ON (e.visitor_id) e.visitor_id, ${NORM_PATH.replace("path", "e.path")} AS p
             FROM events e JOIN a ON a.visitor_id = e.visitor_id
            WHERE e.type = 'pageview' AND e.ts > now() - interval '30 minutes'
            ORDER BY e.visitor_id, e.ts DESC
         )
         SELECT p, count(*) AS visitors FROM cur GROUP BY p ORDER BY 2 DESC`
      );
      const titles = rows.some((r) => blogSlug(r.p)) ? await titlesBySlug() : new Map<string, string>();
      const pages = rows.map((r) => ({
        path: r.p,
        label: pageLabel(r.p, titles),
        labelEn: pageLabel(r.p, titles, "en"),
        visitors: n(r.visitors),
      }));
      return { now: pages.reduce((s, r) => s + r.visitors, 0), pages: pages.slice(0, 8) };
    },
  }),

  sessions: adminProcedure({
    input: z
      .object({
        days: z.number().int().min(0).max(3650).optional(),
        page: z.number().int().min(1).max(10_000).optional(),
      })
      .passthrough()
      .optional()
      .default({}),
    handler: async (input) => {
      const win = await resolveWindow(input?.days);
      const pageSize = 20;
      const page = input?.page ?? 1;
      const rows = await dbq<{
        total: string;
        session_id: string;
        started: Date;
        last: Date;
        pv: string;
        secs: string;
        converted: boolean;
        path: string | null;
        h: string | null;
        u: string | null;
        m: string | null;
        device: string | null;
        browser: string | null;
        os: string | null;
        country: string | null;
        city: string | null;
      }>(
        `WITH s AS (
           SELECT session_id,
                  min(ts) FILTER (WHERE type='pageview')                                 AS started,
                  max(ts)                                                                AS last,
                  count(*) FILTER (WHERE type='pageview')                                AS pv,
                  coalesce(sum(least(duration, ${MAX_SECONDS}))
                             FILTER (WHERE type='leave' AND duration > 0), 0)            AS secs,
                  coalesce(bool_or(type='event' AND event_name = ANY($3::text[])), false) AS converted
             FROM events
            WHERE ts >= $1 AND ts <= $2
            GROUP BY session_id
           HAVING count(*) FILTER (WHERE type='pageview') > 0
         ), pg AS (
           SELECT s.*, count(*) OVER () AS total FROM s
            ORDER BY started DESC
            LIMIT ${pageSize} OFFSET $4
         )
         SELECT pg.*, e.path, e.referrer_host AS h, e.utm_source AS u, e.utm_medium AS m,
                e.device, e.browser, e.os, e.country, e.city
           FROM pg
           CROSS JOIN LATERAL (
             SELECT path, referrer_host, utm_source, utm_medium, device, browser, os, country, city
               FROM events
              WHERE session_id = pg.session_id AND type='pageview' AND ts >= $1 AND ts <= $2
              ORDER BY ts LIMIT 1
           ) e
          ORDER BY pg.started DESC`,
        [win.from, win.to, CONVERSION_EVENTS, (page - 1) * pageSize]
      );

      let total = n(rows[0]?.total);
      if (!rows.length && page > 1) {
        const c = await one<{ n: string }>(
          `SELECT count(DISTINCT session_id) AS n FROM events
            WHERE type='pageview' AND ts >= $1 AND ts <= $2`,
          [win.from, win.to]
        );
        total = n(c?.n);
      }
      const titles = rows.some((r) => r.path && blogSlug(r.path))
        ? await titlesBySlug()
        : new Map<string, string>();

      return {
        items: rows.map((r) => {
          const entry = normPath(r.path);
          const span = Math.round((new Date(r.last).getTime() - new Date(r.started).getTime()) / 1000);
          const channel = sessionChannel(r);
          const device = r.device || "unknown";
          return {
            sessionId: r.session_id,
            startedAt: iso(r.started),
            entryPage: entry,
            entryLabel: pageLabel(entry, titles),
            entryLabelEn: pageLabel(entry, titles, "en"),
            channel: channelLabel(channel),
            channelEn: channelLabel(channel, "en"),
            referrer: r.h && !isSelfHost(r.h) ? canonicalHost(r.h) : null,
            pages: n(r.pv),
            durationSec: Math.max(n(r.secs), Math.min(span, 4 * 3600)),
            device: deviceLabel(device),
            deviceEn: deviceLabel(device, "en"),
            browser: r.browser || "Other",
            os: r.os || "Other",
            location: placeLabel(r.city, r.country),
            locationEn: placeLabel(r.city, r.country, "en"),
            converted: !!r.converted,
          };
        }),
        total,
        page,
        pageSize,
      };
    },
  }),

  articlePerformance: adminProcedure({
    input: rangeInput.optional().default({}),
    handler: async (input) => {
      const win = await resolveWindow(input?.days);
      // /blog/<slug>/ — the trailing segment is the article; the listing page
      // and the preview page are not articles.
      const rows = await dbq<{ slug: string; views: string; readers: string; avgsec: string | null; reads: string; finished: string }>(
        `SELECT slug,
                count(*) FILTER (WHERE type='pageview')                          AS views,
                count(DISTINCT visitor_id) FILTER (WHERE type='pageview')        AS readers,
                round(avg(least(duration, ${MAX_SECONDS}))
                        FILTER (WHERE type='leave' AND duration > 0))            AS avgsec,
                count(*) FILTER (WHERE type='leave' AND event_data ? 'scroll')   AS reads,
                count(*) FILTER (WHERE type='leave' AND event_data ? 'scroll'
                                   AND CASE WHEN (event_data->>'scroll') ~ '^[0-9]{1,3}$'
                                            THEN (event_data->>'scroll')::int ELSE 0 END >= 75) AS finished
           FROM (
             SELECT type, visitor_id, duration, event_data,
                    regexp_replace(${NORM_PATH}, '^/blog/([^/]+)/$', '\\1') AS slug
               FROM events
              WHERE ts >= $1 AND ts <= $2
                AND type IN ('pageview','leave')
                AND ${NORM_PATH} ~ '^/blog/[^/]+/$'
                AND ${NORM_PATH} <> '/blog/p/'
           ) x
          GROUP BY slug
         HAVING count(*) FILTER (WHERE type='pageview') > 0
          ORDER BY 2 DESC
          LIMIT 50`,
        [win.from, win.to]
      );

      const titles = await titlesBySlug();
      return {
        items: rows.map((r) => {
          let slug = r.slug;
          try {
            slug = decodeURIComponent(r.slug);
          } catch {
            /* keep as stored */
          }
          const reads = n(r.reads);
          return {
            slug,
            title: titles.get(slug) ?? slug,
            views: n(r.views),
            readers: n(r.readers),
            avgSeconds: n(r.avgsec),
            // Share of finished reads (scrolled to 75%+), 0..1; null until a
            // reading-time ping has arrived for this article.
            readThrough: reads > 0 ? n(r.finished) / reads : null,
          };
        }),
      };
    },
  }),

};
