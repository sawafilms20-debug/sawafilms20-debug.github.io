"use client";

import { useEffect, useState } from "react";
import { rpc, RpcError } from "../rpc";
import type { SectionProps } from "../types";
import {
  EmptyState,
  LoadError,
  Loading,
  Pagination,
  Toggle,
  Toolbar,
  formatDate,
} from "../ui";
import { IconExport } from "../icons";
import { plural, t, useLang } from "../i18n";

type Subscriber = {
  id: number;
  email: string;
  name: string | null;
  isActive: boolean;
  source: string | null;
  confirmedAt: string | null;
  unsubscribedAt: string | null;
  createdAt: string;
};

type ListResult = {
  items: Subscriber[];
  total: number;
  active: number;
  page: number;
  perPage: number;
};

const PER_PAGE = 50;

/* Sources are stored as raw keys. Pairs, read with t() where they are drawn:
   a module-level t() would freeze the language at import. */
const SOURCE_LABEL: Record<string, { ar: string; en: string }> = {
  "blog-subscribe": { ar: "نموذج المدوّنة", en: "Blog form" },
  homepage: { ar: "الصفحة الرئيسية", en: "Home page" },
  "contact-page": { ar: "صفحة التواصل", en: "Contact page" },
};

const sourceLabel = (s: string | null) => {
  if (!s) return t("مصدر غير معروف", "Unknown source");
  const l = Object.hasOwn(SOURCE_LABEL, s) ? SOURCE_LABEL[s] : null;
  return l ? t(l.ar, l.en) : s;
};

const countLabel = (n: number) =>
  plural(
    n,
    { one: "مشترك واحد", two: "مشتركين", few: "# مشتركين", many: "# مشتركًا" },
    { one: "1 subscriber", other: "# subscribers" }
  );

