import { Field } from '@base-ui/react/field';
import { Popover } from '@base-ui/react/popover';
import { CalendarDays, ChevronLeft, ChevronRight, Clock } from 'lucide-react';
import {
  useEffect,
  useId,
  useRef,
  useState,
  type InputHTMLAttributes,
  type KeyboardEvent,
} from 'react';
import { cn, IconButton } from './basics.tsx';
import { control, type FieldProps } from './fields.tsx';

// A day, a time or both, in the app's own style (Kishan, 28 Dec 2026: the browser's picker followed
// no theme). The field stays the platform's own input, so it is typed into, read out, validated and
// sent as before; only the popup is ours. Its own module, as the select's: it loads where used.

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
// The week starts on Monday, as a college's does.
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

const pad = (n: number) => String(n).padStart(2, '0');
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** Noon, so no change of clocks moves it to the day before. */
const dayOf = (text: string) => new Date(`${text}T12:00:00`);
const plusDays = (text: string, n: number) => {
  const d = dayOf(text);
  d.setDate(d.getDate() + n);
  return iso(d);
};
/** The same day n months on, or that month's last day when it is shorter. */
export const plusMonths = (text: string, n: number) => {
  const d = dayOf(text);
  const wanted = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + n);
  d.setDate(Math.min(wanted, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
  return iso(d);
};
/** The month a day is in, as whole weeks from Monday; null where another month's day would be. */
export const weeksOf = (text: string): (string | null)[][] => {
  const first = `${text.slice(0, 8)}01`;
  const lead = (dayOf(first).getDay() + 6) % 7;
  const length = dayOf(plusDays(plusMonths(first, 1), -1)).getDate();
  const cells: (string | null)[] = Array.from({ length: lead }, () => null);
  for (let i = 0; i < length; i++) cells.push(plusDays(first, i));
  while (cells.length % 7 !== 0) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, w) => cells.slice(w * 7, w * 7 + 7));
};
const longDay = (text: string) => {
  const d = dayOf(text);
  return `${DAYS[(d.getDay() + 6) % 7]}, ${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
};
const hourName = (h: number) => `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? 'am' : 'pm'}`;

const choice =
  'inline-flex min-h-10 items-center justify-center rounded-sm px-1 text-sm text-text transition-colors hover:bg-accent-soft disabled:pointer-events-none disabled:opacity-35';
const chosen = 'bg-accent font-semibold text-on-accent hover:bg-accent';

function Calendar({
  value,
  min,
  max,
  onPick,
}: {
  value: string;
  min: string;
  max: string;
  onPick: (day: string) => void;
}) {
  const today = iso(new Date());
  const clamp = (day: string) => (day < min ? min : day > max ? max : day);
  /** The day the keyboard is on; the month shown is its month. */
  const [at, setAt] = useState(clamp(value || today));
  const [view, setView] = useState<'days' | 'years' | 'months'>('days');
  const grid = useRef<HTMLDivElement>(null);
  // Moved by the keyboard: the new day takes the focus once it is drawn.
  const follow = useRef(true);
  useEffect(() => {
    if (view !== 'days') {
      grid.current?.querySelector<HTMLElement>('[data-at]')?.focus();
      grid.current?.querySelector('[data-at]')?.scrollIntoView({ block: 'center' });
    } else if (follow.current) grid.current?.querySelector<HTMLElement>('[data-at]')?.focus();
    follow.current = false;
  }, [at, view]);
  const year = Number(at.slice(0, 4));
  const month = Number(at.slice(5, 7)) - 1;
  const move = (e: KeyboardEvent) => {
    const column = (dayOf(at).getDay() + 6) % 7;
    const next = {
      ArrowLeft: () => plusDays(at, -1),
      ArrowRight: () => plusDays(at, 1),
      ArrowUp: () => plusDays(at, -7),
      ArrowDown: () => plusDays(at, 7),
      Home: () => plusDays(at, -column),
      End: () => plusDays(at, 6 - column),
      PageUp: () => plusMonths(at, e.shiftKey ? -12 : -1),
      PageDown: () => plusMonths(at, e.shiftKey ? 12 : 1),
    }[e.key];
    if (!next) return;
    e.preventDefault();
    follow.current = true;
    setAt(clamp(next()));
  };
  if (view === 'years') {
    const from = Number(min.slice(0, 4));
    const years = Array.from({ length: Number(max.slice(0, 4)) - from + 1 }, (_, i) => from + i);
    return (
      <div
        ref={grid}
        role="group"
        aria-label="Choose the year"
        className="grid h-72 grid-cols-4 gap-1 overflow-y-auto"
      >
        {years.map((y) => (
          <button
            key={y}
            type="button"
            data-at={y === year ? '' : undefined}
            aria-pressed={y === year}
            className={cn(choice, 'tabular', y === year && chosen)}
            onClick={() => {
              setAt(clamp(plusMonths(at, (y - year) * 12)));
              setView('months');
            }}
          >
            {y}
          </button>
        ))}
      </div>
    );
  }
  if (view === 'months')
    return (
      <div
        ref={grid}
        role="group"
        aria-label={`Choose the month of ${year}`}
        className="grid grid-cols-3 gap-1"
      >
        {MONTHS.map((name, i) => {
          const of = `${year}-${pad(i + 1)}`;
          return (
            <button
              key={name}
              type="button"
              data-at={i === month ? '' : undefined}
              aria-pressed={i === month}
              disabled={of < min.slice(0, 7) || of > max.slice(0, 7)}
              className={cn(choice, 'min-h-12', i === month && chosen)}
              onClick={() => {
                follow.current = true;
                setAt(clamp(plusMonths(at, i - month)));
                setView('days');
              }}
            >
              {name}
            </button>
          );
        })}
      </div>
    );
  return (
    <div>
      <div className="mb-1 flex items-center justify-between">
        <IconButton
          label="Previous month"
          disabled={at.slice(0, 7) <= min.slice(0, 7)}
          onClick={() => setAt(clamp(plusMonths(at, -1)))}
        >
          <ChevronLeft aria-hidden className="size-5" />
        </IconButton>
        <button
          type="button"
          className="min-h-10 rounded-pill px-3 font-semibold text-text hover:bg-surface-sunken"
          aria-label={`${MONTHS[month]} ${year}. Choose another year`}
          onClick={() => setView('years')}
        >
          {MONTHS[month]} {year}
        </button>
        <IconButton
          label="Next month"
          disabled={at.slice(0, 7) >= max.slice(0, 7)}
          onClick={() => setAt(clamp(plusMonths(at, 1)))}
        >
          <ChevronRight aria-hidden className="size-5" />
        </IconButton>
      </div>
      <div ref={grid} role="grid" aria-label={`${MONTHS[month]} ${year}`} onKeyDown={move}>
        <div role="row" className="grid grid-cols-7 gap-0.5">
          {DAYS.map((d) => (
            <span
              key={d}
              role="columnheader"
              aria-label={d}
              className="py-1 text-center text-xs font-semibold text-text-muted"
            >
              {d.slice(0, 2)}
            </span>
          ))}
        </div>
        {weeksOf(at).map((week) => (
          <div key={week.find(Boolean)} role="row" className="grid grid-cols-7 gap-0.5">
            {week.map((day, i) =>
              day === null ? (
                // A blank corner of the month has no name but its place in the week.
                // oxlint-disable-next-line react/no-array-index-key
                <span key={i} role="gridcell" />
              ) : (
                <div key={day} role="gridcell" aria-selected={day === value} className="contents">
                  <button
                    type="button"
                    data-at={day === at ? '' : undefined}
                    tabIndex={day === at ? 0 : -1}
                    disabled={day < min || day > max}
                    aria-label={longDay(day)}
                    aria-current={day === today ? 'date' : undefined}
                    className={cn(
                      choice,
                      'tabular',
                      day === today && 'font-bold text-accent-ink underline underline-offset-4',
                      day === value && cn(chosen, 'text-on-accent'),
                    )}
                    onClick={() => onPick(day)}
                  >
                    {Number(day.slice(8))}
                  </button>
                </div>
              ),
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

/** An hour, then the minutes by fives; any other minute is typed into the field. */
function Clockface({
  value,
  onPick,
}: {
  value: string;
  onPick: (time: string, done: boolean) => void;
}) {
  const hour = value ? Number(value.slice(0, 2)) : null;
  const minute = value ? Number(value.slice(3, 5)) : null;
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.querySelector<HTMLElement>('[data-at]')?.focus();
  }, []);
  return (
    <div ref={box} className="flex flex-col gap-2">
      <div role="group" aria-label="Hour" className="grid grid-cols-6 gap-1">
        {Array.from({ length: 24 }, (_, h) => (
          <button
            key={h}
            type="button"
            data-at={h === (hour ?? 9) ? '' : undefined}
            aria-pressed={h === hour}
            className={cn(choice, 'whitespace-nowrap text-xs', h === hour && chosen)}
            onClick={() => onPick(`${pad(h)}:${pad(minute ?? 0)}`, false)}
          >
            {hourName(h)}
          </button>
        ))}
      </div>
      <div
        role="group"
        aria-label="Minutes"
        className="grid grid-cols-6 gap-1 border-t border-border pt-2"
      >
        {Array.from({ length: 12 }, (_, i) => i * 5).map((m) => (
          <button
            key={m}
            type="button"
            aria-pressed={m === minute}
            disabled={hour === null}
            className={cn(choice, 'tabular text-xs', m === minute && chosen)}
            onClick={() => onPick(`${pad(hour ?? 0)}:${pad(m)}`, true)}
          >
            :{pad(m)}
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * A day (`date`), a time (`time`) or both (`datetime-local`). Called like TextField, with the
 * native values: `2026-12-28`, `12:30`, `2026-12-28T12:30`.
 */
export function PickerField({
  label,
  description,
  error,
  className,
  type,
  min,
  max,
  disabled,
  ...input
}: FieldProps & { type: 'date' | 'time' | 'datetime-local' } & Omit<
    InputHTMLAttributes<HTMLInputElement>,
    'type'
  >) {
  const [open, setOpen] = useState(false);
  /** The field's value when the popup opened, then as it is picked. */
  const [now, setNow] = useState('');
  const field = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const labelId = useId();
  const show = (next: boolean) => {
    if (next) setNow(field.current?.value ?? '');
    setOpen(next);
  };
  /** Written as if typed, so a controlled field, a form and its reset all see it. */
  const write = (value: string) => {
    const el = field.current;
    if (!el) return;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    setNow(value);
  };
  const day = type === 'time' ? '' : now.slice(0, 10);
  const time = type === 'time' ? now : type === 'date' ? '' : now.slice(11, 16);
  return (
    <Field.Root invalid={!!error} className={cn('flex min-w-0 flex-col gap-1.5', className)}>
      <Field.Label id={labelId} className="text-sm font-semibold text-text">
        {label}
      </Field.Label>
      <Popover.Root open={open} onOpenChange={show}>
        <div ref={box} className="relative">
          <Field.Control
            {...input}
            ref={field}
            type={type}
            min={min}
            max={max}
            disabled={disabled}
            className={cn(control, 'pr-12')}
            aria-invalid={!!error || undefined}
          />
          {/* Under a finger the field opens our popup, not the phone's; a keyboard and a screen
              reader still reach the field itself. */}
          {disabled ? null : (
            <span
              aria-hidden
              className="absolute inset-0 hidden pointer-coarse:block"
              onClick={() => show(true)}
            />
          )}
          <Popover.Trigger
            disabled={disabled}
            aria-label={type === 'time' ? 'Open the clock' : 'Open the calendar'}
            aria-describedby={labelId}
            className="absolute inset-y-0 right-1 my-auto inline-flex size-10 items-center justify-center rounded-pill text-text-muted hover:text-text disabled:opacity-40"
          >
            {type === 'time' ? (
              <Clock aria-hidden className="size-5" />
            ) : (
              <CalendarDays aria-hidden className="size-5" />
            )}
          </Popover.Trigger>
        </div>
        <Popover.Portal>
          <Popover.Positioner
            anchor={box}
            align="start"
            sideOffset={6}
            collisionPadding={8}
            className="z-[60] outline-none"
          >
            <Popover.Popup
              aria-label={type === 'time' ? 'Choose a time' : 'Choose a day'}
              aria-describedby={labelId}
              initialFocus={false}
              className="glass max-h-(--available-height) w-[min(20rem,calc(100vw-1rem))] overflow-y-auto rounded-md border border-border bg-surface-raised p-3 text-text shadow-overlay outline-none transition-[opacity,transform] duration-(--duration-2) data-ending-style:opacity-0 data-starting-style:-translate-y-1 data-starting-style:opacity-0"
            >
              {type === 'time' ? null : (
                <Calendar
                  value={day}
                  min={String(min ?? '1940-01-01').slice(0, 10)}
                  max={String(max ?? '2100-12-31').slice(0, 10)}
                  onPick={(picked) => {
                    write(type === 'date' ? picked : `${picked}T${time || '09:00'}`);
                    if (type === 'date') setOpen(false);
                  }}
                />
              )}
              {type === 'date' || (type === 'datetime-local' && !day) ? null : (
                <div className={type === 'time' ? undefined : 'mt-3 border-t border-border pt-3'}>
                  <Clockface
                    value={time}
                    onPick={(picked, done) => {
                      write(type === 'time' ? picked : `${day}T${picked}`);
                      if (done) setOpen(false);
                    }}
                  />
                </div>
              )}
              {input.required || !now || type === 'datetime-local' ? null : (
                <button
                  type="button"
                  className="mt-2 min-h-10 w-full rounded-pill text-sm font-semibold text-text-muted hover:bg-surface-sunken"
                  onClick={() => {
                    write('');
                    setOpen(false);
                  }}
                >
                  Clear
                </button>
              )}
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
      {description ? (
        <Field.Description className="text-sm text-text-muted">{description}</Field.Description>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm font-medium text-danger">
          {error}
        </p>
      ) : null}
    </Field.Root>
  );
}
