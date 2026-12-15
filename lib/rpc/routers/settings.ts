import { z } from "zod";
import { adminProcedure, errors, ownerProcedure, type Router } from "../core";
import { dbq, one } from "@/lib/db";
import { PAGES } from "@/lib/pageRegistry";
import { hashPassword, listAdmins, destroyAllSessions } from "@/lib/auth";
import { tr } from "@/lib/i18nServer";

/* SEO, global site settings, and the admin roster. */

const seoCols = `id, "pageKey", "metaTitleAr", "metaTitleEn", "metaDescriptionAr",
  "metaDescriptionEn", "ogImage", "noIndex", "updatedAt"`;

/** The only page keys the SEO editor offers. Every one of these is read by a
 *  real page at publish time — an editor that accepts a key nothing consumes
 *  shows a success message and changes nothing. */
export const SEO_PAGE_KEYS = PAGES.map((p) => p.key);

export const seoRouter: Router = {
  list: adminProcedure({
    input: z.object({}).optional(),
    handler: async () => {
      const rows = await dbq<Record<string, unknown>>(
        `SELECT ${seoCols} FROM seo_settings ORDER BY "pageKey"`
      );
      const byKey = new Map(rows.map((r) => [r.pageKey as string, r]));
      return {
        items: PAGES.map((p) => ({
          pageKey: p.key,
          label: p.label,
          labelEn: p.labelEn,
          route: p.route,
          row: byKey.get(p.key) ?? null,
        })),
      };
    },
  }),

  get: adminProcedure({
    input: z.object({ pageKey: z.string().max(100) }),
    handler: async ({ pageKey }) => {
      if (!SEO_PAGE_KEYS.includes(pageKey)) throw errors.badRequest(tr("صفحة غير معروفة.", "Unknown page."));
      return (
        (await one(`SELECT ${seoCols} FROM seo_settings WHERE "pageKey" = $1`, [pageKey])) ?? null
      );
    },
  }),

  upsert: adminProcedure({
    input: z.object({
      pageKey: z.string().max(100),
      metaTitleAr: z.string().max(200).nullable().optional(),
      metaTitleEn: z.string().max(200).nullable().optional(),
      metaDescriptionAr: z.string().max(2000).nullable().optional(),
      metaDescriptionEn: z.string().max(2000).nullable().optional(),
      ogImage: z.string().max(500).nullable().optional(),
      noIndex: z.boolean().optional(),
    }),
    handler: async (input) => {
      if (!SEO_PAGE_KEYS.includes(input.pageKey)) {
        throw errors.badRequest(tr("صفحة غير معروفة.", "Unknown page."));
      }
      const row = await one(
        `INSERT INTO seo_settings
           ("pageKey","metaTitleAr","metaTitleEn","metaDescriptionAr","metaDescriptionEn","ogImage","noIndex")
         VALUES ($1,$2,$3,$4,$5,$6,COALESCE($7, FALSE))
         ON CONFLICT ("pageKey") DO UPDATE SET
           "metaTitleAr" = EXCLUDED."metaTitleAr",
           "metaTitleEn" = EXCLUDED."metaTitleEn",
           "metaDescriptionAr" = EXCLUDED."metaDescriptionAr",
           "metaDescriptionEn" = EXCLUDED."metaDescriptionEn",
           "ogImage" = EXCLUDED."ogImage",
           "noIndex" = EXCLUDED."noIndex"
         RETURNING ${seoCols}`,
        [
          input.pageKey,
          input.metaTitleAr ?? null,
          input.metaTitleEn ?? null,
          input.metaDescriptionAr ?? null,
          input.metaDescriptionEn ?? null,
          input.ogImage ?? null,
          input.noIndex ?? false,
        ]
      );
      return row;
    },
  }),
};

/* ------------------------------------------------------------ site settings */

/* Every key here is READ by something: `targets` names the elements the
   published overlay rewrites, and `ogImage` is consumed by the publish step as
   the fallback share image. A setting with no consumer is a control that
   reports success and changes nothing, which is the one thing this screen must
   never do — so there is no "WhatsApp number" here, because the site does not
   show one anywhere.

   `label`/`hint` are the dashboard's Arabic, `labelEn`/`hintEn` its English. */
export type SiteSettingSpec = {
  key: string;
  label: string;
  labelEn: string;
  type: "text" | "image" | "url";
  hint?: string;
  hintEn?: string;
  /** Selector + how to apply it, on every page. Empty when consumed elsewhere. */
  targets: { selector: string; type: "text" | "image" | "url"; prefix?: string }[];
};

export const SITE_SETTING_KEYS: SiteSettingSpec[] = [
  {
    key: "logo",
    label: "الشعار",
    labelEn: "Logo",
    type: "image",
    hint: "يظهر في أعلى كل صفحة وفي التذييل.",
    hintEn: "Shown at the top of every page and in the footer.",
    targets: [
      { selector: "nav .mark img", type: "image" },
      { selector: ".foot-logo", type: "image" },
    ],
  },
  {
    key: "contactEmail",
    label: "البريد الإلكتروني",
    labelEn: "Email",
    type: "text",
    hint: "وجهة أيقونة البريد في التذييل.",
    hintEn: "Where the email icon in the footer leads.",
    targets: [
      { selector: '.foot-social a[href^="mailto:"]', type: "url", prefix: "mailto:" },
    ],
  },
  {
    key: "linkedinUrl",
    label: "رابط LinkedIn",
    labelEn: "LinkedIn link",
    type: "url",
    targets: [{ selector: '.foot-social a[href*="linkedin.com"]', type: "url" }],
  },
  {
    key: "footerTagline",
    label: "سطر التعريف في التذييل",
    labelEn: "Footer tagline",
    type: "text",
    targets: [{ selector: ".foot-tag", type: "text" }],
  },
  {
    key: "footerLine",
    label: "الجملة الختامية في التذييل",
    labelEn: "Footer closing line",
    type: "text",
    targets: [{ selector: ".foot-line", type: "text" }],
  },
  {
    key: "ogImage",
    label: "صورة المشاركة الافتراضية",
    labelEn: "Default share image",
    type: "image",
    hint: "تُستخدم لأي صفحة لم تُحدَّد لها صورة مشاركة خاصة.",
    hintEn: "Used for any page that has no share image of its own.",
    targets: [],
  },
];

