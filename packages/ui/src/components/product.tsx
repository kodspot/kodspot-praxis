// Pieces specific to a food-production lab: dish art, the lab ticket, ingredient lines, photos,
// the attendance code, the roster and the rating.
import { Camera, Clock, PencilLine, Star, Users, X } from 'lucide-react';
import { useEffect, useId, useState, type ReactNode } from 'react';
import { Avatar, Badge, cn, StatusPill } from './basics.tsx';

/** A small seeded random generator, so the same dish always draws the same plate. */
function seeded(seed: string): () => number {
  let h = 2_166_136_261;
  for (const char of seed) h = Math.imul(h ^ char.charCodeAt(0), 16_777_619);
  return () => {
    h += 0x6d2b79f5;
    let t = h;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function blob(cx: number, cy: number, r: number, rand: () => number, points = 9): string {
  const pts = Array.from({ length: points }, (_, i) => {
    const angle = (i / points) * Math.PI * 2;
    const radius = r * (0.78 + rand() * 0.34);
    return [cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius] as const;
  });
  // Closed Catmull-Rom curve through the points, as cubic Béziers.
  const at = (i: number) => pts[(i + points) % points] ?? [cx, cy];
  let d = `M${at(0)[0].toFixed(1)},${at(0)[1].toFixed(1)}`;
  for (let i = 0; i < points; i++) {
    const [p0, p1, p2, p3] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += `C${c1[0]?.toFixed(1)},${c1[1]?.toFixed(1)} ${c2[0]?.toFixed(1)},${c2[1]?.toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
  }
  return `${d}Z`;
}

const PALETTES = [
  ['#d9822b', '#b5541b', '#f3c06b', '#3f8f3a'], // curry
  ['#5e9e3a', '#87b84e', '#d4e79a', '#e8473b'], // greens
  ['#efe2c2', '#e3cc98', '#d9a441', '#3f8f3a'], // rice
  ['#7a3b2e', '#c46a4f', '#f2d1b3', '#e8b04a'], // dessert
  ['#d8432b', '#f06a3f', '#ffd166', '#2e7d32'], // tomato
] as const;

// The dish name picks a believable colour: rice is pale, curries are amber, greens are green.
const PALETTE_WORDS: [RegExp, number][] = [
  [/rice|biryani|pulao|idli|dosa|upma|khichdi|bread|pasta/i, 2],
  [/sambar|curry|dal|masala|korma|chettinad|makhani|gravy|stew/i, 0],
  [/salad|poriyal|sabzi|palak|cabbage|beans|greens|thoran|pesto/i, 1],
  [/kesari|halwa|caramel|cake|kheer|payasam|ladoo|pudding|dessert|tart|mousse/i, 3],
  [/tomato|soup|rasam|tikka|tandoori|chutney|arrabbiata/i, 4],
];

function paletteFor(name: string): number | undefined {
  return PALETTE_WORDS.find(([words]) => words.test(name))?.[1];
}

/** An original, generated top-down plate for a dish. Used until a real photo exists. */
export function DishArt({ name, className }: { name: string; className?: string }) {
  const id = useId();
  const rand = seeded(name);
  const picked = Math.floor(rand() * PALETTES.length);
  const palette = PALETTES[paletteFor(name) ?? picked] ?? PALETTES[0];
  const [base, mid, top, garnish] = palette;
  const garnishDots = Array.from(
    { length: 7 },
    () => [70 + rand() * 60, 70 + rand() * 60, 2 + rand() * 3] as const,
  );
  return (
    <svg viewBox="0 0 200 200" role="img" aria-label={name} className={cn('block', className)}>
      <defs>
        <filter id={`${id}-shadow`} x="-20%" y="-20%" width="140%" height="140%">
          <feDropShadow dx="0" dy="6" stdDeviation="7" floodOpacity="0.28" />
        </filter>
        <radialGradient id={`${id}-plate`} cx="45%" cy="40%" r="65%">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="100%" stopColor="#ece7dd" />
        </radialGradient>
      </defs>
      <circle cx="100" cy="100" r="86" fill={`url(#${id}-plate)`} filter={`url(#${id}-shadow)`} />
      <circle cx="100" cy="100" r="66" fill="none" stroke="#00000010" strokeWidth="1.5" />
      <path d={blob(100, 102, 46, rand)} fill={base} />
      <path d={blob(96 + rand() * 10, 96 + rand() * 8, 30, rand, 8)} fill={mid} opacity="0.92" />
      <path d={blob(104, 100, 15, rand, 7)} fill={top} />
      {garnishDots.map(([x, y, r], i) => (
        <circle key={i} cx={x} cy={y} r={r} fill={garnish} opacity="0.9" />
      ))}
      <path
        d="M48 128 Q72 150 104 146"
        fill="none"
        stroke={mid}
        strokeWidth="3"
        strokeLinecap="round"
        opacity="0.55"
      />
    </svg>
  );
}

/** Today's lab as a kitchen order ticket (KOT) clipped to the rail. */
export function SessionTicket({
  number,
  title,
  when,
  batch,
  dishes,
  status,
  statusLabel,
  action,
}: {
  number: string;
  title: string;
  when: string;
  batch: string;
  dishes: string[];
  status: string;
  statusLabel: string;
  action?: ReactNode;
}) {
  return (
    <article className="relative overflow-hidden rounded-lg border border-border bg-surface-raised shadow-raised [mask-image:radial-gradient(circle_at_50%_0,transparent_7px,#000_7.5px)] [mask-size:22px_100%] [mask-repeat:repeat-x] in-data-[direction=glass]:[mask-image:none]">
      <div className="flex items-center justify-between border-b border-dashed border-border px-5 pb-3 pt-5">
        <span className="font-mono text-xs font-semibold uppercase tracking-[0.18em] text-text-muted">
          KOT {number}
        </span>
        <StatusPill status={status} label={statusLabel} />
      </div>
      <div className="px-5 py-4">
        <h3 className="font-display text-2xl font-semibold tracking-tight in-data-[direction=pass]:text-3xl">
          {title}
        </h3>
        <p className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-text-muted">
          <span className="inline-flex items-center gap-1.5">
            <Clock aria-hidden className="size-4" />
            {when}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Users aria-hidden className="size-4" />
            {batch}
          </span>
        </p>
        {/* Focusable, so the row scrolls by keyboard too. */}
        <ul className="mt-4 flex gap-3 overflow-x-auto pb-1" aria-label="Menu" tabIndex={0}>
          {dishes.map((dish) => (
            <li key={dish} className="flex w-24 shrink-0 flex-col items-center gap-1.5 text-center">
              <DishArt name={dish} className="size-20" />
              <span className="text-xs font-semibold leading-tight">{dish}</span>
            </li>
          ))}
        </ul>
      </div>
      {action ? (
        <div className="border-t border-dashed border-border px-5 py-4">{action}</div>
      ) : null}
    </article>
  );
}

/** One line of the ingredient table, as on the paper sheet. */
export function IngredientLine({
  name,
  quantity,
  unit,
  prep,
  manual,
  manualLabel = 'Changed by you',
  amount,
  rate,
}: {
  name: string;
  quantity: string;
  unit: string;
  prep?: string;
  manual?: boolean;
  manualLabel?: string;
  /** What the line costs, as text ("₹950.00", "No rate"). */
  amount?: string;
  /** The rate it was costed at, and where it came from. */
  rate?: string;
}) {
  return (
    <li className="flex min-h-14 items-center gap-3 border-b border-border px-1 py-2 last:border-b-0">
      <div className="min-w-0 flex-1">
        <p className="truncate font-semibold">{name}</p>
        {prep ? <p className="truncate text-sm text-text-muted">{prep}</p> : null}
        {rate ? <p className="text-xs text-text-muted">{rate}</p> : null}
      </div>
      {manual ? (
        <span title={manualLabel} className="text-accent-ink">
          <PencilLine aria-label={manualLabel} className="size-4" />
        </span>
      ) : null}
      <span className="tabular flex min-w-20 flex-col items-end text-right">
        <span className="font-display text-lg font-semibold">
          {quantity} <span className="font-body text-sm font-semibold text-text-muted">{unit}</span>
        </span>
        {amount ? <span className="text-sm font-semibold">{amount}</span> : null}
      </span>
    </li>
  );
}

export function PhotoGrid({
  photos,
  max,
  addLabel,
  countLabel,
  onAdd,
  onRemove,
  removeLabel,
  busy = false,
}: {
  /** With a src, the photo itself; without, the dish's drawing (the design preview). */
  photos: { id: string; name: string; credit?: string; src?: string }[];
  max: number;
  addLabel: string;
  countLabel: string;
  onAdd?: () => void;
  onRemove?: (id: string) => void;
  removeLabel?: (name: string) => string;
  busy?: boolean;
}) {
  return (
    <div>
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
        {photos.map((photo) => (
          <figure
            key={photo.id}
            className="relative aspect-square overflow-hidden rounded-md bg-surface-sunken"
          >
            {photo.src ? (
              <img
                src={photo.src}
                alt={photo.name}
                loading="lazy"
                className="size-full object-cover"
              />
            ) : (
              <DishArt name={photo.name} className="size-full scale-110" />
            )}
            {onRemove ? (
              <button
                type="button"
                onClick={() => onRemove(photo.id)}
                disabled={busy}
                aria-label={removeLabel ? removeLabel(photo.name) : photo.name}
                className="absolute right-1 top-1 inline-flex size-9 items-center justify-center rounded-full bg-black/55 text-white disabled:opacity-50"
              >
                <X aria-hidden className="size-4" />
              </button>
            ) : null}
            {photo.credit ? (
              <figcaption className="absolute inset-x-0 bottom-0 truncate bg-black/45 px-2 py-1 text-[11px] font-medium text-white">
                {photo.credit}
              </figcaption>
            ) : null}
          </figure>
        ))}
        {photos.length < max ? (
          <button
            type="button"
            onClick={onAdd}
            disabled={busy}
            className="flex aspect-square flex-col items-center justify-center gap-1 rounded-md border-2 border-dashed border-border text-sm font-semibold text-text-muted transition-colors hover:border-accent hover:text-accent-ink"
          >
            <Camera aria-hidden className="size-6" />
            {addLabel}
          </button>
        ) : null}
      </div>
      <p className="tabular mt-2 text-sm text-text-muted">{countLabel}</p>
    </div>
  );
}

/**
 * Demo of the rotating attendance code: a new pattern every step, with a countdown ring.
 * shortcut: a pattern, not a real QR; Phase 8 draws real codes from the signed payload.
 */
export function QrPreview({ stepSeconds = 5, label }: { stepSeconds?: number; label: string }) {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setTick((t) => t + 1), stepSeconds * 1000);
    return () => clearInterval(timer);
  }, [stepSeconds]);
  const rand = seeded(`step-${tick}`);
  const size = 25;
  const finder = (x: number, y: number) =>
    (x < 7 && y < 7) || (x >= size - 7 && y < 7) || (x < 7 && y >= size - 7);
  const cells: [number, number][] = [];
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) if (!finder(x, y) && rand() > 0.52) cells.push([x, y]);
  const corners = [
    [0, 0],
    [size - 7, 0],
    [0, size - 7],
  ] as const;
  return (
    <div className="relative mx-auto aspect-square w-full max-w-80">
      <svg viewBox="0 0 120 120" className="absolute inset-0 size-full -rotate-90" aria-hidden>
        <circle cx="60" cy="60" r="57" fill="none" stroke="var(--border)" strokeWidth="3" />
        <circle
          key={tick}
          cx="60"
          cy="60"
          r="57"
          fill="none"
          stroke="var(--accent)"
          strokeWidth="3"
          strokeLinecap="round"
          pathLength={100}
          strokeDasharray="100"
          style={{ animation: `qr-countdown ${stepSeconds}s linear forwards` }}
        />
      </svg>
      {/* The square fits inside the ring: half its side is the radius over the square root of 2. */}
      <div className="absolute inset-[17%] rounded-md bg-white p-2.5">
        <svg viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label} className="size-full">
          {cells.map(([x, y]) => (
            <rect key={`${x}-${y}`} x={x} y={y} width="1.02" height="1.02" fill="#111" />
          ))}
          {corners.map(([x, y]) => (
            <g key={`${x}-${y}`}>
              <rect x={x} y={y} width="7" height="7" fill="#111" />
              <rect x={x + 1} y={y + 1} width="5" height="5" fill="#fff" />
              <rect x={x + 2} y={y + 2} width="3" height="3" fill="#111" />
            </g>
          ))}
        </svg>
      </div>
    </div>
  );
}

