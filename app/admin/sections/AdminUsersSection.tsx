"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { rpc, RpcError } from "../rpc";
import type { SectionProps } from "../types";
import {
  Dialog,
  EmptyState,
  Field,
  LoadError,
  Loading,
  Toggle,
  confirmDiscard,
  formatDate,
  relativeTime,
  useUnsavedChanges,
} from "../ui";
import { t, useLang } from "../i18n";

type Role = "owner" | "editor";

type Account = {
  id: number;
  email: string;
  name: string;
  role: Role;
  isActive: boolean;
  lastLoginAt: string | null;
  createdAt: string;
};

type Me = { user: { id: number; role: Role } | null };

/* Pairs, read with t() where they are drawn: a module-level t() would freeze
   the language at import. */
const ROLE_LABEL: Record<Role, { ar: string; en: string }> = {
  owner: { ar: "مالكة", en: "Owner" },
  editor: { ar: "محرِّرة", en: "Editor" },
};

const roleLabel = (r: Role) => t(ROLE_LABEL[r].ar, ROLE_LABEL[r].en);

export default function AdminUsersSection(props: SectionProps) {
  useLang();
  /* The shell hides this route from an editor already. Repeating the check here
     means a future navigation change cannot expose the roster by accident. */
  if (props.role !== "owner") {
    return (
      <div className="adm-panel">
        <h2>{t("هذه الصفحة للمالكة فقط", "This page is for the owner only")}</h2>
        <p className="adm-muted">
          {t(
            "إدارة حسابات الدخول متاحة لمالكة الموقع وحدها. إن احتجتِ حسابًا جديدًا أو تعديلًا في الصلاحيات، اطلبيه منها.",
            "Only the site owner can manage sign-in accounts. If you need a new account or a change in permissions, ask the owner."
          )}
        </p>
      </div>
    );
  }
  return <OwnerView {...props} />;
}

