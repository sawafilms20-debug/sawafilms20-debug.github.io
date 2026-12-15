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
import { getLang, setLang, t, useLang, type Lang } from "./i18n";
import {
  IconArticles,
  IconCaret,
  IconExternal,
  IconGlobe,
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
  /** Arabic name: the dashboard's own word for the screen. */
  label: string;
  english: string;
  Icon: typeof IconDashboard;
  ownerOnly?: boolean;
};

type NavGroup = { label: string | null; english: string | null; items: NavItem[] };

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
    english: null,
    items: [
      { id: "dashboard", label: "لوحة التحكم", english: "Dashboard", Icon: IconDashboard },
      { id: "analytics", label: "الزيارات", english: "Analytics", Icon: IconChart },
    ],
  },
  {
    label: "المحتوى",
    english: "Content",
    items: [
      { id: "articles", label: "المدونة", english: "Blog", Icon: IconArticles },
      { id: "pageText", label: "نصوص الصفحات", english: "Page text", Icon: IconPages },
      { id: "media", label: "الصور", english: "Images", Icon: IconMedia },
    ],
  },
  {
    label: "الصفحة الرئيسية",
    english: "Home page",
    items: [
      { id: "services", label: "الخدمات", english: "Services", Icon: IconServices },
      { id: "testimonials", label: "التوصيات", english: "Testimonials", Icon: IconTestimonials },
      { id: "processSteps", label: "خطوات العمل", english: "Process steps", Icon: IconSteps },
    ],
  },
  {
    label: "من يتواصل معك",
    english: "Contacts",
    items: [
      { id: "enquiries", label: "الرسائل", english: "Messages", Icon: IconLeads },
      { id: "newsletter", label: "المشتركون", english: "Subscribers", Icon: IconNewsletter },
    ],
  },
  {
    label: "الإعدادات",
    english: "Settings",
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

/** The screen's name in the language on screen. */
const navName = (i: { label: string; english: string }) => t(i.label, i.english);

/** "1 article" / "3 articles", for the English side of a count. */
const enCount = (n: number, one: string, other: string) => `${n.toLocaleString("en")} ${n === 1 ? one : other}`;

type Pair = { ar: string; en: string };

const TITLES: Record<SectionId, { h: Pair; sub: Pair }> = {
  dashboard: {
    h: { ar: "لوحة التحكم", en: "Dashboard" },
    sub: { ar: "ما ينتظرك اليوم، ورسائلك، وما ينتظر النشر.", en: "What needs you today, your messages, and what is waiting to be published." },
  },
  analytics: {
    h: { ar: "الزيارات", en: "Analytics" },
    sub: { ar: "من يزور موقعك، ومن أين يأتي، وماذا يضغط.", en: "Who visits your site, where they come from, and what they click." },
  },
  articles: {
    h: { ar: "المدونة", en: "Blog" },
    sub: { ar: "اكتبي مقالًا جديدًا، أو عدّلي مقالًا منشورًا.", en: "Write a new article, or edit a published one." },
  },
  pageText: {
    h: { ar: "نصوص الصفحات", en: "Page text" },
    sub: { ar: "كل نص مكتوب على الموقع، قابل للتعديل من هنا.", en: "Every piece of text on the site, editable from here." },
  },
  services: {
    h: { ar: "الخدمات", en: "Services" },
    sub: { ar: "الخدمات التي تظهر على الصفحة الرئيسية.", en: "The services shown on the home page." },
  },
  testimonials: {
    h: { ar: "التوصيات", en: "Testimonials" },
    sub: {
      ar: "توصيات العملاء على الصفحة الرئيسية، بالترتيب الذي تظهر به.",
      en: "Client testimonials on the home page, in the order they appear.",
    },
  },
  processSteps: {
    h: { ar: "خطوات العمل", en: "Process steps" },
    sub: { ar: "قسم «كيف أعمل؟» على الصفحة الرئيسية.", en: "The “How I work” section on the home page." },
  },
  media: {
    h: { ar: "الصور", en: "Images" },
    sub: { ar: "الصور المرفوعة، جاهزة لإعادة الاستخدام.", en: "Uploaded images, ready to reuse." },
  },
  enquiries: {
    h: { ar: "الرسائل", en: "Messages" },
    sub: { ar: "رسائل نموذج التواصل، من الوصول حتى الرد.", en: "Contact-form messages, from arrival to reply." },
  },
  newsletter: {
    h: { ar: "المشتركون", en: "Subscribers" },
    sub: { ar: "المشتركون في نشرتك البريدية.", en: "The people subscribed to your newsletter." },
  },
  seo: {
    h: { ar: "ظهورك في جوجل", en: "SEO" },
    sub: {
      ar: "ما يقوله جوجل عن موقعك، وعنوان كل صفحة ووصفها في نتائج البحث.",
      en: "What Google says about your site, and each page's title and description in search results.",
    },
  },
  siteSettings: {
    h: { ar: "إعدادات الموقع", en: "Site settings" },
    sub: { ar: "تنبيهات البريد، الشعار، روابط التواصل، وبيانات الاتصال.", en: "Email alerts, logo, social links and contact details." },
  },
  account: {
    h: { ar: "حسابي", en: "My account" },
    sub: { ar: "كلمة المرور والتحقق بخطوتين.", en: "Password and two-step verification." },
  },
  errorLog: {
    h: { ar: "سجل الأخطاء", en: "Error log" },
    sub: { ar: "أخطاء وقعت على الموقع المنشور.", en: "Errors that happened on the live site." },
  },
};

const OWNER_ACCOUNT_SUB: Pair = {
  ar: "كلمة المرور، التحقق بخطوتين، وحسابات الدخول إلى اللوحة.",
  en: "Password, two-step verification, and who can sign in to the dashboard.",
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

const discardMessage = () =>
  t("لديك تعديلات لم تُحفظ بعد. تغادرين دون حفظ؟", "You have unsaved changes. Leave without saving?");

/** «3 تغييرات» in the grammar Arabic counts need; "3 changes" in English. */
function changesLabel(n: number): string {
  if (getLang() === "en") return n === 1 ? "1 change" : `${n.toLocaleString("en")} changes`;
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
  const lang = useLang();
  const [me, setMe] = useState<Me | null>(null);
  const [route, setRoute] = useState<Route>(() => {
    const r = readHash();
    return { section: r.section, intent: r.intent, key: 0 };
  });
  const section = route.section;
  /** Why the sign-in screen is showing again; worded at render time so it
   *  follows the language. */
  const [loginNotice, setLoginNotice] = useState<"" | "expired">("");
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

  /* The browser tab names the screen, in the language on screen, and says
     when someone is waiting for a reply. Next writes the page's own metadata
     title after this component has mounted (metadata streams in late), so the
     title is held in place rather than set once. */
  useEffect(() => {
    const site = t("رحيق كنجو", "Raheeq Kanjo");
    const name = !signedIn
      ? t("تسجيل الدخول", "Sign in")
      : t(TITLES[section].h.ar, TITLES[section].h.en);
    const n = signedIn ? counts.enquiriesAwaiting : 0;
    const want = `${n ? `(${n}) ` : ""}${name} — ${site}`;
    document.title = want;
    const keep = new MutationObserver(() => {
      if (document.title !== want) document.title = want;
    });
    keep.observe(document.head, { subtree: true, childList: true, characterData: true });
    return () => keep.disconnect();
  }, [counts.enquiriesAwaiting, signedIn, section, lang]);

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
        setLoginNotice("expired");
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
        void confirmDiscard(confirmRef.current, discardMessage()).then((ok) => {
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
    void confirmDiscard(confirmRef.current, discardMessage()).then((ok) => {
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
      const note = warnings.length ? ` ${t("تنبيه:", "Note:")} ${warnings.join(" — ")}` : "";

      if (plan.unimported.length) {
        const importFirst = await confirm(
          t(
            `هناك ${plan.unimported.length} مقالًا قديمًا لم يُستورد بعد إلى قاعدة البيانات. ` +
              "النشر قبل استيرادها سيخفيها عن فهرس المدونة. أستوردها الآن؟",
            `${enCount(plan.unimported.length, "older article has", "older articles have")} not been imported into the database yet. ` +
              "Publishing before importing them would hide them from the blog index. Import them now?"
          ) + note,
          { confirmLabel: t("استوردي ثم انشري", "Import, then publish"), danger: false }
        );
        if (!importFirst) return;
        const imported = await rpc.publish.importLegacy<{ articles: number; enquiries: number }>();
        toast(
          t(
            `استُوردت ${imported.articles} مقالة و${imported.enquiries} رسالة ✓`,
            `Imported ${enCount(imported.articles, "article", "articles")} and ${enCount(imported.enquiries, "message", "messages")} ✓`
          )
        );
      } else {
        const ok = await confirm(
          t(
            `سيُنشر ${plan.articles} مقالًا و${plan.overrides} تعديلًا نصيًا على الموقع المباشر. المتابعة؟`,
            `This publishes ${enCount(plan.articles, "article", "articles")} and ${enCount(plan.overrides, "text edit", "text edits")} to the live site. Continue?`
          ) + note,
          { confirmLabel: t("انشري الآن", "Publish now"), danger: false }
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
        toast(t("لا تغييرات جديدة للنشر", "Nothing new to publish"));
      } else {
        toast(
          t(
            `تم النشر — ${r.articles} مقال، ${r.overrides} تعديل نصّي ✓`,
            `Published — ${enCount(r.articles, "article", "articles")}, ${enCount(r.overrides, "text edit", "text edits")} ✓`
          )
        );
      }
      const fresh = (r.warnings ?? []).filter((w) => !warnings.includes(w));
      if (fresh.length) toast(fresh.join(" — "), "bad");
    } catch (e) {
      toast(e instanceof RpcError ? e.message : t("تعذّر النشر.", "Could not publish."), "bad");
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
          {t("جارٍ الفتح…", "Opening…")}
        </p>
      </div>
    );
  }

  if (!me.user) {
    return (
      <LoginScreen
        notice={
          loginNotice === "expired"
            ? t(
                "انتهت الجلسة. سجّلي الدخول من جديد، وستعودين إلى الصفحة نفسها.",
                "Your session ended. Sign in again and you will come back to the same screen."
              )
            : ""
        }
        onSignedIn={(m) => {
          setMe(m);
          setLoginNotice("");
          refreshAll();
        }}
        dbConnected={me.dbConnected}
      />
    );
  }

  const title = TITLES[section];
  const heading = t(title.h.ar, title.h.en);
  const subPair = section === "account" && role === "owner" ? OWNER_ACCOUNT_SUB : title.sub;
  const subtitle = t(subPair.ar, subPair.en);
  const group = NAV.find((g) => g.items.some((i) => i.id === section));
  const crumb = group?.label ? t(group.label, group.english ?? group.label) : null;

  const badgeFor = (id: SectionId): Badge | null => {
    if (id === "enquiries" && counts.enquiriesAwaiting) {
      const n = counts.enquiriesAwaiting;
      return {
        n,
        kind: "urgent",
        label: t(`${n} رسالة تنتظر ردًا`, n === 1 ? "1 message awaiting reply" : `${n} messages awaiting reply`),
      };
    }
    if (id === "articles" && counts.linkedinNew) {
      const n = counts.linkedinNew;
      return {
        n,
        kind: "count",
        label: t(
          `${n} منشور LinkedIn جاهز ليصبح مقالًا`,
          n === 1 ? "1 LinkedIn post ready to become an article" : `${n} LinkedIn posts ready to become articles`
        ),
      };
    }
    if (id === "errorLog" && counts.openErrors) {
      const n = counts.openErrors;
      return {
        n,
        kind: "urgent",
        label: t(`${n} خطأ لم يُحل`, n === 1 ? "1 unresolved error" : `${n} unresolved errors`),
      };
    }
    if (id === "testimonials" && counts.pendingRecommendations) {
      const n = counts.pendingRecommendations;
      return {
        n,
        kind: "urgent",
        label: t(
          `${n} توصية تنتظر مراجعتك`,
          n === 1 ? "1 testimonial waiting for your review" : `${n} testimonials waiting for your review`
        ),
      };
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
    dashboard: t("مقال جديد", "New article"),
    articles: t("مقال جديد", "New article"),
    services: t("خدمة جديدة", "New service"),
    testimonials: t("توصية جديدة", "New testimonial"),
    processSteps: t("خطوة جديدة", "New step"),
    media: t("رفع صورة", "Upload image"),
  };

  const pending = publishState?.pendingChanges ?? 0;
  const upToDate =
    !!publishState && pending === 0 && publishState.lastPublishedAt !== null && !publishing;
  const publishTitle = publishState
    ? publishState.lastPublishedAt
      ? t(
          `آخر نشر: ${relativeTime(publishState.lastPublishedAt)}`,
          `Last published ${relativeTime(publishState.lastPublishedAt)}`
        )
      : t("لم يُنشر شيء من اللوحة بعد", "Nothing has been published from the dashboard yet")
    : undefined;

  const drawerModal = isMobile && drawerOpen;
  const drawerHidden = isMobile && !drawerOpen;

  const actions: PaletteAction[] = [
    { id: "new-article", label: t("مقال جديد", "New article"), Icon: IconPlus, run: startNewArticle },
    {
      id: "linkedin-paste",
      label: t("ألصقي منشورًا من LinkedIn", "Paste a LinkedIn post"),
      Icon: IconCopy,
      run: () => goTo("articles", "linkedin-paste"),
    },
    {
      id: "publish",
      label: t("نشر على الموقع", "Publish to site"),
      sub: pending ? changesLabel(pending) : upToDate ? t("الموقع محدَّث", "Site is up to date") : undefined,
      Icon: IconPublish,
      run: () => {
        setPaletteOpen(false);
        void publishNow();
      },
    },
    {
      id: "view-site",
      label: t("عرض الموقع", "View site"),
      Icon: IconView,
      run: () => {
        setPaletteOpen(false);
        window.open(SITE_URL, "_blank", "noopener");
      },
    },
    {
      id: "language",
      label: lang === "ar" ? "Switch to English" : "التبديل إلى العربية",
      sub: lang === "ar" ? "English" : "العربية",
      Icon: IconGlobe,
      run: () => {
        setPaletteOpen(false);
        setLang(lang === "ar" ? "en" : "ar");
      },
    },
  ];

  const publishLabel = publishing
    ? t("جارٍ النشر…", "Publishing…")
    : upToDate
      ? t("الموقع محدَّث", "Site is up to date")
      : `${t("نشر على الموقع", "Publish to site")}${pending > 0 ? ` · ${changesLabel(pending)}` : ""}`;

  return (
    <ToastProvider value={toast}>
      <div
        className={`adm-app ${drawerOpen ? "drawer-open" : ""}`}
        dir={lang === "ar" ? "rtl" : "ltr"}
        lang={lang}
      >
        {/* The site's own skip link is Arabic and hidden inside the dashboard
            (shell.css); this one speaks the dashboard's language. */}
        <a
          className="skip-link"
          href="#main"
          onClick={(e) => {
            // Every hash here is a screen: following #main would leave this one.
            e.preventDefault();
            document.getElementById("main")?.focus();
          }}
        >
          {t("تخطَّ إلى المحتوى", "Skip to content")}
        </a>
        <aside
          className="adm-side"
          ref={sideRef}
          id="sh-side"
          inert={drawerHidden}
          aria-hidden={drawerHidden || undefined}
          role={drawerModal ? "dialog" : undefined}
          aria-modal={drawerModal || undefined}
          aria-label={drawerModal ? t("القائمة", "Menu") : undefined}
        >
          <div className="adm-side-top">
            <div className="adm-brand">
              {lang === "ar" ? (
                <>
                  <b>لوحة</b> <span>رحيق</span>
                </>
              ) : (
                <>
                  <span>Raheeq</span> <b>Admin</b>
                </>
              )}
            </div>
            <button
              className="adm-icon-btn adm-drawer-close"
              onClick={() => setDrawerOpen(false)}
              aria-label={t("إغلاق القائمة", "Close menu")}
            >
              <IconClose />
            </button>
          </div>

          <nav className="adm-nav" aria-label={t("أقسام لوحة التحكم", "Dashboard sections")}>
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
                      {t(group.label, group.english ?? group.label)}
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
                        <span className="adm-nav-label">{navName(n)}</span>
                        {b && <NavBadge b={b} />}
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </nav>

          <div className="adm-side-foot">
            <a className="adm-side-link" href={SITE_URL} target="_blank" rel="noopener">
              <IconExternal /> {t("عرض الموقع", "View site")}
              <span className="adm-sr">{t("(في نافذة جديدة)", "(opens in a new tab)")}</span>
            </a>
          </div>
        </aside>

        {drawerOpen && (
          <div
            className="adm-drawer-scrim"
            role="presentation"
            onClick={() => setDrawerOpen(false)}
          />
        )}

        <main className="adm-main" id="main" tabIndex={-1} inert={drawerModal}>
          <header className="sh-top">
            <button
              ref={burgerRef}
              className="adm-icon-btn sh-burger"
              onClick={() => setDrawerOpen(true)}
              aria-label={t("فتح القائمة", "Open menu")}
              aria-expanded={drawerOpen}
              aria-controls="sh-side"
            >
              <IconMenu />
            </button>
            <button
              type="button"
              className="sh-search"
              onClick={() => {
                setDrawerOpen(false);
                setPaletteOpen(true);
              }}
              aria-keyshortcuts={shortcut ? "Meta+K Control+K" : undefined}
              aria-label={t("بحث سريع", "Quick search")}
            >
              <IconSearch />
              <span className="sh-search-text" aria-hidden="true">
                {t("ابحثي في اللوحة…", "Search the dashboard…")}
              </span>
              {shortcut && <kbd aria-hidden="true">{shortcut}</kbd>}
            </button>

            <div className="sh-top-end">
              <LangSwitch />
              <button
                className="btn btn-ghost sh-publish"
                onClick={() => {
                  if (!upToDate) void publishNow();
                }}
                disabled={publishing}
                aria-disabled={upToDate || undefined}
                aria-label={publishLabel}
                title={publishTitle}
              >
                <IconPublish />
                <span className="sh-publish-text" aria-hidden="true">
                  {publishing ? (
                    t("جارٍ النشر…", "Publishing…")
                  ) : upToDate ? (
                    <>
                      <span className="sh-hide-sm">{t("الموقع محدَّث", "Site is up to date")}</span>
                      <span className="sh-show-sm">{t("محدَّث", "Up to date")}</span>
                    </>
                  ) : (
                    <>
                      {t("نشر", "Publish")}
                      <span className="sh-hide-sm">{t(" على الموقع", " to site")}</span>
                      {pending > 0 && (
                        <span className="sh-publish-n sh-hide-sm"> · {changesLabel(pending)}</span>
                      )}
                      {pending > 0 && <span className="sh-publish-count sh-show-sm">{pending}</span>}
                    </>
                  )}
                </span>
                {pending > 0 && !publishing && <span className="sh-dot" aria-hidden="true" />}
              </button>
              <UserMenu
                name={me.user.name}
                email={me.user.email}
                role={me.user.role}
                onAccount={() => goTo("account")}
                onLogout={() => void logout()}
              />
            </div>
          </header>

          <div className="adm-main-body">
            <div className="adm-main-head">
              <div className="adm-main-head-text">
                {crumb && <p className="sh-crumb">{crumb}</p>}
                <h1 ref={headingRef} tabIndex={-1}>
                  {heading}
                </h1>
                <p className="adm-muted">{subtitle}</p>
              </div>
              {newButton[section] && (
                <div className="adm-main-head-actions">
                  <button
                    className="btn btn-gold"
                    onClick={() => {
                      if (section === "dashboard") startNewArticle();
                      else setNewNonce((n) => n + 1);
                    }}
                  >
                    <IconPlus /> {newButton[section]}
                  </button>
                </div>
              )}
            </div>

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
          </div>
        </main>

        <Dialog
          open={reauth}
          onClose={() => setReauth(false)}
          title={t("انتهت الجلسة", "Session ended")}
          subtitle={t(
            "تعديلاتك ما زالت في مكانها. سجّلي الدخول من جديد، ثم اضغطي «حفظ» مرة أخرى.",
            "Your edits are still here. Sign in again, then press “Save” once more."
          )}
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
                aria-label={t("إغلاق", "Close")}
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

/* ------------------------------------------------------- language switch */

/** Shows the language it switches TO, in that language, the way bilingual
 *  sites in the region do: «English» on the Arabic screen, «العربية» on the
 *  English one. */
function LangSwitch({ className = "" }: { className?: string }) {
  const lang = useLang();
  const next: Lang = lang === "ar" ? "en" : "ar";
  const label = next === "en" ? "Switch the dashboard to English" : "التبديل إلى العربية";
  return (
    <button
      type="button"
      className={`sh-lang ${className}`}
      onClick={() => setLang(next)}
      lang={next}
      aria-label={label}
      title={label}
    >
      <IconGlobe />
      <span className="sh-lang-long">{next === "en" ? "English" : "العربية"}</span>
      <span className="sh-lang-short">{next === "en" ? "EN" : "ع"}</span>
    </button>
  );
}

/* ------------------------------------------------------------ user menu */

function UserMenu({
  name,
  email,
  role,
  onAccount,
  onLogout,
}: {
  name: string;
  email: string;
  role: "owner" | "editor";
  onAccount: () => void;
  onLogout: () => void;
}) {
  useLang();
  const [open, setOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const items = () =>
      Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (!menuRef.current?.contains(target) && !btnRef.current?.contains(target)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setOpen(false);
        btnRef.current?.focus();
        return;
      }
      if (e.key === "Tab") {
        setOpen(false);
        return;
      }
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Home" && e.key !== "End") return;
      const list = items();
      if (!list.length) return;
      e.preventDefault();
      const i = list.indexOf(document.activeElement as HTMLElement);
      const next =
        e.key === "Home"
          ? 0
          : e.key === "End"
            ? list.length - 1
            : e.key === "ArrowDown"
              ? (i + 1) % list.length
              : (i - 1 + list.length) % list.length;
      list[next].focus();
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    const raf = requestAnimationFrame(() => items()[0]?.focus());
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
      cancelAnimationFrame(raf);
    };
  }, [open]);

  const initial = Array.from(name.trim())[0] ?? "؟";
  const roleLabel = role === "owner" ? t("مالكة الموقع", "Site owner") : t("محرِّرة", "Editor");
  const pick = (fn: () => void) => () => {
    setOpen(false);
    fn();
  };

  return (
    <div className="sh-user">
      <button
        ref={btnRef}
        type="button"
        className="sh-user-btn"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? "sh-user-menu" : undefined}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="sh-avatar" aria-hidden="true">
          {initial}
        </span>
        <span className="sh-user-name">{name}</span>
        <span className="adm-sr">{t("قائمة الحساب", "Account menu")}</span>
        <IconCaret className="sh-caret" />
      </button>
      {open && (
        <div className="sh-menu" id="sh-user-menu" role="menu" ref={menuRef} aria-label={name}>
          <div className="sh-menu-head" role="presentation">
            <b>{name}</b>
            <small>
              <bdi dir="ltr">{email}</bdi>
            </small>
            <span className="sh-menu-role">{roleLabel}</span>
          </div>
          <button type="button" role="menuitem" className="sh-menu-item" onClick={pick(onAccount)}>
            <IconUsers /> {t("حسابي", "My account")}
          </button>
          <a
            role="menuitem"
            className="sh-menu-item"
            href={SITE_URL}
            target="_blank"
            rel="noopener"
            onClick={() => setOpen(false)}
          >
            <IconExternal /> {t("عرض الموقع", "View site")}
          </a>
          <div className="sh-menu-sep" role="separator" />
          <button type="button" role="menuitem" className="sh-menu-item" onClick={pick(onLogout)}>
            <IconLogout /> {t("خروج", "Sign out")}
          </button>
        </div>
      )}
    </div>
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

const HIT_GROUPS: { kind: SearchHit["kind"]; label: Pair; Icon: typeof IconDashboard }[] = [
  { kind: "article", label: { ar: "المدونة", en: "Blog" }, Icon: IconArticles },
  { kind: "enquiry", label: { ar: "الرسائل", en: "Messages" }, Icon: IconLeads },
  { kind: "subscriber", label: { ar: "المشتركون", en: "Subscribers" }, Icon: IconNewsletter },
  { kind: "page", label: { ar: "نصوص الصفحات", en: "Page text" }, Icon: IconPages },
  { kind: "service", label: { ar: "الخدمات", en: "Services" }, Icon: IconServices },
  { kind: "testimonial", label: { ar: "التوصيات", en: "Testimonials" }, Icon: IconTestimonials },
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
  const lang = useLang();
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
    /* The screen's name in the language on screen, and its name in the other
       language beside it, so either spelling is recognisable and searchable. */
    const navRow = (i: NavItem): Row => ({
      key: `nav:${i.id}`,
      label: navName(i),
      english: lang === "ar" ? i.english : i.label,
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
    if (navMatches.length) out.push({ label: t("الأقسام", "Sections"), rows: navMatches.map(navRow) });

    const actionMatches = lower
      ? actions.filter((a) => a.label.toLowerCase().includes(lower))
      : actions;
    if (actionMatches.length) {
      out.push({
        label: t("إجراءات", "Actions"),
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
        label: t(g.label.ar, g.label.en),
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
  }, [q, all, extras, actions, hits, badgeFor, onPick, lang]);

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
    <Dialog open={open} onClose={onClose} title={t("بحث سريع", "Quick search")} width={560}>
      <input
        className="adm-palette-input sh-pal-input"
        value={query}
        placeholder={t("ابحثي عن مقال، رسالة، مشترك، أو قسم…", "Search articles, messages, subscribers or sections…")}
        aria-label={t("ابحثي عن مقال، رسالة، مشترك، أو قسم", "Search articles, messages, subscribers or sections")}
        dir="auto"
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
      <div className="sh-pal-list" id="sh-pal-list" role="listbox" aria-label={t("النتائج", "Results")}>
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
                  {r.english && (
                    <small className="sh-pal-en" lang={lang === "ar" ? "en" : "ar"}>
                      {r.english}
                    </small>
                  )}
                </div>
              );
            })}
          </div>
        ))}
      </div>
      <p className="sh-pal-status" role="status">
        {searching
          ? t("جارٍ البحث…", "Searching…")
          : searchFailed
            ? t("تعذّر البحث في المحتوى الآن.", "Content search is not available right now.")
            : !rows.length
              ? t("لا نتائج", "No results")
              : q.length >= 2 && !hits.length
                ? t("لا مقالات أو رسائل بهذا النص.", "No articles or messages contain this text.")
                : ""}
      </p>
      <div className="sh-pal-foot" aria-hidden="true">
        <span>
          <kbd>↑</kbd> <kbd>↓</kbd> {t("للتنقل", "to move")}
        </span>
        <span>
          <kbd>Enter</kbd> {t("للفتح", "to open")}
        </span>
        <span>
          <kbd>Esc</kbd> {t("للإغلاق", "to close")}
        </span>
        {shortcut && (
          <span>
            <kbd>{shortcut}</kbd> {t("من أي مكان", "from anywhere")}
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
  useLang();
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
      setErr(e2 instanceof RpcError ? e2.message : t("تعذّر تسجيل الدخول.", "Could not sign in."));
    } finally {
      setBusy(false);
    }
  };

  const form = (
      <form className={inDialog ? "adm-login sh-login-inline" : "adm-login"} onSubmit={submit}>
        {!inDialog && (
          <>
            <div className="sh-login-top">
              <span className="slug">{t("لوحة التحكم", "Dashboard")}</span>
              <LangSwitch className="sh-lang-login" />
            </div>
            <h1>{t("مرحبًا رحيق 👋", "Hello, Raheeq 👋")}</h1>
          </>
        )}

        {notice && (
          <p className="sh-login-notice" role="status">
            {notice}
          </p>
        )}

        {!dbConnected && (
          <p className="adm-err" role="alert">
            {t(
              "قاعدة البيانات غير متصلة. أضيفي Postgres إلى مشروع Railway ثم أعيدي المحاولة.",
              "The database is not connected. Add Postgres to the Railway project, then try again."
            )}
          </p>
        )}

        <label htmlFor="adm-pw">
          {t("أدخلي كلمة المرور للدخول إلى لوحة التحكم:", "Enter your password to open the dashboard:")}
        </label>
        <div className="adm-pw-wrap">
          <input
            id="adm-pw"
            type={showPw ? "text" : "password"}
            dir="ltr"
            autoComplete="current-password"
            placeholder={t("كلمة المرور…", "Password…")}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <button
            type="button"
            className="adm-pw-toggle"
            onClick={() => setShowPw((v) => !v)}
            aria-label={showPw ? t("إخفاء كلمة المرور", "Hide password") : t("إظهار كلمة المرور", "Show password")}
            aria-pressed={showPw}
          >
            {showPw ? <IconEyeOff /> : <IconEye />}
          </button>
        </div>

        {needsTotp && (
          <label className="adm-field" htmlFor="adm-totp">
            <span className="adm-field-label">
              {t("رمز التحقق من تطبيق المصادقة", "Code from your authenticator app")}
            </span>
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
          <summary>{t("الدخول ببريد مختلف", "Sign in with a different email")}</summary>
          <input
            dir="ltr"
            type="email"
            placeholder="you@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            aria-label={t("البريد الإلكتروني", "Email")}
          />
        </details>

        <button className="btn btn-gold" type="submit" disabled={!password.trim() || busy}>
          {busy ? t("جارٍ الدخول…", "Signing in…") : needsTotp ? t("تأكيد", "Confirm") : t("دخول", "Sign in")}
        </button>
        {err && (
          <p className="adm-err" role="alert">
            {err}
          </p>
        )}
        <p className="adm-muted" style={{ marginTop: 14, fontSize: 13 }}>
          {t("نسيتِ كلمة المرور؟ اطلبيها ممن يدير الموقع.", "Forgot your password? Ask whoever manages the site.")}
        </p>
      </form>
  );

  return inDialog ? form : <div className="adm-shell">{form}</div>;
}
