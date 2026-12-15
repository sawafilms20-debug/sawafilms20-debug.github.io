"use client";

import { useEffect, useState } from "react";
import { SITE_URL } from "../config";
import { ImageField } from "../MediaPicker";
import { rpc, RpcError } from "../rpc";
import type { SectionProps } from "../types";
import { t, useLang } from "../i18n";
import {
  BilingualField,
  EmptyState,
  LoadError,
  Loading,
  SaveBar,
  Segmented,
  Toggle,
  confirmDiscard,
  formatDate,
  hasUnsavedChanges,
  useUnsavedChanges,
} from "../ui";
import GooglePanel from "./GooglePanel";

type SeoRow = {
  id: number;
  pageKey: string;
  metaTitleAr: string | null;
  metaTitleEn: string | null;
  metaDescriptionAr: string | null;
  metaDescriptionEn: string | null;
  ogImage: string | null;
  noIndex: boolean;
  updatedAt: string;
};

/** `label` is the page's Arabic name, `labelEn` its English one. */
type SeoPage = { pageKey: string; label: string; labelEn: string; route: string; row: SeoRow | null };

type Draft = {
  metaTitleAr: string;
  metaTitleEn: string;
  metaDescriptionAr: string;
  metaDescriptionEn: string;
  ogImage: string | null;
  noIndex: boolean;
};

/* Google truncates around here. Both are soft limits: a longer line still
   publishes, it just gets cut with an ellipsis in the result. */
const TITLE_LIMIT = 60;
const DESC_LIMIT = 155;

const EMPTY: Draft = {
  metaTitleAr: "",
  metaTitleEn: "",
  metaDescriptionAr: "",
  metaDescriptionEn: "",
  ogImage: null,
  noIndex: false,
};

function draftOf(row: SeoRow | null): Draft {
  if (!row) return EMPTY;
  return {
    metaTitleAr: row.metaTitleAr ?? "",
    metaTitleEn: row.metaTitleEn ?? "",
    metaDescriptionAr: row.metaDescriptionAr ?? "",
    metaDescriptionEn: row.metaDescriptionEn ?? "",
    ogImage: row.ogImage ?? null,
    noIndex: row.noIndex,
  };
}

/** How many of the page's fields differ from what is saved. */
function changedFields(a: Draft, b: Draft): number {
  return (Object.keys(a) as (keyof Draft)[]).filter((k) => a[k] !== b[k]).length;
}

/** Code points, not UTF-16 units — one emoji in a title must count as one. */
const charCount = (s: string) => Array.from(s.trim()).length;

const orNull = (s: string) => (s.trim() ? s.trim() : null);

/* «ظهورك في جوجل» has two sides: what Google itself reports about the site
   (GooglePanel), and the titles and descriptions she writes for it (the
   editor below). Google's side opens first: it is the one that changes on
   its own. */
type Tab = "google" | "meta";

export default function SeoSection(props: SectionProps) {
  useLang();
  const [tab, setTab] = useState<Tab>(props.intent === "meta" ? "meta" : "google");

  const pickTab = async (next: Tab) => {
    if (next === tab) return;
    // Leaving the editor unmounts it; its typing would go with it.
    if (tab === "meta" && hasUnsavedChanges() && !(await confirmDiscard(props.confirm))) return;
    setTab(next);
  };

  return (
    <>
      <div className="seo-tabs">
        <Segmented<Tab>
          value={tab}
          onChange={(v) => void pickTab(v)}
          ariaLabel={t("ظهورك في جوجل", "SEO")}
          options={[
            { value: "google", label: t("ما يراه جوجل", "What Google sees") },
            { value: "meta", label: t("العناوين والأوصاف", "Titles and descriptions") },
          ]}
        />
      </div>
      {tab === "google" ? (
        <GooglePanel toast={props.toast} confirm={props.confirm} role={props.role} />
      ) : (
        <SeoEditor {...props} />
      )}
    </>
  );
}

