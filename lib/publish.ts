import fs from "fs";
import path from "path";
import { dbq, tx } from "./db";
import { contentSnapshot } from "./rpc/routers/pageContent";
import { PAGES } from "./pageRegistry";
import {
  type Post,
  type Shell,
  renderPostPage,
  renderBlogIndex,
  renderSitemap,
  renderRss,
  ROBOTS,
} from "./siteGen";
import { commitTree, listDir, readRepoFile, type TreeEntry } from "./github";
import { esc } from "./siteGen";
import { recordError } from "./errorLog";
import { scheduleSearchPing } from "./searchPing";
import { tr } from "./i18nServer";
import { promoteScheduled } from "./rpc/routers/articles";

/* Publishing.

   The public site is static HTML on GitHub Pages, so "publish" means: take
   what is in the database and write it into docs/, in one commit.

   Three kinds of change travel differently, on purpose:

   - Articles become real, crawlable pages, generated here.
   - SEO metadata is rewritten INTO the static <head>, because a title a crawler
     never executes JavaScript to see is not a title.
   - Body copy edited in "الصفحات" ships as docs/site-content.json and is applied
     by site-content.js on load. The built-in wording stays in the HTML, so the
     page is complete before that file is fetched — and complete if it never is. */

export type PublishResult = {
  commit: string | null;
  articles: number;
  overrides: number;
  files: { path: string; bytes: number; deleted: boolean }[];
  /** Things the operator should know before or after pressing publish. */
  warnings: string[];
  /** The article pages the site serves after this publish. */
  slugs: string[];
  /** Slugs still living as Markdown that the database has never seen. While
   *  this is non-empty a publish would produce a half-migrated site, so the
   *  run is refused rather than half-done. */
  unimported: string[];
};

const SEO_COLS = `"pageKey","metaTitleAr","metaDescriptionAr","ogImage","noIndex"`;

type SeoRow = {
  pageKey: string;
  metaTitleAr: string | null;
  metaDescriptionAr: string | null;
  ogImage: string | null;
  noIndex: boolean;
};

/** Reuse the built site's own stylesheet + font-variable classes, so generated
 *  pages are visually identical to the hand-built ones. */
async function readShell(): Promise<Shell> {
  const html = (await readRepoFile("docs/index.html")) || localDocs("index.html") || "";
  // every /_next stylesheet the snapshot links, in document order
  const cssHrefs = [
    ...html.matchAll(/<link rel="stylesheet" href="(\/_next\/static\/css\/[^"]+\.css)"/g),
  ].map((m) => m[1]);
  return {
    cssHrefs: cssHrefs.length ? cssHrefs : ["/_next/static/css/ae743f717ea69337.css"],
    htmlClass: html.match(/<html[^>]*class="([^"]*)"/)?.[1] || "",
  };
}

function localDocs(rel: string): string | null {
  try {
    return fs.readFileSync(path.join(process.cwd(), "docs", rel), "utf8");
  } catch {
    return null;
  }
}

/* node-postgres hands back TIMESTAMPTZ as a Date, not a string. Assuming a
   string here is the kind of thing that typechecks and then throws
   ".slice is not a function" the first time anyone presses publish. */
function isoDay(value: Date | string | null): string {
  if (!value) return "";
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? "" : d.toISOString().slice(0, 10);
}

async function publishedArticles(): Promise<Post[]> {
  const rows = await dbq<{
    slug: string;
    titleAr: string;
    titleEn: string | null;
    excerptAr: string | null;
    bodyAr: string;
    coverImage: string | null;
    tags: string[] | null;
    publishedAt: Date | string | null;
    contentUpdatedAt: Date | string | null;
  }>(
    `SELECT slug, "titleAr", "titleEn", "excerptAr", "bodyAr", "coverImage", tags, "publishedAt",
            "contentUpdatedAt"
       FROM articles
      WHERE status = 'published' AND "publishedAt" IS NOT NULL AND "publishedAt" <= now()
      ORDER BY "publishedAt" DESC`
  );
  return rows.map((r) => ({
    slug: r.slug,
    title: r.titleAr,
    date: isoDay(r.publishedAt),
    // Only a change to the words counts, and only one made after it went out.
    updated: r.contentUpdatedAt && isoDay(r.contentUpdatedAt) > isoDay(r.publishedAt) ? isoDay(r.contentUpdatedAt) : undefined,
    lang: "ar" as const,
    excerpt: r.excerptAr || "",
    tags: Array.isArray(r.tags) ? r.tags : [],
    cover: r.coverImage || undefined,
    body: r.bodyAr || "",
    status: "published",
  }));
}

