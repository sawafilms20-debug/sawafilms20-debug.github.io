import type { Metadata } from "next";
import {
  Clapperboard,
  Compass,
  Eye,
  FileText,
  HelpCircle,
  Lightbulb,
  Milestone,
  PenLine,
  Target,
  Wrench,
} from "lucide-react";
import FX from "./fx";
import SiteNav from "@/components/SiteNav";
import SiteFooter from "@/components/SiteFooter";
import JsonLd from "@/components/JsonLd";

/* The home page answers on two addresses — "/" and "/index.html", both 200 —
   so without this Google is free to index them as separate pages and split
   whatever authority the site has between them. Title and description still
   come from the root layout; only the canonical is stated here.
   Next emits this as the bare origin with no trailing slash, where the sitemap
   writes "/". The two are the same URL by RFC 3986 and Google treats them so;
   it is not worth a trailingSlash config change to make them look alike. */
export const metadata: Metadata = {
  alternates: { canonical: "/", types: { "application/rss+xml": [{ url: "/rss.xml", title: "رحيق كنجو" }] } },
  openGraph: {
    type: "website",
    locale: "ar_AR",
    siteName: "رحيق كنجو",
    url: "/",
    title: "رحيق كنجو | كاتبة محتوى تسويقي للخبراء العرب",
    description:
      "أعمل مع الخبراء العرب على تحويل معرفتهم وتجاربهم وآرائهم إلى محتوى يحمل صوتهم: على LinkedIn، في مدونات المواقع، وفي سكريبتات الفيديو.",
    images: [{ url: "/og-image.jpg", width: 1200, height: 630, alt: "شعار رحيق كنجو وعبارة: كاتبة محتوى تسويقي مختصة باستراتيجيات المحتوى للخبراء العرب", type: "image/jpeg" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "رحيق كنجو | كاتبة محتوى تسويقي للخبراء العرب",
    description:
      "أحوّل معرفة الخبراء العرب وتجاربهم إلى محتوى يحمل صوتهم: LinkedIn، مقالات، وسكريبتات فيديو.",
    images: [{ url: "/og-image.jpg", width: 1200, height: 630, alt: "شعار رحيق كنجو وعبارة: كاتبة محتوى تسويقي مختصة باستراتيجيات المحتوى للخبراء العرب", type: "image/jpeg" }],
  },
};
import Projects from "@/components/Projects";
import Faq from "@/components/Faq";
import { LinkedInIcon } from "@/components/icons";

export default function Home() {
  return (
    <>
      <SiteNav />

      {/* ======== HERO ======== */}
      <header className="hero">
        <div className="wrap">
          <div className="hero-grid">
            <div className="hero-text">
              <div className="type-row rv">
                <span className="pre">أنا رحيق كنجو،</span>
                <span id="typed"></span>
                <span className="caret"></span>
              </div>
              <h1 className="hero-title hero-title-xl rv d1">
                لأن الناس لا ترى سنوات خبرتك الطويلة..{" "}
                <span className="hl-gold">ترى ما اخترت أن تشاركه منها</span>
              </h1>
              <p className="hero-choice rv d2">
                لذلك أنا موجودة هنا من أجل هذا <b className="choice-word">الاختيار</b>
              </p>
              <p className="hero-sub rv d3">
                أعمل مع الخبراء العرب على تحويل معرفتهم إلى محتوى يحمل صوتهم ويصل
                إلى جمهورهم
              </p>
              <div className="hero-ctas rv d4">
                <a className="btn btn-gold" href="/contact/">
                  اكتشف كيف نعمل معًا
                </a>
              </div>
            </div>

            <div className="portrait rv d2">
              <svg className="scribble" viewBox="0 0 120 90">
                <path d="M8 70 C 30 20, 55 15, 60 45 C 64 70, 85 65, 112 22" />
              </svg>
              <div className="stage">
                <img
                  src="/raheeq-cutout.webp"
                  srcSet="/raheeq-cutout-480.webp 480w, /raheeq-cutout-720.webp 720w, /raheeq-cutout.webp 965w"
                  sizes="(min-width: 1308px) 320px, (min-width: 962px) 24.5vw, 235px"
                  alt="رحيق كنجو، كاتبة محتوى تسويقي للخبراء العرب"
                  width={965}
                  height={1340}
                  fetchPriority="high"
                />
              </div>
              <ul className="channels rv d4">
                <li>
                  <a href="/linkedin/">
                    <span className="ic-chip">
                      <LinkedInIcon />
                    </span>
                    LinkedIn
                  </a>
                </li>
                <li>
                  <a href="/articles/">
                    <span className="ic-chip">
                      <FileText />
                    </span>
                    المقالات
                  </a>
                </li>
                <li>
                  <a href="/scripts/">
                    <span className="ic-chip">
                      <Clapperboard />
                    </span>
                    السكريبت
                  </a>
                </li>
              </ul>
            </div>
          </div>
        </div>
      </header>

      <main id="main">
        {/* ======== PROBLEM ======== */}
        <section className="chapter wrap">
          <div className="pain">
            {/* the tangle and the loose end: «لا تعرف من أين تبدأ» is a thread
                with no end in sight, and the section is where the end is found */}
            <img
              className="pain-thread rv"
              src="/art-thread.webp"
              srcSet="/art-thread-600.webp 600w, /art-thread.webp 1200w"
              sizes="(min-width: 680px) 600px, 92vw"
              alt=""
              aria-hidden="true"
              loading="lazy"
              width={1200}
              height={338}
            />
            <h2 className="ch-title rv d1">
              لديك الكثير لتقوله .. لكن <em>لا تعرف من أين تبدأ</em>
            </h2>
            <p className="pain-intro rv d2">
              بعد سنوات من العمل، تصبح لديك معرفة يصعب اختصارها في تعريف مهني
            </p>
            <ul className="icon-list pain-points">
              <li className="rv d1">
                <span className="ic-chip">
                  <Milestone />
                </span>
                مواقف صنعت رأيك
              </li>
              <li className="rv d2">
                <span className="ic-chip">
                  <Wrench />
                </span>
                مشكلات تعرف جذورها بسرعة
              </li>
              <li className="rv d3">
                <span className="ic-chip">
                  <HelpCircle />
                </span>
                أسئلة تسمعها باستمرار
              </li>
              <li className="rv d4">
                <span className="ic-chip">
                  <Eye />
                </span>
                وتفاصيل يلتقطها صاحب الخبرة قبل غيره
              </li>
            </ul>
            <p className="pain-pivot rv d4">هذه هي المادة التي أبني منها المحتوى معك</p>
          </div>
        </section>

        {/* ======== SERVICES ======== */}
        <section className="chapter wrap" id="services">
          <div className="ch-head rv">
            <h2 className="ch-title">
              كيف <em>أساعدك</em> في كتابة المحتوى؟
            </h2>
          </div>
          <div className="offers rv d1">
            <a className="offer" href="/linkedin/" aria-label="خدمات LinkedIn">
              <img
                className="offer-art"
                src="/art-linkedin.webp"
                srcSet="/art-linkedin-240.webp 240w, /art-linkedin-320.webp 320w, /art-linkedin.webp 401w"
                sizes="auto, (min-width: 1091px) 144px, 115px"
                alt=""
                aria-hidden="true"
                loading="lazy"
                width={401}
                height={420}
              />
              <h3>بناء علامتك الشخصية على LinkedIn</h3>
              <p>
                أبني حضورًا يعكس خبرتك{" "}
                <br />
                من التموضع واستخراج الأفكار إلى كتابة المحتوى وتطوير الحساب
              </p>
              <div className="offer-cta">
                <span>تفاصيل الخدمة</span>
              </div>
            </a>
            <a className="offer" href="/articles/" aria-label="خدمة كتابة المقالات">
              <img
                className="offer-art"
                src="/art-book.webp"
                srcSet="/art-book-280.webp 280w, /art-book-480.webp 480w, /art-book.webp 764w"
                sizes="auto, (min-width: 901px) 248px, (min-width: 712px) 235px, (min-width: 340px) 33vw, 235px"
                alt=""
                aria-hidden="true"
                loading="lazy"
                width={764}
                height={390}
              />
              <h3>خدمة كتابة المقالات</h3>
              <p>أحوّل معرفتك ورأيك إلى مقالات واضحة وعميقة تحمل اسمك ووجهة نظرك</p>
              <div className="offer-cta">
                <span>تفاصيل الخدمة</span>
              </div>
            </a>
            <a className="offer" href="/scripts/" aria-label="خدمة كتابة سيناريو الفيديو">
              <img
                className="offer-art"
                src="/art-script.webp"
                srcSet="/art-script-200.webp 200w, /art-script-320.webp 320w, /art-script.webp 560w"
                sizes="auto, (min-width: 901px) 155px, (min-width: 510px) 112px, (min-width: 340px) 22vw, 124px"
                alt=""
                aria-hidden="true"
                loading="lazy"
                width={560}
                height={544}
              />
              <h3>خدمة كتابة سيناريو الفيديو</h3>
              <p>
                أعطني الفكرة لأصنع منها <b className="kw">سكريبت</b> يحافظ على انتباه
                المشاهد من الهوك حتى آخر ثانية{" "}
                <br />
                أحدد الزاوية، وفيديو احترافي يعكس فكرتك بأفضل صورة
              </p>
              <div className="offer-cta">
                <span>تفاصيل الخدمة</span>
              </div>
            </a>
          </div>
        </section>

        {/* ======== VOICE ======== */}
        <div className="voice-band">
          {/* her voice resonating: one drawing, mirrored for the other side.
              Wide screens only; a phone has no margin to hold them */}
          <img className="vb-arc vb-arc-r" src="/art-voice.webp" alt="" aria-hidden="true" loading="lazy" width={540} height={694} />
          <img className="vb-arc vb-arc-l" src="/art-voice.webp" alt="" aria-hidden="true" loading="lazy" width={540} height={694} />
          <div className="wrap">
            <div className="ch-head rv">
              <h2 className="ch-title">أكتب من <em>صوتك</em></h2>
            </div>
            <p className="voice-lines rv d1">
              قد يتحدث كثيرون عن الموضوع نفسه{" "}
              <br />
              الفرق يظهر في الزاوية{" "}
              <br />
              في المثال{" "}
              <br />
              في السؤال{" "}
              <br />
              وفي التفاصيل التي صنعتها تجربتك
            </p>
            <p className="voice-close rv d2">لهذا أستمع، أسأل، وأبحث قبل أن أكتب</p>
          </div>
        </div>

        {/* ======== TESTIMONIALS ======== */}
        <section className="chapter wrap" id="testimonials">
          <div className="ch-head rv">
            <h2 className="ch-title">
              <em>التوصيات</em>
            </h2>
          </div>
          <div className="notes">
            <blockquote className="note rv">
              <q>
                تستمع جيدًا وتحاول أن تفهم الشخص وطريقة تفكيره قبل أن تبدأ بالعمل،
                وتحافظ على صوته وأسلوبه بدل أن تفرض عليه أسلوبًا جاهزًا.
              </q>
              <footer>
                <img
                  className="note-avatar"
                  src="/avatar-fouad.jpg"
                  alt=""
                  width={100}
                  height={100}
                  loading="lazy"
                />
                <span className="note-who" dir="ltr">
                  <b>Fouad Hasan</b>
                  <small>CFO</small>
                </span>
              </footer>
            </blockquote>
            <blockquote className="note rv d1">
              <q>
                باحثة ممتازة. تطرح الأسئلة الصحيحة، وتلتقط التفاصيل المهمة، ثم تقدّم
                حلولًا مدروسة تعكس صوت الحساب وشخصيته بصدق.
              </q>
              <footer>
                <img
                  className="note-avatar"
                  src="/avatar-asmaa.jpg"
                  alt=""
                  width={100}
                  height={100}
                  loading="lazy"
                />
                <span className="note-who">
                  <b>أسماء الخالدي</b>
                  <small>مستشارة LinkedIn للخبراء العرب</small>
                </span>
              </footer>
            </blockquote>
            <blockquote className="note rv d2">
              <q>
                تملك حسًا واضحًا في فهم العلامة وصوتها، وهو ما يظهر بصورة خاصة في
                كتابتها للعلامات الشخصية.
              </q>
              <footer>
                <img
                  className="note-avatar"
                  src="/avatar-rami.jpg"
                  alt=""
                  width={100}
                  height={100}
                  loading="lazy"
                />
                <span className="note-who" dir="ltr">
                  <b>Rami Badrah</b>
                  <small>Marketing Content &amp; UX Consultant</small>
                </span>
              </footer>
            </blockquote>
            <blockquote className="note rv">
              <q>
                إتقان. احترام وتقدير. تواجد دائمًا. إبداع بالبحث والكتابة. رحيق إضافة لا
                أندم عليها أبدًا لفريق EXEED.
              </q>
              <footer>
                <img
                  className="note-avatar"
                  src="/avatar-jandali.jpg"
                  alt=""
                  width={100}
                  height={100}
                  loading="lazy"
                />
                <span className="note-who" dir="ltr">
                  <b>Mohamad Jandali</b>
                  <small>CEO · exeedin.com</small>
                </span>
              </footer>
            </blockquote>
            <blockquote className="note rv d1" dir="ltr">
              <q>
                Well organized, result oriented and creative copywriter. I really
                recommend Raheek to be a cornerstone of any copywriting team.
              </q>
              <footer>
                <img
                  className="note-avatar"
                  src="/avatar-okko.jpg"
                  alt=""
                  width={100}
                  height={100}
                  loading="lazy"
                />
                <span className="note-who">
                  <b>Mohammed Okko</b>
                  <small>CEO &amp; Founder · Digital Genuity</small>
                </span>
              </footer>
            </blockquote>
            <blockquote className="note rv d2">
              <q>
                استشارة تسويقية مركزة وقوية لبناء علامتي الشخصية وهوية حساب الشركة، مع
                استراتيجيات واضحة لزيادة المتابعين واستقطاب الجمهور. المعلومات جاءت
                عميقة وعملية.
              </q>
              <footer>
                <img
                  className="note-avatar"
                  src="/avatar-ali.jpg"
                  alt=""
                  width={100}
                  height={100}
                  loading="lazy"
                />
                <span className="note-who" dir="ltr">
                  <b>Ali Hasan</b>
                  <small>OT/ICS Security Engineer</small>
                </span>
              </footer>
            </blockquote>
          </div>
        </section>

        {/* admin-managed projects (renders nothing when the list is empty) */}
        <Projects />

        <Faq page="home" />

        {/* ======== PROCESS ======== */}
        <div className="method-band" id="process">
          <div className="wrap">
            <div className="ch-head rv">
              <h2 className="ch-title">
                كيف <em>أعمل</em>؟
              </h2>
            </div>
            <div className="steps">
              <div className="step rv">
                <span className="ic-chip step-ic">
                  <Compass />
                </span>
                <div className="step-num">01</div>
                <h3>أفهم الاتجاه</h3>
                <p className="q">من جمهورك؟ وبماذا تريد أن يعرفك؟</p>
              </div>
              <div className="step rv d1">
                <span className="ic-chip step-ic">
                  <Lightbulb />
                </span>
                <div className="step-num">02</div>
                <h3>أستخرج الأفكار</h3>
                <p>الأفكار، التجارب، القصص والآراء الموجودة داخل خبرتك</p>
              </div>
              <div className="step rv d2">
                <span className="ic-chip step-ic">
                  <Target />
                </span>
                <div className="step-num">03</div>
                <h3>أحدد أنسب زاوية للعرض</h3>
                <p>أحدد الفكرة التي تستحق الظهور والطريقة الأنسب لتقديمها</p>
              </div>
              <div className="step rv d3">
                <span className="ic-chip step-ic">
                  <PenLine />
                </span>
                <div className="step-num">04</div>
                <h3>أكتب</h3>
                <p>منشور، مقال أو سكريبت يحمل صوتك ويخدم هدفك</p>
              </div>
            </div>
            <div className="band-cta rv d4">
              <a className="btn btn-gold" href="/contact/">
                ابدأ مشروعك
              </a>
            </div>
          </div>
        </div>
      </main>

      <SiteFooter />

      <FX />
      <JsonLd page="home" meta={metadata} />
    </>
  );
}