export function RosterRow({
  name,
  detail,
  status,
  statusLabel,
  time,
  flag,
}: {
  name: string;
  detail: string;
  status: string;
  statusLabel: string;
  time?: string;
  flag?: string;
}) {
  return (
    <li className="flex min-h-16 items-center gap-3 border-b border-border py-2.5 last:border-b-0">
      <Avatar name={name} />
      <div className="min-w-0 flex-1">
        <p className="truncate font-semibold">{name}</p>
        <p className="truncate text-sm text-text-muted">{detail}</p>
      </div>
      {flag ? <Badge tone="warning">{flag}</Badge> : null}
      <div className="flex flex-col items-end gap-1">
        <StatusPill status={status} label={statusLabel} />
        {time ? <span className="tabular text-xs text-text-muted">{time}</span> : null}
      </div>
    </li>
  );
}

/** 1 to 5 stars as a radio group, so it works by keyboard and screen reader. */
export function Rating({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
}) {
  const name = useId();
  return (
    <fieldset>
      <legend className="mb-2 text-sm font-semibold">{label}</legend>
      <div className="flex gap-1">
        {[1, 2, 3, 4, 5].map((n) => (
          <label key={n} className="cursor-pointer">
            <input
              type="radio"
              name={name}
              value={n}
              checked={value === n}
              onChange={() => onChange(n)}
              className="peer sr-only"
            />
            <span className="sr-only">{n} of 5</span>
            <Star
              aria-hidden
              className={cn(
                'size-9 rounded-sm transition-transform peer-focus-visible:outline-2 peer-focus-visible:outline-focus-ring active:scale-90',
                n <= value ? 'fill-accent text-accent' : 'text-border',
              )}
            />
          </label>
        ))}
      </div>
    </fieldset>
  );
}
