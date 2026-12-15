"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { IconChevron, IconClose, IconDrag, IconSearch } from "./icons";
import type { ConfirmAnswer } from "./types";
import { fmtDate, plural, relTime, t } from "./i18n";

/* Shared dashboard primitives.

   One implementation each. Three separately built modals drift apart within a
   month — different widths, different close behaviour, and one of them with no
   scroll container at all. */

/* ------------------------------------------------------------------ toasts */

export type Toast = { message: string; kind: "ok" | "bad" };

type ToastFn = (message: string, kind?: "ok" | "bad") => void;

const ToastContext = createContext<ToastFn>(() => {});
export const useToast = () => useContext(ToastContext);
export const ToastProvider = ToastContext.Provider;

/* ------------------------------------------------------------------ dialog */

/* Open dialogs, oldest first. A picker opened from an editor, or a confirm
   opened from either, sits on top of the stack: only the top one answers
   Escape and owns Tab, and everything under it is inert. One Escape used to
   close the picker AND the editor beneath it, draft and all. */
type Layer = { scrim: HTMLElement | null };
const layers: Layer[] = [];
let overflowBeforeDialogs = "";

const FOCUSABLE =
  'a[href],button:not([disabled]),input:not([disabled]):not([type=hidden]),select:not([disabled]),textarea:not([disabled]),[contenteditable="true"],[tabindex]:not([tabindex="-1"])';

function syncLayers() {
  const top = layers[layers.length - 1];
  /* The page behind goes inert while any dialog is open. Toasts are left out:
     an error that appears over a dialog still has to be closable. Only what
     this code made inert is released, so a shell that marks its own closed
     drawer inert keeps that. */
  document.querySelectorAll<HTMLElement>(".adm-app > *:not(.adm-toasts)").forEach((el) => {
    if (layers.length) {
      if (!el.hasAttribute("inert")) {
        el.setAttribute("inert", "");
        el.dataset.dialogInert = "1";
      }
    } else if (el.dataset.dialogInert) {
      el.removeAttribute("inert");
      delete el.dataset.dialogInert;
    }
  });
  for (const l of layers) {
    if (!l.scrim) continue;
    if (l === top) l.scrim.removeAttribute("inert");
    else l.scrim.setAttribute("inert", "");
  }
}

