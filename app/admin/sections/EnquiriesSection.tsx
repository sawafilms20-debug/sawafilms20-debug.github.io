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

const STATUS_LABEL: Record<EnquiryStatus, string> = {
  new: "جديدة",
  read: "مقروءة",
  replied: "تم الرد",
  archived: "مؤرشفة",
};

const STATUS_OPTIONS: { value: EnquiryStatus; label: string }[] = [
  { value: "new", label: STATUS_LABEL.new },
  { value: "read", label: STATUS_LABEL.read },
  { value: "replied", label: STATUS_LABEL.replied },
  { value: "archived", label: STATUS_LABEL.archived },
];

const SOURCE_LABEL: Record<string, string> = {
  homepage: "الصفحة الرئيسية",
  "contact-page": "صفحة التواصل",
  "contact-form": "نموذج التواصل",
  "blog-subscribe": "نموذج المدوّنة",
};

const sourceLabel = (s: string | null) => (s ? SOURCE_LABEL[s] ?? s : "مصدر غير معروف");

/** Arabic counts the first ten differently from the rest. */
function countLabel(n: number): string {
  if (n === 1) return "رسالة واحدة";
  if (n === 2) return "رسالتين";
  if (n <= 10) return `${n} رسائل`;
  return `${n} رسالة`;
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
    const t = setTimeout(() => {
      setQuery(search.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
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
        setError(e instanceof RpcError ? e.message : "تعذّر تحميل الرسائل.");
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
        label: "تنتظر الرد",
        count: (counts.new ?? 0) + (counts.read ?? 0),
      },
      { value: "new" as Filter, label: STATUS_LABEL.new, count: counts.new ?? 0 },
      { value: "read" as Filter, label: STATUS_LABEL.read, count: counts.read ?? 0 },
      { value: "replied" as Filter, label: STATUS_LABEL.replied, count: counts.replied ?? 0 },
      { value: "archived" as Filter, label: STATUS_LABEL.archived, count: counts.archived ?? 0 },
      { value: "all" as Filter, label: "الكل", count: allCount },
    ],
    [counts, allCount]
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
      if (!quiet) toast(`الحالة الآن «${STATUS_LABEL[status]}» ✓`);
    } catch (e) {
      toast(e instanceof RpcError ? e.message : "تعذّر تغيير حالة الرسالة.", "bad");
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
        if (!cancelled) toast(e instanceof RpcError ? e.message : "تعذّر فتح الرسالة.", "bad");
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
      setNotesError(e instanceof RpcError ? e.message : "تعذّر حفظ الملاحظات.");
      return false;
    } finally {
      setSavingNotes(false);
    }
  };

  const saveNotesRef = useRef(saveNotes);
  saveNotesRef.current = saveNotes;
  useEffect(() => {
    if (!notesDirty) return;
    const t = setTimeout(() => void saveNotesRef.current(), 1200);
    return () => clearTimeout(t);
  }, [notes, notesDirty]);

  const closeDetail = async () => {
    if (notesDirty) {
      const ok = await saveNotes();
      if (
        !ok &&
        !(await confirmDiscard(
          confirm,
          "تعذّر حفظ الملاحظات الآن. هل تغلقين الرسالة وتتركين ما كتبتِه؟"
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
      `سيتم حذف رسالة ${row.name} نهائيًا، ولا يمكن التراجع عن ذلك.`,
      { confirmLabel: "احذفي الرسالة" }
    );
    if (!ok) return;
    try {
      await rpc.enquiries.delete<{ ok: boolean }>({ id: row.id });
      setDetail(null);
      staleAfterDialog.current = false;
      reload();
      onCountsChanged();
      toast("حُذفت الرسالة ✓");
    } catch (e) {
      toast(e instanceof RpcError ? e.message : "تعذّر حذف الرسالة.", "bad");
    }
  };

  const bulkStatus = async (status: EnquiryStatus) => {
    if (!selected.length) return;
    setBusy(true);
    try {
      const r = await rpc.enquiries.bulkStatus<{ updated: number }>({ ids: selected, status });
      reload();
      onCountsChanged();
      toast(`تم تحديث ${countLabel(r.updated)} إلى «${STATUS_LABEL[status]}» ✓`);
    } catch (e) {
      toast(e instanceof RpcError ? e.message : "تعذّر تحديث الرسائل المحددة.", "bad");
    } finally {
      setBusy(false);
    }
  };

  const bulkDelete = async () => {
    if (!selected.length) return;
    const ok = await confirm(
      `سيتم حذف ${countLabel(selected.length)} نهائيًا، ولا يمكن التراجع عن ذلك.`,
      { confirmLabel: "احذفي نهائيًا" }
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
    if (failed) toast(`تعذّر حذف ${countLabel(failed)} من المحدد.`, "bad");
    else toast(`تم حذف ${countLabel(selected.length)} ✓`);
  };

  const exportCsv = async () => {
    setExporting(true);
    try {
      const r = await rpc.enquiries.exportCsv<{ csv: string; count: number }>();
      if (!r.count) {
        toast("لا توجد رسائل لتصديرها بعد.", "bad");
        return;
      }
      downloadCsv(r.csv, `enquiries-${today()}.csv`);
      toast(`تم تصدير ${countLabel(r.count)} ✓`);
    } catch (e) {
      toast(e instanceof RpcError ? e.message : "تعذّر تصدير الرسائل.", "bad");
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
        placeholder="ابحثي بالاسم أو البريد أو نص الرسالة…"
      >
        <Segmented<Filter>
          value={filter}
          options={tabs}
          onChange={(v) => {
            setFilter(v);
            setPage(1);
          }}
          ariaLabel="تصفية الرسائل حسب الحالة"
        />
        <button
          type="button"
          className="btn btn-ghost"
          onClick={exportCsv}
          disabled={exporting}
        >
          <IconExport /> {exporting ? "جارٍ التصدير…" : "تصدير CSV"}
        </button>
      </Toolbar>

      {selected.length > 0 && (
        <div className="adm-bulkbar">
          <span>{countLabel(selected.length)} محددة</span>
          <button
            type="button"
            className="adm-link"
            onClick={() => bulkStatus("replied")}
            disabled={busy}
          >
            تعليم «تم الرد»
          </button>
          <button
            type="button"
            className="adm-link"
            onClick={() => bulkStatus("archived")}
            disabled={busy}
          >
            أرشفة
          </button>
          <button
            type="button"
            className="adm-link adm-danger"
            onClick={bulkDelete}
            disabled={busy}
          >
            حذف
          </button>
          <button
            type="button"
            className="adm-link"
            onClick={() => setSelected(items.map((i) => i.id))}
            disabled={busy || selected.length === items.length}
          >
            تحديد كل الظاهر
          </button>
          <button type="button" className="adm-link" onClick={() => setSelected([])}>
            إلغاء التحديد
          </button>
        </div>
      )}

      {loading ? (
        <Loading label="جارٍ تحميل الرسائل…" />
      ) : error ? (
        <LoadError message={error} onRetry={reload} />
      ) : items.length === 0 ? (
        filtering ? (
          <EmptyState
            title="لا رسائل هنا"
            body="لا توجد رسالة تطابق البحث أو التبويب المفتوح. جرّبي تبويب «الكل» لرؤية كل ما وصل."
            actionLabel="عرض كل الرسائل"
            onAction={() => {
              setFilter("all");
              setSearch("");
              setQuery("");
              setPage(1);
            }}
          />
        ) : (
          <EmptyState
            title="لا رسائل تنتظر ردّك"
            body="رسائل نموذج التواصل على الموقع تصل إلى هنا: الاسم والبريد ونص الرسالة، مع الصفحة التي أُرسلت منها. ما رددتِ عليه تجدينه في «تم الرد»، وكل ما وصل سابقًا في «الكل»."
            actionLabel="تحديث القائمة"
            onAction={reload}
          />
        )
      ) : (
        <>
          <div className="adm-list">
            {items.map((row) => {
              const isSelected = selected.includes(row.id);
              return (
                <div className={`adm-item ${isSelected ? "selected" : ""}`} key={row.id}>
                  <input
                    type="checkbox"
                    className="adm-checkbox"
                    checked={isSelected}
                    onChange={() => toggleOne(row.id)}
                    aria-label={`تحديد رسالة ${row.name}`}
                  />
                  <button
                    type="button"
                    className="adm-item-main adm-item-open"
                    onClick={() => openRow(row)}
                  >
                    <span className="adm-item-title">{row.name}</span>
                    <span className="adm-item-sub" dir="auto">
                      {row.message}
                    </span>
                    <span className="adm-item-meta">
                      <bdi dir="ltr">{row.email}</bdi>
                      <span>{sourceLabel(row.source)}</span>
                      <span>{relativeTime(row.createdAt)}</span>
                    </span>
                  </button>
                  <div className="adm-item-actions">
                    <span className={`adm-chip ${row.status}`}>{STATUS_LABEL[row.status]}</span>
                  </div>
                </div>
              );
            })}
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
          subtitle={`وصلت ${relativeTime(detail.createdAt)} · ${formatDate(detail.createdAt)}`}
          footer={
            <>
              <a
                className="btn btn-gold"
                href={`mailto:${detail.email}?subject=${encodeURIComponent(
                  "رد على رسالتك عبر الموقع"
                )}`}
              >
                الرد بالبريد
              </a>
              <button
                type="button"
                className="adm-link adm-danger"
                onClick={() => removeOne(detail)}
              >
                حذف الرسالة
              </button>
              <button type="button" className="adm-link" onClick={() => void closeDetail()}>
                إغلاق
              </button>
            </>
          }
        >
          <div className="adm-field">
            <span className="adm-field-label">نص الرسالة</span>
            <p dir="auto" style={{ margin: 0, whiteSpace: "pre-wrap", lineHeight: 1.9 }}>
              {detail.message}
            </p>
          </div>

          <div className="adm-toolbar2">
            <Segmented<EnquiryStatus>
              value={detail.status}
              options={STATUS_OPTIONS}
              onChange={(s) => applyStatus(detail, s)}
              ariaLabel="حالة الرسالة"
            />
          </div>

          <Field
            label="ملاحظات خاصة"
            hint="تُحفظ وحدها أثناء الكتابة. لا تغادر لوحة التحكم: لا يراها المرسِل ولا تظهر على الموقع."
            error={notesError}
          >
            <textarea
              dir="rtl"
              rows={4}
              value={notes}
              placeholder="ما اتفقتِ عليه، موعد المتابعة، أي شيء يخصك…"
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
                ? "جارٍ حفظ الملاحظات…"
                : notesDirty
                  ? notesError
                    ? ""
                    : "تُحفظ بعد لحظة…"
                  : notesSaved
                    ? "حُفظت الملاحظات ✓"
                    : ""}
            </span>
            {notesError && (
              <button type="button" className="adm-link" onClick={() => void saveNotes()}>
                أعيدي محاولة الحفظ
              </button>
            )}
          </div>

          <div className="adm-kv">
            <div>
              <span>البريد الإلكتروني</span>
              <b>
                <bdi dir="ltr">{detail.email}</bdi>
              </b>
            </div>
            {detail.phone && (
              <div>
                <span>الهاتف</span>
                <b>
                  <bdi dir="ltr">{detail.phone}</bdi>
                </b>
              </div>
            )}
            {detail.serviceInterest && (
              <div>
                <span>الخدمة المطلوبة</span>
                <b>{detail.serviceInterest}</b>
              </div>
            )}
            <div>
              <span>الصفحة التي أُرسلت منها</span>
              <b>{sourceLabel(detail.source)}</b>
            </div>
            {detail.utmSource && (
              <div>
                <span>مصدر الحملة (UTM)</span>
                <b>
                  <bdi dir="ltr">{detail.utmSource}</bdi>
                </b>
              </div>
            )}
            {detail.utmCampaign && (
              <div>
                <span>اسم الحملة (UTM)</span>
                <b>
                  <bdi dir="ltr">{detail.utmCampaign}</bdi>
                </b>
              </div>
            )}
            <div>
              <span>تاريخ الوصول</span>
              <b>{formatDate(detail.createdAt)}</b>
            </div>
            <div>
              <span>آخر تحديث</span>
              <b>{relativeTime(detail.updatedAt)}</b>
            </div>
          </div>
        </Dialog>
      )}
    </div>
  );
}
