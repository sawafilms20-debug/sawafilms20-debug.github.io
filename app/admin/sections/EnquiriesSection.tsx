"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { rpc, RpcError } from "../rpc";
import type { SectionProps } from "../types";
import {
  Dialog,
  EmptyState,
  Field,
  LoadError,
  Loading,
  Pagination,
  Segmented,
  Toolbar,
  confirmDiscard,
  formatDate,
  relativeTime,
  useUnsavedChanges,
} from "../ui";
import { IconExport } from "../icons";
import { plural, t, useLang } from "../i18n";

/* The inbox, read as a pipeline: جديدة → مقروءة → تم الرد → مؤرشفة.
   Every row belongs to exactly one of those, so the tabs are the whole story
   and nothing waits for an answer without being counted somewhere.

   It opens on «تنتظر الرد» — new and read together — because that is what the
   sidebar badge and the dashboard count. Opening a message marks it read, so a
   «جديدة»-only first tab hid every message she had opened but not answered. */

type EnquiryStatus = "new" | "read" | "replied" | "archived";
type Filter = EnquiryStatus | "all" | "awaiting";

type Enquiry = {
  id: number;
  name: string;
  email: string;
  phone: string | null;
  serviceInterest: string | null;
  message: string;
  source: string | null;
  utmSource: string | null;
  utmCampaign: string | null;
  status: EnquiryStatus;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
};

type ListResult = {
  items: Enquiry[];
  total: number;
  page: number;
  perPage: number;
  counts: Record<string, number>;
};

const PER_PAGE = 25;

/* Labels are pairs, read with t() where they are drawn: a module-level t()
   would freeze the language at import. */
const STATUS_LABEL: Record<EnquiryStatus, { ar: string; en: string }> = {
  new: { ar: "جديدة", en: "New" },
  read: { ar: "مقروءة", en: "Read" },
  replied: { ar: "تم الرد", en: "Replied" },
  archived: { ar: "مؤرشفة", en: "Archived" },
};

const statusLabel = (s: EnquiryStatus) => t(STATUS_LABEL[s].ar, STATUS_LABEL[s].en);

const STATUSES: EnquiryStatus[] = ["new", "read", "replied", "archived"];

/* Sources are stored as raw keys; an unknown key is shown as it is. */
const SOURCE_LABEL: Record<string, { ar: string; en: string }> = {
  homepage: { ar: "الصفحة الرئيسية", en: "Home page" },
  "contact-page": { ar: "صفحة التواصل", en: "Contact page" },
  "contact-form": { ar: "نموذج التواصل", en: "Contact form" },
  "blog-subscribe": { ar: "نموذج المدوّنة", en: "Blog form" },
};

const sourceLabel = (s: string | null) => {
  if (!s) return t("مصدر غير معروف", "Unknown source");
  const l = Object.hasOwn(SOURCE_LABEL, s) ? SOURCE_LABEL[s] : null;
  return l ? t(l.ar, l.en) : s;
};

/** Arabic counts the first ten differently from the rest (zero included, as
 *  «0 رسائل»). */
const countLabel = (n: number) =>
  plural(
    n,
    { one: "رسالة واحدة", two: "رسالتين", few: "# رسائل", many: n === 0 ? "# رسائل" : "# رسالة" },
    { one: "1 message", other: "# messages" }
  );

/** The start of a message, for its row: the whole text is one click away. */
function excerpt(text: string, max = 140): string {
  const flat = text.replace(/\s+/g, " ").trim();
  const chars = Array.from(flat);
  return chars.length > max ? `${chars.slice(0, max).join("").trimEnd()}…` : flat;
}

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

/* enquiries.list filters on one exact status, so «تنتظر الرد» is read as the
   two lists it is made of and merged here. The set is small by nature — it is
   the messages still waiting for her — and the loop stops at 1,000 per status. */
async function fetchAwaiting(search: string) {
  const all: Enquiry[] = [];
  let counts: Record<string, number> = {};
  for (const status of ["new", "read"] as const) {
    for (let p = 1; p <= 10; p++) {
      const r = await rpc.enquiries.list<ListResult>({
        status,
        page: p,
        perPage: 100,
        ...(search ? { search } : {}),
      });
      all.push(...r.items);
      counts = r.counts;
      if (p * 100 >= r.total) break;
    }
  }
  all.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  return { all, counts };
}

