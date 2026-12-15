import { NextRequest, NextResponse } from "next/server";
import { COOKIE_NAME, adminFromToken } from "@/lib/auth";
import { hasDb, migrate, tx } from "@/lib/db";
import { originOk, corsHeaders } from "@/lib/net";
import { rateLimit } from "@/lib/rateLimit";
import { ALLOWED_MIME, MAX_UPLOAD_BYTES, mediaUrl, safeStorageKey, sniffMime } from "@/lib/media";
import { imageSize } from "@/lib/imageSize";
import { langFromHeader, tr, withLang } from "@/lib/i18nServer";

/* Multipart upload. Separate from the RPC endpoint because that one speaks
   JSON; everything else about it — auth, origin check, rate limit — is the
   same and is repeated here deliberately rather than skipped. */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function OPTIONS(req: NextRequest) {
  return new NextResponse(null, { status: 204, headers: corsHeaders(req.headers.get("origin")) });
}

/* The dashboard sends `x-rk-lang` with uploads as it does with every RPC
   call, so a refused file is explained in the language on its screen. */
export async function POST(req: NextRequest) {
  return withLang(langFromHeader(req.headers.get("x-rk-lang")), () => handle(req));
}

async function handle(req: NextRequest) {
  const cors = corsHeaders(req.headers.get("origin"));
  if (!originOk(req)) {
    return NextResponse.json({ error: tr("طلب من مصدر غير مسموح.", "Request from an origin that is not allowed.") }, { status: 403, headers: cors });
  }
  if (!hasDb()) {
    return NextResponse.json({ error: tr("قاعدة البيانات غير متصلة.", "The database is not connected.") }, { status: 503, headers: cors });
  }
  await migrate();

  const admin = await adminFromToken(req.cookies.get(COOKIE_NAME)?.value);
  if (!admin) {
    return NextResponse.json({ error: tr("غير مصرّح.", "Not authorized.") }, { status: 401, headers: cors });
  }
  const limited = rateLimit(`upload:u${admin.id}`, 60, 10 * 60 * 1000);
  if (!limited.ok) {
    return NextResponse.json({ error: tr("رفع كثير. حاولي بعد قليل.", "Too many uploads. Try again in a moment.") }, { status: 429, headers: cors });
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ error: tr("لم يصل الملف.", "The file did not arrive.") }, { status: 400, headers: cors });
  }

  const file = form.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json({ error: tr("لم يصل الملف.", "The file did not arrive.") }, { status: 400, headers: cors });
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    return NextResponse.json(
      {
        error: tr(
          `الحجم الأقصى ${Math.round(MAX_UPLOAD_BYTES / 1024 / 1024)} ميغابايت.`,
          `The maximum size is ${Math.round(MAX_UPLOAD_BYTES / 1024 / 1024)} MB.`
        ),
      },
      { status: 413, headers: cors }
    );
  }

  const mime = file.type;
  if (!ALLOWED_MIME[mime]) {
    return NextResponse.json(
      { error: tr("نوع الملف غير مسموح. الصور وملفات PDF فقط.", "This file type is not allowed. Images and PDF files only.") },
      { status: 415, headers: cors }
    );
  }

  const buf = Buffer.from(await file.arrayBuffer());

  // The declared type got us this far; the bytes decide. A mismatch means the
  // upload is not what it says it is, and the stored content type is what the
  // media route will hand back to a browser later.
  const actual = sniffMime(buf);
  if (!actual || actual !== mime) {
    return NextResponse.json(
      {
        error: tr(
          "محتوى الملف لا يطابق نوعه. الصور وملفات PDF فقط.",
          "The file's content does not match its type. Images and PDF files only."
        ),
      },
      { status: 415, headers: cors }
    );
  }

  const storageKey = safeStorageKey(file.name, mime);
  const dims = imageSize(buf, mime);

  // Metadata and bytes go in together. Written as two autocommit statements, a
  // failure on the second leaves a library entry whose URL can never resolve —
  // and which the operator can then place on a live page.
  const row = await tx(async (c) => {
    const inserted = await c.query<{ id: number }>(
      `INSERT INTO media_assets
         ("storageKey", url, "fileName", "mimeType", "sizeBytes", width, height,
          "altAr", "uploadedBy")
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       RETURNING id`,
      [
        storageKey,
        mediaUrl(storageKey),
        file.name.slice(0, 255) || "file",
        mime,
        buf.byteLength,
        dims?.width ?? null,
        dims?.height ?? null,
        (form.get("altAr") as string | null)?.slice(0, 500) || null,
        admin.id,
      ]
    );
    await c.query(`INSERT INTO media_blobs ("storageKey", bytes) VALUES ($1,$2)`, [
      storageKey,
      buf,
    ]);
    return inserted.rows[0];
  });

  return NextResponse.json(
    {
      data: {
        id: row?.id,
        storageKey,
        url: mediaUrl(storageKey),
        fileName: file.name,
        mimeType: mime,
        sizeBytes: buf.byteLength,
        width: dims?.width ?? null,
        height: dims?.height ?? null,
      },
    },
    { headers: cors }
  );
}
