"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { SITE_URL } from "./config";
import { onSessionExpired, rpc, RpcError } from "./rpc";
import {
  ToastProvider,
  useConfirm,
  Dialog,
  relativeTime,
  hasUnsavedChanges,
  confirmDiscard,
} from "./ui";
import type { Counts, SectionId, SectionProps } from "./types";
import {
  IconArticles,
  IconBug,
  IconChart,
  IconClose,
  IconCopy,
  IconDashboard,
  IconEye,
  IconEyeOff,
  IconLeads,
  IconLogout,
  IconMedia,
  IconMenu,
  IconNewsletter,
  IconPages,
  IconPlus,
  IconPublish,
  IconSearch,
  IconSeo,
  IconServices,
  IconSettings,
  IconSteps,
  IconTestimonials,
  IconUsers,
  IconView,
} from "./icons";
import "./styles/shell.css";

import DashboardHome from "./sections/DashboardHome";
import AnalyticsSection from "./sections/AnalyticsSection";
import ArticlesSection from "./sections/ArticlesSection";
import PageTextSection from "./sections/PageTextSection";
import ServicesSection from "./sections/ServicesSection";
import TestimonialsSection from "./sections/TestimonialsSection";
import ProcessStepsSection from "./sections/ProcessStepsSection";
import MediaSection from "./sections/MediaSection";
import EnquiriesSection from "./sections/EnquiriesSection";
import NewsletterSection from "./sections/NewsletterSection";
import SeoSection from "./sections/SeoSection";
import SiteSettingsSection from "./sections/SiteSettingsSection";
import AdminUsersSection from "./sections/AdminUsersSection";
import AccountSection from "./sections/AccountSection";
import ErrorLogSection from "./sections/ErrorLogSection";

type NavItem = {
  id: SectionId;
  label: string;
  english: string;
  Icon: typeof IconDashboard;
  ownerOnly?: boolean;
};

type NavGroup = { label: string | null; items: NavItem[] };

/* Thirteen destinations under five headings, nothing folded away.

   It was eighteen, in collapsible groups, and the owner could not find her own
   blog in it. «المحتوى» is what appears across the whole site; «الصفحة
   الرئيسية» holds the three blocks that only the homepage shows, so changing a
   homepage card never means guessing between two screens.

   The blog is called المدونة here because that is what it is called in the
   site's own navigation. «المقالات» is the name of a service she sells. */
const NAV: NavGroup[] = [
  {
    label: null,
    items: [
      { id: "dashboard", label: "لوحة التحكم", english: "Dashboard", Icon: IconDashboard },
      { id: "analytics", label: "الزيارات", english: "Analytics", Icon: IconChart },
    ],
  },
  {
    label: "المحتوى",
    items: [
      { id: "articles", label: "المدونة", english: "Blog", Icon: IconArticles },
      { id: "pageText", label: "نصوص الصفحات", english: "Page text", Icon: IconPages },
      { id: "media", label: "الصور", english: "Images", Icon: IconMedia },
    ],
  },
  {
    label: "الصفحة الرئيسية",
    items: [
      { id: "services", label: "الخدمات", english: "Services", Icon: IconServices },
      { id: "testimonials", label: "التوصيات", english: "Testimonials", Icon: IconTestimonials },
      { id: "processSteps", label: "خطوات العمل", english: "Process steps", Icon: IconSteps },
    ],
  },
  {
    label: "من يتواصل معك",
    items: [
      { id: "enquiries", label: "الرسائل", english: "Enquiries", Icon: IconLeads },
      { id: "newsletter", label: "المشتركون", english: "Subscribers", Icon: IconNewsletter },
    ],
  },
  {
    label: "الإعدادات",
    items: [
      { id: "seo", label: "ظهورك في جوجل", english: "SEO", Icon: IconSeo },
      { id: "siteSettings", label: "إعدادات الموقع", english: "Site settings", Icon: IconSettings },
      { id: "account", label: "حسابي", english: "My account", Icon: IconUsers },
    ],
  },
];

/* Off the sidebar, still addressable. The quick search is where a maintainer
   looks for it and the owner never does. */
const HIDDEN: NavItem[] = [
  { id: "errorLog", label: "سجل الأخطاء", english: "Error log", Icon: IconBug },
];

const TITLES: Record<SectionId, { h: string; sub: string }> = {
  dashboard: { h: "لوحة التحكم", sub: "ما ينتظرك اليوم، ورسائلك، وما ينتظر النشر." },
  analytics: { h: "الزيارات", sub: "من يزور موقعك، ومن أين يأتي، وماذا يضغط." },
  articles: { h: "المدونة", sub: "اكتبي مقالًا جديدًا، أو عدّلي مقالًا منشورًا." },
  pageText: { h: "نصوص الصفحات", sub: "كل نص مكتوب على الموقع، قابل للتعديل من هنا." },
  services: { h: "الخدمات", sub: "الخدمات التي تظهر على الصفحة الرئيسية." },
  testimonials: { h: "التوصيات", sub: "توصيات العملاء على الصفحة الرئيسية، بالترتيب الذي تظهر به." },
  processSteps: { h: "خطوات العمل", sub: "قسم «كيف أعمل؟» على الصفحة الرئيسية." },
  media: { h: "الصور", sub: "الصور المرفوعة، جاهزة لإعادة الاستخدام." },
  enquiries: { h: "الرسائل", sub: "رسائل نموذج التواصل، من الوصول حتى الرد." },
  newsletter: { h: "المشتركون", sub: "المشتركون في نشرتك البريدية." },
  seo: { h: "ظهورك في جوجل", sub: "عنوان ووصف وصورة كل صفحة في نتائج البحث." },
  siteSettings: { h: "إعدادات الموقع", sub: "الشعار، روابط التواصل، وبيانات الاتصال." },
  account: { h: "حسابي", sub: "كلمة المرور والتحقق بخطوتين." },
  errorLog: { h: "سجل الأخطاء", sub: "أخطاء وقعت على الموقع المنشور." },
};

