"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { rpc, RpcError } from "../rpc";
import { SITE_URL } from "../config";
import type { SectionProps } from "../types";
import { EmptyState, Pagination, Segmented, relativeTime } from "../ui";
import { BarList, ChartLegend, DeltaChip, FunnelBars, LineChart, Sparkline } from "../charts";
import { fmtDate, getLang, t, useLang, type Lang } from "../i18n";
import "../styles/analytics.css";

/* «الزيارات»: the one place that answers "how is my site doing?" in full.

   The range switch at the top governs every figure on the screen. Each panel
   loads, fails and empties on its own (Promise.allSettled), so one broken query
   costs one panel and never the page. While a new range loads, the old figures
   stay on screen dimmed rather than blanking; a response that arrives after a
   newer range was picked is dropped, so a fast run of clicks can never leave
   one range's numbers under another range's label.

   The server sends every label in Arabic with its English twin beside it
   (`label` / `labelEn` and so on), so a switch of language redraws the screen
   without fetching anything again. */

/* ------------------------------------------------------------------ shapes */

type Totals = {
  pageViews: number;
  visitors: number;
  newVisitors: number;
  returningVisitors: number;
  sessions: number;
  engagedSessions: number;
  engagedRate: number;
  bounceRate: number;
  avgSessionSec: number;
  ctaClicks: number;
  enquiries: number;
  signups: number;
  conversionRate: number;
};

type Overview = {
  range: { days: number; from: string; to: string; tz: string; bucket: "day" | "week" };
  totals: Totals;
  previous: Totals | null;
  series: { d: string; views: number; visitors: number; sessions: number }[];
};

type Breakdowns = {
  pages: { path: string; label: string; labelEn?: string; views: number; visitors: number; avgSec: number }[];
  entryPages: { path: string; label: string; labelEn?: string; sessions: number }[];
  channels: { k: string; label: string; labelEn?: string; sessions: number }[];
  referrers: { host: string; sessions: number }[];
  countries: { k: string; labelEn?: string; visitors: number }[];
  cities: { k: string; labelEn?: string; visitors: number }[];
  unknownLocationVisitors: number;
  devices: { k: string; label: string; labelEn?: string; sessions: number }[];
  browsers: { k: string; sessions: number }[];
  os: { k: string; sessions: number }[];
  utm: { source: string; medium: string | null; campaign: string | null; sessions: number; visitors: number }[];
};

type Conversions = {
  funnel: {
    visitors: number;
    contactPageVisitors: number;
    ctaClicks: number;
    enquiries: number;
    replied: number;
    signups: number;
  };
  events: { k: string; label: string; labelEn?: string; n: number; people: number }[];
  enquiriesBySource: { k: string; labelEn?: string; n: number }[];
};

type Live = { now: number; pages: { path: string; label: string; labelEn?: string; visitors: number }[] };

type SessionRow = {
  sessionId: string;
  startedAt: string;
  entryPage: string;
  entryLabel: string;
  entryLabelEn?: string;
  channel: string;
  channelEn?: string;
  referrer: string | null;
  pages: number;
  durationSec: number;
  device: string;
  deviceEn?: string;
  browser: string;
  os: string;
  location: string;
  locationEn?: string;
  converted: boolean;
};
type Sessions = { items: SessionRow[]; total: number; page: number; pageSize: number };

type ArticleRow = {
  slug: string;
  title: string;
  views: number;
  readers: number;
  avgSeconds: number;
  readThrough: number | null;
};

/** A panel's data: still coming, failed, or here (and for which range).
 *  A failure's own fallback text carries its English (`messageEn`); a message
 *  from the server is already in the language it was asked in. */
type Slot<T> =
  | { state: "loading" }
  | { state: "error"; message: string; messageEn?: string }
  | { state: "ok"; data: T; days: number };

/* ------------------------------------------------------------------ ranges */

/* "0" is since the beginning; the server reads it as no lower bound. */
type RangeKey = "7" | "30" | "90" | "365" | "0";

/** One string in both languages, for tables built before any render. Shown
 *  with say(), which picks the language on screen when it is drawn. */
type Pair = { ar: string; en: string };
const say = (p: Pair) => t(p.ar, p.en);

/* Western digits, as everywhere else in the dashboard. */
const RANGES: { value: RangeKey; ar: string; en: string }[] = [
  { value: "7", ar: "7 أيام", en: "7 days" },
  { value: "30", ar: "30 يومًا", en: "30 days" },
  { value: "90", ar: "90 يومًا", en: "90 days" },
  { value: "365", ar: "سنة", en: "1 year" },
  { value: "0", ar: "منذ البداية", en: "All time" },
];

const COMPARED_WITH: Record<RangeKey, Pair | null> = {
  "7": { ar: "مقارنة بالأيام السبعة التي قبلها", en: "Compared with the previous 7 days" },
  "30": { ar: "مقارنة بالثلاثين يومًا التي قبلها", en: "Compared with the previous 30 days" },
  "90": { ar: "مقارنة بالتسعين يومًا التي قبلها", en: "Compared with the previous 90 days" },
  "365": { ar: "مقارنة بالسنة التي قبلها", en: "Compared with the previous year" },
  "0": null,
};

const RANGE_KEY = "rk-admin-analytics-range";
const PLACE_KEY = "rk-admin-analytics-place";
const TZ = "Asia/Damascus";
const LIVE_EVERY_MS = 30_000;

/* ----------------------------------------------------------------- formats */

// Counts may still arrive as ::text casts from an older server; read them all.
const N = (v: unknown) => Number(v ?? 0) || 0;
const en = (n: number) => Math.round(n).toLocaleString("en");

function pct(x: number): string {
  const p = x * 100;
  if (p === 0) return "0%";
  return `${p < 10 ? p.toFixed(1).replace(/\.0$/, "") : Math.round(p)}%`;
}

function duration(sec: number): string {
  const s = Math.round(sec);
  if (s <= 0) return "—";
  if (s < 60) return t(`${s} ث`, `${s}s`);
  const m = Math.floor(s / 60);
  const r = s % 60;
  if (m < 60) return r ? t(`${m} د ${r} ث`, `${m}m ${r}s`) : t(`${m} د`, `${m}m`);
  const h = Math.floor(m / 60);
  const mm = m % 60;
  return mm ? t(`${h} س ${mm} د`, `${h}h ${mm}m`) : t(`${h} س`, `${h}h`);
}

/* Arabic counts of people: one, two, a few, many. */
function visitorsNom(n: number): string {
  if (n === 1) return "زائر واحد";
  if (n === 2) return "زائران";
  if (n >= 3 && n <= 10) return `${en(n)} زوّار`;
  return `${en(n)} زائرًا`;
}
function visitorsGen(n: number): string {
  if (n === 1) return "زائر واحد";
  if (n === 2) return "زائرَين";
  if (n >= 3 && n <= 10) return `${en(n)} زوّار`;
  return `${en(n)} زائرًا`;
}