export function Dialog({
  open,
  onClose,
  title,
  subtitle,
  children,
  footer,
  width = 720,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: ReactNode;
  footer?: ReactNode;
  width?: number;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const scrimRef = useRef<HTMLDivElement>(null);
  const layerRef = useRef<Layer | null>(null);
  const [mounted, setMounted] = useState(false);

  /* Callers pass inline arrows, so onClose is a new function on every render.
     Kept in a ref, it never re-runs the effect below — which used to refocus
     the first field 30ms after every keystroke, so typing anywhere but the
     title sent the next letters into the title. */
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });

  useEffect(() => setMounted(true), []);

  useEffect(() => {
    if (!open || !mounted) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const layer: Layer = { scrim: scrimRef.current };
    layerRef.current = layer;
    if (!layers.length) {
      overflowBeforeDialogs = document.body.style.overflow;
      document.body.style.overflow = "hidden";
    }
    layers.push(layer);
    syncLayers();

    const onKey = (e: KeyboardEvent) => {
      if (layers[layers.length - 1] !== layer) return;
      if (e.key === "Escape") {
        if (e.isComposing) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        closeRef.current();
        return;
      }
      if (e.key !== "Tab") return;
      const panel = panelRef.current;
      if (!panel) return;
      const items = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (el) => el.getClientRects().length > 0
      );
      if (!items.length) {
        e.preventDefault();
        panel.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      const inside = !!active && panel.contains(active);
      if (e.shiftKey && (!inside || active === first || active === panel)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (!inside || active === last)) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);

    // Focus the first real field, so typing starts where the operator expects.
    const t = setTimeout(() => {
      const panel = panelRef.current;
      if (!panel || panel.contains(document.activeElement)) return;
      const first = panel.querySelector<HTMLElement>(
        "input:not([type=hidden]):not([disabled]), textarea:not([disabled]), select:not([disabled])"
      );
      (first ?? panel).focus();
    }, 30);

    return () => {
      clearTimeout(t);
      document.removeEventListener("keydown", onKey);
      const i = layers.indexOf(layer);
      if (i >= 0) layers.splice(i, 1);
      layerRef.current = null;
      if (!layers.length) document.body.style.overflow = overflowBeforeDialogs;
      syncLayers();
      // Back to the button that opened it, so the next Tab continues from the
      // row she was on instead of the top of the page.
      if (opener && opener.isConnected && !opener.closest("[inert]")) {
        opener.focus({ preventScroll: true });
      }
    };
  }, [open, mounted]);

  if (!open || !mounted) return null;

  /* Rendered into document.body on purpose. A transformed ancestor becomes the
     containing block for position:fixed descendants — and an entrance
     animation whose last keyframe sets translateY(0) with fill-mode forwards
     leaves exactly such a transform behind. A dialog nested inside one sizes
     itself to that element's content box instead of the window. */
  return createPortal(
    <div
      className="adm-dialog-scrim"
      role="presentation"
      ref={scrimRef}
      onMouseDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (layers[layers.length - 1] !== layerRef.current) return;
        closeRef.current();
      }}
    >
      <div
        className="adm-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        ref={panelRef}
        tabIndex={-1}
        style={{ maxWidth: width }}
      >
        <header className="adm-dialog-head">
          <div>
            <h2>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <button
            type="button"
            className="adm-icon-btn"
            onClick={() => closeRef.current()}
            aria-label={t("إغلاق", "Close")}
          >
            <IconClose />
          </button>
        </header>
        <div className="adm-dialog-body">{children}</div>
        {footer && <footer className="adm-dialog-foot">{footer}</footer>}
      </div>
    </div>,
    document.body
  );
}

/* ----------------------------------------------------------------- confirm */

export function useConfirm() {
  const [state, setState] = useState<{
    message: string;
    confirmLabel: string;
    cancelLabel: string;
    altLabel: string | null;
    danger: boolean;
    resolve: (v: ConfirmAnswer) => void;
  } | null>(null);

  /* Three answers, not two.
     
     `cancelLabel` renames the way out; `altLabel` adds a SECOND thing the
     dialog can do — "archive it instead of deleting" — and that distinction
     matters more than it looks. Overloading cancel with an action means
     Escape, the ✕ and the backdrop all perform it, so backing out of a delete
     would have quietly archived the post. Dismissing is always "cancel", and
     an action always needs its own button. */
  const confirm = useCallback(
    (
      message: string,
      opts?: {
        confirmLabel?: string;
        cancelLabel?: string;
        altLabel?: string;
        danger?: boolean;
      }
    ) =>
      new Promise<ConfirmAnswer>((resolve) =>
        setState({
          message,
          confirmLabel: opts?.confirmLabel || t("تأكيد", "Confirm"),
          cancelLabel: opts?.cancelLabel || t("إلغاء", "Cancel"),
          altLabel: opts?.altLabel || null,
          danger: opts?.danger ?? true,
          resolve,
        })
      ),
    []
  );

  const element = state ? (
    <Dialog
      open
      width={460}
      title={t("تأكيد", "Confirm")}
      /* Escape, the ✕ and the backdrop all mean cancel — never the alternative
         action, however convenient that would have been to wire up. */
      onClose={() => {
        state.resolve(false);
        setState(null);
      }}
      footer={
        <>
          <button
            className={`btn ${state.danger ? "btn-danger" : "btn-gold"}`}
            onClick={() => {
              state.resolve(true);
              setState(null);
            }}
          >
            {state.confirmLabel}
          </button>
          {state.altLabel && (
            <button
              className="btn btn-ghost"
              onClick={() => {
                state.resolve("alt");
                setState(null);
              }}
            >
              {state.altLabel}
            </button>
          )}
          <button
            className="adm-link"
            onClick={() => {
              state.resolve(false);
              setState(null);
            }}
          >
            {state.cancelLabel}
          </button>
        </>
      }
    >
      <p className="adm-confirm-text">{state.message}</p>
    </Dialog>
  ) : null;

  return { confirm, confirmElement: element };
}

