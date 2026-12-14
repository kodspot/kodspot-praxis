// Appearance (Kishan, 10 Dec 2026): a look for this device only. Every theme of packages/ui's
// styles.css, in light, dark or the phone's own setting. Each card is drawn in its own theme, and
// choosing one changes every screen at once. Nothing is sent to the server, so it works offline
// and needs no loading, error or permission states.
import { Button, Card, PageHeader, SelectField, cn } from '@praxis/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { Check, Monitor, Moon, Palette, Sun } from 'lucide-react';
import { useState, useSyncExternalStore, type ReactNode } from 'react';
import { Notice, Problem, useAction } from '../action.tsx';
import { apiJson, can, type Bootstrap, type Me } from '../api.ts';
import { ap } from '../messages-appearance.ts';
import { Shell } from '../shell.tsx';
import {
  chooseLook,
  chooseMode,
  LOOK_CHANGED,
  savedLook,
  THEMES,
  type ModeChoice,
  type ThemeKey,
} from '../themes.ts';

const MODES: { value: ModeChoice; icon: ReactNode }[] = [
  { value: 'light', icon: <Sun aria-hidden className="size-4" /> },
  { value: 'dark', icon: <Moon aria-hidden className="size-4" /> },
  { value: 'auto', icon: <Monitor aria-hidden className="size-4" /> },
];

/** The mode the page shows now, as it follows the device. */
const onLook = (changed: () => void) => {
  globalThis.addEventListener(LOOK_CHANGED, changed);
  return () => globalThis.removeEventListener(LOOK_CHANGED, changed);
};
const shownMode = () => (document.documentElement.dataset.mode === 'dark' ? 'dark' : 'light');

