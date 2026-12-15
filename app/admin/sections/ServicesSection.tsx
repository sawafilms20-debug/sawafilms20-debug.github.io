"use client";

import { useEffect, useRef, useState } from "react";
import { SITE_URL } from "../config";
import { rpc, RpcError } from "../rpc";
import type { SectionProps } from "../types";
import {
  BilingualField,
  DragList,
  Dialog,
  EmptyState,
  Field,
  LoadError,
  Loading,
  Toggle,
  confirmDiscard,
  focusFirstError,
  useDraft,
  useUnsavedChanges,
} from "../ui";
import { ImageField } from "../MediaPicker";
import { t, useLang } from "../i18n";

type Service = {
  id: number;
  slug: string;
  titleAr: string;
  titleEn: string | null;
  summaryAr: string | null;
  summaryEn: string | null;
  bodyAr: string | null;
  bodyEn: string | null;
  icon: string | null;
  coverImage: string | null;
  priceNote: string | null;
  displayOrder: number;
  isActive: boolean;
};

type Draft = {
  id: number | null;
  slug: string;
  titleAr: string;
  titleEn: string;
  summaryAr: string;
  summaryEn: string;
  coverImage: string | null;
  priceNote: string;
  isActive: boolean;
};

/* The card's slug is not decoration: it is the route the card links to, and
   the site only has these three service pages. Typing it by hand could only
   ever produce one of these three or a broken link, so it is a choice.
   Each label carries its English twin; t() picks one when the list is drawn. */
const ROUTES: { slug: string; labelAr: string; labelEn: string }[] = [
  { slug: "linkedin", labelAr: "بناء علامتك الشخصية على LinkedIn", labelEn: "Building your personal brand on LinkedIn" },
  { slug: "articles", labelAr: "خدمة كتابة المقالات", labelEn: "Article writing service" },
  { slug: "scripts", labelAr: "خدمة كتابة سيناريو الفيديو", labelEn: "Video script writing service" },
];

const blankDraft = (): Draft => ({
  id: null,
  slug: "",
  titleAr: "",
  titleEn: "",
  summaryAr: "",
  summaryEn: "",
  coverImage: null,
  priceNote: "",
  isActive: true,
});

const draftOf = (s: Service): Draft => ({
  id: s.id,
  slug: s.slug,
  titleAr: s.titleAr,
  titleEn: s.titleEn ?? "",
  summaryAr: s.summaryAr ?? "",
  summaryEn: s.summaryEn ?? "",
  coverImage: s.coverImage,
  priceNote: s.priceNote ?? "",
  isActive: s.isActive,
});