/* ---------------------------------------------------------- unsaved edits */

/** The one question every editor asks before throwing typing away. */
export function confirmDiscard(
  confirm: (message: string, opts?: { confirmLabel?: string; danger?: boolean }) => Promise<ConfirmAnswer>,
  message = t(
    "لديك تعديلات لم تُحفظ بعد. هل تغلقين وتتركينها؟",
    "You have unsaved changes. Close and discard them?"
  )
): Promise<boolean> {
  return confirm(message, { confirmLabel: t("أغلقي دون حفظ", "Discard changes"), danger: true }).then(
    (a) => a === true
  );
}

const unsavedOwners = new Set<symbol>();

/** True while any mounted screen holds edits it has not saved. The shell reads
 *  this before switching sections; a section cannot veto its own unmount. */
export function hasUnsavedChanges(): boolean {
  return unsavedOwners.size > 0;
}

/** Registers unsaved work: the browser asks before a reload or tab close, and
 *  hasUnsavedChanges() reports it to whoever is about to navigate away. */
export function useUnsavedChanges(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    const owner = Symbol("unsaved");
    unsavedOwners.add(owner);
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      // Still required by Chrome and Safari for the prompt to appear.
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      unsavedOwners.delete(owner);
      window.removeEventListener("beforeunload", onBeforeUnload);
    };
  }, [dirty]);
}

/** An editor's working copy plus the version it was opened with, so closing
 *  can tell "nothing typed" from "typing about to be lost". Open with
 *  `open(d)`, close with `open(null)`, edit with `setDraft`. */
export function useDraft<D>() {
  const [draft, setDraft] = useState<D | null>(null);
  const [baseline, setBaseline] = useState("");
  const open = useCallback((d: D | null) => {
    setDraft(d);
    setBaseline(d === null ? "" : JSON.stringify(d));
  }, []);
  const dirty = draft !== null && JSON.stringify(draft) !== baseline;
  return { draft, setDraft, open, dirty };
}

/** Arabic counts one, two, three-to-ten and eleven-plus differently.
 *  Arabic only: for words on screen use `plural` from ./i18n, which also
 *  carries the English. */
export function arabicCount(
  n: number,
  forms: { one: string; two: string; few: string; many: string }
): string {
  if (n === 1) return forms.one;
  if (n === 2) return forms.two;
  if (n >= 3 && n <= 10) return `${n} ${forms.few}`;
  return `${n} ${forms.many}`;
}

/** "3 تعديلات لم تُحفظ بعد" — the same words on every screen. */
export function unsavedLabel(n: number): string {
  return plural(
    n,
    { one: "تعديل واحد لم يُحفظ بعد", two: "تعديلان لم يُحفظا بعد", few: "# تعديلات لم تُحفظ بعد", many: "# تعديلًا لم يُحفظ بعد" },
    { one: "1 unsaved change", other: "# unsaved changes" }
  );
}

/** Moves the caret to the first field marked invalid, after React has drawn it. */
export function focusFirstError(root?: HTMLElement | null) {
  requestAnimationFrame(() => {
    const scope: ParentNode = root ?? document.querySelector(".adm-dialog") ?? document;
    const el = scope.querySelector<HTMLElement>(
      ".has-error input, .has-error textarea, .has-error select, .has-error [contenteditable='true']"
    );
    el?.focus();
    el?.scrollIntoView({ block: "center", behavior: "smooth" });
  });
}

