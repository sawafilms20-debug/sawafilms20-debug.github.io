/* Runs the real migrations and the real queries against an in-process Postgres.

   There is no database on a laptop and none in CI, so without this every line
   of SQL in the dashboard would first execute in production. A quoted
   camelCase identifier with one wrong letter typechecks perfectly and fails at
   runtime, on the login path, in front of the person who needs it.

   The second half goes further than the SQL text: it imports the real RPC
   routers and calls their handlers against a seeded database, so a query that
   parses but returns the wrong shape (a count as a string, a chart series with
   a missing day) fails here instead of on her screen.

   Usage:  node scripts/dbcheck.mjs
   Exit code is non-zero when anything fails. */

// First, so the app's extensionless and "@/" imports resolve for the routers.
import "./ts-paths.mjs";
import { PGlite } from "@electric-sql/pglite";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { MIGRATIONS } from "../lib/migrations.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

let passed = 0;
const failures = [];

async function check(name, fn) {
  try {
    await fn();
    passed++;
    process.stdout.write(`  ok   ${name}\n`);
  } catch (e) {
    failures.push({ name, error: e instanceof Error ? e.message : String(e) });
    process.stdout.write(`  FAIL ${name}\n       ${e?.message || e}\n`);
  }
}

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

const db = new PGlite();
await db.waitReady;

/* ------------------------------------------------------------- migrations */

console.log("\nmigrations");
await check("apply every migration in order", async () => {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id VARCHAR(120) PRIMARY KEY,
      "appliedAt" TIMESTAMPTZ NOT NULL DEFAULT now()
    );`);
  for (const m of MIGRATIONS) {
    try {
      await db.exec(m.sql);
      await db.query(`INSERT INTO schema_migrations (id) VALUES ($1)`, [m.id]);
    } catch (e) {
      throw new Error(`${m.id}: ${e.message}`);
    }
  }
  const { rows } = await db.query(`SELECT count(*)::int AS n FROM schema_migrations`);
  assert(rows[0].n === MIGRATIONS.length, `applied ${rows[0].n}/${MIGRATIONS.length}`);
});

await check("re-applying is a no-op (every migration is idempotent)", async () => {
  for (const m of MIGRATIONS) await db.exec(m.sql);
});

/* ------------------------------------------------------- schema inventory */

const { rows: columnRows } = await db.query(`
  SELECT table_name, column_name, data_type, is_nullable
    FROM information_schema.columns
   WHERE table_schema = 'public'
   ORDER BY table_name, ordinal_position`);

const schema = new Map();
for (const r of columnRows) {
  if (!schema.has(r.table_name)) schema.set(r.table_name, new Set());
  schema.get(r.table_name).add(r.column_name);
}

const EXPECTED_TABLES = [
  "admin_users", "admin_sessions", "articles", "page_content", "services",
  "testimonials", "process_steps", "faq_items", "statistics", "enquiries",
  "newsletter_subscribers", "seo_settings", "site_settings", "media_assets",
  "media_blobs", "error_logs", "events", "linkedin_posts", "publish_runs",
  "schema_migrations",
];

console.log("\nschema");
await check("every expected table exists", () => {
  const missing = EXPECTED_TABLES.filter((t) => !schema.has(t));
  assert(!missing.length, `missing: ${missing.join(", ")}`);
});

/* Every double-quoted identifier written in SQL anywhere in the codebase has
   to be a real column somewhere. This is the check that catches "isVisble". */
const SQL_FILES = [];
(function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      // app/admin is the browser bundle; it contains no SQL by construction.
      if (["node_modules", ".next", ".git", "docs", "out", "admin"].includes(entry.name)) continue;
      walk(p);
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      SQL_FILES.push(p);
    }
  }
})(ROOT);

const allColumns = new Set();
for (const cols of schema.values()) for (const c of cols) allColumns.add(c);

// Names that appear double-quoted in SQL but are aliases, not columns.
const ALIASES = new Set([
  "pageViews", "avgSeconds", "sessionId", "firstPath", "lastSeen", "settingKey",
  "settingValue", "settingType", "storageKey", "appliedAt", "twoFactor",
  // analytics windows, publish state and the home's seven-day card
  "from", "to", "prevFrom", "prevTo", "pageText", "oldestAwaitingAt", "nextScheduledAt",
  "enqCur", "enqPrev", "prevViews", "prevVisitors", "prevSessions",
]);

await check("no SQL references an unknown quoted identifier", () => {
  const unknown = new Map();
  for (const file of SQL_FILES) {
    const src = fs.readFileSync(file, "utf8");
    // A literal counts as SQL only when it OPENS with a SQL verb. Matching the
    // keyword anywhere instead pulls in ordinary template strings that merely
    // mention one, and every quoted union member inside them becomes a false
    // "unknown column".
    for (const lit of src.match(/`[^`]*`/g) || []) {
      if (!/^`\s*(SELECT|INSERT|UPDATE|DELETE|CREATE|ALTER|WITH)\b/i.test(lit)) continue;
      for (const m of lit.matchAll(/"([A-Za-z_][A-Za-z0-9_]*)"/g)) {
        const name = m[1];
        if (allColumns.has(name) || ALIASES.has(name)) continue;
        if (!unknown.has(name)) unknown.set(name, new Set());
        unknown.get(name).add(path.relative(ROOT, file));
      }
    }
  }
  assert(
    unknown.size === 0,
    [...unknown.entries()].map(([n, files]) => `"${n}" in ${[...files].join(", ")}`).join("; ")
  );
});

/* ------------------------------------------------------------------- auth */

console.log("\nauth");
await check("admin user + session round-trip, with the live-row re-read", async () => {
  await db.query(
    `INSERT INTO admin_users (email, "passwordHash", name, role)
     VALUES ($1,$2,$3,'owner')`,
    ["owner@example.com", "$2a$12$abcdefghijklmnopqrstuv", "رحيق"]
  );
  const { rows: users } = await db.query(`SELECT id FROM admin_users WHERE email = $1`, [
    "owner@example.com",
  ]);
  const id = users[0].id;
  const token = "a".repeat(64);
  await db.query(
    `INSERT INTO admin_sessions (token, "adminId", "expiresAt") VALUES ($1,$2, now() + interval '30 days')`,
    [token, id]
  );
  const { rows } = await db.query(
    `SELECT u.id, u.email, u.name, u.role, u."isActive", u."totpSecret",
            u."lastLoginAt", u."createdAt", s."expiresAt"
       FROM admin_sessions s
       JOIN admin_users u ON u.id = s."adminId"
      WHERE s.token = $1`,
    [token]
  );
  assert(rows.length === 1, "session join returned nothing");
  assert(rows[0].isActive === true, "isActive not readable as camelCase");
});

await check("disabling an account and dropping its sessions", async () => {
  const { rows } = await db.query(
    `UPDATE admin_users SET "isActive" = FALSE WHERE email = $1 RETURNING id`,
    ["owner@example.com"]
  );
  await db.query(`DELETE FROM admin_sessions WHERE "adminId" = $1`, [rows[0].id]);
  const { rows: left } = await db.query(`SELECT count(*)::int AS n FROM admin_sessions`);
  assert(left[0].n === 0, "sessions survived the disable");
  await db.query(`UPDATE admin_users SET "isActive" = TRUE WHERE email = $1`, [
    "owner@example.com",
  ]);
});

await check("role is constrained to owner|editor", async () => {
  let rejected = false;
  try {
    await db.query(
      `INSERT INTO admin_users (email,"passwordHash",name,role) VALUES ('x@y.z','h','n','superadmin')`
    );
  } catch {
    rejected = true;
  }
  assert(rejected, "an unknown role was accepted");
});

await check("updatedAt trigger fires on update", async () => {
  const { rows: before } = await db.query(
    `SELECT "updatedAt" FROM admin_users WHERE email = 'owner@example.com'`
  );
  await db.query(`SELECT pg_sleep(0.02)`);
  await db.query(`UPDATE admin_users SET name = 'رحيق كنجو' WHERE email = 'owner@example.com'`);
  const { rows: after } = await db.query(
    `SELECT "updatedAt" FROM admin_users WHERE email = 'owner@example.com'`
  );
  assert(
    new Date(after[0].updatedAt).getTime() > new Date(before[0].updatedAt).getTime(),
    "updatedAt did not move"
  );
});

/* --------------------------------------------------------------- articles */

console.log("\narticles");
const ownerId = (await db.query(`SELECT id FROM admin_users WHERE email='owner@example.com'`))
  .rows[0].id;

await check("create, publish, and the public visibility filter", async () => {
  await db.query(
    `INSERT INTO articles (slug,"titleAr","bodyAr",tags,"readingMinutes",status,"publishedAt","authorId")
     VALUES ('live','مقال منشور','نص', $1, 3, 'published', now() - interval '1 day', $2)`,
    [JSON.stringify(["كتابة"]), ownerId]
  );
  await db.query(
    `INSERT INTO articles (slug,"titleAr","bodyAr",tags,status,"authorId")
     VALUES ('hidden','مسودة','نص', '[]'::jsonb, 'draft', $1)`,
    [ownerId]
  );
  const { rows } = await db.query(
    `SELECT slug FROM articles
      WHERE status = 'published' AND "publishedAt" IS NOT NULL AND "publishedAt" <= now()`
  );
  assert(rows.length === 1 && rows[0].slug === "live", "a draft leaked into the public set");
});

await check("scheduled articles promote themselves once the time passes", async () => {
  await db.query(
    `INSERT INTO articles (slug,"titleAr","bodyAr",status,"scheduledAt","authorId")
     VALUES ('due','مجدول','نص','draft', now() - interval '1 minute', $1)`,
    [ownerId]
  );
  await db.query(
    `INSERT INTO articles (slug,"titleAr","bodyAr",status,"scheduledAt","authorId")
     VALUES ('later','لاحقًا','نص','draft', now() + interval '2 days', $1)`,
    [ownerId]
  );
  const { rows } = await db.query(
    `UPDATE articles
        SET status = 'published',
            "publishedAt" = COALESCE("publishedAt", "scheduledAt"),
            "scheduledAt" = NULL
      WHERE "scheduledAt" IS NOT NULL AND "scheduledAt" <= now() AND status <> 'published'
      RETURNING slug`
  );
  assert(rows.length === 1 && rows[0].slug === "due", `promoted ${rows.map((r) => r.slug)}`);
  const { rows: later } = await db.query(
    `SELECT status FROM articles WHERE slug = 'later'`
  );
  assert(later[0].status === "draft", "a future article was published early");
});

await check("bulkStatus keeps the original publish date", async () => {
  const { rows: before } = await db.query(
    `SELECT id, "publishedAt" FROM articles WHERE slug = 'live'`
  );
  const bulk = `UPDATE articles
        SET status = $2::text,
            "publishedAt" = CASE WHEN $2::text = 'published' AND "publishedAt" IS NULL THEN now() ELSE "publishedAt" END,
            "scheduledAt" = CASE WHEN $2::text = 'published' THEN NULL ELSE "scheduledAt" END
      WHERE id = ANY($1::int[])`;
  await db.query(bulk, [[before[0].id], "draft"]);
  await db.query(bulk, [[before[0].id], "published"]);
  const { rows: after } = await db.query(
    `SELECT "publishedAt" FROM articles WHERE slug = 'live'`
  );
  assert(
    new Date(after[0].publishedAt).getTime() === new Date(before[0].publishedAt).getTime(),
    "re-publishing moved the article to the top of the blog"
  );
});

await check("slug is unique", async () => {
  let rejected = false;
  try {
    await db.query(
      `INSERT INTO articles (slug,"titleAr","bodyAr") VALUES ('live','مكرر','x')`
    );
  } catch {
    rejected = true;
  }
  assert(rejected, "two articles took the same slug");
});

/* ----------------------------------------------------------- page content */

console.log("\npage content");
await check("upsert overrides, and clearing removes the row", async () => {
  const up = async (v) =>
    db.query(
      `INSERT INTO page_content ("pageKey","sectionKey","contentKey","valueAr","valueEn","contentType")
       VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT ("pageKey","sectionKey","contentKey") DO UPDATE
         SET "valueAr" = EXCLUDED."valueAr",
             "valueEn" = EXCLUDED."valueEn",
             "contentType" = EXCLUDED."contentType"`,
      ["home", "hero", "title", v, null, "richtext"]
    );
  await up("عنوان أول");
  await up("عنوان ثانٍ");
  const { rows } = await db.query(
    `SELECT "valueAr" FROM page_content WHERE "pageKey"='home' AND "sectionKey"='hero' AND "contentKey"='title'`
  );
  assert(rows.length === 1, `expected one row, got ${rows.length}`);
  assert(rows[0].valueAr === "عنوان ثانٍ", "the second write did not win");
  await db.query(
    `DELETE FROM page_content WHERE "pageKey"=$1 AND "sectionKey"=$2 AND "contentKey"=$3`,
    ["home", "hero", "title"]
  );
  const { rows: gone } = await db.query(`SELECT count(*)::int AS n FROM page_content`);
  assert(gone[0].n === 0, "clearing left a row behind");
});

await check("contentType is constrained", async () => {
  let rejected = false;
  try {
    await db.query(
      `INSERT INTO page_content ("pageKey","sectionKey","contentKey","contentType")
       VALUES ('home','a','b','video')`
    );
  } catch {
    rejected = true;
  }
  assert(rejected, "an unknown contentType was accepted");
});

/* ------------------------------------------------------------ collections */

console.log("\ncollections");
await check("reorder rewrites displayOrder in the order given", async () => {
  for (const [i, q] of ["أ", "ب", "ج"].entries()) {
    await db.query(
      `INSERT INTO testimonials ("quoteAr","authorName","displayOrder") VALUES ($1,$2,$3)`,
      [q, `شخص ${i}`, i]
    );
  }
  const { rows } = await db.query(`SELECT id FROM testimonials ORDER BY "displayOrder"`);
  const reversed = rows.map((r) => r.id).reverse();
  for (let i = 0; i < reversed.length; i++) {
    await db.query(`UPDATE testimonials SET "displayOrder" = $1 WHERE id = $2`, [i, reversed[i]]);
  }
  const { rows: after } = await db.query(
    `SELECT id FROM testimonials ORDER BY "displayOrder" ASC, id ASC`
  );
  assert(
    JSON.stringify(after.map((r) => r.id)) === JSON.stringify(reversed),
    "reorder did not take"
  );
});

await check("process steps renumber themselves to match the drag order", async () => {
  for (const [i, t] of ["أفهم", "أستخرج", "أحدد", "أكتب"].entries()) {
    await db.query(
      `INSERT INTO process_steps ("stepNumber","titleAr","displayOrder") VALUES ($1,$2,$3)`,
      [99, t, 3 - i] // deliberately wrong numbers, reversed order
    );
  }
  await db.query(
    `UPDATE process_steps s SET "stepNumber" = r.rn
       FROM (SELECT id, row_number() OVER (ORDER BY "displayOrder", id) AS rn FROM process_steps) r
      WHERE s.id = r.id AND s."stepNumber" <> r.rn`
  );
  const { rows } = await db.query(
    `SELECT "titleAr", "stepNumber" FROM process_steps ORDER BY "displayOrder"`
  );
  assert(
    JSON.stringify(rows.map((r) => r.stepNumber)) === JSON.stringify([1, 2, 3, 4]),
    `got ${rows.map((r) => r.stepNumber).join(",")}`
  );
  assert(rows[0].titleAr === "أكتب", "renumbering did not follow displayOrder");
});

/* ------------------------------------------------------------- enquiries */

console.log("\nenquiries");
await check("status filter, counts, and the private notes field", async () => {
  await db.query(
    `INSERT INTO enquiries (name,email,message,source,status) VALUES
      ('أحمد','a@example.com','رسالة','contact','new'),
      ('سارة','s@example.com','رسالة أخرى','linkedin','replied')`
  );
  const { rows: counts } = await db.query(
    `SELECT status, count(*)::text AS n FROM enquiries GROUP BY status`
  );
  const map = Object.fromEntries(counts.map((c) => [c.status, Number(c.n)]));
  assert(map.new === 1 && map.replied === 1, JSON.stringify(map));
  await db.query(`UPDATE enquiries SET notes = $2 WHERE email = $1`, [
    "a@example.com",
    "اتصلت يوم الأحد",
  ]);
  const { rows } = await db.query(`SELECT notes FROM enquiries WHERE email='a@example.com'`);
  assert(rows[0].notes === "اتصلت يوم الأحد", "notes did not save");
});

await check("enquiry status is constrained", async () => {
  let rejected = false;
  try {
    await db.query(
      `INSERT INTO enquiries (name,email,message,status) VALUES ('x','x@y.z','m','done')`
    );
  } catch {
    rejected = true;
  }
  assert(rejected, "an unknown enquiry status was accepted");
});

/* ------------------------------------------------------------ newsletter */

console.log("\nnewsletter");
await check("re-subscribing revives the existing row instead of creating one", async () => {
  const sub = () =>
    db.query(
      `INSERT INTO newsletter_subscribers (email, name, source, "confirmedAt")
       VALUES ($1,$2,$3, now())
       ON CONFLICT (email) DO UPDATE SET "isActive" = TRUE, "unsubscribedAt" = NULL`,
      ["reader@example.com", "قارئ", "blog-subscribe"]
    );
  await sub();
  await db.query(
    `UPDATE newsletter_subscribers SET "isActive" = FALSE, "unsubscribedAt" = now()
      WHERE email = 'reader@example.com'`
  );
  await sub();
  const { rows } = await db.query(
    `SELECT count(*)::int AS n, bool_and("isActive") AS active, count("unsubscribedAt")::int AS unsub
       FROM newsletter_subscribers`
  );
  assert(rows[0].n === 1, `${rows[0].n} rows for one address`);
  assert(rows[0].active === true, "re-subscribe did not reactivate");
  assert(rows[0].unsub === 0, "unsubscribedAt was not cleared");
});

await check("slugAvailable's optional exceptId parameter", async () => {
  const { rows } = await db.query(
    `SELECT id FROM articles WHERE slug = $1 AND ($2::int IS NULL OR id <> $2::int)`,
    ["live", null]
  );
  assert(rows.length === 1, "a null exceptId should not filter anything out");
  const { rows: excluded } = await db.query(
    `SELECT id FROM articles WHERE slug = $1 AND ($2::int IS NULL OR id <> $2::int)`,
    ["live", rows[0].id]
  );
  assert(excluded.length === 0, "exceptId did not exclude the article itself");
});

await check("newsletter setActive with a reused boolean parameter", async () => {
  const { rows } = await db.query(
    `SELECT id FROM newsletter_subscribers LIMIT 1`
  );
  await db.query(
    `UPDATE newsletter_subscribers
        SET "isActive" = $2::boolean,
            "unsubscribedAt" = CASE WHEN $2::boolean THEN NULL ELSE now() END
      WHERE id = $1`,
    [rows[0].id, false]
  );
  const { rows: after } = await db.query(
    `SELECT "isActive", "unsubscribedAt" FROM newsletter_subscribers WHERE id = $1`,
    [rows[0].id]
  );
  assert(after[0].isActive === false && after[0].unsubscribedAt !== null, "setActive did not stamp");
});

await check("a public re-subscribe cannot undo an unsubscribe", async () => {
  const publicSubscribe = () =>
    db.query(
      `INSERT INTO newsletter_subscribers (email, name, source, "confirmedAt")
       VALUES ($1,$2,$3, now())
       ON CONFLICT (email) DO UPDATE
         SET "isActive" = TRUE
       WHERE newsletter_subscribers."unsubscribedAt" IS NULL`,
      ["optout@example.com", "قارئ", "blog-subscribe"]
    );
  await publicSubscribe();
  await db.query(
    `UPDATE newsletter_subscribers SET "isActive" = FALSE, "unsubscribedAt" = now()
      WHERE email = 'optout@example.com'`
  );
  await publicSubscribe();
  const { rows } = await db.query(
    `SELECT "isActive", "unsubscribedAt" FROM newsletter_subscribers WHERE email='optout@example.com'`
  );
  assert(rows.length === 1, "the row was duplicated");
  assert(rows[0].isActive === false, "a public form reversed someone's unsubscribe");
  assert(rows[0].unsubscribedAt !== null, "unsubscribedAt was cleared");

  // The operator can still re-activate from the dashboard.
  const { rows: target } = await db.query(
    `SELECT id FROM newsletter_subscribers WHERE email = 'optout@example.com'`
  );
  await db.query(
    `UPDATE newsletter_subscribers
        SET "isActive" = $2::boolean,
            "unsubscribedAt" = CASE WHEN $2::boolean THEN NULL ELSE now() END
      WHERE id = $1`,
    [target[0].id, true]
  );
  const { rows: after } = await db.query(
    `SELECT "isActive" FROM newsletter_subscribers WHERE email='optout@example.com'`
  );
  assert(after[0].isActive === true, "the operator could not re-activate");
});

await check("site settings feed the published snapshot", async () => {
  for (const [k, v] of [["footerTagline", "كاتبة محتوى"], ["contactEmail", "hello@example.com"]]) {
    await db.query(
      `INSERT INTO site_settings ("settingKey","settingValue","settingType")
       VALUES ($1,$2,'text')
       ON CONFLICT ("settingKey") DO UPDATE SET "settingValue" = EXCLUDED."settingValue"`,
      [k, v]
    );
  }
  const { rows } = await db.query(
    `SELECT "settingKey", "settingValue" FROM site_settings ORDER BY "settingKey"`
  );
  const byKey = Object.fromEntries(rows.map((r) => [r.settingKey, r.settingValue]));
  assert(byKey.footerTagline === "كاتبة محتوى", JSON.stringify(byKey));
  assert(byKey.contactEmail === "hello@example.com", JSON.stringify(byKey));
});

/* ----------------------------------------------------------------- media */

console.log("\nmedia");
await check("a key outside uploads/ is refused by the database itself", async () => {
  let rejected = false;
  try {
    await db.query(
      `INSERT INTO media_assets ("storageKey",url,"fileName","mimeType","sizeBytes")
       VALUES ('photo.jpg','/x','photo.jpg','image/jpeg',10)`
    );
  } catch {
    rejected = true;
  }
  assert(rejected, "a key without the uploads/ prefix was stored");
});

await check("bytes are stored beside the metadata and cascade on delete", async () => {
  await db.query(
    `INSERT INTO media_assets ("storageKey",url,"fileName","mimeType","sizeBytes",width,height)
     VALUES ('uploads/a.png','/api/media/uploads/a.png','a.png','image/png',12,4,3)`
  );
  await db.query(`INSERT INTO media_blobs ("storageKey", bytes) VALUES ($1,$2)`, [
    "uploads/a.png",
    new Uint8Array([1, 2, 3, 4]),
  ]);
  const { rows } = await db.query(
    `SELECT b.bytes, a."mimeType" FROM media_blobs b
       JOIN media_assets a ON a."storageKey" = b."storageKey"
      WHERE b."storageKey" = $1`,
    ["uploads/a.png"]
  );
  assert(rows.length === 1 && rows[0].mimeType === "image/png", "media join failed");
  await db.query(`DELETE FROM media_assets WHERE "storageKey" = 'uploads/a.png'`);
  const { rows: blobs } = await db.query(`SELECT count(*)::int AS n FROM media_blobs`);
  assert(blobs[0].n === 0, "the blob outlived its metadata row");
});

/* ------------------------------------------------------------ error logs */

console.log("\nerror log");
await check("the same fingerprint bumps a counter instead of adding rows", async () => {
  const write = () =>
    db.query(
      `INSERT INTO error_logs (fingerprint, message, stack, path, "userAgent")
       VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (fingerprint) DO UPDATE
         SET hits = error_logs.hits + 1, "lastSeenAt" = now(), "isResolved" = FALSE`,
      ["f".repeat(64), "boom", null, "/x", null]
    );
  await write();
  await write();
  await write();
  const { rows } = await db.query(`SELECT count(*)::int AS n, max(hits)::int AS hits FROM error_logs`);
  assert(rows[0].n === 1 && rows[0].hits === 3, `${rows[0].n} rows, ${rows[0].hits} hits`);
});

/* ------------------------------------------------------------- analytics */

console.log("\nanalytics");
await check("ingest a pageview with event_data", async () => {
  await db.query(
    `INSERT INTO events
       (session_id, visitor_id, type, path, referrer_host, device, browser, os, country, city,
        event_name, utm_source, utm_medium, utm_campaign, duration, event_data)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
    ["s1", "v1", "pageview", "/blog/live/", "linkedin.com", "mobile", "Safari", "iOS",
     "Jordan", "Amman", null, "linkedin", "social", "launch", 42, JSON.stringify({ variant: "a" })]
  );
  await db.query(
    `INSERT INTO events (session_id, visitor_id, type, path, device, event_name)
     VALUES ('s1','v1','event','/contact/','mobile','cta_click')`
  );
  await db.query(
    `INSERT INTO events (session_id, visitor_id, type, path, device)
     VALUES ('s2','v2','pageview','/blog/live/','desktop')`
  );
  const { rows } = await db.query(`SELECT count(*)::int AS n FROM events`);
  assert(rows[0].n === 3, `${rows[0].n} events`);
});

