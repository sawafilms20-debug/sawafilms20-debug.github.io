import { createPrivateKey, createSign } from "node:crypto";
import { dbq, one } from "@/lib/db";
import { tr } from "@/lib/i18nServer";

/* Google Search Console, read by the dashboard.

   The site is verified in Search Console under the owner's own Google account.
   The dashboard reads it through a Google Cloud *service account* that the
   owner adds to the property as a user, never through her Google login:

   - nothing expires: a signed-in Google session or an OAuth refresh token for
     an unverified app dies after days; a service-account key keeps working
     until someone deletes it;
   - nothing here can see her mail, Drive or anything else. The account sees
     exactly the Search Console properties it was added to.

   No Google SDK: a service account signs a short JWT with its own key and
   trades it for an hour-long access token (RFC 7523). That and four REST calls
   are all the dashboard needs. */

export const SITE = "https://raheeqkanjo.com";
export const HOST = "raheeqkanjo.com";
export const SITEMAP_URL = `${SITE}/sitemap.xml`;

/* Read and write: submitting the sitemap is a write. The account can still
   only touch the properties it was added to, at the level it was given. */
const SCOPE = "https://www.googleapis.com/auth/webmasters";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const WM = "https://www.googleapis.com/webmasters/v3";
const SC = "https://searchconsole.googleapis.com/v1";
const TIMEOUT_MS = 20_000;

/* ------------------------------------------------------------------ errors */

export type ProblemKind =
  /** Not a Google Cloud key file at all. */
  | "bad_key"
  /** An OAuth client file (client_secret_….json) instead of a key. */
  | "oauth_client"
  /** Google refused the key: deleted, disabled, or the account removed. */
  | "key_refused"
  /** The Search Console API is not switched on in the key's project. */
  | "api_off"
  /** The account sees no Search Console property for the site. */
  | "no_property"
  /** It sees the site, but as a Restricted user: it can read, not submit. */
  | "restricted"
  | "quota"
  | "network"
  /** Anything else Google said; its own text goes along in `detail`. */
  | "google";

export type ProblemContext = {
  email?: string | null;
  projectId?: string | null;
  detail?: string | null;
};

/** The problem in the dashboard's language, with what to do about it. */
export function problemMessage(kind: ProblemKind, c: ProblemContext = {}): string {
  const email = c.email || tr("حساب الخدمة", "the service account");
  switch (kind) {
    case "bad_key":
      return tr(
        "هذا ليس ملف مفتاح من Google Cloud. نزّلي مفتاح حساب الخدمة بصيغة JSON وارفعيه كما هو، دون تعديل.",
        "This is not a Google Cloud key file. Download the service account's key as JSON and upload it as it is, unedited."
      );
    case "oauth_client":
      return tr(
        "هذا ملف OAuth client، وليس مفتاح حساب خدمة. افتحي حساب الخدمة في Google Cloud، ثم Keys، ثم Add key واختاري JSON.",
        "This is an OAuth client file, not a service account key. Open the service account in Google Cloud, then Keys, then Add key, and choose JSON."
      );
    case "key_refused":
      return tr(
        "رفض جوجل هذا المفتاح. ربما حُذف المفتاح أو عُطّل حساب الخدمة. أنشئي مفتاحًا جديدًا وارفعيه.",
        "Google refused this key. The key may have been deleted or the service account disabled. Create a new key and upload it."
      );
    case "api_off":
      return tr(
        "واجهة Search Console API غير مفعّلة في مشروع Google Cloud الذي أُنشئ فيه المفتاح. فعّليها من الرابط، وانتظري دقيقة، ثم اضغطي «تحقّقي الآن».",
        "The Search Console API is not turned on in the Google Cloud project the key belongs to. Turn it on from the link, wait a minute, then press “Check now”."
      );
    case "no_property":
      return tr(
        // The address stays out of the Arabic sentence: a 50-character Latin
        // address inside Arabic text wraps in a scrambled order on a phone,
        // and the dashboard shows it on its own, with a copy button.
        `المفتاح يعمل، لكن جوجل لا يسمح له بعدُ برؤية ${HOST}. أضيفي بريد حساب الخدمة مستخدمًا في Search Console بصلاحية «Full»، ثم اضغطي «تحقّقي الآن».`,
        `The key works, but Google does not let it see ${HOST} yet. Add ${email} as a user in Search Console with “Full” permission, then press “Check now”.`
      );
    case "restricted":
      return tr(
        `صلاحية حساب الخدمة في Search Console «Restricted»: يستطيع قراءة البيانات، لكن لا يستطيع إبلاغ جوجل بالصفحات الجديدة. غيّريها إلى «Full».`,
        `${email} has “Restricted” permission in Search Console: it can read the data but cannot tell Google about new pages. Change it to “Full”.`
      );
    case "quota":
      return tr(
        "وصلت اللوحة إلى الحدّ الذي يسمح به جوجل من الطلبات الآن. حاولي بعد قليل.",
        "The dashboard has reached the number of requests Google allows for now. Try again later."
      );
    case "network":
      return tr("تعذّر الوصول إلى جوجل الآن. حاولي بعد قليل.", "Could not reach Google just now. Try again in a moment.");
    case "google":
    default:
      return c.detail
        ? tr(`ردّ جوجل بخطأ: ${c.detail}`, `Google answered with an error: ${c.detail}`)
        : tr("ردّ جوجل بخطأ غير متوقّع.", "Google answered with an unexpected error.");
  }
}

