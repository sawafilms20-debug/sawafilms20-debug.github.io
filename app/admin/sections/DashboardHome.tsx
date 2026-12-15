"use client";

import "../styles/home.css";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { rpc, RpcError } from "../rpc";
import type { SectionProps } from "../types";
import type { HomeData } from "@/lib/rpc/routers/dashboard";
import { EmptyState, Loading, formatDate, relativeTime } from "../ui";
import { fmtDate, fwd, num, t, useLang } from "../i18n";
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

/* Both languages per status; t() picks one where the chip is drawn. */
const STATUS_LABEL: Record<string, { ar: string; en: string }> = {
  new: { ar: "جديدة", en: "New" },
  read: { ar: "مقروءة", en: "Read" },
  replied: { ar: "تم الرد", en: "Replied" },
  archived: { ar: "مؤرشفة", en: "Archived" },
};

type Forms = { one: string; two: string; few: string; many: string };
type EnForms = { one: string; other: string };

/** Arabic number agreement: 1 and 2 have their own words, 3–10 take the
 *  plural, 11 and up take the singular. English: one, and the rest. `#` is
 *  replaced by the figure, in Western digits in both languages. */
function count(n: number, f: Forms, en: EnForms): string {
  const r = n % 100;
  const ar = n === 1 ? f.one : n === 2 ? f.two : r >= 3 && r <= 10 ? f.few : f.many;
  return t(ar, n === 1 ? en.one : en.other).replace("#", num(n));
}

const todayLabel = () =>
  fmtDate(new Date(), { weekday: "long", day: "numeric", month: "long", timeZone: TZ });

/* A series day is a local calendar date with no time. Formatting it at noon UTC
   keeps it on the same date in any viewer's zone. */
const dayName = (d: string, weekday: "short" | "long") =>
  fmtDate(`${d}T12:00:00Z`, {
    weekday,
    ...(weekday === "long" ? { day: "numeric", month: "long" } : {}),
    timeZone: "UTC",
  });

const DAY_MS = 86400_000;

