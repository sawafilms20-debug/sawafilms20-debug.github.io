import { z } from "zod";
import { adminProcedure, errors, pageSlice, type Router } from "../core";
import { dbq, one, tx } from "@/lib/db";
import { tr } from "@/lib/i18nServer";

/* The blog.

   Two rules the public side depends on and this router has to keep true:
   - A published article is `status = 'published' AND publishedAt <= now()`.
     Status alone is not enough once scheduling exists.
   - A draft is invisible without an admin session. Guessing a slug must not
     be enough to read unpublished writing. */

const slugRx = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const articleInput = {
  // Built at import: tr() records the pair and the route translates it on the way out.
  slug: z
    .string()
    .trim()
    .min(1)
    .max(255)
    .regex(
      slugRx,
      tr(
        "الرابط يقبل حروفًا لاتينية صغيرة وأرقامًا وشرطات فقط.",
        "The link takes lowercase Latin letters, numbers and hyphens only."
      )
    ),
  titleAr: z.string().trim().min(1).max(500),
  titleEn: z.string().trim().max(500).nullable().optional(),
  excerptAr: z.string().max(2000).nullable().optional(),
  excerptEn: z.string().max(2000).nullable().optional(),
  bodyAr: z.string().max(200000),
  bodyEn: z.string().max(200000).nullable().optional(),
  coverImage: z.string().max(500).nullable().optional(),
  category: z.string().max(100).nullable().optional(),
  tags: z.array(z.string().max(60)).max(20).optional(),
  status: z.enum(["draft", "published"]).optional(),
  publishedAt: z.string().datetime().nullable().optional(),
  scheduledAt: z.string().datetime().nullable().optional(),
};

const COLS = `id, slug, "titleAr", "titleEn", "excerptAr", "excerptEn", "bodyAr", "bodyEn",
  "coverImage", category, tags, "readingMinutes", status, "publishedAt", "scheduledAt",
  "authorId", "createdAt", "updatedAt",
  /* Whether the public site serves a page at this slug right now. Neither the
     status nor the dates can say it: an article taken down and switched back
     to «منشور» keeps its old publishedAt but has no page until a publish. */
  EXISTS (SELECT 1 FROM site_articles s WHERE s.slug = articles.slug) AS "onSite"`;

const LIST_COLS = `a.id, a.slug, a."titleAr", a."titleEn", a."excerptAr", a."coverImage",
  a.category, a.tags, a."readingMinutes", a.status, a."publishedAt", a."scheduledAt",
  a."createdAt", a."updatedAt",
  /* Where the words came from. A post imported from LinkedIn is her social
     writing, not an article yet — the list uses this to refuse to publish one
     that has never been opened. */
  EXISTS (SELECT 1 FROM linkedin_posts lp WHERE lp."articleId" = a.id) AS "fromLinkedIn",
  EXISTS (SELECT 1 FROM site_articles s WHERE s.slug = a.slug) AS "onSite"`;

export function readingMinutes(text: string): number {
  const words = (text || "").trim().match(/[\p{L}\p{N}]+/gu)?.length || 0;
  return Math.max(1, Math.round(words / 180));
}

/** Promotes anything whose scheduled time has arrived, and queues it for the
 *  scheduler. This only flips the row: the site itself changes when a publish
 *  commits it, which the scheduler in instrumentation.ts does for the queued
 *  articles alone (autoPublishDue in lib/publish.ts). Also called before
 *  dashboard reads, so the lists are right even between ticks.
 *
 *  The queue is what tells "her schedule said so" apart from "she switched it
 *  to «منشور» herself" once both rows look the same; only the first is put on
 *  the site without her. publishedAt keeps an earlier date on purpose (see
 *  update), so it cannot be what the scheduler goes by. */
export async function promoteScheduled(): Promise<number> {
  const rows = await dbq<{ id: number }>(
    `WITH promoted AS (
       UPDATE articles
          SET status = 'published',
              "publishedAt" = COALESCE("publishedAt", "scheduledAt"),
              "scheduledAt" = NULL
        WHERE "scheduledAt" IS NOT NULL
          AND "scheduledAt" <= now()
          AND status <> 'published'
        RETURNING id
     )
     INSERT INTO autopublish_queue ("articleId")
     SELECT id FROM promoted
     ON CONFLICT ("articleId") DO UPDATE SET "queuedAt" = EXCLUDED."queuedAt"
     RETURNING "articleId" AS id`
  );
  return rows.length;
}