/* ------------------------------------------------- SEO rewriting, in place */

/* The replacement is passed as a FUNCTION, not a string. As a string, `$&`,
   `$\'` and `` $` `` in the operator's own wording are replacement patterns and
   expand into the surrounding document — a meta title containing an apostrophe
   preceded by a dollar sign rewrites itself into garbage. */
function replaceTag(html: string, pattern: RegExp, replacement: string): string {
  return pattern.test(html) ? html.replace(pattern, () => replacement) : html;
}

/** Rewrites <title>, the description, and the OG/Twitter mirrors of both, plus
 *  the robots directive. Everything else in the document is left alone. */
export function applySeoToHtml(html: string, seo: SeoRow): string {
  let out = html;
  if (seo.metaTitleAr) {
    const t = esc(seo.metaTitleAr);
    out = replaceTag(out, /<title>[\s\S]*?<\/title>/, `<title>${t}</title>`);
    out = replaceTag(
      out,
      /<meta property="og:title" content="[^"]*"\s*\/?>/,
      `<meta property="og:title" content="${t}"/>`
    );
    out = replaceTag(
      out,
      /<meta name="twitter:title" content="[^"]*"\s*\/?>/,
      `<meta name="twitter:title" content="${t}"/>`
    );
  }
  if (seo.metaDescriptionAr) {
    const d = esc(seo.metaDescriptionAr);
    out = replaceTag(
      out,
      /<meta name="description" content="[^"]*"\s*\/?>/,
      `<meta name="description" content="${d}"/>`
    );
    out = replaceTag(
      out,
      /<meta property="og:description" content="[^"]*"\s*\/?>/,
      `<meta property="og:description" content="${d}"/>`
    );
    out = replaceTag(
      out,
      /<meta name="twitter:description" content="[^"]*"\s*\/?>/,
      `<meta name="twitter:description" content="${d}"/>`
    );
  }
  if (seo.ogImage) {
    const i = esc(seo.ogImage);
    out = replaceTag(
      out,
      /<meta property="og:image" content="[^"]*"\s*\/?>/,
      `<meta property="og:image" content="${i}"/>`
    );
    out = replaceTag(
      out,
      /<meta name="twitter:image" content="[^"]*"\s*\/?>/,
      `<meta name="twitter:image" content="${i}"/>`
    );
  }
  const robots = seo.noIndex ? "noindex, nofollow" : "index, follow";
  if (/<meta name="robots" content="[^"]*"\s*\/?>/.test(out)) {
    out = out.replace(
      /<meta name="robots" content="[^"]*"\s*\/?>/,
      `<meta name="robots" content="${robots}"/>`
    );
  } else if (seo.noIndex) {
    out = out.replace(/<\/head>/, `<meta name="robots" content="${robots}"/></head>`);
  }
  return out;
}

/* --------------------------------------------------------------- the build */