export default function DashboardHome({
  toast,
  goTo,
  publishNow,
  publishState,
}: SectionProps) {
  useLang();
  const [data, setData] = useState<HomeData | null>(null);
  const [loading, setLoading] = useState(true);
  /* "" while the last load worked. A failed one keeps the server's own words
     when it sent any, or null: the fallback is worded at render, so it follows
     the language on screen. */
  const [err, setErr] = useState<string | null>("");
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
      setErr(e instanceof RpcError ? e.message : null);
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
      toast(e instanceof RpcError ? e.message : t("تعذّر النشر.", "Could not publish."), "bad");
    } finally {
      if (alive.current) setPublishing(false);
    }
    void load();
  };

  const loadFailed = () => t("تعذّر تحميل اللوحة.", "Could not load the dashboard.");

  if (!data) {
    return loading ? (
      <Loading label={t("جارٍ تحميل اللوحة…", "Loading the dashboard…")} />
    ) : (
      <div className="adm-panel">
        <p className="adm-err" role="alert">
          {err || loadFailed()}
        </p>
        <button className="btn btn-gold" onClick={() => void load()}>
          {t("إعادة المحاولة", "Try again")}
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
      text: count(
        w.enquiriesAwaiting,
        {
          one: "رسالة واحدة تنتظر ردّك",
          two: "رسالتان تنتظران ردّك",
          few: "# رسائل تنتظر ردّك",
          many: "# رسالة تنتظر ردّك",
        },
        { one: "1 message awaiting your reply", other: "# messages awaiting your reply" }
      ),
      sub: w.oldestAwaitingAt
        ? `${
            w.enquiriesAwaiting === 1
              ? t("وصلت", "Arrived")
              : t("أقدمها وصلت", "The oldest arrived")
          } ${relativeTime(w.oldestAwaitingAt)}`
        : undefined,
      urgent: ageDays >= 2,
      onClick: () => goTo("enquiries", "filter:awaiting"),
    });
  }

  if (pending > 0) {
    rows.push({
      key: "publish",
      text: count(
        pending,
        {
          one: "تعديل واحد لم يُنشر على الموقع بعد",
          two: "تعديلان لم يُنشرا على الموقع بعد",
          few: "# تعديلات لم تُنشر على الموقع بعد",
          many: "# تعديلًا لم يُنشر على الموقع بعد",
        },
        {
          one: "1 change not yet published to the site",
          other: "# changes not yet published to the site",
        }
      ),
      sub: pub?.lastPublishedAt
        ? `${t("آخر نشر", "Last published")} ${relativeTime(pub.lastPublishedAt)}`
        : t("لم يُسجَّل أي نشر بعد", "No publish recorded yet"),
      action: (
        <button
          type="button"
          className="btn btn-gold home-wait-btn"
          onClick={() => void runPublish()}
          disabled={publishing}
        >
          {publishing ? t("جارٍ النشر…", "Publishing…") : t("انشري الآن", "Publish now")}
        </button>
      ),
    });
  }

  if (w.pendingRecommendations > 0) {
    rows.push({
      key: "recommendations",
      text: count(
        w.pendingRecommendations,
        {
          one: "توصية جديدة تنتظر مراجعتك",
          two: "توصيتان جديدتان تنتظران مراجعتك",
          few: "# توصيات جديدة تنتظر مراجعتك",
          many: "# توصية جديدة تنتظر مراجعتك",
        },
        {
          one: "1 new testimonial awaiting your review",
          other: "# new testimonials awaiting your review",
        }
      ),
      sub: t(
        "راجعيها قبل أن تظهر على الموقع",
        w.pendingRecommendations === 1
          ? "Review it before it appears on the site"
          : "Review them before they appear on the site"
      ),
      onClick: () => goTo("testimonials"),
    });
  }

  if (w.linkedinNew > 0) {
    rows.push({
      key: "linkedin",
      text: count(
        w.linkedinNew,
        {
          one: "منشور واحد من LinkedIn جاهز ليصبح مقالًا",
          two: "منشوران من LinkedIn جاهزان ليصبحا مقالين",
          few: "# منشورات من LinkedIn جاهزة لتصبح مقالات",
          many: "# منشورًا من LinkedIn جاهزة لتصبح مقالات",
        },
        {
          one: "1 LinkedIn post ready to become an article",
          other: "# LinkedIn posts ready to become articles",
        }
      ),
      onClick: () => goTo("articles", "linkedin"),
    });
  }

  if (w.drafts > 0) {
    rows.push({
      key: "drafts",
      text: count(
        w.drafts,
        {
          one: "مسودة واحدة لم تُنشر",
          two: "مسودتان لم تُنشرا",
          few: "# مسودات لم تُنشر",
          many: "# مسودة لم تُنشر",
        },
        { one: "1 unpublished draft", other: "# unpublished drafts" }
      ),
      onClick: () => goTo("articles", "filter:draft"),
    });
  }

  if (w.scheduled > 0) {
    rows.push({
      key: "scheduled",
      text: count(
        w.scheduled,
        {
          one: "مقال واحد مجدول للنشر",
          two: "مقالان مجدولان للنشر",
          few: "# مقالات مجدولة للنشر",
          many: "# مقالًا مجدولًا للنشر",
        },
        {
          one: "1 article scheduled for publishing",
          other: "# articles scheduled for publishing",
        }
      ),
      sub: w.nextScheduledAt
        ? `${t("الأقرب:", "Next:")} ${formatDate(w.nextScheduledAt)}`
        : undefined,
      onClick: () => goTo("articles", "filter:scheduled"),
    });
  }

  /* Unknown is not the same as nothing: a failed count must not say «لا شيء»,
     and neither must an unpublished-changes count that never arrived. */
  const waitingUnknown = failed.has("counts") || (!publishState && failed.has("publish"));

  const waitingPanel = (
    <section className="adm-panel home-wait" aria-labelledby="home-wait-title">
      <div className="adm-panel-head">
        <h2 id="home-wait-title">{t("ما ينتظرك", "Waiting for you")}</h2>
      </div>
      {waitingUnknown ? (
        <PartError
          onRetry={() => void load()}
          text={t("تعذّر التحقق مما ينتظرك.", "Could not check what is waiting for you.")}
        />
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
                    {fwd()}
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
          <b>{t("لا شيء ينتظرك ✓", "Nothing is waiting for you ✓")}</b>
          <span>
            {t(
              "كل رسالة مُجابة، وكل تعديل منشور على الموقع.",
              "Every message has a reply, and every change is on the site."
            )}
          </span>
        </p>
      )}
      <div className="home-quick">
        <button type="button" className="btn btn-ghost" onClick={() => goTo("articles", "new")}>
          {t("مقال جديد", "New article")}
        </button>
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() => goTo("articles", "linkedin-paste")}
        >
          {t("لصق منشور من LinkedIn", "Paste a LinkedIn post")}
        </button>
        <a className="btn btn-ghost" href={SITE_URL} target="_blank" rel="noopener noreferrer">
          {t("عرض الموقع ↗", "View site ↗")}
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
          <h2 id="home-week-title">{t("آخر 7 أيام", "Last 7 days")}</h2>
        </div>
        <button className="adm-link" onClick={() => goTo("analytics")}>
          {t("كل أرقام الزيارات", "Full analytics")} {fwd()}
        </button>
      </div>
      {weekFailed ? (
        <PartError
          onRetry={() => void load()}
          text={t("تعذّر تحميل أرقام الزيارات.", "Could not load the traffic figures.")}
        />
      ) : (
        <>
          <div className="home-kpis">
            <Kpi label={t("مشاهدات", "Views")} cur={wk.current.views} prev={wk.previous.views} />
            <Kpi label={t("زوّار", "Visitors")} cur={wk.current.visitors} prev={wk.previous.visitors} />
            <Kpi label={t("جلسات", "Sessions")} cur={wk.current.sessions} prev={wk.previous.sessions} />
            <Kpi
              label={t("رسائل وصلت", "Messages received")}
              cur={wk.current.enquiries}
              prev={wk.previous.enquiries}
              onClick={() => goTo("enquiries")}
            />
          </div>
          {quietWeek ? (
            <p className="home-note">
              {t(
                "لا زيارات مسجّلة في آخر أسبوعين بعد. تظهر الأرقام هنا تلقائيًا مع أول زائر للموقع المنشور.",
                "No visits recorded in the last two weeks yet. The figures appear here automatically once the published site has its first visitor."
              )}
            </p>
          ) : (
            <Sparkline series={wk.series} />
          )}
          <p className="home-note">
            {t(
              "التغيّر مقارنةً بالأيام السبعة التي قبلها، بتوقيت دمشق.",
              "Change compared with the previous seven days, Damascus time."
            )}
          </p>
        </>
      )}
    </section>
  );

  /* ------------------------------------------------------- lists */

  const enquiriesPanel = (
    <section className="adm-panel home-flat">
      <div className="adm-panel-head">
        <h2>{t("أحدث الرسائل", "Latest messages")}</h2>
        <button className="adm-link" onClick={() => goTo("enquiries")}>
          {t("كل الرسائل", "All messages")} {fwd()}
        </button>
      </div>
      {failed.has("recent") ? (
        <PartError
          onRetry={() => void load()}
          text={t("تعذّر تحميل الرسائل.", "Could not load the messages.")}
        />
      ) : data.recentEnquiries.length ? (
        <ul className="home-rows">
          {data.recentEnquiries.map((e) => {
            const status = STATUS_LABEL[e.status];
            return (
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
                    <span className={`adm-chip ${status ? e.status : ""}`}>
                      {status ? t(status.ar, status.en) : e.status}
                    </span>
                    <span className="home-row-meta">{relativeTime(e.createdAt)}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <EmptyState
          title={t("لا رسائل بعد", "No messages yet")}
          body={t(
            "كل رسالة تصل من نموذج التواصل على الموقع تظهر هنا، ومن الصندوق تردّين عليها وتؤرشفينها.",
            "Every message from the site's contact form appears here, and you reply to it and archive it from the inbox."
          )}
          actionLabel={t("فتح صندوق الرسائل", "Open the inbox")}
          onAction={() => goTo("enquiries")}
        />
      )}
    </section>
  );

  const activityPanel = (
    <section className="adm-panel home-flat">
      <div className="adm-panel-head">
        <h2>{t("آخر النشاط", "Recent activity")}</h2>
      </div>
      {failed.has("activity") ? (
        <PartError
          onRetry={() => void load()}
          text={t("تعذّر تحميل آخر النشاط.", "Could not load recent activity.")}
        />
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
          {t(
            "هنا يظهر كل جديد: رسالة وصلت، مشترك في النشرة، توصية، أو مقال نُشر.",
            "Everything new shows up here: a message received, a newsletter subscriber, a testimonial, or a published article."
          )}
        </p>
      )}
    </section>
  );

  const scheduledPanel = data.scheduledArticles.length ? (
    <section className="adm-panel home-flat">
      <div className="adm-panel-head">
        <h2>{t("مجدولة للنشر", "Scheduled for publishing")}</h2>
        <button className="adm-link" onClick={() => goTo("articles", "filter:scheduled")}>
          {t("كل المجدولة", "All scheduled")} {fwd()}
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
                    {due ? t("حان موعده", "Due now") : formatDate(a.scheduledAt)}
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
          <h2>{t("الأكثر قراءة هذا الأسبوع", "Most read this week")}</h2>
          <button className="adm-link" onClick={() => goTo("analytics")}>
            {t("كل المقالات", "All articles")} {fwd()}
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
            <b>{num(top.views)}</b> {t("مشاهدة", top.views === 1 ? "view" : "views")}
          </span>
          <span>
            <b>{num(top.readers)}</b> {t("قارئ", top.readers === 1 ? "reader" : "readers")}
          </span>
        </p>
      </section>
    ) : null;

  const errorsLine =
    data.openErrors > 0 ? (
      <p className="home-health">
        <IconBug className="home-health-icon" />
        <span>
          {count(
            data.openErrors,
            {
              one: "في الموقع خطأ واحد لم يُراجَع بعد.",
              two: "في الموقع خطآن لم يُراجَعا بعد.",
              few: "في الموقع # أخطاء لم تُراجَع بعد.",
              many: "في الموقع # خطأً لم يُراجَع بعد.",
            },
            {
              one: "1 error on the site has not been reviewed yet.",
              other: "# errors on the site have not been reviewed yet.",
            }
          )}
        </span>
        <button className="adm-link" onClick={() => goTo("errorLog")}>
          {t("سجل الأخطاء", "Error log")} {fwd()}
        </button>
      </p>
    ) : null;


  return (
    <div className={`home ${loading ? "is-loading" : ""}`} aria-busy={loading}>
      <div className="home-head">
        <p className="home-today">{todayLabel()}</p>
        {loading ? (
          <span className="adm-muted home-head-status">{t("جارٍ التحديث…", "Refreshing…")}</span>
        ) : (
          <button className="adm-link" onClick={() => void load()}>
            {t("تحديث", "Refresh")}
          </button>
        )}
      </div>

      {err !== "" && (
        <p className="adm-err" role="alert">
          {err ?? loadFailed()}{" "}
          {t("تُعرض آخر أرقام وصلت.", "Showing the last figures received.")}
        </p>
      )}

      {waitingPanel}
      {weekPanel}

      <div className="adm-grid-2 home-grid">
        {enquiriesPanel}
        {activityPanel}
      </div>

      {scheduledPanel && topPanel ? (
        <div className="adm-grid-2 home-grid">
          {scheduledPanel}
          {topPanel}
        </div>
      ) : (
        <>
          {scheduledPanel}
          {topPanel}
        </>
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
  useLang();
  return (
    <p className="home-part-err" role="alert">
      {text}{" "}
      <button className="adm-link" onClick={onRetry}>
        {t("إعادة المحاولة", "Try again")}
      </button>
    </p>
  );
}

function Delta({ cur, prev }: { cur: number; prev: number }) {
  useLang();
  if (cur === 0 && prev === 0) {
    return <span className="home-delta flat">{t("لا شيء بعد", "None yet")}</span>;
  }
  if (prev === 0) {
    return (
      <span
        className="home-delta up"
        aria-label={t(
          "جديد، لا شيء في الأيام السبعة السابقة",
          "New, none in the previous seven days"
        )}
      >
        {t("جديد", "New")}
      </span>
    );
  }
  const pct = Math.round(((cur - prev) / prev) * 100);
  if (pct === 0) return <span className="home-delta flat">{t("كما كان", "No change")}</span>;
  const up = pct > 0;
  return (
    <span
      className={`home-delta ${up ? "up" : "down"}`}
      aria-label={t(
        `${up ? "زيادة" : "انخفاض"} ${Math.abs(pct)}% عن الأيام السبعة السابقة`,
        `${up ? "Up" : "Down"} ${Math.abs(pct)}% from the previous seven days`
      )}
    >
      {/* The arrow carries the direction, so colour is never the only signal. */}
      <span aria-hidden="true">{up ? "▲" : "▼"}</span>{" "}
      <span dir="ltr" aria-hidden="true">
        {num(Math.abs(pct))}%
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
  useLang();
  const figure = <span className="home-kpi-num">{num(cur)}</span>;
  return (
    <div className="home-kpi">
      <span className="home-kpi-label">{label}</span>
      {onClick ? (
        <button type="button" className="home-kpi-btn" onClick={onClick} aria-label={`${num(cur)} ${label}`}>
          {figure}
        </button>
      ) : (
        figure
      )}
      <span className="home-kpi-foot">
        <Delta cur={cur} prev={prev} />
        <span className="home-kpi-prev">
          {t("مقابل", "vs")} {num(prev)}
        </span>
      </span>
    </div>
  );
}

/* Seven local days, oldest on the left like every chart in the dashboard: a
   time axis reads left to right even in an Arabic interface. Each point sits
   at the centre of its day's column, so the dots line up with the labels
   under them at any card width. */
function Sparkline({ series }: { series: HomeData["week"]["series"] }) {
  const lang = useLang();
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
  // Read aloud as one sentence. In English the count follows a comma, so
  // "9 December 12" is not heard as a date.
  const spoken = series
    .map((s) => {
      const day = dayName(s.d, "long");
      return t(
        `${day} ${num(s.views)}`,
        `${day}, ${num(s.views)} ${s.views === 1 ? "view" : "views"}`
      );
    })
    .join(t("، ", "; "));

  return (
    <figure
      className="home-spark"
      dir="ltr"
      aria-label={`${t("المشاهدات يومًا بيوم", "Views day by day")}: ${spoken}`}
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
          <li
            key={p.s.d}
            title={`${dayName(p.s.d, "long")}: ${num(p.s.views)} ${t(
              "مشاهدة",
              p.s.views === 1 ? "view" : "views"
            )}`}
          >
            <span className="home-spark-n">{num(p.s.views)}</span>
            {/* The chart runs left to right in both languages; the day's name
                is set in the language's own direction. */}
            <span className="home-spark-d" dir={lang === "ar" ? "rtl" : "ltr"}>
              {i === n - 1 ? t("اليوم", "Today") : dayName(p.s.d, "short")}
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
      return { icon: <IconLeads />, text: t(`رسالة من ${a.label}`, `Message from ${a.label}`) };
    case "subscriber":
      return {
        icon: <IconNewsletter />,
        text: a.label
          ? t(`اشتراك جديد في النشرة: ${a.label}`, `New newsletter subscriber: ${a.label}`)
          : t("اشتراك جديد في النشرة", "New newsletter subscriber"),
      };
    case "recommendation":
      return {
        icon: <IconTestimonials />,
        text: t(`توصية جديدة من ${a.label}`, `New testimonial from ${a.label}`),
      };
    case "article":
      return { icon: <IconArticles />, text: t(`نُشر مقال: ${a.label}`, `Article published: ${a.label}`) };
    case "publish": {
      const m = a.meta;
      return {
        icon: <IconPublish />,
        text: m?.auto
          ? t("نُشر الموقع تلقائيًا", "Site published automatically")
          : t("نُشر الموقع", "Site published"),
        sub: m
          ? t(
              `${num(m.articles)} مقال، ${num(m.overrides)} تعديل نصّي`,
              `${num(m.articles)} ${m.articles === 1 ? "article" : "articles"}, ${num(m.overrides)} ${
                m.overrides === 1 ? "text edit" : "text edits"
              }`
            )
          : undefined,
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