/* English counts need only one and the rest. */
const countEn = (n: number, one: string, other: string) => `${en(n)} ${n === 1 ? one : other}`;
const visitorsEn = (n: number) => countEn(n, "visitor", "visitors");

/* Dates are written by fmtDate in the language on screen, Western digits
   either way. These are only the options, fixed here; the words are chosen
   each time one is drawn.

   A series day is a local calendar date ("2026-11-29"), already bucketed in
   the owner's zone by the server. Read it at noon UTC and print it in UTC, so
   no zone arithmetic can move it to a neighbouring day. */
const DAY: Intl.DateTimeFormatOptions = { day: "numeric", month: "long", timeZone: "UTC" };
const DAY_YEAR: Intl.DateTimeFormatOptions = { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" };
/* Instants (range ends, session starts) are printed in the owner's zone. */
const INSTANT_DAY: Intl.DateTimeFormatOptions = { day: "numeric", month: "long", year: "numeric", timeZone: TZ };
const INSTANT: Intl.DateTimeFormatOptions = {
  day: "numeric",
  month: "long",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
  timeZone: TZ,
};

const seriesDay = (d: string, withYear: boolean) => {
  const date = new Date(`${d.slice(0, 10)}T12:00:00Z`);
  if (Number.isNaN(date.getTime())) return d;
  return fmtDate(date, withYear ? DAY_YEAR : DAY);
};
const instant = (iso: string, opts: Intl.DateTimeFormatOptions) => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : fmtDate(date, opts);
};

const CHANNELS: Record<string, Pair> = {
  direct: { ar: "مباشر", en: "Direct" },
  search: { ar: "محركات البحث", en: "Search engines" },
  social: { ar: "شبكات التواصل", en: "Social media" },
  referral: { ar: "مواقع أخرى", en: "Other sites" },
  email: { ar: "البريد", en: "Email" },
  campaign: { ar: "حملات", en: "Campaigns" },
};
const DEVICES: Record<string, Pair> = {
  mobile: { ar: "جوال", en: "Mobile" },
  tablet: { ar: "لوحي", en: "Tablet" },
  desktop: { ar: "حاسوب", en: "Desktop" },
};

/** The name a lookup table gives a key, in the language on screen; undefined
 *  when the table has no such key (never one inherited from Object). */
const named = (m: Record<string, Pair>, k: string): string | undefined =>
  Object.prototype.hasOwnProperty.call(m, k) ? say(m[k]) : undefined;

/** A label the server sent in Arabic with its English twin. A server from
 *  before the twins sent the Arabic alone, which then stands for both. */
const pick = (ar: string | null | undefined, enText?: string | null) => t(ar || "", enText || ar || "");

const isUnknown = (k: string | null | undefined) =>
  !k || /^(unknown|غير معروف|—|-|null|undefined)$/i.test(k.trim());

/* Countries may come as ISO codes ("SA") or as names ("Saudi Arabia").
   A code gets its flag and its name in the language on screen; a name is
   shown as it came, or as its English twin when the screen is in English. */
const regionNames: Partial<Record<Lang, Intl.DisplayNames | null>> = {};
function countryLabel(k: string, labelEn?: string): ReactNode {
  if (isUnknown(k)) return t("غير معروف", "Unknown");
  const code = k.trim().toUpperCase();
  if (/^[A-Z]{2}$/.test(code)) {
    const lang = getLang();
    if (regionNames[lang] === undefined) {
      try {
        regionNames[lang] = new Intl.DisplayNames([lang], { type: "region" });
      } catch {
        regionNames[lang] = null;
      }
    }
    const name = regionNames[lang]?.of(code) ?? code;
    const flag = String.fromCodePoint(...[...code].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));
    return (
      <>
        <span className="an-flag" aria-hidden="true">
          {flag}
        </span>
        {name}
      </>
    );
  }
  return <span dir="auto">{pick(k, labelEn)}</span>;
}
const placeLabel = (k: string, labelEn?: string): ReactNode =>
  isUnknown(k) ? t("غير معروف", "Unknown") : <span dir="auto">{pick(k, labelEn)}</span>;

const errMessage = (r: PromiseRejectedResult): { message: string; messageEn?: string } =>
  r.reason instanceof RpcError
    ? { message: r.reason.message }
    : { message: "تعذّر تحميل هذا الجزء.", messageEn: "Couldn't load this part." };

function settle<T>(r: PromiseSettledResult<T>, days: number, fill: (v: T) => T = (v) => v): Slot<T> {
  return r.status === "fulfilled"
    ? { state: "ok", data: fill(r.value), days }
    : { state: "error", ...errMessage(r) };
}

/* A list the server leaves out renders as an empty panel, not a crash that
   takes every other panel down with it. */
const list = <T,>(v: T[] | null | undefined): T[] => (Array.isArray(v) ? v : []);

const fillOverview = (o: Overview): Overview => ({ ...o, series: list(o?.series) });
const fillBreakdowns = (b: Breakdowns): Breakdowns => ({
  ...b,
  pages: list(b?.pages),
  entryPages: list(b?.entryPages),
  channels: list(b?.channels),
  referrers: list(b?.referrers),
  countries: list(b?.countries),
  cities: list(b?.cities),
  devices: list(b?.devices),
  browsers: list(b?.browsers),
  os: list(b?.os),
  utm: list(b?.utm),
});
const fillConversions = (c: Conversions): Conversions => ({
  ...c,
  funnel: c?.funnel ?? { visitors: 0, contactPageVisitors: 0, ctaClicks: 0, enquiries: 0, replied: 0, signups: 0 },
  events: list(c?.events),
  enquiriesBySource: list(c?.enquiriesBySource),
});
const fillArticles = (a: { items: ArticleRow[] }) => ({ items: list(a?.items) });
const fillSessions = (s: Sessions): Sessions => ({ ...s, items: list(s?.items) });

function readStored<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const v = window.localStorage.getItem(key);
    return v && (allowed as readonly string[]).includes(v) ? (v as T) : fallback;
  } catch {
    return fallback;
  }
}
function store(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* private mode or blocked storage: the choice just is not remembered */
  }
}

/* ================================================================= screen */