export class GoogleError extends Error {
  kind: ProblemKind;
  detail: string | null;
  status: number | null;
  constructor(kind: ProblemKind, detail: string | null = null, status: number | null = null) {
    super(problemMessage(kind, { detail }));
    this.kind = kind;
    this.detail = detail;
    this.status = status;
  }
}

/** Problems that say something about the key or its access, as opposed to a
 *  bad moment (network, quota), which must not undo a working connection. */
export const LASTING: ProblemKind[] = ["bad_key", "oauth_client", "key_refused", "api_off", "no_property"];

/* --------------------------------------------------------------- the key */

export type ServiceAccount = {
  clientEmail: string;
  privateKey: string;
  privateKeyId: string | null;
  projectId: string | null;
};

/** Reads the JSON file Google Cloud downloads for a service-account key. */
export function parseServiceAccount(text: string): ServiceAccount {
  let raw: unknown;
  try {
    raw = JSON.parse(text.replace(/^﻿/, "").trim());
  } catch {
    throw new GoogleError("bad_key");
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new GoogleError("bad_key");
  const o = raw as Record<string, unknown>;
  if (o.web || o.installed) throw new GoogleError("oauth_client");
  if (o.type !== "service_account") throw new GoogleError("bad_key");
  const clientEmail = typeof o.client_email === "string" ? o.client_email.trim() : "";
  const privateKey = typeof o.private_key === "string" ? o.private_key : "";
  if (!/^[^@\s]+@[^@\s]+\.gserviceaccount\.com$/i.test(clientEmail)) throw new GoogleError("bad_key");
  if (!privateKey.includes("PRIVATE KEY")) throw new GoogleError("bad_key");
  try {
    createPrivateKey(privateKey);
  } catch {
    throw new GoogleError("bad_key");
  }
  return {
    clientEmail,
    privateKey,
    privateKeyId: typeof o.private_key_id === "string" ? o.private_key_id : null,
    projectId: typeof o.project_id === "string" ? o.project_id : null,
  };
}

/* ------------------------------------------------------------- the token */

type TokenCache = { email: string; keyId: string | null; token: string; exp: number };

declare global {
  // eslint-disable-next-line no-var
  var _rkGoogleToken: TokenCache | undefined;
}

const b64url = (b: Buffer | string) =>
  Buffer.from(b).toString("base64").replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");

export function forgetToken() {
  globalThis._rkGoogleToken = undefined;
}

export async function accessToken(sa: ServiceAccount): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const c = globalThis._rkGoogleToken;
  if (c && c.email === sa.clientEmail && c.keyId === sa.privateKeyId && c.exp - 120 > now) return c.token;

  const header = { alg: "RS256", typ: "JWT", ...(sa.privateKeyId ? { kid: sa.privateKeyId } : {}) };
  const claims = { iss: sa.clientEmail, scope: SCOPE, aud: TOKEN_URL, iat: now, exp: now + 3600 };
  const input = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(claims))}`;
  let assertion: string;
  try {
    assertion = `${input}.${b64url(createSign("RSA-SHA256").update(input).sign(sa.privateKey))}`;
  } catch {
    throw new GoogleError("bad_key");
  }

  let res: Response;
  try {
    res = await fetch(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new GoogleError("network");
  }
  const body = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    expires_in?: number;
    error?: string;
    error_description?: string;
  };
  if (!res.ok || !body.access_token) {
    const detail = [body.error, body.error_description].filter(Boolean).join(": ") || null;
    if (res.status >= 500 || res.status === 429) throw new GoogleError("network", detail, res.status);
    throw new GoogleError("key_refused", detail, res.status);
  }
  globalThis._rkGoogleToken = {
    email: sa.clientEmail,
    keyId: sa.privateKeyId,
    token: body.access_token,
    exp: now + (body.expires_in ?? 3600),
  };
  return body.access_token;
}

/* -------------------------------------------------------------- requests */

type GoogleErrorBody = {
  error?: {
    code?: number;
    message?: string;
    status?: string;
    details?: { reason?: string }[];
    errors?: { reason?: string }[];
  };
};

async function gapi<T>(sa: ServiceAccount, method: string, url: string, body?: unknown): Promise<T> {
  const token = await accessToken(sa);
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new GoogleError("network");
  }
  const text = await res.text().catch(() => "");
  let data: unknown = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = {};
  }
  if (res.ok) return data as T;

  const e = (data as GoogleErrorBody).error ?? {};
  const msg = (e.message || `HTTP ${res.status}`).slice(0, 400);
  const reasons = [...(e.details ?? []), ...(e.errors ?? [])].map((d) => d.reason).filter(Boolean) as string[];
  if (res.status === 401) {
    forgetToken();
    throw new GoogleError("key_refused", msg, 401);
  }
  if (
    reasons.includes("SERVICE_DISABLED") ||
    reasons.includes("accessNotConfigured") ||
    /has not been used in project|is disabled|API has not been enabled/i.test(msg)
  ) {
    throw new GoogleError("api_off", msg, res.status);
  }
  if (
    res.status === 429 ||
    e.status === "RESOURCE_EXHAUSTED" ||
    reasons.some((r) => /quota|rate.?limit/i.test(r))
  ) {
    throw new GoogleError("quota", msg, res.status);
  }
  if (res.status === 403 && /permission/i.test(msg)) throw new GoogleError("no_property", msg, 403);
  if (res.status >= 500) throw new GoogleError("network", msg, res.status);
  throw new GoogleError("google", msg, res.status);
}

const enc = encodeURIComponent;

/* ------------------------------------------------------------ properties */

export type Property = { siteUrl: string; permissionLevel: string };

export async function listProperties(sa: ServiceAccount): Promise<Property[]> {
  const r = await gapi<{ siteEntry?: Property[] }>(sa, "GET", `${WM}/sites`);
  return r.siteEntry ?? [];
}

/* The domain property covers every address of the site, so it wins; then the
   canonical https address. */
const CANDIDATES = [`sc-domain:${HOST}`, `${SITE}/`, `https://www.${HOST}/`, `http://${HOST}/`, `http://www.${HOST}/`];

