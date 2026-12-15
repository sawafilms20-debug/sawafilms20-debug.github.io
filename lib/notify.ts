import { dbq, hasDb, one } from "@/lib/db";
import { isValidEmail } from "@/lib/email";
import { recordError } from "@/lib/errorLog";

/* Email alerts: someone sends a message, a recommendation or a newsletter
   signup through the site, and an email about it reaches her inbox.

   The dashboard does not send mail itself. Railway closes outgoing SMTP on
   this plan, and a mail service would mean a secret key pasted into it. A
   small Google Apps Script in the site's Google account sends instead
   (scripts/notify-apps-script.gs): the dashboard posts plain fields to the
   script's web address, and the script writes the email from them and sends
   it from Gmail to the one inbox written into it. The script never takes an
   address, a subject or HTML from the request, so whoever learns its address
   can at most make it announce a message that does not exist.

   Database triggers queue a row for each new thing (migration 023). It is sent
   straight after it is written (kickNotices) and retried by the scheduler. */

export type NoticeKind = "enquiry" | "recommendation" | "subscriber";

/** A deployed Apps Script web app and nothing else. The server posts to
 *  whatever is saved here, so anything looser would let a saved address aim
 *  it at a host of someone's choosing. */
const HOOK_RE = /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]{20,200}\/exec$/;
export const isHookUrl = (url: string): boolean => HOOK_RE.test(url);

/** Why the script could not be used, as a kind the screen words in its own
 *  language; the message carries the script's own words when it gave any. */
export type HookProblem = "unreachable" | "not_script" | "refused";

export class HookError extends Error {
  kind: HookProblem;
  constructor(kind: HookProblem, detail: string) {
    super(detail);
    this.kind = kind;
  }
}

const HOOK_TIMEOUT_MS = 20_000;

/** One call to the script. `ping` asks where it sends and sends nothing;
 *  `test` sends a test email; `items` sends one email about them. */
export async function callHook(
  url: string,
  body: { ping: true } | { test: true } | { items: NoticeItem[] }
): Promise<{ to: string | null }> {
  if (!isHookUrl(url)) throw new HookError("not_script", "not a Google Apps Script web app address");
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ v: 1, ...body }),
      redirect: "follow",
      signal: AbortSignal.timeout(HOOK_TIMEOUT_MS),
    });
  } catch (e) {
    const timedOut = e instanceof Error && e.name === "TimeoutError";
    throw new HookError(
      "unreachable",
      timedOut ? "no answer within 20 seconds" : e instanceof Error ? e.message : String(e)
    );
  }
  const text = await res.text().catch(() => "");
  let answer: { ok?: unknown; error?: unknown; to?: unknown } | null = null;
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed && typeof parsed === "object") answer = parsed;
  } catch {
    /* A web page instead: Google's sign-in when the script is not open to
       "Anyone", or Google's error page when its permission was withdrawn. */
  }
  if (!answer) throw new HookError("not_script", `HTTP ${res.status}, a web page instead of the script's answer`);
  if (answer.ok !== true) {
    throw new HookError("refused", typeof answer.error === "string" ? answer.error.slice(0, 300) : "no reason given");
  }
  return { to: typeof answer.to === "string" ? answer.to : null };
}

/* -------------------------------------------------------------- settings */

type SettingsRow = {
  hookUrl: string | null;
  recipient: string | null;
  enquiries: boolean;
  recommendations: boolean;
  subscribers: boolean;
  connectedAt: Date | string | null;
  lastSentAt: Date | string | null;
  lastProblem: HookProblem | null;
  lastError: string | null;
  lastErrorAt: Date | string | null;
};

async function getSettings(): Promise<SettingsRow | null> {
  return one<SettingsRow>(
    `SELECT "hookUrl", recipient, enquiries, recommendations, subscribers, "connectedAt",
            "lastSentAt", "lastProblem", "lastError", "lastErrorAt"
       FROM notify_settings WHERE id = 1`
  );
}

const iso = (v: Date | string | null | undefined): string | null =>
  v ? new Date(v).toISOString() : null;

