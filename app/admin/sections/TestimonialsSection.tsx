"use client";

import { useEffect, useRef, useState } from "react";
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
import { fmtDate, plural, t, useLang } from "../i18n";

type Testimonial = {
  id: number;
  quoteAr: string;
  quoteEn: string | null;
  authorName: string;
  authorTitleAr: string | null;
  authorTitleEn: string | null;
  company: string | null;
  authorPhoto: string | null;
  sourceUrl: string | null;
  displayOrder: number;
  isVisible: boolean;
  /** Sent through the recommendation link and not yet seen by her. */
  pendingReview: boolean;
  submitterEmail: string | null;
  submittedAt: string | null;
};

type Draft = {
  id: number | null;
  quoteAr: string;
  quoteEn: string;
  authorName: string;
  authorTitleAr: string;
  authorTitleEn: string;
  company: string;
  authorPhoto: string | null;
  sourceUrl: string;
  isVisible: boolean;
  pending: boolean;
  submitterEmail: string | null;
};

const blankDraft = (): Draft => ({
  id: null,
  quoteAr: "",
  quoteEn: "",
  authorName: "",
  authorTitleAr: "",
  authorTitleEn: "",
  company: "",
  authorPhoto: null,
  sourceUrl: "",
  isVisible: true,
  pending: false,
  submitterEmail: null,
});

const draftOf = (item: Testimonial): Draft => ({
  id: item.id,
  quoteAr: item.quoteAr,
  quoteEn: item.quoteEn ?? "",
  authorName: item.authorName,
  authorTitleAr: item.authorTitleAr ?? "",
  authorTitleEn: item.authorTitleEn ?? "",
  company: item.company ?? "",
  authorPhoto: item.authorPhoto,
  sourceUrl: item.sourceUrl ?? "",
  isVisible: item.isVisible,
  pending: item.pendingReview,
  submitterEmail: item.submitterEmail,
});

/** The day it arrived, in the dashboard's language. */
function when(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return fmtDate(d, { dateStyle: "long" });
}

/* What she sends along with the link. Neutral wording: it goes to men and
   women alike, and Arabic has no gender-free "you" — so it avoids addressing
   the reader's verb forms at all.
   Arabic in both dashboard languages on purpose: it is a message to her
   clients, and the page it links to (/recommend/) is Arabic only. */
const inviteMessage = (url: string) =>
  `مرحبًا،\n\nيسعدني جدًا أن أقرأ رأيك في تجربة العمل معي. كتابة التوصية تأخذ دقيقتين، وستظهر على موقعي باسمك ومسمّاك الوظيفي:\n\n${url}\n\nشكرًا من القلب،\nرحيق`;

/** A stored link is only safe to render as an anchor when it carries its own
 *  scheme; "linkedin.com/in/x" would resolve against /admin and go nowhere. */
function absoluteUrl(u: string | null): string | null {
  return u && /^https?:\/\//i.test(u) ? u : null;
}

/** "مديرة تسويق · شركة كذا" — whichever halves exist. */
function byline(item: Testimonial): string {
  return [item.authorTitleAr, item.company].filter(Boolean).join(" · ");
}

