"use client";

import { useEffect, useState } from "react";
import { rpc, RpcError } from "../rpc";
import type { SectionProps } from "../types";
import { plural, relTime, t, useLang } from "../i18n";
import { Field, Toggle } from "../ui";

/* «تنبيهات البريد» at the top of Site settings: an email to her inbox whenever
   someone writes through the site. The dashboard hands each one to a small
   Google Apps Script that sends it from Gmail (lib/notify.ts,
   scripts/notify-apps-script.gs). The script's address is never shown again
   once saved; only the inbox it said it sends to. */

type Kind = "enquiry" | "recommendation" | "subscriber";
type Problem = "unreachable" | "not_script" | "refused";

type Status = {
  connected: boolean;
  recipient: string | null;
  kinds: Record<Kind, boolean>;
  connectedAt: string | null;
  lastSentAt: string | null;
  lastProblem: Problem | null;
  lastError: string | null;
  lastErrorAt: string | null;
  waiting: number;
  failed: number;
  sentWeek: number;
};

const KINDS: { kind: Kind; ar: string; en: string }[] = [
  { kind: "enquiry", ar: "رسالة جديدة من الموقع", en: "A new message from the site" },
  { kind: "recommendation", ar: "توصية جديدة تنتظر مراجعتك", en: "A new recommendation waiting for your review" },
  { kind: "subscriber", ar: "مشترك جديد في النشرة", en: "A new newsletter subscriber" },
];

const HOOK_RE = /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]{20,200}\/exec$/;

function problemText(s: Status): string {
  switch (s.lastProblem) {
    case "unreachable":
      return t(
        "آخر تنبيه لم يصل إلى سكربت جوجل. ستُعاد المحاولة تلقائيًا.",
        "The last alert did not reach the Google script. It will be tried again automatically."
      );
    case "not_script":
      return t(
        "سكربت جوجل لم يعد يجيب كما يجب: ربما أُوقف نشره أو سُحب إذنه. اربطي رابطًا جديدًا.",
        "The Google script no longer answers as it should: its deployment may have been stopped or its permission withdrawn. Connect a new address."
      );
    case "refused":
      return t(`سكربت جوجل رفض آخر تنبيه: ${s.lastError ?? ""}`, `The Google script refused the last alert: ${s.lastError ?? ""}`);
    default:
      return "";
  }
}

