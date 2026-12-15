"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { rpc, RpcError } from "../rpc";
import { fmtDate, getLang, num, plural, relTime, t, useLang, type Lang } from "../i18n";
import { BarList, DeltaChip, LineChart } from "../charts";
import { LoadError, Loading, Segmented } from "../ui";
import type { SectionProps } from "../types";
import "../styles/analytics.css";
import "../styles/google.css";

/* «ما يراه جوجل» — Google Search Console inside «ظهورك في جوجل».

   Three states, read from google.status:
   - not connected: what she gets, and the steps to connect (owner only);
   - a key is saved but Google does not let it in yet: the one fix needed;
   - connected: Google's own numbers, whether each page is in Google, and
     the sitemap as Google last read it.
   Under all three: the automatic notices sent to the search engines after
   every publish, which run for Bing and the IndexNow engines even before
   Google is connected. */

type Problem =
  | "bad_key"
  | "oauth_client"
  | "key_refused"
  | "api_off"
  | "no_property"
  | "restricted"
  | "quota"
  | "network"
  | "google";

type Ping = { createdAt: string; engine: "google" | "indexnow"; ok: boolean; urls: number; detail: string | null };

type Status = {
  linked: boolean;
  connected: boolean;
  clientEmail: string | null;
  projectId: string | null;
  siteUrl: string | null;
  permission: string | null;
  canSubmit: boolean;
  problem: Problem | null;
  problemMessage: string | null;
  usersUrl: string;
  apiUrl: string;
  connectedAt: string | null;
  checkedAt: string | null;
  pings: Ping[];
  pingDueAt: string | null;
  indexNow: boolean;
};

type Metrics = { clicks: number; impressions: number; ctr: number; position: number | null };
type Names = Record<string, { ar: string; en: string }>;
type SitemapInfo = {
  path: string;
  lastSubmitted: string | null;
  lastDownloaded: string | null;
  isPending: boolean;
  errors: number;
  warnings: number;
  submitted: number | null;
};
type Report = {
  start: string;
  end: string;
  totals: Metrics;
  previous: Metrics;
  series: { d: string; clicks: number; impressions: number }[];
  queries: (Metrics & { query: string })[];
  pages: (Metrics & { url: string })[];
  countries: { code: string; clicks: number; impressions: number }[];
  devices: { device: string; clicks: number; impressions: number }[];
  sitemaps: SitemapInfo[];
  pageNames: Names;
  fetchedAt: string;
  stale: boolean;
};
type PageIndex = {
  url: string;
  verdict: string;
  coverage: string | null;
  lastCrawl: string | null;
  googleCanonical: string | null;
  userCanonical: string | null;
  rich: string[];
  link: string | null;
  error?: Problem;
};
type PagesReport = { pages: PageIndex[]; pageNames: Names; fetchedAt: string; stale: boolean };

type Slot<T> = { state: "loading" } | { state: "error"; message: string } | { state: "ready"; data: T };

type Shared = Pick<SectionProps, "toast" | "confirm"> & {
  owner: boolean;
  status: Status;
  onStatus: (s: Status) => void;
};

const SITEMAP = "https://raheeqkanjo.com/sitemap.xml";

const messageOf = (e: unknown, fallback: string) => (e instanceof RpcError ? e.message : fallback);

/* ------------------------------------------------------------- formatting */

const pct = (r: number) => `${(r * 100).toFixed(r > 0 && r < 0.1 ? 1 : 0)}%`;
const pos = (p: number | null) => (p === null ? "—" : p.toFixed(1));
/* Month names, not slashes: a numeric date inside an Arabic sentence, or in
   the chart's left-to-right axis, is reordered by the bidi algorithm into
   something that reads as a different date. Same formats as the analytics screen. */
const day = (d: string, withYear = false) =>
  fmtDate(
    `${d}T12:00:00Z`,
    withYear
      ? { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }
      : { day: "numeric", month: "long", timeZone: "UTC" }
  );

function pathOf(url: string): string {
  try {
    return decodeURI(new URL(url).pathname);
  } catch {
    return url;
  }
}

function PageCell({ url, names }: { url: string; names: Names }) {
  const n = names[url];
  const path = pathOf(url);
  return (
    <>
      <span className="an-cell-title" dir="auto">
        {n ? t(n.ar, n.en) : path}
      </span>
      {n && (
        <span className="an-cell-sub" dir="ltr">
          {path}
        </span>
      )}
    </>
  );
}

/* Search Console names countries by their three-letter code; the screen
   shows the flag and the name in its own language, which need the two-letter one. */
const ISO3: Record<string, string> = {
  sau: "SA", are: "AE", kwt: "KW", qat: "QA", bhr: "BH", omn: "OM", egy: "EG", jor: "JO", lbn: "LB",
  syr: "SY", irq: "IQ", pse: "PS", yem: "YE", mar: "MA", dza: "DZ", tun: "TN", lby: "LY", sdn: "SD",
  mrt: "MR", som: "SO", dji: "DJ", com: "KM", usa: "US", gbr: "GB", can: "CA", deu: "DE", fra: "FR",
  tur: "TR", nld: "NL", bel: "BE", che: "CH", aut: "AT", swe: "SE", nor: "NO", dnk: "DK", fin: "FI",
  irl: "IE", esp: "ES", ita: "IT", prt: "PT", grc: "GR", cyp: "CY", pol: "PL", ukr: "UA", rus: "RU",
  aus: "AU", nzl: "NZ", ind: "IN", pak: "PK", bgd: "BD", irn: "IR", mys: "MY", idn: "ID", sgp: "SG",
  phl: "PH", chn: "CN", jpn: "JP", kor: "KR", bra: "BR", mex: "MX", arg: "AR", nga: "NG", zaf: "ZA",
  ken: "KE", eth: "ET", aze: "AZ", kaz: "KZ", uzb: "UZ", isr: "IL", hkg: "HK", twn: "TW", tha: "TH",
  vnm: "VN", rou: "RO", hun: "HU", cze: "CZ", bgr: "BG", srb: "RS", hrv: "HR", geo: "GE", arm: "AM",
};
const regionNames: Partial<Record<Lang, Intl.DisplayNames | null>> = {};
function countryLabel(code: string): ReactNode {
  const two = ISO3[code];
  if (!two) return code === "zzz" || !code ? t("غير معروف", "Unknown") : code.toUpperCase();
  const lang = getLang();
  if (regionNames[lang] === undefined) {
    try {
      regionNames[lang] = new Intl.DisplayNames([lang], { type: "region" });
    } catch {
      regionNames[lang] = null;
    }
  }
  const flag = String.fromCodePoint(...[...two].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));
  return (
    <>
      <span className="an-flag" aria-hidden="true">
        {flag}
      </span>
      {regionNames[lang]?.of(two) ?? two}
    </>
  );
}

const deviceLabel = (d: string) =>
  d === "mobile"
    ? t("الجوال", "Phone")
    : d === "desktop"
      ? t("الحاسوب", "Computer")
      : d === "tablet"
        ? t("الجهاز اللوحي", "Tablet")
        : d;

