"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { rpc, RpcError } from "../rpc";
import { linkedInToArticle } from "@/lib/linkedin";
import { Dialog, EmptyState, Field, Loading, Segmented, slugify } from "../ui";
import { LinkedInArchiveDialog, LinkedInPasteDialog } from "../LinkedInPaste";
import { fmtDate, t, useLang } from "../i18n";
import type { ConfirmFn } from "../types";

/* LinkedIn posts, waiting to become articles.
 *
 * Everything here exists because a server cannot read her LinkedIn. Fetching
 * the activity page answers HTTP 999 behind an auth wall, and the API scope
 * that returns a member's own posts (r_member_social) is granted to approved
 * partners only. So this screen is honest about being a paste box and a file
 * upload, and spends its effort on the part that IS worth automating: turning
 * a wall of LinkedIn plain text into a properly formatted draft. */

type Post = {
  id: number;
  postUrl: string | null;
  postedAt: string | null;
  text: string;
  source: "paste" | "archive";
  status: "new" | "converted" | "dismissed";
  articleId: number | null;
  /** Put away, but kept. Orthogonal to status — a converted post archives too. */
  archivedAt: string | null;
};

type Tab = "new" | "converted" | "archived";

/* Labels in both languages; t() picks one where the tabs are drawn. */
const TABS: { value: Tab; ar: string; en: string }[] = [
  { value: "new", ar: "بانتظارك", en: "Waiting" },
  { value: "converted", ar: "تحوّلت إلى مقالات", en: "Made into articles" },
  { value: "archived", ar: "المؤرشفة", en: "Archived" },
];

const isoDay = (v: string | null) => {
  if (!v) return "";
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? "" : fmtDate(d, { dateStyle: "long" });
};

