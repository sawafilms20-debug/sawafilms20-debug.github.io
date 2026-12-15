import { NextResponse } from "next/server";
import { hasDb, ensureSchema, q } from "@/lib/db";
import { clientIp, publicCorsHeaders as corsHeaders } from "@/lib/net";
import { rateLimit } from "@/lib/rateLimit";
import { isSelfHost } from "@/lib/analyticsLabels";

// Public analytics ingest. The site's track.js posts pageviews, 'leave' pings
// (visible seconds and scroll depth) and events here; the server drops bots,
// enriches with device/browser/OS (from UA) and country/city (from IP), then
// stores a row. CORS-open to the site origins.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const cors = corsHeaders;
export async function OPTIONS(req: Request) {
  return new NextResponse(null, { status: 204, headers: cors(req.headers.get("origin")) });
}

function parseUA(ua: string) {
  const s = ua.toLowerCase();
  const device = /mobile|iphone|android(?!.*tablet)/.test(s)
    ? "mobile"
    : /ipad|tablet/.test(s)
      ? "tablet"
      : "desktop";
  const browser = /edg\//.test(s)
    ? "Edge"
    : /samsungbrowser/.test(s)
      ? "Samsung"
      : /opr\/|opera/.test(s)
        ? "Opera"
        : /firefox|fxios/.test(s)
          ? "Firefox"
          : /chrome|crios/.test(s)
            ? "Chrome"
            : /safari/.test(s)
              ? "Safari"
              : "Other";
  const os = /windows/.test(s)
    ? "Windows"
    : /iphone|ipad|ios/.test(s)
      ? "iOS"
      : /mac os/.test(s)
        ? "macOS"
        : /android/.test(s)
          ? "Android"
          : /linux/.test(s)
            ? "Linux"
            : "Other";
  return { device, browser, os };
}

/* Country and city from the visitor's address.

   ip-api's free tier answers plain http only; over https it returns 403 and
   every visit was stored as unknown. ipwho.is answers https for free, and
   https matters here: the request carries a visitor's IP address, and on
   plaintext every hop between here and the lookup can read it. A proxy that
   already knows the country (Cloudflare and similar) is asked first, and
   answers are cached so a reader's ten pages cost one lookup.

   `country` holds the ISO code ("SA"); the admin turns it into an Arabic name.
   Older rows hold English names, which the labels also understand. */
type Geo = { country: string; city: string };
const UNKNOWN: Geo = { country: "Unknown", city: "" };
const geoCache = new Map<string, Geo & { at: number }>();
const GEO_TTL = 24 * 3600 * 1000;
const GEO_MISS_TTL = 10 * 60 * 1000;

function remember(ip: string, g: Geo, ttl: number): Geo {
  if (geoCache.size > 5000) geoCache.clear();
  geoCache.set(ip, { ...g, at: Date.now() - (GEO_TTL - ttl) });
  return g;
}