export default function AnalyticsSection(_props: SectionProps) {
  useLang();
  const [range, setRange] = useState<RangeKey>("30");
  const [restored, setRestored] = useState(false);
  const days = Number(range);

  const [overview, setOverview] = useState<Slot<Overview>>({ state: "loading" });
  const [breakdowns, setBreakdowns] = useState<Slot<Breakdowns>>({ state: "loading" });
  const [conversions, setConversions] = useState<Slot<Conversions>>({ state: "loading" });
  const [articles, setArticles] = useState<Slot<{ items: ArticleRow[] }>>({ state: "loading" });
  const [sessions, setSessions] = useState<Slot<Sessions>>({ state: "loading" });
  const [live, setLive] = useState<Live | null>(null);
  const [liveFailed, setLiveFailed] = useState(false);
  const [page, setPage] = useState(1);
  // The page the sessions on screen were fetched for (the server may clamp it).
  const [shownPage, setShownPage] = useState(1);
  const [busy, setBusy] = useState(false);
  const [nonce, setNonce] = useState(0);

  const alive = useRef(true);
  const rangeSeq = useRef(0);
  const sessionSeq = useRef(0);
  const liveSeq = useRef(0);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  // The remembered range is read after mount: localStorage does not exist on
  // the server, and reading it during render would mismatch the first paint.
  useEffect(() => {
    setRange(readStored(RANGE_KEY, RANGES.map((r) => r.value), "30"));
    setRestored(true);
  }, []);

  const pickRange = (r: RangeKey) => {
    setRange(r);
    setPage(1);
    store(RANGE_KEY, r);
  };

  /* ---- everything the range governs, in one settled batch */
  useEffect(() => {
    if (!restored) return;
    const my = ++rangeSeq.current;
    setBusy(true);
    // A panel that failed last time shows its skeleton again while it retries;
    // one that has data keeps it, dimmed, until the new figures land.
    const retrying = <T,>(s: Slot<T>): Slot<T> => (s.state === "error" ? { state: "loading" } : s);
    setOverview(retrying);
    setBreakdowns(retrying);
    setConversions(retrying);
    setArticles(retrying);

    void Promise.allSettled([
      rpc.analytics.overview<Overview>({ days }),
      rpc.analytics.breakdowns<Breakdowns>({ days }),
      rpc.analytics.conversions<Conversions>({ days }),
      rpc.analytics.articlePerformance<{ items: ArticleRow[] }>({ days }),
    ]).then(([o, b, c, a]) => {
      if (!alive.current || my !== rangeSeq.current) return;
      setOverview(settle(o, days, fillOverview));
      setBreakdowns(settle(b, days, fillBreakdowns));
      setConversions(settle(c, days, fillConversions));
      setArticles(settle(a, days, fillArticles));
      setBusy(false);
    });
  }, [days, nonce, restored]);

  /* ---- recent sessions: the range plus a page */
  useEffect(() => {
    if (!restored) return;
    const my = ++sessionSeq.current;
    setSessions((s) => (s.state === "error" ? { state: "loading" } : s));
    rpc.analytics
      .sessions<Sessions>({ days, page })
      .then(
        (data) => ({ state: "ok", data: fillSessions(data), days }) as Slot<Sessions>,
        (e) =>
          ({
            state: "error",
            ...(e instanceof RpcError
              ? { message: e.message }
              : { message: "تعذّر تحميل آخر الزيارات.", messageEn: "Couldn't load recent visits." }),
          }) as Slot<Sessions>
      )
      .then((slot) => {
        if (!alive.current || my !== sessionSeq.current) return;
        setSessions(slot);
        setShownPage(page);
      });
  }, [days, page, nonce, restored]);

  /* ---- who is on the site right now, every 30 seconds while the tab is visible */
  const pollLive = useCallback(() => {
    if (typeof document !== "undefined" && document.hidden) return;
    const my = ++liveSeq.current;
    rpc.analytics
      .live<Live>({})
      .then((l) => {
        if (!alive.current || my !== liveSeq.current) return;
        setLive({ now: N(l.now), pages: l.pages ?? [] });
        setLiveFailed(false);
      })
      .catch(() => {
        if (!alive.current || my !== liveSeq.current) return;
        setLiveFailed(true);
      });
  }, []);

  useEffect(() => {
    pollLive();
    const t = window.setInterval(pollLive, LIVE_EVERY_MS);
    const onVis = () => {
      if (!document.hidden) pollLive();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.clearInterval(t);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [pollLive]);

  const reload = () => {
    setNonce((n) => n + 1);
    pollLive();
  };

  /* ---- derived */
  const ov = overview.state === "ok" ? overview.data : null;
  const noTraffic = !!ov && N(ov.totals?.pageViews) === 0 && N(ov.totals?.visitors) === 0;
  const stale = <T,>(s: Slot<T>) => s.state === "ok" && s.days !== days;

  return (
    <div className="an-root">
      <div className="an-toolbar">
        <Segmented
          value={range}
          options={RANGES.map((r) => ({ value: r.value, label: t(r.ar, r.en) }))}
          onChange={pickRange}
          ariaLabel={t("المدة الزمنية لكل الأرقام في هذه الصفحة", "Time range for every figure on this page")}
        />
        <LiveBadge live={live} failed={liveFailed} />
        <span className="an-toolbar-end">
          {busy ? (
            <span className="adm-muted" role="status">
              {t("جارٍ التحديث…", "Updating…")}
            </span>
          ) : (
            <button type="button" className="adm-link" onClick={reload}>
              {t("تحديث", "Refresh")}
            </button>
          )}
        </span>
      </div>

      <RangeCaption overview={overview} days={days} range={range} />

      <Kpis slot={overview} stale={stale(overview)} range={range} onRetry={reload} />

      {noTraffic && !stale(overview) ? (
        <section className="adm-panel">
          <EmptyState
            title={t("لا زيارات في هذه المدة", "No visits in this period")}
            body={t(
              "تظهر هنا كل التفاصيل تلقائيًا بمجرد وصول زوّار إلى الموقع المنشور: الصفحات التي يفتحونها، ومن أين جاؤوا، وماذا يضغطون.",
              "Every detail shows up here on its own as soon as visitors reach the live site: the pages they open, where they came from and what they click."
            )}
            actionLabel={range !== "0" ? t("عرض منذ البداية", "Show all time") : t("تحديث", "Refresh")}
            onAction={() => (range !== "0" ? pickRange("0") : reload())}
          />
        </section>
      ) : (
        <>
          <TrendPanel slot={overview} stale={stale(overview)} onRetry={reload} />

          <FunnelPanel slot={conversions} stale={stale(conversions)} onRetry={reload} />

          <div className="an-grid an-grid-2">
            <Panel
              title={t("من أين جاؤوا", "Where they came from")}
              kicker={t("القنوات", "Channels")}
              slot={breakdowns}
              stale={stale(breakdowns)}
              onRetry={reload}
            >
              {(b) => {
                const rows = b.channels.filter((c) => N(c.sessions) > 0);
                const total = rows.reduce((s, c) => s + N(c.sessions), 0);
                return rows.length ? (
                  <BarList
                    total={total}
                    unit={t("زيارة", "visits")}
                    rows={rows.map((c) => ({
                      key: c.k,
                      label: pick(c.label, c.labelEn) || named(CHANNELS, c.k) || c.k,
                      n: N(c.sessions),
                    }))}
                  />
                ) : (
                  <Empty>{t("لا زيارات في هذه المدة، فلا مصادر تُعرض.", "No visits in this period, so there are no sources to show.")}</Empty>
                );
              }}
            </Panel>
            <Panel
              title={t("المواقع المحيلة", "Referring sites")}
              kicker={t("روابط من مواقع أخرى", "Links from other sites")}
              slot={breakdowns}
              stale={stale(breakdowns)}
              onRetry={reload}
            >
              {(b) =>
                b.referrers.length ? (
                  <BarList
                    unit={t("زيارة", "visits")}
                    rows={b.referrers.slice(0, 10).map((r) => ({
                      key: r.host,
                      label: <span dir="ltr">{r.host}</span>,
                      n: N(r.sessions),
                    }))}
                  />
                ) : (
                  <Empty>
                    {t(
                      "لم يصل أحد عبر رابط في موقع آخر خلال هذه المدة.",
                      "No one arrived through a link on another site in this period."
                    )}
                  </Empty>
                )
              }
            </Panel>
          </div>

          <PagesPanel slot={breakdowns} stale={stale(breakdowns)} onRetry={reload} />

          <div className="an-grid an-grid-2">
            <Panel
              title={t("صفحات الدخول", "Entry pages")}
              kicker={t("أول صفحة في كل زيارة", "The first page of each visit")}
              slot={breakdowns}
              stale={stale(breakdowns)}
              onRetry={reload}
            >
              {(b) => {
                const total = b.entryPages.reduce((s, p) => s + N(p.sessions), 0);
                return b.entryPages.length ? (
                  <BarList
                    total={total}
                    unit={t("زيارة", "visits")}
                    rows={b.entryPages.slice(0, 10).map((p) => {
                      const label = pick(p.label, p.labelEn);
                      return {
                        key: p.path,
                        label: <span dir="auto">{label || p.path}</span>,
                        sub: label && label !== p.path ? <span dir="ltr">{p.path}</span> : undefined,
                        n: N(p.sessions),
                      };
                    })}
                  />
                ) : (
                  <Empty>{t("الصفحة الأولى التي يدخل منها كل زائر تظهر هنا.", "The first page each visitor lands on shows up here.")}</Empty>
                );
              }}
            </Panel>
            <PlacesPanel slot={breakdowns} stale={stale(breakdowns)} onRetry={reload} />
          </div>

          <div className="an-grid an-grid-3">
            <Panel title={t("الأجهزة", "Devices")} slot={breakdowns} stale={stale(breakdowns)} onRetry={reload}>
              {(b) => (
                <ShareRows
                  rows={b.devices.map((d) => ({
                    key: d.k,
                    label: pick(d.label, d.labelEn) || named(DEVICES, d.k) || placeLabel(d.k),
                    n: N(d.sessions),
                  }))}
                  empty={t("لا بيانات أجهزة في هذه المدة.", "No device data in this period.")}
                />
              )}
            </Panel>
            <Panel title={t("المتصفحات", "Browsers")} slot={breakdowns} stale={stale(breakdowns)} onRetry={reload}>
              {(b) => (
                <ShareRows
                  rows={b.browsers.map((d) => ({ key: d.k, label: placeLabel(d.k), n: N(d.sessions) }))}
                  empty={t("لا بيانات متصفحات في هذه المدة.", "No browser data in this period.")}
                />
              )}
            </Panel>
            <Panel title={t("أنظمة التشغيل", "Operating systems")} slot={breakdowns} stale={stale(breakdowns)} onRetry={reload}>
              {(b) => (
                <ShareRows
                  rows={b.os.map((d) => ({ key: d.k, label: placeLabel(d.k), n: N(d.sessions) }))}
                  empty={t("لا بيانات أنظمة في هذه المدة.", "No operating system data in this period.")}
                />
              )}
            </Panel>
          </div>

          <div className="an-grid an-grid-2">
            <EventsPanel slot={conversions} stale={stale(conversions)} onRetry={reload} />
            <UtmPanel slot={breakdowns} stale={stale(breakdowns)} onRetry={reload} />
          </div>

          <ArticlesPanel slot={articles} stale={stale(articles)} onRetry={reload} />

          <SessionsPanel
            slot={sessions}
            stale={stale(sessions) || (sessions.state === "ok" && shownPage !== page)}
            onRetry={reload}
            onPage={(p) => setPage(p)}
          />
        </>
      )}

      <p className="an-foot">
        <a className="adm-link" href={`${SITE_URL}/?rk_ignore=1`} target="_blank" rel="noopener noreferrer">
          {t("استثني زياراتي ↗", "Exclude my visits ↗")}
        </a>
        <span>
          {t(
            "افتحي هذا الرابط مرة واحدة من كل جهاز ومتصفح تستعملينه، فلا تُحسب زياراتك لموقعك ضمن هذه الأرقام.",
            "Open this link once on every device and browser you use, so your own visits to your site are not counted in these figures."
          )}
        </span>
      </p>
    </div>
  );
}

/* ============================================================ pieces */

function Empty({ children }: { children: ReactNode }) {
  return <p className="an-empty">{children}</p>;
}

function Skeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="an-skel" aria-hidden="true">
      {Array.from({ length: rows }, (_, i) => (
        <span key={i} style={{ width: `${92 - i * 13}%` }} />
      ))}
    </div>
  );
}

