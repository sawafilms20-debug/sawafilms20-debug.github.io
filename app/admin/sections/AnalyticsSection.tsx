"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { rpc, RpcError } from "../rpc";
import { SITE_URL } from "../config";
import type { SectionProps } from "../types";
import { EmptyState, Pagination, Segmented, relativeTime } from "../ui";
import { BarList, ChartLegend, DeltaChip, FunnelBars, LineChart, Sparkline } from "../charts";
import "../styles/analytics.css";

/* «الزيارات»: the one place that answers "how is my site doing?" in full.

   The range switch at the top governs every figure on the screen. Each panel
   loads, fails and empties on its own (Promise.allSettled), so one broken query
   costs one panel and never the page. While a new range loads, the old figures
   stay on screen dimmed rather than blanking; a response that arrives after a
   newer range was picked is dropped, so a fast run of clicks can never leave
   one range's numbers under another range's label. */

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
  pages: { path: string; label: string; views: number; visitors: number; avgSec: number }[];
  entryPages: { path: string; label: string; sessions: number }[];
  channels: { k: string; label: string; sessions: number }[];
  referrers: { host: string; sessions: number }[];
  countries: { k: string; visitors: number }[];
  cities: { k: string; visitors: number }[];
  unknownLocationVisitors: number;
  devices: { k: string; label: string; sessions: number }[];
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
  events: { k: string; label: string; n: number; people: number }[];
  enquiriesBySource: { k: string; n: number }[];
};

type Live = { now: number; pages: { path: string; label: string; visitors: number }[] };