/* Google's own words for why a page is or is not in its index, in Arabic. */
const COVERAGE: Record<string, [string, string]> = {
  "Submitted and indexed": ["في جوجل، ومذكورة في خريطة الموقع", "In Google, and listed in the sitemap"],
  "Indexed, not submitted in sitemap": ["في جوجل، لكنها ليست في خريطة الموقع", "In Google, but not in the sitemap"],
  "Crawled - currently not indexed": [
    "زارها جوجل ولم يُدخلها نتائجه بعد",
    "Google has visited it but not added it to results yet",
  ],
  "Discovered - currently not indexed": [
    "يعرفها جوجل ولم يزرها بعد",
    "Google knows about it but has not visited yet",
  ],
  "URL is unknown to Google": ["لا يعرفها جوجل بعد", "Google does not know this page yet"],
  "Page with redirect": ["تحوّل الزائر إلى صفحة أخرى", "Redirects to another page"],
  "Not found (404)": ["غير موجودة (404)", "Not found (404)"],
  "Soft 404": ["تبدو لجوجل صفحة فارغة", "Looks empty to Google"],
  "Server error (5xx)": ["خطأ في الخادم حين زارها جوجل", "Server error when Google visited"],
  "Blocked by robots.txt": ["محجوبة في robots.txt", "Blocked by robots.txt"],
  "Excluded by ‘noindex’ tag": ["مخفية عن البحث عمدًا", "Hidden from search on purpose"],
  "Excluded by 'noindex' tag": ["مخفية عن البحث عمدًا", "Hidden from search on purpose"],
  "Alternate page with proper canonical tag": [
    "نسخة بديلة تشير إلى الصفحة الأصلية",
    "An alternate version pointing to the main page",
  ],
  "Duplicate without user-selected canonical": [
    "يراها جوجل مكرّرة لصفحة أخرى",
    "Google sees it as a duplicate of another page",
  ],
  "Duplicate, Google chose different canonical than user": [
    "اختار جوجل صفحة أخرى أصلًا لها",
    "Google picked another page as the main one",
  ],
};
const coverageText = (c: string | null) => {
  if (!c) return null;
  const hit = COVERAGE[c];
  return hit ? t(hit[0], hit[1]) : c;
};

const RICH: Record<string, [string, string]> = {
  Breadcrumbs: ["مسار الصفحة", "Breadcrumbs"],
  FAQ: ["أسئلة شائعة", "FAQ"],
  Article: ["مقال", "Article"],
  "Profile page": ["صفحة شخصية", "Profile page"],
  "Review snippets": ["تقييمات", "Reviews"],
  "Sitelinks searchbox": ["مربع بحث", "Search box"],
};
const richText = (r: string) => (RICH[r] ? t(RICH[r][0], RICH[r][1]) : r);

function Verdict({ p }: { p: PageIndex }) {
  if (p.error) return <span className="adm-chip archived">{t("لم يُفحص", "Not checked")}</span>;
  if (p.verdict === "PASS") return <span className="adm-chip published">{t("في جوجل", "In Google")}</span>;
  if (p.verdict === "NEUTRAL") return <span className="adm-chip draft">{t("ليست في جوجل", "Not in Google")}</span>;
  if (p.verdict === "FAIL" || p.verdict === "PARTIAL")
    return <span className="adm-chip new">{t("فيها مشكلة", "Has a problem")}</span>;
  return <span className="adm-chip archived">{t("غير معروف", "Unknown")}</span>;
}

/* ▲ when the average position got smaller: a smaller number is a higher place. */
function PositionDelta({ current, previous }: { current: number | null; previous: number | null }) {
  useLang();
  if (current === null || previous === null) return null;
  const diff = previous - current;
  const shown = Math.abs(diff).toFixed(1);
  if (Math.abs(diff) < 0.05) {
    return (
      <span className="an-delta is-flat" title={t("بلا تغيير عن المدة السابقة", "No change from the previous period")}>
        <span aria-hidden="true">=</span> 0
      </span>
    );
  }
  const up = diff > 0;
  const words = up
    ? t(`تقدّم ${shown} مركزًا عن المدة السابقة (كان ${pos(previous)})`, `Up ${shown} places from the previous period (was ${pos(previous)})`)
    : t(`تراجع ${shown} مركزًا عن المدة السابقة (كان ${pos(previous)})`, `Down ${shown} places from the previous period (was ${pos(previous)})`);
  return (
    <span className={`an-delta ${up ? "is-up" : "is-down"}`} title={words}>
      <span aria-hidden="true">{up ? "▲" : "▼"}</span> {shown}
      <span className="adm-sr"> {words}</span>
    </span>
  );
}

function Skeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="an-skel" aria-hidden="true">
      {Array.from({ length: rows }, (_, i) => (
        <span key={i} style={{ width: `${92 - i * 13}%` }} />
      ))}
    </div>
  );
}

function SlotBody<T>({
  slot,
  onRetry,
  rows,
  children,
}: {
  slot: Slot<T>;
  onRetry: () => void;
  rows?: number;
  children: (d: T) => ReactNode;
}) {
  if (slot.state === "loading")
    return (
      <>
        <span className="adm-sr" role="status">
          {t("جارٍ التحميل…", "Loading…")}
        </span>
        <Skeleton rows={rows} />
      </>
    );
  if (slot.state === "error")
    return (
      <div className="an-error" role="alert">
        <p>{slot.message}</p>
        <button type="button" className="adm-link" onClick={onRetry}>
          {t("إعادة المحاولة", "Try again")}
        </button>
      </div>
    );
  return <>{children(slot.data)}</>;
}

async function copyText(text: string, toast: SectionProps["toast"]) {
  try {
    await navigator.clipboard.writeText(text);
    toast(t("نُسخ ✓", "Copied ✓"));
  } catch {
    toast(t("تعذّر النسخ. حدّدي النص وانسخيه يدويًا.", "Could not copy. Select the text and copy it by hand."), "bad");
  }
}

function External({ href, children, className = "adm-link" }: { href: string; children: ReactNode; className?: string }) {
  return (
    <a className={className} href={href} target="_blank" rel="noopener noreferrer">
      {children}
      <span aria-hidden="true"> ↗</span>
      <span className="adm-sr">{t(" (تفتح في نافذة جديدة)", " (opens in a new tab)")}</span>
    </a>
  );
}

/* ------------------------------------------------------------ key upload */

