/* Ordered, append-only migrations.

   Two rules, both learned expensively elsewhere:

   1. These run from application startup, not from a hand-run command. A
      migration journal that only advances when a human remembers to advance it
      drifts, and the drift is discovered on the login path at 2am.
   2. Never edit a migration that has shipped. Add a new one. The runner records
      every applied id and skips it forever after.

   Postgres, with camelCase identifiers quoted so rows come back from `pg` with
   exactly the keys the TypeScript types declare — no mapping layer. */

export type Migration = { id: string; sql: string };

export const MIGRATIONS: Migration[] = [
  {
    id: "001_updated_at_trigger",
    sql: `
      CREATE OR REPLACE FUNCTION rk_set_updated_at() RETURNS trigger AS $$
      BEGIN
        NEW."updatedAt" = now();
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql;
    `,
  },

  {
    id: "002_admin_users_sessions",
    sql: `
      CREATE TABLE IF NOT EXISTS admin_users (
        id            SERIAL PRIMARY KEY,
        email         VARCHAR(320) NOT NULL UNIQUE,
        "passwordHash" VARCHAR(255) NOT NULL,
        name          VARCHAR(255) NOT NULL,
        role          VARCHAR(16) NOT NULL DEFAULT 'editor' CHECK (role IN ('owner','editor')),
        "isActive"    BOOLEAN NOT NULL DEFAULT TRUE,
        "totpSecret"  VARCHAR(64),
        "lastLoginAt" TIMESTAMPTZ,
        "createdAt"   TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updatedAt"   TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      DROP TRIGGER IF EXISTS trg_admin_users_updated ON admin_users;
      CREATE TRIGGER trg_admin_users_updated BEFORE UPDATE ON admin_users
        FOR EACH ROW EXECUTE FUNCTION rk_set_updated_at();

      -- Sessions live in the database, never in process memory. A deploy must
      -- not sign the operator out while her cookie still looks valid.
      CREATE TABLE IF NOT EXISTS admin_sessions (
        token       VARCHAR(64) PRIMARY KEY,
        "adminId"   INT NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
        "expiresAt" TIMESTAMPTZ NOT NULL,
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS idx_admin_sessions_admin ON admin_sessions("adminId");
      CREATE INDEX IF NOT EXISTS idx_admin_sessions_expires ON admin_sessions("expiresAt");
    `,
  },

  {
    id: "003_articles",
    sql: `
      CREATE TABLE IF NOT EXISTS articles (
        id               SERIAL PRIMARY KEY,
        slug             VARCHAR(255) NOT NULL UNIQUE,
        "titleAr"        VARCHAR(500) NOT NULL,
        "titleEn"        VARCHAR(500),
        "excerptAr"      TEXT,
        "excerptEn"      TEXT,
        "bodyAr"         TEXT NOT NULL DEFAULT '',
        "bodyEn"         TEXT,
        "coverImage"     VARCHAR(500),
        category         VARCHAR(100),
        tags             JSONB NOT NULL DEFAULT '[]'::jsonb,
        "readingMinutes" INT,
        status           VARCHAR(16) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published')),
        "publishedAt"    TIMESTAMPTZ,
        "scheduledAt"    TIMESTAMPTZ,
        "authorId"       INT REFERENCES admin_users(id) ON DELETE SET NULL,
        "createdAt"      TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updatedAt"      TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS idx_articles_status ON articles(status, "publishedAt");
      CREATE INDEX IF NOT EXISTS idx_articles_scheduled ON articles("scheduledAt");
      DROP TRIGGER IF EXISTS trg_articles_updated ON articles;
      CREATE TRIGGER trg_articles_updated BEFORE UPDATE ON articles
        FOR EACH ROW EXECUTE FUNCTION rk_set_updated_at();
    `,
  },

  {
    id: "004_page_content",
    sql: `
      -- Every editable string on the public site. A missing row is not an
      -- error: the site falls back to its hard-coded default, so the operator
      -- only ever overrides what she actually wants to change.
      CREATE TABLE IF NOT EXISTS page_content (
        id            SERIAL PRIMARY KEY,
        "pageKey"     VARCHAR(100) NOT NULL,
        "sectionKey"  VARCHAR(100) NOT NULL,
        "contentKey"  VARCHAR(100) NOT NULL,
        "valueAr"     TEXT,
        "valueEn"     TEXT,
        "contentType" VARCHAR(16) NOT NULL DEFAULT 'text'
                      CHECK ("contentType" IN ('text','richtext','image','url')),
        "createdAt"   TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updatedAt"   TIMESTAMPTZ NOT NULL DEFAULT now(),
        UNIQUE ("pageKey","sectionKey","contentKey")
      );
      DROP TRIGGER IF EXISTS trg_page_content_updated ON page_content;
      CREATE TRIGGER trg_page_content_updated BEFORE UPDATE ON page_content
        FOR EACH ROW EXECUTE FUNCTION rk_set_updated_at();
    `,
  },

  {
    id: "005_services",
    sql: `
      CREATE TABLE IF NOT EXISTS services (
        id             SERIAL PRIMARY KEY,
        slug           VARCHAR(100) NOT NULL UNIQUE,
        "titleAr"      VARCHAR(255) NOT NULL,
        "titleEn"      VARCHAR(255),
        "summaryAr"    TEXT,
        "summaryEn"    TEXT,
        "bodyAr"       TEXT,
        "bodyEn"       TEXT,
        icon           VARCHAR(100),
        "coverImage"   VARCHAR(500),
        "priceNote"    VARCHAR(255),
        "displayOrder" INT NOT NULL DEFAULT 0,
        "isActive"     BOOLEAN NOT NULL DEFAULT TRUE,
        "createdAt"    TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updatedAt"    TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      DROP TRIGGER IF EXISTS trg_services_updated ON services;
      CREATE TRIGGER trg_services_updated BEFORE UPDATE ON services
        FOR EACH ROW EXECUTE FUNCTION rk_set_updated_at();
    `,
  },

  {
    id: "006_testimonials",
    sql: `
      CREATE TABLE IF NOT EXISTS testimonials (
        id              SERIAL PRIMARY KEY,
        "quoteAr"       TEXT NOT NULL,
        "quoteEn"       TEXT,
        "authorName"    VARCHAR(255) NOT NULL,
        "authorTitleAr" VARCHAR(255),
        "authorTitleEn" VARCHAR(255),
        company         VARCHAR(255),
        "authorPhoto"   VARCHAR(500),
        "sourceUrl"     VARCHAR(500),
        "displayOrder"  INT NOT NULL DEFAULT 0,
        "isVisible"     BOOLEAN NOT NULL DEFAULT TRUE,
        "createdAt"     TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updatedAt"     TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      DROP TRIGGER IF EXISTS trg_testimonials_updated ON testimonials;
      CREATE TRIGGER trg_testimonials_updated BEFORE UPDATE ON testimonials
        FOR EACH ROW EXECUTE FUNCTION rk_set_updated_at();
    `,
  },

  {
    id: "007_process_steps",
    sql: `
      CREATE TABLE IF NOT EXISTS process_steps (
        id              SERIAL PRIMARY KEY,
        "stepNumber"    INT NOT NULL DEFAULT 1,
        "titleAr"       VARCHAR(255) NOT NULL,
        "titleEn"       VARCHAR(255),
        "descriptionAr" TEXT,
        "descriptionEn" TEXT,
        icon            VARCHAR(100),
        "displayOrder"  INT NOT NULL DEFAULT 0,
        "isVisible"     BOOLEAN NOT NULL DEFAULT TRUE,
        "createdAt"     TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updatedAt"     TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      DROP TRIGGER IF EXISTS trg_process_steps_updated ON process_steps;
      CREATE TRIGGER trg_process_steps_updated BEFORE UPDATE ON process_steps
        FOR EACH ROW EXECUTE FUNCTION rk_set_updated_at();
    `,
  },

  {
    id: "008_faq_and_statistics",
    sql: `
      CREATE TABLE IF NOT EXISTS faq_items (
        id             SERIAL PRIMARY KEY,
        "questionAr"   TEXT NOT NULL,
        "questionEn"   TEXT,
        "answerAr"     TEXT NOT NULL,
        "answerEn"     TEXT,
        category       VARCHAR(100),
        "displayOrder" INT NOT NULL DEFAULT 0,
        "isVisible"    BOOLEAN NOT NULL DEFAULT TRUE,
        "createdAt"    TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updatedAt"    TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      DROP TRIGGER IF EXISTS trg_faq_items_updated ON faq_items;
      CREATE TRIGGER trg_faq_items_updated BEFORE UPDATE ON faq_items
        FOR EACH ROW EXECUTE FUNCTION rk_set_updated_at();

      CREATE TABLE IF NOT EXISTS statistics (
        id             SERIAL PRIMARY KEY,
        "labelAr"      VARCHAR(255) NOT NULL,
        "labelEn"      VARCHAR(255),
        value          VARCHAR(50) NOT NULL,
        suffix         VARCHAR(20),
        icon           VARCHAR(100),
        "displayOrder" INT NOT NULL DEFAULT 0,
        "isVisible"    BOOLEAN NOT NULL DEFAULT TRUE,
        "createdAt"    TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updatedAt"    TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      DROP TRIGGER IF EXISTS trg_statistics_updated ON statistics;
      CREATE TRIGGER trg_statistics_updated BEFORE UPDATE ON statistics
        FOR EACH ROW EXECUTE FUNCTION rk_set_updated_at();
    `,
  },

  {
    id: "009_enquiries",
    sql: `
      -- status + private notes are the difference between an inbox and a
      -- pipeline: read/archived alone cannot say whether a message was answered.
      CREATE TABLE IF NOT EXISTS enquiries (
        id                SERIAL PRIMARY KEY,
        name              VARCHAR(200) NOT NULL,
        email             VARCHAR(320) NOT NULL,
        phone             VARCHAR(50),
        "serviceInterest" VARCHAR(100),
        message           TEXT NOT NULL,
        source            VARCHAR(100),
        "utmSource"       VARCHAR(100),
        "utmCampaign"     VARCHAR(100),
        status            VARCHAR(16) NOT NULL DEFAULT 'new'
                          CHECK (status IN ('new','read','replied','archived')),
        notes             TEXT,
        "createdAt"       TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updatedAt"       TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS idx_enquiries_status ON enquiries(status, "createdAt");
      DROP TRIGGER IF EXISTS trg_enquiries_updated ON enquiries;
      CREATE TRIGGER trg_enquiries_updated BEFORE UPDATE ON enquiries
        FOR EACH ROW EXECUTE FUNCTION rk_set_updated_at();
    `,
  },

  {
    id: "010_newsletter",
    sql: `
      -- Unsubscribes keep their row. A resubscribe must not look like a new
      -- signup, and consent history has to be provable.
      CREATE TABLE IF NOT EXISTS newsletter_subscribers (
        id               SERIAL PRIMARY KEY,
        email            VARCHAR(320) NOT NULL UNIQUE,
        name             VARCHAR(255),
        "isActive"       BOOLEAN NOT NULL DEFAULT TRUE,
        source           VARCHAR(100),
        "confirmedAt"    TIMESTAMPTZ,
        "unsubscribedAt" TIMESTAMPTZ,
        "createdAt"      TIMESTAMPTZ NOT NULL DEFAULT now()
      );
    `,
  },

  {
    id: "011_seo_and_site_settings",
    sql: `
      CREATE TABLE IF NOT EXISTS seo_settings (
        id                  SERIAL PRIMARY KEY,
        "pageKey"           VARCHAR(100) NOT NULL UNIQUE,
        "metaTitleAr"       VARCHAR(200),
        "metaTitleEn"       VARCHAR(200),
        "metaDescriptionAr" TEXT,
        "metaDescriptionEn" TEXT,
        "ogImage"           VARCHAR(500),
        "noIndex"           BOOLEAN NOT NULL DEFAULT FALSE,
        "updatedAt"         TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      DROP TRIGGER IF EXISTS trg_seo_settings_updated ON seo_settings;
      CREATE TRIGGER trg_seo_settings_updated BEFORE UPDATE ON seo_settings
        FOR EACH ROW EXECUTE FUNCTION rk_set_updated_at();

      CREATE TABLE IF NOT EXISTS site_settings (
        id             SERIAL PRIMARY KEY,
        "settingKey"   VARCHAR(100) NOT NULL UNIQUE,
        "settingValue" TEXT,
        "settingType"  VARCHAR(16) NOT NULL DEFAULT 'text'
                       CHECK ("settingType" IN ('text','image','color','url','json')),
        "updatedAt"    TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      DROP TRIGGER IF EXISTS trg_site_settings_updated ON site_settings;
      CREATE TRIGGER trg_site_settings_updated BEFORE UPDATE ON site_settings
        FOR EACH ROW EXECUTE FUNCTION rk_set_updated_at();
    `,
  },

  {
    id: "012_media",
    sql: `
      -- Every key lives under one prefix and the serving route refuses anything
      -- outside it, so a bad write cannot produce a file that uploads fine and
      -- then 404s from every URL.
      CREATE TABLE IF NOT EXISTS media_assets (
        id           SERIAL PRIMARY KEY,
        "storageKey" VARCHAR(500) NOT NULL UNIQUE,
        url          VARCHAR(500) NOT NULL,
        "fileName"   VARCHAR(255) NOT NULL,
        "mimeType"   VARCHAR(100) NOT NULL,
        "sizeBytes"  INT NOT NULL,
        width        INT,
        height       INT,
        "altAr"      VARCHAR(500),
        "altEn"      VARCHAR(500),
        "uploadedBy" INT REFERENCES admin_users(id) ON DELETE SET NULL,
        "createdAt"  TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT media_key_prefix CHECK ("storageKey" LIKE 'uploads/%')
      );

      -- Bytes live beside the metadata. Railway's filesystem is ephemeral and
      -- there is no object store wired up; one row per file keeps uploads
      -- durable across deploys without adding a second service to operate.
      CREATE TABLE IF NOT EXISTS media_blobs (
        "storageKey" VARCHAR(500) PRIMARY KEY
                     REFERENCES media_assets("storageKey") ON DELETE CASCADE,
        bytes        BYTEA NOT NULL
      );
    `,
  },

  {
    id: "013_error_logs",
    sql: `
      -- Deduplicated by fingerprint. One broken page otherwise writes thousands
      -- of identical rows and the log becomes unreadable exactly when needed.
      CREATE TABLE IF NOT EXISTS error_logs (
        id            SERIAL PRIMARY KEY,
        fingerprint   VARCHAR(64) NOT NULL UNIQUE,
        message       TEXT NOT NULL,
        stack         TEXT,
        path          VARCHAR(500),
        "userAgent"   VARCHAR(500),
        hits          INT NOT NULL DEFAULT 1,
        "isResolved"  BOOLEAN NOT NULL DEFAULT FALSE,
        "firstSeenAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "lastSeenAt"  TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS idx_error_logs_open ON error_logs("isResolved","lastSeenAt");
    `,
  },

  {
    id: "014_analytics_events",
    sql: `
      -- Analytics keeps the single denormalised 'events' table this site has
      -- been collecting into since launch, rather than splitting it into
      -- page_views/events/sessions and abandoning the existing rows. Every
      -- field the split design needed is already here; 'type' discriminates.
      CREATE TABLE IF NOT EXISTS events (
        id BIGSERIAL PRIMARY KEY,
        ts TIMESTAMPTZ NOT NULL DEFAULT now(),
        session_id TEXT NOT NULL,
        visitor_id TEXT NOT NULL,
        type TEXT NOT NULL,
        path TEXT,
        referrer_host TEXT,
        device TEXT,
        browser TEXT,
        os TEXT,
        country TEXT,
        city TEXT,
        event_name TEXT,
        utm_source TEXT,
        utm_medium TEXT,
        utm_campaign TEXT,
        duration INT
      );
      CREATE INDEX IF NOT EXISTS idx_events_ts ON events(ts);
      CREATE INDEX IF NOT EXISTS idx_events_session ON events(session_id);
      CREATE INDEX IF NOT EXISTS idx_events_type ON events(type);
      CREATE INDEX IF NOT EXISTS idx_events_path_ts ON events(path, ts);

      -- event_data carries the shape of an interaction, never who performed it.
      ALTER TABLE events ADD COLUMN IF NOT EXISTS event_data JSONB;
    `,
  },

  {
    id: "015_linkedin_posts",
    sql: `
      -- LinkedIn posts waiting to become articles.
      --
      -- Kept apart from the articles table on purpose: a row here is raw
      -- material, not a draft. It has no slug, no status the site
      -- understands and no place in the blog index, and it must be possible
      -- to dismiss one without leaving a half-written article behind.
      -- Converting copies it into articles and records which it became.
      CREATE TABLE IF NOT EXISTS linkedin_posts (
        id            SERIAL PRIMARY KEY,
        -- The permalink where there is one, otherwise a hash of the text. The
        -- unique constraint is what makes re-uploading the whole archive, or
        -- pasting the same post twice, a no-op instead of a duplicate.
        "externalId"  VARCHAR(255) NOT NULL UNIQUE,
        "postUrl"     VARCHAR(500),
        "postedAt"    TIMESTAMPTZ,
        text          TEXT NOT NULL,
        "sharedUrl"   VARCHAR(500),
        "mediaUrl"    VARCHAR(500),
        visibility    VARCHAR(32),
        source        VARCHAR(16) NOT NULL DEFAULT 'paste'
                        CHECK (source IN ('paste','archive')),
        status        VARCHAR(16) NOT NULL DEFAULT 'new'
                        CHECK (status IN ('new','converted','dismissed')),
        -- SET NULL, not CASCADE: deleting the article she made from a post must
        -- not delete the post it came from.
        "articleId"   INT REFERENCES articles(id) ON DELETE SET NULL,
        "createdAt"   TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updatedAt"   TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS idx_linkedin_status
        ON linkedin_posts(status, "postedAt" DESC NULLS LAST);

      DROP TRIGGER IF EXISTS trg_linkedin_posts_updated ON linkedin_posts;
      CREATE TRIGGER trg_linkedin_posts_updated BEFORE UPDATE ON linkedin_posts
        FOR EACH ROW EXECUTE FUNCTION rk_set_updated_at();
    `,
  },

  {
    id: "016_linkedin_archive",
    sql: `
      -- Putting a post away, without deleting it.
      --
      -- Until now the only way to clear a row off the list was to delete it,
      -- which also throws away the record that stops the same post arriving
      -- twice. Archiving is orthogonal to status on purpose: a post that has
      -- already become an article still wants filing away when she is done
      -- with it, and 'dismissed' would be the wrong word for that.
      ALTER TABLE linkedin_posts ADD COLUMN IF NOT EXISTS "archivedAt" TIMESTAMPTZ;

      -- Rows dismissed before this column existed were archived by another
      -- name; give them a date so they appear where they now belong.
      UPDATE linkedin_posts
         SET "archivedAt" = "updatedAt"
       WHERE status = 'dismissed' AND "archivedAt" IS NULL;

      CREATE INDEX IF NOT EXISTS idx_linkedin_archived
        ON linkedin_posts("archivedAt");
    `,
  },
  {
    id: "017_testimonial_submissions",
    sql: `
      -- Recommendations people write themselves, through a link she sends them.
      --
      -- They land in the same table as the ones she types in, because once
      -- approved they ARE the same thing: an ordered, visible-or-not quote on
      -- the home page. What is different is only that a stranger wrote the
      -- row, so it waits for her before it can be seen.
      ALTER TABLE testimonials
        ADD COLUMN IF NOT EXISTS "pendingReview"  BOOLEAN NOT NULL DEFAULT FALSE,
        -- Never published. It is how she thanks them, or checks it was them.
        ADD COLUMN IF NOT EXISTS "submitterEmail" VARCHAR(320),
        ADD COLUMN IF NOT EXISTS "submittedAt"    TIMESTAMPTZ,
        -- The photo they uploaded, so refusing a submission can delete it too
        -- rather than leave a stranger's face in her media library.
        ADD COLUMN IF NOT EXISTS "submittedPhotoKey" VARCHAR(500);

      CREATE INDEX IF NOT EXISTS idx_testimonials_pending
        ON testimonials("pendingReview") WHERE "pendingReview";

      -- The six recommendations the home page has always shown live in its
      -- HTML, not here. The page swaps that HTML for the database list as soon
      -- as the list has anything in it — so the first approved submission would
      -- otherwise replace all six with one. Bring them in first, unless she has
      -- already put her own list together.
      INSERT INTO testimonials
        ("quoteAr","authorName","authorTitleAr",company,"authorPhoto","displayOrder","isVisible")
      SELECT v.q, v.n, v.t, v.c, v.p, v.o, TRUE
        FROM (VALUES
          ('تستمع جيدًا وتحاول أن تفهم الشخص وطريقة تفكيره قبل أن تبدأ بالعمل، وتحافظ على صوته وأسلوبه بدل أن تفرض عليه أسلوبًا جاهزًا.',
           'Fouad Hasan', 'CFO', NULL, '/avatar-fouad.jpg', 0),
          ('باحثة ممتازة. تطرح الأسئلة الصحيحة، وتلتقط التفاصيل المهمة، ثم تقدّم حلولًا مدروسة تعكس صوت الحساب وشخصيته بصدق.',
           'أسماء الخالدي', 'مستشارة LinkedIn للخبراء العرب', NULL, '/avatar-asmaa.jpg', 1),
          ('تملك حسًا واضحًا في فهم العلامة وصوتها، وهو ما يظهر بصورة خاصة في كتابتها للعلامات الشخصية.',
           'Rami Badrah', 'Marketing Content & UX Consultant', NULL, '/avatar-rami.jpg', 2),
          ('إتقان. احترام وتقدير. تواجد دائمًا. إبداع بالبحث والكتابة. رحيق إضافة لا أندم عليها أبدًا لفريق EXEED.',
           'Mohamad Jandali', 'CEO', 'exeedin.com', '/avatar-jandali.jpg', 3),
          ('Well organized, result oriented and creative copywriter. I really recommend Raheek to be a cornerstone of any copywriting team.',
           'Mohammed Okko', 'CEO & Founder', 'Digital Genuity', '/avatar-okko.jpg', 4),
          ('استشارة تسويقية مركزة وقوية لبناء علامتي الشخصية وهوية حساب الشركة، مع استراتيجيات واضحة لزيادة المتابعين واستقطاب الجمهور. المعلومات جاءت عميقة وعملية.',
           'Ali Hasan', 'OT/ICS Security Engineer', NULL, '/avatar-ali.jpg', 5)
        ) AS v(q, n, t, c, p, o)
       WHERE NOT EXISTS (SELECT 1 FROM testimonials WHERE "isVisible")
         AND NOT EXISTS (SELECT 1 FROM testimonials t WHERE t."authorName" = v.n);
    `,
  },
  {
    id: "018_recommendations_via_enquiries",
    sql: `
      -- The recommendation page went live while the platform the dashboard
      -- runs on had paused every deploy, so the server that receives
      -- recommendations directly did not exist yet. The page sends through the
      -- contact endpoint instead, marked source = 'recommendation', and this
      -- trigger files each one where it belongs: a hidden draft in the
      -- recommendations list, never a message. RETURN NULL drops the enquiry
      -- row; the endpoint still answers success.
      --
      -- The form sends the bare recommendation as the message, the position
      -- as serviceInterest and the LinkedIn profile link as utm_source — the
      -- only free fields that endpoint has.
      CREATE OR REPLACE FUNCTION rk_recommendation_from_enquiry() RETURNS trigger AS $$
      BEGIN
        INSERT INTO testimonials
          ("quoteAr","authorName","authorTitleAr","sourceUrl","displayOrder","isVisible",
           "pendingReview","submitterEmail","submittedAt")
        VALUES
          (NEW.message, NEW.name, NULLIF(NEW."serviceInterest", ''), NULLIF(NEW."utmSource", ''),
           (SELECT COALESCE(max("displayOrder"), -1) + 1 FROM testimonials),
           FALSE, TRUE, NEW.email, now());
        RETURN NULL;
      END;
      $$ LANGUAGE plpgsql;

      DROP TRIGGER IF EXISTS trg_enquiry_recommendation ON enquiries;
      CREATE TRIGGER trg_enquiry_recommendation BEFORE INSERT ON enquiries
        FOR EACH ROW WHEN (NEW.source = 'recommendation')
        EXECUTE FUNCTION rk_recommendation_from_enquiry();

      -- Any that arrived as messages before the trigger existed. The first
      -- version of the page wrote the details into the message above a blank
      -- line, under the heading «توصية للموقع»; only those get the header cut.
      INSERT INTO testimonials
        ("quoteAr","authorName","authorTitleAr","sourceUrl","displayOrder","isVisible",
         "pendingReview","submitterEmail","submittedAt")
      SELECT CASE WHEN e.message LIKE 'توصية للموقع%' AND strpos(e.message, E'\\n\\n') > 0
                  THEN substr(e.message, strpos(e.message, E'\\n\\n') + 2)
                  ELSE e.message END,
             e.name,
             NULLIF(e."serviceInterest", ''),
             COALESCE(substring(e.message from 'LinkedIn: ([^\\n]+)'), NULLIF(e."utmSource", '')),
             (SELECT COALESCE(max("displayOrder"), -1) + 1 FROM testimonials) + row_number() OVER (ORDER BY e.id),
             FALSE, TRUE, e.email, e."createdAt"
        FROM enquiries e
       WHERE e.source = 'recommendation';
      DELETE FROM enquiries WHERE source = 'recommendation';
    `,
  },

  {
    id: "019_drafts_shown_before_review_screen",
    sql: `
      -- Until the review screen shipped, the only way to put a submitted
      -- recommendation on the site was the visibility switch, which does not
      -- know about pendingReview. A row she switched on then is approved.
      UPDATE testimonials SET "pendingReview" = FALSE
       WHERE "pendingReview" AND "isVisible";
    `,
  },

  {
    id: "020_analytics_depth_and_publish_runs",
    sql: `
      -- One row per publish to the live site, so the dashboard can say when
      -- the site last changed and what is still waiting.
      CREATE TABLE IF NOT EXISTS publish_runs (
        id          SERIAL PRIMARY KEY,
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "commit"    TEXT,
        articles    INT NOT NULL DEFAULT 0,
        overrides   INT NOT NULL DEFAULT 0,
        "byUser"    INT,
        auto        BOOLEAN NOT NULL DEFAULT false
      );
      CREATE INDEX IF NOT EXISTS idx_events_visitor_ts ON events(visitor_id, ts);
      CREATE INDEX IF NOT EXISTS idx_events_type_ts ON events(type, ts);

      -- Where the visit that sent a message began (first pageview of that
      -- visit, as track.js saw it). "refHost" is '' for a direct visit and
      -- NULL when the form had no tracker to ask.
      ALTER TABLE enquiries ADD COLUMN IF NOT EXISTS "utmMedium" VARCHAR(100);
      ALTER TABLE enquiries ADD COLUMN IF NOT EXISTS "refHost"   VARCHAR(200);

      -- Internal clicks were stored as referrals from the site itself. They
      -- are not sources; the ingest now stores NULL for them.
      UPDATE events SET referrer_host = NULL
       WHERE referrer_host IN ('raheeqkanjo.com','www.raheeqkanjo.com',
                               'rak-production.up.railway.app','localhost','127.0.0.1');
    `,
  },

  {
    id: "021_site_articles_autopublish_and_deletions",
    sql: `
      -- Which article pages the public site serves right now. A full publish
      -- rewrites the set; a scheduled one adds to it. "liveAt" is when that
      -- page last went out, so an article published on its own by the
      -- scheduler is not reported as an unpublished change afterwards.
      CREATE TABLE IF NOT EXISTS site_articles (
        slug      TEXT PRIMARY KEY,
        "liveAt"  TIMESTAMPTZ NOT NULL DEFAULT now()
      );

      -- Articles whose schedule promoted them and that the scheduler still
      -- has to put on the site. Only these are published without her: an
      -- article she switches to «منشور» herself waits for her own publish.
      CREATE TABLE IF NOT EXISTS autopublish_queue (
        "articleId" INT PRIMARY KEY REFERENCES articles(id) ON DELETE CASCADE,
        "queuedAt"  TIMESTAMPTZ NOT NULL DEFAULT now()
      );

      -- A full publish moves the "last published" mark; a scheduled one only
      -- carries its own articles and must not hide the rest of her edits.
      ALTER TABLE publish_runs ADD COLUMN IF NOT EXISTS scope TEXT NOT NULL DEFAULT 'full';

      -- A deleted row leaves no "updatedAt" behind, so without this deleting
      -- a live article or resetting a page's text was never counted as
      -- waiting for a publish, and the header said the site was up to date.
      CREATE TABLE IF NOT EXISTS publish_deletions (
        id          SERIAL PRIMARY KEY,
        kind        TEXT NOT NULL,
        "deletedAt" TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS idx_publish_deletions_at ON publish_deletions("deletedAt");

      CREATE OR REPLACE FUNCTION rk_note_deletion() RETURNS trigger AS $$
      DECLARE
        last_full TIMESTAMPTZ;
        created   TIMESTAMPTZ;
      BEGIN
        IF TG_TABLE_NAME = 'articles' THEN
          -- Only a page the site actually serves has to be taken down.
          IF NOT EXISTS (SELECT 1 FROM site_articles WHERE slug = OLD.slug) THEN
            RETURN OLD;
          END IF;
        ELSE
          -- A row made and removed since the last publish never reached the site.
          SELECT max("createdAt") INTO last_full FROM publish_runs
           WHERE "commit" IS NOT NULL AND scope = 'full';
          created := NULLIF(to_jsonb(OLD)->>'createdAt', '')::timestamptz;
          IF last_full IS NOT NULL AND created IS NOT NULL AND created > last_full THEN
            RETURN OLD;
          END IF;
        END IF;
        INSERT INTO publish_deletions (kind) VALUES (TG_ARGV[0]);
        RETURN OLD;
      END;
      $$ LANGUAGE plpgsql;

      DROP TRIGGER IF EXISTS trg_articles_deleted ON articles;
      CREATE TRIGGER trg_articles_deleted AFTER DELETE ON articles
        FOR EACH ROW EXECUTE FUNCTION rk_note_deletion('articles');
      DROP TRIGGER IF EXISTS trg_page_content_deleted ON page_content;
      CREATE TRIGGER trg_page_content_deleted AFTER DELETE ON page_content
        FOR EACH ROW EXECUTE FUNCTION rk_note_deletion('pageText');
      DROP TRIGGER IF EXISTS trg_services_deleted ON services;
      CREATE TRIGGER trg_services_deleted AFTER DELETE ON services
        FOR EACH ROW EXECUTE FUNCTION rk_note_deletion('services');
      DROP TRIGGER IF EXISTS trg_process_steps_deleted ON process_steps;
      CREATE TRIGGER trg_process_steps_deleted AFTER DELETE ON process_steps
        FOR EACH ROW EXECUTE FUNCTION rk_note_deletion('steps');
      DROP TRIGGER IF EXISTS trg_seo_settings_deleted ON seo_settings;
      CREATE TRIGGER trg_seo_settings_deleted AFTER DELETE ON seo_settings
        FOR EACH ROW EXECUTE FUNCTION rk_note_deletion('seo');

      -- First guess at what is live: every article published before the last
      -- recorded publish, or every published one when none is recorded (the
      -- site was published before runs were recorded). The next publish
      -- replaces the guess with the real set.
      INSERT INTO site_articles (slug, "liveAt")
      SELECT a.slug,
             COALESCE((SELECT max("createdAt") FROM publish_runs WHERE "commit" IS NOT NULL), now())
        FROM articles a
       WHERE a.status = 'published' AND a."publishedAt" IS NOT NULL
         AND a."publishedAt" <= COALESCE(
               (SELECT max("createdAt") FROM publish_runs WHERE "commit" IS NOT NULL), now())
      ON CONFLICT (slug) DO NOTHING;
    `,
  },

  {
    id: "022_google_search_console",
    sql: `
      -- The Google Cloud service account the dashboard reads Search Console
      -- with. One row at most. The private key never leaves the server: the
      -- dashboard is only ever shown the account's email.
      CREATE TABLE IF NOT EXISTS google_link (
        id               INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
        "clientEmail"    TEXT NOT NULL,
        "privateKey"     TEXT NOT NULL,
        "privateKeyId"   TEXT,
        "projectId"      TEXT,
        -- The Search Console property it can read, once Google says it can.
        "siteUrl"        TEXT,
        "permission"     TEXT,
        -- What went wrong on the last check, as a kind the dashboard words in
        -- its own language, plus Google's own text for anything unexpected.
        "problem"        TEXT,
        "problemDetail"  TEXT,
        "connectedAt"    TIMESTAMPTZ NOT NULL DEFAULT now(),
        "connectedBy"    INT REFERENCES admin_users(id) ON DELETE SET NULL,
        "checkedAt"      TIMESTAMPTZ
      );

      -- Search Console answers, kept so opening the screen does not spend
      -- Google's daily quota. Keyed by what was asked.
      CREATE TABLE IF NOT EXISTS google_cache (
        key          TEXT PRIMARY KEY,
        payload      JSONB NOT NULL,
        "fetchedAt"  TIMESTAMPTZ NOT NULL DEFAULT now()
      );

      -- Every time the dashboard told a search engine that pages changed.
      CREATE TABLE IF NOT EXISTS search_pings (
        id          SERIAL PRIMARY KEY,
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
        engine      TEXT NOT NULL CHECK (engine IN ('google','indexnow')),
        ok          BOOLEAN NOT NULL,
        urls        INT NOT NULL DEFAULT 0,
        detail      TEXT,
        "commit"    TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_search_pings_at ON search_pings("createdAt" DESC);

      -- Notices waiting for their time. A publish commits to the branch this
      -- dashboard deploys from, so the server that published is usually
      -- replaced within minutes, and a notice kept only in its memory would
      -- go with it. Whatever is due here is sent by the next server too.
      CREATE TABLE IF NOT EXISTS search_ping_queue (
        "commit"    TEXT PRIMARY KEY,
        "dueAt"     TIMESTAMPTZ NOT NULL,
        -- Set when a server starts sending it, so two servers running side
        -- by side during a deploy never both send it.
        "claimedAt" TIMESTAMPTZ,
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now()
      );

      -- When an article's words last changed, as opposed to "updatedAt",
      -- which moves on any save (status, schedule). Google is told this date
      -- as the article's dateModified and the sitemap's lastmod, and it only
      -- trusts those dates when they are true.
      ALTER TABLE articles ADD COLUMN IF NOT EXISTS "contentUpdatedAt" TIMESTAMPTZ;
      CREATE OR REPLACE FUNCTION rk_article_content_touch() RETURNS trigger AS $$
      BEGIN
        IF NEW."titleAr"    IS DISTINCT FROM OLD."titleAr"
        OR NEW."excerptAr"  IS DISTINCT FROM OLD."excerptAr"
        OR NEW."bodyAr"     IS DISTINCT FROM OLD."bodyAr"
        OR NEW."coverImage" IS DISTINCT FROM OLD."coverImage" THEN
          NEW."contentUpdatedAt" = now();
        END IF;
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql;
      DROP TRIGGER IF EXISTS trg_articles_content_touch ON articles;
      CREATE TRIGGER trg_articles_content_touch BEFORE UPDATE ON articles
        FOR EACH ROW EXECUTE FUNCTION rk_article_content_touch();
    `,
  },

  {
    id: "023_email_notices",
    sql: `
      -- An email to her inbox whenever someone writes through the site. The
      -- dashboard cannot send mail itself (Railway closes SMTP on this plan),
      -- so a small Google Apps Script does: the dashboard posts each notice to
      -- the script's web address and the script mails it from Gmail
      -- (lib/notify.ts, scripts/notify-apps-script.gs). One row. The address
      -- is never sent back to the screen once saved.
      CREATE TABLE IF NOT EXISTS notify_settings (
        id               INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
        "hookUrl"        TEXT,
        -- Where the script said it sends when it was connected. The script
        -- decides; this is only shown.
        recipient        TEXT,
        enquiries        BOOLEAN NOT NULL DEFAULT TRUE,
        recommendations  BOOLEAN NOT NULL DEFAULT TRUE,
        subscribers      BOOLEAN NOT NULL DEFAULT TRUE,
        "connectedAt"    TIMESTAMPTZ,
        "connectedBy"    INT REFERENCES admin_users(id) ON DELETE SET NULL,
        "lastSentAt"     TIMESTAMPTZ,
        -- What went wrong last, as a kind the dashboard words in its own
        -- language, plus the script's own words.
        "lastProblem"    TEXT,
        "lastError"      TEXT,
        "lastErrorAt"    TIMESTAMPTZ
      );

      -- One row per thing that happened. What the email says is read from
      -- the thing itself when it goes out, so a message deleted as spam in
      -- the meantime is never announced.
      CREATE TABLE IF NOT EXISTS notify_queue (
        id           SERIAL PRIMARY KEY,
        kind         TEXT NOT NULL CHECK (kind IN ('enquiry','recommendation','subscriber')),
        "refId"      INT NOT NULL,
        "createdAt"  TIMESTAMPTZ NOT NULL DEFAULT now(),
        "nextAt"     TIMESTAMPTZ NOT NULL DEFAULT now(),
        -- Set while a server is sending it, so two servers side by side
        -- during a deploy never both send it.
        "claimedAt"  TIMESTAMPTZ,
        attempts     INT NOT NULL DEFAULT 0,
        "sentAt"     TIMESTAMPTZ,
        -- Still failing a day later: kept for the count, not tried again.
        "gaveUpAt"   TIMESTAMPTZ,
        "lastError"  TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_notify_queue_due
        ON notify_queue("nextAt") WHERE "sentAt" IS NULL AND "gaveUpAt" IS NULL;

      -- Queued by the database itself, so every way in is covered: the
      -- contact form, the recommendation page (which may arrive through the
      -- contact endpoint, see 018) and the blog's subscribe form. Nothing is
      -- queued while no script is connected or while that kind is switched
      -- off, so connecting later never sends a backlog of old news.
      CREATE OR REPLACE FUNCTION rk_notify_enqueue() RETURNS trigger AS $$
      BEGIN
        IF EXISTS (
          SELECT 1 FROM notify_settings s
           WHERE s."hookUrl" IS NOT NULL
             AND CASE TG_ARGV[0]
                   WHEN 'enquiry' THEN s.enquiries
                   WHEN 'recommendation' THEN s.recommendations
                   WHEN 'subscriber' THEN s.subscribers
                   ELSE FALSE
                 END
        ) THEN
          INSERT INTO notify_queue (kind, "refId") VALUES (TG_ARGV[0], NEW.id);
        END IF;
        RETURN NULL;
      END;
      $$ LANGUAGE plpgsql;

      -- A message sent just now. One brought in from the file the site used
      -- before the database (publish.importLegacy) keeps its old date.
      DROP TRIGGER IF EXISTS trg_notify_enquiry ON enquiries;
      CREATE TRIGGER trg_notify_enquiry AFTER INSERT ON enquiries
        FOR EACH ROW WHEN (NEW."createdAt" > now() - interval '1 hour')
        EXECUTE FUNCTION rk_notify_enqueue('enquiry');

      -- Only what someone else sent and is waiting for her, never her own.
      DROP TRIGGER IF EXISTS trg_notify_recommendation ON testimonials;
      CREATE TRIGGER trg_notify_recommendation AFTER INSERT ON testimonials
        FOR EACH ROW WHEN (NEW."pendingReview")
        EXECUTE FUNCTION rk_notify_enqueue('recommendation');
      -- Sending it again replaces the one still waiting (app/api/recommend).
      DROP TRIGGER IF EXISTS trg_notify_recommendation_again ON testimonials;
      CREATE TRIGGER trg_notify_recommendation_again AFTER UPDATE OF "submittedAt" ON testimonials
        FOR EACH ROW WHEN (NEW."pendingReview" AND NEW."submittedAt" IS DISTINCT FROM OLD."submittedAt")
        EXECUTE FUNCTION rk_notify_enqueue('recommendation');

      -- A signup through the blog's form. Someone already on the list who
      -- signs up again is an UPDATE, and stays quiet.
      DROP TRIGGER IF EXISTS trg_notify_subscriber ON newsletter_subscribers;
      CREATE TRIGGER trg_notify_subscriber AFTER INSERT ON newsletter_subscribers
        FOR EACH ROW WHEN (NEW.source = 'blog-subscribe')
        EXECUTE FUNCTION rk_notify_enqueue('subscriber');
    `,
  },
];
