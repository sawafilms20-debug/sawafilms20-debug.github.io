"use client";

import { useState } from "react";
import { isValidEmail } from "@/lib/email";

/* Blog subscribe. Reuses the existing leads endpoint (the same inbox the contact
   form writes to), so a subscriber shows up in the admin with source
   "blog-subscribe" — no new backend, no third-party service. */

const RAILWAY = "https://rak-production.up.railway.app/api/leads";

function endpoint(): string {
  const h = window.location.hostname;
  return h === "raheeqkanjo.com" || h === "www.raheeqkanjo.com" ? RAILWAY : "/api/leads";
}

/* track.js, when the page loaded it: where this visit began, and a way to
   count the result once the server has accepted it. Both are optional; a
   blocked tracker must never stop the form. */
type Tracker = {
  rkSource?: () => Record<string, string>;
  rkTrack?: (name: string, data?: Record<string, string>) => void;
};
function visitSource(): Record<string, string> {
  try {
    return (window as Window & Tracker).rkSource?.() ?? {};
  } catch {
    return {};
  }
}
function track(name: string, data?: Record<string, string>) {
  try {
    (window as Window & Tracker).rkTrack?.(name, data);
  } catch {
    /* analytics never breaks the form */
  }
}

export default function SubscribeForm() {
  const [status, setStatus] = useState<"idle" | "sending" | "ok" | "err">("idle");
  const [error, setError] = useState("");

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const email = String(new FormData(form).get("email") || "").trim();
    if (!isValidEmail(email)) {
      setError("الرجاء إدخال بريد إلكتروني صحيح");
      setStatus("err");
      return;
    }
    setStatus("sending");
    setError("");
    try {
      const res = await fetch(endpoint(), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...visitSource(),
          name: "مشترك في المدونة",
          email,
          message: "طلب اشتراك في المدونة",
          source: "blog-subscribe",
        }),
      });
      if (res.ok) {
        track("newsletter_signup", { form: "blog" });
        form.reset();
        setStatus("ok");
      } else {
        const j = (await res.json().catch(() => ({}))) as { error?: string };
        setError(j.error || "تعذّر الاشتراك، حاول مرة أخرى");
        setStatus("err");
      }
    } catch {
      setError("تعذّر الاشتراك، تحقق من اتصالك بالإنترنت");
      setStatus("err");
    }
  }

  return (
    <form className="sub-form" noValidate onSubmit={onSubmit}>
      <label className="sub-field" htmlFor="sub-email">
        <span>بريدك الإلكتروني</span>
        <input id="sub-email" name="email" type="email" dir="ltr" autoComplete="email" required />
      </label>
      <button className="btn btn-gold" type="submit" disabled={status === "sending"}>
        {status === "sending" ? "جارٍ الاشتراك…" : status === "ok" ? "تم الاشتراك ✓" : "اشترك"}
      </button>
      <p className="sub-status" role="status" aria-live="polite">
        {status === "ok" ? "وصلني اشتراكك، سأكتب لك قريبًا" : status === "err" ? error : ""}
      </p>
    </form>
  );
}
