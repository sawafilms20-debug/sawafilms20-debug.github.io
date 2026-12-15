"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { SITE_URL } from "../config";
import { rpc, RpcError } from "../rpc";
import { ImageField } from "../MediaPicker";
import { ArticleEditor } from "../ArticleEditor";
import { markdownToHtml } from "../markdown";
import LinkedInInbox from "./LinkedInInbox";
import { LinkedInPasteDialog } from "../LinkedInPaste";
import {
  BilingualField,
  Dialog,
  EmptyState,
  Field,
  LoadError,
  Loading,
  Pagination,
  Segmented,
  Toggle,
  Toolbar,
  focusFirstError,
  formatDate,
  relativeTime,
  slugify,
  useUnsavedChanges,
} from "../ui";
import type { SectionProps } from "../types";

/* The blog: a list of everything written, and one dialog that writes it.

   The list is the fast surface — publish, unpublish, duplicate and delete
   without opening anything. The dialog is the slow one, and it autosaves,
   because losing twenty minutes of writing to a stray Escape is the worst
   thing this dashboard could do to its one operator. */

type StatusFilter = "all" | "published" | "draft" | "scheduled";

type ArticleRow = {
  id: number;
  slug: string;
  titleAr: string;
  titleEn: string | null;
  excerptAr: string | null;
  coverImage: string | null;
  category: string | null;
  tags: string[] | null;
  readingMinutes: number | null;
  status: "draft" | "published";
  publishedAt: string | null;
  scheduledAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** Imported from a LinkedIn post rather than written here. */
  fromLinkedIn?: boolean;
};

type ArticleFull = ArticleRow & {
  excerptEn: string | null;
  bodyAr: string;
  bodyEn: string | null;
};

type ListResponse = { items: ArticleRow[]; total: number; page: number; perPage: number };

type Draft = {
  id: number | null;
  slug: string;
  titleAr: string;
  titleEn: string;
  excerptAr: string;
  excerptEn: string;
  bodyAr: string;
  bodyEn: string;
  coverImage: string | null;
  category: string;
  tags: string;
  status: "draft" | "published";
  /** datetime-local text, not ISO — converted on the way out. */
  scheduledAt: string;
};

type SlugState =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "free" }
  | { kind: "taken"; reason: string | null };

const PER_PAGE = 20;

const BLANK: Draft = {
  id: null,
  slug: "",
  titleAr: "",
  titleEn: "",
  excerptAr: "",
  excerptEn: "",
  bodyAr: "",
  bodyEn: "",
  coverImage: null,
  category: "",
  tags: "",
  status: "draft",
  scheduledAt: "",
};

const serialize = (d: Draft) => JSON.stringify(d);

/* A new article has no row to autosave into, so until its first «حفظ» the
   draft is mirrored to this browser instead. A reload, a closed tab or a
   phone that drops the page in the background no longer takes it along. */
const LOCAL_DRAFT_KEY = "rk_admin_new_article";

type LocalDraft = { draft: Draft; at: string };