export const siteSettingsRouter: Router = {
  list: adminProcedure({
    input: z.object({}).optional(),
    handler: async () => {
      const rows = await dbq<{ settingKey: string; settingValue: string | null; settingType: string }>(
        `SELECT "settingKey", "settingValue", "settingType" FROM site_settings`
      );
      const byKey = new Map(rows.map((r) => [r.settingKey, r]));
      return {
        items: SITE_SETTING_KEYS.map((s) => ({
          key: s.key,
          label: s.label,
          labelEn: s.labelEn,
          type: s.type,
          hint: s.hint ?? null,
          hintEn: s.hintEn ?? null,
          value: byKey.get(s.key)?.settingValue ?? null,
        })),
      };
    },
  }),

  upsert: adminProcedure({
    input: z.object({
      settingKey: z.string().max(100),
      settingValue: z.string().max(20000).nullable(),
      settingType: z.enum(["text", "image", "color", "url", "json"]).optional(),
    }),
    handler: async (input) => {
      const known = SITE_SETTING_KEYS.find((s) => s.key === input.settingKey);
      if (!known) throw errors.badRequest(tr("إعداد غير معروف.", "Unknown setting."));
      await dbq(
        `INSERT INTO site_settings ("settingKey","settingValue","settingType")
         VALUES ($1,$2,$3)
         ON CONFLICT ("settingKey") DO UPDATE
           SET "settingValue" = EXCLUDED."settingValue",
               "settingType"  = EXCLUDED."settingType"`,
        [input.settingKey, input.settingValue, input.settingType ?? known.type]
      );
      return { ok: true };
    },
  }),
};

/* ------------------------------------------------------------- admin users */

export const adminUsersRouter: Router = {
  list: ownerProcedure({
    input: z.object({}).optional(),
    handler: async () => ({ items: await listAdmins() }),
  }),

  create: ownerProcedure({
    input: z.object({
      email: z.string().trim().toLowerCase().email().max(320),
      name: z.string().trim().min(1).max(255),
      password: z.string().min(8).max(200),
      role: z.enum(["owner", "editor"]).optional().default("editor"),
    }),
    handler: async (input) => {
      const clash = await one(`SELECT id FROM admin_users WHERE email = $1`, [input.email]);
      if (clash) throw errors.conflict(tr("هذا البريد مستخدم بالفعل.", "This email is already in use."));
      const row = await one(
        `INSERT INTO admin_users (email, "passwordHash", name, role)
         VALUES ($1,$2,$3,$4)
         RETURNING id, email, name, role, "isActive", "lastLoginAt", "createdAt"`,
        [input.email, await hashPassword(input.password), input.name, input.role]
      );
      return row;
    },
  }),

  update: ownerProcedure({
    input: z.object({
      id: z.number().int().positive(),
      name: z.string().trim().min(1).max(255).optional(),
      role: z.enum(["owner", "editor"]).optional(),
      isActive: z.boolean().optional(),
      password: z.string().min(8).max(200).optional(),
    }),
    handler: async (input, ctx) => {
      if (input.id === ctx.admin.id && input.isActive === false) {
        throw errors.badRequest(tr("لا يمكنك تعطيل حسابك أنت.", "You cannot disable your own account."));
      }
      if (input.id === ctx.admin.id && input.role === "editor") {
        const owners = await one<{ n: string }>(
          `SELECT count(*)::text AS n FROM admin_users WHERE role = 'owner' AND "isActive"`
        );
        if (Number(owners?.n || 0) <= 1) {
          throw errors.badRequest(tr("لا بد من مالك واحد على الأقل.", "There must be at least one owner."));
        }
      }
      const sets: string[] = [];
      const params: unknown[] = [input.id];
      const push = (col: string, v: unknown) => {
        params.push(v);
        sets.push(`"${col}" = $${params.length}`);
      };
      if (input.name !== undefined) push("name", input.name);
      if (input.role !== undefined) push("role", input.role);
      if (input.isActive !== undefined) push("isActive", input.isActive);
      if (input.password !== undefined) push("passwordHash", await hashPassword(input.password));
      if (!sets.length) throw errors.badRequest(tr("لا يوجد ما يُحفَظ.", "There is nothing to save."));

      const row = await one(
        `UPDATE admin_users SET ${sets.join(", ")} WHERE id = $1
         RETURNING id, email, name, role, "isActive", "lastLoginAt", "createdAt"`,
        params
      );
      if (!row) throw errors.notFound();
      // A disabled account, or one whose password changed, loses access now —
      // not whenever its token happens to expire.
      if (input.isActive === false || input.password !== undefined) {
        await destroyAllSessions(input.id);
      }
      return row;
    },
  }),

  delete: ownerProcedure({
    input: z.object({ id: z.number().int().positive() }),
    handler: async ({ id }, ctx) => {
      if (id === ctx.admin.id) throw errors.badRequest(tr("لا يمكنك حذف حسابك أنت.", "You cannot delete your own account."));
      const rows = await dbq(`DELETE FROM admin_users WHERE id = $1 RETURNING id`, [id]);
      if (!rows.length) throw errors.notFound();
      return { ok: true };
    },
  }),
};
