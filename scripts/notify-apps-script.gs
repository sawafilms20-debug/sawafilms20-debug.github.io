/* Email alerts for the raheeqkanjo.com dashboard.

   A Google Apps Script web app. The dashboard (lib/notify.ts) posts plain
   fields to it whenever someone writes through the site, and this script
   writes the email from them and sends it from the Gmail account that owns
   the script, to the one inbox below. It never takes an address, a subject or
   HTML from the request, so anyone who learns the web app's address can at
   most make it announce a message that does not exist, and no more than
   MAX_PER_HOUR times an hour.

   Setting it up again (Google account that will send the emails):
   1. script.google.com → New project. Paste this file over the editor's
      contents and save.
   2. Deploy → New deployment → type "Web app".
      Execute as: Me. Who has access: Anyone. Deploy, and allow the
      permission it asks for (sending email as you).
   3. Copy the web app address (it ends in /exec) and paste it into the
      dashboard: Site settings → Email alerts.
   To send to another inbox, change TO below, then Deploy → Manage
   deployments → edit → Version: New version. The address stays the same. */

var TO = 'raheeqkanjo@gmail.com';
var DASHBOARD = 'https://rak-production.up.railway.app/admin';
var SENDER_NAME = 'موقع رحيق كنجو';
var TIME_ZONE = 'Asia/Damascus';
var MAX_PER_HOUR = 30;
var MAX_ITEMS = 20;

var KINDS = {
  enquiry: {
    label: 'رسالة جديدة من الموقع',
    subject: 'رسالة جديدة من ',
    link: '#messages',
    button: 'افتحي الرسائل في اللوحة',
    topic: 'الخدمة',
    replyHint: 'للرد اضغطي «رد»: يصل ردّك إلى المرسِل مباشرة.'
  },
  recommendation: {
    label: 'توصية جديدة تنتظر مراجعتك',
    subject: 'توصية جديدة من ',
    link: '#testimonials',
    button: 'راجعي التوصية في اللوحة',
    topic: 'الصفة',
    replyHint: 'لا تظهر على الموقع قبل أن توافقي عليها في اللوحة.'
  },
  subscriber: {
    label: 'مشترك جديد في النشرة',
    subject: 'مشترك جديد في النشرة: ',
    link: '#subscribers',
    button: 'افتحي قائمة المشتركين',
    topic: '',
    replyHint: ''
  }
};

function doPost(e) {
  try {
    var body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    if (!body || body.v !== 1) return reply_({ ok: false, error: 'unknown request' });

    // The dashboard asks this when the address is pasted in. Sends nothing.
    if (body.ping === true) return reply_({ ok: true, to: TO });

    if (MailApp.getRemainingDailyQuota() < 1) return reply_({ ok: false, error: 'Gmail daily sending limit reached' });
    if (!underHourlyLimit_()) return reply_({ ok: false, error: 'hourly limit reached' });

    if (body.test === true) {
      sendTest_();
      return reply_({ ok: true, to: TO });
    }

    var items = (Array.isArray(body.items) ? body.items : []).slice(0, MAX_ITEMS).map(clean_).filter(Boolean);
    if (!items.length) return reply_({ ok: false, error: 'nothing to send' });
    if (items.length === 1) sendOne_(items[0]);
    else sendDigest_(items);
    return reply_({ ok: true, to: TO });
  } catch (err) {
    return reply_({ ok: false, error: String((err && err.message) || err).slice(0, 200) });
  }
}

function reply_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/** Counts sends per clock hour; a request past the limit is refused. */
function underHourlyLimit_() {
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var cache = CacheService.getScriptCache();
    var key = 'sent-' + Math.floor(Date.now() / 3600000);
    var n = Number(cache.get(key) || 0);
    if (n >= MAX_PER_HOUR) return false;
    cache.put(key, String(n + 1), 3700);
    return true;
  } finally {
    lock.releaseLock();
  }
}

/* ------------------------------------------------------------ the fields */

function text_(v, max) {
  if (typeof v !== 'string') return '';
  return v.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, max);
}

