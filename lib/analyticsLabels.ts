import { PAGES } from "./pageRegistry";

/* Arabic names for everything the traffic screens show.

   Pure functions with no server imports, so the analytics router and the
   admin screens label things the same way. Every function falls back to the
   raw value it was given: an unknown key still reads as something, never as a
   blank cell. */

/** The owner's clock. Every day bucket and every "today" is cut in this zone. */
export const OWNER_TZ = "Asia/Damascus";

/** Hosts that are this site. A referrer from one of them is an internal click. */
export const SELF_HOSTS = [
  "raheeqkanjo.com",
  "www.raheeqkanjo.com",
  "rak-production.up.railway.app",
  "localhost",
  "127.0.0.1",
];

export function isSelfHost(host: string | null | undefined): boolean {
  if (!host) return false;
  const h = host.toLowerCase();
  return SELF_HOSTS.some((s) => h === s || h.endsWith(`.${s}`));
}

/* ------------------------------------------------------------------- pages */

/** One page, one key: "/about", "/about/" and "/about/index.html" are the same. */
export function normPath(path: string | null | undefined): string {
  let p = (path || "/").split(/[?#]/)[0] || "/";
  if (!p.startsWith("/")) p = `/${p}`;
  p = p.replace(/\/index\.html?$/i, "/").replace(/\/+$/, "");
  return `${p}/`;
}

// The registry names service pages by their channel ("LinkedIn", "المقالات"),
// which on a traffic list is easy to mistake for the blog.
const ROUTE_OVERRIDES: Record<string, string> = {
  "/linkedin/": "خدمة LinkedIn",
  "/articles/": "خدمة كتابة المقالات",
  "/scripts/": "خدمة سكريبتات الفيديو",
  "/recommend/": "اكتب توصية",
  "/blog/p/": "معاينة مقال",
  "/404/": "صفحة غير موجودة",
};

const ROUTE_LABELS: Record<string, string> = (() => {
  const m: Record<string, string> = {};
  for (const p of PAGES) m[normPath(p.route)] = p.label;
  return { ...m, ...ROUTE_OVERRIDES };
})();

/** "/blog/<slug>/" -> slug, else null. */
export function blogSlug(path: string): string | null {
  const m = /^\/blog\/([^/]+)\/$/.exec(normPath(path));
  if (!m || m[1] === "p") return null;
  try {
    return decodeURIComponent(m[1]);
  } catch {
    return m[1];
  }
}

export function pageLabel(
  path: string,
  titlesBySlug: Record<string, string> | Map<string, string> = {}
): string {
  const p = normPath(path);
  if (ROUTE_LABELS[p]) return ROUTE_LABELS[p];
  const slug = blogSlug(p);
  if (slug) {
    const t = titlesBySlug instanceof Map ? titlesBySlug.get(slug) : titlesBySlug[slug];
    return t || `مقال: ${slug}`;
  }
  return p;
}

/* ------------------------------------------------------------------ events */

const EVENT_LABELS: Record<string, string> = {
  whatsapp: "ضغطة واتساب",
  email: "ضغطة البريد",
  linkedin: "ضغطة لينكدإن",
  phone: "اتصال هاتفي",
  go_contact: "زر «تواصل معي»",
  enquiry_sent: "رسالة أُرسلت",
  newsletter_signup: "اشتراك في النشرة",
};

/** Names that record a result, not a click. */
export const CONVERSION_EVENTS = ["enquiry_sent", "newsletter_signup"];

export function eventLabel(name: string): string {
  if (EVENT_LABELS[name]) return EVENT_LABELS[name];
  // Internal call-to-action buttons are stored as "cta:<path>".
  if (name.startsWith("cta:")) return `زر إلى «${pageLabel(name.slice(4))}»`;
  return name;
}

/* ---------------------------------------------------------------- channels */

export type Channel = "direct" | "search" | "social" | "referral" | "email" | "campaign";

const CHANNEL_LABELS: Record<Channel, string> = {
  direct: "مباشر",
  search: "محركات البحث",
  social: "شبكات التواصل",
  referral: "مواقع أخرى",
  email: "البريد",
  campaign: "حملات",
};

export const CHANNELS = Object.keys(CHANNEL_LABELS) as Channel[];

export function channelLabel(k: string): string {
  return CHANNEL_LABELS[k as Channel] ?? k;
}

const SEARCH =
  /(^|\.)(google\.[a-z.]+|bing\.com|duckduckgo\.com|yahoo\.[a-z.]+|yandex\.[a-z.]+|baidu\.com|ecosia\.org|search\.brave\.com|qwant\.com|startpage\.com|naver\.com|com\.google\.android\.googlequicksearchbox)$/;
const MAIL =
  /(^|\.)(mail\.google\.com|outlook\.(live|office|office365)\.com|mail\.yahoo\.com|com\.google\.android\.gm|com\.microsoft\.office\.outlook)$|^(webmail|mail)\./;
const SOCIAL =
  /(^|\.)(linkedin\.com|lnkd\.in|com\.linkedin\.android|t\.co|x\.com|twitter\.com|facebook\.com|fb\.com|fb\.me|instagram\.com|threads\.net|whatsapp\.com|wa\.me|com\.whatsapp|telegram\.org|t\.me|org\.telegram\.messenger|youtube\.com|youtu\.be|tiktok\.com|snapchat\.com|reddit\.com|pinterest\.com)$/;

/** Which kind of arrival a session was, from its first pageview. */
export function channelOf(
  host: string | null | undefined,
  utmSource?: string | null,
  utmMedium?: string | null
): Channel {
  const h = (host || "").toLowerCase();
  const u = (utmSource || "").toLowerCase();
  const m = (utmMedium || "").toLowerCase();
  if (u) return /mail|newsletter/.test(m) || /newsletter|mail/.test(u) ? "email" : "campaign";
  if (!h || isSelfHost(h)) return "direct";
  if (MAIL.test(h)) return "email";
  if (SEARCH.test(h)) return "search";
  if (SOCIAL.test(h)) return "social";
  return "referral";
}

/** One name per source: lnkd.in, the LinkedIn app and linkedin.com are one place. */
export function canonicalHost(host: string): string {
  const h = host.toLowerCase().replace(/^www\./, "");
  if (/(^|\.)(linkedin\.com|lnkd\.in)$|^com\.linkedin\.android$/.test(h)) return "linkedin.com";
  if (/(^|\.)google\.[a-z.]+$|^com\.google\.android\.googlequicksearchbox$/.test(h) && !MAIL.test(h))
    return "google.com";
  if (/(^|\.)(facebook\.com|fb\.com|fb\.me)$/.test(h)) return "facebook.com";
  if (/(^|\.)instagram\.com$/.test(h)) return "instagram.com";
  if (/^(t\.co|x\.com|twitter\.com|mobile\.twitter\.com)$/.test(h)) return "x.com";
  if (/(^|\.)(whatsapp\.com|wa\.me)$|^com\.whatsapp$/.test(h)) return "whatsapp.com";
  if (/(^|\.)(telegram\.org|t\.me)$|^org\.telegram\.messenger$/.test(h)) return "t.me";
  if (/(^|\.)(youtube\.com|youtu\.be)$/.test(h)) return "youtube.com";
  if (/(^|\.)bing\.com$/.test(h)) return "bing.com";
  if (/^(mail\.google\.com|com\.google\.android\.gm)$/.test(h)) return "mail.google.com";
  return h;
}

const SOURCE_NAMES: Record<string, string> = {
  "linkedin.com": "LinkedIn",
  "google.com": "Google",
  "bing.com": "Bing",
  "facebook.com": "Facebook",
  "instagram.com": "Instagram",
  "x.com": "X",
  "whatsapp.com": "WhatsApp",
  "t.me": "Telegram",
  "youtube.com": "YouTube",
  "mail.google.com": "Gmail",
};

/** A readable name for a referrer host: "LinkedIn", "Google", or the host. */
export function sourceName(host: string): string {
  const c = canonicalHost(host);
  return SOURCE_NAMES[c] ?? c;
}

/** utm_source=linkedin and a referral from linkedin.com read as one name. */
export function utmSourceName(u: string): string {
  const v = u.trim().toLowerCase();
  if (!v) return u;
  if (/^(li|lnkd)$/.test(v)) return "LinkedIn";
  if (v === "twitter") return "X";
  const pretty = SOURCE_NAMES[canonicalHost(v.includes(".") ? v : `${v}.com`)];
  return pretty ?? u;
}

/* ----------------------------------------------------------------- devices */

const DEVICE_LABELS: Record<string, string> = {
  mobile: "جوال",
  tablet: "لوحي",
  desktop: "حاسوب",
  unknown: "غير معروف",
};

export function deviceLabel(k: string): string {
  return DEVICE_LABELS[k] ?? k;
}

/* ---------------------------------------------------------------- location */

export const UNKNOWN_PLACE = "غير معروف";

// Rows written before the lookup stored ISO codes hold English names. The few
// that the region list spells differently are mapped by hand.
const NAME_ALIASES: Record<string, string> = {
  turkey: "TR",
  palestine: "PS",
  "palestinian territory": "PS",
  "hong kong": "HK",
  macao: "MO",
  "ivory coast": "CI",
  "syrian arab republic": "SY",
  "russian federation": "RU",
  "korea, republic of": "KR",
  "iran, islamic republic of": "IR",
  "united states of america": "US",
  "the netherlands": "NL",
};

let enToCode: Map<string, string> | null = null;

/** "SA", "Saudi Arabia" or "saudi arabia" -> "SA"; null when unknown. */
export function countryCode(raw: string | null | undefined): string | null {
  const v = (raw || "").trim();
  if (!v || /^(unknown|zz|xx|--)$/i.test(v)) return null;
  if (/^[A-Za-z]{2}$/.test(v)) return v.toUpperCase();
  if (!enToCode) {
    enToCode = new Map();
    try {
      const en = new Intl.DisplayNames(["en"], { type: "region" });
      const A = 65;
      for (let i = 0; i < 26; i++)
        for (let j = 0; j < 26; j++) {
          const code = String.fromCharCode(A + i, A + j);
          const name = en.of(code);
          if (name && name !== code) enToCode.set(name.toLowerCase(), code);
        }
    } catch {
      /* no region data in this runtime: aliases only */
    }
    for (const [k, c] of Object.entries(NAME_ALIASES)) enToCode.set(k, c);
  }
  return enToCode.get(v.toLowerCase()) ?? null;
}

let arRegions: Intl.DisplayNames | null | undefined;

/** Arabic country name from a code or a stored English name. */
export function countryLabel(raw: string | null | undefined): string {
  const code = countryCode(raw);
  if (!code) return (raw || "").trim() && !/^unknown$/i.test(String(raw)) ? String(raw) : UNKNOWN_PLACE;
  if (arRegions === undefined) {
    try {
      arRegions = new Intl.DisplayNames(["ar"], { type: "region" });
    } catch {
      arRegions = null;
    }
  }
  try {
    return arRegions?.of(code) || code;
  } catch {
    return code;
  }
}

export function placeLabel(city: string | null | undefined, country: string | null | undefined): string {
  const c = countryLabel(country);
  const t = (city || "").trim();
  if (!t) return c;
  return c === UNKNOWN_PLACE ? t : `${t}، ${c}`;
}
