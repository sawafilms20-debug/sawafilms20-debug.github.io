"use client";

import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { t, useLang } from "./i18n";

/* Small SVG chart pieces for the analytics screen.

   The same colour rules as the charts in ui.tsx: at most two hues in one
   comparison (gold for the main figure, espresso for the second), a single-hue
   ramp for rankings, and the number written next to every mark so the shape is
   a reading aid and never the only carrier of the value. Styles live in
   styles/analytics.css under .an-.

   The plots are drawn left to right in both languages (time runs that way);
   only their words follow the language on screen. */

const en = (n: number) => Math.round(n).toLocaleString("en");

/* ------------------------------------------------------------ delta chip */

/** ▲/▼ change against the previous equal window. Nothing at all when there is
 *  no previous window to compare with ("since the beginning"). */
export function DeltaChip({
  current,
  previous,
  previousLabel,
}: {
  current: number;
  previous: number | null | undefined;
  /** How the previous value reads in words, for the tooltip and screen readers. */
  previousLabel?: string;
}) {
  useLang();
  if (previous === null || previous === undefined || !Number.isFinite(previous)) return null;
  const was = previousLabel ? t(` (كان ${previousLabel})`, ` (was ${previousLabel})`) : "";

  if (previous === 0) {
    if (current === 0) return null;
    return (
      <span
        className="an-delta is-up"
        title={t(`لم يكن شيء في المدة السابقة${was}`, `Nothing in the previous period${was}`)}
      >
        <span aria-hidden="true">▲</span> {t("جديد", "New")}
        <span className="adm-sr">{t(" مقارنة بالمدة السابقة", " compared with the previous period")}</span>
      </span>
    );
  }

  const change = (current - previous) / previous;
  const pct = Math.abs(change) * 100;
  // One decimal only where it carries information; "▲ 0%" for a real rise
  // would read as no change.
  const shown = pct === 0 ? "0" : pct < 10 ? pct.toFixed(1).replace(/\.0$/, "") : Math.round(pct).toLocaleString("en");

  if (Math.abs(change) < 0.005) {
    return (
      <span
        className="an-delta is-flat"
        title={t(`بلا تغيير يُذكر عن المدة السابقة${was}`, `No real change from the previous period${was}`)}
      >
        <span aria-hidden="true">=</span> {shown}%
        <span className="adm-sr">{t(" بلا تغيير عن المدة السابقة", " no change from the previous period")}</span>
      </span>
    );
  }
  const up = change > 0;
  const words = t(
    `${up ? "ارتفاع" : "انخفاض"} ${shown}% عن المدة السابقة${was}`,
    `${up ? "Up" : "Down"} ${shown}% from the previous period${was}`
  );
  return (
    <span className={`an-delta ${up ? "is-up" : "is-down"}`} title={words}>
      <span aria-hidden="true">{up ? "▲" : "▼"}</span> {shown}%
      <span className="adm-sr"> {words}</span>
    </span>
  );
}

/* ------------------------------------------------------------- sparkline */

