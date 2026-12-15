import fs from "node:fs";
import path from "node:path";
import { dbq, hasDb, one } from "@/lib/db";
import { recordError } from "@/lib/errorLog";
import { commitFiles } from "@/lib/github";
import { accountOf, canSubmit, getLink, GoogleError, HOST, SITE, submitSitemap, type ProblemKind } from "@/lib/google";
import { PAGES } from "@/lib/pageRegistry";

/* After a publish, tell the search engines which pages changed, so a new
   article is read in hours instead of whenever the crawler next passes.

   - Bing, Yandex, Seznam, Naver and the other IndexNow engines get the exact
     changed URLs. That needs nothing from the owner: the key file is already
     on the site.
   - Google does not take IndexNow. It is asked to re-read the sitemap through
     Search Console, which needs the dashboard to be connected to it.

   It waits a few minutes first: the commit has to be built and served by
   GitHub Pages before an engine that comes straight away finds the new page.
   The wait is written to the database (search_ping_queue), not only kept in a
   timer: a publish commits to the branch this dashboard deploys from, so the
   server that published is usually replaced within those minutes. The next
   server's scheduler (lib/scheduler.ts) sends whatever is due.
   Only on the production server: a laptop running the dashboard must not
   announce pages to the world. */

const INDEXNOW = "https://api.indexnow.org/indexnow";
const DELAY_MS = 4 * 60 * 1000;

/* Pages that are on the site but kept out of search on purpose. */
const NOT_FOR_SEARCH = new Set(["404/", "admin/", "recommend/", "blog/p/"]);

/** The public URL a published file is served at, when it is a page a search
 *  engine should read. */
export function urlForDocsPath(file: string): string | null {
  if (!file.startsWith("docs/") || !file.endsWith("index.html")) return null;
  const rel = file.slice("docs/".length, -"index.html".length);
  if (rel !== "" && !rel.endsWith("/")) return null;
  if (NOT_FOR_SEARCH.has(rel)) return null;
  return `${SITE}/${rel}`;
}

/** The changed URLs of a commit. The text overrides (site-content.json)
 *  change what every main page says, so they count for all of them. */
export function urlsForFiles(files: { filename: string }[]): string[] {
  const urls = new Set<string>();
  for (const f of files) {
    const u = urlForDocsPath(f.filename);
    if (u) urls.add(u);
    if (f.filename === "docs/site-content.json") {
      for (const p of PAGES) urls.add(`${SITE}${p.route}`);
    }
  }
  return [...urls];
}

function indexNowKey(): string | null {
  try {
    const dir = path.join(process.cwd(), "public");
    const file = fs.readdirSync(dir).find((n) => /^[0-9a-f]{32}\.txt$/.test(n));
    if (!file) return null;
    const key = fs.readFileSync(path.join(dir, file), "utf8").trim();
    return `${key}.txt` === file ? key : null;
  } catch {
    return null;
  }
}

export const indexNowReady = () => indexNowKey() !== null;

async function recordPing(
  engine: "google" | "indexnow",
  ok: boolean,
  urls: number,
  detail: string | null,
  commit: string | null
) {
  if (!hasDb()) return;
  try {
    await dbq(
      `INSERT INTO search_pings (engine, ok, urls, detail, "commit") VALUES ($1, $2, $3, $4, $5)`,
      [engine, ok, urls, detail?.slice(0, 500) ?? null, commit]
    );
    await dbq(
      `DELETE FROM search_pings WHERE id NOT IN (SELECT id FROM search_pings ORDER BY "createdAt" DESC LIMIT 100)`
    );
  } catch {
    /* a lost history line must never fail the notice itself */
  }
}

export async function pingIndexNow(urls: string[], commit: string | null): Promise<boolean> {
  if (!urls.length) return true;
  const key = indexNowKey();
  if (!key) {
    await recordPing("indexnow", false, urls.length, "no key file in public/", commit);
    return false;
  }
  try {
    const res = await fetch(INDEXNOW, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({
        host: HOST,
        key,
        keyLocation: `${SITE}/${key}.txt`,
        urlList: urls.slice(0, 10_000),
      }),
      signal: AbortSignal.timeout(20_000),
    });
    // 200 accepted; 202 accepted while the key is still being checked.
    const ok = res.status === 200 || res.status === 202;
    const text = ok ? "" : await res.text().catch(() => "");
    await recordPing("indexnow", ok, urls.length, ok ? null : `HTTP ${res.status} ${text}`.trim(), commit);
    return ok;
  } catch (e) {
    await recordPing("indexnow", false, urls.length, e instanceof Error ? e.message : String(e), commit);
    return false;
  }
}

/** Asks Google to re-read the sitemap. Null when Search Console is not
 *  connected (nothing to do, nothing recorded); otherwise whether it worked,
 *  and the problem when it did not. */