type Me = {
  user: { id: number; email: string; name: string; role: "owner" | "editor"; twoFactor: boolean } | null;
  dbConnected: boolean;
};

type PublishState = NonNullable<SectionProps["publishState"]>;

/* ----------------------------------------------------------------- routes

   Every screen has a #slug, so a refresh stays put, Back goes to the previous
   screen instead of leaving the dashboard, and a phone can bookmark one screen.
   #linkedin and #linkedin-paste are one-shot aliases: they open the blog with
   an intent, then the address is rewritten to #blog so neither a refresh nor a
   later visit to the blog opens the paste box again. */

const SLUG: Record<SectionId, string> = {
  dashboard: "",
  analytics: "analytics",
  articles: "blog",
  pageText: "pages",
  services: "services",
  testimonials: "testimonials",
  processSteps: "steps",
  media: "images",
  enquiries: "messages",
  newsletter: "subscribers",
  seo: "google",
  siteSettings: "settings",
  account: "account",
  errorLog: "errors",
};

const BY_SLUG: Record<string, SectionId> = Object.fromEntries(
  (Object.keys(SLUG) as SectionId[]).map((id) => [SLUG[id], id])
);

const ALIASES: Record<string, { section: SectionId; intent: string }> = {
  linkedin: { section: "articles", intent: "linkedin" },
  "linkedin-paste": { section: "articles", intent: "linkedin-paste" },
};

function readHash(): { section: SectionId; intent: string | null; alias: boolean } {
  if (typeof window === "undefined") return { section: "dashboard", intent: null, alias: false };
  let h = window.location.hash.replace(/^#/, "");
  try {
    h = decodeURIComponent(h);
  } catch {
    /* a malformed escape is just an unknown slug */
  }
  const alias = ALIASES[h];
  if (alias) return { ...alias, alias: true };
  return { section: BY_SLUG[h] ?? "dashboard", intent: null, alias: false };
}

function urlFor(s: SectionId): string {
  const slug = SLUG[s];
  return slug ? `#${slug}` : window.location.pathname + window.location.search;
}

function currentSlug(): string {
  return window.location.hash.replace(/^#/, "");
}

type Route = {
  section: SectionId;
  /** One-shot. Cleared right after the section has rendered with it. */
  intent: string | null;
  /** Bumped when an intent targets the section already on screen, so it
   *  remounts and reads the intent like a fresh visit. */
  key: number;
};

const DISCARD_MESSAGE = "لديك تعديلات لم تُحفظ بعد. تغادرين دون حفظ؟";

/** «٣ تغييرات» in the grammar Arabic counts need. */
function changesLabel(n: number): string {
  if (n === 1) return "تغيير واحد";
  if (n === 2) return "تغييران";
  if (n >= 3 && n <= 10) return `${n.toLocaleString("en")} تغييرات`;
  if (n % 100 >= 11 && n % 100 <= 99) return `${n.toLocaleString("en")} تغييرًا`;
  return `${n.toLocaleString("en")} تغيير`;
}

function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const update = () => setMatches(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, [query]);
  return matches;
}

/** «⌘K» on a Mac, «Ctrl K» elsewhere, nothing on a touch screen. */
function useShortcutLabel(): string | null {
  const [label, setLabel] = useState<string | null>(null);
  useEffect(() => {
    if (!window.matchMedia("(pointer:fine)").matches) return;
    const mac = /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);
    setLabel(mac ? "⌘K" : "Ctrl K");
  }, []);
  return label;
}

const ZERO_COUNTS: Counts = {
  articles: 0,
  drafts: 0,
  enquiriesAwaiting: 0,
  openErrors: 0,
  pendingRecommendations: 0,
  linkedinNew: 0,
  scheduled: 0,
};