export default function EmailAlertsPanel({ toast, confirm, role }: Pick<SectionProps, "toast" | "confirm" | "role">) {
  useLang();
  const owner = role === "owner";
  const [status, setStatus] = useState<Status | null>(null);
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState<null | "connect" | "test" | "kinds" | "disconnect">(null);
  const [url, setUrl] = useState("");
  const [urlError, setUrlError] = useState("");
  const [replacing, setReplacing] = useState(false);

  useEffect(() => {
    let cancelled = false;
    rpc.notify
      .status<Status>()
      .then((s) => !cancelled && setStatus(s))
      .catch((e) => {
        if (!cancelled) {
          setLoadError(e instanceof RpcError ? e.message : t("تعذّر تحميل تنبيهات البريد.", "Could not load the email alerts."));
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const messageOf = (e: unknown, fallback: string) => (e instanceof RpcError ? e.message : fallback);

  const connect = async () => {
    const value = url.trim();
    if (!HOOK_RE.test(value)) {
      setUrlError(
        t(
          "الرابط يبدأ بـ ⁦https://script.google.com/macros/s/⁩ وينتهي بـ ⁦/exec⁩.",
          "The address starts with https://script.google.com/macros/s/ and ends with /exec."
        )
      );
      return;
    }
    setBusy("connect");
    setUrlError("");
    try {
      const s = await rpc.notify.connect<Status>({ url: value });
      setStatus(s);
      setUrl("");
      setReplacing(false);
      toast(t(`وُصلت التنبيهات. تصل إلى ${s.recipient}`, `Alerts connected. They go to ${s.recipient}`));
    } catch (e) {
      setUrlError(messageOf(e, t("تعذّر الربط.", "Could not connect.")));
    } finally {
      setBusy(null);
    }
  };

  const setKind = async (kind: Kind, on: boolean) => {
    if (!status) return;
    const kinds = { ...status.kinds, [kind]: on };
    setStatus({ ...status, kinds });
    setBusy("kinds");
    try {
      setStatus(await rpc.notify.kinds<Status>(kinds));
    } catch (e) {
      setStatus(status);
      toast(messageOf(e, t("تعذّر حفظ الاختيار.", "Could not save the choice.")), "bad");
    } finally {
      setBusy(null);
    }
  };

  const test = async () => {
    setBusy("test");
    try {
      const s = await rpc.notify.test<Status>();
      setStatus(s);
      toast(t(`أُرسلت رسالة تجريبية إلى ${s.recipient}`, `A test email was sent to ${s.recipient}`));
    } catch (e) {
      toast(messageOf(e, t("تعذّر إرسال الرسالة التجريبية.", "Could not send the test email.")), "bad");
      rpc.notify.status<Status>().then(setStatus).catch(() => {});
    } finally {
      setBusy(null);
    }
  };

  const disconnect = async () => {
    const ok = await confirm(
      t(
        "إيقاف تنبيهات البريد؟ لن يصلك بريد عن الرسائل الجديدة، وتبقى كلها في «الرسائل» كما هي.",
        "Turn off the email alerts? No more emails about new messages; they all stay in Messages as before."
      ),
      { confirmLabel: t("أوقفي التنبيهات", "Turn them off"), danger: true }
    );
    if (ok !== true) return;
    setBusy("disconnect");
    try {
      setStatus(await rpc.notify.disconnect<Status>());
      toast(t("أُوقفت تنبيهات البريد.", "Email alerts are off."));
    } catch (e) {
      toast(messageOf(e, t("تعذّر الإيقاف.", "Could not turn them off.")), "bad");
    } finally {
      setBusy(null);
    }
  };

  const urlField = (
    <div className="nt-connect">
      <Field
        label={t("رابط سكربت جوجل", "Google script address")}
        hint={t(
          "رابط تطبيق الويب من ⁦Google Apps Script⁩، ينتهي بـ ⁦/exec⁩. شيفرة السكربت في ⁦scripts/notify-apps-script.gs⁩",
          "The web app address from Google Apps Script, ending in /exec. The script's code is in scripts/notify-apps-script.gs"
        )}
        error={urlError}
      >
        <input
          dir="ltr"
          type="url"
          inputMode="url"
          spellCheck={false}
          autoComplete="off"
          placeholder="https://script.google.com/macros/s/…/exec"
          aria-invalid={urlError ? true : undefined}
          value={url}
          disabled={!!busy}
          onChange={(e) => {
            setUrl(e.target.value);
            setUrlError("");
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") void connect();
          }}
        />
      </Field>
      <button type="button" className="btn btn-gold" disabled={!!busy || !url.trim()} onClick={() => void connect()}>
        {busy === "connect" ? t("جارٍ الربط…", "Connecting…") : t("اربطي", "Connect")}
      </button>
    </div>
  );

  if (loadError && !status) {
    return (
      <section className="adm-panel">
        <h2>{t("تنبيهات البريد", "Email alerts")}</h2>
        <p className="adm-err" role="alert">{loadError}</p>
      </section>
    );
  }
  if (!status) {
    return (
      <section className="adm-panel" aria-busy="true">
        <h2>{t("تنبيهات البريد", "Email alerts")}</h2>
        <p className="nt-sub">{t("جارٍ التحميل…", "Loading…")}</p>
      </section>
    );
  }

  if (!status.connected) {
    return (
      <section className="adm-panel">
        <div className="nt-status">
          <div className="nt-status-main">
            <span className="nt-dot is-off" aria-hidden="true" />
            <div>
              <h2>{t("تنبيهات البريد غير مفعّلة", "Email alerts are off")}</h2>
              <p className="nt-sub">
                {t(
                  "حين تُفعَّل يصلك بريد كلما كتب لك أحد من الموقع: رسالة، أو توصية، أو اشتراك في النشرة.",
                  "Once on, an email reaches you whenever someone writes through the site: a message, a recommendation or a newsletter signup."
                )}
              </p>
            </div>
          </div>
        </div>
        {owner && <div className="nt-body">{urlField}</div>}
      </section>
    );
  }

  const showProblem = !!status.lastProblem;
  return (
    <section className="adm-panel">
      <div className="nt-status">
        <div className="nt-status-main">
          <span className={`nt-dot ${showProblem || status.failed ? "is-warn" : ""}`} aria-hidden="true" />
          <div>
            <h2>{t("تنبيهات البريد مفعّلة", "Email alerts are on")}</h2>
            <p className="nt-sub">
              {t("تصل إلى ", "They go to ")}
              <b dir="ltr">{status.recipient}</b>
            </p>
          </div>
        </div>
        {owner && (
          <div className="nt-actions">
            <button type="button" className="btn btn-ghost" disabled={!!busy} onClick={() => void test()}>
              {busy === "test" ? t("جارٍ الإرسال…", "Sending…") : t("أرسلي رسالة تجريبية", "Send a test email")}
            </button>
          </div>
        )}
      </div>

      {showProblem && (
        <p className="adm-err" role="alert">
          {problemText(status)}
          {status.lastErrorAt ? ` (${relTime(status.lastErrorAt)})` : ""}
        </p>
      )}

      <ul className="nt-kinds">
        {KINDS.map((k) => (
          <li key={k.kind}>
            <span>{t(k.ar, k.en)}</span>
            <Toggle
              checked={status.kinds[k.kind]}
              disabled={!owner || !!busy}
              label={t(k.ar, k.en)}
              onChange={(v) => void setKind(k.kind, v)}
            />
          </li>
        ))}
      </ul>

      <p className="nt-fine">
        {status.lastSentAt
          ? t(`آخر بريد أُرسل ${relTime(status.lastSentAt)}`, `Last email sent ${relTime(status.lastSentAt)}`)
          : t("لم يُرسل أي بريد بعد.", "No email sent yet.")}
        {status.waiting > 0 &&
          ` · ${plural(
            status.waiting,
            { one: "تنبيه واحد ينتظر الإرسال", two: "تنبيهان ينتظران الإرسال", few: "# تنبيهات تنتظر الإرسال", many: "# تنبيهًا ينتظر الإرسال" },
            { one: "1 alert waiting to go", other: "# alerts waiting to go" }
          )}`}
        {status.failed > 0 &&
          ` · ${plural(
            status.failed,
            { one: "تنبيه واحد لم يصل هذا الأسبوع", two: "تنبيهان لم يصلا هذا الأسبوع", few: "# تنبيهات لم تصل هذا الأسبوع", many: "# تنبيهًا لم يصل هذا الأسبوع" },
            { one: "1 alert did not arrive this week", other: "# alerts did not arrive this week" }
          )}`}
        {" · "}
        {t("كل ما يصل يبقى محفوظًا في اللوحة على أي حال.", "Everything that comes in is kept in the dashboard either way.")}
      </p>

      {owner && (
        <div className="nt-foot">
          {replacing ? (
            urlField
          ) : (
            <>
              <button type="button" className="adm-link" disabled={!!busy} onClick={() => setReplacing(true)}>
                {t("ربط سكربت آخر", "Connect another script")}
              </button>
              <button type="button" className="adm-link" disabled={!!busy} onClick={() => void disconnect()}>
                {t("إيقاف التنبيهات", "Turn off the alerts")}
              </button>
            </>
          )}
        </div>
      )}
    </section>
  );
}