await check("a page view's repeated leave pings update one row (the ingest's UPDATE)", async () => {
  // Same statement as app/api/track/route.ts: totals arrive on every hide.
  const upd = `UPDATE events
      SET duration = GREATEST(COALESCE(duration, 0), COALESCE($4::int, 0)),
          event_data = $5::jsonb,
          ts = now()
    WHERE visitor_id = $1 AND ts > now() - interval '12 hours'
      AND type = 'leave' AND session_id = $2 AND event_data->>'pv' = $3
    RETURNING id`;
  await db.query(
    `INSERT INTO events (session_id, visitor_id, type, path, duration, event_data)
     VALUES ('lv-s','lv-v','leave','/blog/live/',20,'{"scroll":30,"pv":"pv1"}')`
  );
  const second = await db.query(upd, ["lv-v", "lv-s", "pv1", 380, JSON.stringify({ scroll: 100, pv: "pv1" })]);
  assert(second.rows.length === 1, "the second ping did not find its row");
  const other = await db.query(upd, ["lv-v", "lv-s", "pv2", 5, JSON.stringify({ scroll: 10, pv: "pv2" })]);
  assert(other.rows.length === 0, "a different page view updated the first one's row");
  const { rows } = await db.query(
    `SELECT duration, event_data->>'scroll' AS scroll FROM events WHERE session_id = 'lv-s'`
  );
  assert(rows.length === 1 && rows[0].duration === 380 && rows[0].scroll === "100", JSON.stringify(rows));
  await db.query(`DELETE FROM events WHERE session_id = 'lv-s'`);
});

await check("the overview aggregates all run", async () => {
  const where = `ts > now() - ($1::int * interval '1 day')`;
  const params = [30];
  const queries = [
    `SELECT count(*) FILTER (WHERE type='pageview')::text AS "pageViews",
            count(DISTINCT visitor_id)::text AS visitors,
            count(DISTINCT session_id)::text AS sessions,
            count(*) FILTER (WHERE type='event')::text AS events
       FROM events WHERE ${where}`,
    `SELECT to_char(date_trunc('day', ts), 'YYYY-MM-DD') AS d,
            count(*) FILTER (WHERE type='pageview')::text AS views,
            count(DISTINCT session_id)::text AS sessions
       FROM events WHERE ${where} GROUP BY 1 ORDER BY 1`,
    `SELECT coalesce(path,'/') AS k, count(*)::text AS n FROM events
      WHERE ${where} AND type='pageview' GROUP BY 1 ORDER BY count(*) DESC LIMIT 12`,
    `SELECT referrer_host AS k, count(*)::text AS n FROM events
      WHERE ${where} AND referrer_host IS NOT NULL AND referrer_host <> ''
      GROUP BY 1 ORDER BY count(*) DESC LIMIT 8`,
    `SELECT coalesce(device,'unknown') AS k, count(DISTINCT session_id)::text AS n
       FROM events WHERE ${where} GROUP BY 1 ORDER BY count(DISTINCT session_id) DESC`,
    `SELECT coalesce(browser,'Other') AS k, count(DISTINCT session_id)::text AS n
       FROM events WHERE ${where} GROUP BY 1 ORDER BY count(DISTINCT session_id) DESC LIMIT 8`,
    `SELECT trim(both ', ' from concat_ws(', ', nullif(city,''), country)) AS k,
            count(DISTINCT visitor_id)::text AS n
       FROM events WHERE ${where} AND country IS NOT NULL AND country <> 'Unknown'
       GROUP BY 1 ORDER BY count(DISTINCT visitor_id) DESC LIMIT 8`,
    `SELECT event_name AS k, count(*)::text AS n FROM events
      WHERE ${where} AND type='event' AND event_name IS NOT NULL
      GROUP BY 1 ORDER BY count(*) DESC LIMIT 12`,
    `SELECT utm_source AS k, count(*)::text AS n FROM events
      WHERE ${where} AND utm_source IS NOT NULL AND utm_source <> ''
      GROUP BY 1 ORDER BY count(*) DESC LIMIT 8`,
    `SELECT session_id AS "sessionId",
            max(device) AS device, max(browser) AS browser,
            trim(both ', ' from concat_ws(', ', nullif(max(city),''), max(country))) AS location,
            (array_agg(path ORDER BY ts) FILTER (WHERE type='pageview'))[1] AS "firstPath",
            count(*) FILTER (WHERE type='pageview')::text AS pages,
            to_char(max(ts),'YYYY-MM-DD HH24:MI') AS "lastSeen"
       FROM events WHERE ${where} GROUP BY session_id ORDER BY max(ts) DESC LIMIT 15`,
  ];
  for (const [i, sql] of queries.entries()) {
    try {
      await db.query(sql, params);
    } catch (e) {
      throw new Error(`overview query #${i + 1}: ${e.message}`);
    }
  }
  const { rows } = await db.query(queries[0], params);
  assert(rows[0].pageViews === "2", `pageViews = ${rows[0].pageViews}`);
  assert(rows[0].sessions === "2", `sessions = ${rows[0].sessions}`);
});