function KeyUpload({ toast, onStatus, label }: Pick<Shared, "toast" | "onStatus"> & { label?: string }) {
  useLang();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [paste, setPaste] = useState("");
  const [showPaste, setShowPaste] = useState(false);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const send = async (text: string) => {
    setBusy(true);
    setError("");
    try {
      const s = await rpc.google.connect<Status>({ key: text });
      onStatus(s);
      setPaste("");
      setShowPaste(false);
      toast(
        s.connected
          ? t("رُبطت اللوحة بجوجل ✓", "The dashboard is connected to Google ✓")
          : t("حُفظ المفتاح. بقيت خطوة واحدة.", "The key is saved. One step is left.")
      );
    } catch (e) {
      setError(messageOf(e, t("تعذّر ربط المفتاح.", "Could not connect the key.")));
    } finally {
      setBusy(false);
    }
  };

  const readFile = async (f: File | null | undefined) => {
    if (!f) return;
    if (f.size > 20_000) {
      setError(
        t(
          "هذا الملف أكبر من مفتاح Google Cloud. اختاري ملف JSON الذي نُزّل حين أنشأتِ المفتاح.",
          "This file is larger than a Google Cloud key. Choose the JSON file that downloaded when you created the key."
        )
      );
      return;
    }
    await send(await f.text());
  };

  return (
    <div className="gg-upload">
      <div
        className={`gg-drop ${over ? "is-over" : ""}`}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          void readFile(e.dataTransfer.files?.[0]);
        }}
      >
        <div className="gg-drop-text">
          <p className="gg-drop-title">{label ?? t("ارفعي ملف المفتاح", "Upload the key file")}</p>
          <p className="gg-drop-sub">
            {t("ملف ينتهي بـ ‎.json‎ نُزّل من Google Cloud. يمكنك سحبه إلى هنا.", "A .json file downloaded from Google Cloud. You can drop it here.")}
          </p>
        </div>
        <button type="button" className="btn btn-gold" onClick={() => input.current?.click()} disabled={busy}>
          {busy ? t("جارٍ التحقق…", "Checking…") : t("اختاري الملف", "Choose the file")}
        </button>
        <input
          ref={input}
          type="file"
          accept=".json,application/json"
          hidden
          onChange={(e) => {
            void readFile(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
      </div>
      <button type="button" className="adm-link" onClick={() => setShowPaste((v) => !v)} aria-expanded={showPaste}>
        {t("أو الصقي محتوى الملف", "Or paste the file's contents")}
      </button>
      {showPaste && (
        <div className="gg-paste">
          <textarea
            dir="ltr"
            rows={5}
            value={paste}
            spellCheck={false}
            autoComplete="off"
            aria-label={t("محتوى ملف المفتاح", "The key file's contents")}
            placeholder='{ "type": "service_account", … }'
            onChange={(e) => setPaste(e.target.value)}
          />
          <div>
            <button type="button" className="btn btn-ghost" disabled={busy || !paste.trim()} onClick={() => void send(paste)}>
              {busy ? t("جارٍ التحقق…", "Checking…") : t("ربط", "Connect")}
            </button>
          </div>
        </div>
      )}
      {error && (
        <p className="adm-err" role="alert">
          {error}
        </p>
      )}
      <p className="gg-fine">
        {t(
          "يُحفظ المفتاح في قاعدة بيانات اللوحة ولا يُعرض بعد رفعه. يقرأ Search Console للمواقع التي تضيفينه إليها فقط، ولا يرى بريدك ولا ملفاتك.",
          "The key is kept in the dashboard's database and is never shown again. It reads Search Console only for the sites you add it to, and cannot see your email or your files."
        )}
      </p>
    </div>
  );
}

/* The service account's address, with the place to paste it. */
/* The address to give access to, and where. "change": the address is already
   a user, with Restricted permission, and only its permission has to change. */
function AddUserStep({ status, toast, change = false }: { status: Status; toast: SectionProps["toast"]; change?: boolean }) {
  if (!status.clientEmail) return null;
  return (
    <>
      <div className="gg-email">
        <code>{status.clientEmail}</code>
        <button type="button" className="btn btn-ghost" onClick={() => void copyText(status.clientEmail!, toast)}>
          {t("نسخ البريد", "Copy the address")}
        </button>
      </div>
      {change ? (
        <p className="gg-how">
          {t("في Search Console: ", "In Search Console: ")}
          <span className="gg-path">Settings → Users and permissions</span>
          {t("، ثم غيّري صلاحية هذا البريد إلى ", ", then change this address's permission to ")}
          <span className="gg-path">Full</span>
          {t(".", ".")}
        </p>
      ) : (
        <>
          <p className="gg-how">
            {t("في Search Console: ", "In Search Console: ")}
            <span className="gg-path">Settings → Users and permissions → Add user</span>
            {t("، الصقي البريد، واختاري ", ", paste the address and choose ")}
            <span className="gg-path">Permission: Full</span>
            {t(".", ".")}
          </p>
          <p className="gg-fine">
            {t(
              "إن ردّ Search Console بعبارة ",
              "If Search Console answers "
            )}
            <span className="gg-path">email not found</span>
            {t(
              " فهو تأخير من جوجل مع حسابات الخدمة الجديدة: أعيدي المحاولة بعد ساعات. وبعد الإضافة تتحقق اللوحة من ذلك وحدها بانتظام.",
              ", that is Google being slow with new service accounts: try again a few hours later. Once it is added, the dashboard checks for it by itself, regularly."
            )}
          </p>
        </>
      )}
      <div className="gg-step-act">
        <External href={status.usersUrl} className="btn btn-gold">
          {t("افتحي المستخدمين في Search Console", "Open users in Search Console")}
        </External>
      </div>
    </>
  );
}

/* --------------------------------------------------------- not connected */

function Setup({ status, owner, toast, confirm, onStatus }: Shared) {
  useLang();
  const [busy, setBusy] = useState(false);
  const stuck = status.linked && !status.connected;
  const needsUser = stuck && status.problem === "no_property";
  const needsApi = stuck && status.problem === "api_off";

  const recheck = async () => {
    setBusy(true);
    try {
      const s = await rpc.google.recheck<Status>();
      onStatus(s);
      toast(
        s.connected
          ? t("رُبطت اللوحة بجوجل ✓", "The dashboard is connected to Google ✓")
          : t("ما زال جوجل لا يسمح بالدخول بعد.", "Google still does not let it in."),
        s.connected ? "ok" : "bad"
      );
    } catch (e) {
      toast(messageOf(e, t("تعذّر التحقق الآن.", "Could not check just now.")), "bad");
    } finally {
      setBusy(false);
    }
  };

  const disconnect = async () => {
    const ok = await confirm(
      t("حذف المفتاح المحفوظ والبدء من جديد؟", "Delete the saved key and start again?"),
      { confirmLabel: t("احذفي المفتاح", "Delete the key"), danger: true }
    );
    if (ok !== true) return;
    try {
      onStatus(await rpc.google.disconnect<Status>());
      toast(t("حُذف المفتاح.", "The key was deleted."));
    } catch (e) {
      toast(messageOf(e, t("تعذّر حذف المفتاح.", "Could not delete the key.")), "bad");
    }
  };

  return (
    <>
      <section className="adm-panel gg-hero">
        <p className="an-kicker">Google Search Console</p>
        <h2>{stuck ? t("بقيت خطوة لربط اللوحة بجوجل", "One step left to connect the dashboard to Google") : t("اربطي اللوحة بجوجل", "Connect the dashboard to Google")}</h2>
        <p className="gg-lede">
          {t(
            "الموقع مُسجَّل في Google Search Console، وخريطته مُرسلة إلى جوجل. حين تُربط اللوحة به تظهر هنا أرقام جوجل نفسها:",
            "The site is registered in Google Search Console and its sitemap has been sent to Google. Once the dashboard is connected to it, Google's own numbers show here:"
          )}
        </p>
        <ul className="gg-gets">
          <li>
            <b>{t("ما يبحث عنه الناس", "What people search for")}</b>
            {t("العبارات التي ظهر فيها موقعك في جوجل، وكم مرة نُقر عليه.", "The searches your site appeared in on Google, and how often it was clicked.")}
          </li>
          <li>
            <b>{t("هل صفحاتك في جوجل", "Whether your pages are in Google")}</b>
            {t("كل صفحة على حدة: في النتائج أم لا، ولماذا، ومتى زارها جوجل.", "Each page on its own: in the results or not, why, and when Google last visited.")}
          </li>
          <li>
            <b>{t("إبلاغ جوجل بعد كل نشر", "Telling Google after every publish")}</b>
            {t("تطلب اللوحة من جوجل قراءة الموقع من جديد كلما نشرتِ شيئًا.", "The dashboard asks Google to read the site again each time you publish.")}
          </li>
        </ul>
      </section>

      {stuck && status.problemMessage && (
        <section className="adm-panel">
          <div className="an-panel-head">
            <div>
              <p className="an-kicker">{t("المفتاح محفوظ", "The key is saved")}</p>
              <h2>{needsUser ? t("أضيفي هذا البريد في Search Console", "Add this address in Search Console") : t("يلزم إصلاح واحد", "One fix needed")}</h2>
            </div>
          </div>
          <p className={`gg-problem ${needsUser || needsApi ? "" : "is-bad"}`}>{status.problemMessage}</p>
          {needsUser && <AddUserStep status={status} toast={toast} />}
          {needsApi && (
            <div className="gg-step-act">
              <External href={status.apiUrl} className="btn btn-gold">
                {t("فعّلي Search Console API", "Turn on the Search Console API")}
              </External>
            </div>
          )}
          {owner ? (
            <div className="gg-actions gg-actions-foot">
              <button type="button" className="btn btn-ghost" onClick={() => void recheck()} disabled={busy}>
                {busy ? t("جارٍ التحقق…", "Checking…") : t("تحقّقي الآن", "Check now")}
              </button>
              <button type="button" className="adm-link adm-danger" onClick={() => void disconnect()}>
                {t("حذف المفتاح والبدء من جديد", "Delete the key and start again")}
              </button>
            </div>
          ) : (
            <p className="gg-fine">{t("إكمال الربط لصاحبة الحساب وحدها.", "Only the account owner can finish the connection.")}</p>
          )}
          {/* Label and value on their own lines: a long Latin address run into
              an Arabic sentence wraps in a scrambled order on a phone. The
              address is left out when the step above already shows it. */}
          <dl className="gg-kv is-fine">
            {!needsUser && status.clientEmail && (
              <>
                <dt>{t("حساب الخدمة", "Service account")}</dt>
                <dd dir="ltr">{status.clientEmail}</dd>
              </>
            )}
            {status.projectId && (
              <>
                <dt>{t("مشروع Google Cloud", "Google Cloud project")}</dt>
                <dd dir="ltr">{status.projectId}</dd>
              </>
            )}
          </dl>
        </section>
      )}

      {!stuck && (
        <section className="adm-panel">
          <div className="an-panel-head">
            <div>
              <p className="an-kicker">{t("مرة واحدة، نحو عشر دقائق", "Once, about ten minutes")}</p>
              <h2>{t("خطوات الربط", "How to connect")}</h2>
            </div>
          </div>
          <ol className="gg-steps">
            <li className="gg-step">
              <h3>{t("أنشئي مشروعًا في Google Cloud", "Create a project in Google Cloud")}</h3>
              <p>
                {t(
                  "بحساب جوجل نفسه الذي يملك Search Console. أيّ اسم يصلح، مثل raheeq-site. لا يحتاج بطاقة دفع.",
                  "With the same Google account that owns Search Console. Any name works, such as raheeq-site. No payment card is needed."
                )}
              </p>
              <div className="gg-step-act">
                <External href="https://console.cloud.google.com/projectcreate">{t("إنشاء مشروع", "Create a project")}</External>
              </div>
            </li>
            <li className="gg-step">
              <h3>{t("فعّلي Search Console API", "Turn on the Search Console API")}</h3>
              <p>{t("في المشروع الجديد، اضغطي Enable.", "In the new project, press Enable.")}</p>
              <div className="gg-step-act">
                <External href={status.apiUrl}>{t("صفحة الواجهة", "The API page")}</External>
              </div>
            </li>
            <li className="gg-step">
              <h3>{t("أنشئي حساب خدمة", "Create a service account")}</h3>
              <p>
                {t(
                  "اكتبي أي اسم، ثم اضغطي Done دون اختيار أي صلاحية: لا يحتاج شيئًا داخل Google Cloud.",
                  "Type any name, then press Done without picking any role: it needs nothing inside Google Cloud."
                )}
              </p>
              <div className="gg-step-act">
                <External href="https://console.cloud.google.com/iam-admin/serviceaccounts/create">
                  {t("إنشاء حساب خدمة", "Create a service account")}
                </External>
              </div>
            </li>
            <li className="gg-step">
              <h3>{t("نزّلي مفتاحه", "Download its key")}</h3>
              <p>
                {t("افتحي الحساب، ثم ", "Open the account, then ")}
                <span className="gg-path">Keys → Add key → Create new key → JSON</span>
                {t(". يُنزَّل ملف صغير.", ". A small file downloads.")}
              </p>
            </li>
            <li className="gg-step is-now">
              <h3>{t("ارفعي الملف هنا", "Upload the file here")}</h3>
              {owner ? (
                <KeyUpload toast={toast} onStatus={onStatus} />
              ) : (
                <p>{t("رفع المفتاح لصاحبة الحساب وحدها.", "Only the account owner can upload the key.")}</p>
              )}
            </li>
            <li className="gg-step">
              <h3>{t("أضيفي بريد الحساب في Search Console", "Add the account's address in Search Console")}</h3>
              <p>
                {t(
                  "بعد الرفع يظهر هنا بريد ينتهي بـ ‎.gserviceaccount.com‎. أضيفيه مستخدمًا بصلاحية Full، وتكتمل الصلة.",
                  "After the upload, an address ending in .gserviceaccount.com shows here. Add it as a user with Full permission, and the connection is complete."
                )}
              </p>
            </li>
          </ol>
        </section>
      )}
    </>
  );
}

/* -------------------------------------------------------------- connected */

function Connected({ status, owner, toast, confirm, onStatus }: Shared) {
  const lang = useLang();
  const [report, setReport] = useState<Slot<Report>>({ state: "loading" });
  const [pages, setPages] = useState<Slot<PagesReport>>({ state: "loading" });
  const [metric, setMetric] = useState<"impressions" | "clicks">("impressions");
  const [busy, setBusy] = useState<"" | "refresh" | "submit" | "recheck">("");
  const [replacing, setReplacing] = useState(false);

  const loadReport = useCallback(async (refresh = false) => {
    if (!refresh) setReport({ state: "loading" });
    try {
      setReport({ state: "ready", data: await rpc.google.report<Report>({ refresh }) });
    } catch (e) {
      setReport({ state: "error", message: messageOf(e, t("تعذّر جلب أرقام جوجل.", "Could not fetch Google's numbers.")) });
    }
  }, []);

  const loadPages = useCallback(async (refresh = false) => {
    if (!refresh) setPages({ state: "loading" });
    try {
      setPages({ state: "ready", data: await rpc.google.pages<PagesReport>({ refresh }) });
    } catch (e) {
      setPages({ state: "error", message: messageOf(e, t("تعذّر فحص الصفحات.", "Could not check the pages.")) });
    }
  }, []);

  useEffect(() => {
    void loadReport();
    void loadPages();
  }, [loadReport, loadPages]);

  const refresh = async () => {
    setBusy("refresh");
    await Promise.all([loadReport(true), loadPages(true)]);
    try {
      onStatus(await rpc.google.status<Status>());
    } catch {
      /* the numbers above already say whether Google answered */
    }
    setBusy("");
  };

  const submit = async () => {
    setBusy("submit");
    try {
      onStatus(await rpc.google.submitSitemap<Status>());
      toast(t("طُلب من جوجل قراءة خريطة الموقع ✓", "Google was asked to read the sitemap ✓"));
      void loadReport(true);
    } catch (e) {
      toast(messageOf(e, t("تعذّر إبلاغ جوجل.", "Could not tell Google.")), "bad");
    } finally {
      setBusy("");
    }
  };

  const recheck = async () => {
    setBusy("recheck");
    try {
      onStatus(await rpc.google.recheck<Status>());
    } catch (e) {
      toast(messageOf(e, t("تعذّر التحقق الآن.", "Could not check just now.")), "bad");
    } finally {
      setBusy("");
    }
  };

  const disconnect = async () => {
    const ok = await confirm(
      t(
        "فصل اللوحة عن جوجل؟ يُحذف المفتاح من اللوحة، وتتوقف أرقام جوجل هنا وإبلاغ جوجل بعد النشر. موقعك يبقى في جوجل كما هو.",
        "Disconnect the dashboard from Google? The key is deleted from the dashboard, and Google's numbers here and the notices to Google after publishing stop. Your site stays in Google as it is."
      ),
      { confirmLabel: t("افصلي", "Disconnect"), danger: true }
    );
    if (ok !== true) return;
    try {
      onStatus(await rpc.google.disconnect<Status>());
      toast(t("فُصلت اللوحة عن جوجل.", "The dashboard was disconnected from Google."));
    } catch (e) {
      toast(messageOf(e, t("تعذّر الفصل.", "Could not disconnect.")), "bad");
    }
  };

  const property = status.siteUrl?.startsWith("sc-domain:")
    ? t(`النطاق كاملًا: ${status.siteUrl.slice(10)}`, `Whole domain: ${status.siteUrl.slice(10)}`)
    : status.siteUrl;
  const permission =
    status.permission === "siteOwner"
      ? t("مالكة", "Owner")
      : status.permission === "siteFullUser"
        ? t("كاملة (Full)", "Full")
        : status.permission === "siteRestrictedUser"
          ? t("محدودة (Restricted)", "Restricted")
          : status.permission;
  const data = report.state === "ready" ? report.data : null;
  const transient = status.problem === "network" || status.problem === "quota";

  return (
    <>
      <section className="adm-panel gg-status-panel">
        <div className="gg-status">
          <div className="gg-status-main">
            <span className={`gg-dot ${status.problem && !transient ? "is-warn" : ""}`} aria-hidden="true" />
            <div>
              <h2>{t("مربوطة بـ Google Search Console", "Connected to Google Search Console")}</h2>
              <p className="gg-status-sub">
                <span dir="auto">{property}</span>
                {data && (
                  <>
                    {" · "}
                    {data.stale
                      ? t(`آخر أرقام وصلت ${relTime(data.fetchedAt)}`, `Last numbers arrived ${relTime(data.fetchedAt)}`)
                      : t(`حُدّثت الأرقام ${relTime(data.fetchedAt)}`, `Numbers updated ${relTime(data.fetchedAt)}`)}
                  </>
                )}
              </p>
            </div>
          </div>
          <div className="gg-actions">
            {status.canSubmit && (
              <button type="button" className="btn btn-ghost" onClick={() => void submit()} disabled={!!busy}>
                {busy === "submit" ? t("جارٍ الإبلاغ…", "Telling Google…") : t("أبلغي جوجل الآن", "Tell Google now")}
              </button>
            )}
            <button type="button" className="adm-link" onClick={() => void refresh()} disabled={!!busy}>
              {busy === "refresh" ? t("جارٍ التحديث…", "Updating…") : t("تحديث الأرقام", "Update the numbers")}
            </button>
          </div>
        </div>

        {status.problem === "restricted" && (
          <div className="gg-problem gg-problem-inline">
            <p>{status.problemMessage}</p>
            <AddUserStep status={status} toast={toast} change />
          </div>
        )}
        {status.problem && status.problem !== "restricted" && status.problemMessage && (
          <p className={`gg-problem gg-problem-inline ${transient ? "" : "is-bad"}`}>{status.problemMessage}</p>
        )}

        <details className="gg-more">
          <summary>{t("تفاصيل الربط", "Connection details")}</summary>
          <dl className="gg-kv">
            <dt>{t("حساب الخدمة", "Service account")}</dt>
            <dd dir="ltr">{status.clientEmail}</dd>
            {status.projectId && (
              <>
                <dt>{t("مشروع Google Cloud", "Google Cloud project")}</dt>
                <dd dir="ltr">{status.projectId}</dd>
              </>
            )}
            <dt>{t("الصلاحية في Search Console", "Permission in Search Console")}</dt>
            <dd>{permission}</dd>
            <dt>{t("رُبطت", "Connected")}</dt>
            <dd>{fmtDate(status.connectedAt)}</dd>
            <dt>{t("آخر تحقق", "Last checked")}</dt>
            <dd>{status.checkedAt ? relTime(status.checkedAt) : "—"}</dd>
          </dl>
          {owner && (
            <>
              <div className="gg-actions">
                <button type="button" className="btn btn-ghost" onClick={() => void recheck()} disabled={!!busy}>
                  {busy === "recheck" ? t("جارٍ التحقق…", "Checking…") : t("تحقّقي من الربط", "Check the connection")}
                </button>
                <button type="button" className="adm-link" onClick={() => setReplacing((v) => !v)} aria-expanded={replacing}>
                  {t("استبدال المفتاح", "Replace the key")}
                </button>
                <button type="button" className="adm-link adm-danger" onClick={() => void disconnect()}>
                  {t("فصل الربط", "Disconnect")}
                </button>
              </div>
              {replacing && (
                <div className="gg-replace">
                  <KeyUpload
                    toast={toast}
                    onStatus={(s) => {
                      setReplacing(false);
                      onStatus(s);
                    }}
                    label={t("ارفعي المفتاح الجديد", "Upload the new key")}
                  />
                </div>
              )}
            </>
          )}
        </details>
      </section>

      {data && (
        <p className="an-caption">
          {t(
            `آخر 28 يومًا عند جوجل: من ${day(data.start)} إلى ${day(data.end, true)}، مقارنةً بالمدة التي قبلها. أرقام جوجل تتأخر يومين تقريبًا.`,
            `Google's last 28 days: ${day(data.start)} to ${day(data.end, true)}, compared with the 28 days before. Google's numbers run about two days behind.`
          )}
        </p>
      )}

      {report.state === "ready" ? (
        <Kpis r={report.data} />
      ) : report.state === "loading" ? (
        <div className="an-kpis" aria-busy="true">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="an-kpi">
              <Skeleton rows={2} />
            </div>
          ))}
        </div>
      ) : null}

      <section className={`adm-panel an-panel ${data?.stale ? "is-stale" : ""}`}>
        <div className="an-panel-head">
          <div>
            <p className="an-kicker">{t("يومًا بيوم", "Day by day")}</p>
            <h2>{metric === "impressions" ? t("مرات ظهورك في جوجل", "Times you appeared in Google") : t("النقرات من جوجل", "Clicks from Google")}</h2>
          </div>
          <Segmented<"impressions" | "clicks">
            value={metric}
            onChange={setMetric}
            ariaLabel={t("الرقم المعروض", "The figure shown")}
            options={[
              { value: "impressions", label: t("الظهور", "Impressions") },
              { value: "clicks", label: t("النقرات", "Clicks") },
            ]}
          />
        </div>
        <SlotBody slot={report} onRetry={() => void loadReport()} rows={5}>
          {(r) =>
            r.totals.impressions === 0 ? (
              <p className="an-empty">
                {t(
                  "لم يظهر موقعك في نتائج جوجل خلال هذه المدة بعد. هذا معتاد مع المواقع الجديدة، وتظهر الأرقام هنا حين يبدأ.",
                  "Your site has not appeared in Google results in this period yet. That is normal for a new site; the numbers show here once it starts."
                )}
              </p>
            ) : (
              <LineChart
                key={`${metric}-${lang}`}
                labels={r.series.map((p) => day(p.d, r.start.slice(0, 4) !== r.end.slice(0, 4)))}
                ariaLabel={metric === "impressions" ? t("مرات الظهور يومًا بيوم", "Impressions by day") : t("النقرات يومًا بيوم", "Clicks by day")}
                series={[
                  {
                    key: metric,
                    label: metric === "impressions" ? t("الظهور", "Impressions") : t("النقرات", "Clicks"),
                    values: r.series.map((p) => p[metric]),
                    tone: "gold",
                    area: true,
                  },
                ]}
              />
            )
          }
        </SlotBody>
      </section>

      <div className="gg-pair">
        <section className={`adm-panel an-panel ${data?.stale ? "is-stale" : ""}`}>
          <div className="an-panel-head">
            <div>
              <p className="an-kicker">{t("أكثر العبارات ظهورًا", "Top searches")}</p>
              <h2>{t("ما يبحث عنه الناس", "What people search for")}</h2>
            </div>
          </div>
          <SlotBody slot={report} onRetry={() => void loadReport()}>
            {(r) =>
              r.queries.length ? (
                <div className="an-table-wrap" tabIndex={0} role="region" aria-label={t("جدول عبارات البحث", "Searches table")}>
                  <table className="an-table">
                    <thead>
                      <tr>
                        <th>{t("العبارة", "Search")}</th>
                        <th className="is-num">{t("النقرات", "Clicks")}</th>
                        <th className="is-num">{t("الظهور", "Impr.")}</th>
                        <th className="is-num">{t("الترتيب", "Position")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {r.queries.map((q) => (
                        <tr key={q.query}>
                          <td className="an-cell-main">
                            <span className="an-cell-title" dir="auto">
                              {q.query}
                            </span>
                          </td>
                          <td className="is-num">{num(q.clicks)}</td>
                          <td className="is-num">{num(q.impressions)}</td>
                          <td className="is-num">{pos(q.position)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="an-empty">
                  {t(
                    "لا عبارات بعد. يُخفي جوجل العبارات التي بحث عنها عدد قليل جدًا من الناس، حفاظًا على خصوصيتهم.",
                    "No searches yet. Google hides searches made by very few people, to protect their privacy."
                  )}
                </p>
              )
            }
          </SlotBody>
        </section>

        <section className={`adm-panel an-panel ${data?.stale ? "is-stale" : ""}`}>
          <div className="an-panel-head">
            <div>
              <p className="an-kicker">{t("الصفحات التي ظهرت", "Pages that appeared")}</p>
              <h2>{t("صفحاتك في نتائج البحث", "Your pages in search results")}</h2>
            </div>
          </div>
          <SlotBody slot={report} onRetry={() => void loadReport()}>
            {(r) =>
              r.pages.length ? (
                <div className="an-table-wrap" tabIndex={0} role="region" aria-label={t("جدول الصفحات", "Pages table")}>
                  <table className="an-table">
                    <thead>
                      <tr>
                        <th>{t("الصفحة", "Page")}</th>
                        <th className="is-num">{t("النقرات", "Clicks")}</th>
                        <th className="is-num">{t("الظهور", "Impr.")}</th>
                        <th className="is-num">{t("الترتيب", "Position")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {r.pages.map((p) => (
                        <tr key={p.url}>
                          <td className="an-cell-main">
                            <PageCell url={p.url} names={r.pageNames} />
                          </td>
                          <td className="is-num">{num(p.clicks)}</td>
                          <td className="is-num">{num(p.impressions)}</td>
                          <td className="is-num">{pos(p.position)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="an-empty">{t("لم تظهر أي صفحة في النتائج خلال هذه المدة.", "No page appeared in results in this period.")}</p>
              )
            }
          </SlotBody>
        </section>
      </div>

      {data && data.totals.impressions > 0 && (
        <div className="gg-pair">
          <section className={`adm-panel an-panel ${data.stale ? "is-stale" : ""}`}>
            <div className="an-panel-head">
              <div>
                <p className="an-kicker">{t("حسب مرات الظهور", "By impressions")}</p>
                <h2>{t("من أين يبحثون", "Where they search from")}</h2>
              </div>
            </div>
            <BarList
              rows={data.countries.map((c) => ({ key: c.code, label: countryLabel(c.code), n: c.impressions }))}
              total={data.totals.impressions}
              unit={t("مرة ظهور", "impressions")}
            />
          </section>
          <section className={`adm-panel an-panel ${data.stale ? "is-stale" : ""}`}>
            <div className="an-panel-head">
              <div>
                <p className="an-kicker">{t("حسب مرات الظهور", "By impressions")}</p>
                <h2>{t("على أي جهاز", "On which device")}</h2>
              </div>
            </div>
            <BarList
              rows={data.devices.map((d) => ({ key: d.device, label: deviceLabel(d.device), n: d.impressions }))}
              total={data.totals.impressions}
              unit={t("مرة ظهور", "impressions")}
            />
          </section>
        </div>
      )}

      <IndexPanel slot={pages} onRetry={() => void loadPages()} />

      <SitemapPanel report={report} canSubmit={status.canSubmit} busy={busy === "submit"} onSubmit={() => void submit()} />
    </>
  );
}

function Kpis({ r }: { r: Report }) {
  useLang();
  const cards: { key: string; label: string; value: string; delta: ReactNode; sub: string }[] = [
    {
      key: "clicks",
      label: t("النقرات", "Clicks"),
      value: num(r.totals.clicks),
      delta: <DeltaChip current={r.totals.clicks} previous={r.previous.clicks} previousLabel={num(r.previous.clicks)} />,
      sub: t("زيارات وصلت من نتائج جوجل", "Visits that came from Google results"),
    },
    {
      key: "impressions",
      label: t("مرات الظهور", "Impressions"),
      value: num(r.totals.impressions),
      delta: <DeltaChip current={r.totals.impressions} previous={r.previous.impressions} previousLabel={num(r.previous.impressions)} />,
      sub: t("كم مرة رأى الباحثون موقعك في النتائج", "How often searchers saw your site in results"),
    },
    {
      key: "ctr",
      label: t("نسبة النقر", "Click rate"),
      value: r.totals.impressions ? pct(r.totals.ctr) : "—",
      delta: r.totals.impressions ? (
        <DeltaChip current={r.totals.ctr} previous={r.previous.impressions ? r.previous.ctr : null} previousLabel={pct(r.previous.ctr)} />
      ) : null,
      sub: t("من رأوا الموقع ثم ضغطوا عليه", "Of those who saw the site, how many clicked"),
    },
    {
      key: "position",
      label: t("متوسط الترتيب", "Average position"),
      value: pos(r.totals.position),
      delta: <PositionDelta current={r.totals.position} previous={r.previous.position} />,
      sub: t("1 هو أول نتيجة. كلما صغر الرقم كان أفضل", "1 is the first result. Smaller is better"),
    },
  ];
  return (
    <div className={`an-kpis ${r.stale ? "is-stale" : ""}`}>
      {cards.map((c) => (
        <div key={c.key} className="an-kpi">
          <p className="an-kpi-label">{c.label}</p>
          <div className="an-kpi-row">
            <span className="an-kpi-num">{c.value}</span>
            {c.delta}
          </div>
          <p className="an-kpi-sub">{c.sub}</p>
        </div>
      ))}
    </div>
  );
}

function IndexPanel({ slot, onRetry }: { slot: Slot<PagesReport>; onRetry: () => void }) {
  useLang();
  const ready = slot.state === "ready" ? slot.data : null;
  const inGoogle = ready ? ready.pages.filter((p) => p.verdict === "PASS").length : 0;
  return (
    <section className={`adm-panel an-panel ${ready?.stale ? "is-stale" : ""}`}>
      <div className="an-panel-head">
        <div>
          <p className="an-kicker">{t("كل صفحة في خريطة الموقع", "Every page in the sitemap")}</p>
          <h2>{t("هل صفحاتك في جوجل؟", "Are your pages in Google?")}</h2>
        </div>
        {ready && (
          <span className="an-count">
            {t(
              `${num(inGoogle)} من ${num(ready.pages.length)} في جوجل · فُحصت ${relTime(ready.fetchedAt)}`,
              `${num(inGoogle)} of ${num(ready.pages.length)} in Google · checked ${relTime(ready.fetchedAt)}`
            )}
          </span>
        )}
      </div>
      <SlotBody slot={slot} onRetry={onRetry} rows={6}>
        {(d) => (
          <>
            <div className="an-table-wrap" tabIndex={0} role="region" aria-label={t("جدول حالة الصفحات", "Page status table")}>
              <table className="an-table gg-index">
                <thead>
                  <tr>
                    <th>{t("الصفحة", "Page")}</th>
                    <th>{t("الحالة عند جوجل", "Status in Google")}</th>
                    <th>{t("آخر زيارة لجوجل", "Google's last visit")}</th>
                    <th>{t("ما فهمه جوجل", "What Google understood")}</th>
                  </tr>
                </thead>
                <tbody>
                  {d.pages.map((p) => (
                    <tr key={p.url}>
                      <td className="an-cell-main">
                        <PageCell url={p.url} names={d.pageNames} />
                      </td>
                      <td data-label={t("الحالة عند جوجل", "Status in Google")}>
                        <div className="gg-cell">
                          <Verdict p={p} />
                          {!p.error && p.coverage && <span className="gg-cover">{coverageText(p.coverage)}</span>}
                          {p.link && (
                            <External href={p.link} className="gg-cover-link">
                              {t("التفاصيل في جوجل", "Details in Google")}
                            </External>
                          )}
                        </div>
                      </td>
                      <td className="an-nowrap" data-label={t("آخر زيارة لجوجل", "Google's last visit")}>
                        <div className="gg-cell">{p.lastCrawl ? relTime(p.lastCrawl) : "—"}</div>
                      </td>
                      <td data-label={t("ما فهمه جوجل", "What Google understood")}>
                        <div className="gg-cell">
                          {p.rich.length ? (
                            <span className="gg-rich">
                              {p.rich.map((r) => (
                                <span key={r} className="gg-tag">
                                  {richText(r)}
                                </span>
                              ))}
                            </span>
                          ) : (
                            <span className="adm-muted">—</span>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="an-note">
              {t(
                "يُعاد الفحص مرة في اليوم. الصفحة الجديدة تحتاج عادةً أيامًا قبل أن تدخل نتائج جوجل، ولا يعني ذلك خطأً فيها.",
                "The check runs once a day. A new page usually takes days to enter Google's results; that does not mean anything is wrong with it."
              )}
            </p>
          </>
        )}
      </SlotBody>
    </section>
  );
}

function SitemapPanel({
  report,
  canSubmit,
  busy,
  onSubmit,
}: {
  report: Slot<Report>;
  canSubmit: boolean;
  busy: boolean;
  onSubmit: () => void;
}) {
  useLang();
  if (report.state !== "ready") return null;
  const sm = report.data.sitemaps.find((s) => s.path === SITEMAP) ?? report.data.sitemaps[0] ?? null;
  return (
    <section className="adm-panel an-panel">
      <div className="an-panel-head">
        <div>
          <p className="an-kicker" dir="ltr">
            {sm?.path ?? SITEMAP}
          </p>
          <h2>{t("خريطة الموقع عند جوجل", "The sitemap at Google")}</h2>
        </div>
        {canSubmit && (
          <button type="button" className="adm-link" onClick={onSubmit} disabled={busy}>
            {busy ? t("جارٍ الإبلاغ…", "Telling Google…") : t("اطلبي قراءتها الآن", "Ask Google to read it now")}
          </button>
        )}
      </div>
      {sm ? (
        <dl className="gg-facts">
          <div>
            <dt>{t("أُرسلت", "Sent")}</dt>
            <dd>{sm.lastSubmitted ? relTime(sm.lastSubmitted) : "—"}</dd>
          </div>
          <div>
            <dt>{t("قرأها جوجل", "Read by Google")}</dt>
            <dd>{sm.isPending ? t("بانتظار جوجل", "Waiting for Google") : sm.lastDownloaded ? relTime(sm.lastDownloaded) : "—"}</dd>
          </div>
          <div>
            <dt>{t("الصفحات فيها", "Pages in it")}</dt>
            <dd>{sm.submitted === null ? "—" : num(sm.submitted)}</dd>
          </div>
          <div>
            <dt>{t("أخطاء وتحذيرات", "Errors and warnings")}</dt>
            <dd className={sm.errors ? "gg-bad" : sm.warnings ? "gg-warn" : "gg-good"}>
              {sm.errors || sm.warnings ? `${num(sm.errors)} · ${num(sm.warnings)}` : t("لا شيء", "None")}
            </dd>
          </div>
        </dl>
      ) : (
        <p className="an-empty">
          {t(
            "لم تُرسل خريطة الموقع من هذا الحساب بعد. اضغطي «اطلبي قراءتها الآن» مرة واحدة، وتتولى اللوحة الباقي بعد كل نشر.",
            "The sitemap has not been sent from this account yet. Press “Ask Google to read it now” once, and the dashboard handles the rest after every publish."
          )}
        </p>
      )}
    </section>
  );
}

/* ------------------------------------------------------------- notices */

function NoticesPanel({ status }: { status: Status }) {
  useLang();
  const [, redraw] = useState(0);
  // The minutes below are worked out at render: redraw them while they run.
  useEffect(() => {
    if (!status.pingDueAt) return;
    const t = window.setInterval(() => redraw((n) => n + 1), 30_000);
    return () => window.clearInterval(t);
  }, [status.pingDueAt]);
  const due = status.pingDueAt ? Math.max(1, Math.ceil((new Date(status.pingDueAt).getTime() - Date.now()) / 60_000)) : null;
  return (
    <section className="adm-panel an-panel">
      <div className="an-panel-head">
        <div>
          <p className="an-kicker">{t("بعد كل نشر، تلقائيًا", "After every publish, automatically")}</p>
          <h2>{t("إبلاغ محركات البحث", "Notices to search engines")}</h2>
        </div>
        {due !== null && (
          <span className="an-count">
            {plural(
              due,
              { one: "إبلاغ قادم بعد دقيقة", two: "إبلاغ قادم بعد دقيقتين", few: "إبلاغ قادم بعد # دقائق", many: "إبلاغ قادم بعد # دقيقة" },
              { one: "Next notice in 1 minute", other: "Next notice in # minutes" }
            )}
          </span>
        )}
      </div>
      <p className="gg-lede">
        {t(
          "بعد كل نشر بنحو أربع دقائق، تُرسل اللوحة إلى Bing ومحركات IndexNow عناوين الصفحات التي تغيّرت، وتطلب من جوجل قراءة خريطة الموقع من جديد.",
          "About four minutes after each publish, the dashboard sends Bing and the IndexNow engines the addresses of the pages that changed, and asks Google to read the sitemap again."
        )}{" "}
        {!status.connected && t("جوجل ينتظر الربط أعلاه.", "Google is waiting for the connection above.")}
        {!status.indexNow && t(" ملف مفتاح IndexNow غير موجود على الخادم.", " The IndexNow key file is missing on the server.")}
      </p>
      {status.pings.length ? (
        <ul className="gg-pings">
          {status.pings.map((p, i) => (
            <li key={`${p.createdAt}-${p.engine}-${i}`}>
              <span className={p.ok ? "gg-ping-ok" : "gg-ping-bad"} aria-hidden="true">
                {p.ok ? "✓" : "✕"}
              </span>
              <span className="gg-ping-what">
                {p.engine === "google" ? t("جوجل: قراءة خريطة الموقع", "Google: read the sitemap") : t("Bing وIndexNow", "Bing and IndexNow")}
                {p.urls > 0 && (
                  <span className="adm-muted">
                    {" · "}
                    {plural(
                      p.urls,
                      { one: "صفحة واحدة", two: "صفحتان", few: "# صفحات", many: "# صفحة" },
                      { one: "1 page", other: "# pages" }
                    )}
                  </span>
                )}
                <span className="adm-sr">{p.ok ? t(" — وصل", " — delivered") : t(" — لم يصل", " — failed")}</span>
              </span>
              <span className="gg-ping-when">{relTime(p.createdAt)}</span>
              {!p.ok && p.detail && (
                <span className="gg-ping-detail" dir="auto">
                  {p.detail}
                </span>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="an-empty">
          {t("لم يُرسل أي إبلاغ بعد. يخرج أول إبلاغ بعد النشر القادم.", "No notice has been sent yet. The first one goes out after the next publish.")}
        </p>
      )}
    </section>
  );
}

/* ------------------------------------------------------------------ root */

export default function GooglePanel({ toast, confirm, role }: Pick<SectionProps, "toast" | "confirm" | "role">) {
  const lang = useLang();
  const [status, setStatus] = useState<Slot<Status>>({ state: "loading" });
  const [reload, setReload] = useState(0);

  // The problem message comes written in the language the status was asked
  // in. When she switches language, ask again quietly, keeping the screen as
  // it is meanwhile, so an Arabic sentence is not left in an English page.
  const askedIn = useRef(lang);
  useEffect(() => {
    if (askedIn.current === lang) return;
    askedIn.current = lang;
    let cancelled = false;
    rpc.google.status<Status>().then(
      (d) => {
        if (!cancelled) setStatus({ state: "ready", data: d });
      },
      () => {}
    );
    return () => {
      cancelled = true;
    };
  }, [lang]);

  useEffect(() => {
    let cancelled = false;
    setStatus({ state: "loading" });
    rpc.google.status<Status>().then(
      (d) => {
        if (!cancelled) setStatus({ state: "ready", data: d });
      },
      (e) => {
        if (!cancelled)
          setStatus({
            state: "error",
            message: messageOf(e, t("تعذّر تحميل حالة الربط بجوجل.", "Could not load the Google connection status.")),
          });
      }
    );
    return () => {
      cancelled = true;
    };
  }, [reload]);

  // While a notice waits, ask again shortly after it is due, so the list
  // shows it went out without a reload. Stops once nothing is waiting.
  const dueAt = status.state === "ready" ? status.data.pingDueAt : null;
  const [polls, setPolls] = useState(0);
  useEffect(() => {
    if (!dueAt) return;
    const wait = Math.min(10 * 60_000, Math.max(30_000, new Date(dueAt).getTime() - Date.now() + 45_000));
    const timer = window.setTimeout(() => {
      rpc.google.status<Status>().then(
        (d) => {
          setStatus({ state: "ready", data: d });
          setPolls((n) => n + 1);
        },
        () => setPolls((n) => n + 1)
      );
    }, wait);
    return () => window.clearTimeout(timer);
  }, [dueAt, polls]);

  if (status.state === "loading") return <Loading label={t("جارٍ سؤال جوجل…", "Asking Google…")} />;
  if (status.state === "error") return <LoadError message={status.message} onRetry={() => setReload((k) => k + 1)} />;

  const shared: Shared = {
    toast,
    confirm,
    owner: role === "owner",
    status: status.data,
    onStatus: (s) => setStatus({ state: "ready", data: s }),
  };

  return (
    <div className="an-root gg-root">
      {status.data.connected ? <Connected key={status.data.siteUrl ?? ""} {...shared} /> : <Setup {...shared} />}
      <NoticesPanel status={status.data} />
    </div>
  );
}
