"use client";

import "../styles/home.css";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { rpc, RpcError } from "../rpc";
import type { SectionProps } from "../types";
import type { HomeData } from "@/lib/rpc/routers/dashboard";
import { EmptyState, Loading, formatDate, relativeTime } from "../ui";
import { SITE_URL } from "../config";
import {
  IconArticles,
  IconBug,
  IconLeads,
  IconNewsletter,
  IconPublish,
  IconTestimonials,
} from "../icons";

/* The daily overview: what needs her today, how the last week went, and what
   happened lately. It is deliberately not an analytics page. Every traffic
   question beyond "is this week better or worse than last" lives in «الزيارات»,
   and this screen links there instead of growing a second copy of it.

   One call, `dashboard.home`, fills the whole screen. Each part settles on its
   own on the server, so a slow events scan can blank the week card but never
   the messages or the to-do list. */

const TZ = "Asia/Damascus";

const STATUS_LABEL: Record<string, string> = {
  new: "جديدة",
  read: "مقروءة",
  replied: "تم الرد",
  archived: "مؤرشفة",
};

/* Western digits everywhere in the dashboard, labels included. */
const en = (n: number) => n.toLocaleString("en");

type Forms = { one: string; two: string; few: string; many: string };

/** Arabic number agreement: 1 and 2 have their own words, 3–10 take the
 *  plural, 11 and up take the singular. `#` is replaced by the figure. */
function count(n: number, f: Forms): string {
  const r = n % 100;
  const form = n === 1 ? f.one : n === 2 ? f.two : r >= 3 && r <= 10 ? f.few : f.many;
  return form.replace("#", en(n));
}

const todayLabel = () =>
  new Intl.DateTimeFormat("ar", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: TZ,
    numberingSystem: "latn",
  }).format(new Date());

/* A series day is a local calendar date with no time. Formatting it at noon UTC
   keeps it on the same date in any viewer's zone. */
const dayName = (d: string, weekday: "short" | "long") =>
  new Intl.DateTimeFormat("ar", {
    weekday,
    ...(weekday === "long" ? { day: "numeric", month: "long" } : {}),
    timeZone: "UTC",
    numberingSystem: "latn",
  }).format(new Date(`${d}T12:00:00Z`));

const DAY_MS = 86400_000;

