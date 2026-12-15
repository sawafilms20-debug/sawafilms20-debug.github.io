"use client";
import { getLang, t } from "./i18n";

/* Browser client for /api/rk.

   Every call is a POST with a JSON body and returns `data` or throws an
   RpcError carrying the server's message, in the language on screen — so a section never has to
   invent its own wording for a failure the server already explained. */

export class RpcError extends Error {
  code: string;
  status: number;
  constructor(code: string, message: string, status: number) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

/* Session loss.

   A 401 is not proof the session is gone: a wrong current password on
   «تغيير كلمة المرور» is a 401 too. So a 401 only triggers a check of
   auth.me, and listeners hear about it when that check says nobody is signed
   in. Concurrent 401s share one check. */

type SessionListener = () => void;
const sessionListeners = new Set<SessionListener>();
let sessionCheck: Promise<void> | null = null;

/** Called when the server no longer recognises the session. Returns an unsubscribe. */
export function onSessionExpired(fn: SessionListener): () => void {
  sessionListeners.add(fn);
  return () => {
    sessionListeners.delete(fn);
  };
}

function checkSession() {
  if (sessionCheck) return;
  sessionCheck = (async () => {
    try {
      const res = await fetch("/api/rk/auth/me", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      const payload = (await res.json().catch(() => ({}))) as { data?: { user?: unknown } };
      if (res.ok && payload.data && !payload.data.user) {
        sessionListeners.forEach((fn) => fn());
      }
    } catch {
      /* offline: the failing call already says so */
    } finally {
      sessionCheck = null;
    }
  })();
}

export async function call<T = unknown>(
  router: string,
  procedure: string,
  input?: unknown
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/rk/${router}/${procedure}`, {
      method: "POST",
      credentials: "include",
      // The server answers its messages in the language on screen.
      headers: { "Content-Type": "application/json", "x-rk-lang": getLang() },
      body: JSON.stringify(input ?? {}),
    });
  } catch {
    throw new RpcError(
      "NETWORK",
      t("تعذّر الاتصال بالخادم. تحققي من الشبكة.", "Could not reach the server. Check your connection."),
      0
    );
  }

  let payload: { data?: T; error?: { code: string; message: string } } = {};
  try {
    payload = await res.json();
  } catch {
    /* an empty or non-JSON body is handled by the status check below */
  }

  if (!res.ok || payload.error) {
    if (res.status === 401 && !(router === "auth" && procedure === "login")) {
      checkSession();
    }
    throw new RpcError(
      payload.error?.code || "HTTP_ERROR",
      payload.error?.message || t(`فشل الطلب (${res.status})`, `Request failed (${res.status})`),
      res.status
    );
  }
  return payload.data as T;
}

type ProcedureFn = <T = unknown>(input?: unknown) => Promise<T>;
type RouterProxy = Record<string, ProcedureFn>;

/** `rpc.articles.list({ page: 1 })` — thin sugar over `call`. */
export const rpc: Record<string, RouterProxy> = new Proxy({} as Record<string, RouterProxy>, {
  get(_target, router: string) {
    return new Proxy({} as RouterProxy, {
      get(_t, procedure: string) {
        return (input?: unknown) => call(router, procedure, input);
      },
    });
  },
});

export type UploadedAsset = {
  id: number;
  storageKey: string;
  url: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
};

export async function uploadFile(file: File, altAr?: string): Promise<UploadedAsset> {
  const form = new FormData();
  form.append("file", file);
  if (altAr) form.append("altAr", altAr);
  const res = await fetch("/api/admin/upload", {
    method: "POST",
    credentials: "include",
    headers: { "x-rk-lang": getLang() },
    body: form,
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new RpcError("UPLOAD", payload.error || t(`فشل الرفع (${res.status})`, `Upload failed (${res.status})`), res.status);
  }
  return payload.data as UploadedAsset;
}