export async function buildPublishTree(): Promise<{
  entries: TreeEntry[];
  articles: number;
  overrides: number;
  warnings: string[];
  unimported: string[];
  slugs: string[];
}> {
  const token = process.env.GITHUB_TOKEN;
  // A scheduled article that is due must go out with this run. Promotion
  // backdates publishedAt to the scheduled time, so one promoted only after
  // this run would look older than it and the scheduler would never pick it up.
  await promoteScheduled();
  const [posts, shell, snapshot, seoRows] = await Promise.all([
    publishedArticles(),
    readShell(),
    contentSnapshot(),
    dbq<SeoRow>(`SELECT ${SEO_COLS} FROM seo_settings`),
  ]);

  const entries: TreeEntry[] = [];

  // 1. article pages, each with links to up to three of the others
  for (const p of posts) {
    entries.push({
      path: `docs/blog/${p.slug}/index.html`,
      mode: "100644",
      type: "blob",
      content: renderPostPage(p, shell, posts),
    });
  }

  // 2. pages whose article was deleted or unpublished must stop being served —
  //    but a page whose Markdown source is still sitting in content/blog/ has
  //    simply not been imported into the database yet. Deleting those would
  //    take live articles off the website on the operator's first publish,
  //    which is not a thing a publish button should be able to do.
  const warnings: string[] = [];
  const unimported: string[] = [];
  if (token) {
    const existing = (await listDir(token, "docs/blog"))
      .filter((i) => i.type === "dir" && i.name !== "p")
      .map((i) => i.name);
    const legacy = new Set(
      (await listDir(token, "content/blog"))
        .filter((i) => i.name.endsWith(".md") && i.name.toLowerCase() !== "readme.md")
        .map((i) => i.name.replace(/\.md$/, ""))
    );
    const live = new Set(posts.map((p) => p.slug));
    // "Known" is every slug the database holds in ANY state. Comparing against
    // the PUBLISHED set instead would mark an imported-then-unpublished article
    // as un-imported, and since importLegacy skips slugs that already exist,
    // publishing would be blocked permanently with no way out.
    const known = new Set(
      (await dbq<{ slug: string }>(`SELECT slug FROM articles`)).map((r) => r.slug)
    );

    for (const slug of existing) {
      if (live.has(slug)) continue;
      if (legacy.has(slug) && !known.has(slug)) {
        unimported.push(slug);
        // leave the page exactly as it is
        continue;
      }
      entries.push({
        path: `docs/blog/${slug}/index.html`,
        mode: "100644",
        type: "blob",
        sha: null,
      });
    }

    for (const slug of legacy) {
      if (!known.has(slug) && !existing.includes(slug)) unimported.push(slug);
    }
  } else {
    warnings.push(
      tr(
        "GITHUB_TOKEN غير مضبوط، فلا يمكن معرفة ما هو منشور حاليًا.",
        "GITHUB_TOKEN is not set, so there is no way to tell what is on the site now."
      )
    );
  }

  // The page-wide fallback share image, needed by the blog index below and by
  // every other page's SEO in step 6.
  const bySeoKey = new Map(seoRows.map((r) => [r.pageKey, r]));
  const defaultOgImage =
    (
      await dbq<{ settingValue: string | null }>(
        `SELECT "settingValue" FROM site_settings WHERE "settingKey" = 'ogImage'`
      )
    )[0]?.settingValue || null;

  // 3. the blog index, feeds, robots. The index is generated rather than read
  //    from the repository, so its SEO row is applied to the generated page —
  //    otherwise an edit to «المدونة» in the SEO screen saves and goes nowhere.
  const blogSeo = bySeoKey.get("blog");
  const blogIndex = renderBlogIndex(posts, shell);
  entries.push({
    path: "docs/blog/index.html",
    mode: "100644",
    type: "blob",
    content: blogSeo
      ? applySeoToHtml(blogIndex, { ...blogSeo, ogImage: blogSeo.ogImage || defaultOgImage })
      : blogIndex,
  });
  entries.push({
    path: "docs/sitemap.xml",
    mode: "100644",
    type: "blob",
    content: renderSitemap(posts),
  });
  entries.push({ path: "docs/rss.xml", mode: "100644", type: "blob", content: renderRss(posts) });
  entries.push({ path: "docs/robots.txt", mode: "100644", type: "blob", content: ROBOTS });

  // 4. the manifest the client-side blog list still reads
  entries.push({
    path: "content/blog/index.json",
    mode: "100644",
    type: "blob",
    content: JSON.stringify(
      posts.map((p) => ({
        slug: p.slug,
        title: p.title,
        date: p.date,
        lang: p.lang,
        excerpt: p.excerpt,
        tags: p.tags,
        ...(p.cover ? { cover: p.cover } : {}),
      })),
      null,
      2
    ),
  });

  // 5. the content overlay + the script that applies it
  entries.push({
    path: "docs/site-content.json",
    mode: "100644",
    type: "blob",
    content: JSON.stringify(snapshot, null, 2),
  });
  const overlay = localDocs("site-content.js");
  if (overlay) {
    entries.push({
      path: "docs/site-content.js",
      mode: "100644",
      type: "blob",
      content: overlay,
    });
  }

  // 6. SEO, rewritten into each static page's <head>
  for (const page of PAGES) {
    const seo = bySeoKey.get(page.key);
    // Any row at all is enough. Skipping when every field is empty would mean
    // un-ticking "hide from search engines" never rewrites the page, leaving
    // the noindex tag on it for good.
    if (!seo) continue;
    if (page.key === "blog") continue; // regenerated above from renderBlogIndex

    // Read the page as it stands IN THE REPOSITORY. The copy in this container
    // is whatever was baked at build time; committing that over the live page
    // would silently roll back anything published since.
    const current = await readRepoFile(page.file);
    if (current === null) {
      warnings.push(
        tr(
          `تعذّرت قراءة ${page.file} من المستودع، فلم تُحدَّث بيانات SEO لصفحة «${page.label}».`,
          `Could not read ${page.file} from the repository, so the SEO data for the “${page.labelEn}” page was not updated.`
        )
      );
      continue;
    }
    const next = applySeoToHtml(current, {
      ...seo,
      ogImage: seo.ogImage || defaultOgImage,
    });
    if (next !== current) {
      entries.push({ path: page.file, mode: "100644", type: "blob", content: next });
    }
  }

  const overrides = Object.values(snapshot.pages).reduce((n, list) => n + list.length, 0);
  return {
    entries,
    articles: posts.length,
    overrides,
    warnings,
    unimported,
    slugs: posts.map((p) => p.slug),
  };
}

