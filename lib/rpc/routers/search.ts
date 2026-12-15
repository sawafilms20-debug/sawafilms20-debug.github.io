import { z } from "zod";
import { adminProcedure, type Router } from "../core";
import { dbq } from "@/lib/db";
import { tr } from "@/lib/i18nServer";
import { PAGES, sectionLabel, sectionLabelEn } from "@/lib/pageRegistry";

/* The quick search (⌘K) in the dashboard. One round trip, a handful of hits
   per kind, so a name she half-remembers finds the message, the article or the
   page sentence without her knowing which screen it lives on. */

type Kind = "article" | "enquiry" | "subscriber" | "service" | "testimonial" | "page";
type Hit = {
  kind: Kind;
  id: number | string;
  title: string;
  sub: string;
  section:
    | "articles"
    | "enquiries"
    | "newsletter"
    | "services"
    | "testimonials"
    | "pageText";
};

const PER_KIND = 5;

/** ILIKE treats % and _ as wildcards; a typed "50%" should match the text "50%". */
function likePattern(q: string): string {
  return `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

function plain(s: string | null | undefined): string {
  return (s || "").replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();
}

/** A short window of text around the match, so the hit shows why it matched. */
function snippet(text: string, q: string, width = 70): string {
  const t = plain(text);
  const at = t.toLowerCase().indexOf(q.toLowerCase());
  if (at < 0 || t.length <= width) return t.slice(0, width) + (t.length > width ? "…" : "");
  const start = Math.max(0, at - Math.floor((width - q.length) / 2));
  const end = Math.min(t.length, start + width);
  return (start > 0 ? "…" : "") + t.slice(start, end) + (end < t.length ? "…" : "");
}

/* Both languages per status; tr() picks the request's when the hit is built
   (a module-level tr() would run before any request and always answer Arabic). */
const ENQUIRY_STATUS: Record<string, { ar: string; en: string }> = {
  new: { ar: "جديدة", en: "New" },
  read: { ar: "مقروءة", en: "Read" },
  replied: { ar: "تم الرد", en: "Replied" },
  archived: { ar: "مؤرشفة", en: "Archived" },
};

export const searchRouter: Router = {
  query: adminProcedure({
    input: z.object({ q: z.string().max(200) }),
    rateLimit: { max: 120, windowMs: 60_000 },
    handler: async ({ q: raw }) => {
      const q = raw.trim();
      if (q.length < 2) return { items: [] as Hit[] };
      const like = likePattern(q);

      const [articles, enquiries, subscribers, services, testimonials, overrides] =
        await Promise.all([
          dbq<{ id: number; slug: string; titleAr: string; status: string; scheduledAt: string | null }>(
            `SELECT id, slug, "titleAr", status, "scheduledAt"
               FROM articles
              WHERE "titleAr" ILIKE $1 OR slug ILIKE $1 OR "titleEn" ILIKE $1
              ORDER BY "updatedAt" DESC LIMIT ${PER_KIND}`,
            [like]
          ),
          dbq<{ id: number; name: string; email: string; message: string; status: string }>(
            `SELECT id, name, email, message, status
               FROM enquiries
              WHERE name ILIKE $1 OR email ILIKE $1 OR message ILIKE $1
              ORDER BY "createdAt" DESC LIMIT ${PER_KIND}`,
            [like]
          ),
          dbq<{ id: number; email: string; name: string | null; isActive: boolean }>(
            `SELECT id, email, name, "isActive"
               FROM newsletter_subscribers
              WHERE email ILIKE $1 OR name ILIKE $1
              ORDER BY "createdAt" DESC LIMIT ${PER_KIND}`,
            [like]
          ),
          dbq<{ id: number; titleAr: string; summaryAr: string | null }>(
            `SELECT id, "titleAr", "summaryAr"
               FROM services
              WHERE "titleAr" ILIKE $1 OR "summaryAr" ILIKE $1 OR "bodyAr" ILIKE $1
              ORDER BY "displayOrder" ASC LIMIT ${PER_KIND}`,
            [like]
          ),
          dbq<{ id: number; authorName: string; quoteAr: string }>(
            `SELECT id, "authorName", "quoteAr"
               FROM testimonials
              WHERE "authorName" ILIKE $1 OR "quoteAr" ILIKE $1 OR company ILIKE $1
              ORDER BY "displayOrder" ASC LIMIT ${PER_KIND}`,
            [like]
          ),
          dbq<{ pageKey: string; sectionKey: string; contentKey: string; valueAr: string | null }>(
            `SELECT "pageKey", "sectionKey", "contentKey", "valueAr"
               FROM page_content
              WHERE "contentType" IN ('text','richtext')`
          ),
        ]);

      const items: Hit[] = [];

      for (const a of articles) {
        const state =
          a.status === "published"
            ? tr("منشور", "Published")
            : a.scheduledAt
              ? tr("مجدول", "Scheduled")
              : tr("مسودة", "Draft");
        items.push({ kind: "article", id: a.id, title: a.titleAr, sub: state, section: "articles" });
      }
      for (const e of enquiries) {
        const status = ENQUIRY_STATUS[e.status];
        items.push({
          kind: "enquiry",
          id: e.id,
          title: e.name,
          sub: `${status ? tr(status.ar, status.en) : e.status} · ${snippet(e.message, q, 50)}`,
          section: "enquiries",
        });
      }
      for (const s of subscribers) {
        items.push({
          kind: "subscriber",
          id: s.id,
          title: s.name || s.email,
          sub: s.name
            ? s.email
            : s.isActive
              ? tr("مشترك", "Subscribed")
              : tr("ألغى الاشتراك", "Unsubscribed"),
          section: "newsletter",
        });
      }
      for (const s of services) {
        items.push({
          kind: "service",
          id: s.id,
          title: s.titleAr,
          sub: snippet(s.summaryAr || "", q, 60),
          section: "services",
        });
      }
      for (const t of testimonials) {
        items.push({
          kind: "testimonial",
          id: t.id,
          title: t.authorName,
          sub: snippet(t.quoteAr, q, 60),
          section: "testimonials",
        });
      }

      /* Page text: what the site shows now is the override when one exists,
         the registry default otherwise. Search that, not both, so an edited
         sentence is not found by its old wording. */
      const current = new Map<string, string>();
      for (const o of overrides) {
        if (o.valueAr != null && o.valueAr !== "") {
          current.set(`${o.pageKey}.${o.sectionKey}.${o.contentKey}`, o.valueAr);
        }
      }
      const needle = q.toLowerCase();
      let pageHits = 0;
      outer: for (const page of PAGES) {
        for (const entry of page.entries) {
          if (entry.contentType !== "text" && entry.contentType !== "richtext") continue;
          const id = `${page.key}.${entry.sectionKey}.${entry.contentKey}`;
          const text = plain(current.get(id) ?? entry.defaultText);
          if (
            !text.toLowerCase().includes(needle) &&
            !entry.labelAr.includes(q) &&
            !entry.labelEn.toLowerCase().includes(needle)
          ) continue;
          items.push({
            kind: "page",
            id,
            title: snippet(text, q, 60),
            sub: tr(
              `${page.label} · ${sectionLabel(entry.sectionKey)}`,
              `${page.labelEn} · ${sectionLabelEn(entry.sectionKey)}`
            ),
            section: "pageText",
          });
          if (++pageHits >= PER_KIND) break outer;
        }
      }

      return { items };
    },
  }),
};