await check("article performance matches only article URLs", async () => {
  await db.query(
    `INSERT INTO events (session_id, visitor_id, type, path)
     VALUES ('s3','v3','pageview','/blog/'), ('s3','v3','pageview','/blog/live/x/')`
  );
  const { rows } = await db.query(
    `SELECT regexp_replace(path, '^/blog/([^/?#]+)/?.*$', '\\1') AS slug,
            count(*)::text AS reads,
            count(DISTINCT visitor_id)::text AS readers,
            round(avg(NULLIF(duration,0)))::text AS "avgSeconds"
       FROM events
      WHERE ts > now() - ($1::int * interval '1 day')
        AND type = 'pageview'
        AND path ~ '^/blog/[^/?#]+/?$'
      GROUP BY 1 ORDER BY count(*) DESC LIMIT 50`,
    [30]
  );
  assert(rows.length === 1, `matched ${rows.length} groups: ${JSON.stringify(rows)}`);
  assert(rows[0].slug === "live", `slug = ${rows[0].slug}`);
  assert(rows[0].reads === "2", `reads = ${rows[0].reads}`);
});

/* ------------------------------------------------------------------- seo */

console.log("\nseo & settings");
await check("seo upsert is per page and idempotent", async () => {
  const up = (title) =>
    db.query(
      `INSERT INTO seo_settings
         ("pageKey","metaTitleAr","metaTitleEn","metaDescriptionAr","metaDescriptionEn","ogImage","noIndex")
       VALUES ($1,$2,$3,$4,$5,$6,COALESCE($7, FALSE))
       ON CONFLICT ("pageKey") DO UPDATE SET
         "metaTitleAr" = EXCLUDED."metaTitleAr",
         "metaTitleEn" = EXCLUDED."metaTitleEn",
         "metaDescriptionAr" = EXCLUDED."metaDescriptionAr",
         "metaDescriptionEn" = EXCLUDED."metaDescriptionEn",
         "ogImage" = EXCLUDED."ogImage",
         "noIndex" = EXCLUDED."noIndex"`,
      ["home", title, null, "وصف", null, null, false]
    );
  await up("عنوان");
  await up("عنوان محدَّث");
  const { rows } = await db.query(`SELECT "metaTitleAr" FROM seo_settings WHERE "pageKey"='home'`);
  assert(rows.length === 1 && rows[0].metaTitleAr === "عنوان محدَّث", JSON.stringify(rows));
});

await check("site settings upsert by key", async () => {
  for (const v of ["a@b.c", "raheeq@example.com"]) {
    await db.query(
      `INSERT INTO site_settings ("settingKey","settingValue","settingType")
       VALUES ($1,$2,$3)
       ON CONFLICT ("settingKey") DO UPDATE
         SET "settingValue" = EXCLUDED."settingValue", "settingType" = EXCLUDED."settingType"`,
      ["contactEmail", v, "text"]
    );
  }
  const { rows } = await db.query(
    `SELECT "settingValue" FROM site_settings WHERE "settingKey" = 'contactEmail'`
  );
  assert(rows.length === 1, `upsert produced ${rows.length} rows for one key`);
  assert(rows[0].settingValue === "raheeq@example.com", JSON.stringify(rows));
});

await check("settingType is constrained", async () => {
  let rejected = false;
  try {
    await db.query(
      `INSERT INTO site_settings ("settingKey","settingValue","settingType") VALUES ('x','y','blob')`
    );
  } catch {
    rejected = true;
  }
  assert(rejected, "an unknown settingType was accepted");
});

/* ---------------------------------------------------------------- publish */

console.log("\npublish");
await check("the publish snapshot query set runs", async () => {
  const queries = [
    `SELECT slug, "titleAr", "titleEn", "excerptAr", "bodyAr", "coverImage", tags, "publishedAt"
       FROM articles
      WHERE status = 'published' AND "publishedAt" IS NOT NULL AND "publishedAt" <= now()
      ORDER BY "publishedAt" DESC`,
    `SELECT "pageKey","sectionKey","contentKey","valueAr" FROM page_content`,
    `SELECT "quoteAr","authorName","authorTitleAr",company,"authorPhoto","sourceUrl"
       FROM testimonials WHERE "isVisible" ORDER BY "displayOrder", id`,
    `SELECT "stepNumber","titleAr","descriptionAr",icon
       FROM process_steps WHERE "isVisible" ORDER BY "displayOrder", id`,
    `SELECT slug,"titleAr","summaryAr",icon,"coverImage"
       FROM services WHERE "isActive" ORDER BY "displayOrder", id`,
    `SELECT "questionAr","answerAr" FROM faq_items WHERE "isVisible" ORDER BY "displayOrder", id`,
    `SELECT "labelAr",value,suffix,icon FROM statistics WHERE "isVisible" ORDER BY "displayOrder", id`,
    `SELECT "pageKey","metaTitleAr","metaDescriptionAr","ogImage","noIndex" FROM seo_settings`,
  ];
  for (const [i, sql] of queries.entries()) {
    try {
      await db.query(sql);
    } catch (e) {
      throw new Error(`publish query #${i + 1}: ${e.message}`);
    }
  }
});

/* --------------------------------------------------------------- linkedin */

console.log("\nlinkedin");

const liInsert = `INSERT INTO linkedin_posts
    ("externalId","postUrl","postedAt",text,"sharedUrl","mediaUrl",visibility,source)
  VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
  ON CONFLICT ("externalId") DO NOTHING
  RETURNING id`;

await check("a post inserts, and the same externalId does not insert twice", async () => {
  const args = ["url:https://linkedin.com/posts/x", "https://linkedin.com/posts/x",
                "2026-07-01T09:00:00Z", "نص المنشور", null, null, "PUBLIC", "archive"];
  const first = await db.query(liInsert, args);
  assert(first.rows.length === 1, "the first insert returned no row");
  const again = await db.query(liInsert, args);
  // This is what makes re-uploading the whole archive safe.
  assert(again.rows.length === 0, "a duplicate externalId was inserted");
});

await check("source and status are constrained", async () => {
  for (const [col, bad] of [["source", "scrape"], ["status", "queued"]]) {
    let rejected = false;
    try {
      await db.query(
        `INSERT INTO linkedin_posts ("externalId",text,${col === "source" ? "source" : "status"})
         VALUES ($1,'x',$2)`,
        [`bad-${col}`, bad]
      );
    } catch {
      rejected = true;
    }
    assert(rejected, `an unknown ${col} was accepted`);
  }
});

await check("the queue query and its counts run", async () => {
  const cols = `id, "externalId", "postUrl", "postedAt", text, "sharedUrl",
                "mediaUrl", visibility, source, status, "articleId",
                "createdAt", "updatedAt"`;
  const { rows } = await db.query(
    `SELECT ${cols} FROM linkedin_posts
      WHERE status = $1::text
      ORDER BY "postedAt" DESC NULLS LAST, id DESC
      LIMIT $2`,
    ["new", 50]
  );
  assert(rows.length >= 1, "the queue came back empty");
  assert(rows[0].externalId !== undefined, "externalId not readable as camelCase");
  assert(rows[0].postUrl !== undefined, "postUrl not readable as camelCase");

  const counts = await db.query(
    `SELECT count(*) FILTER (WHERE status='new')::text       AS neu,
            count(*) FILTER (WHERE status='converted')::text AS converted,
            count(*) FILTER (WHERE status='dismissed')::text AS dismissed
       FROM linkedin_posts`
  );
  assert(counts.rows[0].neu === "1", `expected one waiting post, got ${counts.rows[0].neu}`);
});

await check("converting writes the article and links the post, in one transaction", async () => {
  const { rows: post } = await db.query(
    `SELECT id FROM linkedin_posts WHERE "externalId" = $1`,
    ["url:https://linkedin.com/posts/x"]
  );
  const { rows: owner } = await db.query(`SELECT id FROM admin_users LIMIT 1`);
  const { rows: article } = await db.query(
    `INSERT INTO articles
       (slug,"titleAr","excerptAr","bodyAr",tags,"readingMinutes",status,"authorId")
     VALUES ($1,$2,$3,$4,$5,$6,'draft',$7)
     RETURNING id, slug, "titleAr"`,
    ["from-linkedin", "من LinkedIn", "مقتطف", "نص", JSON.stringify(["كتابة"]), 1, owner[0].id]
  );
  await db.query(
    `UPDATE linkedin_posts SET status = 'converted', "articleId" = $2 WHERE id = $1`,
    [post[0].id, article[0].id]
  );
  const { rows } = await db.query(
    `SELECT status, "articleId" FROM linkedin_posts WHERE id = $1`, [post[0].id]
  );
  assert(rows[0].status === "converted", "status did not move to converted");
  assert(rows[0].articleId === article[0].id, "articleId was not recorded");
});

await check("archiving hides a post from every live tab, and is reversible", async () => {
  const id = "url:https://linkedin.com/posts/x";
  const live = `status = $1::text AND "archivedAt" IS NULL`;

  await db.query(
    `UPDATE linkedin_posts SET "archivedAt" = now() WHERE "externalId" = $1`, [id]
  );
  const { rows: converted } = await db.query(
    `SELECT id FROM linkedin_posts WHERE ${live}`, ["converted"]
  );
  assert(converted.length === 0, "an archived post still shows in the converted tab");

  const { rows: shelf } = await db.query(
    `SELECT id, status FROM linkedin_posts WHERE "archivedAt" IS NOT NULL`
  );
  assert(shelf.length === 1, "the archived tab did not find it");
  // Archiving is orthogonal to status: it stays the article it became.
  assert(shelf[0].status === "converted", "archiving overwrote the status");

  await db.query(
    `UPDATE linkedin_posts SET "archivedAt" = NULL WHERE "externalId" = $1`, [id]
  );
  const { rows: back } = await db.query(
    `SELECT id FROM linkedin_posts WHERE ${live}`, ["converted"]
  );
  assert(back.length === 1, "restoring did not put it back");
});

await check("the tab counts exclude what is archived", async () => {
  await db.query(
    `UPDATE linkedin_posts SET "archivedAt" = now() WHERE "externalId" = $1`,
    ["url:https://linkedin.com/posts/x"]
  );
  const { rows } = await db.query(
    `SELECT
       count(*) FILTER (WHERE status='new'       AND "archivedAt" IS NULL)::text AS neu,
       count(*) FILTER (WHERE status='converted' AND "archivedAt" IS NULL)::text AS converted,
       count(*) FILTER (WHERE "archivedAt" IS NOT NULL)::text                    AS archived
     FROM linkedin_posts`
  );
  assert(rows[0].converted === "0", `converted should be 0, got ${rows[0].converted}`);
  assert(rows[0].archived === "1", `archived should be 1, got ${rows[0].archived}`);
  await db.query(`UPDATE linkedin_posts SET "archivedAt" = NULL`);
});

await check("deleting the article leaves the post, with no article", async () => {
  await db.query(`DELETE FROM articles WHERE slug = 'from-linkedin'`);
  const { rows } = await db.query(
    `SELECT status, "articleId" FROM linkedin_posts WHERE "externalId" = $1`,
    ["url:https://linkedin.com/posts/x"]
  );
  assert(rows.length === 1, "the post was deleted along with its article");
  // ON DELETE SET NULL, not CASCADE: her LinkedIn post is not the article's.
  assert(rows[0].articleId === null, "articleId should be null after the article went");
});

await check("the article list reports which rows came from LinkedIn", async () => {
  const { rows: owner } = await db.query(`SELECT id FROM admin_users LIMIT 1`);
  const { rows: written } = await db.query(
    `INSERT INTO articles (slug,"titleAr","bodyAr",status,"authorId")
     VALUES ('hand-written','بخط يدها','نص','draft',$1) RETURNING id`, [owner[0].id]);
  const { rows: imported } = await db.query(
    `INSERT INTO articles (slug,"titleAr","bodyAr",status,"authorId")
     VALUES ('from-li','من LinkedIn','نص','draft',$1) RETURNING id`, [owner[0].id]);
  await db.query(
    `INSERT INTO linkedin_posts ("externalId",text,status,"articleId")
     VALUES ('sha:listflag','منشور','converted',$1)`, [imported[0].id]);

  // The exact LIST_COLS expression from lib/rpc/routers/articles.ts.
  const { rows } = await db.query(
    `SELECT a.id, a.slug, a.status,
            EXISTS (SELECT 1 FROM linkedin_posts lp WHERE lp."articleId" = a.id) AS "fromLinkedIn"
       FROM articles a
      WHERE a.status = 'draft' AND a."scheduledAt" IS NULL
      ORDER BY COALESCE(a."publishedAt", a."scheduledAt", a."createdAt") DESC, a.id DESC`
  );
  const byId = new Map(rows.map((r) => [r.id, r.fromLinkedIn]));
  assert(byId.get(imported[0].id) === true, "an imported article was not flagged");
  assert(byId.get(written[0].id) === false, "a hand-written article was flagged as imported");
});

/* -------------------------------------------------------- recommendations */

console.log("\nrecommendations");

// The exact statements from app/api/recommend/route.ts,
// lib/rpc/routers/recommendations.ts and lib/recommend.ts.
const recInsert = `INSERT INTO testimonials
     ("quoteAr","authorName","authorTitleAr","authorPhoto","displayOrder","isVisible",
      "pendingReview","submitterEmail","submittedAt","submittedPhotoKey")
   VALUES ($1,$2,$3,$4,
           (SELECT COALESCE(max("displayOrder"), -1) + 1 FROM testimonials),
           FALSE, TRUE, $5, now(), $6)`;
const recPrior = `SELECT id, "submittedPhotoKey" FROM testimonials
    WHERE "pendingReview" AND lower("submitterEmail") = lower($1)
    ORDER BY id DESC LIMIT 1 FOR UPDATE`;
const recPublic = `SELECT "quoteAr","authorName","authorTitleAr",company,"authorPhoto"
     FROM testimonials
    WHERE "isVisible" AND NOT "pendingReview"
    ORDER BY "displayOrder", id`;
const recApprove = `UPDATE testimonials
      SET "pendingReview" = FALSE, "isVisible" = TRUE,
          "displayOrder" = (SELECT COALESCE(max("displayOrder"), -1) + 1
                              FROM testimonials WHERE NOT "pendingReview")
    WHERE id = $1 AND "pendingReview"
    RETURNING id`;

await check("a fresh database carries the six recommendations the page always showed", async () => {
  const fresh = new PGlite();
  await fresh.waitReady;
  for (const m of MIGRATIONS) await fresh.exec(m.sql);
  const { rows } = await fresh.query(
    `SELECT "authorName", company, "authorTitleAr" FROM testimonials
      WHERE "isVisible" ORDER BY "displayOrder"`);
  assert(rows.length === 6, `seeded ${rows.length}, want 6`);
  assert(rows[0].authorName === "Fouad Hasan" && rows[5].authorName === "Ali Hasan",
    `order is ${rows.map((r) => r.authorName).join(", ")}`);
  // The built page escaped these as &amp;; the database holds the character.
  assert(rows[4].authorTitleAr === "CEO & Founder", `got ${rows[4].authorTitleAr}`);
  await fresh.close();
});