export async function publish(dryRun = false): Promise<PublishResult> {
  const { entries, articles, overrides, warnings, unimported, slugs } = await buildPublishTree();
  const files = entries.map((e) => ({
    path: e.path,
    bytes: e.content ? Buffer.byteLength(e.content) : 0,
    deleted: e.sha === null,
  }));
  if (dryRun) return { commit: null, articles, overrides, files, warnings, unimported, slugs };

  const token = process.env.GITHUB_TOKEN;
  if (!token) throw new Error(tr("GITHUB_TOKEN غير مضبوط على الخادم.", "GITHUB_TOKEN is not set on the server."));
  if (unimported.length) {
    throw new Error(
      tr(
        `لا يمكن النشر قبل استيراد المقالات القديمة: ${unimported
          .map((s2) => `«${s2}»`)
          .join("، ")}. النشر الآن سيحذفها من فهرس المدونة وخريطة الموقع.`,
        `Cannot publish before the older articles are imported: ${unimported
          .map((s2) => `“${s2}”`)
          .join(", ")}. Publishing now would remove them from the blog index and the sitemap.`
      )
    );
  }
  const commit = await commitTree(
    token,
    entries,
    `Publish: ${articles} article page(s), ${overrides} content override(s)`
  );
  return { commit, articles, overrides, files, warnings, unimported, slugs };
}

/* ------------------------------------------------------ recorded, one at a time */

export type PublishRun = {
  articles: number;
  overrides: number;
  commit: string | null;
  warnings: string[];
};

/* On globalThis, not in module scope: the instrumentation hook and the route
   handlers are separate bundles, so each would otherwise hold its own lock and
   the scheduler could commit while she presses the button. Two commits racing
   for the branch end with one of them refused by GitHub. */
declare global {
  // eslint-disable-next-line no-var
  var _rkPublishQueue: Promise<unknown> | undefined;
  // eslint-disable-next-line no-var
  var _rkPublishBusy: number | undefined;
}

function publishBusy(): boolean {
  return (globalThis._rkPublishBusy ?? 0) > 0;
}

function exclusive<T>(fn: () => Promise<T>): Promise<T> {
  globalThis._rkPublishBusy = (globalThis._rkPublishBusy ?? 0) + 1;
  const prev = globalThis._rkPublishQueue ?? Promise.resolve();
  const run = prev
    .catch(() => {})
    .then(fn)
    .finally(() => {
      globalThis._rkPublishBusy = Math.max(0, (globalThis._rkPublishBusy ?? 1) - 1);
    });
  globalThis._rkPublishQueue = run.catch(() => {});
  return run;
}

/** Publishes for real and records the run. Runs never overlap: a second call
 *  waits for the first to finish. */
export function runPublish(opts: { auto: boolean; byUser: number | null }): Promise<PublishRun> {
  return exclusive(async () => {
    // Promote first, so the promotion's own updatedAt falls before the stamp
    // and is not reported as an unpublished change afterwards.
    await promoteScheduled();
    // Stamped before the build reads the database, so an edit saved while
    // the commit is in flight is still counted as unpublished afterwards. The
    // database's clock, because "updatedAt" is compared against it.
    const startedAt = (await dbq<{ t: Date }>(`SELECT now() AS t`))[0].t;
    const r = await publish(false);
    // Bing and Google are told a few minutes later, once GitHub Pages serves it.
    scheduleSearchPing(r.commit);
    try {
      await tx(async (c) => {
        await c.query(
          `INSERT INTO publish_runs ("createdAt","commit",articles,overrides,"byUser",auto,scope)
           VALUES ($1,$2,$3,$4,$5,$6,'full')`,
          [startedAt, r.commit, r.articles, r.overrides, opts.byUser, opts.auto]
        );
        // The site now serves exactly these pages, and anything the scheduler
        // was waiting to put out went with this run.
        await c.query(`DELETE FROM site_articles`);
        await c.query(
          `INSERT INTO site_articles (slug, "liveAt")
           SELECT unnest($1::text[]), $2::timestamptz ON CONFLICT (slug) DO NOTHING`,
          [r.slugs, startedAt]
        );
        await c.query(`DELETE FROM autopublish_queue WHERE "queuedAt" <= $1`, [startedAt]);
      });
    } catch (e) {
      // The site is already published; failing the request now would make her
      // press the button again for nothing.
      await recordError(
        `publish_runs insert failed: ${e instanceof Error ? e.message : String(e)}`,
        e instanceof Error ? e.stack : undefined,
        "publish"
      );
    }
    return { articles: r.articles, overrides: r.overrides, commit: r.commit, warnings: r.warnings };
  });
}