export function pickProperty(list: Property[]): Property | null {
  const usable = list.filter((p) => p.permissionLevel && p.permissionLevel !== "siteUnverifiedUser");
  for (const c of CANDIDATES) {
    const hit = usable.find((p) => p.siteUrl === c);
    if (hit) return hit;
  }
  return null;
}

export const canSubmit = (permission: string | null | undefined) =>
  permission === "siteOwner" || permission === "siteFullUser";

/** Where the owner adds the account as a user, for this property. */
export function usersPageUrl(siteUrl: string | null): string {
  return `https://search.google.com/search-console/users?resource_id=${enc(siteUrl || `${SITE}/`)}`;
}

export function apiPageUrl(projectId: string | null): string {
  return `https://console.cloud.google.com/apis/library/searchconsole.googleapis.com${
    projectId ? `?project=${enc(projectId)}` : ""
  }`;
}

/* ------------------------------------------------------------ the link row */

export type LinkRow = {
  clientEmail: string;
  privateKey: string;
  privateKeyId: string | null;
  projectId: string | null;
  siteUrl: string | null;
  permission: string | null;
  problem: ProblemKind | null;
  problemDetail: string | null;
  connectedAt: string;
  checkedAt: string | null;
};

export async function getLink(): Promise<LinkRow | null> {
  return one<LinkRow>(
    `SELECT "clientEmail", "privateKey", "privateKeyId", "projectId", "siteUrl", permission,
            problem, "problemDetail", "connectedAt", "checkedAt"
       FROM google_link WHERE id = 1`
  );
}

