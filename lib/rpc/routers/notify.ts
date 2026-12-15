import { z } from "zod";
import { adminProcedure, errors, ownerProcedure, type Router } from "../core";
import { tr } from "@/lib/i18nServer";
import {
  HookError,
  connectHook,
  isHookUrl,
  noticeStatus,
  removeHook,
  saveKinds,
  sendTest,
  type HookProblem,
} from "@/lib/notify";

/* «تنبيهات البريد» in Site settings: an email to her inbox whenever someone
   writes through the site. See lib/notify.ts for how it is sent. */

function problemText(kind: HookProblem, detail: string): string {
  switch (kind) {
    case "unreachable":
      return tr(
        "لم يصل الطلب إلى سكربت جوجل. جرّبي بعد قليل.",
        "The request did not reach the Google script. Try again in a moment."
      );
    case "not_script":
      return tr(
        "هذا الرابط لا يجيب كسكربت التنبيهات. تأكدي أنه رابط النشر الذي ينتهي بـ ⁦/exec⁩ وأن الوصول فيه «أي شخص».",
        "This address does not answer as the alert script. Use the deployment address ending in /exec, with access set to “Anyone”."
      );
    case "refused":
      return tr(`سكربت جوجل رفض الطلب: ${detail}`, `The Google script refused: ${detail}`);
  }
}

function asBadRequest(e: unknown): never {
  if (e instanceof HookError) throw errors.badRequest(problemText(e.kind, e.message));
  throw e;
}

export const notifyRouter: Router = {
  status: adminProcedure({
    input: z.object({}).optional(),
    handler: async () => noticeStatus(),
  }),

  /** Asks the script where it sends; saves the address only if it answers. */
  connect: ownerProcedure({
    input: z.object({ url: z.string().trim().max(400) }),
    rateLimit: { max: 10, windowMs: 10 * 60_000, scope: "notify-connect" },
    handler: async ({ url }, ctx) => {
      if (!isHookUrl(url)) {
        throw errors.badRequest(
          tr(
            "الصقي رابط تطبيق الويب كما نسخته من جوجل: يبدأ بـ ⁦https://script.google.com/macros/s/⁩ وينتهي بـ ⁦/exec⁩.",
            "Paste the web app address as Google gave it: it starts with https://script.google.com/macros/s/ and ends with /exec."
          )
        );
      }
      try {
        await connectHook(url, ctx.admin.id);
      } catch (e) {
        asBadRequest(e);
      }
      return noticeStatus();
    },
  }),

  kinds: ownerProcedure({
    input: z.object({ enquiry: z.boolean(), recommendation: z.boolean(), subscriber: z.boolean() }),
    handler: async (k) => {
      await saveKinds(k);
      return noticeStatus();
    },
  }),

  /** Sends one test email to the inbox the script sends to. */
  test: ownerProcedure({
    input: z.object({}).optional(),
    rateLimit: { max: 5, windowMs: 10 * 60_000, scope: "notify-test" },
    handler: async () => {
      const s = await noticeStatus();
      if (!s.connected) throw errors.badRequest(tr("التنبيهات غير موصولة.", "Email alerts are not connected."));
      try {
        await sendTest();
      } catch (e) {
        asBadRequest(e);
      }
      return noticeStatus();
    },
  }),

  disconnect: ownerProcedure({
    input: z.object({}).optional(),
    handler: async () => {
      await removeHook();
      return noticeStatus();
    },
  }),
};