/* ------------------------------------------------------------ the scheduler */

type ManifestEntry = {
  slug: string;
  title: string;
  date: string;
  lang?: "ar" | "en";
  excerpt?: string;
  tags?: string[];
  cover?: string;
};

function parseManifest(raw: string | null): Map<string, Post> {
  const out = new Map<string, Post>();
  if (!raw) return out;
  try {
    const list = JSON.parse(raw) as ManifestEntry[];
    if (!Array.isArray(list)) return out;
    for (const m of list) {
      if (!m || typeof m.slug !== "string") continue;
      out.set(m.slug, {
        slug: m.slug,
        title: String(m.title || m.slug),
        date: String(m.date || ""),
        lang: m.lang === "en" ? "en" : "ar",
        excerpt: String(m.excerpt || ""),
        tags: Array.isArray(m.tags) ? m.tags.map(String) : [],
        cover: m.cover || undefined,
        body: "",
        status: "published",
      });
    }
  } catch {
    /* an unreadable manifest falls back to the database rows below */
  }
  return out;
}

const unesc = (s: string) =>
  s
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");

/** The search-result wording a live page carries, read back from its HTML, so
 *  a regenerated page can keep it instead of taking unpublished SEO edits. */
function seoFromHtml(html: string, pageKey: string): SeoRow {
  const pick = (re: RegExp) => {
    const m = html.match(re);
    return m ? unesc(m[1]) : null;
  };
  return {
    pageKey,
    metaTitleAr: pick(/<title>([\s\S]*?)<\/title>/),
    metaDescriptionAr: pick(/<meta name="description" content="([^"]*)"/),
    ogImage: pick(/<meta property="og:image" content="([^"]*)"/),
    noIndex: /<meta name="robots" content="noindex/.test(html),
  };
}

/** The tree for a scheduled run: the due articles' pages, plus the blog index,
 *  sitemap, feed and manifest that list them. Nothing else. Every other saved
 *  edit (page text, services, SEO, settings, other articles) stays exactly as
 *  the site has it, because only her own «نشر على الموقع» puts those out. The
 *  other entries in the index come from the manifest the last publish wrote,
 *  so an unpublished title change elsewhere does not leak into the list. */