/* ------------------------------------------------------------------ fields */

export function Field({
  label,
  hint,
  children,
  required,
  error,
  as = "label",
}: {
  label: string;
  hint?: string;
  children: ReactNode;
  required?: boolean;
  /** Shown under the field, in place of a toast that points nowhere. */
  error?: string;
  /** "div" when the field holds more than one control: a <label> forwards a
   *  click on its caption or hint to the first button inside it — for the
   *  article body, the toolbar's «فقرة عادية». */
  as?: "label" | "div";
}) {
  const id = useId();
  const caption = (
    <span className="adm-field-label" id={`${id}-label`}>
      {label}
      {required && <i className="adm-req" aria-hidden="true"> *</i>}
    </span>
  );
  const tail = (
    <>
      {error && (
        <small className="adm-field-error" role="alert">
          {error}
        </small>
      )}
      {hint && <small className="adm-field-hint">{hint}</small>}
    </>
  );
  const cls = `adm-field${error ? " has-error" : ""}`;
  if (as === "div") {
    return (
      <div className={cls} role="group" aria-labelledby={`${id}-label`}>
        {caption}
        {children}
        {tail}
      </div>
    );
  }
  return (
    <label className={cls}>
      {caption}
      {children}
      {tail}
    </label>
  );
}

/* Arabic is the site's language, so it comes first and is required; English is
   offered underneath as an optional translation, never the other way round. */
export function BilingualField({
  label,
  valueAr,
  valueEn,
  onAr,
  onEn,
  multiline,
  rows = 3,
  placeholder,
  required,
  hint,
  error,
}: {
  label: string;
  valueAr: string;
  valueEn: string;
  onAr: (v: string) => void;
  onEn: (v: string) => void;
  multiline?: boolean;
  rows?: number;
  placeholder?: string;
  required?: boolean;
  hint?: string;
  /** Applies to the Arabic box, the one that is required. */
  error?: string;
}) {
  const [showEn, setShowEn] = useState(!!valueEn);
  const id = useId();
  const a11y = {
    "aria-required": required || undefined,
    "aria-invalid": error ? true : undefined,
    "aria-describedby": error ? `${id}-err` : undefined,
  };
  return (
    <div className="adm-bilingual">
      <label className={`adm-field${error ? " has-error" : ""}`} htmlFor={`${id}-ar`}>
        <span className="adm-field-label">
          {label}
          {required && <i className="adm-req" aria-hidden="true"> *</i>}
        </span>
        {multiline ? (
          <textarea
            id={`${id}-ar`}
            dir="rtl"
            rows={rows}
            value={valueAr}
            placeholder={placeholder}
            onChange={(e) => onAr(e.target.value)}
            {...a11y}
          />
        ) : (
          <input
            id={`${id}-ar`}
            dir="rtl"
            value={valueAr}
            placeholder={placeholder}
            onChange={(e) => onAr(e.target.value)}
            {...a11y}
          />
        )}
        {error && (
          <small className="adm-field-error" id={`${id}-err`} role="alert">
            {error}
          </small>
        )}
        {hint && <small className="adm-field-hint">{hint}</small>}
      </label>

      {showEn ? (
        <label className="adm-field adm-field-en" htmlFor={`${id}-en`}>
          <span className="adm-field-label adm-field-label-soft">
            {label} — {t("الترجمة الإنجليزية (اختيارية)", "English version (optional)")}
          </span>
          {multiline ? (
            <textarea
              id={`${id}-en`}
              dir="ltr"
              rows={rows}
              value={valueEn}
              onChange={(e) => onEn(e.target.value)}
            />
          ) : (
            <input
              id={`${id}-en`}
              dir="ltr"
              value={valueEn}
              onChange={(e) => onEn(e.target.value)}
            />
          )}
        </label>
      ) : (
        <button type="button" className="adm-link adm-add-en" onClick={() => setShowEn(true)}>
          {t("+ إضافة ترجمة إنجليزية", "+ Add an English version")}
        </button>
      )}
    </div>
  );
}