export default function AppearanceScreen({ data, me }: { data: Bootstrap; me: Me }) {
  const navigate = useNavigate();
  const [look, setLook] = useState(savedLook);
  const pick = (theme: ThemeKey, mode: ModeChoice) => {
    chooseLook(theme, mode);
    setLook({ theme, mode });
  };
  const shown = useSyncExternalStore(onLook, shownMode);

  return (
    <Shell data={data} me={me} active="appearance">
      <PageHeader title={ap.title}>{ap.lead}</PageHeader>

      {/* Native radios, as the journal's designs: arrow keys move between them. */}
      <fieldset className="mb-6">
        <legend className="sr-only">{ap.mode}</legend>
        <div className="inline-flex flex-wrap rounded-pill border border-border bg-surface-sunken p-1">
          {MODES.map((m) => (
            <label
              key={m.value}
              className={cn(
                'inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-pill px-4 text-sm font-semibold transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus-ring',
                look.mode === m.value
                  ? 'bg-surface-raised text-text shadow-raised'
                  : 'text-text-muted',
              )}
            >
              <input
                type="radio"
                name="mode"
                className="sr-only"
                checked={look.mode === m.value}
                onChange={() => {
                  // Light or dark alone keeps the look as it is (the college's, if none chosen).
                  chooseMode(m.value);
                  setLook((l) => ({ ...l, mode: m.value }));
                }}
              />
              {m.icon}
              {ap.modes[m.value]}
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset>
        <legend className="mb-3 font-display text-lg font-semibold">{ap.themes}</legend>
        <ul className="stagger grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {THEMES.map((theme) => {
            const selected = look.theme === theme.key;
            return (
              <li key={theme.key}>
                <label
                  className={cn(
                    'block cursor-pointer rounded-lg transition-transform duration-(--duration-2) ease-(--ease-standard) active:scale-[0.98] has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-4 has-[:focus-visible]:outline-focus-ring',
                    selected ? 'ring-2 ring-accent ring-offset-2 ring-offset-surface' : '',
                  )}
                >
                  <input
                    type="radio"
                    name="theme"
                    className="sr-only"
                    checked={selected}
                    onChange={() => pick(theme.key, look.mode)}
                    aria-describedby={`theme-${theme.key}`}
                  />
                  {/* The card in the theme it shows: its own colours, type, corners and shadow.
                      Its name is the radio's name; the sample beside it is only a picture. */}
                  <span
                    data-direction={theme.key}
                    data-mode={shown}
                    className="bg-backdrop block overflow-hidden rounded-lg border border-border p-4 [background-attachment:scroll]!"
                  >
                    <span className="flex items-start justify-between gap-2">
                      <span>
                        <span className="block font-display text-xl font-semibold leading-tight">
                          {theme.name}
                        </span>
                        <span aria-hidden className="block text-xs text-text-muted">
                          {theme.from}
                        </span>
                      </span>
                      {selected ? (
                        <span
                          aria-hidden
                          className="inline-flex items-center gap-1 rounded-pill bg-accent px-2.5 py-1 text-xs font-semibold text-on-accent"
                        >
                          <Check className="size-3.5" />
                          {ap.inUse}
                        </span>
                      ) : null}
                    </span>
                    <span
                      aria-hidden
                      className="mt-3 block rounded-md border border-border bg-surface-raised p-3 shadow-raised"
                    >
                      <span className="flex items-center justify-between gap-2">
                        <span>
                          <span className="block font-display font-semibold">{ap.sample}</span>
                          <span className="block text-xs text-text-muted">{ap.sampleLine}</span>
                        </span>
                        <span className="rounded-pill bg-success-soft px-2 py-0.5 text-xs font-semibold text-success">
                          {ap.sampleBadge}
                        </span>
                      </span>
                      <span className="mt-3 flex items-center justify-between gap-2">
                        <span className="flex gap-1.5">
                          {[
                            'bg-accent',
                            'bg-accent-soft',
                            'bg-success',
                            'bg-warning',
                            'bg-danger',
                          ].map((swatch) => (
                            <span
                              key={swatch}
                              className={cn('size-4 rounded-full border border-border', swatch)}
                            />
                          ))}
                        </span>
                        <span className="rounded-pill bg-accent px-3 py-1 text-xs font-semibold text-on-accent">
                          {ap.sampleAction}
                        </span>
                      </span>
                    </span>
                  </span>
                </label>
                <p id={`theme-${theme.key}`} className="mt-2 px-1 text-sm text-text-muted">
                  <span className="sr-only">{theme.from}. </span>
                  {theme.feel}
                </p>
              </li>
            );
          })}
        </ul>
      </fieldset>

      <p className="mt-6 text-sm text-text-muted">{ap.defaultNote}</p>
      {data.designPreview ? (
        <button
          type="button"
          onClick={() => void navigate({ to: '/dev/ui' })}
          className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-pill border border-border bg-surface-raised px-4 text-sm font-semibold"
        >
          <Palette aria-hidden className="size-4" />
          {ap.preview}
        </button>
      ) : null}
      {can(me, 'settings.manage') ? <CollegeLook current={data.defaultTheme ?? 'mise'} /> : null}
    </Shell>
  );
}

/** The principal sets the college's default look (Kishan, 13 Dec 2026). */
function CollegeLook({ current }: { current: string }) {
  const queryClient = useQueryClient();
  const action = useAction();
  const [theme, setTheme] = useState(current);
  const [notice, setNotice] = useState<string>();
  return (
    <Card className="mt-8 flex max-w-xl flex-col gap-3 p-5">
      <h2 className="font-display text-lg font-semibold">{ap.college.title}</h2>
      <p className="text-sm text-text-muted">{ap.college.lead}</p>
      <Notice>{notice}</Notice>
      <Problem>{action.error}</Problem>
      <SelectField
        label={ap.college.label}
        value={theme}
        onChange={(e) => setTheme(e.target.value)}
        options={THEMES.map((x) => ({ value: x.key, label: x.name }))}
      />
      <Button
        className="self-start"
        loading={action.busy}
        onClick={() =>
          void action.run(async () => {
            await apiJson('/api/settings/appearance', 'PUT', { defaultTheme: theme });
            setNotice(ap.college.saved);
            await queryClient.invalidateQueries({ queryKey: ['bootstrap'] });
          })
        }
      >
        {ap.college.save}
      </Button>
    </Card>
  );
}