await check("the seed stands aside when she already has a list of her own", async () => {
  const mine = new PGlite();
  await mine.waitReady;
  const i017 = MIGRATIONS.findIndex((m) => m.id === "017_testimonial_submissions");
  for (const m of MIGRATIONS.slice(0, i017)) await mine.exec(m.sql);
  await mine.query(`INSERT INTO testimonials ("quoteAr","authorName") VALUES ('نص','Her own')`);
  await mine.exec(MIGRATIONS[i017].sql);
  const { rows } = await mine.query(`SELECT count(*)::int AS n FROM testimonials`);
  assert(rows[0].n === 1, `her list became ${rows[0].n} rows`);
  await mine.close();
});

await check("a submission waits: hidden, pending, and absent from both public lists", async () => {
  await db.query(recInsert, ["توصية رائعة ومفصّلة جدًا", "سارة", "مديرة", null, "Sara@Example.com", null]);
  const pub = await db.query(recPublic);
  assert(!pub.rows.some((r) => r.authorName === "سارة"), "a pending submission is public");
  // and the published snapshot, from lib/rpc/routers/pageContent.ts
  const snap = await db.query(
    `SELECT "authorName" FROM testimonials WHERE "isVisible" AND NOT "pendingReview"
      ORDER BY "displayOrder", id`);
  assert(!snap.rows.some((r) => r.authorName === "سارة"), "a pending submission is in the snapshot");
});

await check("sending again with the same email finds the waiting one, whatever the case", async () => {
  const { rows } = await db.query(recPrior, ["sara@example.COM"]);
  assert(rows.length === 1, "the earlier submission was not found");
});

await check("approving puts it on the public list, at the end", async () => {
  const { rows: [row] } = await db.query(
    `SELECT id FROM testimonials WHERE "submitterEmail" = 'Sara@Example.com'`);
  const { rows: done } = await db.query(recApprove, [row.id]);
  assert(done.length === 1, "approve matched nothing");
  const pub = (await db.query(recPublic)).rows;
  assert(pub[pub.length - 1].authorName === "سارة", "the approved one is not last");
  // and the submitter's email is not among what the public list returns
  assert(!("submitterEmail" in pub[0]), "the public list exposes the email");
  const again = await db.query(recApprove, [row.id]);
  assert(again.rows.length === 0, "an approved recommendation was approved twice");
});

await check("rejecting removes the row and the photo that came with it", async () => {
  await db.query(
    `INSERT INTO media_assets ("storageKey", url, "fileName", "mimeType", "sizeBytes")
     VALUES ('uploads/rec-x.jpg','u','photo.jpg','image/jpeg',10)`);
  await db.query(`INSERT INTO media_blobs ("storageKey", bytes) VALUES ('uploads/rec-x.jpg', '\\x00')`);
  await db.query(recInsert, ["نص توصية مرفوضة طويل بما يكفي", "Spam", "x", "u", "s@x.co", "uploads/rec-x.jpg"]);
  const { rows: [row] } = await db.query(`SELECT id FROM testimonials WHERE "authorName" = 'Spam'`);
  const r = await db.query(
    `DELETE FROM testimonials WHERE id = $1 AND "pendingReview" RETURNING "submittedPhotoKey"`, [row.id]);
  const key = r.rows[0].submittedPhotoKey;
  await db.query(`DELETE FROM media_blobs WHERE "storageKey" = $1`, [key]);
  await db.query(`DELETE FROM media_assets WHERE "storageKey" = $1`, [key]);
  const left = await db.query(`SELECT count(*)::int AS n FROM media_assets WHERE "storageKey" = $1`, [key]);
  assert(left.rows[0].n === 0, "the photo outlived its rejected submission");
});