export function Toggle({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className={`adm-toggle ${checked ? "on" : ""}`}
      onClick={() => onChange(!checked)}
    >
      <span className="adm-toggle-knob" />
    </button>
  );
}

/* ----------------------------------------------------------------- toolbar */

export function Toolbar({
  search,
  onSearch,
  placeholder = t("بحث…", "Search…"),
  children,
}: {
  search?: string;
  onSearch?: (v: string) => void;
  placeholder?: string;
  children?: ReactNode;
}) {
  return (
    <div className="adm-toolbar2">
      {onSearch && (
        <div className="adm-search">
          <IconSearch />
          <input
            type="search"
            value={search ?? ""}
            placeholder={placeholder}
            onChange={(e) => onSearch(e.target.value)}
            aria-label={placeholder}
          />
        </div>
      )}
      {children}
    </div>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
}: {
  value: T;
  options: { value: T; label: string; count?: number }[];
  onChange: (v: T) => void;
  ariaLabel: string;
}) {
  /* A group of pressed buttons, not a tablist: there is no tabpanel behind
     these, and tab roles promise arrow-key behaviour they never had. */
  return (
    <div className="adm-segmented" role="group" aria-label={ariaLabel}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={value === o.value}
          className={value === o.value ? "active" : ""}
          onClick={() => onChange(o.value)}
        >
          {o.label}
          {typeof o.count === "number" && <i className="adm-seg-count">{o.count}</i>}
        </button>
      ))}
    </div>
  );
}

export function Pagination({
  page,
  perPage,
  total,
  onPage,
}: {
  page: number;
  perPage: number;
  total: number;
  onPage: (p: number) => void;
}) {
  const pages = Math.max(1, Math.ceil(total / perPage));
  if (pages <= 1) return null;
  /* In RTL «السابق» is the rightmost button, so its chevron points right —
     outward, the way the page turns — and «التالي» points left. */
  return (
    <div className="adm-pagination" role="navigation" aria-label={t("الصفحات", "Pages")}>
      <button
        type="button"
        className="adm-icon-btn"
        disabled={page <= 1}
        onClick={() => onPage(page - 1)}
        aria-label={t("الصفحة السابقة", "Previous page")}
      >
        <IconChevron dir="prev" />
      </button>
      <span className="adm-num" aria-live="polite">
        {page} / {pages}
      </span>
      <button
        type="button"
        className="adm-icon-btn"
        disabled={page >= pages}
        onClick={() => onPage(page + 1)}
        aria-label={t("الصفحة التالية", "Next page")}
      >
        <IconChevron dir="next" />
      </button>
    </div>
  );
}

export function EmptyState({
  title,
  body,
  actionLabel,
  onAction,
}: {
  title: string;
  body: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <div className="adm-empty">
      <h3>{title}</h3>
      <p>{body}</p>
      {actionLabel && onAction && (
        <button className="btn btn-gold" onClick={onAction}>
          {actionLabel}
        </button>
      )}
    </div>
  );
}

export function Loading({ label = t("جارٍ التحميل…", "Loading…") }: { label?: string }) {
  return (
    <div className="adm-loading" role="status">
      <span className="adm-spinner" aria-hidden="true" />
      {label}
    </div>
  );
}

/** A failed load, in the place the rows should be. Never an empty state: "you
 *  have no services yet — add the first one" after a network blip invites her
 *  to re-type content that already exists. */