function SeoEditor({ toast, confirm, onCountsChanged }: SectionProps) {
  useLang();
  const [pages, setPages] = useState<SeoPage[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [baseline, setBaseline] = useState<Draft>(EMPTY);
  const [saving, setSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError("");
      try {
        const r = await rpc.seo.list<{ items: SeoPage[] }>();
        if (cancelled) return;
        setPages(r.items);
        const first = r.items[0] ?? null;
        setSelected(first ? first.pageKey : null);
        const d = draftOf(first?.row ?? null);
        setDraft(d);
        setBaseline(d);
      } catch (e) {
        if (cancelled) return;
        setError(
          e instanceof RpcError
            ? e.message
            : t("تعذّر تحميل بيانات محركات البحث.", "Could not load the search engine settings.")
        );
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  const page = pages.find((p) => p.pageKey === selected) ?? null;
  const changedCount = changedFields(draft, baseline);
  const dirty = changedCount > 0;

  useUnsavedChanges(dirty);

  const set = (patch: Partial<Draft>) => {
    setDraft((d) => ({ ...d, ...patch }));
    setJustSaved(false);
  };

  const pick = async (p: SeoPage) => {
    if (p.pageKey === selected) return;
    if (
      dirty &&
      !(await confirmDiscard(
        confirm,
        t(
          "على هذه الصفحة تعديلات لم تُحفظ بعد. هل تنتقلين وتتركينها؟",
          "This page has unsaved changes. Leave it and discard them?"
        )
      ))
    ) {
      return;
    }
    setSelected(p.pageKey);
    const d = draftOf(p.row);
    setDraft(d);
    setBaseline(d);
    setJustSaved(false);
  };

  const save = async () => {
    if (!selected) return;
    setSaving(true);
    try {
      const row = await rpc.seo.upsert<SeoRow>({
        pageKey: selected,
        metaTitleAr: orNull(draft.metaTitleAr),
        metaTitleEn: orNull(draft.metaTitleEn),
        metaDescriptionAr: orNull(draft.metaDescriptionAr),
        metaDescriptionEn: orNull(draft.metaDescriptionEn),
        ogImage: draft.ogImage,
        noIndex: draft.noIndex,
      });
      setPages((ps) => ps.map((p) => (p.pageKey === selected ? { ...p, row } : p)));
      const d = draftOf(row);
      setDraft(d);
      setBaseline(d);
      setJustSaved(true);
      toast(t("حُفظت بيانات الصفحة ✓", "Page settings saved ✓"));
      onCountsChanged();
    } catch (e) {
      toast(
        e instanceof RpcError ? e.message : t("تعذّر حفظ بيانات الصفحة.", "Could not save the page settings."),
        "bad"
      );
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <Loading label={t("جارٍ تحميل صفحات الموقع…", "Loading the site's pages…")} />;

  if (error && !pages.length) {
    return <LoadError message={error} onRetry={() => setReloadKey((k) => k + 1)} />;
  }

  if (!pages.length) {
    return (
      <>
        <EmptyState
          title={t("لا توجد صفحات لضبطها", "No pages to set up")}
          body={t(
            "هنا تُضبط عناوين وأوصاف صفحات الموقع كما تظهر في نتائج جوجل. لم تصل قائمة الصفحات من الخادم — أعيدي المحاولة.",
            "This is where you set the titles and descriptions of the site's pages as they appear in Google results. The list of pages did not arrive from the server. Try again."
          )}
          actionLabel={t("إعادة المحاولة", "Try again")}
          onAction={() => setReloadKey((k) => k + 1)}
        />
      </>
    );
  }

  const titleLen = charCount(draft.metaTitleAr);
  const descLen = charCount(draft.metaDescriptionAr);
  const titleOver = titleLen > TITLE_LIMIT;
  const descOver = descLen > DESC_LIMIT;

  const previewUrl = page ? `${SITE_URL}${page.route}` : SITE_URL;
  const previewTitle = draft.metaTitleAr.trim();
  const previewDesc = draft.metaDescriptionAr.trim();

  /* The counters warn, they do not block: a long line still publishes. So the
     over-limit state is a red word, never the .adm-err alert box — that block
     is reserved for a request that actually failed. */
  const counterStyle = (over: boolean) => ({
    marginTop: -8,
    marginBottom: 16,
    fontSize: 12.5,
    color: over ? "#a3352f" : undefined,
    fontWeight: over ? 700 : undefined,
  });

  return (
    <>
      {error && <p className="adm-err" role="alert">{error}</p>}

      <p className="adm-note">
        {t(
          "ما تحفظينه هنا يُخزَّن فقط. تُكتَب هذه القيم داخل صفحات الموقع عند الضغط على «نشر على الموقع» في أعلى اللوحة.",
          "What you save here is only stored. These values are written into the site's pages when you press “Publish to site” at the top of the dashboard."
        )}
      </p>

      <div className="adm-split">
        <aside className="adm-panel">
          <div className="adm-panel-head">
            <h2 className="adm-panel-title">{t("الصفحات", "Pages")}</h2>
          </div>
          <div className="adm-list">
            {pages.map((p) => (
              <button
                key={p.pageKey}
                type="button"
                className={`adm-item ${p.pageKey === selected ? "selected" : ""}`}
                aria-current={p.pageKey === selected ? "true" : undefined}
                onClick={() => pick(p)}
                style={{ width: "100%", font: "inherit", cursor: "pointer", textAlign: "start" }}
              >
                <span className="adm-item-main">
                  <span className="adm-item-title">{t(p.label, p.labelEn)}</span>
                  <span className="adm-item-sub" dir="ltr">
                    {p.route}
                  </span>
                </span>
                {p.row?.noIndex ? (
                  <span className="adm-chip archived">{t("مخفية", "Hidden")}</span>
                ) : !p.row ? (
                  <span className="adm-chip draft">{t("لم تُضبط", "Not set")}</span>
                ) : null}
              </button>
            ))}
          </div>
        </aside>

        <div>
          <div className="adm-panel">
            <div className="adm-panel-head">
              <h2>{page ? t(page.label, page.labelEn) : null}</h2>
              <span className="adm-panel-title" dir="ltr">
                {page?.route}
              </span>
            </div>

            {/* keyed per page: BilingualField decides once whether to show the
                English box, so it has to be rebuilt when the page changes */}
            <BilingualField
              key={`title-${selected ?? ""}`}
              label={t("عنوان الصفحة في نتائج البحث", "Page title in search results")}
              hint={t(
                "السطر الذي يُنقَر عليه في جوجل. اجعليه واضحًا ومختلفًا عن باقي الصفحات.",
                "The line people click in Google. Make it clear and different from the other pages."
              )}
              valueAr={draft.metaTitleAr}
              valueEn={draft.metaTitleEn}
              onAr={(v) => set({ metaTitleAr: v })}
              onEn={(v) => set({ metaTitleEn: v })}
              /* This is the Arabic box, so its example stays the Arabic page
                 name in both languages: an English one would invite English. */
              placeholder={page?.label}
            />
            <p className="adm-muted" style={counterStyle(titleOver)}>
              {titleLen} / {TITLE_LIMIT} {t("حرفًا", "characters")}
              {titleOver
                ? t(
                    " — أطول من اللازم، ستقتطع جوجل بقيّة العنوان.",
                    " — too long; Google will cut off the rest of the title."
                  )
                : ""}
            </p>

            <BilingualField
              key={`desc-${selected ?? ""}`}
              label={t("الوصف", "Description")}
              hint={t(
                "الفقرة القصيرة تحت العنوان. اكتبيها كدعوة للقراءة، لا كقائمة كلمات مفتاحية.",
                "The short paragraph under the title. Write it as an invitation to read, not as a list of keywords."
              )}
              multiline
              rows={3}
              valueAr={draft.metaDescriptionAr}
              valueEn={draft.metaDescriptionEn}
              onAr={(v) => set({ metaDescriptionAr: v })}
              onEn={(v) => set({ metaDescriptionEn: v })}
            />
            <p className="adm-muted" style={counterStyle(descOver)}>
              {descLen} / {DESC_LIMIT} {t("حرفًا", "characters")}
              {descOver
                ? t(
                    " — أطول من اللازم، ستقتطع جوجل بقيّة الوصف.",
                    " — too long; Google will cut off the rest of the description."
                  )
                : ""}
            </p>

            <ImageField
              label={t("صورة المشاركة", "Share image")}
              value={draft.ogImage}
              onChange={(url) => set({ ogImage: url })}
              onError={(m) => toast(m, "bad")}
              hint={t(
                "الصورة التي تظهر حين يُشارَك رابط الصفحة على LinkedIn أو واتساب. المقاس المفضّل 1200×630.",
                "The image shown when the page's link is shared on LinkedIn or WhatsApp. Best size: 1200×630."
              )}
            />

            <div className="adm-field">
              <span className="adm-field-label">
                {t("الظهور في محركات البحث", "Visibility in search engines")}
              </span>
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <Toggle
                  checked={draft.noIndex}
                  onChange={(v) => set({ noIndex: v })}
                  label={t("إخفاء الصفحة عن محركات البحث", "Hide the page from search engines")}
                />
                <span className="adm-muted">
                  {draft.noIndex
                    ? t("مخفية عن جوجل", "Hidden from Google")
                    : t("ظاهرة في نتائج جوجل", "Shown in Google results")}
                </span>
              </div>
              <small className="adm-field-hint">
                {t(
                  "عند التفعيل تُزال الصفحة من نتائج جوجل، ولن يصل إليها أحد عن طريق البحث. الرابط المباشر يظل يعمل.",
                  "When this is on, the page is removed from Google results and no one will reach it through search. The direct link still works."
                )}
              </small>
            </div>

            <SaveBar
              count={changedCount}
              saving={saving}
              justSaved={justSaved}
              onSave={save}
              idleLabel={
                page?.row
                  ? t(
                      `آخر تحديث ${formatDate(page.row.updatedAt)}`,
                      `Last updated ${formatDate(page.row.updatedAt)}`
                    )
                  : t("لم تُضبط هذه الصفحة بعد", "This page has not been set up yet")
              }
            />
          </div>

          <div className="adm-panel">
            <div className="adm-panel-head">
              <h2 className="adm-panel-title">{t("معاينة نتيجة البحث", "Search result preview")}</h2>
            </div>
            <div style={{ maxWidth: 620 }}>
              <p
                className="adm-muted"
                dir="ltr"
                style={{ margin: "0 0 5px", fontSize: 13 }}
              >
                {previewUrl}
              </p>
              {previewTitle ? (
                <p
                  dir="auto"
                  style={{
                    margin: "0 0 6px",
                    fontFamily: "var(--font-messiri), serif",
                    fontSize: 20,
                    lineHeight: 1.5,
                    color: "var(--gold-text)",
                  }}
                >
                  {previewTitle}
                </p>
              ) : (
                <p
                  className="adm-muted"
                  style={{ margin: "0 0 6px", fontSize: 14.5, lineHeight: 1.85 }}
                >
                  {t(
                    "بلا عنوان — سيبقى العنوان المكتوب داخل الصفحة كما هو.",
                    "No title — the title written in the page will stay as it is."
                  )}
                </p>
              )}
              {previewDesc ? (
                <p dir="auto" style={{ margin: 0, fontSize: 14.5, lineHeight: 1.85, color: "var(--ink)" }}>
                  {previewDesc}
                </p>
              ) : (
                <p className="adm-muted" style={{ margin: 0, fontSize: 14.5, lineHeight: 1.85 }}>
                  {t(
                    "بلا وصف — ستختار جوجل جملة من الصفحة نيابةً عنك.",
                    "No description — Google will pick a sentence from the page for you."
                  )}
                </p>
              )}
            </div>
            {draft.noIndex && (
              <p className="adm-muted" style={{ marginBottom: 0 }}>
                {t(
                  "هذه الصفحة مخفية عن محركات البحث، فلن تظهر هذه النتيجة أصلًا.",
                  "This page is hidden from search engines, so this result will not appear at all."
                )}
              </p>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