export default function ServicesSection({
  toast,
  confirm,
  newNonce,
  onCountsChanged,
  intent,
}: SectionProps) {
  useLang(); // redraw in the other language when it is switched
  const [items, setItems] = useState<Service[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);
  const { draft, setDraft, open: openDraft, dirty } = useDraft<Draft>();
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<{ titleAr?: string; slug?: string }>({});

  useUnsavedChanges(dirty);

  const openEditor = (d: Draft | null) => {
    setErrors({});
    openDraft(d);
  };

  const closeEditor = async () => {
    if (dirty && !(await confirmDiscard(confirm))) return;
    openEditor(null);
  };

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    rpc.services
      .list<{ items: Service[] }>()
      .then((r) => {
        if (!cancelled) setItems(r.items);
      })
      .catch((e) => {
        if (!cancelled) {
          setError(e instanceof RpcError ? e.message : t("تعذّر تحميل الخدمات.", "Could not load services."));
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tick]);

  /* The header's "خدمة جديدة" button lives in the shell and only bumps a
     counter shared by every section. What marks a press is the counter moving
     off the value this section saw when it mounted — comparing against zero
     instead would open an empty editor merely because "مقال جديد" had been
     pressed somewhere else before the operator walked over here. */
  const nonceAtMount = useRef(newNonce);
  useEffect(() => {
    if (newNonce !== nonceAtMount.current) {
      nonceAtMount.current = newNonce;
      setErrors({});
      openDraft(blankDraft());
    }
  }, [newNonce, openDraft]);

  // "open:<id>" from the dashboard or the quick search, once the list is in.
  const intentRef = useRef(intent);
  useEffect(() => {
    const i = intentRef.current;
    if (!i || loading) return;
    intentRef.current = null;
    if (!i.startsWith("open:")) return;
    const hit = items.find((x) => x.id === Number(i.slice(5)));
    if (hit) openEditor(draftOf(hit));
  }, [loading, items]);

  const patch = (p: Partial<Draft>) => {
    setDraft((d) => (d ? { ...d, ...p } : d));
    // An error goes away as soon as she touches the field it was about.
    setErrors((e) => {
      const next = { ...e };
      for (const k of Object.keys(p)) delete next[k as keyof typeof next];
      return next;
    });
  };

  const saveOrder = async (ids: number[]) => {
    const before = items;
    const byId = new Map(items.map((s) => [s.id, s]));
    setItems(ids.map((id) => byId.get(id)).filter((s): s is Service => !!s));
    try {
      await rpc.services.reorder<{ ok: boolean }>({ ids });
      toast(t("تم حفظ ترتيب الخدمات ✓", "Service order saved ✓"));
      onCountsChanged();
    } catch (e) {
      setItems(before);
      toast(e instanceof RpcError ? e.message : t("تعذّر حفظ الترتيب.", "Could not save the order."), "bad");
    }
  };

  const setActive = async (s: Service, on: boolean) => {
    setItems((list) => list.map((x) => (x.id === s.id ? { ...x, isActive: on } : x)));
    try {
      // The router factory names this input "isVisible" for every collection,
      // including this one, where the column is actually "isActive".
      await rpc.services.setVisible<Service>({ id: s.id, isVisible: on });
      toast(
        on
          ? t("الخدمة تظهر على الموقع ✓", "The service now shows on the site ✓")
          : t("أُخفيت الخدمة عن الموقع ✓", "The service is now hidden from the site ✓")
      );
      onCountsChanged();
    } catch (e) {
      setItems((list) => list.map((x) => (x.id === s.id ? { ...x, isActive: !on } : x)));
      toast(
        e instanceof RpcError ? e.message : t("تعذّر تغيير حالة الخدمة.", "Could not change the service's status."),
        "bad"
      );
    }
  };

  const remove = async (s: Service) => {
    const ok = await confirm(
      t(
        `سيُحذف «${s.titleAr}» نهائيًا. هل تريدين المتابعة؟`,
        `“${s.titleAr}” will be deleted permanently. Do you want to continue?`
      ),
      {
        confirmLabel: t("احذفي الخدمة", "Delete service"),
      }
    );
    if (!ok) return;
    try {
      await rpc.services.delete<{ ok: boolean }>({ id: s.id });
      setItems((list) => list.filter((x) => x.id !== s.id));
      toast(t("تم حذف الخدمة ✓", "Service deleted ✓"));
      onCountsChanged();
    } catch (e) {
      toast(e instanceof RpcError ? e.message : t("تعذّر حذف الخدمة.", "Could not delete the service."), "bad");
    }
  };

  const save = async () => {
    if (!draft) return;
    const titleAr = draft.titleAr.trim();
    const slug = draft.slug.trim().toLowerCase();
    const found: { titleAr?: string; slug?: string } = {};
    if (!titleAr) found.titleAr = t("اكتبي عنوان الخدمة بالعربية.", "Write the service title in Arabic.");
    if (!slug) found.slug = t("اختاري الصفحة التي تفتحها البطاقة.", "Choose the page the card opens.");
    else if (!/^[a-z0-9-]+$/.test(slug)) {
      found.slug = t(
        "المعرّف يُكتب بحروف لاتينية صغيرة وأرقام وشرطات فقط.",
        "The slug can only use lowercase Latin letters, numbers and hyphens."
      );
    } else {
      /* The column is UNIQUE. Caught here, the operator reads why in her own
         language; left to Postgres, she reads its English constraint text instead. */
      const clash = items.find((x) => x.slug === slug && x.id !== draft.id);
      if (clash) {
        found.slug = t(
          `هذه الصفحة مرتبطة ببطاقة «${clash.titleAr}». اختاري صفحة أخرى.`,
          `This page is already linked to the “${clash.titleAr}” card. Choose another page.`
        );
      }
    }
    if (found.titleAr || found.slug) {
      setErrors(found);
      focusFirstError();
      return;
    }

    const payload = {
      slug,
      titleAr,
      titleEn: draft.titleEn.trim() || null,
      summaryAr: draft.summaryAr.trim() || null,
      summaryEn: draft.summaryEn.trim() || null,
      coverImage: draft.coverImage || null,
      priceNote: draft.priceNote.trim() || null,
      isActive: draft.isActive,
    };

    setSaving(true);
    try {
      if (draft.id === null) {
        await rpc.services.create<Service>(payload);
        toast(t("تمت إضافة الخدمة ✓", "Service added ✓"));
      } else {
        await rpc.services.update<Service>({ id: draft.id, ...payload });
        toast(t("حُفظت الخدمة ✓", "Service saved ✓"));
      }
      openEditor(null);
      setTick((n) => n + 1);
      onCountsChanged();
    } catch (e) {
      toast(e instanceof RpcError ? e.message : t("تعذّر حفظ الخدمة.", "Could not save the service."), "bad");
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <div className="adm-panel">
        <div className="adm-panel-head">
          <h2>{t("بطاقات الخدمات", "Service cards")}</h2>
          <span className="adm-panel-title">
            {t("الترتيب هنا هو ترتيب الظهور", "The order here is the order they appear in")}
          </span>
        </div>

        <p className="adm-note">
          {t(
            "كل بطاقة تفتح صفحة خدمة على الموقع، ويحدّد المعرّف أيّ صفحة تفتحها. اسحبي البطاقات لتغيير ترتيبها على الصفحة الرئيسية — يُحفظ الترتيب فور تغييره.",
            "Each card opens a service page on the site, and its slug decides which page. Drag the cards to change their order on the home page — the order is saved as soon as you change it."
          )}
        </p>

        {loading ? (
          <Loading label={t("جارٍ تحميل الخدمات…", "Loading services…")} />
        ) : error ? (
          <LoadError message={error} onRetry={() => setTick((n) => n + 1)} />
        ) : items.length ? (
          <DragList
            items={items}
            onReorder={saveOrder}
            renderItem={(s) => (
              <div className="adm-dragrow-inner">
                <div className="adm-item-main">
                  <button
                    type="button"
                    className="adm-item-open adm-item-title"
                    dir="auto"
                    onClick={() => openEditor(draftOf(s))}
                  >
                    {s.titleAr}
                  </button>
                  <p className="adm-item-sub" dir="auto">
                    {s.summaryAr || t("بلا ملخّص بعد", "No summary yet")}
                  </p>
                  <span className="adm-item-meta">
                    <span className="adm-chip" dir="ltr">
                      /{s.slug}
                    </span>
                    {!ROUTES.some((r) => r.slug === s.slug) && (
                      <span className="adm-chip new">{t("لا صفحة بهذا المعرّف", "No page with this slug")}</span>
                    )}
                    {s.priceNote && <span dir="auto">{s.priceNote}</span>}
                    {!s.isActive && <span>{t("مخفيّة", "Hidden")}</span>}
                  </span>
                </div>
                <div className="adm-item-actions">
                  <Toggle
                    checked={s.isActive}
                    onChange={(v) => setActive(s, v)}
                    label={t(`إظهار ${s.titleAr} على الموقع`, `Show ${s.titleAr} on the site`)}
                  />
                  <button
                    type="button"
                    className="adm-link"
                    onClick={() => openEditor(draftOf(s))}
                    aria-label={t(`تحرير ${s.titleAr}`, `Edit ${s.titleAr}`)}
                  >
                    {t("تحرير", "Edit")}
                  </button>
                  <button
                    type="button"
                    className="adm-link adm-danger"
                    onClick={() => remove(s)}
                    aria-label={t(`حذف ${s.titleAr}`, `Delete ${s.titleAr}`)}
                  >
                    {t("حذف", "Delete")}
                  </button>
                </div>
              </div>
            )}
          />
        ) : (
          <EmptyState
            title={t("لا توجد خدمات بعد", "No services yet")}
            body={t(
              "الخدمات هي البطاقات الثلاث على الصفحة الرئيسية: خدمات LinkedIn، كتابة المقالات، وسيناريو الفيديو. أضيفي أول بطاقة واختاري لها المعرّف الذي يوافق صفحتها.",
              "Services are the three cards on the home page: LinkedIn services, article writing and video scripts. Add the first card and choose the slug that matches its page."
            )}
            actionLabel={t("أضيفي خدمة", "Add a service")}
            onAction={() => openEditor(blankDraft())}
          />
        )}
      </div>

      {draft && (
        <Dialog
          open
          onClose={() => void closeEditor()}
          title={draft.id === null ? t("خدمة جديدة", "New service") : t("تحرير الخدمة", "Edit service")}
          subtitle={t(
            "العنوان والملخّص يظهران على البطاقة، ونصّ الصفحة يظهر داخل صفحة الخدمة.",
            "The title and summary show on the card; the page text shows inside the service page."
          )}
          width={780}
          footer={
            <>
              <button className="btn btn-gold" onClick={save} disabled={saving}>
                {saving ? t("جارٍ الحفظ…", "Saving…") : t("حفظ", "Save")}
              </button>
              <button className="adm-link" onClick={() => void closeEditor()} disabled={saving}>
                {t("إلغاء", "Cancel")}
              </button>
              {dirty && (
                <span className="adm-saved" style={{ marginInlineStart: "auto" }}>
                  {t("تعديلات لم تُحفظ بعد", "Unsaved changes")}
                </span>
              )}
            </>
          }
        >
          <BilingualField
            label={t("عنوان الخدمة", "Service title")}
            required
            error={errors.titleAr}
            valueAr={draft.titleAr}
            valueEn={draft.titleEn}
            onAr={(v) => patch({ titleAr: v })}
            onEn={(v) => patch({ titleEn: v })}
          />

          <BilingualField
            label={t("الملخّص", "Summary")}
            multiline
            rows={3}
            hint={t(
              "سطران على الأكثر — هذا ما يُقرأ على البطاقة نفسها.",
              "Two lines at most — this is what is read on the card itself."
            )}
            valueAr={draft.summaryAr}
            valueEn={draft.summaryEn}
            onAr={(v) => patch({ summaryAr: v })}
            onEn={(v) => patch({ summaryEn: v })}
          />

          {/* «نصّ الصفحة» stood here: a Markdown box asking for `##` and `**`,
              writing to a column the published site never reads. The words on
              /linkedin, /articles and /scripts come from «نصوص الصفحات». */}
          <p className="adm-note">
            {t(
              "هذه البطاقة هي ما يظهر على الصفحة الرئيسية. نصّ صفحة الخدمة نفسها يُحرَّر من «نصوص الصفحات».",
              "This card is what shows on the home page. The text of the service page itself is edited in “Page text”."
            )}
          </p>

          <ImageField
            label={t("صورة البطاقة", "Card image")}
            value={draft.coverImage}
            onChange={(url) => patch({ coverImage: url })}
            onError={(m) => toast(m, "bad")}
            hint={t(
              "صورة عريضة تظهر أعلى البطاقة. اتركيها فارغة لتبقى البطاقة بأيقونتها الحالية.",
              "A wide image shown at the top of the card. Leave it empty to keep the card's current icon."
            )}
          />

          <div className="adm-grid-2">
            <Field
              label={t("الصفحة التي تفتحها البطاقة", "Page the card opens")}
              required
              error={errors.slug}
              hint={
                draft.slug
                  ? `${SITE_URL}/${draft.slug}/`
                  : t("اختاري إحدى صفحات الخدمات الثلاث.", "Choose one of the three service pages.")
              }
            >
              <select value={draft.slug} onChange={(e) => patch({ slug: e.target.value })}>
                <option value="">{t("— اختاري صفحة —", "— Choose a page —")}</option>
                {ROUTES.map((r) => (
                  <option key={r.slug} value={r.slug}>
                    {t(r.labelAr, r.labelEn)}
                  </option>
                ))}
                {/* A row already pointing somewhere else keeps showing it,
                    rather than silently snapping to the first choice. */}
                {draft.slug && !ROUTES.some((r) => r.slug === draft.slug) && (
                  <option value={draft.slug}>{draft.slug}</option>
                )}
              </select>
            </Field>

            <Field
              label={t("ملاحظة السعر", "Price note")}
              hint={t(
                "سطر قصير يظهر أسفل البطاقة، مثل «تبدأ من 500 ر.س». اتركيه فارغًا لإخفائه.",
                "A short line shown under the card, such as “From 500 SAR”. Leave it empty to hide it."
              )}
            >
              <input
                dir="rtl"
                value={draft.priceNote}
                onChange={(e) => patch({ priceNote: e.target.value })}
              />
            </Field>
          </div>

          <div className="adm-field">
            <span className="adm-field-label">{t("الظهور على الموقع", "Visibility on the site")}</span>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <Toggle
                checked={draft.isActive}
                onChange={(v) => patch({ isActive: v })}
                label={t("إظهار الخدمة على الموقع", "Show the service on the site")}
              />
              <span className="adm-muted">
                {draft.isActive
                  ? t("ظاهرة على الصفحة الرئيسية", "Shown on the home page")
                  : t("مخفيّة عن الزوّار", "Hidden from visitors")}
              </span>
            </div>
          </div>
        </Dialog>
      )}
    </>
  );
}