export async function pingGoogle(
  commit: string | null,
  urls: number
): Promise<{ ok: boolean; problem: ProblemKind | null; detail: string | null } | null> {
  const row = await getLink();
  if (!row?.siteUrl) return null;
  if (!canSubmit(row.permission)) {
    await recordPing("google", false, urls, "restricted", commit);
    return { ok: false, problem: "restricted", detail: null };
  }
  try {
    await submitSitemap(accountOf(row), row.siteUrl);
    await recordPing("google", true, urls, null, commit);
    return { ok: true, problem: null, detail: null };
  } catch (e) {
    if (!(e instanceof GoogleError)) throw e;
    // The property is known, so "no permission" here means the level, not the access.
    const problem: ProblemKind = e.kind === "no_property" ? "restricted" : e.kind;
    await recordPing("google", false, urls, e.detail ? `${problem}: ${e.detail}` : problem, commit);
    return { ok: false, problem, detail: e.detail };
  }
}

export async function pingForCommit(commit: string): Promise<void> {
  let urls: string[] = [];
  try {
    const token = process.env.GITHUB_TOKEN;
    if (token) urls = urlsForFiles(await commitFiles(token, commit));
  } catch (e) {
    await recordError(
      `Search engine notice: could not list the files of ${commit.slice(0, 7)}: ${
        e instanceof Error ? e.message : String(e)
      }`,
      e instanceof Error ? e.stack : undefined,
      "search-ping"
    );
  }
  await pingIndexNow(urls, commit);
  try {
    await pingGoogle(commit, urls.length);
  } catch (e) {
    await recordError(
      `Search engine notice to Google failed: ${e instanceof Error ? e.message : String(e)}`,
      e instanceof Error ? e.stack : undefined,
      "search-ping"
    );
  }
}

const noticesOn = () =>
  process.env.NODE_ENV === "production" &&
  process.env.RK_SEARCH_PING !== "off" &&
  process.env.NEXT_PHASE !== "phase-production-build";

/** Writes the notice down, due in a few minutes. False when it could not be
 *  written: the timer then sends it itself, as long as this server lives. */
async function queueNotice(commit: string): Promise<boolean> {
  if (!hasDb()) return false;
  try {
    await dbq(
      `INSERT INTO search_ping_queue ("commit", "dueAt") VALUES ($1, now() + $2 * interval '1 millisecond')
       ON CONFLICT ("commit") DO NOTHING`,
      [commit, DELAY_MS]
    );
    return true;
  } catch (e) {
    await recordError(
      `Search engine notice: could not queue ${commit.slice(0, 7)}: ${e instanceof Error ? e.message : String(e)}`,
      e instanceof Error ? e.stack : undefined,
      "search-ping"
    );
    return false;
  }
}

/** Sends every notice whose time has come, and returns how many. Each one is
 *  claimed before it is sent, so two servers running side by side during a
 *  deploy never both send it; a claim older than a quarter of an hour belongs
 *  to a server that died mid-send, and is taken over. */
export async function sendDueNotices(send: (commit: string) => Promise<void> = pingForCommit): Promise<number> {
  if (!hasDb()) return 0;
  const due = await dbq<{ commit: string }>(
    `UPDATE search_ping_queue SET "claimedAt" = now()
      WHERE "dueAt" <= now() AND ("claimedAt" IS NULL OR "claimedAt" < now() - interval '15 minutes')
      RETURNING "commit"`
  );
  for (const { commit } of due) {
    try {
      await send(commit);
    } finally {
      await dbq(`DELETE FROM search_ping_queue WHERE "commit" = $1`, [commit]);
    }
  }
  return due.length;
}

/** Called right after a publish commits. Never throws and never delays the
 *  publish: the notice goes out on its own a few minutes later. */
export function scheduleSearchPing(commit: string | null): void {
  if (!commit || !noticesOn()) return;
  void queueNotice(commit).then((queued) => {
    // A few seconds past the due time, so the database agrees it is due.
    const timer = setTimeout(() => {
      void (queued ? sendDueNotices() : pingForCommit(commit)).catch((e) =>
        recordError(
          `Search engine notice failed: ${e instanceof Error ? e.message : String(e)}`,
          e instanceof Error ? e.stack : undefined,
          "search-ping"
        )
      );
    }, DELAY_MS + 5_000);
    timer.unref?.();
  });
}

/** When the next notice is due, while one is waiting. One stuck for over an
 *  hour (its server gone, no scheduler running) is not announced forever. */
export async function pingDueAt(): Promise<string | null> {
  if (!hasDb()) return null;
  const r = await one<{ at: Date | string | null }>(
    `SELECT min("dueAt") AS at FROM search_ping_queue WHERE "createdAt" > now() - interval '1 hour'`
  );
  return r?.at ? new Date(r.at).toISOString() : null;
}