function readLocalDraft(): LocalDraft | null {
  try {
    const raw = window.localStorage.getItem(LOCAL_DRAFT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as LocalDraft;
    if (!parsed?.draft || parsed.draft.id !== null) return null;
    const d = { ...BLANK, ...parsed.draft, id: null };
    if (!d.titleAr.trim() && !d.bodyAr.trim() && !d.excerptAr.trim()) return null;
    return { draft: d, at: parsed.at };
  } catch {
    return null;
  }
}

function writeLocalDraft(d: Draft) {
  try {
    window.localStorage.setItem(
      LOCAL_DRAFT_KEY,
      JSON.stringify({ draft: d, at: new Date().toISOString() } satisfies LocalDraft)
    );
  } catch {
    /* private mode or a full quota: the in-memory draft is still there */
  }
}

function clearLocalDraft() {
  try {
    window.localStorage.removeItem(LOCAL_DRAFT_KEY);
  } catch {
    /* nothing to clear */
  }
}

const STATUS_INTENTS: Record<string, StatusFilter> = {
  "filter:all": "all",
  "filter:published": "published",
  "filter:draft": "draft",
  "filter:scheduled": "scheduled",
};

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function isoToLocalInput(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(
    d.getMinutes()
  )}`;
}

function localInputToIso(value: string): string | null {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function parseTags(raw: string): string[] {
  const parts = raw
    .split(/[,،]/)
    .map((t) => t.trim().slice(0, 60))
    .filter(Boolean);
  return Array.from(new Set(parts)).slice(0, 20);
}

function draftFromRow(row: ArticleFull): Draft {
  return {
    id: row.id,
    slug: row.slug,
    titleAr: row.titleAr,
    titleEn: row.titleEn ?? "",
    excerptAr: row.excerptAr ?? "",
    excerptEn: row.excerptEn ?? "",
    bodyAr: row.bodyAr ?? "",
    bodyEn: row.bodyEn ?? "",
    coverImage: row.coverImage,
    category: row.category ?? "",
    tags: Array.isArray(row.tags) ? row.tags.join("، ") : "",
    status: row.status === "published" ? "published" : "draft",
    scheduledAt: isoToLocalInput(row.scheduledAt),
  };
}

function payloadOf(d: Draft) {
  return {
    slug: d.slug.trim(),
    titleAr: d.titleAr.trim(),
    titleEn: d.titleEn.trim() || null,
    excerptAr: d.excerptAr.trim() || null,
    excerptEn: d.excerptEn.trim() || null,
    bodyAr: d.bodyAr,
    bodyEn: d.bodyEn.trim() || null,
    coverImage: d.coverImage || null,
    category: d.category.trim() || null,
    tags: parseTags(d.tags),
    status: d.status,
    // Only a draft can be scheduled; publishing now clears any pending date.
    scheduledAt: d.status === "draft" ? localInputToIso(d.scheduledAt) : null,
  };
}

function countWords(text: string): number {
  return text.trim().match(/[\p{L}\p{N}]+/gu)?.length ?? 0;
}

/** Mirrors the server's own estimate so the two never disagree on a row. */
function readingMinutes(words: number): number {
  return Math.max(1, Math.round(words / 180));
}

function minutesLabel(n: number): string {
  return n >= 3 && n <= 10 ? `${n} دقائق` : `${n} دقيقة`;
}

/* ------------------------------------------------------------------ view */

export default function ArticlesSection({
  toast,
  confirm,
  newNonce,
  onCountsChanged,
  intent,
  publishState,
}: SectionProps) {
  /* Two things live on this screen: the blog, and the LinkedIn posts waiting
     to become part of it. They are separate views rather than another status
     filter, because a LinkedIn post is not an article yet — it has no slug, no
     status the site understands, and no row in the articles table. */
  /* #linkedin-paste opens the box over the blog list, because that is where
     the draft is about to appear; #linkedin opens the queue. */
  const [view, setView] = useState<"articles" | "linkedin">(
    intent === "linkedin" ? "linkedin" : "articles"
  );
  const [liWaiting, setLiWaiting] = useState(0);
  const [pasteOpen, setPasteOpen] = useState(intent === "linkedin-paste");
  const [status, setStatus] = useState<StatusFilter>(
    (intent && STATUS_INTENTS[intent]) || "all"
  );
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [refreshNonce, setRefreshNonce] = useState(0);

  /* Markdown posts that are live on the site but not yet in the database. On a
     fresh database this is the difference between "you have no articles" and
     "your articles are not here yet", which are very different sentences to
     read while looking at your own blog. */
  const [pendingImport, setPendingImport] = useState<string[]>([]);
  const [importProblem, setImportProblem] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);

  const [items, setItems] = useState<ArticleRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState("");
  const [selected, setSelected] = useState<number[]>([]);
  const [busyId, setBusyId] = useState<number | null>(null);

  useEffect(() => {
    if (loading || items.length || query || status !== "all") return;
    let cancelled = false;
    rpc.publish
      .pendingImport<{ slugs: string[]; problem: string | null }>()
      .then((r) => {
        if (cancelled) return;
        setPendingImport(r.slugs);
        setImportProblem(r.problem);
      })
      .catch(() => {
        /* the empty state simply stays generic; nothing here is worth an alarm */
      });
    return () => {
      cancelled = true;
    };
  }, [loading, items.length, query, status, refreshNonce]);

  /* The badge has to be right before she clicks the tab, so the count is read
     once per refresh. One row is requested; only the totals are used. */
  useEffect(() => {
    let cancelled = false;
    rpc.linkedin
      .list<{ counts: { new: number } }>({ status: "new", limit: 1 })
      .then((r) => {
        if (!cancelled) setLiWaiting(r.counts.new);
      })
      .catch(() => {
        /* the tab simply shows no badge; nothing here is worth an alarm */
      });
    return () => {
      cancelled = true;
    };
  }, [refreshNonce]);

  const runImport = async () => {
    setImporting(true);
    try {
      const r = await rpc.publish.importLegacy<{ articles: number; enquiries: number }>();
      toast(`استُوردت ${r.articles} مقالة ✓`);
      setPendingImport([]);
      setRefreshNonce((n) => n + 1);
      onCountsChanged();
    } catch (e) {
      toast(e instanceof RpcError ? e.message : "تعذّر استيراد المقالات.", "bad");
    } finally {
      setImporting(false);
    }
  };

  const [editorOpen, setEditorOpen] = useState(false);
  /* A new article kept in this browser from an earlier visit, offered on the
     list so she does not have to guess that «مقال جديد» will bring it back. */
  const [keptDraft, setKeptDraft] = useState<LocalDraft | null>(null);
  const [editorLoading, setEditorLoading] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [baseline, setBaseline] = useState("");
  const [savedRow, setSavedRow] = useState<{ slug: string; status: "draft" | "published" } | null>(
    null
  );
  /* The slug the site actually serves this article at, or null when it is not
     live yet. «منشور» in this table is only a status; the page exists once
     «نشر على الموقع» has run after it was published. */
  const [opened, setOpened] = useState<{
    slug: string;
    status: string;
    publishedAt: string | null;
  } | null>(null);
  const [errors, setErrors] = useState<{ titleAr?: string; slug?: string }>({});
  const [slugTouched, setSlugTouched] = useState(false);
  const [slugState, setSlugState] = useState<SlugState>({ kind: "idle" });
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [savedLabel, setSavedLabel] = useState("");
  const [showPreview, setShowPreview] = useState(false);

  /* The autosave timer must not restart on every keystroke, so it reads the
     live form through a ref instead of closing over it. */
  const liveRef = useRef<{ draft: Draft | null; baseline: string }>({ draft: null, baseline: "" });
  useEffect(() => {
    liveRef.current = { draft, baseline };
  }, [draft, baseline]);

  const dirty = draft ? serialize(draft) !== baseline : false;

  useUnsavedChanges(dirty);

  useEffect(() => {
    if (!editorOpen) setKeptDraft(readLocalDraft());
  }, [editorOpen]);

  // Mirror an unsaved NEW article to this browser while she types.
  useEffect(() => {
    if (!draft || draft.id !== null || !dirty) return;
    const t = setTimeout(() => writeLocalDraft(draft), 600);
    return () => clearTimeout(t);
  }, [draft, dirty]);

  useEffect(() => {
    const t = setTimeout(() => setQuery(search.trim()), 300);
    return () => clearTimeout(t);
  }, [search]);

  useEffect(() => {
    setPage(1);
  }, [status, query]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setListError("");
    rpc.articles
      .list<ListResponse>({
        status,
        page,
        perPage: PER_PAGE,
        ...(query ? { search: query } : {}),
      })
      .then((r) => {
        if (cancelled) return;
        setItems(Array.isArray(r.items) ? r.items : []);
        setTotal(Number(r.total) || 0);
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setItems([]);
        setTotal(0);
        setListError(e instanceof RpcError ? e.message : "تعذّر تحميل المقالات.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [status, query, page, refreshNonce]);

  // Keep a selection across in-place row edits, drop ids that left the page.
  useEffect(() => {
    setSelected((prev) => {
      const next = prev.filter((id) => items.some((i) => i.id === id));
      return next.length === prev.length ? prev : next;
    });
  }, [items]);

  useEffect(() => {
    if (!savedAt) {
      setSavedLabel("");
      return;
    }
    const render = () => setSavedLabel(`حُفظ ${relativeTime(savedAt)}`);
    render();
    const t = setInterval(render, 20000);
    return () => clearInterval(t);
  }, [savedAt]);

  const patch = useCallback((p: Partial<Draft>) => {
    setDraft((d) => (d ? { ...d, ...p } : d));
    setErrors((e) => {
      if (!("titleAr" in p) && !("slug" in p)) return e;
      const next = { ...e };
      if ("titleAr" in p) delete next.titleAr;
      if ("slug" in p) delete next.slug;
      return next;
    });
  }, []);

  const openNew = useCallback(async () => {
    let start = BLANK;
    const kept = readLocalDraft();
    if (kept) {
      const title = kept.draft.titleAr.trim() || "بلا عنوان";
      const answer = await confirm(
        `وجدنا مقالًا جديدًا لم يُحفظ بعد: «${title}»، آخر كتابة فيه ${relativeTime(kept.at)}. تكملين منه؟`,
        { confirmLabel: "أكملي المقال", altLabel: "ابدئي مقالًا فارغًا", danger: false }
      );
      if (answer === true) start = kept.draft;
      else if (answer === "alt") clearLocalDraft();
      else return;
    }
    setEditorOpen(true);
    setEditorLoading(false);
    setDraft(start);
    setBaseline(serialize(BLANK));
    setSavedRow(null);
    setOpened(null);
    setErrors({});
    setSlugTouched(start !== BLANK && !!start.slug && start.slug !== slugify(start.titleAr));
    setSlugState({ kind: "idle" });
    setSavedAt(null);
    setShowPreview(false);
  }, [confirm]);

  const openArticle = useCallback(
    async (id: number) => {
      setEditorOpen(true);
      setEditorLoading(true);
      setDraft(null);
      setSavedAt(null);
      setShowPreview(false);
      setSlugState({ kind: "idle" });
      setErrors({});
      setOpened(null);
      try {
        const row = await rpc.articles.get<ArticleFull>({ id });
        const d = draftFromRow(row);
        setDraft(d);
        setBaseline(serialize(d));
        setSavedRow({ slug: row.slug, status: d.status });
        setOpened({ slug: row.slug, status: row.status, publishedAt: row.publishedAt });
        // An existing slug is already hers; retitling must not rewrite a live URL.
        setSlugTouched(true);
      } catch (e) {
        toast(e instanceof RpcError ? e.message : "تعذّر فتح المقال.", "bad");
        setEditorOpen(false);
      } finally {
        setEditorLoading(false);
      }
    },
    [toast]
  );

  // The header's "مقال جديد" button reaches this section only through a nonce.
  const seenNonce = useRef(newNonce);
  useEffect(() => {
    if (newNonce === seenNonce.current) return;
    seenNonce.current = newNonce;
    void openNew();
  }, [newNonce, openNew]);

  /* One-shot hints from the dashboard and the quick search: open this
     article, or start a new one. Read on the first render only. */
  const intentRef = useRef(intent);
  useEffect(() => {
    const i = intentRef.current;
    intentRef.current = null;
    if (!i) return;
    if (i === "new") void openNew();
    else if (i.startsWith("open:")) {
      const id = Number(i.slice(5));
      if (Number.isInteger(id) && id > 0) void openArticle(id);
    }
  }, [openNew, openArticle]);

  /* Only an article published before the last site publish has a page at its
     URL. Anything later is «منشور» in the dashboard and a 404 on the site. */
  const isLive = (st: string, publishedAt: string | null) => {
    const last = publishState?.lastPublishedAt;
    if (st !== "published" || !publishedAt || !last) return false;
    return new Date(publishedAt).getTime() <= new Date(last).getTime();
  };

  const liveSlug =
    opened && isLive(opened.status, opened.publishedAt) ? opened.slug : null;

  const closeNow = useCallback(() => {
    setEditorOpen(false);
    setDraft(null);
    setBaseline("");
    setShowPreview(false);
    setSavedAt(null);
  }, []);

  const closeEditor = useCallback(async () => {
    const live = liveRef.current;
    if (live.draft && serialize(live.draft) !== live.baseline) {
      const ok = await confirm("لديك تعديلات لم تُحفظ بعد. هل تغلقين المحرّر وتفقدينها؟", {
        confirmLabel: "أغلقي دون حفظ",
        danger: true,
      });
      if (!ok) return;
      // She chose to drop it, so the browser copy must not come back either.
      if (live.draft.id === null) clearLocalDraft();
    }
    closeNow();
  }, [confirm, closeNow]);

  const persist = useCallback(
    async (mode: "manual" | "auto"): Promise<boolean> => {
      const { draft: d, baseline: b } = liveRef.current;
      if (!d) return false;
      if (mode === "auto") {
        // Creating a row she never named, behind her back, is worse than
        // losing a draft she has not saved once.
        if (d.id === null) return false;
        if (serialize(d) === b) return false;
      }
      if (!d.titleAr.trim() || !d.slug.trim()) {
        if (mode === "manual") {
          setErrors({
            ...(d.titleAr.trim() ? {} : { titleAr: "اكتبي عنوان المقال بالعربية قبل الحفظ." }),
            ...(d.slug.trim() ? {} : { slug: "الرابط مطلوب قبل الحفظ." }),
          });
          focusFirstError();
        }
        return false;
      }

      setSaving(true);
      try {
        const payload = payloadOf(d);
        let savedId = d.id;
        if (d.id === null) {
          const row = await rpc.articles.create<ArticleFull>(payload);
          savedId = row.id;
          // It has a row now, and the row autosaves; the browser copy is done.
          clearLocalDraft();
          // The slug is a real URL from this moment on. Editing the title
          // afterwards must not quietly rewrite it out from under the article.
          setSlugTouched(true);
        } else {
          await rpc.articles.update<ArticleFull>({ id: d.id, ...payload });
        }
        const stamped: Draft = { ...d, id: savedId };
        setDraft((cur) => (cur ? { ...cur, id: savedId } : cur));
        setBaseline(serialize(stamped));
        setSavedRow({ slug: payload.slug, status: payload.status });
        setSavedAt(new Date().toISOString());
        setRefreshNonce((n) => n + 1);
        onCountsChanged();
        if (mode === "manual") {
          toast(
            payload.status === "published" && liveSlug === null
              ? "حُفظ المقال ✓ — يظهر للزوّار بعد «نشر على الموقع»."
              : "حُفظ المقال ✓"
          );
        }
        return true;
      } catch (e) {
        toast(e instanceof RpcError ? e.message : "تعذّر حفظ المقال.", "bad");
        return false;
      } finally {
        setSaving(false);
      }
    },
    [toast, onCountsChanged, liveSlug]
  );

  useEffect(() => {
    if (!editorOpen) return;
    const t = setInterval(() => {
      void persist("auto");
    }, 30000);
    return () => clearInterval(t);
  }, [editorOpen, persist]);

  const draftSlug = draft ? draft.slug.trim() : "";
  const draftId = draft ? draft.id : null;
  useEffect(() => {
    if (!editorOpen) return;
    if (!draftSlug) {
      setSlugState({ kind: "idle" });
      return;
    }
    setSlugState({ kind: "checking" });
    let cancelled = false;
    const t = setTimeout(() => {
      rpc.articles
        .slugAvailable<{ available: boolean; reason: string | null }>({
          slug: draftSlug,
          ...(draftId !== null ? { exceptId: draftId } : {}),
        })
        .then((r) => {
          if (cancelled) return;
          setSlugState(r.available ? { kind: "free" } : { kind: "taken", reason: r.reason });
        })
        .catch(() => {
          // A failed check is not an answer; stay quiet and let the save decide.
          if (!cancelled) setSlugState({ kind: "idle" });
        });
    }, 400);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [editorOpen, draftSlug, draftId]);

  const saveAndClose = async () => {
    const ok = await persist("manual");
    if (ok) closeNow();
  };

  /* A LinkedIn import is social writing, not an article. Straight off the
     importer it still has the hook as its title, the emoji, and whatever
     shorthand the feed forgives — publishing it in one tap from this list,
     unread, is the one accident this screen can cause. So the toggle asks, and
     the answer it offers first is the editor. Once she has opened and saved it,
     updatedAt moves and the question stops being asked. */
  const untouchedImport = (row: ArticleRow) =>
    !!row.fromLinkedIn &&
    row.status === "draft" &&
    Math.abs(new Date(row.updatedAt).getTime() - new Date(row.createdAt).getTime()) < 2000;

  const toggleRowStatus = async (row: ArticleRow) => {
    const next = row.status === "published" ? "draft" : "published";

    if (next === "published" && untouchedImport(row)) {
      const answer = await confirm(
        `«${row.titleAr}» جاء من LinkedIn ولم تفتحيه بعد. يُنشر كما هو؟`,
        { confirmLabel: "انشريه كما هو", altLabel: "افتحي المحرّر", danger: false }
      );
      // Escape means she changed her mind — not "open the editor". A dialog
      // that opens something when you dismiss it is a dialog you cannot leave.
      if (answer === "alt") {
        void openArticle(row.id);
        return;
      }
      if (!answer) return;
    }

    setBusyId(row.id);
    try {
      const updated = await rpc.articles.update<ArticleFull>({ id: row.id, status: next });
      setItems((list) =>
        list.map((i) =>
          i.id === row.id
            ? {
                ...i,
                status: updated.status,
                publishedAt: updated.publishedAt,
                scheduledAt: updated.scheduledAt,
              }
            : i
        )
      );
      onCountsChanged();
      toast(
        next === "published"
          ? "حُفظ كمنشور ✓ — يظهر للزوّار بعد «نشر على الموقع» في الأعلى."
          : "أصبح المقال مسودة ✓ — يختفي عن الموقع بعد «نشر على الموقع»."
      );
    } catch (e) {
      toast(e instanceof RpcError ? e.message : "تعذّر تغيير حالة المقال.", "bad");
    } finally {
      setBusyId(null);
    }
  };

  const duplicateRow = async (row: ArticleRow) => {
    setBusyId(row.id);
    try {
      const copy = await rpc.articles.duplicate<ArticleFull>({ id: row.id });
      toast(`أُنشئت نسخة كمسودة: ${copy.slug} ✓`);
      setRefreshNonce((n) => n + 1);
      onCountsChanged();
    } catch (e) {
      toast(e instanceof RpcError ? e.message : "تعذّر نسخ المقال.", "bad");
    } finally {
      setBusyId(null);
    }
  };

  const deleteRow = async (row: ArticleRow) => {
    const ok = await confirm(`سيُحذف «${row.titleAr}» نهائيًا، ولا يمكن التراجع عن ذلك.`, {
      confirmLabel: "احذفي المقال",
      danger: true,
    });
    if (!ok) return;
    setBusyId(row.id);
    try {
      await rpc.articles.delete({ id: row.id });
      toast("حُذف المقال ✓");
      if (items.length === 1 && page > 1) setPage(page - 1);
      else setRefreshNonce((n) => n + 1);
      onCountsChanged();
    } catch (e) {
      toast(e instanceof RpcError ? e.message : "تعذّر حذف المقال.", "bad");
    } finally {
      setBusyId(null);
    }
  };

  const bulkSetStatus = async (next: "draft" | "published") => {
    if (!selected.length) return;

    /* The per-row toggle refuses to publish an unread LinkedIn import without
       asking. Ticking the same rows and pressing «نشر» reached the same place
       with no question at all, which made that guard decorative. */
    if (next === "published") {
      const unread = items.filter((i) => selected.includes(i.id) && untouchedImport(i));
      if (unread.length) {
        const answer = await confirm(
          `${unread.length} من المقالات المحدَّدة جاءت من LinkedIn ولم تفتحيها بعد. تُنشر كما هي؟`,
          { confirmLabel: "انشريها كما هي", altLabel: "افتحي الأول", danger: false }
        );
        if (answer === "alt") {
          void openArticle(unread[0].id);
          return;
        }
        if (!answer) return;
      }
    }

    if (next === "draft") {
      const ok = await confirm(
        `سيُخفى ${selected.length} مقال عن الموقع ويعود مسودة. هل تتابعين؟`,
        { confirmLabel: "حوّليها إلى مسودة", danger: false }
      );
      if (!ok) return;
    }
    try {
      const r = await rpc.articles.bulkStatus<{ updated: number }>({ ids: selected, status: next });
      toast(
        next === "published"
          ? `حُفظ ${r.updated} مقال كمنشور ✓ — تظهر للزوّار بعد «نشر على الموقع».`
          : `أصبح ${r.updated} مقال مسودة ✓ — تختفي عن الموقع بعد «نشر على الموقع».`
      );
      setSelected([]);
      setRefreshNonce((n) => n + 1);
      onCountsChanged();
    } catch (e) {
      toast(e instanceof RpcError ? e.message : "تعذّر تنفيذ العملية.", "bad");
    }
  };

  const bulkRemove = async () => {
    if (!selected.length) return;
    const ok = await confirm(
      `سيُحذف ${selected.length} مقال نهائيًا، ولا يمكن التراجع عن ذلك.`,
      { confirmLabel: "احذفيها", danger: true }
    );
    if (!ok) return;
    try {
      const r = await rpc.articles.bulkDelete<{ deleted: number }>({ ids: selected });
      toast(`حُذف ${r.deleted} مقال ✓`);
      const remaining = items.length - selected.length;
      setSelected([]);
      if (remaining <= 0 && page > 1) setPage(page - 1);
      else setRefreshNonce((n) => n + 1);
      onCountsChanged();
    } catch (e) {
      toast(e instanceof RpcError ? e.message : "تعذّر حذف المقالات.", "bad");
    }
  };

  const words = useMemo(() => (draft ? countWords(draft.bodyAr) : 0), [draft]);
  const previewHtml = useMemo(
    () => (showPreview && draft ? markdownToHtml(draft.bodyAr) : ""),
    [showPreview, draft]
  );

  const publicUrl = liveSlug ? `${SITE_URL}/blog/${liveSlug}/` : "";
  // A renamed slug is not live until the next publish either.
  const canOpenPublic =
    liveSlug !== null && savedRow !== null && savedRow.status === "published" && savedRow.slug === liveSlug;

  const onPreview = () => {
    if (!draft) return;
    // A draft has no public page; showing the markdown here beats a 404.
    if (canOpenPublic) window.open(publicUrl, "_blank", "noopener,noreferrer");
    else setShowPreview((v) => !v);
  };

  const allOnPageSelected = items.length > 0 && selected.length === items.length;

  /* `editorLoading` is only ever true while an existing article is on its way
     in, so the dialog header must not flash «مقال جديد» in the meantime. */
  const editingExisting = editorLoading || draft?.id != null;

  const linkedInView = (
    <LinkedInInbox
      toast={toast}
      confirm={confirm}
      onCountChanged={setLiWaiting}
      onConverted={(articleId) => {
        /* The draft exists; the point was never the queue. Land her in the
           editor for the article she just made, with the blog list behind it. */
        setView("articles");
        setRefreshNonce((n) => n + 1);
        onCountsChanged();
        void openArticle(articleId);
      }}
    />
  );

  return (
    <>
      <div className="adm-toolbar2">
        <Segmented<"articles" | "linkedin">
          value={view}
          onChange={setView}
          ariaLabel="ما الذي تعرضينه"
          options={[
            { value: "articles", label: "المقالات" },
            { value: "linkedin", label: "من LinkedIn", count: liWaiting || undefined },
          ]}
        />
      </div>

      {view === "linkedin" ? (
        linkedInView
      ) : (
        <>
      {/* Saving an article and publishing the site are two different acts, and
          nothing on this screen used to say so — «منشور» here only means the
          dashboard considers it ready. Asked twice where the blog was, this is
          half the answer; the other half was calling the section المدونة. */}
      {keptDraft && (
        <div className="adm-callout" style={{ cursor: "default", flexWrap: "wrap" }}>
          <p>
            مقال جديد لم يُحفظ بعد: «{keptDraft.draft.titleAr.trim() || "بلا عنوان"}»، آخر كتابة
            فيه {relativeTime(keptDraft.at)}.
          </p>
          <button type="button" className="btn btn-gold" onClick={() => void openNew()}>
            أكملي المقال
          </button>
        </div>
      )}

      <p className="adm-note adm-steps">
        <b>١</b> اكتبي المقال واحفظيه · <b>٢</b> اجعلي حالته «منشور» · <b>٣</b> اضغطي «نشر على
        الموقع» في أعلى الصفحة ليظهر للزوّار على{" "}
        <span dir="ltr">raheeqkanjo.com/blog</span>
      </p>

      <Toolbar
        search={search}
        onSearch={setSearch}
        placeholder="بحث بالعنوان أو الرابط…"
      >
        <Segmented<StatusFilter>
          value={status}
          onChange={setStatus}
          ariaLabel="تصفية المقالات بالحالة"
          options={[
            { value: "all", label: "الكل" },
            { value: "published", label: "منشورة" },
            { value: "draft", label: "مسودات" },
            { value: "scheduled", label: "مجدولة" },
          ]}
        />
        {/* Here and not only under «من LinkedIn»: pasting makes a draft in this
            very list, so it belongs beside it. The queue is for the archive. */}
        <button className="btn btn-ghost" onClick={() => setPasteOpen(true)}>
          ألصقي من LinkedIn
        </button>
      </Toolbar>

      {selected.length > 0 && (
        <div className="adm-bulkbar">
          <span>{selected.length} مقال محدَّد</span>
          <button className="adm-link" onClick={() => void bulkSetStatus("published")}>
            نشر
          </button>
          <button className="adm-link" onClick={() => void bulkSetStatus("draft")}>
            تحويل إلى مسودة
          </button>
          <button className="adm-link adm-danger" onClick={() => void bulkRemove()}>
            حذف
          </button>
          <button
            className="adm-link"
            style={{ marginInlineStart: "auto" }}
            onClick={() =>
              setSelected(allOnPageSelected ? [] : items.map((i) => i.id))
            }
          >
            {allOnPageSelected ? "إلغاء التحديد" : "تحديد كل الصفحة"}
          </button>
        </div>
      )}

      {loading ? (
        <Loading label="جارٍ تحميل المقالات…" />
      ) : listError ? (
        <LoadError message={listError} onRetry={() => setRefreshNonce((n) => n + 1)} />
      ) : items.length === 0 ? (
        query || status !== "all" ? (
          <EmptyState
            title="لا مقال يطابق البحث"
            body="جرّبي كلمة أخرى، أو أعيدي التصفية إلى «الكل» لرؤية كل ما كتبتِه."
            actionLabel="عرض كل المقالات"
            onAction={() => {
              setSearch("");
              setStatus("all");
            }}
          />
        ) : (
          pendingImport.length ? (
            <EmptyState
              title={`${pendingImport.length} مقالات منشورة على موقعك لم تصل إلى اللوحة بعد`}
              body="كُتبت قبل هذه اللوحة، فهي ما زالت ملفات على المستودع وتظهر للزوار كالمعتاد. استوردِيها مرة واحدة لتصبح قابلة للتحرير من هنا."
              actionLabel={importing ? "جارٍ الاستيراد…" : "استوردي المقالات"}
              onAction={importing ? () => {} : runImport}
            />
          ) : (
            <EmptyState
              title="لا توجد مقالات بعد"
              body={
                importProblem
                  ? `هنا تعيش مقالات مدوّنتك. تعذّر التحقق من وجود مقالات قديمة على المستودع (${importProblem})`
                  : "هنا تعيش مقالات مدوّنتك: تكتبينها، تجدولينها، وتنشرينها على الموقع. ابدئي بأول مقال."
              }
              actionLabel="مقال جديد"
              onAction={() => void openNew()}
            />
          )
        )
      ) : (
        <div className="adm-list">
          {items.map((row) => {
            const isSelected = selected.includes(row.id);
            const scheduled = row.status !== "published" && !!row.scheduledAt;
            /* Until the publish state arrives, «منشور» is all that is known. */
            const waitingForPublish =
              row.status === "published" && publishState !== null && !isLive(row.status, row.publishedAt);
            const chip = scheduled
              ? { cls: "scheduled", label: "مجدول" }
              : waitingForPublish
                ? { cls: "draft", label: "جاهز للنشر" }
                : row.status === "published"
                  ? { cls: "published", label: "منشور" }
                  : { cls: "draft", label: "مسودة" };
            const when = scheduled
              ? `يُنشر ${formatDate(row.scheduledAt)}`
              : row.status === "published"
                ? `نُشر ${formatDate(row.publishedAt)}`
                : `آخر تعديل ${relativeTime(row.updatedAt)}`;

            return (
              <div className={`adm-item ${isSelected ? "selected" : ""}`} key={row.id}>
                <input
                  type="checkbox"
                  className="adm-checkbox"
                  checked={isSelected}
                  aria-label={`تحديد ${row.titleAr}`}
                  onChange={(e) => {
                    // Read the box now: the updater below runs during a later
                    // render, when the DOM node may already say something else.
                    const on = e.target.checked;
                    setSelected((prev) =>
                      on ? [...prev, row.id] : prev.filter((id) => id !== row.id)
                    );
                  }}
                />
                <div className="adm-item-main">
                  <button
                    type="button"
                    className="adm-item-open adm-item-title"
                    disabled={busyId === row.id}
                    onClick={() => void openArticle(row.id)}
                  >
                    {row.titleAr}
                  </button>
                  <p className="adm-item-sub" dir="ltr">
                    /blog/{row.slug}/
                  </p>
                  <div className="adm-item-meta">
                    <span className={`adm-chip ${chip.cls}`}>{chip.label}</span>
                    {row.fromLinkedIn && <span className="adm-chip">من LinkedIn</span>}
                    <span>{when}</span>
                    <span>{minutesLabel(row.readingMinutes ?? 1)} قراءة</span>
                    {row.category && <span>{row.category}</span>}
                  </div>
                </div>
                <div className="adm-item-actions">
                  <Toggle
                    checked={row.status === "published"}
                    disabled={busyId === row.id}
                    label={
                      row.status === "published"
                        ? `إعادة «${row.titleAr}» إلى المسودات`
                        : `جعل «${row.titleAr}» منشورًا`
                    }
                    onChange={() => void toggleRowStatus(row)}
                  />
                  <button
                    type="button"
                    className="adm-link"
                    disabled={busyId === row.id}
                    onClick={() => void openArticle(row.id)}
                    aria-label={`تحرير «${row.titleAr}»`}
                  >
                    تحرير
                  </button>
                  <button
                    type="button"
                    className="adm-link"
                    disabled={busyId === row.id}
                    onClick={() => void duplicateRow(row)}
                    aria-label={`نسخ «${row.titleAr}»`}
                  >
                    نسخ
                  </button>
                  <button
                    type="button"
                    className="adm-link adm-danger"
                    disabled={busyId === row.id}
                    onClick={() => void deleteRow(row)}
                    aria-label={`حذف «${row.titleAr}»`}
                  >
                    حذف
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <Pagination page={page} perPage={PER_PAGE} total={total} onPage={setPage} />
        </>
      )}

      <LinkedInPasteDialog
        open={pasteOpen}
        onClose={() => setPasteOpen(false)}
        toast={toast}
        onDrafted={(articleId) => {
          setPasteOpen(false);
          setRefreshNonce((n) => n + 1);
          onCountsChanged();
          void openArticle(articleId);
        }}
        onQueued={() => setLiWaiting((n) => n + 1)}
      />

      {/* Outside the view switch: converting a LinkedIn post opens this very
          editor, and it must survive the switch back to the articles view. */}
      <Dialog
        open={editorOpen}
        onClose={() => void closeEditor()}
        width={880}
        title={editingExisting ? "تحرير المقال" : "مقال جديد"}
        subtitle={
          editingExisting
            ? "يُحفظ تلقائيًا كل نصف دقيقة أثناء الكتابة."
            : "يُحفظ في هذا المتصفح أثناء الكتابة، وفي اللوحة عند الضغط على «حفظ»."
        }
        footer={
          <>
            <button
              className="btn btn-gold"
              disabled={saving || editorLoading || !draft}
              onClick={() => void saveAndClose()}
            >
              {saving ? "جارٍ الحفظ…" : "حفظ"}
            </button>
            <button className="btn btn-ghost" disabled={!draft} onClick={onPreview}>
              {canOpenPublic ? "فتحه على الموقع" : showPreview ? "إخفاء المعاينة" : "معاينة"}
            </button>
            <button className="adm-link" onClick={() => void closeEditor()}>
              إلغاء
            </button>
            <span
              className={`adm-saved ${!dirty && savedLabel ? "on" : ""}`}
              style={{ marginInlineStart: "auto" }}
            >
              {dirty ? "تعديلات لم تُحفظ بعد" : savedLabel}
            </span>
          </>
        }
      >
        {editorLoading || !draft ? (
          <Loading label="جارٍ فتح المقال…" />
        ) : (
          <>
            <BilingualField
              label="العنوان"
              required
              error={errors.titleAr}
              valueAr={draft.titleAr}
              valueEn={draft.titleEn}
              onAr={(v) =>
                setDraft((d) =>
                  d ? { ...d, titleAr: v, ...(slugTouched ? {} : { slug: slugify(v) }) } : d
                )
              }
              onEn={(v) => patch({ titleEn: v })}
              placeholder="عنوان المقال كما يظهر على الموقع"
            />

            <Field
              label="الرابط"
              required
              error={errors.slug}
              hint={`${SITE_URL}/blog/${draft.slug || "…"}/`}
            >
              <input
                aria-invalid={errors.slug ? true : undefined}
                dir="ltr"
                value={draft.slug}
                placeholder="my-article"
                onChange={(e) => {
                  setSlugTouched(true);
                  patch({ slug: e.target.value });
                }}
              />
            </Field>
            {slugState.kind === "checking" && (
              <small className="adm-field-hint">جارٍ التحقق من الرابط…</small>
            )}
            {slugState.kind === "free" && (
              <small className="adm-field-hint">
                <b className="adm-ok">الرابط متاح ✓</b>
              </small>
            )}
            {slugState.kind === "taken" && (
              <p className="adm-err" role="alert">
                {slugState.reason === "format"
                  ? "الرابط يقبل حروفًا لاتينية صغيرة وأرقامًا وشرطات فقط."
                  : "هذا الرابط مستخدم في مقال آخر."}
              </p>
            )}

            <BilingualField
              label="المقتطف"
              multiline
              rows={3}
              valueAr={draft.excerptAr}
              valueEn={draft.excerptEn}
              onAr={(v) => patch({ excerptAr: v })}
              onEn={(v) => patch({ excerptEn: v })}
              hint="سطران يظهران تحت العنوان في قائمة المدوّنة وفي نتائج البحث."
            />

            <ImageField
              label="صورة الغلاف"
              value={draft.coverImage}
              onChange={(url) => patch({ coverImage: url })}
              onError={(m) => toast(m, "bad")}
              hint="تظهر أعلى المقال وفي بطاقات المشاركة على الشبكات."
            />

            <div className="adm-grid-2">
              <Field label="التصنيف" hint="تصنيف واحد قصير، مثل: التوظيف.">
                <input
                  dir="rtl"
                  value={draft.category}
                  onChange={(e) => patch({ category: e.target.value })}
                />
              </Field>
              <Field label="الوسوم" hint="افصلي بينها بفاصلة — حتى ٢٠ وسمًا.">
                <input
                  dir="rtl"
                  value={draft.tags}
                  placeholder="سيرة ذاتية، مقابلات، لينكدإن"
                  onChange={(e) => patch({ tags: e.target.value })}
                />
              </Field>
            </div>

            <Field
              as="div"
              label="المقال"
              hint={`${words} كلمة · ${minutesLabel(readingMinutes(words))} قراءة تقريبًا`}
            >
              {/* Remounted per article: the editor decides once, on the text it
                  was handed, whether it can draw this post at all. */}
              <ArticleEditor
                key={draft.id ?? "new"}
                value={draft.bodyAr}
                onChange={(md) => patch({ bodyAr: md })}
                ariaLabel="نص المقال"
              />
            </Field>

            {showPreview && !canOpenPublic && (
              <div
                className="adm-preview-frame"
                dir="rtl"
                style={{ overflowY: "auto", padding: "16px 20px", marginBottom: 16 }}
                dangerouslySetInnerHTML={{ __html: previewHtml }}
              />
            )}

            <div className="adm-grid-2">
              <Field
                label="الحالة"
                hint={
                  draft.status === "published" && !canOpenPublic
                    ? "«منشور» يعني أنه جاهز. يظهر للزوّار بعد الضغط على «نشر على الموقع» في الأعلى."
                    : undefined
                }
              >
                <select
                  value={draft.status}
                  onChange={(e) =>
                    patch({ status: e.target.value === "published" ? "published" : "draft" })
                  }
                >
                  <option value="draft">مسودة</option>
                  <option value="published">منشور</option>
                </select>
              </Field>
              <Field
                label="جدولة النشر"
                hint="المقال المجدول ينشر نفسه في هذا الموعد دون تدخّل منك؛ اتركيه فارغًا إن لم ترغبي في الجدولة."
              >
                <input
                  type="datetime-local"
                  dir="ltr"
                  disabled={draft.status === "published"}
                  value={draft.scheduledAt}
                  onChange={(e) => patch({ scheduledAt: e.target.value })}
                />
              </Field>
            </div>
          </>
        )}
      </Dialog>
    </>
  );
}
