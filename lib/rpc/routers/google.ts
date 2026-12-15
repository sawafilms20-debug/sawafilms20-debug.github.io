import { z } from "zod";
import { adminProcedure, errors, ownerProcedure, type Router } from "../core";
import { dbq } from "@/lib/db";
import { rateLimit } from "@/lib/rateLimit";
import { tr } from "@/lib/i18nServer";
import { PAGES } from "@/lib/pageRegistry";
import {
  accessToken,
  accountOf,
  apiPageUrl,
  cacheGet,
  cachePut,
  canSubmit,
  checkLink,
  fetchReport,
  fetchSitemaps,
  getLink,
  GoogleError,
  inspectAll,
  liveSitemapUrls,
  noteProblem,
  parseServiceAccount,
  problemMessage,
  removeLink,
  saveLink,
  SITE,
  usersPageUrl,
  type LinkRow,
  type PageIndex,
  type SearchReport,
  type SitemapInfo,
} from "@/lib/google";
import { indexNowReady, pingDueAt, pingGoogle } from "@/lib/searchPing";

/* Google Search Console in the dashboard: connecting it, and what it says.

   Reading is open to every dashboard user; connecting, replacing and removing
   the key is the owner's. Answers are kept (lib/google cache) because Google
   rations the calls: six hours for the search numbers, a day for the page
   checks, unless someone presses refresh. */

const REPORT_TTL_MS = 6 * 3600_000;
const INDEX_TTL_MS = 24 * 3600_000;

/* Two limits per screen. The procedure's own limit counts every call, and the
   screen asks on every visit, which the cache answers without Google: it is
   set loose, against a runaway loop. The strict one counts only the calls
   that go on to Google, and when it is spent the last answer is shown. */
const LIVE_WINDOW_MS = 10 * 60_000;
const goesToGoogle = (scope: string, adminId: number, max: number) =>
  rateLimit(`${scope}:u${adminId}`, max, LIVE_WINDOW_MS).ok;

/* ----------------------------------------------------------------- status */

type Ping = { createdAt: string; engine: "google" | "indexnow"; ok: boolean; urls: number; detail: string | null };

async function statusOf(row: LinkRow | null) {
  const pings = await dbq<Ping>(
    `SELECT "createdAt", engine, ok, urls, detail FROM search_pings ORDER BY "createdAt" DESC LIMIT 8`
  );
  const base = {
    pings,
    pingDueAt: await pingDueAt(),
    indexNow: indexNowReady(),
    usersUrl: usersPageUrl(row?.siteUrl ?? null),
  };
  if (!row) {
    return {
      ...base,
      linked: false as const,
      connected: false,
      clientEmail: null,
      projectId: null,
      siteUrl: null,
      permission: null,
      canSubmit: false,
      problem: null,
      problemMessage: null,
      apiUrl: apiPageUrl(null),
      connectedAt: null,
      checkedAt: null,
    };
  }
  return {
    ...base,
    linked: true as const,
    connected: !!row.siteUrl,
    clientEmail: row.clientEmail,
    projectId: row.projectId,
    siteUrl: row.siteUrl,
    permission: row.permission,
    canSubmit: canSubmit(row.permission),
    problem: row.problem,
    problemMessage: row.problem
      ? problemMessage(row.problem, { email: row.clientEmail, projectId: row.projectId, detail: row.problemDetail })
      : null,
    apiUrl: apiPageUrl(row.projectId),
    connectedAt: row.connectedAt,
    checkedAt: row.checkedAt,
  };
}

/** A GoogleError as the error the dashboard shows, after noting it on the
 *  connection so the status card tells the same story. */
async function failWith(e: unknown, row: LinkRow): Promise<never> {
  if (e instanceof GoogleError) {
    await noteProblem(e);
    throw errors.badRequest(
      problemMessage(e.kind, { email: row.clientEmail, projectId: row.projectId, detail: e.detail })
    );
  }
  throw e;
}

async function connectedRow(): Promise<LinkRow & { siteUrl: string }> {
  const row = await getLink();
  if (!row) {
    throw errors.badRequest(
      tr("لوحة التحكم غير مربوطة بـ Search Console بعد.", "The dashboard is not connected to Search Console yet.")
    );
  }
  if (!row.siteUrl) {
    throw errors.badRequest(
      row.problem
        ? problemMessage(row.problem, { email: row.clientEmail, projectId: row.projectId, detail: row.problemDetail })
        : tr("الربط لم يكتمل بعد.", "The connection is not finished yet.")
    );
  }
  return row as LinkRow & { siteUrl: string };
}