function email_(v) {
  var s = text_(v, 254);
  return /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]{2,}$/.test(s) ? s : '';
}

function clean_(it) {
  if (!it || typeof it !== 'object' || !KINDS[it.kind]) return null;
  var at = new Date(typeof it.at === 'string' ? it.at : '');
  return {
    kind: it.kind,
    name: text_(it.name, 200) || '—',
    email: email_(it.email),
    phone: text_(it.phone, 50),
    topic: text_(it.topic, 200),
    text: text_(it.text, 4000),
    at: isNaN(at.getTime()) ? new Date() : at
  };
}

function esc_(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** One line for a subject: no line breaks, not too long. */
function subject_(s) {
  s = String(s).replace(/\s+/g, ' ').trim();
  return s.length > 110 ? s.slice(0, 109) + '…' : s;
}

function when_(d) {
  return Utilities.formatDate(d, TIME_ZONE, 'yyyy-MM-dd HH:mm');
}

/* --------------------------------------------------------------- the html */

var INK = '#2b2622';
var MUTED = '#7d7166';
var LINE = '#ebe3d6';
var SOFT = '#faf6ef';
var GOLD = '#8a6a2f';

function page_(inner) {
  return (
    '<div dir="rtl" style="font-family:Tahoma,Arial,sans-serif;font-size:15px;line-height:1.9;color:' + INK +
    ';max-width:560px;margin:0 0 0 auto;text-align:right">' + inner +
    '<p style="margin:26px 0 0;padding-top:12px;border-top:1px solid ' + LINE + ';font-size:12px;color:' + MUTED + '">' +
    'وصلك هذا البريد لأن تنبيهات البريد مفعّلة في لوحة الموقع. ' +
    '<a href="' + DASHBOARD + '#settings" style="color:' + MUTED + '">إيقافها أو اختيار ما يصلك</a>' +
    '</p></div>'
  );
}

function button_(href, label) {
  return (
    '<p style="margin:20px 0 0"><a href="' + esc_(href) + '" style="display:inline-block;background:' + GOLD +
    ';color:#fffdf8;text-decoration:none;font-weight:bold;padding:10px 18px;border-radius:10px">' + esc_(label) + '</a></p>'
  );
}

function rows_(it, who) {
  var k = KINDS[it.kind];
  var out = [];
  if (it.email && it.email !== who) {
    out.push(['البريد', '<a dir="ltr" href="mailto:' + esc_(it.email) + '" style="color:' + GOLD + '">' + esc_(it.email) + '</a>']);
  }
  if (it.phone) out.push(['الهاتف', '<span dir="ltr">' + esc_(it.phone) + '</span>']);
  if (it.topic && k.topic) out.push([k.topic, esc_(it.topic)]);
  out.push(['الوقت', '<span dir="ltr">' + esc_(when_(it.at)) + '</span>']);
  return (
    '<table role="presentation" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:0 0 14px;font-size:14px">' +
    out
      .map(function (r) {
        return (
          '<tr><td style="padding:3px 0 3px 18px;color:' + MUTED + ';white-space:nowrap;vertical-align:top">' + r[0] +
          '</td><td style="padding:3px 0">' + r[1] + '</td></tr>'
        );
      })
      .join('') +
    '</table>'
  );
}

function quote_(s) {
  return (
    '<div dir="auto" style="white-space:pre-wrap;background:' + SOFT + ';border:1px solid ' + LINE +
    ';border-radius:12px;padding:12px 14px;text-align:start">' + esc_(s) + '</div>'
  );
}

/* ------------------------------------------------------------- the emails */

function send_(subject, html, plain, replyTo) {
  var mail = { to: TO, subject: subject_(subject), htmlBody: html, body: plain, name: SENDER_NAME };
  if (replyTo) mail.replyTo = replyTo;
  MailApp.sendEmail(mail);
}

function sendOne_(it) {
  var k = KINDS[it.kind];
  var who = it.kind === 'subscriber' ? it.email || it.name : it.name;
  var html = page_(
    '<p style="margin:0;color:' + MUTED + ';font-size:13px">' + esc_(k.label) + '</p>' +
    '<h2 style="margin:2px 0 14px;font-size:20px;color:' + INK + '">' + esc_(who) + '</h2>' +
    rows_(it, who) +
    (it.text ? quote_(it.text) : '') +
    button_(DASHBOARD + k.link, k.button) +
    (k.replyHint ? '<p style="margin:12px 0 0;font-size:13px;color:' + MUTED + '">' + esc_(k.replyHint) + '</p>' : '')
  );
  var plain = [
    k.label,
    who,
    it.email && it.email !== who ? 'البريد: ' + it.email : '',
    it.phone ? 'الهاتف: ' + it.phone : '',
    it.topic && k.topic ? k.topic + ': ' + it.topic : '',
    'الوقت: ' + when_(it.at),
    it.text ? '\n' + it.text + '\n' : '',
    k.button + ': ' + DASHBOARD + k.link
  ]
    .filter(Boolean)
    .join('\n');
  // Replying answers the person who wrote, not the script's own account.
  var replyTo = it.kind === 'subscriber' ? '' : it.email;
  send_(k.subject + who, html, plain, replyTo);
}

/** «4 تنبيهات جديدة» up to ten, «11 تنبيهًا جديدًا» from eleven. */
function many_(n) {
  return n <= 10 ? n + ' تنبيهات جديدة من الموقع' : n + ' تنبيهًا جديدًا من الموقع';
}

/** Several at once (after the script was unreachable for a while): one
 *  email listing them all instead of a burst. */
function sendDigest_(items) {
  var title = many_(items.length);
  var html =
    '<h2 style="margin:0 0 14px;font-size:20px;color:' + INK + '">' + title + '</h2>' +
    items
      .map(function (it) {
        var k = KINDS[it.kind];
        var who = it.kind === 'subscriber' ? it.email || it.name : it.name;
        var excerpt = it.text.length > 400 ? it.text.slice(0, 400) + '…' : it.text;
        return (
          '<div style="margin:0 0 14px;padding:0 0 14px;border-bottom:1px solid ' + LINE + '">' +
          '<p style="margin:0;color:' + MUTED + ';font-size:13px">' + esc_(k.label) + ' · <span dir="ltr">' + esc_(when_(it.at)) + '</span></p>' +
          '<p style="margin:2px 0 6px;font-weight:bold">' + esc_(who) +
          (it.email && it.kind !== 'subscriber'
            ? ' · <a dir="ltr" href="mailto:' + esc_(it.email) + '" style="color:' + GOLD + ';font-weight:normal">' + esc_(it.email) + '</a>'
            : '') +
          '</p>' +
          (excerpt ? quote_(excerpt) : '') +
          '</div>'
        );
      })
      .join('') +
    button_(DASHBOARD, 'افتحي اللوحة');
  var plain =
    title + '\n\n' +
    items
      .map(function (it) {
        var k = KINDS[it.kind];
        return [k.label + ' · ' + when_(it.at), it.kind === 'subscriber' ? it.email || it.name : it.name, it.email, it.text]
          .filter(Boolean)
          .join('\n');
      })
      .join('\n\n') +
    '\n\n' + DASHBOARD;
  send_(title, page_(html), plain, '');
}

function sendTest_() {
  var html = page_(
    '<h2 style="margin:0 0 10px;font-size:20px;color:' + INK + '">رسالة تجريبية</h2>' +
    '<p style="margin:0">تنبيهات البريد تعمل. سيصلك بريد مثل هذا كلما كتب لك أحد من الموقع: رسالة، أو توصية، أو اشتراك في النشرة.</p>' +
    button_(DASHBOARD + '#settings', 'افتحي إعدادات التنبيهات')
  );
  var plain =
    'رسالة تجريبية\n\nتنبيهات البريد تعمل. سيصلك بريد مثل هذا كلما كتب لك أحد من الموقع: رسالة، أو توصية، أو اشتراك في النشرة.\n\n' +
    DASHBOARD + '#settings';
  send_('رسالة تجريبية من لوحة الموقع', html, plain, '');
}
