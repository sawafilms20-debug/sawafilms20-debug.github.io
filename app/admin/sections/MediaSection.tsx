"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SectionProps } from "../types";
import { rpc, RpcError } from "../rpc";
import {
  BilingualField,
  Dialog,
  EmptyState,
  LoadError,
  Loading,
  Segmented,
  Toolbar,
  confirmDiscard,
  formatBytes,
  formatDate,
  useUnsavedChanges,
} from "../ui";
import { MediaThumb, UploadZone, useMediaLibrary, type MediaAsset } from "../MediaPicker";
import { IconCopy, IconTrash } from "../icons";
import { plural, t, useLang } from "../i18n";

/* The media library.

   One upload, many uses: the same photo is picked from here by the article
   editor, the services list and the settings screen, so alt text written once
   travels with the file everywhere it appears. */

type Kind = "all" | "image" | "pdf";

/** media.list returns these two columns too; MediaAsset leaves them out because
 *  the picker has no use for them. */
type LibraryAsset = MediaAsset & { altEn?: string | null; createdAt?: string | null };

const isImage = (a: LibraryAsset) => a.mimeType.startsWith("image/");
const isPdf = (a: LibraryAsset) => a.mimeType === "application/pdf";

/** Called while rendering, so it follows the language of the moment. */
function fileCount(n: number): string {
  // Zero keeps its old wording, «0 ملفات»; plural() would say «0 ملفًا».
  if (n === 0) return t("0 ملفات", "0 files");
  return plural(
    n,
    { one: "ملف واحد", two: "ملفان", few: "# ملفات", many: "# ملفًا" },
    { one: "1 file", other: "# files" }
  );
}

