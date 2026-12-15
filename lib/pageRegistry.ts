/* GENERATED-ish: the catalogue of every operator-editable string on the public
   site, extracted from the published HTML and hand-checked. This one file is
   the single source of truth for three things:

     - what the "الصفحات" editor offers, grouped by page and section
     - which page keys the SEO editor may write (every key here is consumed)
     - how public/site-content.js finds the element to swap on a live page

   `selector` must match exactly one element on that page. `contentType`
   decides what the overlay replaces:

     text     -> the element's trailing text node (so an inline icon survives)
     richtext -> the element's innerHTML
     url      -> the element's href
     image    -> the element's src

   When the markup of a page changes, re-check the selectors here. A selector
   that no longer matches is a no-op, never a crash: the site keeps rendering
   its built-in default, which is the whole point of the fallback rule.

   The dashboard speaks Arabic or English, so every name it shows comes in
   both: `label`/`labelEn` for a page, `labelAr`/`labelEn` for a field, and
   sectionLabel()/sectionLabelEn() for a section. `defaultText` is the site's
   own copy, not a name: it is never translated. */

export type ContentType = "text" | "richtext" | "url" | "image";

export type ContentEntry = {
  sectionKey: string;
  contentKey: string;
  labelAr: string;
  /** The field's name in the English dashboard. */
  labelEn: string;
  selector: string;
  defaultText: string;
  contentType: ContentType;
};

export type PageSpec = {
  key: string;
  label: string;
  /** The page's name in the English dashboard. */
  labelEn: string;
  route: string;
  file: string;
  entries: ContentEntry[];
};