/* Deleting an article made from a LinkedIn post hands the post back to the
   queue. The foreign key only nulls articleId; left at 'converted', the post
   would sit under «تحوّلت إلى مقالات» with nothing to open and convert()
   refusing it, so she could never make it into an article again. */
async function deleteArticles(ids: number[]): Promise<number> {
  return tx(async (c) => {
    await c.query(
      `UPDATE linkedin_posts SET status = 'new' WHERE "articleId" = ANY($1::int[])`,
      [ids]
    );
    const { rowCount } = await c.query(`DELETE FROM articles WHERE id = ANY($1::int[])`, [ids]);
    return rowCount ?? 0;
  });
}

export const articlesRouter: Router = {
  list: adminProcedure({
    input: z.object({
      status: z.enum(["draft", "published", "scheduled", "all"]).optional().default("all"),
      search: z.string().max(200).optional(),
      page: z.number().int().min(1).optional().default(1),
      perPage: z.number().int().min(1).max(100).optional().default(20),
    }),
    handler: async (input) => {
      await promoteScheduled();
      const { limit, offset, page, perPage } = pageSlice(input);
      const where: string[] = [];
      const params: unknown[] = [];
      if (input.status === "draft") where.push(`a.status = 'draft' AND a."scheduledAt" IS NULL`);
      else if (input.status === "published") where.push(`a.status = 'published'`);
      else if (input.status === "scheduled") where.push(`a."scheduledAt" IS NOT NULL`);
      if (input.search) {
        params.push(`%${input.search}%`);
        where.push(`(a."titleAr" ILIKE $${params.length} OR a."titleEn" ILIKE $${params.length}
                     OR a.slug ILIKE $${params.length})`);
      }
      const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
      const items = await dbq(
        `SELECT ${LIST_COLS} FROM articles a ${clause}
          ORDER BY COALESCE(a."publishedAt", a."scheduledAt", a."createdAt") DESC, a.id DESC
          LIMIT ${limit} OFFSET ${offset}`,
        params
      );
      const total = await one<{ n: string }>(
        `SELECT count(*)::text AS n FROM articles a ${clause}`,
        params
      );
      return { items, total: Number(total?.n || 0), page, perPage };
    },
  }),

  get: adminProcedure({
    input: z.object({ id: z.number().int().positive() }),
    handler: async ({ id }) => {
      const row = await one(`SELECT ${COLS} FROM articles WHERE id = $1`, [id]);
      if (!row) throw errors.notFound(tr("المقال غير موجود.", "Article not found."));
      return row;
    },
  }),

  create: adminProcedure({
    input: z.object(articleInput),
    handler: async (input, ctx) => {
      const clash = await one(`SELECT id FROM articles WHERE slug = $1`, [input.slug]);
      if (clash) throw errors.conflict(tr("هذا الرابط مستخدم في مقال آخر.", "Another article already uses this link."));
      const publishedAt =
        input.status === "published" ? input.publishedAt || new Date().toISOString() : input.publishedAt ?? null;
      const row = await one(
        `INSERT INTO articles
           (slug, "titleAr", "titleEn", "excerptAr", "excerptEn", "bodyAr", "bodyEn",
            "coverImage", category, tags, "readingMinutes", status, "publishedAt",
            "scheduledAt", "authorId")
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
         RETURNING ${COLS}`,
        [
          input.slug,
          input.titleAr,
          input.titleEn ?? null,
          input.excerptAr ?? null,
          input.excerptEn ?? null,
          input.bodyAr,
          input.bodyEn ?? null,
          input.coverImage ?? null,
          input.category ?? null,
          JSON.stringify(input.tags ?? []),
          readingMinutes(input.bodyAr),
          input.status ?? "draft",
          publishedAt,
          input.scheduledAt ?? null,
          ctx.admin.id,
        ]
      );
      return row;
    },
  }),

  update: adminProcedure({
    input: z.object({
      id: z.number().int().positive(),
      ...Object.fromEntries(
        Object.entries(articleInput).map(([k, v]) => [k, (v as z.ZodTypeAny).optional()])
      ),
    }),
    handler: async (input) => {
      const data = input as Record<string, unknown> & { id: number };
      const current = await one<{ slug: string; status: string; publishedAt: string | null }>(
        `SELECT slug, status, "publishedAt" FROM articles WHERE id = $1`,
        [data.id]
      );
      if (!current) throw errors.notFound(tr("المقال غير موجود.", "Article not found."));

      if (typeof data.slug === "string" && data.slug !== current.slug) {
        const clash = await one(`SELECT id FROM articles WHERE slug = $1 AND id <> $2`, [
          data.slug,
          data.id,
        ]);
        if (clash) throw errors.conflict(tr("هذا الرابط مستخدم في مقال آخر.", "Another article already uses this link."));
      }

      const sets: string[] = [];
      const params: unknown[] = [data.id];
      const push = (col: string, value: unknown) => {
        params.push(value);
        sets.push(`"${col}" = $${params.length}`);
      };

      for (const key of Object.keys(articleInput)) {
        if (data[key] === undefined) continue;
        if (key === "tags") push("tags", JSON.stringify(data.tags ?? []));
        else push(key, data[key] ?? null);
      }
      if (typeof data.bodyAr === "string") push("readingMinutes", readingMinutes(data.bodyAr));

      // Publishing for the first time stamps the date; unpublishing keeps it,
      // so re-publishing does not silently move the article to the top.
      if (data.status === "published" && !current.publishedAt && data.publishedAt === undefined) {
        push("publishedAt", new Date().toISOString());
      }
      if (data.status === "published" && data.scheduledAt === undefined) {
        push("scheduledAt", null);
      }
      if (!sets.length) throw errors.badRequest(tr("لا يوجد ما يُحفَظ.", "There is nothing to save."));

      const row = await one(
        `UPDATE articles SET ${sets.join(", ")} WHERE id = $1 RETURNING ${COLS}`,
        params
      );
      return row;
    },
  }),

  delete: adminProcedure({
    input: z.object({ id: z.number().int().positive() }),
    handler: async ({ id }) => {
      const deleted = await deleteArticles([id]);
      if (!deleted) throw errors.notFound(tr("المقال غير موجود.", "Article not found."));
      return { ok: true };
    },
  }),

  bulkStatus: adminProcedure({
    input: z.object({
      ids: z.array(z.number().int().positive()).min(1).max(200),
      status: z.enum(["draft", "published"]),
    }),
    handler: async ({ ids, status }) => {
      const rows = await dbq<{ id: number }>(
        // $2 is cast explicitly: used both as a value and inside a comparison,
        // Postgres otherwise refuses to deduce one type for the parameter.
        `UPDATE articles
            SET status = $2::text,
                "publishedAt" = CASE
                  WHEN $2::text = 'published' AND "publishedAt" IS NULL THEN now()
                  ELSE "publishedAt" END,
                "scheduledAt" = CASE WHEN $2::text = 'published' THEN NULL ELSE "scheduledAt" END
          WHERE id = ANY($1::int[])
          RETURNING id`,
        [ids, status]
      );
      return { updated: rows.length };
    },
  }),

  bulkDelete: adminProcedure({
    input: z.object({ ids: z.array(z.number().int().positive()).min(1).max(200) }),
    handler: async ({ ids }) => ({ deleted: await deleteArticles(ids) }),
  }),

  duplicate: adminProcedure({
    input: z.object({ id: z.number().int().positive() }),
    handler: async ({ id }, ctx) => {
      const src = await one<Record<string, unknown>>(
        `SELECT ${COLS} FROM articles WHERE id = $1`,
        [id]
      );
      if (!src) throw errors.notFound(tr("المقال غير موجود.", "Article not found."));
      let slug = `${src.slug}-copy`;
      for (let i = 2; await one(`SELECT id FROM articles WHERE slug = $1`, [slug]); i++) {
        slug = `${src.slug}-copy-${i}`;
      }
      const row = await one(
        `INSERT INTO articles
           (slug, "titleAr", "titleEn", "excerptAr", "excerptEn", "bodyAr", "bodyEn",
            "coverImage", category, tags, "readingMinutes", status, "authorId")
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'draft',$12)
         RETURNING ${COLS}`,
        [
          slug,
          `${src.titleAr} (نسخة)`,
          src.titleEn ?? null,
          src.excerptAr ?? null,
          src.excerptEn ?? null,
          src.bodyAr ?? "",
          src.bodyEn ?? null,
          src.coverImage ?? null,
          src.category ?? null,
          JSON.stringify(src.tags ?? []),
          src.readingMinutes ?? null,
          ctx.admin.id,
        ]
      );
      return row;
    },
  }),

  slugAvailable: adminProcedure({
    input: z.object({ slug: z.string().max(255), exceptId: z.number().int().optional() }),
    handler: async ({ slug, exceptId }) => {
      if (!slugRx.test(slug)) return { available: false, reason: "format" as const };
      const row = await one(
        `SELECT id FROM articles WHERE slug = $1 AND ($2::int IS NULL OR id <> $2::int)`,
        [slug, exceptId ?? null]
      );
      return { available: !row, reason: row ? ("taken" as const) : null };
    },
  }),
};