function OwnerView({ toast, confirm, newNonce }: SectionProps) {
  useLang();
  const [items, setItems] = useState<Account[]>([]);
  const [meId, setMeId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");
  const [nonce, setNonce] = useState(0);
  const [pendingId, setPendingId] = useState<number | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [draft, setDraft] = useState<{ name: string; email: string; password: string; role: Role }>({
    name: "",
    email: "",
    password: "",
    role: "editor",
  });

  const [editing, setEditing] = useState<Account | null>(null);
  const [editDraft, setEditDraft] = useState<{
    name: string;
    role: Role;
    isActive: boolean;
    password: string;
  }>({ name: "", role: "editor", isActive: true, password: "" });

  const [busy, setBusy] = useState(false);

  const reload = useCallback(() => setNonce((n) => n + 1), []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const [list, me] = await Promise.all([
          rpc.adminUsers.list<{ items: Account[] }>(),
          rpc.auth.me<Me>(),
        ]);
        if (cancelled) return;
        setItems(list.items);
        setMeId(me.user?.id ?? null);
        setErr("");
      } catch (e) {
        if (cancelled) return;
        setErr(e instanceof RpcError ? e.message : t("تعذّر تحميل الحسابات.", "Could not load accounts."));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [nonce]);

  /* A half-filled account form is cheap to lose, but a typed password is not
     something she should have to type twice without being asked. */
  const createDirty =
    createOpen && !!(draft.name.trim() || draft.email.trim() || draft.password);
  const closeCreate = async () => {
    if (createDirty && !(await confirmDiscard(confirm))) return;
    setCreateOpen(false);
  };
  const editDirty =
    !!editing &&
    (editDraft.name !== editing.name ||
      editDraft.role !== editing.role ||
      editDraft.isActive !== editing.isActive ||
      !!editDraft.password);
  useUnsavedChanges(createDirty || editDirty);
  const closeEdit = async () => {
    if (editDirty && !(await confirmDiscard(confirm))) return;
    setEditing(null);
  };

  const openCreate = useCallback(() => {
    setDraft({ name: "", email: "", password: "", role: "editor" });
    setCreateOpen(true);
  }, []);

  /* The header's "مستخدم جديد" button only bumps a counter; comparing against
     the value at mount keeps a stale count from opening the dialog on arrival. */
  const nonceAtMount = useRef(newNonce);
  useEffect(() => {
    if (newNonce !== nonceAtMount.current) openCreate();
  }, [newNonce, openCreate]);

  const submitCreate = async () => {
    const name = draft.name.trim();
    const email = draft.email.trim();
    if (!name || !email) {
      toast(t("الاسم والبريد الإلكتروني مطلوبان.", "Name and email are required."), "bad");
      return;
    }
    if (draft.password.length < 8) {
      toast(t("كلمة المرور يجب ألّا تقلّ عن 8 أحرف.", "The password must be at least 8 characters."), "bad");
      return;
    }
    setBusy(true);
    try {
      await rpc.adminUsers.create<Account>({
        name,
        email,
        password: draft.password,
        role: draft.role,
      });
      toast(t(`تم إنشاء حساب ${name} ✓`, `Account created for ${name} ✓`));
      setCreateOpen(false);
      reload();
    } catch (e) {
      toast(
        e instanceof RpcError ? e.message : t("تعذّر إنشاء الحساب.", "Could not create the account."),
        "bad"
      );
    } finally {
      setBusy(false);
    }
  };

  const openEdit = (a: Account) => {
    setEditDraft({ name: a.name, role: a.role, isActive: a.isActive, password: "" });
    setEditing(a);
  };

  const submitEdit = async () => {
    if (!editing) return;
    const name = editDraft.name.trim();
    if (!name) {
      toast(t("الاسم مطلوب.", "A name is required."), "bad");
      return;
    }
    if (editDraft.password && editDraft.password.length < 8) {
      toast(
        t("كلمة المرور الجديدة يجب ألّا تقلّ عن 8 أحرف.", "The new password must be at least 8 characters."),
        "bad"
      );
      return;
    }
    setBusy(true);
    try {
      await rpc.adminUsers.update<Account>({
        id: editing.id,
        name,
        role: editDraft.role,
        isActive: editDraft.isActive,
        ...(editDraft.password ? { password: editDraft.password } : {}),
      });
      toast(
        editDraft.password
          ? t(
              `تم الحفظ — سُجّل خروج ${name} من كل الأجهزة ✓`,
              `Saved — ${name} has been signed out on every device ✓`
            )
          : t("تم حفظ التعديلات ✓", "Changes saved ✓")
      );
      setEditing(null);
      reload();
    } catch (e) {
      toast(
        e instanceof RpcError ? e.message : t("تعذّر حفظ التعديلات.", "Could not save the changes."),
        "bad"
      );
    } finally {
      setBusy(false);
    }
  };

  const setActive = async (a: Account, isActive: boolean) => {
    setPendingId(a.id);
    try {
      await rpc.adminUsers.update<Account>({ id: a.id, isActive });
      toast(
        isActive
          ? t(`تم تفعيل حساب ${a.name} ✓`, `Account for ${a.name} activated ✓`)
          : t(`تم تعطيل حساب ${a.name} ✓`, `Account for ${a.name} deactivated ✓`)
      );
      reload();
    } catch (e) {
      toast(
        e instanceof RpcError
          ? e.message
          : t("تعذّر تغيير حالة الحساب.", "Could not change the account status."),
        "bad"
      );
    } finally {
      setPendingId(null);
    }
  };

  const remove = async (a: Account) => {
    const ok = await confirm(
      t(
        `سيُحذف حساب ${a.name} (${a.email}) نهائيًا ولن يستطيع الدخول إلى اللوحة بعدها.`,
        `The account for ${a.name} (${a.email}) will be deleted permanently. They will no longer be able to sign in to the dashboard.`
      ),
      { confirmLabel: t("احذفي الحساب", "Delete account") }
    );
    if (!ok) return;
    try {
      await rpc.adminUsers.delete<{ ok: boolean }>({ id: a.id });
      toast(t("تم حذف الحساب ✓", "Account deleted ✓"));
      reload();
    } catch (e) {
      toast(
        e instanceof RpcError ? e.message : t("تعذّر حذف الحساب.", "Could not delete the account."),
        "bad"
      );
    }
  };

  return (
    <>
      <section className="adm-panel">
        <div className="adm-panel-head">
          <h2>{t("حسابات الدخول", "Sign-in accounts")}</h2>
          <button className="btn btn-gold" onClick={openCreate}>
            {t("مستخدم جديد", "New user")}
          </button>
        </div>

        {loading ? (
          <Loading label={t("جارٍ تحميل الحسابات…", "Loading accounts…")} />
        ) : err ? (
          <LoadError message={err} onRetry={reload} />
        ) : items.length === 0 ? (
          <EmptyState
            title={t("لا توجد حسابات بعد", "No accounts yet")}
            body={t(
              "هنا تظهر كل الحسابات التي تستطيع الدخول إلى هذه اللوحة، وصلاحية كل واحدة منها.",
              "Every account that can sign in to this dashboard appears here, with the role of each."
            )}
            actionLabel={t("أنشئي أول حساب", "Create the first account")}
            onAction={openCreate}
          />
        ) : (
          <div className="adm-list">
            {items.map((a) => (
              <div className="adm-item" key={a.id}>
                <div className="adm-item-main">
                  <p className="adm-item-title">
                    {a.name}
                    {a.id === meId && (
                      <span className="adm-chip" style={{ marginInlineStart: 8 }}>
                        {t("أنتِ", "You")}
                      </span>
                    )}
                  </p>
                  <p className="adm-item-sub" dir="ltr" style={{ textAlign: "start" }}>
                    {a.email}
                  </p>
                  <div className="adm-item-meta">
                    <span>
                      {a.lastLoginAt
                        ? t(
                            `آخر دخول ${relativeTime(a.lastLoginAt)}`,
                            `Last sign-in ${relativeTime(a.lastLoginAt)}`
                          )
                        : t("لم تدخل بعد", "Never signed in")}
                    </span>
                    <span>
                      {t(`أُنشئ في ${formatDate(a.createdAt)}`, `Created on ${formatDate(a.createdAt)}`)}
                    </span>
                  </div>
                </div>
                <div className="adm-item-actions">
                  <span className={`adm-chip ${a.role === "owner" ? "scheduled" : ""}`}>
                    {roleLabel(a.role)}
                  </span>
                  {!a.isActive && (
                    <span className="adm-chip archived">{t("معطّل", "Deactivated")}</span>
                  )}
                  <Toggle
                    checked={a.isActive}
                    disabled={pendingId === a.id}
                    onChange={(v) => setActive(a, v)}
                    label={t(`تفعيل حساب ${a.name}`, `Activate the account for ${a.name}`)}
                  />
                  <button type="button" className="adm-link" onClick={() => openEdit(a)}>
                    {t("تحرير", "Edit")}
                  </button>
                  <button
                    type="button"
                    className="adm-link adm-danger"
                    onClick={() => remove(a)}
                    aria-label={t(`حذف حساب ${a.name}`, `Delete the account for ${a.name}`)}
                  >
                    {t("حذف", "Delete")}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>


      <Dialog
        open={createOpen}
        onClose={() => void closeCreate()}
        title={t("مستخدم جديد", "New user")}
        subtitle={t("حساب دخول جديد إلى لوحة التحكم.", "A new sign-in account for the dashboard.")}
        width={560}
        footer={
          <>
            <button className="btn btn-gold" onClick={submitCreate} disabled={busy}>
              {busy ? t("جارٍ الإنشاء…", "Creating…") : t("أنشئي الحساب", "Create account")}
            </button>
            <button className="adm-link" onClick={() => void closeCreate()}>
              {t("إلغاء", "Cancel")}
            </button>
          </>
        }
      >
        <Field label={t("الاسم", "Name")} required>
          <input
            value={draft.name}
            dir="auto"
            onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
          />
        </Field>
        <Field
          label={t("البريد الإلكتروني", "Email")}
          required
          hint={t("هذا هو البريد الذي تدخل به إلى اللوحة.", "This is the email they will sign in with.")}
        >
          <input
            type="email"
            dir="ltr"
            autoComplete="off"
            value={draft.email}
            onChange={(e) => setDraft((d) => ({ ...d, email: e.target.value }))}
          />
        </Field>
        <Field
          label={t("كلمة المرور", "Password")}
          required
          hint={t(
            "8 أحرف على الأقل. سلّميها لصاحبة الحساب بنفسك.",
            "At least 8 characters. Give it to the account holder yourself."
          )}
        >
          <input
            type="password"
            dir="ltr"
            autoComplete="new-password"
            value={draft.password}
            onChange={(e) => setDraft((d) => ({ ...d, password: e.target.value }))}
          />
        </Field>
        <Field
          label={t("الصلاحية", "Role")}
          hint={t(
            "المحرِّرة تُدير المحتوى. المالكة تُدير المحتوى والحسابات معًا.",
            "An editor manages the content. An owner manages both the content and the accounts."
          )}
        >
          <select
            value={draft.role}
            onChange={(e) => setDraft((d) => ({ ...d, role: e.target.value as Role }))}
          >
            <option value="editor">{roleLabel("editor")}</option>
            <option value="owner">{roleLabel("owner")}</option>
          </select>
        </Field>
      </Dialog>

      <Dialog
        open={!!editing}
        onClose={() => void closeEdit()}
        title={
          editing
            ? t(`تعديل حساب ${editing.name}`, `Edit the account for ${editing.name}`)
            : t("تعديل الحساب", "Edit account")
        }
        subtitle={editing?.email}
        width={560}
        footer={
          <>
            <button className="btn btn-gold" onClick={submitEdit} disabled={busy}>
              {busy ? t("جارٍ الحفظ…", "Saving…") : t("حفظ", "Save")}
            </button>
            <button className="adm-link" onClick={() => void closeEdit()}>
              {t("إلغاء", "Cancel")}
            </button>
          </>
        }
      >
        <Field label={t("الاسم", "Name")} required>
          <input
            value={editDraft.name}
            dir="auto"
            onChange={(e) => setEditDraft((d) => ({ ...d, name: e.target.value }))}
          />
        </Field>
        <Field label={t("الصلاحية", "Role")}>
          <select
            value={editDraft.role}
            onChange={(e) => setEditDraft((d) => ({ ...d, role: e.target.value as Role }))}
          >
            <option value="editor">{roleLabel("editor")}</option>
            <option value="owner">{roleLabel("owner")}</option>
          </select>
        </Field>
        <div className="adm-field">
          <span className="adm-field-label">{t("الحساب مفعَّل", "Account active")}</span>
          <Toggle
            checked={editDraft.isActive}
            onChange={(v) => setEditDraft((d) => ({ ...d, isActive: v }))}
            label={t("الحساب مفعَّل", "Account active")}
          />
          <small className="adm-field-hint">
            {t(
              "الحساب المعطَّل يبقى في القائمة لكنه لا يستطيع الدخول.",
              "A deactivated account stays on the list but cannot sign in."
            )}
          </small>
        </div>
        <Field
          label={t("كلمة مرور جديدة (اختيارية)", "New password (optional)")}
          hint={t(
            "اتركيها فارغة إن لم ترغبي بتغييرها. تغييرها يُسجّل خروج هذا الشخص من كل أجهزته فورًا.",
            "Leave it empty to keep the current one. Changing it signs this person out of all their devices at once."
          )}
        >
          <input
            type="password"
            dir="ltr"
            autoComplete="new-password"
            value={editDraft.password}
            onChange={(e) => setEditDraft((d) => ({ ...d, password: e.target.value }))}
          />
        </Field>
      </Dialog>
    </>
  );
}