export const PAGES: PageSpec[] = [
  {
    key: "home",
    label: "الرئيسية",
    labelEn: "Home",
    route: "/",
    file: "docs/index.html",
    entries: [
      { sectionKey: "hero", contentKey: "eyebrow", labelAr: "سطر التعريف قبل العنوان", labelEn: "Intro line above the headline", selector: ".type-row .pre", defaultText: "أنا رحيق كنجو،", contentType: "text" },
      { sectionKey: "hero", contentKey: "title", labelAr: "العنوان الرئيسي", labelEn: "Main headline", selector: ".hero-title", defaultText: "لأن الناس لا ترى سنوات خبرتك الطويلة.. <span class=\"hl-gold\">ترى ما اخترت أن تشاركه منها</span>", contentType: "richtext" },
      { sectionKey: "hero", contentKey: "choiceLine", labelAr: "سطر «الاختيار»", labelEn: "The “choice” line", selector: ".hero-choice", defaultText: "لذلك أنا موجودة هنا من أجل هذا <b class=\"choice-word\">الاختيار</b>", contentType: "richtext" },
      { sectionKey: "hero", contentKey: "subtitle", labelAr: "الوصف تحت العنوان", labelEn: "Description under the headline", selector: ".hero-sub", defaultText: "أعمل مع الخبراء العرب على تحويل معرفتهم إلى محتوى يحمل صوتهم ويصل إلى جمهورهم", contentType: "text" },
      { sectionKey: "hero", contentKey: "ctaLabel", labelAr: "نص زر الواجهة", labelEn: "Hero button text", selector: ".hero-ctas a", defaultText: "اكتشف كيف نعمل معًا", contentType: "text" },
      { sectionKey: "hero", contentKey: "portraitImage", labelAr: "صورة رحيق في الواجهة", labelEn: "Raheeq's photo in the hero", selector: ".stage img", defaultText: "/raheeq-cutout.webp", contentType: "image" },
      { sectionKey: "hero", contentKey: "channelLinkedin", labelAr: "زر قناة LinkedIn", labelEn: "LinkedIn channel button", selector: ".channels li:nth-child(1) a", defaultText: "LinkedIn", contentType: "text" },
      { sectionKey: "hero", contentKey: "channelArticles", labelAr: "زر قناة المقالات", labelEn: "Articles channel button", selector: ".channels li:nth-child(2) a", defaultText: "المقالات", contentType: "text" },
      { sectionKey: "hero", contentKey: "channelScripts", labelAr: "زر قناة السكريبت", labelEn: "Script channel button", selector: ".channels li:nth-child(3) a", defaultText: "السكريبت", contentType: "text" },
      { sectionKey: "pain", contentKey: "title", labelAr: "عنوان قسم «لديك الكثير لتقوله»", labelEn: "Heading of the “You have a lot to say” section", selector: ".pain .ch-title", defaultText: "لديك الكثير لتقوله .. لكن <em>لا تعرف من أين تبدأ</em>", contentType: "richtext" },
      { sectionKey: "pain", contentKey: "intro", labelAr: "تمهيد القسم", labelEn: "Section intro", selector: ".pain-intro", defaultText: "بعد سنوات من العمل، تصبح لديك معرفة يصعب اختصارها في تعريف مهني", contentType: "text" },
      { sectionKey: "pain", contentKey: "point1", labelAr: "العنصر الأول في القائمة", labelEn: "First item in the list", selector: ".pain-points li:nth-child(1)", defaultText: "مواقف صنعت رأيك", contentType: "text" },
      { sectionKey: "pain", contentKey: "point2", labelAr: "العنصر الثاني في القائمة", labelEn: "Second item in the list", selector: ".pain-points li:nth-child(2)", defaultText: "مشكلات تعرف جذورها بسرعة", contentType: "text" },
      { sectionKey: "pain", contentKey: "point3", labelAr: "العنصر الثالث في القائمة", labelEn: "Third item in the list", selector: ".pain-points li:nth-child(3)", defaultText: "أسئلة تسمعها باستمرار", contentType: "text" },
      { sectionKey: "pain", contentKey: "point4", labelAr: "العنصر الرابع في القائمة", labelEn: "Fourth item in the list", selector: ".pain-points li:nth-child(4)", defaultText: "وتفاصيل يلتقطها صاحب الخبرة قبل غيره", contentType: "text" },
      { sectionKey: "pain", contentKey: "pivot", labelAr: "الجملة الختامية لقسم «لديك الكثير لتقوله»", labelEn: "Closing sentence of the “You have a lot to say” section", selector: ".pain-pivot", defaultText: "هذه هي المادة التي أبني منها المحتوى معك", contentType: "text" },
      { sectionKey: "services", contentKey: "title", labelAr: "عنوان قسم الخدمات", labelEn: "Services section heading", selector: "#services .ch-title", defaultText: "كيف <em>أساعدك</em> في كتابة المحتوى؟", contentType: "richtext" },
      { sectionKey: "voice", contentKey: "title", labelAr: "عنوان قسم «أكتب من صوتك»", labelEn: "Heading of the “I write in your voice” section", selector: ".voice-band .ch-title", defaultText: "أكتب من <em>صوتك</em>", contentType: "richtext" },
      { sectionKey: "voice", contentKey: "lines", labelAr: "أسطر القسم", labelEn: "Section lines", selector: ".voice-lines", defaultText: "قد يتحدث كثيرون عن الموضوع نفسه<br/>الفرق يظهر في الزاوية<br/>في المثال<br/>في السؤال<br/>وفي التفاصيل التي صنعتها تجربتك", contentType: "richtext" },
      { sectionKey: "voice", contentKey: "closing", labelAr: "الجملة الختامية لقسم «أكتب من صوتك»", labelEn: "Closing sentence of the “I write in your voice” section", selector: ".voice-close", defaultText: "لهذا أستمع، أسأل، وأبحث قبل أن أكتب", contentType: "text" },
      { sectionKey: "testimonials", contentKey: "title", labelAr: "عنوان قسم التوصيات", labelEn: "Testimonials section heading", selector: "#testimonials .ch-title", defaultText: "<em>التوصيات</em>", contentType: "richtext" },
      { sectionKey: "process", contentKey: "title", labelAr: "عنوان قسم آلية العمل", labelEn: "Process section heading", selector: ".method-band .ch-title", defaultText: "كيف <em>أعمل</em>؟", contentType: "richtext" },
      { sectionKey: "process", contentKey: "ctaLabel", labelAr: "نص زر نهاية القسم", labelEn: "Button text at the end of the section", selector: ".band-cta a", defaultText: "ابدأ مشروعك", contentType: "text" },
    ],
  },
  {
    key: "linkedin",
    label: "LinkedIn",
    labelEn: "LinkedIn",
    route: "/linkedin/",
    file: "docs/linkedin/index.html",
    entries: [
      { sectionKey: "hero", contentKey: "title", labelAr: "العنوان الرئيسي", labelEn: "Main headline", selector: "header.page-head .hero-title", defaultText: "خبرتك تظهر في عملك<br/><span class=\"hl-gold\">يجب أن يعكسها حسابك على LinkedIn</span>", contentType: "richtext" },
      { sectionKey: "hero", contentKey: "lead", labelAr: "الفقرة التمهيدية", labelEn: "Intro paragraph", selector: "header.page-head p.page-lead:nth-of-type(1)", defaultText: "الشخص الذي يجلس معك قد يفهم قيمتك خلال اجتماع واحد<br/>أما الشخص الذي يصل إلى حسابك لأول مرة، فيبني صورته من المحتوى الذي يراه أمامه", contentType: "richtext" },
      { sectionKey: "hero", contentKey: "positioning", labelAr: "سطر تعريف الخدمة", labelEn: "Line that defines the service", selector: "header.page-head p.page-lead:nth-of-type(2)", defaultText: "<b class=\"kw\">بناء العلامة الشخصية على LinkedIn</b>: حساب ومحتوى يوضحان خبرتك ويمنحان الناس أسبابًا أكثر لتذكّر اسمك", contentType: "richtext" },
      { sectionKey: "question", contentKey: "title", labelAr: "عنوان قسم السؤال", labelEn: "Question section heading", selector: "section.chapter:nth-of-type(1) .ch-title", defaultText: "أبدأ من <em>سؤال واحد</em>", contentType: "richtext" },
      { sectionKey: "question", contentKey: "question", labelAr: "السؤال المحوري", labelEn: "The central question", selector: "section.chapter:nth-of-type(1) p.q", defaultText: "بماذا تريد أن يعرفك السوق؟", contentType: "text" },
      { sectionKey: "question", contentKey: "intro", labelAr: "تمهيد القائمة", labelEn: "List intro", selector: "section.chapter:nth-of-type(1) .ch-head p:nth-of-type(2)", defaultText: "من هنا أحدد:", contentType: "text" },
      { sectionKey: "question", contentKey: "item1", labelAr: "العنصر الأول (مع الأيقونة)", labelEn: "First item (with icon)", selector: "section.chapter:nth-of-type(1) .icon-list li:nth-child(1)", defaultText: "جمهورك", contentType: "text" },
      { sectionKey: "question", contentKey: "item2", labelAr: "العنصر الثاني (مع الأيقونة)", labelEn: "Second item (with icon)", selector: "section.chapter:nth-of-type(1) .icon-list li:nth-child(2)", defaultText: "تموضعك", contentType: "text" },
      { sectionKey: "question", contentKey: "item3", labelAr: "العنصر الثالث (مع الأيقونة)", labelEn: "Third item (with icon)", selector: "section.chapter:nth-of-type(1) .icon-list li:nth-child(3)", defaultText: "الموضوعات التي تريد أن ترتبط باسمك", contentType: "text" },
      { sectionKey: "question", contentKey: "item4", labelAr: "العنصر الرابع (مع الأيقونة)", labelEn: "Fourth item (with icon)", selector: "section.chapter:nth-of-type(1) .icon-list li:nth-child(4)", defaultText: "الزوايا التي تعبّر عن طريقة تفكيرك", contentType: "text" },
      { sectionKey: "question", contentKey: "close", labelAr: "سطر ختام القسم", labelEn: "Section closing line", selector: "section.chapter:nth-of-type(1) .list-close", defaultText: "ثم أبني المحتوى حولها", contentType: "text" },
      { sectionKey: "ideas", contentKey: "title", labelAr: "عنوان قسم بنك الأفكار", labelEn: "Idea bank section heading", selector: "section.chapter:nth-of-type(2) .ch-title", defaultText: "خبرتك هي <em>بنك الأفكار</em>", contentType: "richtext" },
      { sectionKey: "ideas", contentKey: "intro", labelAr: "تمهيد قائمة الأفكار", labelEn: "Ideas list intro", selector: "section.chapter:nth-of-type(2) .ch-head p:nth-of-type(1)", defaultText: "فكرة المحتوى قد تبدأ من:", contentType: "text" },
      { sectionKey: "ideas", contentKey: "item1", labelAr: "مصدر الفكرة الأول (مع الأيقونة)", labelEn: "First idea source (with icon)", selector: "section.chapter:nth-of-type(2) .icon-list li:nth-child(1)", defaultText: "سؤال عميل", contentType: "text" },
      { sectionKey: "ideas", contentKey: "item2", labelAr: "مصدر الفكرة الثاني (مع الأيقونة)", labelEn: "Second idea source (with icon)", selector: "section.chapter:nth-of-type(2) .icon-list li:nth-child(2)", defaultText: "مشكلة حللتها", contentType: "text" },
      { sectionKey: "ideas", contentKey: "item3", labelAr: "مصدر الفكرة الثالث (مع الأيقونة)", labelEn: "Third idea source (with icon)", selector: "section.chapter:nth-of-type(2) .icon-list li:nth-child(3)", defaultText: "موقف غيّر رأيك", contentType: "text" },
      { sectionKey: "ideas", contentKey: "item4", labelAr: "مصدر الفكرة الرابع (مع الأيقونة)", labelEn: "Fourth idea source (with icon)", selector: "section.chapter:nth-of-type(2) .icon-list li:nth-child(4)", defaultText: "خطأ تراه في السوق", contentType: "text" },
      { sectionKey: "ideas", contentKey: "item5", labelAr: "مصدر الفكرة الخامس (مع الأيقونة)", labelEn: "Fifth idea source (with icon)", selector: "section.chapter:nth-of-type(2) .icon-list li:nth-child(5)", defaultText: "تجربة صنعت طريقة عملك", contentType: "text" },
      { sectionKey: "ideas", contentKey: "close", labelAr: "سطر ختام قسم الأفكار", labelEn: "Ideas section closing line", selector: "section.chapter:nth-of-type(2) .list-close", defaultText: "أنا أساعدك على التقاط هذه الأفكار وتحويلها إلى محتوى مستمر، وبعضها يستحق مساحة أكبر في <a href=\"/articles\">مقال على موقعك</a> أو في <a href=\"/scripts\">سكريبت فيديو</a>", contentType: "richtext" },
      { sectionKey: "services", contentKey: "title", labelAr: "عنوان قسم الخدمات", labelEn: "Services section heading", selector: "section.chapter:nth-of-type(3) .ch-title", defaultText: "خدمات كتابة محتوى <em>LinkedIn</em>", contentType: "richtext" },
      { sectionKey: "services", contentKey: "card1Title", labelAr: "عنوان الخدمة الأولى", labelEn: "First service title", selector: ".svc-grid .svc-card:nth-child(1) h3", defaultText: "استراتيجية المحتوى", contentType: "text" },
      { sectionKey: "services", contentKey: "card1Body", labelAr: "وصف الخدمة الأولى", labelEn: "First service description", selector: ".svc-grid .svc-card:nth-child(1) p", defaultText: "تموضع، جمهور، محاور وزوايا", contentType: "text" },
      { sectionKey: "services", contentKey: "card2Title", labelAr: "عنوان الخدمة الثانية", labelEn: "Second service title", selector: ".svc-grid .svc-card:nth-child(2) h3", defaultText: "Ghostwriting", contentType: "text" },
      { sectionKey: "services", contentKey: "card2Body", labelAr: "وصف الخدمة الثانية", labelEn: "Second service description", selector: ".svc-grid .svc-card:nth-child(2) p", defaultText: "استخراج الأفكار وكتابة المنشورات بصوتك", contentType: "text" },
      { sectionKey: "services", contentKey: "card3Title", labelAr: "عنوان الخدمة الثالثة", labelEn: "Third service title", selector: ".svc-grid .svc-card:nth-child(3) h3", defaultText: "تطوير الحساب", contentType: "text" },
      { sectionKey: "services", contentKey: "card3Body", labelAr: "وصف الخدمة الثالثة", labelEn: "Third service description", selector: ".svc-grid .svc-card:nth-child(3) p", defaultText: "Headline · About · Experience · الغلاف · الكلمات المفتاحية", contentType: "text" },
      { sectionKey: "services", contentKey: "card4Title", labelAr: "عنوان الخدمة الرابعة", labelEn: "Fourth service title", selector: ".svc-grid .svc-card:nth-child(4) h3", defaultText: "الاستشارات", contentType: "text" },
      { sectionKey: "services", contentKey: "card4Body", labelAr: "وصف الخدمة الرابعة", labelEn: "Fourth service description", selector: ".svc-grid .svc-card:nth-child(4) p", defaultText: "جلسة مركزة لمراجعة الحساب وتحديد الخطوات القادمة", contentType: "text" },
      { sectionKey: "cta", contentKey: "title", labelAr: "عنوان دعوة التواصل", labelEn: "Call-to-action heading", selector: "section.contact h2", defaultText: "أريد أن تقرأ المنشور وتقول:<br/><em>هذه فكرتي فعلًا</em>", contentType: "richtext" },
      { sectionKey: "cta", contentKey: "buttonLabel", labelAr: "نص زر التواصل", labelEn: "Contact button text", selector: "section.contact .btn.btn-gold", defaultText: "ابدأ العمل على حسابك", contentType: "text" },
    ],
  },
  {
    key: "articles",
    label: "المقالات",
    labelEn: "Articles",
    route: "/articles/",
    file: "docs/articles/index.html",
    entries: [
      { sectionKey: "hero", contentKey: "title", labelAr: "عنوان الصفحة الرئيسي", labelEn: "Main headline of the page", selector: ".hero-title", defaultText: "بعض الأفكار تحتاج <span class=\"hl-gold\">مساحة</span> أكبر", contentType: "richtext" },
      { sectionKey: "hero", contentKey: "lead", labelAr: "النص التمهيدي (أربعة أسطر)", labelEn: "Intro text (four lines)", selector: ".page-head p.page-lead:not(.strong)", defaultText: "رأي يحتاج حجة<br/>تجربة تحتاج سياقًا<br/>موضوع يحتاج بحثًا<br/>أو معرفة تستحق أن تتحول إلى مرجع يمكن الرجوع إليه", contentType: "richtext" },
      { sectionKey: "hero", contentKey: "leadStrong", labelAr: "الجملة التمهيدية المميزة", labelEn: "Highlighted intro sentence", selector: ".page-lead.strong", defaultText: "أعمل مع الخبراء على تحويل هذه المادة إلى مقالات تحمل معرفتهم وصوتهم، وتجد نماذج من كتابتي في <a href=\"/blog\">مقالات مدونتي</a>", contentType: "richtext" },
      { sectionKey: "method", contentKey: "title", labelAr: "عنوان قسم طريقة العمل", labelEn: "Method section heading", selector: ".method-band .ch-title", defaultText: "كيف أبني <em>المقال</em>؟", contentType: "richtext" },
      { sectionKey: "method", contentKey: "step1Title", labelAr: "عنوان الخطوة الأولى", labelEn: "First step title", selector: ".steps .step:nth-of-type(1) h3", defaultText: "الفكرة", contentType: "text" },
      { sectionKey: "method", contentKey: "step1Body", labelAr: "وصف الخطوة الأولى", labelEn: "First step description", selector: ".steps .step:nth-of-type(1) p", defaultText: "أحدد السؤال ووجهة النظر", contentType: "text" },
      { sectionKey: "method", contentKey: "step2Title", labelAr: "عنوان الخطوة الثانية", labelEn: "Second step title", selector: ".steps .step:nth-of-type(2) h3", defaultText: "البحث", contentType: "text" },
      { sectionKey: "method", contentKey: "step2Body", labelAr: "وصف الخطوة الثانية", labelEn: "Second step description", selector: ".steps .step:nth-of-type(2) p", defaultText: "أراجع المصادر والتقارير والبيانات التي يحتاجها الموضوع", contentType: "text" },
      { sectionKey: "method", contentKey: "step3Title", labelAr: "عنوان الخطوة الثالثة", labelEn: "Third step title", selector: ".steps .step:nth-of-type(3) h3", defaultText: "الهيكل", contentType: "text" },
      { sectionKey: "method", contentKey: "step3Body", labelAr: "وصف الخطوة الثالثة", labelEn: "Third step description", selector: ".steps .step:nth-of-type(3) p", defaultText: "أرتب الأفكار حول رحلة القارئ", contentType: "text" },
      { sectionKey: "method", contentKey: "step4Title", labelAr: "عنوان الخطوة الرابعة", labelEn: "Fourth step title", selector: ".steps .step:nth-of-type(4) h3", defaultText: "الكتابة", contentType: "text" },
      { sectionKey: "method", contentKey: "step4Body", labelAr: "وصف الخطوة الرابعة", labelEn: "Fourth step description", selector: ".steps .step:nth-of-type(4) p", defaultText: "أدمج خبرتك مع المادة البحثية في نص واضح ومتماسك", contentType: "text" },
      { sectionKey: "method", contentKey: "step5Title", labelAr: "عنوان الخطوة الخامسة", labelEn: "Fifth step title", selector: ".steps .step:nth-of-type(5) h3", defaultText: "المراجعة", contentType: "text" },
      { sectionKey: "method", contentKey: "step5Body", labelAr: "وصف الخطوة الخامسة", labelEn: "Fifth step description", selector: ".steps .step:nth-of-type(5) p", defaultText: "الدقة، اللغة، المصادر وSEO عند الحاجة", contentType: "text" },
      { sectionKey: "types", contentKey: "title", labelAr: "عنوان قسم أنواع المقالات", labelEn: "Article types section heading", selector: "section.chapter .ch-title", defaultText: "أكتب <em>للمواقع والمدونات</em>", contentType: "richtext" },
      { sectionKey: "types", contentKey: "item1", labelAr: "نوع المقال الأول", labelEn: "First article type", selector: ".icon-list li:nth-child(1)", defaultText: "مقالات متخصصة", contentType: "text" },
      { sectionKey: "types", contentKey: "item2", labelAr: "نوع المقال الثاني", labelEn: "Second article type", selector: ".icon-list li:nth-child(2)", defaultText: "Thought Leadership", contentType: "text" },
      { sectionKey: "types", contentKey: "item3", labelAr: "نوع المقال الثالث", labelEn: "Third article type", selector: ".icon-list li:nth-child(3)", defaultText: "مقالات رأي وتحليل", contentType: "text" },
      { sectionKey: "types", contentKey: "item4", labelAr: "نوع المقال الرابع", labelEn: "Fourth article type", selector: ".icon-list li:nth-child(4)", defaultText: "مقالات SEO", contentType: "text" },
      { sectionKey: "types", contentKey: "item5", labelAr: "نوع المقال الخامس", labelEn: "Fifth article type", selector: ".icon-list li:nth-child(5)", defaultText: "مقالات مبنية على دراسات وتقارير", contentType: "text" },
      { sectionKey: "cta", contentKey: "title", labelAr: "عنوان قسم دعوة التواصل", labelEn: "Call-to-action section heading", selector: "section.contact h2", defaultText: "لديك معرفة تستحق أن تصبح <em>مرجعًا</em>؟", contentType: "richtext" },
      { sectionKey: "cta", contentKey: "buttonLabel", labelAr: "نص زر التواصل", labelEn: "Contact button text", selector: ".contact-ctas .btn-gold", defaultText: "ناقش فكرة مقالك", contentType: "text" },
      { sectionKey: "cta", contentKey: "buttonHref", labelAr: "رابط زر التواصل", labelEn: "Contact button link", selector: ".contact-ctas .btn-gold", defaultText: "/contact/", contentType: "url" },
    ],
  },
  {
    key: "scripts",
    label: "سكريبتات الفيديو",
    labelEn: "Video scripts",
    route: "/scripts/",
    file: "docs/scripts/index.html",
    entries: [
      { sectionKey: "hero", contentKey: "title", labelAr: "عنوان الصفحة الرئيسي", labelEn: "Main headline of the page", selector: ".hero-title", defaultText: "لديك المعرفة<br/>والمشاهد لديه زر التمرير<br/>بين الاثنين يوجد السكريبت", contentType: "richtext" },
      { sectionKey: "hero", contentKey: "lead", labelAr: "الجملة التعريفية تحت العنوان", labelEn: "Intro sentence under the headline", selector: ".page-lead", defaultText: "أحوّل خبرتك إلى فيديو يمنح المشاهد سببًا للاستمرار من أول ثانية إلى النهاية", contentType: "text" },
      { sectionKey: "method", contentKey: "title", labelAr: "عنوان قسم طريقة بناء السكريبت", labelEn: "Heading of the section on how the script is built", selector: ".method-band .ch-title", defaultText: "كيف أبني <em>السكريبت</em>؟", contentType: "richtext" },
      { sectionKey: "method", contentKey: "step1Title", labelAr: "عنوان الخطوة ١", labelEn: "Step 1 title", selector: ".step:nth-of-type(1) h3", defaultText: "أفهم الجمهور", contentType: "text" },
      { sectionKey: "method", contentKey: "step1Body", labelAr: "وصف الخطوة ١", labelEn: "Step 1 description", selector: ".step:nth-of-type(1) p", defaultText: "ما الذي يهمه؟ وما الذي يعرفه مسبقًا؟", contentType: "text" },
      { sectionKey: "method", contentKey: "step2Title", labelAr: "عنوان الخطوة ٢", labelEn: "Step 2 title", selector: ".step:nth-of-type(2) h3", defaultText: "أبحث", contentType: "text" },
      { sectionKey: "method", contentKey: "step2Body", labelAr: "وصف الخطوة ٢", labelEn: "Step 2 description", selector: ".step:nth-of-type(2) p", defaultText: "أجمع المادة التي يحتاجها الموضوع", contentType: "text" },
      { sectionKey: "method", contentKey: "step3Title", labelAr: "عنوان الخطوة ٣", labelEn: "Step 3 title", selector: ".step:nth-of-type(3) h3", defaultText: "أجد الزاوية", contentType: "text" },
      { sectionKey: "method", contentKey: "step3Body", labelAr: "وصف الخطوة ٣", labelEn: "Step 3 description", selector: ".step:nth-of-type(3) p", defaultText: "أحدد المدخل الذي يعطي الفكرة قيمتها", contentType: "text" },
      { sectionKey: "method", contentKey: "step4Title", labelAr: "عنوان الخطوة ٤", labelEn: "Step 4 title", selector: ".step:nth-of-type(4) h3", defaultText: "أبني الهوك", contentType: "text" },
      { sectionKey: "method", contentKey: "step4Body", labelAr: "وصف الخطوة ٤", labelEn: "Step 4 description", selector: ".step:nth-of-type(4) p", defaultText: "أبدأ من نقطة تخلق فضولًا أو حاجة", contentType: "text" },
      { sectionKey: "method", contentKey: "step5Title", labelAr: "عنوان الخطوة ٥", labelEn: "Step 5 title", selector: ".step:nth-of-type(5) h3", defaultText: "أرتب الرحلة", contentType: "text" },
      { sectionKey: "method", contentKey: "step5Body", labelAr: "وصف الخطوة ٥", labelEn: "Step 5 description", selector: ".step:nth-of-type(5) p", defaultText: "كل معلومة تأتي في الوقت الذي يحتاجها المشاهد", contentType: "text" },
      { sectionKey: "formats", contentKey: "title", labelAr: "عنوان قسم أنواع السكريبتات", labelEn: "Script types section heading", selector: ".chapter .ch-title", defaultText: "أكتب <em>سكريبتات الفيديو</em>", contentType: "richtext" },
      { sectionKey: "formats", contentKey: "item1", labelAr: "نوع السكريبت ١", labelEn: "Script type 1", selector: ".icon-list li:nth-child(1)", defaultText: "فيديوهات قصيرة", contentType: "text" },
      { sectionKey: "formats", contentKey: "item2", labelAr: "نوع السكريبت ٢", labelEn: "Script type 2", selector: ".icon-list li:nth-child(2)", defaultText: "فيديوهات تعليمية", contentType: "text" },
      { sectionKey: "formats", contentKey: "item3", labelAr: "نوع السكريبت ٣", labelEn: "Script type 3", selector: ".icon-list li:nth-child(3)", defaultText: "محتوى معرفي وتحليلي", contentType: "text" },
      { sectionKey: "formats", contentKey: "item4", labelAr: "نوع السكريبت ٤", labelEn: "Script type 4", selector: ".icon-list li:nth-child(4)", defaultText: "YouTube", contentType: "text" },
      { sectionKey: "formats", contentKey: "item5", labelAr: "نوع السكريبت ٥", labelEn: "Script type 5", selector: ".icon-list li:nth-child(5)", defaultText: "حلقات مبنية على البحث", contentType: "text" },
      { sectionKey: "cta", contentKey: "title", labelAr: "عنوان قسم الدعوة للتواصل", labelEn: "Call-to-action section heading", selector: ".contact h2", defaultText: "فيديو يعرف كيف يبدأ، وكيف <em>يحافظ على المشاهد</em>", contentType: "richtext" },
      { sectionKey: "cta", contentKey: "buttonLabel", labelAr: "نص زر التواصل", labelEn: "Contact button text", selector: ".contact-ctas .btn-gold", defaultText: "ناقش فكرة الفيديو", contentType: "text" },
      { sectionKey: "cta", contentKey: "buttonHref", labelAr: "رابط زر التواصل", labelEn: "Contact button link", selector: ".contact-ctas .btn-gold", defaultText: "/contact/", contentType: "url" },
    ],
  },
  {
    key: "about",
    label: "عني",
    labelEn: "About",
    route: "/about/",
    file: "docs/about/index.html",
    entries: [
      { sectionKey: "hero", contentKey: "title", labelAr: "عنوان الصفحة الرئيسي", labelEn: "Main headline of the page", selector: ".hero-title", defaultText: "أريد أن يصل محتواك<br/><span class=\"hl-gold\">إلى المستوى نفسه<br/>الذي وصلت إليه خبرتك</span>", contentType: "richtext" },
      { sectionKey: "hero", contentKey: "leadClose", labelAr: "سطر التعريف تحت العنوان", labelEn: "Intro line under the headline", selector: ".page-lead.strong", defaultText: "أنا رحيق كنجو، كاتبة محتوى تسويقي", contentType: "text" },
      { sectionKey: "hero", contentKey: "portrait", labelAr: "صورة رحيق الشخصية", labelEn: "Raheeq's portrait", selector: ".stage-photo img", defaultText: "/raheeq-about.webp", contentType: "image" },
      { sectionKey: "hero", contentKey: "channel1", labelAr: "قناة ١ (منشور)", labelEn: "Channel 1 (post)", selector: ".channels li:nth-child(1) a", defaultText: "منشور", contentType: "text" },
      { sectionKey: "hero", contentKey: "channel2", labelAr: "قناة ٢ (مقال)", labelEn: "Channel 2 (article)", selector: ".channels li:nth-child(2) a", defaultText: "مقال", contentType: "text" },
      { sectionKey: "hero", contentKey: "channel3", labelAr: "قناة ٣ (سكريبت فيديو)", labelEn: "Channel 3 (video script)", selector: ".channels li:nth-child(3) a", defaultText: "سكريبت فيديو", contentType: "text" },
      { sectionKey: "story", contentKey: "q1", labelAr: "السؤال 1", labelEn: "Question 1", selector: ".qa-list .qa:nth-of-type(1) .qa-q", defaultText: "من أنا؟ ولماذا اخترت أن أكتب للخبراء؟", contentType: "text" },
      { sectionKey: "story", contentKey: "q2", labelAr: "السؤال 2", labelEn: "Question 2", selector: ".qa-list .qa:nth-of-type(2) .qa-q", defaultText: "لماذا الخبراء تحديدًا؟", contentType: "text" },
      { sectionKey: "story", contentKey: "q3", labelAr: "السؤال 3", labelEn: "Question 3", selector: ".qa-list .qa:nth-of-type(3) .qa-q", defaultText: "ماذا أبحث عنه عندما أتحدث مع خبير؟", contentType: "text" },
      { sectionKey: "story", contentKey: "q4", labelAr: "السؤال 4", labelEn: "Question 4", selector: ".qa-list .qa:nth-of-type(4) .qa-q", defaultText: "أين يدخل السرد القصصي في طريقتي؟", contentType: "text" },
      { sectionKey: "story", contentKey: "q5", labelAr: "السؤال 5", labelEn: "Question 5", selector: ".qa-list .qa:nth-of-type(5) .qa-q", defaultText: "لماذا أنا؟", contentType: "text" },
      { sectionKey: "story", contentKey: "q6", labelAr: "السؤال 6", labelEn: "Question 6", selector: ".qa-list .qa:nth-of-type(6) .qa-q", defaultText: "وما النتيجة التي أريد الوصول إليها معك؟", contentType: "text" },
      { sectionKey: "method", contentKey: "title", labelAr: "عنوان قسم الطريقة", labelEn: "Method section heading", selector: ".method-band .ch-title em", defaultText: "طريقتي", contentType: "text" },
      { sectionKey: "method", contentKey: "step1", labelAr: "الخطوة ١", labelEn: "Step 1", selector: ".roadmap li:nth-child(1) .rm-label", defaultText: "أستمع حتى أفهم", contentType: "text" },
      { sectionKey: "method", contentKey: "step2", labelAr: "الخطوة ٢", labelEn: "Step 2", selector: ".roadmap li:nth-child(2) .rm-label", defaultText: "أسأل حتى أصل إلى الفكرة", contentType: "text" },
      { sectionKey: "method", contentKey: "step3", labelAr: "الخطوة ٣", labelEn: "Step 3", selector: ".roadmap li:nth-child(3) .rm-label", defaultText: "أبحث حتى تحمل الكتابة مادة قوية", contentType: "text" },
      { sectionKey: "method", contentKey: "step4", labelAr: "الخطوة ٤", labelEn: "Step 4", selector: ".roadmap li:nth-child(4) .rm-label", defaultText: "أرتب حتى يصبح المعنى واضحًا", contentType: "text" },
      { sectionKey: "method", contentKey: "step5", labelAr: "الخطوة ٥", labelEn: "Step 5", selector: ".roadmap li:nth-child(5) .rm-label", defaultText: "ثم أكتب بصوت صاحب الخبرة", contentType: "text" },
      { sectionKey: "workwith", contentKey: "title", labelAr: "عنوان قسم «أعمل مع»", labelEn: "Heading of the “I work with” section", selector: "section.chapter:not(#certs) .ch-title", defaultText: "أعمل <em>مع</em>", contentType: "richtext" },
      { sectionKey: "workwith", contentKey: "audience1", labelAr: "الفئة ١", labelEn: "Client group 1", selector: ".tag-row:nth-of-type(1) li:nth-child(1)", defaultText: "خبراء ومديرين", contentType: "text" },
      { sectionKey: "workwith", contentKey: "audience2", labelAr: "الفئة ٢", labelEn: "Client group 2", selector: ".tag-row:nth-of-type(1) li:nth-child(2)", defaultText: "رواد أعمال", contentType: "text" },
      { sectionKey: "workwith", contentKey: "audience3", labelAr: "الفئة ٣", labelEn: "Client group 3", selector: ".tag-row:nth-of-type(1) li:nth-child(3)", defaultText: "علامات شخصية", contentType: "text" },
      { sectionKey: "workwith", contentKey: "audience4", labelAr: "الفئة ٤", labelEn: "Client group 4", selector: ".tag-row:nth-of-type(1) li:nth-child(4)", defaultText: "شركات وفرق محتوى", contentType: "text" },
      { sectionKey: "workwith", contentKey: "projectsIntro", labelAr: "جملة تمهيد المشاريع", labelEn: "Projects intro sentence", selector: ".list-close", defaultText: "وعلى مشاريع تشمل", contentType: "text" },
      { sectionKey: "workwith", contentKey: "project1", labelAr: "نوع المشروع ١", labelEn: "Project type 1", selector: ".tag-row:nth-of-type(2) li:nth-child(1)", defaultText: "LinkedIn", contentType: "text" },
      { sectionKey: "workwith", contentKey: "project2", labelAr: "نوع المشروع ٢", labelEn: "Project type 2", selector: ".tag-row:nth-of-type(2) li:nth-child(2)", defaultText: "Ghostwriting", contentType: "text" },
      { sectionKey: "workwith", contentKey: "project3", labelAr: "نوع المشروع ٣", labelEn: "Project type 3", selector: ".tag-row:nth-of-type(2) li:nth-child(3)", defaultText: "المقالات والمحتوى البحثي", contentType: "text" },
      { sectionKey: "workwith", contentKey: "project4", labelAr: "نوع المشروع ٤", labelEn: "Project type 4", selector: ".tag-row:nth-of-type(2) li:nth-child(4)", defaultText: "سكريبتات الفيديو", contentType: "text" },
      { sectionKey: "certs", contentKey: "title", labelAr: "عنوان قسم الشهادات", labelEn: "Certificates section heading", selector: "#certs .ch-title", defaultText: "تعلّم <em>مستمر</em>", contentType: "richtext" },
      { sectionKey: "certs", contentKey: "cert1Title", labelAr: "اسم الشهادة ١", labelEn: "Certificate 1 name", selector: "#certs .cert-card:nth-child(1) .cert-cap b", defaultText: "صناعة وكتابة المحتوى التسويقي والإعلاني", contentType: "text" },
      { sectionKey: "certs", contentKey: "cert1Meta", labelAr: "تفاصيل الشهادة ١", labelEn: "Certificate 1 details", selector: "#certs .cert-card:nth-child(1) .cert-cap small", defaultText: "أكاديمية رامي بدره، 45 ساعة تدريبية، 2025", contentType: "text" },
      { sectionKey: "certs", contentKey: "cert1Image", labelAr: "صورة الشهادة ١", labelEn: "Certificate 1 image", selector: "#certs .cert-card:nth-child(1) img", defaultText: "/cert-rami-badrah.jpg", contentType: "image" },
      { sectionKey: "certs", contentKey: "cert2Title", labelAr: "اسم الشهادة ٢", labelEn: "Certificate 2 name", selector: "#certs .cert-card:nth-child(2) .cert-cap b", defaultText: "The Art of Storytelling", contentType: "text" },
      { sectionKey: "certs", contentKey: "cert2Meta", labelAr: "تفاصيل الشهادة ٢", labelEn: "Certificate 2 details", selector: "#certs .cert-card:nth-child(2) .cert-cap small", defaultText: "IESE Business School عبر Coursera، 2026", contentType: "text" },
      { sectionKey: "certs", contentKey: "cert2Image", labelAr: "صورة الشهادة ٢", labelEn: "Certificate 2 image", selector: "#certs .cert-card:nth-child(2) img", defaultText: "/cert-iese-storytelling.jpg", contentType: "image" },
      { sectionKey: "certs", contentKey: "cert3Title", labelAr: "اسم الشهادة ٣", labelEn: "Certificate 3 name", selector: "#certs .cert-card:nth-child(3) .cert-cap b", defaultText: "Search Engine Optimization", contentType: "text" },
      { sectionKey: "certs", contentKey: "cert3Meta", labelAr: "تفاصيل الشهادة ٣", labelEn: "Certificate 3 details", selector: "#certs .cert-card:nth-child(3) .cert-cap small", defaultText: "منصة إدراك، 2023", contentType: "text" },
      { sectionKey: "certs", contentKey: "cert3Image", labelAr: "صورة الشهادة ٣", labelEn: "Certificate 3 image", selector: "#certs .cert-card:nth-child(3) img", defaultText: "/cert-edraak-seo.jpg", contentType: "image" },
      { sectionKey: "certs", contentKey: "cert4Title", labelAr: "اسم الشهادة ٤", labelEn: "Certificate 4 name", selector: "#certs .cert-card:nth-child(4) .cert-cap b", defaultText: "شهادة تقدير: تسجيل 300 صفحة صوتيًا لدعم الطلاب المكفوفين", contentType: "text" },
      { sectionKey: "certs", contentKey: "cert4Meta", labelAr: "تفاصيل الشهادة ٤", labelEn: "Certificate 4 details", selector: "#certs .cert-card:nth-child(4) .cert-cap small", defaultText: "Light Initiative وSyrian Youth Assembly، 2022", contentType: "text" },
      { sectionKey: "certs", contentKey: "cert4Image", labelAr: "صورة الشهادة ٤", labelEn: "Certificate 4 image", selector: "#certs .cert-card:nth-child(4) img", defaultText: "/cert-light-initiative.jpg", contentType: "image" },
      { sectionKey: "closing", contentKey: "title", labelAr: "عنوان الخاتمة", labelEn: "Closing heading", selector: ".contact h2", defaultText: "أفضل محتوى للخبير يبدأ من الشيء الذي <em>يعرفه فعلًا</em>", contentType: "richtext" },
      { sectionKey: "closing", contentKey: "body", labelAr: "نص الخاتمة", labelEn: "Closing text", selector: ".contact p", defaultText: "ثم يأتي دوري في إيجاد الطريقة التي تجعله يصل", contentType: "text" },
      { sectionKey: "closing", contentKey: "ctaLabel", labelAr: "نص زر الدعوة", labelEn: "Call-to-action button text", selector: ".contact .btn-gold", defaultText: "ابدأ مشروعك", contentType: "text" },
    ],
  },
  {
    key: "contact",
    label: "تواصل معي",
    labelEn: "Contact",
    route: "/contact/",
    file: "docs/contact/index.html",
    entries: [
      { sectionKey: "hero", contentKey: "title", labelAr: "عنوان الصفحة", labelEn: "Page headline", selector: ".hero-title", defaultText: "لديك فكرة تستحق أن تتحول إلى محتوى؟", contentType: "text" },
      { sectionKey: "hero", contentKey: "lead", labelAr: "جملة تمهيدية قبل القائمة", labelEn: "Intro sentence before the list", selector: ".page-lead.d2", defaultText: "يمكن أن تكون:", contentType: "text" },
      { sectionKey: "hero", contentKey: "ideaLinkedin", labelAr: "فكرة ١: حساب LinkedIn", labelEn: "Idea 1: LinkedIn profile", selector: ".icon-list li:nth-child(1)", defaultText: "حساب LinkedIn", contentType: "text" },
      { sectionKey: "hero", contentKey: "ideaArticle", labelAr: "فكرة ٢: فكرة مقال", labelEn: "Idea 2: article idea", selector: ".icon-list li:nth-child(2)", defaultText: "فكرة مقال", contentType: "text" },
      { sectionKey: "hero", contentKey: "ideaVideo", labelAr: "فكرة ٣: موضوع فيديو", labelEn: "Idea 3: video topic", selector: ".icon-list li:nth-child(3)", defaultText: "موضوع فيديو", contentType: "text" },
      { sectionKey: "hero", contentKey: "ideaCluster", labelAr: "فكرة ٤: مجموعة أفكار", labelEn: "Idea 4: a set of ideas", selector: ".icon-list li:nth-child(4)", defaultText: "أو مجموعة أفكار تحتاج إلى ترتيب", contentType: "text" },
      { sectionKey: "hero", contentKey: "brief", labelAr: "سطر الدعوة تحت القائمة", labelEn: "Invitation line under the list", selector: ".page-lead.strong", defaultText: "احكِ لي عن خبرتك، المشروع والجمهور الذي تريد الوصول إليه", contentType: "text" },
      { sectionKey: "form", contentKey: "nameLabel", labelAr: "عنوان حقل الاسم", labelEn: "Name field label", selector: "label[for=\"cf-name\"] > span", defaultText: "الاسم", contentType: "text" },
      { sectionKey: "form", contentKey: "emailLabel", labelAr: "عنوان حقل البريد الإلكتروني", labelEn: "Email field label", selector: "label[for=\"cf-email\"] > span", defaultText: "البريد الإلكتروني", contentType: "text" },
      { sectionKey: "form", contentKey: "messageLabel", labelAr: "عنوان حقل الرسالة", labelEn: "Message field label", selector: "label[for=\"cf-message\"] > span", defaultText: "رسالتك", contentType: "text" },
      { sectionKey: "form", contentKey: "submitLabel", labelAr: "نص زر الإرسال", labelEn: "Send button text", selector: ".cf-send", defaultText: "تواصل معي", contentType: "text" },
      { sectionKey: "form", contentKey: "art", labelAr: "الصورة الزخرفية بجانب النموذج", labelEn: "Decorative image beside the form", selector: ".contact-art", defaultText: "/art-seal.webp", contentType: "image" },
      { sectionKey: "alt", contentKey: "emailLinkText", labelAr: "نص رابط البريد الإلكتروني", labelEn: "Email link text", selector: ".contact-alt a[href^=\"mailto:\"]", defaultText: "raheeqkanjo@gmail.com", contentType: "text" },
      { sectionKey: "alt", contentKey: "emailHref", labelAr: "وجهة رابط البريد الإلكتروني", labelEn: "Email link destination", selector: ".contact-alt a[href^=\"mailto:\"]", defaultText: "mailto:raheeqkanjo@gmail.com", contentType: "url" },
      { sectionKey: "alt", contentKey: "linkedinLinkText", labelAr: "نص رابط LinkedIn", labelEn: "LinkedIn link text", selector: ".contact-alt a[href^=\"https://www.linkedin.com\"]", defaultText: "أو راسلني على LinkedIn", contentType: "text" },
      { sectionKey: "alt", contentKey: "linkedinHref", labelAr: "وجهة رابط LinkedIn", labelEn: "LinkedIn link destination", selector: ".contact-alt a[href^=\"https://www.linkedin.com\"]", defaultText: "https://www.linkedin.com/in/raheekkanjo/", contentType: "url" },
    ],
  },
  {
    key: "blog",
    label: "المدونة",
    labelEn: "Blog",
    route: "/blog/",
    file: "docs/blog/index.html",
    entries: [

    ],
  },
];