export default function DashboardHome({
  toast,
  goTo,
  publishNow,
  publishState,
}: SectionProps) {
  const [data, setData] = useState<HomeData | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");
  const [publishing, setPublishing] = useState(false);
  const alive = useRef(true);
  /* Only the newest request may write to the screen. A refresh pressed twice,
     or a tab coming back into view mid-load, must not let an older answer land
     last and overwrite a newer one. */
  const reqId = useRef(0);
  const loadedAt = useRef(0);
  // Read inside load without making load depend on it: the shell's state
  // arriving must not trigger a second fetch of everything else.
  const shellHasPublish = useRef(publishState != null);
  useEffect(() => {
    shellHasPublish.current = publishState != null;
  }, [publishState]);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    const id = ++reqId.current;
    setLoading(true);
    try {
      const d = await rpc.dashboard.home<HomeData>({ withPublish: !shellHasPublish.current });
      if (!alive.current || id !== reqId.current) return;
      setData(d);
      setErr("");
      loadedAt.current = Date.now();
    } catch (e) {
      if (!alive.current || id !== reqId.current) return;
      setErr(e instanceof RpcError ? e.message : "تعذّر تحميل اللوحة.");
    } finally {
      if (alive.current && id === reqId.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  /* Coming back to a tab left open all morning should show this morning's
     messages, not the ones from when it was opened. */
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible" && Date.now() - loadedAt.current > 60_000) {
        void load();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [load]);

  const runPublish = async () => {
    setPublishing(true);
    try {
      await publishNow();
    } catch (e) {
      toast(e instanceof RpcError ? e.message : "تعذّر النشر.", "bad");
    } finally {
      if (alive.current) setPublishing(false);
    }
    void load();
  };

  if (!data) {
    return loading ? (
      <Loading label="جارٍ تحميل اللوحة…" />
    ) : (
      <div className="adm-panel">
        <p className="adm-err" role="alert">
          {err || "تعذّر تحميل اللوحة."}
        </p>
        <button className="btn btn-gold" onClick={() => void load()}>
          إعادة المحاولة
        </button>
      </div>
    );
  }

  const failed = new Set(data.failed);
  const w = data.waiting;
  const pub = publishState ?? data.publish;
  const pending = pub?.pendingChanges ?? 0;

  /* ------------------------------------------------------- ما ينتظرك */

  type WaitRow = {
    key: string;
    text: string;
    sub?: string;
    urgent?: boolean;
    onClick?: () => void;
    action?: ReactNode;
  };

  const rows: WaitRow[] = [];

  if (w.enquiriesAwaiting > 0) {
    const ageDays = w.oldestAwaitingAt
      ? (Date.now() - new Date(w.oldestAwaitingAt).getTime()) / DAY_MS
      : 0;
    rows.push({
      key: "enquiries",
      text: count(w.enquiriesAwaiting, {
        one: "رسالة واحدة تنتظر ردّك",
        two: "رسالتان تنتظران ردّك",
        few: "# رسائل تنتظر ردّك",
        many: "# رسالة تنتظر ردّك",
      }),
      sub: w.oldestAwaitingAt
        ? `${w.enquiriesAwaiting === 1 ? "وصلت" : "أقدمها وصلت"} ${relativeTime(w.oldestAwaitingAt)}`
        : undefined,
      urgent: ageDays >= 2,
      onClick: () => goTo("enquiries", "filter:awaiting"),
    });
  }

  if (pending > 0) {
    rows.push({
      key: "publish",
      text: count(pending, {
        one: "تعديل واحد لم يُنشر على الموقع بعد",
        two: "تعديلان لم يُنشرا على الموقع بعد",
        few: "# تعديلات لم تُنشر على الموقع بعد",
        many: "# تعديلًا لم يُنشر على الموقع بعد",
      }),
      sub: pub?.lastPublishedAt
        ? `آخر نشر ${relativeTime(pub.lastPublishedAt)}`
        : "لم يُسجَّل أي نشر بعد",
      action: (
        <button
          type="button"
          className="btn btn-gold home-wait-btn"
          onClick={() => void runPublish()}
          disabled={publishing}
        >
          {publishing ? "جارٍ النشر…" : "انشري الآن"}
        </button>
      ),
    });
  }

  if (w.pendingRecommendations > 0) {
    rows.push({
      key: "recommendations",
      text: count(w.pendingRecommendations, {
        one: "توصية جديدة تنتظر مراجعتك",
        two: "توصيتان جديدتان تنتظران مراجعتك",
        few: "# توصيات جديدة تنتظر مراجعتك",
        many: "# توصية جديدة تنتظر مراجعتك",
      }),
      sub: "راجعيها قبل أن تظهر على الموقع",
      onClick: () => goTo("testimonials"),
    });
  }

  if (w.linkedinNew > 0) {
    rows.push({
      key: "linkedin",
      text: count(w.linkedinNew, {
        one: "منشور واحد من LinkedIn جاهز ليصبح مقالًا",
        two: "منشوران من LinkedIn جاهزان ليصبحا مقالين",
        few: "# منشورات من LinkedIn جاهزة لتصبح مقالات",
        many: "# منشورًا من LinkedIn جاهزة لتصبح مقالات",
      }),
      onClick: () => goTo("articles", "linkedin"),
    });
  }

  if (w.drafts > 0) {
    rows.push({
      key: "drafts",
      text: count(w.drafts, {
        one: "مسودة واحدة لم تُنشر",
        two: "مسودتان لم تُنشرا",
        few: "# مسودات لم تُنشر",
        many: "# مسودة لم تُنشر",
      }),
      onClick: () => goTo("articles", "filter:draft"),
    });
  }

  if (w.scheduled > 0) {
    rows.push({
      key: "scheduled",
      text: count(w.scheduled, {
        one: "مقال واحد مجدول للنشر",
        two: "مقالان مجدولان للنشر",
        few: "# مقالات مجدولة للنشر",
        many: "# مقالًا مجدولًا للنشر",
      }),
      sub: w.nextScheduledAt ? `الأقرب: ${formatDate(w.nextScheduledAt)}` : undefined,
      onClick: () => goTo("articles", "filter:scheduled"),
    });
  }

  // Unknown is not the same as nothing: a failed count must not say «لا شيء».
  const waitingUnknown = failed.has("counts");

  const waitingPanel = (
    <section className="adm-panel home-wait" aria-labelledby="home-wait-title">
      <div className="adm-panel-head">
        <h2 id="home-wait-title">ما ينتظرك</h2>
      </div>
      {waitingUnknown ? (
        <PartError onRetry={() => void load()} text="تعذّر التحقق مما ينتظرك." />
      ) : rows.length ? (
        <ul className="home-wait-list">
          {rows.map((r) => (
            <li key={r.key}>
              {r.onClick ? (
                <button
                  type="button"
                  className={`home-wait-row ${r.urgent ? "is-urgent" : ""}`}
                  onClick={r.onClick}
                >
                  <WaitText text={r.text} sub={r.sub} />
                  <span className="home-wait-go" aria-hidden="true">
                    ←
                  </span>
                </button>
              ) : (
                <div className={`home-wait-row is-static ${r.urgent ? "is-urgent" : ""}`}>
                  <WaitText text={r.text} sub={r.sub} />
                  {r.action}
                </div>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="home-done">
          <b>لا شيء ينتظرك ✓</b>
          <span>كل رسالة مُجابة، وكل تعديل منشور على الموقع.</span>
        </p>
      )}
      <div className="home-quick">
        <button type="button" className="btn btn-ghost" onClick={() => goTo("articles", "new")}>
          مقال جديد
        </button>
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() => goTo("articles", "linkedin-paste")}
        >
          لصق منشور من LinkedIn
        </button>
        <a className="btn btn-ghost" href={SITE_URL} target="_blank" rel="noopener noreferrer">
          عرض الموقع ↗
        </a>
      </div>
    </section>
  );

  /* ------------------------------------------------------- آخر 7 أيام */

  const wk = data.week;
  const weekFailed = failed.has("week") || failed.has("series");
  const quietWeek =
    !weekFailed && wk.current.views + wk.previous.views + wk.current.sessions === 0;

  const weekPanel = (
    <section className="adm-panel home-week" aria-labelledby="home-week-title">
      <div className="adm-panel-head">
        <div>
          <p className="adm-panel-title">
            {dayName(wk.from, "long")} – {dayName(wk.to, "long")}
          </p>
          <h2 id="home-week-title">آخر 7 أيام</h2>
        </div>
        <button className="adm-link" onClick={() => goTo("analytics")}>
          كل أرقام الزيارات ←
        </button>
      </div>
      {weekFailed ? (
        <PartError onRetry={() => void load()} text="تعذّر تحميل أرقام الزيارات." />
      ) : (
        <>
          <div className="home-kpis">
            <Kpi label="مشاهدات" cur={wk.current.views} prev={wk.previous.views} />
            <Kpi label="زوّار" cur={wk.current.visitors} prev={wk.previous.visitors} />
            <Kpi label="جلسات" cur={wk.current.sessions} prev={wk.previous.sessions} />
            <Kpi
              label="رسائل وصلت"
              cur={wk.current.enquiries}
              prev={wk.previous.enquiries}
              onClick={() => goTo("enquiries")}
            />
          </div>
          {quietWeek ? (
            <p className="home-note">
              لا زيارات مسجّلة في آخر أسبوعين بعد. تظهر الأرقام هنا تلقائيًا مع أول زائر للموقع
              المنشور.
            </p>
          ) : (
            <Sparkline series={wk.series} />
          )}
          <p className="home-note">التغيّر مقارنةً بالأيام السبعة التي قبلها، بتوقيت دمشق.</p>
        </>
      )}
    </section>
  );

  /* ------------------------------------------------------- lists */

  const enquiriesPanel = (
    <section className="adm-panel home-flat">
      <div className="adm-panel-head">
        <h2>أحدث الرسائل</h2>
        <button className="adm-link" onClick={() => goTo("enquiries")}>
          كل الرسائل ←
        </button>
      </div>
      {failed.has("recent") ? (
        <PartError onRetry={() => void load()} text="تعذّر تحميل الرسائل." />
      ) : data.recentEnquiries.length ? (
        <ul className="home-rows">
          {data.recentEnquiries.map((e) => (
            <li key={e.id}>
              <button
                type="button"
                className="home-row"
                onClick={() => goTo("enquiries", `open:${e.id}`)}
              >
                <span className="home-row-main">
                  <span className="home-row-title" dir="auto">
                    {e.name}
                  </span>
                  <span className="home-row-sub" dir="auto">
                    {e.message}
                  </span>
                </span>
                <span className="home-row-side">
                  <span className={`adm-chip ${STATUS_LABEL[e.status] ? e.status : ""}`}>
                    {STATUS_LABEL[e.status] || e.status}
                  </span>
                  <span className="home-row-meta">{relativeTime(e.createdAt)}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState
          title="لا رسائل بعد"
          body="كل رسالة تصل من نموذج التواصل على الموقع تظهر هنا، ومن الصندوق تردّين عليها وتؤرشفينها."
          actionLabel="فتح صندوق الرسائل"
          onAction={() => goTo("enquiries")}
        />
      )}
    </section>
  );

  const activityPanel = (
    <section className="adm-panel home-flat">
      <div className="adm-panel-head">
        <h2>آخر النشاط</h2>
      </div>
      {failed.has("activity") ? (
        <PartError onRetry={() => void load()} text="تعذّر تحميل آخر النشاط." />
      ) : data.activity.length ? (
        <ul className="home-feed">
          {data.activity.map((a) => {
            const item = activityItem(a);
            const go = activityTarget(a, goTo);
            const body = (
              <>
                <span className={`home-feed-icon k-${a.kind}`} aria-hidden="true">
                  {item.icon}
                </span>
                <span className="home-row-main">
                  <span className="home-feed-text" dir="auto">
                    {item.text}
                  </span>
                  {item.sub && <span className="home-row-meta">{item.sub}</span>}
                </span>
                <span className="home-row-meta">{relativeTime(a.at)}</span>
              </>
            );
            return (
              <li key={`${a.kind}-${a.id}-${a.at}`}>
                {go ? (
                  <button type="button" className="home-feed-row" onClick={go}>
                    {body}
                  </button>
                ) : (
                  <div className="home-feed-row is-static">{body}</div>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="home-note">
          هنا يظهر كل جديد: رسالة وصلت، مشترك في النشرة، توصية، أو مقال نُشر.
        </p>
      )}
    </section>
  );

  const scheduledPanel = data.scheduledArticles.length ? (
    <section className="adm-panel home-flat">
      <div className="adm-panel-head">
        <h2>مجدولة للنشر</h2>
        <button className="adm-link" onClick={() => goTo("articles", "filter:scheduled")}>
          كل المجدولة ←
        </button>
      </div>
      <ul className="home-rows">
        {data.scheduledArticles.map((a) => {
          const due = new Date(a.scheduledAt).getTime() <= Date.now();
          return (
            <li key={a.id}>
              <button
                type="button"
                className="home-row"
                onClick={() => goTo("articles", `open:${a.id}`)}
              >
                <span className="home-row-main">
                  <span className="home-row-title" dir="auto">
                    {a.titleAr}
                  </span>
                  <span className="home-row-sub" dir="ltr">
                    {a.slug}
                  </span>
                </span>
                <span className="home-row-side">
                  <span className="adm-chip scheduled">
                    {due ? "حان موعده" : formatDate(a.scheduledAt)}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  ) : null;

  const top = data.topArticle;
  const topPanel =
    top && !failed.has("top") ? (
      <section className="adm-panel home-flat home-top">
        <div className="adm-panel-head">
          <h2>الأكثر قراءة هذا الأسبوع</h2>
          <button className="adm-link" onClick={() => goTo("analytics")}>
            كل المقالات ←
          </button>
        </div>
        {top.id ? (
          <button
            type="button"
            className="home-top-title"
            dir="auto"
            onClick={() => goTo("articles", `open:${top.id}`)}
          >
            {top.title}
          </button>
        ) : (
          <p className="home-top-title" dir="auto">
            {top.title}
          </p>
        )}
        <p className="home-top-figs">
          <span>
            <b>{en(top.views)}</b> مشاهدة
          </span>
          <span>
            <b>{en(top.readers)}</b> قارئ
          </span>
        </p>
      </section>
    ) : null;

  const errorsLine =
    data.openErrors > 0 ? (
      <p className="home-health">
        <IconBug className="home-health-icon" />
        <span>
          {count(data.openErrors, {
            one: "في الموقع خطأ واحد لم يُراجَع بعد.",
            two: "في الموقع خطآن لم يُراجَعا بعد.",
            few: "في الموقع # أخطاء لم تُراجَع بعد.",
            many: "في الموقع # خطأً لم يُراجَع بعد.",
          })}
        </span>
        <button className="adm-link" onClick={() => goTo("errorLog")}>
          سجل الأخطاء ←
        </button>
      </p>
    ) : null;

  const lower = [scheduledPanel, topPanel].filter(Boolean);

  return (
    <div className={`home ${loading ? "is-loading" : ""}`} aria-busy={loading}>
      <div className="home-head">
        <p className="home-today">{todayLabel()}</p>
        {loading ? (
          <span className="adm-muted home-head-status">جارٍ التحديث…</span>
        ) : (
          <button className="adm-link" onClick={() => void load()}>
            تحديث
          </button>
        )}
      </div>

      {err && (
        <p className="adm-err" role="alert">
          {err} تُعرض آخر أرقام وصلت.
        </p>
      )}

      {waitingPanel}
      {weekPanel}

      <div className="adm-grid-2 home-grid">
        {enquiriesPanel}
        {activityPanel}
      </div>

      {lower.length === 2 ? (
        <div className="adm-grid-2 home-grid">{lower}</div>
      ) : (
        lower
      )}

      {errorsLine}
    </div>
  );
}

/* ------------------------------------------------------------- pieces */

function WaitText({ text, sub }: { text: string; sub?: string }) {
  return (
    <span className="home-wait-text">
      <b>{text}</b>
      {sub && <span>{sub}</span>}
    </span>
  );
}

function PartError({ text, onRetry }: { text: string; onRetry: () => void }) {
  return (
    <p className="home-part-err" role="alert">
      {text}{" "}
      <button className="adm-link" onClick={onRetry}>
        إعادة المحاولة
      </button>
    </p>
  );
}

function Delta({ cur, prev }: { cur: number; prev: number }) {
  if (cur === 0 && prev === 0) {
    return <span className="home-delta flat">لا شيء بعد</span>;
  }
  if (prev === 0) {
    return (
      <span className="home-delta up" aria-label="جديد، لا شيء في الأيام السبعة السابقة">
        جديد
      </span>
    );
  }
  const pct = Math.round(((cur - prev) / prev) * 100);
  if (pct === 0) return <span className="home-delta flat">كما كان</span>;
  const up = pct > 0;
  return (
    <span
      className={`home-delta ${up ? "up" : "down"}`}
      aria-label={`${up ? "زيادة" : "انخفاض"} ${Math.abs(pct)}% عن الأيام السبعة السابقة`}
    >
      {/* The arrow carries the direction, so colour is never the only signal. */}
      <span aria-hidden="true">{up ? "▲" : "▼"}</span>{" "}
      <span dir="ltr" aria-hidden="true">
        {en(Math.abs(pct))}%
      </span>
    </span>
  );
}

function Kpi({
  label,
  cur,
  prev,
  onClick,
}: {
  label: string;
  cur: number;
  prev: number;
  onClick?: () => void;
}) {
  const figure = <span className="home-kpi-num">{en(cur)}</span>;
  return (
    <div className="home-kpi">
      <span className="home-kpi-label">{label}</span>
      {onClick ? (
        <button type="button" className="home-kpi-btn" onClick={onClick} aria-label={`${en(cur)} ${label}`}>
          {figure}
        </button>
      ) : (
        figure
      )}
      <span className="home-kpi-foot">
        <Delta cur={cur} prev={prev} />
        <span className="home-kpi-prev">مقابل {en(prev)}</span>
      </span>
    </div>
  );
}

/* Seven local days, oldest on the left like every chart in the dashboard: a
   time axis reads left to right even in an Arabic interface. Each point sits
   at the centre of its day's column, so the dots line up with the labels
   under them at any card width. */
function Sparkline({ series }: { series: HomeData["week"]["series"] }) {
  const n = series.length;
  if (!n) return null;
  const max = Math.max(1, ...series.map((s) => s.views));
  // A 100×100 box stretched to the plot; the line keeps its width through
  // vector-effect, and the dots are HTML so they stay round.
  const pts = series.map((s, i) => ({
    x: ((i + 0.5) / n) * 100,
    y: 8 + (1 - s.views / max) * 84,
    s,
  }));
  const line = pts.map((p, i) => `${i ? "L" : "M"}${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(" ");
  const area = `${line} L${pts[n - 1].x.toFixed(2)},100 L${pts[0].x.toFixed(2)},100 Z`;
  const cols = { gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` };

  return (
    <figure
      className="home-spark"
      dir="ltr"
      aria-label={`المشاهدات يومًا بيوم: ${series
        .map((s) => `${dayName(s.d, "long")} ${en(s.views)}`)
        .join("، ")}`}
    >
      <div className="home-spark-plot" aria-hidden="true">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none">
          <path d={area} className="home-spark-area" />
          <path d={line} className="home-spark-line" vectorEffect="non-scaling-stroke" />
        </svg>
        {pts.map((p, i) => (
          <span
            key={p.s.d}
            className={`home-spark-dot ${i === n - 1 ? "is-today" : ""}`}
            style={{ left: `${p.x}%`, top: `${p.y}%` }}
          />
        ))}
      </div>
      <ol className="home-spark-days" style={cols} aria-hidden="true">
        {pts.map((p, i) => (
          <li key={p.s.d} title={`${dayName(p.s.d, "long")}: ${en(p.s.views)} مشاهدة`}>
            <span className="home-spark-n">{en(p.s.views)}</span>
            <span className="home-spark-d" dir="rtl">
              {i === n - 1 ? "اليوم" : dayName(p.s.d, "short")}
            </span>
          </li>
        ))}
      </ol>
    </figure>
  );
}

type Activity = HomeData["activity"][number];

function activityItem(a: Activity): { icon: ReactNode; text: string; sub?: string } {
  switch (a.kind) {
    case "enquiry":
      return { icon: <IconLeads />, text: `رسالة من ${a.label}` };
    case "subscriber":
      return {
        icon: <IconNewsletter />,
        text: a.label ? `اشتراك جديد في النشرة: ${a.label}` : "اشتراك جديد في النشرة",
      };
    case "recommendation":
      return { icon: <IconTestimonials />, text: `توصية جديدة من ${a.label}` };
    case "article":
      return { icon: <IconArticles />, text: `نُشر مقال: ${a.label}` };
    case "publish": {
      const m = a.meta;
      return {
        icon: <IconPublish />,
        text: m?.auto ? "نُشر الموقع تلقائيًا" : "نُشر الموقع",
        sub: m ? `${en(m.articles)} مقال، ${en(m.overrides)} تعديل نصّي` : undefined,
      };
    }
  }
}

function activityTarget(a: Activity, goTo: SectionProps["goTo"]): (() => void) | null {
  switch (a.kind) {
    case "enquiry":
      return a.id ? () => goTo("enquiries", `open:${a.id}`) : () => goTo("enquiries");
    case "subscriber":
      return () => goTo("newsletter");
    case "recommendation":
      return () => goTo("testimonials");
    case "article":
      return a.id ? () => goTo("articles", `open:${a.id}`) : () => goTo("articles");
    case "publish":
      return null;
  }
}