function SlotBody<T>({
  slot,
  onRetry,
  skeleton = 4,
  children,
}: {
  slot: Slot<T>;
  onRetry: () => void;
  skeleton?: number;
  children: (data: T) => ReactNode;
}) {
  useLang();
  if (slot.state === "loading")
    return (
      <>
        <span className="adm-sr" role="status">
          {t("جارٍ التحميل…", "Loading…")}
        </span>
        <Skeleton rows={skeleton} />
      </>
    );
  if (slot.state === "error")
    return (
      <div className="an-error" role="alert">
        <p>{slot.messageEn === undefined ? slot.message : t(slot.message, slot.messageEn)}</p>
        <button type="button" className="adm-link" onClick={onRetry}>
          {t("إعادة المحاولة", "Try again")}
        </button>
      </div>
    );
  return <>{children(slot.data)}</>;
}

function Panel<T>({
  title,
  kicker,
  aside,
  slot,
  stale,
  onRetry,
  skeleton,
  className = "",
  children,
}: {
  title: string;
  kicker?: string;
  aside?: ReactNode;
  slot: Slot<T>;
  stale: boolean;
  onRetry: () => void;
  skeleton?: number;
  className?: string;
  children: (data: T) => ReactNode;
}) {
  return (
    <section
      className={`adm-panel an-panel ${stale ? "is-stale" : ""} ${className}`}
      aria-busy={stale || slot.state === "loading"}
    >
      <div className="an-panel-head">
        <div>
          {kicker && <p className="an-kicker">{kicker}</p>}
          <h2>{title}</h2>
        </div>
        {aside}
      </div>
      <SlotBody slot={slot} onRetry={onRetry} skeleton={skeleton}>
        {children}
      </SlotBody>
    </section>
  );
}

