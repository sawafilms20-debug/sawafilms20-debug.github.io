import { marked } from "marked";
import { EMAIL_PATTERN } from "./email";
import { ID, blogNode, breadcrumbNode, graph, personRef, siteNodes, webPageNode } from "./jsonld";

/* Server-side generator for real, crawlable blog pages.
   Produces per-post HTML (unique title/description/OG/JSON-LD + the article text
   baked in), a static blog index, sitemap, RSS and robots.txt — all written into
   docs/ so GitHub Pages serves them. Reuses the site's own stylesheet + font
   classes so the output is visually identical to the rest of the site. */

export const SITE = "https://raheeqkanjo.com";
const BRAND = "رحيق كنجو";
/* Describes public/og-image.jpg, the 1200x630 share card used when a post has no cover. */
const OG_ALT = "شعار رحيق كنجو وعبارة: كاتبة محتوى تسويقي مختصة باستراتيجيات المحتوى للخبراء العرب";

export type Post = {
  slug: string;
  title: string;
  date: string;
  lang: "ar" | "en";
  excerpt: string;
  tags: string[];
  cover?: string;
  body: string;
  status?: string;
  /** YYYY-MM-DD the article's words last changed after it went out. Google
   *  reads it as dateModified and the sitemap's lastmod. Absent: unchanged. */
  updated?: string;
  /** Already-rendered article HTML. Set only by scripts/regen-blog.mjs, which
   *  rebuilds the published pages from their own HTML when the database that
   *  holds the Markdown is out of reach; the publish path never sets it. */
  html?: string;
};

/* Every stylesheet the built site loads, in order. A single href was enough
   until the build split the CSS into two chunks — the generated blog pages
   then linked only the first and lost most of their styling. */
export type Shell = { cssHrefs: string[]; htmlClass: string };

/* Inside a <script> element the HTML parser is still looking for "</script",
   so a title or tag containing one would close the block and put the rest of
   the JSON into the page as markup. Escaping "<" keeps the JSON valid and the
   element closed. */
export const jsonLdScript = (value: unknown) =>
  JSON.stringify(value).replace(/</g, "\\u003c");

