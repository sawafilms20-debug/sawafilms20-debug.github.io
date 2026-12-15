import { AsyncLocalStorage } from "node:async_hooks";

/* Server half of the dashboard's two languages.

   The dashboard sends `x-rk-lang: en|ar` with every call. The RPC route runs
   the handler inside `withLang`, and `tr("عربي", "English")` anywhere under
   it returns the string for that request's language.

   Messages built before any request (a default argument, a zod message in a
   schema made at import time) cannot see the request. `tr` also records each
   pair, so the route can still translate such a message on its way out:
   `translateOut` looks the Arabic text up and returns its English.

   Data labels the client keeps on screen (page names, field labels) should
   be sent in both languages instead, so switching language in the dashboard
   does not need a refetch. */

export type Lang = "ar" | "en";

const als = new AsyncLocalStorage<Lang>();
const EN = new Map<string, string>();

export function withLang<T>(lang: Lang, fn: () => T): T {
  return als.run(lang, fn);
}

export function reqLang(): Lang {
  return als.getStore() ?? "ar";
}

export function langFromHeader(v: string | null | undefined): Lang {
  return v === "en" ? "en" : "ar";
}

/** Pairs kept for messages made outside a request. Bounded: the scheduler
 *  also calls tr() outside a request, with counts and names in the text. */
const EN_MAX = 2000;

/** The Arabic or English of one message, by the current request. */
export function tr(ar: string, en: string): string {
  const lang = als.getStore();
  if (lang === undefined) {
    // Made outside a request (a schema message built at import time): keep
    // the pair so translateOut can still answer in English later.
    if (EN.size < EN_MAX && !EN.has(ar)) EN.set(ar, en);
    return ar;
  }
  return lang === "en" ? en : ar;
}

/** An error message on its way to an English-speaking dashboard: the English
 *  of a known Arabic message, else the message as it is. */
export function translateOut(message: string, lang: Lang = reqLang()): string {
  if (lang !== "en") return message;
  return EN.get(message) ?? message;
}