function ShareRows({ rows, empty }: { rows: { key: string; label: ReactNode; n: number }[]; empty: string }) {
  useLang();
  const list = rows.filter((r) => r.n > 0);
  if (!list.length) return <Empty>{empty}</Empty>;
  const total = list.reduce((s, r) => s + r.n, 0);
  return <BarList total={total} unit={t("زيارة", "visits")} rows={list.slice(0, 8)} />;
}

/* ---------------------------------------------------------------- toolbar */

function LiveBadge({ live, failed }: { live: Live | null; failed: boolean }) {
  useLang();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (!live) {
    return (
      <span className="an-live is-idle">
        <i className="an-live-dot" aria-hidden="true" />
        {failed ? t("تعذّر معرفة من على الموقع الآن", "Couldn't tell who is on the site now") : "…"}
      </span>
    );
  }

  const n = live.now;
  const text =
    n === 0 ? t("لا أحد على الموقع الآن", "No one on the site now") : t(`${visitorsNom(n)} الآن`, `${visitorsEn(n)} now`);
  const pages = live.pages.filter((p) => N(p.visitors) > 0);

  return (
    <div className="an-live-wrap" ref={box}>
      <button
        type="button"
        className={`an-live ${n > 0 ? "is-on" : "is-idle"}`}
        aria-expanded={open}
        aria-controls="an-live-pages"
        disabled={!pages.length}
        onClick={() => setOpen((o) => !o)}
        title={t("في آخر 5 دقائق، يتحدّث كل 30 ثانية", "In the last 5 minutes, updated every 30 seconds")}
      >
        <i className="an-live-dot" aria-hidden="true" />
        <span aria-live="polite">{text}</span>
        {failed && <span className="adm-sr">{t(" (آخر رقم معروف)", " (last known figure)")}</span>}
      </button>
      {open && pages.length > 0 && (
        <div className="an-live-pop" id="an-live-pages">
          <p className="an-kicker">{t("يتصفّحون الآن", "Browsing now")}</p>
          <ul>
            {pages.map((p) => (
              <li key={p.path}>
                <span dir="auto">{pick(p.label, p.labelEn) || p.path}</span>
                <b>{en(N(p.visitors))}</b>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function RangeCaption({ overview, days, range }: { overview: Slot<Overview>; days: number; range: RangeKey }) {
  useLang();
  if (overview.state !== "ok" || overview.days !== days) return <p className="an-caption">&nbsp;</p>;
  const r = overview.data.range;
  const from = r?.from ? instant(r.from, INSTANT_DAY) : "";
  const to = r?.to ? instant(r.to, INSTANT_DAY) : "";
  if (!from || !to) return <p className="an-caption">&nbsp;</p>;
  const compared = COMPARED_WITH[range];
  return (
    <p className="an-caption">
      {range === "0"
        ? t(`منذ أول زيارة في ${from} حتى ${to}`, `From the first visit on ${from} to ${to}`)
        : t(`من ${from} إلى ${to}`, `From ${from} to ${to}`)}
      {compared && <span> · {say(compared)}</span>}
      {r.bucket === "week" && <span> · {t("كل نقطة في المنحنى أسبوع", "Each point on the chart is a week")}</span>}
    </p>
  );
}

/* ------------------------------------------------------------------- KPIs */

type KpiDef = {
  key: keyof Totals;
  label: string;
  hint: string;
  format: (n: number) => string;
  spark?: "views" | "visitors" | "sessions";
  sub?: (t: Totals) => string | null;
};

/* A function, not a constant: the labels are read in the language on screen
   each time the cards are drawn. */
function kpiDefs(): KpiDef[] {
  return [
    {
      key: "pageViews",
      label: t("المشاهدات", "Views"),
      hint: t("كل فتح لصفحة من موقعك", "Every time a page of your site is opened"),
      format: en,
      spark: "views",
    },
    {
      key: "visitors",
      label: t("الزوّار", "Visitors"),
      hint: t("أشخاص مختلفون، كلٌّ يُحسب مرة", "Different people, each counted once"),
      format: en,
      spark: "visitors",
      sub: (v) =>
        N(v.visitors) > 0
          ? t(
              `منهم ${en(N(v.newVisitors))} جديد و${en(N(v.returningVisitors))} عائد`,
              `${en(N(v.newVisitors))} new and ${en(N(v.returningVisitors))} returning`
            )
          : null,
    },
    {
      key: "sessions",
      label: t("الزيارات", "Visits"),
      hint: t("جلسات التصفّح المتصلة", "Continuous browsing sessions"),
      format: en,
      spark: "sessions",
    },
    {
      key: "engagedRate",
      label: t("نسبة التفاعل", "Engagement rate"),
      hint: t(
        "زيارات فتحت صفحتين، أو بقيت 10 ثوانٍ، أو ضغطت زرًا",
        "Visits that opened two pages, stayed 10 seconds or clicked a button"
      ),
      format: pct,
      sub: (v) =>
        N(v.sessions) > 0
          ? t(`${en(N(v.engagedSessions))} زيارة متفاعلة`, countEn(N(v.engagedSessions), "engaged visit", "engaged visits"))
          : null,
    },
    {
      key: "avgSessionSec",
      label: t("متوسط مدة الزيارة", "Average visit length"),
      hint: t("الوقت الذي تبقى فيه الصفحة أمام الزائر", "How long the page stays in front of the visitor"),
      format: duration,
    },
    {
      key: "ctaClicks",
      label: t("ضغطات أزرار التواصل", "Contact button clicks"),
      hint: t("واتساب والبريد ولينكدإن وأزرار التواصل", "WhatsApp, email, LinkedIn and contact buttons"),
      format: en,
    },
    {
      key: "enquiries",
      label: t("الرسائل", "Messages"),
      hint: t("رسائل وصلت من نموذج التواصل", "Messages from the contact form"),
      format: en,
      sub: (v) =>
        N(v.signups) > 0
          ? t(
              `و${en(N(v.signups))} اشتراك في النشرة`,
              `Plus ${countEn(N(v.signups), "newsletter signup", "newsletter signups")}`
            )
          : null,
    },
    {
      key: "conversionRate",
      label: t("نسبة التحويل", "Conversion rate"),
      hint: t("من كل 100 زائر، كم أرسل رسالة", "Out of every 100 visitors, how many sent a message"),
      format: pct,
    },
  ];
}

function Kpis({
  slot,
  stale,
  range,
  onRetry,
}: {
  slot: Slot<Overview>;
  stale: boolean;
  range: RangeKey;
  onRetry: () => void;
}) {
  useLang();
  if (slot.state === "error") {
    return (
      <section className="adm-panel an-panel">
        <SlotBody slot={slot} onRetry={onRetry}>
          {() => null}
        </SlotBody>
      </section>
    );
  }

  const data = slot.state === "ok" ? slot.data : null;
  const series = data?.series ?? [];
  const prev = data && range !== "0" ? data.previous : null;

  return (
    <div className={`an-kpis ${stale ? "is-stale" : ""}`} aria-busy={stale || slot.state === "loading"}>
      {kpiDefs().map((k) => {
        const value = data ? N(data.totals?.[k.key]) : 0;
        const before = prev ? N(prev[k.key]) : null;
        const sub = data?.totals && k.sub ? k.sub(data.totals) : null;
        return (
          <div key={k.key} className="an-kpi">
            <p className="an-kpi-label" title={k.hint}>
              {k.label}
            </p>
            {data ? (
              <>
                <div className="an-kpi-row">
                  <span className="an-kpi-num">{k.format(value)}</span>
                  <DeltaChip
                    current={value}
                    previous={before}
                    previousLabel={before !== null ? k.format(before) : undefined}
                  />
                </div>
                <p className="an-kpi-sub">{sub ?? k.hint}</p>
                {k.spark && series.length > 1 && (
                  <Sparkline values={series.map((s) => N(s[k.spark!]))} tone={k.key === "visitors" ? "ink" : "gold"} />
                )}
              </>
            ) : (
              <Skeleton rows={2} />
            )}
          </div>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------ trend */

function TrendPanel({ slot, stale, onRetry }: { slot: Slot<Overview>; stale: boolean; onRetry: () => void }) {
  useLang();
  return (
    <Panel
      title={t("المشاهدات والزوّار", "Views and visitors")}
      kicker={t("على امتداد المدة", "Across the period")}
      slot={slot}
      stale={stale}
      onRetry={onRetry}
      skeleton={6}
      aside={
        <ChartLegend
          items={[
            { label: t("المشاهدات", "Views"), tone: "gold" },
            { label: t("الزوّار", "Visitors"), tone: "ink" },
          ]}
        />
      }
    >
      {(o) => {
        const s = o.series ?? [];
        if (!s.length) return <Empty>{t("لا زيارات في هذه المدة بعد.", "No visits in this period yet.")}</Empty>;
        const withYear = s.length > 1 && s[0].d.slice(0, 4) !== s[s.length - 1].d.slice(0, 4);
        const week = o.range?.bucket === "week";
        const weekOf = week ? t("أسبوع ", "Week of ") : "";
        const labels = s.map((p) => weekOf + seriesDay(p.d, withYear));
        return (
          <LineChart
            ariaLabel={t("المشاهدات والزوّار على امتداد المدة المختارة", "Views and visitors across the chosen period")}
            labels={labels}
            series={[
              { key: "views", label: t("المشاهدات", "Views"), tone: "gold", area: true, values: s.map((p) => N(p.views)) },
              { key: "visitors", label: t("الزوّار", "Visitors"), tone: "ink", values: s.map((p) => N(p.visitors)) },
            ]}
          />
        );
      }}
    </Panel>
  );
}

/* ----------------------------------------------------------------- funnel */

const SOURCES: Record<string, Pair> = {
  contact: { ar: "صفحة التواصل", en: "Contact page" },
  home: { ar: "الصفحة الرئيسية", en: "Home page" },
  footer: { ar: "أسفل الصفحات", en: "Page footers" },
  blog: { ar: "المدونة", en: "Blog" },
  unknown: { ar: "غير معروف", en: "Unknown" },
};

function FunnelPanel({ slot, stale, onRetry }: { slot: Slot<Conversions>; stale: boolean; onRetry: () => void }) {
  useLang();
  return (
    <Panel
      title={t("من الزيارة إلى الرسالة", "From visit to message")}
      kicker={t("مسار التواصل", "Contact funnel")}
      slot={slot}
      stale={stale}
      onRetry={onRetry}
      skeleton={5}
    >
      {(c) => {
        const f = c.funnel;
        const sources = (c.enquiriesBySource ?? []).filter((s) => N(s.n) > 0);
        return (
          <div className="an-funnel-wrap">
            <FunnelBars
              shareOf={t("الزوّار", "visitors")}
              steps={[
                { key: "visitors", label: t("الزوّار", "Visitors"), n: N(f.visitors) },
                { key: "contact", label: t("فتحوا صفحة التواصل", "Opened the contact page"), n: N(f.contactPageVisitors) },
                {
                  key: "cta",
                  label: t("ضغطوا زر تواصل", "Clicked a contact button"),
                  hint: t("عدد الضغطات", "Number of clicks"),
                  n: N(f.ctaClicks),
                },
                { key: "enquiries", label: t("أرسلوا رسالة", "Sent a message"), n: N(f.enquiries) },
                { key: "replied", label: t("تم الرد عليها", "Replied to"), n: N(f.replied) },
              ]}
            />
            <aside className="an-funnel-aside">
              <p className="an-kicker">{t("اشتراكات النشرة", "Newsletter signups")}</p>
              <p className="an-aside-num">{en(N(f.signups))}</p>
              <p className="an-kpi-sub">{t("في هذه المدة", "In this period")}</p>
              {sources.length > 0 && (
                <>
                  <p className="an-kicker an-aside-gap">{t("من أين وصلت الرسائل", "Where messages came from")}</p>
                  <ul className="an-mini">
                    {sources.map((s) => (
                      <li key={s.k}>
                        <span dir="auto">
                          {named(SOURCES, s.k) ?? (isUnknown(s.k) ? t("غير معروف", "Unknown") : pick(s.k, s.labelEn))}
                        </span>
                        <b>{en(N(s.n))}</b>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </aside>
          </div>
        );
      }}
    </Panel>
  );
}

/* ------------------------------------------------------------------ pages */

function useShowAll() {
  const [all, setAll] = useState(false);
  return { all, toggle: () => setAll((a) => !a) };
}

function MoreToggle({ shown, total, all, onToggle }: { shown: number; total: number; all: boolean; onToggle: () => void }) {
  useLang();
  if (total <= shown && !all) return null;
  return (
    <div className="an-more">
      <button type="button" className="adm-link" onClick={onToggle} aria-expanded={all}>
        {all ? t("عرض أقل", "Show less") : t(`عرض الكل (${en(total)})`, `Show all (${en(total)})`)}
      </button>
    </div>
  );
}

const LIMIT = 10;

function PagesPanel({ slot, stale, onRetry }: { slot: Slot<Breakdowns>; stale: boolean; onRetry: () => void }) {
  useLang();
  const { all, toggle } = useShowAll();
  return (
    <Panel
      title={t("أكثر الصفحات زيارة", "Most visited pages")}
      kicker={t("الصفحات", "Pages")}
      slot={slot}
      stale={stale}
      onRetry={onRetry}
      skeleton={6}
    >
      {(b) => {
        if (!b.pages.length)
          return (
            <Empty>
              {t(
                "حين يفتح أحد صفحة من موقعك تظهر هنا مع عدد زوّارها.",
                "When someone opens a page on your site, it shows up here with its visitor count."
              )}
            </Empty>
          );
        const rows = all ? b.pages : b.pages.slice(0, LIMIT);
        const max = Math.max(1, ...b.pages.map((p) => N(p.views)));
        return (
          <>
            <div
              className="an-table-wrap"
              tabIndex={0}
              role="region"
              aria-label={t("جدول أكثر الصفحات زيارة", "Most visited pages table")}
            >
              <table className="an-table">
                <thead>
                  <tr>
                    <th scope="col">{t("الصفحة", "Page")}</th>
                    <th scope="col" className="is-num">{t("المشاهدات", "Views")}</th>
                    <th scope="col" className="is-num">{t("الزوّار", "Visitors")}</th>
                    <th scope="col" className="is-num">{t("متوسط الوقت", "Average time")}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((p) => {
                    const label = pick(p.label, p.labelEn);
                    return (
                      <tr key={p.path}>
                        <td className="an-cell-main">
                          <span className="an-cell-title" dir="auto">
                            {label || p.path}
                          </span>
                          {label && label !== p.path && (
                            <span className="an-cell-sub" dir="ltr">
                              {p.path}
                            </span>
                          )}
                          <span className="an-cell-bar" aria-hidden="true" style={{ width: `${(N(p.views) / max) * 100}%` }} />
                        </td>
                        <td className="is-num">{en(N(p.views))}</td>
                        <td className="is-num">{en(N(p.visitors))}</td>
                        <td className="is-num">{duration(N(p.avgSec))}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <MoreToggle shown={LIMIT} total={b.pages.length} all={all} onToggle={toggle} />
          </>
        );
      }}
    </Panel>
  );
}

/* ----------------------------------------------------------------- places */

type PlaceTab = "countries" | "cities";

function PlacesPanel({ slot, stale, onRetry }: { slot: Slot<Breakdowns>; stale: boolean; onRetry: () => void }) {
  useLang();
  const [tab, setTab] = useState<PlaceTab>("countries");
  useEffect(() => {
    setTab(readStored<PlaceTab>(PLACE_KEY, ["countries", "cities"], "countries"));
  }, []);
  const pickTab = (next: PlaceTab) => {
    setTab(next);
    store(PLACE_KEY, next);
  };

  return (
    <Panel
      title={t("من أين يقرؤونك", "Where your readers are")}
      kicker={t("الدول والمدن", "Countries and cities")}
      slot={slot}
      stale={stale}
      onRetry={onRetry}
      aside={
        <Segmented
          value={tab}
          onChange={pickTab}
          ariaLabel={t("عرض الدول أو المدن", "Show countries or cities")}
          options={[
            { value: "countries", label: t("الدول", "Countries") },
            { value: "cities", label: t("المدن", "Cities") },
          ]}
        />
      }
    >
      {(b) => {
        const list = (tab === "countries" ? b.countries : b.cities).filter((r) => !isUnknown(r.k) && N(r.visitors) > 0);
        const unknown = N(b.unknownLocationVisitors);
        const known = b.countries.filter((r) => !isUnknown(r.k)).reduce((s, r) => s + N(r.visitors), 0);
        const total = known + unknown;
        return (
          <>
            {list.length ? (
              <BarList
                total={total}
                unit={t("زائر", "visitors")}
                rows={list.slice(0, 10).map((r) => ({
                  key: r.k,
                  label: tab === "countries" ? countryLabel(r.k, r.labelEn) : placeLabel(r.k, r.labelEn),
                  n: N(r.visitors),
                }))}
              />
            ) : (
              <Empty>{t("لم يُعرف موقع أي زائر في هذه المدة.", "No visitor locations are known for this period.")}</Empty>
            )}
            {unknown > 0 && (
              <p className="an-note">
                {t(`لم يُعرف موقع ${visitorsGen(unknown)}`, `Location unknown for ${visitorsEn(unknown)}`)}
                {total > 0 && ` (${pct(unknown / total)})`}.
              </p>
            )}
          </>
        );
      }}
    </Panel>
  );
}

/* ----------------------------------------------------------------- events */

function EventsPanel({ slot, stale, onRetry }: { slot: Slot<Conversions>; stale: boolean; onRetry: () => void }) {
  useLang();
  return (
    <Panel
      title={t("الضغطات", "Clicks")}
      kicker={t("الأزرار والأحداث", "Buttons and events")}
      slot={slot}
      stale={stale}
      onRetry={onRetry}
    >
      {(c) => {
        const rows = [...c.events].sort((a, b) => N(b.n) - N(a.n));
        if (!rows.length)
          return (
            <Empty>
              {t(
                "حين يضغط زائر زر واتساب أو البريد أو أي زر تواصل، تظهر الضغطة هنا.",
                "When a visitor clicks the WhatsApp, email or any contact button, the click shows up here."
              )}
            </Empty>
          );
        return (
          <div className="an-table-wrap" tabIndex={0} role="region" aria-label={t("جدول الضغطات", "Clicks table")}>
            <table className="an-table">
              <thead>
                <tr>
                  <th scope="col">{t("الزر أو الحدث", "Button or event")}</th>
                  <th scope="col" className="is-num">{t("الضغطات", "Clicks")}</th>
                  <th scope="col" className="is-num">{t("الأشخاص", "People")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((e) => (
                  <tr key={e.k}>
                    <td className="an-cell-main">
                      <span className="an-cell-title" dir="auto">
                        {pick(e.label, e.labelEn) || e.k}
                      </span>
                    </td>
                    <td className="is-num">{en(N(e.n))}</td>
                    <td className="is-num">{en(N(e.people))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      }}
    </Panel>
  );
}

/* -------------------------------------------------------------------- utm */

function UtmPanel({ slot, stale, onRetry }: { slot: Slot<Breakdowns>; stale: boolean; onRetry: () => void }) {
  useLang();
  return (
    <Panel
      title={t("الحملات", "Campaigns")}
      kicker={t("روابط موسومة (UTM)", "Tagged links (UTM)")}
      slot={slot}
      stale={stale}
      onRetry={onRetry}
    >
      {(b) => {
        if (!b.utm.length)
          return (
            <Empty>
              {t("لا حملات بعد. أضيفي إلى آخر أي رابط تنشرينه", "No campaigns yet. Add")}{" "}
              <code dir="ltr">?utm_source=linkedin&amp;utm_campaign=guide</code>
              {t(
                " فتظهر زياراته هنا باسم حملته.",
                " to the end of any link you share, and its visits show up here under its campaign name."
              )}
            </Empty>
          );
        return (
          <div className="an-table-wrap" tabIndex={0} role="region" aria-label={t("جدول الحملات", "Campaigns table")}>
            <table className="an-table">
              <thead>
                <tr>
                  <th scope="col">{t("المصدر", "Source")}</th>
                  <th scope="col">{t("الوسيط", "Medium")}</th>
                  <th scope="col">{t("الحملة", "Campaign")}</th>
                  <th scope="col" className="is-num">{t("الزيارات", "Visits")}</th>
                  <th scope="col" className="is-num">{t("الزوّار", "Visitors")}</th>
                </tr>
              </thead>
              <tbody>
                {b.utm.map((u, i) => (
                  <tr key={`${u.source}|${u.medium}|${u.campaign}|${i}`}>
                    <td dir="ltr" className="an-cell-ltr">{u.source}</td>
                    <td dir="ltr" className="an-cell-ltr">{u.medium && u.medium !== "—" ? u.medium : "—"}</td>
                    <td dir="ltr" className="an-cell-ltr">{u.campaign && u.campaign !== "—" ? u.campaign : "—"}</td>
                    <td className="is-num">{en(N(u.sessions))}</td>
                    <td className="is-num">{en(N(u.visitors))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      }}
    </Panel>
  );
}

/* --------------------------------------------------------------- articles */

function ArticlesPanel({
  slot,
  stale,
  onRetry,
}: {
  slot: Slot<{ items: ArticleRow[] }>;
  stale: boolean;
  onRetry: () => void;
}) {
  useLang();
  const { all, toggle } = useShowAll();
  return (
    <Panel
      title={t("أداء المقالات", "Article performance")}
      kicker={t("المدونة", "Blog")}
      slot={slot}
      stale={stale}
      onRetry={onRetry}
      skeleton={5}
    >
      {(a) => {
        const items = a.items ?? [];
        if (!items.length)
          return (
            <Empty>
              {t(
                "حين يقرأ أحد مقالًا من المدونة يظهر هنا مع مدة قراءته.",
                "When someone reads an article on the blog, it shows up here with how long they spent reading."
              )}
            </Empty>
          );
        const rows = all ? items : items.slice(0, LIMIT);
        return (
          <>
            <div
              className="an-table-wrap"
              tabIndex={0}
              role="region"
              aria-label={t("جدول أداء المقالات", "Article performance table")}
            >
              <table className="an-table">
                <thead>
                  <tr>
                    <th scope="col">{t("المقال", "Article")}</th>
                    <th scope="col" className="is-num">{t("المشاهدات", "Views")}</th>
                    <th scope="col" className="is-num">{t("القرّاء", "Readers")}</th>
                    <th scope="col" className="is-num">{t("متوسط وقت القراءة", "Average reading time")}</th>
                    <th scope="col" className="is-num">{t("أكملوا القراءة", "Read to the end")}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const rt = r.readThrough === null || r.readThrough === undefined ? null : N(r.readThrough);
                    return (
                      <tr key={r.slug}>
                        <td className="an-cell-main">
                          <span className="an-cell-title" dir="auto">
                            {r.title || r.slug}
                          </span>
                        </td>
                        <td className="is-num">{en(N(r.views))}</td>
                        <td className="is-num">{en(N(r.readers))}</td>
                        <td className="is-num">{duration(N(r.avgSeconds))}</td>
                        <td className="is-num">
                          {rt === null ? (
                            "—"
                          ) : (
                            <span className="an-meter">
                              <span className="an-meter-track" aria-hidden="true">
                                <span style={{ width: `${Math.min(100, rt * 100)}%` }} />
                              </span>
                              {pct(rt)}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <MoreToggle shown={LIMIT} total={items.length} all={all} onToggle={toggle} />
          </>
        );
      }}
    </Panel>
  );
}

/* --------------------------------------------------------------- sessions */

function SessionsPanel({
  slot,
  stale,
  onRetry,
  onPage,
}: {
  slot: Slot<Sessions>;
  stale: boolean;
  onRetry: () => void;
  onPage: (p: number) => void;
}) {
  useLang();
  const head = useRef<HTMLDivElement>(null);
  const total = slot.state === "ok" ? N(slot.data.total) : 0;
  return (
    <Panel
      title={t("آخر الزيارات", "Recent visits")}
      kicker={t("الأحدث أولًا", "Newest first")}
      slot={slot}
      stale={stale}
      onRetry={onRetry}
      skeleton={6}
      aside={
        total > 0 ? <span className="an-count">{t(`${en(total)} زيارة`, countEn(total, "visit", "visits"))}</span> : undefined
      }
    >
      {(s) => {
        if (!s.items.length) return <Empty>{t("لا زيارات في هذه المدة.", "No visits in this period.")}</Empty>;
        return (
          <>
            <div
              className="an-table-wrap"
              tabIndex={0}
              role="region"
              aria-label={t("جدول آخر الزيارات", "Recent visits table")}
              ref={head}
            >
              <table className="an-table an-table-sessions">
                <thead>
                  <tr>
                    <th scope="col">{t("الوقت", "Time")}</th>
                    <th scope="col">{t("المكان", "Location")}</th>
                    <th scope="col">{t("الجهاز", "Device")}</th>
                    <th scope="col">{t("المصدر", "Source")}</th>
                    <th scope="col">{t("أول صفحة", "First page")}</th>
                    <th scope="col" className="is-num">{t("الصفحات", "Pages")}</th>
                    <th scope="col" className="is-num">{t("المدة", "Duration")}</th>
                    <th scope="col">
                      <span className="adm-sr">{t("تواصل", "Got in touch")}</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {s.items.map((v) => {
                    const entryLabel = pick(v.entryLabel, v.entryLabelEn);
                    return (
                      <tr key={v.sessionId}>
                        <td className="an-cell-main">
                          <span className="an-cell-title an-nowrap">{instant(v.startedAt, INSTANT)}</span>
                          <span className="an-cell-sub">{relativeTime(v.startedAt)}</span>
                        </td>
                        <td>{placeLabel(v.location, v.locationEn)}</td>
                        <td className="an-cell-main">
                          <span className="an-cell-title">{named(DEVICES, v.device) ?? placeLabel(v.device, v.deviceEn)}</span>
                          {(v.browser || v.os) && (
                            <span className="an-cell-sub" dir="ltr">
                              {[v.browser, v.os].filter((x) => x && !isUnknown(x)).join(" · ")}
                            </span>
                          )}
                        </td>
                        <td className="an-cell-main">
                          <span className="an-cell-title">{named(CHANNELS, v.channel) ?? pick(v.channel, v.channelEn)}</span>
                          {v.referrer && (
                            <span className="an-cell-sub" dir="ltr">
                              {v.referrer}
                            </span>
                          )}
                        </td>
                        <td className="an-cell-main">
                          <span className="an-cell-title" dir="auto">
                            {entryLabel || v.entryPage}
                          </span>
                          {entryLabel && entryLabel !== v.entryPage && (
                            <span className="an-cell-sub" dir="ltr">
                              {v.entryPage}
                            </span>
                          )}
                        </td>
                        <td className="is-num">{en(N(v.pages))}</td>
                        <td className="is-num">{duration(N(v.durationSec))}</td>
                        <td>{v.converted && <span className="adm-chip replied">{t("تواصل", "Got in touch")}</span>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <Pagination
              page={N(s.page) || 1}
              perPage={N(s.pageSize) || 20}
              total={N(s.total)}
              onPage={(p) => {
                onPage(p);
                head.current?.closest("section")?.scrollIntoView({ block: "start", behavior: "smooth" });
              }}
            />
          </>
        );
      }}
    </Panel>
  );
}