/** Asks the script where it sends, and saves it only if it answers. */
export async function connectHook(url: string, adminId: number | null): Promise<void> {
  const { to } = await callHook(url, { ping: true });
  if (!to || !isValidEmail(to)) throw new HookError("refused", "the script did not say which inbox it sends to");
  await dbq(
    `INSERT INTO notify_settings (id, "hookUrl", recipient, "connectedAt", "connectedBy")
     VALUES (1, $1, $2, now(), $3)
     ON CONFLICT (id) DO UPDATE
       SET "hookUrl" = EXCLUDED."hookUrl", recipient = EXCLUDED.recipient,
           "connectedAt" = now(), "connectedBy" = EXCLUDED."connectedBy",
           "lastProblem" = NULL, "lastError" = NULL, "lastErrorAt" = NULL`,
    [url, to, adminId]
  );
}

/** Which kinds send an email. What is already waiting for a kind switched
 *  off is dropped: it would arrive after she said no. */
export async function saveKinds(k: Record<NoticeKind, boolean>): Promise<void> {
  await dbq(
    `INSERT INTO notify_settings (id, enquiries, recommendations, subscribers) VALUES (1, $1, $2, $3)
     ON CONFLICT (id) DO UPDATE SET enquiries = $1, recommendations = $2, subscribers = $3`,
    [k.enquiry, k.recommendation, k.subscriber]
  );
  const on = (Object.keys(k) as NoticeKind[]).filter((kind) => k[kind]);
  await dbq(
    `DELETE FROM notify_queue WHERE "sentAt" IS NULL AND "gaveUpAt" IS NULL AND NOT (kind = ANY($1::text[]))`,
    [on]
  );
}

/** Forgets the script, and with it whatever was still waiting to go. */
export async function removeHook(): Promise<void> {
  await dbq(
    `UPDATE notify_settings
        SET "hookUrl" = NULL, recipient = NULL, "connectedAt" = NULL, "connectedBy" = NULL,
            "lastProblem" = NULL, "lastError" = NULL, "lastErrorAt" = NULL
      WHERE id = 1`
  );
  await dbq(`DELETE FROM notify_queue WHERE "sentAt" IS NULL`);
}

async function noteSent(): Promise<void> {
  await dbq(
    `UPDATE notify_settings
        SET "lastSentAt" = now(), "lastProblem" = NULL, "lastError" = NULL, "lastErrorAt" = NULL
      WHERE id = 1`
  );
}

async function noteFailure(e: unknown): Promise<HookError> {
  const err =
    e instanceof HookError ? e : new HookError("unreachable", e instanceof Error ? e.message : String(e));
  await dbq(
    `UPDATE notify_settings SET "lastProblem" = $1, "lastError" = $2, "lastErrorAt" = now() WHERE id = 1`,
    [err.kind, err.message.slice(0, 300)]
  );
  return err;
}

/** A test email, so she sees one arrive. */
export async function sendTest(): Promise<void> {
  const s = await getSettings();
  if (!s?.hookUrl) throw new HookError("not_script", "no script is connected");
  try {
    await callHook(s.hookUrl, { test: true });
  } catch (e) {
    throw await noteFailure(e);
  }
  await noteSent();
}

export async function noticeStatus() {
  const s = await getSettings();
  const c = await one<{ waiting: string | number; failed: string | number; sent_week: string | number }>(
    `SELECT count(*) FILTER (WHERE "sentAt" IS NULL AND "gaveUpAt" IS NULL) AS waiting,
            count(*) FILTER (WHERE "gaveUpAt" > now() - interval '7 days') AS failed,
            count(*) FILTER (WHERE "sentAt" > now() - interval '7 days') AS sent_week
       FROM notify_queue`
  );
  const connected = !!s?.hookUrl;
  return {
    connected,
    // Never the script's address: only the inbox it said it sends to.
    recipient: connected ? (s?.recipient ?? null) : null,
    kinds: {
      enquiry: s?.enquiries ?? true,
      recommendation: s?.recommendations ?? true,
      subscriber: s?.subscribers ?? true,
    } satisfies Record<NoticeKind, boolean>,
    connectedAt: iso(s?.connectedAt),
    lastSentAt: iso(s?.lastSentAt),
    lastProblem: s?.lastProblem ?? null,
    lastError: s?.lastError ?? null,
    lastErrorAt: iso(s?.lastErrorAt),
    waiting: Number(c?.waiting ?? 0),
    failed: Number(c?.failed ?? 0),
    sentWeek: Number(c?.sent_week ?? 0),
  };
}