export const PAGE_KEYS = PAGES.map((p) => p.key);

export function findPage(key: string): PageSpec | undefined {
  return PAGES.find((p) => p.key === key);
}

export function findEntry(
  pageKey: string,
  sectionKey: string,
  contentKey: string
): ContentEntry | undefined {
  return findPage(pageKey)?.entries.find(
    (e) => e.sectionKey === sectionKey && e.contentKey === contentKey
  );
}

/** Section labels, so the editor can head each group with words rather than keys. */
export const SECTION_LABELS: Record<string, string> = {
  hero: "الواجهة",
  pain: "المشكلة",
  positioning: "التموضع",
  services: "الخدمات",
  voice: "الصوت",
  testimonials: "التوصيات",
  process: "طريقة العمل",
  method: "الطريقة",
  formats: "الأنواع",
  cta: "الدعوة للتواصل",
  contact: "التواصل",
  form: "النموذج",
  alt: "طرق تواصل أخرى",
  intro: "المقدمة",
  story: "القصة",
  values: "القيم",
  work: "العمل",
  tools: "الأدوات",
  certificates: "الشهادات",
  roadmap: "المسار",
  closing: "الختام",
  faq: "الأسئلة الشائعة",
  deliverables: "ما تحصل عليه",
  why: "لماذا",
  outcome: "النتيجة",
  question: "السؤال",
  ideas: "الأفكار",
  workwith: "أعمل مع",
  certs: "الشهادات والتعلّم",
  types: "الأنواع",
};

/** The same section names for the English dashboard. Keep the keys in step
 *  with SECTION_LABELS. */
export const SECTION_LABELS_EN: Record<string, string> = {
  hero: "Hero",
  pain: "The problem",
  positioning: "Positioning",
  services: "Services",
  voice: "Voice",
  testimonials: "Testimonials",
  process: "Process",
  method: "Method",
  formats: "Types",
  cta: "Call to action",
  contact: "Contact",
  form: "Form",
  alt: "Other ways to get in touch",
  intro: "Introduction",
  story: "Story",
  values: "Values",
  work: "Work",
  tools: "Tools",
  certificates: "Certificates",
  roadmap: "Roadmap",
  closing: "Closing",
  faq: "Frequently asked questions",
  deliverables: "What you get",
  why: "Why",
  outcome: "Outcome",
  question: "The question",
  ideas: "Ideas",
  workwith: "Who I work with",
  certs: "Certificates and learning",
  types: "Types",
};

export function sectionLabel(key: string): string {
  return SECTION_LABELS[key] || key;
}

/** English twin of sectionLabel(). */
export function sectionLabelEn(key: string): string {
  return SECTION_LABELS_EN[key] || key;
}