await check("a recommendation sent through the contact endpoint becomes a hidden draft, not a message", async () => {
  // The exact INSERT from app/api/leads/route.ts, with what the form sends.
  await db.query(
    `INSERT INTO enquiries
       (name, email, phone, "serviceInterest", message, source, "utmSource", "utmCampaign")
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    ["Lina", "lina@example.com", null, "Founder", "توصية حقيقية بما يكفي من الطول", "recommendation",
     "https://www.linkedin.com/in/lina", null]);
  const msg = await db.query(`SELECT count(*)::int AS n FROM enquiries WHERE name = 'Lina'`);
  assert(msg.rows[0].n === 0, "it was also kept as a message");
  const { rows } = await db.query(
    `SELECT "quoteAr","authorTitleAr","sourceUrl","isVisible","pendingReview","submitterEmail"
       FROM testimonials WHERE "authorName" = 'Lina'`);
  assert(rows.length === 1, `found ${rows.length} rows`);
  const r = rows[0];
  assert(!r.isVisible && r.pendingReview, "it is not a hidden draft");
  assert(r.authorTitleAr === "Founder" && r.sourceUrl === "https://www.linkedin.com/in/lina"
    && r.submitterEmail === "lina@example.com", JSON.stringify(r));
  // an ordinary contact message is untouched
  await db.query(`INSERT INTO enquiries (name,email,message,source) VALUES ('Omar','o@x.co','مرحبا','contact-page')`);
  const omar = await db.query(`SELECT count(*)::int AS n FROM enquiries WHERE name = 'Omar'`);
  assert(omar.rows[0].n === 1, "an ordinary message was swallowed");
});

await check("recommendations that arrived as messages before the trigger are moved over", async () => {
  const fresh = new PGlite();
  await fresh.waitReady;
  const i018 = MIGRATIONS.findIndex((m) => m.id === "018_recommendations_via_enquiries");
  for (const m of MIGRATIONS.slice(0, i018)) await fresh.exec(m.sql);
  await fresh.query(`INSERT INTO enquiries (name,email,message,source,"serviceInterest") VALUES ($1,$2,$3,'recommendation',$4)`,
    ["rjhg", "r@x.co", "توصية للموقع\nالاسم: rjhg\nالمسمّى الوظيفي: 7\nLinkedIn: https://l.in/x\nوافق على نشرها: نعم\n\nsample text", "7"]);
  await fresh.exec(MIGRATIONS[i018].sql);
  const t = await fresh.query(`SELECT "quoteAr","sourceUrl","pendingReview","isVisible" FROM testimonials WHERE "authorName"='rjhg'`);
  assert(t.rows.length === 1 && t.rows[0].quoteAr === "sample text" && t.rows[0].sourceUrl === "https://l.in/x"
    && t.rows[0].pendingReview && !t.rows[0].isVisible, JSON.stringify(t.rows));
  const e = await fresh.query(`SELECT count(*)::int AS n FROM enquiries`);
  assert(e.rows[0].n === 0, "the message was left behind");
  await fresh.close();
});

/* ------------------------------------------------------------ migration 020 */

console.log("\nmigration 020 (analytics depth, publish runs)");

await check("020 adds publish_runs, the indexes and the enquiry source columns, and drops self-referrals", async () => {
  const m020 = MIGRATIONS.findIndex((m) => m.id === "020_analytics_depth_and_publish_runs");
  assert(m020 >= 0, "migration 020_analytics_depth_and_publish_runs is missing");
  const old = new PGlite();
  await old.waitReady;
  for (const m of MIGRATIONS.slice(0, m020)) await old.exec(m.sql);
  // Rows as the old ingest wrote them: internal navigation stored as a referral.
  await old.query(
    `INSERT INTO events (session_id, visitor_id, type, path, referrer_host) VALUES
       ('o1','ov','pageview','/about/','raheeqkanjo.com'),
       ('o1','ov','pageview','/contact/','www.raheeqkanjo.com'),
       ('o2','ow','pageview','/','www.linkedin.com')`
  );
  await old.exec(MIGRATIONS[m020].sql);
  await old.exec(MIGRATIONS[m020].sql); // idempotent on its own, too

  const { rows: refs } = await old.query(
    `SELECT session_id, referrer_host FROM events ORDER BY id`
  );
  assert(refs[0].referrer_host === null && refs[1].referrer_host === null,
    `self-referrals survived: ${JSON.stringify(refs)}`);
  assert(refs[2].referrer_host === "www.linkedin.com", "a real referrer was erased");

  const { rows: cols } = await old.query(
    `SELECT table_name, column_name FROM information_schema.columns
      WHERE (table_name = 'publish_runs')
         OR (table_name = 'enquiries' AND column_name IN ('utmMedium','refHost'))`
  );
  const have = new Set(cols.map((c) => `${c.table_name}.${c.column_name}`));
  for (const c of ["id", "createdAt", "commit", "articles", "overrides", "byUser", "auto"]) {
    assert(have.has(`publish_runs.${c}`), `publish_runs.${c} is missing`);
  }
  assert(have.has("enquiries.utmMedium") && have.has("enquiries.refHost"), "enquiry source columns missing");

  const { rows: idx } = await old.query(
    `SELECT indexname FROM pg_indexes WHERE tablename = 'events'`
  );
  const names = new Set(idx.map((r) => r.indexname));
  assert(names.has("idx_events_visitor_ts") && names.has("idx_events_type_ts"),
    `events indexes: ${[...names].join(", ")}`);

  const { rows: run } = await old.query(
    `INSERT INTO publish_runs ("commit") VALUES ('abc') RETURNING articles, overrides, auto, "byUser", "createdAt"`
  );
  assert(run[0].articles === 0 && run[0].overrides === 0 && run[0].auto === false && run[0].byUser === null,
    `publish_runs defaults: ${JSON.stringify(run[0])}`);
  assert(run[0].createdAt instanceof Date, "createdAt has no default");
  await old.close();
});

console.log("\nmigration 022 (Search Console link, search-engine notices, content dates)");

await check("022: one connection row only, notices by known engine, and a content date that only words move", async () => {
  const m022 = MIGRATIONS.findIndex((m) => m.id === "022_google_search_console");
  assert(m022 >= 0, "migration 022_google_search_console is missing");
  const g = new PGlite();
  await g.waitReady;
  for (const m of MIGRATIONS.slice(0, m022 + 1)) await g.exec(m.sql);
  await g.exec(MIGRATIONS[m022].sql); // idempotent on its own, too

  await g.query(`INSERT INTO google_link ("clientEmail", "privateKey") VALUES ('a@p.iam.gserviceaccount.com', 'k')`);
  let second = false;
  try {
    await g.query(`INSERT INTO google_link (id, "clientEmail", "privateKey") VALUES (2, 'b@p.iam.gserviceaccount.com', 'k')`);
    second = true;
  } catch { /* refused, as it should be */ }
  assert(!second, "google_link accepted a second row");

  await g.query(`INSERT INTO search_pings (engine, ok, urls) VALUES ('indexnow', true, 3)`);
  let bing = false;
  try {
    await g.query(`INSERT INTO search_pings (engine, ok) VALUES ('bing', true)`);
    bing = true;
  } catch { /* refused */ }
  assert(!bing, "search_pings accepted an unknown engine");

  const { rows: [u] } = await g.query(
    `INSERT INTO admin_users (email, "passwordHash", name, role) VALUES ('o@x.com', 'h', 'o', 'owner') RETURNING id`
  );
  await g.query(
    `INSERT INTO articles (slug, "titleAr", "bodyAr", status, "publishedAt", "authorId")
     VALUES ('a1', 'عنوان', 'نص', 'published', now() - interval '3 days', $1)`,
    [u.id]
  );
  const touched = async () =>
    (await g.query(`SELECT "contentUpdatedAt" FROM articles WHERE slug = 'a1'`)).rows[0].contentUpdatedAt;
  assert((await touched()) === null, "a new article already has a content date");
  await g.query(`UPDATE articles SET status = 'draft' WHERE slug = 'a1'`);
  await g.query(`UPDATE articles SET status = 'published', tags = '["x"]'::jsonb WHERE slug = 'a1'`);
  assert((await touched()) === null, "a status or tag change moved the content date");
  await g.query(`UPDATE articles SET "bodyAr" = 'نص جديد' WHERE slug = 'a1'`);
  const first = await touched();
  assert(first instanceof Date, `editing the words left no content date: ${first}`);
  await g.query(`UPDATE articles SET "bodyAr" = 'نص جديد' WHERE slug = 'a1'`);
  assert((await touched()).getTime() === first.getTime(), "saving the same words moved the content date");
  await g.close();
});

/* ---------------------------------------------------------- rpc procedures */

/* The real routers, called the way app/api/rk/[...path]/route.ts calls them
   (zod-parsed input, then the handler), against their own seeded database.
   lib/db.ts reads its pool from a global; pointing that at PGlite runs every
   line of the production query code. The parsers mirror node-postgres: int8
   and numeric arrive as strings there, so a count the code forgets to convert
   is caught here as the string it would be in production. */

console.log("\nrpc procedures (real handlers, seeded data)");

const rdb = new PGlite({ parsers: { 20: (x) => x, 1700: (x) => x } });
await rdb.waitReady;
for (const m of MIGRATIONS) await rdb.exec(m.sql);

const rq = (text, params) => rdb.query(text, params ?? []);
globalThis._rkPool = {
  query: rq,
  connect: async () => ({ query: rq, release() {} }),
  on() {},
  end: async () => {},
};
globalThis._rkMigrated = Promise.resolve();
process.env.DATABASE_URL = process.env.DATABASE_URL || "postgres://pglite.invalid/dbcheck";

const { ROUTERS } = await import("../lib/rpc/index.ts");

const TZ = "Asia/Damascus";
const DAY = 86_400_000;
const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const isIso = (v) => typeof v === "string" && !Number.isNaN(Date.parse(v)) && /T.*Z$/.test(v);
const show = (v) => JSON.stringify(v)?.slice(0, 200);

function numbers(obj, keys, where) {
  for (const k of keys) {
    assert(isNum(obj?.[k]), `${where}.${k} should be a number, got ${typeof obj?.[k]} ${show(obj?.[k])}`);
  }
}
function allNumbers(obj, where) {
  assert(obj && typeof obj === "object", `${where} is ${show(obj)}`);
  numbers(obj, Object.keys(obj), where);
}
function rows(list, keys, where) {
  assert(Array.isArray(list), `${where} should be an array, got ${show(list)}`);
  list.forEach((r, i) => numbers(r, keys, `${where}[${i}]`));
}
/** One point per bucket, oldest first, with no day skipped or repeated. */
function gapFilled(series, stepDays, where) {
  assert(Array.isArray(series) && series.length > 0, `${where} is empty`);
  for (const [i, p] of series.entries()) {
    assert(typeof p.d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(p.d), `${where}[${i}].d = ${show(p.d)}`);
  }
  for (let i = 1; i < series.length; i++) {
    const gap = Date.parse(`${series[i].d}T00:00:00Z`) - Date.parse(`${series[i - 1].d}T00:00:00Z`);
    assert(gap === stepDays * DAY, `${where}: ${series[i - 1].d} → ${series[i].d} is not ${stepDays} day(s)`);
  }
}
const sum = (list, k) => list.reduce((s, r) => s + r[k], 0);

const { rows: [rOwner] } = await rdb.query(
  `INSERT INTO admin_users (email, "passwordHash", name, role)
   VALUES ('owner@example.com', '$2a$12$abcdefghijklmnopqrstuv', 'رحيق', 'owner') RETURNING id`
);
const ctx = {
  req: null,
  ip: "127.0.0.1",
  cookies: [],
  admin: { id: rOwner.id, email: "owner@example.com", name: "رحيق", role: "owner", isActive: true },
};

async function call(name, input) {
  const [router, proc] = name.split(".");
  const p = ROUTERS[router]?.[proc];
  if (!p) throw new Error(`${name} is not registered in lib/rpc/index.ts`);
  const parsed = p.input ? p.input.parse(input ?? {}) : input;
  try {
    return await p.handler(parsed, ctx);
  } catch (e) {
    throw new Error(`${name}(${JSON.stringify(input ?? {})}): ${e.message}`);
  }
}

const localDate = async (expr) =>
  (await rdb.query(`SELECT to_char((${expr}) AT TIME ZONE '${TZ}', 'YYYY-MM-DD') AS d`)).rows[0].d;
const today = await localDate("now()");
const yesterday = await localDate("now() - interval '1 day 2 minutes'");

/* Four visitors over five local days:
   - vc came once, 40 days ago, from an old row that stored the country in English;
   - va came 8 days ago from Google (the previous 7-day window), and again
     yesterday from a tagged LinkedIn post: article, contact page, WhatsApp, a message;
   - vb is here now, direct, no known location: home, then the article under its
     old /index.html address, then an old href-style click. */
await check("seed: articles, messages, a subscriber, and pageview/leave/event rows over two days and sessions", async () => {
  await rdb.query(
    `INSERT INTO articles (slug,"titleAr","bodyAr",status,"publishedAt","scheduledAt","authorId") VALUES
       ('live','مقال منشور','نص','published', now() - interval '10 days', NULL, $1),
       ('draft-a','مسودة أولى','نص','draft', NULL, NULL, $1),
       ('sched-a','مقال مجدول','نص','draft', NULL, now() + interval '2 days', $1)`,
    [rOwner.id]
  );
  await rdb.query(
    `INSERT INTO events
       (ts, session_id, visitor_id, type, path, referrer_host, device, browser, os, country, city,
        event_name, utm_source, utm_medium, utm_campaign, duration, event_data)
     VALUES
       (now() - interval '40 days', 'sc1','vc','pageview','/about/', NULL,'desktop','Chrome','Windows','Jordan','Amman', NULL,NULL,NULL,NULL,NULL,NULL),

       (now() - interval '8 days',                       'sa1','va','pageview','/', 'www.google.com','mobile','Safari','iOS','SA','Riyadh', NULL,NULL,NULL,NULL,NULL,NULL),
       (now() - interval '8 days' + interval '5 seconds','sa1','va','leave','/',     NULL,'mobile','Safari','iOS','SA','Riyadh', NULL,NULL,NULL,NULL,5,'{"scroll":20}'),

       (now() - interval '1 day 2 minutes',                        'sa2','va','pageview','/blog/live/','www.linkedin.com','mobile','Safari','iOS','SA','Riyadh', NULL,'linkedin','social','launch',NULL,NULL),
       (now() - interval '1 day 2 minutes' + interval '95 seconds','sa2','va','leave','/blog/live/',   NULL,'mobile','Safari','iOS','SA','Riyadh', NULL,NULL,NULL,NULL,95,'{"scroll":80}'),
       (now() - interval '1 day 2 minutes' + interval '96 seconds','sa2','va','pageview','/contact/',  NULL,'mobile','Safari','iOS','SA','Riyadh', NULL,NULL,NULL,NULL,NULL,NULL),
       (now() - interval '1 day 2 minutes' + interval '99 seconds','sa2','va','event','/contact/',     NULL,'mobile','Safari','iOS','SA','Riyadh', 'whatsapp',NULL,NULL,NULL,NULL,NULL),
       (now() - interval '1 day',                                  'sa2','va','event','/contact/',     NULL,'mobile','Safari','iOS','SA','Riyadh', 'enquiry_sent',NULL,NULL,NULL,NULL,'{"form":"contact"}'),

       (now() - interval '120 seconds','sb1','vb','pageview','/',                     NULL,'desktop','Chrome','macOS',NULL,NULL, NULL,NULL,NULL,NULL,NULL,NULL),
       (now() - interval '116 seconds','sb1','vb','leave','/',                        NULL,'desktop','Chrome','macOS',NULL,NULL, NULL,NULL,NULL,NULL,4,'{"scroll":30}'),
       (now() - interval '100 seconds','sb1','vb','pageview','/blog/live/index.html', NULL,'desktop','Chrome','macOS',NULL,NULL, NULL,NULL,NULL,NULL,NULL,NULL),
       (now() - interval '70 seconds', 'sb1','vb','leave','/blog/live/index.html',    NULL,'desktop','Chrome','macOS',NULL,NULL, NULL,NULL,NULL,NULL,30,'{"scroll":40}'),
       (now() - interval '60 seconds', 'sb1','vb','event','/blog/live/index.html',    NULL,'desktop','Chrome','macOS',NULL,NULL, 'mailto:hello@example.com',NULL,NULL,NULL,NULL,NULL)`
  );
  await rdb.query(
    `INSERT INTO enquiries (name,email,message,source,status,"utmSource","utmMedium","refHost","createdAt") VALUES
       ('ليلى','layla@example.com','أريد استشارة مجانية','contact','new','linkedin','social','linkedin.com', now() - interval '1 day'),
       ('Omar','omar@example.com','شكرًا','contact','replied',NULL,NULL,'', now() - interval '2 hours'),
       ('قديم','old@example.com','رسالة قديمة','contact','read',NULL,NULL,NULL, now() - interval '20 days')`
  );
  await rdb.query(
    `INSERT INTO newsletter_subscribers (email,name,source,"confirmedAt","createdAt")
     VALUES ('reader@example.com','قارئة','blog-subscribe', now(), now() - interval '3 hours')`
  );
  await rdb.query(`INSERT INTO linkedin_posts ("externalId",text) VALUES ('sha:seed','منشور جديد')`);
  await rdb.query(
    `INSERT INTO error_logs (fingerprint, message, path) VALUES ($1,'boom','/admin')`,
    ["e".repeat(64)]
  );
  await rdb.query(
    `INSERT INTO testimonials ("quoteAr","authorName","isVisible","pendingReview","submittedAt")
     VALUES ('توصية تنتظر المراجعة','منتظرة', FALSE, TRUE, now() - interval '1 hour')`
  );
  assert(today !== yesterday, "the two seeded days fell on the same local date");
  const { rows: [c] } = await rdb.query(
    `SELECT count(*)::int AS n, count(DISTINCT type)::int AS types, count(DISTINCT session_id)::int AS s FROM events`
  );
  assert(c.n === 13 && c.types === 3 && c.s === 4, show(c));
});

const ov = {};
await check("analytics.overview over 0, 1, 7, 30 and 365 days: numbers, gap-filled series, previous period", async () => {
  for (const days of [0, 1, 7, 30, 365]) {
    const o = await call("analytics.overview", { days });
    ov[days] = o;
    const w = `overview(${days})`;
    assert(o.range.days === days && o.range.tz === TZ, `${w}.range = ${show(o.range)}`);
    assert(isIso(o.range.from) && isIso(o.range.to), `${w}.range dates = ${show(o.range)}`);
    allNumbers(o.totals, `${w}.totals`);
    for (const k of ["engagedRate", "bounceRate", "conversionRate"]) {
      assert(o.totals[k] >= 0 && o.totals[k] <= 1, `${w}.totals.${k} = ${o.totals[k]} is not a 0..1 share`);
    }
    assert(o.totals.newVisitors + o.totals.returningVisitors === o.totals.visitors,
      `${w}: new + returning ≠ visitors (${show(o.totals)})`);
    rows(o.series, ["views", "visitors", "sessions"], `${w}.series`);
    const week = days > 180;
    assert(o.range.bucket === (week ? "week" : "day"), `${w}.bucket = ${o.range.bucket}`);
    gapFilled(o.series, week ? 7 : 1, `${w}.series`);
    assert(sum(o.series, "views") === o.totals.pageViews,
      `${w}: series views sum ${sum(o.series, "views")} ≠ totals ${o.totals.pageViews}`);
    if (days === 0) assert(o.previous === null, `${w}.previous should be null`);
    else allNumbers(o.previous, `${w}.previous`);
    if (!week) assert(o.series[o.series.length - 1].d === today, `${w} does not end today (${today})`);
  }

  // Exact figures for the seeded week.
  const t = ov[7].totals;
  assert(ov[7].series.length === 7, `7-day series has ${ov[7].series.length} points`);
  assert(t.pageViews === 4 && t.visitors === 2 && t.sessions === 2, `7d totals ${show(t)}`);
  assert(t.newVisitors === 1 && t.returningVisitors === 1, `va came back, vb is new: ${show(t)}`);
  assert(t.engagedSessions === 2 && t.bounceRate === 0, `both visits read two pages: ${show(t)}`);
  assert(t.avgSessionSec === 65, `avg of 95s and 34s should round to 65, got ${t.avgSessionSec}`);
  assert(t.ctaClicks === 2, `whatsapp + the old mailto click = 2, got ${t.ctaClicks}`);
  assert(t.enquiries === 2 && t.signups === 1, `7d conversions ${show(t)}`);
  const byDay = Object.fromEntries(ov[7].series.map((p) => [p.d, p.views]));
  assert(byDay[today] === 2 && byDay[yesterday] === 2, `views by day ${show(byDay)}`);
  assert(ov[7].series.filter((p) => p.views === 0).length === 5, "the five quiet days are not zero-filled");
  const p = ov[7].previous;
  assert(p.pageViews === 1 && p.visitors === 1 && p.bounceRate === 1, `previous week ${show(p)}`);

  const span = (await rdb.query(
    `SELECT (date_trunc('day', now() AT TIME ZONE '${TZ}')::date
             - date_trunc('day', min(ts) AT TIME ZONE '${TZ}')::date) + 1 AS n FROM events`
  )).rows[0].n;
  assert(ov[0].series.length === span, `since-the-start series has ${ov[0].series.length} points, want ${span}`);
  assert(ov[0].totals.pageViews === 6 && ov[0].totals.visitors === 3, `all-time ${show(ov[0].totals)}`);
  assert(ov[0].totals.returningVisitors === 1, `all-time returning = visitors with 2+ visits: ${show(ov[0].totals)}`);
  assert(ov[1].series.length === 1 && ov[1].totals.pageViews === 2, `today ${show(ov[1])}`);
});

await check("analytics.breakdowns: normalised pages, arrivals by channel, places in Arabic, utm", async () => {
  for (const days of [0, 7, 30]) {
    const b = await call("analytics.breakdowns", { days });
    const w = `breakdowns(${days})`;
    rows(b.pages, ["views", "visitors", "avgSec"], `${w}.pages`);
    rows(b.entryPages, ["sessions"], `${w}.entryPages`);
    rows(b.channels, ["sessions"], `${w}.channels`);
    rows(b.referrers, ["sessions"], `${w}.referrers`);
    rows(b.countries, ["visitors"], `${w}.countries`);
    rows(b.cities, ["visitors"], `${w}.cities`);
    rows(b.devices, ["sessions"], `${w}.devices`);
    rows(b.browsers, ["sessions"], `${w}.browsers`);
    rows(b.os, ["sessions"], `${w}.os`);
    rows(b.utm, ["sessions", "visitors"], `${w}.utm`);
    numbers(b, ["unknownLocationVisitors"], w);
    const allowed = ["direct", "search", "social", "referral", "email", "campaign"];
    for (const c of b.channels) assert(allowed.includes(c.k) && c.label, `${w} channel ${show(c)}`);
    assert(sum(b.channels, "sessions") === ov[days].totals.sessions,
      `${w}: channel sessions ${sum(b.channels, "sessions")} ≠ sessions ${ov[days].totals.sessions}`);
    assert(sum(b.entryPages, "sessions") === ov[days].totals.sessions, `${w}: entry pages do not add up to sessions`);
    for (const pg of b.pages) {
      assert(!/index\.html?$/.test(pg.path), `${w}: un-normalised path ${pg.path}`);
      assert(typeof pg.label === "string" && pg.label, `${w}: page ${pg.path} has no label`);
    }
  }
  const b = await call("analytics.breakdowns", { days: 7 });
  const art = b.pages.find((p) => p.path === "/blog/live/");
  assert(art && art.views === 2 && art.visitors === 2, `the article folds its two addresses: ${show(b.pages)}`);
  assert(art.label === "مقال منشور", `article label = ${art.label}`);
  assert(art.avgSec === 63, `avg of 95s and 30s should round to 63, got ${art.avgSec}`);
  assert(b.channels.some((c) => c.k === "direct" && c.sessions === 1), `no direct arrival: ${show(b.channels)}`);
  assert(b.referrers.length === 1 && b.referrers[0].host === "linkedin.com", `referrers ${show(b.referrers)}`);
  assert(b.countries.length === 1 && b.countries[0].k !== "SA" && b.countries[0].visitors === 1,
    `the SA code should become its Arabic name: ${show(b.countries)}`);
  assert(b.unknownLocationVisitors === 1, `vb has no location: ${b.unknownLocationVisitors}`);
  assert(b.devices.find((d) => d.k === "mobile")?.label === "جوال", `device labels ${show(b.devices)}`);
  assert(b.utm.length === 1 && b.utm[0].source === "linkedin" && b.utm[0].medium === "social"
    && b.utm[0].campaign === "launch" && b.utm[0].sessions === 1, `utm ${show(b.utm)}`);

  const all = await call("analytics.breakdowns", { days: 0 });
  assert(all.countries.length === 2 && !all.countries.some((c) => c.k === "Jordan"),
    `an old English country name should merge into Arabic: ${show(all.countries)}`);
});

await check("analytics.conversions: funnel counts people, old href clicks fold into names", async () => {
  for (const days of [0, 7]) {
    const c = await call("analytics.conversions", { days });
    const w = `conversions(${days})`;
    allNumbers(c.funnel, `${w}.funnel`);
    rows(c.events, ["n", "people"], `${w}.events`);
    rows(c.enquiriesBySource, ["n"], `${w}.enquiriesBySource`);
    assert(sum(c.enquiriesBySource, "n") === c.funnel.enquiries, `${w}: sources do not add up to enquiries`);
    assert(!c.events.some((e) => /^mailto:|^tel:/.test(e.k)), `${w}: href-style names leaked ${show(c.events)}`);
  }
  const c = await call("analytics.conversions", { days: 7 });
  const f = c.funnel;
  assert(f.visitors === 2 && f.contactPageVisitors === 1 && f.ctaClicks === 2, `funnel ${show(f)}`);
  assert(f.enquiries === 2 && f.replied === 1 && f.signups === 1, `funnel ${show(f)}`);
  const ev = Object.fromEntries(c.events.map((e) => [e.k, e]));
  assert(ev.email?.label === "ضغطة البريد" && ev.email.n === 1, `mailto → email: ${show(c.events)}`);
  assert(ev.whatsapp?.label === "ضغطة واتساب" && ev.enquiry_sent?.label === "رسالة أُرسلت", show(c.events));
});

await check("analytics.live: who is here in the last five minutes, on which page", async () => {
  const l = await call("analytics.live", {});
  numbers(l, ["now"], "live");
  rows(l.pages, ["visitors"], "live.pages");
  assert(l.now === 1 && l.pages[0]?.path === "/blog/live/", `live ${show(l)}`);
  const l2 = await call("analytics.live"); // the shell may send no body at all
  assert(l2.now === 1, "live with no input");
});

await check("analytics.sessions: newest first, typed rows, paging", async () => {
  for (const days of [0, 7]) {
    const s = await call("analytics.sessions", { days });
    numbers(s, ["total", "page", "pageSize"], `sessions(${days})`);
    rows(s.items, ["pages", "durationSec"], `sessions(${days}).items`);
    for (const it of s.items) {
      assert(isIso(it.startedAt), `startedAt ${it.startedAt}`);
      for (const k of ["sessionId", "entryPage", "entryLabel", "channel", "device", "browser", "os", "location"]) {
        assert(typeof it[k] === "string", `sessions item.${k} = ${show(it[k])}`);
      }
      assert(typeof it.converted === "boolean", "converted is not a boolean");
    }
  }
  const s = await call("analytics.sessions", { days: 7, page: 1 });
  assert(s.total === 2 && s.pageSize === 20 && s.items.length === 2, `sessions ${show(s)}`);
  assert(s.items[0].sessionId === "sb1" && s.items[0].entryPage === "/" && s.items[0].referrer === null,
    `newest first: ${show(s.items[0])}`);
  const a = s.items[1];
  assert(a.sessionId === "sa2" && a.converted === true && a.referrer === "linkedin.com" && a.pages === 2,
    `the LinkedIn visit: ${show(a)}`);
  assert(a.durationSec >= 95, `durationSec ${a.durationSec}`);
  const p2 = await call("analytics.sessions", { days: 7, page: 2 });
  assert(p2.items.length === 0 && p2.total === 2 && p2.page === 2, `page 2 ${show(p2)}`);
  const all = await call("analytics.sessions", { days: 0 });
  assert(all.total === 4, `all-time sessions ${all.total}`);
});

await check("analytics.articlePerformance: one row per article, read-through as a 0..1 share", async () => {
  for (const days of [0, 7]) {
    const a = await call("analytics.articlePerformance", { days });
    rows(a.items, ["views", "readers", "avgSeconds"], `articlePerformance(${days})`);
    for (const it of a.items) {
      assert(it.readThrough === null || (isNum(it.readThrough) && it.readThrough >= 0 && it.readThrough <= 1),
        `readThrough ${show(it.readThrough)}`);
    }
  }
  const { items } = await call("analytics.articlePerformance", { days: 7 });
  assert(items.length === 1, `expected one article, got ${show(items)}`);
  const it = items[0];
  assert(it.slug === "live" && it.title === "مقال منشور", show(it));
  assert(it.views === 2 && it.readers === 2 && it.avgSeconds === 63, show(it));
  assert(it.readThrough === 0.5, `one of two reads reached 75%: ${it.readThrough}`);
});

await check("analytics inputs are validated", async () => {
  for (const bad of [{ days: -1 }, { days: 1.5 }, { days: "7" }]) {
    let rejected = false;
    try {
      await call("analytics.overview", bad);
    } catch {
      rejected = true;
    }
    assert(rejected, `overview accepted ${JSON.stringify(bad)}`);
  }
});

await check("dashboard.summary: badge counts only, drafts exclude scheduled", async () => {
  const s = await call("dashboard.summary", {});
  numbers(s, ["published", "drafts", "scheduled", "linkedinNew",
    "enquiriesAwaiting", "enquiriesTotal", "openErrors", "pendingRecommendations"], "dashboard.summary");
  assert(s.published === 1 && s.drafts === 1 && s.scheduled === 1, `articles ${show(s)}`);
  assert(s.enquiriesAwaiting === 2 && s.enquiriesTotal === 3, `enquiries ${show(s)}`);
  assert(s.linkedinNew === 1 && s.openErrors === 1 && s.pendingRecommendations === 1, show(s));
  // Polled every minute: it must not carry the traffic scan or the lists.
  for (const gone of ["views30d", "visitors30d", "series", "recentEnquiries", "scheduledArticles"]) {
    assert(!(gone in s), `dashboard.summary still returns ${gone}`);
  }
  const { rows: [left] } = await rdb.query(`SELECT status FROM articles WHERE slug = 'sched-a'`);
  assert(left.status === "draft", "reading the summary published a scheduled article");
});

await check("publish.status: every saved row counts until a publish is recorded", async () => {
  const s = await call("publish.status", {});
  assert(s.lastPublishedAt === null, `no run yet, got ${s.lastPublishedAt}`);
  allNumbers(s.breakdown, "publish.status.breakdown");
  numbers(s, ["pendingChanges"], "publish.status");
  assert(s.pendingChanges === sum(Object.entries(s.breakdown).map(([, v]) => ({ v })), "v"),
    `pendingChanges ≠ sum of breakdown ${show(s)}`);
  assert(s.breakdown.articles === 1, `only the article the site shows counts: ${show(s.breakdown)}`);
  assert(s.breakdown.testimonials === 0, "testimonials go live without a publish");
});

await check("publish.status after a publish: later edits count, drafts and dry runs do not", async () => {
  await rdb.query(`SELECT pg_sleep(0.01)`);
  const { rows: [run] } = await rdb.query(
    `INSERT INTO publish_runs ("commit", articles, overrides, "byUser") VALUES ('abc123', 1, 2, $1)
     RETURNING "createdAt"`,
    [rOwner.id]
  );
  await rdb.query(`SELECT pg_sleep(0.01)`);
  const clean = await call("publish.status", {});
  assert(clean.lastPublishedAt === run.createdAt.toISOString(), `lastPublishedAt ${clean.lastPublishedAt}`);
  assert(clean.pendingChanges === 0, `nothing changed since the publish: ${show(clean)}`);

  await rdb.query(`UPDATE articles SET "excerptAr" = 'مقتطف جديد' WHERE slug = 'live'`);
  await rdb.query(`UPDATE articles SET "excerptAr" = 'مسودة' WHERE slug = 'draft-a'`);
  await rdb.query(`INSERT INTO publish_runs ("commit") VALUES (NULL)`); // a dry or failed run
  const dirty = await call("publish.status", {});
  assert(dirty.lastPublishedAt === clean.lastPublishedAt, "a run without a commit moved lastPublishedAt");
  assert(dirty.breakdown.articles === 1 && dirty.pendingChanges === 1, `after one edit: ${show(dirty)}`);
});

await check("dashboard.home: every part loads, the week matches the analytics screen", async () => {
  const h = await call("dashboard.home", {});
  assert(Array.isArray(h.failed) && h.failed.length === 0, `failed parts: ${show(h.failed)}`);
  assert(isIso(h.generatedAt), "generatedAt");
  numbers(h.waiting, ["enquiriesAwaiting", "pendingRecommendations", "linkedinNew", "drafts", "scheduled"], "home.waiting");
  assert(h.waiting.enquiriesAwaiting === 2 && h.waiting.drafts === 1 && h.waiting.scheduled === 1, show(h.waiting));
  assert(h.waiting.linkedinNew === 1 && h.waiting.pendingRecommendations === 1, show(h.waiting));
  assert(isIso(h.waiting.oldestAwaitingAt) && isIso(h.waiting.nextScheduledAt), show(h.waiting));
  allNumbers(h.week.current, "home.week.current");
  allNumbers(h.week.previous, "home.week.previous");
  rows(h.week.series, ["views", "visitors", "sessions"], "home.week.series");
  assert(h.week.series.length === 7, `week series has ${h.week.series.length} days`);
  gapFilled(h.week.series, 1, "home.week.series");
  assert(h.week.to === today && h.week.series[6].d === today, `week ends ${h.week.to}, not ${today}`);
  assert(h.week.current.views === ov[7].totals.pageViews,
    `home says ${h.week.current.views} views this week, «الزيارات» says ${ov[7].totals.pageViews}`);
  assert(h.week.current.sessions === 2 && h.week.current.enquiries === 2, show(h.week.current));
  assert(h.week.previous.views === 1, `previous week ${show(h.week.previous)}`);
  assert(sum(h.week.series, "views") === h.week.current.views, "week series does not add up");
  assert(h.topArticle?.slug === "live" && h.topArticle.title === "مقال منشور" && h.topArticle.views === 2,
    `top article ${show(h.topArticle)}`);
  numbers(h, ["openErrors"], "home");
  assert(h.openErrors === 1, "openErrors");
  assert(h.publish && isNum(h.publish.pendingChanges), `publish state ${show(h.publish)}`);
  assert(h.recentEnquiries.length === 3 && !("email" in h.recentEnquiries[0]), "recent enquiries carry an email");
  assert(h.recentEnquiries.every((e) => isIso(e.createdAt)), "recent enquiry dates");
  assert(h.scheduledArticles.length === 1 && isIso(h.scheduledArticles[0].scheduledAt), show(h.scheduledArticles));
  const kinds = new Set(h.activity.map((a) => a.kind));
  for (const k of ["enquiry", "subscriber", "publish"]) assert(kinds.has(k), `activity has no ${k}: ${show(h.activity)}`);
  const pub = h.activity.find((a) => a.kind === "publish");
  allNumbers({ articles: pub.meta.articles, overrides: pub.meta.overrides }, "home.activity.publish.meta");
  assert(h.activity.every((a) => isIso(a.at)), "activity dates");
  for (let i = 1; i < h.activity.length; i++) {
    assert(h.activity[i - 1].at >= h.activity[i].at, "activity is not newest first");
  }

  const lean = await call("dashboard.home", { withPublish: false });
  assert(lean.publish === null && lean.failed.length === 0, "withPublish:false");
});

await check("search.query: finds each kind, ignores one letter, escapes LIKE wildcards", async () => {
  const sections = new Set(["articles", "enquiries", "newsletter", "services", "testimonials", "pageText"]);
  const expect = async (q, kind) => {
    const { items } = await call("search.query", { q });
    assert(Array.isArray(items), `search(${q}) items`);
    for (const it of items) {
      assert(sections.has(it.section), `search(${q}) section ${it.section}`);
      assert(typeof it.title === "string" && typeof it.sub === "string", `search(${q}) ${show(it)}`);
      assert(typeof it.id === "number" || typeof it.id === "string", `search(${q}) id ${show(it.id)}`);
    }
    if (kind) assert(items.some((i) => i.kind === kind), `search(${q}) found no ${kind}: ${show(items)}`);
    return items;
  };
  await expect("مقال منشور", "article");
  await expect("ليلى", "enquiry");
  await expect("قارئة", "subscriber");
  await expect("رحيق", "page");
  const one = await expect("م");
  assert(one.length === 0, "a one-letter query should return nothing");
  const wild = await expect("%_%");
  assert(!wild.some((i) => i.kind === "article"), `"%_%" matched every article: ${show(wild)}`);
});

/* Google Search Console, end to end, with Google itself played by a stub:
   no request leaves the machine. The stub checks what a real Google would:
   the JWT is signed by the uploaded key, and each call carries its token. */
const { generateKeyPairSync, createVerify } = await import("node:crypto");
const { urlsForFiles, pingForCommit } = await import("../lib/searchPing.ts");

const { privateKey: saPem, publicKey: saPub } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});
const SA_EMAIL = "dashboard@raheeq-site.iam.gserviceaccount.com";
const saKey = JSON.stringify({
  type: "service_account",
  project_id: "raheeq-site",
  private_key_id: "kid1",
  private_key: saPem,
  client_email: SA_EMAIL,
});

const fake = {
  sites: [],
  sitesError: null,
  calls: [],
  submitted: 0,
  indexNow: [],
};
const realFetch = globalThis.fetch;
const reply = (status, body) =>
  new Response(body === undefined ? "" : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

globalThis.fetch = async (input, init = {}) => {
  const url = typeof input === "string" ? input : input.url;
  const method = (init.method || "GET").toUpperCase();
  fake.calls.push(`${method} ${url}`);
  const auth = init.headers?.Authorization;

  if (url === "https://oauth2.googleapis.com/token") {
    const assertion = new URLSearchParams(init.body).get("assertion") || "";
    const [h, c, sig] = assertion.split(".");
    const ok = createVerify("RSA-SHA256").update(`${h}.${c}`).verify(saPub, Buffer.from(sig, "base64url"));
    const claims = JSON.parse(Buffer.from(c, "base64url").toString());
    if (!ok || claims.iss !== SA_EMAIL || !String(claims.scope).includes("webmasters")) {
      return reply(400, { error: "invalid_grant", error_description: "Invalid JWT Signature." });
    }
    return reply(200, { access_token: "tok-1", expires_in: 3600, token_type: "Bearer" });
  }
  if (url.startsWith("https://www.googleapis.com/") || url.startsWith("https://searchconsole.googleapis.com/")) {
    if (auth !== "Bearer tok-1") return reply(401, { error: { code: 401, message: "no token" } });
  }
  if (url === "https://www.googleapis.com/webmasters/v3/sites") {
    if (fake.sitesError) return reply(fake.sitesError.status, fake.sitesError.body);
    return reply(200, { siteEntry: fake.sites });
  }
  if (url.includes("/searchAnalytics/query")) {
    const b = JSON.parse(init.body);
    const dims = b.dimensions || [];
    const base = { clicks: 4, impressions: 200, ctr: 0.02, position: 7.5 };
    if (!dims.length) {
      const prev = b.startDate < "2000" ? base : b.endDate < new Date(Date.now() - 20 * DAY).toISOString().slice(0, 10);
      return reply(200, { rows: [prev ? { clicks: 2, impressions: 120, ctr: 2 / 120, position: 9.1 } : base] });
    }
    if (dims[0] === "date") {
      // Two days only: the handler must fill the other 26.
      return reply(200, { rows: [{ keys: [b.startDate], ...base }, { keys: [b.endDate], clicks: 1, impressions: 50, ctr: 0.02, position: 8 }] });
    }
    if (dims[0] === "query") return reply(200, { rows: [{ keys: ["كاتبة محتوى"], ...base }] });
    if (dims[0] === "page") return reply(200, { rows: [{ keys: ["https://raheeqkanjo.com/about/"], ...base }, { keys: ["https://raheeqkanjo.com/blog/live/"], ...base }] });
    if (dims[0] === "country") return reply(200, { rows: [{ keys: ["sau"], ...base }] });
    if (dims[0] === "device") return reply(200, { rows: [{ keys: ["MOBILE"], ...base }] });
    return reply(200, {});
  }
  if (url.endsWith("/sitemaps") && method === "GET") {
    return reply(200, {
      sitemap: [{
        path: "https://raheeqkanjo.com/sitemap.xml", lastSubmitted: "2026-11-21T10:00:00Z", lastDownloaded: "2026-12-10T10:00:00Z",
        isPending: false, errors: "0", warnings: "1", contents: [{ type: "web", submitted: "16" }],
      }],
    });
  }
  if (url.includes("/sitemaps/") && method === "PUT") {
    fake.submitted++;
    return new Response(null, { status: 204 });
  }
  if (url === "https://searchconsole.googleapis.com/v1/urlInspection/index:inspect") {
    const b = JSON.parse(init.body);
    const known = b.inspectionUrl !== "https://raheeqkanjo.com/blog/new/";
    return reply(200, {
      inspectionResult: {
        inspectionResultLink: "https://search.google.com/search-console/inspect?x=1",
        indexStatusResult: known
          ? { verdict: "PASS", coverageState: "Submitted and indexed", lastCrawlTime: "2026-12-01T08:00:00Z" }
          : { verdict: "NEUTRAL", coverageState: "URL is unknown to Google" },
        richResultsResult: known ? { detectedItems: [{ richResultType: "Breadcrumbs" }, { richResultType: "Breadcrumbs" }] } : undefined,
      },
    });
  }
  if (url === "https://raheeqkanjo.com/sitemap.xml") {
    return new Response(
      `<?xml version="1.0"?><urlset><url><loc>https://raheeqkanjo.com/</loc></url><url><loc>https://raheeqkanjo.com/about/</loc></url><url><loc>https://raheeqkanjo.com/blog/new/</loc></url></urlset>`,
      { status: 200 }
    );
  }
  if (url.startsWith("https://api.github.com/repos/") && url.includes("/commits/")) {
    return reply(200, {
      files: [
        { filename: "docs/blog/new/index.html", status: "added" },
        { filename: "docs/blog/index.html", status: "modified" },
        { filename: "docs/sitemap.xml", status: "modified" },
        { filename: "docs/404/index.html", status: "modified" },
      ],
    });
  }
  if (url === "https://api.indexnow.org/indexnow") {
    fake.indexNow.push(JSON.parse(init.body));
    return new Response(null, { status: 202 });
  }
  throw new Error(`unexpected request in the Google stub: ${method} ${url}`);
};