export default function AdminApp() {
  const [me, setMe] = useState<Me | null>(null);
  const [route, setRoute] = useState<Route>(() => {
    const r = readHash();
    return { section: r.section, intent: r.intent, key: 0 };
  });
  const section = route.section;
  const [loginNotice, setLoginNotice] = useState("");
  const [toasts, setToasts] = useState<{ id: number; message: string; kind: "ok" | "bad" }[]>([]);
  const [counts, setCounts] = useState<Counts>(ZERO_COUNTS);
  const [publishState, setPublishState] = useState<PublishState | null>(null);
  const [newNonce, setNewNonce] = useState(0);
  const [pendingNew, setPendingNew] = useState<SectionId | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [reauth, setReauth] = useState(false);
  const toastId = useRef(0);
  const lastRefresh = useRef(0);
  const focusHeading = useRef(false);
  const burgerRef = useRef<HTMLButtonElement>(null);
  const sideRef = useRef<HTMLElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const baseTitle = useRef<string | null>(null);
  const isMobile = useMediaQuery("(max-width: 768px)");
  const shortcut = useShortcutLabel();
  const { confirm, confirmElement } = useConfirm();
  const signedIn = !!me?.user;
  /* Kept in refs so the history listener and goTo stay stable functions. */
  const confirmRef = useRef(confirm);
  useEffect(() => {
    confirmRef.current = confirm;
  });
  const routeRef = useRef(route);
  useEffect(() => {
    routeRef.current = route;
  });

  const toast = useCallback((message: string, kind: "ok" | "bad" = "ok") => {
    const id = ++toastId.current;
    setToasts((t) => [...t, { id, message, kind }]);
    // Errors stay longer, so there is time to read them, but they still go:
    // on a phone a toast that never leaves covers the save button.
    setTimeout(
      () => setToasts((t) => t.filter((x) => x.id !== id)),
      kind === "ok" ? 3800 : 8000
    );
  }, []);

  const refreshCounts = useCallback(async () => {
    try {
      const s = await rpc.dashboard.summary<{
        published: number;
        drafts: number;
        enquiriesAwaiting: number;
        openErrors: number;
        pendingRecommendations: number;
        linkedinNew?: number;
        scheduled?: number;
      }>();
      setCounts({
        articles: s.published,
        drafts: s.drafts,
        enquiriesAwaiting: s.enquiriesAwaiting,
        openErrors: s.openErrors,
        pendingRecommendations: s.pendingRecommendations,
        linkedinNew: s.linkedinNew ?? 0,
        scheduled: s.scheduled ?? 0,
      });
    } catch {
      /* badges are decoration; a failure here must not blank the dashboard */
    }
  }, []);

  const refreshPublishState = useCallback(async () => {
    try {
      const s = await rpc.publish.status<PublishState>();
      setPublishState({ lastPublishedAt: s.lastPublishedAt, pendingChanges: s.pendingChanges });
    } catch {
      /* the button falls back to its plain label */
    }
  }, []);

  const refreshAll = useCallback(() => {
    lastRefresh.current = Date.now();
    refreshCounts();
    refreshPublishState();
  }, [refreshCounts, refreshPublishState]);

  useEffect(() => {
    let cancelled = false;
    rpc.auth
      .me<Me>()
      .then((r) => {
        if (cancelled) return;
        setMe(r);
        if (r.user) refreshAll();
      })
      .catch(() => {
        if (!cancelled) setMe({ user: null, dbConnected: true });
      });
    return () => {
      cancelled = true;
    };
  }, [refreshAll]);

  /* Badges and the publish count while the tab stays open all day: every
     minute while she is looking, and as soon as she comes back to the tab.
     focus and visibilitychange usually fire together, hence the 5s floor. */
  useEffect(() => {
    if (!signedIn) return;
    const soon = () => {
      if (document.visibilityState !== "visible") return;
      if (Date.now() - lastRefresh.current < 5000) return;
      refreshAll();
    };
    const t = setInterval(soon, 60_000);
    window.addEventListener("focus", soon);
    document.addEventListener("visibilitychange", soon);
    return () => {
      clearInterval(t);
      window.removeEventListener("focus", soon);
      document.removeEventListener("visibilitychange", soon);
    };
  }, [signedIn, refreshAll]);

  // The browser tab says when someone is waiting for a reply.
  useEffect(() => {
    if (baseTitle.current === null) baseTitle.current = document.title.replace(/^\(\d+\)\s*/, "");
    const n = signedIn ? counts.enquiriesAwaiting : 0;
    document.title = n ? `(${n}) ${baseTitle.current}` : baseTitle.current;
  }, [counts.enquiriesAwaiting, signedIn]);

  useEffect(
    () =>
      onSessionExpired(() => {
        setPaletteOpen(false);
        setDrawerOpen(false);
        /* Unmounting the screens would throw away whatever she is typing, so
           with unsaved edits the sign-in opens over them instead, and the
           save she was trying can simply be pressed again afterwards. */
        if (hasUnsavedChanges()) {
          setReauth(true);
          return;
        }
        setMe((m) => (m?.user ? { user: null, dbConnected: true } : m));
        setLoginNotice("انتهت الجلسة. سجّلي الدخول من جديد، وستعودين إلى الصفحة نفسها.");
        setToasts([]);
      }),
    []
  );

  // Rewrite an alias or an unknown hash to the screen it resolved to.
  useEffect(() => {
    const r = readHash();
    if (currentSlug() !== SLUG[r.section]) {
      window.history.replaceState(window.history.state, "", urlFor(r.section));
    }
  }, []);

  // Back, Forward, and a hash typed into the address bar.
  useEffect(() => {
    const apply = (r: ReturnType<typeof readHash>) => {
      setRoute((cur) =>
        !r.intent && cur.section === r.section
          ? cur
          : { section: r.section, intent: r.intent, key: r.intent ? cur.key + 1 : cur.key }
      );
      setDrawerOpen(false);
      setPaletteOpen(false);
    };
    const onNav = () => {
      const r = readHash();
      const cur = routeRef.current;
      const leaving = r.section !== cur.section || !!r.intent;
      /* The browser has already moved the address, and beforeunload does not
         fire for a move inside the page, so Back or a phone back-swipe would
         drop unsaved typing silently. Put the address back while she decides. */
      if (leaving && hasUnsavedChanges()) {
        window.history.pushState(null, "", urlFor(cur.section));
        void confirmDiscard(confirmRef.current, DISCARD_MESSAGE).then((ok) => {
          if (!ok) return;
          window.history.replaceState(null, "", urlFor(r.section));
          apply(r);
        });
        return;
      }
      if (r.alias) window.history.replaceState(window.history.state, "", urlFor(r.section));
      apply(r);
    };
    window.addEventListener("popstate", onNav);
    window.addEventListener("hashchange", onNav);
    return () => {
      window.removeEventListener("popstate", onNav);
      window.removeEventListener("hashchange", onNav);
    };
  }, []);

  /* The intent has reached the section's first render (child effects run
     before this one), so drop it: the next visit to that section is plain. */
  useEffect(() => {
    if (signedIn && route.intent) setRoute((r) => ({ ...r, intent: null }));
  }, [signedIn, route.intent]);

  // Cmd/Ctrl+K opens the palette from anywhere, including inside a dialog.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setDrawerOpen(false);
        setPaletteOpen((v) => !v);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (pendingNew && section === pendingNew) {
      setNewNonce((n) => n + 1);
      setPendingNew(null);
    }
  }, [pendingNew, section]);

  // A wider window has no drawer to keep open.
  useEffect(() => {
    if (!isMobile) setDrawerOpen(false);
  }, [isMobile]);

  /* The open drawer behaves like a modal: Escape closes it, the page behind
     does not scroll, focus starts inside and returns to the burger after. */
  useEffect(() => {
    if (!drawerOpen || !isMobile) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDrawerOpen(false);
    };
    document.addEventListener("keydown", onKey);
    const raf = requestAnimationFrame(() => {
      const side = sideRef.current;
      const target =
        side?.querySelector<HTMLElement>(".adm-nav-item.active") ??
        side?.querySelector<HTMLElement>(".adm-nav-item");
      target?.focus();
    });
    return () => {
      document.body.style.overflow = previous;
      document.removeEventListener("keydown", onKey);
      cancelAnimationFrame(raf);
      if (!focusHeading.current) burgerRef.current?.focus();
    };
  }, [drawerOpen, isMobile]);

  /* After a navigation, move focus to the new screen's heading so a screen
     reader announces the change instead of staying on the sidebar button. */
  useEffect(() => {
    if (!focusHeading.current) return;
    const raf = requestAnimationFrame(() => {
      focusHeading.current = false;
      headingRef.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(raf);
  }, [route]);

  /** Switches screen, or asks first when a mounted editor holds unsaved
   *  typing (a section cannot veto its own unmount). `then` runs only when the
   *  switch actually happens, so a cancelled jump leaves nothing queued. */
  const navigate = useCallback((s: SectionId, intent?: string, then?: () => void) => {
    const go = () => {
      focusHeading.current = true;
      setRoute((cur) => ({
        section: s,
        intent: intent ?? null,
        key: intent && cur.section === s ? cur.key + 1 : cur.key,
      }));
      setDrawerOpen(false);
      setPaletteOpen(false);
      if (typeof window !== "undefined") {
        if (currentSlug() !== SLUG[s]) window.history.pushState(null, "", urlFor(s));
        window.scrollTo({ top: 0 });
      }
      then?.();
    };
    if (!hasUnsavedChanges()) return go();
    void confirmDiscard(confirmRef.current, DISCARD_MESSAGE).then((ok) => {
      if (ok) go();
    });
  }, []);

  const goTo = useCallback((s: SectionId, intent?: string) => navigate(s, intent), [navigate]);

  const role = me?.user?.role ?? "editor";

  const visibleNav = useMemo(
    () =>
      NAV.map((g) => ({
        ...g,
        items: g.items.filter((i) => !i.ownerOnly || role === "owner"),
      })).filter((g) => g.items.length),
    [role]
  );

  /* Publish asks the server what it WOULD write before writing anything, so the
     operator confirms a real number rather than a promise — and so a site with
     Markdown articles that were never imported cannot be published into a
     half-migrated state. */
  const publishingRef = useRef(false);
  const publishNow = useCallback(async () => {
    if (publishingRef.current) return;
    publishingRef.current = true;
    setPublishing(true);
    try {
      const plan = await rpc.publish.preview<{
        articles: number;
        overrides: number;
        unimported: string[];
        warnings?: string[];
      }>();
      const warnings = plan.warnings ?? [];
      const note = warnings.length ? ` تنبيه: ${warnings.join(" — ")}` : "";

      if (plan.unimported.length) {
        const importFirst = await confirm(
          `هناك ${plan.unimported.length} مقالًا قديمًا لم يُستورد بعد إلى قاعدة البيانات. ` +
            "النشر قبل استيرادها سيخفيها عن فهرس المدونة. أستوردها الآن؟" +
            note,
          { confirmLabel: "استوردي ثم انشري", danger: false }
        );
        if (!importFirst) return;
        const imported = await rpc.publish.importLegacy<{ articles: number; enquiries: number }>();
        toast(`استُوردت ${imported.articles} مقالة و${imported.enquiries} رسالة ✓`);
      } else {
        const ok = await confirm(
          `سيُنشر ${plan.articles} مقالًا و${plan.overrides} تعديلًا نصيًا على الموقع المباشر. المتابعة؟` +
            note,
          { confirmLabel: "انشري الآن", danger: false }
        );
        if (!ok) return;
      }

      const r = await rpc.publish.run<{
        articles: number;
        overrides: number;
        commit?: string | null;
        warnings?: string[];
      }>();
      if (r.commit === null) {
        toast("لا تغييرات جديدة للنشر");
      } else {
        toast(`تم النشر — ${r.articles} مقال، ${r.overrides} تعديل نصّي ✓`);
      }
      const fresh = (r.warnings ?? []).filter((w) => !warnings.includes(w));
      if (fresh.length) toast(fresh.join(" — "), "bad");
    } catch (e) {
      toast(e instanceof RpcError ? e.message : "تعذّر النشر.", "bad");
    } finally {
      publishingRef.current = false;
      setPublishing(false);
      refreshAll();
    }
  }, [confirm, toast, refreshAll]);

  const startNewArticle = useCallback(() => {
    setPaletteOpen(false);
    if (section === "articles") {
      setNewNonce((n) => n + 1);
    } else {
      navigate("articles", undefined, () => setPendingNew("articles"));
    }
  }, [section, navigate]);

  const logout = async () => {
    try {
      await rpc.auth.logout();
    } catch {
      /* the cookie is cleared by the response either way */
    }
    setMe({ user: null, dbConnected: true });
    setLoginNotice("");
    setRoute((r) => ({ section: "dashboard", intent: null, key: r.key }));
    window.history.replaceState(null, "", urlFor("dashboard"));
  };

  if (me === null) {
    return (
      <div className="adm-shell">
        <p className="adm-muted" role="status">
          جارٍ الفتح…
        </p>
      </div>
    );
  }

  if (!me.user) {
    return (
      <LoginScreen
        notice={loginNotice}
        onSignedIn={(m) => {
          setMe(m);
          setLoginNotice("");
          refreshAll();
        }}
        dbConnected={me.dbConnected}
      />
    );
  }

  const t =
    section === "account" && role === "owner"
      ? { ...TITLES.account, sub: "كلمة المرور، التحقق بخطوتين، وحسابات الدخول إلى اللوحة." }
      : TITLES[section];

  const badgeFor = (id: SectionId): Badge | null => {
    if (id === "enquiries" && counts.enquiriesAwaiting) {
      const n = counts.enquiriesAwaiting;
      return { n, kind: "urgent", label: `${n} رسالة تنتظر ردًا` };
    }
    if (id === "articles" && counts.linkedinNew) {
      const n = counts.linkedinNew;
      return { n, kind: "count", label: `${n} منشور LinkedIn جاهز ليصبح مقالًا` };
    }
    if (id === "errorLog" && counts.openErrors) {
      const n = counts.openErrors;
      return { n, kind: "urgent", label: `${n} خطأ لم يُحل` };
    }
    if (id === "testimonials" && counts.pendingRecommendations) {
      const n = counts.pendingRecommendations;
      return { n, kind: "urgent", label: `${n} توصية تنتظر مراجعتك` };
    }
    return null;
  };

  const sectionProps: SectionProps = {
    toast,
    confirm,
    goTo,
    newNonce,
    onCountsChanged: refreshAll,
    role,
    intent: route.intent,
    publishNow,
    publishState,
  };

  const newButton: Partial<Record<SectionId, string>> = {
    dashboard: "مقال جديد",
    articles: "مقال جديد",
    services: "خدمة جديدة",
    testimonials: "توصية جديدة",
    processSteps: "خطوة جديدة",
    media: "رفع صورة",
  };

  const pending = publishState?.pendingChanges ?? 0;
  const upToDate =
    !!publishState && pending === 0 && publishState.lastPublishedAt !== null && !publishing;
  const publishTitle = publishState
    ? publishState.lastPublishedAt
      ? `آخر نشر: ${relativeTime(publishState.lastPublishedAt)}`
      : "لم يُنشر شيء من اللوحة بعد"
    : undefined;

  const drawerModal = isMobile && drawerOpen;
  const drawerHidden = isMobile && !drawerOpen;

  const actions: PaletteAction[] = [
    { id: "new-article", label: "مقال جديد", Icon: IconPlus, run: startNewArticle },
    {
      id: "linkedin-paste",
      label: "ألصقي منشورًا من LinkedIn",
      Icon: IconCopy,
      run: () => goTo("articles", "linkedin-paste"),
    },
    {
      id: "publish",
      label: "نشر على الموقع",
      sub: pending ? changesLabel(pending) : upToDate ? "الموقع محدَّث" : undefined,
      Icon: IconPublish,
      run: () => {
        setPaletteOpen(false);
        void publishNow();
      },
    },
    {
      id: "view-site",
      label: "عرض الموقع",
      Icon: IconView,
      run: () => {
        setPaletteOpen(false);
        window.open(SITE_URL, "_blank", "noopener");
      },
    },
  ];

  return (
    <ToastProvider value={toast}>
      <div className={`adm-app ${drawerOpen ? "drawer-open" : ""}`}>
        <aside
          className="adm-side"
          ref={sideRef}
          id="sh-side"
          inert={drawerHidden}
          aria-hidden={drawerHidden || undefined}
          role={drawerModal ? "dialog" : undefined}
          aria-modal={drawerModal || undefined}
          aria-label={drawerModal ? "القائمة" : undefined}
        >
          <div className="adm-side-top">
            <div className="adm-brand">
              <b>لوحة</b> <span>رحيق</span>
            </div>
            <button
              className="adm-icon-btn adm-drawer-close"
              onClick={() => setDrawerOpen(false)}
              aria-label="إغلاق القائمة"
            >
              <IconClose />
            </button>
          </div>

          <nav className="adm-nav" aria-label="أقسام لوحة التحكم">
            {visibleNav.map((group, gi) => {
              const headId = group.label ? `sh-nav-g${gi}` : undefined;
              return (
                <div
                  className="adm-nav-group"
                  key={group.label || "_"}
                  role={headId ? "group" : undefined}
                  aria-labelledby={headId}
                >
                  {group.label && (
                    <p className="adm-nav-group-head" id={headId}>
                      {group.label}
                    </p>
                  )}
                  {group.items.map((n) => {
                    const b = badgeFor(n.id);
                    return (
                      <button
                        key={n.id}
                        className={`adm-nav-item ${section === n.id ? "active" : ""}`}
                        aria-current={section === n.id ? "page" : undefined}
                        onClick={() => goTo(n.id)}
                      >
                        <span className="adm-nav-icon">
                          <n.Icon />
                        </span>
                        <span className="adm-nav-label">{n.label}</span>
                        {b && <NavBadge b={b} />}
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </nav>

          <div className="adm-side-foot">
            <button
              className="adm-side-link sh-side-foot-link"
              onClick={() => {
                setDrawerOpen(false);
                setPaletteOpen(true);
              }}
              aria-keyshortcuts={shortcut ? "Meta+K Control+K" : undefined}
            >
              <IconSearch /> بحث {shortcut && <kbd>{shortcut}</kbd>}
            </button>
            <a className="adm-side-link" href={SITE_URL} target="_blank" rel="noopener">
              <IconView /> عرض الموقع
            </a>
            <button className="adm-side-link" onClick={logout}>
              <IconLogout /> خروج
            </button>
            <p className="adm-side-who">
              {me.user.name}
              <small>{me.user.role === "owner" ? "مالكة الموقع" : "محرِّرة"}</small>
            </p>
          </div>
        </aside>

        {drawerOpen && (
          <div
            className="adm-drawer-scrim"
            role="presentation"
            onClick={() => setDrawerOpen(false)}
          />
        )}

        <main className="adm-main" inert={drawerModal}>
          <header className="adm-main-head">
            <button
              ref={burgerRef}
              className="adm-icon-btn adm-burger"
              onClick={() => setDrawerOpen(true)}
              aria-label="فتح القائمة"
              aria-expanded={drawerOpen}
              aria-controls="sh-side"
            >
              <IconMenu />
            </button>
            <div className="adm-main-head-text">
              <h1 ref={headingRef} tabIndex={-1}>
                {t.h}
              </h1>
              <p className="adm-muted">{t.sub}</p>
            </div>
            <div className="adm-main-head-actions">
              <button
                className="btn btn-ghost sh-publish"
                onClick={() => {
                  if (!upToDate) void publishNow();
                }}
                disabled={publishing}
                aria-disabled={upToDate || undefined}
                title={publishTitle}
              >
                <IconPublish />
                {publishing ? (
                  "جارٍ النشر…"
                ) : upToDate ? (
                  "الموقع محدَّث"
                ) : (
                  <span>
                    نشر<span className="sh-hide-xs"> على الموقع</span>
                    {pending > 0 && <span className="sh-publish-n"> · {changesLabel(pending)}</span>}
                  </span>
                )}
                {pending > 0 && !publishing && <span className="sh-dot" aria-hidden="true" />}
              </button>
              {newButton[section] && (
                <button
                  className="btn btn-gold"
                  onClick={() => {
                    if (section === "dashboard") startNewArticle();
                    else setNewNonce((n) => n + 1);
                  }}
                >
                  <IconPlus /> {newButton[section]}
                </button>
              )}
            </div>
          </header>

          <div className="adm-section" key={route.key}>
            {section === "dashboard" && <DashboardHome {...sectionProps} />}
            {section === "analytics" && <AnalyticsSection {...sectionProps} />}
            {section === "articles" && <ArticlesSection {...sectionProps} />}
            {section === "pageText" && <PageTextSection {...sectionProps} />}
            {section === "services" && <ServicesSection {...sectionProps} />}
            {section === "testimonials" && <TestimonialsSection {...sectionProps} />}
            {section === "processSteps" && <ProcessStepsSection {...sectionProps} />}
            {section === "media" && <MediaSection {...sectionProps} />}
            {section === "enquiries" && <EnquiriesSection {...sectionProps} />}
            {section === "newsletter" && <NewsletterSection {...sectionProps} />}
            {section === "seo" && <SeoSection {...sectionProps} />}
            {section === "siteSettings" && <SiteSettingsSection {...sectionProps} />}
            {section === "account" && (
              <>
                <AccountSection {...sectionProps} />
                {role === "owner" && <AdminUsersSection {...sectionProps} />}
              </>
            )}
            {section === "errorLog" && <ErrorLogSection {...sectionProps} />}
          </div>
        </main>

        <Dialog
          open={reauth}
          onClose={() => setReauth(false)}
          title="انتهت الجلسة"
          subtitle="تعديلاتك ما زالت في مكانها. سجّلي الدخول من جديد، ثم اضغطي «حفظ» مرة أخرى."
          width={480}
        >
          <LoginScreen
            inDialog
            dbConnected
            onSignedIn={(m) => {
              if (!m.user) return;
              setMe(m);
              setReauth(false);
              refreshAll();
            }}
          />
        </Dialog>

        <CommandPalette
          open={paletteOpen}
          onClose={() => setPaletteOpen(false)}
          groups={visibleNav}
          extras={HIDDEN}
          badgeFor={badgeFor}
          actions={actions}
          shortcut={shortcut}
          onPick={goTo}
        />

        {/* Always mounted: screen readers announce changes inside a live region
            far more reliably than a region inserted along with its text. */}
        <div className="adm-toasts" aria-live="polite" aria-relevant="additions">
          {toasts.map((x) => (
            <div key={x.id} className={`adm-toast ${x.kind}`}>
              <span>{x.message}</span>
              <button
                className="adm-toast-x"
                onClick={() => setToasts((t) => t.filter((y) => y.id !== x.id))}
                aria-label="إغلاق"
              >
                ✕
              </button>
            </div>
          ))}
        </div>

        {confirmElement}
      </div>
    </ToastProvider>
  );
}

/* ---------------------------------------------------------------- badges */

type Badge = { n: number; kind: "urgent" | "count"; label: string };

function NavBadge({ b }: { b: Badge }) {
  return (
    <span className={`adm-nav-badge ${b.kind}`} title={b.label}>
      <span aria-hidden="true">{b.n.toLocaleString("en")}</span>
      <span className="adm-sr">{b.label}</span>
    </span>
  );
}

/* --------------------------------------------------------------- palette */

type PaletteAction = {
  id: string;
  label: string;
  sub?: string;
  Icon: typeof IconDashboard;
  run: () => void;
};

type SearchHit = {
  kind: "article" | "enquiry" | "subscriber" | "service" | "testimonial" | "page";
  id: number | string;
  title: string;
  sub: string;
  section: SectionId;
};

const HIT_GROUPS: { kind: SearchHit["kind"]; label: string; Icon: typeof IconDashboard }[] = [
  { kind: "article", label: "المدونة", Icon: IconArticles },
  { kind: "enquiry", label: "الرسائل", Icon: IconLeads },
  { kind: "subscriber", label: "المشتركون", Icon: IconNewsletter },
  { kind: "page", label: "نصوص الصفحات", Icon: IconPages },
  { kind: "service", label: "الخدمات", Icon: IconServices },
  { kind: "testimonial", label: "التوصيات", Icon: IconTestimonials },
];

type Row = {
  key: string;
  label: string;
  sub?: string;
  english?: string;
  Icon: typeof IconDashboard;
  badge?: Badge | null;
  run: () => void;
};

function CommandPalette({
  open,
  onClose,
  groups,
  extras,
  badgeFor,
  actions,
  shortcut,
  onPick,
}: {
  open: boolean;
  onClose: () => void;
  groups: { label: string | null; items: NavItem[] }[];
  /** Sections that exist but are not on the sidebar: found by name, or listed
   *  up front while they have something to report. */
  extras: NavItem[];
  badgeFor: (id: SectionId) => Badge | null;
  actions: PaletteAction[];
  shortcut: string | null;
  onPick: (id: SectionId, intent?: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchFailed, setSearchFailed] = useState(false);

  const all = useMemo(() => groups.flatMap((g) => g.items), [groups]);
  const q = query.trim();

  useEffect(() => {
    if (open) {
      setQuery("");
      setActive(0);
      setHits([]);
    }
  }, [open]);

  // Content search, debounced; a slow answer to an older query is dropped.
  useEffect(() => {
    if (!open || q.length < 2) {
      setHits([]);
      setSearching(false);
      setSearchFailed(false);
      return;
    }
    let stale = false;
    setSearching(true);
    const timer = setTimeout(async () => {
      try {
        const r = await rpc.search.query<{ items: SearchHit[] }>({ q });
        if (!stale) {
          setHits(r.items);
          setSearchFailed(false);
        }
      } catch {
        if (!stale) {
          setHits([]);
          setSearchFailed(true);
        }
      } finally {
        if (!stale) setSearching(false);
      }
    }, 250);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [q, open]);

  const sections: { label: string; rows: Row[] }[] = useMemo(() => {
    const lower = q.toLowerCase();
    const navRow = (i: NavItem): Row => ({
      key: `nav:${i.id}`,
      label: i.label,
      english: i.english,
      Icon: i.Icon,
      badge: badgeFor(i.id),
      run: () => onPick(i.id),
    });
    const out: { label: string; rows: Row[] }[] = [];

    // Matches Arabic label and English name alike, so either spelling finds it.
    const navMatches = lower
      ? [...all, ...extras].filter(
          (i) => i.label.toLowerCase().includes(lower) || i.english.toLowerCase().includes(lower)
        )
      : [...extras.filter((i) => badgeFor(i.id)), ...all];
    if (navMatches.length) out.push({ label: "الأقسام", rows: navMatches.map(navRow) });

    const actionMatches = lower
      ? actions.filter((a) => a.label.toLowerCase().includes(lower))
      : actions;
    if (actionMatches.length) {
      out.push({
        label: "إجراءات",
        rows: actionMatches.map((a) => ({
          key: `act:${a.id}`,
          label: a.label,
          sub: a.sub,
          Icon: a.Icon,
          run: a.run,
        })),
      });
    }

    for (const g of HIT_GROUPS) {
      const list = hits.filter((h) => h.kind === g.kind);
      if (!list.length) continue;
      out.push({
        label: g.label,
        rows: list.map((h) => ({
          key: `${h.kind}:${h.id}`,
          label: h.title,
          sub: h.sub,
          Icon: g.Icon,
          run: () => onPick(h.section, h.kind === "page" ? `page:${h.id}` : `open:${h.id}`),
        })),
      });
    }
    return out;
  }, [q, all, extras, actions, hits, badgeFor, onPick]);

  const rows = useMemo(() => sections.flatMap((s) => s.rows), [sections]);

  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    setActive((a) => Math.min(a, Math.max(rows.length - 1, 0)));
  }, [rows.length]);

  useEffect(() => {
    if (!open) return;
    document.getElementById(`sh-opt-${active}`)?.scrollIntoView({ block: "nearest" });
  }, [active, open]);

  let index = -1;

  return (
    <Dialog open={open} onClose={onClose} title="بحث سريع" width={560}>
      <input
        className="adm-palette-input sh-pal-input"
        value={query}
        placeholder="ابحثي عن مقال، رسالة، مشترك، أو قسم…"
        aria-label="ابحثي عن مقال، رسالة، مشترك، أو قسم"
        role="combobox"
        aria-expanded="true"
        aria-autocomplete="list"
        aria-controls="sh-pal-list"
        aria-activedescendant={rows[active] ? `sh-opt-${active}` : undefined}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setActive((a) => Math.min(a + 1, rows.length - 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((a) => Math.max(a - 1, 0));
          } else if (e.key === "Home" && rows.length) {
            e.preventDefault();
            setActive(0);
          } else if (e.key === "End" && rows.length) {
            e.preventDefault();
            setActive(rows.length - 1);
          } else if (e.key === "Enter" && rows[active]) {
            e.preventDefault();
            rows[active].run();
          }
        }}
      />
      <div className="sh-pal-list" id="sh-pal-list" role="listbox" aria-label="النتائج">
        {sections.map((s, si) => (
          <div className="sh-pal-group" role="group" aria-labelledby={`sh-pal-h${si}`} key={s.label}>
            <p className="sh-pal-head" id={`sh-pal-h${si}`}>
              {s.label}
            </p>
            {s.rows.map((r) => {
              index += 1;
              const i = index;
              return (
                <div
                  key={r.key}
                  id={`sh-opt-${i}`}
                  role="option"
                  aria-selected={i === active}
                  className="sh-pal-opt"
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseMove={() => i !== active && setActive(i)}
                  onClick={r.run}
                >
                  <span className="adm-nav-icon">
                    <r.Icon />
                  </span>
                  <span className="sh-pal-text">
                    <span className="sh-pal-title">{r.label}</span>
                    {r.sub && <span className="sh-pal-sub">{r.sub}</span>}
                  </span>
                  {r.badge && <NavBadge b={r.badge} />}
                  {r.english && <small className="sh-pal-en">{r.english}</small>}
                </div>
              );
            })}
          </div>
        ))}
      </div>
      <p className="sh-pal-status" role="status">
        {searching
          ? "جارٍ البحث…"
          : searchFailed
            ? "تعذّر البحث في المحتوى الآن."
            : !rows.length
              ? "لا نتائج"
              : q.length >= 2 && !hits.length
                ? "لا مقالات أو رسائل بهذا النص."
                : ""}
      </p>
      <div className="sh-pal-foot" aria-hidden="true">
        <span>
          <kbd>↑</kbd> <kbd>↓</kbd> للتنقل
        </span>
        <span>
          <kbd>Enter</kbd> للفتح
        </span>
        <span>
          <kbd>Esc</kbd> للإغلاق
        </span>
        {shortcut && (
          <span>
            <kbd>{shortcut}</kbd> من أي مكان
          </span>
        )}
      </div>
    </Dialog>
  );
}

/* ----------------------------------------------------------------- login */

function LoginScreen({
  onSignedIn,
  dbConnected,
  notice,
  inDialog = false,
}: {
  onSignedIn: (me: Me) => void;
  dbConnected: boolean;
  /** Signing in again over the open screens, inside a dialog: no page chrome. */
  inDialog?: boolean;
  /** Why she is here again, e.g. the session ran out mid-work. */
  notice?: string;
}) {
  const [password, setPassword] = useState("");
  const [email, setEmail] = useState("");
  const [totp, setTotp] = useState("");
  const [needsTotp, setNeedsTotp] = useState(false);
  const [showPw, setShowPw] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password.trim()) return;
    setErr("");
    setBusy(true);
    try {
      const r = await rpc.auth.login<{ ok: boolean; needsTotp: boolean }>({
        password,
        ...(email.trim() ? { email: email.trim() } : {}),
        ...(totp.trim() ? { totpCode: totp.trim() } : {}),
      });
      if (!r.ok && r.needsTotp) {
        setNeedsTotp(true);
        setErr("");
        return;
      }
      const me = await rpc.auth.me<Me>();
      onSignedIn(me);
    } catch (e2) {
      setErr(e2 instanceof RpcError ? e2.message : "تعذّر تسجيل الدخول.");
    } finally {
      setBusy(false);
    }
  };

  const form = (
      <form className={inDialog ? "adm-login sh-login-inline" : "adm-login"} onSubmit={submit}>
        {!inDialog && (
          <>
            <span className="slug">لوحة التحكم</span>
            <h1>مرحبًا رحيق 👋</h1>
          </>
        )}

        {notice && (
          <p className="sh-login-notice" role="status">
            {notice}
          </p>
        )}

        {!dbConnected && (
          <p className="adm-err" role="alert">
            قاعدة البيانات غير متصلة. أضيفي Postgres إلى مشروع Railway ثم أعيدي المحاولة.
          </p>
        )}

        <label htmlFor="adm-pw">أدخلي كلمة المرور للدخول إلى لوحة التحكم:</label>
        <div className="adm-pw-wrap">
          <input
            id="adm-pw"
            type={showPw ? "text" : "password"}
            dir="ltr"
            autoComplete="current-password"
            placeholder="كلمة المرور…"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <button
            type="button"
            className="adm-pw-toggle"
            onClick={() => setShowPw((v) => !v)}
            aria-label={showPw ? "إخفاء كلمة المرور" : "إظهار كلمة المرور"}
            aria-pressed={showPw}
          >
            {showPw ? <IconEyeOff /> : <IconEye />}
          </button>
        </div>

        {needsTotp && (
          <label className="adm-field" htmlFor="adm-totp">
            <span className="adm-field-label">رمز التحقق من تطبيق المصادقة</span>
            <input
              id="adm-totp"
              dir="ltr"
              inputMode="numeric"
              autoComplete="one-time-code"
              placeholder="000000"
              value={totp}
              onChange={(e) => setTotp(e.target.value)}
            />
          </label>
        )}

        <details className="adm-login-more">
          <summary>الدخول ببريد مختلف</summary>
          <input
            dir="ltr"
            type="email"
            placeholder="you@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            aria-label="البريد الإلكتروني"
          />
        </details>

        <button className="btn btn-gold" type="submit" disabled={!password.trim() || busy}>
          {busy ? "جارٍ الدخول…" : needsTotp ? "تأكيد" : "دخول"}
        </button>
        {err && (
          <p className="adm-err" role="alert">
            {err}
          </p>
        )}
        <p className="adm-muted" style={{ marginTop: 14, fontSize: 13 }}>
          نسيتِ كلمة المرور؟ اطلبيها ممن يدير الموقع.
        </p>
      </form>
  );

  return inDialog ? form : <div className="adm-shell">{form}</div>;
}
