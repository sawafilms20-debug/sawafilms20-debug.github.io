"use client";

import { useEffect, useMemo, useState } from "react";
import { rpc, RpcError } from "./rpc";
import { linkedInPostUrl, linkedInToArticle } from "@/lib/linkedin";
import { Dialog, Field } from "./ui";
import { findSharesCsv, isZip } from "./zip";
import { t, useLang } from "./i18n";

/* Paste a LinkedIn post, get a draft.
 *
 * The first version of this put the post in a queue and asked for a second
 * click to turn it into an article. That was a step nobody asked for: the
 * request was "paste it on the website, keep it as a draft for me to edit and
 * publish", and a queue is not a draft. So the button that says «احفظيه
 * كمسودة» writes the article and opens the editor on it, and the queue is
 * demoted to what it is actually for — the archive import, where two hundred
 * posts arriving as two hundred drafts would bury the blog.
 *
 * Reachable from the blog list as well as the LinkedIn tab, so the queue is
 * something she can go her whole life without opening. */

export function LinkedInPasteDialog({
  open,
  onClose,
  toast,
  /** A draft now exists; take her to it. */
  onDrafted,
  /** Queued instead, for later. */
  onQueued,
}: {
  open: boolean;
  onClose: () => void;
  toast: (m: string, kind?: "ok" | "bad") => void;
  onDrafted: (articleId: number) => void;
  onQueued?: () => void;
}) {
  useLang();
  const [text, setText] = useState("");
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [fetching, setFetching] = useState(false);
  const [truncated, setTruncated] = useState(false);

  useEffect(() => {
    if (open) {
      setText("");
      setUrl("");
      setTruncated(false);
    }
  }, [open]);

  /* A link is one tap on LinkedIn — «…» then Copy link to post — where copying
     the whole post is a select-and-drag. The server reads the text off the
     post's own public page, so this needs nothing from her browser. */
  const readFromUrl = async (link: string) => {
    setFetching(true);
    setTruncated(false);
    try {
      const r = await rpc.linkedin.readPost<{
        text: string;
        truncated: boolean;
        postUrl: string;
      }>({ url: link });
      setText(r.text);
      setUrl(r.postUrl);
      setTruncated(r.truncated);
      if (r.truncated) {
        toast(
          t(
            "وصل النص مقطوعًا — راجعيه، أو الصقي المنشور كاملًا بدل الرابط.",
            "The text arrived cut short — check it, or paste the whole post instead of the link."
          ),
          "bad"
        );
      }
    } catch (e) {
      toast(e instanceof RpcError ? e.message : t("تعذّرت قراءة المنشور.", "Could not read the post."), "bad");
    } finally {
      setFetching(false);
    }
  };

  // Shown live, so she sees the hook become a title before she commits.
  const preview = useMemo(() => (text.trim() ? linkedInToArticle(text) : null), [text]);

  /* One click instead of "find the box, then press ⌘V". Reading the clipboard
     needs a user gesture, which this is; Firefox refuses outright, so the
     failure says what to do rather than what went wrong. */
  const fromClipboard = async () => {
    try {
      const clip = await navigator.clipboard.readText();
      if (!clip.trim()) {
        toast(
          t("الحافظة فارغة — انسخي المنشور من LinkedIn أولًا.", "The clipboard is empty — copy the post on LinkedIn first."),
          "bad"
        );
        return;
      }
      // A bare link is the fast path: read the post rather than storing a URL
      // as if it were the article.
      if (linkedInPostUrl(clip)) {
        await readFromUrl(clip);
        return;
      }
      setText(clip);
    } catch {
      toast(
        t(
          "متصفحك لا يسمح بالقراءة من الحافظة. الصقي داخل الصندوق بـ ⌘V.",
          "Your browser does not allow reading the clipboard. Paste into the box with ⌘V."
        ),
        "bad"
      );
    }
  };

  const saveAsDraft = async () => {
    if (!text.trim()) return;
    setBusy(true);
    try {
      const r = await rpc.linkedin.pasteAsDraft<{
        article: { id: number; titleAr: string };
        created: boolean;
      }>({ text, ...(url.trim() ? { postUrl: url.trim() } : {}) });
      toast(
        r.created
          ? t("صار مسودة في مدونتك — عدّليه ثم انشريه ✓", "It is a draft in your blog now — edit it, then publish it ✓")
          : t("هذا المنشور صار مسودة من قبل؛ ها هي.", "This post is already a draft; here it is.")
      );
      onDrafted(r.article.id);
    } catch (e) {
      toast(e instanceof RpcError ? e.message : t("تعذّر الحفظ.", "Could not save."), "bad");
    } finally {
      setBusy(false);
    }
  };

  const queueForLater = async () => {
    if (!text.trim()) return;
    setBusy(true);
    try {
      const r = await rpc.linkedin.addPaste<{ added: boolean }>({
        text,
        ...(url.trim() ? { postUrl: url.trim() } : {}),
      });
      toast(
        r.added
          ? t("حُفظ في قائمة LinkedIn ✓", "Saved to the LinkedIn list ✓")
          : t("هذا المنشور في القائمة بالفعل.", "This post is already in the list.")
      );
      onQueued?.();
      onClose();
    } catch (e) {
      toast(e instanceof RpcError ? e.message : t("تعذّرت الإضافة.", "Could not add it."), "bad");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t("منشور من LinkedIn", "LinkedIn post")}
      subtitle={t(
        "يُحفظ كمسودة في مدونتك. لا يراه أحد قبل أن تنشريه.",
        "Saved as a draft in your blog. Nobody sees it until you publish it."
      )}
      width={760}
      footer={
        <>
          <button
            className="btn btn-gold"
            disabled={!text.trim() || busy || fetching}
            onClick={saveAsDraft}
          >
            {busy ? t("جارٍ الحفظ…", "Saving…") : t("احفظيه كمسودة", "Save as a draft")}
          </button>
          <button className="adm-link" disabled={!text.trim() || busy} onClick={queueForLater}>
            {t("أو احفظيه في القائمة لوقت لاحق", "or keep it in the list for later")}
          </button>
          <button className="btn btn-ghost" onClick={onClose} style={{ marginInlineStart: "auto" }}>
            {t("إلغاء", "Cancel")}
          </button>
        </>
      }
    >
      <Field
        label={t("المنشور", "Post")}
        required
        hint={t(
          "على LinkedIn: «…» فوق المنشور ثم Copy link to post، والصقي الرابط هنا — أقرأ النص بنفسي. أو الصقي النص كاملًا إن فضّلتِ.",
          "On LinkedIn: “…” above the post, then Copy link to post, and paste the link here — I read the text myself. Or paste the whole text if you prefer."
        )}
      >
        <div className="adm-ed-bar">
          <button type="button" className="adm-ed-btn" onClick={fromClipboard}>
            {t("الصقي ما نسختِه", "Paste what you copied")}
          </button>
          <span className="adm-ed-note">
            {t("أو الصقي داخل الصندوق مباشرة بـ", "or paste straight into the box with")}{" "}
            <span dir="ltr">⌘V</span>
          </span>
        </div>
        {/* dir="auto": a post can be in either language, and the box takes
            the direction of what is pasted into it. */}
        <textarea
          dir="auto"
          rows={11}
          value={fetching ? t("جارٍ قراءة المنشور من LinkedIn…", "Reading the post from LinkedIn…") : text}
          disabled={fetching}
          placeholder={t(
            "الصقي رابط المنشور — أو المنشور كاملًا بالإيموجي والهاشتاقات.",
            "Paste the post’s link — or the whole post, emoji and hashtags included."
          )}
          onChange={(e) => {
            const v = e.target.value;
            setText(v);
            setTruncated(false);
            // Pasted a link and nothing else: fetch it instead of keeping it.
            if (linkedInPostUrl(v)) void readFromUrl(v);
          }}
        />
      </Field>

      <Field
        label={t("رابط المنشور", "Post link")}
        hint={t("اختياري — يمنع حفظ المنشور نفسه مرتين.", "Optional — stops the same post being saved twice.")}
      >
        <input
          dir="ltr"
          value={url}
          placeholder="https://www.linkedin.com/posts/…"
          onChange={(e) => setUrl(e.target.value)}
        />
      </Field>

      {truncated && (
        <p className="adm-err" role="alert">
          {t(
            "LinkedIn أعطى مقتطفًا لا المنشور كاملًا. راجعي النص أعلاه قبل الحفظ، أو انسخي المنشور بنفسك والصقيه بدل الرابط.",
            "LinkedIn gave an excerpt, not the whole post. Check the text above before saving, or copy the post yourself and paste it instead of the link."
          )}
        </p>
      )}

      {preview && (
        <div className="adm-li-preview">
          <p className="adm-panel-title">{t("هكذا سيصل إلى المدونة", "This is how it will reach the blog")}</p>
          <h3 dir="auto">{preview.titleAr}</h3>
          <pre dir="auto">{preview.bodyAr}</pre>
          {preview.tags.length > 0 && (
            <p className="adm-item-meta">
              {preview.tags.map((tag) => (
                <span key={tag}>{tag}</span>
              ))}
            </p>
          )}
        </div>
      )}

    </Dialog>
  );
}