export default function MediaSection({ toast, confirm, newNonce }: SectionProps) {
  useLang(); // redraw in the other language when it is switched
  const { items, total, totalBytes, loading, error, reload } = useMediaLibrary();
  const [search, setSearch] = useState("");
  const [kind, setKind] = useState<Kind>("all");
  const [selected, setSelected] = useState<LibraryAsset | null>(null);
  const [altAr, setAltAr] = useState("");
  const [altEn, setAltEn] = useState("");
  const [manualCopy, setManualCopy] = useState(false);
  const [saving, setSaving] = useState(false);
  const dropRef = useRef<HTMLDivElement>(null);
  const skipFirstSearch = useRef(true);
  const lastNonce = useRef(newNonce);

  const assets: LibraryAsset[] = items;
  const query = search.trim();

  useEffect(() => {
    // The hook already fetched page one on mount; only later edits re-query.
    if (skipFirstSearch.current) {
      skipFirstSearch.current = false;
      return;
    }
    const timer = setTimeout(() => reload(query), 300);
    return () => clearTimeout(timer);
  }, [query, reload]);

  const openFilePicker = useCallback(() => {
    dropRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    // UploadZone owns its file input, so the header's «رفع صورة» presses that
    // component's own button instead of this screen keeping a second input.
    dropRef.current?.querySelector("button")?.click();
  }, []);

  useEffect(() => {
    if (newNonce === lastNonce.current) return;
    lastNonce.current = newNonce;
    openFilePicker();
  }, [newNonce, openFilePicker]);

  const counts = useMemo(
    () => ({
      images: assets.filter(isImage).length,
      pdfs: assets.filter(isPdf).length,
    }),
    [assets]
  );

  /* media.list filters on ONE exact mimeType, so «صور» — which spans jpeg, png,
     webp, avif and gif — has no single server-side value. Both options are
     applied to the loaded list here instead, so the two filters behave alike
     and the counts printed beside them stay true. */
  const shown = useMemo(
    () =>
      kind === "all" ? assets : assets.filter((a) => (kind === "pdf" ? isPdf(a) : isImage(a))),
    [assets, kind]
  );

  const altDirty =
    !!selected && (altAr !== (selected.altAr || "") || altEn !== (selected.altEn || ""));
  useUnsavedChanges(altDirty);

  const closeDetail = async () => {
    if (altDirty && !(await confirmDiscard(confirm))) return;
    setSelected(null);
  };

  const open = (a: LibraryAsset) => {
    setSelected(a);
    setAltAr(a.altAr || "");
    setAltEn(a.altEn || "");
    setManualCopy(false);
  };

  const copyUrl = async (url: string) => {
    try {
      if (!navigator.clipboard) throw new Error("no clipboard");
      await navigator.clipboard.writeText(url);
      toast(t("نُسخ الرابط ✓", "Link copied ✓"));
    } catch {
      // The clipboard API is unavailable outside a secure context and inside
      // some embedded browsers; leave a selectable field rather than a dead button.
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

  const saveAlt = async () => {
    if (!selected) return;
    setSaving(true);
    try {
      // The server keeps the old value when a field arrives as null, so both are
      // sent as strings — an empty one is how alt text gets cleared.
      const row = await rpc.media.updateAlt<LibraryAsset>({
        id: selected.id,
        altAr: altAr.trim(),
        altEn: altEn.trim(),
      });
      setSelected(row);
      toast(t("حُفظ النص البديل ✓", "Alt text saved ✓"));
      reload(query);
    } catch (e) {
      toast(e instanceof RpcError ? e.message : t("تعذّر حفظ النص البديل.", "Could not save the alt text."), "bad");
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!selected) return;
    const ok = await confirm(
      t(
        `سيُحذف «${selected.fileName}» نهائيًا. إن كان مستخدمًا في صفحة أو مقال على الموقع فسيختفي من مكانه هناك ولن يظهر بديل عنه.`,
        `“${selected.fileName}” will be deleted permanently. If it is used on a page or in an article on the site, it will disappear from there and nothing will take its place.`
      ),
      { confirmLabel: t("احذفي الملف", "Delete file"), danger: true }
    );
    if (!ok) return;
    try {
      await rpc.media.delete<{ ok: boolean }>({ id: selected.id });
      setSelected(null);
      toast(t("حُذف الملف ✓", "File deleted ✓"));
      reload(query);
    } catch (e) {
      toast(e instanceof RpcError ? e.message : t("تعذّر حذف الملف.", "Could not delete the file."), "bad");
    }
  };

  const filtering = !!query || kind !== "all";

  return (
    <>
      <div ref={dropRef}>
        <UploadZone
          onUploaded={() => {
            toast(t("تم الرفع ✓", "Uploaded ✓"));
            reload(query);
          }}
          onError={(m) => toast(m, "bad")}
        />
      </div>

      <div className="adm-panel">
        <div className="adm-panel-head">
          <h2>{t("الملفات المرفوعة", "Uploaded files")}</h2>
          <p className="adm-muted">
            {fileCount(total)} · {formatBytes(totalBytes)}
            {loading && assets.length > 0 ? t(" · جارٍ التحديث…", " · Updating…") : ""}
          </p>
        </div>

        <Toolbar
          search={search}
          onSearch={setSearch}
          placeholder={t("بحث بالاسم أو النص البديل…", "Search by name or alt text…")}
        >
          <Segmented<Kind>
            value={kind}
            onChange={setKind}
            ariaLabel={t("نوع الملف", "File type")}
            options={[
              { value: "all", label: t("الكل", "All"), count: assets.length },
              { value: "image", label: t("صور", "Images"), count: counts.images },
              { value: "pdf", label: "PDF", count: counts.pdfs },
            ]}
          />
        </Toolbar>

        {error && assets.length > 0 && (
          <p className="adm-err" role="alert">
            {error}
          </p>
        )}

        {loading && !assets.length ? (
          <Loading />
        ) : error && !assets.length ? (
          <LoadError message={error} onRetry={() => reload(query)} />
        ) : shown.length ? (
          <div className="adm-media-grid">
            {shown.map((a) => (
              <button
                key={a.id}
                type="button"
                className="adm-media-card"
                onClick={() => open(a)}
              >
                <span className="adm-media-thumb">
                  <MediaThumb asset={a} />
                </span>
                <span className="adm-media-meta">
                  <b>{a.fileName}</b>
                  <span>
                    {a.width && a.height ? `${a.width}×${a.height} · ` : ""}
                    {formatBytes(a.sizeBytes)}
                  </span>
                </span>
              </button>
            ))}
          </div>
        ) : filtering ? (
          <EmptyState
            title={t("لا ملفات مطابقة", "No matching files")}
            body={t(
              "لا يوجد في المكتبة ملف يطابق البحث أو نوع الملف المختار. جرّبي كلمة أخرى أو اعرضي الكل.",
              "No file in the library matches the search or the chosen file type. Try another word or show all files."
            )}
            actionLabel={t("عرض كل الملفات", "Show all files")}
            onAction={() => {
              setSearch("");
              setKind("all");
            }}
          />
        ) : (
          <EmptyState
            title={t("المكتبة فارغة", "The library is empty")}
            body={t(
              "هنا تُحفظ كل الصور والملفات المرفوعة، فترفعين الصورة مرة واحدة وتستخدمينها في المقالات والخدمات وإعدادات الموقع دون إعادة رفعها.",
              "Every uploaded image and file is kept here, so you upload an image once and use it in articles, services and site settings without uploading it again."
            )}
            actionLabel={t("رفع أول ملف", "Upload the first file")}
            onAction={openFilePicker}
          />
        )}
      </div>

      <Dialog
        open={!!selected}
        onClose={() => void closeDetail()}
        title={t("تفاصيل الملف", "File details")}
        subtitle={selected?.fileName}
        width={720}
        footer={
          <>
            <button className="btn btn-gold" onClick={saveAlt} disabled={saving}>
              {saving ? t("جارٍ الحفظ…", "Saving…") : t("حفظ", "Save")}
            </button>
            <button className="adm-link adm-danger" onClick={remove}>
              <IconTrash /> {t("حذف", "Delete")}
            </button>
          </>
        }
      >
        {selected && (
          <>
            {isPdf(selected) ? (
              <iframe className="adm-preview-frame" src={selected.url} title={selected.fileName} />
            ) : (
              <img
                src={selected.url}
                alt={selected.altAr || ""}
                style={{
                  width: "100%",
                  maxHeight: "44vh",
                  objectFit: "contain",
                  borderRadius: 12,
                  background: "var(--sand)",
                }}
              />
            )}

            <div className="adm-kv" style={{ margin: "16px 0" }}>
              <div>
                <span>{t("النوع", "Type")}</span>
                <b dir="ltr">{selected.mimeType}</b>
              </div>
              <div>
                <span>{t("الأبعاد", "Dimensions")}</span>
                <b dir="ltr">
                  {selected.width && selected.height
                    ? `${selected.width}×${selected.height}`
                    : "—"}
                </b>
              </div>
              <div>
                <span>{t("الحجم", "Size")}</span>
                <b>{formatBytes(selected.sizeBytes)}</b>
              </div>
              <div>
                <span>{t("تاريخ الرفع", "Uploaded on")}</span>
                <b>{formatDate(selected.createdAt)}</b>
              </div>
            </div>

            <div className="adm-field">
              <span className="adm-field-label">{t("الرابط العلني", "Public link")}</span>
              <p className="adm-code">{selected.url}</p>
              <div style={{ display: "flex", gap: 10, alignItems: "center", marginTop: 8 }}>
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => copyUrl(selected.url)}
                >
                  <IconCopy /> {t("نسخ الرابط", "Copy link")}
                </button>
                {manualCopy && (
                  <input
                    dir="ltr"
                    readOnly
                    value={selected.url}
                    aria-label={t("الرابط العلني للنسخ اليدوي", "Public link, to copy by hand")}
                    onFocus={(e) => e.currentTarget.select()}
                    style={{ flex: 1, minWidth: 160 }}
                  />
                )}
              </div>
              <small className="adm-field-hint">
                {t("هذا هو الرابط الذي يستخدمه الموقع لعرض الملف.", "This is the link the site uses to show the file.")}
              </small>
            </div>

            <div style={{ marginTop: 16 }}>
              <BilingualField
                label={t("النص البديل", "Alt text")}
                valueAr={altAr}
                valueEn={altEn}
                onAr={setAltAr}
                onEn={setAltEn}
                multiline
                rows={2}
                placeholder={t("وصف مختصر لما تُظهره الصورة", "A short description of what the image shows")}
                hint={t(
                  "يقرأه من يتصفّح الموقع بقارئ شاشة، ويظهر مكان الصورة إن تعذّر تحميلها. اتركيه فارغًا إن كانت الصورة زخرفية فقط.",
                  "Read aloud to people who use a screen reader on the site, and shown in place of the image if it cannot load. Leave it empty if the image is only decorative."
                )}
              />
            </div>
          </>
        )}
      </Dialog>
    </>
  );
}