export default function LinkedInInbox({
  toast,
  confirm,
  onConverted,
  onCountChanged,
}: {
  toast: (m: string, kind?: "ok" | "bad") => void;
  confirm: ConfirmFn;
  /** The queue's job ends at the draft; the blog list takes it from there. */
  onConverted: (articleId: number) => void;
  onCountChanged: (waiting: number) => void;
}) {
  useLang();
  const [tab, setTab] = useState<Tab>("new");
  const [items, setItems] = useState<Post[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");
  const [nonce, setNonce] = useState(0);
  const [busyId, setBusyId] = useState<number | null>(null);

  const [pasteOpen, setPasteOpen] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [convert, setConvert] = useState<{ post: Post; slug: string; title: string } | null>(null);

  const refresh = useCallback(() => setNonce((n) => n + 1), []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    rpc.linkedin
      .list<{ items: Post[]; counts: { new: number } }>({ status: tab })
      .then((r) => {
        if (cancelled) return;
        setItems(r.items);
        onCountChanged(r.counts.new);
        setErr("");
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setErr(e instanceof RpcError ? e.message : t("تعذّر تحميل منشورات LinkedIn.", "Could not load the LinkedIn posts."));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tab, nonce, onCountChanged]);

  /* Deleting used to be the only way to clear a row, and deleting also throws
     away the record that stops the same post arriving again. This puts it away
     instead, and takes it back out. */
  const setArchived = async (post: Post, archived: boolean) => {
    setBusyId(post.id);
    try {
      await rpc.linkedin.setArchived({ id: post.id, archived });
      toast(
        archived
          ? t("أُرشِف المنشور ✓", "Post archived ✓")
          : t("أُعيد من الأرشيف ✓", "Restored from the archive ✓")
      );
      refresh();
    } catch (e) {
      toast(e instanceof RpcError ? e.message : t("تعذّر تحديث المنشور.", "Could not update the post."), "bad");
    } finally {
      setBusyId(null);
    }
  };

  const remove = async (post: Post) => {
    const answer = await confirm(
      t(
        "حذف نهائي. لن يمنع شيء وصول المنشور نفسه مرة أخرى لاحقًا — الأرشفة تُبقيه وتُخفيه.",
        "This deletes it for good. Nothing will stop the same post from arriving again later — archiving keeps it and hides it."
      ),
      {
        confirmLabel: t("احذفيه نهائيًا", "Delete for good"),
        altLabel: t("أرشفيه بدل الحذف", "Archive it instead"),
        danger: true,
      }
    );
    // Only the button archives. Escape means she changed her mind, and must
    // leave the post exactly as it was.
    if (answer === "alt") {
      void setArchived(post, true);
      return;
    }
    if (!answer) return;
    setBusyId(post.id);
    try {
      await rpc.linkedin.remove({ id: post.id });
      refresh();
    } catch (e) {
      toast(e instanceof RpcError ? e.message : t("تعذّر الحذف.", "Could not delete it."), "bad");
    } finally {
      setBusyId(null);
    }
  };

  const openConvert = (post: Post) => {
    const draft = linkedInToArticle(post.text);
    setConvert({ post, slug: slugify(draft.titleAr), title: draft.titleAr });
  };

  return (
    <>
      <p className="adm-note">
        {t(
          "هذه قائمة انتظار، لا المدونة. المنشور الذي تلصقينه يصير مسودة في المدونة مباشرة؛ ما يصل إلى هنا هو ما استوردتِه من أرشيف LinkedIn، لتختاري منه ما يستحق أن يصير مقالًا. (LinkedIn لا يسمح لأي موقع بقراءة منشورات حساب شخصي تلقائيًا — الوصول محجوز لشركاء معتمدين.)",
          "This is a waiting list, not the blog. A post you paste becomes a draft in the blog straight away; what arrives here is what you imported from your LinkedIn archive, so you can pick the ones worth turning into articles. (LinkedIn does not let any site read a personal account’s posts automatically — that access is kept for approved partners.)"
        )}
      </p>

      <div className="adm-toolbar2">
        <Segmented<Tab>
          value={tab}
          options={TABS.map((o) => ({ value: o.value, label: t(o.ar, o.en) }))}
          onChange={setTab}
          ariaLabel={t("حالة منشورات LinkedIn", "LinkedIn post status")}
        />
        <button className="btn btn-gold" onClick={() => setPasteOpen(true)}>
          {t("ألصقي منشورًا", "Paste a post")}
        </button>
        {/* Was a section at the bottom of the paste dialog. Asked where the
            archive was, the honest answer was "inside another button". */}
        <button className="btn btn-ghost" onClick={() => setArchiveOpen(true)}>
          {t("استوردي أرشيف LinkedIn", "Import your LinkedIn archive")}
        </button>
      </div>

      {err && (
        <p className="adm-err" role="alert">
          {err}
        </p>
      )}

      {loading && !items.length ? (
        <Loading label={t("جارٍ تحميل المنشورات…", "Loading posts…")} />
      ) : !items.length ? (
        tab === "new" ? (
          <EmptyState
            title={t("لا منشورات بانتظارك", "No posts waiting")}
            body={t(
              "المنشور الذي تلصقينه يصير مسودة في المدونة فورًا، فلا يمر من هنا. تمتلئ هذه القائمة حين ترفعين أرشيف LinkedIn — منشوراتك القديمة كلها — لتختاري منها ما يصير مقالًا.",
              "A post you paste becomes a draft in the blog at once, so it never passes through here. This list fills up when you upload your LinkedIn archive — all your older posts — so you can pick the ones that become articles."
            )}
            actionLabel={t("استوردي أرشيف LinkedIn", "Import your LinkedIn archive")}
            onAction={() => setArchiveOpen(true)}
          />
        ) : (
          <EmptyState
            title={
              tab === "converted"
                ? t("لم يتحوّل أي منشور بعد", "No post has become an article yet")
                : t("الأرشيف فارغ", "The archive is empty")
            }
            body={
              tab === "converted"
                ? t(
                    "المنشورات التي تحوّلينها إلى مقالات تظهر هنا، مع رابط إلى المقال الذي صارت إليه.",
                    "Posts you turn into articles show here, with a link to the article each one became."
                  )
                : t(
                    "ما تؤرشفينه يبقى هنا بدل أن يُحذف — ويمكن إعادته إلى مكانه في أي وقت.",
                    "What you archive stays here instead of being deleted — and you can put it back at any time."
                  )
            }
            actionLabel={t("العودة إلى القائمة", "Back to the list")}
            onAction={() => setTab("new")}
          />
        )
      ) : (
        <div className="adm-list">
          {items.map((post) => {
            const draft = linkedInToArticle(post.text);
            return (
              <div className="adm-item adm-li-item" key={post.id}>
                <div className="adm-item-main">
                  <p className="adm-item-title" dir="auto">
                    {draft.titleAr || t("منشور بلا سطر أول", "Post with no first line")}
                  </p>
                  <p className="adm-li-text" dir="auto">
                    {post.text}
                  </p>
                  <div className="adm-item-meta">
                    {post.postedAt && <span>{isoDay(post.postedAt)}</span>}
                    <span>
                      {post.source === "archive" ? t("من الأرشيف", "From the archive") : t("ملصق", "Pasted")}
                    </span>
                    {draft.tags.length > 0 && (
                      <span>
                        {t(
                          `${draft.tags.length} وسمًا`,
                          draft.tags.length === 1 ? "1 tag" : `${draft.tags.length} tags`
                        )}
                      </span>
                    )}
                    {post.postUrl && (
                      <a href={post.postUrl} target="_blank" rel="noopener noreferrer">
                        {t("المنشور على LinkedIn ↗", "Post on LinkedIn ↗")}
                      </a>
                    )}
                  </div>
                </div>
                <div className="adm-item-actions">
                  {post.status === "converted" ? (
                    <button
                      className="adm-link"
                      onClick={() => post.articleId && onConverted(post.articleId)}
                      disabled={!post.articleId}
                    >
                      {t("افتحي المقال", "Open the article")}
                    </button>
                  ) : (
                    <button
                      className="btn btn-gold"
                      disabled={busyId === post.id}
                      onClick={() => openConvert(post)}
                    >
                      {t("حوّليه إلى مقال", "Make it an article")}
                    </button>
                  )}
                  {/* Every row, whatever it became. A post that is already an
                      article still wants filing away once she is done with it —
                      that was the option this list did not have. */}
                  <button
                    className="adm-link"
                    disabled={busyId === post.id}
                    onClick={() => void setArchived(post, !post.archivedAt)}
                  >
                    {post.archivedAt ? t("إعادة من الأرشيف", "Restore from the archive") : t("أرشفة", "Archive")}
                  </button>
                  <button
                    className="adm-link adm-danger"
                    disabled={busyId === post.id}
                    onClick={() => void remove(post)}
                  >
                    {t("حذف", "Delete")}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <LinkedInArchiveDialog
        open={archiveOpen}
        onClose={() => setArchiveOpen(false)}
        toast={toast}
        onImported={() => {
          setTab("new");
          refresh();
        }}
      />

      <LinkedInPasteDialog
        open={pasteOpen}
        onClose={() => setPasteOpen(false)}
        toast={toast}
        onDrafted={(articleId) => {
          setPasteOpen(false);
          onConverted(articleId);
        }}
        onQueued={() => {
          setTab("new");
          refresh();
        }}
      />

      <ConvertDialog
        state={convert}
        onClose={() => setConvert(null)}
        toast={toast}
        onDone={(articleId) => {
          setConvert(null);
          refresh();
          onConverted(articleId);
        }}
      />
    </>
  );
}

/* ---------------------------------------------------------------- convert */

function ConvertDialog({
  state,
  onClose,
  toast,
  onDone,
}: {
  state: { post: Post; slug: string; title: string } | null;
  onClose: () => void;
  toast: (m: string, kind?: "ok" | "bad") => void;
  onDone: (articleId: number) => void;
}) {
  useLang();
  const [slug, setSlug] = useState("");
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!state) return;
    setSlug(state.slug);
    setTitle(state.title);
  }, [state]);

  const draft = useMemo(
    () => (state ? linkedInToArticle(state.post.text) : null),
    [state]
  );

  const go = async () => {
    if (!state || !draft) return;
    setBusy(true);
    try {
      const r = await rpc.linkedin.convert<{ article: { id: number } }>({
        id: state.post.id,
        slug: slug.trim(),
        titleAr: title.trim(),
        excerptAr: draft.excerptAr || null,
        bodyAr: draft.bodyAr,
        tags: draft.tags,
      });
      toast(t("أُنشئت المسودة — عدّليها ثم انشريها ✓", "Draft created — edit it, then publish it ✓"));
      onDone(r.article.id);
    } catch (e) {
      toast(e instanceof RpcError ? e.message : t("تعذّر التحويل.", "Could not turn it into an article."), "bad");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={!!state}
      onClose={onClose}
      title={t("تحويل المنشور إلى مقال", "Turn the post into an article")}
      width={720}
      footer={
        <>
          <button
            className="btn btn-gold"
            disabled={busy || !title.trim() || !slug.trim()}
            onClick={go}
          >
            {busy ? t("جارٍ الإنشاء…", "Creating…") : t("أنشئي المسودة", "Create the draft")}
          </button>
          <button className="btn btn-ghost" onClick={onClose}>
            {t("إلغاء", "Cancel")}
          </button>
        </>
      }
    >
      {draft && (
        <>
          <p className="adm-note">
            {t(
              "سيُنشأ المقال كمسودة — لن يظهر لأحد قبل أن تراجعيه وتضغطي «نشر على الموقع».",
              "The article is created as a draft — nobody sees it until you review it and press “Publish to site”."
            )}
          </p>

          <Field
            label={t("عنوان المقال", "Article title")}
            required
            hint={t("السطر الأول من المنشور، ويمكنك تغييره.", "The post’s first line. You can change it.")}
          >
            <input dir="rtl" value={title} onChange={(e) => setTitle(e.target.value)} />
          </Field>

          <Field label={t("الرابط", "Link")} required hint={`raheeqkanjo.com/blog/${slug || "…"}/`}>
            <input dir="ltr" value={slug} onChange={(e) => setSlug(e.target.value)} />
          </Field>

          {draft.tags.length > 0 && (
            <Field label={t("الوسوم", "Tags")} hint={t("أُخذت من هاشتاقات المنشور.", "Taken from the post’s hashtags.")}>
              <p className="adm-item-meta">
                {draft.tags.map((tag) => (
                  <span key={tag}>{tag}</span>
                ))}
              </p>
            </Field>
          )}

          <Field
            label={t("نص المقال", "Article text")}
            hint={t(
              "بعد التحويل من تنسيق LinkedIn — يمكنك تعديله كاملًا بعد الإنشاء.",
              "Converted from LinkedIn formatting — you can edit all of it once it is created."
            )}
          >
            <div className="adm-li-preview">
              <pre dir="auto">{draft.bodyAr}</pre>
            </div>
          </Field>
        </>
      )}
    </Dialog>
  );
}