await check("google.status before any key: not linked, IndexNow ready, no notices yet", async () => {
  const s = await call("google.status");
  assert(s.linked === false && s.connected === false && s.clientEmail === null, show(s));
  assert(s.indexNow === true, "the IndexNow key file in public/ was not found");
  assert(Array.isArray(s.pings) && s.pings.length === 0, show(s.pings));
  assert(/search-console\/users\?resource_id=/.test(s.usersUrl), s.usersUrl);
});

await check("google.connect refuses an OAuth client file and a random JSON, and stores nothing", async () => {
  const refused = async (key, pattern) => {
    let msg = "";
    try {
      await call("google.connect", { key });
    } catch (e) {
      msg = e.message;
    }
    assert(pattern.test(msg), `expected ${pattern} for ${key.slice(0, 40)}, got: ${msg}`);
  };
  await refused(JSON.stringify({ web: { client_id: "x" } }), /OAuth/);
  await refused(JSON.stringify({ hello: 1 }), /Google Cloud/);
  await refused("not json", /Google Cloud/);
  const { rows } = await rdb.query(`SELECT count(*)::int AS n FROM google_link`);
  assert(rows[0].n === 0, "a refused key was stored");
});

await check("google.connect: a good key that cannot see the site yet is saved, with the fix to make", async () => {
  fake.sites = [{ siteUrl: "https://other.example/", permissionLevel: "siteOwner" }];
  const s = await call("google.connect", { key: saKey });
  assert(s.linked === true && s.connected === false, show(s));
  assert(s.problem === "no_property" && /Search Console/.test(s.problemMessage) && /Full/.test(s.problemMessage), show(s));
  assert(s.clientEmail === SA_EMAIL && s.projectId === "raheeq-site", show(s));
  assert(!("privateKey" in s) && !JSON.stringify(s).includes("PRIVATE KEY"), "the status leaked the private key");
});