/* The archive import, on its own.
 *
 * It used to be a section at the bottom of the paste dialog, which meant the
 * only way to find "import everything I have ever written" was to open the box
 * for pasting one post. Asked where the archive was, the honest answer was
 * "hidden inside another button" — so it is a button of its own now. */
export function LinkedInArchiveDialog({
  open,
  onClose,
  toast,
  onImported,
}: {
  open: boolean;
  onClose: () => void;
  toast: (m: string, kind?: "ok" | "bad") => void;
  onImported: () => void;
}) {
  const lang = useLang();
  const [busy, setBusy] = useState(false);

  const upload = async (file: File) => {
    setBusy(true);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      // LinkedIn emails a zip of forty-odd CSVs. Opening it here saves
      // unzipping and then finding one file among them — which on a phone is
      // most of the work.
      const csv = isZip(bytes) ? await findSharesCsv(bytes) : new TextDecoder().decode(bytes);
      const r = await rpc.linkedin.importArchive<{
        found: number;
        added: number;
        skipped: number;
      }>({ csv });
      toast(
        r.added
          ? t(
              `وصل ${r.added} منشورًا${r.skipped ? ` (${r.skipped} كانت عندك)` : ""} ✓`,
              `${r.added === 1 ? "1 post" : `${r.added} posts`} imported${
                r.skipped ? ` (${r.skipped} already here)` : ""
              } ✓`
            )
          : t("كل المنشورات في هذا الملف موجودة عندك بالفعل.", "Every post in this file is already here.")
      );
      onImported();
      onClose();
    } catch (e) {
      toast(e instanceof Error ? e.message : t("تعذّرت قراءة الملف.", "Could not read the file."), "bad");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t("استيراد أرشيف LinkedIn", "Import your LinkedIn archive")}
      subtitle={t("كل ما نشرتِه على LinkedIn، دفعة واحدة.", "Everything you have posted on LinkedIn, in one go.")}
      width={640}
      footer={
        <button className="btn btn-ghost" onClick={onClose}>
          {t("إغلاق", "Close")}
        </button>
      }
    >
      <ol className="adm-steps-list">
        <li>
          {t("على LinkedIn، افتحي", "On LinkedIn, open")}{" "}
          <span dir="ltr">Settings &amp; Privacy → Data privacy → Get a copy of your data</span>.
        </li>
        <li>
          {lang === "en" ? (
            <>
              Choose <b>Posts</b>, then request the archive.
            </>
          ) : (
            <>
              اختاري <b>Posts</b> ثم اطلبي الأرشيف.
            </>
          )}
        </li>
        <li>
          {t(
            "يصلك بريد فيه ملف مضغوط خلال دقائق (وقد يستغرق حتى يوم).",
            "An email with a zip file arrives within minutes (it can take up to a day)."
          )}
        </li>
        <li>
          {lang === "en" ? (
            <>
              Upload it here <b>as it is</b> — no unzipping, and no looking for a file inside it.
            </>
          ) : (
            <>
              ارفعيه هنا <b>كما هو</b> — دون فكّ الضغط، ودون البحث عن ملف بداخله.
            </>
          )}
        </li>
      </ol>

      <label className="btn btn-gold adm-li-file" style={{ marginTop: 4 }}>
        {busy ? t("جارٍ القراءة…", "Reading…") : t("اختاري الملف الذي وصلك", "Choose the file you received")}
        <input
          type="file"
          accept=".zip,.csv,text/csv,application/zip"
          disabled={busy}
          onChange={(e) => {
            const f = e.target.files?.[0];
            // Cleared so choosing the same file twice fires change again.
            e.target.value = "";
            if (f) void upload(f);
          }}
        />
      </label>

      <p className="adm-note" style={{ marginTop: 16 }}>
        {t(
          "منشورات الأرشيف تصل إلى قائمة «بانتظارك»، لا إلى المدونة — لأن مئتي منشور قديم لا يجب أن تصير مئتي مسودة. تختارين منها ما يستحق أن يصير مقالًا. ورفع أرشيف أحدث لاحقًا يضيف الجديد فقط.",
          "Archive posts go to the “Waiting” list, not to the blog — two hundred old posts should not become two hundred drafts. You pick the ones worth turning into articles. Uploading a newer archive later adds only the new posts."
        )}
      </p>
    </Dialog>
  );
}