export const accountOf = (row: LinkRow): ServiceAccount => ({
  clientEmail: row.clientEmail,
  privateKey: row.privateKey,
  privateKeyId: row.privateKeyId,
  projectId: row.projectId,
});

/** Stores a new key in place of any old one. What it can see is unknown
 *  until checkLink() asks Google, so that starts empty. */
export async function saveLink(sa: ServiceAccount, byUser: number | null): Promise<void> {
  await dbq(
    `INSERT INTO google_link (id, "clientEmail", "privateKey", "privateKeyId", "projectId", "connectedBy")
     VALUES (1, $1, $2, $3, $4, $5)
     ON CONFLICT (id) DO UPDATE SET
       "clientEmail" = EXCLUDED."clientEmail", "privateKey" = EXCLUDED."privateKey",
       "privateKeyId" = EXCLUDED."privateKeyId", "projectId" = EXCLUDED."projectId",
       "connectedBy" = EXCLUDED."connectedBy", "connectedAt" = now(),
       "siteUrl" = NULL, permission = NULL, problem = NULL, "problemDetail" = NULL, "checkedAt" = NULL`,
    [sa.clientEmail, sa.privateKey, sa.privateKeyId, sa.projectId, byUser]
  );
  await dbq(`DELETE FROM google_cache`);
  forgetToken();
}

export async function removeLink(): Promise<void> {
  await dbq(`DELETE FROM google_link`);
  await dbq(`DELETE FROM google_cache`);
  forgetToken();
}

/** Records a problem met while using the connection. A lasting one (the key,
 *  the API, the access) also drops the property, so the screen asks for the
 *  fix instead of showing old numbers as if all were well. */
export async function noteProblem(e: GoogleError): Promise<void> {
  if (LASTING.includes(e.kind)) {
    await dbq(
      `UPDATE google_link SET problem = $1, "problemDetail" = $2, "siteUrl" = NULL, permission = NULL,
              "checkedAt" = now() WHERE id = 1`,
      [e.kind, e.detail]
    );
  } else {
    await dbq(`UPDATE google_link SET problem = $1, "problemDetail" = $2, "checkedAt" = now() WHERE id = 1`, [
      e.kind,
      e.detail,
    ]);
  }
}

/** Asks Google what the saved key can see and records the answer. */
export async function checkLink(): Promise<LinkRow | null> {
  const row = await getLink();
  if (!row) return null;
  try {
    const p = pickProperty(await listProperties(accountOf(row)));
    if (!p) {
      await dbq(
        `UPDATE google_link SET "siteUrl" = NULL, permission = NULL, problem = 'no_property',
                "problemDetail" = NULL, "checkedAt" = now() WHERE id = 1`
      );
    } else {
      await dbq(
        `UPDATE google_link SET "siteUrl" = $1, permission = $2, problem = $3, "problemDetail" = NULL,
                "checkedAt" = now() WHERE id = 1`,
        [p.siteUrl, p.permissionLevel, canSubmit(p.permissionLevel) ? null : "restricted"]
      );
    }
  } catch (e) {
    if (!(e instanceof GoogleError)) throw e;
    await noteProblem(e);
  }
  return getLink();
}

