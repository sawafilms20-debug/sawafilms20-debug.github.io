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
import { t, useLang } from "../i18n";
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
  /** The public site serves a page at this slug right now (server-side
   *  record of the last publish). Older servers leave it out. */
  onSite?: boolean;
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

/** «5 دقائق» / "5 min". Called at render time only (t() reads the language). */
function minutesLabel(n: number): string {
  return t(n >= 3 && n <= 10 ? `${n} دقائق` : `${n} دقيقة`, `${n} min`);
}

/** An English counted noun: "1 article", "3 articles". The Arabic beside it
 *  keeps the wording it always had. */
function enCount(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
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
  const lang = useLang();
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
      toast(
        t(
          `استُوردت ${r.articles} مقالة ✓`,
          `${enCount(r.articles, "article", "articles")} imported ✓`
        )
      );
      setPendingImport([]);
      setRefreshNonce((n) => n + 1);
      onCountsChanged();
    } catch (e) {
      toast(
        e instanceof RpcError ? e.message : t("تعذّر استيراد المقالات.", "Could not import the articles."),
        "bad"
      );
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
    onSite?: boolean;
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
        setListError(
          e instanceof RpcError ? e.message : t("تعذّر تحميل المقالات.", "Could not load the articles.")
        );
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
    const render = () =>
      setSavedLabel(t(`حُفظ ${relativeTime(savedAt)}`, `Saved ${relativeTime(savedAt)}`));
    render();
    const timer = setInterval(render, 20000);
    return () => clearInterval(timer);
    // `lang`: the label is text, so a language switch redraws it at once.
  }, [savedAt, lang]);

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
      const title = kept.draft.titleAr.trim() || t("بلا عنوان", "Untitled");
      const answer = await confirm(
        t(
          `وجدنا مقالًا جديدًا لم يُحفظ بعد: «${title}»، آخر كتابة فيه ${relativeTime(kept.at)}. تكملين منه؟`,
          `There is a new article that was never saved: “${title}”, last edited ${relativeTime(kept.at)}. Continue with it?`
        ),
        {
          confirmLabel: t("أكملي المقال", "Continue the article"),
          altLabel: t("ابدئي مقالًا فارغًا", "Start a blank article"),
          danger: false,
        }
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
        setOpened({ slug: row.slug, status: row.status, publishedAt: row.publishedAt, onSite: row.onSite });
        // An existing slug is already hers; retitling must not rewrite a live URL.
        setSlugTouched(true);
      } catch (e) {
        toast(e instanceof RpcError ? e.message : t("تعذّر فتح المقال.", "Could not open the article."), "bad");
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

  /* Whether the site serves a page at this article's URL. The server keeps
     that record (site_articles); the dates alone cannot say it, because an
     article taken down and switched back to «منشور» keeps its old date but has
     no page until the next publish. The date comparison is only the fallback
     for a server that does not send it yet. */
  const isLive = (r: { status: string; publishedAt: string | null; onSite?: boolean }) => {
    if (typeof r.onSite === "boolean") return r.onSite;
    const last = publishState?.lastPublishedAt;
    if (r.status !== "published" || !r.publishedAt || !last) return false;
    return new Date(r.publishedAt).getTime() <= new Date(last).getTime();
  };

  const liveSlug = opened && isLive(opened) ? opened.slug : null;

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
      const ok = await confirm(
        t(
          "لديك تعديلات لم تُحفظ بعد. هل تغلقين المحرّر وتفقدينها؟",
          "You have unsaved changes. Close the editor and lose them?"
        ),
        {
          confirmLabel: t("أغلقي دون حفظ", "Close without saving"),
          danger: true,
        }
      );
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
            ...(d.titleAr.trim()
              ? {}
              : {
                  titleAr: t(
                    "اكتبي عنوان المقال بالعربية قبل الحفظ.",
                    "Write the article’s Arabic title before saving."
                  ),
                }),
            ...(d.slug.trim()
              ? {}
              : { slug: t("الرابط مطلوب قبل الحفظ.", "The link is required before saving.") }),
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
              ? t(
                  "حُفظ المقال ✓ — يظهر للزوّار بعد «نشر على الموقع».",
                  "Article saved ✓ — visitors see it after “Publish to site”."
                )
              : t("حُفظ المقال ✓", "Article saved ✓")
          );
        }
        return true;
      } catch (e) {
        toast(e instanceof RpcError ? e.message : t("تعذّر حفظ المقال.", "Could not save the article."), "bad");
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
        t(
          `«${row.titleAr}» جاء من LinkedIn ولم تفتحيه بعد. يُنشر كما هو؟`,
          `“${row.titleAr}” came from LinkedIn and has not been opened yet. Publish it as it is?`
        ),
        {
          confirmLabel: t("انشريه كما هو", "Publish as it is"),
          altLabel: t("افتحي المحرّر", "Open the editor"),
          danger: false,
        }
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
          ? t(
              "حُفظ كمنشور ✓ — يظهر للزوّار بعد «نشر على الموقع» في الأعلى.",
              "Saved as published ✓ — visitors see it after “Publish to site” at the top."
            )
          : t(
              "أصبح المقال مسودة ✓ — يختفي عن الموقع بعد «نشر على الموقع».",
              "The article is a draft now ✓ — it leaves the site after “Publish to site”."
            )
      );
    } catch (e) {
      toast(
        e instanceof RpcError ? e.message : t("تعذّر تغيير حالة المقال.", "Could not change the article’s status."),
        "bad"
      );
    } finally {
      setBusyId(null);
    }
  };

  const duplicateRow = async (row: ArticleRow) => {
    setBusyId(row.id);
    try {
      const copy = await rpc.articles.duplicate<ArticleFull>({ id: row.id });
      toast(t(`أُنشئت نسخة كمسودة: ${copy.slug} ✓`, `Copy created as a draft: ${copy.slug} ✓`));
      setRefreshNonce((n) => n + 1);
      onCountsChanged();
    } catch (e) {
      toast(e instanceof RpcError ? e.message : t("تعذّر نسخ المقال.", "Could not duplicate the article."), "bad");
    } finally {
      setBusyId(null);
    }
  };

  const deleteRow = async (row: ArticleRow) => {
    const ok = await confirm(
      t(
        `سيُحذف «${row.titleAr}» نهائيًا، ولا يمكن التراجع عن ذلك.`,
        `“${row.titleAr}” will be deleted for good. This cannot be undone.`
      ),
      {
        confirmLabel: t("احذفي المقال", "Delete the article"),
        danger: true,
      }
    );
    if (!ok) return;
    setBusyId(row.id);
    try {
      await rpc.articles.delete({ id: row.id });
      toast(t("حُذف المقال ✓", "Article deleted ✓"));
      if (items.length === 1 && page > 1) setPage(page - 1);
      else setRefreshNonce((n) => n + 1);
      onCountsChanged();
    } catch (e) {
      toast(e instanceof RpcError ? e.message : t("تعذّر حذف المقال.", "Could not delete the article."), "bad");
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
          t(
            `${unread.length} من المقالات المحدَّدة جاءت من LinkedIn ولم تفتحيها بعد. تُنشر كما هي؟`,
            unread.length === 1
              ? "1 of the selected articles came from LinkedIn and has not been opened yet. Publish it as it is?"
              : `${unread.length} of the selected articles came from LinkedIn and have not been opened yet. Publish them as they are?`
          ),
          {
            confirmLabel: t("انشريها كما هي", "Publish as they are"),
            altLabel: t("افتحي الأول", "Open the first one"),
            danger: false,
          }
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
        t(
          `سيُخفى ${selected.length} مقال عن الموقع ويعود مسودة. هل تتابعين؟`,
          selected.length === 1
            ? "1 article will be taken off the site and become a draft again. Continue?"
            : `${selected.length} articles will be taken off the site and become drafts again. Continue?`
        ),
        { confirmLabel: t("حوّليها إلى مسودة", "Switch to draft"), danger: false }
      );
      if (!ok) return;
    }
    try {
      const r = await rpc.articles.bulkStatus<{ updated: number }>({ ids: selected, status: next });
      toast(
        next === "published"
          ? t(
              `حُفظ ${r.updated} مقال كمنشور ✓ — تظهر للزوّار بعد «نشر على الموقع».`,
              `${enCount(r.updated, "article", "articles")} saved as published ✓ — visitors see them after “Publish to site”.`
            )
          : t(
              `أصبح ${r.updated} مقال مسودة ✓ — تختفي عن الموقع بعد «نشر على الموقع».`,
              `${enCount(r.updated, "article", "articles")} switched to draft ✓ — they leave the site after “Publish to site”.`
            )
      );
      setSelected([]);
      setRefreshNonce((n) => n + 1);
      onCountsChanged();
    } catch (e) {
      toast(e instanceof RpcError ? e.message : t("تعذّر تنفيذ العملية.", "Could not complete the action."), "bad");
    }
  };

  const bulkRemove = async () => {
    if (!selected.length) return;
    const ok = await confirm(
      t(
        `سيُحذف ${selected.length} مقال نهائيًا، ولا يمكن التراجع عن ذلك.`,
        `${enCount(selected.length, "article", "articles")} will be deleted for good. This cannot be undone.`
      ),
      { confirmLabel: t("احذفيها", "Delete"), danger: true }
    );
    if (!ok) return;
    try {
      const r = await rpc.articles.bulkDelete<{ deleted: number }>({ ids: selected });
      toast(t(`حُذف ${r.deleted} مقال ✓`, `${enCount(r.deleted, "article", "articles")} deleted ✓`));
      const remaining = items.length - selected.length;
      setSelected([]);
      if (remaining <= 0 && page > 1) setPage(page - 1);
      else setRefreshNonce((n) => n + 1);
      onCountsChanged();
    } catch (e) {
      toast(e instanceof RpcError ? e.message : t("تعذّر حذف المقالات.", "Could not delete the articles."), "bad");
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
          ariaLabel={t("ما الذي تعرضينه", "What to show")}
          options={[
            { value: "articles", label: t("المقالات", "Articles") },
            { value: "linkedin", label: t("من LinkedIn", "From LinkedIn"), count: liWaiting || undefined },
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
            {t(
              `مقال جديد لم يُحفظ بعد: «${keptDraft.draft.titleAr.trim() || "بلا عنوان"}»، آخر كتابة فيه ${relativeTime(keptDraft.at)}.`,
              `A new article that was never saved: “${keptDraft.draft.titleAr.trim() || "Untitled"}”, last edited ${relativeTime(keptDraft.at)}.`
            )}
          </p>
          <button type="button" className="btn btn-gold" onClick={() => void openNew()}>
            {t("أكملي المقال", "Continue the article")}
          </button>
        </div>
      )}

      {/* Each number stays with its own words when the line wraps. */}
      <p className="adm-note adm-steps">
        <span>
          <b>1</b> {t("اكتبي المقال واحفظيه", "Write the article and save it")}
        </span>
        <span>
          <b>2</b> {t("اجعلي حالته «منشور»", "Set its status to “Published”")}
        </span>
        <span>
          <b>3</b>{" "}
          {t(
            "اضغطي «نشر على الموقع» في أعلى الصفحة ليظهر للزوّار على",
            "Press “Publish to site” at the top of the page so visitors see it at"
          )}{" "}
          <span dir="ltr">raheeqkanjo.com/blog</span>
        </span>
      </p>

      <Toolbar
        search={search}
        onSearch={setSearch}
        placeholder={t("بحث بالعنوان أو الرابط…", "Search by title or link…")}
      >
        <Segmented<StatusFilter>
          value={status}
          onChange={setStatus}
          ariaLabel={t("تصفية المقالات بالحالة", "Filter articles by status")}
          options={[
            { value: "all", label: t("الكل", "All") },
            { value: "published", label: t("منشورة", "Published") },
            { value: "draft", label: t("مسودات", "Drafts") },
            { value: "scheduled", label: t("مجدولة", "Scheduled") },
          ]}
        />
        {/* Here and not only under «من LinkedIn»: pasting makes a draft in this
            very list, so it belongs beside it. The queue is for the archive. */}
        <button className="btn btn-ghost" onClick={() => setPasteOpen(true)}>
          {t("ألصقي من LinkedIn", "Paste from LinkedIn")}
        </button>
      </Toolbar>

      {selected.length > 0 && (
        <div className="adm-bulkbar">
          <span>
            {t(
              `${selected.length} مقال محدَّد`,
              `${enCount(selected.length, "article", "articles")} selected`
            )}
          </span>
          <button className="adm-link" onClick={() => void bulkSetStatus("published")}>
            {t("نشر", "Publish")}
          </button>
          <button className="adm-link" onClick={() => void bulkSetStatus("draft")}>
            {t("تحويل إلى مسودة", "Switch to draft")}
          </button>
          <button className="adm-link adm-danger" onClick={() => void bulkRemove()}>
            {t("حذف", "Delete")}
          </button>
          <button
            className="adm-link"
            style={{ marginInlineStart: "auto" }}
            onClick={() =>
              setSelected(allOnPageSelected ? [] : items.map((i) => i.id))
            }
          >
            {allOnPageSelected
              ? t("إلغاء التحديد", "Clear selection")
              : t("تحديد كل الصفحة", "Select all on this page")}
          </button>
        </div>
      )}

      {loading ? (
        <Loading label={t("جارٍ تحميل المقالات…", "Loading articles…")} />
      ) : listError ? (
        <LoadError message={listError} onRetry={() => setRefreshNonce((n) => n + 1)} />
      ) : items.length === 0 ? (
        query || status !== "all" ? (
          <EmptyState
            title={t("لا مقال يطابق البحث", "No article matches your search")}
            body={t(
              "جرّبي كلمة أخرى، أو أعيدي التصفية إلى «الكل» لرؤية كل ما كتبتِه.",
              "Try another word, or set the filter back to “All” to see everything you have written."
            )}
            actionLabel={t("عرض كل المقالات", "Show all articles")}
            onAction={() => {
              setSearch("");
              setStatus("all");
            }}
          />
        ) : (
          pendingImport.length ? (
            <EmptyState
              title={t(
                `${pendingImport.length} مقالات منشورة على موقعك لم تصل إلى اللوحة بعد`,
                pendingImport.length === 1
                  ? "1 published article on your site is not in the dashboard yet"
                  : `${pendingImport.length} published articles on your site are not in the dashboard yet`
              )}
              body={t(
                "كُتبت قبل هذه اللوحة، فهي ما زالت ملفات على المستودع وتظهر للزوار كالمعتاد. استوردِيها مرة واحدة لتصبح قابلة للتحرير من هنا.",
                "They were written before this dashboard, so they are still files in the repository and visitors see them as usual. Import them once to edit them from here."
              )}
              actionLabel={importing ? t("جارٍ الاستيراد…", "Importing…") : t("استوردي المقالات", "Import the articles")}
              onAction={importing ? () => {} : runImport}
            />
          ) : (
            <EmptyState
              title={t("لا توجد مقالات بعد", "No articles yet")}
              body={
                importProblem
                  ? t(
                      `هنا تعيش مقالات مدوّنتك. تعذّر التحقق من وجود مقالات قديمة على المستودع (${importProblem})`,
                      `Your blog’s articles live here. Could not check the repository for older articles (${importProblem})`
                    )
                  : t(
                      "هنا تعيش مقالات مدوّنتك: تكتبينها، تجدولينها، وتنشرينها على الموقع. ابدئي بأول مقال.",
                      "Your blog’s articles live here: you write them, schedule them and publish them to the site. Start with your first article."
                    )
              }
              actionLabel={t("مقال جديد", "New article")}
              onAction={() => void openNew()}
            />
          )
        )
      ) : (
        <div className="adm-table-wrap">
          <table className="adm-table">
            <thead>
              <tr>
                <th scope="col" className="adm-td-check">
                  <span className="adm-sr">{t("تحديد", "Select")}</span>
                </th>
                <th scope="col">{t("العنوان", "Title")}</th>
                <th scope="col">{t("الحالة", "Status")}</th>
                <th scope="col">{t("التاريخ", "Date")}</th>
                <th scope="col">{t("مدة القراءة", "Reading time")}</th>
                <th scope="col">{t("التصنيف", "Category")}</th>
                <th scope="col" className="adm-td-actions">
                  <span className="adm-sr">{t("إجراءات", "Actions")}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {items.map((row) => {
                const isSelected = selected.includes(row.id);
                const scheduled = row.status !== "published" && !!row.scheduledAt;
                /* Until the publish state arrives, «منشور» is all that is known. */
                const waitingForPublish =
                  row.status === "published" && (typeof row.onSite === "boolean" || publishState !== null) && !isLive(row);
                const chip = scheduled
                  ? { cls: "scheduled", label: t("مجدول", "Scheduled") }
                  : waitingForPublish
                    ? { cls: "draft", label: t("جاهز للنشر", "Ready to publish") }
                    : row.status === "published"
                      ? { cls: "published", label: t("منشور", "Published") }
                      : { cls: "draft", label: t("مسودة", "Draft") };
                const when = scheduled
                  ? t(`يُنشر ${formatDate(row.scheduledAt)}`, `Publishes ${formatDate(row.scheduledAt)}`)
                  : row.status === "published"
                    ? t(`نُشر ${formatDate(row.publishedAt)}`, `Published ${formatDate(row.publishedAt)}`)
                    : t(`آخر تعديل ${relativeTime(row.updatedAt)}`, `Edited ${relativeTime(row.updatedAt)}`);

                return (
                  <tr className={isSelected ? "selected" : undefined} key={row.id}>
                    <td className="adm-td-check">
                      <input
                        type="checkbox"
                        className="adm-checkbox"
                        checked={isSelected}
                        aria-label={t(`تحديد ${row.titleAr}`, `Select ${row.titleAr}`)}
                        onChange={(e) => {
                          // Read the box now: the updater below runs during a later
                          // render, when the DOM node may already say something else.
                          const on = e.target.checked;
                          setSelected((prev) =>
                            on ? [...prev, row.id] : prev.filter((id) => id !== row.id)
                          );
                        }}
                      />
                    </td>
                    <td className="adm-td-main">
                      <button
                        type="button"
                        className="adm-item-open adm-item-title"
                        disabled={busyId === row.id}
                        onClick={() => void openArticle(row.id)}
                      >
                        {/* Her words keep their own direction inside an English row. */}
                        <bdi>{row.titleAr}</bdi>
                      </button>
                      <span className="adm-td-sub" dir="ltr">
                        /blog/{row.slug}/
                      </span>
                    </td>
                    <td>
                      <span className={`adm-chip ${chip.cls}`}>{chip.label}</span>
                      {row.fromLinkedIn && (
                        <>
                          {" "}
                          <span className="adm-chip">{t("من LinkedIn", "From LinkedIn")}</span>
                        </>
                      )}
                    </td>
                    <td className="adm-td-muted">{when}</td>
                    <td className="adm-td-muted" data-label={t("مدة القراءة", "Reading time")}>
                      {minutesLabel(row.readingMinutes ?? 1)}
                    </td>
                    <td
                      className="adm-td-muted"
                      data-label={row.category ? t("التصنيف", "Category") : undefined}
                    >
                      {row.category && <bdi>{row.category}</bdi>}
                    </td>
                    <td className="adm-td-actions">
                      <div className="adm-td-actions-in">
                        <Toggle
                          checked={row.status === "published"}
                          disabled={busyId === row.id}
                          label={
                            row.status === "published"
                              ? t(`إعادة «${row.titleAr}» إلى المسودات`, `Move “${row.titleAr}” back to drafts`)
                              : t(`جعل «${row.titleAr}» منشورًا`, `Mark “${row.titleAr}” as published`)
                          }
                          onChange={() => void toggleRowStatus(row)}
                        />
                        <button
                          type="button"
                          className="adm-link"
                          disabled={busyId === row.id}
                          onClick={() => void openArticle(row.id)}
                          aria-label={t(`تحرير «${row.titleAr}»`, `Edit “${row.titleAr}”`)}
                        >
                          {t("تحرير", "Edit")}
                        </button>
                        <button
                          type="button"
                          className="adm-link"
                          disabled={busyId === row.id}
                          onClick={() => void duplicateRow(row)}
                          aria-label={t(`نسخ «${row.titleAr}»`, `Duplicate “${row.titleAr}”`)}
                        >
                          {t("نسخ", "Duplicate")}
                        </button>
                        <button
                          type="button"
                          className="adm-link adm-danger"
                          disabled={busyId === row.id}
                          onClick={() => void deleteRow(row)}
                          aria-label={t(`حذف «${row.titleAr}»`, `Delete “${row.titleAr}”`)}
                        >
                          {t("حذف", "Delete")}
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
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
        title={editingExisting ? t("تحرير المقال", "Edit article") : t("مقال جديد", "New article")}
        subtitle={
          editingExisting
            ? t("يُحفظ تلقائيًا كل نصف دقيقة أثناء الكتابة.", "Saves itself every 30 seconds while you write.")
            : t(
                "يُحفظ في هذا المتصفح أثناء الكتابة، وفي اللوحة عند الضغط على «حفظ».",
                "Kept in this browser while you write, and in the dashboard when you press “Save”."
              )
        }
        footer={
          <>
            <button
              className="btn btn-gold"
              disabled={saving || editorLoading || !draft}
              onClick={() => void saveAndClose()}
            >
              {saving ? t("جارٍ الحفظ…", "Saving…") : t("حفظ", "Save")}
            </button>
            <button className="btn btn-ghost" disabled={!draft} onClick={onPreview}>
              {canOpenPublic
                ? t("فتحه على الموقع", "Open on the site")
                : showPreview
                  ? t("إخفاء المعاينة", "Hide preview")
                  : t("معاينة", "Preview")}
            </button>
            <button className="adm-link" onClick={() => void closeEditor()}>
              {t("إلغاء", "Cancel")}
            </button>
            <span
              className={`adm-saved ${!dirty && savedLabel ? "on" : ""}`}
              style={{ marginInlineStart: "auto" }}
            >
              {dirty ? t("تعديلات لم تُحفظ بعد", "Unsaved changes") : savedLabel}
            </span>
          </>
        }
      >
        {editorLoading || !draft ? (
          <Loading label={t("جارٍ فتح المقال…", "Opening the article…")} />
        ) : (
          <>
            <BilingualField
              label={t("العنوان", "Title")}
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
              placeholder={t("عنوان المقال كما يظهر على الموقع", "The article’s title as it appears on the site")}
            />

            <Field
              label={t("الرابط", "Link")}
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
              <small className="adm-field-hint">{t("جارٍ التحقق من الرابط…", "Checking the link…")}</small>
            )}
            {slugState.kind === "free" && (
              <small className="adm-field-hint">
                <b className="adm-ok">{t("الرابط متاح ✓", "Link available ✓")}</b>
              </small>
            )}
            {slugState.kind === "taken" && (
              <p className="adm-err" role="alert">
                {slugState.reason === "format"
                  ? t(
                      "الرابط يقبل حروفًا لاتينية صغيرة وأرقامًا وشرطات فقط.",
                      "The link takes lowercase Latin letters, numbers and hyphens only."
                    )
                  : t("هذا الرابط مستخدم في مقال آخر.", "Another article already uses this link.")}
              </p>
            )}

            <BilingualField
              label={t("المقتطف", "Excerpt")}
              multiline
              rows={3}
              valueAr={draft.excerptAr}
              valueEn={draft.excerptEn}
              onAr={(v) => patch({ excerptAr: v })}
              onEn={(v) => patch({ excerptEn: v })}
              hint={t(
                "سطران يظهران تحت العنوان في قائمة المدوّنة وفي نتائج البحث.",
                "Two lines shown under the title in the blog list and in search results."
              )}
            />

            <ImageField
              label={t("صورة الغلاف", "Cover image")}
              value={draft.coverImage}
              onChange={(url) => patch({ coverImage: url })}
              onError={(m) => toast(m, "bad")}
              hint={t(
                "تظهر أعلى المقال وفي بطاقات المشاركة على الشبكات.",
                "Shown at the top of the article and on social media share cards."
              )}
            />

            <div className="adm-grid-2">
              <Field
                label={t("التصنيف", "Category")}
                hint={t("تصنيف واحد قصير، مثل: التوظيف.", "One short category, for example: التوظيف (hiring).")}
              >
                <input
                  dir="rtl"
                  value={draft.category}
                  onChange={(e) => patch({ category: e.target.value })}
                />
              </Field>
              <Field
                label={t("الوسوم", "Tags")}
                hint={t("افصلي بينها بفاصلة — حتى 20 وسمًا.", "Separate them with commas — up to 20 tags.")}
              >
                <input
                  dir="rtl"
                  value={draft.tags}
                  placeholder={t("سيرة ذاتية، مقابلات، لينكدإن", "CV, interviews, LinkedIn")}
                  onChange={(e) => patch({ tags: e.target.value })}
                />
              </Field>
            </div>

            <Field
              as="div"
              label={t("المقال", "Article")}
              hint={t(
                `${words} كلمة · ${minutesLabel(readingMinutes(words))} قراءة تقريبًا`,
                `${enCount(words, "word", "words")} · about ${readingMinutes(words)} min read`
              )}
            >
              {/* Remounted per article: the editor decides once, on the text it
                  was handed, whether it can draw this post at all. */}
              <ArticleEditor
                key={draft.id ?? "new"}
                value={draft.bodyAr}
                onChange={(md) => patch({ bodyAr: md })}
                ariaLabel={t("نص المقال", "Article text")}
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
                label={t("الحالة", "Status")}
                hint={
                  draft.status === "published" && !canOpenPublic
                    ? t(
                        "«منشور» يعني أنه جاهز. يظهر للزوّار بعد الضغط على «نشر على الموقع» في الأعلى.",
                        "“Published” means it is ready. Visitors see it after you press “Publish to site” at the top."
                      )
                    : undefined
                }
              >
                <select
                  value={draft.status}
                  onChange={(e) =>
                    patch({ status: e.target.value === "published" ? "published" : "draft" })
                  }
                >
                  <option value="draft">{t("مسودة", "Draft")}</option>
                  <option value="published">{t("منشور", "Published")}</option>
                </select>
              </Field>
              <Field
                label={t("جدولة النشر", "Schedule publishing")}
                hint={t(
                  "المقال المجدول ينشر نفسه في هذا الموعد دون تدخّل منك؛ اتركيه فارغًا إن لم ترغبي في الجدولة.",
                  "A scheduled article publishes itself at this time without you doing anything. Leave it empty if you do not want to schedule it."
                )}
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
