"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { rpc, RpcError } from "../rpc";
import type { SectionProps } from "../types";
import {
  BilingualField,
  Dialog,
  DragList,
  EmptyState,
  LoadError,
  Loading,
  Toggle,
  confirmDiscard,
  focusFirstError,
  useDraft,
  useUnsavedChanges,
} from "../ui";
import { t, useLang } from "../i18n";

/* The «كيف أعمل؟» sequence. Order is the whole point of this screen, so the
   list is a drag list and nothing else — no search, no filter, no paging. */

type Step = {
  id: number;
  stepNumber: number;
  titleAr: string;
  titleEn: string | null;
  descriptionAr: string | null;
  descriptionEn: string | null;
  icon: string | null;
  displayOrder: number;
  isVisible: boolean;
};

type Draft = {
  titleAr: string;
  titleEn: string;
  descriptionAr: string;
  descriptionEn: string;
  isVisible: boolean;
};

const BLANK: Draft = {
  titleAr: "",
  titleEn: "",
  descriptionAr: "",
  descriptionEn: "",
  isVisible: true,
};

const two = (n: number) => String(n).padStart(2, "0");

export default function ProcessStepsSection({ toast, confirm, newNonce, onCountsChanged }: SectionProps) {
  useLang(); // redraw in the other language when it is switched
  const [items, setItems] = useState<Step[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);
  const {
    draft: editing,
    setDraft: setEditing,
    open: openEditing,
    dirty,
  } = useDraft<{ id: number | null; draft: Draft }>();
  const [saving, setSaving] = useState(false);
  const [titleError, setTitleError] = useState("");

  useUnsavedChanges(dirty);

  const closeEditor = async () => {
    if (dirty && !(await confirmDiscard(confirm))) return;
    openEditing(null);
  };

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    rpc.processSteps
      .list<{ items: Step[] }>()
      .then((r) => {
        if (cancelled) return;
        setItems(r.items);
        setError("");
      })
      .catch((e) => {
        if (!cancelled) {
          setError(
            e instanceof RpcError ? e.message : t("تعذّر تحميل خطوات العمل.", "Could not load the process steps.")
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tick]);

  /* Every create, update, delete and reorder renumbers stepNumber on the
     server, and the row a mutation hands back was read before that renumber
     ran — so the numbers are only trustworthy after a fresh read. */
  const refresh = useCallback(() => setTick((n) => n + 1), []);

  const openNew = useCallback(() => {
    setTitleError("");
    openEditing({ id: null, draft: BLANK });
  }, [openEditing]);

  const lastNonce = useRef(newNonce);
  useEffect(() => {
    if (newNonce === lastNonce.current) return;
    lastNonce.current = newNonce;
    openNew();
  }, [newNonce, openNew]);

  function patch(p: Partial<Draft>) {
    setEditing((e) => (e ? { ...e, draft: { ...e.draft, ...p } } : e));
    if ("titleAr" in p) setTitleError("");
  }

  const openEdit = (s: Step) => {
    setTitleError("");
    openEditing({
      id: s.id,
      draft: {
        titleAr: s.titleAr,
        titleEn: s.titleEn ?? "",
        descriptionAr: s.descriptionAr ?? "",
        descriptionEn: s.descriptionEn ?? "",
        isVisible: s.isVisible,
      },
    });
  };

  const save = async () => {
    if (!editing) return;
    const d = editing.draft;
    if (!d.titleAr.trim()) {
      setTitleError(t("اكتبي عنوان الخطوة بالعربية.", "Write the step title in Arabic."));
      focusFirstError();
      return;
    }
    setSaving(true);
    try {
      const payload = {
        titleAr: d.titleAr.trim(),
        titleEn: d.titleEn.trim(),
        descriptionAr: d.descriptionAr.trim(),
        descriptionEn: d.descriptionEn.trim(),
        isVisible: d.isVisible,
      };
      if (editing.id === null) await rpc.processSteps.create<Step>(payload);
      else await rpc.processSteps.update<Step>({ id: editing.id, ...payload });
      toast(editing.id === null ? t("أُضيفت الخطوة ✓", "Step added ✓") : t("حُفظت الخطوة ✓", "Step saved ✓"));
      openEditing(null);
      refresh();
      onCountsChanged();
    } catch (e) {
      toast(e instanceof RpcError ? e.message : t("تعذّر حفظ الخطوة.", "Could not save the step."), "bad");
    } finally {
      setSaving(false);
    }
  };

  const remove = async (s: Step) => {
    const ok = await confirm(
      t(
        `سيُحذف «${s.titleAr}» نهائيًا من قسم «كيف أعمل؟».`,
        `“${s.titleAr}” will be deleted permanently from the “How I work” section.`
      ),
      {
        confirmLabel: t("احذفي الخطوة", "Delete step"),
      }
    );
    if (!ok) return;
    try {
      await rpc.processSteps.delete<{ ok: boolean }>({ id: s.id });
      toast(t("حُذفت الخطوة ✓", "Step deleted ✓"));
      refresh();
      onCountsChanged();
    } catch (e) {
      toast(e instanceof RpcError ? e.message : t("تعذّر حذف الخطوة.", "Could not delete the step."), "bad");
    }
  };

  const setVisible = async (s: Step, isVisible: boolean) => {
    setItems((prev) => prev.map((i) => (i.id === s.id ? { ...i, isVisible } : i)));
    try {
      await rpc.processSteps.setVisible<Step>({ id: s.id, isVisible });
      onCountsChanged();
    } catch (e) {
      setItems((prev) => prev.map((i) => (i.id === s.id ? { ...i, isVisible: s.isVisible } : i)));
      toast(
        e instanceof RpcError ? e.message : t("تعذّر تغيير حالة الظهور.", "Could not change the visibility."),
        "bad"
      );
    }
  };

  const reorder = async (ids: number[]) => {
    const previous = items;
    const byId = new Map(items.map((i) => [i.id, i]));
    setItems(ids.map((id) => byId.get(id)).filter((s): s is Step => Boolean(s)));
    try {
      await rpc.processSteps.reorder<{ ok: boolean }>({ ids });
      refresh();
      onCountsChanged();
    } catch (e) {
      setItems(previous);
      toast(e instanceof RpcError ? e.message : t("تعذّر حفظ الترتيب الجديد.", "Could not save the new order."), "bad");
    }
  };

  return (
    <>
      <div className="adm-panel">
        <div className="adm-panel-head">
          <div>
            <h2>{t("خطوات العمل", "Process steps")}</h2>
            <p className="adm-field-hint">
              {t(
                "الترتيب هنا هو الترتيب على الصفحة. الأرقام (01، 02، …) تتبع هذا الترتيب وتُعاد ترقيمها وحدها عند سحب أي خطوة، فلا حاجة لكتابتها.",
                "The order here is the order on the page. The numbers (01, 02, …) follow this order and renumber themselves when you drag a step, so there is no need to type them."
              )}
            </p>
          </div>
        </div>

        {error && items.length > 0 && (
          <p className="adm-err" role="alert">
            {error}{" "}
            <button type="button" className="adm-link" onClick={refresh}>
              {t("إعادة المحاولة", "Try again")}
            </button>
          </p>
        )}

        {loading && !items.length ? (
          <Loading label={t("جارٍ تحميل الخطوات…", "Loading steps…")} />
        ) : error && !items.length ? (
          <LoadError message={error} onRetry={refresh} />
        ) : !items.length ? (
          <EmptyState
            title={t("لا توجد خطوات بعد", "No steps yet")}
            body={t(
              "قسم «كيف أعمل؟» يشرح للزائرة ما يحدث بعد أن تتواصل معك، خطوة بخطوة. أضيفي الخطوة الأولى ليظهر القسم على الصفحة الرئيسية.",
              "The “How I work” section explains to visitors, step by step, what happens after they get in touch with you. Add the first step to show the section on the home page."
            )}
            actionLabel={t("أضيفي أول خطوة", "Add the first step")}
            onAction={openNew}
          />
        ) : (
          <DragList
            items={items}
            onReorder={reorder}
            renderItem={(s) => (
              <div className="adm-dragrow-inner">
                <span className="adm-chip adm-num">{two(s.stepNumber)}</span>
                <div className="adm-item-main">
                  <button
                    type="button"
                    className="adm-item-open adm-item-title"
                    dir="auto"
                    onClick={() => openEdit(s)}
                  >
                    {s.titleAr}
                  </button>
                  {s.descriptionAr && (
                    <p className="adm-item-sub" dir="auto">
                      {s.descriptionAr}
                    </p>
                  )}
                  <span className="adm-item-meta">
                    {!s.isVisible && <span>{t("مخفية عن الموقع", "Hidden from the site")}</span>}
                  </span>
                </div>
                <div className="adm-item-actions">
                  <Toggle
                    checked={s.isVisible}
                    onChange={(v) => setVisible(s, v)}
                    label={t(`إظهار «${s.titleAr}» على الموقع`, `Show “${s.titleAr}” on the site`)}
                  />
                  <button
                    type="button"
                    className="adm-link"
                    onClick={() => openEdit(s)}
                    aria-label={t(`تحرير «${s.titleAr}»`, `Edit “${s.titleAr}”`)}
                  >
                    {t("تحرير", "Edit")}
                  </button>
                  <button
                    type="button"
                    className="adm-link adm-danger"
                    onClick={() => remove(s)}
                    aria-label={t(`حذف «${s.titleAr}»`, `Delete “${s.titleAr}”`)}
                  >
                    {t("حذف", "Delete")}
                  </button>
                </div>
              </div>
            )}
          />
        )}
      </div>

      <Dialog
        open={editing !== null}
        onClose={() => void closeEditor()}
        title={editing?.id === null ? t("خطوة جديدة", "New step") : t("تحرير الخطوة", "Edit step")}
        subtitle={t("رقم الخطوة يُحسَب من ترتيبها في القائمة.", "The step number comes from its place in the list.")}
        footer={
          <>
            <button
              className="btn btn-gold"
              onClick={save}
              disabled={saving}
            >
              {saving ? t("جارٍ الحفظ…", "Saving…") : t("حفظ", "Save")}
            </button>
            <button className="adm-link" onClick={() => void closeEditor()}>
              {t("إلغاء", "Cancel")}
            </button>
          </>
        }
      >
        {editing && (
          <>
            <BilingualField
              label={t("العنوان", "Title")}
              required
              error={titleError}
              valueAr={editing.draft.titleAr}
              valueEn={editing.draft.titleEn}
              onAr={(v) => patch({ titleAr: v })}
              onEn={(v) => patch({ titleEn: v })}
              placeholder={t("مثل: استشارة مجانية", "e.g. Free consultation")}
            />
            <BilingualField
              label={t("الوصف", "Description")}
              multiline
              rows={4}
              valueAr={editing.draft.descriptionAr}
              valueEn={editing.draft.descriptionEn}
              onAr={(v) => patch({ descriptionAr: v })}
              onEn={(v) => patch({ descriptionEn: v })}
              hint={t(
                "سطران أو ثلاثة يشرحان ما يحدث في هذه الخطوة.",
                "Two or three lines explaining what happens in this step."
              )}
            />
            <div className="adm-field">
              <span className="adm-field-label">{t("الظهور على الموقع", "Visibility on the site")}</span>
              <span style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <Toggle
                  checked={editing.draft.isVisible}
                  onChange={(v) => patch({ isVisible: v })}
                  label={t("إظهار الخطوة على الموقع", "Show the step on the site")}
                />
                <span className="adm-muted">
                  {editing.draft.isVisible
                    ? t("ظاهرة للزوار", "Visible to visitors")
                    : t("مخفية — محفوظة عندك فقط", "Hidden — saved for you only")}
                </span>
              </span>
            </div>
          </>
        )}
      </Dialog>
    </>
  );
}
