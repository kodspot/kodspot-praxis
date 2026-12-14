// Small figures for dashboards (Kishan, 9 Dec 2026), to the dataviz rules: one hue (the college's
// accent, contrast-checked against the surface), thin marks rounded at the data end and square at
// the baseline, hairline grid, values on hover and focus, and every value also in a table.
import { useId, useState, type ReactNode } from 'react';
import { cn } from './basics.tsx';

/** A headline number with its label and an optional line under it. */
export function StatTile({
  label,
  value,
  note,
  className,
  onOpen,
}: {
  label: string;
  value: string;
  note?: ReactNode;
  className?: string;
  /** Given, the tile is a button to the list behind the number. */
  onOpen?: () => void;
}) {
  const body = (
    <>
      <span className="text-sm text-text-muted">{label}</span>
      <span className="font-display text-3xl font-semibold leading-tight">{value}</span>
      {note ? <span className="text-sm text-text-muted">{note}</span> : null}
    </>
  );
  const look = cn(
    'flex min-w-0 flex-col gap-1 rounded-lg border border-border bg-surface-raised p-4 text-left',
    className,
  );
  return onOpen ? (
    <button
      type="button"
      onClick={onOpen}
      className={cn(
        look,
        'cursor-pointer transition-colors hover:border-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
      )}
    >
      {body}
    </button>
  ) : (
    <div className={look}>{body}</div>
  );
}

const HEIGHT = 140;
const BAR = 24;
const SLOT = 44;
const TOP = 18;

/** Clean ticks for an axis from 0: 0, then two or three round steps to the top. */
function ticks(max: number): number[] {
  if (max <= 0) return [0, 1];
  const raw = max / 3;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * power).find((s) => s >= raw) ?? raw;
  const out = [0];
  while ((out.at(-1) ?? 0) < max) out.push((out.at(-1) ?? 0) + step);
  return out;
}

/**
 * Columns over time, one series. The last column and the tallest carry their value; every column
 * shows it on hover or focus, and the table under the chart holds them all.
 */