await check("google.recheck after she adds it: the domain property wins, Full can submit", async () => {
  fake.sites = [
    { siteUrl: "https://raheeqkanjo.com/", permissionLevel: "siteFullUser" },
    { siteUrl: "sc-domain:raheeqkanjo.com", permissionLevel: "siteFullUser" },
    { siteUrl: "https://www.raheeqkanjo.com/", permissionLevel: "siteUnverifiedUser" },
  ];
  const s = await call("google.recheck");
  assert(s.connected === true && s.siteUrl === "sc-domain:raheeqkanjo.com", show(s));
  assert(s.canSubmit === true && s.problem === null, show(s));
});

await check("google.report: numbers, a 28-day gap-filled series, named pages, kept for six hours", async () => {
  const r = await call("google.report");
  numbers(r.totals, ["clicks", "impressions", "ctr", "position"], "totals");
  numbers(r.previous, ["clicks", "impressions", "ctr"], "previous");
  assert(r.series.length === 28, `series has ${r.series.length} days`);
  gapFilled(r.series, 1, "google series");
  assert(r.series.filter((p) => p.impressions > 0).length === 2, "missing days were not zero-filled");
  assert(r.queries[0].query === "كاتبة محتوى", show(r.queries));
  assert(r.pageNames["https://raheeqkanjo.com/about/"]?.ar, `about page has no name: ${show(r.pageNames)}`);
  assert(r.pageNames["https://raheeqkanjo.com/blog/live/"]?.ar === "مقال منشور", show(r.pageNames));
  assert(r.countries[0].code === "sau" && r.devices[0].device === "mobile", show([r.countries, r.devices]));
  assert(r.sitemaps[0].submitted === 16 && r.sitemaps[0].warnings === 1, show(r.sitemaps));
  assert(r.stale === false && isIso(new Date(r.fetchedAt).toISOString()), show(r.fetchedAt));
  const before = fake.calls.length;
  const again = await call("google.report");
  assert(fake.calls.length === before, "the second report within six hours asked Google again");
  assert(again.totals.clicks === r.totals.clicks, "the kept report differs");
});

await check("google.pages: every sitemap URL inspected, verdicts and rich results, kept for a day", async () => {
  const r = await call("google.pages");
  assert(r.pages.length === 3, show(r.pages));
  const unknown = r.pages.find((p) => p.url.endsWith("/blog/new/"));
  assert(unknown.verdict === "NEUTRAL" && unknown.coverage === "URL is unknown to Google", show(unknown));
  const about = r.pages.find((p) => p.url.endsWith("/about/"));
  assert(about.verdict === "PASS" && about.rich.length === 1 && about.rich[0] === "Breadcrumbs", show(about));
  const before = fake.calls.length;
  await call("google.pages");
  assert(fake.calls.length === before, "the second page check within a day asked Google again");
});

await check("google.submitSitemap asks Google to read the sitemap and records it", async () => {
  const s = await call("google.submitSitemap");
  assert(fake.submitted === 1, `PUT sitemap calls: ${fake.submitted}`);
  assert(s.pings[0].engine === "google" && s.pings[0].ok === true, show(s.pings));
});

await check("searchPing: changed files become the public pages to announce", async () => {
  const urls = urlsForFiles([
    { filename: "docs/index.html" },
    { filename: "docs/blog/new/index.html" },
    { filename: "docs/404/index.html" },
    { filename: "docs/recommend/index.html" },
    { filename: "docs/blog/p/index.html" },
    { filename: "docs/sitemap.xml" },
    { filename: "docs/blog/new/cover.webp" },
  ]);
  assert(JSON.stringify(urls) === JSON.stringify(["https://raheeqkanjo.com/", "https://raheeqkanjo.com/blog/new/"]), show(urls));
  const texts = urlsForFiles([{ filename: "docs/site-content.json" }]);
  assert(texts.includes("https://raheeqkanjo.com/about/") && texts.includes("https://raheeqkanjo.com/"), show(texts));
});

