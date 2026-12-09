// The invitation to install the app: a card on the sign-in screens and on Today, and an entry in
// the account menu that is always there while the app can still be installed (Kishan, 9 Dec 2026).
import { Button, Card } from '@praxis/ui';
import { Download, Share } from 'lucide-react';
import { hide, install, useHidden, useInstallWay } from './install.ts';
import { t } from './messages.ts';

function IosSteps() {
  return (
    <ol className="list-decimal space-y-1 pl-5 text-sm text-text-muted">
      {t.install.iosSteps.map((step) => (
        <li key={step}>{step}</li>
      ))}
    </ol>
  );
}

/** The card's button removes the card: focus moves to the page's heading, not to nowhere. */
function focusHeading() {
  const heading = document.querySelector<HTMLElement>('main h1, h1');
  if (!heading) return;
  if (!heading.hasAttribute('tabindex')) heading.setAttribute('tabindex', '-1');
  heading.focus();
}

/** A card that invites installing, until installed or put off with "Not now". */
export function InstallCard({
  place,
  app,
  className,
}: {
  place: 'sign-in' | 'app';
  app: string;
  className?: string;
}) {
  const way = useInstallWay();
  const hidden = useHidden(place);
  if (!way || hidden) return null;
  return (
    <Card
      className={`flex flex-col gap-3 p-5 ${className ?? ''}`}
      role="region"
      aria-label={t.install.region}
    >
      <p className="flex items-center gap-2 font-display text-lg font-semibold">
        {way === 'ios' ? (
          <Share aria-hidden className="size-5" />
        ) : (
          <Download aria-hidden className="size-5" />
        )}
        {way === 'ios' ? t.install.iosTitle(app) : t.install.title(app)}
      </p>
      {way === 'ios' ? <IosSteps /> : <p className="text-text-muted">{t.install.lead}</p>}
      <div className="flex flex-wrap gap-2">
        {way === 'prompt' ? (
          <Button
            onClick={() => {
              focusHeading();
              void install();
            }}
          >
            <Download aria-hidden className="size-4" />
            {t.install.install}
          </Button>
        ) : null}
        <Button
          variant="ghost"
          onClick={() => {
            focusHeading();
            hide(place);
          }}
        >
          {way === 'ios' ? t.install.gotIt : t.install.notNow}
        </Button>
      </div>
    </Card>
  );
}

/** In the account menu: installing stays one tap away after "Not now". */
export function InstallMenuEntry() {
  const way = useInstallWay();
  if (way === 'prompt')
    return (
      <Button
        variant="secondary"
        onClick={(event) => {
          // The entry goes once used: closing the menu hands focus back to its own button.
          event.currentTarget.closest('dialog')?.close();
          void install();
        }}
      >
        <Download aria-hidden className="size-4" />
        {t.install.menu}
      </Button>
    );
  if (way === 'ios')
    return (
      // Steps in place: a sheet cannot open above the menu, which is itself a modal dialog.
      <details className="w-full rounded-md border border-border p-3">
        <summary className="flex cursor-pointer items-center gap-2 font-semibold">
          <Share aria-hidden className="size-4" />
          {t.install.menu}
        </summary>
        <div className="mt-2">
          <IosSteps />
        </div>
      </details>
    );
  return null;
}
