/* Raheeq site analytics — tiny, privacy-light, no cookies-for-tracking-networks.
   Sends pageviews, reading time, CTA clicks and form results to the admin's
   ingest endpoint. public/track.js and docs/track.js must stay identical. */
(function () {
  var ENDPOINT = "https://rak-production.up.railway.app/api/track";
  try {
    if (location.pathname.indexOf("/admin") === 0) return; // never track the admin

    var qs = new URLSearchParams(location.search);
    var SELF = /(^|\.)(raheeqkanjo\.com|rak-production\.up\.railway\.app|localhost|127\.0\.0\.1)$/i;

    // Storage can throw (blocked site data, some private windows). Fall back to
    // memory so the page still counts once instead of not at all.
    var mem = {};
    function get(k) {
      try {
        return localStorage.getItem(k);
      } catch (e) {
        return mem[k] == null ? null : mem[k];
      }
    }
    function set(k, v) {
      try {
        if (v == null) localStorage.removeItem(k);
        else localStorage.setItem(k, v);
      } catch (e) {
        mem[k] = v;
      }
    }

    /* Owner opt-out: opening any page with ?rk_ignore=1 stops counting this
       browser, ?rk_ignore=0 starts again. */
    if (qs.get("rk_ignore") === "1") set("rk_ignore", "1");
    if (qs.get("rk_ignore") === "0") set("rk_ignore", null);
    function ignored() {
      return get("rk_ignore") === "1" || navigator.webdriver === true;
    }

    function rid() {
      return Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
    }
    function hostOf(url) {
      try {
        return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
      } catch (e) {
        return "";
      }
    }

    // long-lived visitor id
    var vid = get("rk_vid");
    if (!vid) {
      vid = rid();
      set("rk_vid", vid);
    }

    /* Session: shared by every tab of this browser, and it ends after 30
       minutes with no activity at all (not 30 minutes after the last page
       load), so a long read in one tab does not split the visit. */
    var IDLE = 30 * 60 * 1000;
    function session() {
      var now = Date.now();
      var sid = get("rk_sid");
      var last = +get("rk_sid_t") || 0;
      if (!sid || now - last > IDLE) {
        sid = rid();
        set("rk_sid", sid);
      }
      set("rk_sid_t", String(now));
      return sid;
    }
    var lastTouch = 0;
    function touch() {
      var now = Date.now();
      if (now - lastTouch < 15000) return; // at most one write per 15s
      lastTouch = now;
      var last = +get("rk_sid_t") || 0;
      if (get("rk_sid") && now - last <= IDLE) set("rk_sid_t", String(now));
    }

    function send(body, sid) {
      if (ignored()) return;
      if (sid) {
        // the page's own visit: keep it alive, but never move it to a new one
        if (get("rk_sid") === sid) set("rk_sid_t", String(Date.now()));
      } else sid = session();
      body.sid = sid;
      body.vid = vid;
      var json = JSON.stringify(body);
      /* text/plain is a CORS-safelisted type, so the beacon goes out as one
         simple POST. application/json would need a preflight, which a beacon
         cannot pass here and which Safari and Firefox then drop silently. */
      try {
        var blob = new Blob([json], { type: "text/plain;charset=UTF-8" });
        if (navigator.sendBeacon && navigator.sendBeacon(ENDPOINT, blob)) return;
      } catch (e) {}
      try {
        fetch(ENDPOINT, {
          method: "POST",
          headers: { "Content-Type": "text/plain;charset=UTF-8" },
          body: json,
          keepalive: true,
          credentials: "omit",
        }).catch(function () {});
      } catch (e) {}
    }

    /* ------------------------------------------------------------ the page */

    var pageSid = "";
    var visibleMs = 0;
    var shownAt = 0;
    var maxScroll = 0;
    /* One id per page view. Every time the page is hidden (another tab, the
       phone's home screen, closing it) the running totals go out under this
       id, and the server keeps one row per id with the latest totals. Sending
       only on the first hide cut a read short at the first look at WhatsApp. */
    var pv = "";
    var sentSecs = -1;
    var sentScroll = -1;

    function scrollPct() {
      var d = document.documentElement;
      var h = Math.max(d.scrollHeight, document.body ? document.body.scrollHeight : 0);
      if (!h) return 100;
      return Math.min(100, Math.round(((window.scrollY || d.scrollTop || 0) + window.innerHeight) / h * 100));
    }

    function pageview() {
      pageSid = session();
      var ref = document.referrer || "";
      var refHost = hostOf(ref);
      if (SELF.test(refHost)) ref = ""; // an internal click is not a source
      var src = {
        utm_source: qs.get("utm_source") || "",
        utm_medium: qs.get("utm_medium") || "",
        utm_campaign: qs.get("utm_campaign") || "",
      };
      /* Where this visit started, kept so a message or a signup later in the
         same visit can say which source brought it. */
      var prev;
      try {
        prev = JSON.parse(get("rk_src") || "null");
      } catch (e) {
        prev = null;
      }
      if (!prev || prev.sid !== pageSid) {
        set(
          "rk_src",
          JSON.stringify({
            sid: pageSid,
            utm_source: src.utm_source,
            utm_medium: src.utm_medium,
            utm_campaign: src.utm_campaign,
            ref: ref ? refHost : "",
          })
        );
      }
      visibleMs = 0;
      shownAt = document.visibilityState === "visible" ? Date.now() : 0;
      maxScroll = scrollPct();
      pv = Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
      sentSecs = -1;
      sentScroll = -1;
      send(
        {
          type: "pageview",
          path: location.pathname,
          referrer: ref,
          utm_source: src.utm_source,
          utm_medium: src.utm_medium,
          utm_campaign: src.utm_campaign,
        },
        pageSid
      );
    }

    function leave() {
      if (!pv) return;
      if (shownAt) {
        visibleMs += Date.now() - shownAt;
        shownAt = 0;
      }
      var secs = Math.round(visibleMs / 1000);
      var scroll = Math.max(0, Math.min(100, maxScroll));
      if (secs === sentSecs && scroll === sentScroll) return; // nothing new
      sentSecs = secs;
      sentScroll = scroll;
      send(
        {
          type: "leave",
          path: location.pathname,
          duration: secs,
          data: { scroll: scroll, pv: pv },
        },
        pageSid
      );
    }

    var ticking = false;
    window.addEventListener(
      "scroll",
      function () {
        touch();
        if (ticking) return;
        ticking = true;
        requestAnimationFrame(function () {
          ticking = false;
          var p = scrollPct();
          if (p > maxScroll) maxScroll = p;
        });
      },
      { passive: true }
    );
    ["keydown", "pointerdown"].forEach(function (t) {
      document.addEventListener(t, touch, { passive: true, capture: true });
    });
    document.addEventListener("visibilitychange", function () {
      if (document.visibilityState === "hidden") leave();
      else if (pv && !shownAt) shownAt = Date.now();
    });
    window.addEventListener("pagehide", leave);
    // Back/forward cache: the page comes back without reloading the script.
    window.addEventListener("pageshow", function (e) {
      if (e.persisted) pageview();
    });

    // A prerendered page that is never opened is not a visit.
    if (document.prerendering) {
      document.addEventListener("prerenderingchange", pageview, { once: true });
    } else {
      pageview();
    }

    /* ----------------------------------------------------------- the clicks */

    function ctaName(el) {
      var cta = el.getAttribute("data-cta");
      if (cta) return cta.slice(0, 60);
      var href = el.getAttribute("href") || "";
      if (/^mailto:/i.test(href)) return "email";
      if (/^tel:/i.test(href)) return "phone";
      if (/wa\.me|whatsapp/i.test(href)) return "whatsapp";
      if (/linkedin\.com/i.test(href)) return "linkedin";
      var u;
      try {
        u = new URL(href, location.href);
      } catch (e) {
        return "cta";
      }
      if (u.host === location.host || SELF.test(u.hostname)) {
        if (u.pathname.indexOf("/contact") === 0) return "go_contact";
        return "cta:" + u.pathname.slice(0, 60);
      }
      return "cta";
    }

    document.addEventListener(
      "click",
      function (e) {
        var el =
          e.target && e.target.closest
            ? e.target.closest(
                "[data-cta],a.nav-cta,a.btn-gold,a.btn,a[href^='mailto'],a[href^='tel:'],a[href*='wa.me'],a[href*='whatsapp'],a[href*='linkedin.com']"
              )
            : null;
        if (!el) return;
        send({ type: "event", event_name: ctaName(el), path: location.pathname });
      },
      true
    );

    /* For the site's own forms: report a result only once the server has
       accepted it, and read where this visit came from. */
    window.rkTrack = function (name, data) {
      if (!name) return;
      send({ type: "event", event_name: String(name).slice(0, 80), path: location.pathname, data: data || undefined });
    };
    window.rkSource = function () {
      try {
        var s = JSON.parse(get("rk_src") || "{}") || {};
        return {
          utm_source: s.utm_source || "",
          utm_medium: s.utm_medium || "",
          utm_campaign: s.utm_campaign || "",
          ref: s.ref || "",
        };
      } catch (e) {
        return {};
      }
    };
  } catch (e) {}

  /* Runtime errors on the live site, so a page that breaks for visitors shows
     up in the dashboard instead of only in someone's console. Capped at three
     reports per page load: one broken handler in a loop would otherwise
     hammer the endpoint from every visitor at once. */
  try {
    var ERR_ENDPOINT = ENDPOINT.replace(/\/api\/track$/, "/api/error");
    var errCount = 0;
    var report = function (message, stack) {
      if (errCount >= 3 || !message) return;
      errCount++;
      try {
        fetch(ERR_ENDPOINT, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            message: String(message).slice(0, 2000),
            stack: stack ? String(stack).slice(0, 4000) : undefined,
            path: location.pathname,
          }),
          keepalive: true,
        }).catch(function () {});
      } catch (e) {}
    };
    window.addEventListener("error", function (e) {
      report(e.message, e.error && e.error.stack);
    });
    window.addEventListener("unhandledrejection", function (e) {
      var r = e.reason;
      report(r && r.message ? r.message : String(r), r && r.stack);
    });
  } catch (e) {}
})();