await check("pingForCommit: IndexNow gets the changed pages, Google re-reads the sitemap, both recorded", async () => {
  const token = process.env.GITHUB_TOKEN;
  process.env.GITHUB_TOKEN = "test-token";
  try {
    await pingForCommit("abc1234def");
  } finally {
    if (token === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = token;
  }
  const sent = fake.indexNow.at(-1);
  assert(sent && sent.host === "raheeqkanjo.com" && /^[0-9a-f]{32}$/.test(sent.key), show(sent));
  assert(sent.keyLocation === `https://raheeqkanjo.com/${sent.key}.txt`, sent.keyLocation);
  assert(
    JSON.stringify(sent.urlList) === JSON.stringify(["https://raheeqkanjo.com/blog/new/", "https://raheeqkanjo.com/blog/"]),
    show(sent.urlList)
  );
  assert(fake.submitted === 2, `sitemap PUTs: ${fake.submitted}`);
  const { rows } = await rdb.query(`SELECT engine, ok, urls, "commit" FROM search_pings ORDER BY id DESC LIMIT 2`);
  assert(rows.some((r) => r.engine === "indexnow" && r.ok && r.urls === 2 && r.commit === "abc1234def"), show(rows));
  assert(rows.some((r) => r.engine === "google" && r.ok), show(rows));
});

await check("google.pages: visits answered from the kept list never use up the check limit", async () => {
  // Opening the screen again and again is answered from the list kept for a day.
  let before = fake.calls.length;
  for (let i = 0; i < 10; i++) await call("google.pages");
  assert(fake.calls.length === before, "a visit asked Google although the list was kept");
  // Checks that do go to Google: one was spent above, five more fit in six.
  for (let i = 0; i < 5; i++) await call("google.pages", { refresh: true });
  assert(fake.calls.length > before, "a refresh did not ask Google");
  before = fake.calls.length;
  const capped = await call("google.pages", { refresh: true });
  assert(fake.calls.length === before, "a seventh check within ten minutes asked Google again");
  assert(capped.pages.length === 3 && capped.stale === false, `the spent limit should show the kept list: ${show(capped)}`);
});

await check("search notices: queued, sent once when two servers ask, a dead server's claim taken over", async () => {
  const { sendDueNotices, pingDueAt, scheduleSearchPing } = await import("../lib/searchPing.ts");
  await rdb.query(`DELETE FROM search_ping_queue`);
  await rdb.query(
    `INSERT INTO search_ping_queue ("commit", "dueAt", "claimedAt") VALUES
       ('aaa1111', now() - interval '1 minute', NULL),
       ('bbb2222', now() + interval '3 minutes', NULL),
       ('ccc3333', now() - interval '25 minutes', now() - interval '20 minutes')`
  );
  const due = await pingDueAt();
  assert(isIso(due) && Date.parse(due) < Date.now(), `next notice: ${due}`);
  const sent = [];
  const send = async (c) => {
    sent.push(c);
  };
  const [a, b] = await Promise.all([sendDueNotices(send), sendDueNotices(send)]);
  assert(a + b === 2 && sent.sort().join() === "aaa1111,ccc3333", `sent ${a}+${b}: ${show(sent)}`);
  const left = (await rdb.query(`SELECT "commit" FROM search_ping_queue`)).rows.map((r) => r.commit);
  assert(left.join() === "bbb2222", `still queued: ${show(left)}`);
  // Claimed a minute ago by a server that is still sending it: left alone.
  await rdb.query(`UPDATE search_ping_queue SET "dueAt" = now() - interval '2 minutes', "claimedAt" = now() - interval '1 minute'`);
  assert((await sendDueNotices(send)) === 0, "took over a notice another server is still sending");
  await rdb.query(`DELETE FROM search_ping_queue`);
  assert((await pingDueAt()) === null, "a next-notice time with nothing queued");
  // Off the production server nothing is queued: a laptop must not announce pages.
  scheduleSearchPing("ddd4444");
  await new Promise((r) => setTimeout(r, 50));
  const { rows } = await rdb.query(`SELECT count(*)::int AS n FROM search_ping_queue`);
  assert(rows[0].n === 0, "a notice was queued outside production");
});

await check("Google turning the API off or dropping the access shows the fix, not stale numbers", async () => {
  fake.sitesError = {
    status: 403,
    body: { error: { code: 403, status: "PERMISSION_DENIED", message: "Google Search Console API has not been used in project 123 before or it is disabled.", details: [{ reason: "SERVICE_DISABLED" }] } },
  };
  let s = await call("google.recheck");
  assert(s.connected === false && s.problem === "api_off", show(s));
  assert(s.apiUrl.includes("project=raheeq-site"), s.apiUrl);
  fake.sitesError = null;
  fake.sites = [];
  s = await call("google.recheck");
  assert(s.problem === "no_property" && s.siteUrl === null, show(s));
  let msg = "";
  try {
    await call("google.report");
  } catch (e) {
    msg = e.message;
  }
  assert(/Search Console/.test(msg) && /Full/.test(msg), `report without access should explain the fix, got: ${msg}`);
});

await check("a saved key that cannot see the site yet is asked about again on its own, hourly after a day", async () => {
  const { recheckWaitingLink } = await import("../lib/google.ts");
  // The test above has just asked: too soon to ask again.
  let before = fake.calls.length;
  assert((await recheckWaitingLink()) === false && fake.calls.length === before, "asked Google again within ten minutes");
  // Eleven minutes on, in the first day: asked again, and still not let in.
  assert((await recheckWaitingLink(Date.now() + 11 * 60_000)) === true, "did not ask again after eleven minutes");
  let s = await call("google.status");
  assert(s.problem === "no_property" && s.connected === false, show(s));
  // Two days after the key was saved: hourly, so half an hour is too soon.
  await rdb.query(`UPDATE google_link SET "connectedAt" = now() - interval '2 days', "checkedAt" = now() - interval '30 minutes'`);
  before = fake.calls.length;
  assert((await recheckWaitingLink()) === false && fake.calls.length === before, "asked again within the hour, two days on");
  // Search Console lets the account in: the next check connects the dashboard with nobody pressing anything.
  await rdb.query(`UPDATE google_link SET "checkedAt" = now() - interval '61 minutes'`);
  fake.sites = [{ siteUrl: "https://raheeqkanjo.com/", permissionLevel: "siteFullUser" }];
  assert((await recheckWaitingLink()) === true, "did not ask again after an hour");
  s = await call("google.status");
  assert(s.connected === true && s.siteUrl === "https://raheeqkanjo.com/" && s.problem === null, show(s));
  // Working: nothing to ask, however long it has been.
  assert((await recheckWaitingLink(Date.now() + 3 * 3600_000)) === false, "asked again about a working connection");
  // Restricted: asked again, and an upgrade to Full is picked up.
  await rdb.query(`UPDATE google_link SET problem = 'restricted', permission = 'siteRestrictedUser', "connectedAt" = now(), "checkedAt" = now() - interval '11 minutes'`);
  assert((await recheckWaitingLink()) === true, "did not ask again about a Restricted account");
  s = await call("google.status");
  assert(s.connected === true && s.problem === null && s.canSubmit === true, show(s));
  // A key Google refused is left alone: only a new key fixes that.
  await rdb.query(`UPDATE google_link SET problem = 'key_refused', "siteUrl" = NULL, permission = NULL, "checkedAt" = now() - interval '3 hours'`);
  before = fake.calls.length;
  assert((await recheckWaitingLink()) === false && fake.calls.length === before, "kept asking about a refused key");
});

await check("google.disconnect deletes the key and everything kept from Google", async () => {
  const s = await call("google.disconnect");
  assert(s.linked === false, show(s));
  const { rows } = await rdb.query(
    `SELECT (SELECT count(*) FROM google_link)::int AS l, (SELECT count(*) FROM google_cache)::int AS c`
  );
  assert(rows[0].l === 0 && rows[0].c === 0, show(rows[0]));
});

/* ------------------------------------------------------------ email alerts */

console.log("\nemail alerts (lib/notify.ts, a stand-in for the Google script)");

const { flushNotices } = await import("../lib/notify.ts");

const HOOK = "https://script.google.com/macros/s/AKfycbTestDeployment0123456789abcdef/exec";
const hook = { posts: [], mode: "ok", to: "raheeqkanjo@gmail.com" };
const sent = () => hook.posts.filter((p) => p.items).flatMap((p) => p.items);
const googleFetch = globalThis.fetch;
globalThis.fetch = async (input, init = {}) => {
  const url = typeof input === "string" ? input : input.url;
  if (!url.startsWith("https://script.google.com/")) return googleFetch(input, init);
  const body = JSON.parse(init.body);
  hook.posts.push(body);
  if (hook.mode === "html") return new Response("<!doctype html><title>Sign in</title>", { status: 200 });
  if (hook.mode === "down") throw new TypeError("fetch failed");
  if (hook.mode === "refuse") return reply(200, { ok: false, error: "hourly limit reached" });
  return reply(200, { ok: true, to: hook.to });
};
const queue = async () =>
  (await rdb.query(`SELECT kind, "refId", attempts, "sentAt", "gaveUpAt", "claimedAt", "nextAt" FROM notify_queue ORDER BY id`)).rows;
const newMessage = (name, extra = {}) =>
  rdb.query(
    `INSERT INTO enquiries (name, email, phone, "serviceInterest", message, source, "createdAt")
     VALUES ($1, $2, $3, $4, $5, $6, COALESCE($7::timestamptz, now())) RETURNING id`,
    [name, extra.email ?? `${name.toLowerCase()}@example.com`, extra.phone ?? null, extra.service ?? null,
     extra.message ?? `رسالة من ${name}`, extra.source ?? "contact-form", extra.at ?? null]
  );

await check("alerts: nothing is queued while no script is connected", async () => {
  await rdb.query(`DELETE FROM notify_queue`);
  await newMessage("Before");
  assert((await queue()).length === 0, "queued before anything was connected");
  const s = await call("notify.status");
  assert(s.connected === false && s.recipient === null, show(s));
  assert(s.kinds.enquiry && s.kinds.recommendation && s.kinds.subscriber, show(s.kinds));
});

await check("notify.connect refuses anything but an Apps Script web app address, before fetching it", async () => {
  for (const bad of [
    "https://evil.example/macros/s/AKfycbTestDeployment0123456789abcdef/exec",
    "http://script.google.com/macros/s/AKfycbTestDeployment0123456789abcdef/exec",
    "https://script.google.com/macros/s/short/exec",
    "https://script.google.com/macros/s/AKfycbTestDeployment0123456789abcdef/dev",
    "https://script.google.com.evil.example/macros/s/AKfycbTestDeployment0123456789abcdef/exec",
  ]) {
    let threw = false;
    try {
      await call("notify.connect", { url: bad });
    } catch {
      threw = true;
    }
    assert(threw, `accepted ${bad}`);
  }
  assert(hook.posts.length === 0, `fetched ${hook.posts.length} time(s)`);
});

await check("notify.connect keeps nothing when the address answers with a web page", async () => {
  hook.mode = "html";
  let msg = "";
  try {
    await call("notify.connect", { url: HOOK });
  } catch (e) {
    msg = e.message;
  }
  assert(/exec|Anyone|أي شخص/.test(msg), `message: ${msg}`);
  const s = await call("notify.status");
  assert(s.connected === false, show(s));
  assert(hook.posts.length === 1 && hook.posts[0].ping === true && hook.posts[0].v === 1, show(hook.posts));
  hook.mode = "ok";
});

await check("notify.connect asks the script where it sends, saves it, and never shows the address again", async () => {
  hook.posts.length = 0;
  const s = await call("notify.connect", { url: HOOK });
  assert(s.connected === true && s.recipient === "raheeqkanjo@gmail.com", show(s));
  assert(hook.posts.length === 1 && hook.posts[0].ping === true, "the ping was not the only call");
  assert(!JSON.stringify(s).includes("script.google.com"), "status hands out the script address");
  assert(!JSON.stringify(await call("notify.status")).includes("script.google.com"), "status hands out the script address");
  assert((await queue()).length === 0, "the message from before connecting was queued");
});

await check("alerts: a message, a recommendation and a blog signup are each sent at once with their own fields", async () => {
  hook.posts.length = 0;
  await newMessage("Sara", { phone: "+963 900 000 000", service: "كتابة محتوى", message: "مرحبًا، أريد مقالات للموقع." });
  // A recommendation through the contact endpoint: turned into a draft by 018.
  await newMessage("Lina2", { source: "recommendation", service: "Founder", message: "توصية حقيقية بما يكفي من الطول" });
  await rdb.query(
    `INSERT INTO newsletter_subscribers (email, name, source, "confirmedAt") VALUES ('new-reader@example.com', NULL, 'blog-subscribe', now())`
  );
  // Quiet: someone already on the list signs up again, an address she adds
  // herself, a testimonial she writes herself, and a message brought in from
  // the old file with its old date.
  await rdb.query(
    `INSERT INTO newsletter_subscribers (email, name, source, "confirmedAt") VALUES ('new-reader@example.com', NULL, 'blog-subscribe', now())
     ON CONFLICT (email) DO UPDATE SET "isActive" = TRUE WHERE newsletter_subscribers."unsubscribedAt" IS NULL`
  );
  await rdb.query(`INSERT INTO newsletter_subscribers (email, source) VALUES ('added@example.com', 'admin')`);
  await rdb.query(`INSERT INTO testimonials ("quoteAr","authorName","isVisible") VALUES ('نص', 'Her own', TRUE)`);
  await newMessage("Legacy", { at: "2025-01-02T10:00:00Z" });
  const q = await queue();
  assert(q.map((r) => r.kind).join(",") === "enquiry,recommendation,subscriber", `queued ${q.map((r) => r.kind)}`);

  const n = await flushNotices();
  assert(n === 3, `sent ${n}`);
  assert(hook.posts.length === 3 && hook.posts.every((p) => p.items.length === 1 && p.v === 1), "not three separate emails");
  const [m, r, sub] = sent();
  assert(m.kind === "enquiry" && m.name === "Sara" && m.email === "sara@example.com" && m.phone === "+963 900 000 000"
    && m.topic === "كتابة محتوى" && m.text === "مرحبًا، أريد مقالات للموقع." && isIso(m.at), show(m));
  assert(r.kind === "recommendation" && r.name === "Lina2" && r.email === "lina2@example.com" && r.topic === "Founder"
    && r.text === "توصية حقيقية بما يكفي من الطول", show(r));
  assert(sub.kind === "subscriber" && sub.email === "new-reader@example.com" && sub.name === "new-reader@example.com" && sub.text === null, show(sub));
  assert((await queue()).every((x) => x.sentAt && !x.claimedAt), "not marked sent");
  const s = await call("notify.status");
  assert(isIso(s.lastSentAt) && s.waiting === 0 && s.failed === 0 && s.sentWeek === 3 && s.lastProblem === null, show(s));
  assert((await flushNotices()) === 0 && hook.posts.length === 3, "sent again");
});

await check("alerts: one that fails is kept, retried later, and its problem shown until one gets through", async () => {
  await rdb.query(`DELETE FROM notify_queue`);
  hook.posts.length = 0;
  hook.mode = "down";
  await newMessage("Omar");
  assert((await flushNotices()) === 0, "counted as sent");
  let [row] = await queue();
  assert(row.attempts === 1 && !row.sentAt && !row.claimedAt && !row.gaveUpAt, show(row));
  const wait = new Date(row.nextAt).getTime() - Date.now();
  assert(wait > 60_000 && wait < 180_000, `retry in ${wait} ms`);
  let s = await call("notify.status");
  assert(s.lastProblem === "unreachable" && isIso(s.lastErrorAt) && s.waiting === 1, show(s));
  // Not due yet: nothing is posted.
  await flushNotices();
  assert(hook.posts.length === 1, "retried before it was due");
  // The script answers again.
  hook.mode = "ok";
  await rdb.query(`UPDATE notify_queue SET "nextAt" = now() - interval '1 second'`);
  assert((await flushNotices()) === 1, "not sent on the retry");
  [row] = await queue();
  assert(row.sentAt && row.attempts === 1, show(row));
  s = await call("notify.status");
  assert(s.lastProblem === null && s.lastError === null && s.waiting === 0, show(s));
});

await check("alerts: the script's own refusal is shown in its words, and a day of failures is given up", async () => {
  await rdb.query(`DELETE FROM notify_queue`);
  hook.mode = "refuse";
  await newMessage("Huda");
  await flushNotices();
  let s = await call("notify.status");
  assert(s.lastProblem === "refused" && s.lastError === "hourly limit reached", show(s));
  await rdb.query(`UPDATE notify_queue SET "createdAt" = now() - interval '25 hours', "nextAt" = now() - interval '1 second', attempts = 9`);
  await flushNotices();
  const [row] = await queue();
  assert(row.gaveUpAt && !row.sentAt && row.attempts === 10, show(row));
  s = await call("notify.status");
  assert(s.failed === 1 && s.waiting === 0, show(s));
  hook.mode = "ok";
  const before = hook.posts.length;
  await rdb.query(`UPDATE notify_queue SET "nextAt" = now() - interval '1 second'`);
  assert((await flushNotices()) === 0 && hook.posts.length === before, "a given-up alert was sent");
});

await check("alerts: more than three at once go as one email, each sent once even with two senders", async () => {
  await rdb.query(`DELETE FROM notify_queue`);
  hook.mode = "down";
  for (const name of ["A1", "A2", "A3", "A4", "A5"]) await newMessage(name);
  await flushNotices();
  hook.mode = "ok";
  hook.posts.length = 0;
  await rdb.query(`UPDATE notify_queue SET "nextAt" = now() - interval '1 second'`);
  const [a, b] = await Promise.all([flushNotices(), flushNotices()]);
  assert(a + b === 5, `sent ${a} + ${b}`);
  assert(hook.posts.length === 1 && hook.posts[0].items.length === 5, `posts: ${hook.posts.map((p) => p.items.length)}`);
  assert(hook.posts[0].items.map((i) => i.name).join() === "A1,A2,A3,A4,A5", "out of order");
});

await check("alerts: a message deleted before its alert went out is never announced", async () => {
  await rdb.query(`DELETE FROM notify_queue`);
  hook.mode = "down";
  const { rows: [m] } = await newMessage("Spam");
  await flushNotices();
  hook.mode = "ok";
  hook.posts.length = 0;
  await rdb.query(`DELETE FROM enquiries WHERE id = $1`, [m.id]);
  await rdb.query(`UPDATE notify_queue SET "nextAt" = now() - interval '1 second'`);
  assert((await flushNotices()) === 0 && hook.posts.length === 0, "announced a deleted message");
  assert((await queue()).length === 0, "the row stayed");
});

await check("alerts: a recommendation sent again is announced again; one already approved is not", async () => {
  await rdb.query(`DELETE FROM notify_queue`);
  hook.posts.length = 0;
  await rdb.query(recInsert, ["نص التوصية الأولى بطول كافٍ", "Nour", "Editor", null, "nour@example.com", null]);
  const { rows: [t1] } = await rdb.query(`SELECT id FROM testimonials WHERE "authorName" = 'Nour'`);
  await flushNotices();
  // The same person sends it again before she reviews it (the route's UPDATE).
  await rdb.query(
    `UPDATE testimonials SET "quoteAr" = $2, "submittedAt" = now() + interval '1 second' WHERE id = $1`,
    [t1.id, "نص التوصية بعد التعديل"]
  );
  await flushNotices();
  assert(hook.posts.length === 2 && sent()[1].text === "نص التوصية بعد التعديل", show(sent()));
  // Approved, then edited by her: nothing.
  await rdb.query(recApprove, [t1.id]);
  await rdb.query(`UPDATE testimonials SET "submittedAt" = now() + interval '2 seconds' WHERE id = $1`, [t1.id]);
  assert((await queue()).length === 2, "an approved one queued an alert");
});

await check("notify.kinds: a kind switched off drops what was waiting and stops new ones", async () => {
  await rdb.query(`DELETE FROM notify_queue`);
  hook.mode = "down";
  await newMessage("Waiting");
  await flushNotices();
  const s = await call("notify.kinds", { enquiry: false, recommendation: true, subscriber: true });
  assert(s.kinds.enquiry === false && s.kinds.subscriber === true, show(s.kinds));
  assert((await queue()).length === 0, "the waiting message alert survived");
  await newMessage("Off");
  await rdb.query(`INSERT INTO newsletter_subscribers (email, source) VALUES ('second@example.com', 'blog-subscribe')`);
  const q = await queue();
  assert(q.length === 1 && q[0].kind === "subscriber", show(q));
  await call("notify.kinds", { enquiry: true, recommendation: true, subscriber: true });
  hook.mode = "ok";
});

await check("notify.test sends one test email; a broken script is reported in words, not a stack", async () => {
  hook.posts.length = 0;
  let s = await call("notify.test");
  assert(hook.posts.length === 1 && hook.posts[0].test === true && !hook.posts[0].items, show(hook.posts));
  assert(isIso(s.lastSentAt), show(s));
  hook.mode = "html";
  let msg = "";
  try {
    await call("notify.test");
  } catch (e) {
    msg = e.message;
  }
  assert(/exec|Anyone|أي شخص/.test(msg), `message: ${msg}`);
  s = await call("notify.status");
  assert(s.lastProblem === "not_script", show(s));
  hook.mode = "ok";
});

await check("notify.disconnect forgets the script and what was waiting; nothing queues after", async () => {
  hook.mode = "down";
  await newMessage("Last");
  await flushNotices();
  const s = await call("notify.disconnect");
  assert(s.connected === false && s.recipient === null && s.waiting === 0, show(s));
  const { rows: [st] } = await rdb.query(`SELECT "hookUrl", recipient FROM notify_settings`);
  assert(st.hookUrl === null && st.recipient === null, show(st));
  await newMessage("After");
  const q = await queue();
  assert(q.every((r) => r.sentAt || r.gaveUpAt), show(q));
  assert((await flushNotices()) === 0, "sent with nothing connected");
  hook.mode = "ok";
});

globalThis.fetch = googleFetch;
globalThis.fetch = realFetch;

await rdb.close();

/* ----------------------------------------------------------------- report */

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) {
  for (const f of failures) console.log(`  - ${f.name}: ${f.error}`);
  process.exit(1);
}
console.log("schema and queries verified against a real Postgres.\n");