/* A saved key that cannot do its job yet is asked about again by the
   scheduler, so the dashboard links itself once Google lets the account in and
   nobody has to come back to press «تحقّقي الآن». Search Console has been slow
   to accept new service accounts in Add user (since April 2026 it answers
   "email not found" for hours, sometimes days).

   Every 10 minutes in the first day after the key was saved, then hourly. A
   key Google refused is left alone: only a new key fixes that. */
const DEAD_KEY: ProblemKind[] = ["bad_key", "oauth_client", "key_refused"];
const MINUTE = 60_000;

/** Returns whether it asked Google. */
export async function recheckWaitingLink(now = Date.now()): Promise<boolean> {
  const row = await getLink();
  if (!row || (row.problem && DEAD_KEY.includes(row.problem))) return false;
  if (row.siteUrl && row.problem !== "restricted") return false;
  const sinceSaved = now - new Date(row.connectedAt).getTime();
  const every = sinceSaved < 24 * 60 * MINUTE ? 10 * MINUTE : 60 * MINUTE;
  if (row.checkedAt && now - new Date(row.checkedAt).getTime() < every) return false;
  await checkLink();
  return true;
}

/* ------------------------------------------------------------------ cache */

export async function cacheGet<T>(key: string): Promise<{ payload: T; fetchedAt: string } | null> {
  return one<{ payload: T; fetchedAt: string }>(
    `SELECT payload, "fetchedAt" FROM google_cache WHERE key = $1`,
    [key]
  );
}

export async function cachePut(key: string, payload: unknown): Promise<string> {
  const r = await one<{ fetchedAt: string }>(
    `INSERT INTO google_cache (key, payload, "fetchedAt") VALUES ($1, $2::jsonb, now())
     ON CONFLICT (key) DO UPDATE SET payload = EXCLUDED.payload, "fetchedAt" = now()
     RETURNING "fetchedAt"`,
    [key, JSON.stringify(payload)]
  );
  return r?.fetchedAt ?? new Date().toISOString();
}

/* ------------------------------------------------------- search analytics */

export type Metrics = { clicks: number; impressions: number; ctr: number; position: number | null };

type GscRow = { keys?: string[]; clicks?: number; impressions?: number; ctr?: number; position?: number };

const metricsOf = (r: GscRow | undefined): Metrics => ({
  clicks: r?.clicks ?? 0,
  impressions: r?.impressions ?? 0,
  ctr: r?.ctr ?? 0,
  position: r && (r.impressions ?? 0) > 0 && typeof r.position === "number" ? r.position : null,
});

async function analytics(sa: ServiceAccount, siteUrl: string, body: Record<string, unknown>): Promise<GscRow[]> {
  const r = await gapi<{ rows?: GscRow[] }>(sa, "POST", `${WM}/sites/${enc(siteUrl)}/searchAnalytics/query`, {
    type: "web",
    dataState: "all",
    ...body,
  });
  return r.rows ?? [];
}

const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const DAY = 86_400_000;

/** The last `days` days Google has numbers for, and the same span before it.
 *  Search Console runs about two days behind. */
export function reportWindow(days = 28, now = Date.now()) {
  const end = new Date(now - 2 * DAY);
  const start = new Date(end.getTime() - (days - 1) * DAY);
  const prevEnd = new Date(start.getTime() - DAY);
  const prevStart = new Date(prevEnd.getTime() - (days - 1) * DAY);
  return { start: isoDay(start), end: isoDay(end), prevStart: isoDay(prevStart), prevEnd: isoDay(prevEnd) };
}