export type NoticeStatus = Awaited<ReturnType<typeof noticeStatus>>;

/* ---------------------------------------------------------------- sending */

/** What the script is told about one new thing. Plain fields only. */
export type NoticeItem = {
  kind: NoticeKind;
  name: string;
  email: string | null;
  phone: string | null;
  /** The service a message asks about, or a recommender's position. */
  topic: string | null;
  text: string | null;
  at: string;
};

type Due = { id: number; kind: NoticeKind; refId: number };

/** At most this many per run; the rest wait for the next. */
const BATCH = 20;
/** Up to this many go out as separate emails. More at once (a backlog after
 *  the script was down) go as one email listing them all. */
const ONE_BY_ONE = 3;

const clip = (v: unknown, n: number): string | null =>
  typeof v === "string" && v.trim() ? v.trim().slice(0, n) : null;

/** The queued rows as the script will see them, keyed by queue id. Rows whose
 *  thing is gone (deleted as spam, a recommendation already dealt with) or
 *  whose kind is now switched off are left out, as is a second row about the
 *  same thing (a recommendation sent twice). */
async function loadItems(due: Due[], s: SettingsRow): Promise<Map<number, NoticeItem>> {
  const ids = (k: NoticeKind) => due.filter((d) => d.kind === k).map((d) => d.refId);
  const found = new Map<string, NoticeItem>();

  if (s.enquiries && ids("enquiry").length) {
    const rows = await dbq<{
      id: number; name: string; email: string; phone: string | null;
      serviceInterest: string | null; message: string; createdAt: Date | string;
    }>(
      `SELECT id, name, email, phone, "serviceInterest", message, "createdAt"
         FROM enquiries WHERE id = ANY($1::int[])`,
      [ids("enquiry")]
    );
    for (const r of rows) {
      found.set(`enquiry:${r.id}`, {
        kind: "enquiry",
        name: clip(r.name, 200) ?? "—",
        email: clip(r.email, 320),
        phone: clip(r.phone, 50),
        topic: clip(r.serviceInterest, 200),
        text: clip(r.message, 4000),
        at: iso(r.createdAt) ?? new Date().toISOString(),
      });
    }
  }

  if (s.recommendations && ids("recommendation").length) {
    const rows = await dbq<{
      id: number; authorName: string; submitterEmail: string | null;
      authorTitleAr: string | null; quoteAr: string; submittedAt: Date | string | null;
    }>(
      `SELECT id, "authorName", "submitterEmail", "authorTitleAr", "quoteAr", "submittedAt"
         FROM testimonials WHERE id = ANY($1::int[]) AND "pendingReview"`,
      [ids("recommendation")]
    );
    for (const r of rows) {
      found.set(`recommendation:${r.id}`, {
        kind: "recommendation",
        name: clip(r.authorName, 200) ?? "—",
        email: clip(r.submitterEmail, 320),
        phone: null,
        topic: clip(r.authorTitleAr, 200),
        text: clip(r.quoteAr, 4000),
        at: iso(r.submittedAt) ?? new Date().toISOString(),
      });
    }
  }

  if (s.subscribers && ids("subscriber").length) {
    const rows = await dbq<{ id: number; name: string | null; email: string; createdAt: Date | string }>(
      `SELECT id, name, email, "createdAt"
         FROM newsletter_subscribers WHERE id = ANY($1::int[]) AND "isActive"`,
      [ids("subscriber")]
    );
    for (const r of rows) {
      found.set(`subscriber:${r.id}`, {
        kind: "subscriber",
        name: clip(r.name, 200) ?? clip(r.email, 320) ?? "—",
        email: clip(r.email, 320),
        phone: null,
        topic: null,
        text: null,
        at: iso(r.createdAt) ?? new Date().toISOString(),
      });
    }
  }

  const out = new Map<number, NoticeItem>();
  const seen = new Set<string>();
  for (const d of due) {
    const key = `${d.kind}:${d.refId}`;
    const item = found.get(key);
    if (!item || seen.has(key)) continue;
    seen.add(key);
    out.set(d.id, item);
  }
  return out;
}