/* ------------------------------------------------------------ page names */

/** Names the site's own URLs the way the dashboard does: the page's name for
 *  the main pages, the article's title for a post. */
async function pageNamer(): Promise<(url: string) => { ar: string; en: string } | null> {
  const fixed = new Map(PAGES.map((p) => [`${SITE}${p.route}`, { ar: p.label, en: p.labelEn }]));
  const posts = await dbq<{ slug: string; titleAr: string }>(`SELECT slug, "titleAr" FROM articles`).catch(
    () => [] as { slug: string; titleAr: string }[]
  );
  const titles = new Map(posts.map((p) => [`${SITE}/blog/${p.slug}/`, p.titleAr]));
  return (url: string) => {
    let u = url;
    try {
      const parsed = new URL(url);
      u = `${SITE}${parsed.pathname.endsWith("/") ? parsed.pathname : `${parsed.pathname}/`}`;
    } catch {
      /* not a URL: no name */
    }
    const hit = fixed.get(u);
    if (hit) return hit;
    const title = titles.get(u);
    return title ? { ar: title, en: title } : null;
  };
}

/* ----------------------------------------------------------------- router */

type ReportPayload = SearchReport & {
  sitemaps: SitemapInfo[];
  pageNames: Record<string, { ar: string; en: string }>;
};
type PagesPayload = { pages: PageIndex[]; pageNames: Record<string, { ar: string; en: string }> };

