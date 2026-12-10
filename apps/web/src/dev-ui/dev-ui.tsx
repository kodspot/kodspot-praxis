// /dev/ui: every theme on sample screens, phone and laptop (DESIGN_SYSTEM.md section 3). On dev, and
// on a demo college. "Use this look" keeps it on this device, as Appearance does.
import { Button, cn } from '@praxis/ui';
import { Check, Laptop, Moon, Smartphone, Sun } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import type { Bootstrap } from '../api.ts';
import { BackLink } from '../back-link.tsx';
import { t } from '../messages.ts';
import { applyLook, chooseLook, isTheme, savedLook, THEMES, type ThemeKey } from '../themes.ts';
import { Attendance, Components, RecordEditor, Review, States, StudentHome } from './screens.tsx';

const SCREENS = [
  { key: 'home', label: 'Student home' },
  { key: 'record', label: 'Record editor' },
  { key: 'attendance', label: 'Attendance' },
  { key: 'review', label: 'Professor review' },
  { key: 'states', label: 'States' },
  { key: 'components', label: 'Components' },
] as const;
type ScreenKey = (typeof SCREENS)[number]['key'];

function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: ReactNode }[];
  onChange: (value: T) => void;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="inline-flex rounded-pill border border-border bg-surface-sunken p-1"
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          onClick={() => onChange(option.value)}
          className="inline-flex min-h-9 items-center gap-1.5 rounded-pill px-3.5 text-sm font-semibold text-text-muted transition-colors aria-checked:bg-surface-raised aria-checked:text-text aria-checked:shadow-raised"
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

const SCREEN_VIEWS: Record<ScreenKey, (props: { college: string; laptop: boolean }) => ReactNode> =
  {
    home: ({ college }) => <StudentHome college={college} />,
    record: ({ college }) => <RecordEditor college={college} />,
    attendance: ({ college, laptop }) => <Attendance college={college} laptop={laptop} />,
    review: ({ college, laptop }) => <Review college={college} laptop={laptop} />,
    states: ({ college }) => <States college={college} />,
    components: () => <Components />,
  };

export default function DevUi({ college }: { college: Bootstrap['tenant'] }) {
  const saved = document.documentElement.dataset;
  const [direction, setDirection] = useState<ThemeKey>(
    isTheme(saved.direction) ? saved.direction : 'mise',
  );
  const [mode, setMode] = useState<'light' | 'dark'>(saved.mode === 'dark' ? 'dark' : 'light');
  const [screen, setScreen] = useState<ScreenKey>('home');
  const [frame, setFrame] = useState<'phone' | 'laptop'>(
    window.innerWidth >= 1100 ? 'phone' : 'laptop',
  );
  const [kept, setKept] = useState(false);
  const current = THEMES.find((d) => d.key === direction) ?? THEMES[0];

  // On the whole page, as a chosen theme is: its bars, sheets and motion are then its own. Leaving
  // puts this device's look back.
  useEffect(() => applyLook(direction, mode), [direction, mode]);
  useEffect(
    () => () => {
      const look = savedLook();
      applyLook(look.theme, look.mode);
    },
    [],
  );

  function choose(next: string) {
    if (!isTheme(next)) return;
    setDirection(next);
    setMode(THEMES.find((d) => d.key === next)?.defaultMode ?? 'light');
    setKept(false);
  }

  function keep() {
    chooseLook(direction, mode);
    setKept(true);
  }

  const preview = SCREEN_VIEWS[screen]({ college: college.appName, laptop: frame === 'laptop' });
  return (
    <div className="min-h-dvh bg-backdrop text-text">
      <header className="glass sticky top-0 z-40 border-b border-border bg-surface/90 px-4 py-3">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-3">
          {/* The preview has no app menu of its own: this is the way back into the app. */}
          <BackLink to="/" label={t.nav.backTo(t.nav.today)} className="-ml-3" />
          <div className="mr-auto min-w-0">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent-ink">
              Design preview
            </p>
            <h1 className="font-display text-xl font-semibold">
              {current.name}{' '}
              <span className="font-body text-sm font-normal text-text-muted">
                · {current.fonts}
              </span>
            </h1>
          </div>
          <label className="inline-flex items-center gap-2 text-sm font-semibold">
            Theme
            <select
              value={direction}
              onChange={(event) => choose(event.target.value)}
              className="min-h-11 rounded-pill border border-border bg-surface-raised px-3 text-sm font-semibold text-text"
            >
              {THEMES.map((d) => (
                <option key={d.key} value={d.key}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>
          <Segmented
            label="Mode"
            value={mode}
            onChange={setMode}
            options={[
              { value: 'light', label: <Sun aria-label="Light" className="size-4" /> },
              { value: 'dark', label: <Moon aria-label="Dark" className="size-4" /> },
            ]}
          />
          <Segmented
            label="Frame"
            value={frame}
            onChange={setFrame}
            options={[
              { value: 'phone', label: <Smartphone aria-label="Phone" className="size-4" /> },
              { value: 'laptop', label: <Laptop aria-label="Laptop" className="size-4" /> },
            ]}
          />
          <Button size="sm" onClick={keep} variant={kept ? 'secondary' : 'primary'}>
            {kept ? <Check aria-hidden className="size-4" /> : null}
            {kept ? 'Kept on this device' : 'Use this look on this device'}
          </Button>
        </div>
        <nav aria-label="Screens" className="mx-auto mt-3 flex max-w-7xl gap-1 overflow-x-auto">
          {SCREENS.map((s) => (
            <button
              key={s.key}
              type="button"
              aria-pressed={screen === s.key}
              onClick={() => setScreen(s.key)}
              className="min-h-9 shrink-0 rounded-pill px-3.5 text-sm font-semibold text-text-muted aria-pressed:bg-accent aria-pressed:text-on-accent"
            >
              {s.label}
            </button>
          ))}
        </nav>
      </header>

      <p className="mx-auto max-w-3xl px-4 pt-5 text-center text-text-muted">{current.feel}</p>

      {frame === 'phone' ? (
        <div className="flex justify-center px-4 py-6">
          {/* transform makes the frame the containing block of fixed elements such as the tab bar. */}
          <div className="relative h-[820px] w-[390px] max-w-full overflow-hidden rounded-[46px] border-[10px] border-neutral-900 bg-neutral-900 shadow-2xl [transform:translateZ(0)]">
            <div className="h-full overflow-y-auto">{preview}</div>
          </div>
        </div>
      ) : (
        <div
          className={cn(
            'mx-auto my-6 max-w-[1280px] overflow-hidden rounded-lg border border-border shadow-overlay [transform:translateZ(0)]',
          )}
        >
          <div className="h-[820px] overflow-y-auto">{preview}</div>
        </div>
      )}
    </div>
  );
}
