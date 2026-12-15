import type { NextRequest } from "next/server";
import type { ZodType } from "zod";
import type { AdminUser } from "@/lib/auth";
import { tr } from "@/lib/i18nServer";

/* A very small RPC layer: one POST endpoint, one router per domain, one
   procedure per operation. It exists so that authentication, the CSRF origin
   check, rate limiting, input validation and the error envelope are decided in
   exactly one place instead of being re-derived in forty route files — which is
   how three of them end up missing the auth check. */

export type CookieSpec = {
  name: string;
  value: string;
  httpOnly: boolean;
  sameSite: "lax" | "strict";
  secure: boolean;
  path: string;
  maxAge: number;
};

export type Ctx = {
  req: NextRequest;
  ip: string;
  /** Null for public procedures; guaranteed live and enabled otherwise. */
  admin: AdminUser | null;
  cookies: CookieSpec[];
};

export type AdminCtx = Ctx & { admin: AdminUser };

export type AuthLevel = "public" | "admin" | "owner";

export type RateLimitSpec = {
  max: number;
  windowMs: number;
  /** Extra key material. Never derive this from request BODY fields — the
   *  caller chooses those, so a limiter keyed on them limits nothing. */
  scope?: string;
};

export type Procedure<I = unknown, O = unknown> = {
  auth: AuthLevel;
  input?: ZodType<I>;
  rateLimit?: RateLimitSpec;
  /** Set on procedures whose result may be returned to an anonymous caller. */
  handler: (input: I, ctx: Ctx) => Promise<O>;
};

/* Routers hold procedures of many different input/output shapes; the dispatch
   layer treats them uniformly and validates at the edge with zod. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyProcedure = Procedure<any, any>;
export type Router = Record<string, AnyProcedure>;

export function publicProcedure<I, O>(
  p: Omit<Procedure<I, O>, "auth">
): Procedure<I, O> {
  return { ...p, auth: "public" };
}

export function adminProcedure<I, O>(
  p: Omit<Procedure<I, O>, "auth" | "handler"> & {
    handler: (input: I, ctx: AdminCtx) => Promise<O>;
  }
): Procedure<I, O> {
  return { ...p, auth: "admin", handler: p.handler as Procedure<I, O>["handler"] };
}

export function ownerProcedure<I, O>(
  p: Omit<Procedure<I, O>, "auth" | "handler"> & {
    handler: (input: I, ctx: AdminCtx) => Promise<O>;
  }
): Procedure<I, O> {
  return { ...p, auth: "owner", handler: p.handler as Procedure<I, O>["handler"] };
}

/* --------------------------------------------------------------------errors */

export class RpcError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/* Messages are picked when the error is made, inside the request, so they
   follow the dashboard's language (lib/i18nServer). */
export const errors = {
  unauthorized: (m?: string) =>
    new RpcError(401, "UNAUTHORIZED", m ?? tr("انتهت الجلسة. سجّلي الدخول من جديد.", "Your session has ended. Please sign in again.")),
  forbidden: (m?: string) =>
    new RpcError(403, "FORBIDDEN", m ?? tr("ليست لديك صلاحية لهذا الإجراء.", "You do not have permission for this.")),
  notFound: (m?: string) => new RpcError(404, "NOT_FOUND", m ?? tr("العنصر غير موجود.", "Not found.")),
  badRequest: (m?: string) => new RpcError(400, "BAD_REQUEST", m ?? tr("بيانات غير صالحة.", "Invalid data.")),
  conflict: (m?: string) =>
    new RpcError(409, "CONFLICT", m ?? tr("هناك عنصر بالاسم نفسه.", "Something with the same name already exists.")),
  tooMany: (m?: string) =>
    new RpcError(429, "TOO_MANY", m ?? tr("محاولات كثيرة. حاولي بعد قليل.", "Too many attempts. Try again in a moment.")),
  noDb: () =>
    new RpcError(
      503,
      "NO_DATABASE",
      tr(
        "قاعدة البيانات غير متصلة بعد. أضيفي Postgres إلى مشروع Railway.",
        "The database is not connected yet. Add Postgres to the Railway project."
      )
    ),
  server: (m?: string) => new RpcError(500, "SERVER_ERROR", m ?? tr("حدث خطأ غير متوقع.", "Something went wrong.")),
};

/* ------------------------------------------------------------ shared inputs */

export type Paged = { page: number; perPage: number };

export function pageSlice(p: Paged) {
  const page = Math.max(1, Math.floor(p.page || 1));
  const perPage = Math.min(100, Math.max(1, Math.floor(p.perPage || 20)));
  return { limit: perPage, offset: (page - 1) * perPage, page, perPage };
}
