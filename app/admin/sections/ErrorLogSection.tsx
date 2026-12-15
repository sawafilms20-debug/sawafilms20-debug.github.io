"use client";

import { Fragment, useCallback, useEffect, useState } from "react";
import { rpc, RpcError } from "../rpc";
import type { SectionProps } from "../types";
import {
  EmptyState,
  LoadError,
  Loading,
  Pagination,
  Segmented,
  Toggle,
  Toolbar,
  formatDate,
  relativeTime,
} from "../ui";
import { t, useLang } from "../i18n";
import { IconTrash } from "../icons";

type ErrorRow = {
  id: number;
  fingerprint: string;
  message: string;
  stack: string | null;
  path: string | null;
  userAgent: string | null;
  hits: number;
  isResolved: boolean;
  firstSeenAt: string;
  lastSeenAt: string;
};

type Counts = { open: number; resolved: number; hits: number };

type Filter = "open" | "resolved" | "all";

const PER_PAGE = 25;

const RESOLVED_FOR: Record<Filter, boolean | undefined> = {
  open: false,
  resolved: true,
  all: undefined,
};

export default function ErrorLogSection({ toast, confirm, onCountsChanged }: SectionProps) {
  useLang();
  const [filter, setFilter] = useState<Filter>("open");
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<ErrorRow[]>([]);
  const [total, setTotal] = useState(0);
  const [counts, setCounts] = useState<Counts>({ open: 0, resolved: 0, hits: 0 });
  const [loading, setLoading] = useState(true);
  /* "" while the last load worked. A failed one keeps the server's own words
     when it sent any, or null: the fallback is worded at render, so it follows
     the language on screen. */
  const [err, setErr] = useState<string | null>("");
  const [nonce, setNonce] = useState(0);
  const [expanded, setExpanded] = useState<number[]>([]);
  const [pendingId, setPendingId] = useState<number | null>(null);

  const reload = useCallback(() => setNonce((n) => n + 1), []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const resolved = RESOLVED_FOR[filter];
        const [list, c] = await Promise.all([
          rpc.errors.list<{ items: ErrorRow[]; total: number; page: number; perPage: number }>({
            page,
            perPage: PER_PAGE,
            ...(resolved === undefined ? {} : { resolved }),
          }),
          rpc.errors.counts<Counts>(),
        ]);
        if (cancelled) return;
        setItems(list.items);
        setTotal(list.total);
        setCounts(c);
        setErr("");
      } catch (e) {
        if (cancelled) return;
        setErr(e instanceof RpcError ? e.message : null);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [filter, page, nonce]);

  const changeFilter = (f: Filter) => {
    setFilter(f);
    setPage(1);
    setExpanded([]);
  };

  const toggleExpanded = (id: number) =>
    setExpanded((xs) => (xs.includes(id) ? xs.filter((x) => x !== id) : [...xs, id]));

  const setResolved = async (row: ErrorRow, isResolved: boolean) => {
    setPendingId(row.id);
    try {
      await rpc.errors.setResolved<ErrorRow>({ id: row.id, isResolved });
      toast(
        isResolved
          ? t("تمّت المعالجة ✓", "Marked as resolved ✓")
          : t("أُعيد فتح الخطأ ✓", "Error reopened ✓")
      );
      // Under a filter the row leaves this list. If it was the last one on a
      // later page, that page is now empty — step back rather than show
      // "لا أخطاء" over a log that still has plenty.
      if (filter !== "all" && items.length === 1 && page > 1) setPage(page - 1);
      onCountsChanged();
      reload();
    } catch (e) {
      toast(
        e instanceof RpcError
          ? e.message
          : t("تعذّر تغيير حالة الخطأ.", "Could not change the error's status."),
        "bad"
      );
    } finally {
      setPendingId(null);
    }
  };

  const remove = async (row: ErrorRow) => {
    const ok = await confirm(
      t(
        "سيُحذف هذا الخطأ من السجل نهائيًا، بكل تكراراته.",
        "This error will be permanently deleted from the log, with all its occurrences."
      ),
      { confirmLabel: t("احذفيه", "Delete it") }
    );
    if (!ok) return;
    try {
      await rpc.errors.delete<{ ok: boolean }>({ id: row.id });
      toast(t("تم حذف الخطأ ✓", "Error deleted ✓"));
      if (items.length === 1 && page > 1) setPage(page - 1);
      onCountsChanged();
      reload();
    } catch (e) {
      toast(e instanceof RpcError ? e.message : t("تعذّر حذف الخطأ.", "Could not delete the error."), "bad");
    }
  };

  const clearResolved = async () => {
    const n = counts.resolved;
    const ok = await confirm(
      t(
        `سيُمسح ${n} خطأ معالَج من السجل نهائيًا. الأخطاء المفتوحة لن تتأثر.`,
        `${n === 1 ? "1 resolved error" : `${n} resolved errors`} will be permanently cleared from the log. Open errors are not affected.`
      ),
      { confirmLabel: t("امسحيها", n === 1 ? "Clear it" : "Clear them") }
    );
    if (!ok) return;
    try {
      const r = await rpc.errors.clearResolved<{ deleted: number }>();
      toast(
        t(
          `تم مسح ${r.deleted} خطأ معالَج ✓`,
          r.deleted === 1 ? "Cleared 1 resolved error ✓" : `Cleared ${r.deleted} resolved errors ✓`
        )
      );
      setPage(1);
      onCountsChanged();
      reload();
    } catch (e) {
      toast(
        e instanceof RpcError
          ? e.message
          : t("تعذّر مسح الأخطاء المعالَجة.", "Could not clear the resolved errors."),
        "bad"
      );
    }
  };

  const empty = (() => {
    if (filter === "open") {
      return {
        title: t("لا أخطاء مفتوحة — كل شيء على ما يرام", "No open errors — all is well"),
        body: t(
          "لم يسجّل الموقع أي خطأ ينتظر المعالجة. لا شيء يحتاج تدخّلك هنا الآن.",
          "The site has not logged any error that needs handling. Nothing here needs you right now."
        ),
      };
    }
    if (filter === "resolved") {
      return {
        title: t("لا أخطاء معالَجة", "No resolved errors"),
        body: t(
          "الأخطاء التي تضعين عليها علامة «تمّت المعالجة» تُجمع هنا حتى تمسحيها.",
          "Errors you mark as “Resolved” collect here until you clear them."
        ),
      };
    }
    return {
      title: t("السجل فارغ", "The log is empty"),
      body: t(
        "هنا تُسجَّل الأخطاء التي تقع على الموقع المنشور، مع مكان وقوعها وعدد مرات تكرارها.",
        "Errors that happen on the published site are logged here, with where they happened and how many times."
      ),
    };
  })();

  return (
    <>
      <div className="adm-strip" style={{ gridTemplateColumns: "repeat(3,minmax(0,1fr))" }}>
        <div className={`adm-strip-cell ${counts.open ? "urgent" : ""}`}>
          <span className="adm-strip-num">{counts.open}</span>
          <span className="adm-strip-label">{t("أخطاء مفتوحة", "Open errors")}</span>
        </div>
        <div className="adm-strip-cell">
          <span className="adm-strip-num">{counts.hits}</span>
          <span className="adm-strip-label">{t("مرات وقوعها مجتمعة", "Total occurrences")}</span>
        </div>
        <div className="adm-strip-cell">
          <span className="adm-strip-num">{counts.resolved}</span>
          <span className="adm-strip-label">{t("أخطاء معالَجة", "Resolved errors")}</span>
        </div>
      </div>

      <p className="adm-note">
        {t(
          "الخطأ نفسه إذا تكرّر لا يُضاف سطرًا جديدًا في كل مرة، بل يُحتسب على السطر ذاته ويرتفع عدّاده. فسطر واحد عدّاده 300 يعني خطأً واحدًا وقع 300 مرة، لا ثلاثمئة مشكلة.",
          "When the same error happens again, it is not added as a new line each time: it is counted on the same line, and that line's counter goes up. So one line with a count of 300 means one error that happened 300 times, not three hundred problems."
        )}
      </p>

      <section className="adm-panel">
        <Toolbar>
          <Segmented<Filter>
            ariaLabel={t("تصفية الأخطاء", "Filter errors")}
            value={filter}
            onChange={changeFilter}
            options={[
              { value: "open", label: t("المفتوحة", "Open"), count: counts.open },
              { value: "resolved", label: t("المعالجة", "Resolved"), count: counts.resolved },
              { value: "all", label: t("الكل", "All"), count: counts.open + counts.resolved },
            ]}
          />
          <button
            className="btn btn-ghost"
            onClick={clearResolved}
            disabled={!counts.resolved}
            style={{ marginInlineStart: "auto" }}
          >
            {t("مسح المعالجة", "Clear resolved")}
          </button>
        </Toolbar>

        {loading ? (
          <Loading label={t("جارٍ تحميل السجل…", "Loading the log…")} />
        ) : err !== "" ? (
          <LoadError
            message={err ?? t("تعذّر تحميل سجل الأخطاء.", "Could not load the error log.")}
            onRetry={reload}
          />
        ) : items.length === 0 ? (
          <EmptyState
            title={empty.title}
            body={empty.body}
            actionLabel={t("تحديث", "Refresh")}
            onAction={reload}
          />
        ) : (
          <>
            <div className="adm-list">
              {items.map((r) => {
                const open = expanded.includes(r.id);
                return (
                  <Fragment key={r.id}>
                    <div className={`adm-item ${open ? "selected" : ""}`}>
                      <div className="adm-item-main">
                        <p className="adm-item-title" dir="auto">
                          {r.message}
                        </p>
                        <p className="adm-item-sub" dir="ltr" style={{ textAlign: "start" }}>
                          {r.path || t("مسار غير معروف", "Unknown path")}
                        </p>
                        <div className="adm-item-meta">
                          <span>
                            {t(
                              `وقع ${r.hits} مرة`,
                              r.hits === 1 ? "Happened once" : `Happened ${r.hits} times`
                            )}
                          </span>
                          <span>
                            {t("آخر مرة", "Last seen")} {relativeTime(r.lastSeenAt)}
                          </span>
                          <span>
                            {t("أول مرة", "First seen")} {formatDate(r.firstSeenAt)}
                          </span>
                        </div>
                      </div>
                      <div className="adm-item-actions">
                        <button className="adm-link" onClick={() => toggleExpanded(r.id)}>
                          {open ? t("إخفاء التفاصيل", "Hide details") : t("التفاصيل", "Details")}
                        </button>
                        <span className="adm-strip-label">{t("تمّت المعالجة", "Resolved")}</span>
                        <Toggle
                          checked={r.isResolved}
                          disabled={pendingId === r.id}
                          onChange={(v) => setResolved(r, v)}
                          label={t(`تمّت معالجة الخطأ: ${r.message}`, `Error resolved: ${r.message}`)}
                        />
                        <button
                          className="adm-icon-btn"
                          onClick={() => remove(r)}
                          aria-label={t("حذف هذا الخطأ من السجل", "Delete this error from the log")}
                        >
                          <IconTrash />
                        </button>
                      </div>
                    </div>

                    {open && (
                      <div style={{ padding: "0 6px 8px" }}>
                        <div className="adm-kv" style={{ marginBottom: 10 }}>
                          <div>
                            <span>{t("بصمة الخطأ", "Error fingerprint")}</span>
                            <b dir="ltr">{r.fingerprint}</b>
                          </div>
                          <div>
                            <span>{t("المتصفح", "Browser")}</span>
                            <b dir="ltr">{r.userAgent || "—"}</b>
                          </div>
                        </div>
                        <pre className="adm-code">
                          {r.stack || t("لم يُسجَّل تتبّع لهذا الخطأ.", "No stack trace was recorded for this error.")}
                        </pre>
                      </div>
                    )}
                  </Fragment>
                );
              })}
            </div>

            <Pagination page={page} perPage={PER_PAGE} total={total} onPage={setPage} />
          </>
        )}
      </section>
    </>
  );
}
