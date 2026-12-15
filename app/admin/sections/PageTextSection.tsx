"use client";

import { useEffect, useId, useMemo, useState } from "react";
import { rpc, RpcError } from "../rpc";
import {
  EmptyState,
  LoadError,
  Loading,
  SaveBar,
  confirmDiscard,
  relativeTime,
  useUnsavedChanges,
} from "../ui";
import { ImageField } from "../MediaPicker";
import { RichText, emphasisOf } from "../RichText";
import type { SectionProps } from "../types";
import { t, useLang } from "../i18n";

/* "الصفحات" — every string the public site renders, offered for editing.

   A stored row is an OVERRIDE, never the site's content: an empty field means
   "leave it as built", which is why every control shows the live wording as
   its placeholder and clearing one is a real operation. */

type ContentType = "text" | "richtext" | "url" | "image";

/* Names (page, section, field) arrive in both languages, `label`/`labelAr`
   and `labelEn`, and are picked with t() at render, so switching language
   needs no refetch. The texts themselves (defaultText, values) are content
   and stay as written. */
type PageRow = {
  key: string;
  label: string;
  labelEn: string;
  route: string;
  fields: number;
  edited: number;
};

type FieldSpec = {
  sectionKey: string;
  contentKey: string;
  labelAr: string;
  labelEn: string;
  selector: string;
  defaultText: string;
  contentType: ContentType;
  valueAr: string | null;
  valueEn: string | null;
  updatedAt: string | null;
  overridden: boolean;
};

type SectionGroup = { sectionKey: string; label: string; labelEn: string; fields: FieldSpec[] };

type PageDetail = {
  page: { key: string; label: string; labelEn: string; route: string };
  sections: SectionGroup[];
};

/* The English translation is not edited on this screen, but it is carried
   through every save — dropping it would silently wipe a column the operator
   never touched, and clearing a field has to clear both or the row survives. */
type Draft = { ar: string; en: string };


const keyOf = (sectionKey: string, contentKey: string) => `${sectionKey}.${contentKey}`;

/** "1 field" / "3 fields": the English half of a counted phrase whose Arabic
 *  stays exactly as it was written. */
const fieldsEn = (n: number) => (n === 1 ? "1 field" : `${n} fields`);

