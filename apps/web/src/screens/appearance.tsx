// Appearance (Kishan, 10 Dec 2026): a look for this device only. Every theme of packages/ui's
// styles.css, in light, dark or the phone's own setting. Each card is drawn in its own theme, and
// choosing one changes every screen at once. Nothing is sent to the server, so it works offline
// and needs no loading, error or permission states.
import { PageHeader, cn } from '@praxis/ui';
import { useNavigate } from '@tanstack/react-router';
import { Check, Monitor, Moon, Palette, Sun } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type { Bootstrap, Me } from '../api.ts';
import { ap } from '../messages-appearance.ts';
import { Shell } from '../shell.tsx';
import { chooseLook, savedLook, THEMES, type ModeChoice, type ThemeKey } from '../themes.ts';

const MODES: { value: ModeChoice; icon: ReactNode }[] = [
  { value: 'light', icon: <Sun aria-hidden className="size-4" /> },
  { value: 'dark', icon: <Moon aria-hidden className="size-4" /> },
  { value: 'auto', icon: <Monitor aria-hidden className="size-4" /> },
];

export default function AppearanceScreen({ data, me }: { data: Bootstrap; me: Me }) {
  const navigate = useNavigate();
  const [look, setLook] = useState(savedLook);
  const pick = (theme: ThemeKey, mode: ModeChoice) => {
    chooseLook(theme, mode);
    setLook({ theme, mode });
  };
  // The cards show the mode the page shows.
  const shown = document.documentElement.dataset.mode === 'dark' ? 'dark' : 'light';

  return (
    <Shell data={data} me={me} active="appearance">
      <PageHeader title={ap.title}>{ap.lead}</PageHeader>

      <div
        role="radiogroup"
        aria-label={ap.mode}
        className="mb-6 inline-flex flex-wrap rounded-pill border border-border bg-surface-sunken p-1"
      >
        {MODES.map((m) => (
          <button
            key={m.value}
            type="button"
            role="radio"
            aria-checked={look.mode === m.value}
            onClick={() => pick(look.theme, m.value)}
            className="inline-flex min-h-11 items-center gap-2 rounded-pill px-4 text-sm font-semibold text-text-muted transition-colors aria-checked:bg-surface-raised aria-checked:text-text aria-checked:shadow-raised"
          >
            {m.icon}
            {ap.modes[m.value]}
          </button>
        ))}
      </div>

      <h2 className="mb-3 font-display text-lg font-semibold">{ap.themes}</h2>
      <ul className="stagger grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {THEMES.map((theme) => {
          const selected = look.theme === theme.key;
          return (
            <li key={theme.key}>
              <button
                type="button"
                aria-pressed={selected}
                onClick={() => pick(theme.key, look.mode)}
                className={cn(
                  'group block w-full rounded-lg text-left transition-transform duration-(--duration-2) ease-(--ease-standard) active:scale-[0.98]',
                  selected ? 'ring-2 ring-accent ring-offset-2 ring-offset-surface' : '',
                )}
              >
                {/* The card in the theme it shows: its own colours, type, corners and shadow. */}
                <span
                  data-direction={theme.key}
                  data-mode={shown}
                  className="bg-backdrop block overflow-hidden rounded-lg border border-border p-4 [background-attachment:scroll]"
                >
                  <span className="flex items-start justify-between gap-2">
                    <span>
                      <span className="block font-display text-xl font-semibold leading-tight">
                        {theme.name}
                      </span>
                      <span className="block text-xs text-text-muted">{theme.from}</span>
                    </span>
                    {selected ? (
                      <span className="inline-flex items-center gap-1 rounded-pill bg-accent px-2.5 py-1 text-xs font-semibold text-on-accent">
                        <Check aria-hidden className="size-3.5" />
                        {ap.inUse}
                      </span>
                    ) : null}
                  </span>
                  <span className="mt-3 block rounded-md border border-border bg-surface-raised p-3 shadow-raised">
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
                      <span aria-hidden className="flex gap-1.5">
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
                <span className="mt-2 block px-1 text-sm text-text-muted">{theme.feel}</span>
              </button>
            </li>
          );
        })}
      </ul>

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
    </Shell>
  );
}