export const esc = (s: string) =>
  (s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

export function fmtDate(iso: string, lang: "ar" | "en") {
  try {
    return new Intl.DateTimeFormat(lang === "en" ? "en" : "ar", { dateStyle: "long" }).format(
      new Date(iso)
    );
  } catch {
    return iso;
  }
}

export function readingLabel(words: number, lang: "ar" | "en") {
  const m = Math.max(1, Math.round(words / 180));
  if (lang === "en") return `${m} min read`;
  if (m === 1) return "دقيقة قراءة واحدة";
  if (m === 2) return "دقيقتا قراءة";
  if (m <= 10) return `${m} دقائق قراءة`;
  return `${m} دقيقة قراءة`;
}

const NAV = `<nav id="nav"><div class="nav-in"><a class="mark" href="/"><img src="/logo-raheeq.webp" alt="رحيق" width="360" height="470"/></a><div class="nav-links" id="nav-menu"><a href="/">الرئيسية</a><div class="nav-group"><button type="button" class="nav-group-btn" aria-haspopup="true">خدمات<svg viewBox="0 0 24 24" aria-hidden="true" class="nav-caret"><path d="m6 9 6 6 6-6"/></svg></button><div class="nav-drop"><a href="/linkedin/">بناء علامتك الشخصية على LinkedIn</a><a href="/articles/">خدمة كتابة المقالات</a><a href="/scripts/">خدمة كتابة سيناريو الفيديو</a></div></div><a href="/blog/">المدونة</a><a href="/about/">عني</a></div><div class="nav-end"><a class="nav-cta" href="/contact/">تواصل معي</a><button type="button" class="nav-burger" aria-label="فتح القائمة" aria-expanded="false" aria-controls="nav-menu" onclick="var n=this.closest('nav');var o=n.classList.toggle('nav-open');this.setAttribute('aria-expanded',o);document.documentElement.classList.toggle('nav-locked',o)"><svg xmlns="http://www.w3.org/2000/svg" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="4" x2="20" y1="6" y2="6"/><line x1="4" x2="20" y1="12" y2="12"/><line x1="4" x2="20" y1="18" y2="18"/></svg></button></div></div></nav>`;

/* The three brand marks copy components/icons.tsx (LinkedInIcon, InstagramIcon,
   FacebookIcon), so the footer of a generated page shows the same outline set
   as SiteFooter on the pages the Next app renders. */
const LINKEDIN_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="2" width="20" height="20" rx="4"/><line x1="7.4" y1="10.6" x2="7.4" y2="17"/><line x1="7.4" y1="7.2" x2="7.4" y2="7.3"/><path d="M11.6 17v-6.4"/><path d="M11.6 13.4a2.9 2.9 0 0 1 5.8 0V17"/></svg>`;
const INSTAGRAM_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="2" width="20" height="20" rx="5"/><circle cx="12" cy="12" r="4.2"/><line x1="17.4" y1="6.6" x2="17.5" y2="6.6"/></svg>`;
const FACEBOOK_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="2" width="20" height="20" rx="4"/><path d="M16 7.2h-1.6a2.4 2.4 0 0 0-2.4 2.4V22"/><line x1="9.4" y1="12.6" x2="15.4" y2="12.6"/></svg>`;
const MAIL_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="20" height="16" x="2" y="4" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/></svg>`;

const FOOT = `<footer class="foot foot2"><div class="wrap"><div class="foot-brand"><img class="foot-logo" src="/logo-raheeq.webp" alt="${BRAND}" width="360" height="470" loading="lazy"/><span class="foot-tag">كاتبة محتوى تسويقي مختصة باستراتيجيات المحتوى للخبراء العرب</span></div><nav class="foot-nav" aria-label="روابط الموقع"><a href="/linkedin/">بناء علامتك الشخصية على LinkedIn</a><a href="/articles/">خدمة كتابة المقالات</a><a href="/scripts/">خدمة كتابة سيناريو الفيديو</a><a href="/blog/">المدونة</a><a href="/about/">عني</a><a href="/contact/">تواصل معي</a></nav><div class="foot-social"><a href="https://www.linkedin.com/in/raheekkanjo/" target="_blank" rel="noopener" aria-label="حساب رحيق على LinkedIn">${LINKEDIN_SVG}</a><a href="https://www.instagram.com/raheek_kanjo/" target="_blank" rel="noopener" aria-label="حساب رحيق على Instagram">${INSTAGRAM_SVG}</a><a href="https://www.facebook.com/raheeq.kanjo/" target="_blank" rel="noopener" aria-label="حساب رحيق على Facebook">${FACEBOOK_SVG}</a><a href="mailto:raheeqkanjo@gmail.com" aria-label="راسلني عبر البريد الإلكتروني">${MAIL_SVG}</a></div><p class="foot-line">أحوّل خبرتك إلى محتوى يحمل صوتك ويصنع حضورك.</p><p class="foot-copy">© ${new Date().getFullYear()} ${BRAND}</p></div></footer>`;

function shell(o: {
  lang: "ar" | "en";
  head: string;
  body: string;
  shell: Shell;
}) {
  const dir = o.lang === "en" ? "ltr" : "rtl";
  return `<!DOCTYPE html>
<html lang="${o.lang}" dir="${dir}" class="${o.shell.htmlClass}">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
${o.shell.cssHrefs.map((href) => `<link rel="stylesheet" href="${href}"/>`).join("\n")}
<link rel="stylesheet" href="/site-extra.css"/>
<link rel="icon" href="/favicon.ico" sizes="48x48"/>
<link rel="icon" href="/icon.svg?v=3" type="image/svg+xml" sizes="any"/>
<link rel="apple-touch-icon" href="/apple-touch-icon.png?v=3"/>
<link rel="manifest" href="/site.webmanifest"/>
<meta name="apple-mobile-web-app-title" content="${BRAND}"/>
<meta name="theme-color" content="#f7f2e9"/>
<link rel="alternate" type="application/rss+xml" title="${BRAND}" href="/rss.xml"/>
${o.head}
</head>
<body>
<a class="skip-link" href="#main">تخطَّ إلى المحتوى</a>
${NAV}
${o.body}
${FOOT}
<script defer src="/track.js"></script>
<script defer src="/site-content.js"></script>
</body>
</html>`;
}

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/* Up to three other posts for the «مقالات ذات صلة» list: the most tags in
   common first, then the newest. The slug settles the rest, because the
   publish path and scripts/regen-blog.mjs list same-day posts in different
   orders and should still pick the same three. */
function pickRelated(p: Post, candidates: Post[], limit = 3): Post[] {
  const norm = (t: string) => t.trim().toLowerCase();
  const own = new Set(p.tags.map(norm));
  return candidates
    .filter((o) => o.slug !== p.slug)
    .map((o) => ({
      o,
      shared: Array.from(new Set(o.tags.map(norm))).filter((t) => own.has(t)).length,
    }))
    .sort((a, b) => b.shared - a.shared || cmp(b.o.date, a.o.date) || cmp(a.o.slug, b.o.slug))
    .slice(0, limit)
    .map(({ o }) => o);
}

/* Plain title links between the article and its CTA. `.prose` gives the
   heading and the gold list markers the article itself uses; `.channels`
   gives the links their colour and hover (prose has no link style of its own).
   Empty when there is nothing to list, so the page is unchanged. */
function relatedList(p: Post, candidates: Post[]): string {
  const picks = pickRelated(p, candidates);
  if (!picks.length) return "";
  const dir = p.lang === "en" ? "ltr" : "rtl";
  const items = picks
    .map((r) => {
      const own = r.lang === p.lang ? "" : ` lang="${r.lang}" dir="${r.lang === "en" ? "ltr" : "rtl"}"`;
      return `<li${own}><a href="/blog/${esc(r.slug)}/">${esc(r.title)}</a></li>`;
    })
    .join("\n      ");
  return `<nav class="prose" dir="${dir}" lang="${p.lang}" aria-labelledby="related-posts">
    <h2 id="related-posts">${p.lang === "en" ? "Related articles" : "مقالات ذات صلة"}</h2>
    <ul class="channels">
      ${items}
    </ul>
  </nav>
  `;
}

/** `related` is every published post; the page lists up to three of the
 *  others above its CTA (see pickRelated). */
export function renderPostPage(p: Post, sh: Shell, related: Post[] = []) {
  const url = `${SITE}/blog/${p.slug}/`;
  const html = p.html ?? (marked.parse(p.body) as string);
  const text = p.html ? p.html.replace(/<[^>]+>/g, " ") : p.body;
  const words = text.split(/\s+/).filter(Boolean).length;
  const image = p.cover ? (p.cover.startsWith("http") ? p.cover : SITE + p.cover) : `${SITE}/og-image.jpg`;
  const desc = p.excerpt || p.title;
  const dir = p.lang === "en" ? "ltr" : "rtl";

  /* One graph: the site's Person/WebSite nodes, this page, the article and
     the «الرئيسية › المدونة › العنوان» trail shown under the search result. */
  const jsonLd = graph([
    ...siteNodes(),
    webPageNode({
      url,
      name: p.title,
      description: desc,
      lang: p.lang,
      hasCrumbs: true,
      extra: { primaryImageOfPage: { "@type": "ImageObject", url: image } },
    }),
    {
      "@type": "BlogPosting",
      "@id": `${url}#article`,
      headline: p.title,
      description: desc,
      image,
      datePublished: p.date,
      dateModified: lastChange(p),
      inLanguage: p.lang,
      wordCount: words,
      mainEntityOfPage: { "@id": `${url}#webpage` },
      isPartOf: { "@id": ID.blog },
      author: personRef(),
      publisher: personRef(),
      ...(p.tags.length ? { keywords: p.tags.join(", "), articleSection: p.tags[0] } : {}),
    },
    breadcrumbNode(url, [
      { name: "المدونة", url: `${SITE}/blog/` },
      { name: p.title, url },
    ]),
  ]);

  const head = `<title>${esc(p.title)} | ${BRAND}</title>
<meta name="description" content="${esc(desc)}"/>
<link rel="canonical" href="${url}"/>
<meta property="og:type" content="article"/>
<meta property="og:title" content="${esc(p.title)}"/>
<meta property="og:description" content="${esc(desc)}"/>
<meta property="og:url" content="${url}"/>
<meta property="og:site_name" content="${BRAND}"/>
<meta property="og:image" content="${esc(image)}"/>
${p.cover ? "" : `<meta property="og:image:width" content="1200"/>
<meta property="og:image:height" content="630"/>
<meta property="og:image:type" content="image/jpeg"/>
`}<meta property="og:image:alt" content="${esc(p.cover ? p.title : OG_ALT)}"/>
<meta property="og:locale" content="${p.lang === "en" ? "en_US" : "ar_AR"}"/>
<meta property="article:published_time" content="${esc(p.date)}"/>
<meta property="article:modified_time" content="${esc(lastChange(p))}"/>
<meta name="twitter:card" content="summary_large_image"/>
<meta name="twitter:title" content="${esc(p.title)}"/>
<meta name="twitter:description" content="${esc(desc)}"/>
<meta name="twitter:image" content="${esc(image)}"/>
<meta name="twitter:image:alt" content="${esc(p.cover ? p.title : OG_ALT)}"/>
<script type="application/ld+json">${jsonLdScript(jsonLd)}</script>`;

  const body = `<main id="main" class="wrap">
<article class="article">
  <header class="article-head" dir="${dir}">
    <a href="/blog/" class="back-link">${p.lang === "en" ? "Back to blog" : "العودة إلى المدونة"}</a>
    <h1>${esc(p.title)}</h1>
    <div class="post-meta">
      <span class="lang-chip ${p.lang}">${p.lang === "en" ? "English" : "عربي"}</span>
      <span>${esc(fmtDate(p.date, p.lang))}</span>
      <span>${esc(readingLabel(words, p.lang))}</span>
      ${p.tags.map((t) => `<span class="tag">${esc(t)}</span>`).join("")}
    </div>
  </header>
  ${p.cover ? `<img class="article-cover" src="${esc(p.cover)}" alt="${esc(p.title)}"/>` : ""}
  <div class="prose" dir="${dir}" lang="${p.lang}"><!--rk:body-->${html}<!--/rk:body--></div>
  ${relatedList(p, related)}<aside class="article-cta">
    <h3>لديك فكرة تستحق أن تتحول إلى محتوى؟</h3>
    <p>احكِ لي عن خبرتك، المشروع والجمهور الذي تريد الوصول إليه</p>
    <a class="btn btn-gold" href="/contact/">تواصل معي</a>
  </aside>
</article>
</main>`;

  return shell({ lang: p.lang, head, body, shell: sh });
}

export function renderBlogIndex(posts: Post[], sh: Shell) {
  const head = `<title>مدونة كتابة المحتوى: خلينا نحكي محتوى | ${BRAND}</title>
<meta name="description" content="مدونة رحيق كنجو عن كتابة المحتوى: مساحة أكبر لأفكاري وتجاربي في المحتوى، القصص، وبناء الحضور الرقمي للخبراء العرب بأبسط طريقة ممكنة."/>
<link rel="canonical" href="${SITE}/blog/"/>
<meta property="og:type" content="website"/>
<meta property="og:title" content="خلينا نحكي محتوى | ${BRAND}"/>
<meta property="og:description" content="مساحة أكبر لأفكاري وتجاربي في المحتوى، القصص، وبناء الحضور الرقمي للخبراء العرب."/>
<meta property="og:url" content="${SITE}/blog/"/>
<meta property="og:site_name" content="${BRAND}"/>
<meta property="og:locale" content="ar_AR"/>
<meta property="og:image" content="${SITE}/og-image.jpg"/>
<meta property="og:image:width" content="1200"/>
<meta property="og:image:height" content="630"/>
<meta property="og:image:type" content="image/jpeg"/>
<meta property="og:image:alt" content="${OG_ALT}"/>
<meta name="twitter:card" content="summary_large_image"/>
<meta name="twitter:title" content="خلينا نحكي محتوى | ${BRAND}"/>
<meta name="twitter:description" content="مساحة أكبر لأفكاري وتجاربي في المحتوى، القصص، وبناء الحضور الرقمي للخبراء العرب."/>
<meta name="twitter:image" content="${SITE}/og-image.jpg"/>
<meta name="twitter:image:alt" content="${OG_ALT}"/>
<script type="application/ld+json">${jsonLdScript(
    graph([
      ...siteNodes(),
      webPageNode({
        url: `${SITE}/blog/`,
        type: "CollectionPage",
        name: `خلينا نحكي محتوى | ${BRAND}`,
        description:
          "مدونتي هي مساحة أكبر لأفكاري وتجاربي في المحتوى، القصص، وبناء الحضور الرقمي للخبراء العرب بأبسط طريقة ممكنة.",
        hasCrumbs: true,
        extra: { about: { "@id": ID.person }, mainEntity: { "@id": ID.blog } },
      }),
      /* Naming the posts here gives the crawler the whole list from one page,
         rather than relying on it following ten links to discover them. */
      blogNode(posts),
      breadcrumbNode(`${SITE}/blog/`, [{ name: "المدونة", url: `${SITE}/blog/` }]),
    ])
  )}</script>`;

  const cards = posts
    .map(
      (p, i) => `<a href="/blog/${p.slug}/" class="post-card${i === 0 ? " featured" : ""}"${
        p.lang === "en" ? ' dir="ltr"' : ""
      }>
  <div class="post-meta">
    <span class="lang-chip ${p.lang}">${p.lang === "en" ? "English" : "عربي"}</span>
    <span>${esc(fmtDate(p.date, p.lang))}</span>
  </div>
  <h2>${esc(p.title)}</h2>
  <p>${esc(p.excerpt)}</p>
  <div class="post-foot">
    <span class="read-more">${p.lang === "en" ? "Read article" : "اقرأ المقال"}</span>
    <span class="post-tags">${p.tags.map((t) => `<i>${esc(t)}</i>`).join("")}</span>
  </div>
</a>`
    )
    .join("\n");

  const body = `<main id="main" class="wrap page">
<p class="slug">مدونتي</p>
<h1 class="page-title">خلينا نحكي <em>محتوى</em></h1>
<p class="page-lead">مدونتي هي مساحة أكبر لأفكاري وتجاربي في المحتوى، القصص، وبناء الحضور الرقمي للخبراء العرب بأبسط طريقة ممكنة</p>
<div class="blog-grid">
${posts.length ? cards : "<p class='page-lead'>لا توجد مقالات بعد.</p>"}
</div>
<section class="subscribe">
  <h2>اشترك وخلينا نحكي محتوى</h2>
  <form class="sub-form" id="sub-form" novalidate>
    <label class="sub-field" for="sub-email"><span>بريدك الإلكتروني</span>
      <input id="sub-email" name="email" type="email" dir="ltr" autocomplete="email" required/>
    </label>
    <button class="btn btn-gold" type="submit">اشترك</button>
    <p class="sub-status" role="status" aria-live="polite"></p>
  </form>
</section>
<script>
(function(){
  var f=document.getElementById('sub-form');if(!f)return;
  var st=f.querySelector('.sub-status'),btn=f.querySelector('button');
  var api=(location.hostname==='raheeqkanjo.com'||location.hostname==='www.raheeqkanjo.com')
    ? 'https://rak-production.up.railway.app/api/leads' : '/api/leads';
  f.addEventListener('submit',function(e){
    e.preventDefault();
    var email=(f.email.value||'').trim();
    /* The same rule as the rest of the site, injected rather than rewritten:
       this page is generated HTML and cannot import lib/email.ts, and the
       hand-copied regex it used to carry accepted name@gmail with no dot. */
    if(!email||email.length>254||email.indexOf('..')>=0||!(new RegExp(${JSON.stringify(EMAIL_PATTERN)},'u')).test(email)){st.textContent='الرجاء إدخال بريد إلكتروني صحيح — مثل name@example.com';return;}
    btn.disabled=true;btn.textContent='جارٍ الاشتراك…';st.textContent='';
    fetch(api,{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({name:'مشترك في المدونة',email:email,message:'طلب اشتراك في المدونة',source:'blog-subscribe'})})
      .then(function(r){
        if(r.ok){f.reset();btn.textContent='تم الاشتراك ✓';st.textContent='وصلني اشتراكك، سأكتب لك قريبًا';}
        else{btn.disabled=false;btn.textContent='اشترك';st.textContent='تعذّر الاشتراك، حاول مرة أخرى';}
      })
      .catch(function(){btn.disabled=false;btn.textContent='اشترك';st.textContent='تعذّر الاشتراك، تحقق من اتصالك';});
  });
})();
</script>
</main>`;

  return shell({ lang: "ar", head, body, shell: sh });
}

/** The day a post last changed: its edit date when it has one, else the day
 *  it went out. */
export function lastChange(p: Post): string {
  const pub = (p.date || "").slice(0, 10);
  const upd = (p.updated || "").slice(0, 10);
  return upd > pub ? upd : pub;
}

/* The latest day any post went out or was edited, as YYYY-MM-DD ("" when
   there are none). */
function newestPostDate(posts: Post[]) {
  return posts.reduce((d, p) => {
    const day = lastChange(p);
    return day > d ? day : d;
  }, "");
}

/* Only indexable URLs belong here: /recommend, /admin, /blog/p and the 404 page
   are noindex and stay out. Every <loc> uses the trailing-slash form the pages
   declare as canonical. Google uses <lastmod> only when it is accurate, so a URL
   gets one only when a real date is known: the day a post's words last
   changed (its publish date until it is edited), and for the blog index the
   newest of those. The static pages carry none rather than
   an invented one. */
export function renderSitemap(posts: Post[]) {
  const newest = newestPostDate(posts);
  const urls: { loc: string; pri: string; lastmod?: string }[] = [
    { loc: `${SITE}/`, pri: "1.0" },
    { loc: `${SITE}/linkedin/`, pri: "0.9" },
    { loc: `${SITE}/articles/`, pri: "0.9" },
    { loc: `${SITE}/scripts/`, pri: "0.9" },
    { loc: `${SITE}/about/`, pri: "0.8" },
    { loc: `${SITE}/contact/`, pri: "0.8" },
    { loc: `${SITE}/blog/`, pri: "0.8", lastmod: newest || undefined },
    ...posts.map((p) => ({
      loc: `${SITE}/blog/${p.slug}/`,
      pri: "0.7",
      lastmod: lastChange(p) || undefined,
    })),
  ];
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls
  .map(
    (u) =>
      `  <url><loc>${esc(u.loc)}</loc>${
        u.lastmod ? `<lastmod>${u.lastmod}</lastmod>` : ""
      }<priority>${u.pri}</priority></url>`
  )
  .join("\n")}
</urlset>`;
}

/* RSS 2.0 with the Atom self link feed validators ask for. <lastBuildDate> is
   the newest post's date, not the time of the build, so re-running the
   generator does not change the feed when no post changed. <author> must be an
   email address in RSS 2.0, so the writer's name goes in dc:creator. */
export function renderRss(posts: Post[]) {
  const newest = newestPostDate(posts);
  const items = posts
    .map(
      (p) => `  <item>
    <title>${esc(p.title)}</title>
    <link>${SITE}/blog/${p.slug}/</link>
    <guid isPermaLink="true">${SITE}/blog/${p.slug}/</guid>
    <dc:creator>${BRAND}</dc:creator>
    <pubDate>${new Date(p.date).toUTCString()}</pubDate>
    <description>${esc(p.excerpt)}</description>
  </item>`
    )
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/elements/1.1/"><channel>
  <title>${BRAND} | المدونة</title>
  <link>${SITE}/blog/</link>
  <atom:link href="${SITE}/rss.xml" rel="self" type="application/rss+xml"/>
  <description>مقالات عن الكتابة، السرد، واستراتيجية المحتوى.</description>
  <language>ar</language>${
    newest ? `\n  <lastBuildDate>${new Date(newest).toUTCString()}</lastBuildDate>` : ""
  }
${items}
</channel></rss>`;
}

export const ROBOTS = `# Search and AI answer engines are welcome to read and cite every public page.
# A crawler obeys only the group that names it, so each group repeats the
# private paths.
User-agent: OAI-SearchBot
User-agent: ChatGPT-User
User-agent: GPTBot
User-agent: ClaudeBot
User-agent: Claude-SearchBot
User-agent: Claude-User
User-agent: PerplexityBot
User-agent: Perplexity-User
User-agent: Google-Extended
User-agent: Applebot-Extended
User-agent: Bingbot
User-agent: meta-externalagent
User-agent: CCBot
Allow: /
Disallow: /admin
Disallow: /recommend

User-agent: *
Allow: /
Disallow: /admin
Disallow: /recommend

Sitemap: ${SITE}/sitemap.xml`;