export default function PageTextSection({ toast, confirm, intent, onCountsChanged }: SectionProps) {
  useLang();
  const [pages, setPages] = useState<PageRow[]>([]);
  const [pagesLoading, setPagesLoading] = useState(true);
  const [pagesError, setPagesError] = useState("");
  const [pagesNonce, setPagesNonce] = useState(0);

  // "page:<pageKey>.<section>.<field>" from the quick search (or the older
  // "open:" form) lands on that page.
  const [selected, setSelected] = useState(() => {
    const m = /^(?:page|open):([^.]+)/.exec(intent ?? "");
    return m ? m[1] : "";
  });
  const [detail, setDetail] = useState<PageDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");
  const [detailNonce, setDetailNonce] = useState(0);

  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [saving, setSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setPagesLoading(true);
    setPagesError("");
    rpc.pageContent
      .pages<{ items: PageRow[] }>()
      .then((r) => {
        if (cancelled) return;
        setPages(r.items);
        setSelected((cur) => cur || r.items[0]?.key || "");
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          setPagesError(
            e instanceof RpcError
              ? e.message
              : t("تعذّر تحميل قائمة الصفحات.", "Could not load the list of pages.")
          );
        }
      })
      .finally(() => {
        if (!cancelled) setPagesLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [pagesNonce]);

  useEffect(() => {
    if (!selected) {
      setDetail(null);
      setDrafts({});
      return;
    }
    /* A page switch must drop the previous page's fields immediately. Leaving
       them on screen shows page B in the sidebar while the editor still holds
       page A — with a live save button pointed at the page just left. A plain
       refresh of the same page keeps them, so saving does not flash a spinner. */
    setDetail((cur) => (cur && cur.page.key === selected ? cur : null));
    let cancelled = false;
    setDetailLoading(true);
    setDetailError("");
    rpc.pageContent
      .listByPage<PageDetail>({ pageKey: selected })
      .then((r) => {
        if (cancelled) return;
        setDetail(r);
        const next: Record<string, Draft> = {};
        for (const s of r.sections) {
          for (const f of s.fields) {
            /* The box opens with what the site says today, so this is a page
               to EDIT rather than a form to re-type from scratch. An empty box
               is not "leave it alone" any more — it means an empty heading. */
            next[keyOf(s.sectionKey, f.contentKey)] = {
              ar: f.valueAr ?? f.defaultText,
              en: f.valueEn ?? "",
            };
          }
        }
        setDrafts(next);
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          setDetail(null);
          setDetailError(
            e instanceof RpcError
              ? e.message
              : t("تعذّر تحميل نصوص هذه الصفحة.", "Could not load the text of this page.")
          );
        }
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selected, detailNonce]);

  const changed = useMemo(() => {
    if (!detail) {
      return [] as {
        sectionKey: string;
        contentKey: string;
        ar: string;
        en: string;
        defaultText: string;
      }[];
    }
    const out: {
      sectionKey: string;
      contentKey: string;
      ar: string;
      en: string;
      defaultText: string;
    }[] = [];
    for (const s of detail.sections) {
      for (const f of s.fields) {
        const d = drafts[keyOf(s.sectionKey, f.contentKey)];
        if (!d) continue;
        if (d.ar !== (f.valueAr ?? f.defaultText) || d.en !== (f.valueEn ?? "")) {
          out.push({
            sectionKey: s.sectionKey,
            contentKey: f.contentKey,
            ar: d.ar,
            en: d.en,
            defaultText: f.defaultText,
          });
        }
      }
    }
    return out;
  }, [detail, drafts]);

  useUnsavedChanges(changed.length > 0);

  /* Switching page reloads the drafts from the server, so unsaved edits on the
     page being left would vanish without a word. */
  const pickPage = async (key: string) => {
    if (key === selected) return;
    if (
      changed.length &&
      !(await confirmDiscard(
        confirm,
        t(
          `على صفحة «${detail?.page.label ?? ""}» تعديلات لم تُحفظ بعد. هل تنتقلين وتتركينها؟`,
          `The “${detail?.page.labelEn ?? ""}” page has unsaved changes. Leave it and discard them?`
        )
      ))
    ) {
      return;
    }
    setJustSaved(false);
    setSelected(key);
  };

  /* English rides along untouched while there is Arabic to save. Emptying the
     box by hand has to drop it too, exactly as «إرجاع الأصل» does: the server
     only deletes the override when both columns are blank, so keeping the
     English would leave the row — and the «محرّر» chip — behind on a field the
     operator just emptied to get the built-in wording back. */
  const setDraft = (k: string, ar: string) => {
    setJustSaved(false);
    setDrafts((d) => ({ ...d, [k]: { ar, en: ar.trim() ? d[k]?.en ?? "" : "" } }));
  };

  const clearDraft = (k: string, defaultText: string) => {
    setJustSaved(false);
    setDrafts((d) => ({ ...d, [k]: { ar: defaultText, en: "" } }));
  };

  const save = async () => {
    if (!detail || !changed.length) return;
    setSaving(true);
    try {
      const r = await rpc.pageContent.bulkUpsert<{ saved: number; cleared: number }>({
        items: changed.map((c) => ({
          pageKey: detail.page.key,
          sectionKey: c.sectionKey,
          contentKey: c.contentKey,
          /* Restoring the original wording by hand has to mean the same thing
             as «إرجاع الأصل»: send it empty so the server drops the row and the
             page falls back to what it was built with. Storing an override
             identical to the default would work, but it would pin the text — a
             later copy change in the code would no longer reach the site. */
          valueAr: c.ar.trim() === c.defaultText.trim() ? "" : c.ar,
          valueEn: c.ar.trim() === c.defaultText.trim() ? "" : c.en,
        })),
      });
      toast(
        r.cleared
          ? t(
              `حُفظ ${r.saved} حقلًا، وأُرجع ${r.cleared} إلى النص الأصلي ✓`,
              `Saved ${fieldsEn(r.saved)} and restored ${r.cleared} to the original text ✓`
            )
          : t(`حُفظ ${r.saved} حقلًا ✓`, `Saved ${fieldsEn(r.saved)} ✓`)
      );
      setJustSaved(true);
      setDetailNonce((n) => n + 1);
      setPagesNonce((n) => n + 1);
      // The header's «نشر» count, right away rather than at the next poll.
      onCountsChanged();
    } catch (e) {
      toast(e instanceof RpcError ? e.message : t("تعذّر حفظ التعديلات.", "Could not save the changes."), "bad");
    } finally {
      setSaving(false);
    }
  };

  const resetPage = async () => {
    if (!detail) return;
    const ok = await confirm(
      t(
        `سيُحذف كل تعديل نصّي على صفحة «${detail.page.label}» وتعود إلى نصوصها الأصلية. هل تريدين المتابعة؟`,
        `Every text edit on the “${detail.page.labelEn}” page will be deleted and the page will go back to its original text. Continue?`
      ),
      { confirmLabel: t("أرجعي الصفحة", "Restore page"), danger: true }
    );
    if (!ok) return;
    try {
      const r = await rpc.pageContent.reset<{ cleared: number }>({ pageKey: detail.page.key });
      toast(
        r.cleared
          ? t(
              `أُرجعت ${r.cleared} من الحقول إلى نصوصها الأصلية ✓`,
              `Restored ${fieldsEn(r.cleared)} to the original text ✓`
            )
          : t("لا توجد تعديلات محفوظة على هذه الصفحة.", "This page has no saved edits.")
      );
      setDetailNonce((n) => n + 1);
      setPagesNonce((n) => n + 1);
      onCountsChanged();
    } catch (e) {
      toast(e instanceof RpcError ? e.message : t("تعذّر إرجاع الصفحة.", "Could not restore the page."), "bad");
    }
  };

  return (
    <>
      <p className="adm-note">
        {t(
          "التعديلات تظهر على الموقع بعد الضغط على «نشر على الموقع» في الأعلى. الحقل الفارغ يعني «اتركي النص كما هو مبني على الموقع».",
          "Changes appear on the site after you press “Publish to site” at the top. An empty field means “leave the text as it is built into the site”."
        )}
      </p>

      <div className="adm-split">
        <aside className="adm-panel">
          <div className="adm-panel-head">
            <h2 className="adm-panel-title">{t("صفحات الموقع", "Site pages")}</h2>
          </div>

          {pagesError && pages.length > 0 && (
            <p className="adm-err" role="alert">
              {pagesError}
            </p>
          )}

          {pagesLoading && !pages.length ? (
            <Loading label={t("جارٍ تحميل الصفحات…", "Loading pages…")} />
          ) : pagesError && !pages.length ? (
            <LoadError message={pagesError} onRetry={() => setPagesNonce((n) => n + 1)} />
          ) : pages.length ? (
            <div className="adm-list">
              {pages.map((p) => (
                <button
                  key={p.key}
                  type="button"
                  className={`adm-item ${selected === p.key ? "selected" : ""}`}
                  style={{ font: "inherit", cursor: "pointer", textAlign: "start" }}
                  aria-current={selected === p.key ? "true" : undefined}
                  onClick={() => void pickPage(p.key)}
                >
                  <span className="adm-item-main">
                    <span className="adm-item-title">{t(p.label, p.labelEn)}</span>
                    <span className="adm-item-sub" dir="ltr">
                      {p.route}
                    </span>
                    <span className="adm-item-meta">
                      {p.edited > 0
                        ? t(`${p.edited} من ${p.fields} محرّرة`, `${p.edited} of ${p.fields} edited`)
                        : t(`${p.fields} حقلًا`, fieldsEn(p.fields))}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <EmptyState
              title={t("لا صفحات قابلة للتعديل", "No editable pages")}
              body={t(
                "لم يعثر النظام على أي صفحة مسجّلة في فهرس الموقع. حدّثي القائمة، وإن استمرت فارغة فالمشكلة في إعداد الموقع لا في اللوحة.",
                "No page was found in the site's catalogue. Refresh the list; if it stays empty, the problem is in the site's setup, not in the dashboard."
              )}
              actionLabel={t("تحديث القائمة", "Refresh list")}
              onAction={() => setPagesNonce((n) => n + 1)}
            />
          )}
        </aside>

        <div>
          {detailError && detail && (
            <p className="adm-err" role="alert">
              {detailError}
            </p>
          )}

          {detailLoading && !detail ? (
            <Loading label={t("جارٍ تحميل نصوص الصفحة…", "Loading the page text…")} />
          ) : detailError && !detail ? (
            <LoadError message={detailError} onRetry={() => setDetailNonce((n) => n + 1)} />
          ) : detail ? (
            <>
              <div className="adm-panel">
                <div className="adm-panel-head">
                  <div>
                    <h2>{t(detail.page.label, detail.page.labelEn)}</h2>
                    <p className="adm-item-meta" dir="ltr" style={{ margin: "4px 0 0" }}>
                      {detail.page.route}
                    </p>
                  </div>
                  <div className="adm-item-actions">
                    <button type="button" className="adm-link adm-danger" onClick={resetPage}>
                      {t("إرجاع الصفحة بالكامل", "Restore the whole page")}
                    </button>
                  </div>
                </div>
              </div>

              {detail.sections.length ? (
                detail.sections.map((s) => (
                  <section className="adm-panel" key={s.sectionKey}>
                    <div className="adm-panel-head">
                      <h2 className="adm-panel-title">{t(s.label, s.labelEn)}</h2>
                    </div>
                    {s.fields.map((f) => {
                      const k = keyOf(s.sectionKey, f.contentKey);
                      return (
                        <FieldRow
                          key={k}
                          field={f}
                          value={drafts[k]?.ar ?? ""}
                          onChange={(v) => setDraft(k, v)}
                          onClear={() => clearDraft(k, f.defaultText)}
                          onError={(m) => toast(m, "bad")}
                        />
                      );
                    })}
                  </section>
                ))
              ) : (
                <EmptyState
                  title={t("لا نصوص قابلة للتعديل هنا", "No editable text here")}
                  body={t(
                    "هذه الصفحة لا تحتوي على أي نص مسجّل في فهرس الموقع بعد. اختاري صفحة أخرى من القائمة.",
                    "This page has no text in the site's catalogue yet. Choose another page from the list."
                  )}
                />
              )}

              <SaveBar
                count={changed.length}
                saving={saving}
                justSaved={justSaved}
                onSave={save}
                idleLabel={t("كل شيء محفوظ على هذه الصفحة", "Everything on this page is saved")}
              />
            </>
          ) : (
            <EmptyState
              title={t("اختاري صفحة", "Choose a page")}
              body={t(
                "كل نص مكتوب على الموقع موجود هنا مرتّبًا حسب الصفحة والقسم. اختاري صفحة من القائمة لتظهر نصوصها.",
                "Every piece of text on the site is here, arranged by page and section. Choose a page from the list to see its text."
              )}
            />
          )}
        </div>
      </div>
    </>
  );
}

function FieldRow({
  field,
  value,
  onChange,
  onClear,
  onError,
}: {
  field: FieldSpec;
  value: string;
  onChange: (v: string) => void;
  onClear: () => void;
  onError: (message: string) => void;
}) {
  useLang();
  const id = useId();
  const label = t(field.labelAr, field.labelEn);

  const hints: string[] = [];
  if (field.contentType === "image") {
    hints.push(
      t(`الصورة الأصلية على الموقع: ${field.defaultText}`, `Original image on the site: ${field.defaultText}`)
    );
  }
  if (field.overridden && field.updatedAt) {
    const when = relativeTime(field.updatedAt);
    hints.push(t(`آخر تعديل ${when}`, `Last edited ${when}`));
  }

  /* Only offer the reset when there is something to reset. Now that every
     box opens pre-filled, "not empty" is true of nearly every field. */
  const resettable = value.trim() !== field.defaultText.trim();

  if (field.contentType === "image") {
    return (
      <>
        <ImageField
          label={label}
          value={value || null}
          onChange={(url) => onChange(url ?? "")}
          onError={onError}
          hint={hints.join(" · ")}
        />
        {resettable && (
          <div style={{ display: "flex", alignItems: "center", gap: 10, margin: "0 0 14px" }}>
            {field.overridden && <span className="adm-chip">{t("محرّر", "Edited")}</span>}
            <button type="button" className="adm-link" onClick={onClear}>
              {t("إرجاع الأصل", "Restore original")}
            </button>
          </div>
        )}
      </>
    );
  }

  return (
    <div className="adm-field">
      <label className="adm-field-label" htmlFor={id}>
        {label}
        {field.overridden && (
          <span className="adm-chip" style={{ marginInlineStart: 8 }}>
            {t("محرّر", "Edited")}
          </span>
        )}
      </label>

      {field.contentType === "richtext" ? (
        <RichText
          value={value}
          onChange={onChange}
          emphasis={emphasisOf(field.defaultText)}
          ariaLabel={label}
        />
      ) : (
        <input
          id={id}
          dir={field.contentType === "url" ? "ltr" : "rtl"}
          value={value}
          placeholder={field.defaultText}
          onChange={(e) => onChange(e.target.value)}
        />
      )}

      {hints.map((h) => (
        <small className="adm-field-hint" key={h}>
          {h}
        </small>
      ))}

      {resettable && (
        <button
          type="button"
          className="adm-link"
          style={{ justifySelf: "start" }}
          onClick={onClear}
        >
          {t("إرجاع الأصل", "Restore original")}
        </button>
      )}
    </div>
  );
}