type SessionRow = {
  sessionId: string;
  startedAt: string;
  entryPage: string;
  entryLabel: string;
  channel: string;
  referrer: string | null;
  pages: number;
  durationSec: number;
  device: string;
  browser: string;
  os: string;
  location: string;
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

/** A panel's data: still coming, failed, or here (and for which range). */
type Slot<T> =
  | { state: "loading" }
  | { state: "error"; message: string }
  | { state: "ok"; data: T; days: number };

/* ------------------------------------------------------------------ ranges */

/* "0" is since the beginning; the server reads it as no lower bound. */
type RangeKey = "7" | "30" | "90" | "365" | "0";

/* Western digits, as everywhere else in the dashboard. */
const RANGES: { value: RangeKey; label: string }[] = [
  { value: "7", label: "7 أيام" },
  { value: "30", label: "30 يومًا" },
  { value: "90", label: "90 يومًا" },
  { value: "365", label: "سنة" },
  { value: "0", label: "منذ البداية" },
];

const COMPARED_WITH: Record<RangeKey, string> = {
  "7": "مقارنة بالأيام السبعة التي قبلها",
  "30": "مقارنة بالثلاثين يومًا التي قبلها",
  "90": "مقارنة بالتسعين يومًا التي قبلها",
  "365": "مقارنة بالسنة التي قبلها",
  "0": "",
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
  if (s < 60) return `${s} ث`;
  const m = Math.floor(s / 60);
  const r = s % 60;
  if (m < 60) return r ? `${m} د ${r} ث` : `${m} د`;
  const h = Math.floor(m / 60);
  const mm = m % 60;
  return mm ? `${h} س ${mm} د` : `${h} س`;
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

function safeFormat(opts: Intl.DateTimeFormatOptions, fallback: (d: Date) => string) {
  try {
    const f = new Intl.DateTimeFormat("ar", { numberingSystem: "latn", ...opts });
    return (d: Date) => f.format(d);
  } catch {
    return fallback;
  }
}

/* A series day is a local calendar date ("2026-11-29"), already bucketed in
   the owner's zone by the server. Read it at noon UTC and print it in UTC, so
   no zone arithmetic can move it to a neighbouring day. */
const dayFmt = safeFormat({ day: "numeric", month: "long", timeZone: "UTC" }, (d) => d.toISOString().slice(5, 10));
const dayYearFmt = safeFormat({ day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }, (d) =>
  d.toISOString().slice(0, 10)
);
/* Instants (range ends, session starts) are printed in the owner's zone. */
const instantDayFmt = safeFormat({ day: "numeric", month: "long", year: "numeric", timeZone: TZ }, (d) =>
  d.toISOString().slice(0, 10)
);
const instantFmt = safeFormat(
  { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: TZ },
  (d) => d.toISOString().slice(0, 16).replace("T", " ")
);

const seriesDay = (d: string, withYear: boolean) => {
  const date = new Date(`${d.slice(0, 10)}T12:00:00Z`);
  if (Number.isNaN(date.getTime())) return d;
  return withYear ? dayYearFmt(date) : dayFmt(date);
};
const instant = (iso: string, f: (d: Date) => string) => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : f(date);
};

const CHANNELS: Record<string, string> = {
  direct: "مباشر",
  search: "محركات البحث",
  social: "شبكات التواصل",
  referral: "مواقع أخرى",
  email: "البريد",
  campaign: "حملات",
};
const DEVICES: Record<string, string> = { mobile: "جوال", tablet: "لوحي", desktop: "حاسوب" };

const isUnknown = (k: string | null | undefined) =>
  !k || /^(unknown|غير معروف|—|-|null|undefined)$/i.test(k.trim());

/* Countries may come as ISO codes ("SA") or as names ("Saudi Arabia").
   A code gets its flag and its Arabic name; a name is shown as it came. */
let regionNames: Intl.DisplayNames | null | undefined;
function countryLabel(k: string): ReactNode {
  if (isUnknown(k)) return "غير معروف";
  const code = k.trim().toUpperCase();
  if (/^[A-Z]{2}$/.test(code)) {
    if (regionNames === undefined) {
      try {
        regionNames = new Intl.DisplayNames(["ar"], { type: "region" });
      } catch {
        regionNames = null;
      }
    }
    const name = regionNames?.of(code) ?? code;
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
  return <span dir="auto">{k}</span>;
}
const placeLabel = (k: string): ReactNode => (isUnknown(k) ? "غير معروف" : <span dir="auto">{k}</span>);

const errMessage = (r: PromiseRejectedResult) =>
  r.reason instanceof RpcError ? r.reason.message : "تعذّر تحميل هذا الجزء.";

function settle<T>(r: PromiseSettledResult<T>, days: number, fill: (v: T) => T = (v) => v): Slot<T> {
  return r.status === "fulfilled"
    ? { state: "ok", data: fill(r.value), days }
    : { state: "error", message: errMessage(r) };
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
        (e) => ({ state: "error", message: e instanceof RpcError ? e.message : "تعذّر تحميل آخر الزيارات." }) as Slot<Sessions>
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
          options={RANGES}
          onChange={pickRange}
          ariaLabel="المدة الزمنية لكل الأرقام في هذه الصفحة"
        />
        <LiveBadge live={live} failed={liveFailed} />
        <span className="an-toolbar-end">
          {busy ? (
            <span className="adm-muted" role="status">
              جارٍ التحديث…
            </span>
          ) : (
            <button type="button" className="adm-link" onClick={reload}>
              تحديث
            </button>
          )}
        </span>
      </div>

      <RangeCaption overview={overview} days={days} range={range} />

      <Kpis slot={overview} stale={stale(overview)} range={range} onRetry={reload} />

      {noTraffic && !stale(overview) ? (
        <section className="adm-panel">
          <EmptyState
            title="لا زيارات في هذه المدة"
            body="تظهر هنا كل التفاصيل تلقائيًا بمجرد وصول زوّار إلى الموقع المنشور: الصفحات التي يفتحونها، ومن أين جاؤوا، وماذا يضغطون."
            actionLabel={range !== "0" ? "عرض منذ البداية" : "تحديث"}
            onAction={() => (range !== "0" ? pickRange("0") : reload())}
          />
        </section>
      ) : (
        <>
          <TrendPanel slot={overview} stale={stale(overview)} onRetry={reload} />

          <FunnelPanel slot={conversions} stale={stale(conversions)} onRetry={reload} />

          <div className="an-grid an-grid-2">
            <Panel title="من أين جاؤوا" kicker="القنوات" slot={breakdowns} stale={stale(breakdowns)} onRetry={reload}>
              {(b) => {
                const rows = b.channels.filter((c) => N(c.sessions) > 0);
                const total = rows.reduce((s, c) => s + N(c.sessions), 0);
                return rows.length ? (
                  <BarList
                    total={total}
                    unit="زيارة"
                    rows={rows.map((c) => ({ key: c.k, label: c.label || CHANNELS[c.k] || c.k, n: N(c.sessions) }))}
                  />
                ) : (
                  <Empty>لا زيارات في هذه المدة، فلا مصادر تُعرض.</Empty>
                );
              }}
            </Panel>
            <Panel title="المواقع المحيلة" kicker="روابط من مواقع أخرى" slot={breakdowns} stale={stale(breakdowns)} onRetry={reload}>
              {(b) =>
                b.referrers.length ? (
                  <BarList
                    unit="زيارة"
                    rows={b.referrers.slice(0, 10).map((r) => ({
                      key: r.host,
                      label: <span dir="ltr">{r.host}</span>,
                      n: N(r.sessions),
                    }))}
                  />
                ) : (
                  <Empty>لم يصل أحد عبر رابط في موقع آخر خلال هذه المدة.</Empty>
                )
              }
            </Panel>
          </div>

          <PagesPanel slot={breakdowns} stale={stale(breakdowns)} onRetry={reload} />

          <div className="an-grid an-grid-2">
            <Panel title="صفحات الدخول" kicker="أول صفحة في كل زيارة" slot={breakdowns} stale={stale(breakdowns)} onRetry={reload}>
              {(b) => {
                const total = b.entryPages.reduce((s, p) => s + N(p.sessions), 0);
                return b.entryPages.length ? (
                  <BarList
                    total={total}
                    unit="زيارة"
                    rows={b.entryPages.slice(0, 10).map((p) => ({
                      key: p.path,
                      label: <span dir="auto">{p.label || p.path}</span>,
                      sub: p.label && p.label !== p.path ? <span dir="ltr">{p.path}</span> : undefined,
                      n: N(p.sessions),
                    }))}
                  />
                ) : (
                  <Empty>الصفحة الأولى التي يدخل منها كل زائر تظهر هنا.</Empty>
                );
              }}
            </Panel>
            <PlacesPanel slot={breakdowns} stale={stale(breakdowns)} onRetry={reload} />
          </div>

          <div className="an-grid an-grid-3">
            <Panel title="الأجهزة" slot={breakdowns} stale={stale(breakdowns)} onRetry={reload}>
              {(b) => (
                <ShareRows
                  rows={b.devices.map((d) => ({ key: d.k, label: d.label || DEVICES[d.k] || placeLabel(d.k), n: N(d.sessions) }))}
                  empty="لا بيانات أجهزة في هذه المدة."
                />
              )}
            </Panel>
            <Panel title="المتصفحات" slot={breakdowns} stale={stale(breakdowns)} onRetry={reload}>
              {(b) => (
                <ShareRows
                  rows={b.browsers.map((d) => ({ key: d.k, label: placeLabel(d.k), n: N(d.sessions) }))}
                  empty="لا بيانات متصفحات في هذه المدة."
                />
              )}
            </Panel>
            <Panel title="أنظمة التشغيل" slot={breakdowns} stale={stale(breakdowns)} onRetry={reload}>
              {(b) => (
                <ShareRows
                  rows={b.os.map((d) => ({ key: d.k, label: placeLabel(d.k), n: N(d.sessions) }))}
                  empty="لا بيانات أنظمة في هذه المدة."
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
          استثني زياراتي ↗
        </a>
        <span>افتحي هذا الرابط مرة واحدة من كل جهاز ومتصفح تستعملينه، فلا تُحسب زياراتك لموقعك ضمن هذه الأرقام.</span>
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
  if (slot.state === "loading")
    return (
      <>
        <span className="adm-sr" role="status">
          جارٍ التحميل…
        </span>
        <Skeleton rows={skeleton} />
      </>
    );
  if (slot.state === "error")
    return (
      <div className="an-error" role="alert">
        <p>{slot.message}</p>
        <button type="button" className="adm-link" onClick={onRetry}>
          إعادة المحاولة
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
  const list = rows.filter((r) => r.n > 0);
  if (!list.length) return <Empty>{empty}</Empty>;
  const total = list.reduce((s, r) => s + r.n, 0);
  return <BarList total={total} unit="زيارة" rows={list.slice(0, 8)} />;
}

/* ---------------------------------------------------------------- toolbar */

function LiveBadge({ live, failed }: { live: Live | null; failed: boolean }) {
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
        {failed ? "تعذّر معرفة من على الموقع الآن" : "…"}
      </span>
    );
  }

  const n = live.now;
  const text = n === 0 ? "لا أحد على الموقع الآن" : `${visitorsNom(n)} الآن`;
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
        title="في آخر 5 دقائق، يتحدّث كل 30 ثانية"
      >
        <i className="an-live-dot" aria-hidden="true" />
        <span aria-live="polite">{text}</span>
        {failed && <span className="adm-sr"> (آخر رقم معروف)</span>}
      </button>
      {open && pages.length > 0 && (
        <div className="an-live-pop" id="an-live-pages">
          <p className="an-kicker">يتصفّحون الآن</p>
          <ul>
            {pages.map((p) => (
              <li key={p.path}>
                <span dir="auto">{p.label || p.path}</span>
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
  if (overview.state !== "ok" || overview.days !== days) return <p className="an-caption">&nbsp;</p>;
  const r = overview.data.range;
  const from = r?.from ? instant(r.from, instantDayFmt) : "";
  const to = r?.to ? instant(r.to, instantDayFmt) : "";
  if (!from || !to) return <p className="an-caption">&nbsp;</p>;
  return (
    <p className="an-caption">
      {range === "0" ? `منذ أول زيارة في ${from} حتى ${to}` : `من ${from} إلى ${to}`}
      {COMPARED_WITH[range] && <span> · {COMPARED_WITH[range]}</span>}
      {r.bucket === "week" && <span> · كل نقطة في المنحنى أسبوع</span>}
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

const KPIS: KpiDef[] = [
  { key: "pageViews", label: "المشاهدات", hint: "كل فتح لصفحة من موقعك", format: en, spark: "views" },
  {
    key: "visitors",
    label: "الزوّار",
    hint: "أشخاص مختلفون، كلٌّ يُحسب مرة",
    format: en,
    spark: "visitors",
    sub: (t) =>
      N(t.visitors) > 0 ? `منهم ${en(N(t.newVisitors))} جديد و${en(N(t.returningVisitors))} عائد` : null,
  },
  { key: "sessions", label: "الزيارات", hint: "جلسات التصفّح المتصلة", format: en, spark: "sessions" },
  {
    key: "engagedRate",
    label: "نسبة التفاعل",
    hint: "زيارات فتحت صفحتين، أو بقيت 10 ثوانٍ، أو ضغطت زرًا",
    format: pct,
    sub: (t) => (N(t.sessions) > 0 ? `${en(N(t.engagedSessions))} زيارة متفاعلة` : null),
  },
  { key: "avgSessionSec", label: "متوسط مدة الزيارة", hint: "الوقت الذي تبقى فيه الصفحة أمام الزائر", format: duration },
  { key: "ctaClicks", label: "ضغطات أزرار التواصل", hint: "واتساب والبريد ولينكدإن وأزرار التواصل", format: en },
  {
    key: "enquiries",
    label: "الرسائل",
    hint: "رسائل وصلت من نموذج التواصل",
    format: en,
    sub: (t) => (N(t.signups) > 0 ? `و${en(N(t.signups))} اشتراك في النشرة` : null),
  },
  { key: "conversionRate", label: "نسبة التحويل", hint: "من كل 100 زائر، كم أرسل رسالة", format: pct },
];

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
      {KPIS.map((k) => {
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
  return (
    <Panel
      title="المشاهدات والزوّار"
      kicker="على امتداد المدة"
      slot={slot}
      stale={stale}
      onRetry={onRetry}
      skeleton={6}
      aside={
        <ChartLegend
          items={[
            { label: "المشاهدات", tone: "gold" },
            { label: "الزوّار", tone: "ink" },
          ]}
        />
      }
    >
      {(o) => {
        const s = o.series ?? [];
        if (!s.length) return <Empty>لا زيارات في هذه المدة بعد.</Empty>;
        const withYear = s.length > 1 && s[0].d.slice(0, 4) !== s[s.length - 1].d.slice(0, 4);
        const week = o.range?.bucket === "week";
        const labels = s.map((p) => (week ? "أسبوع " : "") + seriesDay(p.d, withYear));
        return (
          <LineChart
            ariaLabel="المشاهدات والزوّار على امتداد المدة المختارة"
            labels={labels}
            series={[
              { key: "views", label: "المشاهدات", tone: "gold", area: true, values: s.map((p) => N(p.views)) },
              { key: "visitors", label: "الزوّار", tone: "ink", values: s.map((p) => N(p.visitors)) },
            ]}
          />
        );
      }}
    </Panel>
  );
}

/* ----------------------------------------------------------------- funnel */

const SOURCES: Record<string, string> = {
  contact: "صفحة التواصل",
  home: "الصفحة الرئيسية",
  footer: "أسفل الصفحات",
  blog: "المدونة",
  unknown: "غير معروف",
};

function FunnelPanel({ slot, stale, onRetry }: { slot: Slot<Conversions>; stale: boolean; onRetry: () => void }) {
  return (
    <Panel title="من الزيارة إلى الرسالة" kicker="مسار التواصل" slot={slot} stale={stale} onRetry={onRetry} skeleton={5}>
      {(c) => {
        const f = c.funnel;
        const sources = (c.enquiriesBySource ?? []).filter((s) => N(s.n) > 0);
        return (
          <div className="an-funnel-wrap">
            <FunnelBars
              steps={[
                { key: "visitors", label: "الزوّار", n: N(f.visitors) },
                { key: "contact", label: "فتحوا صفحة التواصل", n: N(f.contactPageVisitors) },
                { key: "cta", label: "ضغطوا زر تواصل", hint: "عدد الضغطات", n: N(f.ctaClicks) },
                { key: "enquiries", label: "أرسلوا رسالة", n: N(f.enquiries) },
                { key: "replied", label: "تم الرد عليها", n: N(f.replied) },
              ]}
            />
            <aside className="an-funnel-aside">
              <p className="an-kicker">اشتراكات النشرة</p>
              <p className="an-aside-num">{en(N(f.signups))}</p>
              <p className="an-kpi-sub">في هذه المدة</p>
              {sources.length > 0 && (
                <>
                  <p className="an-kicker an-aside-gap">من أين وصلت الرسائل</p>
                  <ul className="an-mini">
                    {sources.map((s) => (
                      <li key={s.k}>
                        <span dir="auto">{SOURCES[s.k] ?? (isUnknown(s.k) ? "غير معروف" : s.k)}</span>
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
  if (total <= shown && !all) return null;
  return (
    <div className="an-more">
      <button type="button" className="adm-link" onClick={onToggle} aria-expanded={all}>
        {all ? "عرض أقل" : `عرض الكل (${en(total)})`}
      </button>
    </div>
  );
}

const LIMIT = 10;

function PagesPanel({ slot, stale, onRetry }: { slot: Slot<Breakdowns>; stale: boolean; onRetry: () => void }) {
  const { all, toggle } = useShowAll();
  return (
    <Panel title="أكثر الصفحات زيارة" kicker="الصفحات" slot={slot} stale={stale} onRetry={onRetry} skeleton={6}>
      {(b) => {
        if (!b.pages.length) return <Empty>حين يفتح أحد صفحة من موقعك تظهر هنا مع عدد زوّارها.</Empty>;
        const rows = all ? b.pages : b.pages.slice(0, LIMIT);
        const max = Math.max(1, ...b.pages.map((p) => N(p.views)));
        return (
          <>
            <div className="an-table-wrap" tabIndex={0} role="region" aria-label="جدول أكثر الصفحات زيارة">
              <table className="an-table">
                <thead>
                  <tr>
                    <th scope="col">الصفحة</th>
                    <th scope="col" className="is-num">المشاهدات</th>
                    <th scope="col" className="is-num">الزوّار</th>
                    <th scope="col" className="is-num">متوسط الوقت</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((p) => (
                    <tr key={p.path}>
                      <td className="an-cell-main">
                        <span className="an-cell-title" dir="auto">
                          {p.label || p.path}
                        </span>
                        {p.label && p.label !== p.path && (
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
                  ))}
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
  const [tab, setTab] = useState<PlaceTab>("countries");
  useEffect(() => {
    setTab(readStored<PlaceTab>(PLACE_KEY, ["countries", "cities"], "countries"));
  }, []);
  const pick = (t: PlaceTab) => {
    setTab(t);
    store(PLACE_KEY, t);
  };

  return (
    <Panel
      title="من أين يقرؤونك"
      kicker="الدول والمدن"
      slot={slot}
      stale={stale}
      onRetry={onRetry}
      aside={
        <Segmented
          value={tab}
          onChange={pick}
          ariaLabel="عرض الدول أو المدن"
          options={[
            { value: "countries", label: "الدول" },
            { value: "cities", label: "المدن" },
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
                unit="زائر"
                rows={list.slice(0, 10).map((r) => ({
                  key: r.k,
                  label: tab === "countries" ? countryLabel(r.k) : placeLabel(r.k),
                  n: N(r.visitors),
                }))}
              />
            ) : (
              <Empty>لم يُعرف موقع أي زائر في هذه المدة.</Empty>
            )}
            {unknown > 0 && (
              <p className="an-note">
                لم يُعرف موقع {visitorsGen(unknown)}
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
  return (
    <Panel title="الضغطات" kicker="الأزرار والأحداث" slot={slot} stale={stale} onRetry={onRetry}>
      {(c) => {
        const rows = [...c.events].sort((a, b) => N(b.n) - N(a.n));
        if (!rows.length)
          return <Empty>حين يضغط زائر زر واتساب أو البريد أو أي زر تواصل، تظهر الضغطة هنا.</Empty>;
        return (
          <div className="an-table-wrap" tabIndex={0} role="region" aria-label="جدول الضغطات">
            <table className="an-table">
              <thead>
                <tr>
                  <th scope="col">الزر أو الحدث</th>
                  <th scope="col" className="is-num">الضغطات</th>
                  <th scope="col" className="is-num">الأشخاص</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((e) => (
                  <tr key={e.k}>
                    <td className="an-cell-main">
                      <span className="an-cell-title" dir="auto">
                        {e.label || e.k}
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
  return (
    <Panel title="الحملات" kicker="روابط موسومة (UTM)" slot={slot} stale={stale} onRetry={onRetry}>
      {(b) => {
        if (!b.utm.length)
          return (
            <Empty>
              لا حملات بعد. أضيفي إلى آخر أي رابط تنشرينه{" "}
              <code dir="ltr">?utm_source=linkedin&amp;utm_campaign=guide</code> فتظهر زياراته هنا باسم حملته.
            </Empty>
          );
        return (
          <div className="an-table-wrap" tabIndex={0} role="region" aria-label="جدول الحملات">
            <table className="an-table">
              <thead>
                <tr>
                  <th scope="col">المصدر</th>
                  <th scope="col">الوسيط</th>
                  <th scope="col">الحملة</th>
                  <th scope="col" className="is-num">الزيارات</th>
                  <th scope="col" className="is-num">الزوّار</th>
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
  const { all, toggle } = useShowAll();
  return (
    <Panel title="أداء المقالات" kicker="المدونة" slot={slot} stale={stale} onRetry={onRetry} skeleton={5}>
      {(a) => {
        const items = a.items ?? [];
        if (!items.length) return <Empty>حين يقرأ أحد مقالًا من المدونة يظهر هنا مع مدة قراءته.</Empty>;
        const rows = all ? items : items.slice(0, LIMIT);
        return (
          <>
            <div className="an-table-wrap" tabIndex={0} role="region" aria-label="جدول أداء المقالات">
              <table className="an-table">
                <thead>
                  <tr>
                    <th scope="col">المقال</th>
                    <th scope="col" className="is-num">المشاهدات</th>
                    <th scope="col" className="is-num">القرّاء</th>
                    <th scope="col" className="is-num">متوسط وقت القراءة</th>
                    <th scope="col" className="is-num">أكملوا القراءة</th>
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
  const head = useRef<HTMLDivElement>(null);
  const total = slot.state === "ok" ? N(slot.data.total) : 0;
  return (
    <Panel
      title="آخر الزيارات"
      kicker="الأحدث أولًا"
      slot={slot}
      stale={stale}
      onRetry={onRetry}
      skeleton={6}
      aside={total > 0 ? <span className="an-count">{en(total)} زيارة</span> : undefined}
    >
      {(s) => {
        if (!s.items.length) return <Empty>لا زيارات في هذه المدة.</Empty>;
        return (
          <>
            <div className="an-table-wrap" tabIndex={0} role="region" aria-label="جدول آخر الزيارات" ref={head}>
              <table className="an-table an-table-sessions">
                <thead>
                  <tr>
                    <th scope="col">الوقت</th>
                    <th scope="col">المكان</th>
                    <th scope="col">الجهاز</th>
                    <th scope="col">المصدر</th>
                    <th scope="col">أول صفحة</th>
                    <th scope="col" className="is-num">الصفحات</th>
                    <th scope="col" className="is-num">المدة</th>
                    <th scope="col">
                      <span className="adm-sr">تواصل</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {s.items.map((v) => (
                    <tr key={v.sessionId}>
                      <td className="an-cell-main">
                        <span className="an-cell-title an-nowrap">{instant(v.startedAt, instantFmt)}</span>
                        <span className="an-cell-sub">{relativeTime(v.startedAt)}</span>
                      </td>
                      <td>{placeLabel(v.location)}</td>
                      <td className="an-cell-main">
                        <span className="an-cell-title">{DEVICES[v.device] ?? placeLabel(v.device)}</span>
                        {(v.browser || v.os) && (
                          <span className="an-cell-sub" dir="ltr">
                            {[v.browser, v.os].filter((x) => x && !isUnknown(x)).join(" · ")}
                          </span>
                        )}
                      </td>
                      <td className="an-cell-main">
                        <span className="an-cell-title">{CHANNELS[v.channel] ?? v.channel}</span>
                        {v.referrer && (
                          <span className="an-cell-sub" dir="ltr">
                            {v.referrer}
                          </span>
                        )}
                      </td>
                      <td className="an-cell-main">
                        <span className="an-cell-title" dir="auto">
                          {v.entryLabel || v.entryPage}
                        </span>
                        {v.entryLabel && v.entryLabel !== v.entryPage && (
                          <span className="an-cell-sub" dir="ltr">
                            {v.entryPage}
                          </span>
                        )}
                      </td>
                      <td className="is-num">{en(N(v.pages))}</td>
                      <td className="is-num">{duration(N(v.durationSec))}</td>
                      <td>{v.converted && <span className="adm-chip replied">تواصل</span>}</td>
                    </tr>
                  ))}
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
