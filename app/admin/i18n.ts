"use client";

import { useSyncExternalStore } from "react";

/* The dashboard speaks Arabic or English. Every string is written as a pair
   at the place it is used, `t("حفظ", "Save")`, so the two never drift apart
   and a missing translation is visible in the line itself.

   The choice lives in one module-level variable that `t()` reads during
   render, plus a tiny store so React re-renders when it changes. It is kept
   per browser (localStorage), and it sets lang/dir on <html> so dialogs and
   toasts rendered outside the app's own box follow it too.

   Only the dashboard's own words change. What she writes (articles, page
   text, names in messages) stays in the language it was written in; inputs
   use dir="auto" so either script sits correctly. */

export type Lang = "ar" | "en";

const KEY = "rk.admin.lang";
const listeners = new Set<() => void>();

function stored(): Lang {
  try {
    return window.localStorage.getItem(KEY) === "en" ? "en" : "ar";
  } catch {
    return "ar";
  }
}

function applyToDocument(l: Lang) {
  if (typeof document === "undefined") return;
  const html = document.documentElement;
  html.lang = l;
  html.dir = l === "ar" ? "rtl" : "ltr";
}

/* The dashboard renders in the browser only (AdminRoot loads it with
   ssr:false), so the saved choice is read before the first word is drawn:
   no Arabic flash for someone who picked English, and no hydration mismatch. */
let current: Lang = typeof window === "undefined" ? "ar" : stored();
applyToDocument(current);

export function getLang(): Lang {
  return current;
}

export function setLang(l: Lang) {
  if (l === current) return;
  current = l;
  try {
    window.localStorage.setItem(KEY, l);
  } catch {
    /* private mode: the choice lasts for this visit */
  }
  applyToDocument(l);
  listeners.forEach((fn) => fn());
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** The current language, and a re-render whenever it changes. */
export function useLang(): Lang {
  return useSyncExternalStore(subscribe, getLang, () => "ar" as Lang);
}

/** The Arabic or the English of one string, by the current language. */
export function t(ar: string, en: string): string {
  return current === "en" ? en : ar;
}

export const isRtl = () => current === "ar";

/** The arrow that means "go on": ← in Arabic, → in English. */
export const fwd = () => (current === "ar" ? "←" : "→");
/** The arrow that means "go back": → in Arabic, ← in English. */
export const back = () => (current === "ar" ? "→" : "←");

/** Western digits in both languages, grouped the English way: every figure
 *  in the dashboard is tabular and Western. */
export const num = (n: number, digits?: number) =>
  n.toLocaleString("en", digits === undefined ? undefined : { maximumFractionDigits: digits, minimumFractionDigits: digits });

type ArForms = { one: string; two: string; few: string; many: string };
type EnForms = { one: string; other: string };

/** A counted phrase in either language. `#` in a form is replaced by the
 *  number. Arabic: one, two, three to ten (few), and the rest (many).
 *  English: one, and the rest (other).
 *
 *    plural(n, { one: "رسالة واحدة", two: "رسالتان", few: "# رسائل", many: "# رسالة" },
 *              { one: "1 message", other: "# messages" })  */
export function plural(n: number, ar: ArForms, en: EnForms): string {
  const fill = (s: string) => s.replace(/#/g, num(n));
  if (current === "en") return fill(n === 1 ? en.one : en.other);
  if (n === 1) return fill(ar.one);
  if (n === 2) return fill(ar.two);
  if (n >= 3 && n <= 10) return fill(ar.few);
  return fill(ar.many);
}

/** Intl locale for dates: Arabic month names or English ones, Western digits
 *  either way. */
export const dateLocale = () => (current === "ar" ? "ar" : "en-GB");

export function fmtDate(
  iso: string | number | Date | null | undefined,
  opts: Intl.DateTimeFormatOptions = { dateStyle: "medium" }
): string {
  if (iso === null || iso === undefined || iso === "") return "—";
  const d = iso instanceof Date ? iso : new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso).slice(0, 10);
  try {
    return new Intl.DateTimeFormat(dateLocale(), { ...opts, numberingSystem: "latn" }).format(d);
  } catch {
    return d.toISOString().slice(0, 10);
  }
}

/** «قبل 3 ساعات» / "3 hours ago"; a full date after a week. */
export function relTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const then = new Date(iso).getTime();
  if (!then) return "";
  const s = Math.floor((Date.now() - then) / 1000);
  if (s < 60) return t("الآن", "just now");
  const m = Math.floor(s / 60);
  if (m < 60) {
    return plural(
      m,
      { one: "قبل دقيقة", two: "قبل دقيقتين", few: "قبل # دقائق", many: "قبل # دقيقة" },
      { one: "1 minute ago", other: "# minutes ago" }
    );
  }
  const h = Math.floor(m / 60);
  if (h < 24) {
    return plural(
      h,
      { one: "قبل ساعة", two: "قبل ساعتين", few: "قبل # ساعات", many: "قبل # ساعة" },
      { one: "1 hour ago", other: "# hours ago" }
    );
  }
  const d = Math.floor(h / 24);
  if (d === 1) return t("أمس", "yesterday");
  if (d < 7) {
    return plural(
      d,
      { one: "قبل يوم", two: "قبل يومين", few: "قبل # أيام", many: "قبل # يومًا" },
      { one: "1 day ago", other: "# days ago" }
    );
  }
  return fmtDate(iso);
}
