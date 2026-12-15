import { dbq } from "./db";
import { SITE_SETTING_KEYS } from "./rpc/routers/settings";

/* Is what she sees in the dashboard what visitors see on the site?

   "Saved" and "live" are different things here: the public site is static
   files that change only when a publish commits them. This counts the edits
   made since the last publish, per kind, so the dashboard can say so.

   Testimonials are left out on purpose. The home page reads them live from
   /api/testimonials, so a saved recommendation is already on the site and
   counting it would ask her to publish something that needs no publishing.

   Deletions are counted from publish_deletions, which a trigger fills (a
   deleted row leaves no "updatedAt" behind). Without them, deleting a live
   article or resetting a page's text left the header saying «الموقع محدَّث». */

export type PublishState = {
  lastPublishedAt: string | null;
  pendingChanges: number;
  breakdown: {
    articles: number;
    pageText: number;
    services: number;
    testimonials: number;
    steps: number;
    seo: number;
    settings: number;
  };
};

/** When the whole site was last written by a publish, or null when none has
 *  been recorded (or the publish_runs table is not there yet). A scheduled
 *  run carries only its own articles, so it does not move this mark. */
export async function lastPublishedAt(): Promise<Date | null> {
  try {
    const rows = await dbq<{ at: Date | string | null }>(
      `SELECT max("createdAt") AS at FROM publish_runs
        WHERE "commit" IS NOT NULL AND scope = 'full'`
    );
    const at = rows[0]?.at;
    if (!at) return null;
    const d = at instanceof Date ? at : new Date(at);
    return Number.isNaN(d.getTime()) ? null : d;
  } catch {
    return null;
  }
}

export async function getPublishState(): Promise<PublishState> {
  const last = await lastPublishedAt();
  // With no recorded publish every row counts. Reporting zero instead would
  // tell her the site is up to date when nothing says it is.
  const since = last ? last.toISOString() : null;
  const settingKeys = SITE_SETTING_KEYS.map((s) => s.key);

  const rows = await dbq<{
    articles: number;
    pageText: number;
    services: number;
    steps: number;
    seo: number;
    settings: number;
  }>(
    `WITH del AS (
       SELECT kind, count(*)::int AS n FROM publish_deletions
        WHERE ($1::timestamptz IS NULL OR "deletedAt" > $1::timestamptz)
        GROUP BY kind
     )
     SELECT
       /* Only articles the site shows, or that it should show now. A draft
          that is not on the site changes nothing there however often it is
          saved; one taken down since the last publish is still on the site,
          so it counts until a publish removes it. An article the scheduler
          put out on its own counts only for edits made after that. */
       (SELECT count(*) FROM articles a
          LEFT JOIN site_articles s ON s.slug = a.slug
         WHERE (s.slug IS NOT NULL
                OR (a.status = 'published' AND a."publishedAt" IS NOT NULL AND a."publishedAt" <= now()))
           AND ($1::timestamptz IS NULL
                OR a."updatedAt" > GREATEST($1::timestamptz, s."liveAt")))::int
         + COALESCE((SELECT n FROM del WHERE kind = 'articles'), 0) AS articles,
       (SELECT count(*) FROM page_content
         WHERE ($1::timestamptz IS NULL OR "updatedAt" > $1::timestamptz))::int
         + COALESCE((SELECT n FROM del WHERE kind = 'pageText'), 0) AS "pageText",
       (SELECT count(*) FROM services
         WHERE ($1::timestamptz IS NULL OR "updatedAt" > $1::timestamptz))::int
         + COALESCE((SELECT n FROM del WHERE kind = 'services'), 0) AS services,
       (SELECT count(*) FROM process_steps
         WHERE ($1::timestamptz IS NULL OR "updatedAt" > $1::timestamptz))::int
         + COALESCE((SELECT n FROM del WHERE kind = 'steps'), 0) AS steps,
       (SELECT count(*) FROM seo_settings
         WHERE ($1::timestamptz IS NULL OR "updatedAt" > $1::timestamptz))::int
         + COALESCE((SELECT n FROM del WHERE kind = 'seo'), 0) AS seo,
       (SELECT count(*) FROM site_settings
         WHERE ($1::timestamptz IS NULL OR "updatedAt" > $1::timestamptz)
           AND "settingKey" = ANY($2::text[]))::int AS settings`,
    [since, settingKeys]
  );
  const r = rows[0];
  const breakdown = {
    articles: Number(r?.articles || 0),
    pageText: Number(r?.pageText || 0),
    services: Number(r?.services || 0),
    testimonials: 0,
    steps: Number(r?.steps || 0),
    seo: Number(r?.seo || 0),
    settings: Number(r?.settings || 0),
  };
  return {
    lastPublishedAt: last ? last.toISOString() : null,
    pendingChanges: Object.values(breakdown).reduce((n, v) => n + v, 0),
    breakdown,
  };
}