export function LoadError({
  message,
  onRetry,
  title = t("تعذّر التحميل", "Could not load"),
}: {
  message: string;
  onRetry: () => void;
  title?: string;
}) {
  return (
    <div className="adm-empty adm-load-error" role="alert">
      <h3>{title}</h3>
      <p>
        {message}{" "}
        {t(
          "ما حُفظ سابقًا لم يتأثر — أعيدي المحاولة بعد لحظة.",
          "Nothing already saved was affected. Try again in a moment."
        )}
      </p>
      <button type="button" className="btn btn-gold" onClick={onRetry}>
        {t("إعادة المحاولة", "Try again")}
      </button>
    </div>
  );
}

/** The one save control for long forms: stuck to the bottom of the screen, so
 *  a field edited at the end of a long page still has its «حفظ» in view. */
export function SaveBar({
  count,
  saving,
  justSaved,
  onSave,
  idleLabel = t("كل شيء محفوظ", "All changes saved"),
  disabled,
}: {
  /** Unsaved edits; 0 disables the button. */
  count: number;
  saving: boolean;
  justSaved?: boolean;
  onSave: () => void;
  idleLabel?: string;
  disabled?: boolean;
}) {
  return (
    <div className="adm-savebar">
      <button
        type="button"
        className="btn btn-gold"
        disabled={!count || saving || disabled}
        onClick={onSave}
      >
        {saving ? t("جارٍ الحفظ…", "Saving…") : t("حفظ", "Save")}
      </button>
      <span className={`adm-saved ${!count && justSaved ? "on" : ""}`} aria-live="polite">
        {count ? unsavedLabel(count) : justSaved ? t("تم الحفظ ✓", "Saved ✓") : idleLabel}
      </span>
    </div>
  );
}

/* -------------------------------------------------------------- drag order */

/** Reorderable list. Drag with a mouse, or move with the keyboard — a list you
 *  can only reorder by dragging is a list some people cannot reorder. */