const FILTERS: Filter[] = ["awaiting", "new", "read", "replied", "archived", "all"];

export default function EnquiriesSection({
  toast,
  confirm,
  onCountsChanged,
  intent,
}: SectionProps) {
  const lang = useLang();
  const [filter, setFilter] = useState<Filter>(() => {
    const f = intent?.startsWith("filter:") ? (intent.slice(7) as Filter) : null;
    return f && FILTERS.includes(f) ? f : "awaiting";
  });
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [nonce, setNonce] = useState(0);

  const [items, setItems] = useState<Enquiry[]>([]);
  const [total, setTotal] = useState(0);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [selected, setSelected] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState(false);

  const [detail, setDetail] = useState<Enquiry | null>(null);
  const [notes, setNotes] = useState("");
  const [notesSaved, setNotesSaved] = useState(false);
  const [savingNotes, setSavingNotes] = useState(false);
  const [notesError, setNotesError] = useState("");

  /* Status edits inside the dialog are patched into the open row instead of
     reloading, so a row does not vanish under the reader when it stops
     matching the current tab. The list catches up once the dialog closes. */
  const staleAfterDialog = useRef(false);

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
    const load: Promise<{ items: Enquiry[]; total: number; counts: Record<string, number> }> =
      filter === "awaiting"
        ? fetchAwaiting(query).then(({ all, counts }) => ({
            items: all.slice((page - 1) * PER_PAGE, page * PER_PAGE),
            total: all.length,
            counts,
          }))
        : rpc.enquiries.list<ListResult>({
            status: filter,
            page,
            perPage: PER_PAGE,
            ...(query ? { search: query } : {}),
          });
    load
      .then((r) => {
        if (cancelled) return;
        setItems(r.items);
        setTotal(r.total);
        setCounts(r.counts);
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setItems([]);
        setTotal(0);
        // Inline rather than a toast: a failed load leaves an empty screen that
        // needs an explanation and a retry in the place the rows should be.
        setError(
          e instanceof RpcError ? e.message : t("تعذّر تحميل الرسائل.", "Could not load messages.")
        );
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [filter, page, query, nonce]);

  useEffect(() => {
    setSelected([]);
  }, [filter, page, query, nonce]);

  const allCount = useMemo(
    () => Object.values(counts).reduce((a, b) => a + b, 0),
    [counts]
  );

  const tabs = useMemo(
    () => [
      {
        value: "awaiting" as Filter,
        label: t("تنتظر الرد", "Awaiting reply"),
        count: (counts.new ?? 0) + (counts.read ?? 0),
      },
      { value: "new" as Filter, label: statusLabel("new"), count: counts.new ?? 0 },
      { value: "read" as Filter, label: statusLabel("read"), count: counts.read ?? 0 },
      { value: "replied" as Filter, label: statusLabel("replied"), count: counts.replied ?? 0 },
      { value: "archived" as Filter, label: statusLabel("archived"), count: counts.archived ?? 0 },
      { value: "all" as Filter, label: t("الكل", "All"), count: allCount },
    ],
    [counts, allCount, lang]
  );

  const reload = () => setNonce((n) => n + 1);

  const applyStatus = async (row: Enquiry, status: EnquiryStatus, quiet = false) => {
    if (row.status === status) return;
    try {
      const updated = await rpc.enquiries.setStatus<Enquiry>({ id: row.id, status });
      setItems((list) => list.map((i) => (i.id === updated.id ? updated : i)));
      setDetail((d) => (d && d.id === updated.id ? updated : d));
      setCounts((c) => ({
        ...c,
        [row.status]: Math.max(0, (c[row.status] ?? 0) - 1),
        [status]: (c[status] ?? 0) + 1,
      }));
      staleAfterDialog.current = true;
      onCountsChanged();
      if (!quiet) {
        toast(
          t(`الحالة الآن «${statusLabel(status)}» ✓`, `Status is now “${statusLabel(status)}” ✓`)
        );
      }
    } catch (e) {
      toast(
        e instanceof RpcError
          ? e.message
          : t("تعذّر تغيير حالة الرسالة.", "Could not change the message status."),
        "bad"
      );
    }
  };

  const openRow = (row: Enquiry) => {
    setDetail(row);
    setNotes(row.notes ?? "");
    setNotesSaved(false);
    setNotesError("");
    // Reading a message is what marks it read; nobody should have to remember to.
    if (row.status === "new") applyStatus(row, "read", true);
  };

  // "open:<id>": the message tapped on the dashboard or found by the search.
  useEffect(() => {
    if (!intent?.startsWith("open:")) return;
    const id = Number(intent.slice(5));
    if (!Number.isInteger(id) || id <= 0) return;
    let cancelled = false;
    rpc.enquiries
      .get<Enquiry>({ id })
      .then((row) => {
        if (!cancelled) openRow(row);
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          toast(
            e instanceof RpcError ? e.message : t("تعذّر فتح الرسالة.", "Could not open the message."),
            "bad"
          );
        }
      });
    return () => {
      cancelled = true;
    };
    // Read once, on arrival: the intent is a one-shot hint.
  }, []);

  const notesDirty = !!detail && notes !== (detail.notes ?? "");
  useUnsavedChanges(notesDirty);

  /* Notes save themselves: a pause in typing, and closing the message, both
     write them. A private note typed and then lost to a click on the dark
     backdrop is exactly the kind of loss she would never notice in time. */
  const saveNotes = async (): Promise<boolean> => {
    if (!detail) return true;
    const id = detail.id;
    const text = notes;
    setSavingNotes(true);
    setNotesError("");
    try {
      const updated = await rpc.enquiries.setNotes<Enquiry>({ id, notes: text });
      setDetail((d) => (d && d.id === updated.id ? updated : d));
      setItems((list) => list.map((i) => (i.id === updated.id ? updated : i)));
      setNotesSaved(true);
      return true;
    } catch (e) {
      setNotesError(
        e instanceof RpcError ? e.message : t("تعذّر حفظ الملاحظات.", "Could not save the notes.")
      );
      return false;
    } finally {
      setSavingNotes(false);
    }
  };

  const saveNotesRef = useRef(saveNotes);
  saveNotesRef.current = saveNotes;
  useEffect(() => {
    if (!notesDirty) return;
    const timer = setTimeout(() => void saveNotesRef.current(), 1200);
    return () => clearTimeout(timer);
  }, [notes, notesDirty]);

  const closeDetail = async () => {
    if (notesDirty) {
      const ok = await saveNotes();
      if (
        !ok &&
        !(await confirmDiscard(
          confirm,
          t(
            "تعذّر حفظ الملاحظات الآن. هل تغلقين الرسالة وتتركين ما كتبتِه؟",
            "The notes could not be saved just now. Close the message and discard what you wrote?"
          )
        ))
      ) {
        return;
      }
    }
    setDetail(null);
    if (staleAfterDialog.current) {
      staleAfterDialog.current = false;
      reload();
    }
  };

  const removeOne = async (row: Enquiry) => {
    const ok = await confirm(
      t(
        `سيتم حذف رسالة ${row.name} نهائيًا، ولا يمكن التراجع عن ذلك.`,
        `The message from ${row.name} will be deleted permanently. This cannot be undone.`
      ),
      { confirmLabel: t("احذفي الرسالة", "Delete message") }
    );
    if (!ok) return;
    try {
      await rpc.enquiries.delete<{ ok: boolean }>({ id: row.id });
      setDetail(null);
      staleAfterDialog.current = false;
      reload();
      onCountsChanged();
      toast(t("حُذفت الرسالة ✓", "Message deleted ✓"));
    } catch (e) {
      toast(
        e instanceof RpcError ? e.message : t("تعذّر حذف الرسالة.", "Could not delete the message."),
        "bad"
      );
    }
  };

  const bulkStatus = async (status: EnquiryStatus) => {
    if (!selected.length) return;
    setBusy(true);
    try {
      const r = await rpc.enquiries.bulkStatus<{ updated: number }>({ ids: selected, status });
      reload();
      onCountsChanged();
      toast(
        t(
          `تم تحديث ${countLabel(r.updated)} إلى «${statusLabel(status)}» ✓`,
          `${countLabel(r.updated)} marked “${statusLabel(status)}” ✓`
        )
      );
    } catch (e) {
      toast(
        e instanceof RpcError
          ? e.message
          : t("تعذّر تحديث الرسائل المحددة.", "Could not update the selected messages."),
        "bad"
      );
    } finally {
      setBusy(false);
    }
  };

  const bulkDelete = async () => {
    if (!selected.length) return;
    const ok = await confirm(
      t(
        `سيتم حذف ${countLabel(selected.length)} نهائيًا، ولا يمكن التراجع عن ذلك.`,
        `${countLabel(selected.length)} will be deleted permanently. This cannot be undone.`
      ),
      { confirmLabel: t("احذفي نهائيًا", "Delete permanently") }
    );
    if (!ok) return;
    setBusy(true);
    // No bulk delete on the server, so one call per row and a count of failures.
    const results = await Promise.allSettled(
      selected.map((id) => rpc.enquiries.delete<{ ok: boolean }>({ id }))
    );
    setBusy(false);
    const failed = results.filter((r) => r.status === "rejected").length;
    reload();
    onCountsChanged();
    if (failed) {
      toast(
        t(
          `تعذّر حذف ${countLabel(failed)} من المحدد.`,
          `Could not delete ${countLabel(failed)} of the selection.`
        ),
        "bad"
      );
    } else {
      toast(t(`تم حذف ${countLabel(selected.length)} ✓`, `${countLabel(selected.length)} deleted ✓`));
    }
  };

  const exportCsv = async () => {
    setExporting(true);
    try {
      const r = await rpc.enquiries.exportCsv<{ csv: string; count: number }>();
      if (!r.count) {
        toast(t("لا توجد رسائل لتصديرها بعد.", "There are no messages to export yet."), "bad");
        return;
      }
      downloadCsv(r.csv, `enquiries-${today()}.csv`);
      toast(t(`تم تصدير ${countLabel(r.count)} ✓`, `${countLabel(r.count)} exported ✓`));
    } catch (e) {
      toast(
        e instanceof RpcError ? e.message : t("تعذّر تصدير الرسائل.", "Could not export messages."),
        "bad"
      );
    } finally {
      setExporting(false);
    }
  };

  const toggleOne = (id: number) =>
    setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  const filtering = filter !== "awaiting" || !!query;

  return (
    <div className="adm-panel">
      <Toolbar
        search={search}
        onSearch={setSearch}
        placeholder={t(
          "ابحثي بالاسم أو البريد أو نص الرسالة…",
          "Search name, email or message…"
        )}
      >
        <Segmented<Filter>
          value={filter}
          options={tabs}
          onChange={(v) => {
            setFilter(v);
            setPage(1);
          }}
          ariaLabel={t("تصفية الرسائل حسب الحالة", "Filter messages by status")}
        />
        <button
          type="button"
          className="btn btn-ghost"
          onClick={exportCsv}
          disabled={exporting}
        >
          <IconExport />{" "}
          {exporting ? t("جارٍ التصدير…", "Exporting…") : t("تصدير CSV", "Export CSV")}
        </button>
      </Toolbar>

      {selected.length > 0 && (
        <div className="adm-bulkbar">
          <span>
            {countLabel(selected.length)} {t("محددة", "selected")}
          </span>
          <button
            type="button"
            className="adm-link"
            onClick={() => bulkStatus("replied")}
            disabled={busy}
          >
            {t("تعليم «تم الرد»", "Mark as “Replied”")}
          </button>
          <button
            type="button"
            className="adm-link"
            onClick={() => bulkStatus("archived")}
            disabled={busy}
          >
            {t("أرشفة", "Archive")}
          </button>
          <button
            type="button"
            className="adm-link adm-danger"
            onClick={bulkDelete}
            disabled={busy}
          >
            {t("حذف", "Delete")}
          </button>
          <button
            type="button"
            className="adm-link"
            onClick={() => setSelected(items.map((i) => i.id))}
            disabled={busy || selected.length === items.length}
          >
            {t("تحديد كل الظاهر", "Select all shown")}
          </button>
          <button type="button" className="adm-link" onClick={() => setSelected([])}>
            {t("إلغاء التحديد", "Clear selection")}
          </button>
        </div>
      )}

      {loading ? (
        <Loading label={t("جارٍ تحميل الرسائل…", "Loading messages…")} />
      ) : error ? (
        <LoadError message={error} onRetry={reload} />
      ) : items.length === 0 ? (
        filtering ? (
          <EmptyState
            title={t("لا رسائل هنا", "No messages here")}
            body={t(
              "لا توجد رسالة تطابق البحث أو التبويب المفتوح. جرّبي تبويب «الكل» لرؤية كل ما وصل.",
              "No message matches the search or the open tab. Try the “All” tab to see everything that came in."
            )}
            actionLabel={t("عرض كل الرسائل", "Show all messages")}
            onAction={() => {
              setFilter("all");
              setSearch("");
              setQuery("");
              setPage(1);
            }}
          />
        ) : (
          <EmptyState
            title={t("لا رسائل تنتظر ردّك", "No messages awaiting your reply")}
            body={t(
              "رسائل نموذج التواصل على الموقع تصل إلى هنا: الاسم والبريد ونص الرسالة، مع الصفحة التي أُرسلت منها. ما رددتِ عليه تجدينه في «تم الرد»، وكل ما وصل سابقًا في «الكل».",
              "Messages from the contact form on the site arrive here: the name, email and message, with the page they were sent from. What you have answered is under “Replied”, and everything that came in before is under “All”."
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
                  <th scope="col" className="adm-td-check">
                    <span className="adm-sr">{t("تحديد", "Select")}</span>
                  </th>
                  <th scope="col">{t("الاسم", "Name")}</th>
                  <th scope="col">{t("البريد الإلكتروني", "Email")}</th>
                  <th scope="col">{t("المصدر", "Source")}</th>
                  <th scope="col">{t("وصلت", "Received")}</th>
                  <th scope="col">{t("الحالة", "Status")}</th>
                </tr>
              </thead>
              <tbody>
                {items.map((row) => {
                  const isSelected = selected.includes(row.id);
                  return (
                    <tr className={isSelected ? "selected" : undefined} key={row.id}>
                      <td className="adm-td-check">
                        <input
                          type="checkbox"
                          className="adm-checkbox"
                          checked={isSelected}
                          onChange={() => toggleOne(row.id)}
                          aria-label={t(
                            `تحديد رسالة ${row.name}`,
                            `Select the message from ${row.name}`
                          )}
                        />
                      </td>
                      <td className="adm-td-main">
                        <button
                          type="button"
                          className="adm-item-open adm-item-title"
                          onClick={() => openRow(row)}
                        >
                          {row.name}
                        </button>
                        <span className="adm-td-sub" dir="auto">
                          {excerpt(row.message)}
                        </span>
                      </td>
                      {/* A short label: on a phone it shares one line with the address. */}
                      <td className="adm-td-muted" data-label={t("البريد", "Email")}>
                        <bdi dir="ltr">{row.email}</bdi>
                      </td>
                      <td className="adm-td-muted" data-label={t("المصدر", "Source")}>
                        {sourceLabel(row.source)}
                      </td>
                      <td className="adm-td-muted" data-label={t("وصلت", "Received")}>
                        {relativeTime(row.createdAt)}
                      </td>
                      <td>
                        <span className={`adm-chip ${row.status}`}>{statusLabel(row.status)}</span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <Pagination page={page} perPage={PER_PAGE} total={total} onPage={setPage} />
        </>
      )}

      {detail && (
        <Dialog
          open
          width={660}
          onClose={() => void closeDetail()}
          title={detail.name}
          subtitle={t(
            `وصلت ${relativeTime(detail.createdAt)} · ${formatDate(detail.createdAt)}`,
            `Received ${relativeTime(detail.createdAt)} · ${formatDate(detail.createdAt)}`
          )}
          footer={
            <>
              {/* The subject stays Arabic whatever the dashboard's language: it
                  goes to the client, and the site writes to clients in Arabic. */}
              <a
                className="btn btn-gold"
                href={`mailto:${detail.email}?subject=${encodeURIComponent(
                  "رد على رسالتك عبر الموقع"
                )}`}
              >
                {t("الرد بالبريد", "Reply by email")}
              </a>
              <button
                type="button"
                className="adm-link adm-danger"
                onClick={() => removeOne(detail)}
              >
                {t("حذف الرسالة", "Delete message")}
              </button>
              <button type="button" className="adm-link" onClick={() => void closeDetail()}>
                {t("إغلاق", "Close")}
              </button>
            </>
          }
        >
          <div className="adm-field">
            <span className="adm-field-label">{t("نص الرسالة", "Message")}</span>
            <p dir="auto" style={{ margin: 0, whiteSpace: "pre-wrap", lineHeight: 1.9 }}>
              {detail.message}
            </p>
          </div>

          <div className="adm-toolbar2">
            <Segmented<EnquiryStatus>
              value={detail.status}
              options={STATUSES.map((value) => ({ value, label: statusLabel(value) }))}
              onChange={(s) => applyStatus(detail, s)}
              ariaLabel={t("حالة الرسالة", "Message status")}
            />
          </div>

          <Field
            label={t("ملاحظات خاصة", "Private notes")}
            hint={t(
              "تُحفظ وحدها أثناء الكتابة. لا تغادر لوحة التحكم: لا يراها المرسِل ولا تظهر على الموقع.",
              "Saved on their own as you type. They never leave the dashboard: the sender does not see them and they do not appear on the site."
            )}
            error={notesError}
          >
            <textarea
              dir="auto"
              rows={4}
              value={notes}
              placeholder={t(
                "ما اتفقتِ عليه، موعد المتابعة، أي شيء يخصك…",
                "What you agreed, when to follow up, anything for yourself…"
              )}
              onChange={(e) => {
                setNotes(e.target.value);
                setNotesSaved(false);
              }}
            />
          </Field>

          <div className="adm-toolbar2">
            <span
              className={`adm-saved ${notesSaved && !notesDirty ? "on" : ""}`}
              aria-live="polite"
            >
              {savingNotes
                ? t("جارٍ حفظ الملاحظات…", "Saving notes…")
                : notesDirty
                  ? notesError
                    ? ""
                    : t("تُحفظ بعد لحظة…", "Saving in a moment…")
                  : notesSaved
                    ? t("حُفظت الملاحظات ✓", "Notes saved ✓")
                    : ""}
            </span>
            {notesError && (
              <button type="button" className="adm-link" onClick={() => void saveNotes()}>
                {t("أعيدي محاولة الحفظ", "Try saving again")}
              </button>
            )}
          </div>

          <div className="adm-kv">
            <div>
              <span>{t("البريد الإلكتروني", "Email")}</span>
              <b>
                <bdi dir="ltr">{detail.email}</bdi>
              </b>
            </div>
            {detail.phone && (
              <div>
                <span>{t("الهاتف", "Phone")}</span>
                <b>
                  <bdi dir="ltr">{detail.phone}</bdi>
                </b>
              </div>
            )}
            {detail.serviceInterest && (
              <div>
                <span>{t("الخدمة المطلوبة", "Service requested")}</span>
                <b>{detail.serviceInterest}</b>
              </div>
            )}
            <div>
              <span>{t("الصفحة التي أُرسلت منها", "Sent from")}</span>
              <b>{sourceLabel(detail.source)}</b>
            </div>
            {detail.utmSource && (
              <div>
                <span>{t("مصدر الحملة (UTM)", "Campaign source (UTM)")}</span>
                <b>
                  <bdi dir="ltr">{detail.utmSource}</bdi>
                </b>
              </div>
            )}
            {detail.utmCampaign && (
              <div>
                <span>{t("اسم الحملة (UTM)", "Campaign name (UTM)")}</span>
                <b>
                  <bdi dir="ltr">{detail.utmCampaign}</bdi>
                </b>
              </div>
            )}
            <div>
              <span>{t("تاريخ الوصول", "Received on")}</span>
              <b>{formatDate(detail.createdAt)}</b>
            </div>
            <div>
              <span>{t("آخر تحديث", "Last updated")}</span>
              <b>{relativeTime(detail.updatedAt)}</b>
            </div>
          </div>
        </Dialog>
      )}
    </div>
  );
}