export const googleRouter: Router = {
  status: adminProcedure({
    input: z.object({}).optional(),
    handler: async () => statusOf(await getLink()),
  }),

  /** Takes the key file's text, checks Google accepts it, stores it, and asks
   *  what it can see. A key Google refuses is not stored. */
  connect: ownerProcedure({
    input: z.object({ key: z.string().min(2).max(20_000) }),
    rateLimit: { max: 10, windowMs: 10 * 60_000, scope: "google-connect" },
    handler: async ({ key }, ctx) => {
      let sa;
      try {
        sa = parseServiceAccount(key);
        await accessToken(sa);
      } catch (e) {
        if (e instanceof GoogleError) throw errors.badRequest(e.message);
        throw e;
      }
      await saveLink(sa, ctx.admin.id);
      return statusOf(await checkLink());
    },
  }),

  /** Asks Google again what the stored key can see: after the owner adds the
   *  account in Search Console, or turns the API on. */
  recheck: ownerProcedure({
    input: z.object({}).optional(),
    rateLimit: { max: 20, windowMs: 10 * 60_000, scope: "google-recheck" },
    handler: async () => {
      if (!(await getLink())) throw errors.notFound(tr("لا يوجد مفتاح محفوظ.", "No key is saved."));
      return statusOf(await checkLink());
    },
  }),

  disconnect: ownerProcedure({
    input: z.object({}).optional(),
    handler: async () => {
      await removeLink();
      return statusOf(null);
    },
  }),

  /** Clicks, impressions, searches and pages for the last 28 days. */
  report: adminProcedure({
    input: z.object({ refresh: z.boolean().optional() }).optional(),
    rateLimit: { max: 120, windowMs: 10 * 60_000, scope: "google-report" },
    handler: async (input, ctx) => {
      const row = await connectedRow();
      const key = `report:${row.siteUrl}`;
      const cached = await cacheGet<ReportPayload>(key);
      const fresh = !!cached && Date.now() - new Date(cached.fetchedAt).getTime() < REPORT_TTL_MS;
      if (cached && fresh && !input?.refresh) return { ...cached.payload, fetchedAt: cached.fetchedAt, stale: false };
      if (!goesToGoogle("google-report-live", ctx.admin.id, 30)) {
        if (cached) return { ...cached.payload, fetchedAt: cached.fetchedAt, stale: !fresh };
        throw errors.tooMany(
          tr("طُلبت أرقام جوجل مرات كثيرة خلال دقائق. حاولي بعد قليل.", "Google's numbers were asked for many times in a few minutes. Try again shortly.")
        );
      }
      try {
        const sa = accountOf(row);
        const [report, sitemaps] = await Promise.all([fetchReport(sa, row.siteUrl), fetchSitemaps(sa, row.siteUrl)]);
        const name = await pageNamer();
        const pageNames: ReportPayload["pageNames"] = {};
        for (const p of report.pages) {
          const n = name(p.url);
          if (n) pageNames[p.url] = n;
        }
        const payload: ReportPayload = { ...report, sitemaps, pageNames };
        const fetchedAt = await cachePut(key, payload);
        return { ...payload, fetchedAt, stale: false };
      } catch (e) {
        // A bad moment at Google: the last answer is better than none.
        if (cached && e instanceof GoogleError && (e.kind === "network" || e.kind === "quota")) {
          return { ...cached.payload, fetchedAt: cached.fetchedAt, stale: true };
        }
        return failWith(e, row);
      }
    },
  }),

  /** Whether Google has each page of the sitemap in its index, and why not. */
  pages: adminProcedure({
    input: z.object({ refresh: z.boolean().optional() }).optional(),
    rateLimit: { max: 60, windowMs: 10 * 60_000, scope: "google-pages" },
    handler: async (input, ctx) => {
      const row = await connectedRow();
      const key = `pages:${row.siteUrl}`;
      const cached = await cacheGet<PagesPayload>(key);
      const fresh = !!cached && Date.now() - new Date(cached.fetchedAt).getTime() < INDEX_TTL_MS;
      if (cached && fresh && !input?.refresh) return { ...cached.payload, fetchedAt: cached.fetchedAt, stale: false };
      // Each check asks Google once per page of the sitemap.
      if (!goesToGoogle("google-pages-live", ctx.admin.id, 6)) {
        if (cached) return { ...cached.payload, fetchedAt: cached.fetchedAt, stale: !fresh };
        throw errors.tooMany(
          tr("فُحصت الصفحات مرات كثيرة خلال دقائق. حاولي بعد قليل.", "The pages were checked many times in a few minutes. Try again shortly.")
        );
      }
      let urls: string[];
      try {
        urls = await liveSitemapUrls();
      } catch {
        throw errors.server(
          tr("تعذّرت قراءة خريطة الموقع المنشورة. حاولي بعد قليل.", "Could not read the published sitemap. Try again in a moment.")
        );
      }
      try {
        const pages = await inspectAll(accountOf(row), row.siteUrl, urls);
        const lasting = pages.find((p) => p.error && p.error !== "network" && p.error !== "quota" && p.error !== "google");
        if (lasting?.error) throw new GoogleError(lasting.error);
        const name = await pageNamer();
        const pageNames: PagesPayload["pageNames"] = {};
        for (const p of pages) {
          const n = name(p.url);
          if (n) pageNames[p.url] = n;
        }
        const payload: PagesPayload = { pages, pageNames };
        // A list cut short by the quota is shown, not kept: tomorrow's check
        // should not have to wait a day behind it.
        const complete = pages.every((p) => !p.error);
        const fetchedAt = complete ? await cachePut(key, payload) : new Date().toISOString();
        return { ...payload, fetchedAt, stale: false };
      } catch (e) {
        if (cached && e instanceof GoogleError && (e.kind === "network" || e.kind === "quota")) {
          return { ...cached.payload, fetchedAt: cached.fetchedAt, stale: true };
        }
        return failWith(e, row);
      }
    },
  }),

  /** Asks Google to read the sitemap again, now. Publishing does this on its
   *  own a few minutes after each run. */
  submitSitemap: adminProcedure({
    input: z.object({}).optional(),
    rateLimit: { max: 5, windowMs: 10 * 60_000, scope: "google-sitemap" },
    handler: async () => {
      const row = await connectedRow();
      const r = await pingGoogle(null, 0);
      if (!r) throw errors.badRequest(tr("الربط لم يكتمل بعد.", "The connection is not finished yet."));
      if (!r.ok) {
        throw errors.badRequest(
          problemMessage(r.problem ?? "google", { email: row.clientEmail, projectId: row.projectId, detail: r.detail })
        );
      }
      await dbq(`DELETE FROM google_cache WHERE key LIKE 'report:%'`);
      return statusOf(await getLink());
    },
  }),
};