export type SearchReport = {
  start: string;
  end: string;
  totals: Metrics;
  previous: Metrics;
  series: { d: string; clicks: number; impressions: number }[];
  queries: (Metrics & { query: string })[];
  pages: (Metrics & { url: string })[];
  countries: { code: string; clicks: number; impressions: number }[];
  devices: { device: string; clicks: number; impressions: number }[];
};

export async function fetchReport(sa: ServiceAccount, siteUrl: string): Promise<SearchReport> {
  const w = reportWindow();
  const cur = { startDate: w.start, endDate: w.end };
  const [tot, prev, byDate, byQuery, byPage, byCountry, byDevice] = await Promise.all([
    analytics(sa, siteUrl, cur),
    analytics(sa, siteUrl, { startDate: w.prevStart, endDate: w.prevEnd }),
    analytics(sa, siteUrl, { ...cur, dimensions: ["date"], rowLimit: 100 }),
    analytics(sa, siteUrl, { ...cur, dimensions: ["query"], rowLimit: 25 }),
    analytics(sa, siteUrl, { ...cur, dimensions: ["page"], rowLimit: 25 }),
    analytics(sa, siteUrl, { ...cur, dimensions: ["country"], rowLimit: 8 }),
    analytics(sa, siteUrl, { ...cur, dimensions: ["device"], rowLimit: 5 }),
  ]);

  // Every day of the window, zero where Google has no row, so the line does
  // not join two far-apart days as if they were neighbours.
  const byDay = new Map(byDate.map((r) => [r.keys?.[0] ?? "", r]));
  const series: SearchReport["series"] = [];
  for (let t = Date.parse(`${w.start}T00:00:00Z`); t <= Date.parse(`${w.end}T00:00:00Z`); t += DAY) {
    const d = isoDay(new Date(t));
    const r = byDay.get(d);
    series.push({ d, clicks: r?.clicks ?? 0, impressions: r?.impressions ?? 0 });
  }

  return {
    start: w.start,
    end: w.end,
    totals: metricsOf(tot[0]),
    previous: metricsOf(prev[0]),
    series,
    queries: byQuery.map((r) => ({ query: r.keys?.[0] ?? "", ...metricsOf(r) })),
    pages: byPage.map((r) => ({ url: r.keys?.[0] ?? "", ...metricsOf(r) })),
    countries: byCountry.map((r) => ({
      code: (r.keys?.[0] ?? "").toLowerCase(),
      clicks: r.clicks ?? 0,
      impressions: r.impressions ?? 0,
    })),
    devices: byDevice.map((r) => ({
      device: (r.keys?.[0] ?? "").toLowerCase(),
      clicks: r.clicks ?? 0,
      impressions: r.impressions ?? 0,
    })),
  };
}

/* --------------------------------------------------------------- sitemaps */

export type SitemapInfo = {
  path: string;
  lastSubmitted: string | null;
  lastDownloaded: string | null;
  isPending: boolean;
  errors: number;
  warnings: number;
  submitted: number | null;
};

type RawSitemap = {
  path?: string;
  lastSubmitted?: string;
  lastDownloaded?: string;
  isPending?: boolean;
  errors?: string | number;
  warnings?: string | number;
  contents?: { type?: string; submitted?: string | number }[];
};

export async function fetchSitemaps(sa: ServiceAccount, siteUrl: string): Promise<SitemapInfo[]> {
  const r = await gapi<{ sitemap?: RawSitemap[] }>(sa, "GET", `${WM}/sites/${enc(siteUrl)}/sitemaps`);
  return (r.sitemap ?? []).map((s) => {
    const web = (s.contents ?? []).filter((c) => !c.type || c.type === "web");
    return {
      path: s.path ?? "",
      lastSubmitted: s.lastSubmitted ?? null,
      lastDownloaded: s.lastDownloaded ?? null,
      isPending: !!s.isPending,
      errors: Number(s.errors ?? 0) || 0,
      warnings: Number(s.warnings ?? 0) || 0,
      submitted: web.length ? web.reduce((n, c) => n + (Number(c.submitted ?? 0) || 0), 0) : null,
    };
  });
}