/** Sends what is due and returns how many things it announced. A notice is
 *  claimed before it is sent, so two servers side by side during a deploy
 *  never both send it; a claim older than two minutes belongs to a server
 *  that died mid-send and is taken over. A failed send is tried again after
 *  2, 5, 15, 30, 60 minutes, then every two hours, and dropped after a day. */
export async function flushNotices(): Promise<number> {
  if (!hasDb()) return 0;
  const s = await getSettings();
  // Nothing is queued while no script is connected (see the trigger).
  if (!s?.hookUrl) return 0;

  const due = await dbq<Due>(
    `UPDATE notify_queue SET "claimedAt" = now()
      WHERE id IN (
        SELECT id FROM notify_queue
         WHERE "sentAt" IS NULL AND "gaveUpAt" IS NULL AND "nextAt" <= now()
           AND ("claimedAt" IS NULL OR "claimedAt" < now() - interval '2 minutes')
         ORDER BY id
         LIMIT ${BATCH}
         FOR UPDATE SKIP LOCKED)
      RETURNING id, kind, "refId"`
  );
  if (!due.length) return 0;
  due.sort((a, b) => a.id - b.id);

  const items = await loadItems(due, s);
  const skipped = due.filter((d) => !items.has(d.id)).map((d) => d.id);
  if (skipped.length) await dbq(`DELETE FROM notify_queue WHERE id = ANY($1::int[])`, [skipped]);
  const live = due.filter((d) => items.has(d.id));

  let sent = 0;
  const emails = live.length <= ONE_BY_ONE ? live.map((d) => [d]) : [live];
  for (const group of emails) {
    const ids = group.map((d) => d.id);
    try {
      await callHook(s.hookUrl, { items: group.map((d) => items.get(d.id) as NoticeItem) });
    } catch (e) {
      const err = await noteFailure(e);
      // SET reads the row as it was, so "attempts" here is the count before
      // this failure.
      await dbq(
        `UPDATE notify_queue
            SET attempts = attempts + 1, "claimedAt" = NULL, "lastError" = $2,
                "nextAt" = now() + make_interval(mins => CASE attempts
                  WHEN 0 THEN 2 WHEN 1 THEN 5 WHEN 2 THEN 15 WHEN 3 THEN 30 WHEN 4 THEN 60 ELSE 120 END),
                "gaveUpAt" = CASE WHEN "createdAt" < now() - interval '1 day' THEN now() END
          WHERE id = ANY($1::int[])`,
        [ids, err.message.slice(0, 300)]
      );
      continue;
    }
    await dbq(
      `UPDATE notify_queue SET "sentAt" = now(), "claimedAt" = NULL, "lastError" = NULL
        WHERE id = ANY($1::int[])`,
      [ids]
    );
    await noteSent();
    sent += group.length;
  }

  // A month of history is all the status line needs.
  await dbq(
    `DELETE FROM notify_queue
      WHERE "sentAt" < now() - interval '30 days' OR "gaveUpAt" < now() - interval '30 days'`
  );
  return sent;
}

/** Right after something new was written: send now rather than at the next
 *  scheduler tick. Never throws, and never holds up the visitor's answer. A
 *  script that fails is recorded on the alert settings, not in the error log,
 *  so a broken script does not log one error per message. */
export function kickNotices(): void {
  if (!hasDb()) return;
  void flushNotices().catch((e) =>
    recordError(
      `Email alert failed: ${e instanceof Error ? e.message : String(e)}`,
      e instanceof Error ? e.stack : undefined,
      "notify"
    )
  );
}