export default function TestimonialsSection({
  toast,
  confirm,
  newNonce,
  onCountsChanged,
  intent,
}: SectionProps) {
  useLang(); // redraw in the other language when it is switched
  const [items, setItems] = useState<Testimonial[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);
  const { draft, setDraft, open: openDraft, dirty } = useDraft<Draft>();
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<{ quoteAr?: string; authorName?: string; sourceUrl?: string }>(
    {}
  );
  const [inviteUrl, setInviteUrl] = useState("");
  const [manualCopy, setManualCopy] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);

  useUnsavedChanges(dirty);

  const openEditor = (d: Draft | null) => {
    setErrors({});
    openDraft(d);
  };

  const closeEditor = async () => {
    if (dirty && !(await confirmDiscard(confirm))) return;
    openEditor(null);
  };

  const pending = items.filter((x) => x.pendingReview);
  const live = items.filter((x) => !x.pendingReview);

  useEffect(() => {
    rpc.recommendations
      .invite<{ url: string }>()
      .then((r) => setInviteUrl(r.url))
      .catch(() => {
        /* the list below still works without the link */
      });
  }, []);

  const copy = async (text: string, done: string) => {
    try {
      if (!navigator.clipboard) throw new Error("no clipboard");
      await navigator.clipboard.writeText(text);
      toast(done);
    } catch {
      setManualCopy(true);
      toast(
        t(
          "تعذّر النسخ تلقائيًا — انسخي الرابط من الحقل الظاهر.",
          "Could not copy automatically — copy the link from the field shown."
        ),
        "bad"
      );
    }
  };

  const approve = async (item: Testimonial) => {
    setBusyId(item.id);
    try {
      await rpc.recommendations.approve<{ ok: boolean }>({ id: item.id });
      toast(
        t(
          `توصية ${item.authorName} على الموقع الآن ✓`,
          `${item.authorName}'s testimonial is now on the site ✓`
        )
      );
      setTick((n) => n + 1);
      onCountsChanged();
    } catch (e) {
      toast(e instanceof RpcError ? e.message : t("تعذّر نشر التوصية.", "Could not publish the testimonial."), "bad");
    } finally {
      setBusyId(null);
    }
  };

  const reject = async (item: Testimonial) => {
    const ok = await confirm(
      t(
        `ستُحذف توصية ${item.authorName} والصورة المرفقة بها، ولن تظهر على الموقع. هل تريدين المتابعة؟`,
        `${item.authorName}'s testimonial and the photo sent with it will be deleted, and it will not appear on the site. Do you want to continue?`
      ),
      { confirmLabel: t("احذفيها", "Delete it") }
    );
    if (!ok) return;
    setBusyId(item.id);
    try {
      await rpc.recommendations.reject<{ ok: boolean }>({ id: item.id });
      setItems((list) => list.filter((x) => x.id !== item.id));
      toast(t("حُذفت التوصية ✓", "Testimonial deleted ✓"));
      onCountsChanged();
    } catch (e) {
      toast(e instanceof RpcError ? e.message : t("تعذّر حذف التوصية.", "Could not delete the testimonial."), "bad");
    } finally {
      setBusyId(null);
    }
  };

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    rpc.testimonials
      .list<{ items: Testimonial[] }>()
      .then((r) => {
        if (!cancelled) setItems(r.items);
      })
      .catch((e) => {
        if (!cancelled) {
          setError(e instanceof RpcError ? e.message : t("تعذّر تحميل التوصيات.", "Could not load testimonials."));
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tick]);

  /* The header's "توصية جديدة" button lives in the shell and only bumps a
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
    setErrors((e) => {
      const next = { ...e };
      for (const k of Object.keys(p)) delete next[k as keyof typeof next];
      return next;
    });
  };

  const saveOrder = async (ids: number[]) => {
    const before = items;
    const byId = new Map(items.map((x) => [x.id, x]));
    // Only the published ones are dragged; the waiting ones keep their place.
    setItems([
      ...ids.map((id) => byId.get(id)).filter((x): x is Testimonial => !!x),
      ...items.filter((x) => x.pendingReview),
    ]);
    try {
      await rpc.testimonials.reorder<{ ok: boolean }>({ ids });
      toast(t("تم حفظ ترتيب التوصيات ✓", "Testimonial order saved ✓"));
      onCountsChanged();
    } catch (e) {
      setItems(before);
      toast(e instanceof RpcError ? e.message : t("تعذّر حفظ الترتيب.", "Could not save the order."), "bad");
    }
  };

  const setVisible = async (item: Testimonial, on: boolean) => {
    setItems((list) => list.map((x) => (x.id === item.id ? { ...x, isVisible: on } : x)));
    try {
      await rpc.testimonials.setVisible<Testimonial>({ id: item.id, isVisible: on });
      toast(
        on
          ? t("التوصية تظهر على الموقع ✓", "The testimonial now shows on the site ✓")
          : t("أُخفيت التوصية عن الموقع ✓", "The testimonial is now hidden from the site ✓")
      );
      onCountsChanged();
    } catch (e) {
      setItems((list) => list.map((x) => (x.id === item.id ? { ...x, isVisible: !on } : x)));
      toast(
        e instanceof RpcError
          ? e.message
          : t("تعذّر تغيير حالة التوصية.", "Could not change the testimonial's status."),
        "bad"
      );
    }
  };

  const remove = async (item: Testimonial) => {
    const ok = await confirm(
      t(
        `ستُحذف توصية ${item.authorName} نهائيًا. هل تريدين المتابعة؟`,
        `${item.authorName}'s testimonial will be deleted permanently. Do you want to continue?`
      ),
      {
        confirmLabel: t("احذفي التوصية", "Delete testimonial"),
      }
    );
    if (!ok) return;
    try {
      await rpc.testimonials.delete<{ ok: boolean }>({ id: item.id });
      setItems((list) => list.filter((x) => x.id !== item.id));
      toast(t("تم حذف التوصية ✓", "Testimonial deleted ✓"));
      onCountsChanged();
    } catch (e) {
      toast(e instanceof RpcError ? e.message : t("تعذّر حذف التوصية.", "Could not delete the testimonial."), "bad");
    }
  };

  const save = async (publishAfter = false) => {
    if (!draft) return;
    const quoteAr = draft.quoteAr.trim();
    const authorName = draft.authorName.trim();
    const sourceUrl = draft.sourceUrl.trim();
    const found: typeof errors = {};
    if (!quoteAr) found.quoteAr = t("اكتبي نصّ التوصية بالعربية.", "Write the testimonial text in Arabic.");
    if (!authorName) found.authorName = t("اكتبي اسم صاحب التوصية.", "Enter the author's name.");
    if (sourceUrl && !/^https?:\/\//i.test(sourceUrl)) {
      found.sourceUrl = t(
        "الرابط يبدأ بـ https:// — انسخيه كاملًا من شريط المتصفح.",
        "The link starts with https:// — copy it in full from the browser's address bar."
      );
    }
    if (Object.keys(found).length) {
      setErrors(found);
      focusFirstError();
      return;
    }

    const payload = {
      quoteAr,
      quoteEn: draft.quoteEn.trim() || null,
      authorName,
      authorTitleAr: draft.authorTitleAr.trim() || null,
      authorTitleEn: draft.authorTitleEn.trim() || null,
      company: draft.company.trim() || null,
      authorPhoto: draft.authorPhoto || null,
      sourceUrl: sourceUrl || null,
      isVisible: draft.isVisible,
    };

    setSaving(true);
    try {
      if (draft.id === null) {
        await rpc.testimonials.create<Testimonial>(payload);
        toast(t("تمت إضافة التوصية ✓", "Testimonial added ✓"));
      } else if (draft.pending) {
        // Visibility is the approval's to set, not the editor's.
        const { isVisible: _ignored, ...edits } = payload;
        await rpc.testimonials.update<Testimonial>({ id: draft.id, ...edits });
        if (publishAfter) {
          await rpc.recommendations.approve<{ ok: boolean }>({ id: draft.id });
          toast(t(`توصية ${authorName} على الموقع الآن ✓`, `${authorName}'s testimonial is now on the site ✓`));
        } else {
          toast(
            t(
              "حُفظت التعديلات — التوصية ما زالت بانتظار نشرك ✓",
              "Changes saved — the testimonial is still waiting for you to publish it ✓"
            )
          );
        }
      } else {
        await rpc.testimonials.update<Testimonial>({ id: draft.id, ...payload });
        toast(t("حُفظت التوصية ✓", "Testimonial saved ✓"));
      }
      openEditor(null);
      setTick((n) => n + 1);
      onCountsChanged();
    } catch (e) {
      toast(e instanceof RpcError ? e.message : t("تعذّر حفظ التوصية.", "Could not save the testimonial."), "bad");
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <div className="adm-panel">
        <div className="adm-panel-head">
          <h2>{t("اطلبي توصية", "Ask for a testimonial")}</h2>
          <span className="adm-panel-title">{t("رابط واحد لكل من تريدين", "One link for anyone you like")}</span>
        </div>
        <p className="adm-note">
          {t(
            "أرسلي هذا الرابط لعملائك. يكتب كلٌّ منهم اسمه ومسمّاه الوظيفي وتوصيته وبريده، ويرفع صورته إن أراد — وتصلك هنا لتراجعيها. لا يظهر شيء على الموقع قبل أن تنشريه أنتِ.",
            "Send this link to your clients. Each of them writes their name, job title, testimonial and email, and can upload a photo — it reaches you here for review. Nothing appears on the site until you publish it."
          )}
        </p>
        {inviteUrl ? (
          <>
            <div className="adm-invite">
              <input
                dir="ltr"
                readOnly
                value={inviteUrl}
                aria-label={t("رابط طلب التوصية", "Testimonial request link")}
                onFocus={(e) => e.currentTarget.select()}
                className={manualCopy ? "manual" : undefined}
              />
              <button className="btn btn-gold" onClick={() => copy(inviteUrl, t("نُسخ الرابط ✓", "Link copied ✓"))}>
                {t("انسخي الرابط", "Copy link")}
              </button>
            </div>
            <div className="adm-invite-more">
              <button
                className="adm-link"
                onClick={() =>
                  copy(inviteMessage(inviteUrl), t("نُسخت الرسالة مع الرابط ✓", "Message and link copied ✓"))
                }
              >
                {t("انسخي رسالة جاهزة مع الرابط", "Copy a ready-made Arabic message with the link")}
              </button>
              <a className="adm-link" href={inviteUrl} target="_blank" rel="noopener noreferrer">
                {t("افتحي الصفحة كما يراها العميل", "Open the page as your client sees it")}
              </a>
            </div>
          </>
        ) : (
          <Loading label={t("جارٍ تجهيز الرابط…", "Preparing the link…")} />
        )}
      </div>

      {pending.length > 0 && (
        <div className="adm-panel adm-panel-pending">
          <div className="adm-panel-head">
            <h2>{t("بانتظار مراجعتك", "Waiting for your review")}</h2>
            <span className="adm-panel-title">
              {plural(
                pending.length,
                {
                  one: "توصية واحدة وصلت عبر الرابط",
                  two: "# توصيات وصلت عبر الرابط",
                  few: "# توصيات وصلت عبر الرابط",
                  many: "# توصيات وصلت عبر الرابط",
                },
                { one: "1 testimonial arrived through the link", other: "# testimonials arrived through the link" }
              )}
            </span>
          </div>
          <div className="adm-list">
            {pending.map((item) => (
              <article key={item.id} className="adm-rec">
                <header className="adm-rec-head">
                  {item.authorPhoto ? (
                    <img className="adm-rec-photo" src={item.authorPhoto} alt="" />
                  ) : (
                    <span className="adm-rec-photo empty" aria-hidden>
                      {item.authorName.trim().charAt(0)}
                    </span>
                  )}
                  <div className="adm-item-main">
                    <p className="adm-item-title">{item.authorName}</p>
                    <span className="adm-item-meta">
                      {byline(item) && <span dir="auto">{byline(item)}</span>}
                      {item.submitterEmail && (
                        <a className="adm-link" dir="ltr" href={`mailto:${item.submitterEmail}`}>
                          {item.submitterEmail}
                        </a>
                      )}
                      {item.submittedAt && <span>{when(item.submittedAt)}</span>}
                    </span>
                  </div>
                </header>
                <p className="adm-rec-quote" dir="auto">
                  {item.quoteAr}
                </p>
                <div className="adm-rec-actions">
                  <button
                    className="btn btn-gold"
                    onClick={() => approve(item)}
                    disabled={busyId === item.id}
                  >
                    {t("انشريها على الموقع", "Publish to site")}
                  </button>
                  <button
                    className="adm-link"
                    onClick={() => openEditor(draftOf(item))}
                    disabled={busyId === item.id}
                  >
                    {t("عدّليها أولًا", "Edit it first")}
                  </button>
                  <button
                    className="adm-link adm-link-danger"
                    onClick={() => reject(item)}
                    disabled={busyId === item.id}
                  >
                    {t("احذفيها", "Delete it")}
                  </button>
                </div>
              </article>
            ))}
          </div>
        </div>
      )}

      <div className="adm-panel">
        <div className="adm-panel-head">
          <h2>{t("توصيات العملاء", "Client testimonials")}</h2>
          <span className="adm-panel-title">
            {t("الترتيب هنا هو ترتيب الظهور", "The order here is the order they appear in")}
          </span>
        </div>

        <p className="adm-note">
          {t(
            "اسحبي التوصيات لتغيير ترتيبها على الموقع — يُحفظ الترتيب فور تغييره. ضعي أقوى توصية أولًا؛ هي التي يقرأها أغلب الزوّار. أي تغيير هنا يظهر على الموقع خلال دقيقة، دون زر النشر.",
            "Drag the testimonials to change their order on the site — the order is saved as soon as you change it. Put the strongest testimonial first; it is the one most visitors read. Any change here shows on the site within a minute, without the Publish button."
          )}
        </p>

        {loading ? (
          <Loading label={t("جارٍ تحميل التوصيات…", "Loading testimonials…")} />
        ) : error ? (
          <LoadError message={error} onRetry={() => setTick((n) => n + 1)} />
        ) : live.length ? (
          <DragList
            items={live}
            onReorder={saveOrder}
            renderItem={(item) => (
              <div className="adm-dragrow-inner">
                <div className="adm-item-main">
                  <button
                    type="button"
                    className="adm-item-open adm-item-title"
                    onClick={() => openEditor(draftOf(item))}
                  >
                    {item.authorName}
                  </button>
                  <span className="adm-item-meta">
                    {byline(item) ? (
                      <span dir="auto">{byline(item)}</span>
                    ) : (
                      <span>{t("بلا مسمّى وظيفي", "No job title")}</span>
                    )}
                    {absoluteUrl(item.sourceUrl) && (
                      <a
                        className="adm-link"
                        href={absoluteUrl(item.sourceUrl) as string}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {t("المصدر على LinkedIn", "Source on LinkedIn")}
                      </a>
                    )}
                    {!item.isVisible && <span>{t("مخفيّة", "Hidden")}</span>}
                  </span>
                  <p className="adm-item-sub" dir="auto">
                    {item.quoteAr}
                  </p>
                </div>
                <div className="adm-item-actions">
                  <Toggle
                    checked={item.isVisible}
                    onChange={(v) => setVisible(item, v)}
                    label={t(
                      `إظهار توصية ${item.authorName} على الموقع`,
                      `Show ${item.authorName}'s testimonial on the site`
                    )}
                  />
                  <button
                    type="button"
                    className="adm-link"
                    onClick={() => openEditor(draftOf(item))}
                    aria-label={t(`تحرير توصية ${item.authorName}`, `Edit ${item.authorName}'s testimonial`)}
                  >
                    {t("تحرير", "Edit")}
                  </button>
                  <button
                    type="button"
                    className="adm-link adm-danger"
                    onClick={() => remove(item)}
                    aria-label={t(`حذف توصية ${item.authorName}`, `Delete ${item.authorName}'s testimonial`)}
                  >
                    {t("حذف", "Delete")}
                  </button>
                </div>
              </div>
            )}
          />
        ) : (
          <EmptyState
            title={t("لا توجد توصيات بعد", "No testimonials yet")}
            body={t(
              "أرسلي رابط التوصيات أعلاه لعملائك، أو انسخي ما كتبوه عنك على LinkedIn وأضيفيه هنا باسم صاحبه ومسمّاه الوظيفي. التوصيات تظهر على الموقع بالترتيب الذي تضعينه.",
              "Send the testimonial link above to your clients, or copy what they wrote about you on LinkedIn and add it here with the author's name and job title. Testimonials appear on the site in the order you set."
            )}
            actionLabel={t("أضيفي توصية", "Add a testimonial")}
            onAction={() => openEditor(blankDraft())}
          />
        )}
      </div>

      {draft && (
        <Dialog
          open
          onClose={() => void closeEditor()}
          title={
            draft.id === null
              ? t("توصية جديدة", "New testimonial")
              : draft.pending
                ? t("مراجعة التوصية", "Review testimonial")
                : t("تحرير التوصية", "Edit testimonial")
          }
          subtitle={
            draft.pending
              ? t(
                  "صحّحي خطأً إملائيًا إن وُجد، لكن اتركي الكلام كلامه — التوصية باسمه.",
                  "Fix a typo if there is one, but leave the words as they wrote them — the testimonial carries their name."
                )
              : t(
                  "انقلي كلام صاحب التوصية كما كتبه، دون تحسينه.",
                  "Copy the author's words as they wrote them, without improving them."
                )
          }
          width={780}
          footer={
            draft.pending ? (
              <>
                <button className="btn btn-gold" onClick={() => save(true)} disabled={saving}>
                  {saving ? t("جارٍ الحفظ…", "Saving…") : t("احفظي وانشريها", "Save and publish")}
                </button>
                <button className="adm-link" onClick={() => save(false)} disabled={saving}>
                  {t("احفظي دون نشر", "Save without publishing")}
                </button>
                <button className="adm-link" onClick={() => void closeEditor()} disabled={saving}>
                  {t("إلغاء", "Cancel")}
                </button>
              </>
            ) : (
            <>
              <button className="btn btn-gold" onClick={() => save()} disabled={saving}>
                {saving ? t("جارٍ الحفظ…", "Saving…") : t("حفظ", "Save")}
              </button>
              <button className="adm-link" onClick={() => void closeEditor()} disabled={saving}>
                {t("إلغاء", "Cancel")}
              </button>
            </>
            )
          }
        >
          {draft.pending && draft.submitterEmail && (
            <p className="adm-note">
              {t("أرسلها", "Sent by")}{" "}
              <a className="adm-link" dir="ltr" href={`mailto:${draft.submitterEmail}`}>
                {draft.submitterEmail}
              </a>{" "}
              {t("— البريد لا يظهر على الموقع.", "— the email is not shown on the site.")}
            </p>
          )}
          <BilingualField
            label={t("نصّ التوصية", "Testimonial text")}
            required
            error={errors.quoteAr}
            multiline
            rows={5}
            valueAr={draft.quoteAr}
            valueEn={draft.quoteEn}
            onAr={(v) => patch({ quoteAr: v })}
            onEn={(v) => patch({ quoteEn: v })}
          />

          <Field
            label={t("اسم صاحب التوصية", "Author's name")}
            required
            error={errors.authorName}
            hint={t(
              "اسم الشخص يُكتب كما يكتبه هو، ولا يُترجَم — بعض الأسماء بالحروف اللاتينية وبعضها بالعربية، وكلاهما صحيح هنا.",
              "Write the name the way the person writes it, without translating it — some names are in Latin letters and some in Arabic, and both are fine here."
            )}
          >
            <input
              dir="auto"
              value={draft.authorName}
              placeholder={t("مثال: Sarah Al-Otaibi أو سارة العتيبي", "e.g. Sarah Al-Otaibi or سارة العتيبي")}
              onChange={(e) => patch({ authorName: e.target.value })}
            />
          </Field>

          <BilingualField
            label={t("المسمّى الوظيفي", "Job title")}
            valueAr={draft.authorTitleAr}
            valueEn={draft.authorTitleEn}
            onAr={(v) => patch({ authorTitleAr: v })}
            onEn={(v) => patch({ authorTitleEn: v })}
          />

          <Field
            label={t("الشركة", "Company")}
            hint={t("اسم جهة العمل كما هي معروفة، بلا ترجمة.", "The employer's name as it is known, without translating it.")}
          >
            <input
              dir="auto"
              value={draft.company}
              onChange={(e) => patch({ company: e.target.value })}
            />
          </Field>

          <ImageField
            label={t("الصورة الشخصية", "Profile photo")}
            value={draft.authorPhoto}
            onChange={(url) => patch({ authorPhoto: url })}
            onError={(m) => toast(m, "bad")}
            hint={t(
              "صورة مربّعة صغيرة. اتركيها فارغة وستظهر التوصية بالاسم وحده.",
              "A small square photo. Leave it empty and the testimonial shows with the name only."
            )}
          />

          <Field
            label={t("رابط التوصية الأصلية على LinkedIn", "Link to the original recommendation on LinkedIn")}
            error={errors.sourceUrl}
            hint={t(
              "يُستخدم للرجوع إلى المصدر عند الحاجة، ولا يظهر للزوّار.",
              "Used to go back to the source when needed. Visitors do not see it."
            )}
          >
            <input
              dir="ltr"
              type="url"
              value={draft.sourceUrl}
              placeholder="https://www.linkedin.com/in/…"
              onChange={(e) => patch({ sourceUrl: e.target.value })}
            />
          </Field>

          {!draft.pending && (
          <div className="adm-field">
            <span className="adm-field-label">{t("الظهور على الموقع", "Visibility on the site")}</span>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <Toggle
                checked={draft.isVisible}
                onChange={(v) => patch({ isVisible: v })}
                label={t("إظهار التوصية على الموقع", "Show the testimonial on the site")}
              />
              <span className="adm-muted">
                {draft.isVisible
                  ? t("ظاهرة للزوّار", "Visible to visitors")
                  : t("مخفيّة عن الزوّار", "Hidden from visitors")}
              </span>
            </div>
          </div>
          )}
        </Dialog>
      )}
    </>
  );
}