export function Sparkline({ values, tone = "gold" }: { values: number[]; tone?: "gold" | "ink" }) {
  if (values.length < 2) return null;
  const w = 100;
  const h = 28;
  const max = Math.max(1, ...values);
  const step = w / (values.length - 1);
  const pts = values.map((v, i) => `${(i * step).toFixed(2)},${(h - 2 - (v / max) * (h - 4)).toFixed(2)}`);
  return (
    <svg
      className={`an-spark is-${tone}`}
      viewBox={`0 0 ${w} ${h}`}
      preserveAspectRatio="none"
      aria-hidden="true"
      focusable="false"
    >
      <polygon points={`0,${h} ${pts.join(" ")} ${w},${h}`} className="an-spark-area" />
      <polyline points={pts.join(" ")} className="an-spark-line" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/* ------------------------------------------------------------ line chart */

export type LineSeries = {
  key: string;
  label: string;
  values: number[];
  tone: "gold" | "ink";
  /** Fill the area under the line. Only the main series gets one. */
  area?: boolean;
};

/** A nice round top for the y axis: 7 → 8, 43 → 50, 1,240 → 1,500. */
function niceCeil(v: number): number {
  if (v <= 4) return 4;
  const mag = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) {
    if (m * mag >= v) return m * mag;
  }
  return 10 * mag;
}

/**
 * Time series with up to two lines, a y axis, a few dated ticks and a tooltip
 * that follows the pointer, a finger, or the arrow keys.
 *
 * Drawn in real pixels (the width is measured) rather than a stretched
 * viewBox, so text, dots and strokes stay crisp at every width. Oldest-left on
 * every page, as the existing trend chart does: CSS direction does not mirror
 * SVG coordinates, and the plot is `direction: ltr` to agree with that.
 */
export function LineChart({
  labels,
  series,
  height = 230,
  ariaLabel,
  formatValue = en,
}: {
  /** One full label per point, in reading order (oldest first). */
  labels: string[];
  series: LineSeries[];
  height?: number;
  ariaLabel: string;
  formatValue?: (n: number) => string;
}) {
  useLang();
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [hover, setHover] = useState<number | null>(null);
  const tableId = useId();

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const measure = () => setWidth(Math.round(el.getBoundingClientRect().width));
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const n = labels.length;
  const top = useMemo(
    () => niceCeil(Math.max(0, ...series.flatMap((s) => s.values))),
    [series]
  );

  if (n === 0) {
    return <p className="an-empty">{t("لا توجد بيانات لرسم المنحنى بعد.", "No data to draw the chart yet.")}</p>;
  }

  const padL = 44;
  const padR = 14;
  const padT = 14;
  const padB = 28;
  const w = Math.max(width, 200);
  const h = height;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const x = (i: number) => (n === 1 ? padL + plotW / 2 : padL + (i / (n - 1)) * plotW);
  const y = (v: number) => padT + plotH - (v / top) * plotH;

  const ticksY = [0, 0.25, 0.5, 0.75, 1].map((f) => f * top);
  // About one date label per 110px, always including both ends.
  const tickCount = Math.max(2, Math.min(n, Math.floor(plotW / 110)));
  const ticksX =
    n === 1
      ? [0]
      : Array.from(new Set(Array.from({ length: tickCount }, (_, i) => Math.round((i / (tickCount - 1)) * (n - 1)))));

  const nearest = (clientX: number) => {
    const box = wrap.current?.getBoundingClientRect();
    if (!box || n === 0) return null;
    if (n === 1) return 0;
    const px = clientX - box.left - padL;
    const i = Math.round((px / plotW) * (n - 1));
    return Math.min(n - 1, Math.max(0, i));
  };

  const active = hover;
  const activeX = active === null ? 0 : x(active);
  const tipAlign = active === null ? "center" : activeX < padL + 70 ? "start" : activeX > w - 90 ? "end" : "center";
  const describe = (i: number) =>
    `${labels[i]}: ${series.map((s) => `${s.label} ${formatValue(s.values[i] ?? 0)}`).join(t("، ", ", "))}`;

  return (
    <figure className="an-line">
      <div
        ref={wrap}
        className="an-line-plot"
        style={{ height: h }}
        tabIndex={0}
        role="group"
        aria-label={t(
          `${ariaLabel}. استعملي السهمين لقراءة كل يوم.`,
          `${ariaLabel}. Use the arrow keys to read each day.`
        )}
        aria-describedby={tableId}
        onPointerMove={(e) => setHover(nearest(e.clientX))}
        onPointerDown={(e) => setHover(nearest(e.clientX))}
        onPointerLeave={(e) => {
          if (e.pointerType === "mouse") setHover(null);
        }}
        onBlur={() => setHover(null)}
        onKeyDown={(e) => {
          const last = n - 1;
          let next: number | null = null;
          if (e.key === "ArrowLeft") next = hover === null ? last : Math.max(0, hover - 1);
          else if (e.key === "ArrowRight") next = hover === null ? last : Math.min(last, hover + 1);
          else if (e.key === "Home") next = 0;
          else if (e.key === "End") next = last;
          else if (e.key === "Escape") {
            setHover(null);
            return;
          } else return;
          e.preventDefault();
          setHover(next);
        }}
      >
        {width > 0 && (
          <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true" focusable="false">
            {ticksY.map((t, i) => (
              <g key={i}>
                <line className="an-gridline" x1={padL} x2={w - padR} y1={y(t)} y2={y(t)} />
                <text className="an-axis" x={padL - 8} y={y(t)} textAnchor="end" dominantBaseline="middle">
                  {formatValue(t)}
                </text>
              </g>
            ))}
            {ticksX.map((i) => (
              <text
                key={i}
                className="an-axis"
                x={x(i)}
                y={h - 8}
                textAnchor={n === 1 ? "middle" : i === 0 ? "start" : i === n - 1 ? "end" : "middle"}
              >
                {labels[i]}
              </text>
            ))}

            {series.map((s) => {
              const pts = s.values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
              return (
                <g key={s.key} className={`an-series is-${s.tone}`}>
                  {s.area && n > 1 && (
                    <polygon
                      className="an-series-area"
                      points={`${x(0)},${y(0)} ${pts} ${x(n - 1)},${y(0)}`}
                    />
                  )}
                  {n > 1 ? (
                    <polyline className="an-series-line" points={pts} />
                  ) : (
                    <circle className="an-series-dot" cx={x(0)} cy={y(s.values[0] ?? 0)} r={4} />
                  )}
                </g>
              );
            })}

            {active !== null && (
              <g>
                <line className="an-cursor" x1={activeX} x2={activeX} y1={padT} y2={padT + plotH} />
                {series.map((s) => (
                  <circle
                    key={s.key}
                    className={`an-series-dot is-${s.tone}`}
                    cx={activeX}
                    cy={y(s.values[active] ?? 0)}
                    r={4}
                  />
                ))}
              </g>
            )}
          </svg>
        )}

        {active !== null && width > 0 && (
          <div className={`an-tip is-${tipAlign}`} style={{ left: activeX }} aria-hidden="true">
            <span className="an-tip-date">{labels[active]}</span>
            {series.map((s) => (
              <span key={s.key} className="an-tip-row">
                <i className={`an-swatch is-${s.tone}`} />
                <span>{s.label}</span>
                <b>{formatValue(s.values[active] ?? 0)}</b>
              </span>
            ))}
          </div>
        )}
        {/* What the tooltip shows, said aloud for a screen reader as it moves. */}
        <span className="adm-sr" aria-live="polite">
          {active !== null ? describe(active) : ""}
        </span>
      </div>

      <table className="adm-sr" id={tableId}>
        <caption>{ariaLabel}</caption>
        <thead>
          <tr>
            <th scope="col">{t("التاريخ", "Date")}</th>
            {series.map((s) => (
              <th key={s.key} scope="col">
                {s.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {labels.map((l, i) => (
            <tr key={i}>
              <th scope="row">{l}</th>
              {series.map((s) => (
                <td key={s.key}>{formatValue(s.values[i] ?? 0)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}

/** The key above a line chart: which colour is which figure. */
export function ChartLegend({ items }: { items: { label: string; tone: "gold" | "ink" }[] }) {
  return (
    <ul className="an-legend" aria-hidden="true">
      {items.map((i) => (
        <li key={i.label}>
          <i className={`an-swatch is-${i.tone}`} />
          {i.label}
        </li>
      ))}
    </ul>
  );
}

/* ----------------------------------------------------------- funnel bars */

export type FunnelStep = { key: string; label: string; n: number; hint?: string };

/** Each step as a bar against the first, with its share of the first written out. */
export function FunnelBars({
  steps,
  shareOf,
}: {
  steps: FunnelStep[];
  /** How the first step reads after "12% of …" ("visitors"); its label when
   *  omitted. English wants it in lower case mid-sentence. */
  shareOf?: string;
}) {
  useLang();
  const base = Math.max(1, steps[0]?.n ?? 0);
  const of = shareOf ?? steps[0]?.label ?? "";
  return (
    <ol className="an-funnel">
      {steps.map((s, i) => {
        const share = (s.n / base) * 100;
        const strength = 0.92 - (0.6 * i) / Math.max(1, steps.length - 1);
        const shown = `${share < 10 ? share.toFixed(1).replace(/\.0$/, "") : Math.round(share)}%`;
        return (
          <li key={s.key} className="an-funnel-step">
            <div className="an-funnel-head">
              <span className="an-funnel-label">
                {s.label}
                {s.hint && <span className="an-funnel-hint">{s.hint}</span>}
              </span>
              <span className="an-funnel-n">{en(s.n)}</span>
            </div>
            <div className="an-funnel-track" aria-hidden="true">
              <span
                className="an-funnel-fill"
                style={{
                  width: `${Math.min(100, Math.max(s.n > 0 ? 2 : 0, share))}%`,
                  background: `color-mix(in srgb, var(--gold-deep) ${Math.round(strength * 100)}%, var(--sand))`,
                }}
              />
            </div>
            {i > 0 && (
              <span className="an-funnel-share">
                {steps[0].n > 0 ? t(`${shown} من ${of}`, `${shown} of ${of}`) : "—"}
              </span>
            )}
          </li>
        );
      })}
    </ol>
  );
}

/* -------------------------------------------------------------- bar list */

export type BarRow = {
  key: string;
  label: ReactNode;
  /** A muted second line, e.g. the raw path under a page name. */
  sub?: ReactNode;
  n: number;
};

/** A ranked list with a bar behind each row and, when a total is given, the
 *  row's share of it. */
export function BarList({
  rows,
  total,
  unit,
}: {
  rows: BarRow[];
  /** Shares are computed against this; omit to show counts only. */
  total?: number;
  /** Read out after each count, e.g. «زيارة» / "visits". */
  unit?: string;
}) {
  const max = Math.max(1, ...rows.map((r) => r.n));
  return (
    <ul className="an-bars">
      {rows.map((r, i) => {
        const strength = 0.3 + 0.6 * (1 - i / Math.max(1, rows.length - 1));
        const share = total && total > 0 ? (r.n / total) * 100 : null;
        return (
          <li key={r.key}>
            <span
              className="an-bar-fill"
              aria-hidden="true"
              style={{
                width: `${Math.max(2, (r.n / max) * 100)}%`,
                background: `color-mix(in srgb, var(--gold-deep) ${Math.round(strength * 100)}%, var(--sand))`,
              }}
            />
            <span className="an-bar-text">
              <span className="an-bar-label">{r.label}</span>
              {r.sub && <span className="an-bar-sub">{r.sub}</span>}
            </span>
            <span className="an-bar-value">
              {en(r.n)}
              {unit && <span className="adm-sr"> {unit}</span>}
              {share !== null && (
                <span className="an-bar-share">{share < 1 && share > 0 ? "<1" : Math.round(share)}%</span>
              )}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
