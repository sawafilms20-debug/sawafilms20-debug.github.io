"use client";

import { useEffect, useState } from "react";
import { ImageField } from "../MediaPicker";
import EmailAlertsPanel from "./EmailAlertsPanel";
import { rpc, RpcError } from "../rpc";
import type { SectionProps } from "../types";
import { t, useLang } from "../i18n";
import {
  EmptyState,
  Field,
  LoadError,
  Loading,
  SaveBar,
  focusFirstError,
  useUnsavedChanges,
} from "../ui";

type SettingType = "text" | "image" | "url" | "color" | "json";

type Setting = {
  key: string;
  /** The setting's name in Arabic and in English, picked with t() at render. */
  label: string;
  labelEn: string;
  type: SettingType;
  value: string | null;
};

type Values = Record<string, string | null>;

const valuesOf = (items: Setting[]): Values =>
  Object.fromEntries(items.map((s) => [s.key, s.value]));

/** An emptied field clears the setting rather than storing a blank string, so
 *  the site falls back to its built-in default instead of rendering nothing. */
const orNull = (v: string | null) => (v && v.trim() ? v.trim() : null);

export default function SiteSettingsSection({ toast, confirm, role, onCountsChanged }: SectionProps) {
  useLang();
  const [items, setItems] = useState<Setting[]>([]);
  const [saved, setSaved] = useState<Values>({});
  const [draft, setDraft] = useState<Values>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const [saving, setSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError("");
      try {
        const r = await rpc.siteSettings.list<{ items: Setting[] }>();
        if (cancelled) return;
        setItems(r.items);
        setSaved(valuesOf(r.items));
        setDraft(valuesOf(r.items));
      } catch (e) {
        if (cancelled) return;
        setError(
          e instanceof RpcError ? e.message : t("تعذّر تحميل إعدادات الموقع.", "Could not load the site settings.")
        );
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  const changed = items.filter((s) => orNull(draft[s.key] ?? null) !== orNull(saved[s.key] ?? null));

  useUnsavedChanges(changed.length > 0);

  const set = (key: string, value: string | null) => {
    setDraft((d) => ({ ...d, [key]: value }));
    setJustSaved(false);
    setErrors((e) => {
      if (!e[key]) return e;
      const next = { ...e };
      delete next[key];
      return next;
    });
  };

  const save = async () => {
    // A link saved without its scheme resolves relative to whatever page it
    // lands on, so the footer ends up pointing at raheeqkanjo.com/linkedin.com/…
    // The server stores any string it is given, so the check has to be here.
    const badUrls = changed.filter(
      (s) =>
        s.type === "url" &&
        !!orNull(draft[s.key] ?? null) &&
        !/^https?:\/\//i.test(String(orNull(draft[s.key] ?? null)))
    );
    if (badUrls.length) {
      setErrors(
        Object.fromEntries(
          badUrls.map((s) => [
            s.key,
            t(
              "الرابط يبدأ بـ https:// — انسخيه كاملًا من شريط المتصفح.",
              "The link starts with https:// — copy it in full from the browser's address bar."
            ),
          ])
        )
      );
      focusFirstError(document.querySelector<HTMLElement>(".adm-section"));
      return;
    }

    setSaving(true);
    // Written one at a time; whatever landed before a failure stays committed
    // locally, so a retry does not re-send settings the server already has.
    const landed: Values = {};
    try {
      for (const s of changed) {
        const value = orNull(draft[s.key] ?? null);
        await rpc.siteSettings.upsert<{ ok: boolean }>({
          settingKey: s.key,
          settingValue: value,
          settingType: s.type,
        });
        landed[s.key] = value;
      }
      setJustSaved(true);
      toast(t("حُفظت الإعدادات ✓", "Settings saved ✓"));
      onCountsChanged();
    } catch (e) {
      toast(e instanceof RpcError ? e.message : t("تعذّر حفظ الإعدادات.", "Could not save the settings."), "bad");
    } finally {
      setSaved((v) => ({ ...v, ...landed }));
      setDraft((v) => ({ ...v, ...landed }));
      setSaving(false);
    }
  };

  // Its own panel with its own saving: each switch there takes effect at once.
  const alerts = <EmailAlertsPanel toast={toast} confirm={confirm} role={role} />;

  if (loading) {
    return (
      <>
        {alerts}
        <Loading label={t("جارٍ تحميل إعدادات الموقع…", "Loading site settings…")} />
      </>
    );
  }

  if (error && !items.length) {
    return (
      <>
        {alerts}
        <LoadError message={error} onRetry={() => setReloadKey((k) => k + 1)} />
      </>
    );
  }

  if (!items.length) {
    return (
      <>
        {alerts}
        <EmptyState
          title={t("لا توجد إعدادات لعرضها", "No settings to show")}
          body={t(
            "هنا يُضبط الشعار وبيانات التواصل وسطور التذييل التي تظهر على كل صفحة. لم تصل القائمة من الخادم — أعيدي المحاولة.",
            "This is where you set the logo, contact details and footer lines that appear on every page. The list did not arrive from the server. Try again."
          )}
          actionLabel={t("إعادة المحاولة", "Try again")}
          onAction={() => setReloadKey((k) => k + 1)}
        />
      </>
    );
  }

  return (
    <>
      {alerts}
      {error && <p className="adm-err" role="alert">{error}</p>}

      <div className="adm-panel">
        <div className="adm-panel-head">
          <h2>{t("إعدادات الموقع", "Site settings")}</h2>
          <p className="adm-panel-title">{t("تظهر على كل صفحة", "Shown on every page")}</p>
        </div>

        <div className="adm-grid-2">
          {items.map((s) => {
            if (s.type === "image") {
              return (
                <ImageField
                  key={s.key}
                  label={t(s.label, s.labelEn)}
                  value={draft[s.key] ?? null}
                  onChange={(url) => set(s.key, url)}
                  onError={(m) => toast(m, "bad")}
                />
              );
            }
            if (s.type === "url") {
              return (
                <Field
                  key={s.key}
                  label={t(s.label, s.labelEn)}
                  hint={t("الرابط كاملًا، يبدأ بـ https://", "The full link, starting with https://")}
                  error={errors[s.key]}
                >
                  <input
                    aria-invalid={errors[s.key] ? true : undefined}
                    dir="ltr"
                    type="url"
                    inputMode="url"
                    placeholder="https://"
                    value={draft[s.key] ?? ""}
                    onChange={(e) => set(s.key, e.target.value)}
                  />
                </Field>
              );
            }
            return (
              <Field key={s.key} label={t(s.label, s.labelEn)}>
                <input
                  dir="auto"
                  value={draft[s.key] ?? ""}
                  onChange={(e) => set(s.key, e.target.value)}
                />
              </Field>
            );
          })}
        </div>

      </div>

      <SaveBar count={changed.length} saving={saving} justSaved={justSaved} onSave={save} />
    </>
  );
}