function downloadCsv(csv: string, fileName: string) {
  // The BOM is what makes Excel read an Arabic UTF-8 CSV as Arabic. Written as
  // an escape, not a literal: an invisible U+FEFF in source is too easy to lose.
  const url = URL.createObjectURL(new Blob([`\uFEFF${csv}`], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  /* The anchor has to be in the document and the blob URL has to outlive the
     click: revoking in the same tick cancels the download in Firefox and
     Safari, and the operator gets nothing with no error to explain it. */
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

const today = () => new Date().toISOString().slice(0, 10);

export default function NewsletterSection({ toast, confirm }: SectionProps) {
  useLang();
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [nonce, setNonce] = useState(0);

  const [items, setItems] = useState<Subscriber[]>([]);
  const [total, setTotal] = useState(0);
  /* The headline pair is "active of everyone", so it must not follow a search:
     `total` narrows to the matches, and only the unfiltered load can say how
     many people are on the list altogether. Both start null rather than 0, so
     a first load that is still running — or that failed — shows no number at
     all instead of asserting an empty list. */
  const [active, setActive] = useState<number | null>(null);
  const [everyone, setEveryone] = useState<number | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState<number | null>(null);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => {
      setQuery(search.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    rpc.newsletter
      .list<ListResult>({ page, perPage: PER_PAGE, ...(query ? { search: query } : {}) })
      .then((r) => {
        if (cancelled) return;
        setItems(r.items);
        setTotal(r.total);
        setActive(r.active);
        if (!query) setEveryone(r.total);
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setItems([]);
        setTotal(0);
        // Inline rather than a toast: a failed load leaves an empty list that
        // needs its explanation where the rows should have been.
        setError(
          e instanceof RpcError
            ? e.message
            : t("تعذّر تحميل قائمة المشتركين.", "Could not load the subscriber list.")
        );
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [page, query, nonce]);

  const reload = () => setNonce((n) => n + 1);

  const setSubscribed = async (row: Subscriber, isActive: boolean) => {
    setBusyId(row.id);
    try {
      const updated = await rpc.newsletter.setActive<Subscriber>({ id: row.id, isActive });
      setItems((list) => list.map((i) => (i.id === updated.id ? updated : i)));
      setActive((n) => (n === null ? n : Math.max(0, n + (isActive ? 1 : -1))));
      toast(
        isActive
          ? t("أُعيد تفعيل الاشتراك ✓", "Subscription reactivated ✓")
          : t("أُوقف الاشتراك ✓", "Unsubscribed ✓")
      );
    } catch (e) {
      toast(
        e instanceof RpcError
          ? e.message
          : t("تعذّر تغيير حالة الاشتراك.", "Could not change the subscription status."),
        "bad"
      );
    } finally {
      setBusyId(null);
    }
  };

  const removeOne = async (row: Subscriber) => {
    const ok = await confirm(
      t(
        `سيُحذف سجل ${row.email} نهائيًا ومعه تاريخ موافقته على الاشتراك. إن كان الهدف إيقاف الرسائل فقط، فإيقاف الاشتراك أفضل من الحذف.`,
        `The record for ${row.email} will be deleted permanently, along with the date they agreed to subscribe. If the aim is only to stop the emails, unsubscribing is better than deleting.`
      ),
      { confirmLabel: t("احذفي السجل", "Delete record") }
    );
    if (!ok) return;
    setBusyId(row.id);
    try {
      await rpc.newsletter.delete<{ ok: boolean }>({ id: row.id });
      reload();
      toast(t("حُذف السجل ✓", "Record deleted ✓"));
    } catch (e) {
      toast(
        e instanceof RpcError ? e.message : t("تعذّر حذف السجل.", "Could not delete the record."),
        "bad"
      );
    } finally {
      setBusyId(null);
    }
  };

  const exportCsv = async () => {
    setExporting(true);
    try {
      const r = await rpc.newsletter.exportCsv<{ csv: string; count: number }>();
      if (!r.count) {
        toast(t("لا يوجد مشتركون لتصديرهم بعد.", "There are no subscribers to export yet."), "bad");
        return;
      }
      downloadCsv(r.csv, `subscribers-${today()}.csv`);
      toast(t(`تم تصدير ${countLabel(r.count)} ✓`, `${countLabel(r.count)} exported ✓`));
    } catch (e) {
      toast(
        e instanceof RpcError
          ? e.message
          : t("تعذّر تصدير قائمة المشتركين.", "Could not export the subscriber list."),
        "bad"
      );
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="adm-panel">
      <div className="adm-panel-head">
        <h2>{t("المشتركون في النشرة", "Newsletter subscribers")}</h2>
        {active !== null && everyone !== null && (
          <span className="adm-muted">
            {t(`${active} مشترك نشط من ${everyone}`, `${active} of ${everyone} active`)}
          </span>
        )}
      </div>

      <p className="adm-note">
        {t(
          "من يوقف اشتراكه يبقى سجله هنا بدل أن يُحذف: هكذا لا يظهر رجوعه لاحقًا كاشتراك جديد، ويبقى تاريخ موافقته على استلام النشرة قابلًا للإثبات إن سُئلتِ عنه يومًا.",
          "When someone unsubscribes, their record stays here instead of being deleted: that way a later return does not show up as a new subscription, and the date they agreed to receive the newsletter can still be proven if you are ever asked."
        )}
      </p>

      <Toolbar
        search={search}
        onSearch={setSearch}
        placeholder={t("ابحثي بالبريد أو الاسم…", "Search by email or name…")}
      >
        {query && !loading && (
          <span className="adm-muted">
            {t(`${total} نتيجة`, total === 1 ? "1 result" : `${total} results`)}
          </span>
        )}
        <button type="button" className="btn btn-ghost" onClick={exportCsv} disabled={exporting}>
          <IconExport />{" "}
          {exporting ? t("جارٍ التصدير…", "Exporting…") : t("تصدير CSV", "Export CSV")}
        </button>
      </Toolbar>

      {loading ? (
        <Loading label={t("جارٍ تحميل المشتركين…", "Loading subscribers…")} />
      ) : error ? (
        <LoadError message={error} onRetry={reload} />
      ) : items.length === 0 ? (
        query ? (
          <EmptyState
            title={t("لا نتائج", "No results")}
            body={t("لا يوجد مشترك يطابق ما بحثتِ عنه.", "No subscriber matches your search.")}
            actionLabel={t("إظهار كل المشتركين", "Show all subscribers")}
            onAction={() => {
              setSearch("");
              setQuery("");
              setPage(1);
            }}
          />
        ) : (
          <EmptyState
            title={t("لا مشتركين بعد", "No subscribers yet")}
            body={t(
              "كل من يشترك في نشرتك من نموذج المدوّنة يظهر هنا: بريده واسمه وتاريخ اشتراكه والصفحة التي اشترك منها.",
              "Everyone who subscribes to your newsletter from the blog form appears here: their email, name, the date they subscribed and the page they subscribed from."
            )}
            actionLabel={t("تحديث القائمة", "Refresh list")}
            onAction={reload}
          />
        )
      ) : (
        <>
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead>
                <tr>
                  <th scope="col">{t("البريد الإلكتروني", "Email")}</th>
                  <th scope="col">{t("الاسم", "Name")}</th>
                  <th scope="col">{t("المصدر", "Source")}</th>
                  <th scope="col">{t("تاريخ الاشتراك", "Subscribed on")}</th>
                  <th scope="col">{t("الحالة", "Status")}</th>
                  <th scope="col" className="adm-td-actions">
                    <span className="adm-sr">{t("إجراءات", "Actions")}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {items.map((row) => (
                  <tr key={row.id}>
                    <td className="adm-td-main">
                      <span className="adm-item-title">
                        <bdi dir="ltr">{row.email}</bdi>
                      </span>
                      {!row.isActive && row.unsubscribedAt && (
                        <span className="adm-td-sub">
                          {t(
                            `أوقف الاشتراك في ${formatDate(row.unsubscribedAt)}`,
                            `Unsubscribed on ${formatDate(row.unsubscribedAt)}`
                          )}
                        </span>
                      )}
                    </td>
                    <td
                      className={row.name ? undefined : "adm-td-muted"}
                      data-label={t("الاسم", "Name")}
                    >
                      {row.name ? <bdi>{row.name}</bdi> : t("بلا اسم", "No name")}
                    </td>
                    <td className="adm-td-muted" data-label={t("المصدر", "Source")}>
                      {sourceLabel(row.source)}
                    </td>
                    <td className="adm-td-muted" data-label={t("تاريخ الاشتراك", "Subscribed on")}>
                      {formatDate(row.createdAt)}
                    </td>
                    <td>
                      <span className={`adm-chip ${row.isActive ? "published" : "archived"}`}>
                        {row.isActive ? t("نشط", "Active") : t("موقوف", "Unsubscribed")}
                      </span>
                    </td>
                    <td className="adm-td-actions">
                      <div className="adm-td-actions-in">
                        <Toggle
                          checked={row.isActive}
                          onChange={(v) => setSubscribed(row, v)}
                          label={t(
                            `حالة اشتراك ${row.email}`,
                            `Subscription status for ${row.email}`
                          )}
                          disabled={busyId === row.id}
                        />
                        <button
                          type="button"
                          className="adm-link adm-danger"
                          onClick={() => removeOne(row)}
                          disabled={busyId === row.id}
                        >
                          {t("حذف", "Delete")}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <Pagination page={page} perPage={PER_PAGE} total={total} onPage={setPage} />
        </>
      )}
    </div>
  );
}