/** Asks Google to read the sitemap again. Google decides when it actually
 *  crawls; this only puts the site at the front of its list. */
export async function submitSitemap(sa: ServiceAccount, siteUrl: string): Promise<void> {
  await gapi(sa, "PUT", `${WM}/sites/${enc(siteUrl)}/sitemaps/${enc(SITEMAP_URL)}`);
}

/* ------------------------------------------------------- url inspection */

export type PageIndex = {
  url: string;
  /** PASS: in Google. NEUTRAL: left out. FAIL / PARTIAL: a problem. */
  verdict: string;
  coverage: string | null;
  lastCrawl: string | null;
  robots: string | null;
  fetch: string | null;
  googleCanonical: string | null;
  userCanonical: string | null;
  /** The structured data Google found on the page, by its own names. */
  rich: string[];
  link: string | null;
  error?: ProblemKind;
};

type RawInspection = {
  inspectionResult?: {
    inspectionResultLink?: string;
    indexStatusResult?: {
      verdict?: string;
      coverageState?: string;
      robotsTxtState?: string;
      pageFetchState?: string;
      lastCrawlTime?: string;
      googleCanonical?: string;
      userCanonical?: string;
    };
    richResultsResult?: { detectedItems?: { richResultType?: string }[] };
  };
};

export async function inspectUrl(sa: ServiceAccount, siteUrl: string, url: string): Promise<PageIndex> {
  const r = await gapi<RawInspection>(sa, "POST", `${SC}/urlInspection/index:inspect`, {
    inspectionUrl: url,
    siteUrl,
    languageCode: "en-US",
  });
  const i = r.inspectionResult ?? {};
  const s = i.indexStatusResult ?? {};
  return {
    url,
    verdict: s.verdict ?? "VERDICT_UNSPECIFIED",
    coverage: s.coverageState ?? null,
    lastCrawl: s.lastCrawlTime ?? null,
    robots: s.robotsTxtState ?? null,
    fetch: s.pageFetchState ?? null,
    googleCanonical: s.googleCanonical ?? null,
    userCanonical: s.userCanonical ?? null,
    rich: [
      ...new Set((i.richResultsResult?.detectedItems ?? []).map((d) => d.richResultType ?? "").filter(Boolean)),
    ],
    link: i.inspectionResultLink ?? null,
  };
}

/** Inspects every URL, a few at a time. Stops asking once Google says the
 *  quota is spent, and marks the rest instead of failing the whole list. */
export async function inspectAll(sa: ServiceAccount, siteUrl: string, urls: string[]): Promise<PageIndex[]> {
  const out: PageIndex[] = new Array(urls.length);
  let next = 0;
  let stop: ProblemKind | null = null;
  const blank = (url: string, error: ProblemKind): PageIndex => ({
    url,
    verdict: "VERDICT_UNSPECIFIED",
    coverage: null,
    lastCrawl: null,
    robots: null,
    fetch: null,
    googleCanonical: null,
    userCanonical: null,
    rich: [],
    link: null,
    error,
  });
  const worker = async () => {
    while (next < urls.length) {
      const i = next++;
      if (stop) {
        out[i] = blank(urls[i], stop);
        continue;
      }
      try {
        out[i] = await inspectUrl(sa, siteUrl, urls[i]);
      } catch (e) {
        if (!(e instanceof GoogleError)) throw e;
        if (e.kind !== "google" && e.kind !== "network") stop = e.kind;
        out[i] = blank(urls[i], e.kind);
      }
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  return out;
}

/** The URLs the live sitemap lists, in its order. */
export async function liveSitemapUrls(): Promise<string[]> {
  const res = await fetch(SITEMAP_URL, { signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store" });
  if (!res.ok) throw new Error(`sitemap ${res.status}`);
  const xml = await res.text();
  return [
    ...new Set(
      [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)]
        .map((m) => m[1].replace(/&amp;/g, "&"))
        .filter((u) => u.startsWith(`${SITE}/`))
    ),
  ].slice(0, 100);
}