async function geo(req: Request, ip: string): Promise<Geo> {
  const hdr = (req.headers.get("cf-ipcountry") || req.headers.get("x-vercel-ip-country") || "").toUpperCase();
  if (/^[A-Z]{2}$/.test(hdr) && hdr !== "XX" && hdr !== "T1") {
    const city = req.headers.get("x-vercel-ip-city") || req.headers.get("cf-ipcity") || "";
    return { country: hdr, city: safeDecode(city).slice(0, 80) };
  }
  if (
    !ip ||
    ip === "unknown" ||
    /^(127\.|10\.|192\.168\.|169\.254\.|::1$|fc|fd|fe80:|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/i.test(ip)
  )
    return UNKNOWN;
  const cached = geoCache.get(ip);
  if (cached && Date.now() - cached.at < GEO_TTL) return { country: cached.country, city: cached.city };
  try {
    const r = await fetch(
      `https://ipwho.is/${encodeURIComponent(ip)}?fields=success,country_code,city`,
      { signal: AbortSignal.timeout(1500), headers: { Accept: "application/json" } }
    );
    if (r.ok) {
      const j = (await r.json()) as { success?: boolean; country_code?: string; city?: string };
      if (j.success && j.country_code && /^[A-Z]{2}$/i.test(j.country_code)) {
        return remember(
          ip,
          { country: j.country_code.toUpperCase(), city: String(j.city || "").slice(0, 80) },
          GEO_TTL
        );
      }
    }
  } catch {
    /* ignore */
  }
  // A failed lookup is retried, but not on every pageview of the same reader.
  return remember(ip, UNKNOWN, GEO_MISS_TTL);
}

function safeDecode(v: string): string {
  try {
    return decodeURIComponent(v);
  } catch {
    return v;
  }
}

/* Crawlers, link previewers and test tools. Googlebot runs JavaScript and so
   runs track.js; its user agent also says Chrome and, for the smartphone
   crawler, Android Mobile, so without this it is counted as a phone reader. */
const BOT_UA =
  /(?<!cu)bot\b|bot\/|crawl|spider|slurp|bingpreview|mediapartners|adsbot|headless|lighthouse|pagespeed|gtmetrix|pingdom|uptime|monitor|facebookexternalhit|facebookcatalog|meta-externalagent|linkedinbot|embedly|quora link preview|whatsapp|telegrambot|discordbot|slackbot|skypeuripreview|vkshare|preview|python|curl|wget|axios|node-fetch|undici|go-http-client|okhttp|java\/|libwww|httpclient|phantomjs|puppeteer|playwright|selenium|chrome-lighthouse|ahrefs|semrush|mj12|dotbot|petalbot|bytespider|gptbot|claudebot|ccbot|perplexity|applebot|yandexbot|baiduspider|duckduckbot|sogou|exabot|ia_archiver|archive\.org/i;

function isBot(ua: string): boolean {
  return !ua || ua.length < 20 || BOT_UA.test(ua);
}

/* The referrer's host, or null when there is none worth keeping. The site's
   own hosts are internal clicks, not sources. Android apps send
   android-app://<package>/, which is kept as the package name. */
function referrerHost(ref: string | null): string | null {
  if (!ref) return null;
  let host: string;
  try {
    host = new URL(ref).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
  if (!host || isSelfHost(host)) return null;
  return host.slice(0, 200);
}

const clip = (v: unknown, n: number) => (typeof v === "string" ? v : "").slice(0, n) || null;

export async function POST(req: Request) {
  const headers = cors(req.headers.get("origin"));
  if (!hasDb()) return new NextResponse(null, { status: 204, headers }); // silently no-op until DB added

  // Rate-limit and size-check before parsing: an over-quota caller should not
  // be able to make this process buffer and parse anything at all.
  const ip = clientIp(req);
  if (!rateLimit(`track:${ip}`, 240, 10 * 60 * 1000).ok) {
    return new NextResponse(null, { status: 204, headers });
  }
  if (Number(req.headers.get("content-length") || 0) > 16_000) {
    return new NextResponse(null, { status: 204, headers });
  }

  const ua = req.headers.get("user-agent") || "";
  if (isBot(ua)) return new NextResponse(null, { status: 204, headers });

  /* track.js sends text/plain so its beacon never needs a CORS preflight;
     older copies still cached in visitors' browsers send application/json.
     Both are the same JSON text. */
  let b: Record<string, unknown> = {};
  try {
    const text = await req.text();
    if (text.length > 16_000) return new NextResponse(null, { status: 204, headers });
    const parsed: unknown = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("shape");
    b = parsed as Record<string, unknown>;
  } catch {
    return new NextResponse(null, { status: 204, headers });
  }

  // An unknown type is dropped, not stored as a pageview: a new kind of ping
  // must never inflate the view count.
  const type = b.type === "event" || b.type === "leave" || b.type === "pageview" ? b.type : null;
  if (!type) return new NextResponse(null, { status: 204, headers });
  const sid = clip(b.sid, 60) || "anon";
  const vid = clip(b.vid, 60) || "anon";
  const { device, browser, os } = parseUA(ua);

  try {
    await ensureSchema();
    // Locations are read from pageviews only, so only they pay for a lookup.
    const { country, city } = type === "pageview" ? await geo(req, ip) : { country: null, city: null };
    const host = type === "pageview" ? referrerHost(clip(b.referrer, 300)) : null;
    const duration =
      typeof b.duration === "number" && Number.isFinite(b.duration)
        ? Math.max(0, Math.min(Math.round(b.duration), 86400))
        : null;
    const data = safeEventData(b.data);
    /* track.js sends a page view's running totals each time the page is
       hidden, under one id per view. Keep one row per view with the latest
       totals, so time on page and read-through count each view once. Copies
       of track.js without the id still insert one row, as before. */
    const raw = b.data && typeof b.data === "object" ? (b.data as Record<string, unknown>) : null;
    const pv = type === "leave" && typeof raw?.pv === "string" ? clip(raw.pv, 40) : "";
    if (pv) {
      const updated = await q<{ id: number }>(
        `UPDATE events
            SET duration = GREATEST(COALESCE(duration, 0), COALESCE($4::int, 0)),
                event_data = $5::jsonb,
                ts = now()
          WHERE visitor_id = $1 AND ts > now() - interval '12 hours'
            AND type = 'leave' AND session_id = $2 AND event_data->>'pv' = $3
          RETURNING id`,
        [vid, sid, pv, duration, data]
      );
      if (updated.length) return new NextResponse(null, { status: 204, headers });
    }
    await q(
      `INSERT INTO events
        (session_id, visitor_id, type, path, referrer_host, device, browser, os, country, city, event_name, utm_source, utm_medium, utm_campaign, duration, event_data)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
      [
        sid,
        vid,
        type,
        clip(b.path, 300),
        host,
        device,
        browser,
        os,
        country,
        city,
        clip(b.event_name, 80),
        clip(b.utm_source, 80),
        clip(b.utm_medium, 80),
        clip(b.utm_campaign, 80),
        duration,
        data,
      ]
    );
  } catch {
    /* never break the visitor's page over analytics */
  }
  return new NextResponse(null, { status: 204, headers });
}

/* Events record the SHAPE of an interaction, never who performed it. Anything
   that looks like a person — name, email, phone, message — is dropped here
   rather than written into a store with no retention policy. */
const PERSONAL = /^(name|email|e-mail|mail|phone|tel|mobile|message|address|ip|user)$/i;

function safeEventData(raw: unknown): string | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const out: Record<string, string | number | boolean> = {};
  let n = 0;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (n >= 12) break;
    if (PERSONAL.test(k)) continue;
    if (typeof v === "string") out[k.slice(0, 40)] = v.slice(0, 120);
    else if (typeof v === "number" || typeof v === "boolean") out[k.slice(0, 40)] = v;
    else continue;
    n++;
  }
  return n ? JSON.stringify(out) : null;
}