async function buildScheduledTree(
  token: string,
  slugs: string[]
): Promise<{ entries: TreeEntry[]; due: string[] }> {
  const want = new Set(slugs);
  const [all, shell, manifestRaw, currentIndex, dirs] = await Promise.all([
    publishedArticles(),
    readShell(),
    readRepoFile("content/blog/index.json"),
    readRepoFile("docs/blog/index.html"),
    listDir(token, "docs/blog"),
  ]);
  const due = all.filter((p) => want.has(p.slug));
  if (!due.length) return { entries: [], due: [] };

  const manifest = parseManifest(manifestRaw);
  const fromDb = new Map(all.map((p) => [p.slug, p]));
  const listed: Post[] = [];
  const unknown: string[] = [];
  for (const d of dirs) {
    if (d.type !== "dir" || d.name === "p" || want.has(d.name)) continue;
    const p = manifest.get(d.name) ?? fromDb.get(d.name);
    if (p) listed.push(p);
    else unknown.push(d.name);
  }
  // Rewriting the index without a page the site serves would drop it from
  // the blog; that is a decision for a full publish, not the scheduler.
  if (unknown.length) {
    throw new Error(
      `تعذّر النشر التلقائي: صفحات في المدونة لا يعرفها النظام (${unknown.join("، ")}). اضغطي «نشر على الموقع».`
    );
  }

  const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  const posts = [...due, ...listed].sort((a, b) => cmp(b.date, a.date) || cmp(a.slug, b.slug));

  const entries: TreeEntry[] = due.map((p) => ({
    path: `docs/blog/${p.slug}/index.html`,
    mode: "100644" as const,
    type: "blob" as const,
    content: renderPostPage(p, shell, posts),
  }));
  const blogIndex = renderBlogIndex(posts, shell);
  entries.push({
    path: "docs/blog/index.html",
    mode: "100644",
    type: "blob",
    content: currentIndex ? applySeoToHtml(blogIndex, seoFromHtml(currentIndex, "blog")) : blogIndex,
  });
  entries.push({ path: "docs/sitemap.xml", mode: "100644", type: "blob", content: renderSitemap(posts) });
  entries.push({ path: "docs/rss.xml", mode: "100644", type: "blob", content: renderRss(posts) });
  entries.push({
    path: "content/blog/index.json",
    mode: "100644",
    type: "blob",
    content: JSON.stringify(
      posts.map((p) => ({
        slug: p.slug,
        title: p.title,
        date: p.date,
        lang: p.lang,
        excerpt: p.excerpt,
        tags: p.tags,
        ...(p.cover ? { cover: p.cover } : {}),
      })),
      null,
      2
    ),
  });
  return { entries, due: due.map((p) => p.slug) };
}

/** One scheduler tick: promote articles whose scheduled time has come, then
 *  put exactly those on the site.
 *
 *  It goes by the queue promoteScheduled fills, not by dates: an article she
 *  switched to «منشور» herself waits for her publish, as the editor tells her,
 *  and one that was published once, taken down and scheduled again still goes
 *  out on its new date although it keeps its first publishedAt. Opening the
 *  dashboard promotes too, so the queue (not this tick's promotion) is what
 *  counts, and a failed run is simply retried on a later tick.
 *
 *  Returns the run, or null when there was nothing to do or a publish was
 *  already under way. */
export async function autoPublishDue(): Promise<PublishRun | null> {
  const token = process.env.GITHUB_TOKEN;
  if (!token || publishBusy()) return null;

  await promoteScheduled();
  // Set back to draft before the tick came round: nothing to put out.
  await dbq(
    `DELETE FROM autopublish_queue q USING articles a
      WHERE a.id = q."articleId" AND a.status <> 'published'`
  );
  const queued = await dbq<{ slug: string }>(
    `SELECT a.slug FROM autopublish_queue q JOIN articles a ON a.id = q."articleId"
      WHERE a.status = 'published' AND a."publishedAt" IS NOT NULL AND a."publishedAt" <= now()
      ORDER BY a.slug`
  );
  if (!queued.length) return null;
  // She may have pressed the button meanwhile; her publish carries these.
  if (publishBusy()) return null;

  return exclusive(async () => {
    const startedAt = (await dbq<{ t: Date }>(`SELECT now() AS t`))[0].t;
    const { entries, due } = await buildScheduledTree(
      token,
      queued.map((q) => q.slug)
    );
    if (!due.length) return null;
    const commit = await commitTree(
      token,
      entries,
      `Publish scheduled article(s): ${due.join(", ")}`
    );
    scheduleSearchPing(commit);
    try {
      await tx(async (c) => {
        await c.query(
          `INSERT INTO publish_runs ("createdAt","commit",articles,overrides,"byUser",auto,scope)
           VALUES ($1,$2,$3,0,NULL,true,'scheduled')`,
          [startedAt, commit, due.length]
        );
        await c.query(
          `INSERT INTO site_articles (slug, "liveAt")
           SELECT unnest($1::text[]), $2::timestamptz
           ON CONFLICT (slug) DO UPDATE SET "liveAt" = EXCLUDED."liveAt"`,
          [due, startedAt]
        );
        await c.query(
          `DELETE FROM autopublish_queue q USING articles a
            WHERE a.id = q."articleId" AND a.slug = ANY($1::text[]) AND q."queuedAt" <= $2`,
          [due, startedAt]
        );
      });
    } catch (e) {
      // The pages are out. Left in the queue they would be committed again on
      // the next tick, which is harmless; failing here would hide the error.
      await recordError(
        `scheduled publish bookkeeping failed: ${e instanceof Error ? e.message : String(e)}`,
        e instanceof Error ? e.stack : undefined,
        "publish"
      );
    }
    return { articles: due.length, overrides: 0, commit, warnings: [] };
  });
}