export function ColumnChart({
  title,
  data,
  tableLabel,
  columnLabel,
  valueLabel,
}: {
  title: string;
  data: { key: string; label: string; value: number }[];
  tableLabel: string;
  columnLabel: string;
  valueLabel: string;
}) {
  const [active, setActive] = useState<number | null>(null);
  const id = useId();
  const axis = ticks(Math.max(...data.map((d) => d.value), 0));
  const top = axis.at(-1) ?? 1;
  const y = (v: number) => TOP + (HEIGHT - TOP) * (1 - v / top);
  const width = 40 + data.length * SLOT;
  const tallest = data.reduce((best, d, i) => (d.value > (data[best]?.value ?? 0) ? i : best), 0);
  return (
    <figure className="flex flex-col gap-2">
      <figcaption className="font-display text-lg font-semibold">{title}</figcaption>
      <div className="relative overflow-x-auto">
        <svg
          viewBox={`0 0 ${width} ${HEIGHT + 24}`}
          className="h-auto w-full min-w-[22rem] text-text-muted"
          role="group"
          aria-labelledby={`${id}-title`}
        >
          <title id={`${id}-title`}>{title}</title>
          {axis.map((tick) => (
            <g key={tick} aria-hidden>
              <line
                x1={36}
                x2={width}
                y1={y(tick)}
                y2={y(tick)}
                stroke="var(--border)"
                strokeWidth={1}
              />
              <text
                x={30}
                y={y(tick) + 4}
                textAnchor="end"
                fontSize={11}
                fill="currentColor"
                className="tabular"
              >
                {tick.toLocaleString('en-IN')}
              </text>
            </g>
          ))}
          {data.map((d, i) => {
            const x = 40 + i * SLOT + (SLOT - BAR) / 2;
            const h = HEIGHT - y(d.value);
            const r = Math.min(4, h);
            const labelled = i === data.length - 1 || (i === tallest && d.value > 0);
            return (
              <g
                key={d.key}
                tabIndex={0}
                role="img"
                aria-label={`${d.label}: ${d.value.toLocaleString('en-IN')} ${valueLabel}`}
                onPointerEnter={() => setActive(i)}
                onPointerLeave={() => setActive(null)}
                onFocus={() => setActive(i)}
                onBlur={() => setActive(null)}
                className="outline-none focus-visible:[&>rect.hit]:stroke-[var(--focus-ring)]"
              >
                {/* The hit area is the whole slot, not the painted pixels. */}
                <rect
                  className="hit"
                  x={40 + i * SLOT}
                  y={TOP}
                  width={SLOT}
                  height={HEIGHT - TOP}
                  fill="transparent"
                  strokeWidth={2}
                />
                {h > 0 ? (
                  <path
                    d={`M${x},${HEIGHT} V${HEIGHT - h + r} Q${x},${HEIGHT - h} ${x + r},${HEIGHT - h} H${x + BAR - r} Q${x + BAR},${HEIGHT - h} ${x + BAR},${HEIGHT - h + r} V${HEIGHT} Z`}
                    fill="var(--accent)"
                    opacity={active === null || active === i ? 1 : 0.55}
                  />
                ) : null}
                {labelled ? (
                  <text
                    x={x + BAR / 2}
                    y={HEIGHT - h - 6}
                    textAnchor="middle"
                    fontSize={12}
                    fontWeight={600}
                    fill="var(--text)"
                  >
                    {d.value.toLocaleString('en-IN')}
                  </text>
                ) : null}
                <text
                  x={x + BAR / 2}
                  y={HEIGHT + 16}
                  textAnchor="middle"
                  fontSize={11}
                  fill="currentColor"
                >
                  {d.label}
                </text>
              </g>
            );
          })}
        </svg>
        {active !== null && data[active] ? (
          <div
            role="presentation"
            className="pointer-events-none absolute top-0 rounded-md border border-border bg-surface-raised px-3 py-2 text-sm shadow-overlay"
            style={{ left: `${((40 + active * SLOT) / width) * 100}%` }}
          >
            <span className="block font-semibold">
              {data[active].value.toLocaleString('en-IN')}
            </span>
            <span className="block text-text-muted">{data[active].label}</span>
          </div>
        ) : null}
      </div>
      <details className="text-sm">
        <summary className="cursor-pointer font-semibold text-accent-ink">{tableLabel}</summary>
        <table className="mt-2 w-full max-w-sm text-left">
          <thead>
            <tr>
              <th className="py-1 pr-4 font-semibold">{columnLabel}</th>
              <th className="py-1 text-right font-semibold">{valueLabel}</th>
            </tr>
          </thead>
          <tbody>
            {data.map((d) => (
              <tr key={d.key} className="border-t border-border">
                <td className="py-1 pr-4">{d.label}</td>
                <td className="tabular py-1 text-right">{d.value.toLocaleString('en-IN')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}

/**
 * Named rows, each with a bar against its own whole and its figure printed: attendance by batch,
 * the dishes cooked most. The figure is text, so nothing hides behind a hover.
 */
export function MeterList({
  items,
}: {
  items: { key: string; name: string; share: number | null; figure: string }[];
}) {
  return (
    <ul className="flex flex-col gap-3">
      {items.map((item) => (
        <li
          key={item.key}
          className="grid grid-cols-1 gap-1 sm:grid-cols-[minmax(6rem,12rem)_1fr_4rem] sm:items-center sm:gap-3"
        >
          <span className="truncate font-medium">{item.name}</span>
          <span aria-hidden className="block h-2 overflow-hidden rounded-full bg-accent-soft">
            <span
              className="block h-full rounded-full bg-accent"
              style={{ width: `${Math.max(0, Math.min(1, item.share ?? 0)) * 100}%` }}
            />
          </span>
          <span className="tabular text-sm font-semibold sm:text-right">{item.figure}</span>
        </li>
      ))}
    </ul>
  );
}
