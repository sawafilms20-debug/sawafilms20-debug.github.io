"use client";

import { useEffect, useState } from "react";
import { rpc, RpcError } from "../rpc";
import type { SectionProps } from "../types";
import { Dialog, Field, Loading, Segmented } from "../ui";
import { setLang, t, useLang, type Lang } from "../i18n";

/* The operator's own credentials: password and two-factor.

   This lives outside the user roster on purpose. The roster is owner-only, and
   an editor who cannot reach it would otherwise have no way to change her own
   password or turn on two-factor — the two things every account holder needs
   and nobody should need permission for. */

export default function AccountSection({ toast }: SectionProps) {
  const lang = useLang();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [savingPw, setSavingPw] = useState(false);

  const [twoFactor, setTwoFactor] = useState<boolean | null>(null);
  const [setup, setSetup] = useState<{ secret: string; otpauth: string } | null>(null);
  const [code, setCode] = useState("");
  const [disableOpen, setDisableOpen] = useState(false);
  const [disablePw, setDisablePw] = useState("");
  const [busy2fa, setBusy2fa] = useState(false);

  useEffect(() => {
    let cancelled = false;
    rpc.auth
      .twoFactorStatus<{ enabled: boolean }>()
      .then((r) => {
        if (!cancelled) setTwoFactor(r.enabled);
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        toast(
          e instanceof RpcError
            ? e.message
            : t(
                "تعذّر قراءة حالة التحقق بخطوتين.",
                "Could not read the two-step verification status."
              ),
          "bad"
        );
        setTwoFactor(false);
      });
    return () => {
      cancelled = true;
    };
  }, [toast]);

  const changePassword = async () => {
    if (next.length < 8) {
      toast(
        t("كلمة المرور الجديدة يجب ألّا تقلّ عن 8 أحرف.", "The new password must be at least 8 characters."),
        "bad"
      );
      return;
    }
    if (next !== again) {
      toast(t("الكلمتان غير متطابقتين.", "The two passwords do not match."), "bad");
      return;
    }
    setSavingPw(true);
    try {
      await rpc.auth.changePassword<{ ok: boolean }>({ current, next });
      toast(
        t(
          "تم تغيير كلمة المرور — وسُجّل الخروج من الأجهزة الأخرى ✓",
          "Password changed — your other devices have been signed out ✓"
        )
      );
      setCurrent("");
      setNext("");
      setAgain("");
    } catch (e) {
      toast(
        e instanceof RpcError ? e.message : t("تعذّر تغيير كلمة المرور.", "Could not change the password."),
        "bad"
      );
    } finally {
      setSavingPw(false);
    }
  };

  const startSetup = async () => {
    setBusy2fa(true);
    try {
      const r = await rpc.auth.twoFactorSetup<{ secret: string; otpauth: string }>();
      setCode("");
      setSetup(r);
    } catch (e) {
      toast(e instanceof RpcError ? e.message : t("تعذّر بدء التفعيل.", "Could not start the setup."), "bad");
    } finally {
      setBusy2fa(false);
    }
  };

  const confirmSetup = async () => {
    if (!setup) return;
    setBusy2fa(true);
    try {
      await rpc.auth.twoFactorEnable<{ ok: boolean }>({ secret: setup.secret, code: code.trim() });
      toast(t("تم تفعيل التحقق بخطوتين ✓", "Two-step verification is on ✓"));
      setSetup(null);
      setTwoFactor(true);
    } catch (e) {
      toast(
        e instanceof RpcError
          ? e.message
          : t("تعذّر تفعيل التحقق بخطوتين.", "Could not turn on two-step verification."),
        "bad"
      );
    } finally {
      setBusy2fa(false);
    }
  };

  const disable = async () => {
    setBusy2fa(true);
    try {
      await rpc.auth.twoFactorDisable<{ ok: boolean }>({ password: disablePw });
      toast(t("تم تعطيل التحقق بخطوتين ✓", "Two-step verification is off ✓"));
      setDisableOpen(false);
      setDisablePw("");
      setTwoFactor(false);
    } catch (e) {
      toast(
        e instanceof RpcError
          ? e.message
          : t("تعذّر تعطيل التحقق بخطوتين.", "Could not turn off two-step verification."),
        "bad"
      );
    } finally {
      setBusy2fa(false);
    }
  };

  return (
    <>
    {/* The same switch as the top bar's, where someone looking for it in
        their account settings would expect it. */}
    <section className="adm-panel">
      <div className="adm-panel-head">
        <h2>{t("لغة اللوحة", "Dashboard language")}</h2>
        <p className="adm-panel-title">{t("على هذا الجهاز", "On this device")}</p>
      </div>
      <p className="adm-muted" style={{ margin: "0 0 14px", fontSize: 13.5 }}>
        {t(
          "تغيّر لغة لوحة التحكم وحدها؛ الموقع نفسه يبقى بالعربية.",
          "Changes the dashboard only; the site itself stays in Arabic."
        )}
      </p>
      <Segmented<Lang>
        value={lang}
        options={[
          { value: "ar", label: "العربية" },
          { value: "en", label: "English" },
        ]}
        onChange={setLang}
        ariaLabel={t("لغة اللوحة", "Dashboard language")}
      />
    </section>

    <section className="adm-panel">
      <div className="adm-panel-head">
        <h2>{t("أمان حسابك", "Account security")}</h2>
        <p className="adm-panel-title">
          {t("هذا القسم يخصّ حسابك أنتِ وحدك", "This section is about your own account only")}
        </p>
      </div>

      <div className="adm-grid-2">
        <div>
          <h3 className="adm-panel-title">{t("تغيير كلمة المرور", "Change password")}</h3>
          <p className="adm-muted" style={{ margin: "6px 0 14px", fontSize: 13.5 }}>
            {t(
              "بعد التغيير يُسجَّل الخروج من كل الأجهزة الأخرى، ويبقى هذا الجهاز وحده مفتوحًا.",
              "After the change, every other device is signed out and only this one stays signed in."
            )}
          </p>
          <Field label={t("كلمة المرور الحالية", "Current password")} required>
            <input
              type="password"
              dir="ltr"
              autoComplete="current-password"
              value={current}
              onChange={(e) => setCurrent(e.target.value)}
            />
          </Field>
          <Field
            label={t("كلمة المرور الجديدة", "New password")}
            required
            hint={t("8 أحرف على الأقل.", "At least 8 characters.")}
          >
            <input
              type="password"
              dir="ltr"
              autoComplete="new-password"
              value={next}
              onChange={(e) => setNext(e.target.value)}
            />
          </Field>
          <Field label={t("تأكيد كلمة المرور الجديدة", "Confirm new password")} required>
            <input
              type="password"
              dir="ltr"
              autoComplete="new-password"
              value={again}
              onChange={(e) => setAgain(e.target.value)}
            />
          </Field>
          <button
            className="btn btn-gold"
            onClick={changePassword}
            disabled={savingPw || !current || !next}
          >
            {savingPw ? t("جارٍ التغيير…", "Changing…") : t("غيّري كلمة المرور", "Change password")}
          </button>
        </div>

        <div>
          <h3 className="adm-panel-title">{t("التحقق بخطوتين", "Two-step verification")}</h3>
          <p className="adm-muted" style={{ margin: "6px 0 14px", fontSize: 13.5 }}>
            {t(
              "رمز من تطبيق مصادقة على جوّالك، يُطلب بعد كلمة المرور عند كل دخول.",
              "A code from an authenticator app on your phone, asked for after your password every time you sign in."
            )}
          </p>

          {twoFactor === null ? (
            <Loading label={t("جارٍ قراءة الحالة…", "Checking status…")} />
          ) : twoFactor ? (
            <>
              <p className="adm-ok" style={{ marginBottom: 12 }}>
                {t("التحقق بخطوتين مُفعَّل على حسابك.", "Two-step verification is on for your account.")}
              </p>
              <button className="btn btn-ghost" onClick={() => setDisableOpen(true)}>
                {t("تعطيل التحقق بخطوتين", "Turn off two-step verification")}
              </button>
            </>
          ) : (
            <>
              <p className="adm-muted" style={{ marginBottom: 12, fontSize: 13.5 }}>
                {t(
                  "غير مُفعَّل. تفعيله يعني أن كلمة المرور وحدها لا تكفي لدخول أحد إلى لوحتك.",
                  "Off. Turning it on means a password alone is not enough for anyone to get into your dashboard."
                )}
              </p>
              <button className="btn btn-gold" onClick={startSetup} disabled={busy2fa}>
                {busy2fa
                  ? t("لحظة…", "One moment…")
                  : t("تفعيل التحقق بخطوتين", "Turn on two-step verification")}
              </button>
            </>
          )}
        </div>
      </div>

      <Dialog
        open={!!setup}
        onClose={() => setSetup(null)}
        title={t("تفعيل التحقق بخطوتين", "Turn on two-step verification")}
        subtitle={t(
          "أضيفي المفتاح إلى تطبيق المصادقة، ثم أكّدي بالرمز الذي يعرضه.",
          "Add the key to your authenticator app, then confirm with the code it shows."
        )}
        width={560}
        footer={
          <>
            <button
              className="btn btn-gold"
              onClick={confirmSetup}
              disabled={busy2fa || code.trim().length < 6}
            >
              {busy2fa ? t("جارٍ التأكيد…", "Confirming…") : t("تأكيد وتفعيل", "Confirm and turn on")}
            </button>
            <button className="adm-link" onClick={() => setSetup(null)}>
              {t("إلغاء", "Cancel")}
            </button>
          </>
        }
      >
        <p className="adm-note">
          {t(
            "افتحي تطبيق مصادقة على جوّالك (Google Authenticator أو Microsoft Authenticator أو ما يشبههما)، واختاري «إضافة حساب» ثم «إدخال المفتاح يدويًا»، وانسخي المفتاح التالي كما هو. لا يظهر هنا رمز QR، فالإدخال اليدوي يؤدّي الغرض نفسه.",
            "Open an authenticator app on your phone (Google Authenticator, Microsoft Authenticator or similar), choose “Add account”, then “Enter key manually”, and copy the key below exactly as it is. There is no QR code here; entering the key by hand does the same job."
          )}
        </p>

        <div className="adm-field">
          <span className="adm-field-label">{t("المفتاح", "Key")}</span>
          <code className="adm-code" style={{ display: "block" }}>
            {setup?.secret}
          </code>
          <small className="adm-field-hint">
            {t(
              "احتفظي به في مكان آمن حتى ينتهي التفعيل. لن يُعرض مرة أخرى.",
              "Keep it somewhere safe until the setup is finished. It will not be shown again."
            )}
          </small>
        </div>

        <div className="adm-field">
          <span className="adm-field-label">{t("رابط الإعداد (otpauth)", "Setup link (otpauth)")}</span>
          <code className="adm-code" style={{ display: "block" }}>
            {setup?.otpauth}
          </code>
          <small className="adm-field-hint">
            {t(
              "بعض التطبيقات تقبل لصق هذا الرابط مباشرة بدل المفتاح.",
              "Some apps accept this link pasted in directly instead of the key."
            )}
          </small>
        </div>

        <Field
          label={t("الرمز المكوّن من ستة أرقام", "Six-digit code")}
          required
          hint={t("الرمز الذي يعرضه التطبيق الآن.", "The code the app is showing now.")}
        >
          <input
            dir="ltr"
            inputMode="numeric"
            autoComplete="one-time-code"
            placeholder="000000"
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
        </Field>
      </Dialog>

      <Dialog
        open={disableOpen}
        onClose={() => setDisableOpen(false)}
        title={t("تعطيل التحقق بخطوتين", "Turn off two-step verification")}
        width={460}
        footer={
          <>
            <button className="btn btn-danger" onClick={disable} disabled={busy2fa || !disablePw}>
              {busy2fa ? t("جارٍ التعطيل…", "Turning off…") : t("عطّلي التحقق", "Turn off verification")}
            </button>
            <button className="adm-link" onClick={() => setDisableOpen(false)}>
              {t("إلغاء", "Cancel")}
            </button>
          </>
        }
      >
        <p className="adm-note">
          {t(
            "بعد التعطيل تكفي كلمة المرور وحدها لدخول لوحتك. أكّدي بكلمة مرورك الحالية.",
            "Once it is off, your password alone is enough to get into your dashboard. Confirm with your current password."
          )}
        </p>
        <Field label={t("كلمة المرور الحالية", "Current password")} required>
          <input
            type="password"
            dir="ltr"
            autoComplete="current-password"
            value={disablePw}
            onChange={(e) => setDisablePw(e.target.value)}
          />
        </Field>
      </Dialog>
    </section>
    </>
  );
}