export function DragList<T extends { id: number }>({
  items,
  onReorder,
  renderItem,
}: {
  items: T[];
  onReorder: (ids: number[]) => void;
  renderItem: (item: T, index: number) => ReactNode;
}) {
  const [dragId, setDragId] = useState<number | null>(null);
  const [overId, setOverId] = useState<number | null>(null);

  const move = (from: number, to: number) => {
    if (to < 0 || to >= items.length || from === to) return;
    const next = items.slice();
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    onReorder(next.map((i) => i.id));
  };

  return (
    <div className="adm-draglist">
      {items.map((item, index) => (
        <div
          key={item.id}
          className={`adm-dragrow ${dragId === item.id ? "dragging" : ""} ${
            overId === item.id && dragId !== item.id ? "over" : ""
          }`}
          draggable
          onDragStart={() => setDragId(item.id)}
          onDragEnd={() => {
            setDragId(null);
            setOverId(null);
          }}
          onDragOver={(e) => {
            e.preventDefault();
            setOverId(item.id);
          }}
          onDrop={(e) => {
            e.preventDefault();
            if (dragId === null) return;
            move(
              items.findIndex((i) => i.id === dragId),
              index
            );
            setDragId(null);
            setOverId(null);
          }}
        >
          <span className="adm-drag-handle" aria-hidden="true">
            <IconDrag />
          </span>
          <div className="adm-dragrow-body">{renderItem(item, index)}</div>
          <span className="adm-drag-keys">
            <button
              type="button"
              className="adm-icon-btn"
              aria-label={t("تحريك لأعلى", "Move up")}
              disabled={index === 0}
              onClick={() => move(index, index - 1)}
            >
              ↑
            </button>
            <button
              type="button"
              className="adm-icon-btn"
              aria-label={t("تحريك لأسفل", "Move down")}
              disabled={index === items.length - 1}
              onClick={() => move(index, index + 1)}
            >
              ↓
            </button>
          </span>
        </div>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ charts */

/* Colour rules, applied everywhere below:
   - At most two categorical hues in one comparison. Ten cycled hues put an
     indistinguishable adjacent pair in front of a red-green colourblind reader.
   - Magnitude rankings get a single-hue light-to-dark ramp, not a hue per row.
   - The value is written on every row, so the bar is a reading aid, not the
     only carrier of the number. */

export function RankedBars({
  rows,
  emptyLabel = t("لا توجد بيانات بعد", "No data yet"),
  format,
}: {
  rows: { k: string; n: string | number }[];
  emptyLabel?: string;
  format?: (k: string) => ReactNode;
}) {
  const max = useMemo(
    () => Math.max(1, ...rows.map((r) => Number(r.n) || 0)),
    [rows]
  );
  if (!rows.length) return <p className="adm-muted adm-chart-empty">{emptyLabel}</p>;
  return (
    <ul className="adm-bars">
      {rows.map((r, i) => {
        const n = Number(r.n) || 0;
        // single hue, light to dark by rank
        const strength = 0.28 + 0.62 * (1 - i / Math.max(1, rows.length - 1));
        return (
          <li key={`${r.k}-${i}`}>
            <span
              className="adm-bar-fill"
              style={{
                width: `${Math.max(3, (n / max) * 100)}%`,
                background: `color-mix(in srgb, var(--gold-deep) ${Math.round(
                  strength * 100
                )}%, var(--sand))`,
              }}
              aria-hidden="true"
            />
            <span className="adm-bar-label">{format ? format(r.k) : r.k}</span>
            <span className="adm-bar-value">{n.toLocaleString("en")}</span>
          </li>
        );
      })}
    </ul>
  );
}

export function TrendChart({
  series,
  height = 160,
  label = t("المشاهدات", "Views"),
}: {
  series: { d: string; n?: string | number; views?: string | number }[];
  height?: number;
  label?: string;
}) {
  /* A line with no numbers on it is decoration. Hovering — or touching, or
     tabbing with the arrow keys — names the day and its count, because "which
     day was that spike?" is the only question this chart gets asked. */
  const [hover, setHover] = useState<number | null>(null);
  const wrap = useRef<HTMLDivElement>(null);

  const points = series.map((s) => Number(s.n ?? s.views ?? 0));
  const max = Math.max(1, ...points);
  const w = 720;
  const h = height;
  const pad = 8;

  if (points.length < 2) {
    return (
      <p className="adm-muted adm-chart-empty">
        {t("لا توجد بيانات كافية لرسم منحنى بعد", "Not enough data for a chart yet")}
      </p>
    );
  }

  const step = (w - pad * 2) / (points.length - 1);
  const y = (v: number) => h - pad - (v / max) * (h - pad * 2);
  const line = points.map((v, i) => `${pad + i * step},${y(v)}`).join(" ");
  const area = `${pad},${h - pad} ${line} ${pad + (points.length - 1) * step},${h - pad}`;

  /* The svg is stretched with preserveAspectRatio="none", so a pixel offset in
     the box maps to a fraction of the viewBox, never to a viewBox unit.

     No right-to-left branch, and that is deliberate: CSS `direction` does not
     mirror an SVG's coordinate system, so index 0 is drawn at the left edge on
     every page — and the caption under it is explicitly `direction: ltr` to
     match. The chart reads oldest-left everywhere. Flipping the pointer for
     RTL, which is what this did at first, made every hover name the mirror
     image of the day under the cursor. */
  const nearest = (clientX: number) => {
    const box = wrap.current?.getBoundingClientRect();
    if (!box || box.width === 0) return null;
    const frac = (clientX - box.left) / box.width;
    const i = Math.round(frac * (points.length - 1));
    return Math.min(points.length - 1, Math.max(0, i));
  };

  const active = hover === null ? null : series[hover];
  const activeX = hover === null ? 0 : pad + hover * step;

  return (
    <figure className="adm-trend">
      <div
        ref={wrap}
        className="adm-trend-plot"
        onMouseMove={(e) => setHover(nearest(e.clientX))}
        onMouseLeave={() => setHover(null)}
        onTouchStart={(e) => setHover(nearest(e.touches[0].clientX))}
        onTouchMove={(e) => setHover(nearest(e.touches[0].clientX))}
        onTouchEnd={() => setHover(null)}
        onKeyDown={(e) => {
          if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
          e.preventDefault();
          // The plot is drawn oldest-left, so Left is earlier — on every page.
          setHover((i) => {
            // Nothing selected yet: start at the newest day, which is where
            // the eye already is, and let the first Left press move from it.
            if (i === null) return points.length - 1;
            const next = i + (e.key === "ArrowLeft" ? -1 : 1);
            return Math.min(points.length - 1, Math.max(0, next));
          });
        }}
        onBlur={() => setHover(null)}
        tabIndex={0}
        role="img"
        aria-label={
          active
            ? `${active.d}: ${Number(active.n ?? active.views ?? 0).toLocaleString("en")} ${label}`
            : `${label} — ${t("الذروة", "peak")} ${max.toLocaleString("en")}`
        }
      >
        <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden="true">
          <polygon points={area} fill="var(--gold-soft)" opacity="0.45" />
          <polyline
            points={line}
            fill="none"
            stroke="var(--gold-deep)"
            strokeWidth="2"
            strokeLinejoin="round"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
          />
          {hover !== null && (
            <>
              <line
                x1={activeX}
                x2={activeX}
                y1={pad}
                y2={h - pad}
                stroke="var(--gold-deep)"
                strokeWidth="1"
                opacity="0.4"
                vectorEffect="non-scaling-stroke"
              />
              {/* Stretched horizontally by the same factor as the svg, so the
                  marker is drawn as a ring that the stretch turns back round. */}
              <circle
                cx={activeX}
                cy={y(points[hover])}
                r="3"
                fill="var(--gold-deep)"
                vectorEffect="non-scaling-stroke"
                style={{ transformBox: "fill-box", transformOrigin: "center" }}
              />
            </>
          )}
        </svg>

        {active &&
          (() => {
            const pct = (hover! / (points.length - 1)) * 100;
            /* Centred on the point, except near the ends — a chip centred on
               the first or last day hangs half outside the panel. */
            const align = pct < 8 ? "start" : pct > 92 ? "end" : "center";
            return (
              <span
                className={`adm-trend-tip is-${align}`}
                // `left`, not `inset-inline-start`: the plot is LTR whatever
                // the page around it is doing.
                style={{ left: `${pct}%` }}
              >
                <b>{Number(active.n ?? active.views ?? 0).toLocaleString("en")}</b>
                <span dir="ltr">{active.d}</span>
              </span>
            );
          })()}
      </div>

      <figcaption>
        <span>{series[0]?.d}</span>
        <span>
          {label} — {t("الذروة", "peak")} {max.toLocaleString("en")}
        </span>
        <span>{series[series.length - 1]?.d}</span>
      </figcaption>
    </figure>
  );
}

/* ------------------------------------------------------------------- misc */

/** «قبل 3 ساعات» / "3 hours ago" in the language on screen. */
export function relativeTime(iso: string | null | undefined): string {
  return relTime(iso);
}

/** A date in the language on screen, Western digits either way: every other
 *  figure in the dashboard is tabular-nums Western. */
export function formatDate(iso: string | null | undefined): string {
  return fmtDate(iso);
}

export function formatBytes(n: number): string {
  if (n < 1024) return t(`${n} بايت`, `${n} B`);
  if (n < 1024 * 1024) return t(`${(n / 1024).toFixed(0)} كيلوبايت`, `${(n / 1024).toFixed(0)} KB`);
  return t(`${(n / 1024 / 1024).toFixed(1)} ميغابايت`, `${(n / 1024 / 1024).toFixed(1)} MB`);
}

/** Latin slug from an Arabic title: transliteration is not the goal, a stable
 *  readable URL is. Falls back to a dated stub when nothing survives. */
export { slugify } from "@/lib/slug";
